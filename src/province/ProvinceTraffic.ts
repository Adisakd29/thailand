// รถคันอื่นในชั้นจังหวัด: วิ่งบนกราฟถนน OSM รอบผู้เล่น (ภาพจำลอง ไม่ใช่ข้อมูลจราจรจริง)
// - เกิดบนถนนสายหลัก/รอง/ในชุมชน ห่างผู้เล่น 150–700 ม. หายไปเมื่อไกลเกิน 900 ม.
// - ที่ทางแยกสุ่มเลือกทาง (ไม่เข้าทางบริการ) · ขับตามคันหน้า (ไม่ทับกัน) · ชิดซ้ายตามกฎไทย
import * as THREE from 'three';
import { Driver, type RoadGraph } from './RoadGraph';

interface Npc { d: Driver; kind: number; mesh: number; want: number; steer: number; lastE: number; stuck: number }
export interface TrafficGeo { geo: THREE.BufferGeometry; weight: number; len: number }

export class ProvinceTraffic {
  npcs: Npc[] = [];
  meshes: THREE.InstancedMesh[] = [];
  private rnd: () => number;
  stats = { spawned: 0, despawned: 0 };
  constructor(private G: RoadGraph, kinds: TrafficGeo[], mat: THREE.Material, public max: number, scene: THREE.Scene, seed = 7) {
    let s = seed >>> 0; this.rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    for (const k of kinds) { const m = new THREE.InstancedMesh(k.geo, mat, max); m.count = 0; m.frustumCulled = false; scene.add(m); this.meshes.push(m); }
    this.kinds = kinds;
  }
  private kinds: TrafficGeo[];
  private pickKind() { const tot = this.kinds.reduce((a, k) => a + k.weight, 0); let r = this.rnd() * tot; for (let i = 0; i < this.kinds.length; i++) { r -= this.kinds[i].weight; if (r <= 0) return i; } return 0; }
  private spawn(px: number, pz: number) {
    for (let tries = 0; tries < 12; tries++) {
      const a = this.rnd() * Math.PI * 2, r = 150 + this.rnd() * 550;
      const n = this.G.nearestNode(px + Math.cos(a) * r, pz + Math.sin(a) * r, 300); if (n < 0) continue;
      const opts = this.G.out[n].filter(h => this.G.allowed(h.e, h.fwd) && this.G.kind(h.e) <= 5);
      if (!opts.length) continue;
      const h = opts[Math.floor(this.rnd() * opts.length)];
      const d = new Driver(this.G); d.maxKind = 5; d.e = h.e; d.fwd = h.fwd; d.s = this.rnd() * this.G.len(h.e) * 0.8;
      if (this.occupied(d.e, d.fwd, d.s, 15)) continue;
      d.sync();
      const kind = this.pickKind();
      this.npcs.push({ d, kind, mesh: kind, want: 0.65 + this.rnd() * 0.3, steer: this.rnd() < 0.25 ? -1 : this.rnd() < 0.33 ? 1 : 0, lastE: d.e, stuck: 0 });
      d.v = d.limit() * 0.5; this.stats.spawned++; return;
    }
  }
  private occupied(e: number, fwd: boolean, s: number, gap: number) { return this.npcs.some(n => n.d.e === e && n.d.fwd === fwd && Math.abs(n.d.s - s) < gap); }
  /** gap (m) to the nearest vehicle ahead on the same edge and direction (or Infinity) */
  gapAhead(e: number, fwd: boolean, s: number, skip?: Npc) {
    let g = Infinity, v = 0;
    for (const n of this.npcs) { if (n === skip || n.d.e !== e || n.d.fwd !== fwd) continue; const d = n.d.s - s; if (d > 0 && d < g) { g = d; v = n.d.v; } }
    return { gap: g, v };
  }
  update(dt: number, player: Driver) {
    // spawn / despawn around the player
    for (let i = this.npcs.length - 1; i >= 0; i--) { const n = this.npcs[i]; if (Math.hypot(n.d.x - player.x, n.d.z - player.z) > 900 || n.stuck > 40) { this.npcs.splice(i, 1); this.stats.despawned++; } }
    if (this.npcs.length < this.max) this.spawn(player.x, player.z);
    for (const n of this.npcs) {
      let lead = this.gapAhead(n.d.e, n.d.fwd, n.d.s, n);
      if (player.e === n.d.e && player.fwd === n.d.fwd && player.s > n.d.s && player.s - n.d.s < lead.gap) lead = { gap: player.s - n.d.s, v: player.v };
      const L = this.kinds[n.kind].len;
      const free = n.d.limit() * n.want;
      // keep a safe distance: target speed drops to the leader's speed inside 2 s headway and to 0 at 3 m bumper gap
      const gap = lead.gap - L - 2;
      let target = free;
      if (gap < Infinity) target = Math.min(free, Math.max(0, lead.v + (gap - 3) * 0.6));
      n.d.v = target > n.d.v ? Math.min(target, n.d.v + 1.6 * dt) : Math.max(target, n.d.v - 5 * dt);
      // junction choice: random per vehicle, re-rolled at every new edge; no service roads
      if (n.d.e !== n.lastE) { n.lastE = n.d.e; n.steer = this.rnd() < 0.2 ? -1 : this.rnd() < 0.25 ? 1 : 0; }
      const before = n.d.odo;
      n.d.update(dt, 0, n.steer);
      if (this.G.kind(n.d.e) > 5 && this.G.kind(n.d.e) !== 7) { n.stuck = 99; }   // turned into a service road: removed next frame
      n.stuck = n.d.odo - before < 0.01 && target > 1 ? n.stuck + dt : 0;
    }
  }
  /** write instance matrices (once per rendered frame) */
  draw() {
    const counts = this.meshes.map(() => 0); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    for (const n of this.npcs) {
      const mesh = this.meshes[n.mesh]; const i = counts[n.mesh]++;
      e.set(-n.d.pitch, n.d.heading, 0, 'YXZ'); q.setFromEuler(e); p.set(n.d.x, n.d.y + 0.12, n.d.z);
      mesh.setMatrixAt(i, m4.compose(p, q, one));
    }
    this.meshes.forEach((m, i) => { m.count = counts[i]; m.instanceMatrix.needsUpdate = true; });
  }
}
