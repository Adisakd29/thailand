// การทดสอบ Phase 2 (ยานพาหนะ/สัญญาณไฟ/สถานี BTS): node tests/phase2.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
// ส่งอินพุตจริง (คีย์บอร์ด/คลิก/แตะ/ลากจอยสติ๊ก) ผ่าน Playwright + Chrome แล้วตรวจสถานะผ่าน window.__game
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
const V = () => G(() => window.__game.vehicleState());
const shot = n => page.screenshot({ path: `${outDir}/${mode}-p2-${n}.png` });
const waitFor = async (fn, ms, arg) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await G(fn, arg)) return true; await page.waitForTimeout(400); } return false; };
async function waitIdle(max = 240000, scale = 6) {
  await G(k => window.__game.setTimeScale(k), scale);
  const t = Date.now(); let s;
  while (Date.now() - t < max) { await page.waitForTimeout(500); s = await S(); if (s.status === 'idle' || s.status === 'sitting') break; }
  await G(() => window.__game.setTimeScale(1)); return s;
}
async function interactUI() {
  if (touch) { const b = page.locator('.prompt:not(.hidden)'); if (await b.count()) await b.click(); } else await page.keyboard.press('f');
  await page.waitForTimeout(500);
}
/** teleport for test setup: stream the area in first (move the focus there), then stand on the nearest navmesh point */
async function placeAt(x, z, y = 0.15) {
  for (let k = 0; k < 60; k++) {
    const r = await G(([x, z, y]) => { const g = window.__game; const n = g.nav.nearest(x, z, 6, y, 1.2); if (!n) { g.navi.cancel(); g.navi.pos.x = x; g.navi.pos.z = z; return false; } g.navi.place(n.x, n.z, n.y); return [n.x, n.z]; }, [x, z, y]);
    if (r) return r; await page.waitForTimeout(500);
  }
  return false;
}
/** drive with real input: keyboard on desktop, on-screen joystick drag on touch */
async function driveFor(ms, thr, steer = 0) {
  await G(() => window.__game.setTimeScale(2));
  if (!touch) {
    const keys = []; if (thr > 0) keys.push('w'); if (thr < 0) keys.push('s'); if (steer > 0) keys.push('d'); if (steer < 0) keys.push('a');
    for (const k of keys) await page.keyboard.down(k); await page.waitForTimeout(ms); for (const k of keys) await page.keyboard.up(k);
  } else {
    const j = await page.locator('.joy').boundingBox(); const cx = j.x + j.width / 2, cy = j.y + j.height / 2;
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 7 }] });
    for (let k = 1; k <= 6; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + steer * 44 * k / 6, y: cy - thr * 44 * k / 6, id: 7 }] }); await page.waitForTimeout(20); }
    await page.waitForTimeout(ms);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await G(() => window.__game.setTimeScale(1));
}

// ----------------------------------------------------------------------------------------------
await page.goto(base + '?fresh=1');
await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
await page.waitForTimeout(2500);

// P1 signals at the real OSM junction, light cycle works
const sig = await G(() => { const g = window.__game; const R = g.region; const out = []; for (let t = 0; t < 60; t += 1) { g.setSignalTime(t); const s = g.signalState()[0]; out.push(s.p0 + s.p1); } return { n: R.signals.length, osm: R.signals[0]?.osm, stops: R.signals[0]?.stops.length, heads: R.signals[0]?.heads.length, seq: [...new Set(out)], meshes: g.signals.root.children.length }; });
const osmNodesOk = await G(() => { const g = window.__game; const R = g.region; const S = R.signals[0]; return S.stops.every(st => Math.hypot(st.x - S.x, st.z - S.z) < 45); });
log('P1', 'สัญญาณไฟจราจรที่แยกจริงจาก OSM (highway=traffic_signals) วนเขียว→เหลือง→แดง และมีไฟคนข้าม', sig.n > 0 && sig.seq.includes('gr') && sig.seq.includes('yr') && sig.seq.includes('rr') && sig.seq.includes('rg') && osmNodesOk, sig);

