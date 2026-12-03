// ตัวควบคุมการเคลื่อนที่ของผู้เล่น: คลิกเพื่อเดิน + WASD/จอยสติ๊ก + กระโดด + นั่ง + ขึ้นลิฟต์
// ตำแหน่งถูกบังคับให้อยู่บนผิว navmesh เสมอ (เทียบเท่า capsule collider รัศมี 0.35 ม. เพราะ navmesh หดขอบตามรัศมีแล้ว)
import type { V2 } from '../types';
import type { NavMesh, OffMesh, PathPt, Tri } from '../nav/NavMesh';
import type { CoarseGraph } from '../nav/CoarseGraph';
import type { ChunkManager } from '../world/ChunkManager';

export interface MoveTarget {
  x: number; z: number; y?: number; label: string; destId?: string; snap?: number; door?: [number, number];
  buildingId?: string; onArrive?: () => void; quiet?: boolean; noElevator?: boolean;
}
export type NavStatus = 'idle' | 'walking' | 'preparing' | 'waiting' | 'elevator' | 'sitting' | 'ferry';
export type NavEvent =
  | { type: 'start'; target: MoveTarget; length: number; partial: boolean }
  | { type: 'arrived'; target: MoveTarget }
  | { type: 'fail'; target: MoveTarget; reason: 'unreachable' | 'no-walkable' | 'water' | 'nomoney' }
  | { type: 'ferry'; phase: string; off: OffMesh }
  | { type: 'preparing'; target: MoveTarget; chunks: string[] }
  | { type: 'replanned'; target: MoveTarget; length: number }
  | { type: 'cancel'; target: MoveTarget }
  | { type: 'elevator'; phase: string; off: OffMesh; toLevel: number };

interface OffState { o: OffMesh; fwd: boolean; phase: 'call' | 'open1' | 'in' | 'close1' | 'ride' | 'open2' | 'out'; t: number; fromY: number; toY: number;
  from: [number, number]; to: [number, number]; level: number; }

export class Navigator {
  pos: V2; y: number; groundY: number; heading = Math.PI; speed = 0;
  vel: V2 = { x: 0, z: 0 };
  tri: Tri | null = null;
  path: PathPt[] = []; idx = 1;
  target: MoveTarget | null = null;
  status: NavStatus = 'idle';
  run = false;
  input: V2 = { x: 0, z: 0 };
  jumpH = 0; jumpV = 0;
  seat: { x: number; z: number; y: number; face: number; stand: { x: number; z: number; y: number }; id: string } | null = null;
  off: OffState | null = null;
  cabY = new Map<string, number>();       // elevator cab height per interior
  pending: { target: MoveTarget; corridor: Set<string>; since: number } | null = null;
  coarseRoute: V2[] | null = null;
  walkSpeed = 2.4; runSpeed = 5.2; accel = 6.5;
  onEvent: (e: NavEvent) => void = () => {};
  stats = { maxStep: 0, distance: 0, frames: 0, offMesh: 0, wallBlocks: 0, maxDy: 0 };
  private prevY = 0; private prevFree = false;

  constructor(public nav: NavMesh, public coarse: CoarseGraph, public chunks: ChunkManager, start: V2 & { y?: number }) {
    this.pos = { x: start.x, z: start.z }; this.y = this.groundY = start.y ?? 0.15;
  }

  get level(): number { return this.tri?.tile.level ?? 0; }
  get grounded() { return this.jumpH <= 0.001; }
  get remaining(): number {
    if (!this.path.length || this.idx >= this.path.length) return 0;
    let d = Math.hypot(this.path[this.idx].x - this.pos.x, this.path[this.idx].z - this.pos.z);
    for (let k = this.idx; k + 1 < this.path.length; k++) d += Math.hypot(this.path[k + 1].x - this.path[k].x, this.path[k + 1].z - this.path[k].z);
    return d;
  }

