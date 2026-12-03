// โหลด/ถอดภายในอาคารตามระยะผู้เล่น, เชื่อม navmesh (tile ชั้นบน/บันได/seam/ลิฟต์), เปิดประตู, ตัดผนัง (cutaway), จุดโต้ตอบ
import * as THREE from 'three';
import type { InteriorData, InteriorSummary, RegionData } from '../types';
import { NavMesh, NavTile, type OffMesh } from '../nav/NavMesh';
import type { ChunkManager } from './ChunkManager';
import { InteriorBuilder, type BuiltInterior } from './InteriorBuilder';
import type { Materials } from './Materials';

export interface Interactable {
  id: string; interior: string; act: string; label: string; x: number; z: number; y: number; level: number;
  face?: number; items?: string; seat?: [number, number]; table?: number; furn?: number; off?: OffMesh[]; floors?: number[];
}
export interface Loaded { sum: InteriorSummary; data: InteriorData; built: BuiltInterior; offs: OffMesh[]; acts: Interactable[]; }

function pip(x: number, z: number, r: [number, number][]) {
  let ins = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; } return ins;
}

export class InteriorManager {
  loaded = new Map<string, Loaded>();
  loading = new Set<string>();
  root = new THREE.Group();
  builder: InteriorBuilder;
  light = new THREE.PointLight(0xfff1dd, 0, 14, 1.6);
  inside: { id: string; level: number } | null = null;
  cut = 1;                         // 1 = full walls, small = cutaway
  onDoor: (kind: string, ext: boolean, interior: string) => void = () => {};
  log: { t: number; id: string; ev: string }[] = [];
  constructor(public region: RegionData, public nav: NavMesh, public chunks: ChunkManager, mats: Materials, public baseUrl: string,
              public loadRadius = 70, public unloadRadius = 150) {
    this.builder = new InteriorBuilder(mats); this.root.name = 'interiors'; this.root.add(this.light);
  }