// P2 AI traffic obeys red lights (monitor every frame: no vehicle crosses a stop line on red)
await placeAt(20, 20);
await page.waitForTimeout(1500);
await G(() => {
  const g = window.__game; const T = g.traffic; window.__mon = { checks: 0, crossRed: 0, crossOk: 0, prev: new Map() };
  const tick = () => { const m = window.__mon; if (!m) return;
    for (const v of T.list) { const p = m.prev.get(v); if (p && p.lane === v.lane) for (const st of v.lane.stops) { const a = p.s + v.len / 2, b = v.s + v.len / 2; if (a < st.s && b >= st.s) { const L = g.signals.state(st.sig, st.phase); if (L === 'r' && p.light === 'r') m.crossRed++; else m.crossOk++; } }
      const st0 = v.lane.stops[0]; m.prev.set(v, { s: v.s, lane: v.lane, light: st0 ? g.signals.state(st0.sig, st0.phase) : 'g' }); m.checks++; }
    requestAnimationFrame(tick); };
  tick(); g.setTimeScale(3);
});
await page.waitForTimeout(40000);
const mon = await G(() => { const m = window.__mon; window.__mon = null; window.__game.setTimeScale(1); return { checks: m.checks, crossRed: m.crossRed, crossOk: m.crossOk, ...window.__game.vehicleState().trafficStats }; });
await shot('01-junction');
log('P2', 'รถ AI หยุดรอไฟแดงที่เส้นหยุด และไม่ฝ่าไฟแดง', mon.stopsForRed > 0 && mon.crossRed === 0, mon);

// P3 pedestrian waits at the kerb while the pedestrian light is red, then crosses
const pc = await G(() => { const g = window.__game; const S = g.region.signals[0]; const P = S.peds.find(p => Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) > 8) ?? S.peds[0]; return { ...P, w: g.region.crossings[P.crossing][4] }; });
const dx = pc.b[0] - pc.a[0], dz = pc.b[1] - pc.a[1], L = Math.hypot(dx, dz);
const pa = await placeAt(pc.a[0] - dx / L * 2.2, pc.a[1] - dz / L * 2.2);
// set the clock so that pedestrians of this crossing have "don't walk" for a while
const tRed = await G(p => { const g = window.__game; for (let t = 0; t < 70; t += 0.5) { g.setSignalTime(t); if (!g.signalState()[0]['walk' + p.phase] && !(() => { g.setSignalTime(t + 8); return g.signalState()[0]['walk' + p.phase]; })()) { g.setSignalTime(t); return t; } } return -1; }, pc);
await G(p => window.__game.moveTo({ x: p.b[0] + (p.b[0] - p.a[0]) / Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) * 2.2, z: p.b[1] + (p.b[1] - p.a[1]) / Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) * 2.2, y: 0.15, label: 'ข้ามถนน', snap: 3 }), pc);
await G(() => window.__game.setTimeScale(2));
await page.waitForTimeout(6000);
const during = await G(p => { const g = window.__game; const s = g.state(); const dx = p.b[0] - p.a[0], dz = p.b[1] - p.a[1], L2 = dx * dx + dz * dz; const t = ((s.pos.x - p.a[0]) * dx + (s.pos.z - p.a[1]) * dz) / L2; return { t: +t.toFixed(2), status: s.status, walk: g.signalState()[0]['walk' + p.phase], waits: g.vehicleState().pedWaits }; }, pc);
await shot('02-ped-wait');
await G(() => window.__game.setTimeScale(4));
const crossed = await waitFor(() => window.__game.state().status === 'idle', 90000);
await G(() => window.__game.setTimeScale(1));
const after = await G(p => { const s = window.__game.state(); const dx = p.b[0] - p.a[0], dz = p.b[1] - p.a[1], L2 = dx * dx + dz * dz; return +(((s.pos.x - p.a[0]) * dx + (s.pos.z - p.a[1]) * dz) / L2).toFixed(2); }, pc);
log('P3', 'คนเดินรอไฟคนข้ามสีแดงที่ขอบทางเท้า แล้วข้ามเมื่อไฟเขียว', !!pa && tRed >= 0 && during.t < 0.05 && during.waits > 0 && crossed && after > 0.95, { start: pa, tRed, during, after });

