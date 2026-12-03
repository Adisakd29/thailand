// การทดสอบ Phase 7 (ย่านใหม่: บางปู + เดินทางข้ามย่าน): node tests/phase7.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
import { chromium, devices } from 'playwright-core';
import fs from 'node:fs';
const [base, mode, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxOpts = mode === 'mobile' ? devices['Pixel 7'] : mode === 'ipad' ? devices['iPad Pro 11 landscape'] : { viewport: { width: 1280, height: 800 } };
const ctx = await browser.newContext(ctxOpts);
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const results = []; const T0 = Date.now();
const log = (id, name, ok, detail = {}) => { results.push({ ...detail, id, name, ok, t: ((Date.now() - T0) / 1000).toFixed(0) }); console.log((ok ? 'PASS' : 'FAIL') + ` [${id}] ${name} ` + JSON.stringify(detail).slice(0, 700)); };
const G = (fn, arg) => page.evaluate(fn, arg);
const ready = () => page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
const waitFor = async (fn, ms, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await G(fn, arg)) return true; await page.waitForTimeout(500); } return false; };
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p7-${n}.png` });
const tap = async sel => { const el = page.locator(sel).first(); await el.waitFor({ state: 'visible', timeout: 15000 }); if (mode === 'desktop') await el.click(); else await el.tap(); };

// ---------- A1: Bang Pu loads ----------
await page.goto(base + '?area=bangpu&fresh=1'); await ready();
await G(() => window.__game.setHours(10)); await page.waitForTimeout(3000);
const a1 = await G(() => { const g = window.__game, r = g.region;
  return { region: r.id, regionName: r.name, bbox: r.bbox, chunks: r.chunks.length, dests: r.destinations.map(d => [d.id, d.kind]), start: r.start.dest, buses: (r.buses ?? []).map(b => [b.ref, b.stops.length]),
    attribution: document.body.innerText.includes('OpenStreetMap'), here: g.state().pos, osmBuildings: r.stats.osmBuildings, generated: r.stats.generatedBuildings }; });
log('A1', 'ย่านบางปูโหลดได้: ข้อมูล OSM ของย่าน (bbox, ถนน, อาคาร), จุดหมาย, เริ่มที่ป้ายรถเมล์ใกล้วิทยาลัย และแสดงเครดิต OSM',
  a1.region === 'bangpu' && a1.chunks > 50 && a1.start === 'arrival' && a1.dests.some(d => d[0] === 'college') && a1.attribution && a1.osmBuildings > 100, a1);
await shot('01-arrival');

// ---------- A2: walk to the college, enter the classroom building, sit in a classroom on floor 3 ----------
await G(() => { window.__game.setTimeScale(6); window.__game.goTo('college'); });
await waitFor(() => window.__game.state().inside?.id === 'school' && window.__game.state().status === 'idle', 240000);
await waitFor(() => window.__game.state().quests.college, 20000);
const inSchool = await G(() => ({ inside: window.__game.state().inside, quest: window.__game.state().quests.college }));
const chair = await G(() => { const a = window.__game.interactables().filter(a => a.interior === 'school' && a.act === 'sit' && a.level === 2); return a[0]?.id ?? null; });
if (chair) await G(id => window.__game.walkToAct(id), chair);
await waitFor(() => window.__game.state().status === 'sitting', 240000);
const a2 = await G(() => { const g = window.__game; const s = g.state(); const sum = g.region.interiors.find(i => i.id === 'school');
  return { status: s.status, inside: s.inside, classroomQuest: s.quests.classroom, accuracy: sum?.accuracy, footprint: sum?.source?.footprint, note: sum?.source?.footprint_note }; });
await G(() => window.__game.setTimeScale(1));
log('A2', 'เดินจากป้ายรถเมล์เข้าอาคารเรียน (อาคารจำลอง) ขึ้นชั้น 3 แล้วนั่งที่เก้าอี้ห้องเรียน — ภารกิจ “วิทยาลัย” และ “ห้องเรียนชั้น 3” สำเร็จ',
  inSchool.inside?.id === 'school' && inSchool.quest === true && a2.status === 'sitting' && a2.inside?.level === 2 && a2.classroomQuest === true && a2.footprint === 'generated', { inSchool, chair, ...a2 });
await G(() => window.__game.setCamMode('third')); await page.waitForTimeout(2500);
await shot('02-classroom');

// ---------- A3: bus line in Bang Pu ----------
await G(() => { window.__game.setInput(0, 1); }); await page.waitForTimeout(600); await G(() => window.__game.setInput(0, 0));
const a3 = await G(() => { const b = window.__game.busState(); return { lines: window.__game.region.buses.map(l => ({ ref: l.ref, stops: l.stops.length, len: l.len })), runs: b.runs.length }; });
log('A3', 'รถเมล์สาย ต.1140 (เส้นทางจาก OSM relation, ป้ายจาก OSM highway=bus_stop) วิ่งในย่านบางปู', a3.lines.length >= 1 && a3.lines.every(l => l.stops >= 2) && a3.runs >= 1, a3);

// ---------- A4: travel Bang Pu -> Pak Nam -> Bang Pu through the country map UI ----------
await G(() => window.__game.save());
const before = await G(() => ({ money: window.__game.state().money, minutes: window.__game.sim.minutes }));
await tap('.m-map'); await page.waitForTimeout(500);
await tap('text=แผนที่ประเทศ'); await page.waitForTimeout(500);
const btnText = await page.locator('button[data-travel="paknam"]').first().innerText();
await tap('button[data-travel="paknam"]');
await page.waitForURL(/area=paknam/, { timeout: 60000 }); await ready(); await page.waitForTimeout(1500);
const inPN = await G(() => ({ id: window.__game.region.id, pos: window.__game.state().pos, money: window.__game.state().money, minutes: window.__game.sim.minutes, start: window.__game.region.start }));
await shot('03-paknam');
// walk a bit in Pak Nam, save, then travel back: Bang Pu should start at its arrival stop, Pak Nam position is kept for later
await G(() => { window.__game.setInput(0, 1); }); await page.waitForTimeout(1500); await G(() => window.__game.setInput(0, 0)); await page.waitForTimeout(500);
await G(() => window.__game.save());
const pnPos = await G(() => window.__game.state().pos);
await tap('.m-map'); await page.waitForTimeout(500); await tap('text=แผนที่ประเทศ'); await page.waitForTimeout(500);
await tap('button[data-travel="bangpu"]');
await page.waitForURL(/area=bangpu/, { timeout: 60000 }); await ready(); await page.waitForTimeout(1500);
const inBP = await G(() => ({ id: window.__game.region.id, pos: window.__game.state().pos, start: window.__game.region.start, quests: Object.entries(window.__game.state().quests).filter(([, v]) => v).map(([k]) => k) }));
const saved = await G(() => { const s = window.__game.readSave(); return { area: s.area, areas: Object.keys(s.areas ?? {}), pnPos: s.areas?.paknam?.pos }; });
const near = (p, q, d) => Math.hypot(p.x - q.x, p.z - q.z) < d;
log('A4', 'เดินทางข้ามย่านจากหน้าแผนที่ประเทศ: บางปู → ปากน้ำ → บางปู (หักค่าโดยสาร เดินเวลาในเกม มาถึงที่จุดเริ่มต้นของย่าน และจำตำแหน่งล่าสุดของแต่ละย่าน)',
  inPN.id === 'paknam' && inPN.money < before.money && inPN.minutes > before.minutes + 10 && near(inPN.pos, inPN.start, 6) &&
  inBP.id === 'bangpu' && near(inBP.pos, inBP.start, 6) && saved.area === 'bangpu' && saved.areas.includes('paknam') && near(saved.pnPos, pnPos, 1.5),
  { btnText, fare: before.money - inPN.money, minutes: Math.round(inPN.minutes - before.minutes), inPN: inPN.pos, inBP: inBP.pos, saved, keptQuests: inBP.quests });

// ---------- A5: honesty labels ----------
const a5 = await G(() => { const r = window.__game.region;
  const poi = r.destinations.filter(d => d.kind === 'poi'); const ints = r.interiors.map(i => i.id);
  return { pois: poi.map(d => [d.id, d.name, d.osm]), interiors: ints, schoolNote: r.interiors.find(i => i.id === 'school')?.source?.footprint_note, dests: r.destinations.length }; });
log('A5', 'ป้ายความถูกต้อง: สถานที่จาก OSM ที่ยังเข้าไม่ได้ติดป้าย “ภายนอก”, อาคารเรียนระบุว่าสร้างเติม (OSM ไม่มีรูปทรงอาคาร) และเป็นภายในจำลอง',
  a5.pois.length >= 3 && a5.pois.every(p => p[2]) && a5.interiors.length === 1 && /OSM ยังไม่มีรูปทรงอาคาร/.test(a5.schoolNote ?? ''), a5);

const a6 = await G(() => { const g = window.__game; const m = g.models(); let shelters = 0, treeIM = 0;
  g.scene?.traverse?.(o => { if (o.isMesh && o.geometry?.attributes?.position?.count > 300 && o.geometry === window.__shelterGeo) shelters++; });
  return { props: m.props, stops: g.region.buses.reduce((s, l) => s + l.stops.length, 0) }; });
log('A6', 'ของประกอบฉากจาก Blender โหลดได้: ต้นไม้ 3 แบบ เสาไฟฟ้า/ไฟถนน และศาลารอรถเมล์', ['tree_broad', 'tree_tall', 'tree_palm', 'pole', 'bus_shelter'].every(k => a6.props.includes(k)), a6);
await shot('04-props');
log('Z7', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase7.json`, JSON.stringify({ mode, results }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
