// วัดกราฟิก: ภาพจากมุมกล้องเดียวกัน + เวลาต่อเฟรม + draw calls + หน่วยความจำ (ใช้ทั้งก่อนและหลังปรับปรุง)
// node tests/gfxbench.mjs <baseUrl> <outDir> <tag> [presets=comma list] [device=desktop|mobile]
import { chromium, devices } from 'playwright-core';
import fs from 'node:fs';
const [base, outDir, tag, presetsArg = '', device = 'desktop'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
const ctx = await browser.newContext(device === 'mobile' ? devices['Pixel 7'] : { viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
// fixed viewpoints in Pak Nam (game metres): [name, stand x, z, camera x,y,z, target x,y,z, hour, weather]
const VIEWS = [
  ['street', 10, -110, 30, 5.5, -92, 4, 2.2, -118, 10, 'clear'],
  ['sukhumvit', -22, -175, 18, 4.5, -150, -40, 6, -215, 16, 'clear'],
  ['river', -189, 599, -160, 6, 575, -240, 1, 620, 17.8, 'clear'],
  ['night', 10, -110, 30, 5.5, -92, 4, 2.2, -118, 21, 'clear'],
  ['rain', 10, -110, 30, 5.5, -92, 4, 2.2, -118, 11, 'rain'],
];
const presets = presetsArg ? presetsArg.split(',') : [''];
const out = [];
for (const preset of presets) {
  const q = preset ? `&gfx=${preset}` : '';
  await page.goto(`${base}?fresh=1&weather=clear&time=fast${q}`); await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 180000 });
  await page.evaluate(() => { document.querySelectorAll('.toast').forEach(t => t.remove()); });
  // wait for the PBR texture sets (new build only)
  await page.waitForFunction(() => !window.__game.gfx || !window.__game.gfx().pbrPending, null, { timeout: 180000 });
  const gfxInfo = await page.evaluate(() => window.__game.gfx ? window.__game.gfx() : null);
  for (const [name, sx, sz, cx, cy, cz, tx, ty, tz, hour, wx] of VIEWS) {
    await page.evaluate(async a => { const g = window.__game; await g.warp(a.sx, a.sz); g.setHours(a.hour); g.setCam([a.cx, a.cy, a.cz, a.tx, a.ty, a.tz]); g.setWeather?.(a.wx); },
      { sx, sz, cx, cy, cz, tx, ty, tz, hour, wx });
    await page.waitForTimeout(wx === 'rain' ? 9000 : 4000);
    // frame times from requestAnimationFrame over 4 s (SwiftShader = CPU rendering: absolute values are NOT GPU numbers)
    const ft = await page.evaluate(() => new Promise(res => { const t = []; let last = performance.now(); const end = last + 4000; const f = now => { t.push(now - last); last = now; if (now < end) requestAnimationFrame(f); else res(t); }; requestAnimationFrame(f); }));
    ft.sort((a, b) => a - b);
    const st = await page.evaluate(() => window.__game.renderStats());
    const file = `${outDir}/${tag}${preset ? '-' + preset : ''}-${device}-${name}.png`;
    await page.screenshot({ path: file, timeout: 240000 });
    const rec = { tag, preset: preset || 'default', device, view: name, frames: ft.length, medianMs: +ft[ft.length >> 1].toFixed(1), p95Ms: +ft[Math.floor(ft.length * 0.95)].toFixed(1), ...st, gfx: gfxInfo && { preset: gfxInfo.preset, values: gfxInfo.values, pbrFormat: gfxInfo.pbrFormat, pbrMB: gfxInfo.pbrMB, wet: (await page.evaluate(() => window.__game.gfx().wet)) }, file };
    out.push(rec); console.log(JSON.stringify(rec));
  }
}
fs.writeFileSync(`${outDir}/${tag}-${device}.json`, JSON.stringify({ results: out, errors }, null, 1));
console.log('errors', errors.slice(0, 3));
await browser.close();