  /** วางตัวละครบน navmesh (ใช้ตอนเริ่ม/โหลดเซฟ) */
  place(x: number, z: number, y: number): boolean {
    const t = this.nav.findTri(x, z, y, 1.2) ?? this.nav.nearest(x, z, 2, y, 1.2)?.tri ?? null;
    if (!t) return false;
    const [cx, cz] = t.closestPoint(x, z);
    this.pos = { x: cx, z: cz }; this.tri = t; this.y = this.groundY = t.yAt(cx, cz);
    return true;
  }
  ensureTri() {
    if (this.tri && this.nav.tiles.get(this.tri.tile.key) === this.tri.tile && this.tri.contains(this.pos.x, this.pos.z, 1e-3)) return;
    this.tri = this.nav.findTri(this.pos.x, this.pos.z, this.groundY, 1.0) ?? this.nav.nearest(this.pos.x, this.pos.z, 1.5, this.groundY, 1.0)?.tri ?? null;
  }

  // ---------- commands ----------
  moveTo(t: MoveTarget): boolean {
    if (this.off || (this.ferryOff && this.ferryOff.phase !== 'wait')) return false;
    if (this.ferryOff) { this.ferryOff = null; this.status = 'idle'; }
    this.standUp();
    if (this.chunks.keyAt(t.x, t.z) === null) return this.fail(t, 'unreachable');
    this.ensureTri();
    const ty = t.y ?? this.groundY;
    const tileLoaded = this.nav.hasTileAt(t.x, t.z);
    if (tileLoaded && ty < 1 && this.chunks.inWater(t.x, t.z)) return this.fail(t, 'water');
    let goal: { x: number; z: number; y: number } = { x: t.x, z: t.z, y: ty };
    if (tileLoaded || this.nav.findTri(t.x, t.z, ty, 1.2)) {
      const sn = this.nav.nearest(t.x, t.z, t.snap ?? 0.6, ty, 1.4);
      if (!sn) return this.fail(t, 'no-walkable');
      goal = { x: sn.x, z: sn.z, y: sn.y };
      const p = this.tri && this.nav.findPathFrom(this.tri, this.pos.x, this.pos.z, sn.tri, sn.x, sn.z, 90000, !!t.noElevator);
      if (p) { this.coarseRoute = null; this.pending = null; this.chunks.require(chunkKeys(p.tiles)); this.begin(t, p.points, false); return true; }
    }
    const route = this.coarse.route(this.pos, goal);
    if (!route) return this.fail(t, tileLoaded ? 'unreachable' : 'no-walkable');
    const corridor = new Set<string>();
    for (const n of route) { const k = this.chunks.keyAt(n.x, n.z); if (k) corridor.add(k); }
    const tk = this.chunks.keyAt(t.x, t.z); if (tk) corridor.add(tk);
    const ck = this.chunks.keyAt(this.pos.x, this.pos.z); if (ck) corridor.add(ck);
    this.coarseRoute = route; this.chunks.require(corridor);
    if (this.chunks.allReady(corridor)) {
      const sn = this.nav.nearest(t.x, t.z, t.snap ?? 0.6, ty, 1.4);
      const p = sn && this.tri && this.nav.findPathFrom(this.tri, this.pos.x, this.pos.z, sn.tri, sn.x, sn.z);
      if (p) { this.pending = null; this.begin(t, p.points, false); return true; }
      return this.fail(t, 'unreachable');
    }
    this.pending = { target: t, corridor, since: performance.now() };
    this.target = t;
    this.onEvent({ type: 'preparing', target: t, chunks: [...corridor].filter(k => !this.chunks.isReady(k)) });
    this.walkInterim(route);
    return true;
  }

  /** ใช้ลิฟต์โดยตรงจากโถงลิฟต์ไปชั้นที่เลือก */
  rideElevator(o: OffMesh, toLevel: number): boolean {
    if (this.off) return false;
    const fwd = o.alevel === this.level && o.blevel === toLevel; const rev = o.blevel === this.level && o.alevel === toLevel;
    if (!fwd && !rev) return false;
    const [fx, fz] = fwd ? [o.ax, o.az] : [o.bx, o.bz];
    if (Math.hypot(fx - this.pos.x, fz - this.pos.z) > 2.5) return false;
    this.standUp(); this.path = []; this.target = null;
    this.startOff(o, fwd);
    return true;
  }

  setInput(x: number, z: number) { this.input.x = x; this.input.z = z; }
  jump() { if (this.grounded && !this.off && !this.seat) { this.jumpV = 4.2; this.jumpH = 0.001; } }

