// นั่งรถไฟ BTS ระหว่างสองสถานีที่มีในเกม (ปากน้ำ E19 ↔ สำโรง E15) แบบเห็นวิวระหว่างทาง
// ฉากสร้างจากข้อมูล OSM เท่านั้น (tools/build_corridor.py): แนวราง ตำแหน่งสถานี อาคาร ถนน คลอง สวน
// ทางวิ่งยกระดับ ตอม่อ ชานชาลา และขบวนรถเป็นรูปทรงทั่วไปตามแนวรางจริง — ไม่ได้อ้างว่าตรงกับแบบจริง
import * as THREE from 'three';
import { GB, hex, ringArea, type RGB } from '../world/GeomBuilder';
import { FACADE_VARIANTS, THAI_FONT, type Materials } from '../world/Materials';

type XY = [number, number];
export interface CorridorStop { ref: string; name: string; en: string; s: number; osm: string }
export interface CorridorData {
  id: string; name: string; tracks: { pts: XY[]; len: number; stops: CorridorStop[] }[];
  buildings: [XY[], number, number, number][]; roads: [XY[], number, number][]; waterways: [XY[], number][]; water: XY[][]; parks: XY[][];
  stats: { buildings: number; estimatedHeights: number; roads: number }; notes: string[]; attribution: string; straightLineE19E15: number;
}

const TRACK_Y = 10.0, PLATFORM_Y = 10.9;
const V_MAX = 22.2, ACC = 1.0, DEC = 1.0, DWELL = 20;   // ~80 km/h, ~1 m/s² — typical metro values, not BTS timetable data
const CAR_L = 21.5, N_CAR = 3, GAP = 0.6;

class Path {
  cum: number[] = [0]; len: number;
  constructor(public pts: XY[]) {
    for (let k = 1; k < pts.length; k++) this.cum.push(this.cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    this.len = this.cum[this.cum.length - 1];
  }
  /** position and heading (atan2(dx,dz)) at distance s */
  at(s: number): [number, number, number] {
    s = Math.max(0, Math.min(this.len, s));
    let lo = 0, hi = this.cum.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] < s) lo = m; else hi = m; }
    const a = this.pts[lo], b = this.pts[hi]; const t = (s - this.cum[lo]) / ((this.cum[hi] - this.cum[lo]) || 1);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[0] - a[0], b[1] - a[1])];
  }
  nearestS(x: number, z: number) {
    let best = 0, bd = Infinity;
    for (let k = 0; k < this.pts.length - 1; k++) {
      const [ax, az] = this.pts[k], [bx, bz] = this.pts[k + 1]; const vx = bx - ax, vz = bz - az; const L2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2)); const d = Math.hypot(ax + vx * t - x, az + vz * t - z);
      if (d < bd) { bd = d; best = this.cum[k] + t * Math.sqrt(L2); }
    }
    return best;
  }
}

function ribbon(gb: GB, pts: XY[], w: number, y: number, col: RGB) {
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[k + 1]; const L = Math.hypot(bx - ax, bz - az); if (L < 0.05) continue;
    const nx = (bz - az) / L * w / 2, nz = -(bx - ax) / L * w / 2;   // this side order gives an upward normal
    // extend each piece a little so the joints overlap
    const ex = (bx - ax) / L * Math.min(w / 2, 3), ez = (bz - az) / L * Math.min(w / 2, 3);
    gb.quad([ax - ex + nx, y, az - ez + nz], [ax - ex - nx, y, az - ez - nz], [bx + ex - nx, y, bz + ez - nz], [bx + ex + nx, y, bz + ez + nz], [0, 0, 1, 1], col);
  }
}

function label(text: string, sub: string) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const x = c.getContext('2d')!;
  x.fillStyle = '#1e4f3a'; x.fillRect(0, 0, 1024, 256); x.fillStyle = '#8cc63f'; x.fillRect(0, 214, 1024, 42);
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `bold 104px ${THAI_FONT}`; x.fillText(text, 512, 92, 980);
  x.font = `44px ${THAI_FONT}`; x.fillText(sub, 512, 172, 980);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

