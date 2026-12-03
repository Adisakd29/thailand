// การทดสอบ Phase 12 (ชั้นแผนที่ทั้งจังหวัดสมุทรปราการ): node tests/phase12.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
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
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p12-${n}.png` });
const tap = async sel => { const b = page.locator(sel).first(); await b.waitFor({ state: 'visible', timeout: 20000 }); if (mode === 'desktop') await b.click(); else await b.tap(); };
const touch = mode !== 'desktop';

// ---------- V1: province data from OSM ----------
await page.goto(base + '?fresh=1'); await ready();
const v1 = await G(async () => {
  const m = await fetch('data/province/province.json').then(r => r.json()); const g = await fetch('data/province/graph.json').then(r => r.json());
  const main = g.main.reduce((a, b) => a + b, 0);
  return { name: m.name, osm: m.osm, districts: m.districts.map(d => d.name), stats: m.stats, mainShare: main / g.nodes.length, areas: m.areas.map(a => a.id), attribution: m.attribution, notes: m.notes };
});
log('V1', 'ข้อมูลทั้งจังหวัดจาก OSM: ขอบเขตจังหวัด (relation 1908815) + 6 อำเภอ, อาคารกว่าแสนหลัง, โครงข่ายถนนที่เชื่อมกัน ≥ 90 % ของจุดเชื่อม, ย่านเดินได้ ≥ 3 ย่าน, เครดิต ODbL',
  v1.osm === 'relation/1908815' && v1.districts.length === 6 && v1.stats.buildings > 100000 && v1.mainShare > 0.9 && v1.areas.length >= 3 && /OpenStreetMap/.test(v1.attribution), v1);

// ---------- V2: from the Pak Nam area -> the province layer (map sheet button) at the same real place ----------
await G(() => window.__game.setHours(10));
const here = await G(() => { const g = window.__game, r = g.region, p = g.state().pos; return { lat: r.origin.lat - p.z / r.metresPerDeg.lat, lon: r.origin.lon + p.x / r.metresPerDeg.lon }; });
await tap('.m-map'); await page.waitForTimeout(500);
await tap('.pv-btn');
await page.waitForURL(/area=province/, { timeout: 60000, waitUntil: 'commit' }); await ready(); await page.waitForTimeout(3000);
await G(() => window.__game.setHours(10));
let s = await S();
const distM = Math.hypot((s.lat - here.lat) * 110600, (s.lon - here.lon) * 108200);
await shot('01-province-start');
log('V2', 'จากย่านปากน้ำ กด “ขับรถทั่วจังหวัด” → เข้าชั้นแผนที่ทั้งจังหวัดที่ตำแหน่งจริงเดียวกัน (บนถนนที่ใกล้ที่สุด) อำเภอเมืองสมุทรปราการ โหลดไทล์อาคาร/ถนนรอบตัว',
  s.district === 'อำเภอเมืองสมุทรปราการ' && distM < 250 && s.built >= 4 && s.tris > 10000 && s.failed === 0, { district: s.district, road: s.road, distFromAreaPosM: Math.round(distM), tiles: s.built, tris: s.tris });

// ---------- V3: manual driving along the real road ----------
const o0 = s.odo;
// hold the throttle until the car has covered 30 m (max 25 s — simulated time runs slower at the test machine's low frame rate)
const holdUntil = async () => { const t = Date.now(); while (Date.now() - t < 25000) { await page.waitForTimeout(500); if ((await S()).odo - o0 > 30) break; } };
if (touch) { const b = page.locator('.pgas'); const bb = await b.boundingBox(); await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down(); await page.waitForTimeout(7000); await holdUntil(); await page.mouse.up(); }
else { await page.keyboard.down('w'); await page.waitForTimeout(7000); await holdUntil(); await page.keyboard.up('w'); }
s = await S();
const kmh = s.kmh;
await shot('02-driving');
log('V3', 'ขับเอง (กดเร่งค้างไว้ — คีย์ W / ปุ่ม ▲ บนจอสัมผัส): รถออกตัววิ่งไปตามเส้นถนนจาก OSM แสดงความเร็ว/ชื่อถนน/อำเภอ',
  s.odo - o0 > 30 && kmh > 15 && !!s.road, { moved: Math.round(s.odo - o0), kmh: Math.round(kmh), road: s.road, district: s.district });

// ---------- V4: search on the map and auto-drive to Wat Bang Phli Yai Nai ----------
await tap('[data-a=search]'); await page.waitForTimeout(500);
await page.locator('.pmap input').fill('วัดบางพลีใหญ่ใน');
await page.waitForTimeout(500);
const rows = await page.locator('.pmap-list .row').allInnerTexts();
await tap('.pmap-list .row[data-i]');
await page.waitForTimeout(800);
await shot('03-map-search');
const info = await page.locator('.pmap-info').innerText();
await tap('.pmap-go');
await page.waitForTimeout(1000);
s = await S();
const route0 = s.route;
log('V4', 'ค้นหาสถานที่ในแผนที่ (ชื่อจาก OSM) → เลือก → แสดงพิกัดจริง + ลิงก์ Google Maps → “ขับไปที่นี่” คำนวณเส้นทางตามถนน', rows.length > 0 && /วัดบางพลีใหญ่ใน/.test(rows[0]) && /Google Maps/.test(info) && /13\.\d+, 100\.\d+/.test(info) && route0 && route0.remaining > 8000,
  { firstResult: rows[0], route: route0 });

// ---------- V5: the car drives itself there through the province (tiles stream in along the way) ----------
await G(() => window.__game.setTimeScale(60));
const t0 = Date.now(); const seen = new Set(); let lastBuilt = 0;
while (Date.now() - t0 < 900000) { const st = await S().catch(() => null); if (st) { seen.add(st.district); lastBuilt = st.built; if (st.arrived) break; } await page.waitForTimeout(1500); }
await G(() => window.__game.setTimeScale(1)); await page.waitForTimeout(1500);
s = await S();
const dest = await G(() => { const p = window.__game.meta.pois.find(p => p.name === 'วัดบางพลีใหญ่ใน'); return p; });
const dd = Math.hypot(s.x - dest.x, s.z - dest.z);
await shot('04-arrived-bangphli');
log('V5', 'ขับอัตโนมัติจากปากน้ำถึงวัดบางพลีใหญ่ใน (อำเภอบางพลี) ตามเส้นทางถนนจริง ผ่านหลายอำเภอ โหลดไทล์ระหว่างทางโดยไม่มีไทล์โหลดพลาด',
  s.arrived && dd < 400 && s.district === 'อำเภอบางพลี' && s.failed === 0 && lastBuilt > 20 && s.toasts.some(t => /ถึง วัดบางพลีใหญ่ใน/.test(t)),
  { arrived: s.arrived, distToTempleM: Math.round(dd), district: s.district, districtsPassed: [...seen], tilesBuilt: lastBuilt, odoKm: +(s.odo / 1000).toFixed(1), failed: s.failed });

// ---------- V6: map tap + scale bar ----------
await tap('[data-a=map]'); await page.waitForTimeout(800);
const vp = page.viewportSize(); await (touch ? page.touchscreen.tap(vp.width / 2 + 40, vp.height / 2 + 30) : page.mouse.click(vp.width / 2 + 40, vp.height / 2 + 30));
await page.waitForTimeout(600);
const info2 = await page.locator('.pmap-info').innerText().catch(() => '');
const scale = await page.locator('.pmap-scale').innerText();
await shot('05-map');
log('V6', 'แผนที่ทั้งจังหวัด: แตะจุดบนแผนที่ได้ข้อมูลตำแหน่ง/ระยะเส้นตรง/ปุ่มขับไป และมีแถบมาตราส่วน', /ขับไปที่นี่/.test(info2) && /(ม\.|กม\.)/.test(scale), { info: info2.replace(/\n/g, ' | '), scale });
await tap('.pmap-close');

// ---------- V7: go walking in a detailed area (Samrong) from the province layer ----------
await tap('[data-a=back]'); await page.waitForTimeout(400);
await tap('.psheet [data-g=samrong]');
await page.waitForURL(/area=samrong/, { timeout: 60000, waitUntil: 'commit' }); await ready(); await page.waitForTimeout(2500);
const v7 = await G(() => { const g = window.__game; const s = g.state(); return { region: g.region.id, pos: s.pos, start: g.region.start, y: s.groundY, status: s.status }; });
await shot('06-samrong-walk');
log('V7', 'จากชั้นจังหวัด เลือก “ย่านสำโรง” → โหลดย่านเดินได้ (ยืนบนทางเดินที่ใกล้กลางย่าน)', v7.region === 'samrong' && v7.status === 'idle' && v7.y < 1, v7);

log('Z12', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase12.json`, JSON.stringify({ mode, results }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
