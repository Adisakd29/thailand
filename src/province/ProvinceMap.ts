// แผนที่ทั้งจังหวัด (เต็มจอ): เลื่อน/ซูม แตะเลือกจุดหมาย ค้นหาสถานที่ (ชื่อจาก OSM) แล้วสั่งขับไป
import type { ProvinceMeta } from './ProvinceWorld';
import type { TM } from './Geo';

type XY = [number, number];
export interface Overview { roads: Record<string, XY[][]>; land: XY[][]; boundary: XY[][]; districts: { name: string; rings: XY[][] }[] }
export interface MapPick { x: number; z: number; name: string; kind: string }

export class ProvinceMap {
  el: HTMLDivElement; private cv: HTMLCanvasElement; private ctx: CanvasRenderingContext2D;
  private cx = 0; private cz = 0; private scale = 0.05;   // px per metre
  private pick: MapPick | null = null;
  open = false;
  player = { x: 0, z: 0, h: 0 }; route: XY[] = [];
  onGo: (p: MapPick) => void = () => {};
  onArea: (id: string) => void = () => {};
  private info: HTMLDivElement; private list: HTMLDivElement; private input: HTMLInputElement;
  constructor(private meta: ProvinceMeta, private ov: Overview, private tm: TM) {
    const el = this.el = document.createElement('div'); el.className = 'pmap hidden';
    el.innerHTML = `<canvas></canvas>
      <div class="pmap-top"><input type="search" placeholder="ค้นหา: อำเภอ ตำบล วัด ห้าง โรงเรียน ตลาด…" /><button class="btn close pmap-close">✕ ปิด</button></div>
      <div class="pmap-list hidden"></div>
      <div class="pmap-zoom"><button class="btn small" data-z="1.6">＋</button><button class="btn small" data-z="0.625">－</button><button class="btn small pmap-me">◎</button></div>
      <div class="pmap-info hidden"></div>
      <div class="pmap-scale"></div>
      <div class="pmap-credit">${meta.attribution} · ขอบเขตจังหวัด/อำเภอ: OSM relation</div>`;
    document.body.appendChild(el);
    this.cv = el.querySelector('canvas')!; this.ctx = this.cv.getContext('2d')!;
    this.info = el.querySelector('.pmap-info')!; this.list = el.querySelector('.pmap-list')!; this.input = el.querySelector('input')!;
    (el.querySelector('.pmap-close') as HTMLButtonElement).onclick = () => this.hide();
    el.querySelectorAll<HTMLButtonElement>('[data-z]').forEach(b => b.onclick = () => { this.zoomAt(innerWidth / 2, innerHeight / 2, +b.dataset.z!); });
    (el.querySelector('.pmap-me') as HTMLButtonElement).onclick = () => { this.cx = this.player.x; this.cz = this.player.z; this.draw(); };
    this.input.oninput = () => this.search(this.input.value);
    // pan / pinch / tap
    const pts = new Map<number, { x: number; y: number }>(); let moved = 0; let pinch0 = 0;
    this.cv.addEventListener('pointerdown', e => { this.cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); } });
    this.cv.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId); if (!p) return;
      if (pts.size === 2) { const o = [...pts.entries()].find(([k]) => k !== e.pointerId)![1]; const d = Math.hypot(e.clientX - o.x, e.clientY - o.y); if (pinch0 > 0) this.zoomAt((e.clientX + o.x) / 2, (e.clientY + o.y) / 2, d / pinch0); pinch0 = d; }
      else { this.cx -= (e.clientX - p.x) / this.scale; this.cz -= (e.clientY - p.y) / this.scale; }
      moved += Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y); p.x = e.clientX; p.y = e.clientY; this.draw();
    });
    const up = (e: PointerEvent) => { const had = pts.delete(e.pointerId); if (had && moved < 8 && pts.size === 0) this.tap(e.clientX, e.clientY); if (pts.size < 2) pinch0 = 0; };
    this.cv.addEventListener('pointerup', up); this.cv.addEventListener('pointercancel', e => pts.delete(e.pointerId));
    this.cv.addEventListener('wheel', e => { e.preventDefault(); this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    addEventListener('resize', () => { if (this.open) this.draw(); });
  }
  show() {
    this.open = true; this.el.classList.remove('hidden');
    this.cx = this.player.x; this.cz = this.player.z; this.scale = Math.min(innerWidth, innerHeight) / 12000;
    this.draw();
  }
  hide() { this.open = false; this.el.classList.add('hidden'); this.list.classList.add('hidden'); }
  private zoomAt(sx: number, sy: number, f: number) {
    const [wx, wz] = this.toWorld(sx, sy); this.scale = Math.max(0.004, Math.min(2, this.scale * f));
    const [nx, nz] = this.toWorld(sx, sy); this.cx += wx - nx; this.cz += wz - nz; this.draw();
  }
  private toWorld(sx: number, sy: number): XY { return [this.cx + (sx - innerWidth / 2) / this.scale, this.cz + (sy - innerHeight / 2) / this.scale]; }
  private toScreen(x: number, z: number): XY { return [(x - this.cx) * this.scale + innerWidth / 2, (z - this.cz) * this.scale + innerHeight / 2]; }
  /** search places, POIs, districts and the walkable areas by name (Thai or English) */
  search(q: string) {
    q = q.trim().toLowerCase(); if (!q) { this.list.classList.add('hidden'); return; }
    const res: MapPick[] = [];
    for (const a of this.meta.areas) if (a.name.toLowerCase().includes(q)) res.push({ x: a.x, z: a.z, name: a.name, kind: 'ย่านเดินได้' });
    for (const d of this.meta.districts) if (d.name?.toLowerCase().includes(q) || d.en?.toLowerCase().includes(q)) { const c = centroid(d.rings[0]); res.push({ x: c[0], z: c[1], name: d.name, kind: 'อำเภอ' }); }
    for (const p of this.meta.places) if (p.name.toLowerCase().includes(q) || p.en?.toLowerCase().includes(q)) res.push({ x: p.x, z: p.z, name: p.name, kind: p.kind === 'village' ? 'หมู่บ้าน' : p.kind === 'town' ? 'เมือง' : 'ชุมชน' });
    for (const p of this.meta.pois) if (p.name.toLowerCase().includes(q) || p.en?.toLowerCase().includes(q)) res.push({ x: p.x, z: p.z, name: p.name, kind: p.label });
    this.list.innerHTML = res.length ? res.slice(0, 40).map((r, i) => `<div class="row" data-i="${i}"><b>${esc(r.name)}</b><span>${r.kind}</span></div>`).join('') : '<div class="row"><span>ไม่พบในข้อมูล OSM</span></div>';
    this.list.classList.remove('hidden');
    this.list.querySelectorAll<HTMLDivElement>('[data-i]').forEach(d => d.onclick = () => { const r = res[+d.dataset.i!]; this.list.classList.add('hidden'); this.cx = r.x; this.cz = r.z; this.scale = Math.max(this.scale, 0.08); this.select(r); });
    return res;
  }
  private tap(sx: number, sy: number) {
    const [x, z] = this.toWorld(sx, sy);
    // nearest named thing within 30 px, else the nearest place name around
    let best: MapPick | null = null, bd = 30 / this.scale;
    for (const p of this.meta.pois) { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = { x: p.x, z: p.z, name: p.name, kind: p.label }; } }
    if (!best) {
      let pd = Infinity, pn = ''; for (const p of this.meta.places) { const d = Math.hypot(p.x - x, p.z - z); if (d < pd) { pd = d; pn = p.name; } }
      best = { x, z, name: pd < 2500 ? `ใกล้${pn}` : 'จุดที่เลือก', kind: 'ตำแหน่งบนแผนที่' };
    }
    this.select(best);
  }
  select(p: MapPick) {
    this.pick = p;
    const [lat, lon] = this.tm.toLatLon(p.x, p.z);
    const area = this.meta.areas.find(a => inRing(p.x, p.z, a.ring));
    const d = Math.hypot(p.x - this.player.x, p.z - this.player.z);
    this.info.innerHTML = `<b>${esc(p.name)}</b><div class="sub">${p.kind} · ห่างเป็นเส้นตรง ${d < 1000 ? Math.round(d) + ' ม.' : (d / 1000).toFixed(1) + ' กม.'}</div>
      <div class="sub">${lat.toFixed(5)}, ${lon.toFixed(5)} · <a href="https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}" target="_blank" rel="noopener">ดูใน Google Maps</a></div>
      <div class="btns"><button class="btn pmap-go">🚗 ขับไปที่นี่</button>${area ? `<button class="btn pmap-area">🚶 ไปเดินใน${esc(area.name)}</button>` : ''}</div>`;
    this.info.classList.remove('hidden');
    (this.info.querySelector('.pmap-go') as HTMLButtonElement).onclick = () => { this.hide(); this.onGo(p); };
    const ab = this.info.querySelector('.pmap-area') as HTMLButtonElement | null; if (ab && area) ab.onclick = () => this.onArea(area.id);
    this.draw();
  }
  draw() {
    if (!this.open) return;
    const W = innerWidth, H = innerHeight, dpr = Math.min(2, devicePixelRatio);
    if (this.cv.width !== W * dpr) { this.cv.width = W * dpr; this.cv.height = H * dpr; }
    const c = this.ctx; c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#9cc3cf'; c.fillRect(0, 0, W, H);
    const path = (ring: XY[]) => { c.beginPath(); ring.forEach(([x, z], i) => { const [sx, sy] = this.toScreen(x, z); if (i) c.lineTo(sx, sy); else c.moveTo(sx, sy); }); };
    c.fillStyle = '#eceadf'; for (const r of this.ov.land) { path(r); c.fill(); }
    // district boundaries + names
    c.strokeStyle = 'rgba(120,80,140,.6)'; c.lineWidth = 1.5; c.setLineDash([6, 4]);
    for (const d of this.ov.districts) for (const r of d.rings) { path(r); c.stroke(); }
    c.setLineDash([]);
    c.strokeStyle = 'rgba(110,60,130,.9)'; c.lineWidth = 2.5; for (const r of this.ov.boundary) { path(r); c.stroke(); }
    // walkable areas
    for (const a of this.meta.areas) { path(a.ring); c.closePath(); c.fillStyle = 'rgba(31,138,138,.22)'; c.fill(); c.strokeStyle = '#1f8a8a'; c.lineWidth = 2; c.stroke(); }
    // roads
    const RS: Record<string, [string, number]> = { 0: ['#e07b39', 3.2], 1: ['#e6a23c', 2.8], 2: ['#f0c24f', 2.4], 3: ['#f3dc84', 1.8], 4: ['#ffffff', 1.4] };
    for (const k of ['4', '3', '2', '1', '0']) {
      const ls = this.ov.roads[k]; if (!ls) continue; if (+k >= 4 && this.scale < 0.02) continue;
      c.strokeStyle = RS[k][0]; c.lineWidth = RS[k][1]; c.lineCap = 'round';
      for (const l of ls) { path(l); c.stroke(); }
    }
    // labels
    c.font = '600 13px system-ui, sans-serif'; c.textAlign = 'center'; c.fillStyle = '#4b2a5a';
    for (const d of this.meta.districts) { const [x, z] = centroid(d.rings[0]); const [sx, sy] = this.toScreen(x, z); c.fillText(d.name, sx, sy); }
    c.fillStyle = '#145e5e'; for (const a of this.meta.areas) { const [sx, sy] = this.toScreen(a.x, a.z); c.fillText('🚶 ' + a.name, sx, sy - 10); }
    if (this.scale > 0.03) { c.font = '11px system-ui, sans-serif'; c.fillStyle = '#333'; for (const p of this.meta.places) { if (p.kind !== 'town' && p.kind !== 'suburb' && this.scale < 0.08) continue; const [sx, sy] = this.toScreen(p.x, p.z); if (sx > -50 && sx < W + 50 && sy > -20 && sy < H + 20) c.fillText(p.name, sx, sy); } }
    // route
    if (this.route.length > 1) { c.strokeStyle = '#1f6fd1'; c.lineWidth = 4; path(this.route); c.stroke(); }
    if (this.pick) { const [sx, sy] = this.toScreen(this.pick.x, this.pick.z); c.fillStyle = '#d23c3c'; c.beginPath(); c.arc(sx, sy - 12, 8, 0, Math.PI * 2); c.fill(); c.beginPath(); c.moveTo(sx - 6, sy - 8); c.lineTo(sx + 6, sy - 8); c.lineTo(sx, sy); c.fill(); }
    // player arrow
    const [px, py] = this.toScreen(this.player.x, this.player.z); const h = this.player.h;
    c.save(); c.translate(px, py); c.rotate(Math.PI - h); c.fillStyle = '#1f6fd1'; c.strokeStyle = '#fff'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, -11); c.lineTo(8, 9); c.lineTo(0, 4); c.lineTo(-8, 9); c.closePath(); c.fill(); c.stroke(); c.restore();
    // scale bar (true ground metres: the projection keeps scale within 0.002 %)
    const target = 120 / this.scale; const p10 = 10 ** Math.floor(Math.log10(target)); const m = [1, 2, 5].map(k => k * p10).filter(v => v <= target).pop() ?? p10;
    const sb = this.el.querySelector('.pmap-scale') as HTMLDivElement;
    sb.innerHTML = `<i style="width:${(m * this.scale).toFixed(0)}px"></i>${m >= 1000 ? m / 1000 + ' กม.' : m + ' ม.'}`;
  }
}

export function centroid(r: XY[]): XY { let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length]; }
export function inRing(x: number, z: number, r: XY[]) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
