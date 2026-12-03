// cost of one graphics option at a fixed view: frame time / draw calls / triangles with the option off and on
// node tests/gfxcost.mjs <baseUrl> <preset> <view> <option> <offValue> <onValue> [device]
import { chromium, devices } from 'playwright-core';
const [base, preset, view, opt, offV, onV, device = 'desktop'] = process.argv.slice(2);
const V = { trees: [-1110, 585, -1098, 2.2, 594, -1125, 5, 566, 9], shophouse: [-27, -126, -30, 2.2, -120, -12, 6.5, -134, 15], street: [10, -110, 30, 5.5, -92, 4, 2.2, -118, 10] };
const parse = v => v === 'true' ? true : v === 'false' ? false : isNaN(+v) ? v : +v;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
const ctx = await b.newContext(device === 'mobile' ? devices['Pixel 7'] : { viewport: { width: 1280, height: 720 } });
const p = await ctx.newPage();
await p.goto(`${base}?fresh=1&weather=clear&gfx=${preset}`); await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 180000 });
await p.waitForFunction(() => !window.__game.gfx().pbrPending, null, { timeout: 180000 });
const a = V[view];
await p.evaluate(async a => { const g = window.__game; await g.warp(a[0], a[1]); g.setHours(a[8]); g.setCam(a.slice(2, 8)); }, a);
const out = [];
for (const v of [offV, onV]) {
  await p.evaluate(([k, v]) => window.__game.setGfx(k, v), [opt, parse(v)]); await p.waitForTimeout(6000);
  const ft = await p.evaluate(() => new Promise(res => { const t = []; let last = performance.now(); const end = last + 4000; const f = now => { t.push(now - last); last = now; if (now < end || t.length < 4) requestAnimationFrame(f); else res(t); }; requestAnimationFrame(f); }));
  ft.sort((x, y) => x - y); const st = await p.evaluate(() => window.__game.renderStats());
  await p.screenshot({ path: `docs/gfx/g4-${view}-${opt}-${v}-${device}.jpg`, type: 'jpeg', quality: 80, timeout: 240000 });
  out.push({ view, opt, value: v, preset, device, medianMs: +ft[ft.length >> 1].toFixed(1), calls: st.calls, triangles: st.triangles, heapMB: st.heapMB });
}
console.log(JSON.stringify(out)); await b.close();
