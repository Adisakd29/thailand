// ชั้นแผนที่ทั้งจังหวัด: โหลดไทล์ 1 กม. รอบผู้เล่น (อาคาร ถนน น้ำ การใช้ที่ดิน จาก OSM) แล้วสร้างเมชทีละไทล์
import * as THREE from 'three';
import { meshTile, type TileData, type GeoBuf, type MatKey } from './tileMesher';

type XY = [number, number];
export interface ProvinceMeta {
  name: string; tile: number; bounds: [number, number, number, number]; origin: { lat: number; lon: number };
  tiles: [number, number, number, number][];
  districts: { id: string; name: string; en: string; osm: string; rings: XY[][] }[];
  places: { name: string; en?: string; kind: string; x: number; z: number }[];
  pois: { name: string; en?: string; kind: string; label: string; x: number; z: number }[];
  areas: { id: string; name: string; ring: XY[]; x: number; z: number; lat: number; lon: number }[];
  stats: { buildings: number; buildingsWithOsmHeight: number; roadEdges: number; roadNodes: number; landKm2: number; tiles: number };
  notes: string[]; attribution: string;
}

function facadeTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d')!;
  x.fillStyle = '#fff'; x.fillRect(0, 0, 64, 64);
  x.fillStyle = '#e6e0d4'; x.fillRect(0, 58, 64, 6);
  x.fillStyle = '#56636b'; x.fillRect(12, 16, 40, 30);
  x.fillStyle = '#7f8f97'; x.fillRect(12, 16, 40, 6);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export class ProvinceWorld {
  root = new THREE.Group();
  loaded = new Map<string, THREE.Group>();
  private fetching = new Set<string>();
  private ready: { k: string; bufs: GeoBuf[]; tris: number }[] = [];
  private have: Set<string>;
  private mats: Record<MatKey, THREE.Material>;
  private workers: Worker[] = []; private rr = 0;
  /** mode: 'worker' = tiles are downloaded and meshed in Web Workers; 'main' = fallback on the main thread */
  stats = { built: 0, failed: 0, tris: 0, buildMs: [] as number[], workerMs: [] as number[], mode: 'main' as 'worker' | 'main' };
  constructor(public meta: ProvinceMeta, private base: string, useWorkers = true) {
    this.have = new Set(meta.tiles.map(t => `${t[0]}_${t[1]}`));
    this.mats = {
      wall: new THREE.MeshStandardMaterial({ map: facadeTexture(), vertexColors: true, roughness: 0.85 }),
      roof: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }),
      flat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }),
      water: new THREE.MeshStandardMaterial({ color: 0x4d8597, roughness: 0.25, metalness: 0.1 }),
      concrete: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
    };
    this.root.name = 'province';
    const [x0, z0, x1, z1] = meta.bounds;
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 + 20000, z1 - z0 + 20000), this.mats.water);
    sea.rotation.x = -Math.PI / 2; sea.position.set((x0 + x1) / 2, -0.35, (z0 + z1) / 2); this.root.add(sea);
    if (useWorkers && typeof Worker !== 'undefined') {
      try {
        const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
        for (let i = 0; i < n; i++) {
          const w = new Worker(new URL('./tileWorker.ts', import.meta.url), { type: 'module' });
          w.onmessage = (e: MessageEvent<{ k: string; bufs?: GeoBuf[]; tris?: number; ms?: number; error?: string }>) => {
            const m = e.data; this.fetching.delete(m.k);
            if (m.error || !m.bufs) { this.stats.failed++; return; }
            this.stats.workerMs.push(+(m.ms ?? 0).toFixed(1)); this.ready.push({ k: m.k, bufs: m.bufs, tris: m.tris ?? 0 });
          };
          w.onerror = () => { this.stats.failed++; };
          this.workers.push(w);
        }
        this.stats.mode = 'worker';
      } catch { this.workers = []; }
    }
  }
  /** load/unload tiles around (x, z); turn at most one finished tile into meshes per call */
  update(x: number, z: number, radius: number) {
    const T = this.meta.tile; const ci = Math.floor(x / T), cj = Math.floor(z / T); const R = Math.ceil(radius / T);
    const want: [number, string][] = [];
    for (let i = ci - R; i <= ci + R; i++) for (let j = cj - R; j <= cj + R; j++) {
      const k = `${i}_${j}`; if (!this.have.has(k)) continue;
      const d = this.tileDist(k, x, z);
      if (d <= radius) want.push([d, k]);
    }
    want.sort((a, b) => a[0] - b[0]);
    const maxInFlight = this.workers.length ? this.workers.length * 2 : 3;
    for (const [, k] of want) {
      if (this.loaded.has(k) || this.fetching.has(k) || this.ready.some(r => r.k === k)) continue;
      if (this.fetching.size >= maxInFlight) break;
      this.fetching.add(k);
      const url = new URL(`${this.base}tiles/${k}.json`, location.href).href;
      if (this.workers.length) { this.workers[this.rr++ % this.workers.length].postMessage({ k, url }); continue; }
      fetch(url).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then((d: TileData) => { const t0 = performance.now(); const { bufs, tris } = meshTile(d); this.stats.workerMs.push(+(performance.now() - t0).toFixed(1)); this.ready.push({ k, bufs, tris }); })
        .catch(() => { this.stats.failed++; }).finally(() => this.fetching.delete(k));
    }
    if (this.ready.length) {
      this.ready.sort((a, b) => this.tileDist(a.k, x, z) - this.tileDist(b.k, x, z));
      const r = this.ready.shift()!;
      if (!this.loaded.has(r.k) && this.tileDist(r.k, x, z) <= radius + T) { const t0 = performance.now(); this.attach(r.k, r.bufs, r.tris); this.stats.buildMs.push(+(performance.now() - t0).toFixed(1)); }
    }
    for (const [k, g] of this.loaded) if (this.tileDist(k, x, z) > radius + 700) { this.root.remove(g); g.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); }); this.loaded.delete(k); }
  }
  private tileDist(k: string, x: number, z: number) {
    const T = this.meta.tile; const [i, j] = k.split('_').map(Number);
    return Math.hypot(Math.max(i * T - x, 0, x - (i + 1) * T), Math.max(j * T - z, 0, z - (j + 1) * T));
  }
  private attach(k: string, bufs: GeoBuf[], tris: number) {
    const [i, j] = k.split('_').map(Number); const T = this.meta.tile;
    const g = new THREE.Group(); g.name = 'tile ' + k; g.position.set(i * T, 0, j * T);
    for (const b of bufs) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(b.pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(b.nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(b.uv, 2)); geo.setAttribute('color', new THREE.BufferAttribute(b.col, 3));
      geo.setIndex(new THREE.BufferAttribute(b.idx, 1)); geo.computeBoundingSphere();
      const m = new THREE.Mesh(geo, this.mats[b.mat]); m.matrixAutoUpdate = false; m.updateMatrix(); g.add(m);
    }
    g.updateMatrixWorld(true);
    this.root.add(g); this.loaded.set(k, g); this.stats.built++; this.stats.tris += tris;
  }
}
