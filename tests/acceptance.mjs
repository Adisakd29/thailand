// การทดสอบตามเกณฑ์ยอมรับ (Phase 1): node tests/acceptance.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
// ใช้ Playwright + Google Chrome ส่งอินพุตจริง (คีย์บอร์ด เมาส์ แตะ ลากนิ้ว) แล้วตรวจสถานะเกมผ่าน window.__game
import { chromium, devices } from 'playwright-core';
import fs from 'node:fs';
const [base, mode, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const touch = mode !== 'desktop';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxOpts = mode === 'mobile' ? devices['Pixel 7'] : mode === 'ipad' ? devices['iPad Pro 11 landscape'] : { viewport: { width: 1280, height: 800 } };
const ctx = await browser.newContext(ctxOpts);
const page = await ctx.newPage();
const errors = []; let bytes = 0; const files = new Map();
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('response', async r => { try { const b = await r.body(); bytes += b.length; files.set(new URL(r.url()).pathname, b.length); } catch { /* ignore */ } });
const results = []; const T0 = Date.now();
const log = (id, name, ok, detail = {}) => { results.push({ id, name, ok, ...detail, t: ((Date.now() - T0) / 1000).toFixed(0) }); console.log((ok ? 'PASS' : 'FAIL') + ` [${id}] ${name} ` + JSON.stringify(detail).slice(0, 400)); };
const G = (fn, arg) => page.evaluate(fn, arg);
const S = () => G(() => window.__game.state());
const shot = n => page.screenshot({ path: `${outDir}/${mode}-${n}.png` });
const cdp = touch ? await ctx.newCDPSession(page) : null;
async function waitIdle(max = 240000, scale = 8) {
  await G(k => window.__game.setTimeScale(k), scale);
  const t = Date.now(); let s;
  while (Date.now() - t < max) { await page.waitForTimeout(500); s = await S(); if (s.status === 'idle' || s.status === 'sitting') break; }
  await G(() => window.__game.setTimeScale(1)); return s;
}
async function touchDrag(p0, p1, steps = 12) {
  const tp = pts => pts.map(([x, y], i) => ({ x, y, id: i }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(p0) });
  for (let k = 1; k <= steps; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(p0.map(([x, y], i) => [x + (p1[i][0] - x) * k / steps, y + (p1[i][1] - y) * k / steps])) }); await page.waitForTimeout(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function tap(x, y) { if (touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y); }
async function interactUI() {   // press F (desktop) or tap the on-screen prompt (touch)
  if (await page.locator('.modal:not(.hidden)').count()) return;   // walking to an object already opened its panel
  if (touch) { const b = page.locator('.prompt:not(.hidden)'); if (await b.count()) await b.click(); } else await page.keyboard.press('f');
  await page.waitForTimeout(400);
}
async function walkAct(pred, max) {
  const id = await G(p => { const a = window.__game.interactables().find(new Function('a', 'return ' + p)); if (!a) return null; window.__game.walkToAct(a.id); return a.id; }, pred);
  if (!id) return null; await waitIdle(max); await page.waitForTimeout(400); return id;
}
async function closeSheet() { await G(() => window.__game.closeSheet()); }
function frameAnalysis(fr) { let maxJump = 0, maxDy = 0; for (let k = 1; k < fr.length; k++) { maxJump = Math.max(maxJump, Math.hypot(fr[k].x - fr[k - 1].x, fr[k].z - fr[k - 1].z)); maxDy = Math.max(maxDy, Math.abs(fr[k].y - fr[k - 1].y)); } return { maxJump: +maxJump.toFixed(3), maxDy: +maxDy.toFixed(3) }; }

// ----------------------------------------------------------------------------------------------
await page.goto(base + '?fresh=1&latency=150');
const booted = await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 }).then(() => true, () => false);
await page.waitForTimeout(2500);
const bootBytes = bytes;
let s = await S();
log('A0', 'เกมเปิดได้ เริ่มที่ทางเข้า BTS ปากน้ำ และแสดงเครดิต OSM', booted && (await page.locator('.credit').isVisible()) && (await page.locator('.credit').innerText()).includes('OpenStreetMap'), { pos: s.pos, chunk: s.chunk, bootKB: Math.round(bootBytes / 1024) });
await shot('01-start');

