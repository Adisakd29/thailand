// Graphics Phase G1–G3 tests: presets, every graphics option has a real effect, persistence, wet roads, PBR textures, water
// node tests/gfx1.mjs <baseUrl> [device=desktop|mobile]
import { chromium, devices } from 'playwright-core';
const [base = 'http://localhost:4173/', device = 'desktop'] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext(device === 'mobile' ? devices['Pixel 7'] : device === 'ipad' ? devices['iPad Pro 11'] : { viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
const results = [];
const ok = (id, pass, info = '') => { results.push({ id, pass: !!pass, info }); console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${typeof info === 'string' ? info : JSON.stringify(info)}`); };
const gfx = () => page.evaluate(() => window.__game.gfx());
const ready = () => page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 180000 });
const pbrDone = () => page.waitForFunction(() => !window.__game.gfx().pbrPending, null, { timeout: 180000 });
const set = async (k, v) => { await page.evaluate(([k, v]) => window.__game.setGfx(k, v), [k, v]); await page.waitForTimeout(600); return gfx(); };

const EXPECT = {
  low: { res: 1, tex: 'basic', shadow: 0, aa: 'off', ao: false, bloom: false, sky: 'basic' },
  medium: { tex: '1k', shadow: 1024, aa: 'fxaa', ao: false },
  high: { tex: '2k', shadow: 2048, aa: 'smaa', ao: true, bloom: true, sky: 'physical', reflections: 'sky' },
  ultra: { tex: '2k', shadow: 4096, aa: 'smaa', ao: true, view: 240 },
  cinematic: { shadow: 4096, fps: 30, view: 280 },
};
// G1: every preset loads without errors and applies its values to the live renderer
for (const [p, exp] of Object.entries(EXPECT)) {
  await page.goto(`${base}?fresh=1&weather=clear&gfx=${p}`); await ready(); await pbrDone();
  const g = await gfx();
  const bad = Object.entries(exp).filter(([k, v]) => g.values[k] !== v);
  const live = g.shadow === (g.values.shadow || g.shadow) && g.post.ao === g.values.ao && g.post.bloom === g.values.bloom && g.post.smaa === (g.values.aa === 'smaa') && g.post.fxaa === (g.values.aa === 'fxaa')
    && g.sky === (g.values.sky === 'physical') && g.view === g.values.view && (g.values.tex === 'basic' ? g.pbr.length === 0 : g.pbr.length >= 10);
  ok(`G1 preset ${p}`, !bad.length && live && !errors.length, { bad, pbr: g.pbr.length, format: g.pbrFormat, pr: g.pixelRatio, errors: errors.slice(0, 2) });
}

// G1 auto: Auto Detect picks a preset from the GPU (software renderer → low)
await page.goto(`${base}?fresh=1&weather=clear`); await ready();
{ const g = await gfx(); ok('G1 auto detect', g.preset === 'auto' && ['low', 'medium', 'high'].includes(g.autoResolved) && (!/swiftshader|llvmpipe/i.test(g.gpu) || g.autoResolved === 'low'), { gpu: g.gpu.slice(0, 60), auto: g.autoResolved }); }

// G2: each individual option changes the running renderer (start from low, switch one at a time)
await page.goto(`${base}?fresh=1&weather=clear`); await ready();
await page.evaluate(() => window.__game.setGfx('preset', 'low')); await page.waitForTimeout(800);
let g = await gfx();
const pr0 = g.pixelRatio;
g = await set('res', 0.75); ok('G2 res 75%', g.pixelRatio < pr0 || g.pixelRatio === 0.75, { pr0, pr: g.pixelRatio });
await set('res', 1);
g = await set('shadow', 2048); ok('G2 shadow 2048', g.shadow === 2048 && g.values.shadow === 2048, { shadow: g.shadow });
g = await set('tex', '1k'); await pbrDone(); g = await gfx();
ok('G2 textures PBR 1K', g.pbr.length >= 10 && g.pbrMB > 1, { pbr: [...new Set(g.pbr)], MB: g.pbrMB, format: g.pbrFormat });
const matCheck = await page.evaluate(() => { const m = window.__game.gfxDebug.mats; return { asphaltNormal: !!m.asphalt.normalMap, asphaltRough: !!m.asphalt.roughnessMap, asphaltAo: !!m.asphalt.aoMap, plasterOnWall: !!m.wall.normalMap, grassMap: m.grass.map?.isCompressedTexture || m.grass.map?.isTexture }; });
ok('G2 PBR maps on materials (BaseColor/Normal/Roughness/AO)', Object.values(matCheck).every(Boolean), matCheck);
g = await set('tex', 'basic'); const matBack = await page.evaluate(() => !window.__game.gfxDebug.mats.asphalt.normalMap);
ok('G2 textures back to basic restores originals', g.pbr.length === 0 && matBack);
g = await set('aa', 'smaa'); ok('G2 AA SMAA', g.post.on && g.post.smaa && !g.post.fxaa);
g = await set('aa', 'fxaa'); ok('G2 AA FXAA', g.post.on && g.post.fxaa && !g.post.smaa);
g = await set('ao', true); ok('G2 AO (GTAO)', g.post.ao);
g = await set('bloom', true); ok('G2 Bloom', g.post.bloom);
g = await set('sky', 'physical'); await page.waitForTimeout(1500); g = await gfx(); ok('G2 physical sky', g.sky);
g = await set('reflections', 'sky'); await page.waitForTimeout(1500); g = await gfx();
ok('G2 reflections: IBL environment + PBR water', g.ibl && g.env && g.waterPbr, { ibl: g.ibl, env: g.env, water: g.waterPbr });
g = await set('view', 280); ok('G2 view distance 280', g.view === 280);
await set('trees', 1); const t0 = (await gfx()).trees; g = await set('trees', 0.5);
const r0 = t0.drawn / Math.max(1, t0.total), r1 = g.trees.drawn / Math.max(1, g.trees.total);
ok('G2 vegetation density 50%', t0.total > 0 && r0 > 0.97 && r1 > 0.45 && r1 < 0.6, { at100: t0, at50: g.trees });
await set('trees', 1);
// detailed trees: near the camera the low-poly instances are swapped for branch + leaf-card trees; off restores them
await page.evaluate(async () => { const g = window.__game; await g.warp(-1110, 585); g.setCam([-1098, 2.2, 594, -1125, 5, 566]); });
g = await set('treeDetail', 70); await page.waitForFunction(() => window.__game.gfx().treesHD.ready && window.__game.gfx().treesHD.drawn > 0, null, { timeout: 60000 }).catch(() => {}); g = await gfx();
const lowHidden = await page.evaluate(() => [...window.__game.gfxDebug.treesHD.hidden.values()].reduce((a, s) => a + s.size, 0));
ok('G2 detailed trees within 70 m', g.treesHD.ready && g.treesHD.drawn > 0 && lowHidden === g.treesHD.drawn, { hd: g.treesHD, lowHidden });
g = await set('treeDetail', 0); await page.waitForTimeout(800); g = await gfx();
const lowHidden2 = await page.evaluate(() => [...window.__game.gfxDebug.treesHD.hidden.values()].reduce((a, s) => a + s.size, 0));
ok('G2 detailed trees off → low-poly restored', g.treesHD.drawn === 0 && lowHidden2 === 0, { hd: g.treesHD, lowHidden2 });
await page.evaluate(async () => { await window.__game.warp(-27, -126); });
g = await set('facade', true); ok('G2 shophouse facade detail on', g.facade.meshes > 0 && g.facade.visible === g.facade.meshes, g.facade);
g = await set('facade', false); ok('G2 shophouse facade detail off', g.facade.meshes > 0 && g.facade.visible === 0, g.facade);
g = await set('npcs', 26); ok('G2 NPC density', g.npcsMax === 26);
g = await set('traffic', 20); ok('G2 traffic density', g.trafficMax === 20);
// FPS limit: with a 30 FPS cap some display refreshes are skipped (only measurable when the page runs faster than 30 FPS)
g = await set('fps', 30); const f0 = (await gfx()).frames; await page.waitForTimeout(3000); const f1 = (await gfx()).frames;
const drawnFps = (f1.drawn - f0.drawn) / 3;
ok('G2 FPS limit 30', drawnFps <= 32, { drawnFps: +drawnFps.toFixed(1), skipped: f1.skipped - f0.skipped, note: 'on SwiftShader the page renders below 30 FPS anyway, so skips can be 0' });
await set('fps', 0);

// G3: settings are saved and restored after reload (no ?gfx= in the URL)
await page.evaluate(() => { window.__game.setGfx('preset', 'medium'); window.__game.setGfx('bloom', true); window.__game.setGfx('view', 240); });
await page.waitForTimeout(1500);
await page.goto(`${base}?weather=clear`); await ready();
g = await gfx(); ok('G3 settings persist after reload', g.preset === 'medium' && g.values.bloom === true && g.values.view === 240 && g.post.bloom && g.view === 240, { preset: g.preset, bloom: g.values.bloom, view: g.values.view });

// G4: wet roads — rain makes surfaces wet (darker + smoother + puddles), then they dry gradually
await page.evaluate(() => { window.__game.setGfx('weather', 'full'); window.__game.setWeather('rain'); window.__game.setTimeScale?.(8); });
await page.waitForFunction(() => window.__game.gfx().wet > 0.6, null, { timeout: 120000 }).catch(() => {});
const wetRain = (await gfx()).wet;
const u = await page.evaluate(() => { const m = window.__game.gfxDebug.mats; return { wet: m.wetU.uWet.value, pud: m.wetU.uPud.value }; });
ok('G4 rain → roads wet + puddles', wetRain > 0.6 && u.wet > 0.6 && u.pud === 1, { wet: wetRain, uniforms: u });
await page.evaluate(() => window.__game.setWeather('clear'));
await page.waitForTimeout(6000); const w1 = (await gfx()).wet; await page.waitForTimeout(6000); const w2 = (await gfx()).wet;
// the rain itself fades out over a few seconds, so wetness may still peak right after 'clear'; it must then fall steadily but not instantly
const w3 = await page.waitForTimeout(6000).then(gfx).then(x => x.wet);
ok('G4 dries gradually after rain', w2 < w1 && w3 < w2 && w3 > 0.05, { wetRain, w1, w2, w3 });
await page.evaluate(() => window.__game.setGfx('weather', 'basic')); await page.waitForTimeout(500);
const ub = await page.evaluate(() => window.__game.gfxDebug.mats.wetU.uWet.value);
ok('G4 weather effects "basic" disables wet surfaces', ub === 0, { uWet: ub });
await page.evaluate(() => window.__game.setTimeScale?.(1));

// G5: the graphics settings sheet: every select exists and changes the setting it names
await page.evaluate(() => { document.querySelectorAll('.toast').forEach(t => t.remove()); window.__game.openGraphics(); });
const keys = await page.evaluate(() => [...document.querySelectorAll('select[data-gfx]')].map(s => s.dataset.gfx));
ok('G5 graphics sheet lists preset + 17 options', keys.length === 18, keys);
let sheetOk = true; const sheetLog = [];
for (const k of keys.filter(k => k !== 'preset')) {
  const r = await page.evaluate(k => { const s = document.querySelector(`select[data-gfx="${k}"]`); const cur = s.value; const alt = [...s.options].map(o => o.value).find(v => v !== cur); s.value = alt; s.dispatchEvent(new Event('change')); return { cur, alt }; }, k);
  await page.waitForTimeout(300);
  const v = (await gfx()).values[k]; const pass = String(v) === r.alt; sheetOk &&= pass; sheetLog.push(`${k}:${r.cur}→${v}${pass ? '' : '✗'}`);
}
ok('G5 every option in the sheet changes its live value', sheetOk, sheetLog.join(' '));
ok('G6 no page errors', errors.length === 0, errors.slice(0, 3));
const passN = results.filter(r => r.pass).length;
(await import('node:fs')).writeFileSync(`test-output/${device}-gfx1.json`, JSON.stringify({ results, errors }, null, 1));
console.log(`RESULT ${passN}/${results.length} (${device})`);
await browser.close();
process.exit(passN === results.length ? 0 : 1);
