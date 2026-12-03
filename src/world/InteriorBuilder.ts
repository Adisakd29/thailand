// สร้างโมเดล 3D ของอาคารที่เดินเข้าได้ (ภายนอก + ภายใน) จาก InteriorData
import * as THREE from 'three';
import type { InteriorData, PolygonRings } from '../types';
import { GB, hex, type RGB, type P3 } from './GeomBuilder';
import type { Materials } from './Materials';
import { THAI_FONT } from './Materials';

export interface DoorObj { i: number; kind: string; level: number; c: [number, number]; y: number; leaves: THREE.Object3D[]; slide: [number, number][]; open: number; axis: [number, number]; w: number; }
export interface FloorObj { level: number; y: number; h: number; root: THREE.Group; walls: THREE.Group; ceiling: THREE.Group; slab: THREE.Mesh | null; railings: THREE.Group; }
export interface BuiltInterior {
  root: THREE.Group; exterior: THREE.Group; floors: FloorObj[]; doors: DoorObj[];
  cab: THREE.Group | null; elevatorDoors: { level: number; leaves: THREE.Object3D[]; axis: [number, number]; w: number }[];
  pickFloors: THREE.Mesh[]; pickFurn: THREE.Mesh[]; walls: THREE.Mesh[]; lights: THREE.Mesh[];
  escalators: { mesh: THREE.InstancedMesh; a: [number, number]; b: [number, number]; y0: number; y1: number; n: number; phase: number; w: number }[];
  trains: { root: THREE.Group; track: [number, number][]; cum: number[]; len: number; stopS: number; dir: number; doors: THREE.Mesh[] }[];
  gates: { flaps: THREE.Mesh[]; inst: THREE.InstancedMesh; slots: number[]; base: THREE.Matrix4[]; x: number; z: number; y: number; open: number }[];
}

const WALL_IN: Record<string, RGB> = { store: hex(0xf3f1ea), restaurant: hex(0xf1e3c8), office: hex(0xeef0ea), station: hex(0xe4e8ea), market: hex(0xe8e2d4), shrine: hex(0xb7322a) };
const WALL_OUT: Record<string, RGB> = { store: hex(0xe9e4d8), restaurant: hex(0xd8c4a0), office: hex(0xf2efe6), station: hex(0xd9dee0), market: hex(0xcfc6b2), shrine: hex(0xa62a22) };
const C = {
  steel: hex(0xb9bec4), dark: hex(0x3c4146), wood: hex(0x9a6b42), woodL: hex(0xc49a6c), white: hex(0xf7f7f4), red: hex(0xc8382e), blue: hex(0x2f6db5),
  teal: hex(0x1f8a8a), cream: hex(0xefe6cf), glassF: hex(0x6d7b82), green: hex(0x2e8b57), yellow: hex(0xf2c14e), black: hex(0x1d1f21), cardboard: hex(0xb8895a),
};
const PRODUCT = [0xd84b3f, 0xf2c14e, 0x4d9de0, 0x7bc96f, 0xe86fb0, 0xf08a2c, 0xfaf3e0, 0x8e5cc4, 0x2bb3a3].map(hex);

function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed: number) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function centroid(r: [number, number][]) { let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length] as [number, number]; }
function pip(x: number, z: number, r: [number, number][]) {
  let ins = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; } return ins;
}

/** frame of a furniture rectangle: origin corner 0, u along edge 0->1 (w), v along edge 0->3 (d) */
class FFrame {
  ox: number; oz: number; ux: number; uz: number; vx: number; vz: number; w: number; d: number;
  constructor(cs: [number, number][], public y: number) {
    this.ox = cs[0][0]; this.oz = cs[0][1];
    const ex = cs[1][0] - cs[0][0], ez = cs[1][1] - cs[0][1], fx = cs[3][0] - cs[0][0], fz = cs[3][1] - cs[0][1];
    this.w = Math.hypot(ex, ez); this.d = Math.hypot(fx, fz);
    this.ux = ex / this.w; this.uz = ez / this.w; this.vx = fx / this.d; this.vz = fz / this.d;
  }
  p(u: number, v: number): [number, number] { return [this.ox + this.ux * u + this.vx * v, this.oz + this.uz * u + this.vz * v]; }
  /** box in frame coords (u0..u1 along w, v0..v1 along d, y relative) */
  box(gb: GB, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number, col: RGB) {
    const ring = [this.p(u0, v0), this.p(u1, v0), this.p(u1, v1), this.p(u0, v1)];
    gb.ringWalls([ring], this.y + y0, this.y + y1, col);
    gb.polygon([ring], this.y + y1, col, 1, true);
  }
  /** which local side faces the world direction (sin a, cos a): returns 'u0'|'u1'|'v0'|'v1' */
  side(face: number): 'u0' | 'u1' | 'v0' | 'v1' {
    const fx = Math.sin(face), fz = Math.cos(face);
    const du = fx * this.ux + fz * this.uz, dv = fx * this.vx + fz * this.vz;
    return Math.abs(du) > Math.abs(dv) ? (du > 0 ? 'u1' : 'u0') : (dv > 0 ? 'v1' : 'v0');
  }
}

