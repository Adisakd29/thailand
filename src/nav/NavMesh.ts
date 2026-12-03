// Navmesh แบบ tile หลายระดับ (3D):
//  - tile ของ chunk (พื้นถนน/ทางเท้า + ชั้นล่างของอาคารที่มีภายใน) เชื่อมกันตามขอบ chunk
//  - tile พิเศษของภายในอาคาร (ชั้นบน, บันได) เชื่อมกับ tile อื่นด้วย "seam" (เส้นรอยต่อ)
//  - ลิฟต์เป็น off-mesh link ระหว่างชั้น
// ทุกสามเหลี่ยมมีความสูงรายจุดยอด จึงรองรับพื้นหลายชั้นที่ซ้อนกันในแนวดิ่งและทางลาดของบันได
import type { V2 } from '../types';

export interface OffMesh {
  id: string; kind: 'elevator' | 'ferry'; interior: string;
  ax: number; az: number; ay: number; alevel: number;
  bx: number; bz: number; by: number; blevel: number;
  cab: [number, number]; cost: number;
  ta: Tri | null; tb: Tri | null;
}
export interface Link { to: Tri; ax: number; az: number; bx: number; bz: number; cross: boolean; off?: OffMesh; }
export interface Seam { ax: number; az: number; bx: number; bz: number; y: number; keys: [string, string]; owner: string; stitched: boolean; }
export interface PathPt { x: number; z: number; y: number; off?: OffMesh; offFwd?: boolean; }

export class Tri {
  links: Link[] = [];
  g = 0; f = 0; parent: Tri | null = null; parentLink: Link | null = null; visit = 0; closed = 0;
  ex = 0; ez = 0; heapIdx = -1;
  constructor(public tile: NavTile, public idx: number,
    public ax: number, public az: number, public ay: number, public bx: number, public bz: number, public by: number,
    public cx: number, public cz: number, public cy: number, public type: number) {}
  get mx() { return (this.ax + this.bx + this.cx) / 3; }
  get mz() { return (this.az + this.bz + this.cz) / 3; }
  get my() { return (this.ay + this.by + this.cy) / 3; }
  contains(x: number, z: number, eps = 1e-4): boolean {
    const d1 = (this.bx - this.ax) * (z - this.az) - (this.bz - this.az) * (x - this.ax);
    const d2 = (this.cx - this.bx) * (z - this.bz) - (this.cz - this.bz) * (x - this.bx);
    const d3 = (this.ax - this.cx) * (z - this.cz) - (this.az - this.cz) * (x - this.cx);
    return !((d1 < -eps || d2 < -eps || d3 < -eps) && (d1 > eps || d2 > eps || d3 > eps));
  }
  yAt(x: number, z: number): number {
    const v0x = this.bx - this.ax, v0z = this.bz - this.az, v1x = this.cx - this.ax, v1z = this.cz - this.az, v2x = x - this.ax, v2z = z - this.az;
    const den = v0x * v1z - v1x * v0z; if (Math.abs(den) < 1e-9) return this.my;
    const v = (v2x * v1z - v1x * v2z) / den, w = (v0x * v2z - v2x * v0z) / den;
    return this.ay + v * (this.by - this.ay) + w * (this.cy - this.ay);
  }
  closestPoint(x: number, z: number): [number, number] {
    if (this.contains(x, z, 0)) return [x, z];
    let best: [number, number] = [this.ax, this.az]; let bd = Infinity;
    const segs: [number, number, number, number][] = [[this.ax, this.az, this.bx, this.bz], [this.bx, this.bz, this.cx, this.cz], [this.cx, this.cz, this.ax, this.az]];
    for (const [x1, z1, x2, z2] of segs) {
      const dx = x2 - x1, dz = z2 - z1; const l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / l2));
      const px = x1 + dx * t, pz = z1 + dz * t; const d = (px - x) ** 2 + (pz - z) ** 2;
      if (d < bd) { bd = d; best = [px, pz]; }
    }
    return best;
  }
}