  sit(id: string, x: number, z: number, y: number, face: number) {
    if (this.off) return;
    this.path = []; this.target = null; this.status = 'sitting';
    this.seat = { x, z, y, face, stand: { x: this.pos.x, z: this.pos.z, y: this.groundY }, id };
    this.speed = 0; this.vel = { x: 0, z: 0 };
  }
  standUp() {
    if (!this.seat) return;
    this.pos = { x: this.seat.stand.x, z: this.seat.stand.z }; this.groundY = this.y = this.seat.stand.y;
    this.seat = null; this.status = 'idle'; this.ensureTri();
  }
  cancel() {
    if (this.ferryOff && this.ferryOff.phase !== 'wait') return;      // already on board: the boat keeps going
    if (this.ferryOff) { this.ferryOff = null; this.status = 'idle'; }
    if (this.target && this.path.length) this.onEvent({ type: 'cancel', target: this.target });
    this.path = []; this.target = null; this.pending = null; this.coarseRoute = null;
    if (this.status !== 'sitting' && this.status !== 'elevator') this.status = 'idle';
    this.chunks.require(new Set());
  }

  private walkInterim(route: V2[]) {
    let last = -1;
    for (let k = 0; k < route.length; k++) { if (this.nav.hasTileAt(route[k].x, route[k].z)) last = k; else break; }
    for (let k = last; k > 0; k--) {
      const g = this.nav.nearest(route[k].x, route[k].z, 3, 0.15, 1);
      const p = g && this.tri && this.nav.findPathFrom(this.tri, this.pos.x, this.pos.z, g.tri, g.x, g.z);
      if (p) { this.path = p.points; this.idx = 1; this.status = 'preparing'; return; }
    }
    this.status = 'waiting';
  }
  private begin(t: MoveTarget, pts: PathPt[], partial: boolean) {
    this.target = t; this.path = pts; this.idx = 1; this.status = 'walking'; this.stuckT = 0; this.replans = 0;
    this.onEvent({ type: 'start', target: t, length: this.remaining, partial });
    // standing exactly on an elevator entry: the very first step is the ride
    if (pts[0]?.off) this.startOff(pts[0].off, !!pts[0].offFwd);
  }
  private stuckT = 0; private replans = 0; private lastProgress = { x: 0, z: 0 };
  private fail(t: MoveTarget, reason: 'unreachable' | 'no-walkable' | 'water' | 'nomoney'): false {
    this.onEvent({ type: 'fail', target: t, reason });
    const brake = this.speed * this.speed / (2 * this.accel);
    if (this.path.length && brake > 0.05) this.truncate(brake); else this.path = [];
    this.pending = null; this.target = null; this.coarseRoute = null;
    this.status = this.path.length ? 'walking' : 'idle';
    this.chunks.require(new Set());
    return false;
  }
  private truncate(dist: number) {
    const out: PathPt[] = [{ ...this.pos, y: this.groundY }]; let left = dist; let prev: V2 = this.pos;
    for (let k = this.idx; k < this.path.length && left > 0; k++) {
      const p = this.path[k]; const d = Math.hypot(p.x - prev.x, p.z - prev.z);
      if (d >= left) { out.push({ x: prev.x + (p.x - prev.x) * left / d, z: prev.z + (p.z - prev.z) * left / d, y: p.y }); left = 0; break; }
      if (p.off) { out.push({ x: p.x, z: p.z, y: p.y }); break; }
      out.push(p); left -= d; prev = p;
    }
    this.path = out; this.idx = 1;
  }

