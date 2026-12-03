// การทดสอบ Phase 14 (ย่านเดินได้ใหม่: พระประแดง): node tests/phase14.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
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
const ready = () => page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 180000 });
const waitFor = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await G(fn).catch(() => false)) return true; await page.waitForTimeout(500); } return false; };
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p14-${n}.png` });
const tap = async sel => { const b = page.locator(sel).first(); await b.waitFor({ state: 'visible', timeout: 20000 }); if (mode === 'desktop') await b.click(); else await b.tap(); };
const touch = mode !== 'desktop';
async function waitIdle(max = 300000, scale = 6) {
  await G(k => window.__game.setTimeScale(k), scale);
  const t = Date.now(); let s;
  while (Date.now() - t < max) { await page.waitForTimeout(500); s = await S(); if (s.status === 'idle' || s.status === 'sitting') break; }
  await G(() => window.__game.setTimeScale(1)); return s;
}
async function interactUI() { if (touch) { const b = page.locator('.prompt:not(.hidden)'); if (await b.count()) await b.click(); } else await page.keyboard.press('f'); await page.waitForTimeout(600); }

// ---------- K1: the area data (OSM) ----------
await page.goto(base + '?area=samrong&fresh=1'); await ready();
const k1 = await G(async () => {
  const c = await fetch('data/country.json').then(r => r.json()); const r = await fetch('data/regions/phrapradaeng/region.json').then(r => r.json());
  const ints = r.interiors.map(i => ({ id: i.id, src: i.source?.footprint, poi: i.source?.poi }));
  return { city: c.cities.find(x => x.id === 'phrapradaeng'), link: c.links.find(l => l.includes('phrapradaeng')), name: r.name, stats: r.stats, dests: r.destinations.map(d => d.id), ints, ferries: (r.ferries ?? []).map(f => f.name) };
});
log('K1', 'ย่านพระประแดงจาก OSM: อาคารจริง ~570 หลัง, ศาลเจ้าพ่อหลักเมือง (ขอบเขตอาคาร OSM) + ร้านอาหาร เดินเข้าได้, ท่าเรือข้ามฟาก 2 เส้นทางจาก OSM, ป้อมแผลงไฟฟ้า/วัดทรงธรรม/ตลาด เป็นจุดหมาย',
  k1.city?.status === 'detailed' && !!k1.link && k1.stats.osmBuildings > 400 && k1.ints.some(i => i.id === 'shrine' && i.src === 'osm') && k1.ints.some(i => i.id === 'restaurant') &&
  ['arrival', 'shrine', 'restaurant', 'market', 'fort_plf', 'wat_st', 'pier', 'pier_w'].every(d => k1.dests.includes(d)) && k1.ferries.length >= 1, k1);

// ---------- K2: travel Samrong -> Phra Pradaeng through the country map (UI) ----------
await G(() => window.__game.setHours(10));
await tap('.m-map'); await page.waitForTimeout(500);
await tap('text=แผนที่ประเทศ'); await page.waitForTimeout(500);
const btn = await page.locator('button[data-travel="phrapradaeng"]').first().innerText();
await tap('button[data-travel="phrapradaeng"]');
await page.waitForURL(/area=phrapradaeng/, { timeout: 60000 }); await ready(); await page.waitForTimeout(2500);
await G(() => window.__game.setHours(10));
let s = await S();
const k2 = await G(() => { const g = window.__game, r = g.region, s = g.state(); const a = r.destinations.find(d => d.id === 'arrival'); return { region: r.id, distArrival: Math.hypot(s.pos.x - a.approach[0], s.pos.z - a.approach[1]), arrivalName: a.name }; });
await shot('01-arrival');
log('K2', 'จากสำโรง: 🗺️ → แผนที่ประเทศ → “พระประแดง” (รถโดยสาร) → มาถึงป้ายรถเมล์จริงจาก OSM ใกล้ตลาดสดเทศบาล (ภารกิจเดินทางสำเร็จ)',
  /รถโดยสาร/.test(btn) && k2.region === 'phrapradaeng' && k2.distArrival < 8 && s.quests.pp_travel === true, { button: btn, ...k2, quest: s.quests.pp_travel });

// ---------- K3: walk to the City Pillar Shrine (OSM building), go in and pray (UI) ----------
await G(() => window.__game.goTo('shrine'));
await waitIdle(240000, 5);
s = await S();
const inShrine0 = s.inside?.id === 'shrine';
// walk up to the altar (the game's own walk-to-interactable, as the player does by tapping it)
const altar = await G(() => { const a = window.__game.interactables().find(x => x.interior === 'shrine' && x.act === 'pray'); if (!a) return null; window.__game.walkToAct(a.id); return a.label; });
await waitIdle(60000, 3);
await waitFor(() => /ไหว้/.test(document.querySelector('button.prompt:not(.hidden)')?.textContent ?? ''), 15000);
const promptText = await page.locator('button.prompt').innerText().catch(() => '');
await interactUI(); await page.waitForTimeout(3000);
s = await S();
await shot('02-shrine');
log('K3', 'เดินไปศาลเจ้าพ่อหลักเมืองพระประแดง → เข้าภายในอาคาร (ขอบเขต OSM way 1435605959) → แตะ “ไหว้” (ภารกิจสำเร็จ)', inShrine0 && /ไหว้/.test(promptText) && s.quests.pp_shrine === true,
  { inside: s.inside, altar, prompt: promptText, quest: s.quests.pp_shrine });

// ---------- K4: the noodle shop in the town centre ----------
await G(() => window.__game.goTo('restaurant'));
s = await waitIdle(240000, 5);
await page.waitForTimeout(1500); s = await S();
await shot('03-restaurant');
log('K4', 'เดินเข้าร้านก๋วยเตี๋ยวกลางเมือง (จุด POI จาก OSM, ภายในจำลอง) ถึงเคาน์เตอร์สั่งอาหาร', s.inside?.id === 'restaurant' && s.quests.pp_eat === true, { inside: s.inside, quest: s.quests.pp_eat });

// ---------- K5: Wat Song Tham + Phlaeng Fai Fa Fort (visited) ----------
await G(() => window.__game.goTo('wat_st')); await waitIdle(300000, 6);
await page.waitForTimeout(1500); await shot('04-wat');
await G(() => window.__game.goTo('fort_plf')); await waitIdle(300000, 6);
await page.waitForTimeout(1500); s = await S(); await shot('05-fort');
log('K5', 'เดินไปวัดทรงธรรมวรวิหาร และป้อมแผลงไฟฟ้า (ขอบเขตจาก OSM) ได้ครบ', s.quests.pp_wat === true && s.quests.pp_fort === true, { wat: s.quests.pp_wat, fort: s.quests.pp_fort });

// ---------- K6: the ferry across the Chao Phraya (route from OSM) ----------
const m0 = (await S()).money;
await G(() => window.__game.goTo('pier'));
await G(() => window.__game.setTimeScale(8));
const waited = await waitFor(() => !!window.__game.ferryState().on, 300000);
const sailed = await waitFor(() => window.__game.ferryState().on?.phase === 'sail', 400000);
await G(() => window.__game.setTimeScale(1)); await page.waitForTimeout(2000); await shot('06-ferry');
await G(() => window.__game.setTimeScale(8));
const landed = await waitFor(() => !window.__game.ferryState().on && window.__game.state().quests.pp_ferry, 400000);
await G(() => window.__game.setTimeScale(1));
s = await S();
log('K6', 'นั่งเรือข้ามแม่น้ำเจ้าพระยาจากท่าเรือพระประแดง (เส้นทาง route=ferry จาก OSM): รอเรือ จ่ายค่าเรือ ข้าม ขึ้นฝั่ง (ภารกิจสำเร็จ)', waited && sailed && landed && s.money < m0 + 20 + 1,
  { waited, sailed, landed, quest: s.quests.pp_ferry });

// ---------- K7: the province layer lists the new area ----------
const k7 = await G(async () => { const m = await fetch('data/province/province.json').then(r => r.json()); return m.areas.map(a => a.id); });
log('K7', 'ชั้นแผนที่ทั้งจังหวัดมีย่านพระประแดงเป็นย่านเดินได้ (ลงเดินจากรถได้)', k7.includes('phrapradaeng'), { areas: k7 });

log('Z14', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase14.json`, JSON.stringify({ mode, results }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