// P4 BTS station: ticket → fare gate → escalator/stairs → platform
await G(() => { window.__game.navi.place(window.__game.region.start.x, window.__game.region.start.z, 0.15); window.__game.resetStats(); });
await page.waitForTimeout(1500);
// without a ticket the gate refuses: try to walk straight to the platform via the concourse
await G(() => window.__game.ensureInterior('station'));
const gateTry = await G(() => { const g = window.__game; g.setTimeScale(3); const D = g.interiors.data('station'); const S = D.station; const u = -(S.side) * 8; const p = [S.c[0] + S.u[0] * u, S.c[1] + S.u[1] * u]; return g.moveTo({ x: p[0], z: p[1], y: D.ys[1], label: 'เขตชำระเงิน', snap: 3 }); });
const refused = await waitFor(() => window.__game.state().toasts.some(t => t.includes('ประตูไม่เปิด')), 90000);
await G(() => window.__game.setTimeScale(1));
const sRef = await S();
await shot('03-gate-refused');
log('P4a', 'ไม่มีบัตร → ประตูอัตโนมัติไม่ให้ผ่าน (ถูกพากลับเขตไม่ชำระเงิน)', gateTry && refused && sRef.level === 1, { level: sRef.level, toasts: sRef.toasts });
// tap the platform destination from the map → walks to the ticket machine first
await G(() => window.__game.goTo('platform'));
await waitIdle(120000, 4);
await interactUI();
const ticketRows = await G(() => [...document.querySelectorAll('.modal .row')].map(r => r.textContent));
await page.locator('.modal .row .btn').first().click();
await page.waitForTimeout(500);
let s = await S();
const hadTicket = !!s.inv.bts_ticket;
await G(() => { window.__game.resetStats(); });
await G(() => window.__game.goTo('platform'));
s = await waitIdle(180000, 4);
const fr = await G(() => window.__game.frameLog());
let maxDy = 0; for (let k = 1; k < fr.length; k++) maxDy = Math.max(maxDy, Math.abs(fr[k].y - fr[k - 1].y));
const ys = fr.map(f => f.y); const passedConcourse = ys.some(y => Math.abs(y - 4.6) < 0.05);
await shot('04-platform');
log('P4b', 'ซื้อบัตรที่ตู้ (UI จริง) → แตะผ่านประตู → ขึ้นบันไดเลื่อนและบันไดจนถึงชานชาลา (สูง 10.9 ม.) แบบต่อเนื่อง', ticketRows.length > 0 && hadTicket && s.level === 2 && Math.abs(s.groundY - 10.9) < 0.05 && passedConcourse && maxDy < 0.6 && s.quests.platform,
  { ticketRows, level: s.level, y: s.groundY, maxDyPerFrame: +maxDy.toFixed(3), money: s.money, quest: s.quests.platform, inv: s.inv });
// escalator steps actually move, trains arrive and stop
const esc = await G(async () => { const g = window.__game; const L = g.interiors.loaded.get('station'); const E = L.built.escalators[0]; const a = new Float32Array(E.mesh.instanceMatrix.array.slice(12, 15)); await new Promise(r => setTimeout(r, 800)); const b = new Float32Array(E.mesh.instanceMatrix.array.slice(12, 15)); return { n: L.built.escalators.length, moved: Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) }; });
await G(() => window.__game.setTimeScale(4));
const dwell = await waitFor(() => window.__game.trainInfo().some(t => t.state === 'dwell'), 300000);   // the simulation step per frame is capped: at 2–5 FPS a train cycle takes minutes of real time
await G(() => window.__game.setTimeScale(1));
await G(() => window.__game.setCamMode('third')); await page.waitForTimeout(1200);
await shot('05-train');
await G(() => window.__game.setCamMode('iso'));
log('P5', 'บันไดเลื่อนเคลื่อนที่ และขบวนรถไฟ (ภาพจำลอง) เข้าจอดชานชาลาตามรอบ', esc.n >= 2 && esc.moved > 0.01 && dwell, { ...esc, dwell });

// P6 motorbike taxi ride from the stand (UI) to a destination along OSM lanes
const st = await G(() => window.__game.region.transport.stand);
await G(() => { const g = window.__game; g.navi.place(g.region.start.x, g.region.start.z, 0.15); });
await G(p => window.__game.moveTo({ x: p.x, z: p.z, y: 0.15, label: 'จุดเรียกรถ', snap: 2 }), st);
await waitIdle(60000, 4);
s = await S();
const money0 = s.money;
await interactUI();
const rideRows = await G(() => [...document.querySelectorAll('.modal .row')].map(r => r.textContent));
const idx = rideRows.findIndex(r => r.includes('วินมอเตอร์ไซค์') && r.includes('ร้านอาหาร'));
if (idx >= 0) await page.locator('.modal .row').nth(idx).locator('.btn').click();
await page.waitForTimeout(2500);
const rideStart = await V();
await shot('06-ride');
await G(() => window.__game.setTimeScale(3));
const rideEnd = await waitFor(() => !window.__game.vehicleState().ride, 200000);
await waitIdle(60000, 4);
s = await S();
log('P6', 'เรียกวินมอเตอร์ไซค์จากเมนู → จ่ายค่าโดยสาร → รถวิ่งตามเลนถนนไปส่ง → ลงรถแล้วเดินเข้าร้าน', idx >= 0 && !!rideStart.ride && rideEnd && s.inside?.id === 'restaurant' && s.money < money0 && s.quests.ride,
  { menu: rideRows.length, ride: rideStart.ride, inside: s.inside, money: [money0, s.money], stats: (await V()).stats });