  // ---------- elevator (off-mesh) ----------
  /** เรือข้ามฟาก: ตัวควบคุมตารางเรือ (ตั้งจาก main) */
  ferry: { boarding(o: OffMesh, fwd: boolean): boolean; arrived(o: OffMesh, fwd: boolean): boolean; deck(o: OffMesh): { x: number; z: number; y: number; h: number }; pay(o: OffMesh): boolean } | null = null;
  ferryOff: { o: OffMesh; fwd: boolean; phase: 'wait' | 'board' | 'sail' | 'alight'; t: number; from: [number, number]; to: [number, number]; fromY: number; toY: number; d0?: { x: number; z: number; y: number } } | null = null;
  private startFerry(o: OffMesh, fwd: boolean) {
    this.ferryOff = { o, fwd, phase: 'wait', t: 0, from: fwd ? [o.ax, o.az] : [o.bx, o.bz], to: fwd ? [o.bx, o.bz] : [o.ax, o.az], fromY: fwd ? o.ay : o.by, toY: fwd ? o.by : o.ay };
    this.status = 'ferry'; this.speed = 0; this.stats.offMesh++;
    this.onEvent({ type: 'ferry', phase: 'wait', off: o });
  }
  private updateFerry(dt: number) {
    const F = this.ferryOff!; const C = this.ferry; F.t += dt;
    const next = (p: 'wait' | 'board' | 'sail' | 'alight') => { F.phase = p; F.t = 0; this.onEvent({ type: 'ferry', phase: p, off: F.o }); };
    if (!C) return;
    switch (F.phase) {
      case 'wait':
        this.speed = 0;
        if (C.boarding(F.o, F.fwd)) {
          if (!C.pay(F.o)) { const t = this.target; this.ferryOff = null; this.path = []; this.status = 'idle'; if (t) this.fail(t, 'nomoney'); return; }
          F.d0 = { x: this.pos.x, z: this.pos.z, y: this.groundY }; next('board');
        }
        break;
      case 'board': case 'alight': {
        const d = C.deck(F.o); const k = Math.min(1, F.t / 2.2);
        const a = F.phase === 'board' ? F.d0! : { x: d.x, z: d.z, y: d.y }, b = F.phase === 'board' ? { x: d.x, z: d.z, y: d.y } : { x: F.to[0], z: F.to[1], y: F.toY };
        this.pos.x = a.x + (b.x - a.x) * k; this.pos.z = a.z + (b.z - a.z) * k; this.groundY = this.y = a.y + (b.y - a.y) * k;
        this.heading = Math.atan2(b.x - a.x, b.z - a.z); this.speed = 1.3;
        if (k >= 1) {
          if (F.phase === 'board') { this.speed = 0; next('sail'); }
          else {
            this.ferryOff = null; this.speed = 0; this.tri = this.nav.findTri(F.to[0], F.to[1], F.toY, 0.8); this.groundY = this.y = this.tri ? this.tri.yAt(F.to[0], F.to[1]) : F.toY;
            this.status = this.path.length && this.idx < this.path.length ? 'walking' : 'idle';
            if (this.status === 'idle' && this.target) { const t2 = this.target; this.target = null; this.onEvent({ type: 'arrived', target: t2 }); }
          }
        }
        break;
      }
      case 'sail': {
        const d = C.deck(F.o); this.pos.x = d.x; this.pos.z = d.z; this.groundY = this.y = d.y; this.heading = d.h; this.speed = 0;
        if (C.arrived(F.o, F.fwd)) { F.d0 = { x: d.x, z: d.z, y: d.y }; next('alight'); }
        break;
      }
    }
  }
  private startOff(o: OffMesh, fwd: boolean) {
    if (o.kind === 'ferry') { this.startFerry(o, fwd); return; }
    const from: [number, number] = fwd ? [o.ax, o.az] : [o.bx, o.bz]; const to: [number, number] = fwd ? [o.bx, o.bz] : [o.ax, o.az];
    const fromY = fwd ? o.ay : o.by, toY = fwd ? o.by : o.ay;
    if (!this.cabY.has(o.interior)) this.cabY.set(o.interior, fromY);
    this.off = { o, fwd, phase: Math.abs(this.cabY.get(o.interior)! - fromY) > 0.05 ? 'call' : 'open1', t: 0, fromY, toY, from, to, level: fwd ? o.blevel : o.alevel };
    this.status = 'elevator'; this.stats.offMesh++;
    this.onEvent({ type: 'elevator', phase: this.off.phase, off: o, toLevel: this.off.level });
  }
  /** สถานะลิฟต์สำหรับแอนิเมชัน: ความสูงห้องโดยสาร และประตูเปิด (0..1) */
  elevatorView(interior: string): { cabY: number | null; door: number; level: number | null } {
    const o = this.off;
    const cab = this.cabY.get(interior) ?? null;
    if (!o || o.o.interior !== interior) return { cabY: cab, door: 0, level: null };
    const T = { call: 0, open1: 0.8, in: 1, close1: 0.8, ride: 0, open2: 0.8, out: 1 } as const;
    let door = 0;
    if (o.phase === 'open1' || o.phase === 'open2') door = o.t / T.open1;
    else if (o.phase === 'in' || o.phase === 'out') door = 1;
    else if (o.phase === 'close1') door = 1 - o.t / T.close1;
    return { cabY: cab, door: Math.max(0, Math.min(1, door)), level: o.phase === 'out' || o.phase === 'open2' ? o.level : null };
  }
  private updateOff(dt: number) {
    const o = this.off!; o.t += dt;
    const cab = this.cabY.get(o.o.interior) ?? o.fromY;
    const next = (p: OffState['phase']) => { o.phase = p; o.t = 0; this.onEvent({ type: 'elevator', phase: p, off: o.o, toLevel: o.level }); };
    const [cx, cz] = o.o.cab;
    switch (o.phase) {
      case 'call': {
        const ny = cab + Math.sign(o.fromY - cab) * Math.min(Math.abs(o.fromY - cab), 1.8 * dt);
        this.cabY.set(o.o.interior, ny); if (Math.abs(ny - o.fromY) < 0.01) next('open1'); break;
      }
      case 'open1': if (o.t > 0.8) next('in'); break;
      case 'in': {
        const t = Math.min(1, o.t / 1.0); this.pos.x = o.from[0] + (cx - o.from[0]) * t; this.pos.z = o.from[1] + (cz - o.from[1]) * t;
        this.heading = Math.atan2(cx - o.from[0], cz - o.from[1]); this.speed = 1.2; if (t >= 1) next('close1'); break;
      }
      case 'close1': this.speed = 0; if (o.t > 0.8) { this.heading += Math.PI; next('ride'); } break;
      case 'ride': {
        const ny = cab + Math.sign(o.toY - cab) * Math.min(Math.abs(o.toY - cab), 1.8 * dt);
        this.cabY.set(o.o.interior, ny); this.groundY = this.y = ny; if (Math.abs(ny - o.toY) < 0.01) next('open2'); break;
      }
      case 'open2': if (o.t > 0.8) next('out'); break;
      case 'out': {
        const t = Math.min(1, o.t / 1.0); this.pos.x = cx + (o.to[0] - cx) * t; this.pos.z = cz + (o.to[1] - cz) * t;
        this.heading = Math.atan2(o.to[0] - cx, o.to[1] - cz); this.speed = 1.2;
        if (t >= 1) {
          this.off = null; this.speed = 0;
          this.tri = this.nav.findTri(o.to[0], o.to[1], o.toY, 0.6); this.groundY = this.y = o.toY;
          this.status = this.path.length && this.idx < this.path.length ? 'walking' : 'idle';
          if (this.status === 'idle' && this.target) { const t2 = this.target; this.target = null; this.onEvent({ type: 'arrived', target: t2 }); }
        }
        break;
      }
    }
  }