const PLASTER: RGB[] = [hex(0xe9e2d2), hex(0xd9cfbd), hex(0xf1ede4), hex(0xcfc6b4), hex(0xe3d6c0), hex(0xd2d8d6), hex(0xe8d9c8), hex(0xc9c2b7)];

export class TrainRide {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, 1, 0.3, 2400);
  path: Path;
  stops: { ref: string; name: string; en: string; s: number }[];
  s = 0; v = 0; state: 'dwell' | 'run' | 'done' = 'dwell'; dwellT = 4; stopIdx = 0; t = 0;
  speedMul = 4; windowSide = 1; camMode: 'chase' | 'window' | 'front' = 'chase';
  cars: THREE.Group[] = [];
  onDone: () => void = () => {};
  onStop: (name: string) => void = () => {};
  private ui: HTMLDivElement; private uiNext!: HTMLDivElement; private uiBar!: HTMLDivElement; private uiSpeed!: HTMLButtonElement; private uiCam!: HTMLButtonElement;
  private camPos = new THREE.Vector3(); private camLook = new THREE.Vector3(); private camInit = false;
  meshes = { buildings: 0, triangles: 0 };

  constructor(public data: CorridorData, mats: Materials, public from: 'E19' | 'E15', opts: { background: THREE.Color | THREE.Texture | null; fogColor: THREE.Color; daylight: number }) {
    // E19 -> E15 runs on track 0 in its own direction; E15 -> E19 uses the other track, reversed
    const tr = from === 'E19' ? data.tracks[0] : (data.tracks[1] ?? data.tracks[0]);
    const pts = from === 'E19' ? tr.pts : tr.pts.slice().reverse();
    this.path = new Path(pts);
    this.stops = tr.stops.map(s => ({ ref: s.ref, name: s.name, en: s.en, s: from === 'E19' ? s.s : tr.len - s.s })).sort((a, b) => a.s - b.s);
    this.s = this.stops[0].s;
    // which side the other track is on: the window view looks out of the opposite side (towards the city, not the other deck)
    const other = data.tracks.find(t => t !== tr);
    if (other) {
      const O = new Path(other.pts); const [mx, mz, mh] = this.path.at(this.path.len / 2); const [ox, oz] = O.at(O.nearestS(mx, mz));
      const rx = -Math.cos(mh), rz = Math.sin(mh); this.windowSide = (ox - mx) * rx + (oz - mz) * rz > 0 ? -1 : 1;
    }
    const S = this.scene;
    S.background = opts.background; S.fog = new THREE.Fog(opts.fogColor, 250, 1400);
    const day = opts.daylight;
    S.add(new THREE.HemisphereLight(0xe6eef5, 0x6d6a5c, 0.5 + 1.0 * day));
    const sun = new THREE.DirectionalLight(0xfff2dd, 0.25 + 2.0 * day); sun.position.set(-300, 500, 200); S.add(sun);
    this.buildWorld(mats);
    this.buildTrain(mats);
    this.ui = this.buildUi();
  }

  private buildWorld(mats: Materials) {
    const D = this.data, S = this.scene;
    // ground (bounds of everything)
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const t of D.tracks) for (const [x, z] of t.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 + 3000, z1 - z0 + 3000), new THREE.MeshStandardMaterial({ color: 0x8f957a, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set((x0 + x1) / 2, -0.02, (z0 + z1) / 2); S.add(ground);
    const flat = new GB();
    for (const p of D.parks) flat.polygon([p], 0.03, hex(0x7f9a5d), 0.1);
    for (const p of D.water) flat.polygon([p], 0.02, hex(0x4f7e8c), 0.1);
    for (const [pts, w] of D.waterways) ribbon(flat, pts, w, 0.025, hex(0x4f7e8c));
    for (const [pts, w, br] of D.roads) ribbon(flat, pts, w, br ? 0.06 : 0.05, w >= 10 ? hex(0x585c61) : hex(0x666a6e));
    const fm = flat.mesh(mats.plain); if (fm) S.add(fm);
    // buildings: OSM footprints extruded to the OSM height (or the estimate), facades from the same atlases as the areas
    const lowW = new GB(), hiW = new GB(), roofs = new GB();
    for (const [ring0, h, , id] of D.buildings) {
      const ring = ringArea(ring0) > 0 ? ring0 : ring0.slice().reverse();
      const col = PLASTER[id % PLASTER.length]; const variant = id % FACADE_VARIANTS;
      const tall = h > 13; const gb = tall ? hiW : lowW; const fh = tall ? h / Math.max(1, Math.round(h / 3.4)) : h / Math.max(1, Math.round(h / 3.2));
      const floors = Math.max(1, Math.round(h / fh));
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.3) continue;
        const bays = Math.max(1, Math.round(L / 3.6));
        for (let k = 0; k < bays; k++) {
          const pa: XY = [a[0] + (b[0] - a[0]) * k / bays, a[1] + (b[1] - a[1]) * k / bays], pb: XY = [a[0] + (b[0] - a[0]) * (k + 1) / bays, a[1] + (b[1] - a[1]) * (k + 1) / bays];
          for (let f = 0; f < floors; f++)
            // CCW ring: interior on the left of a->b, walls must face right -> draw b->a
            gb.wall(pb[0], pb[1], pa[0], pa[1], f * fh, (f + 1) * fh, [variant / FACADE_VARIANTS + 0.002, 0, (variant + 1) / FACADE_VARIANTS - 0.002, 1], col);
        }
      }
      roofs.polygon([ring], h, [col[0] * 0.72, col[1] * 0.72, col[2] * 0.72], 0.25);
    }
    for (const [g, m] of [[lowW, mats.upper], [hiW, mats.wall], [roofs, mats.roof]] as const) { const me = g.mesh(m); if (me) { S.add(me); this.meshes.triangles += g.idx.length / 3; } }
    this.meshes.buildings = D.buildings.length;
    // viaduct deck + parapets + rails for both tracks, pillars between them
    const via = new GB(); const rails = new GB();
    for (const t of D.tracks) {
      ribbon(via, t.pts, 5.0, TRACK_Y - 0.05, hex(0xc9c6bf));
      const P = new Path(t.pts);
      for (let s = 0; s < P.len; s += 4) {
        const [x, z, h] = P.at(s); const [x2, z2] = P.at(Math.min(P.len, s + 4)); const nx = Math.cos(h), nz = -Math.sin(h);
        for (const side of [-1, 1]) via.wall(x2 + nx * side * 2.5, z2 + nz * side * 2.5, x + nx * side * 2.5, z + nz * side * 2.5, TRACK_Y - 1.0, TRACK_Y + 0.55, [0, 0, 1, 1], hex(0xd7d4cc));
        for (const side of [-1, 1]) via.wall(x + nx * side * 2.5, z + nz * side * 2.5, x2 + nx * side * 2.5, z2 + nz * side * 2.5, TRACK_Y - 1.0, TRACK_Y + 0.55, [0, 0, 1, 1], hex(0xbdb9b0));
      }
      for (const off of [-0.72, 0.72]) {
        const pts: XY[] = []; for (let s = 0; s <= P.len; s += 6) { const [x, z, h] = P.at(s); pts.push([x + Math.cos(h) * off, z - Math.sin(h) * off]); }
        ribbon(rails, pts, 0.12, TRACK_Y + 0.08, hex(0x4a4a4a));
      }
    }
    const P0 = new Path(D.tracks[0].pts), P1 = D.tracks[1] ? new Path(D.tracks[1].pts) : null;
    for (let s = 15; s < P0.len; s += 30) {
      const [x, z] = P0.at(s); let cx = x, cz = z;
      if (P1) { const [x1_, z1_] = P1.at(P1.nearestS(x, z)); cx = (x + x1_) / 2; cz = (z + z1_) / 2; }
      via.box(cx, (TRACK_Y - 1.0) / 2, cz, 1.8, TRACK_Y - 1.0, 1.8, 0, hex(0xd2cec6));
    }
    const vm = via.mesh(mats.plain); if (vm) S.add(vm);
    const rm = rails.mesh(mats.plain); if (rm) S.add(rm);
    // stations: generic platforms + roof at every OSM stop position, with the OSM station name
    const st = new GB(); const seen = new Set<string>();
    for (const t of D.tracks) for (const stp of t.stops) {
      if (seen.has(stp.ref)) continue; seen.add(stp.ref);
      const [x, z, h] = P0.at(P0.nearestS(...new Path(t.pts).at(stp.s).slice(0, 2) as XY));
      let cx = x, cz = z, half = 2.4;
      if (P1) { const [x1_, z1_] = P1.at(P1.nearestS(x, z)); cx = (x + x1_) / 2; cz = (z + z1_) / 2; half = Math.hypot(x1_ - x, z1_ - z) / 2 + 2.6; }
      const rot = -h;   // box(): local x across, z along the track
      for (const side of [-1, 1]) {
        const ox = Math.cos(h) * side * (half + 1.8), oz = -Math.sin(h) * side * (half + 1.8);
        st.box(cx + ox, PLATFORM_Y - 0.6, cz + oz, 3.6, 1.2, 150, rot, hex(0xbfbcb4));
        const ox2 = Math.cos(h) * side * (half + 3.7), oz2 = -Math.sin(h) * side * (half + 3.7);
        st.box(cx + ox2, PLATFORM_Y + 1.1, cz + oz2, 0.15, 2.2, 150, rot, hex(0x9fb5bd));
        for (const k of [-60, 0, 60]) {
          const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 1.05), new THREE.MeshBasicMaterial({ map: label(stp.name, `${stp.en} · ${stp.ref}`), side: THREE.DoubleSide }));
          const fx = Math.sin(h), fz = Math.cos(h);
          sign.position.set(cx + ox * 0.98 + fx * k, PLATFORM_Y + 3.3, cz + oz * 0.98 + fz * k); sign.rotation.y = h + Math.PI / 2; S.add(sign);
        }
      }
      st.box(cx, PLATFORM_Y + 5.2, cz, 2 * (half + 4), 0.4, 156, rot, hex(0xe3e1dc));
      st.box(cx, 6.6, cz, 2 * (half + 4), 3.6, 70, rot, hex(0xd8d6d0));   // concourse (generic)
    }
    const sm = st.mesh(mats.plain); if (sm) S.add(sm);
  }

  private buildTrain(mats: Materials) {
    for (let c = 0; c < N_CAR; c++) {
      const g = new GB();
      g.box(0, 1.85, 0, 3.1, 3.3, CAR_L, 0, hex(0xf4f5f2));
      g.box(0, 2.3, 0, 3.12, 0.9, CAR_L - 1.0, 0, hex(0x23313a));
      g.box(0, 0.95, 0, 3.14, 0.25, CAR_L, 0, hex(0x2c7a54));
      g.box(0, 3.55, 0, 2.6, 0.2, CAR_L - 1, 0, hex(0xd8dcdf));
      for (let k = 0; k < 4; k++) for (const s of [-1, 1]) g.box(s * 1.57, 1.3, -CAR_L / 2 + 2.7 + k * 5.4, 0.04, 2.0, 1.4, 0, hex(0x3a4a55));
      if (c === 0) g.box(0, 2.2, CAR_L / 2 - 0.05, 2.2, 0.3, 0.05, 0, [1, 0.95, 0.8]);
      const grp = new THREE.Group(); const m = g.mesh(mats.plain); if (m) grp.add(m);
      this.scene.add(grp); this.cars.push(grp);
    }
  }

  private buildUi() {
    const ui = document.createElement('div'); ui.className = 'ride-ui';
    ui.innerHTML = `<div class="ride-top"><div class="ride-title">🚆 BTS สายสุขุมวิท · ${this.stops[0].name} → ${this.stops[this.stops.length - 1].name}</div><div class="ride-next"></div>
      <div class="ride-bar"><div class="ride-fill"></div>${this.stops.map(s => `<span class="ride-tick" style="left:${(100 * (s.s - this.stops[0].s) / (this.stops[this.stops.length - 1].s - this.stops[0].s)).toFixed(2)}%" title="${s.name}"><i></i><b>${s.name}</b></span>`).join('')}</div></div>
      <div class="ride-btns"><button class="btn ride-cam">📷 มุมกล้อง: ภายนอก</button><button class="btn ride-speed">⏩ เร็ว ×4</button><button class="btn ride-skip">⏭ ข้ามไปถึงปลายทาง</button></div>
      <div class="ride-credit">ฉากระหว่างทาง: แนวราง สถานี อาคาร ถนน คลอง จาก © OpenStreetMap contributors (ODbL) · ความสูงอาคาร ${this.data.stats.estimatedHeights}/${this.data.stats.buildings} หลังเป็นค่าประมาณ (OSM ไม่ระบุ) · ทางยกระดับ ชานชาลา ขบวนรถ เป็นรูปทรงทั่วไป · ความเร็ว/เวลาจอดเป็นค่าประมาณ ไม่ใช่ตารางเดินรถจริง</div>`;
    document.body.appendChild(ui);
    this.uiNext = ui.querySelector('.ride-next')!; this.uiBar = ui.querySelector('.ride-fill')!;
    this.uiSpeed = ui.querySelector('.ride-speed')!; this.uiCam = ui.querySelector('.ride-cam')!;
    this.uiSpeed.onclick = () => this.cmd('speed'); this.uiCam.onclick = () => this.cmd('cam');
    (ui.querySelector('.ride-skip') as HTMLButtonElement).onclick = () => this.cmd('skip');
    return ui;
  }

  cmd(c: 'speed' | 'cam' | 'skip') {
    if (c === 'speed') { this.speedMul = this.speedMul === 4 ? 8 : this.speedMul === 8 ? 1 : 4; this.uiSpeed.textContent = this.speedMul === 1 ? '⏩ ความเร็วจริง ×1' : `⏩ เร็ว ×${this.speedMul}`; }
    if (c === 'cam') { this.camMode = this.camMode === 'chase' ? 'window' : this.camMode === 'window' ? 'front' : 'chase'; this.camInit = false;
      this.uiCam.textContent = `📷 มุมกล้อง: ${{ chase: 'ภายนอก', window: 'หน้าต่าง', front: 'หน้าขบวน' }[this.camMode]}`; }
    if (c === 'skip') this.finish();
  }

  private finish() {
    if (this.state === 'done') return;
    this.state = 'done'; this.s = this.stops[this.stops.length - 1].s; this.v = 0;
    this.ui.remove(); this.onDone();
  }
  dispose() {
    this.ui.remove();
    this.scene.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); const mt = m.material as THREE.MeshBasicMaterial | undefined; if (mt && mt.map && mt.type === 'MeshBasicMaterial') mt.map.dispose(); });
  }

  /** dt: real seconds (already multiplied by the game's test time scale) */
  update(dt: number, aspect: number) {
    if (this.state !== 'done') {
      let sim = Math.min(dt, 0.25) * this.speedMul; this.t += sim;
      while (sim > 0 && (this.state as string) !== 'done') {
        const h = Math.min(0.05, sim); sim -= h;
        if (this.state === 'dwell') {
          this.dwellT -= h;
          if (this.dwellT <= 0) { if (this.stopIdx >= this.stops.length - 1) { this.finish(); break; } this.state = 'run'; this.stopIdx++; }
          continue;
        }
        const target = this.stops[this.stopIdx].s; const rem = target - this.s;
        const brake = (this.v * this.v) / (2 * DEC);
        if (rem <= brake + 0.05) this.v = Math.max(0.6, this.v - DEC * h); else this.v = Math.min(V_MAX, this.v + ACC * h);
        this.s += this.v * h;
        if (this.s >= target - 0.05) {
          this.s = target; this.v = 0; this.state = 'dwell';
          const last = this.stopIdx >= this.stops.length - 1; this.dwellT = last ? 2 : DWELL;
          this.onStop(this.stops[this.stopIdx].name);
        }
      }
    }
    // train cars: the middle of the train is at s, cars follow the curve
    const total = N_CAR * CAR_L + (N_CAR - 1) * GAP;
    this.cars.forEach((g, i) => {
      const sc = this.s + total / 2 - CAR_L / 2 - i * (CAR_L + GAP);
      const [x, z] = this.path.at(sc); const [xa, za] = this.path.at(sc + CAR_L / 2 - 2), [xb, zb] = this.path.at(sc - CAR_L / 2 + 2);
      g.position.set(x, TRACK_Y + 0.15, z); g.rotation.y = Math.atan2(xa - xb, za - zb);
    });
    // camera
    const [x, z, h] = this.path.at(this.s); const fx = Math.sin(h), fz = Math.cos(h); const rx = -fz, rz = fx;
    const P = new THREE.Vector3(), L = new THREE.Vector3();
    if (this.camMode === 'chase') {
      const [bx, bz] = this.path.at(this.s - 55), [lx, lz] = this.path.at(this.s + 30);
      // beside the viaduct and below the station roofs (roof at ~16 m), so the train stays visible at stations too
      P.set(bx + rx * 12, TRACK_Y + 4.5, bz + rz * 12); L.set(lx, TRACK_Y + 1.5, lz);
    } else if (this.camMode === 'window') {
      const w = this.windowSide; P.set(x + rx * 1.1 * w, TRACK_Y + 2.25, z + rz * 1.1 * w); L.set(x + rx * 20 * w + fx * 9, TRACK_Y + 1.6, z + rz * 20 * w + fz * 9);
    } else {
      const [ax, az] = this.path.at(this.s + total / 2 + 0.4), [lx, lz] = this.path.at(this.s + total / 2 + 120);
      P.set(ax, TRACK_Y + 2.6, az); L.set(lx, TRACK_Y + 1.0, lz);
    }
    if (!this.camInit) { this.camPos.copy(P); this.camLook.copy(L); this.camInit = true; }
    this.camPos.copy(P); this.camLook.lerp(L, this.camMode === 'chase' ? Math.min(1, dt * 6) : 1);
    this.camera.position.copy(this.camPos); this.camera.lookAt(this.camLook);
    if (Math.abs(this.camera.aspect - aspect) > 1e-3) { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }
    // ui
    const first = this.stops[0].s, lastS = this.stops[this.stops.length - 1].s;
    this.uiBar.style.width = (100 * (this.s - first) / (lastS - first)).toFixed(1) + '%';
    const nx = this.stops[this.stopIdx];
    this.uiNext.textContent = this.state === 'dwell' && this.stopIdx > 0
      ? (this.stopIdx === this.stops.length - 1 ? `ถึงสถานี${nx.name} (${nx.en}) แล้ว` : `จอดที่สถานี${nx.name} (${nx.en}) · ในเกมลงได้เฉพาะปลายทาง`)
      : this.state === 'dwell' ? `ประตูกำลังปิด · สถานีต่อไป ${this.stops[1].name}`
      : `สถานีต่อไป: ${nx.name} (${nx.en}) · อีก ${Math.max(0, Math.round(nx.s - this.s))} ม. · ${Math.round(this.v * 3.6)} กม./ชม.`;
  }

  info() {
    return { from: this.from, s: +this.s.toFixed(1), v: +this.v.toFixed(2), state: this.state, stopIdx: this.stopIdx, stops: this.stops.map(s => [s.ref, s.name, Math.round(s.s)]),
      len: Math.round(this.path.len), camMode: this.camMode, speedMul: this.speedMul, t: Math.round(this.t), next: this.uiNext.textContent,
      buildings: this.meshes.buildings, triangles: this.meshes.triangles, children: this.scene.children.length };
  }
}
