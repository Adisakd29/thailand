// การทดสอบ Phase 9 (ย่านสำโรง + นั่ง BTS ข้ามย่าน): node tests/phase9.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
import { chromium, devices } from 'playwright-core';
import fs from 'node:fs';
const [base, mode, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxOpts = mode === 'mobile' ? devices['Pixel 7'] : mode === 'ipad' ? devices['iPad Pro 11 landscape'] : { viewport: { width: 1280, height: 800 } };
const ctx = await browser.newContext(ctxOpts);
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const results = []; const T0 = Date.now();
const log = (id, name, ok, detail = {}) => { results.push({ ...detail, id, name, ok, t: ((Date.now() - T0) / 1000).toFixed(0) }); console.log((ok ? 'PASS' : 'FAIL') + ` [${id}] ${name} ` + JSON.stringify(detail).slice(0, 700)); };
const G = (fn, arg) => page.evaluate(fn, arg);
const ready = () => page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
const waitFor = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await G(fn)) return true; await page.waitForTimeout(500); } return false; };
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p9-${n}.png` });
const tapPrompt = async () => { const b = page.locator('button.prompt:not(.hidden)'); await b.waitFor({ state: 'visible', timeout: 20000 }); if (mode === 'desktop') await b.click(); else await b.tap(); };
// Phase 11: boarding now plays the ride between the stations (tested in phase11.mjs) — here it is skipped with its own button
const skipRide = async () => { const b = page.locator('.ride-skip'); try { await b.waitFor({ state: 'visible', timeout: 20000 }); if (mode === 'desktop') await b.click(); else await b.tap(); } catch { /* no ride (fallback travel) */ } };

// ---------- Y1: BTS from the Pak Nam platform to Samrong (UI: board-the-train prompt) ----------
await page.goto(base + '?fresh=1'); await ready();
await G(() => { const g = window.__game; g.setHours(10); g.sim.inv.bts_ticket = 1; });   // test setup: a ticket in the bag (buying it is covered by the Phase 1–2 tests)
await G(() => window.__game.ensureInterior('station')); await page.waitForTimeout(1500);
await G(() => { const g = window.__game; g.setTimeScale(4); g.goTo('platform'); });   // test setup: a ticket in the bag (buying it is covered by the Phase 1–2 tests)
const onPlat = await waitFor(() => { const s = window.__game.state(); return s.inside?.id === 'station' && s.inside.level === 2 && s.status === 'idle'; }, 300000);
const dwell = await waitFor(() => window.__game.trainInfo().some(t => t.state === 'dwell'), 300000);
await G(() => window.__game.setTimeScale(1));
const promptText = await page.locator('button.prompt').innerText().catch(() => '');
await shot('01-platform');
// the train only stands for a short time: if it leaves before the tap lands, wait for the next one and tap again
let boarded = false;
for (let k = 0; k < 4 && !boarded; k++) {
  await waitFor(() => window.__game.trainInfo().some(t => t.state === 'dwell'), 300000);
  try { await tapPrompt(); await skipRide(); await page.waitForURL(/area=samrong/, { timeout: 15000 }); boarded = true; } catch { /* train left */ }
}
await ready(); await page.waitForTimeout(2000);
const y1 = await G(() => { const g = window.__game, s = g.state(), r = g.region; return { region: r.id, pos: s.pos, start: r.start, inside: s.inside, quest: s.quests.bts_trip, money: s.money }; });
// Phase 10: Samrong station is walk-in, so arriving by train puts you on the Samrong platform (before: the stairs foot)
log('Y1', 'นั่ง BTS ข้ามย่าน: อยู่บนชานชาลาปากน้ำตอนรถไฟจอด → แตะ “ขึ้นรถไฟ BTS ไปสถานีสำโรง” → มาถึงสถานี BTS สำโรง (ลงที่ชานชาลา) ภารกิจสำเร็จ',
  onPlat && dwell && /ขึ้นรถไฟ/.test(promptText) && y1.region === 'samrong' && (y1.inside?.id === 'station' && y1.inside.level === 2 || Math.hypot(y1.pos.x - y1.start.x, y1.pos.z - y1.start.z) < 6) && y1.quest === true, { onPlat, dwell, promptText, ...y1 });
await shot('02-samrong-arrival');

// ---------- Y2: Samrong data ----------
const y2 = await G(() => { const r = window.__game.region; return { name: r.name, osmBuildings: r.stats.osmBuildings, generated: r.stats.generatedBuildings, dests: r.destinations.map(d => [d.id, d.kind]),
  market: r.interiors.find(i => i.id === 'market')?.source, buses: (r.buses ?? []).map(b => [b.ref, b.stops.length]), attribution: document.body.innerText.includes('OpenStreetMap') }; });
log('Y2', 'ย่านสำโรงจาก OSM: อาคารจริงหลายพันหลัง, ตลาดสดสำโรงเดินเข้าได้ (ขอบเขตจาก OSM, แผงจำลอง), ห้าง/วัด/สถานีตำรวจติดป้ายภายนอก, รถเมล์สาย 23',
  y2.osmBuildings > 3000 && y2.market?.footprint === 'osm-area' && y2.dests.some(d => d[0] === 'market') && y2.dests.filter(d => d[1] === 'poi').length >= 2 && y2.buses.length >= 1 && y2.attribution, y2);

// ---------- Y3: walk from the station to the market (crosses the canal under the flyover) ----------
await G(() => { window.__game.setTimeScale(6); window.__game.goTo('market'); });
const inMk = await waitFor(() => window.__game.state().inside?.id === 'market', 300000);
await waitFor(() => window.__game.state().quests.samrong_market, 15000);
await G(() => window.__game.setTimeScale(1)); await page.waitForTimeout(2500);
const y3 = await G(() => { const s = window.__game.state(); return { inside: s.inside, quest: s.quests.samrong_market, pos: s.pos }; });
const pathCost = await G(() => window.__game.region.offlinePathReport.find(p => p.frm === 'arrival' && p.to === 'market')?.cost);
log('Y3', 'เดินจากสถานี BTS สำโรง (ลงบันไดจากชานชาลา) ไปตลาดสดสำโรงได้ (ข้ามคลองตามทางเท้าใต้สะพานยกระดับ ~400 ม.) และเดินเข้าตลาด', inMk && y3.quest === true && pathCost < 700, { ...y3, pathCostM: pathCost });
await shot('03-market');

// ---------- Y4: back to Pak Nam by BTS from the Samrong stairs (prompt) ----------
await G(() => { window.__game.setTimeScale(6); window.__game.goTo('arrival'); });
await waitFor(() => { const g = window.__game, s = g.state(), r = g.region; return s.status === 'idle' && Math.hypot(s.pos.x - r.start.x, s.pos.z - r.start.z) < 4; }, 300000);
await G(() => window.__game.setTimeScale(1));
const back = await page.locator('button.prompt').innerText().catch(() => '');
const before = await G(() => window.__game.state().money);
await tapPrompt();
await page.waitForURL(/area=paknam/, { timeout: 60000 }); await ready(); await page.waitForTimeout(1500);
const y4 = await G(() => { const g = window.__game, s = g.state(), r = g.region; return { region: r.id, pos: s.pos, start: r.start, money: s.money }; });
log('Y4', 'กลับปากน้ำด้วย BTS จากทางขึ้นสถานีสำโรง (หักค่าโดยสาร มาถึงสถานี BTS ปากน้ำ)', /BTS/.test(back) && y4.region === 'paknam' && y4.money < before && Math.hypot(y4.pos.x - y4.start.x, y4.pos.z - y4.start.z) < 6,
  { prompt: back, fare: before - y4.money, ...y4 });

// ---------- Y5: the country map lists three areas with BTS / bus travel buttons ----------
await (mode === 'desktop' ? page.locator('.m-map').click() : page.locator('.m-map').tap()); await page.waitForTimeout(400);
await (mode === 'desktop' ? page.locator('text=แผนที่ประเทศ').first().click() : page.locator('text=แผนที่ประเทศ').first().tap()); await page.waitForTimeout(400);
const btns = await page.locator('button[data-travel]').allInnerTexts();
await shot('04-country');
// Phase 14 added Phra Pradaeng: every other detailed area has a travel button (Samrong by BTS, the others by road)
const travelIds = await page.locator('button[data-travel]').evaluateAll(bs => bs.map(b => b.dataset.travel));
log('Y5', 'แผนที่ประเทศ: จากปากน้ำมีปุ่มไปทุกย่านที่เดินได้ — สำโรง (🚆 BTS) และบางปู/พระประแดง (🚌 รถโดยสาร)', ['samrong', 'bangpu'].every(i => travelIds.includes(i)) && btns.length === travelIds.length && btns.some(t => /BTS/.test(t)) && btns.some(t => /รถโดยสาร/.test(t)), { btns, travelIds });
await G(() => window.__game.closeSheet());

// ---------- Y6: weather service refuses (HTTP 429 daily limit) -> clear Thai message, simulated weather, retry scheduled ----------
const p2 = await ctx.newPage(); const err2 = [];
p2.on('pageerror', e => err2.push(e.message)); p2.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|status of 429/.test(m.text())) err2.push(m.text()); });
let calls = 0;
await p2.route('https://api.open-meteo.com/**', r => { calls++; r.fulfill({ status: 429, contentType: 'application/json', body: '{"error":true,"reason":"Daily API request limit exceeded."}' }); });
await p2.goto(base + '?fresh=1&weather=live&time=fast'); await p2.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
await p2.waitForTimeout(4000);
const y6 = await p2.evaluate(() => window.__game.weather());
log('Y6', 'บริการสภาพอากาศปฏิเสธ (HTTP 429 เกินโควตารายวัน) → ข้อความภาษาไทยบอกสาเหตุ ใช้สภาพอากาศจำลองต่อ ไม่มี error', !y6.live && /429/.test(y6.err) && /จำกัดจำนวนครั้ง/.test(y6.err) && err2.length === 0 && calls >= 1,
  { err: y6.err, label: y6.label, calls, errors: err2.slice(0, 3) });
await p2.close();

log('Z9', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase9.json`, JSON.stringify({ mode, results }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
