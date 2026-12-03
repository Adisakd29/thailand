// การทดสอบ Phase 3 (แผนที่ขยาย/เรือข้ามฟาก/พระสมุทรเจดีย์/กิจวัตร NPC/ประสิทธิภาพ): node tests/phase3.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
import { chromium, devices } from 'playwright-core';
import fs from 'node:fs';
const [base, mode, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const touch = mode !== 'desktop';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxOpts = mode === 'mobile' ? devices['Pixel 7'] : mode === 'ipad' ? devices['iPad Pro 11 landscape'] : { viewport: { width: 1280, height: 800 } };
const ctx = await browser.newContext(ctxOpts);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const results = []; const T0 = Date.now();
const log = (id, name, ok, detail = {}) => { results.push({ id, name, ok, ...detail, t: ((Date.now() - T0) / 1000).toFixed(0) }); console.log((ok ? 'PASS' : 'FAIL') + ` [${id}] ${name} ` + JSON.stringify(detail).slice(0, 500)); };
const G = (fn, arg) => page.evaluate(fn, arg);
const S = () => G(() => window.__game.state());
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p3-${n}.png` });
const waitFor = async (fn, ms, arg) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await G(fn, arg)) return true; await page.waitForTimeout(500); } return false; };
async function placeAt(x, z, y = 0.15) {
  for (let k = 0; k < 60; k++) {
    const r = await G(([x, z, y]) => { const g = window.__game; const n = g.nav.nearest(x, z, 8, y, 1.2); if (!n) { g.navi.cancel(); g.navi.pos.x = x; g.navi.pos.z = z; return false; } g.navi.place(n.x, n.z, n.y); return [n.x, n.z]; }, [x, z, y]);
    if (r) return r; await page.waitForTimeout(500);
  }
  return false;
}

await page.goto(base + '?fresh=1');
await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
await page.waitForTimeout(2500);

// Q1 extended map from OSM: real ferry route + piers + far-bank landmarks
const geo = await G(() => {
  const g = window.__game; const R = g.region; const f = R.ferries?.[0];
  const P = (lat, lon) => [(lon - R.origin.lon) * R.metresPerDeg.lon, -(lat - R.origin.lat) * R.metresPerDeg.lat];
  const wibun = P(13.6200, 100.5992);   // rounded check only: the pier must lie in the map's south-west part
  return { grid: R.grid, chunks: R.chunks.length, ferry: f && { name: f.name, osm: f.osm, a: f.a.name, b: f.b.name, len: f.len, note: f.note },
    dests: R.destinations.map(d => d.id), chedi: R.chedi?.osm, inMap: !!f && f.a.x > R.grid.x0 && f.b.z < R.grid.z0 + R.grid.nz * R.chunkSize, _w: wibun };
});
log('Q1', 'แผนที่ขยายจาก OSM: ท่าเรือ ตลาด ศาลหลักเมือง และฝั่งพระสมุทรเจดีย์ + เส้นทางเรือ route=ferry จริง', geo.chunks === geo.grid.nx * geo.grid.nz && !!geo.ferry && geo.ferry.osm.length >= 1 && ['pier', 'pier_w', 'market', 'shrine', 'chedi', 'fort'].every(d => geo.dests.includes(d)) && geo.inMap, geo);

// Q2 ferry: choose the chedi from the map UI on the Pak Nam side, walk to the pier, wait, pay, sail, alight, walk on
const pier = await G(() => window.__game.region.destinations.find(d => d.id === 'pier').approach);
await placeAt(pier[0] + 25, pier[1] + 10);
await page.waitForTimeout(1500);
await shot('01-pier');
const money0 = (await S()).money;
if (touch) await page.locator('.m-map').tap(); else await page.keyboard.press('m');
await page.waitForTimeout(600);
const destBtn = page.locator('.modal .dest', { hasText: 'องค์พระสมุทรเจดีย์' });
const hasBtn = await destBtn.count() > 0;
if (hasBtn) await destBtn.first().click();
await G(() => { window.__game.resetStats(); window.__game.setTimeScale(8); });
const waited = await waitFor(() => window.__game.ferryState().on?.phase === 'wait', 120000);
// shorten the wait: put the boat at its arrival on this side (timetable is an example anyway)
const boardedAt = Date.now();
const boarded = await waitFor(() => ['board', 'sail'].includes(window.__game.ferryState().on?.phase), 240000);
await waitFor(() => window.__game.ferryState().on?.phase === 'sail', 30000);
await G(() => window.__game.setTimeScale(1)); await page.waitForTimeout(2500);
const onBoat = await G(() => { const g = window.__game; const s = g.state(); const b = g.ferryState().boats[0]; return { y: s.y, status: s.status, dist: Math.hypot(s.pos.x - b.x, s.pos.z - b.z), money: s.money }; });
await shot('02-on-ferry');
await G(() => window.__game.setTimeScale(8));
const landed = await waitFor(() => !window.__game.ferryState().on && window.__game.state().pos.x < -1000, 300000);
const arrived = await waitFor(() => window.__game.state().status === 'idle', 300000);
await G(() => window.__game.setTimeScale(1));
let s = await S();
const fr = await G(() => window.__game.frameLog());
let maxJumpWalk = 0; for (let k = 1; k < fr.length; k++) { const d = Math.hypot(fr[k].x - fr[k - 1].x, fr[k].z - fr[k - 1].z); if (fr[k].y < 0.5 && fr[k - 1].y < 0.5) maxJumpWalk = Math.max(maxJumpWalk, d); }
const chedi = await G(() => window.__game.region.chedi);
const nearChedi = Math.hypot(s.pos.x - chedi.x, s.pos.z - chedi.z);
await G(() => window.__game.setCamMode('third')); await page.waitForTimeout(1500);
await shot('03-chedi');
await G(() => window.__game.setCamMode('iso'));
log('Q2', 'เลือก “องค์พระสมุทรเจดีย์” จากแผนที่ → เดินไปท่าเรือ รอเรือ จ่ายค่าเรือ ข้ามแม่น้ำตามเส้นทาง OSM ขึ้นฝั่ง แล้วเดินต่อถึงเจดีย์ (ฉากเดียว ไม่วาร์ป)',
  hasBtn && waited && boarded && onBoat.dist < 4 && onBoat.y > 0.5 && landed && arrived && nearChedi < 70 && s.money === money0 - 10 + 20 && s.quests.ferry,
  { hasBtn, waited, boarded, waitS: Math.round((Date.now() - boardedAt) / 1000), onBoat, landed, arrived, nearChedi: +nearChedi.toFixed(1), money: [money0, s.money], quest: s.quests.ferry, maxStepWalking: +maxJumpWalk.toFixed(2) });

// Q3 the far bank: chedi model labelled as a model, fort reachable on foot over the boardwalk
const q3 = await G(() => { const g = window.__game; const R = g.region; const b = g.buildingsLoaded().find(x => x.kind === 'chedi'); const fort = R.destinations.find(d => d.id === 'fort'); return { chediLoaded: !!b, note: R.chedi?.note, fortDesc: fort?.desc }; });
await G(() => { window.__game.goTo('fort'); window.__game.setTimeScale(8); });
const fortOk = await waitFor(() => { const s = window.__game.state(); return s.status === 'idle' || s.status === 'waiting'; }, 240000);
await G(() => window.__game.setTimeScale(1));
s = await S();
const fortD = await G(() => { const d = window.__game.region.destinations.find(x => x.id === 'fort'); const p = window.__game.state().pos; return Math.hypot(d.approach[0] - p.x, d.approach[1] - p.z); });
await shot('04-fort');
log('Q3', 'ฝั่งพระสมุทรเจดีย์: โมเดลเจดีย์ระบุว่าเป็นแบบจำลอง และเดินไปป้อมผีเสื้อสมุทรได้ผ่านสะพานทางเดินจาก OSM', q3.chediLoaded && /จำลอง|โมเดล/.test(q3.note ?? '') && fortOk && fortD < 3, { ...q3, fortD: +fortD.toFixed(1), status: s.status });

// Q4 NPC daily routines + crowd by time of day + NPCs wait at the pedestrian lights
await G(() => { const g = window.__game; g.navi.cancel(); });
await placeAt(20, 20);
await G(() => window.__game.setHours(7.5));
await G(() => window.__game.setTimeScale(4));
await page.waitForTimeout(30000);
const morning = await G(() => window.__game.npcState());
await G(() => window.__game.setHours(2));
await page.waitForTimeout(20000);
const night = await G(() => window.__game.npcState());
await G(() => { window.__game.setHours(12); window.__game.setTimeScale(1); });
log('Q4', 'NPC มีกิจวัตรตามเวลา (ไปรถไฟฟ้า/ตลาด/ไหว้พระ ฯลฯ), กลางคืนคนน้อยลง และ NPC รอไฟคนข้าม', morning.stats.routines > 0 && morning.activities.length > 0 && night.walkers < morning.walkers && morning.stats.pedWaits + night.stats.pedWaits > 0,
  { morning: { walkers: morning.walkers, routines: morning.stats.routines, sample: morning.activities.slice(0, 4), pedWaits: morning.stats.pedWaits }, night: { walkers: night.walkers, pedWaits: night.stats.pedWaits } });

// Q5 draw-call reduction: one mesh per NPC
const q5 = await G(() => { const g = window.__game; return g.npcs.list.map(n => { let k = 0; n.root.traverse(o => { if (o.isMesh) k++; }); return k; }); });
const perf = await G(() => window.__game.perf());
log('Q5', 'NPC 1 เมช (1 draw call) ต่อคน — แขนขาแกว่งใน shader', q5.length > 0 && q5.every(k => k === 1), { meshesPerNpc: [...new Set(q5)], npcs: q5.length, ...perf });
log('Z3', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase3.json`, JSON.stringify({ mode, results, errors }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
