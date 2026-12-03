// การทดสอบ Phase 4 (ตลาดสด/ศาลหลักเมือง/รถเมล์สาย 20/รวมเมชตัวละคร): node tests/phase4.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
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
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p4-${n}.png` });
const waitFor = async (fn, ms, arg) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await G(fn, arg)) return true; await page.waitForTimeout(500); } return false; };
async function placeAt(x, z, y = 0.15) {
  for (let k = 0; k < 60; k++) {
    const r = await G(([x, z, y]) => { const g = window.__game; const n = g.nav.nearest(x, z, 8, y, 1.2); if (!n) { g.navi.cancel(); g.navi.pos.x = x; g.navi.pos.z = z; return false; } g.navi.place(n.x, n.z, n.y); return [n.x, n.z]; }, [x, z, y]);
    if (r) return r; await page.waitForTimeout(500);
  }
  return false;
}
async function interactUI() { if (touch) { const b = page.locator('.prompt:not(.hidden)'); if (await b.count()) await b.click(); } else await page.keyboard.press('f'); await page.waitForTimeout(600); }
async function goDestUI(name) {
  if (touch) await page.locator('.m-map').tap(); else await page.keyboard.press('m');
  await page.waitForTimeout(600);
  const b = page.locator('.modal .dest', { hasText: name }); const ok = await b.count() > 0; if (ok) await b.first().click(); return ok;
}
async function waitIdle(max = 240000, scale = 6) {
  await G(k => window.__game.setTimeScale(k), scale);
  const t = Date.now(); let s;
  while (Date.now() - t < max) { await page.waitForTimeout(500); s = await S(); if (s.status === 'idle' || s.status === 'sitting') break; }
  await G(() => window.__game.setTimeScale(1)); return s;
}

await page.goto(base + '?fresh=1');
await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
await page.waitForTimeout(2500);
await G(() => window.__game.setHours(9));

// R1 market: walk in from the map, buy at a stall through the UI
const pier = await G(() => window.__game.region.destinations.find(d => d.id === 'pier').approach);
await placeAt(pier[0] + 25, pier[1] + 10);
await page.waitForTimeout(1500);
const ui1 = await goDestUI('ตลาดสดสมุทรปราการ');
let s = await waitIdle(180000, 6);
const inMarket = s.inside?.id === 'market';
const mk = await G(() => { const g = window.__game; const D = g.interiors.data('market'); const sum = g.region.interiors.find(i => i.id === 'market'); return { stalls: D?.furniture.filter(f => f.t === 'stall').length, vendors: D?.npcs.length, footprint: sum?.source?.footprint_note, acc: D?.accuracyText }; });
const stall = await G(() => { const a = window.__game.interactables().find(x => x.interior === 'market' && x.act === 'buy' && /ผลไม้/.test(x.label)) ?? window.__game.interactables().find(x => x.interior === 'market' && x.act === 'buy'); if (!a) return null; window.__game.walkToAct(a.id); return a.label; });
await waitIdle(60000, 4); await page.waitForTimeout(500);
s = await S(); const money0 = s.money;
await interactUI();
const rows = await G(() => [...document.querySelectorAll('.modal .row')].map(r => r.textContent));
if (rows.length) await page.locator('.modal .row .btn').first().click();
await page.waitForTimeout(700);
await G(() => window.__game.closeSheet());
s = await S();
await shot('01-market');
log('R1', 'ตลาดสด (ขอบเขตจริง OSM): เลือกจากแผนที่ → เดินเข้าไปในโถงตลาด → ซื้อของที่แผงผ่านเมนู → เงินลด ของเข้ากระเป๋า', ui1 && inMarket && mk.stalls >= 20 && mk.vendors >= 4 && !!stall && rows.length > 0 && s.money < money0 + 20 && s.money !== money0 && s.quests.market && Object.keys(s.inv).length > 0,
  { ui1, inMarket, ...mk, stall, rows: rows.slice(0, 2), money: [money0, s.money], inv: s.inv, quest: s.quests.market });

// R2 shrine: walk there, pray (F / prompt), donation menu
const ui2 = await goDestUI('ศาลหลักเมือง');
s = await waitIdle(180000, 6);
const inShrine = s.inside?.id === 'shrine';
const altar = await G(() => { const a = window.__game.interactables().find(x => x.interior === 'shrine' && x.act === 'pray'); if (!a) return null; window.__game.walkToAct(a.id); return a.label; });
await waitIdle(60000, 4); await page.waitForTimeout(500);
await G(() => { window.__game.sim.needs.happy = 50; });
const h0 = (await S()).needs.happy;
await interactUI();
s = await S();
await shot('02-shrine');
log('R2', 'ศาลหลักเมือง (จุดจริงจาก OSM, อาคารจำลอง): เดินเข้าศาล → ไหว้ขอพร → ความสุขเพิ่ม', ui2 && inShrine && !!altar && s.needs.happy > h0 && s.quests.shrine, { ui2, inShrine, altar, happy: [Math.round(h0), Math.round(s.needs.happy)], quest: s.quests.shrine });

// R3 bus line 20: wait at a real OSM stop, board, ride, get off at the chosen stop
const bus = await G(() => { const L = window.__game.region.buses?.[0]; return L && { id: L.id, ref: L.ref, osm: L.osm, stops: L.stops.map(s => ({ name: s.name, s: s.s, x: s.x, z: s.z, id: s.id })), len: L.len }; });
const from = bus.stops[0];
await placeAt(from.x, from.z);
await page.waitForTimeout(1200);
const prompt = (await S()).prompt;
await interactUI();
const busRows = await G(() => [...document.querySelectorAll('.modal .row')].map(r => r.textContent));
const pick = busRows.findIndex(r => r.includes(bus.stops[2]?.name ?? bus.stops[1].name));
if (pick >= 0) await page.locator('.modal .row').nth(pick).locator('.btn').click();
await page.waitForTimeout(500);
const m0 = (await S()).money;
await G(l => window.__game.setBusTime(l.id, Math.max(0, l.stops[0].s - 60)), bus);   // bring the next bus close (timetable is an example)
await G(() => window.__game.setTimeScale(4));
const boarded = await waitFor(() => window.__game.busState().trip?.phase === 'ride', 120000);
await G(() => window.__game.setTimeScale(1)); await page.waitForTimeout(1500);
await shot('03-bus');
await G(() => window.__game.setTimeScale(4));
const off = await waitFor(() => !window.__game.busState().trip, 240000);
await G(() => window.__game.setTimeScale(1));
s = await S();
const target = bus.stops[pick >= 0 ? (bus.stops[2] ? 2 : 1) : 1];
const dOff = Math.hypot(s.pos.x - target.x, s.pos.z - target.z);
const bst = await G(() => window.__game.busState());
log('R3', 'รถเมล์สาย 20 ตามเส้นทาง OSM: ที่ป้ายจริง กดรอรถ → เลือกป้ายปลายทาง → รถจอดรับ → นั่งไป → ลงที่ป้ายที่เลือก', !!bus && /รถเมล์/.test(prompt ?? '') && pick >= 0 && boarded && off && dOff < 3 && s.quests.bus,
  { route: bus && { osm: bus.osm, ref: bus.ref, len: bus.len, stops: bus.stops.map(x => x.name) }, prompt, pick, boarded, off, dOff: +dOff.toFixed(1), money: [m0, s.money], stats: bst.stats });

// R4 player character merged per joint (fewer draw calls), still animated
const ch = await G(() => { let m = 0; const g = window.__game; const scene = g.chunks.root.parent; let hero = null; scene.children.forEach(c => { let n = 0; c.traverse(o => { if (o.isMesh && o.renderOrder === 20) n++; }); if (n) hero = n; }); return { heroMeshes: hero }; });
await placeAt(from.x + 3, from.z + 3);
await G(() => { window.__game.setCamMode('third'); }); await G(() => window.__game.setInput(0.7, 0.7)); await page.waitForTimeout(1500); await G(() => window.__game.setInput(0, 0));
await shot('04-character');
await G(() => window.__game.setCamMode('iso'));
const perf = await G(() => window.__game.perf());
log('R4', 'ตัวละครผู้เล่นรวมเมชตามข้อต่อ (≤ 13 เมช จากเดิม 25) ยังเดิน/แกว่งแขนขาได้', ch.heroMeshes > 0 && ch.heroMeshes <= 13, { ...ch, ...perf });
log('Z4', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase4.json`, JSON.stringify({ mode, results, errors }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