  // ---------- per-frame ----------
  update(dt: number) {
    const prev = { ...this.pos };
    if (this.pending && this.chunks.allReady(this.pending.corridor)) {
      const t = this.pending.target; this.pending = null;
      this.ensureTri();
      const sn = this.nav.nearest(t.x, t.z, t.snap ?? 0.6, t.y ?? 0.15, 1.4);
      const p = sn && this.tri && this.nav.findPathFrom(this.tri, this.pos.x, this.pos.z, sn.tri, sn.x, sn.z);
      if (p) { this.path = p.points; this.idx = 1; this.status = 'walking'; this.chunks.require(chunkKeys(p.tiles)); this.onEvent({ type: 'replanned', target: t, length: this.remaining }); if (p.points[0]?.off) this.startOff(p.points[0].off, !!p.points[0].offFwd); }
      else this.fail(t, sn ? 'unreachable' : 'no-walkable');
    }
    if (this.ferryOff) { this.updateFerry(dt); this.finish(prev, dt); return; }
    if (this.off) { this.updateOff(dt); this.finish(prev, dt); return; }
    if (this.seat) { this.speed = 0; this.finish(prev, dt); return; }
    this.ensureTri();
    const inMag = Math.hypot(this.input.x, this.input.z);
    const vmax = this.run ? this.runSpeed : this.walkSpeed;
    if (inMag > 0.08) {
      // direct control cancels click-to-move
      if (this.path.length) this.cancel();
      const k = Math.min(1, inMag);
      const wx = this.input.x / inMag * vmax * k, wz = this.input.z / inMag * vmax * k;
      const a = Math.min(1, this.accel * dt / Math.max(0.3, Math.hypot(wx - this.vel.x, wz - this.vel.z)));
      this.vel.x += (wx - this.vel.x) * a; this.vel.z += (wz - this.vel.z) * a;
    } else if (!this.path.length || this.idx >= this.path.length) {
      const s = Math.hypot(this.vel.x, this.vel.z); const ns = Math.max(0, s - this.accel * 1.6 * dt);
      if (s > 0) { this.vel.x *= ns / s; this.vel.z *= ns / s; }
    }
    if (this.path.length && this.idx < this.path.length) this.followPath(dt, vmax);
    else if (this.tri && Math.hypot(this.vel.x, this.vel.z) > 1e-3) {
      const r = this.nav.moveOnSurface(this.tri, this.pos.x + this.vel.x * dt, this.pos.z + this.vel.z * dt);
      if (r.blocked) {
        this.stats.wallBlocks++;
        // keep only the velocity component that actually moved (slide along the wall)
        const mx = (r.x - this.pos.x) / dt, mz = (r.z - this.pos.z) / dt; this.vel.x = mx; this.vel.z = mz;
      }
      this.pos.x = r.x; this.pos.z = r.z; this.tri = r.tri; this.groundTarget = r.y;
      this.speed = Math.hypot(this.vel.x, this.vel.z);
      if (this.speed > 0.1) this.turnTo(Math.atan2(this.vel.x, this.vel.z), dt);
      if (this.status !== 'idle' && this.status !== 'preparing' && this.status !== 'waiting') this.status = 'idle';
    } else this.speed = Math.hypot(this.vel.x, this.vel.z);
    this.finish(prev, dt);
  }
  private groundTarget: number | null = null;
  hold: ((x: number, z: number, path: PathPt[], idx: number) => boolean) | null = null;
  holding = false;

