// การทดสอบ Phase 10 (สถานี BTS สำโรงเดินขึ้นได้ + ลงรถไฟที่ชานชาลา): node tests/phase10.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
import { chromium, devices } from 'playwright-core';
import fs from 'node:fs';
const [base, mode, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxOpts = mode === 'mobile' ? devices['Pixel 7'] : mode === 'ipad' ? devices['iPad Pro 11 landscape'] : { viewport: { width: 1280, height: 800 } };
const touch = mode !== 'desktop';
const ctx = await browser.newContext(ctxOpts);
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|status of 429/.test(m.text())) errors.push(m.text()); });
const results = []; const T0 = Date.now();
const log = (id, name, ok, detail = {}) => { results.push({ ...detail, id, name, ok, t: ((Date.now() - T0) / 1000).toFixed(0) }); console.log((ok ? 'PASS' : 'FAIL') + ` [${id}] ${name} ` + JSON.stringify(detail).slice(0, 700)); };
const G = (fn, arg) => page.evaluate(fn, arg);
const S = () => G(() => window.__game.state());
const ready = () => page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
const waitFor = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await G(fn)) return true; await page.waitForTimeout(500); } return false; };
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p10-${n}.png` });
const tapPrompt = async () => { const b = page.locator('button.prompt:not(.hidden)'); await b.waitFor({ state: 'visible', timeout: 20000 }); if (mode === 'desktop') await b.click(); else await b.tap(); };
// Phase 11: boarding now plays the ride between the stations (tested in phase11.mjs) — here it is skipped with its own button
const skipRide = async () => { const b = page.locator('.ride-skip'); try { await b.waitFor({ state: 'visible', timeout: 20000 }); if (mode === 'desktop') await b.click(); else await b.tap(); } catch { /* no ride (fallback travel) */ } };
async function waitIdle(max = 240000, scale = 6) {
  await G(k => window.__game.setTimeScale(k), scale);
  const t = Date.now(); let s;
  while (Date.now() - t < max) { await page.waitForTimeout(500); s = await S(); if (s.status === 'idle' || s.status === 'sitting') break; }
  await G(() => window.__game.setTimeScale(1)); return s;
}
async function interactUI() {
  if (touch) { const b = page.locator('.prompt:not(.hidden)'); if (await b.count()) await b.click(); } else await page.keyboard.press('f');
  await page.waitForTimeout(500);
}
/** wait for a standing train, then tap the board prompt; retry if the train leaves before the tap lands */
async function board(urlRe) {
  let lastLabel = null;
  for (let k = 0; k < 4; k++) {
    if (urlRe.test(page.url())) break;    // the previous tap did travel (the new page was just slow to load)
    await G(() => window.__game.setTimeScale(4));
    await waitFor(() => window.__game.trainInfo().some(t => t.state === 'dwell'), 300000);
    await G(() => window.__game.setTimeScale(1));
    const label = await page.locator('button.prompt').innerText().catch(() => '');
    try { await tapPrompt(); await skipRide(); await page.waitForURL(urlRe, { timeout: 30000, waitUntil: 'commit' }); await ready(); await page.waitForTimeout(2000); return label; }
    catch (e) { console.log('board retry', k, String(e.message).slice(0, 300), JSON.stringify(await G(() => { const g = window.__game, s = g.state(); return { url: location.search, p: s.prompt, ins: s.inside, sheet: s.sheetOpen, tr: g.trainInfo(), money: s.money, toasts: s.toasts.slice(-3) }; }).catch(() => null))); }
    lastLabel = label;
  }
  if (urlRe.test(page.url())) { await ready(); await page.waitForTimeout(2000); return lastLabel; }
  return null;
}

// ---------- Z1: Samrong station data from OSM ----------
await page.goto(base + '?area=samrong&fresh=1'); await ready();
await G(() => window.__game.setHours(10));
const z1 = await G(async () => {
  const g = window.__game, r = g.region; await g.ensureInterior('station'); const D = g.interiors.data('station');
  const meta = r.interiors.find(i => i.id === 'station')?.source;
  const rep = (r.interiorReport ?? []).filter(x => x.interior === 'station' || x.id === 'station');
  return { name: r.name, meta, levels: D.ys, flights: (D.flights ?? D.stairs ?? []).length, tracks: D.station?.tracks?.length, escalators: g.interiors.loaded.get('station')?.built.escalators.length,
    platformDest: r.destinations.find(d => d.id === 'platform'), report: rep.slice(0, 3) };
});
log('Z1', 'สถานี BTS สำโรงเดินเข้าได้: ขอบเขตสถานีจาก OSM way 950296534, บันได/บันไดเลื่อนจากเส้น OSM (highway=steps) + ทางเดินลอยฟ้า, มีชั้นจำหน่ายบัตรและชานชาลา, รางจากเส้นรถไฟ OSM',
  z1.meta?.poi === 'way/950296534' && /way\/1164516532/.test(z1.meta?.stairs_note ?? '') && z1.levels?.length >= 3 && z1.tracks >= 1 && z1.escalators >= 1 && z1.platformDest?.level === 2,
  { meta: z1.meta, levels: z1.levels, tracks: z1.tracks, escalators: z1.escalators, platformDest: z1.platformDest?.name });
await shot('01-samrong-start');

// ---------- Z2: buy a ticket at the Samrong machine (UI) and walk up to the platform ----------
const money0 = (await S()).money;
await G(() => window.__game.goTo('platform'));            // no ticket yet: the game walks to the ticket machine first
await waitIdle(240000, 4);
await interactUI();
const rows = await G(() => [...document.querySelectorAll('.modal .row')].map(r => r.textContent));
if (touch) await page.locator('.modal .row .btn').first().tap(); else await page.locator('.modal .row .btn').first().click();
await page.waitForTimeout(500);
const hadTicket = !!(await S()).inv.bts_ticket;
await G(() => window.__game.resetStats());
await G(() => window.__game.goTo('platform'));
let s = await waitIdle(300000, 4);
const fr = await G(() => window.__game.frameLog());
let maxDy = 0; for (let k = 1; k < fr.length; k++) maxDy = Math.max(maxDy, Math.abs(fr[k].y - fr[k - 1].y));
const concourse = fr.some(f => f.lv === 1);
await shot('02-samrong-platform');
log('Z2', 'สำโรง: ซื้อบัตรที่ตู้ (UI จริง) → แตะผ่านประตู → เดินขึ้นบันไดจากถนนจนถึงชานชาลา (สูง 10.9 ม.) แบบต่อเนื่อง',
  rows.length > 0 && hadTicket && s.inside?.id === 'station' && s.level === 2 && Math.abs(s.groundY - 10.9) < 0.05 && concourse && maxDy < 0.6,
  { rows, hadTicket, level: s.level, y: s.groundY, maxDyPerFrame: +maxDy.toFixed(3), spent: money0 - s.money });

// ---------- Z3: board on the Samrong platform -> step off on the Pak Nam platform ----------
const sB = await S(); const m1 = sB.money; const q1 = Object.values(sB.quests).filter(Boolean).length;
const lbl = await board(/area=paknam/);
s = await S();
const z3 = await G(() => ({ region: window.__game.region.id }));
await shot('03-paknam-platform-arrival');
log('Z3', 'ชานชาลาสำโรง: รถไฟจอด → แตะ “ขึ้นรถไฟ BTS ไปสถานีปากน้ำ” → ลงที่ชานชาลาสถานีปากน้ำ (ไม่หักเงินซ้ำ ภารกิจสำเร็จ)',
  /ไปสถานีปากน้ำ/.test(lbl ?? '') && z3.region === 'paknam' && s.inside?.id === 'station' && s.level === 2 && s.money - m1 === 20 * (Object.values(s.quests).filter(Boolean).length - q1) && s.quests.samrong_bts === true,   // no fare charged again: the change is only quest rewards (฿20 each)
  { prompt: lbl, region: z3.region, inside: s.inside, level: s.level, money: [m1, s.money], questsDone: [q1, Object.values(s.quests).filter(Boolean).length], quest: s.quests.samrong_bts });

// ---------- Z4: walk down from the Pak Nam platform to the street (exit through the gates without a ticket) ----------
await G(() => window.__game.goTo('bts'));
s = await waitIdle(300000, 4);
log('Z4', 'จากชานชาลาปากน้ำ เดินลงบันได ผ่านประตูออก ลงถึงทางเท้าถนนสุขุมวิท', !s.inside && s.groundY < 1 && s.status === 'idle', { inside: s.inside, y: s.groundY, status: s.status });
await shot('04-paknam-street');

// ---------- Z5: Pak Nam platform -> Samrong platform, then walk down to the Samrong market ----------
await G(() => { window.__game.sim.inv.bts_ticket = 1; });   // test setup: ticket in the bag (buying is covered by Z2 / Phase 2)
await G(() => window.__game.goTo('platform'));
await waitIdle(300000, 4);
const lbl2 = await board(/area=samrong/);
const s5 = await S(); const r5 = await G(() => window.__game.region.id);
await G(() => { window.__game.setTimeScale(6); window.__game.goTo('market'); });
const inMk = await waitFor(() => window.__game.state().inside?.id === 'market', 300000);
await G(() => window.__game.setTimeScale(1));
await shot('05-samrong-market');
log('Z5', 'ชานชาลาปากน้ำ → ลงชานชาลาสำโรง → เดินลงบันไดสถานีไปตลาดสดสำโรง', /ไปสถานีสำโรง/.test(lbl2 ?? '') && r5 === 'samrong' && s5.inside?.id === 'station' && s5.level === 2 && inMk,
  { prompt: lbl2, region: r5, arrivedInside: s5.inside, level: s5.level, inMarket: inMk });

log('Z6', 'ไม่มี error ใน console ระหว่างทดสอบ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase10.json`, JSON.stringify({ mode, results }, null, 1));
console.log(`${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
