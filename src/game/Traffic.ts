// การจราจร (ขับชิดซ้าย): รถเก๋ง กระบะ มอเตอร์ไซค์ ตุ๊กตุ๊ก สองแถว รถเมล์ วิ่งตามเลนที่คำนวณจากเส้นถนน OSM
// หยุดให้คน/NPC ที่อยู่บนทางม้าลาย และเว้นระยะจากคันหน้า (ระยะที่ 1 ยังขับเองไม่ได้)
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LaneData, SignalData } from '../types';
import { GB, hex, type RGB } from '../world/GeomBuilder';
import type { ChunkManager } from '../world/ChunkManager';
import type { Models } from './Models';

// โมเดลยานพาหนะจาก Blender (ถ้าโหลดได้) — สีตัวรถ (part 1) ถูกแทนด้วยสีของแต่ละคัน
let VM: Models | null = null;
export function setVehicleModels(m: Models | null) { VM = m; }
const LEN: Record<Kind, number> = { car: 4.5, taxi: 4.5, pickup: 5.0, songthaew: 5.2, tuktuk: 2.9, moto: 1.9, bus: 11 };
function modelVehicle(kind: Kind, color: RGB, rider: boolean): { geo: THREE.BufferGeometry; len: number } | null {
  const name = kind === 'taxi' ? 'car' : kind;
  const src = VM?.vehicles.get(name); if (!src) return null;
  const parts: THREE.BufferGeometry[] = [];
  const prep = (m: THREE.Mesh) => {
    m.updateWorldMatrix(true, false);
    const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
    const n = g.attributes.position.count, pid = g.attributes.partId as THREE.BufferAttribute;
    const col = new Float32Array(n * 3); const c0 = g.attributes.color as THREE.BufferAttribute | undefined;
    for (let i = 0; i < n; i++) {
      let r = c0 ? c0.getX(i) : 1, gg = c0 ? c0.getY(i) : 1, b = c0 ? c0.getZ(i) : 1;
      const p = pid ? Math.round(pid.getX(i)) : -1;
      if (p === 1) { r = color[0]; gg = color[1]; b = color[2]; }
      else if (p === 10 && kind === 'taxi') { r = 0.95; gg = 0.9; b = 0.3; }   // taxi roof sign
      col[i * 3] = r; col[i * 3 + 1] = gg; col[i * 3 + 2] = b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(a)) g.deleteAttribute(a);
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  prep(src);
  const rid = VM!.vehicles.get(name + '_rider'); if (rider && rid) prep(rid);
  if (kind === 'taxi') { const sign = VM!.vehicles.get('car_taxisign'); if (sign) prep(sign); }
  const geo = mergeGeometries(parts, false); if (!geo) return null;
  return { geo, len: LEN[kind] };
}

export type Kind = 'car' | 'pickup' | 'moto' | 'tuktuk' | 'songthaew' | 'bus' | 'taxi';
export interface Lane { id: number; pts: [number, number][]; cum: number[]; len: number; next: number[]; speed: number; cross: { s: number; c: number }[]; stops: { s: number; sig: number; phase: number }[]; kind: string; road: string; }
export interface Obstacle { x: number; z: number; h: number; len: number; }
interface Veh { kind: Kind; mesh: THREE.Mesh; lane: Lane; s: number; v: number; vmax: number; len: number; }

function rng(seed: number) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function wheel(gb: GB, x: number, z: number, r: number, w: number) {
  // octagonal prism along local x (axle)
  const n = 8; const pts: [number, number][] = [];
  for (let k = 0; k < n; k++) { const a = (k + 0.5) / n * Math.PI * 2; pts.push([Math.cos(a) * r, Math.sin(a) * r + r]); }
  const col: RGB = [0.08, 0.08, 0.09];
  for (let k = 0; k < n; k++) {
    const [y0, z0] = [pts[k][1], pts[k][0]], [y1, z1] = [pts[(k + 1) % n][1], pts[(k + 1) % n][0]];
    gb.quad([x - w / 2, y0, z + z0], [x - w / 2, y1, z + z1], [x + w / 2, y1, z + z1], [x + w / 2, y0, z + z0], [0, 0, 1, 1], col);
  }
  for (const s of [-1, 1]) for (let k = 1; k < n - 1; k++) {
    const a = pts[0], b = pts[k], c = pts[k + 1];
    if (s > 0) gb.tri([x + w / 2, a[1], z + a[0]], [x + w / 2, b[1], z + b[0]], [x + w / 2, c[1], z + c[0]], [0, 0], [1, 0], [0, 1], [0.6, 0.6, 0.62]);
    else gb.tri([x - w / 2, a[1], z + a[0]], [x - w / 2, c[1], z + c[0]], [x - w / 2, b[1], z + b[0]], [0, 0], [1, 0], [0, 1], [0.6, 0.6, 0.62]);
  }
}

export function buildVehicle(kind: Kind, color: RGB, rider = true): { geo: THREE.BufferGeometry; len: number } {
  const mv = modelVehicle(kind, color, rider); if (mv) return mv;
  const gb = new GB(); const glass: RGB = [0.16, 0.22, 0.27], dark: RGB = [0.12, 0.12, 0.13], light: RGB = [1, 0.95, 0.8], red: RGB = [0.8, 0.1, 0.1];
  let len = 4.5;
  switch (kind) {
    case 'car': case 'taxi': {
      gb.box(0, 0.62, 0, 1.75, 0.6, 4.4, 0, color);
      gb.box(0, 1.15, -0.25, 1.55, 0.5, 2.3, 0, color);
      gb.box(0, 1.15, -0.25, 1.57, 0.36, 2.15, 0, glass);
      if (kind === 'taxi') gb.box(0, 1.47, -0.2, 0.6, 0.14, 0.25, 0, [0.95, 0.9, 0.3]);
      for (const x of [-0.6, 0.6]) { gb.box(x, 0.7, 2.21, 0.35, 0.14, 0.02, 0, light); gb.box(x, 0.72, -2.21, 0.35, 0.12, 0.02, 0, red); }
      for (const [x, z] of [[-0.82, 1.35], [0.82, 1.35], [-0.82, -1.35], [0.82, -1.35]]) wheel(gb, x, z, 0.33, 0.22);
      break;
    }
    case 'pickup': {
      gb.box(0, 0.7, 0, 1.8, 0.62, 5.0, 0, color); gb.box(0, 1.25, 0.65, 1.7, 0.55, 1.7, 0, color); gb.box(0, 1.25, 0.65, 1.72, 0.38, 1.55, 0, glass);
      gb.box(0, 1.05, -1.3, 1.7, 0.1, 2.2, 0, dark);
      for (const [x, z] of [[-0.84, 1.6], [0.84, 1.6], [-0.84, -1.5], [0.84, -1.5]]) wheel(gb, x, z, 0.36, 0.24);
      len = 5.0; break;
    }
    case 'songthaew': {
      gb.box(0, 0.7, 0, 1.85, 0.62, 5.2, 0, color); gb.box(0, 1.3, 1.65, 1.75, 0.6, 1.5, 0, color); gb.box(0, 1.3, 1.65, 1.77, 0.4, 1.3, 0, glass);
      gb.box(0, 2.2, -0.8, 1.9, 0.12, 3.2, 0, color);
      for (const x of [-0.9, 0.9]) for (const z of [-2.2, 0.6]) gb.box(x, 1.6, z, 0.06, 1.1, 0.06, 0, dark);
      for (const x of [-0.7, 0.7]) gb.box(x, 1.2, -0.8, 0.3, 0.12, 3.0, 0, [0.5, 0.35, 0.2]);
      for (const [x, z] of [[-0.86, 1.7], [0.86, 1.7], [-0.86, -1.6], [0.86, -1.6]]) wheel(gb, x, z, 0.37, 0.24);
      len = 5.2; break;
    }
    case 'tuktuk': {
      gb.box(0, 0.6, -0.3, 1.3, 0.35, 2.0, 0, [0.15, 0.3, 0.6]); gb.box(0, 0.75, 1.0, 0.5, 0.45, 0.6, 0, color);
      gb.box(0, 1.85, -0.1, 1.45, 0.12, 2.6, 0, color); gb.box(0, 1.98, -0.1, 1.2, 0.12, 2.2, 0, [0.95, 0.8, 0.2]);
      for (const x of [-0.68, 0.68]) for (const z of [-1.2, 1.1]) gb.box(x, 1.3, z, 0.05, 1.0, 0.05, 0, dark);
      gb.box(0, 0.9, -0.6, 1.2, 0.5, 0.5, 0, [0.6, 0.12, 0.12]);
      wheel(gb, 0, 1.25, 0.25, 0.16); for (const x of [-0.6, 0.6]) wheel(gb, x, -0.9, 0.27, 0.18);
      len = 2.9; break;
    }
    case 'moto': {
      gb.box(0, 0.6, 0, 0.32, 0.35, 1.6, 0, color); gb.box(0, 0.95, 0.45, 0.5, 0.06, 0.06, 0, dark);
      // rider (helmet)
      if (rider) { gb.box(0, 1.15, -0.1, 0.4, 0.55, 0.3, 0, [0.3, 0.45, 0.7]); gb.box(0, 1.6, -0.05, 0.28, 0.3, 0.3, 0, [0.85, 0.85, 0.85]); }
      gb.box(0, 0.62, 0.78, 0.36, 0.3, 0.14, 0, [1, 0.95, 0.8]); gb.box(0, 0.7, -0.75, 0.3, 0.1, 0.1, 0, red);
      gb.box(0, 0.75, -0.1, 0.42, 0.18, 0.5, 0, [0.15, 0.15, 0.2]);
      wheel(gb, 0, 0.65, 0.3, 0.1); wheel(gb, 0, -0.65, 0.3, 0.1);
      len = 1.9; break;
    }
    case 'bus': {
      gb.box(0, 1.65, 0, 2.5, 2.6, 11, 0, color); gb.box(0, 2.15, 0, 2.52, 0.9, 10.6, 0, glass); gb.box(0, 1.0, 0, 2.52, 0.3, 11.02, 0, [0.95, 0.95, 0.95]);
      gb.box(0, 2.0, 5.51, 2.2, 1.0, 0.02, 0, glass);
      for (const [x, z] of [[-1.15, 3.6], [1.15, 3.6], [-1.15, -3.4], [1.15, -3.4]]) wheel(gb, x, z, 0.5, 0.3);
      len = 11; break;
    }
  }
  return { geo: gb.build(), len };
}

export const PAL: Record<Kind, number[]> = {
  car: [0xf2f2f2, 0x2b2d42, 0xb0b5b9, 0x8d0801, 0x1d3557, 0x6c757d], taxi: [0xf26b9b, 0x2a9d8f, 0xf4a261, 0x7bc96f],
  pickup: [0xffffff, 0x495057, 0x9a031e, 0x6c757d], songthaew: [0xb5342a, 0x2a6fb5], tuktuk: [0x1f8a8a, 0x2a6fb5], moto: [0xd62828, 0x222222, 0x1d3557, 0xffffff], bus: [0x1d4e89, 0xe76f51],
};
const MIX: Kind[] = ['car', 'car', 'car', 'moto', 'moto', 'moto', 'taxi', 'pickup', 'tuktuk', 'songthaew', 'bus'];

// ---------- สัญญาณไฟจราจร (ตำแหน่งจาก OSM highway=traffic_signals, รอบไฟสมมติ) ----------
export type Light = 'g' | 'y' | 'r';
export class Signals {
  t = 7; root = new THREE.Group();
  private lamps: { sig: number; phase: number; col: Light; mat: THREE.MeshStandardMaterial }[] = [];
  private peds: { sig: number; phase: number; walk: boolean; mat: THREE.MeshStandardMaterial }[] = [];
  stats = { cycles: 0 };
  constructor(public data: SignalData[]) {
    this.root.name = 'signals';
    const pole = new THREE.MeshStandardMaterial({ color: 0x3a3f44, roughness: 0.6, metalness: 0.4 });
    const head = new THREE.MeshStandardMaterial({ color: 0x1b1d1f, roughness: 0.5 });
    const mk = (sig: number, phase: number, col: Light) => {
      const base = col === 'g' ? 0x1fd16a : col === 'y' ? 0xffb020 : 0xff3a2f;
      const m = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: base, emissiveIntensity: 0.05, roughness: 0.3 });
      this.lamps.push({ sig, phase, col, mat: m }); return m;
    };
    data.forEach((S, si) => {
      const mats: Record<string, THREE.MeshStandardMaterial> = {};
      for (const ph of [0, 1]) for (const c of ['r', 'y', 'g'] as Light[]) mats[ph + c] = mk(si, ph, c);
      for (const H of S.heads) {
        const g = new THREE.Group(); g.position.set(H.x, 0, H.z); g.rotation.y = H.h;
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 6.2, 8), pole); p.position.y = 3.1; g.add(p);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 3.4), pole); arm.position.set(0, 5.9, -1.7); g.add(arm);
        for (const [zz, yy] of [[-3.1, 5.3], [0, 3.2]] as [number, number][]) {
          const hb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.15, 0.3), head); hb.position.set(0, yy, zz); g.add(hb);
          (['r', 'y', 'g'] as Light[]).forEach((c, k) => { const l = new THREE.Mesh(new THREE.CircleGeometry(0.13, 14), mats[H.phase + c]); l.position.set(0, yy + 0.35 - k * 0.35, zz + 0.16); g.add(l); });
        }
        this.root.add(g);
      }
      // pedestrian signals at both ends of the signalised zebra crossings
      const pm = new Map<string, THREE.MeshStandardMaterial>();
      const pedMat = (phase: number, walk: boolean) => {
        const k = phase + ':' + walk; let m = pm.get(k);
        if (!m) { m = new THREE.MeshStandardMaterial({ color: walk ? 0x002200 : 0x220000, emissive: walk ? 0x1fd16a : 0xff3a2f, emissiveIntensity: 1 }); pm.set(k, m); this.peds.push({ sig: si, phase, walk, mat: m }); }
        return m;
      };
      for (const P of S.peds) {
        const red = pedMat(P.phase, false), grn = pedMat(P.phase, true);
        const dx = P.b[0] - P.a[0], dz = P.b[1] - P.a[1], L = Math.hypot(dx, dz) || 1;
        for (const [e, s] of [[P.a, 1], [P.b, -1]] as [[number, number], number][]) {
          const g = new THREE.Group(); g.position.set(e[0] - dx / L * s * 0.6 + dz / L * 2.0, 0, e[1] - dz / L * s * 0.6 - dx / L * 2.0);
          g.rotation.y = Math.atan2(dx * s, dz * s) + Math.PI;
          const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.6, 6), pole); p.position.y = 1.3; g.add(p);
          const hb = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.6, 0.2), head); hb.position.y = 2.6; g.add(hb);
          const r = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), red); r.position.set(0, 2.74, -0.11); r.rotation.y = Math.PI; g.add(r);
          const gg = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), grn); gg.position.set(0, 2.46, -0.11); gg.rotation.y = Math.PI; g.add(gg);
          this.root.add(g);
        }
      }
    });
    this.merge();
  }
  /** รวมเมชที่ใช้วัสดุเดียวกันเป็นก้อนเดียว (ลด draw call) */
  private merge() {
    this.root.updateMatrixWorld(true);
    const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    this.root.traverse(o => { const m = o as THREE.Mesh; if (!m.isMesh) return; const g = m.geometry.clone().applyMatrix4(m.matrixWorld); const ng = g.index ? g.toNonIndexed() : g; ng.deleteAttribute('uv');
      const mat = m.material as THREE.Material; if (!byMat.has(mat)) byMat.set(mat, []); byMat.get(mat)!.push(ng); });
    this.root.clear();
    for (const [mat, gs] of byMat) { const g = mergeGeometries(gs, false); if (g) { const mesh = new THREE.Mesh(g, mat); mesh.castShadow = false; this.root.add(mesh); } }
  }
  private len(S: SignalData) { const c = S.cycle; return c.green[0] + c.green[1] + 2 * (c.yellow + c.allRed); }
  /** สถานะไฟของ phase นั้น */
  state(si: number, phase: number): Light {
    const S = this.data[si]; if (!S) return 'g'; const c = S.cycle; const L = this.len(S); const t = this.t % L;
    const start = phase === 0 ? 0 : c.green[0] + c.yellow + c.allRed;
    const u = (t - start + L) % L;
    return u < c.green[phase] ? 'g' : u < c.green[phase] + c.yellow ? 'y' : 'r';
  }
  /** คนเดินข้ามทางม้าลายที่ตัดถนนของ phase นั้นได้หรือไม่ */
  walk(si: number, phase: number) { return this.state(si, phase) === 'r' && this.state(si, 1 - phase) === 'g'; }
  timeToChange(si: number, phase: number) { let k = 0; const now = this.state(si, phase); const t0 = this.t; while (k < 120 && this.state(si, phase) === now) { this.t += 0.5; k++; } this.t = t0; return k * 0.5; }
  update(dt: number) {
    const before = this.data.length ? Math.floor(this.t / this.len(this.data[0])) : 0;
    this.t += dt;
    if (this.data.length && Math.floor(this.t / this.len(this.data[0])) !== before) this.stats.cycles++;
    for (const l of this.lamps) l.mat.emissiveIntensity = this.state(l.sig, l.phase) === l.col ? 2.4 : 0.04;
    for (const p of this.peds) { const w = this.walk(p.sig, p.phase); p.mat.emissiveIntensity = w === p.walk ? 2.0 : 0.04; }
  }
  /** จุดหยุดรถทั้งหมด (สำหรับตรวจฝ่าไฟแดง) */
  stopLines() { return this.data.flatMap((S, si) => S.stops.map(st => ({ ...st, sig: si }))); }
  /** ทางม้าลายที่มีไฟคนข้าม */
  pedCrossings() { return this.data.flatMap((S, si) => S.peds.map(p => ({ ...p, sig: si }))); }
}