interface BorderEdge { side: 'N' | 'S' | 'E' | 'W'; lo: number; hi: number; val: number; tri: Tri; }
interface OpenEdge { ax: number; az: number; bx: number; bz: number; tri: Tri; }
const GRID = 8;

export interface TileInit {
  key: string; level: number;
  chunk?: { i: number; j: number; bounds: [number, number, number, number] };
  /** xz pairs (stride 2, heights from type) or xyz triples (stride 3) */
  v: number[]; stride: 2 | 3; t: number[]; ty: number[]; typeHeights?: number[];
}

export class NavTile {
  key: string; level: number; chunk: TileInit['chunk'];
  tris: Tri[] = []; border: BorderEdge[] = []; open: OpenEdge[] = [];
  grid = new Map<number, Tri[]>();
  bbox: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  constructor(o: TileInit) {
    this.key = o.key; this.level = o.level; this.chunk = o.chunk;
    const S = o.stride, v = o.v, t = o.t;
    const X = (k: number) => v[k * S], Z = (k: number) => v[k * S + (S === 3 ? 2 : 1)], Y = (k: number) => S === 3 ? v[k * S + 1] : 0;
    for (let k = 0; k < t.length; k += 3) {
      const a = t[k], b = t[k + 1], c = t[k + 2], ty = o.ty[k / 3];
      const h = o.typeHeights ? o.typeHeights[ty] ?? 0 : 0;
      this.tris.push(new Tri(this, k / 3, X(a), Z(a), S === 3 ? Y(a) : h, X(b), Z(b), S === 3 ? Y(b) : h, X(c), Z(c), S === 3 ? Y(c) : h, ty));
    }
    const em = new Map<number, [Tri, number, number]>();
    const nv = v.length / S;
    for (let k = 0; k < t.length; k += 3) {
      const tri = this.tris[k / 3];
      for (let e = 0; e < 3; e++) {
        const a = t[k + e], b = t[k + (e + 1) % 3];
        const key = Math.min(a, b) * nv + Math.max(a, b);
        const o2 = em.get(key);
        if (o2) {
          em.delete(key);
          tri.links.push({ to: o2[0], ax: X(a), az: Z(a), bx: X(b), bz: Z(b), cross: false });
          o2[0].links.push({ to: tri, ax: X(a), az: Z(a), bx: X(b), bz: Z(b), cross: false });
        } else em.set(key, [tri, a, b]);
      }
    }
    for (const [tri, a, b] of em.values()) {
      const ax = X(a), az = Z(a), bx = X(b), bz = Z(b);
      this.open.push({ ax, az, bx, bz, tri });
      if (this.chunk) {
        const [x0, z0, x1, z1] = this.chunk.bounds;
        const sides: [BorderEdge['side'], 0 | 1, number][] = [['W', 0, x0], ['E', 0, x1], ['N', 1, z0], ['S', 1, z1]];
        for (const [side, axis, val] of sides) {
          const pa = axis === 0 ? ax : az, pb = axis === 0 ? bx : bz;
          if (Math.abs(pa - val) < 1e-3 && Math.abs(pb - val) < 1e-3) {
            const oa = axis === 0 ? az : ax, ob = axis === 0 ? bz : bx;
            this.border.push({ side, lo: Math.min(oa, ob), hi: Math.max(oa, ob), val, tri });
          }
        }
      }
    }
    for (const tri of this.tris) {
      const minx = Math.min(tri.ax, tri.bx, tri.cx), maxx = Math.max(tri.ax, tri.bx, tri.cx);
      const minz = Math.min(tri.az, tri.bz, tri.cz), maxz = Math.max(tri.az, tri.bz, tri.cz);
      this.bbox[0] = Math.min(this.bbox[0], minx); this.bbox[1] = Math.min(this.bbox[1], minz);
      this.bbox[2] = Math.max(this.bbox[2], maxx); this.bbox[3] = Math.max(this.bbox[3], maxz);
      for (let gx = Math.floor(minx / GRID); gx <= Math.floor(maxx / GRID); gx++)
        for (let gz = Math.floor(minz / GRID); gz <= Math.floor(maxz / GRID); gz++) {
          const key = gx * 100003 + gz; let arr = this.grid.get(key);
          if (!arr) this.grid.set(key, arr = []); arr.push(tri);
        }
    }
  }
  cell(gx: number, gz: number) { return this.grid.get(gx * 100003 + gz); }
  inBox(x: number, z: number, m = 0) { return x >= this.bbox[0] - m && x <= this.bbox[2] + m && z >= this.bbox[1] - m && z <= this.bbox[3] + m; }
}

