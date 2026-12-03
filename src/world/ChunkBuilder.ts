// สร้างเมช 3D ของ chunk หนึ่งจากข้อมูล JSON
import * as THREE from 'three';
import type { BuildingData, ChunkData, PolygonRings } from '../types';
import { GB, hex, type RGB } from './GeomBuilder';
import { Materials, FACADE_VARIANTS } from './Materials';
import { buildPavilion, buildStairs, buildStation, buildTemple, buildTower , buildChedi } from './Landmarks';

export interface BuiltChunk {
  group: THREE.Group;
  pickables: THREE.Mesh[];
  buildings: Map<string, BuildingData>;
  water: PolygonRings[];
  overhead: THREE.Mesh[];
  shells: Map<string, THREE.Group>;     // exterior of buildings that have an interior (hidden when the interior is loaded)
  generated: THREE.Group;               // procedurally generated buildings (not real OSM footprints)
}

const PALETTE = [0xf3e6c8, 0xd9ead3, 0xf6d5c4, 0xcfe2f3, 0xfff2b2, 0xf4f4f4, 0xf2d0de, 0xdedbd2].map(hex);
const AWNING = [0x2f6db5, 0x2e9b5f, 0xd9822b, 0xc23b32, 0x6a4fb0, 0x1f8a8a].map(hex);
const GROUND_H = 3.6, FLOOR_H = 3.1;
export const STORE_SIGN = 14;

function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed: number) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function pointInRings(x: number, z: number, rings: [number, number][][]) {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
export function pointInPolys(x: number, z: number, polys: PolygonRings[] | undefined) {
  if (!polys) return false;
  for (const p of polys) if (pointInRings(x, z, p)) return true;
  return false;
}

// ---------- shared instanced geometries ----------
let treeGeoms: THREE.BufferGeometry[] | null = null;
let treeDensity = 1;
let facadeDetail = true;
/** show/hide the shophouse facade detail meshes (graphics option); applies to new chunks and, via applyFacadeDetail(), loaded ones */
export function setFacadeDetail(on: boolean) { facadeDetail = on; }
export function applyFacadeDetail(root: THREE.Object3D) { root.traverse(o => { if (o.userData.facadeDetail) o.visible = facadeDetail; }); }
/** share of trees drawn (graphics setting); applies to chunks built from now on — call applyTreeDensity() for the loaded ones */
export function setTreeDensity(d: number) { treeDensity = Math.max(0, Math.min(1, d)); }
export function applyTreeDensity(root: THREE.Object3D) { root.traverse(o => { const t = o.userData.treeTotal as number | undefined; if (t !== undefined) (o as THREE.InstancedMesh).count = Math.max(1, Math.ceil(t * treeDensity)); }); }
/** Blender props (tools/blender/build_props.py): trees and utility poles replace the primitive shapes when loaded */
export function setPropModels(p: Map<string, THREE.BufferGeometry> | null) {
  if (!p) return;
  const t = ['tree_broad', 'tree_tall', 'tree_palm'].map(k => p.get(k));
  if (t.every(Boolean)) treeGeoms = t as THREE.BufferGeometry[];
  const pole = p.get('pole'); if (pole) poleGeom = pole;
}
let poleGeom: THREE.BufferGeometry | null = null;
function makeTreeGeoms() {
  const trunk = hex(0x6b4a2f);
  const g0 = new GB(); g0.cyl(0, 0, 0, 3.2, 0.28, 0.2, 6, trunk, false);
  const blob = (gb: GB, x: number, y: number, z: number, r: number, c: RGB) => {
    const ico = new THREE.IcosahedronGeometry(r, 0); const p = ico.getAttribute('position');
    for (let i = 0; i < p.count; i += 3) {
      const v = (k: number): [number, number, number] => [p.getX(i + k) + x, p.getY(i + k) * 0.8 + y, p.getZ(i + k) + z];
      const shade = 0.85 + ((i * 7) % 5) * 0.05;
      gb.tri(v(0), v(1), v(2), [0, 0], [1, 0], [0, 1], [c[0] * shade, c[1] * shade, c[2] * shade]);
    }
  };
  const G1 = hex(0x4f8a3a), G2 = hex(0x6aa046), G3 = hex(0x3f7a3a);
  blob(g0, 0, 4.2, 0, 2.6, G1); blob(g0, 1.6, 3.8, 0.6, 1.8, G2); blob(g0, -1.4, 3.9, -0.8, 1.9, G3); blob(g0, 0.2, 5.4, -0.4, 1.7, G2);
  const g1 = new GB(); g1.cyl(0, 0, 0, 5.0, 0.22, 0.14, 6, trunk, false);
  blob(g1, 0, 5.6, 0, 1.9, G3); blob(g1, 0.3, 7.0, 0.2, 1.4, G1); blob(g1, -0.2, 4.4, -0.3, 1.5, G2);
  // coconut palm
  const g2 = new GB(); const pt = hex(0x8b7355);
  let px = 0, pz = 0;
  for (let k = 0; k < 8; k++) { const y0 = k * 1.0, nx = px + 0.12, g = 0.2 - k * 0.008; g2.cyl(px, pz, y0, y0 + 1.02, g, g - 0.008, 6, pt, false); px = nx; }
  const top: [number, number, number] = [px, 8.0, pz];
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2; const ex = Math.cos(a), ez = Math.sin(a);
    const mid: [number, number, number] = [top[0] + ex * 1.6, top[1] + 0.4, top[2] + ez * 1.6];
    const end: [number, number, number] = [top[0] + ex * 3.2, top[1] - 0.9, top[2] + ez * 3.2];
    const sx = -ez * 0.45, sz = ex * 0.45;
    const leaf = hex(k % 2 ? 0x5c9a3c : 0x4a8a34);
    g2.tri(top, [mid[0] + sx, mid[1], mid[2] + sz], mid, [0, 0], [1, 0], [0, 1], leaf); g2.tri(top, mid, [mid[0] + sx, mid[1], mid[2] + sz], [0, 0], [1, 0], [0, 1], leaf);
    g2.tri(top, mid, [mid[0] - sx, mid[1], mid[2] - sz], [0, 0], [1, 0], [0, 1], leaf); g2.tri(top, [mid[0] - sx, mid[1], mid[2] - sz], mid, [0, 0], [1, 0], [0, 1], leaf);
    g2.tri(mid, [mid[0] + sx, mid[1], mid[2] + sz], end, [0, 0], [1, 0], [0, 1], leaf); g2.tri(mid, end, [mid[0] + sx, mid[1], mid[2] + sz], [0, 0], [1, 0], [0, 1], leaf);
    g2.tri(mid, end, [mid[0] - sx, mid[1], mid[2] - sz], [0, 0], [1, 0], [0, 1], leaf); g2.tri(mid, [mid[0] - sx, mid[1], mid[2] - sz], end, [0, 0], [1, 0], [0, 1], leaf);
  }
  return [g0.build(), g1.build(), g2.build()];
}
function makePoleGeom() {
  const gb = new GB(); const C = hex(0xb9b4aa);
  gb.cyl(0, 0, 0, 9.4, 0.18, 0.11, 6, C, true);
  gb.box(0, 8.6, 0, 0.12, 0.12, 1.9, 0, hex(0x777777));
  gb.box(0, 7.9, 0, 0.1, 0.1, 1.4, 0, hex(0x777777));
  gb.box(0.35, 6.6, 0, 0.5, 0.9, 0.5, 0, hex(0x6f7b80));   // transformer-ish box
  gb.box(0, 2.0, 0, 0.36, 0.5, 0.36, 0, hex(0xd8d4cc));
  return gb.build();
}

