// ระบบชีวิต: ค่าความต้องการ เงิน กระเป๋า ภารกิจ สมุดสะสมสถานที่ นาฬิกาในเกม และบันทึก/โหลด
export interface Item { id: string; name: string; price: number; cat: string; hunger?: number; energy?: number; happy?: number; hygiene?: number; }

// ราคาเป็นราคาตัวอย่างในเกม (ไม่ใช่ราคาจริงของร้านใด)
export const CATALOG: Item[] = [
  { id: 'chips', name: 'มันฝรั่งทอด', price: 20, cat: 'snacks', hunger: 8, happy: 4 },
  { id: 'bun', name: 'ขนมปังไส้สังขยา', price: 15, cat: 'snacks', hunger: 12 },
  { id: 'soap', name: 'สบู่ก้อน', price: 25, cat: 'goods', hygiene: 25 },
  { id: 'tissue', name: 'กระดาษทิชชู', price: 18, cat: 'goods', hygiene: 8 },
  { id: 'noodle', name: 'บะหมี่กึ่งสำเร็จรูป', price: 8, cat: 'food', hunger: 15 },
  { id: 'fish', name: 'ปลากระป๋อง', price: 22, cat: 'food', hunger: 18 },
  { id: 'water', name: 'น้ำดื่ม', price: 10, cat: 'drinks', energy: 5, hunger: 2 },
  { id: 'greentea', name: 'ชาเขียวขวด', price: 20, cat: 'drinks', energy: 8, happy: 5 },
  { id: 'coffee', name: 'กาแฟกระป๋อง', price: 15, cat: 'drinks', energy: 20 },
  { id: 'kaprao', name: 'ข้าวกล่องกะเพราไก่', price: 45, cat: 'hot', hunger: 40, happy: 5 },
  { id: 'salapao', name: 'ซาลาเปาหมูสับ', price: 15, cat: 'hot', hunger: 15 },
  // ตลาดสด (ราคาตัวอย่าง)
  { id: 'morningglory', name: 'ผักบุ้ง 1 กำ', price: 10, cat: 'market_veg', hunger: 4 },
  { id: 'chili', name: 'พริกขี้หนู 1 ขีด', price: 15, cat: 'market_veg', happy: 2 },
  { id: 'mango', name: 'มะม่วงสุก 1 ลูก', price: 30, cat: 'market_fruit', hunger: 10, happy: 8 },
  { id: 'banana', name: 'กล้วยน้ำว้า 1 หวี', price: 25, cat: 'market_fruit', hunger: 12, energy: 5 },
  { id: 'squid', name: 'ปลาหมึกสด 1 ขีด', price: 45, cat: 'market_fish', hunger: 6 },
  { id: 'mackerel', name: 'ปลาทูนึ่ง 1 เข่ง', price: 40, cat: 'market_fish', hunger: 20, happy: 6 },
  { id: 'pork', name: 'หมูสับ 1 ขีด', price: 25, cat: 'market_meat', hunger: 8 },
  { id: 'khanomchan', name: 'ขนมชั้น', price: 20, cat: 'market_sweet', hunger: 8, happy: 8 },
  { id: 'thongyod', name: 'ทองหยอด 1 กล่อง', price: 30, cat: 'market_sweet', hunger: 6, happy: 10 },
  { id: 'kaengsom', name: 'แกงส้มถุง', price: 35, cat: 'market_cook', hunger: 30, happy: 5 },
  { id: 'friedegg', name: 'ไข่เจียวหมูสับ', price: 25, cat: 'market_cook', hunger: 22 },
  { id: 'bts_ticket', name: 'บัตรโดยสารเที่ยวเดียว', price: 25, cat: 'ticket' },
];
export const MENU: Item[] = [
  { id: 'khaopad', name: 'ข้าวผัดปู', price: 80, cat: 'menu', hunger: 55, happy: 12 },
  { id: 'kapraoshrimp', name: 'ผัดกะเพรากุ้งไข่ดาว', price: 70, cat: 'menu', hunger: 50, happy: 10 },
  { id: 'tomyum', name: 'ต้มยำกุ้งน้ำข้น', price: 120, cat: 'menu', hunger: 45, happy: 20 },
  { id: 'lime', name: 'น้ำมะนาวโซดา', price: 25, cat: 'menu', energy: 10, happy: 6 },
];
export const itemById = (id: string) => CATALOG.find(i => i.id === id) ?? MENU.find(i => i.id === id);

