// การทดสอบ Phase 5 (เครื่องมือวัดประสิทธิภาพ/ความละเอียดอัตโนมัติ/วางแผนเดินทางด้วยรถเมล์/ลูกค้าตลาด): node tests/phase5.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
import { chromium, devices } from 'playwright-core';
import fs from 'node:fs';
const [base, mode, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const touch = mode !== 'desktop';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxOpts = mode === 'mobile' ? devices['Pixel 7'] : mode === 'ipad' ? devices['iPad Pro 11 landscape'] : { viewport: { width: 1280, height: 800 } };
const ctx = await browser.newContext({ ...ctxOpts, permissions: ['clipboard-read', 'clipboard-write'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const results = []; const T0 = Date.now();
const log = (id, name, ok, detail = {}) => { results.push({ id, name, ok, ...detail, t: ((Date.now() - T0) / 1000).toFixed(0) }); console.log((ok ? 'PASS' : 'FAIL') + ` [${id}] ${name} ` + JSON.stringify(detail).slice(0, 600)); };
const G = (fn, arg) => page.evaluate(fn, arg);
const S = () => G(() => window.__game.state());
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p5-${n}.png` });
const waitFor = async (fn, ms, arg) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await G(fn, arg)) return true; await page.waitForTimeout(500); } return false; };
async function placeAt(x, z, y = 0.15) {
  for (let k = 0; k < 60; k++) {
    const r = await G(([x, z, y]) => { const g = window.__game; const n = g.nav.nearest(x, z, 8, y, 1.2); if (!n) { g.navi.cancel(); g.navi.pos.x = x; g.navi.pos.z = z; return false; } g.navi.place(n.x, n.z, n.y); return [n.x, n.z]; }, [x, z, y]);
    if (r) return r; await page.waitForTimeout(500);
  }
  return false;
}
const tapBtn = async sel => { if (touch) await page.locator(sel).first().tap(); else await page.locator(sel).first().click(); };

await page.goto(base + '?fresh=1&dynres=1');
await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
await page.waitForTimeout(1000);
await G(() => window.__game.setHours(9));

// S2 dynamic resolution: the software renderer runs far below target, so the pixel ratio must drop; switching it off restores it
const pr0 = await G(() => window.__game.pixelRatio());
await page.waitForTimeout(9000);
const pr1 = await G(() => window.__game.pixelRatio());
await tapBtn('.m-set'); await page.waitForTimeout(500);
const dynChk = page.locator('.modal label.row', { hasText: 'ปรับความละเอียดอัตโนมัติ' }).locator('input');
const hadChk = await dynChk.count() > 0; if (hadChk) await dynChk.click();
await page.waitForTimeout(600);
const pr2 = await G(() => window.__game.pixelRatio());
await G(() => window.__game.closeSheet());
log('S2', 'ปรับความละเอียดอัตโนมัติ: FPS ต่ำกว่าเป้า → ลด pixel ratio · ปิดในตั้งค่าแล้วกลับค่าเดิม', pr1 < pr0 && hadChk && pr2 === pr0, { pr0, pr1, pr2, hadChk });

// S1 benchmark from the settings menu: 4 heavy scenes, real frame times, device/GPU info, copyable text
await tapBtn('.m-set'); await page.waitForTimeout(500);
const bbtn = page.locator('.modal .btn', { hasText: 'ทดสอบประสิทธิภาพ' });
const hasBench = await bbtn.count() > 0; if (hasBench) await bbtn.first().click();
const done = await waitFor(() => !!document.querySelector('.modal .benchtxt'), 180000);
const text = await G(() => document.querySelector('.modal .benchtxt')?.textContent ?? '');
const copyOk = await page.locator('.modal .btn', { hasText: 'คัดลอก' }).count() > 0;
await shot('01-bench');
const last = await G(() => window.__game.lastBench());
await G(() => window.__game.closeSheet());
log('S1', 'เครื่องมือทดสอบประสิทธิภาพในเมนูตั้งค่า: วัด 4 จุดหนัก แสดง FPS/p95/draw calls/GPU และปุ่มคัดลอก (ผลนี้เป็น SwiftShader ไม่ใช่เครื่องจริง)',
  hasBench && done && last?.scenes?.length === 4 && /GPU/.test(text) && /FPS/.test(text) && copyOk, { scenes: last?.scenes?.map(s => `${s.name}: ${s.fps.toFixed(1)} FPS, draw ${s.calls}`), renderer: last?.renderer, verdict: last?.verdict });

// S3 trip planner: choose a far destination from the map → bus option offered → walk to stop, ride, walk on
await G(() => window.__game.setDynres(false));
const start = await G(() => window.__game.region.start);
await placeAt(start.x, start.z);
await page.waitForTimeout(1000);
const opts = await G(() => window.__game.tripOptions('shrine'));
if (touch) await page.locator('.m-map').tap(); else await page.keyboard.press('m');
await page.waitForTimeout(600);
await page.locator('.modal .dest', { hasText: 'ศาลหลักเมือง' }).first().click();
await page.waitForTimeout(600);
const rows = await G(() => [...document.querySelectorAll('.modal .row')].map(r => r.textContent));
const bi = rows.findIndex(r => r.includes('รถเมล์'));
if (bi >= 0) await page.locator('.modal .row').nth(bi).locator('.btn').click();
await G(() => window.__game.setTimeScale(4));
// reached the stop: either waiting there, or the bus came at once and the ride already began
const waiting = await waitFor(() => ['wait', 'ride'].includes(window.__game.busState().trip?.phase), 300000);   // walking to the stop can take minutes at 2–5 FPS
const line = await G(() => window.__game.busState().trip);
if (line) await G(l => { const L = window.__game.region.buses.find(b => b.id === l.line); window.__game.setBusTime(l.line, Math.max(0, L.stops[l.from].s - 60)); }, line);
const rode = await waitFor(() => window.__game.busState().trip?.phase === 'ride', 120000);
await shot('02-trip-bus');
const off = await waitFor(() => !window.__game.busState().trip, 480000);   // the software renderer runs at 2–5 FPS here; the simulation step is capped per frame, so a ride can take minutes of real time
const arrived = await waitFor(() => { const s = window.__game.state(); return s.status === 'idle' && s.inside?.id === 'shrine'; }, 240000);
await G(() => window.__game.setTimeScale(1));
const s3 = await S();
log('S3', 'วางแผนเดินทาง: เลือก “ศาลหลักเมือง” จากแผนที่ → ระบบเสนอ เดิน vs รถเมล์ → เลือกรถเมล์ → เดินไปป้าย นั่งรถ ลง แล้วเดินต่อจนเข้าศาลเอง',
  !!opts?.plans?.length && bi >= 0 && waiting && rode && off && arrived, { opts, rows: rows.map(r => r.slice(0, 80)), waiting, rode, off, arrived, inside: s3.inside });

// S4 market shoppers: NPC customers walk in and stop at stalls
const mk = await G(() => window.__game.region.destinations.find(d => d.id === 'market').approach);
await G(() => window.__game.setHours(9));   // S1–S3 advance the clock; market hours are 05:00–18:00
const placedMk = await placeAt(mk[0], mk[1]);
const mkLoaded = await waitFor(() => window.__game.interiors.loaded.has('market'), 60000);
await G(() => window.__game.setTimeScale(3));
// sample once per second for up to 200 s (clock ×3), stop early once a shopper has gone in and come back out: record how many customers were seen inside the market footprint, and how many went in then came back out
await G(() => { window.__mk = { seenIn: new Set(), out: new Set(), maxIn: 0 }; });
for (let t = 0; t < 200; t++) {
  if (t > 20 && await G(() => window.__mk.out.size > 0)) break;
  if (t % 30 === 29) await G(() => window.__game.setHours(9));   // keep the market open (the ×3 clock would pass 18:00 on slow renderers)
  await page.waitForTimeout(1000);
  await G(() => { const g = window.__game, m = window.__mk; const fp = g.interiors.data('market')?.footprint; if (!fp) return; const pip = (x, z, r) => { let ins = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; } return ins; };
    let n = 0; for (const c of g.npcs.list) { if (c.kind !== 'customer') continue; const id = c.id; if (pip(c.x, c.z, fp)) { m.seenIn.add(id); n++; } else if (m.seenIn.has(id)) m.out.add(id); } const alive = new Set(g.npcs.list.map(c => c.id)); for (const id of m.seenIn) if (!alive.has(id)) m.out.add(id); m.maxIn = Math.max(m.maxIn, n); });
}
await G(() => window.__game.setTimeScale(1));
const shoppers = await G(([placedMk_, mkLoaded_]) => { const g = window.__game, m = window.__mk; return { hours: +g.state().hours?.toFixed?.(2) || undefined, clock: g.state().clock, placed: !!placedMk_, marketLoaded: mkLoaded_, spawned: g.npcState().stats.marketShoppers, seenInside: m.seenIn.size, maxInsideAtOnce: m.maxIn, walkedBackOut: m.out.size, vendors: g.npcs.list.filter(n => n.kind === 'staff' && n.interior === 'market').length }; }, [placedMk, mkLoaded]);
await shot('03-market-shoppers');
log('S4', 'ลูกค้า NPC เดินเข้าตลาดแวะแผงค้าแล้วเดินออก (ช่วง 05:00–18:00)', shoppers.spawned > 0 && shoppers.seenInside > 0 && shoppers.walkedBackOut > 0, shoppers);
log('Z5', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase5.json`, JSON.stringify({ mode, results, errors }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
