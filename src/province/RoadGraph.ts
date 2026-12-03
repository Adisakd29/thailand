// กราฟถนนทั้งจังหวัด (เส้นกลางถนนจาก OSM) + การขับรถไปตามถนน (ขับเอง หรือขับอัตโนมัติตามเส้นทาง)
export interface GraphData {
  nodes: [number, number][];
  /** a, b, kind, nameIdx, oneway (a->b only), bridge(1)/tunnel(2), length, inner points */
  edges: [number, number, number, number, number, number, number, ([number, number] | [number, number, number])[]][];
  names: string[]; kinds: string[]; main: number[]; note: string;
  /** deck height (m) of nodes up on bridges — estimates, see build_province.py */
  nodeY?: Record<string, number>;
}
export const KIND_TH = ['ทางพิเศษ/มอเตอร์เวย์', 'ทางหลวงสายหลัก', 'ถนนสายหลัก', 'ถนนสายรอง', 'ถนนสายย่อย', 'ถนนในชุมชน/ซอย', 'ทางบริการ', 'ทางเชื่อม'];
/** speed limits used by the game (km/h) — typical Thai urban limits, not posted limits from OSM */
export const KIND_KMH = [90, 80, 70, 60, 50, 40, 25, 45];
const WIDTH = [24, 20, 14, 11, 9, 6, 4, 7];