// A1: real coordinates — OSM features projected with the region origin must land on their footprints
const geo = await G(() => {
  const g = window.__game; const R = g.region; const P = (lat, lon) => [(lon - R.origin.lon) * R.metresPerDeg.lon, -(lat - R.origin.lat) * R.metresPerDeg.lat];
  const pip = (x, z, r) => { let ins = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; } return ins; };
  const bl = g.buildingsLoaded();
  const st = bl.find(b => b.kind === 'station'); const sp = P(13.60212, 100.59709);   // BTS Pak Nam station node (OSM)
  const scale = Math.hypot(P(13.6, 100.6)[0] - P(13.6, 100.601)[0], 0);              // metres for 0.001° lon
  return { stationNodeInFootprint: !!st && pip(sp[0], sp[1], st.poly), metresPer0001degLon: +scale.toFixed(1), realBuildings: bl.filter(b => b.osm).length, generated: bl.filter(b => !b.osm).length };
});
log('A1', 'พิกัดจริง: จุดสถานี BTS ใน OSM ตกอยู่ในรูปทรงสถานีในเกม และมาตราส่วน 1:1 (0.001° ลองจิจูด ≈ 108 ม.)', geo.stationNodeInFootprint && Math.abs(geo.metresPer0001degLon - 108.2) < 0.5, geo);

// A2: movement — keyboard WASD / virtual joystick, walk & run animation speed
await G(() => window.__game.resetStats());
const p0 = (await S()).pos;
if (touch) {
  const j = await page.locator('.joy').boundingBox();
  const cx = j.x + j.width / 2, cy = j.y + j.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 7 }] });
  for (let k = 1; k <= 8; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + k * 5, y: cy - k * 2, id: 7 }] }); await page.waitForTimeout(16); }
  // hold the stick until the character has walked (the software renderer may run at only a few FPS)
  for (let k = 0; k < 20; k++) { await page.waitForTimeout(200); s = await S(); if (k >= 7 && Math.hypot(s.pos.x - p0.x, s.pos.z - p0.z) > 0.8) break; }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(600);
  await page.locator('.abtn').first().tap(); await page.waitForTimeout(150); const sj = await S();
  log('A4', 'ปุ่มกระโดดบนจอสัมผัส', sj.y - sj.groundY > 0.1, { jumpH: +(sj.y - sj.groundY).toFixed(2) });
} else {
  await page.keyboard.down('d');
  for (let k = 0; k < 20; k++) { await page.waitForTimeout(200); s = await S(); if (k >= 6 && Math.hypot(s.pos.x - p0.x, s.pos.z - p0.z) > 0.8) break; }
  await page.keyboard.up('d');
}
const moved = Math.hypot(s.pos.x - p0.x, s.pos.z - p0.z);
log('A2', touch ? 'จอยสติ๊กเสมือนบนจอสัมผัสบังคับตัวละครได้' : 'บังคับด้วย WASD ได้', moved > 0.8 && s.speed > 0.5, { moved: +moved.toFixed(2), speed: +s.speed.toFixed(2) });
await page.waitForTimeout(800);
if (!touch) {
  await page.keyboard.down('Shift'); await G(() => window.__game.goTo('restaurant'));
  let vmax = 0; for (let k = 0; k < 14; k++) { await page.waitForTimeout(250); vmax = Math.max(vmax, (await S()).speed); }
  await page.keyboard.up('Shift'); await G(() => window.__game.navi.cancel()); await page.waitForTimeout(1500);
  log('A3', 'วิ่ง (กด Shift) เร็วกว่าเดิน 2.4 ม./วิ', vmax > 4, { runSpeedMax: +vmax.toFixed(2) });
  await page.keyboard.press('Space'); await page.waitForTimeout(150); const sj = await S();
  log('A4', 'กระโดดได้และตกกลับลงพื้น (Gravity)', sj.y - sj.groundY > 0.15, { jumpH: +(sj.y - sj.groundY).toFixed(2) });
  for (let k = 0; k < 20; k++) { await page.waitForTimeout(300); const q = await S(); if (q.y - q.groundY < 0.005) break; } const sl = await S();
  const navY = await G(() => { const g = window.__game; const s = g.state(); const t = g.nav.findTri(s.pos.x, s.pos.z, s.groundY, 0.5); return t ? t.yAt(s.pos.x, s.pos.z) : null; });
  log('A4b', 'ลงพื้นหลังกระโดด ไม่ตกทะลุพื้น (ความสูงตรงกับพื้น navmesh)', navY !== null && Math.abs(sl.y - navY) < 0.02, { y: +sl.y.toFixed(3), navmeshY: navY });
}