class Heap {
  a: Tri[] = [];
  push(t: Tri) { t.heapIdx = this.a.length; this.a.push(t); this.up(t.heapIdx); }
  pop(): Tri { const top = this.a[0]; const last = this.a.pop()!; if (this.a.length) { this.a[0] = last; last.heapIdx = 0; this.down(0); } top.heapIdx = -1; return top; }
  update(t: Tri) { this.up(t.heapIdx); }
  get size() { return this.a.length; }
  private up(i: number) { const a = this.a; const n = a[i]; while (i > 0) { const p = (i - 1) >> 1; if (a[p].f <= n.f) break; a[i] = a[p]; a[i].heapIdx = i; i = p; } a[i] = n; n.heapIdx = i; }
  private down(i: number) { const a = this.a; const n = a[i]; const len = a.length; for (;;) { let c = i * 2 + 1; if (c >= len) break; if (c + 1 < len && a[c + 1].f < a[c].f) c++; if (a[c].f >= n.f) break; a[i] = a[c]; a[i].heapIdx = i; i = c; } a[i] = n; n.heapIdx = i; }
}

export interface PathResult { points: PathPt[]; tris: Tri[]; cost: number; tiles: Set<string>; }
export interface NavHit { x: number; z: number; y: number; tri: Tri; d: number; }

export class NavMesh {
  tiles = new Map<string, NavTile>();
  extras: NavTile[] = [];
  seams: Seam[] = [];
  offs: OffMesh[] = [];
  private stamp = 0;
  constructor(public x0: number, public z0: number, public size: number, public nx: number, public nz: number,
              public costs: number[], public heights: number[]) {}

  static key(i: number, j: number) { return `${i},${j}`; }
  tileIndex(x: number, z: number): [number, number] { return [Math.floor((x - this.x0) / this.size), Math.floor((z - this.z0) / this.size)]; }
  hasTileAt(x: number, z: number) { const [i, j] = this.tileIndex(x, z); return this.tiles.has(NavMesh.key(i, j)); }

  addTile(tile: NavTile) {
    this.tiles.set(tile.key, tile);
    if (!tile.chunk) this.extras.push(tile);
    else {
      const nb: [number, number, BorderEdge['side'], BorderEdge['side']][] = [[1, 0, 'E', 'W'], [-1, 0, 'W', 'E'], [0, 1, 'S', 'N'], [0, -1, 'N', 'S']];
      for (const [di, dj, mySide, theirSide] of nb) {
        const other = this.tiles.get(NavMesh.key(tile.chunk.i + di, tile.chunk.j + dj));
        if (!other) continue;
        for (const e of tile.border) {
          if (e.side !== mySide) continue;
          for (const f of other.border) {
            if (f.side !== theirSide) continue;
            const lo = Math.max(e.lo, f.lo), hi = Math.min(e.hi, f.hi);
            if (hi - lo < 0.05) continue;
            const vertical = mySide === 'E' || mySide === 'W';
            const ax = vertical ? e.val : lo, az = vertical ? lo : e.val, bx = vertical ? e.val : hi, bz = vertical ? hi : e.val;
            e.tri.links.push({ to: f.tri, ax, az, bx, bz, cross: true });
            f.tri.links.push({ to: e.tri, ax, az, bx, bz, cross: true });
          }
        }
      }
    }
    this.stitchSeams(); this.resolveOffs();
  }