  private followPath(dt: number, vmax: number) {
    // safety net: no progress for 1.5 s → re-plan from here; still stuck → give up with a message
    this.stuckT += dt;
    if (Math.hypot(this.pos.x - this.lastProgress.x, this.pos.z - this.lastProgress.z) > 0.25) { this.lastProgress = { ...this.pos }; this.stuckT = 0; }
    if (this.stuckT > 1.5 && this.target && this.status === 'walking') {
      const t = this.target; this.stuckT = 0;
      if (this.replans++ < 2) { const r = this.replans; this.tri = this.nav.findTri(this.pos.x, this.pos.z, this.groundY, 0.6) ?? this.tri; this.path = []; this.moveTo(t); this.replans = r; return; }
      this.fail(t, 'unreachable'); return;
    }
    const rem = this.remaining;
    const nextOff = this.path.slice(this.idx - 1).find(p => p.off);
    const stopDist = nextOff ? Math.hypot(nextOff.x - this.pos.x, nextOff.z - this.pos.z) : rem;
    const finalStop = this.status === 'walking' || this.status === 'waiting' || !!nextOff;
    const vstop = finalStop ? Math.sqrt(2 * this.accel * Math.max(0, stopDist)) : vmax;
    let want = Math.min(vmax, vstop + 0.05);
    // pedestrian signal: wait at the kerb while the crossing ahead shows "don't walk"
    this.holding = !!this.hold && this.hold(this.pos.x, this.pos.z, this.path, this.idx);
    if (this.holding) { want = 0; this.stuckT = 0; this.lastProgress = { ...this.pos }; }
    this.speed += Math.sign(want - this.speed) * Math.min(Math.abs(want - this.speed), this.accel * dt * (want < this.speed ? 1.6 : 1));
    let step = this.speed * dt;
    let nx = this.pos.x, nz = this.pos.z;
    while (step > 0 && this.idx < this.path.length) {
      const w = this.path[this.idx]; const dx = w.x - nx, dz = w.z - nz; const d = Math.hypot(dx, dz);
      if (d <= step) {
        nx = w.x; nz = w.z; step -= d; this.idx++;
        if (w.off) { this.applyPos(nx, nz); this.startOff(w.off, !!w.offFwd); return; }
      } else { nx += dx / d * step; nz += dz / d * step; step = 0; }
    }
    this.applyPos(nx, nz);
    const look = this.lookAhead(0.9);
    const dx = look.x - this.pos.x, dz = look.z - this.pos.z;
    if (dx * dx + dz * dz > 1e-4) this.turnTo(Math.atan2(dx, dz), dt);
    this.vel.x = Math.sin(this.heading) * this.speed; this.vel.z = Math.cos(this.heading) * this.speed;
    if (this.idx >= this.path.length) {
      this.path = []; this.speed = 0; this.vel = { x: 0, z: 0 };
      if (this.status === 'walking') {
        const t = this.target; this.status = 'idle'; this.target = null; this.coarseRoute = null;
        this.chunks.require(new Set());
        if (t) { this.onEvent({ type: 'arrived', target: t }); t.onArrive?.(); }
      } else if (this.status === 'preparing') this.status = 'waiting';
    }
  }
  private applyPos(x: number, z: number) {
    if (this.tri) {
      const r = this.nav.moveOnSurface(this.tri, x, z, 8);
      this.tri = r.tri; this.groundTarget = r.y;
      // the funnel path is inside the corridor; accept small numerical corrections only
      if (!r.blocked || Math.hypot(r.x - x, r.z - z) < 0.05) { this.pos.x = x; this.pos.z = z; } else { this.pos.x = r.x; this.pos.z = r.z; }
    } else { this.pos.x = x; this.pos.z = z; }
  }
  private turnTo(h: number, dt: number) {
    let dh = h - this.heading; while (dh > Math.PI) dh -= Math.PI * 2; while (dh < -Math.PI) dh += Math.PI * 2;
    this.heading += dh * Math.min(1, dt * 10);
  }
  private finish(prev: V2, dt: number) {
    // ground + jump (gravity)
    if (this.seat) { this.y = this.seat.y; }
    else if (!this.off && !this.ferryOff) {
      const gt = this.groundTarget ?? (this.tri ? this.tri.yAt(this.pos.x, this.pos.z) : this.groundY);
      const diff = gt - this.groundY;
      this.groundY = Math.abs(diff) > 0.25 ? gt : this.groundY + diff * Math.min(1, dt * 16);   // curbs ease, stairs/floors follow exactly
      if (this.jumpH > 0) { this.jumpV -= 11 * dt; this.jumpH += this.jumpV * dt; if (this.jumpH <= 0) { this.jumpH = 0; this.jumpV = 0; } }
      this.y = this.groundY + this.jumpH;
    }
    this.groundTarget = null;
    const st = Math.hypot(this.pos.x - prev.x, this.pos.z - prev.z);
    // vertical change per 50 ms sim step while walking normally (no elevator, seat or jump) — a fall-through would show as a jump here
    const free = !this.off && !this.ferryOff && !this.seat && this.jumpH <= 0;
    if (free && this.prevFree) this.stats.maxDy = Math.max(this.stats.maxDy, Math.abs(this.groundY - this.prevY));
    this.prevY = this.groundY; this.prevFree = free;
    this.stats.maxStep = Math.max(this.stats.maxStep, st); this.stats.distance += st; this.stats.frames++;
  }
  private lookAhead(dist: number): V2 {
    let prev: V2 = this.pos; let left = dist;
    for (let k = this.idx; k < this.path.length; k++) {
      const p = this.path[k]; const d = Math.hypot(p.x - prev.x, p.z - prev.z);
      if (d >= left) return { x: prev.x + (p.x - prev.x) * left / d, z: prev.z + (p.z - prev.z) * left / d };
      left -= d; prev = p; if (p.off) break;
    }
    return prev;
  }
}

function chunkKeys(tiles: Set<string>): Set<string> { return new Set([...tiles].filter(k => !k.startsWith('I:'))); }