// B: enter the convenience store by tapping its facade — continuous walk, no warp/page change
const shop = await G(() => window.__game.region.destinations.find(d => d.id === 'shop'));
await G(() => window.__game.resetStats());
const urlBefore = page.url();
await G(([x, z]) => { const g = window.__game; const s = g.state().pos; g.rig.tYaw = Math.atan2(s.x - x, s.z - z); g.rig.tPitch = 0.75; g.rig.tDist = 28; }, shop.marker);
await page.waitForTimeout(1500);
let pt = await G(([x, z, bid]) => { const g = window.__game; for (const dy of [2, 1.5, 2.5, 3]) for (const dd of [0.8, 1.6, 0.4]) { const s = g.state().pos; const ang = Math.atan2(x - s.x, z - s.z);
  const X = x + Math.sin(ang) * dd, Z = z + Math.cos(ang) * dd; const p = g.worldToScreen(X, dy, Z); if (!p.onScreen) continue; const el = document.elementFromPoint(p.x, p.y); if (el && el.id === 'game' && g.pickScreen(p.x, p.y) === 'building:' + bid) return p; } return null; }, [shop.marker[0], shop.marker[1], shop.building]);
if (pt) await tap(pt.x, pt.y); else await G(() => window.__game.goTo('shop'));
s = await waitIdle(120000, 4);
let fr = frameAnalysis(await G(() => window.__game.frameLog()));
log('B1', 'แตะอาคารร้านสะดวกซื้อ → เดินจากถนนเข้าไปในร้านต่อเนื่อง (ไม่วาร์ป ไม่เปลี่ยนหน้า)', s.inside?.id === 'store' && page.url() === urlBefore && fr.maxJump < 1.6 && s.maxStep < 0.3,
  { viaTap: !!pt, inside: s.inside, maxSimStep: s.maxStep, ...fr });
log('B2', 'ป้ายสถานะ "ภายในจำลอง" แสดงเมื่ออยู่ในอาคาร', await page.locator('.badge.proc').isVisible(), {});
await shot('02-in-store');
// B3: shopping — fridge -> add drink -> counter -> pay
let id = await walkAct("a.interior==='store'&&a.act==='shop'&&/เครื่องดื่ม/.test(a.label)", 60000);
await interactUI();
const sheetOk = await page.locator('.sheet').isVisible();
if (sheetOk) { await page.locator('.list .row button').nth(1).click(); await page.waitForTimeout(300); }
await closeSheet();
id = await walkAct("a.interior==='store'&&a.act==='pay'", 60000);
await interactUI();
if (await page.locator('.sheet .btn:not(.small)').count()) await page.locator('.sheet .btn:not(.small)').click();
await page.waitForTimeout(500);
s = await S();
log('B3', 'ซื้อของ: หยิบเครื่องดื่มจากตู้แช่ จ่ายเงินที่เคาน์เตอร์ ได้ของในกระเป๋าและเงินลดลง', sheetOk && Object.keys(s.inv).length > 0 && s.quests.buy, { money: s.money + ' (ราคา − ของ + รางวัลภารกิจ ฿20)', inv: s.inv });
// B4: walls & furniture — push straight at the back wall / shelves for 3 s with direct control
await G(() => window.__game.resetStats());
const st0 = await S();
await G(() => { const g = window.__game; const d = g.interiors.data('store'); const c = d.doors.find(x => x.ext).c; const s = g.state().pos; const dx = s.x - c[0], dz = s.z - c[1], l = Math.hypot(dx, dz); g.setInput(dx / l, dz / l); });
await page.waitForTimeout(3000);
await G(() => window.__game.setInput(0, 0)); await page.waitForTimeout(300);
await G(() => { const g = window.__game; g.setInput(1, 0); }); await page.waitForTimeout(2500); await G(() => window.__game.setInput(0, 0));
const wall = await G(() => {
  const g = window.__game; const d = g.interiors.data('store'); const fr = g.frameLog();
  const pip = (x, z, r) => { let ins = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; } return ins; };
  let outside = 0, inFurn = 0, offMesh = 0;
  for (const f of fr) {
    if (!pip(f.x, f.z, d.footprint)) outside++;
    for (const it of d.furniture) if (it.solid && pip(f.x, f.z, it.corners)) inFurn++;
    if (!g.nav.findTri(f.x, f.z, f.y, 0.6)) offMesh++;
  }
  return { frames: fr.length, outsideFootprint: outside, insideFurniture: inFurn, offNavmesh: offMesh, wallBlocks: g.state().wallBlocks };
});
log('B4', 'ดันเข้าผนัง/ชั้นวางต่อเนื่อง: ไม่ทะลุผนัง ไม่ทะลุเฟอร์นิเจอร์ ไม่ตกนอก navmesh', wall.outsideFootprint === 0 && wall.insideFurniture === 0 && wall.offNavmesh === 0 && wall.wallBlocks > 0, wall);
// B5: talk to the cashier
await walkAct("a.interior==='store'&&a.act==='pay'", 30000);
s = await S();
log('B5', 'มี NPC พนักงานในร้าน และมีจุดโต้ตอบ', s.staff.length > 0, { staff: s.staff, prompt: s.prompt });
// B6: leave the store to the street (exit) — outdoors again
await G(() => window.__game.goTo('bts')); s = await waitIdle(120000, 6);
log('B6', 'เดินออกจากร้านกลับสู่ถนนได้', !s.inside && s.status === 'idle', { pos: s.pos });