  removeTile(key: string) {
    const tile = this.tiles.get(key); if (!tile) return;
    this.tiles.delete(key);
    this.extras = this.extras.filter(t => t !== tile);
    for (const tri of tile.tris) for (const l of tri.links) if (l.cross || l.off) l.to.links = l.to.links.filter(m => m.to.tile !== tile);
    for (const s of this.seams) if (s.keys.includes(key)) s.stitched = false;
    for (const o of this.offs) if (o.ta?.tile === tile || o.tb?.tile === tile) this.unresolve(o);
  }

  // ---------- seams (stairs <-> floors) ----------
  addSeams(list: Seam[]) { this.seams.push(...list); this.stitchSeams(); }
  removeSeams(owner: string) { this.seams = this.seams.filter(s => s.owner !== owner); }
  private stitchSeams() {
    for (const s of this.seams) {
      if (s.stitched) continue;
      const A = this.tiles.get(s.keys[0]), B = this.tiles.get(s.keys[1]);
      if (!A || !B) continue;
      const L = Math.hypot(s.bx - s.ax, s.bz - s.az); const ux = (s.bx - s.ax) / L, uz = (s.bz - s.az) / L;
      const iv = (t: NavTile) => {
        const out: [number, number, Tri][] = [];
        for (const e of t.open) {
          const ts: number[] = []; let ok = true;
          for (const [x, z] of [[e.ax, e.az], [e.bx, e.bz]]) {
            const dx = x - s.ax, dz = z - s.az; const tt = dx * ux + dz * uz, off = Math.abs(-dx * uz + dz * ux);
            if (off > 0.05 || tt < -0.06 || tt > L + 0.06) { ok = false; break; }
            ts.push(tt);
          }
          if (ok && Math.abs(ts[1] - ts[0]) > 0.01) out.push([Math.min(ts[0], ts[1]), Math.max(ts[0], ts[1]), e.tri]);
        }
        return out;
      };
      const ia = iv(A), ib = iv(B); let n = 0;
      for (const [lo1, hi1, t1] of ia) for (const [lo2, hi2, t2] of ib) {
        const lo = Math.max(lo1, lo2), hi = Math.min(hi1, hi2);
        if (hi - lo < 0.05) continue;
        const ax = s.ax + ux * lo, az = s.az + uz * lo, bx = s.ax + ux * hi, bz = s.az + uz * hi;
        t1.links.push({ to: t2, ax, az, bx, bz, cross: true }); t2.links.push({ to: t1, ax, az, bx, bz, cross: true }); n++;
      }
      s.stitched = n > 0;
    }
  }

  // ---------- off-mesh links (elevators) ----------
  addOffs(list: OffMesh[]) { this.offs.push(...list); this.resolveOffs(); }
  removeOffs(interior: string) { for (const o of this.offs) if (o.interior === interior) this.unresolve(o); this.offs = this.offs.filter(o => o.interior !== interior); }
  private unresolve(o: OffMesh) {
    if (o.ta) o.ta.links = o.ta.links.filter(l => l.off !== o);
    if (o.tb) o.tb.links = o.tb.links.filter(l => l.off !== o);
    o.ta = o.tb = null;
  }
  private resolveOffs() {
    for (const o of this.offs) {
      if (o.ta && o.tb) continue;
      const ta = this.findTri(o.ax, o.az, o.ay, 0.6), tb = this.findTri(o.bx, o.bz, o.by, 0.6);
      if (!ta || !tb) continue;
      o.ta = ta; o.tb = tb;
      ta.links.push({ to: tb, ax: o.ax, az: o.az, bx: o.bx, bz: o.bz, cross: true, off: o });
      tb.links.push({ to: ta, ax: o.bx, az: o.bz, bx: o.ax, bz: o.az, cross: true, off: o });
    }
  }

  // ---------- queries ----------
  private candidates(x: number, z: number, margin = 0): NavTile[] {
    const out: NavTile[] = [];
    const [i, j] = this.tileIndex(x, z); const t = this.tiles.get(NavMesh.key(i, j)); if (t) out.push(t);
    for (const e of this.extras) if (e.inBox(x, z, margin)) out.push(e);
    return out;
  }