export class InteriorBuilder {
  floorTex: THREE.CanvasTexture; woodTex: THREE.CanvasTexture;
  floorMat: THREE.MeshStandardMaterial; woodMat: THREE.MeshStandardMaterial; glass: THREE.MeshStandardMaterial; lightMat: THREE.MeshStandardMaterial;
  wallMat: THREE.MeshStandardMaterial; furnMat: THREE.MeshStandardMaterial; doorGlass: THREE.MeshStandardMaterial;
  constructor(private M: Materials) {
    const cv = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const; };
    {
      const [c, x] = cv(256, 256); x.fillStyle = '#e9e7e1'; x.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { x.fillStyle = (i + j) % 2 ? '#dcd9d1' : '#efede8'; x.fillRect(i * 64 + 1, j * 64 + 1, 62, 62); }
      this.floorTex = new THREE.CanvasTexture(c); this.floorTex.wrapS = this.floorTex.wrapT = THREE.RepeatWrapping; this.floorTex.colorSpace = THREE.SRGBColorSpace;
    }
    {
      const [c, x] = cv(256, 256); x.fillStyle = '#a77b4f'; x.fillRect(0, 0, 256, 256);
      const r = rng(5); for (let j = 0; j < 16; j++) { x.fillStyle = `hsl(28,${35 + r() * 10}%,${36 + r() * 10}%)`; x.fillRect(0, j * 16 + 1, 256, 14); }
      this.woodTex = new THREE.CanvasTexture(c); this.woodTex.wrapS = this.woodTex.wrapT = THREE.RepeatWrapping; this.woodTex.colorSpace = THREE.SRGBColorSpace;
    }
    this.floorMat = new THREE.MeshStandardMaterial({ map: this.floorTex, vertexColors: true, roughness: 0.35, metalness: 0.05 });
    this.woodMat = new THREE.MeshStandardMaterial({ map: this.woodTex, vertexColors: true, roughness: 0.6 });
    this.wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    this.furnMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 });
    this.glass = new THREE.MeshStandardMaterial({ color: 0xa9d2e3, transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.3, depthWrite: false, side: THREE.DoubleSide });
    this.doorGlass = this.glass.clone(); this.doorGlass.opacity = 0.35;
    this.lightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4dc, emissiveIntensity: 1.2 });
  }

  build(D: InteriorData): BuiltInterior {
    const root = new THREE.Group(); root.name = 'interior:' + D.id;
    const exterior = new THREE.Group(); exterior.name = 'exterior'; root.add(exterior);
    const floors: FloorObj[] = []; const doors: DoorObj[] = []; const pickFloors: THREE.Mesh[] = []; const pickFurn: THREE.Mesh[] = []; const walls: THREE.Mesh[] = []; const lights: THREE.Mesh[] = [];
    const fp = D.footprint;
    const top = D.ys[D.levels - 1] + D.heights[D.levels - 1];
    const wallIn = WALL_IN[D.kind] ?? WALL_IN.office, wallOut = WALL_OUT[D.kind] ?? WALL_OUT.office;
    const outside = (x: number, z: number) => !pip(x, z, fp);

    for (const F of D.floors) {
      const fg = new THREE.Group(); fg.name = 'floor' + F.level; root.add(fg);
      const wg = new THREE.Group(); wg.position.y = F.y; fg.add(wg);
      const cg = new THREE.Group(); fg.add(cg);
      const rg = new THREE.Group(); fg.add(rg);
      if (F.skip) { floors.push({ level: F.level, y: F.y, h: F.h, root: fg, walls: wg, ceiling: cg, slab: null, railings: rg }); continue; }
      // slab (floor surface) — pickable for click-to-move
      const slab = new GB(); slab.cur = 'floor:' + F.level;
      for (const p of F.slab) slab.polygon(p, F.y, [1, 1, 1], 0.5, true);
      const slabMesh = slab.mesh(D.kind === 'restaurant' && F.level > 0 ? this.woodMat : this.floorMat, { receive: true, pick: true });
      if (slabMesh) { slabMesh.userData.level = F.level; slabMesh.userData.interior = D.id; fg.add(slabMesh); if (F.accessible) pickFloors.push(slabMesh); }
      // slab edge (visible from outside) and ceiling (underside of the floor above / roof)
      const ceil = new GB(); const ceilY = F.y + F.h - 0.02;
      const above = D.floors.find(o => o.level === F.level + 1);
      for (const p of (above ? above.slab : [[fp]])) ceil.polygon(p, ceilY, hex(0xf5f5f2), 0.5, false);
      if (above && D.kind === 'station') for (const p of F.slab) ceil.polygon(p, ceilY, hex(0xf5f5f2), 0.5, false);   // concourse roof over bridges/track band
      const cm = ceil.mesh(this.wallMat); if (cm) cg.add(cm);
      // walls (local y from 0 so the group can be scaled for the cutaway view)
      const H = F.wallH ?? F.h;
      const wIn = new GB(), wOut = new GB();
      for (const p of F.ext) {
        const loc = p;
        wIn.ringWalls(loc, 0, H, wallIn, 1, (mx, mz, nx, nz) => !outside(mx + nx * 0.2, mz + nz * 0.2));
        wOut.ringWalls(loc, 0, H, wallOut, 1, (mx, mz, nx, nz) => outside(mx + nx * 0.2, mz + nz * 0.2));
        wIn.polygon(loc, H, hex(0xd8d4cc), 1, true);
      }
      for (const p of F.int) { wIn.ringWalls(p, 0, H, wallIn, 1); wIn.polygon(p, H, hex(0xd8d4cc), 1, true); }
      // door frames above openings (lintels) for interior doors
      for (const d of D.doors) {
        if (d.level !== F.level || d.kind === 'open') continue;
        const ax = d.b[0] - d.a[0], az = d.b[1] - d.a[1]; const L = Math.hypot(ax, az); const nx = -az / L, nz = ax / L;
        const t = d.ext ? 0.26 : 0.16; const y0 = d.h;
        const ring: [number, number][] = [[d.a[0] - nx * t, d.a[1] - nz * t], [d.b[0] - nx * t, d.b[1] - nz * t], [d.b[0] + nx * t, d.b[1] + nz * t], [d.a[0] + nx * t, d.a[1] + nz * t]];
        if (d.ext) { wOut.ringWalls([ring], y0, H, wallOut, 1); wOut.polygon([ring], H, hex(0xd8d4cc), 1, true); wOut.polygon([ring], y0, wallOut, 1, false); }
        else { wIn.ringWalls([ring], y0, H, wallIn, 1); wIn.polygon([ring], H, hex(0xd8d4cc), 1, true); wIn.polygon([ring], y0, wallIn, 1, false); }
      }
      const shift = (g: GB) => { for (let k = 1; k < g.pos.length; k += 3) g.pos[k] -= 0; };
      shift(wIn);
      const mi = wIn.mesh(this.wallMat, { cast: true, pick: true }); if (mi) { wg.add(mi); walls.push(mi); }
      const mo = wOut.mesh(this.wallMat, { cast: true, pick: true }); if (mo) { wg.add(mo); walls.push(mo); }
      // windows (glass + frames on both faces)
      const win = new GB(); const frames = new GB();
      for (const [a, b] of F.windows) {
        const ax = b[0] - a[0], az = b[1] - a[1]; const L = Math.hypot(ax, az); const nx = -az / L, nz = ax / L;
        const sgn = outside((a[0] + b[0]) / 2 + nx * 0.3, (a[1] + b[1]) / 2 + nz * 0.3) ? 1 : -1;
        const y0 = 0.9, y1 = Math.min(H - 0.5, 2.35);
        for (const off of [0.03, -0.28]) {
          const ox = nx * sgn * off, oz = nz * sgn * off;
          win.quad([a[0] + ox, y0, a[1] + oz], [b[0] + ox, y0, b[1] + oz], [b[0] + ox, y1, b[1] + oz], [a[0] + ox, y1, a[1] + oz], [0, 0, 1, 1], [1, 1, 1]);
          const fr = (x0: number, z0: number, x1: number, z1: number, ya: number, yb: number) => frames.quad([x0 + ox * 1.3, ya, z0 + oz * 1.3], [x1 + ox * 1.3, ya, z1 + oz * 1.3], [x1 + ox * 1.3, yb, z1 + oz * 1.3], [x0 + ox * 1.3, yb, z0 + oz * 1.3], [0, 0, 1, 1], C.dark);
          fr(a[0], a[1], b[0], b[1], y0 - 0.06, y0); fr(a[0], a[1], b[0], b[1], y1, y1 + 0.06);
          const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
          fr(mx - ax / L * 0.03, mz - az / L * 0.03, mx + ax / L * 0.03, mz + az / L * 0.03, y0, y1);
        }
      }
      const gm = win.mesh(this.glass, { receive: false }); if (gm) { gm.renderOrder = 2; wg.add(gm); }
      // frames must face both ways
      const fm = frames.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6 })); if (fm) wg.add(fm);
      // glass shop fronts
      const gl = new GB(); const glf = new GB();
      for (const line of F.glass) {
        for (let k = 0; k + 1 < line.length; k++) {
          const a = line[k], b = line[k + 1];
          gl.quad([a[0], F.y, a[1]], [b[0], F.y, b[1]], [b[0], F.y + 3.0, b[1]], [a[0], F.y + 3.0, a[1]], [0, 0, 1, 1], [1, 1, 1]);
          for (const yy of [F.y, F.y + 3.0]) glf.box((a[0] + b[0]) / 2, yy, (a[1] + b[1]) / 2, Math.hypot(b[0] - a[0], b[1] - a[1]), 0.08, 0.1, Math.atan2(b[1] - a[1], b[0] - a[0]), C.dark);
          glf.box(a[0], F.y + 1.5, a[1], 0.08, 3.0, 0.1, Math.atan2(b[1] - a[1], b[0] - a[0]), C.dark); glf.box(b[0], F.y + 1.5, b[1], 0.08, 3.0, 0.1, Math.atan2(b[1] - a[1], b[0] - a[0]), C.dark);
        }
      }
      const glm = gl.mesh(this.glass, { receive: false }); if (glm) { glm.renderOrder = 2; fg.add(glm); }
      const glfm = glf.mesh(this.furnMat, { cast: true }); if (glfm) fg.add(glfm);
      // ceiling lights per room (emissive panels)
      const lg = new GB();
      for (const r of F.rooms) {
        const [cx, cz] = r.c;
        lg.box(cx, ceilY - 0.03, cz, 1.2, 0.05, 0.3, 0, [1, 1, 1], false);
        if (r.name.startsWith('ทางเดิน') || r.name.startsWith('โถง')) {
          // corridors: a row of lights
          const xs = r.poly.map(p => p[0]), zs = r.poly.map(p => p[1]);
          const L = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
          for (let s = -L / 2 + 3; s < L / 2 - 2; s += 5) {
            const x = cx + (Math.max(...xs) - Math.min(...xs) > Math.max(...zs) - Math.min(...zs) ? s : 0), z = cz + (Math.max(...xs) - Math.min(...xs) > Math.max(...zs) - Math.min(...zs) ? 0 : s);
            if (pip(x, z, r.poly)) lg.box(x, ceilY - 0.03, z, 1.2, 0.05, 0.3, 0, [1, 1, 1], false);
          }
        }
      }
      const lm = lg.mesh(this.lightMat, { receive: false }); if (lm) { cg.add(lm); lights.push(lm); }
      floors.push({ level: F.level, y: F.y, h: F.h, root: fg, walls: wg, ceiling: cg, slab: slabMesh, railings: rg });
    }

    if (D.kind === 'station') this.stationExterior(D, exterior, floors.find(f => f.level === 2)?.root ?? root);
    // roof + parapet + exterior extras
    else {
      const ex = new GB();
      ex.polygon([fp], top, hex(0xb9b5ac), 0.25, true);
      const inner = fp.map(p => p) as [number, number][];
      ex.ringWalls([inner], top, top + 0.8, WALL_OUT[D.kind] ?? WALL_OUT.office, 1);
      // floor slab bands between storeys (outside only)
      for (let f = 1; f < D.levels; f++) {
        const y = D.ys[f];
        ex.ringWalls([fp.map(p => { const [cx, cz] = centroid(fp); const dx = p[0] - cx, dz = p[1] - cz, l = Math.hypot(dx, dz) || 1; return [p[0] + dx / l * 0.04, p[1] + dz / l * 0.04] as [number, number]; })], y - 0.12, y + 0.08, hex(0xc9c3b6), 1);
      }
      if (D.kind === 'shrine' || D.kind === 'market') {
        // pitched roof (shrine: red tiles + golden ridge with upturned ends; market: corrugated sheet)
        const mrr = (() => { let best = 0, ang = 0; for (let k = 0; k < fp.length; k++) { const a = fp[k], b = fp[(k + 1) % fp.length]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L > best) { best = L; ang = Math.atan2(b[1] - a[1], b[0] - a[0]); } } return ang; })();
        const ux = Math.cos(mrr), uz = Math.sin(mrr); let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; const [cx, cz] = centroid(fp);
        for (const p of fp) { const u = (p[0] - cx) * ux + (p[1] - cz) * uz, v = -(p[0] - cx) * uz + (p[1] - cz) * ux; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
        const o = D.kind === 'shrine' ? 0.8 : 0.6; const rise = D.kind === 'shrine' ? (v1 - v0) * 0.35 : (v1 - v0) * 0.18;
        const P = (u: number, v: number, y: number): P3 => [cx + ux * u - uz * v, y, cz + uz * u + ux * v];
        const col = D.kind === 'shrine' ? hex(0xb5342a) : hex(0x9aa3a8), vm = (v0 + v1) / 2;
        for (const [va, vb] of [[v0 - o, vm], [v1 + o, vm]] as [number, number][]) {
          const a = P(u0 - o, va, top), b = P(u1 + o, va, top), c = P(u1 + o, vb, top + rise), d = P(u0 - o, vb, top + rise);
          ex.quad(a, b, c, d, [0, 0, 1, 1], col); ex.quad(b, a, d, c, [0, 0, 1, 1], col);
        }
        if (D.kind === 'shrine') {
          const gold = hex(0xd4a72c); const r0 = P(u0 - o, vm, top + rise), r1 = P(u1 + o, vm, top + rise);
          ex.box((r0[0] + r1[0]) / 2, top + rise + 0.12, (r0[2] + r1[2]) / 2, (u1 - u0) + 2 * o, 0.25, 0.3, mrr, gold);
          for (const e of [r0, r1]) ex.box(e[0], top + rise + 0.45, e[2], 0.35, 0.7, 0.3, mrr, gold);
        }
      } else if (Math.random() < 2) {
        const [cx, cz] = centroid(fp);
        ex.cyl(cx + 1.5, cz + 1.5, top, top + 1.6, 0.7, 0.7, 10, hex(0x2f6db5), true);
      }
      const m = ex.mesh(this.wallMat, { cast: true }); if (m) exterior.add(m);
      this.facadeExtras(D, exterior);
    }

    // doors
    D.doors.forEach((d, i) => {
      if (d.kind === 'open' || d.kind === 'elevator') {
        if (d.kind === 'open') {
          // folding steel shutters pushed to both sides of the opening
          const gb = new GB(); const ax = d.b[0] - d.a[0], az = d.b[1] - d.a[1]; const L = Math.hypot(ax, az); const ux = ax / L, uz = az / L;
          for (const [p, s] of [[d.a, 1], [d.b, -1]] as [[number, number], number][]) {
            for (let k = 0; k < 5; k++) gb.box(p[0] + ux * s * (0.06 + k * 0.05), d.y + d.h / 2, p[1] + uz * s * (0.06 + k * 0.05), 0.04, d.h, 0.14, Math.atan2(uz, ux) + Math.PI / 2, C.steel);
          }
          const m = gb.mesh(this.furnMat, { cast: true }); if (m) root.add(m);
        }
        return;
      }
      const ax = d.b[0] - d.a[0], az = d.b[1] - d.a[1]; const L = Math.hypot(ax, az); const ux = ax / L, uz = az / L;
      const leaves: THREE.Object3D[] = []; const slide: [number, number][] = [];
      const ang = -Math.atan2(uz, ux);
      if (d.kind === 'slide') {
        for (const s of [-1, 1]) {
          const g = new THREE.Group();
          const glass = new THREE.Mesh(new THREE.BoxGeometry(L / 2, d.h, 0.04), this.doorGlass);
          const frame = new THREE.Mesh(new THREE.BoxGeometry(L / 2, 0.08, 0.06), new THREE.MeshStandardMaterial({ color: 0x3c4146 }));
          frame.position.y = d.h / 2; const frame2 = frame.clone(); frame2.position.y = -d.h / 2;
          g.add(glass, frame, frame2);
          const bx = d.c[0] + ux * s * L / 4, bz = d.c[1] + uz * s * L / 4;
          g.position.set(bx, d.y + d.h / 2, bz); g.rotation.y = ang; root.add(g); leaves.push(g); slide.push([bx, bz]);
        }
      } else {
        const pivot = new THREE.Group(); pivot.position.set(d.a[0], d.y, d.a[1]); pivot.rotation.y = ang;
        const col = d.kind === 'swing' ? 0xb8bec4 : 0x8a5a35;
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(L - 0.06, d.h - 0.04, 0.05), new THREE.MeshStandardMaterial({ color: col, roughness: 0.6, metalness: d.kind === 'swing' ? 0.5 : 0 }));
        leaf.position.set((L - 0.06) / 2 + 0.03, (d.h - 0.04) / 2, 0); leaf.castShadow = true;
        const knob = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), new THREE.MeshStandardMaterial({ color: 0xd8c27a, metalness: 0.8, roughness: 0.3 }));
        knob.position.set(L - 0.18, 1.0, 0.05);
        if (d.kind !== 'swing') leaf.add(knob);
        pivot.add(leaf); root.add(pivot); leaves.push(pivot);
      }
      doors.push({ i, kind: d.kind, level: d.level, c: d.c, y: d.y, leaves, slide, open: 0, axis: [ux, uz], w: L });
    });

    // stairs + railings
    const escalators: BuiltInterior['escalators'] = [];
    for (const st of D.stairs) {
      if (st.kind === 'escalator') { escalators.push(this.escalator(st, floors.find(f => f.level === st.from_)?.root ?? root)); continue; }
      const gb = new GB(); const ax = st.b[0] - st.a[0], az = st.b[1] - st.a[1]; const L = Math.hypot(ax, az); const ux = ax / L, uz = az / L; const nx = -uz, nz = ux;
      const n = Math.max(8, Math.round((st.y1 - st.y0) / 0.17)); const rise = (st.y1 - st.y0) / n, run = L / n; const ang = Math.atan2(uz, ux);
      for (let k = 0; k < n; k++) {
        const cx = st.a[0] + ux * run * (k + 0.5), cz = st.a[1] + uz * run * (k + 0.5);
        gb.box(cx, st.y0 + rise * (k + 0.5), cz, run + 0.01, rise, st.w - 0.04, ang, k % 2 ? hex(0xd6d2c8) : hex(0xcbc6ba));
        gb.box(cx + ux * run * 0.45, st.y0 + rise * (k + 1) + 0.005, cz + uz * run * 0.45, 0.04, 0.012, st.w - 0.06, ang, C.dark);   // nosing
      }
      // stringers + handrails
      for (const s of [-1, 1]) {
        const ox = nx * s * st.w / 2, oz = nz * s * st.w / 2;
        const p0: P3 = [st.a[0] + ox, st.y0, st.a[1] + oz], p1: P3 = [st.b[0] + ox, st.y1, st.b[1] + oz];
        const q = (h0: number, h1: number, col: RGB) => { gb.quad([p0[0], p0[1] + h0, p0[2]], [p1[0], p1[1] + h0, p1[2]], [p1[0], p1[1] + h1, p1[2]], [p0[0], p0[1] + h1, p0[2]], [0, 0, 1, 1], col);
          gb.quad([p1[0], p1[1] + h0, p1[2]], [p0[0], p0[1] + h0, p0[2]], [p0[0], p0[1] + h1, p0[2]], [p1[0], p1[1] + h1, p1[2]], [0, 0, 1, 1], col); };
        q(-0.25, 0.12, hex(0xb7b1a5)); q(0.88, 0.95, C.wood);
        for (let k = 0; k <= n; k += 3) {
          const t = k / n; gb.box(p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t + 0.45, p0[2] + (p1[2] - p0[2]) * t, 0.04, 0.9, 0.04, 0, C.dark);
        }
      }
      const m = gb.mesh(this.furnMat, { cast: true, pick: true }); if (m) { const fo = floors.find(f => f.level === st.from_); (fo?.root ?? root).add(m); }
      // railing around the opening on the floor above (except the arrival end)
      const fo1 = floors.find(f => f.level === st.from_ + 1);
      if (fo1) {
        const rg = new GB(); const y = st.y1; const hw = st.w / 2 + 0.05;
        const c0: [number, number] = [st.a[0] + nx * hw, st.a[1] + nz * hw], c1: [number, number] = [st.b[0] + nx * hw, st.b[1] + nz * hw];
        const c2: [number, number] = [st.b[0] - nx * hw, st.b[1] - nz * hw], c3: [number, number] = [st.a[0] - nx * hw, st.a[1] - nz * hw];
        for (const [p, q] of [[c0, c1], [c3, c2], [c0, c3]] as [[number, number], [number, number]][]) {
          const Lr = Math.hypot(q[0] - p[0], q[1] - p[1]);
          rg.box((p[0] + q[0]) / 2, y + 0.95, (p[1] + q[1]) / 2, Lr, 0.06, 0.06, Math.atan2(q[1] - p[1], q[0] - p[0]), C.wood);
          rg.box((p[0] + q[0]) / 2, y + 0.45, (p[1] + q[1]) / 2, Lr, 0.85, 0.02, Math.atan2(q[1] - p[1], q[0] - p[0]), hex(0x9fb3bb));
        }
        const rm = rg.mesh(this.furnMat, { cast: true }); if (rm) fo1.railings.add(rm);
      }
    }

    // elevator: cab + landing doors + call panels
    let cab: THREE.Group | null = null; const elevatorDoors: BuiltInterior['elevatorDoors'] = [];
    if (D.elevator) {
      const E = D.elevator; cab = new THREE.Group(); cab.name = 'cab';
      const gb = new GB(); const s = 1.9;
      const fx = Math.sin(E.face), fz = Math.cos(E.face);
      gb.polygon([[[-s / 2, -s / 2], [s / 2, -s / 2], [s / 2, s / 2], [-s / 2, s / 2]]], 0.02, hex(0x8a8f94), 1, true);
      gb.polygon([[[-s / 2, -s / 2], [s / 2, -s / 2], [s / 2, s / 2], [-s / 2, s / 2]]], 2.45, hex(0xf1f1ee), 1, false);
      const wallsCab: [number, number, number, number][] = [[-s / 2, -s / 2, s / 2, -s / 2], [s / 2, -s / 2, s / 2, s / 2], [s / 2, s / 2, -s / 2, s / 2], [-s / 2, s / 2, -s / 2, -s / 2]];
      for (const [x0, z0, x1, z1] of wallsCab) {
        const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2; if (mx * fx + mz * fz > 0.5) continue;   // open on the door side
        gb.quad([x1, 0, z1], [x0, 0, z0], [x0, 2.45, z0], [x1, 2.45, z1], [0, 0, 1, 1], hex(0xc7ccd1));
      }
      gb.box(-fx * 0.0 + fz * 0.85, 1.05, -fz * 0.0 - fx * 0.85, 0.05, 0.05, 1.4, Math.atan2(fz, fx), C.steel);
      const cm = gb.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, metalness: 0.4, roughness: 0.4 }), { cast: false }); if (cm) cab.add(cm);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.04, 1.0), this.lightMat); lamp.position.y = 2.42; cab.add(lamp);
      cab.position.set(E.cab[0], E.ys[0], E.cab[1]); root.add(cab);
      const dirx = Math.cos(E.face), dirz = -Math.sin(E.face);   // door axis = perpendicular to facing
      E.floors.forEach((lv, k) => {
        const y = E.ys[k]; const leaves: THREE.Object3D[] = [];
        for (const sgn of [-1, 1]) {
          const leaf = new THREE.Mesh(new THREE.BoxGeometry(E.w / 2, 2.2, 0.05), new THREE.MeshStandardMaterial({ color: 0xc0c6cc, metalness: 0.7, roughness: 0.3 }));
          leaf.position.set(E.door[0] + dirx * sgn * E.w / 4, y + 1.1, E.door[1] + dirz * sgn * E.w / 4); leaf.rotation.y = Math.atan2(-dirz, dirx);
          leaf.userData.base = [leaf.position.x, leaf.position.z, sgn]; root.add(leaf); leaves.push(leaf);
        }
        const panel = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.25, 0.04), new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0x335577, emissiveIntensity: 0.6 }));
        panel.position.set(E.door[0] + dirx * (E.w / 2 + 0.35) + fx * 0.05, y + 1.2, E.door[1] + dirz * (E.w / 2 + 0.35) + fz * 0.05); panel.rotation.y = E.face; root.add(panel);
        elevatorDoors.push({ level: lv, leaves, axis: [dirx, dirz], w: E.w });
      });
    }

    // furniture
    const byLevel = new Map<number, GB>();
    D.furniture.forEach((it, idx) => {
      let gb = byLevel.get(it.level); if (!gb) { gb = new GB(); byLevel.set(it.level, gb); }
      gb.cur = 'furn:' + idx;
      this.furniture(gb, it, D.kind, idx);
    });
    for (const [lv, gb] of byLevel) {
      const m = gb.mesh(this.furnMat, { cast: true, pick: true });
      if (m) { m.userData.level = lv; m.userData.interior = D.id; (floors.find(f => f.level === lv)?.root ?? root).add(m); pickFurn.push(m); }
    }
    // bridges (station skywalks): railings, roof, columns
    for (const br of D.bridges ?? []) this.bridge(br, D, floors.find(f => f.level === br.level)?.root ?? root);
    const trains = D.kind === 'station' ? this.trains(D, root) : [];
    const gates: BuiltInterior['gates'] = [];
    const gf = D.furniture.filter(f => f.t === 'gate');
    if (gf.length) {
      const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.03, 0.5, 0.42), new THREE.MeshStandardMaterial({ color: 0xd64545 }), gf.length * 2); im.frustumCulled = false;
      const m4 = new THREE.Matrix4(); let k = 0;
      gf.forEach(f => {
        const ff = new FFrame(f.corners, f.y); const slots: number[] = []; const mats: THREE.Matrix4[] = [];
        for (const s of [-1, 1]) {
          const [x, z] = ff.p(ff.w / 2, s < 0 ? -0.2 : ff.d + 0.2);
          m4.compose(new THREE.Vector3(x, f.y + 0.75, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(ff.ux, ff.uz)), new THREE.Vector3(1, 1, 1));
          im.setMatrixAt(k, m4); slots.push(k); mats.push(m4.clone()); k++;
        }
        const [cx, cz] = ff.p(ff.w / 2, ff.d / 2); gates.push({ flaps: [], inst: im, slots, base: mats, x: cx, z: cz, y: f.y, open: 0 });
      });
      root.add(im);
    }
    return { root, exterior, floors, doors, cab, elevatorDoors, pickFloors, pickFurn, walls, lights, escalators, trains, gates };
  }


  /** หลังคาชานชาลา ป้ายชื่อสถานี เสาตอม่อ (สถานียกระดับ) */
  private stationExterior(D: InteriorData, g: THREE.Group, root: THREE.Group) {
    const ex = new GB(); const fp = D.footprint; const [cx, cz] = centroid(fp);
    const top = D.ys[2] + D.heights[2];
    const big = fp.map(p => [cx + (p[0] - cx) * 1.03, cz + (p[1] - cz) * 1.03] as [number, number]);
    ex.polygon([big], top, hex(0xe9eef1), 0.25, true);
    ex.polygon([big], top - 0.02, hex(0xc3ccd2), 0.02, false);
    ex.ringWalls([big], top - 0.25, top + 0.3, hex(0x2c7a54), 1);
    // columns under the concourse (outside the carriageway centre is unknown: columns only along the long edges)
    const S = D.station!; const W = (u: number, v: number): [number, number] => [S.c[0] + S.u[0] * u + S.v[0] * v, S.c[1] + S.u[1] * u + S.v[1] * v];
    for (let u = S.umin + 8; u < S.umax - 4; u += 16) for (const v of [S.vmin + 1.2, S.vmax - 1.2]) { const [x, z] = W(u, v); ex.box(x, D.ys[1] / 2, z, 1.1, D.ys[1], 1.1, 0, hex(0xcfc9be)); }
    // platform roof columns
    for (let u = S.umin + 6; u < S.umax - 4; u += 12) for (const v of [S.vmin + 0.7, S.vmax - 0.7]) { const [x, z] = W(u, v); ex.box(x, (D.ys[2] + top) / 2, z, 0.35, top - D.ys[2], 0.35, 0, C.dark); }
    // slab edge bands
    for (const y of [D.ys[1], D.ys[2]]) ex.ringWalls([fp.map(p => [cx + (p[0] - cx) * 1.003, cz + (p[1] - cz) * 1.003] as [number, number])], y - 0.6, y + 0.1, hex(0xdad5cc), 1);
    const m = ex.mesh(this.wallMat, { cast: true }); if (m) g.add(m);
    // track bed between the platforms + yellow safety line on the platform edges (always visible)
    const tb = new GB(); const ty = S.trackY ?? 10; const vin = (S.vmax - S.vmin) / 2 - S.pw;
    const band = [W(S.umin, -vin), W(S.umax, -vin), W(S.umax, vin), W(S.umin, vin)];
    tb.polygon([band], ty, hex(0x8f8a80), 0.6, true);
    for (const v of [-2.75, -1.25, 1.25, 2.75]) tb.box(...W(0, v * Math.min(1, vin / 3.6)).flatMap((q, i) => i === 0 ? [q, ty + 0.12] : [q]) as [number, number, number], S.umax - S.umin, 0.12, 0.1, Math.atan2(S.u[1], S.u[0]), C.steel);
    for (const sv of [-1, 1]) {
      const v = sv * (vin + 0.35); tb.box(...W(0, v).flatMap((q, i) => i === 0 ? [q, D.ys[2] + 0.01] : [q]) as [number, number, number], S.umax - S.umin - 1, 0.02, 0.3, Math.atan2(S.u[1], S.u[0]), C.yellow);
    }
    const tm = tb.mesh(this.wallMat, { receive: true }); if (tm) root.add(tm);
    // name boards on both long sides
    const c = document.createElement('canvas'); c.width = 1024; c.height = 160; const x = c.getContext('2d')!;
    x.fillStyle = '#2c7a54'; x.fillRect(0, 0, 1024, 160); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `bold 72px ${THAI_FONT}`; x.fillText('ปากน้ำ  Pak Nam', 512, 70, 990); x.font = `24px ${THAI_FONT}`; x.fillText('ป้ายและผังภายในเป็นแบบจำลอง (Procedural)', 512, 135, 990);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.2, side: THREE.DoubleSide });
    for (const sv of [-1, 1]) {
      const v = sv > 0 ? S.vmax + 0.35 : S.vmin - 0.35; const [px, pz] = W(0, v);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.9), mat);
      sign.position.set(px, D.ys[2] - 1.6, pz); sign.rotation.y = Math.atan2(S.v[0] * sv, S.v[1] * sv); g.add(sign);
    }
    void root;
  }

  /** บันไดเลื่อน: โครงสแตนเลส ราวยาง และขั้นบันไดที่เคลื่อนที่จริง (InstancedMesh) */
  private escalator(st: InteriorData['stairs'][number], parent: THREE.Object3D) {
    const gb = new GB(); const ax = st.b[0] - st.a[0], az = st.b[1] - st.a[1]; const L = Math.hypot(ax, az); const ux = ax / L, uz = az / L; const nx = -uz, nz = ux;
    const ang = Math.atan2(uz, ux);
    for (const s of [-1, 1]) {
      const ox = nx * s * (st.w / 2), oz = nz * s * (st.w / 2);
      const p0: P3 = [st.a[0] + ox, st.y0, st.a[1] + oz], p1: P3 = [st.b[0] + ox, st.y1, st.b[1] + oz];
      const q = (h0: number, h1: number, col: RGB, inset = 0) => {
        const ix = -nx * s * inset, iz = -nz * s * inset;
        gb.quad([p0[0] + ix, p0[1] + h0, p0[2] + iz], [p1[0] + ix, p1[1] + h0, p1[2] + iz], [p1[0] + ix, p1[1] + h1, p1[2] + iz], [p0[0] + ix, p0[1] + h1, p0[2] + iz], [0, 0, 1, 1], col);
        gb.quad([p1[0] + ix, p1[1] + h0, p1[2] + iz], [p0[0] + ix, p0[1] + h0, p0[2] + iz], [p0[0] + ix, p0[1] + h1, p0[2] + iz], [p1[0] + ix, p1[1] + h1, p1[2] + iz], [0, 0, 1, 1], col);
      };
      q(-0.6, 0.15, C.steel); q(0.15, 0.95, hex(0xaed3df), 0.05); q(0.95, 1.05, C.black, 0.05);
    }
    // underside truss
    const nU = 8; for (let k = 0; k < nU; k++) { const t = (k + 0.5) / nU; gb.box(st.a[0] + ax * t, st.y0 + (st.y1 - st.y0) * t - 0.45, st.a[1] + az * t, L / nU + 0.02, 0.5, st.w, ang, C.steel); }
    for (const [p, y] of [[st.a, st.y0], [st.b, st.y1]] as [[number, number], number][]) gb.box(p[0], y + 0.01, p[1], 0.9, 0.02, st.w - 0.1, ang, hex(0x8a8f94));
    const m = gb.mesh(this.furnMat, { cast: true, pick: true }); if (m) parent.add(m);
    const n = Math.max(10, Math.round(L / 0.4));
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.4, 0.05, st.w - 0.15), new THREE.MeshStandardMaterial({ color: 0x5c6166, metalness: 0.6, roughness: 0.4 }), n);
    im.frustumCulled = false; parent.add(im);
    return { mesh: im, a: st.a, b: st.b, y0: st.y0, y1: st.y1, n, phase: 0, w: st.w };
  }

  /** สะพานทางเดินเชื่อมสถานี: ราวกันตก หลังคา เสา */
  private bridge(br: NonNullable<InteriorData['bridges']>[number], D: InteriorData, parent: THREE.Object3D) {
    const gb = new GB(); const y = br.y;
    for (let k = 0; k + 1 < br.pts.length; k++) {
      const a = br.pts[k], b = br.pts[k + 1]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.3) continue;
      const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, nx = -uz, nz = ux; const ang = Math.atan2(uz, ux);
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      if (pip(mx, mz, D.footprint)) continue;
      gb.box(mx, y - 0.35, mz, L + 0.1, 0.7, br.w + 0.2, ang, hex(0xd3cec4));
      for (const s of [-1, 1]) {
        const ox = nx * s * (br.w / 2 + 0.05), oz = nz * s * (br.w / 2 + 0.05);
        gb.box(mx + ox, y + 0.5, mz + oz, L, 1.0, 0.05, ang, hex(0x9fb3bb)); gb.box(mx + ox, y + 1.05, mz + oz, L, 0.08, 0.1, ang, C.steel);
      }
      gb.box(mx, y + 3.0, mz, L + 0.4, 0.12, br.w + 0.8, ang, hex(0x2c7a54));
      for (const s of [-1, 1]) for (const t of [0.15, 0.85]) gb.box(a[0] + ux * L * t + nx * s * (br.w / 2 + 0.25), y + 1.5, a[1] + uz * L * t + nz * s * (br.w / 2 + 0.25), 0.1, 3.0, 0.1, 0, C.dark);
    }
    for (let k = 1; k + 1 < br.pts.length; k++) { const p = br.pts[k]; if (!pip(p[0], p[1], D.footprint)) gb.box(p[0], (y - 0.7) / 2, p[1], 0.7, y - 0.7, 0.7, 0, hex(0xcfc9be)); }
    const m = gb.mesh(this.wallMat, { cast: true, pick: true }); if (m) parent.add(m);
  }

  /** ขบวนรถไฟฟ้า (ภาพ) วิ่งบนรางยกระดับตามเส้นทาง OSM แล้วจอดที่ชานชาลา */
  private trains(D: InteriorData, root: THREE.Group) {
    const S = D.station!; const out: BuiltInterior['trains'] = [];
    (S.tracks ?? []).forEach((tr, i) => {
      const cum = [0]; for (let k = 1; k < tr.length; k++) cum.push(cum[k - 1] + Math.hypot(tr[k][0] - tr[k - 1][0], tr[k][1] - tr[k - 1][1]));
      const len = cum[cum.length - 1];
      // stop at the point of the track nearest the station centre
      let best = 0, bd = 1e9; for (let s = 0; s < len; s += 1) { const p = this.trackAt(tr, cum, s); const d = Math.hypot(p[0] - S.c[0], p[1] - S.c[1]); if (d < bd) { bd = d; best = s; } }
      const g = new THREE.Group(); g.name = 'train' + i; const doors: THREE.Mesh[] = [];
      const body = new GB(); const carL = 21.5, nCar = 3;
      for (let c = 0; c < nCar; c++) {
        const z0 = (c - (nCar - 1) / 2) * (carL + 0.6);
        body.box(0, 1.85, z0, 3.1, 3.3, carL, 0, hex(0xf4f5f2));
        body.box(0, 2.3, z0, 3.12, 0.9, carL - 1.0, 0, hex(0x23313a));
        body.box(0, 0.95, z0, 3.14, 0.25, carL, 0, hex(0x2c7a54));
        body.box(0, 3.55, z0, 2.6, 0.2, carL - 1, 0, hex(0xd8dcdf));
        for (let k = 0; k < 4; k++) for (const s of [-1, 1]) body.box(s * 1.57, 1.3, z0 - carL / 2 + 2.7 + k * 5.4, 0.04, 2.0, 1.4, 0, hex(0x3a4a55));
      }
      for (const s of [-1, 1]) body.box(s * 0.9, 2.2, s * ((nCar * (carL + 0.6)) / 2 - 0.1), 0.5, 0.3, 0.05, 0, [1, 0.95, 0.8]);
      const m = body.mesh(this.furnMat, { cast: true }); if (m) g.add(m);
      g.visible = false; root.add(g);
      out.push({ root: g, track: tr, cum, len, stopS: best, dir: i % 2 ? -1 : 1, doors });
    });
    return out;
  }
  trackAt(tr: [number, number][], cum: number[], s: number): [number, number, number] {
    s = Math.max(0, Math.min(cum[cum.length - 1], s)); let k = 1; while (k < cum.length - 1 && cum[k] < s) k++;
    const t = (s - cum[k - 1]) / ((cum[k] - cum[k - 1]) || 1); const a = tr[k - 1], b = tr[k];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[0] - a[0], b[1] - a[1])];
  }

  private facadeExtras(D: InteriorData, g: THREE.Group) {
    const door = D.doors.find(d => d.ext); if (!door) return;
    const ax = door.b[0] - door.a[0], az = door.b[1] - door.a[1]; const L = Math.hypot(ax, az); const ux = ax / L, uz = az / L;
    let nx = -uz, nz = ux;
    if (pip(door.c[0] + nx * 0.6, door.c[1] + nz * 0.6, D.footprint)) { nx = -nx; nz = -nz; }   // outward
    const text = D.kind === 'store' ? 'ร้านสะดวกซื้อ 24 ชม.' : D.kind === 'restaurant' ? 'ร้านอาหาร · อาหารทะเล' : D.kind === 'market' ? 'ตลาดสด' : D.name;
    const sub = D.kind === 'office' ? 'ภายในจำลอง (Procedural)' : 'ภายในจำลอง';
    const bg = D.kind === 'store' ? '#1f8a8a' : D.kind === 'restaurant' ? '#b5342a' : D.kind === 'shrine' ? '#8b1a1a' : D.kind === 'market' ? '#2e6b3a' : '#1d3557';
    const c = document.createElement('canvas'); c.width = 1024; c.height = 192; const x = c.getContext('2d')!;
    x.fillStyle = bg; x.fillRect(0, 0, 1024, 192); x.fillStyle = '#f2c14e'; x.fillRect(0, 160, 1024, 32);
    x.fillStyle = '#fff'; x.font = `bold 88px ${THAI_FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 512, 78, 980);
    x.fillStyle = '#3a2a00'; x.font = `26px ${THAI_FONT}`; x.fillText(sub, 512, 177, 980);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const w = D.kind === 'office' ? 9 : Math.min(7.8, L * 2.6), h = w * 192 / 1024;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.15 }));
    const y = door.y + (D.kind === 'office' ? 3.0 : 3.25) + h / 2;
    sign.position.set(door.c[0] + nx * 0.32, y, door.c[1] + nz * 0.32); sign.rotation.y = Math.atan2(nx, nz);
    sign.userData.sign = true; g.add(sign);
    if (D.kind !== 'office') {
      // awning over the front
      const gb = new GB(); const span = Math.min(8.2, L * 3); const col = D.kind === 'store' ? hex(0x1f8a8a) : hex(0xc23b32);
      const p0x = door.c[0] - ux * span / 2, p0z = door.c[1] - uz * span / 2, p1x = door.c[0] + ux * span / 2, p1z = door.c[1] + uz * span / 2;
      const y0 = door.y + 3.05, y1 = door.y + 2.55, o = 1.5;
      gb.quad([p0x + nx * o, y1, p0z + nz * o], [p1x + nx * o, y1, p1z + nz * o], [p1x + nx * 0.3, y0, p1z + nz * 0.3], [p0x + nx * 0.3, y0, p0z + nz * 0.3], [0, 0, 1, 1], col);
      gb.quad([p1x + nx * o, y1, p1z + nz * o], [p0x + nx * o, y1, p0z + nz * o], [p0x + nx * 0.3, y0, p0z + nz * 0.3], [p1x + nx * 0.3, y0, p1z + nz * 0.3], [0, 0, 1, 1], [col[0] * .7, col[1] * .7, col[2] * .7]);
      const m = gb.mesh(this.wallMat, { cast: true }); if (m) g.add(m);
    }
  }

  private furniture(gb: GB, it: InteriorData['furniture'][number], kind: string, idx: number) {
    const F = new FFrame(it.corners, it.y); const w = F.w, d = F.d, h = it.h; const r = rng(hash(it.t + idx));
    const face = it.face !== undefined ? F.side(it.face) : 'v0';
    const products = (u0: number, u1: number, v0: number, v1: number, y: number, shelfH: number) => {
      const along = u1 - u0 > v1 - v0;
      const L = along ? u1 - u0 : v1 - v0; let s = 0.03;
      while (s < L - 0.08) {
        const bw = 0.08 + r() * 0.12, bh = shelfH * (0.45 + r() * 0.45); const col = PRODUCT[Math.floor(r() * PRODUCT.length)];
        if (along) F.box(gb, u0 + s, u0 + s + bw, v0 + 0.03, v1 - 0.03, y, y + bh, col); else F.box(gb, u0 + 0.03, u1 - 0.03, v0 + s, v0 + s + bw, y, y + bh, col);
        s += bw + 0.015;
      }
    };
    switch (it.t) {
      case 'wallshelf': case 'gondola': {
        F.box(gb, 0, w, 0, d, 0, 0.12, C.dark);
        const back = it.t === 'gondola';
        if (back) F.box(gb, w * 0.47, w * 0.53, 0, d, 0.12, h, C.white); else {
          if (face === 'u1') F.box(gb, 0, 0.05, 0, d, 0, h, C.white); else if (face === 'u0') F.box(gb, w - 0.05, w, 0, d, 0, h, C.white);
          else if (face === 'v1') F.box(gb, 0, w, 0, 0.05, 0, h, C.white); else F.box(gb, 0, w, d - 0.05, d, 0, h, C.white);
        }
        for (let k = 0; k < 4; k++) {
          const y = 0.15 + k * (h - 0.2) / 4;
          F.box(gb, 0, w, 0, d, y - 0.02, y, C.steel);
          products(back ? 0 : 0.06, back ? w * 0.46 : w, 0, d, y, (h - 0.2) / 4 - 0.05);
          if (back) products(w * 0.54, w, 0, d, y, (h - 0.2) / 4 - 0.05);
        }
        F.box(gb, 0, w, 0, d, h - 0.02, h, C.teal);
        break;
      }
      case 'fridge': {
        F.box(gb, 0, w, 0, d, 0, h, hex(0x2a2f33));
        // glass doors on the face side with bottles behind
        const n = Math.max(2, Math.round(w / 0.75));
        for (let k = 0; k < n; k++) {
          const u0 = k * w / n + 0.04, u1 = (k + 1) * w / n - 0.04;
          for (let s = 0; s < 4; s++) {
            const y = 0.25 + s * 0.42;
            for (let b = 0; b < 5; b++) {
              const uu = u0 + (b + 0.5) * (u1 - u0) / 5; const col = PRODUCT[Math.floor(r() * PRODUCT.length)];
              const vv = face === 'v1' ? d + 0.001 : -0.001;
              F.box(gb, uu - 0.04, uu + 0.04, face === 'v1' ? d - 0.02 : 0, face === 'v1' ? d + 0.03 : 0.02, y, y + 0.28, col);
              void vv;
            }
          }
          F.box(gb, u0 - 0.03, u0, face === 'v1' ? d : -0.03, face === 'v1' ? d + 0.03 : 0, 0.05, h - 0.1, C.steel);
        }
        F.box(gb, 0, w, face === 'v1' ? d : -0.03, face === 'v1' ? d + 0.03 : 0, h - 0.2, h, C.teal);
        break;
      }
      case 'hotfood': {
        F.box(gb, 0, w, 0, d, 0, 0.9, C.steel);
        F.box(gb, 0.05, w - 0.05, 0.05, d - 0.05, 0.9, 1.25, hex(0xf3d9a0));
        for (let k = 0; k < 6; k++) F.box(gb, 0.15, w - 0.15, 0.2 + k * (d - 0.3) / 6, 0.2 + k * (d - 0.3) / 6 + 0.2, 0.95, 1.02, PRODUCT[k % PRODUCT.length]);
        break;
      }
      case 'counter': case 'svccounter': {
        F.box(gb, 0, w, 0, d, 0, h - 0.05, kind === 'restaurant' ? C.woodL : C.white);
        F.box(gb, -0.03, w + 0.03, -0.03, d + 0.03, h - 0.05, h, kind === 'office' ? C.woodL : C.dark);
        if (kind === 'store') F.box(gb, 0, w, 0, d, 0.1, 0.5, C.teal);
        if (it.t === 'svccounter') {
          F.box(gb, 0, w, d * 0.45, d * 0.55, h, h + 0.6, hex(0xbfd8e2));
          F.box(gb, w * 0.4, w * 0.6, d * 0.6, d * 0.7, h, h + 0.35, C.black);
        }
        break;
      }
      case 'register': F.box(gb, 0, w, 0, d, 0, 0.12, C.dark); F.box(gb, 0.05, w - 0.05, d * 0.6, d, 0.12, 0.35, C.black); break;
      case 'boxes': {
        let y = 0; for (let k = 0; k < 3; k++) { const s = 0.1 * k; F.box(gb, s, w - s, s, d - s, y, y + h / 3 - 0.02, k % 2 ? C.cardboard : hex(0xa57a4c)); y += h / 3; }
        break;
      }
      case 'table': case 'mtable': {
        const top = kind === 'restaurant' ? C.steel : C.woodL;
        F.box(gb, 0, w, 0, d, h - 0.04, h, top);
        for (const [u, v] of [[0.06, 0.06], [w - 0.1, 0.06], [0.06, d - 0.1], [w - 0.1, d - 0.1]]) F.box(gb, u, u + 0.04, v, v + 0.04, 0, h - 0.04, C.dark);
        if (kind === 'restaurant') {
          // condiment caddy (พริกน้ำปลา น้ำตาล พริกป่น)
          for (let k = 0; k < 4; k++) F.box(gb, w / 2 - 0.12 + k * 0.06, w / 2 - 0.08 + k * 0.06, d / 2 - 0.03, d / 2 + 0.03, h, h + 0.1, [C.red, C.white, C.yellow, hex(0x7a4a2a)][k]);
          F.box(gb, w / 2 - 0.15, w / 2 + 0.13, d / 2 - 0.05, d / 2 + 0.05, h, h + 0.02, C.steel);
        }
        break;
      }
      case 'chair': {
        const col = kind === 'restaurant' ? C.red : kind === 'office' ? C.dark : C.blue;
        F.box(gb, 0.03, w - 0.03, 0.03, d - 0.03, 0.42, 0.46, col);
        for (const [u, v] of [[0.04, 0.04], [w - 0.08, 0.04], [0.04, d - 0.08], [w - 0.08, d - 0.08]]) F.box(gb, u, u + 0.03, v, v + 0.03, 0, 0.42, C.dark);
        // backrest on the side opposite to where the sitter faces
        const sd = it.face !== undefined ? F.side(it.face + Math.PI) : 'v0';
        if (sd === 'v0') F.box(gb, 0.03, w - 0.03, 0.02, 0.06, 0.46, 0.9, col); else if (sd === 'v1') F.box(gb, 0.03, w - 0.03, d - 0.06, d - 0.02, 0.46, 0.9, col);
        else if (sd === 'u0') F.box(gb, 0.02, 0.06, 0.03, d - 0.03, 0.46, 0.9, col); else F.box(gb, w - 0.06, w - 0.02, 0.03, d - 0.03, 0.46, 0.9, col);
        break;
      }
      case 'bench': {
        F.box(gb, 0, w, 0, d, 0.42, 0.46, C.steel);
        for (let k = 0; k < 4; k++) F.box(gb, k * w / 4 + 0.05, (k + 1) * w / 4 - 0.05, 0.02, d - 0.02, 0.46, 0.5, C.blue);
        F.box(gb, 0.1, 0.14, d / 2 - 0.02, d / 2 + 0.02, 0, 0.42, C.dark); F.box(gb, w - 0.14, w - 0.1, d / 2 - 0.02, d / 2 + 0.02, 0, 0.42, C.dark);
        break;
      }
      case 'desk': {
        F.box(gb, 0, w, 0, d, h - 0.04, h, C.woodL);
        F.box(gb, 0, 0.04, 0, d, 0, h - 0.04, C.woodL); F.box(gb, w - 0.04, w, 0, d, 0, h - 0.04, C.woodL);
        if (it.v === 2) {   // student desk: notebook + pencil case, no computer
          F.box(gb, w * 0.2, w * 0.45, d * 0.3, d * 0.75, h, h + 0.015, C.white); F.box(gb, w * 0.6, w * 0.8, d * 0.4, d * 0.55, h, h + 0.04, C.blue);
          break;
        }
        F.box(gb, w * 0.35, w * 0.65, d * 0.15, d * 0.2, h, h + 0.4, C.black);
        F.box(gb, w * 0.45, w * 0.55, d * 0.2, d * 0.3, h, h + 0.1, C.dark);
        if ((it.v ?? 0) % 2) for (let k = 0; k < 3; k++) F.box(gb, 0.1 + k * 0.08, 0.16 + k * 0.08, d * 0.5, d * 0.8, h, h + 0.25, PRODUCT[k]);
        break;
      }
      case 'board': {   // whiteboard on two posts
        F.box(gb, 0.05, 0.1, d * 0.3, d * 0.7, 0, h, C.dark); F.box(gb, w - 0.1, w - 0.05, d * 0.3, d * 0.7, 0, h, C.dark);
        F.box(gb, 0, w, 0, d, 0.85, h - 0.05, hex(0x50575c)); F.box(gb, 0.04, w - 0.04, -0.01, d + 0.01, 0.89, h - 0.09, hex(0xf4f6f6));
        F.box(gb, w * 0.1, w * 0.9, -0.03, d * 0.5, 0.82, 0.86, hex(0x50575c));
        break;
      }
      case 'cabinet': F.box(gb, 0, w, 0, d, 0, h, hex(0x7d8a92)); for (let k = 1; k < 4; k++) F.box(gb, 0, w, -0.005, d + 0.005, k * h / 4 - 0.01, k * h / 4, C.dark); break;
      case 'sink': {
        F.box(gb, 0, w, 0, d, 0, h - 0.1, C.white); F.box(gb, 0.05, w - 0.05, 0.05, d - 0.05, h - 0.1, h - 0.02, hex(0xdfe8ec));
        F.box(gb, w / 2 - 0.03, w / 2 + 0.03, 0.05, 0.15, h, h + 0.25, C.steel);
        break;
      }
      case 'stove': {
        F.box(gb, 0, w, 0, d, 0, h, C.steel);
        for (let k = 0; k < 2; k++) { const u = w * (0.3 + k * 0.4); F.box(gb, u - 0.2, u + 0.2, d / 2 - 0.2, d / 2 + 0.2, h, h + 0.06, C.dark); F.box(gb, u - 0.18, u + 0.18, d / 2 - 0.18, d / 2 + 0.18, h + 0.06, h + 0.16, hex(0x444444)); }
        break;
      }
      case 'kcounter': F.box(gb, 0, w, 0, d, 0, h, C.steel); for (let k = 0; k < 3; k++) F.box(gb, 0.15, w - 0.15, 0.2 + k * 0.6, 0.6 + k * 0.6, h, h + 0.25, [hex(0xd9d9d9), C.red, C.green][k]); break;
      case 'gate': F.box(gb, 0, w, 0, d, 0, h, hex(0xc9ced3)); F.box(gb, 0.05, w - 0.05, -0.01, d + 0.01, h - 0.08, h, C.black); F.box(gb, w * 0.7, w * 0.9, 0.02, d - 0.02, h, h + 0.02, C.green); break;
      case 'ticket': F.box(gb, 0, w, 0, d, 0, h, hex(0x2c7a54)); F.box(gb, 0.08, w - 0.08, -0.01, 0.02, 0.9, 1.5, C.black); F.box(gb, 0.1, w - 0.1, -0.01, 0.02, 1.55, h - 0.05, C.yellow); break;
      case 'stall': {
        // แผงค้า: โต๊ะไม้ + ร่มผ้าใบ + สินค้าตามประเภท (v)
        F.box(gb, 0, w, 0, d, 0, 0.8, hex(0x8a6a4a)); F.box(gb, -0.02, w + 0.02, -0.02, d + 0.02, 0.8, 0.85, hex(0xd8d0c0));
        const look = (it.v as unknown as string) ?? 'veg';
        const pal: Record<string, number[]> = { veg: [0x4f9d3a, 0x7cc05b, 0xe8e2a0, 0xd94f3a], fruit: [0xf2c14e, 0xe76f51, 0x7bc96f, 0xf4a261, 0xc9184a], fish: [0xc0c8d0, 0x9aa8b4, 0xe9ecef, 0xf28482],
          meat: [0xd96f6f, 0xe8a0a0, 0xf4d0c0], sweet: [0x7bc96f, 0xf2c14e, 0xf28482, 0xffffff, 0x8e5cc4], cook: [0xc0392b, 0xe9c46a, 0x6b4f2a, 0x2a9d8f] };
        const cols = (pal[look] ?? pal.veg).map(hex);
        for (let a = 0.12; a < w - 0.2; a += 0.34) for (let b = 0.12; b < d - 0.2; b += 0.34) { const c = cols[Math.floor(r() * cols.length)]; const hh = 0.06 + r() * 0.12;
          if (look === 'cook') { F.box(gb, a, a + 0.26, b, b + 0.26, 0.85, 0.93, hex(0xe0e0e0)); F.box(gb, a + 0.03, a + 0.23, b + 0.03, b + 0.23, 0.93, 0.97, c); }
          else F.box(gb, a, a + 0.26, b, b + 0.26, 0.85, 0.85 + hh, c); }
        if (look === 'fish') F.box(gb, 0.05, w - 0.05, 0.05, d - 0.05, 0.85, 0.88, hex(0xdff3ff));
        for (const [u, v] of [[0.05, 0.05], [w - 0.1, 0.05], [0.05, d - 0.1], [w - 0.1, d - 0.1]] as [number, number][]) F.box(gb, u, u + 0.05, v, v + 0.05, 0.85, 2.3, C.dark);
        const um = [hex(0xd6452f), hex(0x2a6fb5), hex(0x2e8b57), hex(0xf2c14e)][Math.floor(r() * 4)];
        F.box(gb, -0.25, w + 0.25, -0.25, d + 0.25, 2.3, 2.36, um);
        break;
      }
      case 'altar': {
        F.box(gb, 0, w, 0, d, 0, 0.9, hex(0x8b1a1a)); F.box(gb, 0.1, w - 0.1, 0.1, d - 0.1, 0.9, 1.25, hex(0xc9a227));
        F.box(gb, w / 2 - 0.35, w / 2 + 0.35, d * 0.3, d * 0.7, 1.25, 2.0, hex(0xd4a72c));            // ป้ายบูชา/องค์จำลอง
        F.box(gb, w / 2 - 0.45, w / 2 + 0.45, d * 0.25, d * 0.75, 2.0, 2.12, hex(0x8b1a1a));
        for (const u of [0.25, w - 0.45]) F.box(gb, u, u + 0.2, d * 0.4, d * 0.6, 0.9, 1.5, C.red);              // เทียนแดง
        break;
      }
      case 'incense': {
        F.box(gb, 0.05, w - 0.05, 0.05, d - 0.05, 0, 0.75, hex(0x5a3b1f)); F.box(gb, 0.12, w - 0.12, 0.12, d - 0.12, 0.75, 0.9, hex(0x9a7b2f));
        for (let k = 0; k < 6; k++) F.box(gb, 0.2 + k * 0.05, 0.215 + k * 0.05, d / 2 - 0.01, d / 2 + 0.01, 0.9, 1.2, hex(0xb5342a));
        break;
      }
      case 'donation': F.box(gb, 0, w, 0, d, 0, h, hex(0x8b1a1a)); F.box(gb, 0.1, w - 0.1, -0.01, 0.02, h * 0.6, h * 0.8, hex(0xd4a72c)); break;
      case 'kiosk': F.box(gb, 0.1, w - 0.1, 0.1, d - 0.1, 0, 1.1, C.white); F.box(gb, 0, w, 0, d, 1.1, h, C.teal); F.box(gb, 0.05, w - 0.05, -0.01, 0.02, 1.15, h - 0.08, C.black); break;
      default: F.box(gb, 0, w, 0, d, 0, h, C.cream);
    }
  }
}

export function polyRings(p: PolygonRings) { return p; }
