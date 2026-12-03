// การทดสอบ Phase 8 (สเกลจริง 1:1 + สภาพอากาศ/เวลาจริง): node tests/phase8.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
import { chromium, devices } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const [base, mode, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxOpts = mode === 'mobile' ? devices['Pixel 7'] : mode === 'ipad' ? devices['iPad Pro 11 landscape'] : { viewport: { width: 1280, height: 800 } };
const ctx = await browser.newContext(ctxOpts);
const results = []; const T0 = Date.now();
const log = (id, name, ok, detail = {}) => { results.push({ ...detail, id, name, ok, t: ((Date.now() - T0) / 1000).toFixed(0) }); console.log((ok ? 'PASS' : 'FAIL') + ` [${id}] ${name} ` + JSON.stringify(detail).slice(0, 700)); };
const OM = 'https://api.open-meteo.com/v1/forecast';

async function open(q, route) {
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  if (route) await page.route(OM + '**', route);
  await page.goto(base + q); await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
  const G = (fn, arg) => page.evaluate(fn, arg);
  const waitFor = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await G(fn)) return true; await page.waitForTimeout(400); } return false; };
  return { page, errors, G, waitFor };
}
const tap = async (page, loc) => { await loc.waitFor({ state: 'visible', timeout: 15000 }); if (mode === 'desktop') await loc.click(); else await loc.tap(); };

// ---------- W1/W2: live weather + real time (real network) ----------
const A = await open('?fresh=1&weather=live&time=real');
const gotLive = await A.waitFor(() => !!window.__game.weather().live, 30000);
await A.page.waitForTimeout(3000);
const w = await A.G(() => window.__game.weather());
// independent request from the test runner for the same coordinates
let ref = null; try { const r = await fetch(`${OM}?latitude=${w.live.lat}&longitude=${w.live.lon}&current=temperature_2m,weather_code,cloud_cover,precipitation&timezone=Asia%2FBangkok`); ref = (await r.json()).current; } catch (e) { ref = { error: String(e) }; }
const hudText = await A.page.locator('body').innerText();
log('W1', 'สภาพอากาศตามจริง: ดึงข้อมูลสด ณ พิกัดของย่าน (Open-Meteo) → อุณหภูมิ/ฝน/เมฆในเกมตรงกับข้อมูลที่ดึงแยกจากชุดทดสอบ และแสดงที่มาบนจอ',
  gotLive && w.live.source === 'open-meteo' && ref && Math.abs(ref.temperature_2m - w.live.tempC) < 0.6 && Math.abs((ref.cloud_cover ?? 0) - w.live.cloud) <= 15 && w.label === w.live.desc &&
  hudText.includes(`${Math.round(w.live.tempC)}°C`) && hudText.includes('Open-Meteo'),
  { live: { tempC: w.live?.tempC, desc: w.live?.desc, cloud: w.live?.cloud, precip: w.live?.precipMm, time: w.live?.time }, reference: ref, inGame: { label: w.label, rainTarget: w.rainTarget, cloud: +w.cloud.toFixed(2) } });
const bkk = new Date(Date.now() + 7 * 3600e3); const bkkMin = bkk.getUTCHours() * 60 + bkk.getUTCMinutes();
const gameMin = Math.round(w.minutes % 1440);
const dayNow = bkkMin > 6.5 * 60 && bkkMin < 17.75 * 60;
log('W2', 'เวลาในเกมตรงกับเวลาจริงของประเทศไทย และดวงอาทิตย์อยู่ตามตำแหน่งจริง (กลางวันอยู่เหนือขอบฟ้า)',
  Math.abs(gameMin - bkkMin) <= 2 && w.timeMode === 'real' && !!w.sun && (dayNow ? w.sun.el > 0 : true),
  { gameClock: w.clock, bangkok: `${String(bkk.getUTCHours()).padStart(2, '0')}:${String(bkk.getUTCMinutes()).padStart(2, '0')}`, sunElevationDeg: w.sun ? +(w.sun.el * 180 / Math.PI).toFixed(1) : null, sunAzimuthDeg: w.sun ? +(w.sun.az * 180 / Math.PI).toFixed(1) : null });
await A.page.screenshot({ path: `${outDir}/${mode}-p8-01-live.png` });
// the weather info sheet from the settings menu
await tap(A.page, A.page.locator('.m-set, .mbtn:has-text("ตั้งค่า")').first()); await A.page.waitForTimeout(400);
await tap(A.page, A.page.locator('button:has-text("ดูสภาพอากาศจริง")'));
await A.page.waitForTimeout(500);
const sheet = await A.page.locator('.sheet, .panel, body').first().innerText();
await A.page.screenshot({ path: `${outDir}/${mode}-p8-02-weather-info.png` });
log('W3', 'หน้าข้อมูลสภาพอากาศ (จากเมนูตั้งค่า) แสดงค่าจริง เวลาอัปเดต และที่มา/สัญญาอนุญาต', /ความชื้น/.test(sheet) && /Open-Meteo/.test(sheet) && /CC BY 4\.0/.test(sheet), { excerpt: sheet.slice(sheet.indexOf('สภาพอากาศจริง'), sheet.indexOf('สภาพอากาศจริง') + 260) });
await A.G(() => window.__game.closeSheet());