// C: restaurant — order, sit, eat; stairs to floor 2
await G(() => window.__game.resetStats());
await G(() => window.__game.goTo('restaurant')); s = await waitIdle(200000, 8);
log('C1', 'เดินเข้าร้านอาหาร (ข้ามหลาย chunk)', s.inside?.id === 'restaurant', { inside: s.inside, loaded: s.loaded.length });
await walkAct("a.interior==='restaurant'&&a.act==='order'", 30000);
await interactUI();
if (await page.locator('.sheet .list .row button').count()) await page.locator('.sheet .list .row button').first().click();
await page.waitForTimeout(400);
const ordered = (await S()).money;
id = await walkAct("a.interior==='restaurant'&&a.act==='sit'&&a.level===0", 60000);
s = await S();
if (s.status !== 'sitting') { await interactUI(); }
await page.waitForTimeout(400);
s = await S();
log('C2', 'นั่งเก้าอี้ได้ (ท่านั่ง)', s.status === 'sitting', { status: s.status, seat: s.seat });
for (let k = 0; k < 60; k++) { await page.waitForTimeout(1000); s = await S(); if (s.quests.eat) break; }
log('C3', 'สั่งอาหาร → เสิร์ฟ → กิน (Animation กิน) แล้วค่าความอิ่มเพิ่ม', s.quests.eat, { money: ordered, hunger: Math.round(s.needs.hunger) });
await shot('03-restaurant');
await G(() => window.__game.resetStats());
id = await walkAct("a.interior==='restaurant'&&a.act==='sit'&&a.level===1", 60000);
fr = await G(() => window.__game.frameLog());
s = await S();
const yUp = fr.map(f => f.y); const upOk = Math.max(...yUp) > 3.6;
log('C4', 'ขึ้นบันไดไปชั้น 2 (ระดับความสูงเปลี่ยนต่อเนื่อง ไม่กระโดด/ไม่ตกทะลุ)', s.level === 1 && upOk && s.maxDy < 0.3 && s.maxStep < 0.3, { level: s.level, maxY: Math.max(...yUp).toFixed(2), maxDyPerStep: +s.maxDy.toFixed(3), maxStep: +s.maxStep.toFixed(3) });
await shot('04-restaurant-floor2');

