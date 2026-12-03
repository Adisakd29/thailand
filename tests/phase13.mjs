// การทดสอบ Phase 13 (ชั้นจังหวัด: ทางด่วน/สะพานยกระดับ, สร้างไทล์ใน Web Worker, รถคันอื่น): node tests/phase13.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
import { chromium, devices } from 'playwright-core';
import fs from 'node:fs';
const [base, mode, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxOpts = mode === 'mobile' ? devices['Pixel 7'] : mode === 'ipad' ? devices['iPad Pro 11 landscape'] : { viewport: { width: 1280, height: 800 } };
const ctx = await browser.newContext(ctxOpts);
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|status of 429/.test(m.text())) errors.push(m.text()); });
const results = []; const T0 = Date.now();
const log = (id, name, ok, detail = {}) => { results.push({ ...detail, id, name, ok, t: ((Date.now() - T0) / 1000).toFixed(0) }); console.log((ok ? 'PASS' : 'FAIL') + ` [${id}] ${name} ` + JSON.stringify(detail).slice(0, 700)); };
const G = (fn, arg) => page.evaluate(fn, arg);
const S = () => G(() => window.__game.state());
const ready = () => page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 180000 });
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p13-${n}.png` });
const tap = async sel => { const b = page.locator(sel).first(); await b.waitFor({ state: 'visible', timeout: 20000 }); if (mode === 'desktop') await b.click(); else await b.tap(); };
const touch = mode !== 'desktop';
const hold = async ms => {
  if (touch) { const bb = await page.locator('.pgas').boundingBox(); await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up(); }
  else { await page.keyboard.down('w'); await page.waitForTimeout(ms); await page.keyboard.up('w'); }
};

// ---------- B1: bridge deck heights in the road graph ----------
await page.goto(base + '?area=province&fresh=1&time=fast&weather=clear&at=13.6465,100.5955'); await ready();
await G(() => window.__game.setHours(10));
const b1 = await G(() => {
  const d = window.__game.graph.d; const ny = d.nodeY ?? {};
  let elevated = 0, groundLifted = 0, bur = 0, burMax = 0;
  d.edges.forEach(e => {
    const ys = [ny[e[0]] ?? 0, ...e[7].map(p => p[2] ?? 0), ny[e[1]] ?? 0]; const m = Math.max(...ys);
    if (e[5] === 1 && m >= 6) elevated++;
    if (e[5] !== 1 && e[7].some(p => (p[2] ?? 0) > 0)) groundLifted++;
    if (d.names[e[3]] === 'ทางพิเศษบูรพาวิถี') { bur++; burMax = Math.max(burMax, m); }
  });
  return { nodeY: Object.keys(ny).length, elevatedEdges: elevated, groundEdgesWithHeight: groundLifted, buraphaEdges: bur, buraphaMaxY: burMax, note: d.note };
});
log('B1', 'ข้อมูลความสูงสะพาน/ทางด่วน: ทางพิเศษบูรพาวิถียกสูง ~12 ม., ถนนพื้นราบไม่ถูกยก, ระบุว่าเป็นค่าประมาณ',
  b1.elevatedEdges > 100 && b1.groundEdgesWithHeight === 0 && b1.buraphaMaxY >= 11.5 && /ค่าประมาณ/.test(b1.note), b1);

// ---------- B2: tiles are meshed in Web Workers; main-thread cost per tile ----------
await page.waitForTimeout(12000);
const b2 = await G(() => { const s = window.__game.world.stats; const a = s.buildMs.slice().sort((x, y) => x - y), w = s.workerMs.slice().sort((x, y) => x - y);
  return { mode: s.mode, tiles: a.length, mainMedianMs: a[a.length >> 1], mainMaxMs: a[a.length - 1], workerMedianMs: w[w.length >> 1], workerMaxMs: w[w.length - 1], failed: s.failed }; });
await shot('01-samrong-traffic');
log('B2', 'ไทล์ดาวน์โหลด+สร้างเรขาคณิตใน Web Worker: เธรดหลักใช้เวลาต่อไทล์แค่ส่งข้อมูลเข้า GPU (เดิมสร้างทั้งหมดบนเธรดหลัก)', b2.mode === 'worker' && b2.tiles >= 8 && b2.mainMaxMs < 20 && b2.failed === 0, b2);

// ---------- B3: other traffic on the OSM road graph ----------
const t1 = await S(); await page.waitForTimeout(15000); const t2 = await S();
const npcs = t2.traffic ?? [];
let minGap = Infinity; for (const a of npcs) for (const b of npcs) if (a !== b && a.e === b.e && a.fwd === b.fwd && b.s > a.s) minGap = Math.min(minGap, b.s - a.s);
const moving = npcs.filter(n => n.v > 1).length;
log('B3', 'รถคันอื่น (ภาพจำลอง) วิ่งบนกราฟถนน OSM รอบผู้เล่น: มีหลายคัน เคลื่อนที่ ไม่ทับกันบนถนนเดียวกัน และไม่อยู่บนทางบริการ',
  npcs.length >= 15 && moving >= 8 && minGap > 2.5 && npcs.every(n => n.kind <= 5 || n.kind === 7) && t2.trafficStats.spawned > t1.trafficStats.spawned - 1,
  { count: npcs.length, moving, minGapSameLaneM: isFinite(minGap) ? +minGap.toFixed(1) : 'ไม่มีคันอยู่ถนนเดียวกัน', kinds: [...new Set(npcs.map(n => n.kind))], spawned: t2.trafficStats.spawned });

// ---------- B4: drive on the elevated Burapha Withi expressway ----------
// test setup: put the car on an elevated part of the expressway inside the province (getting there by road is covered by Phase 12)
const ex = await G(() => { const g = window.__game, d = g.graph.d;
  const inR = (x, z, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  for (let i = 0; i < d.edges.length; i++) { const e = d.edges[i]; if (e[5] === 1 && d.names[e[3]] === 'ทางพิเศษบูรพาวิถี' && e[7].length > 3 && e[7].every(q => q[2] > 11.5)) { const q = e[7][0]; if (g.meta.districts.some(D => D.rings.some(r => inR(q[0], q[1], r)))) { const dr = g.driver; dr.setRoute(null, null); dr.e = i; dr.fwd = true; dr.s = 5; dr.v = 0; dr.sync(); return { e: i }; } } }
  return null; });
await page.waitForTimeout(10000);
const ys = [];
for (let k = 0; k < 4; k++) { await hold(2500); const s = await S(); ys.push({ y: +s.y.toFixed(2), bridge: s.bridge, road: s.road }); }
let s = await S();
await shot('02-expressway-chase');
await tap('[data-a=cam]'); await page.waitForTimeout(3000); await shot('03-expressway-high');
let maxJump = 0; for (let k = 1; k < ys.length; k++) maxJump = Math.max(maxJump, Math.abs(ys[k].y - ys[k - 1].y));
log('B4', 'ขับบนทางพิเศษบูรพาวิถี (อำเภอบางพลี): รถอยู่บนพื้นทางยกระดับ ~12 ม. ความสูงเปลี่ยนต่อเนื่อง ไม่ตกลงถนนข้างล่าง',
  !!ex && s.district === 'อำเภอบางพลี' && ys[0].y > 10 && ys.every(v => v.bridge === 1 || v.y < 0.5) && maxJump < 6 && s.odo > 20,
  { samples: ys, district: s.district, odo: Math.round(s.odo) });

log('Z13', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase13.json`, JSON.stringify({ mode, results }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
