// กราฟหยาบระดับย่าน (โหลดตลอดเวลา) — ใช้ตรวจว่าไปถึงได้ไหม และหาว่าต้องโหลด chunk ไหนบ้างก่อนเดิน
import type { V2 } from '../types';

export class CoarseGraph {
  adj: number[][];
  constructor(public nodes: [number, number][], edges: [number, number][]) {
    this.adj = nodes.map(() => []);
    for (const [a, b] of edges) { this.adj[a].push(b); this.adj[b].push(a); }
  }

  nearestNodes(x: number, z: number, k = 5, maxD = 30): number[] {
    const cand: [number, number][] = [];
    for (let n = 0; n < this.nodes.length; n++) {
      const d = Math.hypot(this.nodes[n][0] - x, this.nodes[n][1] - z);
      if (d <= maxD) cand.push([d, n]);
    }
    cand.sort((a, b) => a[0] - b[0]);
    return cand.slice(0, k).map(c => c[1]);
  }

  /** A* ระหว่างโหนดที่ใกล้จุดเริ่ม/ปลายทาง คืนลำดับจุด (หรือ null ถ้าไปไม่ถึง) */
  route(from: V2, to: V2): V2[] | null {
    const S = this.nearestNodes(from.x, from.z, 6, 30);
    const G = new Set(this.nearestNodes(to.x, to.z, 6, 30));
    if (!S.length || !G.size) return null;
    const N = this.nodes;
    const g = new Float64Array(N.length).fill(Infinity);
    const prev = new Int32Array(N.length).fill(-1);
    const open: [number, number][] = [];
    const push = (f: number, n: number) => {
      open.push([f, n]); let i = open.length - 1;
      while (i > 0) { const p = (i - 1) >> 1; if (open[p][0] <= open[i][0]) break; [open[p], open[i]] = [open[i], open[p]]; i = p; }
    };
    const pop = () => {
      const top = open[0]; const last = open.pop()!;
      if (open.length) { open[0] = last; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= open.length) break; if (c + 1 < open.length && open[c + 1][0] < open[c][0]) c++; if (open[c][0] >= open[i][0]) break; [open[c], open[i]] = [open[i], open[c]]; i = c; } }
      return top;
    };
    const h = (n: number) => Math.hypot(N[n][0] - to.x, N[n][1] - to.z);
    for (const s of S) { g[s] = Math.hypot(N[s][0] - from.x, N[s][1] - from.z); push(g[s] + h(s), s); }
    let end = -1;
    while (open.length) {
      const [f, u] = pop();
      if (f > g[u] + h(u) + 1e-6) continue;
      if (G.has(u)) { end = u; break; }
      for (const v of this.adj[u]) {
        const ng = g[u] + Math.hypot(N[u][0] - N[v][0], N[u][1] - N[v][1]);
        if (ng < g[v]) { g[v] = ng; prev[v] = u; push(ng + h(v), v); }
      }
    }
    if (end < 0) return null;
    const out: V2[] = [];
    for (let n = end; n >= 0; n = prev[n]) out.push({ x: N[n][0], z: N[n][1] });
    out.reverse();
    return out;
  }
}
