// quick look: node tests/gfxshot.mjs <baseUrl> <preset> <views,comma> <outPrefix> [w=960] [h=540]
import { chromium } from 'playwright-core';
const [base, preset, views, out, w = 960, h = 540] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: +w, height: +h } });
p.on('pageerror', e => console.log('ERR', e.message)); p.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') { const t = m.text(); if (!t.includes('GL Driver')) console.log('CONSOLE', t.slice(0, 200)); } });
await p.goto(`${base}?fresh=1&weather=clear&gfx=${preset}`);
await p.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 180000 });
await p.waitForFunction(() => !window.__game.gfx().pbrPending, null, { timeout: 180000 });
const V = { street: [10, -110, 30, 5.5, -92, 4, 2.2, -118, 10], sukhumvit: [-22, -175, 18, 4.5, -150, -40, 6, -215, 16], river: [-189, 599, -160, 6, 575, -240, 1, 620, 17.8], night: [10, -110, 30, 5.5, -92, 4, 2.2, -118, 21], dusk: [10, -110, 30, 5.5, -92, 4, 2.2, -118, 18.3],
  shophouse: [-27, -126, -30, 2.2, -120, -12, 6.5, -134, 15], trees: [-1110, 585, -1098, 2.2, 594, -1125, 5, 566, 9], palm: [-1105, 560, -1100, 3, 562, -1113, 7, 549, 9] };
for (const n of views.split(',')) { const a = V[n];
  await p.evaluate(async a => { const g = window.__game; await g.warp(a[0], a[1]); g.setHours(a[8]); g.setCam(a.slice(2, 8)); document.querySelectorAll('.toast').forEach(t => t.remove()); }, a);
  await p.waitForTimeout(n === 'night' || n === 'dusk' ? 20000 : 7000);
  await p.screenshot({ path: `${out}-${n}.jpg`, type: 'jpeg', quality: 78, timeout: 180000 }); console.log(`${out}-${n}.jpg`); }
await b.close();