  findTri(x: number, z: number, yHint = 0, maxDy = 2.0): Tri | null {
    let best: Tri | null = null, bd = Infinity;
    const gx = Math.floor(x / GRID), gz = Math.floor(z / GRID);
    for (const tile of this.candidates(x, z)) {
      const cell = tile.cell(gx, gz); if (!cell) continue;
      for (const t of cell) {
        if (!t.contains(x, z)) continue;
        const dy = Math.abs(t.yAt(x, z) - yHint);
        if (dy < bd && dy <= maxDy) { bd = dy; best = t; }
      }
    }
    return best;
  }

  nearest(x: number, z: number, maxDist: number, yHint = 0, maxDy = 2.0): NavHit | null {
    const t = this.findTri(x, z, yHint, maxDy);
    if (t) return { x, z, y: t.yAt(x, z), tri: t, d: 0 };
    let best: NavHit | null = null;
    const r = Math.ceil(maxDist / GRID); const gx0 = Math.floor(x / GRID), gz0 = Math.floor(z / GRID);
    const seen = new Set<Tri>();
    const tiles = this.candidates(x, z, maxDist);
    for (let gx = gx0 - r; gx <= gx0 + r; gx++) for (let gz = gz0 - r; gz <= gz0 + r; gz++) {
      const px = gx * GRID + GRID / 2, pz = gz * GRID + GRID / 2;
      const [i, j] = this.tileIndex(px, pz);
      const list = [this.tiles.get(NavMesh.key(i, j)), ...tiles.filter(t => !t.chunk)];
      for (const tile of list) {
        if (!tile) continue; const cell = tile.cell(gx, gz); if (!cell) continue;
        for (const tri of cell) {
          if (seen.has(tri)) continue; seen.add(tri);
          const [cx, cz] = tri.closestPoint(x, z); const y = tri.yAt(cx, cz);
          if (Math.abs(y - yHint) > maxDy) continue;
          const d = Math.hypot(cx - x, cz - z);
          if (d <= maxDist && (!best || d < best.d)) best = { x: cx, z: cz, y, tri, d };
        }
      }
    }
    if (best) {
      const dx = best.tri.mx - best.x, dz = best.tri.mz - best.z; const l = Math.hypot(dx, dz) || 1;
      const s = Math.min(0.05, l * 0.5); best.x += dx / l * s; best.z += dz / l * s; best.y = best.tri.yAt(best.x, best.z);
    }
    return best;
  }

  /** ย้ายจุดบนผิว navmesh จาก tri ปัจจุบันไปยัง (x,z) — ถ้าออกนอกพื้นที่เดินได้จะไถลตามขอบ (ไม่ทะลุผนัง) */
  moveOnSurface(from: Tri, x: number, z: number, depth = 5): { x: number; z: number; y: number; tri: Tri; blocked: boolean } {
    const stamp = ++this.stamp; const q: Tri[] = [from]; from.visit = stamp; const dist = new Map<Tri, number>([[from, 0]]);
    let bestC: Tri | null = null;
    for (let h = 0; h < q.length; h++) {
      const t = q[h];
      if (t.contains(x, z)) { if (!bestC || Math.abs(t.yAt(x, z) - from.my) < Math.abs(bestC.yAt(x, z) - from.my)) bestC = t; }
      const d = dist.get(t)!; if (d >= depth) continue;
      for (const l of t.links) { if (l.off || l.to.visit === stamp) continue; l.to.visit = stamp; dist.set(l.to, d + 1); q.push(l.to); }
    }
    if (bestC) return { x, z, y: bestC.yAt(x, z), tri: bestC, blocked: false };
    let best: { x: number; z: number; tri: Tri; d: number } | null = null;
    for (const t of q) { const [cx, cz] = t.closestPoint(x, z); const d = (cx - x) ** 2 + (cz - z) ** 2; if (!best || d < best.d) best = { x: cx, z: cz, tri: t, d }; }
    const b = best!;
    // pull 1 cm inside so the next query starts inside a triangle
    const dx = b.tri.mx - b.x, dz = b.tri.mz - b.z, l = Math.hypot(dx, dz) || 1;
    const nx = b.x + dx / l * 0.01, nz = b.z + dz / l * 0.01;
    return { x: nx, z: nz, y: b.tri.yAt(nx, nz), tri: b.tri, blocked: true };
  }

