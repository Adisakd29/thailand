// การทดสอบ Phase 11 (นั่งรถไฟ BTS เห็นวิวระหว่างสถานีจาก OSM): node tests/phase11.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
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
const R = () => G(() => window.__game.ride());
const ready = () => page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
const waitFor = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await G(fn).catch(() => false)) return true; await page.waitForTimeout(400); } return false; };
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p11-${n}.png` });
const tap = async sel => { const b = page.locator(sel).first(); await b.waitFor({ state: 'visible', timeout: 20000 }); if (mode === 'desktop') await b.click(); else await b.tap(); };
async function waitIdle(max = 240000, scale = 6) {
  await G(k => window.__game.setTimeScale(k), scale);
  const t = Date.now(); let s;
  while (Date.now() - t < max) { await page.waitForTimeout(500); s = await S(); if (s.status === 'idle' || s.status === 'sitting') break; }
  await G(() => window.__game.setTimeScale(1)); return s;
}
/** on the platform: wait for a standing train and tap the board prompt until the ride starts */
async function boardRide() {
  for (let k = 0; k < 4; k++) {
    await G(() => window.__game.setTimeScale(4));
    await waitFor(() => window.__game.trainInfo().some(t => t.state === 'dwell'), 300000);
    await G(() => window.__game.setTimeScale(1));
    const label = await page.locator('button.prompt').innerText().catch(() => '');
    try { await tap('button.prompt:not(.hidden)'); await page.locator('.ride-ui').waitFor({ state: 'visible', timeout: 30000 }); return label; } catch { /* train left */ }
  }
  return null;
}

// ---------- R1: corridor data from OSM ----------
await page.goto(base + '?fresh=1'); await ready();
await G(() => window.__game.setHours(10));
const c = await G(async () => { const d = await fetch('data/corridor/e19_e15.json').then(r => r.json());
  return { tracks: d.tracks.map(t => ({ len: t.len, stops: t.stops.map(s => [s.ref, s.name, s.s, s.osm]) })), straight: d.straightLineE19E15, stats: d.stats, roads: d.roads.length, attribution: d.attribution, notes: d.notes }; });
const order = ['E19', 'E18', 'E17', 'E16', 'E15'];
const ordOk = c.tracks.every(t => t.stops.map(s => s[0]).join() === order.join() && t.stops.every((s, i) => i === 0 || s[2] > t.stops[i - 1][2]));
log('R1', 'ข้อมูลระหว่างทางจาก OSM: ราง 2 ทางจากปากน้ำ (E19) ถึงสำโรง (E15) ผ่าน โรงเรียนนายเรือ–ช้างเอราวัณ–ปู่เจ้า ตามลำดับ (ตำแหน่ง railway=stop), ระยะตามรางสมเหตุสมผลเทียบระยะเส้นตรง, อาคาร/ถนนจาก OSM, เครดิต ODbL',
  c.tracks.length === 2 && ordOk && c.tracks[0].len > c.straight && c.tracks[0].len < c.straight * 1.15 && c.stats.buildings > 1000 && c.roads > 100 && /OpenStreetMap/.test(c.attribution),
  { tracks: c.tracks.map(t => ({ len: t.len, stops: t.stops.map(s => `${s[0]} ${s[1]} @${Math.round(s[2])}m`) })), straight: c.straight, stats: c.stats, roads: c.roads });

// ---------- R2: board on the Pak Nam platform (UI) -> the ride plays along the real line ----------
await G(() => { window.__game.sim.inv.bts_ticket = 1; });   // test setup: ticket (buying is covered in Phase 2/10)
await G(() => window.__game.goTo('platform'));
await waitIdle(300000, 4);
const lbl = await boardRide();
await page.waitForTimeout(1500);
const r0 = await R();
const hudHidden = await G(() => getComputedStyle(document.querySelector('.hud')).display === 'none');
const ticks = await page.locator('.ride-tick').allInnerTexts();
await shot('01-ride-start');
await G(() => window.__game.setTimeScale(3)); await page.waitForTimeout(5000);
const r1 = await R(); await G(() => window.__game.setTimeScale(1));
log('R2', 'บนชานชาลาปากน้ำ แตะ “ขึ้นรถไฟ” → เข้าฉากนั่งรถไฟ: แถบสถานี 5 สถานีตามลำดับจริง, รถไฟออกตัวและวิ่งไปตามราง, บอกสถานีต่อไป/ระยะ/ความเร็ว',
  /ขึ้นรถไฟ/.test(lbl ?? '') && !!r0 && r0.from === 'E19' && hudHidden && ticks.length === 5 && /โรงเรียนนายเรือ/.test(ticks[1]) && r1.s > r0.s + 20 && /สถานีต่อไป: โรงเรียนนายเรือ/.test(r0.next + r1.next) && r1.buildings > 1000,
  { prompt: lbl, ticks, s: [r0?.s, r1?.s], v: r1?.v, next: r1?.next, buildings: r1?.buildings, triangles: r1?.triangles });

// ---------- R3: the camera / speed buttons (UI) ----------
const cams = [];
for (let k = 0; k < 3; k++) { await tap('.ride-cam'); await page.waitForTimeout(1200); cams.push((await R()).camMode); await shot(`02-cam-${cams[k]}`); }
await tap('.ride-speed'); const sp = (await R()).speedMul;
log('R3', 'ปุ่มมุมกล้อง (หน้าต่าง → หน้าขบวน → ภายนอก) และปุ่มความเร็ว (×4 → ×8) ทำงาน', cams.join() === 'window,front,chase' && sp === 8, { cams, speedMul: sp });

// ---------- R4: stops at the intermediate station, then arrives at Samrong (platform) ----------
// the next intermediate station the train reaches (E18, E17 or E16 — depending on how far it got during R3)
// read the state and the on-screen text in the same call (the train can leave between two calls on a slow machine)
let atStop = null; { const t0 = Date.now(); while (Date.now() - t0 < 240000) { const r = await R().catch(() => null); if (r && r.state === 'dwell' && r.stopIdx >= 1 && r.stopIdx <= 3) { atStop = r; break; } await page.waitForTimeout(300); } }
const stopped = !!atStop;
await G(() => window.__game.setTimeScale(3));
await shot('03-stop');
const arrived = await (async () => { const t = Date.now(); while (Date.now() - t < 900000) { if (/area=samrong/.test(page.url())) return true; await page.waitForTimeout(1000); } return false; })();
await G(() => {}).catch(() => {});
await ready(); await page.waitForTimeout(2000);
let s = await S();
await shot('04-samrong-platform');
log('R4', 'รถจอดที่สถานีระหว่างทาง (โรงเรียนนายเรือ/ช้างเอราวัณ/ปู่เจ้า — ประกาศชื่อสถานี) แล้ววิ่งต่อจนถึงสำโรง → ลงที่ชานชาลาสถานี BTS สำโรง (ภารกิจนั่ง BTS สำเร็จ)',
  stopped && /จอดที่สถานี(โรงเรียนนายเรือ|ช้างเอราวัณ|ปู่เจ้า)/.test(atStop?.next ?? '') && arrived && s.inside?.id === 'station' && s.level === 2 && s.quests.bts_trip === true,
  { stopText: atStop?.next, arrived, inside: s.inside, level: s.level, quest: s.quests.bts_trip });

// ---------- R5: Samrong -> Pak Nam runs the other way on the other track; the skip button ends the ride ----------
await G(() => window.__game.setHours(10));
const lbl2 = await boardRide();
await page.waitForTimeout(1500);
const rb = await R();
await shot('05-ride-back');
await tap('.ride-skip');
await page.waitForURL(/area=paknam/, { timeout: 60000, waitUntil: 'commit' }); await ready(); await page.waitForTimeout(2000);
s = await S();
log('R5', 'ขากลับจากชานชาลาสำโรง: วิ่งอีกทาง (สถานีถัดไป ปู่เจ้า) และปุ่ม “ข้ามไปถึงปลายทาง” → ลงที่ชานชาลาปากน้ำ',
  /ไปสถานีปากน้ำ/.test(lbl2 ?? '') && rb?.from === 'E15' && rb.stops[1][0] === 'E16' && /ปู่เจ้า/.test(rb.next) && s.inside?.id === 'station' && s.level === 2,
  { prompt: lbl2, from: rb?.from, stops: rb?.stops.map(x => x[1]), next: rb?.next, inside: s.inside, level: s.level });

log('Z10', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase11.json`, JSON.stringify({ mode, results }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
