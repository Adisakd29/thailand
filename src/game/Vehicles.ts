// ยานพาหนะของผู้เล่น: ขับมอเตอร์ไซค์/รถยนต์เอง (ชนขอบถนน/รถคันอื่น, เตือนขับชิดซ้าย/ฝ่าไฟแดง, จอดแล้วบันทึกตำแหน่ง)
// และนั่งวินมอเตอร์ไซค์/ตุ๊กตุ๊กไปจุดหมายตามเลนถนนจริงจาก OSM (หยุดไฟแดง/ทางม้าลาย)
import * as THREE from 'three';
import type { TransportData } from '../types';
import { hex } from '../world/GeomBuilder';
import type { ChunkManager } from '../world/ChunkManager';
import { buildVehicle, PAL, type Kind, type Lane, type Traffic, type Signals } from './Traffic';

/** พื้นที่ขับรถได้ (ถนนใหญ่/ถนนรอง/ลานจอด ลบเกาะกลาง) แปลงเป็นตาราง 0.5 ม. ต่อ chunk */
export class DriveMap {
  private cache = new Map<string, Uint8Array>();
  readonly res = 0.5;
  constructor(private chunks: ChunkManager) {}
  private raster(key: string): Uint8Array | null {
    const hit = this.cache.get(key); if (hit) return hit;
    const e = this.chunks.entries.get(key); if (!e || e.status !== 'ready' || !e.data) return null;
    const [x0, z0, x1] = this.chunks.bounds(e.i, e.j); const N = Math.round((x1 - x0) / this.res);
    const c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d', { willReadFrequently: true })!;
    const fill = (rings: [number, number][][][] | undefined, col: string) => {
      if (!rings) return; g.fillStyle = col;
      for (const poly of rings) { g.beginPath(); for (const r of poly) { r.forEach(([x, z], k) => { const px = (x - x0) / this.res, pz = (z - z0) / this.res; if (k) g.lineTo(px, pz); else g.moveTo(px, pz); }); g.closePath(); } g.fill('evenodd'); }
    };
    const L = e.data.layers;
    fill(L.major, '#fff'); fill(L.minor, '#fff'); fill(L.parking, '#fff'); fill(L.median, '#000');
    const img = g.getImageData(0, 0, N, N).data; const out = new Uint8Array(N * N);
    for (let k = 0; k < N * N; k++) out[k] = img[k * 4] > 127 ? 1 : 0;
    this.cache.set(key, out); return out;
  }
  ok(x: number, z: number): boolean {
    const key = this.chunks.keyAt(x, z); if (!key) return false;
    const r = this.raster(key); if (!r) return false;
    const e = this.chunks.entries.get(key)!; const [x0, z0, x1] = this.chunks.bounds(e.i, e.j); const N = Math.round((x1 - x0) / this.res);
    const i = Math.floor((x - x0) / this.res), j = Math.floor((z - z0) / this.res);
    if (i < 0 || j < 0 || i >= N || j >= N) return false;
    return r[j * N + i] === 1;
  }
  forget(key: string) { this.cache.delete(key); }
}

export interface PlayerVehicle { id: string; kind: 'car' | 'moto'; name: string; x: number; z: number; h: number; mesh: THREE.Mesh; len: number; wid: number; }
type Ride = { kind: 'tuktuk' | 'moto'; mesh: THREE.Mesh; pts: [number, number][]; cum: number[]; len: number; s: number; v: number; vmax: number;
  stops: { s: number; sig: number; phase: number }[]; cross: { s: number; c: number }[]; dest: { x: number; z: number; label: string; id: string }; fare: number; done: boolean; t: number };

const SPEC = { car: { maxV: 16.7, acc: 3.2, rev: 4, wb: 2.6, len: 4.4, wid: 1.8 }, moto: { maxV: 13.9, acc: 3.8, rev: 1.5, wb: 1.3, len: 1.9, wid: 0.7 } };