  findPathFrom(s: Tri, sx: number, sz: number, g: Tri, gx: number, gz: number, maxNodes = 90000, noOff = false): PathResult | null {
    const stamp = ++this.stamp; const heap = new Heap();
    s.visit = stamp; s.closed = 0; s.g = 0; s.ex = sx; s.ez = sz; s.parent = null; s.parentLink = null;
    s.f = Math.hypot(gx - sx, gz - sz); heap.push(s);
    let expanded = 0, found = s === g;
    while (heap.size && !found) {
      const u = heap.pop();
      if (u === g) { found = true; break; }
      u.closed = stamp;
      if (++expanded > maxNodes) break;
      const cu = this.costs[u.type] ?? 1;
      for (const l of u.links) {
        const v = l.to;
        if (v.visit === stamp && v.closed === stamp) continue;
        if (noOff && l.off) continue;
        let px: number, pz: number, step: number;
        const cv = this.costs[v.type] ?? 1;
        if (l.off) { px = l.bx; pz = l.bz; step = Math.hypot(l.ax - u.ex, l.az - u.ez) * cu + l.off.cost; }
        else {
          const dx = l.bx - l.ax, dz = l.bz - l.az; const l2 = dx * dx + dz * dz || 1;
          let t = ((u.ex - l.ax) * dx + (u.ez - l.az) * dz) / l2; t = Math.max(0.1, Math.min(0.9, t));
          px = l.ax + dx * t; pz = l.az + dz * t;
          step = Math.hypot(px - u.ex, pz - u.ez) * (cu + cv) * 0.5;
        }
        const ng = u.g + step + (v === g ? Math.hypot(gx - px, gz - pz) * cv : 0);
        if (v.visit !== stamp) {
          v.visit = stamp; v.closed = 0; v.g = ng; v.ex = px; v.ez = pz; v.parent = u; v.parentLink = l;
          v.f = ng + Math.hypot(gx - px, gz - pz); heap.push(v);
        } else if (ng < v.g) {
          v.g = ng; v.ex = px; v.ez = pz; v.parent = u; v.parentLink = l; v.f = ng + Math.hypot(gx - px, gz - pz);
          if (v.heapIdx >= 0) heap.update(v); else heap.push(v);
        }
      }
    }
    if (!found) return null;
    const tris: Tri[] = []; const links: Link[] = [];
    for (let t: Tri | null = g; t; t = t === s ? null : t.parent) { tris.push(t); if (t !== s && t.parentLink) links.push(t.parentLink); }
    tris.reverse(); links.reverse();
    // split into segments at off-mesh links
    const points: PathPt[] = [];
    let segStart = { x: sx, z: sz }; let segTris: Tri[] = [tris[0]]; let segLinks: Link[] = [];
    const flush = (ex: number, ez: number) => {
      const pts = this.stringPull(segStart.x, segStart.z, ex, ez, segTris, segLinks);
      for (const p of pts) {
        const host = segTris.find(t => t.contains(p.x, p.z, 1e-3)) ?? segTris.reduce((a, t) => {
          const [ax, az] = a.closestPoint(p.x, p.z), [bx, bz] = t.closestPoint(p.x, p.z);
          return (bx - p.x) ** 2 + (bz - p.z) ** 2 < (ax - p.x) ** 2 + (az - p.z) ** 2 ? t : a; });
        const y = host.yAt(p.x, p.z);
        const last = points[points.length - 1];
        if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.01 || Math.abs(last.y - y) > 0.3) points.push({ x: p.x, z: p.z, y });
      }
    };
    for (let k = 0; k < links.length; k++) {
      const l = links[k];
      if (l.off) {
        flush(l.ax, l.az);
        const fwd = l.off.ta === tris[k];
        points[points.length - 1].off = l.off; points[points.length - 1].offFwd = fwd;
        segStart = { x: l.bx, z: l.bz }; segTris = [tris[k + 1]]; segLinks = [];
      } else { segLinks.push(l); segTris.push(tris[k + 1]); }
    }
    flush(gx, gz);
    return { points, tris, cost: g.g, tiles: new Set(tris.map(t => t.tile.key)) };
  }

  findPath(sx: number, sz: number, sy: number, gx: number, gz: number, gy: number): PathResult | null {
    const s = this.findTri(sx, sz, sy), g = this.findTri(gx, gz, gy);
    if (!s || !g) return null;
    return this.findPathFrom(s, sx, sz, g, gx, gz);
  }

  private stringPull(sx: number, sz: number, gx: number, gz: number, tris: Tri[], links: Link[]): V2[] {
    const portals: [number, number, number, number][] = [[sx, sz, sx, sz]];
    for (let k = 0; k < links.length; k++) {
      const l = links[k]; const from = tris[k];
      const mx = (l.ax + l.bx) / 2, mz = (l.az + l.bz) / 2;
      const dx = mx - from.mx, dz = mz - from.mz;
      const crossA = dx * (l.az - mz) - dz * (l.ax - mx);
      const sh = Math.min(0.12, Math.hypot(l.bx - l.ax, l.bz - l.az) * 0.25);
      const ux = l.bx - l.ax, uz = l.bz - l.az; const ul = Math.hypot(ux, uz) || 1;
      const ax = l.ax + ux / ul * sh, az = l.az + uz / ul * sh, bx = l.bx - ux / ul * sh, bz = l.bz - uz / ul * sh;
      if (crossA > 0) portals.push([ax, az, bx, bz]); else portals.push([bx, bz, ax, az]);
    }
    portals.push([gx, gz, gx, gz]);
    const tri2 = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => (cx - ax) * (bz - az) - (bx - ax) * (cz - az);
    const eq = (ax: number, az: number, bx: number, bz: number) => (ax - bx) ** 2 + (az - bz) ** 2 < 1e-8;
    const pts: V2[] = [{ x: sx, z: sz }];
    let apx = sx, apz = sz, lx = sx, lz = sz, rx = sx, rz = sz, apexI = 0, leftI = 0, rightI = 0;
    for (let i = 1; i < portals.length && pts.length < 3000; i++) {
      const [plx, plz, prx, prz] = portals[i];
      if (tri2(apx, apz, rx, rz, prx, prz) <= 0) {
        if (eq(apx, apz, rx, rz) || tri2(apx, apz, lx, lz, prx, prz) > 0) { rx = prx; rz = prz; rightI = i; }
        else { pts.push({ x: lx, z: lz }); apx = lx; apz = lz; apexI = leftI; lx = rx = apx; lz = rz = apz; leftI = rightI = apexI; i = apexI; continue; }
      }
      if (tri2(apx, apz, lx, lz, plx, plz) >= 0) {
        if (eq(apx, apz, lx, lz) || tri2(apx, apz, rx, rz, plx, plz) < 0) { lx = plx; lz = plz; leftI = i; }
        else { pts.push({ x: rx, z: rz }); apx = rx; apz = rz; apexI = rightI; lx = rx = apx; lz = rz = apz; leftI = rightI = apexI; i = apexI; continue; }
      }
    }
    const last = pts[pts.length - 1];
    if (!eq(last.x, last.z, gx, gz)) pts.push({ x: gx, z: gz });
    // insert the portal crossing points of tile transitions with large height change (stairs) so y can be sampled
    return pts.filter((p, k) => k === 0 || Math.hypot(p.x - pts[k - 1].x, p.z - pts[k - 1].z) > 0.01);
  }
}