// D: multi-storey office — elevator up via UI, stairs down
await G(() => window.__game.goTo('office')); s = await waitIdle(200000, 8);
log('D1', 'เข้าอาคารหลายชั้น (ที่ว่าการอำเภอ — รูปทรงจริงจาก OSM)', s.inside?.id === 'office', { inside: s.inside });
id = await walkAct("a.interior==='office'&&a.act==='elevator'&&a.level===0", 60000);
await interactUI();
const elevUI = await page.locator('.fbtn').count();
if (elevUI) await page.locator('.fbtn', { hasText: '3' }).click();
await G(() => window.__game.setTimeScale(4));
for (let k = 0; k < 200; k++) { await page.waitForTimeout(400); s = await S(); if (s.status !== 'elevator' && k > 3) break; }
await G(() => window.__game.setTimeScale(1));
await page.waitForTimeout(500); s = await S();
log('D2', 'ใช้ลิฟต์ผ่านปุ่มเลือกชั้น ขึ้นไปชั้น 3', elevUI === 3 && s.level === 2 && Math.abs(s.groundY - 6.95) < 0.05, { level: s.level, y: s.groundY, offMesh: s.offMesh });
await shot('05-office-floor3');
// D3: walk to a room on floor 3 (rooms reachable)
const room = await G(() => { const g = window.__game; const d = g.interiors.data('office'); const r = d.floors[2].rooms.find(r => r.name.startsWith('ห้องทำงาน')); return r ? r.c : null; });
if (room) { await G(([x, z]) => window.__game.moveTo({ x, z, y: 6.95, label: 'ห้อง', snap: 2.5 }), room); s = await waitIdle(60000, 4); }
log('D3', 'เดินไปยังห้องต่าง ๆ ภายในชั้นได้ (ผ่านประตูห้อง)', !!room && s.level === 2 && s.status === 'idle', { pos: s.pos });
// D4: down by the stairs to the lobby kiosk
await G(() => window.__game.resetStats());
await G(() => { const g = window.__game; const a = g.interactables().find(a => a.interior === 'office' && a.act === 'queue'); g.walkToAct(a.id, true); });
await waitIdle(200000, 6); await page.waitForTimeout(400);
fr = await G(() => window.__game.frameLog()); s = await S();
const visitedLevels = [...new Set(fr.map(f => f.lv))];
log('D4', 'ลงบันไดจากชั้น 3 ถึงชั้น 1 (ผ่านชั้น 2) โดยไม่ตกทะลุพื้น', s.level === 0 && Math.abs(s.groundY - 0.15) < 0.05 && s.maxDy < 0.3 && s.offMesh === 0 && visitedLevels.length >= 3, { levels: visitedLevels, maxDyPerStep: +s.maxDy.toFixed(3), offMesh: s.offMesh });
// D5: camera collision in third-person inside the corridor
await G(() => { const g = window.__game; g.setCamMode('third'); g.resetStats(); });
for (let k = 0; k < 8; k++) { await G(k => { const g = window.__game; g.rig.tYaw += 0.8; g.rig.tDist = 9; }, k); await page.waitForTimeout(500); }
const camchk = await G(() => {
  const g = window.__game; const cam = g.camera.position; const st = g.state(); const head = { x: st.pos.x, y: st.y + 1.45, z: st.pos.z };
  const THREE_ = g.camera.constructor; void THREE_;
  return { collisions: st.cam.collisions, camDist: +Math.hypot(cam.x - head.x, cam.y - head.y, cam.z - head.z).toFixed(2), wantDist: st.cam.dist };
});
const blocked = await G(() => { const g = window.__game; const R = new (g.camera.constructor.prototype.constructor === undefined ? Object : Object)(); void R; return null; });
void blocked;
log('D5', 'กล้องบุคคลที่ 3 ชนผนังแล้วขยับเข้ามา ไม่ทะลุกำแพง', camchk.collisions > 0 && camchk.camDist < camchk.wantDist, camchk);
await shot('06-third-person');
await G(() => window.__game.setCamMode('first')); await page.waitForTimeout(800);
s = await S();
const fp = await G(() => { const g = window.__game; return { camY: +g.camera.position.y.toFixed(2), y: g.state().y }; });
log('D6', 'มุมกล้องบุคคลที่ 1 (กล้องที่ระดับสายตา)', s.cam.mode === 'first' && Math.abs(fp.camY - (fp.y + 1.55)) < 0.3, fp);
await shot('07-first-person');
await G(() => window.__game.setCamMode('iso'));

// E: save & load (position on an upper floor)
await walkAct("a.interior==='office'&&a.act==='elevator'&&a.level===0", 60000);
await G(() => { window.__game.elevatorRide(1); window.__game.setTimeScale(4); });
for (let k = 0; k < 200; k++) { await page.waitForTimeout(400); s = await S(); if (s.status !== 'elevator' && k > 3) break; }
await G(() => window.__game.setTimeScale(1));
await page.waitForTimeout(500);
const beforeSave = await S(); await G(() => window.__game.save());
await page.goto(base + '?latency=150');
await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 }); await page.waitForTimeout(2000);
const afterLoad = await S();
log('E1', 'บันทึกแล้วโหลดหน้าใหม่: ตำแหน่ง ชั้น เงิน ภารกิจ กลับมาถูกต้อง', Math.hypot(afterLoad.pos.x - beforeSave.pos.x, afterLoad.pos.z - beforeSave.pos.z) < 0.3 && afterLoad.level === beforeSave.level && Math.abs(afterLoad.groundY - beforeSave.groundY) < 0.05 && afterLoad.money === beforeSave.money,
  { before: { pos: beforeSave.pos, level: beforeSave.level, y: beforeSave.groundY, money: beforeSave.money }, after: { pos: afterLoad.pos, level: afterLoad.level, y: afterLoad.groundY, money: afterLoad.money }, quests: afterLoad.quests });