export class ChunkBuilder {
  constructor(private mats: Materials) {}

  build(d: ChunkData): BuiltChunk {
    const M = this.mats;
    const group = new THREE.Group(); group.name = d.id;
    const pickables: THREE.Mesh[] = [];
    const add = (m: THREE.Object3D | null) => { if (m) group.add(m); };
    const [x0, z0, x1, z1] = d.bounds;
    const onBorder = (mx: number, mz: number) => Math.abs(mx - x0) < 1e-3 || Math.abs(mx - x1) < 1e-3 || Math.abs(mz - z0) < 1e-3 || Math.abs(mz - z1) < 1e-3;
    const W1 = [1, 1, 1] as RGB;

    // ground
    { const gb = new GB(); gb.polygon([[[x0, z0], [x1, z0], [x1, z1], [x0, z1]]], -0.01, W1, 1); add(gb.mesh(M.ground)); }
    // flat layers
    const flat = (polys: PolygonRings[] | undefined, y: number, mat: THREE.Material, uv = 1) => {
      if (!polys?.length) return; const gb = new GB(); for (const p of polys) gb.polygon(p, y, W1, uv); add(gb.mesh(mat));
    };
    flat(d.layers.compound, 0.005, M.compound);
    flat(d.layers.park, 0.06, M.grass);
    flat(d.layers.parking, 0.015, M.parking);
    flat(d.layers.major, 0.02, M.asphalt);
    flat(d.layers.minor, 0.022, M.asphaltMinor);
    flat(d.layers.path, 0.07, M.path);
    // water + embankment
    if (d.layers.water?.length) {
      const gb = new GB(); for (const p of d.layers.water) gb.polygon(p, 0.03, W1, 1);
      const wm = gb.mesh(M.useWaterPbr ? M.waterPbr : M.water); if (wm) { wm.receiveShadow = false; wm.userData.water = true; add(wm); }
      const eb = new GB();
      for (const p of d.layers.water) eb.ringWalls(p, 0.03, 0.55, hex(0xbdb5a5), 1, (mx, mz) => !onBorder(mx, mz));
      // ringWalls faces away from water -> flip by building walls that face the water too (double sided embankment cap)
      for (const p of d.layers.water) eb.ringWalls(p.map(r => r.slice().reverse()), 0.03, 0.55, hex(0x9d9585), 1, (mx, mz) => !onBorder(mx, mz));
      add(eb.mesh(M.plain));
    }
    // sidewalks (raised 15 cm, red/white curbs along major roads)
    if (d.layers.sidewalk?.length) {
      const top = new GB(); const curbS = new GB(); const curbP = new GB();
      for (const p of d.layers.sidewalk) {
        top.polygon(p, 0.15, W1, 1);
        curbS.ringWalls(p, 0, 0.15, W1, 1, (mx, mz, nx, nz) => !onBorder(mx, mz) && pointInPolys(mx + nx * 0.8, mz + nz * 0.8, d.layers.major));
        curbP.ringWalls(p, 0, 0.15, W1, 1, (mx, mz, nx, nz) => !onBorder(mx, mz) && !pointInPolys(mx + nx * 0.8, mz + nz * 0.8, d.layers.major));
      }
      const tm = top.mesh(M.sidewalk); add(tm); add(curbS.mesh(M.curb)); add(curbP.mesh(M.curbPlain));
    }
    if (d.layers.median?.length) {
      const gb = new GB(); const w = new GB();
      for (const p of d.layers.median) { gb.polygon(p, 0.22, hex(0x9fb08a), 1); w.ringWalls(p, 0, 0.22, W1, 1, (mx, mz) => !onBorder(mx, mz)); }
      add(gb.mesh(M.plain)); add(w.mesh(M.curb));
    }
    // markings
    {
      const white = new GB(), yellow = new GB();
      for (const mk of d.markings) {
        const pts = mk.pts;
        if (mk.kind === 'center') {
          for (const off of [-0.13, 0.13]) this.strip(yellow, pts, off, 0.1, 0.034, 0, 0);
        } else this.strip(white, pts, 0, 0.14, 0.034, 3, 4);
      }
      // zebra crossings
      for (const c of d.crossings) {
        const dx = c.b[0] - c.a[0], dz = c.b[1] - c.a[1]; const L = Math.hypot(dx, dz); const ux = dx / L, uz = dz / L;
        const ang = Math.atan2(uz, ux);
        for (let s = 0.6; s < L - 0.4; s += 1.0) {
          white.polygon([this.rect(c.a[0] + ux * s, c.a[1] + uz * s, 0.5, c.w, ang)], 0.036, W1, 1);
        }
      }
      add(white.mesh(M.paintWhite, { receive: false })); add(yellow.mesh(M.paintYellow, { receive: false }));
    }

    // buildings: real OSM footprints, generated buildings, and shells of buildings with interiors are kept in separate meshes
    const buildings = new Map<string, BuildingData>();
    type Set8 = { facade: GB; upper: GB; walls: GB; roofs: GB; plain: GB; signs: GB; office: GB; lm: GB; detail: GB };
    const mkSet = (): Set8 => ({ facade: new GB(), upper: new GB(), walls: new GB(), roofs: new GB(), plain: new GB(), signs: new GB(), office: new GB(), lm: new GB(), detail: new GB() });
    const realSet = mkSet(), genSet = mkSet();
    const shellSets = new Map<string, Set8>();
    const over = new GB();
    const overhead: THREE.Mesh[] = [];
    const generated = new THREE.Group(); generated.name = 'generated';
    const shells = new Map<string, THREE.Group>();
    for (const b of d.buildings) {
      buildings.set(b.id, b);
      let S = b.osm ? realSet : genSet;
      if (b.interior) { S = mkSet(); shellSets.set(b.id, S); }
      const { facade, upper, walls, roofs, plain, signs, office, lm } = S;
      for (const g of [facade, upper, walls, roofs, plain, signs, office, lm, over]) g.cur = b.id;
      if (b.kind === 'shophouse') { this.shophouse(b, facade, upper, walls, roofs, signs, plain); S.detail.cur = b.id; this.shophouseDetail(b, S.detail); }
      else if (b.kind === 'station' && b.interior) buildStation(lm, b.poly);      // distant shell; the walk-in station replaces it when loaded
      else if (b.kind === 'station') {
        buildStation(over, b.poly);
        let cx = 0, cz = 0; for (const p of b.poly) { cx += p[0]; cz += p[1]; } cx /= b.poly.length; cz /= b.poly.length;
        for (const e of b.entrances) buildStairs(over, e.door, [e.door[0] + (cx - e.door[0]) * 0.6, e.door[1] + (cz - e.door[1]) * 0.6], 8.2);
      } else if (b.kind === 'tower') {
        let cx = 0, cz = 0; for (const p of b.poly) { cx += p[0]; cz += p[1]; } cx /= b.poly.length; cz /= b.poly.length;
        buildTower(lm, b.poly, cx, cz, true);
      } else if (b.kind === 'chedi') {
        buildChedi(lm, b.center![0], b.center![1], b.width!);
      } else if (b.kind === 'temple') {
        buildTemple(lm, b.center![0], b.center![1], b.length!, b.width!, b.angle!);
      } else this.generic(b, office, roofs, plain);
    }
    over.cur = null; realSet.lm.cur = null;
    if (d.pavilion) buildPavilion(realSet.lm, d.pavilion[0], d.pavilion[1]);
    const emit = (S: Set8, parent: THREE.Object3D) => {
      const bm: [GB, THREE.Material][] = [[S.facade, M.shopfront], [S.upper, M.upper], [S.walls, M.plain], [S.roofs, M.roof], [S.plain, M.plain], [S.signs, M.signs], [S.office, M.wall], [S.lm, M.plain]];
      for (const [g, mat] of bm) { const m = g.mesh(mat, { cast: true, pick: true }); if (m) { parent.add(m); pickables.push(m); } }
      // facade detail (graphics option): not pickable, so tapping a facade still targets the building behind it
      const dm = S.detail.mesh(M.plain, { cast: true }); if (dm) { dm.userData.facadeDetail = true; dm.visible = facadeDetail; parent.add(dm); }
    };
    emit(realSet, group); emit(genSet, generated); group.add(generated);
    for (const [id, S] of shellSets) { const g = new THREE.Group(); g.name = 'shell:' + id; emit(S, g); group.add(g); shells.set(id, g); }
    { const m = over.mesh(M.overhead, { cast: true, pick: true }); if (m) { add(m); pickables.push(m); overhead.push(m); } }

    // BTS viaduct + pillars
    if (d.viaduct.length || d.pillars.length) {
      const gb = new GB(); const C = hex(0xd3cec4), C2 = hex(0xb4aea3);
      const segs: [number, number, number, number][] = [];
      for (const pl of d.viaduct) for (let k = 0; k + 1 < pl.length; k++) {
        const [ax, az] = pl[k], [bx, bz] = pl[k + 1]; const L = Math.hypot(bx - ax, bz - az); if (L < 0.05) continue;
        const ang = Math.atan2(bz - az, bx - ax); const cx = (ax + bx) / 2, cz = (az + bz) / 2;
        gb.box(cx, 9.3, cz, L + 0.4, 1.4, 9.4, ang, C);
        const nx = -Math.sin(ang), nz = Math.cos(ang);
        for (const s of [-1, 1]) gb.box(cx + nx * 4.55 * s, 10.5, cz + nz * 4.55 * s, L + 0.4, 1.0, 0.3, ang, C2);
        for (const s of [-1.6, 1.6]) gb.box(cx + nx * s, 10.05, cz + nz * s, L + 0.4, 0.12, 1.5, ang, hex(0x6b6660));
        segs.push([ax, az, bx, bz]);
      }
      for (const [px, pz] of d.pillars) {
        let ang = 0, bd = Infinity;
        for (const [ax, az, bx, bz] of segs) { const mx = (ax + bx) / 2, mz = (az + bz) / 2; const dd = Math.hypot(mx - px, mz - pz); if (dd < bd) { bd = dd; ang = Math.atan2(bz - az, bx - ax); } }
        gb.cyl(px, pz, 0, 8.6, 1.0, 0.9, 10, C, false);
        gb.box(px, 8.3, pz, 2.2, 1.0, 8.0, ang, C);
      }
      const m = gb.mesh(M.overhead, { cast: true }); add(m); if (m) overhead.push(m);
    }
    // elevated walkways (skywalk)
    if (d.elevated.length) {
      const gb = new GB();
      for (const e of d.elevated) {
        if (e.kind === 'steps') continue;
        for (let k = 0; k + 1 < e.pts.length; k++) {
          const [ax, az] = e.pts[k], [bx, bz] = e.pts[k + 1]; const L = Math.hypot(bx - ax, bz - az); if (L < 0.1) continue;
          const ang = Math.atan2(bz - az, bx - ax); const cx = (ax + bx) / 2, cz = (az + bz) / 2; const nx = -Math.sin(ang), nz = Math.cos(ang);
          gb.box(cx, 6.4, cz, L + 0.2, 0.35, 2.8, ang, hex(0xcfc8bb));
          for (const s of [-1, 1]) gb.box(cx + nx * 1.35 * s, 7.05, cz + nz * 1.35 * s, L + 0.2, 1.0, 0.08, ang, hex(0x7d8a8f));
          gb.box(cx, 9.0, cz, L + 0.2, 0.1, 3.2, ang, hex(0x2c7a54));
        }
      }
      const m = gb.mesh(M.overhead, { cast: true }); add(m); if (m) overhead.push(m);
    }

    // trees (instanced)
    if (!treeGeoms) treeGeoms = makeTreeGeoms();
    if (d.trees.length) {
      const byVar: number[][][] = [[], [], []];
      for (const t of d.trees) byVar[Math.min(2, t[3])].push(t);
      byVar.forEach((list, v) => {
        if (!list.length) return;
        // vegetation density setting: a stable pseudo-random subset (by position hash) is drawn
        list.sort((a, b) => hash(`${a[0]},${a[1]}`) - hash(`${b[0]},${b[1]}`));
        const im = new THREE.InstancedMesh(treeGeoms![v], M.foliage, list.length);
        const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
        list.forEach((t, k) => {
          const r = rng(hash(`${t[0]},${t[1]}`))();
          q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r * Math.PI * 2); s.setScalar(t[2]); p.set(t[0], t[3] === 0 && pointInPolys(t[0], t[1], d.layers.sidewalk) ? 0.15 : 0.05, t[1]);
          im.setMatrixAt(k, m4.compose(p, q, s));
        });
        im.castShadow = true; im.receiveShadow = false; im.userData.treeTotal = list.length; im.userData.treeVariant = v; im.count = Math.max(1, Math.ceil(list.length * treeDensity)); add(im);
      });
    }
    // poles + wires
    if (!poleGeom) poleGeom = makePoleGeom();
    if (d.poles.length) {
      const im = new THREE.InstancedMesh(poleGeom, M.plain, d.poles.length);
      const m4 = new THREE.Matrix4();
      d.poles.forEach((p, k) => { m4.makeTranslation(p[0], 0.15, p[1]); im.setMatrixAt(k, m4); });
      im.castShadow = true; add(im);
    }
    if (d.wires.length) {
      const pts: number[] = [];
      for (const [ax, az, bx, bz] of d.wires) {
        const L = Math.hypot(bx - ax, bz - az); const nx = -(bz - az) / L, nz = (bx - ax) / L;
        const lines: [number, number, number][] = [[8.75, 0.8, 0.5], [8.75, -0.8, 0.55], [8.75, 0, 0.45], [8.05, 0.6, 0.7], [8.05, -0.6, 0.75], [7.2, 0.2, 1.3], [6.9, -0.3, 1.6]];
        for (const [h, off, sag] of lines) {
          const N = 8;
          for (let k = 0; k < N; k++) {
            const t0 = k / N, t1 = (k + 1) / N;
            const y = (t: number) => h + 0.15 - sag * 4 * t * (1 - t) * (L / 32);
            pts.push(ax + (bx - ax) * t0 + nx * off, y(t0), az + (bz - az) * t0 + nz * off, ax + (bx - ax) * t1 + nx * off, y(t1), az + (bz - az) * t1 + nz * off);
          }
        }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      add(new THREE.LineSegments(g, M.wire));
    }
    group.traverse(o => { o.matrixAutoUpdate = false; o.updateMatrix(); });
    return { group, pickables, buildings, water: d.layers.water ?? [], overhead, shells, generated };
  }

