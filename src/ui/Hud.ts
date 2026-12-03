// HUD แบบเกม Open World: สถานะ, เงิน, เวลา/อากาศ, ตำแหน่ง+ความถูกต้องของข้อมูล, มินิแมพ, ภารกิจ, ปุ่มโต้ตอบ, จอยสติ๊ก, เมนู
import type { CountryData, Destination, RegionData, V2 } from '../types';
import { CATALOG, MENU, itemById, type Item, type Sim } from '../game/Sim';

export interface HudState {
  pos: V2; heading: number; path: V2[]; pathIdx: number;
  chunkStatus: Map<string, string>; pinned: Set<string>;
  status: string; targetLabel: string | null; remaining: number;
  place: string; inside: { name: string; level: number; acc: string } | null;
  clock: string; day: number; weather: string; level: number; tempC?: number;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export class Hud {
  root = el('div', 'hud');
  private toastBox = el('div', 'toasts');
  private statusLine = el('div', 'statusline');
  private placeBox = el('div', 'place');
  private needsBox = el('div', 'needs');
  private moneyBox = el('div', 'money');
  private timeBox = el('div', 'time');
  private mini = el('canvas', 'minimap') as HTMLCanvasElement;
  private miniBase: HTMLCanvasElement | null = null;
  private questBox = el('div', 'quest');
  private promptBtn = el('button', 'prompt hidden');
  private loading = el('div', 'loadpill');
  private debugBox = el('pre', 'debug');
  private sheet = el('div', 'modal hidden');
  private bubble = el('div', 'bubble hidden');
  touch = matchMedia('(pointer: coarse)').matches;
  onDest: (d: Destination) => void = () => {};
  onMinimap: (p: V2) => void = () => {};
  onRun: (on: boolean) => void = () => {};
  onDebug: (on: boolean) => void = () => {};
  onCamera: (a: 'left' | 'right' | 'in' | 'out' | 'reset') => void = () => {};
  onCamMode: () => string = () => 'iso';
  onInteract: () => void = () => {};
  onJump: () => void = () => {};
  onJoystick: (x: number, y: number) => void = () => {};
  onSave: () => void = () => {};
  onLoad: () => void = () => {};
  onNewGame: () => void = () => {};
  onSetting: (k: string, v: string | boolean) => void = () => {};
  /** graphics settings (src/gfx/Graphics.ts) */
  gfx: { preset: string; values: Record<string, unknown> } = { preset: 'auto', values: {} };
  onGfx: (k: string, v: string | number | boolean) => void = () => {};
  onUseItem: (id: string) => void = () => {};
  onOpen: () => void = () => {};
  onBench: () => void = () => {};
  formatLast: (r: unknown) => string = r => JSON.stringify(r, null, 1);
  /** ข้อความยาว + ปุ่มคัดลอก */
  openText(title: string, text: string, note: string) {
    const body = el('div', 'list');
    const pre = el('pre', 'benchtxt'); pre.textContent = text; body.append(pre);
    const b = el('button', 'btn', '📋 คัดลอกผล') as HTMLButtonElement;
    b.onclick = async () => { try { await navigator.clipboard.writeText(text); b.textContent = 'คัดลอกแล้ว ✓'; } catch { const r = document.createRange(); r.selectNodeContents(pre); const sel = getSelection(); sel?.removeAllRanges(); sel?.addRange(r); b.textContent = 'เลือกข้อความแล้ว — กดคัดลอกเอง'; } };
    body.append(b); if (note) body.append(el('p', 'note', esc(note)));
    this.open(title, body);
  }
  debugOn = false;
  private miniSize = 0;
  private bars: Record<string, HTMLElement> = {};
  settings: Record<string, string | boolean> = { quality: 'auto', sound: true, generated: true, weather: 'auto', camera: 'iso' };
  private camBtn: HTMLButtonElement;
  private runBtn: HTMLButtonElement;

  constructor(private region: RegionData, private country: CountryData, private sim: Sim) {
    document.body.appendChild(this.root);
    // top-left: place + status bars
    const tl = el('div', 'tl');
    const row = el('div', 'tlrow'); row.append(this.timeBox, this.moneyBox);
    tl.append(this.placeBox, row, this.needsBox, this.statusLine);
    this.statusLine.style.display = 'none';
    for (const [k, ic, nm] of [['hunger', 'อิ่ม', 'ความอิ่ม'], ['energy', 'แรง', 'พลังงาน'], ['hygiene', 'สะอาด', 'ความสะอาด'], ['happy', 'สุข', 'ความสุข']]) {
      const b = el('div', 'bar', `<span class="ic" title="${nm}">${ic}</span><i><b></b></i>`); this.needsBox.append(b); this.bars[k] = b.querySelector('b')!;
    }
    this.root.append(tl);
    // top-right: minimap + quest
    const tr = el('div', 'tr'); const mw = el('div', 'miniwrap'); mw.append(this.mini);
    tr.append(mw, this.questBox); this.root.append(tr);
    this.mini.addEventListener('click', e => {
      const r = this.mini.getBoundingClientRect(); const s = this.region.chunkSize * this.region.grid.nx / r.width;
      this.onMinimap({ x: this.region.grid.x0 + (e.clientX - r.left) * s, z: this.region.grid.z0 + (e.clientY - r.top) * s });
    });
    this.questBox.onclick = () => this.openJournal();
    // bottom menu
    const menu = el('div', 'menu');
    const mk = (cls: string, html: string, title: string, fn: () => void) => { const b = el('button', 'mbtn ' + cls, html) as HTMLButtonElement; b.title = title; b.onclick = () => { this.onOpen(); fn(); }; menu.append(b); return b; };
    mk('m-map', '🗺️<span>แผนที่</span>', 'แผนที่และจุดหมาย (M)', () => this.openMap());
    mk('m-bag', '🎒<span>กระเป๋า</span>', 'กระเป๋า (I)', () => this.openBag());
    mk('m-jour', '📒<span>ภารกิจ</span>', 'ภารกิจและสมุดสะสม (J)', () => this.openJournal());
    this.camBtn = mk('m-cam', '🎥<span>มุมกล้อง</span>', 'เปลี่ยนมุมกล้อง (V)', () => { const m = this.onCamMode(); this.camBtn.querySelector('span')!.textContent = camName(m); });
    this.runBtn = mk('m-run', '🏃<span>วิ่ง</span>', 'วิ่ง (Shift)', () => { this.runBtn.classList.toggle('on'); this.onRun(this.runBtn.classList.contains('on')); });
    mk('m-set', '⚙️<span>ตั้งค่า</span>', 'ตั้งค่า', () => this.openSettings());
    this.root.append(menu);
    // interaction prompt
    this.promptBtn.onclick = () => this.onInteract();
    this.root.append(this.promptBtn, this.toastBox, this.loading, this.bubble);
    // touch controls
    if (this.touch) {
      const joy = el('div', 'joy', '<div class="knob"></div>'); const knob = joy.querySelector('.knob') as HTMLElement;
      let id = -1, cx = 0, cy = 0;
      joy.addEventListener('pointerdown', e => { id = e.pointerId; joy.setPointerCapture(id); const r = joy.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; e.stopPropagation(); });
      joy.addEventListener('pointermove', e => {
        if (e.pointerId !== id) return; let dx = e.clientX - cx, dy = e.clientY - cy; const R = 46; const l = Math.hypot(dx, dy); if (l > R) { dx *= R / l; dy *= R / l; }
        knob.style.transform = `translate(${dx}px,${dy}px)`; this.onJoystick(dx / R, dy / R);
      });
      const end = (e: PointerEvent) => { if (e.pointerId !== id) return; id = -1; knob.style.transform = ''; this.onJoystick(0, 0); };
      joy.addEventListener('pointerup', end); joy.addEventListener('pointercancel', end);
      const acts = el('div', 'acts');
      const jb = el('button', 'abtn', '⤒<small>กระโดด</small>'); jb.onclick = () => this.onJump();
      acts.append(jb);
      this.root.append(joy, acts);
    } else {
      const cam = el('div', 'cam');
      const b = (t: string, a: 'left' | 'right' | 'in' | 'out' | 'reset', title: string) => { const x = el('button', 'cbtn', t); x.title = title; x.onclick = () => this.onCamera(a); cam.append(x); };
      b('⟲', 'left', 'หมุนซ้าย (Q)'); b('⟳', 'right', 'หมุนขวา (E ค้าง)'); b('＋', 'in', 'ซูมเข้า'); b('－', 'out', 'ซูมออก'); b('◎', 'reset', 'มุมเริ่มต้น');
      this.root.append(cam);
      const keys = el('div', 'keyhint', 'WASD เดิน · Shift วิ่ง · Space กระโดด · F โต้ตอบ · V มุมกล้อง · M แผนที่ · คลิกพื้นเพื่อเดินไปเอง');
      this.root.append(keys);
    }
    const cr = el('div', 'credit', `แผนที่: <a href="${region.attribution.url}" target="_blank" rel="noopener">${esc(region.attribution.text)}</a> · ${esc(region.attribution.license)} <button class="info" title="ที่มาข้อมูล">i</button>`);
    (cr.querySelector('.info') as HTMLButtonElement).onclick = () => this.toast(region.attribution.note, 'info', 8000);
    this.wxCredit = el('span', 'wxcredit', ''); cr.append(this.wxCredit);
    this.root.append(cr, this.debugBox, this.sheet);
    this.debugBox.style.display = 'none';
    this.sheet.onclick = e => { if (e.target === this.sheet) this.close(); };
  }

  // ---------- small UI ----------
  toast(text: string, kind: 'info' | 'ok' | 'warn' = 'info', ms = 3200) {
    const t = el('div', `toast ${kind}`); t.textContent = text;
    this.toastBox.append(t);
    while (this.toastBox.children.length > 3) this.toastBox.firstElementChild!.remove();
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 400); }, ms);
  }
  lastToasts(): string[] { return [...this.toastBox.children].map(c => c.textContent || ''); }
  setLoading(n: number) { this.loading.textContent = n ? `กำลังโหลดพื้นที่ ${n} ส่วน…` : ''; this.loading.classList.toggle('show', n > 0); }
  setDebug(text: string) { if (this.debugOn) this.debugBox.textContent = text; }
  toggleDebug() { this.debugOn = !this.debugOn; this.debugBox.style.display = this.debugOn ? 'block' : 'none'; this.onDebug(this.debugOn); }
  prompt(text: string | null) {
    if (!text) { this.promptBtn.classList.add('hidden'); return; }
    const k = this.touch ? '👆' : '<kbd>F</kbd>';
    const html = `${k} ${esc(text)}`; if (this.promptBtn.innerHTML !== html) this.promptBtn.innerHTML = html; this.promptBtn.classList.remove('hidden');
  }
  say(name: string, line: string, ms = 3500) {
    this.bubble.innerHTML = `<b>${esc(name)}</b>${esc(line)}`; this.bubble.classList.remove('hidden');
    clearTimeout((this.bubble as unknown as { _t: number })._t);
    (this.bubble as unknown as { _t: number })._t = window.setTimeout(() => this.bubble.classList.add('hidden'), ms);
  }
  setRun(on: boolean) { this.runBtn.classList.toggle('on', on); }
  setCamName(m: string) { this.camBtn.querySelector('span')!.textContent = camName(m); }

  update(s: HudState) {
    const ins = s.inside ? `<span class="badge proc" title="${esc(s.inside.acc)}">ภายในจำลอง</span>` : '';
    const where = s.inside ? `${esc(s.inside.name)} · ชั้น ${s.inside.level + 1}` : esc(s.place);
    const ph = `<span class="pin">📍</span>${where}${ins}`;
    if (this.placeBox.innerHTML !== ph) this.placeBox.innerHTML = ph;
    const ic = /พายุ/.test(s.weather) ? '⛈️' : /ฝน/.test(s.weather) ? '🌧️' : /เมฆมาก|หมอก/.test(s.weather) ? '☁️' : /เมฆ/.test(s.weather) ? '⛅' : '☀️';
    const tb = `🕘 ${s.clock} · วันที่ ${s.day} · ${ic} ${s.weather}${s.tempC !== undefined ? ` ${Math.round(s.tempC)}°C` : ''}`;
    if (this.timeBox.textContent !== tb) this.timeBox.textContent = tb;
    const mb = `฿ ${this.sim.money.toLocaleString('th-TH')}`; if (this.moneyBox.textContent !== mb) this.moneyBox.textContent = mb;
    for (const [k, b] of Object.entries(this.bars)) {
      const v = this.sim.needs[k as keyof Sim['needs']]; b.style.width = v.toFixed(0) + '%'; b.style.background = v < 25 ? '#e76f51' : v < 50 ? '#f4a261' : '#2a9d8f';
    }
    const st = s.status === 'walking' && s.targetLabel ? `กำลังเดินไป <b>${esc(s.targetLabel)}</b> · ${Math.round(s.remaining)} ม.`
      : s.status === 'preparing' || s.status === 'waiting' ? `กำลังเตรียมเส้นทาง…` : s.status === 'elevator' ? 'กำลังใช้ลิฟต์…' : s.status === 'sitting' ? 'นั่งอยู่ · ขยับเพื่อลุก' : '';
    if (this.statusLine.innerHTML !== st) { this.statusLine.innerHTML = st; this.statusLine.style.display = st ? '' : 'none'; }
    const here = this.region.id;
    const q = this.sim.quests.find(q => !q.done && (q.area ?? 'paknam') === here) ?? this.sim.quests.find(q => !q.done);
    const qh = q ? `<small>ภารกิจ ${this.sim.quests.filter(q => q.done).length}/${this.sim.quests.length}</small><b>${esc(q.title)}</b>${(q.area ?? 'paknam') !== here ? ` <small>(ที่${({ bangpu: 'บางปู', samrong: 'สำโรง', phrapradaeng: 'พระประแดง' } as Record<string, string>)[q.area ?? 'paknam'] ?? 'ปากน้ำ'})</small>` : ''}` : '<b>ทำภารกิจครบแล้ว 🎉</b>';
    if (this.questBox.innerHTML !== qh) this.questBox.innerHTML = qh;
    this.drawMini(s);
  }

  private drawMini(s: HudState) {
    const R = this.region; const css = this.mini.clientWidth || 150;
    const dpr = Math.min(2, window.devicePixelRatio || 1); const W = Math.round(css * dpr);
    if (this.miniSize !== W) { this.mini.width = this.mini.height = W; this.miniSize = W; this.miniBase = null; }
    const span = R.chunkSize * R.grid.nx; const k = W / span;
    const X = (x: number) => (x - R.grid.x0) * k, Z = (z: number) => (z - R.grid.z0) * k;
    if (!this.miniBase) this.miniBase = this.baseMap(W, k);
    const g = this.mini.getContext('2d')!;
    g.drawImage(this.miniBase, 0, 0);
    for (let i = 0; i < R.grid.nx; i++) for (let j = 0; j < R.grid.nz; j++) {
      const key = `${i},${j}`; const st = s.chunkStatus.get(key) ?? 'none';
      const x = i * R.chunkSize * k, z = j * R.chunkSize * k, w = R.chunkSize * k;
      if (st !== 'ready') { g.fillStyle = st === 'none' ? 'rgba(40,40,40,.22)' : 'rgba(244,162,97,.35)'; g.fillRect(x, z, w, w); }
      if (s.pinned.has(key)) { g.strokeStyle = 'rgba(231,111,81,.9)'; g.lineWidth = 2 * dpr; g.strokeRect(x + 1, z + 1, w - 2, w - 2); }
    }
    if (s.path.length > 1) {
      g.strokeStyle = '#e76f51'; g.lineWidth = 2.5 * dpr; g.setLineDash([4 * dpr, 3 * dpr]); g.beginPath();
      g.moveTo(X(s.pos.x), Z(s.pos.z)); for (let n = s.pathIdx; n < s.path.length; n++) g.lineTo(X(s.path[n].x), Z(s.path[n].z));
      g.stroke(); g.setLineDash([]);
    }
    for (const d of R.destinations) { g.fillStyle = '#1d3557'; g.beginPath(); g.arc(X(d.approach[0]), Z(d.approach[1]), 3.2 * dpr, 0, 7); g.fill(); }
    g.save(); g.translate(X(s.pos.x), Z(s.pos.z)); g.rotate(-s.heading + Math.PI);
    g.fillStyle = '#e63946'; g.strokeStyle = '#fff'; g.lineWidth = 1.5 * dpr;
    g.beginPath(); g.moveTo(0, -7 * dpr); g.lineTo(5 * dpr, 5 * dpr); g.lineTo(0, 2.5 * dpr); g.lineTo(-5 * dpr, 5 * dpr); g.closePath(); g.fill(); g.stroke();
    g.restore();
  }
  private baseMap(W: number, k: number) {
    const R = this.region; const c = document.createElement('canvas'); c.width = c.height = W; const g = c.getContext('2d')!;
    g.fillStyle = '#efe9dc'; g.fillRect(0, 0, W, W);
    g.strokeStyle = '#a89f8c'; g.lineWidth = Math.max(1, W / 120); g.lineCap = 'round'; g.beginPath();
    for (const [a, b] of R.coarse.edges) { const p = R.coarse.nodes[a], q = R.coarse.nodes[b]; g.moveTo((p[0] - R.grid.x0) * k, (p[1] - R.grid.z0) * k); g.lineTo((q[0] - R.grid.x0) * k, (q[1] - R.grid.z0) * k); }
    g.stroke();
    for (const it of R.interiors) { g.fillStyle = '#2a9d8f'; const [x0, z0, x1, z1] = it.bbox; g.fillRect((x0 - R.grid.x0) * k, (z0 - R.grid.z0) * k, Math.max(3, (x1 - x0) * k), Math.max(3, (z1 - z0) * k)); }
    return c;
  }

  // ---------- sheets ----------
  close() { this.sheet.classList.add('hidden'); this.sheet.innerHTML = ''; }
  get sheetOpen() { return !this.sheet.classList.contains('hidden'); }
  private open(title: string, body: HTMLElement) {
    this.sheet.innerHTML = ''; const sh = el('div', 'sheet'); const head = el('div', 'sheet-head', `<b>${esc(title)}</b>`);
    const x = el('button', 'btn small close', 'ปิด'); x.onclick = () => this.close(); head.append(x);
    sh.append(head, body); this.sheet.append(sh); this.sheet.classList.remove('hidden');
  }

  openMap() {
    const R = this.region; const body = el('div', 'mapsheet');
    const cv = el('canvas', 'bigmap') as HTMLCanvasElement; const side = el('div', 'side');
    body.append(cv, side);
    side.append(el('h4', '', 'จุดหมาย (เดินไปเอง)'));
    for (const d of R.destinations) {
      const b = el('button', 'dest', `<span class="ic ic-${d.kind}"></span><span class="tx"><b>${esc(d.name)}</b><small>${esc(d.desc)}</small></span>`);
      b.onclick = () => { this.close(); this.onDest(d); }; side.append(b);
    }
    side.append(el('div', 'legend', `<p><i class="l-int"></i>อาคารที่เดินเข้าได้ (ภายในจำลอง)</p><p>ถนน อาคาร สวน น้ำ: © OpenStreetMap · ตึกแถวส่วนใหญ่เป็นอาคารสร้างเติม (ไม่ใช่ข้อมูลจริง)</p>`));
    const cb = el('button', 'btn small', '🇹🇭 แผนที่ประเทศ'); cb.onclick = () => this.openCountry(); side.prepend(cb);
    const pv = el('button', 'btn small pv-btn', '🚗 ขับรถทั่วจังหวัดสมุทรปราการ'); pv.onclick = () => { this.close(); this.onProvince(); }; side.prepend(pv);
    // real coordinates of the player + the same spot in Google Maps (the game is 1:1 with real ground distances)
    const me0 = (this as unknown as { _me?: V2 })._me;
    const geoBox = el('div', 'geo');
    if (me0) {
      const [la, lo] = this.toLatLon(me0.x, me0.z);
      geoBox.innerHTML = `<p>📍 ตำแหน่งจริงของคุณ: <b>${la.toFixed(6)}, ${lo.toFixed(6)}</b></p>
        <a class="btn small" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${la.toFixed(6)},${lo.toFixed(6)}">เปิดจุดนี้ใน Google Maps ↗</a>`;
    }
    const mb = el('button', 'btn small', '📏 วัดระยะ (แตะ 2 จุดบนแผนที่)'); const mres = el('div', 'measure', '');
    geoBox.append(mb, mres); side.prepend(geoBox);
    let measuring = false; const mpts: V2[] = [];
    mb.onclick = () => { measuring = !measuring; mpts.length = 0; mres.innerHTML = measuring ? 'แตะจุดแรกบนแผนที่' : ''; mb.classList.toggle('on', measuring); draw(); };
    this.open('แผนที่' + R.name, body);
    let draw = () => {};
    requestAnimationFrame(() => {
      const css = Math.min(cv.clientWidth || 360, 520); const dpr = Math.min(2, devicePixelRatio || 1); const W = Math.round(css * dpr);
      const Hh = Math.round(W * R.grid.nz / R.grid.nx);
      cv.width = W; cv.height = Hh; cv.style.height = (css * R.grid.nz / R.grid.nx) + 'px';
      const span = R.chunkSize * R.grid.nx; const k = W / span; const g = cv.getContext('2d')!;
      const base = this.baseMap(W, k);
      draw = () => {
      g.clearRect(0, 0, W, Hh);
      g.drawImage(base, 0, 0);
      // scale bar (metres on the ground)
      const nice = [50, 100, 200, 250, 500, 1000].find(m => m * k > W * 0.18) ?? 1000; const bx = 12 * dpr, by = Hh - 14 * dpr;
      g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(bx - 6 * dpr, by - 20 * dpr, nice * k + 12 * dpr, 28 * dpr);
      g.fillStyle = '#1d3557'; g.fillRect(bx, by, nice * k, 3 * dpr); g.fillRect(bx, by - 5 * dpr, 2 * dpr, 8 * dpr); g.fillRect(bx + nice * k - 2 * dpr, by - 5 * dpr, 2 * dpr, 8 * dpr);
      g.font = `${11 * dpr}px sans-serif`; g.fillText(nice >= 1000 ? `${nice / 1000} กม.` : `${nice} ม.`, bx, by - 7 * dpr);
      g.font = `${12 * dpr}px sans-serif`;
      for (const d of R.destinations) { const x = (d.approach[0] - R.grid.x0) * k, z = (d.approach[1] - R.grid.z0) * k; g.fillStyle = '#e76f51'; g.beginPath(); g.arc(x, z, 5 * dpr, 0, 7); g.fill(); g.fillStyle = '#1d3557'; g.fillText(d.name, x + 7 * dpr, z + 4 * dpr); }
      const me = (this as unknown as { _me?: V2 })._me; if (me) { g.fillStyle = '#e63946'; g.beginPath(); g.arc((me.x - R.grid.x0) * k, (me.z - R.grid.z0) * k, 6 * dpr, 0, 7); g.fill(); }
      if (mpts.length) {
        g.strokeStyle = '#7b2cbf'; g.fillStyle = '#7b2cbf'; g.lineWidth = 3 * dpr; g.beginPath();
        mpts.forEach((p, i) => { const x = (p.x - R.grid.x0) * k, z = (p.z - R.grid.z0) * k; if (i) g.lineTo(x, z); else g.moveTo(x, z); }); g.stroke();
        for (const p of mpts) { g.beginPath(); g.arc((p.x - R.grid.x0) * k, (p.z - R.grid.z0) * k, 5 * dpr, 0, 7); g.fill(); }
      }
      };
      draw();
      cv.onclick = e => {
        const r = cv.getBoundingClientRect(); const s = span / r.width; const p = { x: R.grid.x0 + (e.clientX - r.left) * s, z: R.grid.z0 + (e.clientY - r.top) * s };
        if (!measuring) { this.close(); this.onMinimap(p); return; }
        if (mpts.length >= 2) mpts.length = 0;
        mpts.push(p); draw();
        if (mpts.length === 1) { mres.innerHTML = 'แตะจุดที่สอง'; return; }
        const [a, b] = mpts; const d = Math.hypot(b.x - a.x, b.z - a.z); const walk = this.onMeasure(a, b);
        const [la1, lo1] = this.toLatLon(a.x, a.z), [la2, lo2] = this.toLatLon(b.x, b.z);
        mres.innerHTML = `ระยะเส้นตรง <b>${d >= 1000 ? (d / 1000).toFixed(2) + ' กม.' : Math.round(d) + ' ม.'}</b>${walk ? ` · ตามทางเดินในเกม ~${walk >= 1000 ? (walk / 1000).toFixed(2) + ' กม.' : Math.round(walk) + ' ม.'}` : ''}
          <br><a target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&origin=${la1.toFixed(6)},${lo1.toFixed(6)}&destination=${la2.toFixed(6)},${lo2.toFixed(6)}&travelmode=walking">เทียบเส้นทางเดินเดียวกันใน Google Maps ↗</a>`;
      };
    });
  }
  setMe(p: V2) { (this as unknown as { _me?: V2 })._me = { ...p }; }
  /** game metres -> WGS84 (the region's origin and metres-per-degree, same values the map builder used) */
  toLatLon(x: number, z: number): [number, number] { const R = this.region; return [R.origin.lat - z / R.metresPerDeg.lat, R.origin.lon + x / R.metresPerDeg.lon]; }
  /** walking distance along the game's paths (coarse route), or null */
  onMeasure: (a: V2, b: V2) => number | null = () => null;

  openBag() {
    const body = el('div', 'list'); const ids = Object.keys(this.sim.inv);
    if (!ids.length) body.append(el('p', 'empty', 'กระเป๋าว่าง — ซื้อของได้ที่ร้านสะดวกซื้อ'));
    for (const id of ids) {
      const it = itemById(id)!; const r = el('div', 'row', `<span>${esc(it.name)} × ${this.sim.inv[id]}</span>`);
      const b = el('button', 'btn small', 'ใช้/กิน'); b.onclick = () => { this.onUseItem(id); this.openBag(); }; r.append(b); body.append(r);
    }
    body.append(el('p', 'note', `เงินคงเหลือ ฿${this.sim.money} · ราคาเป็นราคาตัวอย่างในเกม`));
    this.open('กระเป๋า', body);
  }

  openJournal() {
    const body = el('div', 'list');
    body.append(el('h4', '', 'ภารกิจ'));
    const areaName = (a?: string) => ({ bangpu: 'บางปู', samrong: 'สำโรง', phrapradaeng: 'พระประแดง' } as Record<string, string>)[a ?? 'paknam'] ?? 'ปากน้ำ';
    for (const q of this.sim.quests) body.append(el('div', 'row q' + (q.done ? ' done' : ''), `<span>${q.done ? '✅' : '⬜'} <b>${esc(q.title)}</b> <small class="area">· ${areaName(q.area)}</small><br><small>${esc(q.desc)}</small></span>`));
    body.append(el('h4', '', 'สมุดสะสมสถานที่ (ข้อมูลจากแหล่งที่ตรวจสอบได้)'));
    for (const d of this.region.destinations) {
      const got = this.sim.visited.has(d.id);
      const src = d.osm ? `<a href="https://www.openstreetmap.org/${esc(d.osm)}" target="_blank" rel="noopener">OSM ${esc(d.osm)}</a>` : '';
      body.append(el('div', 'row' + (got ? ' done' : ''), `<span>${got ? '🏅' : '❔'} <b>${esc(d.name)}</b><br><small>ที่มา: ${src}${d.kind === 'shop' || d.kind === 'restaurant' || d.kind === 'office' ? ' · ภายในเป็นพื้นที่จำลอง' : ''}</small></span>`));
    }
    body.append(el('p', 'note', 'เกมนี้ไม่แต่งประวัติสถานที่ขึ้นเอง — แสดงเฉพาะชื่อและตำแหน่งจากแหล่งข้อมูลที่ระบุ'));
    this.open('ภารกิจและสมุดสะสม', body);
  }

  /** graphics: preset + every option on its own; each change is applied immediately (no restart) */
  openGraphics() {
    const body = el('div', 'list settings gfx-settings');
    const v = this.gfx.values;
    const row = (label: string, ctrl: HTMLElement, note?: string) => { const r = el('label', 'row', `<span>${label}${note ? `<small>${note}</small>` : ''}</span>`); r.append(ctrl); body.append(r); };
    const sel = (k: string, label: string, opts: [string | number, string][], note?: string) => {
      const x = el('select') as HTMLSelectElement; x.dataset.gfx = k;
      for (const [val, t] of opts) { const o = el('option') as HTMLOptionElement; o.value = String(val); o.textContent = t; if (String(k === 'preset' ? this.gfx.preset : v[k]) === String(val)) o.selected = true; x.append(o); }
      x.onchange = () => { const raw = x.value; const num = Number(raw); this.onGfx(k, raw === 'true' ? true : raw === 'false' ? false : isNaN(num) || raw === '' ? raw : num); this.openGraphics(); };
      row(label, x, note);
    };
    sel('preset', 'ระดับกราฟิก', [['auto', 'อัตโนมัติ (ตามเครื่อง)'], ['low', 'ต่ำ'], ['medium', 'กลาง'], ['high', 'สูง'], ['ultra', 'สูงสุด (Ultra)'], ['cinematic', 'ภาพยนตร์ (Cinematic · 30 FPS)']], 'เปลี่ยนระดับ = ล้างค่าที่ปรับแยกด้านล่าง');
    sel('res', 'ความละเอียดการเรนเดอร์', [[0.75, '75 %'], [1, '100 %'], [1.25, '125 %'], [1.5, '150 %'], [2, '200 % (จอความละเอียดสูง)']], 'เทียบกับพิกเซลจอ (สูงสุดเท่าจอ)');
    sel('tex', 'คุณภาพเท็กซ์เจอร์', [['basic', 'พื้นฐาน (วาดในเกม)'], ['1k', 'PBR 1K'], ['2k', 'PBR 2K']], 'ถนน ทางเท้า คอนกรีต หญ้า หลังคา ผนัง · CC0 Poly Haven · KTX2');
    sel('shadow', 'คุณภาพเงา', [[0, 'ปิด'], [1024, '1024'], [2048, '2048'], [4096, '4096']]);
    sel('softShadow', 'เงาขอบนุ่ม', [['false', 'ปิด'], ['true', 'เปิด']]);
    sel('aa', 'Anti-aliasing', [['off', 'ปิด'], ['fxaa', 'FXAA'], ['smaa', 'SMAA']]);
    sel('ao', 'Ambient Occlusion (GTAO)', [['false', 'ปิด'], ['true', 'เปิด']]);
    sel('bloom', 'Bloom (เบา ๆ)', [['false', 'ปิด'], ['true', 'เปิด']]);
    sel('sky', 'ท้องฟ้า', [['basic', 'ไล่สีพื้นฐาน'], ['physical', 'Physically based (Preetham)']]);
    sel('reflections', 'แสงสะท้อน', [['off', 'ปิด'], ['sky', 'สะท้อนท้องฟ้า (IBL) + น้ำแบบ PBR']], 'ต้องเปิดท้องฟ้า physically based');
    sel('view', 'ระยะมองเห็น', [[130, '130 ม.'], [160, '160 ม.'], [190, '190 ม.'], [240, '240 ม.'], [280, '280 ม.']]);
    sel('trees', 'ความหนาแน่นต้นไม้', [[0.5, '50 %'], [0.8, '80 %'], [1, '100 %']]);
    sel('treeDetail', 'ต้นไม้ละเอียด (กิ่ง ใบ ลม)', [[0, 'ปิด (low-poly)'], [30, '30 ม.'], [50, '50 ม.'], [70, '70 ม.'], [90, '90 ม.'], [120, '120 ม.']], 'ภายในระยะนี้ใช้ต้นไม้แบบละเอียด ไกลกว่าใช้แบบเรียบ');
    sel('facade', 'รายละเอียดหน้าตึกแถว', [['false', 'ปิด'], ['true', 'เปิด: กันสาด กรอบหน้าต่าง ประตูเหล็กม้วน แอร์ ป้าย']]);
    sel('npcs', 'จำนวนคนเดินถนน', [[6, '6'], [12, '12'], [18, '18'], [26, '26']]);
    sel('traffic', 'จำนวนรถบนถนน', [[5, '5'], [9, '9'], [14, '14'], [20, '20']]);
    sel('weather', 'เอฟเฟกต์สภาพอากาศ', [['basic', 'เม็ดฝนอย่างเดียว'], ['full', 'เต็ม: ถนนเปียก แอ่งน้ำ ค่อย ๆ แห้ง']]);
    sel('fps', 'จำกัด FPS', [[0, 'ไม่จำกัด'], [60, '60'], [30, '30']]);
    body.append(el('p', 'note', 'ทุกตัวเลือกมีผลทันที · Motion blur, SSR และ Cascaded shadows ยังไม่มีในเวอร์ชันนี้ (จึงไม่มีปุ่ม)'));
    this.open('ตั้งค่ากราฟิก', body);
  }

  openSettings() {
    const s = this.settings; const body = el('div', 'list settings');
    const sel = (k: string, label: string, opts: [string, string][]) => {
      const r = el('label', 'row', `<span>${label}</span>`); const x = el('select') as HTMLSelectElement;
      for (const [v, t] of opts) { const o = el('option') as HTMLOptionElement; o.value = v; o.textContent = t; if (s[k] === v) o.selected = true; x.append(o); }
      x.onchange = () => { s[k] = x.value; this.onSetting(k, x.value); }; r.append(x); body.append(r);
    };
    const chk = (k: string, label: string) => {
      const r = el('label', 'row', `<span>${label}</span>`); const x = el('input') as HTMLInputElement; x.type = 'checkbox'; x.checked = !!s[k];
      x.onchange = () => { s[k] = x.checked; this.onSetting(k, x.checked); }; r.append(x); body.append(r);
    };
    const gb = el('button', 'btn', '🎨 ตั้งค่ากราฟิก (คุณภาพ เงา แสง เท็กซ์เจอร์ ระยะมองเห็น)'); gb.onclick = () => this.openGraphics(); body.append(gb);
    sel('camera', 'มุมกล้อง', [['iso', 'มุมเฉียงจากด้านบน'], ['third', 'บุคคลที่ 3'], ['first', 'บุคคลที่ 1']]);
    sel('weather', 'สภาพอากาศ', [['live', 'ตามจริงตอนนี้ (ข้อมูลพยากรณ์สด)'], ['auto', 'จำลอง (สุ่ม)'], ['clear', 'แดด'], ['rain', 'ฝนตก']]);
    sel('time', 'เวลาในเกม', [['real', 'ตามเวลาจริงของประเทศไทย'], ['fast', 'เร่ง (1 วินาที = 1 นาทีในเกม)']]);
    const wb = el('button', 'btn small', '🌦️ ดูสภาพอากาศจริงและที่มา'); wb.onclick = () => this.onWeatherInfo(); body.append(wb);
    chk('sound', 'เสียง');
    chk('generated', 'แสดงอาคารสร้างเติม (ไม่ใช่ข้อมูลจริง)');
    chk('dynres', 'ปรับความละเอียดอัตโนมัติตาม FPS');
    const bb = el('button', 'btn', '⏱ ทดสอบประสิทธิภาพเครื่องนี้ (~35 วินาที)'); bb.onclick = () => this.onBench(); body.append(bb);
    try { const last = JSON.parse(localStorage.getItem('platoo-bench') ?? 'null'); if (last) { const b = el('button', 'btn small', `ผลล่าสุด: ${Math.round(last.fps)} FPS — ดูอีกครั้ง`); b.onclick = () => this.openText('ผลทดสอบล่าสุด', this.formatLast(last), ''); body.append(b); } } catch { /* ignore */ }
    const row = el('div', 'row btns');
    const b1 = el('button', 'btn small', '💾 บันทึก'); b1.onclick = () => this.onSave();
    const b2 = el('button', 'btn small', '📂 โหลดที่บันทึก'); b2.onclick = () => { this.close(); this.onLoad(); };
    const b3 = el('button', 'btn small', '↺ เริ่มใหม่'); b3.onclick = () => { this.close(); this.onNewGame(); };
    const b4 = el('button', 'btn small', '▦ เบื้องหลัง'); b4.onclick = () => this.toggleDebug();
    row.append(b1, b2, b3, b4); body.append(row);
    body.append(el('p', 'note', 'บันทึกอัตโนมัติทุก 20 วินาทีและเมื่อปิดหน้า (เก็บในเบราว์เซอร์เครื่องนี้)'));
    this.open('ตั้งค่า', body);
  }

  openShop(title: string, cat: string, onAdd: (it: Item) => void, mode: 'basket' | 'buy' = 'basket') {
    const body = el('div', 'list');
    for (const it of CATALOG.filter(i => i.cat === cat)) {
      const r = el('div', 'row', `<span>${esc(it.name)}<br><small>${effects(it)}</small></span><b>฿${it.price}</b>`);
      const b = el('button', 'btn small', mode === 'buy' ? 'ซื้อ' : 'หยิบใส่ตะกร้า'); b.onclick = () => { onAdd(it); this.openShop(title, cat, onAdd, mode); }; r.append(b); body.append(r);
    }
    const n = Object.values(this.sim.basket).reduce((a, b) => a + b, 0);
    body.append(el('p', 'note', mode === 'buy' ? `เงินคงเหลือ ฿${this.sim.money} · ราคาตัวอย่างในเกม` : `ในตะกร้า ${n} ชิ้น · รวม ฿${this.sim.basketTotal()} — ไปจ่ายเงินที่เคาน์เตอร์ · ราคาตัวอย่างในเกม`));
    this.open(title, body);
  }
  openPay(onPay: () => void) {
    const body = el('div', 'list');
    const ids = Object.keys(this.sim.basket);
    if (!ids.length) body.append(el('p', 'empty', 'ตะกร้าว่าง — หยิบสินค้าจากชั้นวางหรือตู้แช่ก่อน'));
    for (const id of ids) { const it = itemById(id)!; body.append(el('div', 'row', `<span>${esc(it.name)} × ${this.sim.basket[id]}</span><b>฿${it.price * this.sim.basket[id]}</b>`)); }
    if (ids.length) { const b = el('button', 'btn', `ชำระเงิน ฿${this.sim.basketTotal()}`); b.onclick = () => { onPay(); this.close(); }; body.append(b); }
    body.append(el('p', 'note', `เงินคงเหลือ ฿${this.sim.money}`));
    this.open('เคาน์เตอร์ชำระเงิน', body);
  }
  openMenu(onOrder: (it: Item) => void) {
    const body = el('div', 'list');
    for (const it of MENU) {
      const r = el('div', 'row', `<span>${esc(it.name)}<br><small>${effects(it)}</small></span><b>฿${it.price}</b>`);
      const b = el('button', 'btn small', 'สั่ง'); b.onclick = () => { onOrder(it); this.close(); }; r.append(b); body.append(r);
    }
    body.append(el('p', 'note', 'สั่งแล้วไปนั่งที่โต๊ะ อาหารจะมาเสิร์ฟ · เมนูและราคาเป็นตัวอย่างในเกม'));
    this.open('เมนูอาหาร', body);
  }
  /** รายการเลือกทั่วไป (ใช้กับวิน/ตุ๊กตุ๊ก ตู้ตั๋ว ฯลฯ) */
  openList(title: string, rows: { label: string; sub?: string; right?: string; btn?: string; fn?: () => void; disabled?: boolean }[], note = '') {
    const body = el('div', 'list');
    for (const r of rows) {
      const row = el('div', 'row', `<span>${esc(r.label)}${r.sub ? `<br><small>${esc(r.sub)}</small>` : ''}</span>${r.right ? `<b>${esc(r.right)}</b>` : ''}`);
      if (r.btn) { const b = el('button', 'btn small', esc(r.btn)) as HTMLButtonElement; b.disabled = !!r.disabled; b.onclick = () => { this.close(); r.fn?.(); }; row.append(b); }
      body.append(row);
    }
    if (note) body.append(el('p', 'note', esc(note)));
    this.open(title, body);
  }
  /** หน้าปัดความเร็ว + ปุ่มลงจากรถ ขณะขับ/นั่งรถ */
  private driveBox = (() => { const d = el('div', 'drive hidden', '<div class="spd"><b>0</b><small>กม./ชม.</small></div><div class="dinfo"></div><button class="btn small dexit">ลงจากรถ</button>'); return d; })();
  onExitVehicle: () => void = () => {};
  setDrive(info: { speed: number; text: string; exit: string } | null) {
    if (!this.driveBox.isConnected) { this.root.append(this.driveBox); (this.driveBox.querySelector('.dexit') as HTMLButtonElement).onclick = () => this.onExitVehicle(); }
    this.driveBox.classList.toggle('hidden', !info); document.body.classList.toggle('driving', !!info);
    if (!info) return;
    const b = this.driveBox.querySelector('.spd b')!; const v = String(Math.round(Math.abs(info.speed) * 3.6)); if (b.textContent !== v) b.textContent = v;
    const d = this.driveBox.querySelector('.dinfo')!; if (d.textContent !== info.text) d.textContent = info.text;
    const x = this.driveBox.querySelector('.dexit')!; if (x.textContent !== info.exit) x.textContent = info.exit;
  }
  openElevator(floors: number[], current: number, onPick: (f: number) => void) {
    const body = el('div', 'elev');
    for (const f of [...floors].sort((a, b) => b - a)) {
      const b = el('button', 'fbtn' + (f === current ? ' cur' : ''), String(f + 1)) as HTMLButtonElement; b.disabled = f === current;
      b.onclick = () => { this.close(); onPick(f); }; body.append(b);
    }
    this.open('ลิฟต์ — เลือกชั้น', body);
  }
  buildingCard(info: { name: string; footprint: string; interior: string; source?: string }) {
    const body = el('div', 'list');
    body.append(el('div', 'row', `<span>รูปทรงอาคาร</span><b>${esc(info.footprint)}</b>`));
    body.append(el('div', 'row', `<span>ภายใน</span><b>${esc(info.interior)}</b>`));
    if (info.source) body.append(el('p', 'note', info.source));
    this.open(info.name, body);
  }

  openCountry() {
    const C = this.country;
    const all = C.outline.flat(); const minLon = Math.min(...all.map(p => p[0])), maxLon = Math.max(...all.map(p => p[0]));
    const minLat = Math.min(...all.map(p => p[1])), maxLat = Math.max(...all.map(p => p[1]));
    const H = 420, Wd = H * (maxLon - minLon) / (maxLat - minLat) * Math.cos(15 * Math.PI / 180);
    const P = (lon: number, lat: number) => [((lon - minLon) / (maxLon - minLon)) * Wd, ((maxLat - lat) / (maxLat - minLat)) * H];
    const paths = C.outline.map(r => `<path d="M${r.map(p => P(p[0], p[1]).map(v => v.toFixed(1)).join(',')).join('L')}Z"/>`).join('');
    const byId = new Map(C.cities.map(c => [c.id, c]));
    const links = C.links.map(([a, b]) => { const A = byId.get(a)!, B = byId.get(b)!; const [x1, y1] = P(A.lon, A.lat), [x2, y2] = P(B.lon, B.lat); return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`; }).join('');
    const dots = C.cities.map(c => { const [x, y] = P(c.lon, c.lat); return `<g class="city ${c.status}"><circle cx="${x}" cy="${y}" r="${c.status === 'detailed' ? 7 : 4.5}"/><text x="${x + 9}" y="${y + 4}">${esc(c.name)}</text></g>`; }).join('');
    const body = el('div', 'country', `<svg viewBox="-10 -10 ${Wd + 160} ${H + 20}" class="thmap"><g class="land">${paths}</g><g class="links">${links}</g>${dots}</svg>
      <div class="side"><p>ย่านที่มีฉาก 3D แล้วเดินทางไปได้ — การเดินทางข้ามย่านเป็นการข้ามเวลา (ค่าโดยสาร/เวลาเป็นค่าตัวอย่าง)</p>
      <ul>${C.cities.map(c => { const t = this.travelInfo(c.id);
        return `<li class="${c.status}"><b>${esc(c.name)}</b>${c.note ? ` <small>(${esc(c.note)})</small>` : ''} — ${c.status !== 'detailed' ? 'ยังไม่สร้างฉาก' : c.id === this.region.id ? '📍 อยู่ที่นี่' :
          `<button class="btn small travel" data-travel="${c.id}">${t.mode === 'bts' ? '🚆 นั่ง BTS' : '🚌 นั่งรถโดยสาร'} ~${t.minutes} นาที · ฿${t.fare}</button>`}</li>`; }).join('')}</ul><small>เส้นขอบประเทศ: ${esc(C.outlineSource)}</small></div>`);
    body.querySelectorAll<HTMLButtonElement>('button[data-travel]').forEach(b => { b.onclick = () => { const id = b.dataset.travel!; this.close(); this.onTravel(id); }; });
    this.open('แผนที่ประเทศ', body);
  }
  /** เดินทางข้ามย่าน: นั่งรถตามถนน ~18 กม./ชม. (รวมจอดป้าย) ค่าโดยสารตัวอย่าง */
  onTravel: (id: string, via?: 'platform') => void = () => {};
  /** go to the whole-province layer (drive anywhere in Samut Prakan) from here */
  onProvince: () => void = () => {};
  onWeatherInfo: () => void = () => {};
  private wxCredit!: HTMLElement;
  /** CC BY 4.0 (Open-Meteo) / Google: show where the live weather comes from while it is in use */
  setWeatherCredit(src: 'open-meteo' | 'google' | null) {
    const h = src === 'google' ? ' · สภาพอากาศ: Google' : src === 'open-meteo' ? ' · สภาพอากาศ: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0)' : '';
    if (this.wxCredit && this.wxCredit.innerHTML !== h) this.wxCredit.innerHTML = h;
  }
  travelInfo(id: string) {
    const a = this.country.cities.find(c => c.id === this.region.id), b = this.country.cities.find(c => c.id === id);
    if (!a || !b) return { km: 0, minutes: 0, fare: 0, mode: 'bus' as const };
    const link = this.country.links.find(l => (l[0] === a.id && l[1] === b.id) || (l[1] === a.id && l[0] === b.id));
    const bts = !!link && link[2].includes('BTS');
    const km = Math.hypot((b.lat - a.lat) * 110.6, (b.lon - a.lon) * 111.3 * Math.cos(a.lat * Math.PI / 180)) * (bts ? 1.1 : 1.25);   // track/road ≈ 1.1/1.25 × straight line
    // BTS ~35 km/h incl. stops + ~4 min waiting; buses ~18 km/h incl. stops — fares are example values
    return bts ? { km, minutes: Math.round(4 + km * 60 / 35), fare: Math.round(17 + km * 2), mode: 'bts' as const } : { km, minutes: Math.round(5 + km * 60 / 18), fare: Math.round(8 + km * 1.2), mode: 'bus' as const };
  }
}

function camName(m: string) { return m === 'first' ? 'บุคคลที่ 1' : m === 'third' ? 'บุคคลที่ 3' : 'มุมเฉียง'; }
function effects(it: Item) {
  const e: string[] = []; if (it.hunger) e.push(`อิ่ม +${it.hunger}`); if (it.energy) e.push(`พลังงาน +${it.energy}`); if (it.happy) e.push(`สุข +${it.happy}`); if (it.hygiene) e.push(`สะอาด +${it.hygiene}`);
  return e.join(' · ');
}