// P7 drive the player's motorbike with real input; kerbs stop it; exit and the parked spot is saved
const moto = (await V()).parked.find(p => p.id === 'moto');
await placeAt(moto.x, moto.z);
await page.waitForTimeout(800);
s = await S();
const promptMoto = s.prompt;
await interactUI();
let v = await V();
const entered = v.driving?.id === 'moto';
const p0 = { ...v.driving };
await driveFor(3500, 1, 0);
await driveFor(1500, -1, 0);
await page.waitForTimeout(1200);
v = await V();
const moved = Math.hypot(v.driving.x - p0.x, v.driving.z - p0.z);
await shot('07-drive');
// steer hard into the kerb for a while: the bike must stay on drivable ground
await driveFor(5000, 1, 1);
await driveFor(1500, -1, 0);
await page.waitForTimeout(1500);
v = await V();
const onRoad = await G(() => { const g = window.__game; const d = g.vehicles.driving; return g.vehicles.map.ok(d.x, d.z); });
await interactUI();
await page.waitForTimeout(500);
v = await V(); s = await S();
log('P7', 'ขี่มอเตอร์ไซค์ของผู้เล่นด้วย' + (touch ? 'จอยสติ๊ก' : 'คีย์บอร์ด W/S/A/D') + ' · ชนขอบถนนแล้วหยุด ไม่ออกนอกถนน · ลงจากรถแล้วอยู่บนทางเดิน',
  entered && moved > 8 && onRoad && !v.driving && !!s.tile, { prompt: promptMoto, moved: +moved.toFixed(1), stats: v.stats, parked: v.parked.find(p => p.id === 'moto'), tile: s.tile });

// P8 red-light violation + keep-left warnings are detected while driving
const setup = await G(() => {
  const g = window.__game; const R = g.region; const S = R.signals[0]; const st = S.stops[0];
  g.traffic.max = 0; for (const v of [...g.traffic.list]) g.traffic.removeV(v);
  const m = g.vehicles.list.find(x => x.id === 'moto'); const back = 7;
  m.x = st.x - Math.sin(st.h) * back; m.z = st.z - Math.cos(st.h) * back; m.h = st.h; m.mesh.position.set(m.x, 0.02, m.z);
  g.navi.place(m.x, m.z, 0.15); g.enterVehicle('moto');
  for (let t = 0; t < 70; t += 0.5) { g.setSignalTime(t); const L = g.signals.state(0, st.phase); g.setSignalTime(t + 6); const L2 = g.signals.state(0, st.phase); if (L === 'r' && L2 === 'r') { g.setSignalTime(t); return { ok: true, t, phase: st.phase, ok2: g.vehicles.map.ok(m.x, m.z) }; } }
  return { ok: false };
});
const red0 = (await V()).stats.redLights;
await driveFor(3000, 1, 0);
await page.waitForTimeout(500);
const red1 = (await V()).stats.redLights;
const toastsRed = (await S()).toasts;
await driveFor(2500, -1, 0);
await G(() => { window.__game.exitVehicle(); window.__game.traffic.max = 9; });
// wrong side: put the bike on a two-way minor road lane, heading against the lane
const wr = await G(() => {
  const g = window.__game; const T = g.traffic;
  // a lane with 40 m of clear drivable road behind its end point, so we can drive against it
  const ln = T.lanes.filter(l => l.kind === 'minor' && l.len > 50 && Math.hypot(l.pts[0][0] - g.navi.pos.x, l.pts[0][1] - g.navi.pos.z) < 160)
    .find(l => { for (let s = l.len - 45; s <= l.len - 5; s += 2) { const [x, z] = T.at2(l, s); if (!g.vehicles.map.ok(x, z)) return false; } return true; });
  if (!ln) return null; const [x, z, h] = T.at2(ln, ln.len - 5); const m = g.vehicles.list.find(x => x.id === 'moto');
  m.x = x; m.z = z; m.h = h + Math.PI; m.mesh.position.set(x, 0.02, z); g.navi.place(x, z, 0.15); g.enterVehicle('moto'); return { lane: ln.id, road: ln.road };
});
await page.waitForTimeout(800);
const ws0 = (await V()).stats.wrongSide;
await driveFor(5000, 0.8, 0);
const ws1 = (await V()).stats.wrongSide; const wrMoved = await G(() => window.__game.vehicleState().driving);
await driveFor(2500, -1, 0);
await G(() => window.__game.exitVehicle());
log('P8', 'ตรวจจับฝ่าไฟแดงที่เส้นหยุด และเตือนเมื่อขับผิดฝั่ง (ไทยขับชิดซ้าย)', setup.ok && red1 > red0 && !!wr && ws1 > ws0, { setup, redLights: [red0, red1], wrongSide: [ws0, ws1], lane: wr, at: wrMoved, toasts: toastsRed });