interface Half { e: number; fwd: boolean }
export class RoadGraph {
  out: Half[][];
  private geoCache = new Map<number, { pts: [number, number][]; ys: number[]; cum: number[] }>();
  private grid = new Map<string, number[]>();
  constructor(public d: GraphData) {
    this.out = d.nodes.map(() => []);
    d.edges.forEach((e, i) => { this.out[e[0]].push({ e: i, fwd: true }); this.out[e[1]].push({ e: i, fwd: false }); });
    d.nodes.forEach(([x, z], i) => { if (!d.main[i]) return; const k = `${Math.floor(x / 200)},${Math.floor(z / 200)}`; (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(i); });
  }
  geo(e: number) {
    let g = this.geoCache.get(e);
    if (!g) {
      const E = this.d.edges[e]; const ny = this.d.nodeY ?? {};
      const pts: [number, number][] = [this.d.nodes[E[0]], ...E[7].map(p => [p[0], p[1]] as [number, number]), this.d.nodes[E[1]]];
      const ys = [ny[E[0]] ?? 0, ...E[7].map(p => p[2] ?? 0), ny[E[1]] ?? 0];
      const cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
      g = { pts, ys, cum }; if (this.geoCache.size > 20000) this.geoCache.clear(); this.geoCache.set(e, g);
    }
    return g;
  }
  len(e: number) { const g = this.geo(e); return g.cum[g.cum.length - 1]; }
  /** point + heading (atan2(dx, dz)) at distance s along the edge in the travel direction */
  at(e: number, fwd: boolean, s: number): [number, number, number, number] {
    const g = this.geo(e); const L = g.cum[g.cum.length - 1]; let u = Math.max(0, Math.min(L, fwd ? s : L - s));
    let k = 1; while (k < g.cum.length - 1 && g.cum[k] < u) k++;
    const a = g.pts[k - 1], b = g.pts[k]; const t = (u - g.cum[k - 1]) / ((g.cum[k] - g.cum[k - 1]) || 1);
    const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t, y = g.ys[k - 1] + (g.ys[k] - g.ys[k - 1]) * t;
    const h = fwd ? Math.atan2(b[0] - a[0], b[1] - a[1]) : Math.atan2(a[0] - b[0], a[1] - b[1]);
    return [x, z, h, y];
  }
  endNode(e: number, fwd: boolean) { const E = this.d.edges[e]; return fwd ? E[1] : E[0]; }
  startNode(e: number, fwd: boolean) { const E = this.d.edges[e]; return fwd ? E[0] : E[1]; }
  allowed(e: number, fwd: boolean) { return !this.d.edges[e][4] || fwd; }
  kind(e: number) { return this.d.edges[e][2]; }
  name(e: number) { const i = this.d.edges[e][3]; return i >= 0 ? this.d.names[i] : ''; }
  width(e: number) { return WIDTH[this.kind(e)] ?? 6; }
  /** nearest node of the main (connected) network */
  nearestNode(x: number, z: number, maxR = 3000) {
    let best = -1, bd = Infinity;
    for (let r = 0; r <= Math.ceil(maxR / 200); r++) {
      const ci = Math.floor(x / 200), cj = Math.floor(z / 200);
      for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
        if (r > 0 && Math.abs(i - ci) < r && Math.abs(j - cj) < r) continue;
        for (const n of this.grid.get(`${i},${j}`) ?? []) { const [nx, nz] = this.d.nodes[n]; const d = Math.hypot(nx - x, nz - z); if (d < bd) { bd = d; best = n; } }
      }
      if (best >= 0 && bd < r * 200) break;
    }
    return best;
  }
  /** fastest route (time on game speed limits), A* with straight-line / max speed heuristic */
  route(from: number, to: number): Half[] | null {
    const n = this.d.nodes.length; const g = new Float64Array(n).fill(Infinity); const prev = new Int32Array(n).fill(-1); const prevFwd = new Uint8Array(n);
    const [tx, tz] = this.d.nodes[to]; const vmax = 90 / 3.6;
    const heap: [number, number][] = []; const push = (f: number, v: number) => { heap.push([f, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0]; const last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    g[from] = 0; push(0, from); let it = 0;
    while (heap.length) {
      const [, u] = pop(); if (u === to) break; if (++it > 600000) return null;
      for (const h of this.out[u]) {
        if (!this.allowed(h.e, h.fwd)) continue;
        const E = this.d.edges[h.e]; const v = h.fwd ? E[1] : E[0];
        const c = g[u] + E[6] / (KIND_KMH[E[2]] / 3.6) + 2;   // +2 s per junction
        if (c < g[v]) { g[v] = c; prev[v] = h.e; prevFwd[v] = h.fwd ? 1 : 0; const [x, z] = this.d.nodes[v]; push(c + Math.hypot(x - tx, z - tz) / vmax, v); }
      }
    }
    if (!isFinite(g[to])) return null;
    const out: Half[] = []; let v = to;
    while (v !== from) { const e = prev[v]; const fwd = !!prevFwd[v]; out.push({ e, fwd }); v = this.startNode(e, fwd); }
    return out.reverse();
  }
}

/** turn angle (rad, + = right) from heading a to heading b — headings are atan2(dx, dz) in x-east/z-south */
export function turn(a: number, b: number) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

export class Driver {
  e = 0; fwd = true; s = 0; v = 0; heading = 0; x = 0; z = 0; y = 0; pitch = 0;
  route: Half[] | null = null; routeIdx = 0; dest: { name: string; node: number } | null = null; arrived = false;
  odo = 0; nextChoice: Half | null = null;
  /** only take roads up to this kind at junctions when possible (other traffic avoids service roads) */
  maxKind?: number;
  constructor(public G: RoadGraph) {}
  placeAtNode(n: number, preferHeading?: number) {
    const opts = this.G.out[n].filter(h => this.G.allowed(h.e, h.fwd));
    const pick = (preferHeading === undefined ? opts[0] : opts.reduce((b, h) => Math.abs(turn(preferHeading, this.G.at(h.e, h.fwd, 0)[2])) < Math.abs(turn(preferHeading, this.G.at(b.e, b.fwd, 0)[2])) ? h : b, opts[0])) ?? this.G.out[n][0];
    this.e = pick.e; this.fwd = pick.fwd; this.s = 0; this.v = 0; this.sync();
  }
  sync() { const [x, z, h, y] = this.G.at(this.e, this.fwd, this.s); this.x = x; this.z = z; this.heading = h; this.y = y; }
  /** choose the edge to take at the end of the current one: route > steering > straightest */
  choose(steer: number): Half {
    if (this.route && this.routeIdx + 1 < this.route.length) return this.route[this.routeIdx + 1];
    const n = this.G.endNode(this.e, this.fwd); const hin = this.G.at(this.e, this.fwd, this.G.len(this.e))[2];
    let opts = this.G.out[n].filter(h => h.e !== this.e && this.G.allowed(h.e, h.fwd));
    if (this.maxKind !== undefined) { const o2 = opts.filter(h => { const k = this.G.kind(h.e); return k <= this.maxKind! || k === 7; }); if (o2.length) opts = o2; }
    if (!opts.length) opts = this.G.out[n].filter(h => h.e !== this.e);
    if (!opts.length) return { e: this.e, fwd: !this.fwd };    // dead end: turn around
    const ang = opts.map(h => turn(hin, this.G.at(h.e, h.fwd, 0)[2]));
    let k = 0;
    if (steer < -0.3) { k = ang.indexOf(Math.min(...ang)); }
    else if (steer > 0.3) { k = ang.indexOf(Math.max(...ang)); }
    else { let bd = Infinity; ang.forEach((a, i) => { if (Math.abs(a) < bd) { bd = Math.abs(a); k = i; } }); }
    return opts[k];
  }
  limit() { return KIND_KMH[this.G.kind(this.e)] / 3.6; }
  /** auto-drive target speed: road limit, slowing down for the turn at the end of the edge */
  private autoTarget() {
    const L = this.G.len(this.e), rem = L - this.s;
    if (this.route && this.routeIdx === this.route.length - 1) return Math.min(this.limit(), Math.sqrt(2 * 2.5 * Math.max(0, rem - 3)));
    const nx = this.choose(0); const a = Math.abs(turn(this.G.at(this.e, this.fwd, L)[2], this.G.at(nx.e, nx.fwd, 0)[2]));
    const vt = a > 1.2 ? 4.5 : a > 0.6 ? 7 : a > 0.25 ? 12 : 99;
    return Math.min(this.limit(), Math.sqrt(vt * vt + 2 * 2.5 * Math.max(0, rem)));
  }
  update(dt: number, throttle: number, steer: number) {
    const auto = !!this.route && !this.arrived;
    if (auto) {
      const vt = this.autoTarget();
      this.v += Math.max(-4 * dt, Math.min(2.5 * dt, vt - this.v));
    } else if (throttle > 0.05) this.v = Math.min(this.limit() * 1.15, this.v + (this.v < 0 ? 6 : 3) * throttle * dt);
    else if (throttle < -0.05) { if (this.v > 0.3) this.v = Math.max(0, this.v - 7 * -throttle * dt); else this.v = Math.max(-4, this.v - 2 * -throttle * dt); }
    else this.v -= Math.sign(this.v) * Math.min(Math.abs(this.v), 0.7 * dt);
    this.s += this.v * dt; this.odo += Math.abs(this.v * dt);
    this.nextChoice = this.choose(steer);
    let guard = 0;
    while (this.s > this.G.len(this.e) && guard++ < 20) {
      const over = this.s - this.G.len(this.e); const nx = this.choose(steer);
      if (this.route) { if (this.routeIdx + 1 >= this.route.length) { this.s = this.G.len(this.e); this.v = 0; this.arrived = true; break; } this.routeIdx++; }
      this.e = nx.e; this.fwd = nx.fwd; this.s = over;
    }
    if (this.s < 0) { this.s = 0; this.v = 0; }     // reversing stops at the junction behind
    if (this.route && !this.arrived && this.routeIdx === this.route.length - 1 && this.G.len(this.e) - this.s < 4 && Math.abs(this.v) < 1.2) { this.arrived = true; this.v = 0; }
    const [x, z, h, y] = this.G.at(this.e, this.fwd, this.s);
    // deck height (bridges) and nose-up/down slope
    const ya = this.G.at(this.e, this.fwd, Math.min(this.G.len(this.e), this.s + 2))[3], yb = this.G.at(this.e, this.fwd, Math.max(0, this.s - 2))[3];
    this.y = y; this.pitch += (Math.atan2(ya - yb, 4) - this.pitch) * Math.min(1, dt * 8);
    // keep left (Thailand drives on the left): offset from the centre line on two-way roads
    const off = this.G.d.edges[this.e][4] ? 0 : Math.min(3.5, this.G.width(this.e) * 0.25);
    // left of the travel direction (dx,dz) is (dz,-dx) = (cos h, -sin h)
    this.x = x + Math.cos(h) * off; this.z = z - Math.sin(h) * off;
    this.heading -= turn(this.heading, h) * Math.min(1, dt * 6);
  }
  setRoute(r: Half[] | null, dest: { name: string; node: number } | null) {
    this.route = r; this.routeIdx = 0; this.dest = dest; this.arrived = false;
    if (r && r.length && (r[0].e !== this.e || r[0].fwd !== this.fwd)) { this.e = r[0].e; this.fwd = r[0].fwd; this.s = 0; }
  }
  remaining() {
    if (!this.route) return 0;
    let d = this.G.len(this.e) - this.s; for (let i = this.routeIdx + 1; i < this.route.length; i++) d += this.G.len(this.route[i].e); return d;
  }
  remainingTime() {
    if (!this.route) return 0;
    let t = (this.G.len(this.e) - this.s) / this.limit(); for (let i = this.routeIdx + 1; i < this.route.length; i++) t += this.G.len(this.route[i].e) / (KIND_KMH[this.G.kind(this.route[i].e)] / 3.6); return t;
  }
}