export class Vehicles {
  root = new THREE.Group();
  list: PlayerVehicle[] = [];
  driving: PlayerVehicle | null = null;
  v = 0; steer = 0;
  ride: Ride | null = null;
  stats = { wallHits: 0, carHits: 0, redLights: 0, wrongSide: 0, distance: 0, maxV: 0, rides: 0, rideStopsRed: 0 };
  warn: (text: string) => void = () => {};
  onRideEnd: (r: Ride) => void = () => {};
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15, side: THREE.DoubleSide });
  private wrongT = 0; private warnT: Record<string, number> = {};
  constructor(public T: TransportData | undefined, public map: DriveMap, public traffic: Traffic, public signals: Signals) {
    this.root.name = 'player-vehicles';
    for (const p of T?.parked ?? []) this.add(p.id, p.kind, p.name, p.x, p.z, p.h);
  }
  private add(id: string, kind: 'car' | 'moto', name: string, x: number, z: number, h: number) {
    const g = buildVehicle(kind, hex(kind === 'car' ? 0x2a9d8f : 0xe9c46a), false);
    const mesh = new THREE.Mesh(g.geo, this.mat); mesh.castShadow = true; mesh.position.set(x, 0.02, z); mesh.rotation.y = h; mesh.userData.vehicle = id;
    this.root.add(mesh); const S = SPEC[kind];
    this.list.push({ id, kind, name, x, z, h, mesh, len: S.len, wid: S.wid });
  }
  restore(saved: { id: string; x: number; z: number; h: number }[] | undefined) {
    for (const s of saved ?? []) { const v = this.list.find(p => p.id === s.id); if (v) { v.x = s.x; v.z = s.z; v.h = s.h; v.mesh.position.set(s.x, 0.02, s.z); v.mesh.rotation.y = s.h; } }
  }
  snapshot() { return this.list.map(v => ({ id: v.id, x: +v.x.toFixed(2), z: +v.z.toFixed(2), h: +v.h.toFixed(3) })); }
  nearest(x: number, z: number, r = 2.6): PlayerVehicle | null {
    let best: PlayerVehicle | null = null, bd = r; for (const v of this.list) { const d = Math.hypot(v.x - x, v.z - z); if (d < bd) { bd = d; best = v; } } return best;
  }
  enter(v: PlayerVehicle) { this.driving = v; this.v = 0; this.steer = 0; }
  exit() { const v = this.driving; this.driving = null; this.v = 0; return v; }

  /** จุดยึดของวงกลมชนของรถ */
  private circles(x: number, z: number, h: number, kind: string, len: number): [number, number, number][] {
    const fx = Math.sin(h), fz = Math.cos(h);
    if (kind === 'moto') return [[x + fx * 0.45, z + fz * 0.45, 0.5], [x - fx * 0.45, z - fz * 0.45, 0.5]];
    const n = Math.max(2, Math.round(len / 2.2)); const out: [number, number, number][] = [];
    for (let k = 0; k < n; k++) { const t = (k / (n - 1) - 0.5) * (len - 1.8); out.push([x + fx * t, z + fz * t, 0.95]); }
    return out;
  }
  private fits(x: number, z: number, h: number, P: PlayerVehicle) {
    const fx = Math.sin(h), fz = Math.cos(h), rx = fz, rz = -fx; const hl = P.len / 2, hw = P.wid / 2;
    for (const [a, b] of [[hl, hw], [hl, -hw], [-hl, hw], [-hl, -hw], [hl, 0], [-hl, 0], [0, hw], [0, -hw]]) if (!this.map.ok(x + fx * a + rx * b, z + fz * a + rz * b)) return false;
    return true;
  }
  private hitsTraffic(x: number, z: number, h: number, P: PlayerVehicle) {
    const mine = this.circles(x, z, h, P.kind, P.len);
    for (const o of this.traffic.list) {
      const oc = this.circles(o.mesh.position.x, o.mesh.position.z, o.mesh.rotation.y, o.kind, o.len);
      for (const a of mine) for (const b of oc) if (Math.hypot(a[0] - b[0], a[1] - b[1]) < a[2] + b[2]) return true;
    }
    return false;
  }
  private say(key: string, text: string, gap = 4) { const now = performance.now() / 1000; if ((this.warnT[key] ?? -99) + gap < now) { this.warnT[key] = now; this.warn(text); } }

  /** ขับรถ: throttle -1..1 (S/W), steer -1..1 (A/D) */
  drive(dt: number, throttle: number, steerIn: number, peds: { x: number; z: number; y: number }[]) {
    const P = this.driving; if (!P) return;
    const S = SPEC[P.kind];
    this.steer += (steerIn - this.steer) * Math.min(1, dt * 6);
    if (throttle > 0.05) this.v += (this.v < -0.1 ? 8 : S.acc) * throttle * dt;
    else if (throttle < -0.05) this.v -= (this.v > 0.1 ? 8 : 2.5) * -throttle * dt;
    else { const d = Math.min(Math.abs(this.v), 1.6 * dt); this.v -= Math.sign(this.v) * d; }
    this.v = Math.max(-S.rev, Math.min(S.maxV, this.v));
    // people in front: hold the vehicle (no running people over)
    const fx0 = Math.sin(P.h), fz0 = Math.cos(P.h);
    for (const p of peds) { if (p.y > 1) continue; const dx = p.x - P.x, dz = p.z - P.z; const ah = (dx * fx0 + dz * fz0) * Math.sign(this.v || 1), lat = Math.abs(dx * fz0 - dz * fx0);
      if (ah > 0 && ah < P.len / 2 + 1.2 && lat < P.wid / 2 + 0.5) { this.v = 0; this.say('ped', 'มีคนอยู่หน้ารถ — หยุดรอ'); } }
    const yaw = this.v / S.wb * Math.tan(this.steer * 0.55);
    const nh = P.h - yaw * dt;
    const nx = P.x + Math.sin(nh) * this.v * dt, nz = P.z + Math.cos(nh) * this.v * dt;
    if (!this.fits(nx, nz, nh, P)) {
      if (Math.abs(this.v) > 1.5) { this.stats.wallHits++; this.say('wall', 'ชนขอบถนน/ขอบทาง — ขับได้เฉพาะบนถนนและลานจอด'); }
      this.v = -this.v * 0.15;
    } else if (this.hitsTraffic(nx, nz, nh, P)) {
      if (Math.abs(this.v) > 1) { this.stats.carHits++; this.say('car', 'ชนรถคันอื่น! ขับระวังด้วย'); }
      this.v = -this.v * 0.1;
    } else {
      // red light: crossing a stop line while the light for that approach is red
      for (const st of this.signals.stopLines()) {
        const dfx = Math.sin(st.h), dfz = Math.cos(st.h);
        const d0 = (P.x - st.x) * dfx + (P.z - st.z) * dfz, d1 = (nx - st.x) * dfx + (nz - st.z) * dfz;
        const lat = Math.abs((nx - st.x) * dfz - (nz - st.z) * dfx);
        if (d0 < 0 && d1 >= 0 && lat < 2.2 && Math.sin(nh) * dfx + Math.cos(nh) * dfz > 0.5 && this.signals.state(st.sig, st.phase) === 'r') {
          this.stats.redLights++; this.say('red', '🚦 ฝ่าไฟแดง! ต้องหยุดหลังเส้นเมื่อไฟแดง', 1);
        }
      }
      this.stats.distance += Math.hypot(nx - P.x, nz - P.z);
      P.x = nx; P.z = nz; P.h = nh;
    }
    this.stats.maxV = Math.max(this.stats.maxV, Math.abs(this.v));
    // keep left: compare heading with the nearest lane direction
    const ln = this.nearestLane(P.x, P.z, 3.2);
    if (ln && Math.abs(this.v) > 2) {
      const dot = Math.sin(P.h) * Math.sin(ln.h) + Math.cos(P.h) * Math.cos(ln.h);
      this.wrongT = dot < -0.5 && this.v > 0 ? this.wrongT + dt : 0;
      if (this.wrongT > 1.2) { this.wrongT = -3; this.stats.wrongSide++; this.say('left', 'ประเทศไทยขับชิดซ้าย — ตอนนี้คุณอยู่ผิดฝั่งถนน', 5); }
    }
    P.mesh.position.set(P.x, 0.02, P.z); P.mesh.rotation.y = P.h;
    if (P.kind === 'moto') P.mesh.rotation.z = -this.steer * Math.min(1, Math.abs(this.v) / 8) * 0.25;
  }
  nearestLane(x: number, z: number, r: number): { lane: Lane; k: number; h: number; d: number } | null {
    let best: { lane: Lane; k: number; h: number; d: number } | null = null;
    for (const l of this.traffic.lanes) {
      for (let k = 0; k + 1 < l.pts.length; k++) {
        const [ax, az] = l.pts[k], [bx, bz] = l.pts[k + 1]; const dx = bx - ax, dz = bz - az; const L2 = dx * dx + dz * dz || 1;
        if (Math.abs(ax - x) > 60 && Math.abs(bx - x) > 60) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)); const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
        if (d < r && (!best || d < best.d)) best = { lane: l, k, h: Math.atan2(dx, dz), d };
      }
    }
    return best;
  }
  /** obstacle entries for AI traffic (they brake for the player's vehicle) */
  obstacles() {
    const out = this.list.map(v => ({ x: v.x, z: v.z, h: v.h, len: v.len }));
    if (this.ride) { const [x, z, h] = this.rideAt(this.ride.s); out.push({ x, z, h, len: this.ride.kind === 'tuktuk' ? 2.9 : 1.9 }); }
    return out;
  }

  // ---------- rides (วินมอเตอร์ไซค์ / ตุ๊กตุ๊ก) ----------
  /** เส้นทางรถจากจุดเรียกรถไปเลนที่ใกล้จุดหมาย (Dijkstra บนกราฟเลน) */
  route(fromX: number, fromZ: number, toX: number, toZ: number): { pts: [number, number][]; len: number; stops: Ride['stops']; cross: Ride['cross'] } | null {
    const a = this.nearestLane(fromX, fromZ, 14), b = this.nearestLane(toX, toZ, 45);
    if (!a || !b) return null;
    const dist = new Map<number, number>(); const prev = new Map<number, number>(); const pq: [number, number][] = [[0, a.lane.id]]; dist.set(a.lane.id, 0);
    while (pq.length) {
      pq.sort((p, q) => p[0] - q[0]); const [d, u] = pq.shift()!;
      if (u === b.lane.id && u !== a.lane.id) break;
      if (d > (dist.get(u) ?? 1e18)) continue;
      const L = this.traffic.byId.get(u)!;
      for (const v of L.next) { const nl = this.traffic.byId.get(v); if (!nl) continue; const nd = d + nl.len; if (nd < (dist.get(v) ?? 1e18)) { dist.set(v, nd); prev.set(v, u); pq.push([nd, v]); } }
    }
    let lanes: number[];
    if (a.lane.id === b.lane.id && b.k >= a.k) lanes = [a.lane.id];
    else { if (!prev.has(b.lane.id)) return null; lanes = [b.lane.id]; let u = b.lane.id; while (prev.has(u)) { u = prev.get(u)!; lanes.unshift(u); if (u === a.lane.id) break; } if (lanes[0] !== a.lane.id) return null; }
    const pts: [number, number][] = []; const stops: Ride['stops'] = []; const cross: Ride['cross'] = [];
    let base = 0;
    lanes.forEach((id, i) => {
      const L = this.traffic.byId.get(id)!; const k0 = i === 0 ? a.k : 0; const k1 = i === lanes.length - 1 ? b.k + 1 : L.pts.length - 1;
      const s0 = L.cum[k0];
      for (let k = k0; k <= k1; k++) pts.push(L.pts[k]);
      for (const st of L.stops) if (st.s >= s0 && st.s <= L.cum[k1]) stops.push({ s: base + st.s - s0, sig: st.sig, phase: st.phase });
      for (const c of L.cross) if (c.s >= s0 && c.s <= L.cum[k1]) cross.push({ s: base + c.s - s0, c: c.c });
      base += L.cum[k1] - s0 + (i < lanes.length - 1 ? Math.hypot(this.traffic.byId.get(lanes[i + 1])!.pts[0][0] - L.pts[k1][0], this.traffic.byId.get(lanes[i + 1])!.pts[0][1] - L.pts[k1][1]) : 0);
    });
    let len = 0; for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    if (len < 15) return null;
    return { pts, len, stops, cross };
  }
  static fare(kind: 'tuktuk' | 'moto', len: number) { return kind === 'moto' ? 20 + Math.ceil(len / 300) * 5 : 50 + Math.ceil(len / 300) * 10; }
  startRide(kind: 'tuktuk' | 'moto', r: NonNullable<ReturnType<Vehicles['route']>>, dest: Ride['dest'], fare: number) {
    const g = buildVehicle(kind as Kind, hex(PAL[kind as Kind][0]), true);
    const mesh = new THREE.Mesh(g.geo, this.mat); mesh.castShadow = true; this.root.add(mesh);
    const cum = [0]; for (let k = 1; k < r.pts.length; k++) cum.push(cum[k - 1] + Math.hypot(r.pts[k][0] - r.pts[k - 1][0], r.pts[k][1] - r.pts[k - 1][1]));
    this.ride = { kind, mesh, pts: r.pts, cum, len: cum[cum.length - 1], s: 0, v: 0, vmax: kind === 'moto' ? 9 : 7.5, stops: r.stops, cross: r.cross, dest, fare, done: false, t: 0 };
    this.stats.rides++;
    const [x, z, h] = this.rideAt(0); mesh.position.set(x, 0.02, z); mesh.rotation.y = h;
  }
  rideAt(s: number): [number, number, number] {
    const R = this.ride!; s = Math.max(0, Math.min(R.len, s)); let k = 1; while (k < R.cum.length - 1 && R.cum[k] < s) k++;
    const t = (s - R.cum[k - 1]) / ((R.cum[k] - R.cum[k - 1]) || 1); const [ax, az] = R.pts[k - 1], [bx, bz] = R.pts[k];
    return [ax + (bx - ax) * t, az + (bz - az) * t, Math.atan2(bx - ax, bz - az)];
  }
  updateRide(dt: number, peds: { x: number; z: number; y: number }[]) {
    const R = this.ride; if (!R || R.done) return;
    R.t += dt;
    let want = Math.min(R.vmax, Math.sqrt(2 * 2.5 * Math.max(0, R.len - R.s)) + 0.1);
    for (const st of R.stops) {
      const ahead = st.s - R.s - 1.2; if (ahead < -0.5 || ahead > 35) continue;
      const L = this.signals.state(st.sig, st.phase);
      if (L === 'r' || (L === 'y' && ahead > R.v * R.v / 8 + 1)) { want = Math.min(want, Math.max(0, (ahead - 0.8) * 0.7)); if (R.v < 0.2) this.stats.rideStopsRed++; }
    }
    for (const c of R.cross) {
      const ahead = c.s - R.s - 1.2; if (ahead < 0.5 || ahead > 16) continue;
      const [ax, az, bx, bz, w] = this.traffic.crossings[c.c];
      const occ = peds.some(p => { if (p.y > 1) return false; const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz; const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.z - az) * dz) / L2)); return Math.hypot(ax + dx * t - p.x, az + dz * t - p.z) < w / 2 + 1.0; });
      if (occ) want = Math.min(want, Math.max(0, (ahead - 2.5) * 0.9));
    }
    const [x, z, h] = this.rideAt(R.s); const fx = Math.sin(h), fz = Math.cos(h);
    for (const o of this.traffic.list) { const dx = o.mesh.position.x - x, dz = o.mesh.position.z - z; const ah = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
      if (ah > 0 && ah < 7 + o.len / 2 + R.v * 1.2 && lat < 1.7) want = Math.min(want, Math.max(0, (ah - o.len / 2 - 2.5) * 0.8)); }
    const a = want > R.v ? 2.0 : 6; R.v += Math.sign(want - R.v) * Math.min(Math.abs(want - R.v), a * dt);
    R.s += R.v * dt;
    const [nx, nz, nh] = this.rideAt(R.s);
    R.mesh.position.set(nx, 0.02, nz); let dh = nh - R.mesh.rotation.y; while (dh > Math.PI) dh -= 6.283; while (dh < -Math.PI) dh += 6.283; R.mesh.rotation.y += dh * Math.min(1, dt * 5);
    if (R.s >= R.len - 0.3 && R.v < 0.2) { R.done = true; this.onRideEnd(R); }
  }
  endRide() { if (!this.ride) return; this.root.remove(this.ride.mesh); this.ride = null; }
}