// ---------- W4: map scale bar, coordinates, measuring ----------
await tap(A.page, A.page.locator('.m-map'));
await A.page.waitForTimeout(800);
const geoTxt = await A.page.locator('.mapsheet .geo').innerText();
const gmaps = await A.page.locator('.mapsheet .geo a').first().getAttribute('href');
await tap(A.page, A.page.locator('button:has-text("วัดระยะ")'));
const cv = A.page.locator('canvas.bigmap'); const bb = await cv.boundingBox();
const p1 = { x: bb.x + bb.width * 0.30, y: bb.y + bb.height * 0.40 }, p2 = { x: bb.x + bb.width * 0.70, y: bb.y + bb.height * 0.60 };
for (const p of [p1, p2]) { if (mode === 'desktop') await A.page.mouse.click(p.x, p.y); else await A.page.touchscreen.tap(p.x, p.y); await A.page.waitForTimeout(300); }
const mtxt = await A.page.locator('.mapsheet .measure').innerText();
const dirHref = await A.page.locator('.mapsheet .measure a').getAttribute('href');
await A.page.screenshot({ path: `${outDir}/${mode}-p8-03-measure.png` });
// expected straight distance: from the same two canvas points, through the region's grid, then a WGS84 geodesic on their lat/lon
const exp = await A.G(([p1, p2, bb]) => { const R = window.__game.region; const span = R.chunkSize * R.grid.nx;
  const toW = p => ({ x: R.grid.x0 + (p.x - bb.x) / bb.width * span, z: R.grid.z0 + (p.y - bb.y) / bb.width * span });
  const a = toW(p1), b = toW(p2); const ll = q => [R.origin.lat - q.z / R.metresPerDeg.lat, R.origin.lon + q.x / R.metresPerDeg.lon];
  return { game: Math.hypot(b.x - a.x, b.z - a.z), A: ll(a), B: ll(b), mpd: R.metresPerDeg, lat0: R.origin.lat }; }, [p1, p2, bb]);
const vinc = (lat1, lon1, lat2, lon2) => { const a = 6378137, f = 1 / 298.257223563, b = a * (1 - f); const L = (lon2 - lon1) * Math.PI / 180;
  const U1 = Math.atan((1 - f) * Math.tan(lat1 * Math.PI / 180)), U2 = Math.atan((1 - f) * Math.tan(lat2 * Math.PI / 180)); let lam = L, ss, cs, sig, c2a, c2sm;
  for (let i = 0; i < 100; i++) { const sl = Math.sin(lam), cl = Math.cos(lam); ss = Math.hypot(Math.cos(U2) * sl, Math.cos(U1) * Math.sin(U2) - Math.sin(U1) * Math.cos(U2) * cl);
    cs = Math.sin(U1) * Math.sin(U2) + Math.cos(U1) * Math.cos(U2) * cl; sig = Math.atan2(ss, cs); const sa = Math.cos(U1) * Math.cos(U2) * sl / ss; c2a = 1 - sa * sa; c2sm = cs - 2 * Math.sin(U1) * Math.sin(U2) / c2a;
    const C = f / 16 * c2a * (4 + f * (4 - 3 * c2a)); const lp = lam; lam = L + (1 - C) * f * sa * (sig + C * ss * (c2sm + C * cs * (-1 + 2 * c2sm * c2sm))); if (Math.abs(lam - lp) < 1e-12) break; }
  const u2 = c2a * (a * a - b * b) / (b * b); const A_ = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2))); const B_ = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const ds = B_ * ss * (c2sm + B_ / 4 * (cs * (-1 + 2 * c2sm * c2sm) - B_ / 6 * c2sm * (-3 + 4 * ss * ss) * (-3 + 4 * c2sm * c2sm))); return b * A_ * (sig - ds); };
const real = vinc(exp.A[0], exp.A[1], exp.B[0], exp.B[1]);
const shown = (() => { const m = mtxt.match(/ระยะเส้นตรง\s*([\d.]+)\s*(กม\.|ม\.)/); return m ? +m[1] * (m[2] === 'กม.' ? 1000 : 1) : NaN; })();
const phi = exp.lat0 * Math.PI / 180;
const wgsLat = 111132.954 - 559.822 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi);
log('W4', 'สเกล 1:1 กับโลกจริง: แผนที่มีแถบมาตราส่วน พิกัดจริง + ลิงก์จุดเดียวกันใน Google Maps และเครื่องมือวัดระยะให้ค่าตรงกับระยะ geodesic WGS84 (แบบที่ Google Maps วัด)',
  /\d+\.\d{6}, \d+\.\d{6}/.test(geoTxt) && /google\.com\/maps\/search/.test(gmaps ?? '') && /google\.com\/maps\/dir/.test(dirHref ?? '') &&
  Math.abs(shown - real) / real < 0.005 && Math.abs(exp.game - real) / real < 0.0005 && Math.abs(exp.mpd.lat - wgsLat) < 0.01,
  { geo: geoTxt.split('\n')[0], measured: mtxt.split('\n')[0], gameM: +exp.game.toFixed(2), geodesicM: +real.toFixed(2), errPct: +((exp.game - real) / real * 100).toFixed(4), metresPerDegLat: +exp.mpd.lat.toFixed(3) });