export interface Quest { id: string; title: string; desc: string; done: boolean; area?: string; }   // area: ย่านที่ทำภารกิจได้ (ไม่ระบุ = ปากน้ำ)
export interface SaveData {
  v: 2; savedAt: number;
  pos: { x: number; z: number; y: number }; heading: number; inside: string | null;
  needs: Sim['needs']; money: number; inv: Record<string, number>; quests: Record<string, boolean>;
  visited: string[]; minutes: number; settings: Record<string, unknown>; cam: string;
  vehicles?: { id: string; x: number; z: number; h: number }[];
  /** ย่านปัจจุบัน และตำแหน่งล่าสุดของแต่ละย่าน */
  area?: string; arrive?: boolean | 'platform';
  /** arrival point when coming from the province layer / going to it (real coordinates) */
  at?: { lat: number; lon: number };
  areas?: Record<string, AreaSave>;
}
export interface AreaSave { pos: { x: number; z: number; y: number }; heading: number; inside: string | null; vehicles?: { id: string; x: number; z: number; h: number }[]; }

const KEY = 'platoo-save-v2';

export class Sim {
  needs = { hunger: 72, energy: 80, hygiene: 85, happy: 70 };
  money = 500;
  inv: Record<string, number> = {};
  basket: Record<string, number> = {};
  order: Item | null = null; orderPaid = false; served = false;
  minutes = 9 * 60;            // 09:00
  minutesPerSecond = 1;        // 1 วินาทีจริง = 1 นาทีในเกม (1 วันในเกม = 24 นาที)
  visited = new Set<string>();
  quests: Quest[] = [
    { id: 'buy', title: 'ซื้อเครื่องดื่มที่ร้านสะดวกซื้อ', desc: 'หยิบเครื่องดื่มจากตู้แช่แล้วจ่ายเงินที่เคาน์เตอร์', done: false },
    { id: 'eat', title: 'นั่งกินข้าวที่ร้านอาหาร', desc: 'สั่งอาหารที่เคาน์เตอร์ แล้วนั่งที่โต๊ะ', done: false },
    { id: 'upstairs', title: 'ขึ้นชั้น 2 ของร้านอาหารทางบันได', desc: 'บันไดอยู่ชิดผนังด้านซ้ายของร้าน', done: false },
    { id: 'elevator', title: 'ใช้ลิฟต์ที่ว่าการอำเภอ', desc: 'ยืนหน้าลิฟต์แล้วเลือกชั้น', done: false },
    { id: 'top', title: 'ไปชั้น 3 ของที่ว่าการอำเภอ', desc: 'ใช้บันไดหรือลิฟต์ก็ได้', done: false },
    { id: 'tower', title: 'เดินไปหอชมเมืองสมุทรปราการ', desc: 'แลนด์มาร์กริมแม่น้ำ', done: false },
    { id: 'platform', title: 'ซื้อบัตรแล้วขึ้นชานชาลา BTS ปากน้ำ', desc: 'บันไดเลื่อนอยู่ใต้สถานี · ซื้อบัตรที่ตู้ แตะผ่านประตู แล้วขึ้นบันไดไปชานชาลา', done: false },
    { id: 'ride', title: 'นั่งวินมอเตอร์ไซค์หรือตุ๊กตุ๊ก', desc: 'จุดเรียกรถอยู่ใกล้ทางขึ้นสถานี', done: false },
    { id: 'ferry', title: 'นั่งเรือข้ามฟากไปฝั่งพระสมุทรเจดีย์', desc: 'ท่าเรือวิบูลย์ศรีอยู่ริมแม่น้ำใกล้ตลาดปากน้ำ · เลือก “องค์พระสมุทรเจดีย์” บนแผนที่', done: false },
    { id: 'market', title: 'ซื้อของที่ตลาดสดสมุทรปราการ', desc: 'ตลาดอยู่ใกล้ท่าเรือวิบูลย์ศรี · เลือกแผงแล้วซื้อได้เลย', done: false },
    { id: 'shrine', title: 'ไหว้ขอพรที่ศาลหลักเมืองปากน้ำ', desc: 'ศาลอยู่ริมถนนหลักเมือง ใกล้ตลาด', done: false },
    { id: 'bus', title: 'นั่งรถเมล์สาย 20 ในตัวเมือง', desc: 'รอที่ป้ายรถเมล์ (ป้ายจริงจาก OSM) แล้วเลือกป้ายที่จะลง', done: false },
    { id: 'drive', title: 'ขี่มอเตอร์ไซค์ของคุณ 200 เมตร โดยไม่ฝ่าไฟแดง', desc: 'รถจอดอยู่ใกล้สถานี · ขับชิดซ้าย', done: false },
    { id: 'travel', title: 'เดินทางไปย่านบางปู', desc: 'เปิด 🗺️ แผนที่ → 🇹🇭 แผนที่ประเทศ → เลือก “บางปู” (นั่งรถเมล์ตามถนนสุขุมวิท)', done: false },
    { id: 'college', title: 'เดินไปวิทยาลัยเทคนิคสมุทรปราการ', desc: 'จากป้ายรถเมล์เดินเข้าซอยเทคนิค · อาคารเรียนในเกมเป็นอาคารจำลอง', done: false, area: 'bangpu' },
    { id: 'classroom', title: 'ขึ้นไปห้องเรียนชั้น 3 ของอาคารเรียน', desc: 'ใช้บันไดหรือลิฟต์ในอาคารเรียน', done: false, area: 'bangpu' },
    { id: 'bts_trip', title: 'นั่ง BTS จากชานชาลาปากน้ำไปสำโรง', desc: 'ซื้อบัตร ขึ้นชานชาลา รอรถไฟเข้าจอด แล้วกด “ขึ้นรถไฟ”', done: false },
    { id: 'samrong_market', title: 'เดินเข้าตลาดสดสำโรง', desc: 'ตลาดอยู่ริมถนนสุขุมวิท ใต้แนวรถไฟฟ้า ทางใต้ของสถานีสำโรง', done: false, area: 'samrong' },
    { id: 'samrong_bts', title: 'ขึ้นสถานี BTS สำโรงแล้วนั่งรถไฟกลับปากน้ำ', desc: 'บันไดขึ้นสถานีอยู่ริมถนนสุขุมวิท (ตำแหน่งบันไดจาก OSM) · ซื้อบัตร แตะผ่านประตู ขึ้นชานชาลา แล้วกด “ขึ้นรถไฟ”', done: false, area: 'samrong' },
    { id: 'pp_travel', title: 'เดินทางไปย่านพระประแดง', desc: 'จากสำโรง: 🗺️ แผนที่ → 🇹🇭 แผนที่ประเทศ → “พระประแดง” (รถโดยสารตามถนนปู่เจ้าสมิงพราย) หรือขับรถจากชั้นแผนที่ทั้งจังหวัด', done: false, area: 'samrong' },
    { id: 'pp_shrine', title: 'ไหว้ศาลเจ้าพ่อหลักเมืองพระประแดง', desc: 'ศาลอยู่ใกล้ตลาดสดเทศบาล (ขอบเขตอาคารจาก OSM)', done: false, area: 'phrapradaeng' },
    { id: 'pp_eat', title: 'เข้าร้านก๋วยเตี๋ยวกลางเมือง', desc: 'ร้าน “เตี๋ยวตู้ไม้บ้านแซ่” (ตำแหน่งจาก OSM) · ภายในจำลอง', done: false, area: 'phrapradaeng' },
    { id: 'pp_ferry', title: 'นั่งเรือข้ามแม่น้ำเจ้าพระยาที่ท่าเรือพระประแดง', desc: 'ท่าเรืออยู่ริมแม่น้ำทางใต้ของตลาด · ราคาค่าเรือเป็นตัวอย่าง', done: false, area: 'phrapradaeng' },
    { id: 'pp_wat', title: 'เดินไปวัดทรงธรรมวรวิหาร', desc: 'วัดอยู่ทางเหนือของตัวเมือง (ขอบเขตจาก OSM)', done: false, area: 'phrapradaeng' },
    { id: 'pp_fort', title: 'เดินไปป้อมแผลงไฟฟ้า', desc: 'โบราณสถานริมแม่น้ำ (ขอบเขตจาก OSM)', done: false, area: 'phrapradaeng' },
  ];
  onChange: (what: string) => void = () => {};
  settings: Record<string, unknown> = {};

