// ทยอยโหลด/ถอด chunk ตามตำแหน่งตัวละคร + พื้นที่ที่เส้นทางต้องใช้ (corridor)
import * as THREE from 'three';
import type { BuildingData, ChunkData, RegionData, V2 } from '../types';
import { NavMesh, NavTile } from '../nav/NavMesh';
import { ChunkBuilder, pointInPolys, type BuiltChunk } from './ChunkBuilder';

export type ChunkStatus = 'none' | 'loading' | 'building' | 'ready';
interface Entry { key: string; i: number; j: number; file: string; status: ChunkStatus; built?: BuiltChunk; data?: ChunkData; loadedAt?: number; }

export interface ChunkManagerOpts { baseUrl: string; latencyMs: number; loadRadius: number; unloadRadius: number; maxConcurrent: number; }

export class ChunkManager {
  entries = new Map<string, Entry>();
  pinned = new Set<string>();
  private inflight = 0;
  private buildQueue: Entry[] = [];
  root = new THREE.Group();
  onChange: () => void = () => {};
  log: { t: number; key: string; ev: 'load' | 'ready' | 'unload' }[] = [];
  focus: V2 = { x: 0, z: 0 };

  constructor(public region: RegionData, private builder: ChunkBuilder, public nav: NavMesh, public opts: ChunkManagerOpts) {
    for (const c of region.chunks) this.entries.set(NavMesh.key(c.i, c.j), { key: NavMesh.key(c.i, c.j), i: c.i, j: c.j, file: c.file, status: 'none' });
    this.root.name = 'chunks';
  }

  bounds(i: number, j: number): [number, number, number, number] {
    const g = this.region.grid, s = this.region.chunkSize;
    return [g.x0 + i * s, g.z0 + j * s, g.x0 + (i + 1) * s, g.z0 + (j + 1) * s];
  }
  keyAt(x: number, z: number): string | null {
    const g = this.region.grid, s = this.region.chunkSize;
    const i = Math.floor((x - g.x0) / s), j = Math.floor((z - g.z0) / s);
    if (i < 0 || j < 0 || i >= g.nx || j >= g.nz) return null;
    return NavMesh.key(i, j);
  }
  distTo(e: Entry, p: V2) {
    const [x0, z0, x1, z1] = this.bounds(e.i, e.j);
    const dx = Math.max(x0 - p.x, 0, p.x - x1), dz = Math.max(z0 - p.z, 0, p.z - z1);
    return Math.hypot(dx, dz);
  }
  isReady(key: string) { return this.entries.get(key)?.status === 'ready'; }
  allReady(keys: Iterable<string>) { for (const k of keys) if (!this.isReady(k)) return false; return true; }
  readyKeys() { return [...this.entries.values()].filter(e => e.status === 'ready').map(e => e.key); }

  /** ปักหมุด chunk ที่เส้นทางต้องผ่าน — จะถูกโหลดก่อนและไม่ถูกถอดจนกว่าจะปลดหมุด */
  require(keys: Set<string>) { this.pinned = keys; this.pump(); }

  update(focus: V2) {
    this.focus = focus;
    // build at most one chunk per frame (time slicing keeps the frame rate smooth while walking)
    const e = this.buildQueue.shift();
    if (e) this.finishBuild(e);
    this.pump();
    // unload far chunks
    for (const en of this.entries.values()) {
      if (en.status === 'ready' && !this.pinned.has(en.key) && this.distTo(en, focus) > this.opts.unloadRadius) this.unload(en);
    }
  }

  private pump() {
    const want = [...this.entries.values()].filter(e => e.status === 'none' && (this.pinned.has(e.key) || this.distTo(e, this.focus) < this.opts.loadRadius));
    want.sort((a, b) => (this.pinned.has(b.key) ? 1 : 0) - (this.pinned.has(a.key) ? 1 : 0) || this.distTo(a, this.focus) - this.distTo(b, this.focus));
    for (const e of want) {
      if (this.inflight >= this.opts.maxConcurrent) break;
      this.load(e);
    }
  }

  private async load(e: Entry) {
    e.status = 'loading'; this.inflight++; this.log.push({ t: performance.now(), key: e.key, ev: 'load' }); this.onChange();
    try {
      const lat = this.opts.latencyMs;
      const [res] = await Promise.all([fetch(this.opts.baseUrl + e.file), new Promise(r => setTimeout(r, lat * (0.6 + Math.random() * 0.8)))]);
      if (!res.ok) throw new Error(res.status + ' ' + e.file);
      e.data = await res.json() as ChunkData;
      e.status = 'building'; this.buildQueue.push(e);
    } catch (err) {
      console.warn('chunk load failed', e.key, err); e.status = 'none';
    } finally { this.inflight--; this.onChange(); }
  }

  private finishBuild(e: Entry) {
    if (e.status !== 'building' || !e.data) return;
    const d = e.data;
    e.built = this.builder.build(d);
    e.built.generated.visible = this.showGenerated;
    this.root.add(e.built.group);
    this.nav.addTile(new NavTile({ key: e.key, level: 0, chunk: { i: d.i, j: d.j, bounds: d.bounds }, v: d.nav.v, stride: 2, t: d.nav.t, ty: d.nav.ty, typeHeights: this.nav.heights }));
    e.status = 'ready'; e.loadedAt = performance.now();
    this.log.push({ t: performance.now(), key: e.key, ev: 'ready' });
    this.onChange();
  }

  private unload(e: Entry) {
    if (e.built) {
      this.root.remove(e.built.group);
      e.built.group.traverse(o => {
        const m = o as THREE.Mesh;
        if ((m as unknown as THREE.InstancedMesh).isInstancedMesh) { (m as unknown as THREE.InstancedMesh).dispose(); return; }
        if (m.geometry) m.geometry.dispose();
      });
    }
    this.nav.removeTile(e.key);
    e.built = undefined; e.data = undefined; e.status = 'none';
    this.log.push({ t: performance.now(), key: e.key, ev: 'unload' });
    this.onChange();
  }

  pickables(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const e of this.entries.values()) if (e.built) out.push(...e.built.pickables);
    return out;
  }
  shell(buildingId: string): THREE.Object3D | null {
    for (const e of this.entries.values()) { const s = e.built?.shells.get(buildingId); if (s) return s; }
    return null;
  }
  setGeneratedVisible(v: boolean) { this.showGenerated = v; for (const e of this.entries.values()) if (e.built) e.built.generated.visible = v; }
  showGenerated = true;
  overheads(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const e of this.entries.values()) if (e.built) out.push(...e.built.overhead);
    return out;
  }
  building(id: string): BuildingData | null {
    for (const e of this.entries.values()) { const b = e.built?.buildings.get(id); if (b) return b; }
    return null;
  }
  inWater(x: number, z: number): boolean {
    const k = this.keyAt(x, z); if (!k) return false;
    const e = this.entries.get(k); return !!e?.built && pointInPolys(x, z, e.built.water);
  }
}