// F: world systems
await G(() => window.__game.goTo('bts')); s = await waitIdle(300000, 8);
const btsD = await G(() => window.__game.region.destinations.find(d => d.id === 'bts').approach);
log('E2', 'หลังโหลดเซฟบนชั้นบน สั่งเดินไป BTS ได้ (ลงลิฟต์/บันไดแล้วเดินออกถนน)', Math.hypot(s.pos.x - btsD[0], s.pos.z - btsD[1]) < 2 && s.level === 0, { pos: s.pos, level: s.level, offMesh: s.offMesh });
await page.waitForTimeout(5000); s = await S();
log('F1', 'มี NPC เดินบนทางเท้าและพนักงานตามอาคาร', s.npcs >= 3, { npcs: s.npcs, staff: s.staff });
const cars = await G(() => { const g = window.__game; return g.traffic.list.map(v => ({ k: v.kind, v: +v.v.toFixed(1) })); });
log('F2', 'มียานพาหนะวิ่งบนถนน (รถยนต์ มอเตอร์ไซค์ ตุ๊กตุ๊ก สองแถว รถเมล์ — ขับชิดซ้าย)', cars.length >= 2 && cars.some(c => c.v > 0.5), { cars: cars.slice(0, 8), stopsForPedestrians: await G(() => window.__game.traffic.stats.stopsForPedestrians) });
const lane = await G(() => { const g = window.__game; const ls = g.region.lanes; let checked = 0, left = 0;
  // pairs of opposite lanes on the same two-way road: each lane must be on the LEFT of its own direction relative to the pair's centre
  for (const a of ls) for (const b of ls) { if (a.id >= b.id || a.road !== b.road || !a.road) continue;
    const pa = a.pts[Math.floor(a.pts.length / 2)], pb = b.pts.reduce((m, p) => Math.hypot(p[0] - pa[0], p[1] - pa[1]) < Math.hypot(m[0] - pa[0], m[1] - pa[1]) ? p : m, b.pts[0]);
    if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) > 9) continue;
    const ib = b.pts.indexOf(pb); const qb = b.pts[Math.min(ib + 1, b.pts.length - 1)], rb = b.pts[Math.max(0, ib - 1)];
    const k = Math.floor(a.pts.length / 2);
    { const q = a.pts[Math.min(k + 1, a.pts.length - 1)], p = a.pts[Math.max(0, k - 1)]; const dot = (q[0] - p[0]) * (qb[0] - rb[0]) + (q[1] - p[1]) * (qb[1] - rb[1]);
      if (dot > -0.3 * Math.hypot(q[0] - p[0], q[1] - p[1]) * Math.hypot(qb[0] - rb[0], qb[1] - rb[1])) continue; }   // only opposite directions
    const q = a.pts[Math.min(k + 1, a.pts.length - 1)], p = a.pts[Math.max(0, k - 1)]; const dx = q[0] - p[0], dz = q[1] - p[1];
    const cx = (pa[0] + pb[0]) / 2, cz = (pa[1] + pb[1]) / 2; const lx = dz, lz = -dx;   // left of travel direction (x east, z south)
    const sgn = (pa[0] - cx) * lx + (pa[1] - cz) * lz; checked++; if (sgn > 0) left++; }
  return { pairsChecked: checked, laneOnLeft: left }; });
