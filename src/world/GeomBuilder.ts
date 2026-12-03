// ตัวช่วยรวมเรขาคณิตหลายชิ้นเป็น BufferGeometry เดียว (ลด draw call) พร้อมเก็บเจ้าของแต่ละสามเหลี่ยมไว้ใช้ตอนคลิก
import * as THREE from 'three';

export type RGB = [number, number, number];
export type P3 = [number, number, number];

export function ringArea(r: [number, number][]) {
  let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2;
}

export class GB {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; idx: number[] = [];
  owner: (string | null)[] = [];
  cur: string | null = null;
  get vcount() { return this.pos.length / 3; }

  private v(p: P3, n: P3, u: number, w: number, c: RGB) {
    this.pos.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]); this.uv.push(u, w); this.col.push(c[0], c[1], c[2]);
  }
  tri(a: P3, b: P3, c: P3, ua: [number, number], ub: [number, number], uc: [number, number], col: RGB) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n: P3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(...n) || 1; n = [n[0] / l, n[1] / l, n[2] / l];
    const o = this.vcount;
    this.v(a, n, ua[0], ua[1], col); this.v(b, n, ub[0], ub[1], col); this.v(c, n, uc[0], uc[1], col);
    this.idx.push(o, o + 1, o + 2); this.owner.push(this.cur);
  }
  /** quad p0(bottom-left) p1(bottom-right) p2(top-right) p3(top-left); front faces normal (p1-p0)x(p3-p0) */
  quad(p0: P3, p1: P3, p2: P3, p3: P3, uv: [number, number, number, number], col: RGB) {
    const [u0, v0, u1, v1] = uv;
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]];
    let n: P3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(...n) || 1; n = [n[0] / l, n[1] / l, n[2] / l];
    const o = this.vcount;
    this.v(p0, n, u0, v0, col); this.v(p1, n, u1, v0, col); this.v(p2, n, u1, v1, col); this.v(p3, n, u0, v1, col);
    this.idx.push(o, o + 1, o + 2, o, o + 2, o + 3); this.owner.push(this.cur, this.cur);
  }
  /** vertical wall from (ax,az) to (bx,bz) — faces direction (-dz, dx) */
  wall(ax: number, az: number, bx: number, bz: number, y0: number, y1: number, uv: [number, number, number, number], col: RGB) {
    this.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], uv, col);
  }
  /** horizontal polygon (with holes) at height y, facing up (or down). uv = world xz * uvScale */
  polygon(rings: [number, number][][], y: number, col: RGB, uvScale = 1, up = true) {
    if (!rings.length || rings[0].length < 3) return;
    const contour = rings[0].map(p => new THREE.Vector2(p[0], p[1]));
    const holes = rings.slice(1).filter(h => h.length >= 3).map(h => h.map(p => new THREE.Vector2(p[0], p[1])));
    let faces: number[][];
    try { faces = THREE.ShapeUtils.triangulateShape(contour, holes); } catch { return; }
    const all = [...contour, ...holes.flat()];
    const o = this.vcount;
    const n: P3 = up ? [0, 1, 0] : [0, -1, 0];
    for (const p of all) this.v([p.x, y, p.y], n, p.x * uvScale, p.y * uvScale, col);
    for (const f of faces) {
      const a = all[f[0]], b = all[f[1]], c = all[f[2]];
      const cr = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); // >0 = CCW in (x,z)
      // upward normal needs clockwise order in (x,z)
      if ((cr > 0) === up) this.idx.push(o + f[0], o + f[2], o + f[1]); else this.idx.push(o + f[0], o + f[1], o + f[2]);
      this.owner.push(this.cur);
    }
  }
  /** walls around every ring of a polygon so that they face away from the filled area */
  ringWalls(rings: [number, number][][], y0: number, y1: number, col: RGB, uPerM = 1, pick?: (mx: number, mz: number, nx: number, nz: number) => boolean) {
    rings.forEach((r, ri) => {
      const s = ringArea(r) > 0 ? 1 : -1; // >0: CCW, interior on left of a->b
      const isHole = ri > 0;
      let u = 0;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 1e-3) continue;
        // filled area is on left for CCW outer ring; for holes the filled area is outside the hole ring
        let leftIsFilled = s > 0; if (isHole) leftIsFilled = !leftIsFilled;
        // wall faces (-dz,dx) == left normal when going a->b; we want it to face away from filled area
        const [p, q] = leftIsFilled ? [b, a] : [a, b];
        if (pick) {
          const dx = q[0] - p[0], dz = q[1] - p[1];
          if (!pick((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, -dz / len, dx / len)) { u += len; continue; }
        }
        this.wall(p[0], p[1], q[0], q[1], y0, y1, [u * uPerM, 0, (u + len) * uPerM, 1], col);
        u += len;
      }
    });
  }
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, rot: number, col: RGB, top = true) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const P = (x: number, z: number): [number, number] => [cx + x * c - z * s, cz + x * s + z * c];
    const hx = sx / 2, hz = sz / 2;
    const ring: [number, number][] = [P(-hx, -hz), P(hx, -hz), P(hx, hz), P(-hx, hz)];
    this.ringWalls([ring], cy - sy / 2, cy + sy / 2, col);
    if (top) this.polygon([ring], cy + sy / 2, col, 0.25, true);
    this.polygon([ring], cy - sy / 2, col, 0.25, false);
  }
  /** simple cylinder/cone (n sides) */
  cyl(cx: number, cz: number, y0: number, y1: number, r0: number, r1: number, n: number, col: RGB, caps = true) {
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
      // wall faces outward: going clockwise when seen from above in (x,z) -> left normal points out
      const p: P3 = [cx + Math.cos(a1) * r0, y0, cz + Math.sin(a1) * r0];
      const q: P3 = [cx + Math.cos(a0) * r0, y0, cz + Math.sin(a0) * r0];
      const q1: P3 = [cx + Math.cos(a0) * r1, y1, cz + Math.sin(a0) * r1];
      const p1: P3 = [cx + Math.cos(a1) * r1, y1, cz + Math.sin(a1) * r1];
      this.quad(p, q, q1, p1, [k / n, 0, (k + 1) / n, 1], col);
    }
    if (caps) {
      const ring: [number, number][] = [];
      for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; ring.push([cx + Math.cos(a) * r1, cz + Math.sin(a) * r1]); }
      if (r1 > 0.001) this.polygon([ring], y1, col, 0.2, true);
    }
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
  mesh(mat: THREE.Material, opts: { cast?: boolean; receive?: boolean; pick?: boolean } = {}) {
    if (!this.idx.length) return null;
    const m = new THREE.Mesh(this.build(), mat);
    m.castShadow = !!opts.cast; m.receiveShadow = opts.receive !== false;
    if (opts.pick) m.userData.owner = this.owner.slice();
    m.matrixAutoUpdate = false; m.updateMatrix();
    return m;
  }
}

export function hex(h: number): RGB { return [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]; }