  get hours() { return (this.minutes / 60) % 24; }
  get clock() { const h = Math.floor(this.hours), m = Math.floor(this.minutes % 60); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; }
  get day() { return Math.floor(this.minutes / 1440) + 1; }

  tick(dt: number, ctx: { running: boolean; sitting: boolean; eating: boolean }) {
    const gm = dt * this.minutesPerSecond; this.minutes += gm;
    const gh = gm / 60;
    this.needs.hunger -= 4 * gh * (ctx.running ? 1.5 : 1);
    this.needs.energy += (ctx.sitting ? 10 : ctx.running ? -6 : -2.5) * gh;
    this.needs.hygiene -= (ctx.running ? 3 : 1.5) * gh;
    const low = Object.values(this.needs).filter(v => v < 25).length;
    this.needs.happy += (low ? -3 * low : 0.5) * gh;
    for (const k of Object.keys(this.needs) as (keyof Sim['needs'])[]) this.needs[k] = Math.max(0, Math.min(100, this.needs[k]));
  }
  apply(it: Item) {
    this.needs.hunger = Math.min(100, this.needs.hunger + (it.hunger ?? 0));
    this.needs.energy = Math.min(100, this.needs.energy + (it.energy ?? 0));
    this.needs.happy = Math.min(100, this.needs.happy + (it.happy ?? 0));
    this.needs.hygiene = Math.min(100, this.needs.hygiene + (it.hygiene ?? 0));
  }
  complete(id: string) {
    const q = this.quests.find(q => q.id === id);
    if (q && !q.done) { q.done = true; this.needs.happy = Math.min(100, this.needs.happy + 8); this.money += 20; this.onChange('quest:' + id); return true; }
    return false;
  }
  visit(id: string) { if (!this.visited.has(id)) { this.visited.add(id); this.needs.happy = Math.min(100, this.needs.happy + 5); this.onChange('visit:' + id); return true; } return false; }

