// โหมด “ทั้งจังหวัดสมุทรปราการ”: ขับรถไปตามถนนจริงจาก OSM ได้ทั่วจังหวัด (ชั้นแผนที่หยาบ) และลงเดินในย่านละเอียดที่มีในเกม
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Environment } from '../world/Environment';
import { Sim } from '../game/Sim';
import { LiveWeather, bangkokMinutes, solarPosition } from '../game/LiveWeather';
import { loadModels, type Models } from '../game/Models';
import { ProvinceWorld, type ProvinceMeta } from './ProvinceWorld';
import { RoadGraph, Driver, KIND_TH, KIND_KMH, turn, type GraphData } from './RoadGraph';
import { ProvinceMap, inRing, type Overview } from './ProvinceMap';
import { TM } from './Geo';
import { ProvinceTraffic, type TrafficGeo } from './ProvinceTraffic';

const BASE = 'data/province/';

function vehicleGeo(VM: Models | null, kind: string, color: [number, number, number], extra?: string) {
  const src = VM?.vehicles.get(kind); if (!src) return null;
  const parts: THREE.BufferGeometry[] = [];
  const prep = (m: THREE.Mesh) => {
    m.updateWorldMatrix(true, false);
    const g = m.geometry.clone().applyMatrix4(m.matrixWorld); const n = g.attributes.position.count;
    const pid = g.attributes.partId as THREE.BufferAttribute | undefined, c0 = g.attributes.color as THREE.BufferAttribute | undefined;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const p = pid ? Math.round(pid.getX(i)) : -1; const c = p === 1 ? color : [c0 ? c0.getX(i) : 1, c0 ? c0.getY(i) : 1, c0 ? c0.getZ(i) : 1]; col.set(c, i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(a)) g.deleteAttribute(a);
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  prep(src); const rid = VM!.vehicles.get(kind + '_rider'); if ((kind === 'moto' || kind === 'tuktuk') && rid) prep(rid);
  const ex = extra ? VM!.vehicles.get(extra) : null; if (ex) prep(ex);
  return mergeGeometries(parts, false);
}

export async function runProvince() {
  const params = new URLSearchParams(location.search);
  const loader = document.getElementById('loader')!;
  const setLoad = (t: string) => { (loader.querySelector('.msg') as HTMLElement).textContent = t; };
  setLoad('กำลังโหลดแผนที่ทั้งจังหวัดสมุทรปราการ (ข้อมูล OSM)…');
  const [meta, ov, gd] = await Promise.all([
    fetch(BASE + 'province.json').then(r => r.json()) as Promise<ProvinceMeta>,
    fetch(BASE + 'overview.json').then(r => r.json()) as Promise<Overview>,
    fetch(BASE + 'graph.json').then(r => r.json()) as Promise<GraphData>,
  ]);
  setLoad('กำลังเตรียมโครงข่ายถนน…');
  const tm = new TM(meta.origin.lat, meta.origin.lon);
  const G = new RoadGraph(gd);
  if (params.has('fresh')) Sim.clearSave();
  const save = Sim.readSave();
  const sim = new Sim(); if (save) sim.restore(save);
  const isTouch = matchMedia('(pointer: coarse)').matches;
  const isAutomated = (navigator as unknown as { webdriver?: boolean }).webdriver === true;
  const radius = Number(params.get('radius') ?? (isTouch ? 1000 : 1400));

  // ---------- renderer / scene ----------
  const renderer = new THREE.WebGLRenderer({ antialias: !isTouch, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.25 : 1.75)); renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.92; renderer.domElement.id = 'game';
  document.body.prepend(renderer.domElement);
  const scene = new THREE.Scene(); const fog = new THREE.Fog(0xdfe6e3, 300, 1300); scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.5, radius + 600);
  const hemi = new THREE.HemisphereLight(0xd6e8ff, 0x9c8f72, 0.95); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffeccc, 2.1); scene.add(sun, sun.target);
  const env = new Environment(scene, sun, hemi, fog, renderer); env.fogScale = radius / 520;
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
  const world = new ProvinceWorld(meta, BASE, params.get('worker') !== '0'); scene.add(world.root);

  // ---------- vehicle ----------
  setLoad('กำลังโหลดโมเดลรถ…');
  const models = params.get('models') === '0' ? null : await loadModels(import.meta.env.BASE_URL + 'models/');
  const vmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
  const vGeo = { car: vehicleGeo(models, 'car', [0.75, 0.12, 0.12]), moto: vehicleGeo(models, 'moto', [0.1, 0.35, 0.7]) };
  const fallback = new THREE.BoxGeometry(1.8, 1.4, 4.4).translate(0, 0.8, 0);
  let vkind: 'car' | 'moto' = (sim.settings.provinceVehicle as 'car' | 'moto') ?? 'car';
  const car = new THREE.Mesh(vGeo[vkind] ?? fallback, vmat); scene.add(car);
  // other traffic (simulated, not real traffic data): body colours of common Thai cars, taxis, pickups, motorbikes, buses
  const tg: TrafficGeo[] = [];
  const addT = (kind: string, col: [number, number, number], weight: number, len: number, extra?: string) => { const g = vehicleGeo(models, kind, col, extra); if (g) tg.push({ geo: g, weight, len }); };
  addT('car', [0.92, 0.92, 0.9], 4, 4.5); addT('car', [0.2, 0.22, 0.25], 3, 4.5); addT('car', [0.65, 0.67, 0.7], 3, 4.5); addT('car', [0.55, 0.1, 0.1], 1, 4.5);
  addT('car', [0.9, 0.35, 0.55], 1.2, 4.5, 'car_taxisign'); addT('car', [0.25, 0.6, 0.3], 0.8, 4.5, 'car_taxisign');
  addT('pickup', [0.85, 0.85, 0.85], 2.5, 5.2); addT('pickup', [0.15, 0.2, 0.35], 1.5, 5.2);
  addT('moto', [0.1, 0.1, 0.12], 3, 2.0); addT('moto', [0.7, 0.1, 0.1], 1.5, 2.0);
  addT('bus', [0.85, 0.45, 0.15], 0.4, 12); addT('songthaew', [0.2, 0.45, 0.75], 0.5, 5.0);
  const traffic = params.get('traffic') === '0' || !tg.length ? null : new ProvinceTraffic(G, tg, vmat, isTouch ? 22 : 36, scene);

  // ---------- start: saved province position, or where we came from (lat/lon), or Pak Nam ----------
  const drv = new Driver(G);
  const ps = save?.areas?.province;
  let startXZ: [number, number] | null = null; let startH: number | undefined;
  if (save?.area === 'province' && save.at) startXZ = tm.toXZ(save.at.lat, save.at.lon);
  else if (ps) { startXZ = [ps.pos.x, ps.pos.z]; startH = ps.heading; }
  const at = params.get('at'); if (at) { const [la, lo] = at.split(',').map(Number); if (isFinite(la) && isFinite(lo)) startXZ = tm.toXZ(la, lo); }
  if (!startXZ) { const a = meta.areas.find(a => a.id === 'paknam')!; startXZ = [a.x, a.z]; }
  drv.placeAtNode(G.nearestNode(startXZ[0], startXZ[1]), startH); drv.sync();

  // ---------- time / weather ----------
  const weatherMode = params.get('weather') ?? (sim.settings.weather as string) ?? (isAutomated ? 'auto' : 'live');
  let timeMode = (params.get('time') ?? (sim.settings.time as string) ?? (isAutomated ? 'fast' : 'real')) as 'real' | 'fast';
  env.forced = weatherMode as 'auto' | 'clear' | 'rain' | 'live';
  let geo = tm.toLatLon(drv.x, drv.z);
  let liveWx = new LiveWeather(geo[0], geo[1]); liveWx.onUpdate = w => { env.live = w; };
  if (env.forced === 'live') liveWx.start();
  const syncRealTime = () => { const day0 = Math.floor(sim.minutes / 1440) * 1440, real = bangkokMinutes(); let m = day0 + real; if (m < sim.minutes - 30) m += 1440; sim.minutes = m; };
  sim.minutesPerSecond = timeMode === 'real' ? 1 / 60 : 1; if (timeMode === 'real') syncRealTime();

  // ---------- HUD ----------
  const hud = document.createElement('div'); hud.className = 'phud';
  hud.innerHTML = `
    <div class="ptop"><div class="pplace">📍 <b class="pdist"></b> <span class="proad"></span></div><div class="pinfo"><span class="pclock"></span> · <span class="pwx"></span> · <b class="pmoney"></b></div></div>
    <div class="pspeed"><b class="pkmh">0</b><span>กม./ชม.</span><i class="plimit"></i></div>
    <div class="pnext hidden"></div>
    <div class="proute hidden"><div class="prt"></div><button class="btn small close pcancel">ยกเลิก</button></div>
    <div class="ptoasts"></div>
    <button class="btn parea hidden"></button>
    <div class="pbar">
      <button class="btn" data-a="map">🗺️ แผนที่</button><button class="btn" data-a="search">🔍 ค้นหา</button><button class="btn" data-a="cam">🎥 กล้อง</button>
      <button class="btn" data-a="veh">🛵 / 🚗</button><button class="btn" data-a="back">🚶 ย่านที่เดินได้</button><button class="btn" data-a="set">⚙️</button>
    </div>
    ${isTouch ? `<div class="ppedals"><button class="btn pgas">▲</button><button class="btn pbrake">▼</button></div><div class="psteer"><button class="btn pleft">◀</button><button class="btn pright">▶</button></div>` : ''}
    <div class="pcredit">แผนที่ทั้งจังหวัด: ${meta.attribution} · ความสูงอาคาร ${meta.stats.buildings - meta.stats.buildingsWithOsmHeight}/${meta.stats.buildings} หลังเป็นค่าประมาณ · ความสูงสะพาน/ทางด่วนเป็นค่าประมาณ · รถคันอื่นเป็นภาพจำลอง</div>
    <div class="psheet hidden"></div>`;
  document.body.appendChild(hud);
  const $ = <T extends HTMLElement>(s: string) => hud.querySelector(s) as T;
  const toast = (t: string, kind: 'info' | 'ok' | 'warn' = 'info', ms = 3500) => {
    const d = document.createElement('div'); d.className = 'toast ' + kind; d.textContent = t; $('.ptoasts').appendChild(d); toasts.push(t); if (toasts.length > 12) toasts.shift();
    setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 450); }, ms);
  };
  const toasts: string[] = [];
  const map = new ProvinceMap(meta, ov, tm);

  // ---------- input ----------
  const keys = new Set<string>();
  addEventListener('keydown', e => { if ((e.target as HTMLElement).tagName === 'INPUT') return; keys.add(e.key.toLowerCase()); if (e.key.toLowerCase() === 'm') toggleMap(); });
  addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
  const hold = { gas: false, brake: false, left: false, right: false };
  const bindHold = (sel: string, k: keyof typeof hold) => { const b = hud.querySelector(sel) as HTMLElement | null; if (!b) return;
    b.addEventListener('pointerdown', e => { e.preventDefault(); hold[k] = true; }); for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => { hold[k] = false; }); };
  bindHold('.pgas', 'gas'); bindHold('.pbrake', 'brake'); bindHold('.pleft', 'left'); bindHold('.pright', 'right');
  let camMode: 'chase' | 'high' | 'top' = 'chase'; let camDist = 11;
  renderer.domElement.addEventListener('wheel', e => { camDist = Math.max(6, Math.min(400, camDist * Math.exp(e.deltaY * 0.0012))); }, { passive: true });

  const goArea = (id: string) => {
    const a = meta.areas.find(x => x.id === id); if (!a) return;
    // arrive where we are if we are inside the area, otherwise at its centre
    const here = inRing(drv.x, drv.z, a.ring); const [la, lo] = here ? tm.toLatLon(drv.x, drv.z) : [a.lat, a.lon];
    doSave(); try { const d = JSON.parse(localStorage.getItem('platoo-save-v2') ?? 'null'); if (d) { d.area = id; d.arrive = true; d.at = { lat: la, lon: lo }; localStorage.setItem('platoo-save-v2', JSON.stringify(d)); } } catch { /* ignore */ }
    leaving = true; location.href = location.pathname + '?area=' + id;
  };
  let leaving = false;
  const lastArea = (save?.areas && Object.keys(save.areas).filter(k => k !== 'province')[0]) || 'paknam';
  const setDest = (p: { x: number; z: number; name: string }) => {
    const n = G.nearestNode(p.x, p.z); if (n < 0) { toast('ไม่พบถนนใกล้จุดนั้น', 'warn'); return; }
    const from = G.endNode(drv.e, drv.fwd); const r = from === n ? [] : G.route(from, n);
    if (!r) { toast('หาเส้นทางไปจุดนั้นไม่ได้ (ถนนใน OSM ไม่เชื่อมกัน)', 'warn', 5000); return; }
    drv.setRoute([{ e: drv.e, fwd: drv.fwd }, ...r], { name: p.name, node: n });
    map.route = routeLine(); toast(`ขับอัตโนมัติไป ${p.name} · ${(drv.remaining() / 1000).toFixed(1)} กม. ตามถนน`, 'ok', 4500);
  };
  const routeLine = () => { const out: [number, number][] = []; if (!drv.route) return out; for (const h of drv.route) { const g = G.geo(h.e); const pts = h.fwd ? g.pts : g.pts.slice().reverse(); out.push(...pts); } return out; };
  map.onGo = p => setDest(p);
  map.onArea = id => goArea(id);
  const toggleMap = () => { if (map.open) map.hide(); else { map.player = { x: drv.x, z: drv.z, h: drv.heading }; map.route = routeLine(); map.show(); } };
  $('.pcancel').onclick = () => { drv.setRoute(null, null); map.route = []; toast('ยกเลิกขับอัตโนมัติ'); };
  hud.querySelectorAll<HTMLButtonElement>('[data-a]').forEach(b => b.onclick = () => {
    const a = b.dataset.a;
    if (a === 'map') toggleMap();
    if (a === 'search') { toggleMap(); if (map.open) (map.el.querySelector('input') as HTMLInputElement).focus(); }
    if (a === 'cam') { camMode = camMode === 'chase' ? 'high' : camMode === 'high' ? 'top' : 'chase'; camDist = camMode === 'chase' ? 11 : camMode === 'high' ? 60 : 260; toast({ chase: 'กล้อง: ตามหลังรถ', high: 'กล้อง: มุมสูง', top: 'กล้อง: มองจากด้านบน' }[camMode], 'info', 1500); }
    if (a === 'veh') { vkind = vkind === 'car' ? 'moto' : 'car'; car.geometry = vGeo[vkind] ?? fallback; sim.settings.provinceVehicle = vkind; toast(vkind === 'car' ? 'เปลี่ยนเป็นรถยนต์' : 'เปลี่ยนเป็นมอเตอร์ไซค์', 'info', 1500); }
    if (a === 'back') { const s = $('.psheet'); s.innerHTML = `<b>ย่านที่เดินได้ (ภายในละเอียด)</b>${meta.areas.map(x => `<div class="row"><span>${x.name}</span><button class="btn small" data-g="${x.id}">ไป</button></div>`).join('')}<button class="btn close">ปิด</button>`; s.classList.remove('hidden');
      s.querySelectorAll<HTMLButtonElement>('[data-g]').forEach(g => g.onclick = () => goArea(g.dataset.g!)); (s.querySelector('.close') as HTMLButtonElement).onclick = () => s.classList.add('hidden'); }
    if (a === 'set') { const s = $('.psheet'); s.innerHTML = `<b>ตั้งค่า</b>
        <div class="row"><span>สภาพอากาศ</span><select data-s="weather">${[['live', 'ตามจริงตอนนี้'], ['auto', 'จำลอง'], ['clear', 'แดด'], ['rain', 'ฝน']].map(([v, t]) => `<option value="${v}" ${env.forced === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="row"><span>เวลา</span><select data-s="time">${[['real', 'ตามเวลาจริง'], ['fast', 'เร่ง (1 วิ = 1 นาที)']].map(([v, t]) => `<option value="${v}" ${timeMode === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="sub">${meta.notes.map(n => '· ' + n).join('<br>')}</div><button class="btn close">ปิด</button>`; s.classList.remove('hidden');
      (s.querySelector('[data-s=weather]') as HTMLSelectElement).onchange = e => { env.forced = (e.target as HTMLSelectElement).value as 'live'; sim.settings.weather = env.forced; if (env.forced === 'live') liveWx.start(); else liveWx.stop(); };
      (s.querySelector('[data-s=time]') as HTMLSelectElement).onchange = e => { timeMode = (e.target as HTMLSelectElement).value as 'real'; sim.settings.time = timeMode; sim.minutesPerSecond = timeMode === 'real' ? 1 / 60 : 1; if (timeMode === 'real') syncRealTime(); else env.sunReal = null; };
      (s.querySelector('.close') as HTMLButtonElement).onclick = () => s.classList.add('hidden'); }
  });
  $('.parea').onclick = () => { const a = meta.areas.find(x => inRing(drv.x, drv.z, x.ring)); if (a) goArea(a.id); };

  // ---------- save ----------
  const doSave = () => sim.save({ pos: { x: drv.x, z: drv.z, y: 0 }, heading: drv.heading, inside: null, cam: camMode, area: 'province' });
  setInterval(() => { if (!leaving) doSave(); }, 15000);
  addEventListener('pagehide', () => { if (!leaving) doSave(); });

  // ---------- initial tiles ----------
  setLoad('กำลังโหลดไทล์รอบตำแหน่งเริ่มต้น…');
  for (let k = 0; k < 400 && world.loaded.size < 4; k++) { world.update(drv.x, drv.z, 900); await new Promise(r => setTimeout(r, 30)); }
  loader.classList.add('done'); setTimeout(() => loader.remove(), 700);
  toast(isTouch ? 'แตะ ▲ เพื่อออกรถ · ◀ ▶ เลือกทางที่แยก · 🗺️ เลือกจุดหมายแล้วขับอัตโนมัติ' : 'W/↑ เร่ง · S/↓ เบรก/ถอย · A D เลือกทางที่แยก · M แผนที่ (เลือกจุดหมายแล้วขับอัตโนมัติ)', 'info', 6000);
  toast('ชั้นแผนที่ทั้งจังหวัดจาก OSM — ขับรถตามถนนจริงได้ทุกที่ · ลงเดินได้ในย่านที่มีกรอบสีเขียว', 'info', 6000);

  // ---------- loop ----------
  let last = performance.now(), timeScale = 1, fps = 60, fpsAcc = 0, fpsN = 0, uiT = 0, wxT = 0;
  const camPos = new THREE.Vector3(); let camInit = false; let camYaw = drv.heading;
  let lastDistrict = ''; let wasArrived = false;
  const districtAt = (x: number, z: number) => meta.districts.find(d => d.rings.some(r => inRing(x, z, r)))?.name ?? '';
  function frame(now: number) {
    const rdt = Math.min(0.1, (now - last) / 1000); last = now;
    fpsAcc += rdt; fpsN++; if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
    const dt = rdt * timeScale;
    const sheet = map.open || !$('.psheet').classList.contains('hidden');
    let thr = 0, steer = 0;
    if (!sheet) {
      thr = (keys.has('w') || keys.has('arrowup') || hold.gas ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') || hold.brake ? 1 : 0);
      steer = (keys.has('d') || keys.has('arrowright') || hold.right ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') || hold.left ? 1 : 0);
    }
    if (drv.route && !drv.arrived && thr < 0) { drv.setRoute(null, null); map.route = []; toast('ยกเลิกขับอัตโนมัติ (เบรก)', 'info', 2000); }
    // sub-steps keep junction handling stable when the test speeds time up
    let rest = dt;
    while (rest > 0) {
      const h = Math.min(0.05, rest); rest -= h;
      drv.update(h, thr, steer);
      if (traffic) {
        traffic.update(h, drv);
        // no driving through the car in front: stop behind it (same road and direction)
        const lead = traffic.gapAhead(drv.e, drv.fwd, drv.s);
        if (lead.gap < 7.5) { drv.s = Math.max(0, drv.s - (7.5 - lead.gap)); drv.v = Math.min(drv.v, lead.v); }
      }
    }
    traffic?.draw();
    if (drv.arrived && !wasArrived) { toast(`ถึง ${drv.dest?.name ?? 'จุดหมาย'} แล้ว`, 'ok', 5000); }
    wasArrived = drv.arrived;
    if (drv.arrived && thr !== 0) { drv.setRoute(null, null); map.route = []; }
    car.position.set(drv.x, drv.y + 0.12, drv.z); car.rotation.set(-drv.pitch, drv.heading, 0, 'YXZ');
    sim.tick(dt, { running: false, sitting: true, eating: false });
    world.update(drv.x, drv.z, radius);
    // camera
    camYaw -= turn(camYaw, drv.heading) * Math.min(1, rdt * 2.5);
    const pitch = camMode === 'chase' ? 0.32 : camMode === 'high' ? 0.75 : 1.45;
    const want = new THREE.Vector3(drv.x - Math.sin(camYaw) * Math.cos(pitch) * camDist, drv.y + 1.2 + Math.sin(pitch) * camDist, drv.z - Math.cos(camYaw) * Math.cos(pitch) * camDist);
    if (!camInit) { camPos.copy(want); camInit = true; } else camPos.lerp(want, Math.min(1, rdt * 6));
    camera.position.copy(camPos); camera.lookAt(drv.x, drv.y + 1.4, drv.z);
    // environment
    wxT += rdt;
    if (timeMode === 'real' && wxT > 5) { wxT = 0; syncRealTime(); env.sunReal = solarPosition(Date.now(), geo[0], geo[1]); } else if (timeMode === 'real' && !env.sunReal) env.sunReal = solarPosition(Date.now(), geo[0], geo[1]);
    env.update(rdt, sim.hours, sim.minutes, camera.position);
    sun.position.set(drv.x, 0, drv.z).addScaledVector(env.sunDir, 300); sun.target.position.set(drv.x, 0, drv.z); sun.target.updateMatrixWorld();
    // HUD (4 Hz)
    uiT += rdt;
    if (uiT > 0.25) {
      uiT = 0;
      const dn = districtAt(drv.x, drv.z);
      if (dn !== lastDistrict && dn) { if (lastDistrict) toast(`เข้าเขต${dn}`, 'info', 2500); lastDistrict = dn; }
      $('.pdist').textContent = dn || 'นอกเขตอำเภอ (ทะเล/จังหวัดข้างเคียง)';
      $('.proad').textContent = (G.name(drv.e) || KIND_TH[G.kind(drv.e)]) ?? '';
      $('.pclock').textContent = `🕘 ${sim.clock} วันที่ ${sim.day}`; $('.pwx').textContent = env.weather + (env.forced === 'live' && env.live ? ` ${Math.round(env.live.tempC)}°C` : '');
      $('.pmoney').textContent = `฿${Math.round(sim.money)}`;
      $('.pkmh').textContent = String(Math.round(Math.abs(drv.v) * 3.6)); $('.plimit').textContent = `${KIND_KMH[G.kind(drv.e)]}`;
      const area = meta.areas.find(a => inRing(drv.x, drv.z, a.ring));
      const ab = $('.parea'); ab.classList.toggle('hidden', !area); if (area) ab.textContent = `🚶 ลงเดินใน${area.name}`;
      const nx = drv.nextChoice; const rem = G.len(drv.e) - drv.s;
      const pn = $('.pnext');
      if (nx && rem < 120 && G.out[G.endNode(drv.e, drv.fwd)].length > 2) {
        const a = turn(G.at(drv.e, drv.fwd, G.len(drv.e))[2], G.at(nx.e, nx.fwd, 0)[2]); const nm = G.name(nx.e);
        pn.textContent = `${a < -0.35 ? '⬅ เลี้ยวซ้าย' : a > 0.35 ? 'เลี้ยวขวา ➡' : '⬆ ตรงไป'} ${nm ? '· ' + nm : ''} · อีก ${Math.round(rem)} ม.`; pn.classList.remove('hidden');
      } else pn.classList.add('hidden');
      const pr = $('.proute');
      if (drv.route && !drv.arrived) { pr.classList.remove('hidden'); $('.prt').textContent = `🚗 ไป ${drv.dest?.name} · ${(drv.remaining() / 1000).toFixed(1)} กม. · ~${Math.max(1, Math.round(drv.remainingTime() / 60))} นาที`; }
      else pr.classList.add('hidden');
      // live weather follows the car (re-anchored after 8 km)
      const g2 = tm.toLatLon(drv.x, drv.z);
      if (Math.hypot((g2[0] - geo[0]) * 110574, (g2[1] - geo[1]) * 108000) > 8000) { geo = g2; liveWx.stop(); liveWx = new LiveWeather(geo[0], geo[1]); liveWx.onUpdate = w => { env.live = w; }; if (env.forced === 'live') liveWx.start(); }
      if (map.open) { map.player = { x: drv.x, z: drv.z, h: drv.heading }; map.draw(); }
    }
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  document.body.dataset.ready = '1';

  // ---------- test API ----------
  (window as unknown as { __game: unknown }).__game = {
    mode: 'province', meta, graph: G, driver: drv, world, map, tm,
    state: () => { const [lat, lon] = tm.toLatLon(drv.x, drv.z); return { x: drv.x, z: drv.z, y: drv.y, bridge: G.d.edges[drv.e][5], lat, lon, heading: drv.heading, v: drv.v, kmh: Math.abs(drv.v) * 3.6, edge: drv.e, road: G.name(drv.e), kind: G.kind(drv.e),
      district: districtAt(drv.x, drv.z), route: drv.route ? { dest: drv.dest?.name, remaining: drv.remaining(), idx: drv.routeIdx, n: drv.route.length } : null, arrived: drv.arrived, odo: drv.odo,
      tiles: world.loaded.size, built: world.stats.built, failed: world.stats.failed, tris: world.stats.tris, fps, toasts: toasts.slice(), area: meta.areas.find(a => inRing(drv.x, drv.z, a.ring))?.id ?? null,
      clock: sim.clock, weather: env.weather, vehicle: vkind, traffic: traffic ? traffic.npcs.map(n => ({ e: n.d.e, fwd: n.d.fwd, s: n.d.s, v: n.d.v, x: n.d.x, z: n.d.z, kind: G.kind(n.d.e) })) : null, trafficStats: traffic?.stats ?? null, workerMode: world.stats.mode, cam: camMode, mapOpen: map.open, money: sim.money }; },
    setTimeScale: (k: number) => { timeScale = k; },
    setHours: (h: number) => { sim.minutes = Math.floor(sim.minutes / 1440) * 1440 + h * 60; },
    /** test setup only: put the car on the road nearest to (x, z) */
    place: (x: number, z: number) => { drv.setRoute(null, null); drv.placeAtNode(G.nearestNode(x, z)); drv.sync(); },
  };
}