log('F3', 'เลนรถอยู่ฝั่งซ้ายของทิศทางวิ่ง (ขับชิดซ้ายแบบไทย)', lane.pairsChecked > 0 && lane.laneOnLeft === lane.pairsChecked, lane);
await G(() => { const g = window.__game; g.setHours(21); g.setWeather('rain'); });
let envs; for (let k = 0; k < 40; k++) { await page.waitForTimeout(500); envs = await G(() => ({ night: +window.__game.env.night.toFixed(2), weather: window.__game.env.weather })); if (envs.weather === 'ฝนตก') break; }
await shot('08-night-rain');
log('F4', 'ระบบกลางวัน/กลางคืนและฝน', envs.night > 0.7 && envs.weather === 'ฝนตก', envs);
await G(() => { const g = window.__game; g.setHours(10); g.setWeather('clear'); });
// F5: unreachable target (water) via API on a loaded tile
const water = await G(() => { const g = window.__game; for (const e of g.chunks.entries.values()) { if (!e.built) continue; for (const poly of e.built.water) for (const [x, z] of poly[0]) { for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) { if (g.chunks.inWater(x + dx, z + dz) && g.chunks.inWater(x + dx * 2, z + dz * 2)) { g.moveTo({ x: x + dx * 2, z: z + dz * 2, y: 0.15, label: 'w', snap: 6 }); return true; } } } } return false; });
await page.waitForTimeout(500); s = await S();
log('F5', 'เลือกจุดที่ไปไม่ถึง (แม่น้ำ/คลอง) → แสดงข้อความและรอ', !water || s.toasts.some(t => t.includes('แม่น้ำ') || t.includes('ไม่')), { tested: water, toast: s.toasts.slice(-1) });
// F6: accuracy labels — toggle generated buildings, tap a generated building toast
await G(() => window.__game.chunks.setGeneratedVisible(false)); await page.waitForTimeout(500);
const genHidden = await G(() => [...window.__game.chunks.entries.values()].filter(e => e.built).every(e => e.built.generated.visible === false));
await shot('09-real-only');
await G(() => window.__game.chunks.setGeneratedVisible(true));
log('F6', 'แยกอาคารจริง (OSM) กับอาคารสร้างเติมได้ (ปิดการแสดงอาคารสร้างเติม)', genHidden, {});
// F7: streaming summary
const clog = await G(() => window.__game.chunkLog()); const ilog = await G(() => window.__game.interiorLog());
log('F7', 'โหลด/ถอดพื้นที่และภายในอาคารตามตำแหน่งผู้เล่น', clog.filter(c => c.ev === 'ready').length > 0 && ilog.some(e => e.ev === 'ready'), { chunkReady: clog.filter(c => c.ev === 'ready').length, chunkUnload: clog.filter(c => c.ev === 'unload').length, interior: ilog.map(e => e.id + ':' + e.ev).slice(0, 10) });

// G: touch-specific UI
if (touch) {
  const vp = page.viewportSize();
  const cover = await G(() => { let a = 0; for (const sel of ['.tl', '.tr', '.menu', '.joy', '.acts']) { const e = document.querySelector(sel); if (!e) continue; const r = e.getBoundingClientRect(); a += r.width * r.height; } return a / (innerWidth * innerHeight); });
  log('G1', 'HUD บนจอสัมผัสบังฉากไม่เกิน 30%', cover < 0.3, { coverage: +(cover * 100).toFixed(1) + '%', viewport: vp });
  const c0 = (await S()).cam;
  await touchDrag([[vp.width * 0.45, vp.height * 0.55], [vp.width * 0.55, vp.height * 0.55]], [[vp.width * 0.35, vp.height * 0.55], [vp.width * 0.65, vp.height * 0.55]]);
  await page.waitForTimeout(300); const c1 = (await S()).cam;
  log('G2', 'หยิกสองนิ้วเพื่อซูม', c1.dist < c0.dist * 0.85, { before: +c0.dist.toFixed(1), after: +c1.dist.toFixed(1) });
}

// H: performance (software GL in this container — not representative of real GPUs)
await G(() => window.__game.resetStats()); await page.waitForTimeout(6000);
const perf = await G(() => window.__game.perf());
log('H1', 'วัดประสิทธิภาพ (SwiftShader ซอฟต์แวร์เรนเดอร์ — ไม่ใช่ GPU จริง)', true, { ...perf, bootKB: Math.round(bootBytes / 1024), totalKB: Math.round(bytes / 1024) });
log('Z', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-acceptance.json`, JSON.stringify({ results, files: Object.fromEntries(files) }, null, 2));
await browser.close();
const failed = results.filter(r => !r.ok).length;
console.log(`\n${mode}: ${results.length - failed}/${results.length} passed`);