export class Traffic {
  lanes: Lane[]; byId = new Map<number, Lane>();
  root = new THREE.Group(); list: Veh[] = []; max = 10;
  private cache = new Map<string, { geo: THREE.BufferGeometry; len: number }>();
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15, side: THREE.DoubleSide });
  private r = rng(4242);
  stats = { spawned: 0, stopsForPedestrians: 0 };
  stats2 = { stopsForRed: 0 };
  obstacles: Obstacle[] = [];
  constructor(lanes: LaneData[], crossings: [number, number, number, number, number][], private chunks: ChunkManager, public signals: Signals) {
    this.root.name = 'traffic';
    this.lanes = lanes.map(l => {
      const cum = [0]; for (let k = 1; k < l.pts.length; k++) cum.push(cum[k - 1] + Math.hypot(l.pts[k][0] - l.pts[k - 1][0], l.pts[k][1] - l.pts[k - 1][1]));
      const lane: Lane = { id: l.id, pts: l.pts, cum, len: cum[cum.length - 1], next: l.next, speed: l.speed, cross: [], stops: [], kind: l.kind ?? 'major', road: l.road };
      // where this lane passes over a zebra crossing
      crossings.forEach(([ax, az, bx, bz], ci) => {
        for (let k = 0; k + 1 < l.pts.length; k++) {
          const [px, pz] = l.pts[k], [qx, qz] = l.pts[k + 1];
          const d = (qx - px) * (bz - az) - (qz - pz) * (bx - ax); if (Math.abs(d) < 1e-9) continue;
          const t = ((ax - px) * (bz - az) - (az - pz) * (bx - ax)) / d, u = ((ax - px) * (qz - pz) - (az - pz) * (qx - px)) / d;
          if (t >= 0 && t <= 1 && u >= -0.05 && u <= 1.05) lane.cross.push({ s: cum[k] + t * (cum[k + 1] - cum[k]), c: ci });
        }
      });
      return lane;
    });
    for (const l of this.lanes) this.byId.set(l.id, l);
    signals.data.forEach((S, si) => { for (const st of S.stops) this.byId.get(st.lane)?.stops.push({ s: st.s, sig: si, phase: st.phase }); });
    this.crossings = crossings;
    this.weights = this.lanes.map(l => l.len * (l.kind === 'major' ? 3 : 1)); this.wsum = this.weights.reduce((a, b) => a + b, 0);
  }
  private weights: number[] = []; private wsum = 0;
  pickLane() { let r = this.r() * this.wsum; for (let k = 0; k < this.lanes.length; k++) { r -= this.weights[k]; if (r <= 0) return this.lanes[k]; } return this.lanes[0]; }
  at2(l: Lane, s: number) { return this.at(l, s); }
  /** ระยะเบรกก่อนสิ่งกีดขวางบนเลน: คันหน้า ทางม้าลายที่มีคน ไฟแดง และรถของผู้เล่น — ใช้ร่วมกับรถที่ผู้เล่นนั่ง */
  limit(lane: Lane, s: number, v: number, len: number, x: number, z: number, h: number, peds: { x: number; z: number; y: number }[], self: unknown): number {
    let want = 1e9;
    for (const o of this.list) if (o !== self && o.lane === lane && o.s > s && o.s - s < 6 + (o.len + len) / 2 + v * 1.2) want = Math.min(want, Math.max(0, (o.s - s - (o.len + len) / 2 - 2.5) * 0.8));
    for (const c of lane.cross) {
      const ahead = c.s - s - len / 2;
      if (ahead < -1 || ahead > 18) continue;
      const [ax, az, bx, bz, w] = this.crossings[c.c];
      const occ = peds.some(p => { if (p.y > 1) return false; const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz; const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.z - az) * dz) / L2));
        return Math.hypot(ax + dx * t - p.x, az + dz * t - p.z) < w / 2 + 1.0; });
      if (occ && ahead > 0.5) { want = Math.min(want, Math.max(0, (ahead - 2.5) * 0.9)); this.stats.stopsForPedestrians++; }
    }
    // stop lines on this lane and, near its end, on the lanes it continues into (a stop line can sit just past a junction)
    const stopsAhead: { s: number; sig: number; phase: number }[] = [...lane.stops];
    if (lane.len - s < 35) for (const id of lane.next) { const l2 = this.byId.get(id); if (l2) for (const st of l2.stops) stopsAhead.push({ s: lane.len + st.s, sig: st.sig, phase: st.phase }); }
    for (const st of stopsAhead) {
      const ahead = st.s - s - len / 2;
      if (ahead < -0.5 || ahead > 35) continue;
      const L = this.signals.state(st.sig, st.phase);
      if (L === 'r' || (L === 'y' && ahead > v * v / 8 + 1)) { want = Math.min(want, Math.max(0, (ahead - 0.8) * 0.7)); if (v < 0.3) this.stats2.stopsForRed++; }
    }
    const fx = Math.sin(h), fz = Math.cos(h);
    for (const o of this.obstacles) {
      const dx = o.x - x, dz = o.z - z; const ahead = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
      if (ahead > 0 && ahead < 8 + (o.len + len) / 2 + v * 1.5 && lat < 2.0) want = Math.min(want, Math.max(0, (ahead - (o.len + len) / 2 - 2.0) * 0.8));
    }
    return want;
  }
  crossings: [number, number, number, number, number][];

  private at(l: Lane, s: number): [number, number, number] {
    s = Math.max(0, Math.min(l.len, s));
    let k = 1; while (k < l.cum.length - 1 && l.cum[k] < s) k++;
    const t = (s - l.cum[k - 1]) / ((l.cum[k] - l.cum[k - 1]) || 1);
    const [ax, az] = l.pts[k - 1], [bx, bz] = l.pts[k];
    return [ax + (bx - ax) * t, az + (bz - az) * t, Math.atan2(bx - ax, bz - az)];
  }
  private ready(x: number, z: number) { const k = this.chunks.keyAt(x, z); return !!k && this.chunks.isReady(k); }

  update(dt: number, player: { x: number; z: number }, peds: { x: number; z: number; y: number }[]) {
    if (this.list.length < this.max && this.lanes.length) {
      const l = this.pickLane(); const s = this.r() * l.len;
      const [x, z] = this.at(l, s); const d = Math.hypot(x - player.x, z - player.z);
      if (d > 35 && d < 170 && this.ready(x, z) && !this.list.some(v => v.lane === l && Math.abs(v.s - s) < 14)) {
        const kind = MIX[Math.floor(this.r() * MIX.length)]; const col = PAL[kind][Math.floor(this.r() * PAL[kind].length)];
        const key = kind + col; let g = this.cache.get(key); if (!g) { g = buildVehicle(kind, hex(col)); this.cache.set(key, g); }
        const mesh = new THREE.Mesh(g.geo, this.mat); mesh.castShadow = true; this.root.add(mesh);
        const vm = kind === 'bus' ? 0.7 : kind === 'tuktuk' || kind === 'songthaew' ? 0.75 : kind === 'moto' ? 1.05 : 0.9;
        this.list.push({ kind, mesh, lane: l, s, v: l.speed * vm * 0.6, vmax: l.speed * vm, len: g.len }); this.stats.spawned++;
      }
    }
    for (const v of [...this.list]) {
      const [px, pz, ph] = this.at(v.lane, v.s);
      const want = Math.min(v.vmax, this.limit(v.lane, v.s, v.v, v.len, px, pz, ph, peds, v));
      const a = want > v.v ? 2.2 : 6;
      v.v += Math.sign(want - v.v) * Math.min(Math.abs(want - v.v), a * dt);
      v.s += v.v * dt;
      if (v.s > v.lane.len) {
        const nx = v.lane.next.filter(id => this.byId.has(id));
        if (!nx.length) { this.removeV(v); continue; }
        v.s -= v.lane.len; v.lane = this.byId.get(nx[Math.floor(this.r() * nx.length)])!;
      }
      const [x, z, h] = this.at(v.lane, v.s);
      if (Math.hypot(x - player.x, z - player.z) > 200 || !this.ready(x, z)) { this.removeV(v); continue; }
      v.mesh.position.set(x, 0.02, z);
      let dh = h - v.mesh.rotation.y; while (dh > Math.PI) dh -= 6.283; while (dh < -Math.PI) dh += 6.283;
      v.mesh.rotation.y += dh * Math.min(1, dt * 6);
    }
  }
  private removeV(v: Veh) { this.root.remove(v.mesh); this.list = this.list.filter(k => k !== v); }
}