  private dist(s: InteriorSummary, x: number, z: number) {
    const [x0, z0, x1, z1] = s.bbox; return Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
  }
  /** โหลดล่วงหน้าเมื่อผู้เล่นเข้าใกล้ */
  private inflight = new Map<string, Promise<Loaded | null>>();
  /** load an interior; a second call while it is loading waits for the same load (instead of returning null) */
  ensure(id: string): Promise<Loaded | null> {
    if (this.loaded.has(id)) return Promise.resolve(this.loaded.get(id)!);
    let p = this.inflight.get(id);
    if (!p) { p = this.load(id).finally(() => this.inflight.delete(id)); this.inflight.set(id, p); }
    return p;
  }
  private async load(id: string): Promise<Loaded | null> {
    if (this.loaded.has(id)) return this.loaded.get(id)!;
    const sum = this.region.interiors.find(s => s.id === id); if (!sum || this.loading.has(id)) return null;
    this.loading.add(id); this.log.push({ t: performance.now(), id, ev: 'load' });
    try {
      const data = await fetch(this.baseUrl + sum.file).then(r => r.json()) as InteriorData;
      const built = this.builder.build(data);
      this.root.add(built.root);
      for (const t of data.nav.tiles) this.nav.addTile(new NavTile({ key: t.key, level: t.level, v: t.v, stride: 3, t: t.t, ty: t.ty }));
      this.nav.addSeams(data.nav.seams.map(s => ({ ax: s.a[0], az: s.a[1], bx: s.b[0], bz: s.b[1], y: s.y, keys: s.tiles, owner: id, stitched: false })));
      const offs: OffMesh[] = data.nav.links.map(l => ({ id: `${id}:${l.a.level}-${l.b.level}`, kind: 'elevator', interior: id, ax: l.a.x, az: l.a.z, ay: l.a.y, alevel: l.a.level,
        bx: l.b.x, bz: l.b.z, by: l.b.y, blevel: l.b.level, cab: l.cab, cost: l.cost, ta: null, tb: null }));
      this.nav.addOffs(offs);
      const acts: Interactable[] = [];
      data.furniture.forEach((f, i) => {
        if (!f.act || !f.use) return;
        acts.push({ id: `${id}:f${i}`, interior: id, act: f.act, label: f.label ?? f.act, x: f.use[0], z: f.use[1], y: f.y - (f.y - data.ys[f.level]), level: f.level,
          face: f.face, items: f.items, seat: f.seat, table: f.table, furn: i });
      });
      if (data.elevator) {
        const E = data.elevator;
        E.floors.forEach((lv, k) => { if (data.accessible.includes(lv)) acts.push({ id: `${id}:el${lv}`, interior: id, act: 'elevator', label: 'ลิฟต์', x: E.lobby[0], z: E.lobby[1], y: E.ys[k], level: lv, off: offs, floors: data.accessible }); });
      }
      const L: Loaded = { sum, data, built, offs, acts };
      this.loaded.set(id, L);
      this.log.push({ t: performance.now(), id, ev: 'ready' });
      return L;
    } catch (e) { console.warn('interior load failed', id, e); return null; }
    finally { this.loading.delete(id); }
  }
  private unload(id: string) {
    const L = this.loaded.get(id); if (!L) return;
    this.root.remove(L.built.root);
    L.built.root.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); });
    for (const t of L.data.nav.tiles) this.nav.removeTile(t.key);
    this.nav.removeSeams(id); this.nav.removeOffs(id);
    this.loaded.delete(id); this.log.push({ t: performance.now(), id, ev: 'unload' });
    const shell = this.chunks.shell(L.sum.building); if (shell) shell.visible = true;
  }

  insideOf(x: number, z: number, y: number): { id: string; level: number } | null {
    for (const L of this.loaded.values()) {
      const D = L.data;
      if (!pip(x, z, D.footprint)) continue;
      const top = D.ys[D.levels - 1] + D.heights[D.levels - 1];
      if (y < D.ys[0] - 0.6 || y > top) continue;
      let lv = 0; for (let k = 0; k < D.levels; k++) if (y >= D.ys[k] - 0.4) lv = k;
      if (D.floors[lv]?.skip) continue;            // open street under an elevated station
      return { id: D.id, level: lv };
    }
    return null;
  }

  interactables(): Interactable[] { const out: Interactable[] = []; for (const L of this.loaded.values()) out.push(...L.acts); return out; }

  pickables(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const L of this.loaded.values()) {
      for (const f of L.built.floors) if (f.root.visible) { if (f.slab && L.data.floors[f.level]?.accessible) out.push(f.slab); }
      for (const m of L.built.pickFurn) if (m.parent?.visible !== false) out.push(m);
      if (this.cut > 0.9 || !this.inside || this.inside.id !== L.data.id) for (const m of L.built.walls) if (m.parent?.parent?.visible !== false) out.push(m);
      out.push(...L.built.exterior.children.filter(c => c.visible && (c as THREE.Mesh).isMesh));
    }
    return out;
  }
  /** วัตถุที่กล้องห้ามทะลุ */
  cameraBlockers(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const L of this.loaded.values()) {
      if (L.data.kind === 'station' && this.inside?.id !== L.data.id) continue;   // elevated: the street runs underneath
      if (L.built.exterior.visible) out.push(...L.built.exterior.children);
      for (const f of L.built.floors) if (f.root.visible && f.walls.scale.y > 0.9) out.push(...f.walls.children);
    }
    return out;
  }

  update(dt: number, px: number, pz: number, py: number, camMode: string, agents: { x: number; z: number; y: number }[],
         elevator: (id: string) => { cabY: number | null; door: number; level: number | null }, hasTicket: () => boolean = () => true) {
    this.animate(dt, agents, hasTicket);
    // load / unload
    for (const s of this.region.interiors) {
      const d = this.dist(s, px, pz);
      if (d < this.loadRadius && !this.loaded.has(s.id)) void this.ensure(s.id);
      else if (d > this.unloadRadius && this.loaded.has(s.id) && this.inside?.id !== s.id) this.unload(s.id);
    }
    this.inside = this.insideOf(px, pz, py);
    const wantCut = this.inside && camMode === 'iso' ? 0.32 : 1;
    this.cut += (wantCut - this.cut) * Math.min(1, dt * 6);
    let lit = 0;
    for (const L of this.loaded.values()) {
      const D = L.data; const B = L.built;
      const shell = this.chunks.shell(L.sum.building); if (shell) shell.visible = false;
      const me = this.inside?.id === D.id;
      B.exterior.visible = !me || camMode !== 'iso';
      for (const f of B.floors) {
        const above = me && f.level > this.inside!.level;
        f.root.visible = !above;
        f.ceiling.visible = !me || camMode !== 'iso' || f.level < this.inside!.level;
        f.railings.visible = true;
        const cutH = Math.max(0.05, Math.min(1, (me && f.level === this.inside!.level ? this.cut : 1)));
        f.walls.scale.y = me && f.level === this.inside!.level ? Math.max(1.15 / f.h, cutH) : 1;
        if (me && f.level === this.inside!.level && this.cut > 0.95) f.walls.scale.y = 1;
      }
      // doors: open when someone is near
      for (const d of B.doors) {
        let near = false;
        for (const a of agents) if (Math.abs(a.y - d.y) < 1.6 && Math.hypot(a.x - d.c[0], a.z - d.c[1]) < (d.kind === 'slide' ? 2.4 : 1.6)) { near = true; break; }
        const was = d.open;
        d.open += ((near ? 1 : 0) - d.open) * Math.min(1, dt * (d.kind === 'slide' ? 5 : 6));
        if (was < 0.05 && d.open >= 0.05 && near) this.onDoor(d.kind, D.doors[d.i].ext, D.id);
        if (d.kind === 'slide') d.leaves.forEach((lf, k) => { const s = k ? 1 : -1; lf.position.x = d.slide[k][0] + d.axis[0] * s * d.open * d.w / 2.1; lf.position.z = d.slide[k][1] + d.axis[1] * s * d.open * d.w / 2.1; });
        else { const base = -Math.atan2(d.axis[1], d.axis[0]); d.leaves[0].rotation.y = base + d.open * 1.45; }
      }
      // elevator
      if (B.cab && D.elevator) {
        const ev = elevator(D.id);
        if (ev.cabY !== null) B.cab.position.y = ev.cabY;
        for (const ed of B.elevatorDoors) {
          const lvY = D.elevator.ys[D.elevator.floors.indexOf(ed.level)];
          const atLevel = Math.abs(B.cab.position.y - lvY) < 0.05;
          const open = atLevel ? ev.door : 0;
          ed.leaves.forEach(lf => { const [bx, bz, sg] = lf.userData.base as [number, number, number]; lf.position.x = bx + ed.axis[0] * sg * open * ed.w / 2.2; lf.position.z = bz + ed.axis[1] * sg * open * ed.w / 2.2; });
        }
      }
      if (me) lit = 1;
    }
    this.light.intensity += (lit * 18 - this.light.intensity) * Math.min(1, dt * 4);
    this.light.position.set(px, py + 2.3, pz);
  }

  /** บันไดเลื่อน ประตูอัตโนมัติ และขบวนรถไฟ (ภาพ) */
  private animT = 0;
  trainInfo: { platform: number; state: 'none' | 'arriving' | 'dwell' | 'leaving'; next: number }[] = [];
  private animate(dt: number, agents: { x: number; z: number; y: number }[], hasTicket: () => boolean) {
    this.animT += dt;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    // reset once per frame (was reset per loaded interior, so any interior loaded after the station emptied the train list
    // and hid the board-the-train button)
    this.trainInfo = [];
    for (const L of this.loaded.values()) {
      const B = L.built;
      for (const E of B.escalators) {
        const ax = E.b[0] - E.a[0], az = E.b[1] - E.a[1]; const len = Math.hypot(ax, az);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(az, ax));
        E.phase = (E.phase + dt * 0.5 / len) % 1;
        for (let k = 0; k < E.n; k++) { const t = (k / E.n + E.phase) % 1; p.set(E.a[0] + ax * t, E.y0 + (E.y1 - E.y0) * t + 0.03, E.a[1] + az * t); m.compose(p, q, sc); E.mesh.setMatrixAt(k, m); }
        E.mesh.instanceMatrix.needsUpdate = true;
      }
      for (const G of B.gates) {
        const near = agents.some(a => Math.abs(a.y - G.y) < 1.2 && Math.hypot(a.x - G.x, a.z - G.z) < 1.3);
        const was = G.open;
        G.open += ((near && hasTicket() ? 1 : 0) - G.open) * Math.min(1, dt * 8);
        if (Math.abs(was - G.open) > 1e-3) {
          G.slots.forEach((k, i) => { m.copy(G.base[i]).multiply(new THREE.Matrix4().makeScale(1, 1, Math.max(0.05, 1 - G.open))); G.inst.setMatrixAt(k, m); });
          G.inst.instanceMatrix.needsUpdate = true;
        }
      }
      // trains: arrive (20 s) → dwell with doors open (25 s) → leave (20 s); one every 120 s per track, tracks offset by 60 s
      const P = 120;
      B.trains.forEach((T, i) => {
        const tau = (this.animT + i * 60 + 30) % P; let s = 0, state: 'none' | 'arriving' | 'dwell' | 'leaving' = 'none', door = 0;
        if (tau < 20) { s = T.stopS - T.dir * 160 * (1 - tau / 20) ** 2; state = 'arriving'; }
        else if (tau < 45) { s = T.stopS; state = 'dwell'; door = Math.min(1, Math.min(tau - 21, 43 - tau) / 1.2); }
        else if (tau < 65) { s = T.stopS + T.dir * 160 * ((tau - 45) / 20) ** 2; state = 'leaving'; }
        T.root.visible = state !== 'none';
        if (T.root.visible) {
          const [x, z, h] = this.builder.trackAt(T.track, T.cum, s); T.root.position.set(x, (L.data.station?.trackY ?? 10) + 0.15, z); T.root.rotation.y = h + (T.dir < 0 ? Math.PI : 0);
          void door;
        }
        this.trainInfo.push({ platform: i, state, next: state === 'none' ? P - tau : 0 });
      });
    }
  }

  /** สถานียกระดับบังตัวละครที่อยู่บนถนนด้านล่าง → ซ่อนชั่วคราว */
  elevatedRoots(): THREE.Group[] { return [...this.loaded.values()].filter(L => L.data.kind === 'station').map(L => L.built.root); }
  ready(id: string) { return this.loaded.has(id); }
  data(id: string) { return this.loaded.get(id)?.data ?? null; }
}

export { NavMesh };