  addBasket(id: string) { this.basket[id] = (this.basket[id] ?? 0) + 1; this.onChange('basket'); }
  basketTotal() { return Object.entries(this.basket).reduce((s, [id, n]) => s + (itemById(id)?.price ?? 0) * n, 0); }
  pay(): { ok: boolean; total: number; items: string[] } {
    const total = this.basketTotal(); const items = Object.keys(this.basket);
    if (!items.length) return { ok: false, total: 0, items };
    if (total > this.money) return { ok: false, total, items };
    this.money -= total;
    for (const [id, n] of Object.entries(this.basket)) this.inv[id] = (this.inv[id] ?? 0) + n;
    this.basket = {}; this.onChange('pay');
    if (items.some(id => itemById(id)?.cat === 'drinks')) this.complete('buy');
    return { ok: true, total, items };
  }
  use(id: string): Item | null {
    if (!this.inv[id]) return null;
    const it = itemById(id)!; this.inv[id]--; if (!this.inv[id]) delete this.inv[id];
    this.apply(it); this.onChange('use'); return it;
  }
  orderFood(id: string): boolean {
    const it = MENU.find(m => m.id === id); if (!it || it.price > this.money) return false;
    this.money -= it.price; this.order = it; this.orderPaid = true; this.served = false; this.onChange('order'); return true;
  }

  save(p: Omit<SaveData, 'v' | 'savedAt' | 'needs' | 'money' | 'inv' | 'quests' | 'visited' | 'minutes' | 'settings'>): boolean {
    // keep the last position of every other area
    const prev = Sim.readSave(); const areas = { ...(prev?.areas ?? {}), ...(p.areas ?? {}) };
    if (p.area) areas[p.area] = { pos: p.pos, heading: p.heading, inside: p.inside, vehicles: p.vehicles };
    p = { ...p, areas };
    const d: SaveData = { v: 2, savedAt: Date.now(), ...p, needs: { ...this.needs }, money: this.money, inv: { ...this.inv },
      quests: Object.fromEntries(this.quests.map(q => [q.id, q.done])), visited: [...this.visited], minutes: this.minutes, settings: this.settings };
    try { localStorage.setItem(KEY, JSON.stringify(d)); return true; } catch { return false; }
  }
  static readSave(): SaveData | null {
    try { const s = localStorage.getItem(KEY); if (!s) return null; const d = JSON.parse(s) as SaveData; return d.v === 2 ? d : null; } catch { return null; }
  }
  static clearSave() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }
  restore(d: SaveData) {
    this.needs = { ...d.needs }; this.money = d.money; this.inv = { ...d.inv }; this.minutes = d.minutes;
    this.visited = new Set(d.visited); for (const q of this.quests) q.done = !!d.quests[q.id];
    this.settings = d.settings ?? {};
  }
}