  private rect(cx: number, cz: number, lx: number, lz: number, ang: number): [number, number][] {
    const c = Math.cos(ang), s = Math.sin(ang); const hx = lx / 2, hz = lz / 2;
    return [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([x, z]) => [cx + x * c - z * s, cz + x * s + z * c]);
  }
  /** thin strip along polyline, optional dashes */
  private strip(gb: GB, pts: [number, number][], off: number, w: number, y: number, dash: number, gap: number) {
    let acc = 0;
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, az] = pts[k], [bx, bz] = pts[k + 1]; const L = Math.hypot(bx - ax, bz - az); if (L < 1e-3) continue;
      const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz, nz = ux;
      let s = 0;
      while (s < L) {
        let e: number;
        if (dash > 0) {
          const ph = acc % (dash + gap);
          if (ph >= dash) { const skip = Math.min(dash + gap - ph, L - s); s += skip; acc += skip; continue; }
          e = Math.min(L, s + (dash - ph));
        } else e = L;
        const p0x = ax + ux * s + nx * off, p0z = az + uz * s + nz * off, p1x = ax + ux * e + nx * off, p1z = az + uz * e + nz * off;
        gb.polygon([[[p0x - nx * w / 2, p0z - nz * w / 2], [p1x - nx * w / 2, p1z - nz * w / 2], [p1x + nx * w / 2, p1z + nz * w / 2], [p0x + nx * w / 2, p0z + nz * w / 2]]], y, [1, 1, 1], 1);
        acc += e - s; s = e;
      }
    }
  }

  private shophouse(b: BuildingData, facade: GB, upper: GB, walls: GB, roofs: GB, signs: GB, plain: GB) {
    const r = rng(hash(b.id));
    const [f0, f1] = b.front!; const [nx, nz] = b.normal!; const depth = b.depth!; const units = b.units!;
    const lv = b.unitLevels ?? new Array(units).fill(b.levels);
    const fx = (f1[0] - f0[0]) / units, fz = (f1[1] - f0[1]) / units;
    const uw = Math.hypot(fx, fz);
    const tint = PALETTE[(b.palette ?? 0) % PALETTE.length];
    const isStore = b.tag === '7117566089';
    const heights = lv.map(l => GROUND_H + (l - 1) * FLOOR_H);
    for (let k = 0; k < units; k++) {
      const ax = f0[0] + fx * k, az = f0[1] + fz * k, bx = ax + fx, bz = az + fz;
      const h = heights[k];
      const col = r() < 0.6 ? tint : PALETTE[Math.floor(r() * PALETTE.length)];
      // order endpoints so the wall faces +normal
      const faces = (-(bz - az)) * nx + (bx - ax) * nz > 0;
      const [px, pz, qx, qz] = faces ? [ax, az, bx, bz] : [bx, bz, ax, az];
      const storeUnit = isStore && k === Math.floor(units / 2);
      const v = storeUnit ? 2 : Math.floor(r() * FACADE_VARIANTS);
      const u0 = v / FACADE_VARIANTS, u1 = (v + 1) / FACADE_VARIANTS;
      facade.wall(px, pz, qx, qz, 0, GROUND_H, [u0 + 0.002, 0, u1 - 0.002, 1], col);
      const uv = Math.floor(r() * FACADE_VARIANTS);
      for (let f = 1; f < lv[k]; f++) {
        const vv = (uv + (r() < 0.25 ? 1 : 0)) % FACADE_VARIANTS;
        upper.wall(px, pz, qx, qz, GROUND_H + (f - 1) * FLOOR_H, GROUND_H + f * FLOOR_H, [vv / FACADE_VARIANTS + 0.002, 0, (vv + 1) / FACADE_VARIANTS - 0.002, 1], col);
      }
      // back + sides
      const bax = ax - nx * depth, baz = az - nz * depth, bbx = bx - nx * depth, bbz = bz - nz * depth;
      const back: [number, number][] = [[ax, az], [bx, bz], [bbx, bbz], [bax, baz]];
      const dark: RGB = [col[0] * 0.86, col[1] * 0.86, col[2] * 0.86];
      walls.ringWalls([back], 0, h, dark, 1, (mx, mz, wx, wz) => {
        const dotN = wx * nx + wz * nz; if (dotN > 0.7) return false;     // front already done
        if (Math.abs(dotN) < 0.3) {                                        // side wall: only if neighbour lower / end
          const side = (mx - (ax + bx) / 2) * fx + (mz - (az + bz) / 2) * fz > 0 ? 1 : -1;
          const nb = k + side; if (nb >= 0 && nb < units && heights[nb] >= h - 0.01) return false;
        }
        return true;
      });
      // partial side walls above lower neighbours
      for (const side of [-1, 1]) {
        const nb = k + side; if (nb < 0 || nb >= units || heights[nb] >= h - 0.01) continue;
        const ex = side > 0 ? bx : ax, ez = side > 0 ? bz : az; const eb = side > 0 ? [bbx, bbz] : [bax, baz];
        const fs = (-(eb[1] - ez)) * fx * side + (eb[0] - ex) * fz * side > 0;
        if (fs) walls.wall(ex, ez, eb[0], eb[1], heights[nb], h, [0, 0, 1, 1], dark); else walls.wall(eb[0], eb[1], ex, ez, heights[nb], h, [0, 0, 1, 1], dark);
      }
      roofs.polygon([back], h, [0.9, 0.9, 0.88], 0.25);
      // parapet front
      plain.box((ax + bx) / 2 - nx * 0.1, h + 0.35, (az + bz) / 2 - nz * 0.1, uw, 0.7, 0.2, Math.atan2(fz, fx), col);
      // roof clutter: water tank / AC
      if (r() < 0.35) plain.cyl((ax + bx) / 2 - nx * depth * 0.6, (az + bz) / 2 - nz * depth * 0.6, h, h + 1.5, 0.6, 0.6, 8, hex(r() < .5 ? 0x2f6db5 : 0xd9d9d9), true);
      // sign
      const ang = Math.atan2(fz, fx);
      if (storeUnit || r() < 0.72) {
        const si = storeUnit ? STORE_SIGN : Math.floor(r() * 16);
        const su0 = (si % 4) / 4, sv0 = 1 - (Math.floor(si / 4) + 1) / 4;
        const ox = nx * 0.14, oz = nz * 0.14; const inset = 0.15;
        const sx0 = px + (qx - px) / uw * inset + ox, sz0 = pz + (qz - pz) / uw * inset + oz;
        const sx1 = qx - (qx - px) / uw * inset + ox, sz1 = qz - (qz - pz) / uw * inset + oz;
        signs.wall(sx0, sz0, sx1, sz1, GROUND_H + 0.05, GROUND_H + 0.85, [su0 + 0.004, sv0 + 0.006, su0 + 0.246, sv0 + 0.244], [1, 1, 1]);
        plain.box((ax + bx) / 2 + nx * 0.07, GROUND_H + 0.45, (az + bz) / 2 + nz * 0.07, uw - 0.2, 0.84, 0.12, ang, hex(0x444444));
      }
      // awning
      if (storeUnit || r() < 0.5) {
        const c = storeUnit ? hex(0x1f8a8a) : AWNING[Math.floor(r() * AWNING.length)];
        const y0 = GROUND_H - 0.25, y1 = GROUND_H - 0.85, out = 1.5;
        const P0: [number, number, number] = [px + nx * 0.05, y0, pz + nz * 0.05], P1: [number, number, number] = [qx + nx * 0.05, y0, qz + nz * 0.05];
        const Q1: [number, number, number] = [qx + nx * out, y1, qz + nz * out], Q0: [number, number, number] = [px + nx * out, y1, pz + nz * out];
        plain.quad(Q0, Q1, P1, P0, [0, 0, 1, 1], c); plain.quad(Q1, Q0, P0, P1, [0, 0, 1, 1], [c[0] * .7, c[1] * .7, c[2] * .7]);
      }
    }
  }

  /** Thai shophouse (ห้องแถว/ตึกแถว) facade relief: party-wall fins, floor cornices, roller-shutter boxes, window grilles (เหล็กดัด),
   *  balconies, hanging AC condensers and projecting signs. Generic elements placed by rule (not surveyed per building). */
  private shophouseDetail(b: BuildingData, g: GB) {
    const r = rng(hash(b.id + ':detail'));
    const [f0, f1] = b.front!; const [nx, nz] = b.normal!; const units = b.units!;
    const lv = b.unitLevels ?? new Array(units).fill(b.levels);
    const fx = (f1[0] - f0[0]) / units, fz = (f1[1] - f0[1]) / units; const uw = Math.hypot(fx, fz); if (uw < 2) return;
    const tx = fx / uw, tz = fz / uw, ang = Math.atan2(fz, fx);
    const tint = PALETTE[(b.palette ?? 0) % PALETTE.length];
    const sh = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
    const METAL = hex(0x8d9196), DARK = hex(0x3a3d40), WHITE = hex(0xe9e7e1);
    for (let k = 0; k < units; k++) {
      const mx = f0[0] + fx * (k + 0.5), mz = f0[1] + fz * (k + 0.5);
      const at = (s: number, out: number): [number, number] => [mx + tx * s + nx * out, mz + tz * s + nz * out];
      const h = GROUND_H + (lv[k] - 1) * FLOOR_H; const col = sh(tint, 0.94);
      // party-wall fin on the left edge (+ the right edge of the last unit)
      for (const s of k === units - 1 ? [-uw / 2, uw / 2] : [-uw / 2]) { const [x, z] = at(s, 0.14); g.box(x, h / 2, z, 0.3, h, 0.28, ang, col); }
      // cornice at every floor line and under the parapet
      for (let f = 1; f < lv[k]; f++) { const [x, z] = at(0, 0.16); g.box(x, GROUND_H + (f - 1) * FLOOR_H, z, uw, 0.18, 0.32, ang, sh(tint, 1.04)); }
      { const [x, z] = at(0, 0.12); g.box(x, h - 0.06, z, uw, 0.14, 0.24, ang, sh(tint, 1.04)); }
      // roller shutter box over the shop opening
      { const [x, z] = at(0, 0.2); g.box(x, GROUND_H - 0.12, z, uw - 0.4, 0.3, 0.3, ang, METAL); }
      for (let f = 1; f < lv[k]; f++) {
        const y0 = GROUND_H + (f - 1) * FLOOR_H;
        if (f === 1 && r() < 0.3) {
          // balcony: slab + top rail + balusters
          const bw = uw - 0.4; { const [x, z] = at(0, 0.45); g.box(x, y0 + 0.07, z, bw, 0.14, 0.9, ang, sh(tint, 0.98)); }
          { const [x, z] = at(0, 0.86); g.box(x, y0 + 1.05, z, bw, 0.06, 0.06, ang, DARK); }
          for (let s = -bw / 2 + 0.1; s <= bw / 2 - 0.05; s += 0.22) { const [x, z] = at(s, 0.86); g.box(x, y0 + 0.6, z, 0.03, 0.9, 0.03, ang, DARK); }
        } else if (r() < 0.6) {
          // window grille (เหล็กดัด): frame + vertical bars + two rails, in front of the middle of the bay
          const gw = uw * 0.62, ya = y0 + 0.95, yb = y0 + 2.45, c = r() < 0.5 ? DARK : WHITE;
          for (const yy of [ya, (ya + yb) / 2, yb]) { const [x, z] = at(0, 0.1); g.box(x, yy, z, gw, 0.04, 0.04, ang, c); }
          for (let s = -gw / 2; s <= gw / 2 + 0.01; s += gw / Math.max(4, Math.round(gw / 0.2))) { const [x, z] = at(s, 0.1); g.box(x, (ya + yb) / 2, z, 0.025, yb - ya, 0.025, ang, c); }
        }
        if (r() < 0.4) {
          // AC condenser on a bracket
          const s = (r() - 0.5) * (uw - 1.4); const [x, z] = at(s, 0.22);
          g.box(x, y0 + 0.55, z, 0.8, 0.55, 0.3, ang, WHITE);
          const [x2, z2] = at(s - 0.05, 0.38); g.box(x2, y0 + 0.55, z2, 0.42, 0.42, 0.02, ang, sh(WHITE, 0.55));
          const [x3, z3] = at(s, 0.25); g.box(x3, y0 + 0.24, z3, 0.86, 0.04, 0.4, ang, METAL);
        }
      }
      // projecting vertical sign (ป้ายยื่น)
      if (lv[k] >= 2 && r() < 0.28) {
        const c = AWNING[Math.floor(r() * AWNING.length)]; const s = uw / 2 - 0.35;
        const [x, z] = at(s, 0.65); g.box(x, GROUND_H + 1.5, z, 0.14, 2.2, 0.9, ang, c);
        const [x2, z2] = at(s, 0.65); g.box(x2, GROUND_H + 1.5, z2, 0.16, 1.7, 0.6, ang, WHITE);
      }
    }
  }

  private generic(b: BuildingData, office: GB, roofs: GB, plain: GB) {
    const r = rng(hash(b.id));
    const ring = b.poly;
    const lv = Math.max(1, b.levels);
    const house = b.kind === 'house';
    const fh = house ? 3.0 : 3.4; const h = lv * fh;
    const col = house ? PALETTE[Math.floor(r() * PALETTE.length)] : hex(b.kind === 'civic' ? 0xf1ede4 : 0xe6dfd2);
    const v = Math.floor(r() * FACADE_VARIANTS);
    // facade grid: per edge, per floor, segments of ~4 m
    const area = ((): number => { let a = 0; for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; })();
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const [p, q] = area > 0 ? [c, a] : [a, c];
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 0.2) continue;
      const n = Math.max(1, Math.round(L / 4));
      for (let s = 0; s < n; s++) {
        const t0 = s / n, t1 = (s + 1) / n;
        const ax = p[0] + (q[0] - p[0]) * t0, az = p[1] + (q[1] - p[1]) * t0, bx = p[0] + (q[0] - p[0]) * t1, bz = p[1] + (q[1] - p[1]) * t1;
        for (let f = 0; f < lv; f++) {
          const vv = (v + (f === 0 && !house ? 1 : 0)) % FACADE_VARIANTS;
          office.wall(ax, az, bx, bz, f * fh, (f + 1) * fh, [vv / FACADE_VARIANTS + 0.002, 0, (vv + 1) / FACADE_VARIANTS - 0.002, 1], col);
        }
      }
    }
    if (house) {
      // hip roof towards centroid
      let cx = 0, cz = 0; for (const p of ring) { cx += p[0]; cz += p[1]; } cx /= ring.length; cz /= ring.length;
      const rc = hex(r() < 0.5 ? 0xa8503a : 0x5b6b7a);
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], c = ring[(i + 1) % ring.length];
        const [p, q] = area > 0 ? [c, a] : [a, c];
        const pe: [number, number] = [p[0] + (p[0] - cx) * 0.08, p[1] + (p[1] - cz) * 0.08], qe: [number, number] = [q[0] + (q[0] - cx) * 0.08, q[1] + (q[1] - cz) * 0.08];
        roofs.tri([pe[0], h, pe[1]], [qe[0], h, qe[1]], [cx, h + 2.2, cz], [0, 0], [1, 0], [0.5, 1], rc);
      }
    } else {
      roofs.polygon([ring], h, [0.85, 0.85, 0.83], 0.25);
      plain.ringWalls([ring], h, h + 0.8, col, 1);
    }
  }
}