// P9 collisions with AI traffic + AI brakes for the player's vehicle
const col = await G(async () => {
  const g = window.__game; const T = g.traffic;
  let veh = null; for (let k = 0; k < 40 && !veh; k++) { veh = T.list.find(v => v.lane.len - v.s > 45 && v.v > 2 && g.vehicles.map.ok(...T.at2(v.lane, v.s + 16))); if (!veh) await new Promise(r => setTimeout(r, 500)); }
  if (!veh) return null;
  const [x, z, h] = T.at2(veh.lane, veh.s + 16);
  const car = g.vehicles.list.find(x => x.id === 'car'); car.x = x; car.z = z; car.h = h; car.mesh.position.set(x, 0.02, z); car.mesh.rotation.y = h;
  await new Promise(r => setTimeout(r, 6000));
  const gap = Math.hypot(veh.mesh.position.x - car.x, veh.mesh.position.z - car.z);
  g.navi.place(car.x, car.z, 0.15); g.enterVehicle('car');
  return { gap: +gap.toFixed(2), vAI: +veh.v.toFixed(2), inList: T.list.includes(veh) };
});
const hits0 = (await V()).stats.carHits;
// reverse towards the AI car that stopped behind (it may have stopped further back, e.g. for a red light): up to 3 tries
let hits1 = hits0;
for (let k = 0; k < 3 && hits1 === hits0; k++) { await driveFor(2500, -1, 0); hits1 = (await V()).stats.carHits; }
await driveFor(800, 1, 0);
await waitFor(() => Math.abs(window.__game.vehicleState().driving?.v ?? 0) < 0.5, 20000);
const exitedCar = await G(() => window.__game.exitVehicle());
log('P9', 'รถ AI เบรกไม่ชนรถของผู้เล่น และระบบตรวจการชนเมื่อผู้เล่นถอยไปชนรถคันอื่น', !!col && (col.gap > 3.2 || !col.inList) && hits1 > hits0, { col, carHits: [hits0, hits1], exitedCar });

// P10 parked vehicles are saved: reload the page (no ?fresh) and compare
const before = (await V()).parked;
await G(() => window.__game.save());
await page.goto(base);
await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
await page.waitForTimeout(2000);
const afterP = (await V()).parked;
const same = before.every(b => { const a = afterP.find(x => x.id === b.id); return a && Math.hypot(a.x - b.x, a.z - b.z) < 0.05 && Math.abs(a.h - b.h) < 0.01; });
log('P10', 'บันทึกตำแหน่งรถที่จอดไว้ แล้วโหลดหน้าใหม่ได้ตำแหน่งเดิม', same, { before, after: afterP });

// P11 performance while driving (SwiftShader software rendering — not a real GPU)
await G(() => { const g = window.__game; const m = g.vehicles.list.find(x => x.id === 'moto'); g.navi.place(m.x, m.z, 0.15); g.enterVehicle('moto'); g.resetStats(); });
await driveFor(6000, 0.6, 0);
const perf = await G(() => window.__game.perf());
await G(() => { const g = window.__game; g.driveInput(-1, 0); });
await page.waitForTimeout(2500); await G(() => { window.__game.driveInput(0, 0); window.__game.exitVehicle(); });
log('P11', 'วัดประสิทธิภาพระหว่างขับ (SwiftShader ซอฟต์แวร์เรนเดอร์)', true, perf);
log('Z2', 'ไม่มี error ในหน้าเว็บ', errors.length === 0, { errors: errors.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase2.json`, JSON.stringify({ mode, results, errors }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