const errA = A.errors.slice(); await A.page.close();

// ---------- W5: weather types drive the scene (recorded Open-Meteo responses) ----------
const kinds = [];
for (const [code, precip, want] of [[63, 2.1, 'ฝนตก'], [95, 6.0, 'พายุฝนฟ้าคะนอง'], [45, 0, 'มีหมอก'], [0, 0, 'ท้องฟ้าแจ่มใส']]) {
  const B = await open('?fresh=1&weather=live&time=fast', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ current: { time: '2026-11-30T12:00', temperature_2m: 27, relative_humidity_2m: 80, apparent_temperature: 30, precipitation: precip, weather_code: code, cloud_cover: code ? 100 : 5, wind_speed_10m: 12, wind_direction_10m: 200, is_day: 1 } }) }));
  await B.waitFor(() => !!window.__game.weather().live, 20000);
  // the scene eases towards the target at a rate per simulated second: wait for it (slow frame rates need more real time) — up to 30 s
  await B.waitFor(() => { const w = window.__game.weather(); return (w.rainTarget === 0 || w.rain > w.rainTarget * 0.6) && (w.live?.kind !== 'fog' || w.fog > 0.6); }, 30000);
  await B.page.waitForTimeout(1000);
  const s = await B.G(() => window.__game.weather());
  kinds.push({ code, want, label: s.label, rainTarget: s.rainTarget, rain: +s.rain.toFixed(2), cloud: +s.cloud.toFixed(2), fog: +s.fog.toFixed(2) });
  if (code === 95) await B.page.screenshot({ path: `${outDir}/${mode}-p8-04-storm.png` });
  await B.page.close();
}
// the scene eases towards the target (rain builds up over a few seconds), so the targets and the direction of change are checked
const kOK = kinds[0].label === 'ฝนตก' && kinds[0].rainTarget === 0.7 && kinds[0].rain > 0.3 && kinds[1].label === 'พายุฝนฟ้าคะนอง' && kinds[1].rainTarget === 1 && kinds[1].rain > 0.4 &&
  kinds[2].label === 'มีหมอก' && kinds[2].fog > 0.4 && kinds[3].label === 'ท้องฟ้าแจ่มใส' && kinds[3].rainTarget === 0 && kinds[3].rain < 0.05 && kinds[3].cloud < 0.2;
log('W5', 'ชนิดสภาพอากาศจริงเปลี่ยนฉากถูกต้อง: ฝน (เม็ดฝน+เมฆ), พายุ (ฝนหนัก+ฟ้าแลบ), หมอก (ทัศนวิสัยลด), แจ่มใส — ใช้คำตอบ Open-Meteo ที่บันทึกไว้', kOK, { kinds });

// ---------- W6: offline / API down -> simulated weather, no crash ----------
const C = await open('?fresh=1&weather=live&time=fast', r => r.abort());
await C.page.waitForTimeout(5000);
const off = await C.G(() => window.__game.weather());
const offErr = C.errors.filter(e => !/Failed to load resource|ERR_FAILED|net::/.test(e));
log('W6', 'ดึงสภาพอากาศไม่ได้ (ออฟไลน์) → เกมเล่นต่อด้วยสภาพอากาศจำลองและบอกสาเหตุ ไม่มี error', !off.live && !!off.err && offErr.length === 0, { err: off.err, label: off.label, errors: offErr.slice(0, 3) });
await C.page.close();

// ---------- W7: production server proxy (server.mjs /api/weather) ----------
let w7 = { ok: false };
if (mode === 'desktop' && fs.existsSync('dist/index.html')) {
  const srv = spawn('node', ['server.mjs'], { env: { ...process.env, PORT: '4997', GOOGLE_MAPS_API_KEY: '' }, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 1500));
  try {
    const a = await (await fetch('http://localhost:4997/api/weather?lat=13.5382&lon=100.6188')).json();
    const bad = await fetch('http://localhost:4997/api/weather?lat=40&lon=10');
    w7 = { ok: a.source === 'open-meteo' && typeof a.tempC === 'number' && bad.status === 400, sample: { source: a.source, tempC: a.tempC, desc: a.desc }, outOfRange: bad.status };
  } catch (e) { w7 = { ok: false, error: String(e) }; }
  srv.kill();
  log('W7', 'เซิร์ฟเวอร์ (Railway) มี /api/weather: ใช้ Open-Meteo เมื่อไม่มีคีย์ Google และรับเฉพาะพิกัดในประเทศไทย', w7.ok, w7);
}
log('Z8', 'ไม่มี error ในหน้าเว็บ', errA.length === 0, { errors: errA.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase8.json`, JSON.stringify({ mode, results }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
