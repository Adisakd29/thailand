import * as THREE from 'three';
import './style.css';
import type { CountryData, Destination, RegionData, V2 } from './types';
import { NavMesh } from './nav/NavMesh';
import { CoarseGraph } from './nav/CoarseGraph';
import { Materials, makeLabelTexture } from './world/Materials';
import { ChunkBuilder, setPropModels } from './world/ChunkBuilder';
import { ChunkManager } from './world/ChunkManager';
import { InteriorManager, type Interactable } from './world/InteriorManager';
import { GB } from './world/GeomBuilder';
import { buildTower } from './world/Landmarks';
import { Environment } from './world/Environment';
import { Character } from './game/Character';
import { CameraRig, type CamMode } from './game/CameraRig';
import { Navigator, type MoveTarget } from './game/Navigator';
import { Sim, itemById } from './game/Sim';
import { NPCs } from './game/NPCs';
import { Traffic, Signals, setVehicleModels } from './game/Traffic';
import { loadModels } from './game/Models';
import { LiveWeather, bangkokMinutes, solarPosition } from './game/LiveWeather';
import { DriveMap, Vehicles } from './game/Vehicles';
import { Ferries } from './game/Ferry';
import { Buses } from './game/Buses';
import { FrameMeter, formatBench, gpuName, verdictOf, type BenchResult, type BenchSceneResult } from './game/Bench';
import { Audio } from './audio/Audio';
import { Hud } from './ui/Hud';
import { TrainRide, type CorridorData } from './game/TrainRide';
import { GFX_PRESETS, resolveGfx, gpuString, PostFX, PhysicalSky, PbrLibrary, Wetness, type Gfx, type GfxPreset } from './gfx/Graphics';
import { setTreeDensity, applyTreeDensity, setFacadeDetail, applyFacadeDetail } from './world/ChunkBuilder';
import { TreesHD } from './gfx/TreesHD';

const params = new URLSearchParams(location.search);
const DATA = 'data/';
const AREAS = ['paknam', 'bangpu', 'samrong', 'phrapradaeng'];
// ย่านที่เปิด: ?area=… หรือย่านล่าสุดในเซฟ (ค่าเริ่มต้นปากน้ำ)
const AREA = (() => { const q = params.get('area'); if (q && (AREAS.includes(q) || q === 'province')) return q; if (params.has('fresh')) return 'paknam';
  try { const s = JSON.parse(localStorage.getItem('platoo-save-v2') ?? 'null'); if (s?.area && (AREAS.includes(s.area) || s.area === 'province')) return s.area as string; } catch { /* storage blocked */ }
  return 'paknam'; })();
const REGION_DIR = `regions/${AREA}/`;


async function boot() {
  if (AREA === 'province') { const m = await import('./province/ProvinceMode'); await m.runProvince(); return; }
  const loader = document.getElementById('loader')!;
  const setLoad = (t: string) => { (loader.querySelector('.msg') as HTMLElement).textContent = t; };
  const [country, region] = await Promise.all([
    fetch(DATA + 'country.json').then(r => r.json()) as Promise<CountryData>,
    fetch(DATA + REGION_DIR + 'region.json').then(r => r.json()) as Promise<RegionData>,
  ]);
  if (params.has('fresh')) Sim.clearSave();
  const save = Sim.readSave();
  const sim = new Sim();
  if (save) sim.restore(save);
  // position/vehicles of this area: the top-level save if it was made here, else this area's last visit (none = arrive at the start point)
  const arriving = !!save && (!!save.arrive || (save.area ?? 'paknam') !== AREA);
  const areaSave = !save ? null : (save.area ?? 'paknam') === AREA ? (save.arrive ? null : save) : save.areas?.[AREA] ?? null;
  const isTouch = matchMedia('(pointer: coarse)').matches;
  // graphics settings: preset (or auto) + per-option overrides, saved with the game; ?gfx=<preset> (tests) / legacy ?quality=
  const legacyQ = params.get('quality') ?? ((sim.settings.quality as string) !== 'auto' ? sim.settings.quality as string : null);
  let gfxPreset = (params.get('gfx') ?? (sim.settings.gfxPreset as string) ?? legacyQ ?? 'auto') as GfxPreset | 'auto';
  if (!(gfxPreset in GFX_PRESETS) && gfxPreset !== 'auto') gfxPreset = 'auto';
  let gfxOver: Partial<Gfx> = params.get('gfx') ? {} : ((sim.settings.gfxOverrides as unknown as Partial<Gfx>) ?? {});
  let G = resolveGfx(gfxPreset, gfxOver, isTouch).g;
  const qOf = (g: Gfx) => ({ dpr: g.res, shadow: g.shadow, npcs: g.npcs, traffic: g.traffic, load: g.view, unload: g.view + 90 });
  let Q = qOf(G);
  setTreeDensity(G.trees); setFacadeDetail(G.facade);

  // ---------- renderer / scene ----------
  const renderer = new THREE.WebGLRenderer({ antialias: !isTouch, powerPreference: 'high-performance' });
  renderer.info.autoReset = false;   // reset once per frame: the post-processing passes would otherwise hide the scene pass counts
  renderer.setPixelRatio(Math.min(devicePixelRatio, Q.dpr));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = Q.shadow > 0; renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.92;
  renderer.domElement.id = 'game'; renderer.localClippingEnabled = true;
  document.body.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  const fog = new THREE.Fog(0xdfe6e3, 140, 520); scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.08, 1400);
  const hemi = new THREE.HemisphereLight(0xd6e8ff, 0x9c8f72, 0.95); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffeccc, 2.1);
  sun.castShadow = Q.shadow > 0; sun.shadow.mapSize.set(Math.max(512, Q.shadow), Math.max(512, Q.shadow));
  const sc = sun.shadow.camera; sc.near = 10; sc.far = 400; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const far = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshLambertMaterial({ color: 0xb4ad9a }));
  far.rotation.x = -Math.PI / 2; far.position.y = -0.08; scene.add(far);
  const env = new Environment(scene, sun, hemi, fog, renderer);
  // ---------- graphics pipeline (src/gfx/Graphics.ts) ----------
  const post = new PostFX(renderer, scene, camera);
  const sky = new PhysicalSky(renderer, scene);
  const pbr = new PbrLibrary(renderer, import.meta.env.BASE_URL);
  if (params.has('aniso')) pbr.anisotropy = +params.get('aniso')!;
  const wet = new Wetness();
  let pbrRes: string = 'basic';
  const treesHD = new TreesHD(import.meta.env.BASE_URL); scene.add(treesHD.root); let treesHDLoading = false;

  // ---------- world ----------
  const mats = new Materials();
  /** apply the graphics settings that can change while playing (everything except MSAA, which needs a new WebGL context) */
  const applyGfx = () => {
    Q = qOf(G); setTreeDensity(G.trees); applyTreeDensity(scene); setFacadeDetail(G.facade); applyFacadeDetail(scene);
    renderer.setPixelRatio(Math.min(devicePixelRatio, G.res)); renderer.setSize(innerWidth, innerHeight);
    post.configure(G); post.setSize(innerWidth, innerHeight, renderer.getPixelRatio());
    renderer.shadowMap.enabled = G.shadow > 0; sun.castShadow = G.shadow > 0;
    const st = THREE.PCFShadowMap;
    if (G.shadow && (sun.shadow.mapSize.x !== G.shadow || renderer.shadowMap.type !== st)) { renderer.shadowMap.type = st; sun.shadow.mapSize.set(G.shadow, G.shadow); sun.shadow.map?.dispose(); (sun.shadow as unknown as { map: null }).map = null; }
    sun.shadow.radius = G.softShadow ? 3 : 1;
    sky.enabled = G.sky === 'physical'; sky.ibl = G.reflections === 'sky' && sky.enabled;
    const wantWater = sky.ibl;
    if (wantWater !== mats.useWaterPbr) { mats.useWaterPbr = wantWater; scene.traverse(o => { if (o.userData.water) (o as THREE.Mesh).material = wantWater ? mats.waterPbr : mats.water; }); }
    // view distance: chunk radius, fog and far plane follow it
    chunks.opts.loadRadius = Number(params.get('loadRadius') ?? Q.load); chunks.opts.unloadRadius = Number(params.get('unloadRadius') ?? Q.unload); env.fogScale = G.view / 190; camera.far = Math.max(900, G.view * 6); camera.updateProjectionMatrix();
    npcs.max = Q.npcs; traffic.max = Q.traffic;
    treesHD.radius = G.treeDetail;
    if (G.treeDetail > 0 && !treesHD.ready && !treesHDLoading) { treesHDLoading = true; treesHD.load().catch(e => console.warn('trees_hd', e)).finally(() => { treesHDLoading = false; }); }
    if (G.tex !== pbrRes) {
      const res = G.tex; pbrRes = res;
      if (res === 'basic') { pbr.dispose(); mats.applyPbr(null); }
      else pbr.load(['asphalt', 'concrete_road', 'pavement', 'concrete', 'grass', 'roof_metal', 'plaster'], res).then(() => { if (pbrRes !== res) return; mats.applyPbr(pbr);
        const used: THREE.Texture[] = []; for (const m of Object.values(mats)) if (m instanceof THREE.MeshStandardMaterial) for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t && (t as THREE.CompressedTexture).isCompressedTexture) used.push(t);
        pbr.releaseCpu(renderer, used); }).catch(e => console.warn('PBR textures', e));
    }
    scene.traverse(o => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && !Array.isArray(m)) m.needsUpdate = true; });
  };
  const nav = new NavMesh(region.grid.x0, region.grid.z0, region.chunkSize, region.grid.nx, region.grid.nz,
    region.walkTypes.map(w => w.cost), region.walkTypes.map(w => w.height));
  const coarse = new CoarseGraph(region.coarse.nodes, region.coarse.edges);
  const chunks = new ChunkManager(region, new ChunkBuilder(mats), nav, {
    baseUrl: DATA + REGION_DIR, latencyMs: Number(params.get('latency') ?? 120),
    loadRadius: Number(params.get('loadRadius') ?? Q.load), unloadRadius: Number(params.get('unloadRadius') ?? Q.unload), maxConcurrent: 2,
  });
  scene.add(chunks.root);
  chunks.setGeneratedVisible(sim.settings.generated !== false);
  const interiors = new InteriorManager(region, nav, chunks, mats, DATA + REGION_DIR);
  scene.add(interiors.root);
  const towerLM = region.landmarks.find(l => l.kind === 'tower');
  let towerLod: THREE.Mesh | null = null; let towerKey: string | null = null;
  if (towerLM) { const gb = new GB(); buildTower(gb, null, towerLM.x, towerLM.z, false); towerLod = gb.mesh(mats.plain); if (towerLod) scene.add(towerLod); towerKey = chunks.keyAt(towerLM.x, towerLM.z); }

  // ---------- player ----------
  setLoad('กำลังโหลดโมเดลตัวละครและยานพาหนะ…');
  const models = params.get('models') === '0' ? null : await loadModels(import.meta.env.BASE_URL + 'models/');
  setVehicleModels(models); setPropModels(models?.props ?? null);
  const hero = new Character(models?.chars.get('player'));
  scene.add(hero.silhouette, hero.root);
  // coming from the province layer: arrive at the real coordinates we left it at (nearest walkable point)
  const atXZ = arriving && save?.at ? { x: (save.at.lon - region.origin.lon) * region.metresPerDeg.lon, z: -(save.at.lat - region.origin.lat) * region.metresPerDeg.lat, y: 0.15 } : null;
  const startPos = areaSave?.pos ?? atXZ ?? { x: region.start.x, z: region.start.z, y: 0.15 };
  const navi = new Navigator(nav, coarse, chunks, startPos);
  navi.heading = areaSave?.heading ?? Math.PI;
  const npcs = new NPCs(nav, interiors); npcs.max = Q.npcs; npcs.models = models; scene.add(npcs.root);
  const signals = new Signals(region.signals ?? []); scene.add(signals.root);
  const traffic = new Traffic(region.lanes ?? [], region.crossings ?? [], chunks, signals); traffic.max = Q.traffic; scene.add(traffic.root);
  const ferries = new Ferries(region.ferries ?? []); scene.add(ferries.root);
  nav.addOffs((region.ferries ?? []).map(f => ({ id: f.id, kind: 'ferry' as const, interior: 'ferry:' + f.id, ax: f.a.x, az: f.a.z, ay: 0.15, alevel: 0, bx: f.b.x, bz: f.b.z, by: 0.15, blevel: 0,
    cab: [0, 0] as [number, number], cost: f.len * 1.2, ta: null, tb: null })));
  const driveMap = new DriveMap(chunks);
  const vehicles = new Vehicles(region.transport, driveMap, traffic, signals); scene.add(vehicles.root);
  vehicles.restore(areaSave?.vehicles);
  const buses = new Buses(region.buses ?? [], traffic, signals); scene.add(buses.root);
  // ป้ายรถเมล์ (ตำแหน่งจาก OSM): เสา + ป้าย
  const shelterGeo = models?.props.get('bus_shelter');
  for (const L of region.buses ?? []) for (const st of L.stops) {
    if (shelterGeo) {
      // shelter (Blender model) opens towards the road; the waiting spot is under its roof
      // facing: perpendicular to the bus line at the stop, towards the road
      let bi = 0, bd = Infinity;
      for (let i = 0; i < L.pts.length - 1; i++) { const q = L.pts[i], r = L.pts[i + 1]; const mx = (q[0] + r[0]) / 2 - st.stopAt[0], mz = (q[1] + r[1]) / 2 - st.stopAt[1]; const dd = mx * mx + mz * mz; if (dd < bd) { bd = dd; bi = i; } }
      const tx = L.pts[bi + 1][0] - L.pts[bi][0], tz = L.pts[bi + 1][1] - L.pts[bi][1], tl = Math.hypot(tx, tz) || 1;
      let dx = -tz / tl, dz = tx / tl; if (dx * (st.stopAt[0] - st.x) + dz * (st.stopAt[1] - st.z) < 0) { dx = -dx; dz = -dz; }
      const d = 1;
      const m = new THREE.Mesh(shelterGeo, mats.plain); m.position.set(st.x - dx / d * 0.35, 0.15, st.z - dz / d * 0.35); m.rotation.y = Math.atan2(dx, dz);
      m.castShadow = true; m.receiveShadow = true; scene.add(m); continue;
    }
    const g = new THREE.Group(); g.position.set(st.x, 0.15, st.z);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.5, 6), new THREE.MeshStandardMaterial({ color: 0x2f6db5 })); post.position.y = 1.25; g.add(post);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.45, 0.05), new THREE.MeshStandardMaterial({ color: 0x2f6db5, emissive: 0x112244 })); plate.position.y = 2.45; g.add(plate);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.08, 1.4), new THREE.MeshStandardMaterial({ color: 0xd8dde2 })); roof.position.set(0.9, 2.3, 0.4); g.add(roof);
    scene.add(g);
  }
  type BusTrip = { line: string; from: number; to: number; phase: 'wait' | 'ride'; fare: number; then?: Destination };
  let busTrip: BusTrip | null = null;
  const standMesh = (() => {
    const st = region.transport?.stand; if (!st) return null;
    const g = new THREE.Group(); g.position.set(st.x, 0.15, st.z);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6), new THREE.MeshStandardMaterial({ color: 0x555555 })); post.position.y = 1.2; g.add(post);
    const { tex, aspect } = makeLabelTexture('วิน / ตุ๊กตุ๊ก', 'จุดเรียกรถ (สมมติ)');
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true, sizeAttenuation: false, transparent: true })); sp.scale.set(0.04 * aspect, 0.04, 1); sp.center.set(0.5, 0); sp.position.y = 2.5; g.add(sp);
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.5), new THREE.MeshStandardMaterial({ color: 0xf28c28 })); vest.position.set(0.6, 0.03, 0); g.add(vest);
    scene.add(g); return g;
  })();
  void standMesh;
  const audio = new Audio(); audio.enabled = sim.settings.sound !== false;

  // ---------- markers ----------
  const markerGroup = new THREE.Group(); scene.add(markerGroup);
  const destSprites: THREE.Sprite[] = [];
  const kindSub: Record<string, string> = { pier: 'ท่าเรือข้ามฟาก', landmark: 'แลนด์มาร์ก', station: 'ทางเข้าสถานี', shop: 'เดินเข้าร้านได้', rest: 'จุดพัก', market: 'เดินเข้าได้', restaurant: 'เดินเข้าร้านได้', office: 'เดินเข้าอาคารได้', bus: 'ป้ายรถเมล์ · เดินทางไปย่านอื่น', poi: 'สถานที่ (ภายนอก)' };
  for (const d of region.destinations) {
    const { tex, aspect } = makeLabelTexture(d.name, kindSub[d.kind] ?? '');
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false, transparent: true }));
    const h = 0.05; sp.scale.set(h * aspect, h, 1); sp.center.set(0.5, 0);
    sp.position.set(d.marker[0], d.kind === 'landmark' ? 12 : d.kind === 'station' ? 9.5 : d.kind === 'office' ? 12.5 : 6.2, d.marker[1]);
    sp.renderOrder = 30; sp.userData.dest = d; markerGroup.add(sp); destSprites.push(sp);
  }
  const ripple = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.42, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
  ripple.rotation.x = -Math.PI / 2; scene.add(ripple); let rippleT = 9;
  const ribbonMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false });
  const ribbon = new THREE.Mesh(new THREE.BufferGeometry(), ribbonMat); ribbon.renderOrder = 5; scene.add(ribbon);
  let ribbonPath: unknown = null;
  const rebuildRibbon = () => {
    const pts = navi.path; ribbonPath = pts; const pos: number[] = [], idx: number[] = [];
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], b = pts[k + 1]; const L = Math.hypot(b.x - a.x, b.z - a.z); if (L < 1e-3 || a.off) continue;
      const ux = (b.x - a.x) / L, uz = (b.z - a.z) / L, nx = -uz * 0.12, nz = ux * 0.12;
      for (let s = 0.4; s < L; s += 0.75) {
        const cx = a.x + ux * s, cz = a.z + uz * s; const y = a.y + (b.y - a.y) * (s / L) + 0.07; const o = pos.length / 3;
        pos.push(cx - ux * 0.16 - nx, y, cz - uz * 0.16 - nz, cx + ux * 0.16 - nx, y, cz + uz * 0.16 - nz, cx + ux * 0.16 + nx, y, cz + uz * 0.16 + nz, cx - ux * 0.16 + nx, y, cz - uz * 0.16 + nz);
        idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    ribbon.geometry.dispose(); ribbon.geometry = g;
  };
  const plates = new THREE.Group(); scene.add(plates);

  // ---------- debug overlay ----------
  const debugGroup = new THREE.Group(); debugGroup.visible = false; scene.add(debugGroup);
  {
    const pts: number[] = []; const g = region.grid, s = region.chunkSize;
    for (let i = 0; i <= g.nx; i++) pts.push(g.x0 + i * s, 0.3, g.z0, g.x0 + i * s, 0.3, g.z0 + g.nz * s);
    for (let j = 0; j <= g.nz; j++) pts.push(g.x0, 0.3, g.z0 + j * s, g.x0 + g.nx * s, 0.3, g.z0 + j * s);
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    debugGroup.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xff3366 })));
  }
  const navWire = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x00a0ff, transparent: true, opacity: 0.6, depthTest: false }));
  debugGroup.add(navWire);
  const rebuildNavWire = () => {
    const pts: number[] = [];
    for (const t of nav.tiles.values()) for (const tr of t.tris) {
      const o = 0.06;
      pts.push(tr.ax, tr.ay + o, tr.az, tr.bx, tr.by + o, tr.bz, tr.bx, tr.by + o, tr.bz, tr.cx, tr.cy + o, tr.cz, tr.cx, tr.cy + o, tr.cz, tr.ax, tr.ay + o, tr.az);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); navWire.geometry.dispose(); navWire.geometry = g;
  };

  // ---------- HUD + camera ----------
  const hud = new Hud(region, country, sim);
  hud.settings.quality = (sim.settings.quality as string) ?? 'auto'; hud.settings.sound = sim.settings.sound !== false;
  // สภาพอากาศ/เวลาตามจริงเป็นค่าเริ่มต้นบนเครื่องผู้เล่น (สคริปต์ทดสอบใช้แบบจำลองเพื่อให้ผลซ้ำได้ เว้นแต่ระบุ ?weather=live&time=real)
  const isAutomated = (navigator as unknown as { webdriver?: boolean }).webdriver === true;
  hud.settings.generated = sim.settings.generated !== false;
  hud.settings.weather = params.get('weather') ?? (sim.settings.weather as string) ?? (isAutomated ? 'auto' : 'live');
  hud.settings.time = params.get('time') ?? (sim.settings.time as string) ?? (isAutomated ? 'fast' : 'real');
  env.forced = hud.settings.weather as 'auto' | 'clear' | 'rain' | 'live';
  const geo = { lat: region.origin.lat, lon: region.origin.lon };
  const liveWx = new LiveWeather(geo.lat, geo.lon);
  liveWx.onUpdate = w => { env.live = w; };
  if (env.forced === 'live') liveWx.start();
  let timeMode = hud.settings.time as 'real' | 'fast';
  const syncRealTime = () => {
    // keep the day counter, move the clock to Thailand's real time (never backwards: a new day starts after midnight)
    const day0 = Math.floor(sim.minutes / 1440) * 1440, real = bangkokMinutes();
    let m = day0 + real; if (m < sim.minutes - 30) m += 1440; sim.minutes = m;
  };
  const applyTime = () => { sim.minutesPerSecond = timeMode === 'real' ? 1 / 60 : 1; if (timeMode === 'real') syncRealTime(); else env.sunReal = null; };
  applyTime();
  const rig = new CameraRig(camera, renderer.domElement);
  rig.blockers = () => {
    const out: THREE.Object3D[] = [...interiors.cameraBlockers()];
    if (rig.mode !== 'iso') out.push(...chunks.pickables().filter(o => !chunks.overheads().includes(o as THREE.Mesh)));
    return out;
  };
  const camMode = (save?.cam as CamMode) ?? (params.get('cam') as CamMode) ?? 'iso';
  rig.heading = navi.heading; rig.setMode(camMode); hud.setCamName(camMode); hud.settings.camera = camMode;
  if (camMode === 'iso' && innerWidth < 720) { rig.tDist = rig.dist = 21; rig.tPitch = rig.pitch = 0.95; }
  const cycleCam = () => { const order: CamMode[] = ['iso', 'third', 'first']; const m = order[(order.indexOf(rig.mode) + 1) % 3]; rig.setMode(m); hud.settings.camera = m; hud.setCamName(m); hud.toast('มุมกล้อง: ' + (m === 'iso' ? 'มุมเฉียงจากด้านบน' : m === 'third' ? 'บุคคลที่ 3' : 'บุคคลที่ 1'), 'info', 1400); return m; };
  hud.onCamMode = cycleCam;

  // cutaway: while indoors (not first person) outdoor buildings are clipped above the current floor so the room stays visible
  const cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
  const cutMats: THREE.Material[] = [mats.shopfront, mats.upper, mats.wall, mats.roof, mats.plain, mats.signs, mats.overhead, mats.glass, mats.foliage, mats.wire];
  let cutOn = false;
  const setCut = (on: boolean, y: number) => {
    if (on !== cutOn) { cutOn = on; for (const m of cutMats) { m.clippingPlanes = on ? [cutPlane] : null; m.needsUpdate = true; } }
    cutPlane.constant = on ? y : 1e6;
  };
  const flashAt = (x: number, y: number, z: number) => { ripple.position.set(x, y + 0.09, z); rippleT = 0; };
  const goDest = (d: Destination) => {
    if (vehicles.driving || vehicles.ride) { hud.toast('ลงจากรถก่อน แล้วค่อยเลือกจุดหมาย', 'warn'); return; }
    if (d.interior) {
      void interiors.ensure(d.interior).then(() => {
        if (d.interior === 'station' && !sim.inv.bts_ticket && !paidSide()) {
          const tm = interiors.interactables().find(a => a.interior === 'station' && a.act === 'ticket');
          if (tm) { hud.toast('ต้องมีบัตรโดยสารก่อนผ่านประตู — พาไปตู้จำหน่ายบัตร', 'info', 3500); pendingAct = tm; navi.moveTo({ x: tm.x, z: tm.z, y: tm.y, label: tm.label, snap: 1.2 }); return; }
        }
        flashAt(d.approach[0], d.y ?? 0.15, d.approach[1]); navi.moveTo({ x: d.approach[0], z: d.approach[1], y: d.y ?? 0.15, label: d.name, destId: d.id, snap: 2 });
      });
      return;
    }
    flashAt(d.approach[0], 0.15, d.approach[1]); navi.moveTo({ x: d.approach[0], z: d.approach[1], y: 0.15, label: d.name, destId: d.id, snap: 2 });
  };
  // ---------- วางแผนการเดินทาง: เดิน หรือ รถเมล์ (ถ้าเร็วกว่าชัดเจน) ----------
  const WALK_V = 2.0, BUS_V = 6.5, BUS_WAIT = 60;   // ค่าประมาณสำหรับเปรียบเทียบ
  type BusPlan = { L: NonNullable<typeof region.buses>[number]; i: number; j: number; walk1: number; ride: number; walk2: number; total: number };
  function busPlans(d: Destination): { walk: number; plans: BusPlan[] } {
    const sx = navi.pos.x, sz = navi.pos.z; const walk = Math.hypot(d.approach[0] - sx, d.approach[1] - sz) * 1.3 / WALK_V;
    const plans: BusPlan[] = [];
    for (const L of region.buses ?? []) for (let i = 0; i < L.stops.length; i++) for (let j = i + 1; j < L.stops.length; j++) {
      const a = L.stops[i], b = L.stops[j];
      const walk1 = Math.hypot(a.x - sx, a.z - sz) * 1.3 / WALK_V, walk2 = Math.hypot(d.approach[0] - b.x, d.approach[1] - b.z) * 1.3 / WALK_V, ride = (b.s - a.s) / BUS_V;
      plans.push({ L, i, j, walk1, ride, walk2, total: walk1 + BUS_WAIT + ride + walk2 });
    }
    plans.sort((p, q) => p.total - q.total);
    return { walk, plans: plans.filter(p => p.total < walk * 0.8 && p.ride > 40).slice(0, 2) };
  }
  let pendingBus: { plan: BusPlan; dest: Destination } | null = null;
  function goByBus(plan: BusPlan, dest: Destination) {
    const a = plan.L.stops[plan.i];
    pendingBus = { plan, dest };
    navi.moveTo({ x: a.x, z: a.z, y: 0.15, label: `ป้ายรถเมล์ ${a.name}`, snap: 2.5, onArrive: () => {
      if (!pendingBus) return; const pb = pendingBus; pendingBus = null;
      busTrip = { line: pb.plan.L.id, from: pb.plan.i, to: pb.plan.j, phase: 'wait', fare: BUS_FARE, then: pb.dest };
      hud.toast(`รอรถเมล์สาย ${pb.plan.L.ref.replace(' Shorts', '')} → ${pb.plan.L.stops[pb.plan.j].name}`, 'info', 3000);
    } });
  }
  const mins = (s: number) => `~${Math.max(1, Math.round(s / 60))} นาที`;
  hud.onDest = d => {
    if (d.interior || vehicles.driving || vehicles.ride || busTrip) { goDest(d); return; }
    const { walk, plans } = busPlans(d);
    if (!plans.length) { goDest(d); return; }
    hud.openList(`ไป ${d.name}`, [
      { label: '🚶 เดินไป', sub: `ประมาณ ${mins(walk)} (ระยะตรง × 1.3)`, btn: 'เดิน', fn: () => goDest(d) },
      ...plans.map(p => ({ label: `🚌 รถเมล์สาย ${p.L.ref.replace(' Shorts', '')}: ${p.L.stops[p.i].name} → ${p.L.stops[p.j].name}`, sub: `เดิน ${mins(p.walk1)} · รอรถ+นั่ง ${mins(BUS_WAIT + p.ride)} · เดินต่อ ${mins(p.walk2)} · ฿${BUS_FARE}`, right: mins(p.total), btn: 'ไปรถเมล์', disabled: sim.money < BUS_FARE, fn: () => goByBus(p, d) })),
    ], 'เวลาเป็นค่าประมาณจากระยะทางและรอบรถตัวอย่าง');
  };
  hud.onRun = on => { navi.run = on; };
  hud.onDebug = on => { debugGroup.visible = on; if (on) rebuildNavWire(); };
  hud.onCamera = a => { if (a === 'left') rig.rotate(0.5); else if (a === 'right') rig.rotate(-0.5); else if (a === 'in') rig.zoom(0.75); else if (a === 'out') rig.zoom(1.33); else rig.reset(); };
  hud.onMinimap = p => { flashAt(p.x, 0.15, p.z); navi.moveTo({ x: p.x, z: p.z, y: 0.15, label: 'จุดบนแผนที่', snap: 14 }); };
  hud.onJump = () => navi.jump();
  let joy = { x: 0, y: 0 };
  hud.onJoystick = (x, y) => { joy = { x, y }; audio.start(); };
  hud.onUseItem = id => { const it = sim.use(id); if (it) { hud.toast(`ใช้ ${it.name}`, 'ok', 1800); eatT = it.cat === 'goods' ? 0 : 2.5; } };
  hud.onOpen = () => { audio.start(); audio.click(); };
  hud.onSetting = (k, v) => {
    sim.settings[k] = v;
    if (k === 'sound') audio.setEnabled(!!v);
    if (k === 'generated') chunks.setGeneratedVisible(!!v);
    if (k === 'weather') { env.forced = v as 'auto' | 'clear' | 'rain' | 'live'; if (v === 'live') liveWx.start(); else liveWx.stop(); }
    if (k === 'time') { timeMode = v as 'real' | 'fast'; applyTime(); }
    if (k === 'camera') { rig.setMode(v as CamMode); hud.setCamName(v as string); }
    doSave(false);
  };
  hud.gfx = { preset: gfxPreset, values: G as unknown as Record<string, unknown> };
  hud.onGfx = (k, v) => {
    if (k === 'preset') { gfxPreset = v as GfxPreset | 'auto'; gfxOver = {}; }
    else (gfxOver as Record<string, unknown>)[k] = v;
    G = resolveGfx(gfxPreset, gfxOver, isTouch).g; hud.gfx = { preset: gfxPreset, values: G as unknown as Record<string, unknown> };
    sim.settings.gfxPreset = gfxPreset; (sim.settings as Record<string, unknown>).gfxOverrides = gfxOver; delete sim.settings.quality;
    applyGfx(); doSave(false);
  };

  // ---------- navigation events ----------
  const reasons: Record<string, string> = {
    unreachable: 'ไปไม่ถึงจุดนั้น — ลองเลือกจุดใหม่', 'no-walkable': 'ตรงนั้นไม่มีทางเดิน — ลองแตะทางเท้า พื้นในอาคาร หรือหน้าร้าน',
    water: 'ตรงนั้นเป็นแม่น้ำ/คลอง เดินไปไม่ได้ — ลองเลือกจุดใหม่', nomoney: 'เงินไม่พอจ่ายค่าเรือ',
  };
  const navEvents: { t: number; type: string; label: string; reason?: string; chunks?: string[]; phase?: string }[] = [];
  navi.onEvent = e => {
    navEvents.push({ t: performance.now(), type: e.type, label: 'target' in e ? e.target.label : '', reason: (e as { reason?: string }).reason, chunks: (e as { chunks?: string[] }).chunks, phase: (e as { phase?: string }).phase });
    if (e.type === 'fail') hud.toast(reasons[e.reason], 'warn', 3500);
    if (e.type === 'arrived') {
      if (e.target.destId) { hud.toast(`ถึงแล้ว: ${e.target.label} ✓`, 'ok', 3000); }
      if (pendingAct && Math.hypot(pendingAct.x - navi.pos.x, pendingAct.z - navi.pos.z) < 1.2) { const a = pendingAct; pendingAct = null; trigger(a); }
    }
    if (e.type === 'ferry') {
      const f = (region.ferries ?? []).find(x => x.id === e.off.id);
      if (e.phase === 'wait') hud.toast(`รอเรือข้ามฟากที่ท่า · ${f?.note ?? ''}`, 'info', 3500);
      if (e.phase === 'board') { audio.cash(); hud.toast(`ขึ้นเรือ จ่ายค่าเรือ ฿${f?.fare ?? 0} (ราคาตัวอย่าง)`, 'ok', 2500); ferries.stats.boardings++; }
      if (e.phase === 'alight') { audio.ding(); if (sim.complete(region.id === 'phrapradaeng' ? 'pp_ferry' : 'ferry')) hud.toast('ภารกิจสำเร็จ: นั่งเรือข้ามฟาก ✓ (+฿20)', 'ok'); }
    }
    if (e.type === 'preparing') hud.toast(`กำลังโหลดพื้นที่ตามเส้นทาง (${e.chunks.length} ส่วน) — เริ่มเดินไปก่อน`, 'info', 2400);
    if (e.type === 'elevator') {
      if (e.phase === 'open1' || e.phase === 'open2') audio.ding();
      if (e.phase === 'open2') { sim.complete('elevator') && hud.toast('ภารกิจสำเร็จ: ใช้ลิฟต์ ✓', 'ok'); }
    }
    rebuildRibbon();
  };
  let pendingAct: Interactable | null = null;
  navi.ferry = {
    boarding: (o, fwd) => ferries.boarding(o, fwd), arrived: (o, fwd) => ferries.arrived(o, fwd), deck: o => ferries.deck(o),
    pay: o => { const f = (region.ferries ?? []).find(x => x.id === o.id); const fare = f?.fare ?? 0; if (sim.money < fare) return false; sim.money -= fare; return true; },
  };
  const pedX = signals.pedCrossings().map(p => ({ ...p, w: (region.crossings ?? [])[p.crossing]?.[4] ?? 3.2 }));
  const inCross = (c: typeof pedX[number], x: number, z: number, pad: number) => {
    const dx = c.b[0] - c.a[0], dz = c.b[1] - c.a[1], L2 = dx * dx + dz * dz; const t = ((x - c.a[0]) * dx + (z - c.a[1]) * dz) / L2;
    if (t < -0.02 || t > 1.02) return false; return Math.hypot(c.a[0] + dx * t - x, c.a[1] + dz * t - z) < c.w / 2 + pad;
  };
  let pedWaits = 0;
  const pedHold = (x: number, z: number, path: { x: number; z: number }[], idx: number, who: 'player' | 'npc') => {
    for (const c of pedX) {
      if (Math.hypot((c.a[0] + c.b[0]) / 2 - x, (c.a[1] + c.b[1]) / 2 - z) > 30 || inCross(c, x, z, 0.4)) continue;
      // does the path enter this crossing within the next 2.5 m?
      let px = x, pz = z, acc = 0;
      for (let k = idx; k < path.length && acc < 2.5; k++) {
        const q = path[k]; const L = Math.hypot(q.x - px, q.z - pz);
        for (let s = 0.25; s <= L && acc + s < 2.5; s += 0.25) { const sx = px + (q.x - px) * s / L, sz = pz + (q.z - pz) * s / L; if (inCross(c, sx, sz, 0)) { if (!signals.walk(c.sig, c.phase)) { if (who === 'player') pedWaits++; return true; } return false; } }
        acc += L; px = q.x; pz = q.z;
      }
    }
    return false;
  };
  navi.hold = (x, z, path, idx) => navi.groundY <= 1 && pedHold(x, z, path, idx, 'player');
  npcs.hold = (x, z, path, idx) => pedHold(x, z, path, idx, 'npc');
  {
    const kindOf: Record<string, 'commute' | 'food' | 'worship' | 'leisure' | 'pier'> = { bts: 'commute', shop: 'food', restaurant: 'food', market: 'food', shrine: 'worship', chedi: 'worship', rest: 'leisure', tower: 'leisure', pier: 'pier', pier_w: 'pier' };
    npcs.pois = region.destinations.filter(d => kindOf[d.id]).map(d => ({ id: d.id, name: d.name, x: d.approach[0], z: d.approach[1], kind: kindOf[d.id] }));
  }
  interiors.onDoor = (kind, ext) => { if (ext && kind === 'slide') audio.chime(); };

  // ---------- interactions ----------
  let eatT = 0, actT = 0; let sittingAct: Interactable | null = null; let serveT = -1;
  const queueNo = () => 'A' + String(Math.floor(10 + Math.random() * 89)).padStart(3, '0');
  function trigger(a: Interactable) {
    audio.start(); actT = 0.6;
    switch (a.act) {
      case 'shop': hud.openShop(a.label, a.items ?? 'snacks', it => { sim.addBasket(it.id); hud.toast(`หยิบ ${it.name} ใส่ตะกร้า`, 'info', 1400); }); break;
      case 'pay': hud.openPay(() => { const r = sim.pay(); if (r.ok) { audio.cash(); hud.toast(`จ่ายเงิน ฿${r.total} แล้ว · ของอยู่ในกระเป๋า`, 'ok'); hud.say('พนักงานแคชเชียร์', 'ขอบคุณค่ะ ยินดีต้อนรับอีกครั้งนะคะ'); if (r.items.length) checkQuests(); } else hud.toast(r.total ? 'เงินไม่พอ' : 'ตะกร้าว่าง', 'warn'); }); break;
      case 'order': hud.openMenu(it => { if (sim.orderFood(it.id)) { audio.cash(); hud.toast(`สั่ง ${it.name} (฿${it.price}) แล้ว — ไปนั่งที่โต๊ะได้เลย`, 'ok', 3500); hud.say('พนักงานรับออเดอร์', 'ได้ค่ะ นั่งรอที่โต๊ะได้เลยนะคะ'); } else hud.toast('เงินไม่พอ', 'warn'); }); break;
      case 'sit': {
        if (!a.seat) break;
        const fy = interiors.data(a.interior)?.ys[a.level] ?? a.y;
        navi.sit(a.id, a.seat[0], a.seat[1], fy + 0.46, a.face ?? 0); sittingAct = a;
        hud.toast('นั่งพัก (ขยับเพื่อลุก) · พลังงานค่อย ๆ เพิ่ม', 'info', 2000);
        if (sim.order && !sim.served && a.interior === 'restaurant') serveT = 3;
        break;
      }
      case 'wash': sim.needs.hygiene = Math.min(100, sim.needs.hygiene + 35); hud.toast('ล้างมือแล้ว · ความสะอาด +35', 'ok'); break;
      case 'queue': hud.toast(`ได้บัตรคิว ${queueNo()} · เชิญนั่งรอเรียกที่เก้าอี้`, 'ok', 3000); sim.needs.happy = Math.min(100, sim.needs.happy + 2); break;
      case 'service': { const n = npcs.nearest(a.x, a.z, a.y, 3); if (n) { hud.say(n.name, n.lines[Math.floor(Math.random() * n.lines.length)]); n.talkT = 4; } break; }
      case 'elevator': {
        const floors = a.floors ?? []; const cur = navi.level;
        hud.openElevator(floors, cur, f => {
          const o = (a.off ?? []).find(o => (o.alevel === cur && o.blevel === f) || (o.blevel === cur && o.alevel === f));
          if (!o || !navi.rideElevator(o, f)) hud.toast('ยืนหน้าลิฟต์ก่อน แล้วเลือกชั้นอีกครั้ง', 'warn');
        });
        break;
      }
      case 'ticket': {
        const it = itemById('bts_ticket')!;
        hud.openList('ตู้จำหน่ายบัตรโดยสาร', [{ label: it.name, sub: `${region.id === 'samrong' ? 'สำโรง → ปากน้ำ' : 'ปากน้ำ → สำโรง'} (ราคาตัวอย่างในเกม ไม่ใช่ค่าโดยสารจริง)`, right: '฿' + it.price, btn: 'ซื้อ', fn: () => {
          if (sim.money < it.price) { hud.toast('เงินไม่พอ', 'warn'); return; }
          sim.money -= it.price; sim.inv.bts_ticket = (sim.inv.bts_ticket ?? 0) + 1; audio.cash(); hud.toast('ได้บัตรโดยสารแล้ว · แตะผ่านประตูอัตโนมัติ แล้วขึ้นบันไดไปชานชาลา', 'ok', 3500);
        } }], 'ราคาบัตรเป็นค่าตัวอย่าง ไม่ใช่อัตราค่าโดยสารจริง');
        break;
      }
      case 'buy': {
        // ตลาด: ซื้อจากแม่ค้าได้ทันที (ไม่ต้องไปจ่ายที่เคาน์เตอร์)
        const buy = (it: { id: string; name: string; price: number }) => {
          if (sim.money < it.price) { hud.toast('เงินไม่พอ', 'warn'); return; }
          sim.money -= it.price; sim.inv[it.id] = (sim.inv[it.id] ?? 0) + 1; audio.cash();
          const n = npcs.nearest(a.x, a.z, a.y, 3.5); if (n) { hud.say(n.name, 'ขอบใจจ้า'); n.talkT = 3; }
          hud.toast(`ซื้อ ${it.name} ฿${it.price} · อยู่ในกระเป๋า`, 'ok', 1800);
          if (sim.complete('market')) hud.toast('ภารกิจสำเร็จ: ซื้อของที่ตลาดสด ✓ (+฿20)', 'ok');
        };
        hud.openShop(a.label + ' (ราคาตัวอย่าง)', a.items ?? 'market_veg', it => buy(it), 'buy');
        break;
      }
      case 'pray': {
        actT = 2.5; sim.needs.happy = Math.min(100, sim.needs.happy + 10); audio.ding();
        hud.toast('ไหว้ขอพรแล้ว 🙏 · ความสุข +10', 'ok', 2500);
        if (region.id === 'phrapradaeng') { if (sim.complete('pp_shrine')) hud.toast('ภารกิจสำเร็จ: ไหว้ศาลเจ้าพ่อหลักเมืองพระประแดง ✓ (+฿20)', 'ok'); }
        else if (sim.complete('shrine')) hud.toast('ภารกิจสำเร็จ: ไหว้ขอพรที่ศาลหลักเมือง ✓ (+฿20)', 'ok');
        break;
      }
      case 'donate': {
        hud.openList('ตู้บริจาค', [20, 50, 100].map(v => ({ label: `ทำบุญ ฿${v}`, btn: 'บริจาค', disabled: sim.money < v, fn: () => { sim.money -= v; sim.needs.happy = Math.min(100, sim.needs.happy + Math.round(v / 10)); audio.cash(); hud.toast(`ทำบุญ ฿${v} แล้ว · ความสุข +${Math.round(v / 10)}`, 'ok'); } })), 'เงินในเกม ไม่ใช่การบริจาคจริง');
        break;
      }
      case 'talk': break;
    }
  }
  // ---------- vehicles: drive your own / call a ride ----------
  function enterVehicle(id: string) {
    const v = vehicles.list.find(x => x.id === id); if (!v || vehicles.driving || vehicles.ride) return false;
    navi.cancel(); if (navi.seat) navi.standUp();
    vehicles.enter(v); driveStart = vehicles.stats.distance; redAtStart = vehicles.stats.redLights;
    hud.toast(`${v.kind === 'moto' ? 'ขี่' : 'ขับ'}${v.name} · ${hud.touch ? 'จอยสติ๊ก: ขึ้น=เร่ง ลง=เบรก/ถอย ซ้ายขวา=เลี้ยว' : 'W เร่ง · S เบรก/ถอย · A/D เลี้ยว · F ลงจากรถ'} · ขับชิดซ้าย`, 'info', 5000);
    audio.click(); return true;
  }
  function exitVehicle() {
    if (!vehicles.driving) return false;
    if (Math.abs(vehicles.v) > 1.5) { hud.toast('จอดให้สนิทก่อนลงจากรถ', 'warn', 1800); return false; }
    const v = vehicles.driving; const side = v.kind === 'car' ? 1.6 : 0.9;
    // step off on the kerb side (left of the driver), else the nearest walkable spot
    const lx = Math.cos(v.h), lz = -Math.sin(v.h);
    const n = nav.nearest(v.x + lx * side, v.z + lz * side, 10, 0.15, 1.0) ?? nav.nearest(v.x, v.z, 25, 0.15, 1.0);
    if (!n) { hud.toast('ลงตรงนี้ไม่ได้ — ขยับรถไปใกล้ทางเท้า', 'warn'); return false; }
    vehicles.exit(); navi.place(n.x, n.z, n.y); navi.heading = v.h;
    hud.toast(`จอด${v.name}แล้ว · ตำแหน่งรถถูกบันทึก`, 'ok', 2200); doSave(false); return true;
  }
  hud.onExitVehicle = () => { if (vehicles.driving) exitVehicle(); };
  const rideDests = () => region.destinations.filter(d => !d.interior);
  function openRides() {
    const st = region.transport?.stand; if (!st) return;
    const rows: Parameters<typeof hud.openList>[1] = [];
    for (const d of rideDests()) {
      const r = vehicles.route(st.x, st.z, d.approach[0], d.approach[1]);
      if (!r || Math.hypot(d.approach[0] - st.x, d.approach[1] - st.z) < 40) continue;
      for (const kind of ['moto', 'tuktuk'] as const) {
        const fare = Vehicles.fare(kind, r.len);
        rows.push({ label: `${kind === 'moto' ? 'วินมอเตอร์ไซค์' : 'ตุ๊กตุ๊ก'} → ${d.name}`, sub: `ระยะทางบนถนน ~${Math.round(r.len)} ม.`, right: '฿' + fare, btn: 'เรียก', disabled: sim.money < fare,
          fn: () => startRide(kind, d.id) });
      }
    }
    hud.openList('เรียกวิน / ตุ๊กตุ๊ก', rows, 'จุดเรียกรถและค่าโดยสารเป็นตัวอย่างในเกม · รถวิ่งตามเลนถนนจาก OSM หยุดไฟแดงและทางม้าลาย · จุดหมายที่ไม่มีถนนรถเข้าถึงจะไม่แสดง');
  }
  // ---------- รถเมล์ ----------
  const BUS_FARE = 8;   // ราคาตัวอย่าง
  function stopNear(x: number, z: number, r = 3) {
    for (const L of region.buses ?? []) L.stops.forEach((st, i) => { if (Math.hypot(st.x - x, st.z - z) < r && i < L.stops.length - 1) found.push({ L, i }); });
    return found.splice(0);
  }
  const found: { L: NonNullable<typeof region.buses>[number]; i: number }[] = [];
  function openBus(x: number, z: number) {
    const rows: Parameters<typeof hud.openList>[1] = [];
    for (const { L, i } of stopNear(x, z)) for (let j = i + 1; j < L.stops.length; j++) {
      rows.push({ label: `สาย ${L.ref.replace(' Shorts', '')} → ${L.stops[j].name}`, sub: `${L.name} · ${j - i} ป้าย`, right: '฿' + BUS_FARE, btn: 'รอรถ', disabled: sim.money < BUS_FARE,
        fn: () => { navi.cancel(); busTrip = { line: L.id, from: i, to: j, phase: 'wait', fare: BUS_FARE }; hud.toast(`รอรถเมล์สาย ${L.ref.replace(' Shorts', '')} ที่ป้าย ${L.stops[i].name}`, 'info', 3000); } });
    }
    hud.openList('ป้ายรถเมล์', rows, (region.buses?.[0]?.note ?? '') + ' · ขยับตัวเพื่อยกเลิกการรอ');
  }
  function updateBusTrip() {
    if (!busTrip) return;
    const L = (region.buses ?? []).find(b => b.id === busTrip!.line)!;
    if (busTrip.phase === 'wait') {
      if (buses.dwelling(L.id, busTrip.from)) {
        if (sim.money < busTrip.fare) { hud.toast('เงินไม่พอจ่ายค่ารถ', 'warn'); busTrip = null; return; }
        sim.money -= busTrip.fare; audio.cash(); buses.stats.boardings++; busTrip.phase = 'ride'; navi.cancel();
        hud.toast(`ขึ้นรถเมล์ จ่าย ฿${busTrip.fare} (ราคาตัวอย่าง)`, 'ok', 2000);
      }
    } else if (busTrip.phase === 'ride') {
      const r = buses.run(L.id);
      if (r && r.state !== 'gap') { const [x, z, h] = buses.at(r, r.s); navi.pos.x = x; navi.pos.z = z; navi.heading = h; navi.y = navi.groundY = 0.15; navi.speed = r.v; }
      if (buses.dwelling(L.id, busTrip.to)) {
        const st = L.stops[busTrip.to]; const then = busTrip.then; navi.place(st.x, st.z, 0.15); busTrip = null; audio.ding();
        if (then) setTimeout(() => goDest(then), 300);
        hud.toast(`ลงรถที่ป้าย ${st.name}`, 'ok', 2500);
        if (sim.complete('bus')) hud.toast('ภารกิจสำเร็จ: นั่งรถเมล์ ✓ (+฿20)', 'ok');
      } else if (!r || r.state === 'gap') { const st = L.stops[L.stops.length - 1]; navi.place(st.x, st.z, 0.15); busTrip = null; }
    }
  }
  function startRide(kind: 'moto' | 'tuktuk', destId: string) {
    const st = region.transport?.stand; const d = region.destinations.find(x => x.id === destId);
    if (!st || !d || vehicles.ride || vehicles.driving) return false;
    const r = vehicles.route(st.x, st.z, d.approach[0], d.approach[1]); if (!r) { hud.toast('ไม่มีเส้นทางรถไปจุดนั้น', 'warn'); return false; }
    const fare = Vehicles.fare(kind, r.len); if (sim.money < fare) { hud.toast('เงินไม่พอ', 'warn'); return false; }
    sim.money -= fare; audio.cash(); navi.cancel(); if (navi.seat) navi.standUp();
    vehicles.startRide(kind, r, { x: d.approach[0], z: d.approach[1], label: d.name, id: d.id }, fare);
    hud.say(kind === 'moto' ? 'พี่วิน' : 'คนขับตุ๊กตุ๊ก', `${d.name} ${fare} บาทครับ ขึ้นได้เลย`);
    return true;
  }
  vehicles.onRideEnd = R => {
    const [x, z, h] = vehicles.rideAt(R.len);
    const lx = Math.cos(h), lz = -Math.sin(h);
    const n = nav.nearest(x + lx * 2, z + lz * 2, 12, 0.15, 1.0) ?? nav.nearest(x, z, 30, 0.15, 1.0);
    vehicles.endRide();
    if (n) navi.place(n.x, n.z, n.y);
    if (sim.complete('ride')) hud.toast('ภารกิจสำเร็จ: นั่งวิน/ตุ๊กตุ๊ก ✓ (+฿20)', 'ok');
    hud.toast(`ถึงแล้ว — ลงรถ เดินต่อไป ${R.dest.label}`, 'ok', 3000);
    const d = region.destinations.find(x => x.id === R.dest.id); if (d) goDest(d);
  };
  vehicles.warn = t => hud.toast(t, 'warn', 2600);
  let driveStart = 0, redAtStart = 0;
  // ---------- station fare gates ----------
  const stationU = (x: number, z: number) => { const S = interiors.data('station')?.station; if (!S) return 0; return ((x - S.c[0]) * S.u[0] + (z - S.c[1]) * S.u[1] - (S.gateU ?? 0)) * (S.side ?? 1); };
  const paidSide = () => { const ins = interiors.inside; return !!ins && ins.id === 'station' && (ins.level === 2 || (ins.level === 1 && stationU(navi.pos.x, navi.pos.z) < 0)); };
  let lastUnpaid: { x: number; z: number; y: number } | null = null; let prevU = 1; let ticketUsed = false;
  function checkGates() {
    const ins = interiors.inside;
    if (!ins || ins.id !== 'station' || ins.level !== 1) { if (!ins || ins.id !== 'station') ticketUsed = false; return; }
    const u = stationU(navi.pos.x, navi.pos.z);
    if (u > 0.6) lastUnpaid = { x: navi.pos.x, z: navi.pos.z, y: navi.groundY };
    if (prevU >= 0 && u < 0) {
      if (ticketUsed) { /* already inside the paid area this trip */ }
      else if (sim.inv.bts_ticket) { sim.inv.bts_ticket--; if (!sim.inv.bts_ticket) delete sim.inv.bts_ticket; ticketUsed = true; audio.ding(); hud.toast('แตะบัตรผ่านประตูแล้ว ✓', 'ok', 1600); }
      else if (lastUnpaid) { navi.cancel(); navi.place(lastUnpaid.x, lastUnpaid.z, lastUnpaid.y); hud.toast('ประตูไม่เปิด — ซื้อบัตรที่ตู้จำหน่ายบัตรก่อน', 'warn', 3000); prevU = 1; return; }
    }
    prevU = u;
  }
  function nearestAct(): { label: string; run: () => void } | null {
    if (vehicles.driving) return { label: 'ลงจากรถ / จอด', run: () => exitVehicle() };
    if (vehicles.ride) return null;
    if (navi.status === 'elevator' || navi.status === 'sitting') return null;
    // on a walk-in BTS platform while a train is standing: board it to the other modelled station on the line (Pak Nam ↔ Samrong)
    const btsNext = region.id === 'paknam' ? 'samrong' : region.id === 'samrong' ? 'paknam' : null;
    if (btsNext && interiors.inside?.id === 'station' && interiors.inside.level === 2 && interiors.trainInfo.some(t => t.state === 'dwell'))
      return { label: `ขึ้นรถไฟ BTS ไปสถานี${btsNext === 'samrong' ? 'สำโรง' : 'ปากน้ำ'}`, run: () => void startTrainRide(btsNext) };
    // Samrong: the BTS stairs take you back to Pak Nam
    if (region.id === 'samrong' && !interiors.inside && Math.hypot(region.start.x - navi.pos.x, region.start.z - navi.pos.z) < 4)
      return { label: 'ขึ้น BTS กลับปากน้ำ', run: () => hud.onTravel('paknam') };
    if (!interiors.inside && navi.groundY < 1) {
      const v = vehicles.nearest(navi.pos.x, navi.pos.z, 2.6);
      if (v) return { label: `${v.kind === 'moto' ? 'ขี่' : 'ขับ'}: ${v.name}`, run: () => enterVehicle(v.id) };
      const st = region.transport?.stand;
      const dStand = st ? Math.hypot(st.x - navi.pos.x, st.z - navi.pos.z) : 1e9;
      const bs = busTrip ? [] : stopNear(navi.pos.x, navi.pos.z);
      const dBus = bs.length ? Math.hypot(bs[0].L.stops[bs[0].i].x - navi.pos.x, bs[0].L.stops[bs[0].i].z - navi.pos.z) : 1e9;
      if (bs.length && dBus <= dStand) return { label: `ป้ายรถเมล์ ${bs[0].L.stops[bs[0].i].name}: รอรถ`, run: () => openBus(navi.pos.x, navi.pos.z) };
      if (st && dStand < 3) return { label: 'เรียกวินมอเตอร์ไซค์ / ตุ๊กตุ๊ก', run: () => openRides() };
    }
    let best: Interactable | null = null, bd = 1.45;
    for (const a of interiors.interactables()) {
      const d = Math.hypot(a.x - navi.pos.x, a.z - navi.pos.z);
      if (d < bd && Math.abs(a.y - navi.groundY) < 1.0) { bd = d; best = a; }
    }
    const n = npcs.nearest(navi.pos.x, navi.pos.z, navi.groundY, 2.0);
    if (n && (!best || Math.hypot(n.x - navi.pos.x, n.z - navi.pos.z) < bd)) return { label: `คุยกับ${n.name}`, run: () => { hud.say(n.name, n.lines[Math.floor(Math.random() * n.lines.length)]); n.talkT = 4; sim.needs.happy = Math.min(100, sim.needs.happy + 1); } };
    if (!best) return null;
    const verb: Record<string, string> = { shop: 'เลือกสินค้า: ', pay: 'จ่ายเงิน: ', order: 'สั่งอาหาร: ', sit: 'นั่ง: ', wash: 'ล้างมือ: ', queue: 'กดบัตรคิว: ', service: 'ติดต่อ: ', elevator: 'เรียกลิฟต์: ', ticket: 'ซื้อบัตร: ', buy: 'ซื้อของ: ', pray: '', donate: 'ทำบุญ: ' };
    const a = best; return { label: (verb[a.act] ?? '') + a.label, run: () => trigger(a) };
  }
  hud.onInteract = () => { const a = nearestAct(); if (a) a.run(); };

  let platformHint = false;
  function checkQuests() {
    const ins = interiors.inside;
    if (ins?.id === 'restaurant' && ins.level >= 1 && sim.complete('upstairs')) hud.toast('ภารกิจสำเร็จ: ขึ้นชั้น 2 ร้านอาหาร ✓ (+฿20)', 'ok');
    if (ins?.id === 'office' && ins.level >= 2 && sim.complete('top')) hud.toast('ภารกิจสำเร็จ: ถึงชั้น 3 ที่ว่าการอำเภอ ✓ (+฿20)', 'ok');
    if (region.id === 'samrong' && ins?.id === 'market' && sim.complete('samrong_market')) hud.toast('ภารกิจสำเร็จ: เดินเข้าตลาดสดสำโรง ✓ (+฿20)', 'ok');
    if (ins?.id === 'school' && ins.level >= 2 && sim.complete('classroom')) hud.toast('ภารกิจสำเร็จ: ถึงห้องเรียนชั้น 3 ✓ (+฿20)', 'ok');
    if (sim.visited.has('college') && sim.complete('college')) hud.toast('ภารกิจสำเร็จ: ถึงวิทยาลัยเทคนิคสมุทรปราการ ✓ (+฿20)', 'ok');
    for (const d of region.destinations) {
      const near = Math.hypot(d.approach[0] - navi.pos.x, d.approach[1] - navi.pos.z) < 6 || (ins && d.building && interiors.data(ins.id)?.building === d.building);
      if (near && sim.visit(d.id)) hud.toast(`📒 สะสมสถานที่: ${d.name}`, 'ok', 2500);
    }
    if (region.id === 'phrapradaeng') {
      if (sim.visited.has('wat_st') && sim.complete('pp_wat')) hud.toast('ภารกิจสำเร็จ: ถึงวัดทรงธรรมวรวิหาร ✓ (+฿20)', 'ok');
      if (sim.visited.has('fort_plf') && sim.complete('pp_fort')) hud.toast('ภารกิจสำเร็จ: ถึงป้อมแผลงไฟฟ้า ✓ (+฿20)', 'ok');
      if (ins?.id === 'restaurant' && sim.complete('pp_eat')) hud.toast('ภารกิจสำเร็จ: เข้าร้านก๋วยเตี๋ยวกลางเมืองพระประแดง ✓ (+฿20)', 'ok');
    }
    if (sim.visited.has('tower') && sim.complete('tower')) hud.toast('ภารกิจสำเร็จ: ถึงหอชมเมือง ✓ (+฿20)', 'ok');
    if (ins?.id === 'station' && ins.level === 2) {
      if (region.id === 'paknam' && sim.complete('platform')) hud.toast('ภารกิจสำเร็จ: ถึงชานชาลา BTS ✓ (+฿20)', 'ok');
      if (!platformHint) { platformHint = true; const n = interiors.trainInfo.find(t => t.state === 'none'); hud.toast(`ชานชาลา — รถไฟ (ภาพจำลอง) จอดตามรอบ · เมื่อรถเข้าจอด กด “ขึ้นรถไฟ” เพื่อไปสถานี${region.id === 'samrong' ? 'ปากน้ำ' : 'สำโรง'}${n ? ` · ขบวนถัดไป ~${Math.round(n.next)} วิ` : ''}`, 'info', 6000); }
    } else platformHint = false;
    if (vehicles.driving?.kind === 'moto' && vehicles.stats.distance - driveStart > 200 && vehicles.stats.redLights === redAtStart && sim.complete('drive')) hud.toast('ภารกิจสำเร็จ: ขี่มอเตอร์ไซค์ 200 ม. ✓ (+฿20)', 'ok');
  }

  // ---------- save / load ----------
  let traveling = false;   // after a travel save the page is navigating away: don't overwrite that save
  const doSave = (show = true) => {
    if (traveling) return false;
    let pos = { x: navi.pos.x, z: navi.pos.z, y: navi.seat ? navi.seat.stand.y : navi.groundY };
    if (vehicles.driving || vehicles.ride || busTrip?.phase === 'ride') { const n = nav.nearest(navi.pos.x, navi.pos.z, 25, 0.15, 1.0); if (n) pos = { x: n.x, z: n.z, y: n.y }; }
    const ok = sim.save({ area: AREA, pos, heading: navi.heading, inside: vehicles.driving || vehicles.ride ? null : interiors.inside?.id ?? null, cam: rig.mode, vehicles: vehicles.snapshot() });
    if (show) hud.toast(ok ? 'บันทึกแล้ว 💾' : 'บันทึกไม่ได้ (เบราว์เซอร์ไม่อนุญาตพื้นที่เก็บ)', ok ? 'ok' : 'warn', 1800);
    return ok;
  };
  hud.onSave = () => doSave(true);
  hud.onLoad = () => { location.reload(); };
  hud.onMeasure = (a, b) => { const r = coarse.route(a, b); if (!r || r.length < 2) return null; let L = 0; for (let i = 1; i < r.length; i++) L += Math.hypot(r[i].x - r[i - 1].x, r[i].z - r[i - 1].z); return L + Math.hypot(r[0].x - a.x, r[0].z - a.z) + Math.hypot(b.x - r[r.length - 1].x, b.z - r[r.length - 1].z); };
  hud.onWeatherInfo = () => {
    const w = env.live, mode = env.forced;
    const rows: string[] = [];
    if (w) {
      const t = new Date(w.fetchedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
      rows.push(`${w.desc} · ${w.tempC.toFixed(1)}°C (รู้สึกเหมือน ${w.feelsC.toFixed(1)}°C)`, `ความชื้น ${Math.round(w.humidity)}% · เมฆ ${Math.round(w.cloud)}% · ฝน ${w.precipMm} มม./ชม.`,
        `ลม ${Math.round(w.windKmh)} กม./ชม. จากทิศ ${Math.round(w.windDir)}°`, `พิกัด ${w.lat.toFixed(4)}, ${w.lon.toFixed(4)} · ข้อมูลเวลา ${w.time} · ดึงเมื่อ ${t} น. (อัปเดตทุก 10 นาที)`);
    } else rows.push(liveWx.error ? `ดึงข้อมูลไม่สำเร็จ (${liveWx.error}) — ใช้สภาพอากาศจำลองแทน` : 'ยังไม่ได้ดึงข้อมูล (เลือก “ตามจริงตอนนี้” ในตั้งค่า)');
    const src = w?.source === 'google' ? 'Google Weather API (ผ่านเซิร์ฟเวอร์ของเกม)' : 'Open-Meteo.com (ข้อมูลพยากรณ์จากหน่วยงานอุตุนิยมวิทยาหลายประเทศ, CC BY 4.0)';
    hud.openText('สภาพอากาศจริง', rows.join('\n'), `โหมด: ${mode === 'live' ? 'ตามจริง' : 'จำลอง'} · ที่มา: ${src}. ` +
      (w?.source === 'google' ? '' : 'ค่าอาจต่างจากที่ Google แสดงเล็กน้อยเพราะคนละแหล่งข้อมูล — ถ้าตั้ง GOOGLE_MAPS_API_KEY บนเซิร์ฟเวอร์ เกมจะใช้ Google Weather API แทน') +
      ` · เวลาในเกม: ${timeMode === 'real' ? 'ตามเวลาจริง (ดวงอาทิตย์ตามตำแหน่งจริง)' : 'เร่ง'}`);
  };
  /** fixed camera (photo mode / before-after screenshots from the same viewpoint) */
  let camOverride: number[] | null = null;
  // ---------- นั่งรถไฟระหว่างสถานี (ฉากจาก OSM) แล้วลงที่ชานชาลาปลายทาง ----------
  let ride: TrainRide | null = null; let rideLoading = false; let corridor: CorridorData | null = null;
  async function startTrainRide(to: string) {
    if (ride || rideLoading) return;
    rideLoading = true; navi.cancel(); hud.toast('ขึ้นรถไฟแล้ว — กำลังโหลดวิวระหว่างทาง…', 'info', 2500);
    try { corridor ??= await fetch(DATA + 'corridor/e19_e15.json').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }) as CorridorData; }
    catch (e) { rideLoading = false; hud.toast('โหลดวิวระหว่างทางไม่สำเร็จ — เดินทางตรงไปสถานีปลายทาง', 'warn', 3000); hud.onTravel(to, 'platform'); return; }
    rideLoading = false;
    const r = new TrainRide(corridor, mats, region.id === 'paknam' ? 'E19' : 'E15',
      { background: scene.background as THREE.Color | THREE.Texture | null, fogColor: fog.color.clone(), daylight: Math.max(0.15, (1 - env.night) * (1 - env.cloud * 0.35)) });
    r.onStop = () => audio.ding();
    r.onDone = () => { hud.root.style.display = ''; hud.onTravel(to, 'platform'); };
    hud.root.style.display = 'none'; ride = r;
  }
  // เดินทางข้ามย่าน: จ่ายค่าโดยสาร เดินเวลาในเกม บันทึก แล้วโหลดย่านใหม่ (มาถึงที่จุดเริ่มต้นของย่านนั้น)
  hud.onTravel = (id, via) => {
    const t = hud.travelInfo(id), city = country.cities.find(c => c.id === id);
    if (!city || !AREAS.includes(id)) return;
    const fare = via === 'platform' ? 0 : t.fare;     // from the platform the ticket was already bought at the machine
    if (sim.money < fare) { hud.toast(`เงินไม่พอค่าเดินทาง (฿${fare})`, 'warn'); return; }
    if (vehicles.driving) vehicles.exit?.();
    sim.money -= fare; if (timeMode !== 'real') sim.minutes += t.minutes;     // real-time mode: the clock is the real clock
    if (id === 'bangpu') sim.complete('travel');
    if (id === 'phrapradaeng') sim.complete('pp_travel');
    if (id === 'samrong' && via === 'platform') sim.complete('bts_trip');
    if (id === 'paknam' && via === 'platform') sim.complete('samrong_bts');
    doSave(false);
    // the next area starts at its arrival point: mark the save as being in the new area without a position there
    try { const d = JSON.parse(localStorage.getItem('platoo-save-v2') ?? 'null'); if (d) { d.area = id; d.arrive = via === 'platform' ? 'platform' : true; if (d.areas) delete d.areas[id]; localStorage.setItem('platoo-save-v2', JSON.stringify(d)); } } catch { /* ignore */ }
    traveling = true;
    location.href = location.pathname + '?area=' + id + (params.get('quality') ? '&quality=' + params.get('quality') : '');
  };
  hud.onProvince = () => {
    doSave(false);
    const lat = region.origin.lat - navi.pos.z / region.metresPerDeg.lat, lon = region.origin.lon + navi.pos.x / region.metresPerDeg.lon;
    try { const d = JSON.parse(localStorage.getItem('platoo-save-v2') ?? 'null'); if (d) { d.area = 'province'; d.at = { lat, lon }; localStorage.setItem('platoo-save-v2', JSON.stringify(d)); } } catch { /* ignore */ }
    traveling = true; location.href = location.pathname + '?area=province';
  };
  hud.onNewGame = () => { Sim.clearSave(); location.href = location.pathname + '?fresh=1'; };
  setInterval(() => doSave(false), 20000);
  addEventListener('pagehide', () => { if (!traveling) doSave(false); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && !traveling) doSave(false); });

  // ---------- tap / click ----------
  const ray = new THREE.Raycaster();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.1);
  function tapAt(cx: number, cy: number, dry = false): string {
    const ndc = new THREE.Vector2(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera); ray.far = Infinity;
    const sh = ray.intersectObjects(destSprites, false)[0];
    if (sh) { if (!dry) goDest(sh.object.userData.dest); return 'dest'; }
    const faded = mats.overhead.opacity < 0.7 ? new Set(chunks.overheads()) : null;
    const outside = chunks.pickables().filter(o => !faded?.has(o as THREE.Mesh) && o.parent?.visible !== false && o.visible);
    const inner = interiors.pickables();
    const hits = ray.intersectObjects([...outside, ...inner], false);
    const gp = new THREE.Vector3(); const gHit = ray.ray.intersectPlane(ground, gp);
    const h = hits[0];
    if (h && (!gHit || h.distance < ray.ray.origin.distanceTo(gp) + 0.01)) {
      const ud = (h.object as THREE.Mesh).userData;
      const owners = ud.owner as (string | null)[] | undefined;
      const owner = owners && h.faceIndex != null ? owners[h.faceIndex] : null;
      if (ud.interior !== undefined && owner?.startsWith('floor:')) {
        if (dry) return 'floor:' + ud.interior + ':' + ud.level;
        flashAt(h.point.x, h.point.y, h.point.z);
        navi.moveTo({ x: h.point.x, z: h.point.z, y: h.point.y, label: '', snap: 1.6 }); pendingAct = null;
        return 'floor';
      }
      if (ud.interior !== undefined && owner?.startsWith('furn:')) {
        const fi = Number(owner.slice(5)); const a = interiors.interactables().find(x => x.interior === ud.interior && x.furn === fi);
        if (dry) return a ? 'act:' + a.act : 'furniture';
        if (a) { pendingAct = a; flashAt(a.x, a.y, a.z); navi.moveTo({ x: a.x, z: a.z, y: a.y, label: a.label, snap: 1.2 }); return 'act'; }
        const near = nav.nearest(h.point.x, h.point.z, 2.5, h.point.y - 0.5, 1.2);
        if (near) { navi.moveTo({ x: near.x, z: near.z, y: near.y, label: '', snap: 0.5 }); }
        return 'furniture';
      }
      const b = owner ? chunks.building(owner) : null;
      if (b) {
        if (dry) return 'building:' + b.id;
        const dests = region.destinations.filter(d => d.building === b.id);
        const isInt = !!b.interior;
        const acc = `${b.osm ? 'รูปทรงจริงจาก OSM' : 'อาคารสร้างเติม (ไม่ใช่ข้อมูลจริง)'} · ${isInt ? 'ภายในจำลอง (เดินเข้าได้)' : 'ไม่มีภายใน (Exterior only)'}`;
        if (!b.entrances.length) { hud.toast(`${b.name || 'อาคาร'} — ${acc} · ไม่มีทางเข้าที่เดินถึง`, 'warn'); return 'no-entrance'; }
        let best = b.entrances[0], bd = Infinity;
        for (const e of b.entrances) { const dd = Math.hypot(e.door[0] - h.point.x, e.door[1] - h.point.z); if (dd < bd) { bd = dd; best = e; } }
        if (dests[0]) best = { door: dests[0].marker, approach: dests[0].approach };
        const label = dests[0]?.name || b.name || (b.kind === 'shophouse' ? 'ตึกแถว' : 'อาคาร');
        flashAt(best.approach[0], 0.15, best.approach[1]);
        navi.moveTo({ x: best.approach[0], z: best.approach[1], y: 0.15, label, door: best.door, buildingId: b.id, destId: dests[0]?.id, snap: 2.5 });
        hud.toast(`${isInt ? 'เดินเข้า' : 'ไปทางเข้า'}: ${label} · ${acc}`, 'info', 2600);
        return 'building';
      }
      if (ud.interior !== undefined) {   // interior walls etc.
        if (dry) return 'wall';
        const near = nav.nearest(h.point.x, h.point.z, 2.5, interiors.inside ? navi.groundY : 0.15, 1.2);
        if (near) navi.moveTo({ x: near.x, z: near.z, y: near.y, label: '', snap: 0.5 });
        return 'wall';
      }
      gp.copy(h.point);
    } else if (!gHit) return 'sky';
    if (dry) return 'ground';
    flashAt(gp.x, 0.15, gp.z); pendingAct = null;
    navi.moveTo({ x: gp.x, z: gp.z, y: 0.15, label: '', snap: 6 });
    return 'ground';
  }
  rig.onTap = (x, y) => { audio.start(); if (vehicles.driving || vehicles.ride) return; if (!hud.sheetOpen) tapAt(x, y); };

  // ---------- keyboard ----------
  const keys = new Set<string>();
  addEventListener('keydown', e => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    const k = e.key.toLowerCase(); keys.add(k); audio.start();
    if (k === ' ') { if (!vehicles.driving) navi.jump(); e.preventDefault(); }
    if (k === 'f' || k === 'enter') hud.onInteract();
    if (k === 'v') cycleCam();
    if (k === 'm') hud.sheetOpen ? hud.close() : hud.openMap();
    if (k === 'i') hud.sheetOpen ? hud.close() : hud.openBag();
    if (k === 'j') hud.sheetOpen ? hud.close() : hud.openJournal();
    if (k === 'escape') hud.close();
    if (k === 'g') hud.toggleDebug();
    if (k === 'shift') { navi.run = true; hud.setRun(true); }
  });
  addEventListener('keyup', e => { const k = e.key.toLowerCase(); keys.delete(k); if (k === 'shift') { navi.run = false; hud.setRun(false); } });
  addEventListener('blur', () => keys.clear());

  // ---------- initial streaming (and restore saved place) ----------
  setLoad(save ? 'กำลังโหลดตำแหน่งที่บันทึกไว้…' : 'กำลังโหลดพื้นที่รอบสถานี…');
  const t0 = performance.now();
  await new Promise<void>(res => {
    const tick = () => { chunks.update(navi.pos); const k = chunks.keyAt(navi.pos.x, navi.pos.z)!; if (chunks.isReady(k) && performance.now() - t0 > 300) res(); else requestAnimationFrame(tick); };
    tick();
  });
  let restored = false;
  if (areaSave) {
    if (areaSave.inside) await interiors.ensure(areaSave.inside);
    // the chunk + interior tiles are in place: put the character back exactly where it was saved
    restored = navi.place(areaSave.pos.x, areaSave.pos.z, areaSave.pos.y);
  }
  // arriving by train: step off onto the platform of the destination station (if that station is walk-in)
  if (!restored && save?.arrive === 'platform') {
    const pd = region.destinations.find(d => d.id === 'platform');
    if (pd?.interior && await interiors.ensure(pd.interior)) restored = navi.place(pd.approach[0], pd.approach[1], pd.y ?? 0.15);
  }
  if (!restored && atXZ) {
    const n = nav.nearest(atXZ.x, atXZ.z, 80, 0.15, 1.2);
    if (n) restored = navi.place(n.x, n.z, n.y);
  }
  if (!restored) {
    navi.place(region.start.x, region.start.z, 0.15);
    // arriving at a bus stop: face the shops (away from the road) so the follow camera sits over the street, not inside the shelter
    if (region.start.dest === 'arrival') {
      let bx = 0, bz = 0, bd = Infinity;
      const sx = region.start.x, sz = region.start.z;
      for (const l of region.lanes ?? []) for (let i = 0; i < l.pts.length - 1; i++) {
        const [ax, az] = l.pts[i], [cx, cz] = l.pts[i + 1]; const vx = cx - ax, vz = cz - az, L2 = vx * vx + vz * vz || 1;
        const t = Math.max(0, Math.min(1, ((sx - ax) * vx + (sz - az) * vz) / L2)); const px = ax + vx * t, pz = az + vz * t;
        const d = Math.hypot(px - sx, pz - sz); if (d < bd) { bd = d; bx = px; bz = pz; }
      }
      if (bd < 40) navi.heading = Math.atan2(sx - bx, sz - bz);
    }
  }
  rig.heading = navi.heading; if (rig.mode !== 'iso') rig.tYaw = navi.heading + Math.PI;   // follow cameras start behind the character
  rig.snap(new THREE.Vector3(navi.pos.x, navi.y, navi.pos.z));
  loader.classList.add('done'); setTimeout(() => loader.remove(), 700);
  if (arriving) hud.toast(save?.arrive === 'platform' && interiors.inside?.id === 'station' ? `ถึงสถานีแล้ว — ลงที่ชานชาลา ${region.name} · เดินลงบันไดไปทางออก` : `ถึง${region.name}แล้ว — ${region.destinations[0]?.name ?? ''}`, 'ok', 5000);
  else hud.toast(save ? (restored ? 'โหลดตำแหน่งและความคืบหน้าที่บันทึกไว้แล้ว' : 'ตำแหน่งที่บันทึกไว้ใช้ไม่ได้ — เริ่มที่จุดเริ่มต้นของย่าน') : (isTouch ? 'ใช้จอยสติ๊กหรือแตะพื้นเพื่อเดิน · เข้าอาคารที่มีป้าย “เดินเข้าได้”' : 'WASD หรือคลิกพื้นเพื่อเดิน · เข้าอาคารที่มีป้าย “เดินเข้าได้”'), 'info', 5000);

  // ---------- loop ----------
  let keysOverride = { x: 0, z: 0 }; let driveOverride = { t: 0, s: 0 };
  let realT = 0;
  let last = performance.now(); let timeScale = 1; let fpsAcc = 0, fpsN = 0, fps = 60; let frameMs = 0, frameMsMax = 0;
  const clock = { t: 0 };
  const frameLog: { x: number; z: number; y: number; t: number; lv: number }[] = [];
  const focus = new THREE.Vector3(); let stepAcc = 0; let questT = 0;
  const cpuSamples: number[] = [];
  // ---------- ความละเอียดปรับอัตโนมัติ + ทดสอบประสิทธิภาพบนเครื่องจริง ----------
  const meter = new FrameMeter();
  const automation = (navigator as unknown as { webdriver?: boolean }).webdriver === true;
  let dynOn = params.has('dynres') ? params.get('dynres') !== '0' : sim.settings.dynres !== false && !automation;
  const targetFps = isTouch ? 30 : 60;
  let dynPR = Math.min(devicePixelRatio, Q.dpr); let dynAcc = 0, dynN = 0, dynT = 0, benchRunning = false;
  function dynres(realDt: number) {
    if (!dynOn || benchRunning || document.visibilityState !== 'visible') return;
    dynAcc += realDt; dynN++; dynT += realDt;
    if (dynT < 2) return;
    const fpsNow = dynN / dynAcc; dynAcc = 0; dynN = 0; dynT = 0;
    const maxPR = Math.min(devicePixelRatio, Q.dpr);
    let next = dynPR;
    if (fpsNow < targetFps * 0.88) next = Math.max(0.6, dynPR - 0.15);
    else if (fpsNow > targetFps * 1.1 || (fpsNow > targetFps * 0.97 && targetFps === 60)) next = Math.min(maxPR, dynPR + 0.1);
    if (Math.abs(next - dynPR) > 0.01) { dynPR = next; renderer.setPixelRatio(dynPR); post.setSize(innerWidth, innerHeight, dynPR); }
  }
  hud.onSetting = ((orig) => (k: string, v: string | boolean) => { if (k === 'dynres') { dynOn = !!v; if (!dynOn) { dynPR = Math.min(devicePixelRatio, Q.dpr); renderer.setPixelRatio(dynPR); } sim.settings.dynres = v; doSave(false); return; } orig(k, v); })(hud.onSetting);
  hud.settings.dynres = dynOn;
  async function runBench(): Promise<BenchResult> {
    if (benchRunning) throw new Error('busy');
    benchRunning = true; hud.close();
    const keep = { x: navi.pos.x, z: navi.pos.z, y: navi.groundY, cam: rig.mode, ts: timeScale };
    timeScale = 1; navi.cancel();
    const mk = region.destinations.find(d => d.id === 'market');
    const pier = region.destinations.find(d => d.id === 'pier');
    const scenes = [
      { id: 'bts', name: 'หน้าสถานี BTS (มุมเฉียง)', x: region.start.x, z: region.start.z, y: 0.15, cam: 'iso' as const },
      { id: 'junction', name: 'แยกสัญญาณไฟสุขุมวิท (บุคคลที่ 3)', x: 20, z: 20, y: 0.15, cam: 'third' as const },
      ...(mk ? [{ id: 'market', name: 'ในตลาดสด (มุมเฉียง)', x: mk.approach[0], z: mk.approach[1], y: 0.15, cam: 'iso' as const }] : []),
      ...(pier ? [{ id: 'river', name: 'ริมแม่น้ำ ท่าเรือวิบูลย์ศรี (บุคคลที่ 3)', x: pier.approach[0], z: pier.approach[1], y: 0.15, cam: 'third' as const }] : []),
    ];
    const out: BenchSceneResult[] = []; const all: number[] = [];
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
    for (const sc of scenes) {
      hud.toast(`ทดสอบ: ${sc.name}…`, 'info', 2500);
      for (let k = 0; k < 80; k++) { const n = nav.nearest(sc.x, sc.z, 8, sc.y, 1.2); if (n && chunks.isReady(chunks.keyAt(sc.x, sc.z)!)) { navi.place(n.x, n.z, n.y); break; } navi.pos.x = sc.x; navi.pos.z = sc.z; await wait(250); }
      rig.setMode(sc.cam); await wait(1500);
      meter.start(); await wait(6000); const m = meter.stop(); all.push(...meter.samples);
      out.push({ id: sc.id, name: sc.name, fps: m.fps, p95ms: m.p95, worstMs: m.worst, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, frames: m.frames });
    }
    navi.place(keep.x, keep.z, keep.y); rig.setMode(keep.cam); timeScale = keep.ts;
    const a = [...all].sort((p, q) => p - q); const avg = a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
    const fpsAll = 1000 / Math.max(1e-3, avg), p95 = a[Math.floor(a.length * 0.95)] ?? 0; const v = verdictOf(fpsAll, p95, targetFps);
    const qName = gfxPreset as string;
    const suggestion = v.ok ? (qName !== 'high' && !isTouch ? 'เครื่องนี้ไหว ลองตั้งคุณภาพ “สูง” ได้' : 'ใช้การตั้งค่านี้ได้เลย') : (G.res <= 1 && G.shadow === 0 ? 'ใช้คุณภาพ “ต่ำ” อยู่แล้ว — เปิด “ปรับความละเอียดอัตโนมัติ” ไว้' : 'ลดคุณภาพกราฟิกลงหนึ่งระดับ และเปิด “ปรับความละเอียดอัตโนมัติ”');
    const res: BenchResult = { when: new Date().toLocaleString('th-TH'), ua: navigator.userAgent, screen: `${screen.width}×${screen.height}`, dpr: devicePixelRatio, renderer: gpuName(renderer),
      cores: navigator.hardwareConcurrency ?? null, memoryGB: (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? null, touch: isTouch, quality: qName, pixelRatio: renderer.getPixelRatio(), target: targetFps,
      scenes: out, fps: fpsAll, p95ms: p95, verdict: v.verdict, suggestion };
    try { localStorage.setItem('platoo-bench', JSON.stringify(res)); } catch { /* storage blocked */ }
    benchRunning = false;
    hud.openText('ผลทดสอบประสิทธิภาพเครื่องนี้', formatBench(res), 'คัดลอกผลไปส่งต่อได้ · ค่านี้วัดจากเครื่องที่กำลังเปิดเกมอยู่จริง');
    return res;
  }
  hud.onBench = () => { void runBench(); };
  hud.formatLast = r => formatBench(r as BenchResult);
  const _fogTmp = new THREE.Color();
  let lastDraw = 0, fpsSkipped = 0, fpsDrawn = 0;
  function frame(now: number) {
    // FPS limit (graphics setting): skip this display refresh entirely
    if (G.fps && now - lastDraw < 1000 / G.fps - 2) { fpsSkipped++; requestAnimationFrame(frame); return; }
    lastDraw = now; fpsDrawn++;
    const tStart = performance.now();
    meter.tick(now);
    const realDt = (now - last) / 1000;
    const rdt = Math.min(0.1, realDt); last = now;
    dynres(Math.min(1, realDt));
    fpsAcc += rdt; fpsN++; if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
    if (ride) {   // riding the train: only the corridor scene is drawn (the area stays loaded underneath)
      ride.update(rdt * timeScale, renderer.domElement.clientWidth / Math.max(1, renderer.domElement.clientHeight));
      renderer.render(ride.scene, ride.camera);
      requestAnimationFrame(frame); return;
    }
    // input → world direction relative to camera
    let ix = 0, iz = 0;
    if (!hud.sheetOpen) {
      const kf = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - joy.y;
      const kr = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0) + joy.x;
      const fx = -Math.sin(rig.yaw), fz = -Math.cos(rig.yaw); const rx = -fz, rz = fx;
      ix = fx * kf + rx * kr + keysOverride.x; iz = fz * kf + rz * kr + keysOverride.z; const m = Math.hypot(ix, iz); if (m > 1) { ix /= m; iz /= m; }
      if (m > 0.08 && navi.seat) { navi.standUp(); sittingAct = null; eatT = 0; }
      if (m > 0.08) pendingAct = null;
    }
    if (busTrip?.phase === 'wait' && Math.hypot(ix, iz) > 0.08) { busTrip = null; hud.toast('ยกเลิกการรอรถเมล์', 'info', 1500); }
    const inVeh = !!vehicles.driving || !!vehicles.ride || busTrip?.phase === 'ride';
    navi.setInput(inVeh ? 0 : ix, inVeh ? 0 : iz);
    const npcAgents = npcs.agents();
    let sim_ = rdt * timeScale;
    while (sim_ > 1e-6) {
      const d = Math.min(0.05, sim_);
      if (vehicles.driving) {
        const thr = hud.sheetOpen ? 0 : (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') || keys.has(' ') ? 1 : 0) - joy.y + driveOverride.t;
        const str = hud.sheetOpen ? 0 : (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0) + joy.x + driveOverride.s;
        vehicles.drive(d, Math.max(-1, Math.min(1, thr)), Math.max(-1, Math.min(1, str)), npcAgents);
      } else if (vehicles.ride) vehicles.updateRide(d, npcAgents);
      else if (busTrip?.phase !== 'ride') navi.update(d);
      ferries.update(d);
      buses.update(d, npcAgents);
      sim_ -= d;
    }
    if (vehicles.driving) { const v = vehicles.driving; navi.pos.x = v.x; navi.pos.z = v.z; navi.heading = v.h; navi.speed = Math.abs(vehicles.v); navi.y = navi.groundY = 0.15; }
    else if (vehicles.ride) { const [x, z, h] = vehicles.rideAt(vehicles.ride.s); navi.pos.x = x; navi.pos.z = z; navi.heading = h; navi.speed = vehicles.ride.v; navi.y = navi.groundY = 0.15; }
    clock.t += rdt;
    chunks.update(navi.pos);
    const agents = [{ x: navi.pos.x, z: navi.pos.z, y: inVeh ? 5 : navi.groundY }, ...npcAgents];
    interiors.update(rdt * Math.min(timeScale, 8), navi.pos.x, navi.pos.z, navi.groundY, rig.mode, agents, id => navi.elevatorView(id), () => !!sim.inv.bts_ticket || ticketUsed);
    checkGates();
    npcs.update(rdt * Math.min(timeScale, 4), { x: navi.pos.x, z: navi.pos.z, y: navi.groundY }, sim.hours);
    signals.update(rdt * timeScale);          // light phases follow the simulation clock (also when the tests speed it up)
    updateBusTrip();
    traffic.obstacles = [...vehicles.obstacles(), ...buses.obstacles()];
    traffic.update(rdt * Math.min(timeScale, 4), navi.pos, agents);
    sim.tick(rdt * Math.min(timeScale, 8), { running: !inVeh && navi.run && navi.speed > 3, sitting: !!navi.seat || inVeh, eating: eatT > 0 });
    if (navi.path !== ribbonPath) rebuildRibbon();
    // eating at the restaurant: served a few seconds after sitting down
    if (serveT > 0) { serveT -= rdt; if (serveT <= 0 && navi.seat && sim.order) {
      sim.served = true; eatT = 6;
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.05, 16), new THREE.MeshStandardMaterial({ color: 0xf4e1b5 }));
      const sx = navi.seat.x + Math.sin(navi.seat.face) * 0.45, sz = navi.seat.z + Math.cos(navi.seat.face) * 0.45;
      plate.position.set(sx, navi.seat.y + 0.33, sz); plates.add(plate); hud.say('พนักงานรับออเดอร์', `${sim.order.name} ได้แล้วค่ะ`);
    } }
    if (eatT > 0) { eatT -= rdt; if (eatT <= 0 && sim.order && sim.served) { sim.apply(sim.order); hud.toast(`อิ่มแล้ว: ${sim.order.name} ✓`, 'ok'); sim.order = null; plates.clear(); if (sim.complete('eat')) hud.toast('ภารกิจสำเร็จ: กินข้าวที่ร้านอาหาร ✓ (+฿20)', 'ok'); } }
    if (actT > 0) actT -= rdt;
    // character
    const seatY = navi.seat ? navi.seat.y - 0.46 : 0;
    const onMoto = vehicles.driving?.kind === 'moto' || vehicles.ride?.kind === 'moto';
    if (onMoto) {
      const back = vehicles.ride ? -0.45 : -0.1;
      hero.root.position.set(navi.pos.x + Math.sin(navi.heading) * back, 0.22, navi.pos.z + Math.cos(navi.heading) * back);
    } else hero.root.position.set(navi.seat ? navi.seat.x : navi.pos.x, navi.seat ? seatY : navi.y, navi.seat ? navi.seat.z : navi.pos.z);
    hero.root.rotation.y = navi.seat ? navi.seat.face : navi.heading;
    hero.hidden = rig.mode === 'first' || (inVeh && !onMoto);
    hero.animate(rdt * Math.max(1, Math.min(timeScale, 3)), inVeh ? 0 : navi.speed, { sit: !!navi.seat || onMoto, eat: eatT > 0, interact: actT > 0, air: navi.jumpH > 0.05 });
    ferries.showRoofs(navi.ferryOff && navi.ferryOff.phase !== 'wait' && rig.mode === 'iso' ? navi.ferryOff.o.id : null);
    const fo = navi.ferryOff; const fi = fo ? ferries.info(fo.o.id) : null; const ff = fo ? (region.ferries ?? []).find(x => x.id === fo.o.id) : null;
    const dest = fo ? (fo.fwd ? ff?.b.name : ff?.a.name) : '';
    const bt = busTrip; const bl = bt ? (region.buses ?? []).find(b => b.id === bt.line) : null;
    const busInfo = bt && bl ? { speed: bt.phase === 'ride' ? (buses.run(bl.id)?.v ?? 0) : 0, text: bt.phase === 'wait' ? `รอรถเมล์สาย ${bl.ref.replace(' Shorts', '')} · ${(() => { const d = buses.distTo(bl.id, bt.from); return d === null ? 'รอรถคันถัดไป' : `รถอยู่ห่าง ${Math.round(d)} ม.`; })()}` : `รถเมล์สาย ${bl.ref.replace(' Shorts', '')} → ${bl.stops[bt.to].name}`, exit: bt.phase === 'wait' ? 'กำลังรอ' : 'บนรถ' } : null;
    hud.setDrive(busInfo ?? (fo && fi ? { speed: fi.speed, text: fo.phase === 'wait' ? `รอเรือไป${dest} · ${Math.max(0, Math.round(ferries.waitFor(fo.o.id, fo.fwd ? 'a' : 'b') ?? 0))} วิ (ตารางตัวอย่าง)` : `เรือข้ามฟาก → ${dest}${fi.toGo ? ` · เหลือ ${Math.round(fi.toGo)} ม.` : ''}`, exit: fo.phase === 'wait' ? 'กำลังรอ' : 'บนเรือ' } : vehicles.driving ? { speed: vehicles.v, text: driveText(), exit: hud.touch ? 'ลงจากรถ' : 'ลงจากรถ (F)' } : vehicles.ride ? { speed: vehicles.ride.v, text: `${vehicles.ride.kind === 'moto' ? 'วินมอเตอร์ไซค์' : 'ตุ๊กตุ๊ก'} → ${vehicles.ride.dest.label} · เหลือ ${Math.max(0, Math.round(vehicles.ride.len - vehicles.ride.s))} ม. · จ่ายแล้ว ฿${vehicles.ride.fare}`, exit: 'กำลังเดินทาง' } : null));
    // footsteps
    if (!inVeh && navi.speed > 0.3 && navi.grounded) { stepAcc += navi.speed * rdt; if (stepAcc > (navi.run ? 1.1 : 0.75)) { stepAcc = 0; audio.step(interiors.inside ? 'hard' : 'soft', navi.run ? 1.3 : 1); } }
    ribbon.visible = navi.path.length > 1 && rig.mode !== 'first'; ribbonMat.opacity = 0.55 + Math.sin(clock.t * 4) * 0.2;
    focus.set(hero.root.position.x, navi.seat ? seatY : navi.y, hero.root.position.z);
    rig.heading = navi.heading; rig.moving = navi.speed > 0.4;
    rig.update(rdt, focus);
    if (camOverride) { camera.position.set(camOverride[0], camOverride[1], camOverride[2]); camera.lookAt(camOverride[3], camOverride[4], camOverride[5]); }
    // sun & shadows follow the camera target
    if (timeMode === 'real') {
      realT += rdt;
      if (realT > 5) { realT = 0; syncRealTime(); env.sunReal = solarPosition(Date.now(), geo.lat, geo.lon); }
      else if (!env.sunReal) env.sunReal = solarPosition(Date.now(), geo.lat, geo.lon);
    }
    env.update(rdt, sim.hours, sim.minutes, camera.position);
    sky.update(rdt, env.skyDir, env.cloud, env.rain, 1 - env.night);
    post.update(1 - env.night);
    treesHD.setWind(Math.max(env.rain, env.cloud * 0.4)); treesHD.update(rdt, scene, camera.position);
    // aerial perspective: with the physical sky, distant buildings fade into the measured horizon sky colour (linear HDR, tone-mapped like the sky)
    if (sky.enabled && sky.horizonValid && env.skyDir.y > -0.05) { const k = Math.min(1, (env.skyDir.y + 0.05) / 0.15); fog.color.lerp(_fogTmp.copy(sky.horizon).multiplyScalar(0.92), k); }
    if (sky.ibl) hemi.intensity *= 0.45;          // the sky environment map now provides most of the ambient light
    wet.update(rdt * timeScale * sim.minutesPerSecond, G.weather === 'full' ? env.rain : 0); mats.setWet(G.weather === 'full' ? wet.wet : 0, G.weather === 'full');
    sun.position.copy(rig.target).addScaledVector(env.sunDir, 160); sun.target.position.copy(rig.target); sun.target.updateMatrixWorld();
    const sd = Math.min(140, Math.max(40, rig.dist * 1.8)); sc.left = -sd; sc.right = sd; sc.top = sd; sc.bottom = -sd; sc.updateProjectionMatrix();
    mats.shopfront.emissive.setRGB(0.55, 0.5, 0.4).multiplyScalar(env.night * 0.6);
    // fade elevated structures when they hide the character
    {
      // rays to the head and to the feet: fade elevated structures that hide any part of the character
      const probe = (yOff: number, objs: THREE.Object3D[], rec: boolean) => {
        const t = new THREE.Vector3(navi.pos.x, navi.y + yOff, navi.pos.z); const dir = t.sub(camera.position); const len = dir.length(); dir.normalize();
        ray.set(camera.position, dir); ray.far = len; return ray.intersectObjects(objs, rec).length > 0;
      };
      const ov = chunks.overheads();
      const blocked = probe(1.0, ov, false) || probe(0.25, ov, false);
      // elevated station above the street: hide it while it covers the character below (not when walking inside it)
      for (const r of interiors.elevatedRoots()) {
        const mine = interiors.inside && interiors.data(interiors.inside.id)?.building === interiors.data('station')?.building;
        if (mine || navi.groundY > 2) { r.visible = true; continue; }
        r.visible = true; r.updateMatrixWorld(); r.visible = !(probe(1.0, [r], true) || probe(0.25, [r], true));
      }
      ray.far = Infinity;
      const om = mats.overhead; const want = blocked ? 0.28 : 1;
      om.opacity += (want - om.opacity) * Math.min(1, rdt * 8);
      const tr = om.opacity < 0.98; if (tr !== om.transparent) { om.transparent = tr; om.depthWrite = !tr; om.needsUpdate = true; }
    }
    if (rippleT < 1) { rippleT += rdt * 1.6; ripple.scale.setScalar(1 + rippleT * 3); (ripple.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - rippleT); }
    if (towerLod && towerKey) towerLod.visible = !chunks.isReady(towerKey);
    destSprites.forEach(s => { s.visible = !interiors.inside; });
    { const ins = interiors.inside; const d = ins ? interiors.data(ins.id) : null; setCut(!!ins && rig.mode === 'iso', d ? d.ys[ins!.level] + 2.9 : 0); }
    mats.update(clock.t, fog);
    audio.update(!!interiors.inside, env.rain, traffic.list.filter(v => Math.hypot(v.mesh.position.x - navi.pos.x, v.mesh.position.z - navi.pos.z) < 40).length);
    questT += rdt; if (questT > 0.5) { questT = 0; checkQuests(); }
    // prompt
    const na = hud.sheetOpen ? null : nearestAct(); hud.prompt(na ? na.label : null);
    renderer.info.reset();
    if (post.enabled) post.composer.render(); else renderer.render(scene, camera);
    if (frameLog.length > 30000) frameLog.splice(0, 15000);
    frameLog.push({ x: navi.pos.x, z: navi.pos.z, y: navi.y, t: now, lv: navi.level });
    const ins = interiors.inside;
    const insData = ins ? interiors.data(ins.id) : null;
    hud.setMe(navi.pos);
    hud.update({ pos: navi.pos, heading: navi.heading, path: navi.path, pathIdx: navi.idx, chunkStatus: new Map([...chunks.entries.values()].map(e => [e.key, e.status])),
      pinned: chunks.pinned, status: navi.status, targetLabel: navi.target?.label || null, remaining: navi.remaining,
      place: placeName(), inside: insData ? { name: insData.name, level: ins!.level, acc: insData.accuracyText } : null,
      clock: sim.clock, day: sim.day, weather: env.weather, level: navi.level, tempC: env.forced === 'live' ? env.live?.tempC : undefined });
    hud.setWeatherCredit(env.forced === 'live' && env.live ? env.live.source : null);
    if (hud.debugOn) {
      hud.setDebug(`fps ${fps.toFixed(0)} · cpu ${frameMs.toFixed(1)}ms · draw ${renderer.info.render.calls} · tris ${(renderer.info.render.triangles / 1000).toFixed(0)}k\n` +
        `pos ${navi.pos.x.toFixed(1)}, ${navi.y.toFixed(2)}, ${navi.pos.z.toFixed(1)} · level ${navi.level} · tile ${navi.tri?.tile.key}\n` +
        `chunks ${chunks.readyKeys().length} · nav tiles ${nav.tiles.size} · interiors ${[...interiors.loaded.keys()].join(',')}\nnpc ${npcs.list.length} · cars ${traffic.list.length} · status ${navi.status}`);
    }
    frameMs = performance.now() - tStart; frameMsMax = Math.max(frameMsMax, frameMs); cpuSamples.push(frameMs); if (cpuSamples.length > 600) cpuSamples.shift();
    requestAnimationFrame(frame);
  }
  function driveText() {
    const v = vehicles.driving!; const ln = vehicles.nearestLane(v.x, v.z, 6);
    let sig = '';
    for (const st of signals.stopLines()) { const d = Math.hypot(st.x - v.x, st.z - v.z); if (d < 40 && Math.sin(v.h) * Math.sin(st.h) + Math.cos(v.h) * Math.cos(st.h) > 0.6) { const L = signals.state(st.sig, st.phase); sig = ` · ไฟ${L === 'g' ? 'เขียว' : L === 'y' ? 'เหลือง' : 'แดง'} ${Math.round(d)} ม.`; break; } }
    return `${v.name} · ${ln?.lane.road || (ln ? 'ถนนในซอย' : 'ลานจอด/นอกเลน')}${sig}`;
  }
  function placeName() {
    let best = ''; let bd = 60;
    for (const d of region.destinations) { const dd = Math.hypot(d.approach[0] - navi.pos.x, d.approach[1] - navi.pos.z); if (dd < bd) { bd = dd; best = 'ใกล้' + d.name; } }
    return best || `${region.name} สมุทรปราการ`;
  }
  applyGfx();
  requestAnimationFrame(frame);
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); post.setSize(innerWidth, innerHeight, renderer.getPixelRatio()); });

  // ---------- test / automation API ----------
  (window as unknown as { __game: unknown }).__game = {
    region, nav, chunks, navi, rig, camera, interiors, npcs, traffic, sim, env, hero,
    state: () => ({
      pos: { ...navi.pos }, y: navi.y, groundY: navi.groundY, level: navi.level, tile: navi.tri?.tile.key ?? null, status: navi.status, speed: navi.speed,
      target: navi.target?.label ?? null, destId: navi.target?.destId ?? null, inside: interiors.inside, seat: navi.seat?.id ?? null,
      chunk: chunks.keyAt(navi.pos.x, navi.pos.z), loaded: chunks.readyKeys(), pinned: [...chunks.pinned], maxStep: navi.stats.maxStep, maxDy: navi.stats.maxDy, wallBlocks: navi.stats.wallBlocks, offMesh: navi.stats.offMesh,
      toasts: hud.lastToasts(), cam: { mode: rig.mode, yaw: rig.tYaw, pitch: rig.tPitch, dist: rig.tDist, collisions: rig.collisions }, camStats: { ...rig.stats }, fps,
      drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
      money: sim.money, needs: { ...sim.needs }, inv: { ...sim.inv }, basket: { ...sim.basket }, quests: Object.fromEntries(sim.quests.map(q => [q.id, q.done])), visited: [...sim.visited],
      clock: sim.clock, weather: env.weather, npcs: npcs.list.length, staff: npcs.list.filter(n => n.kind === 'staff').map(n => n.name), cars: traffic.list.length,
      interiorsLoaded: [...interiors.loaded.keys()], prompt: nearestAct()?.label ?? null, sheetOpen: hud.sheetOpen, eating: eatT > 0,
      cpuMsAvg: cpuSamples.reduce((a, b) => a + b, 0) / Math.max(1, cpuSamples.length), cpuMsMax: frameMsMax, quality: Q,
    }),
    goTo: (id: string) => { const d = region.destinations.find(x => x.id === id); if (d) goDest(d); return !!d; },
    moveTo: (t: MoveTarget) => navi.moveTo(t),
    tapScreen: (x: number, y: number) => tapAt(x, y),
    pickScreen: (x: number, y: number) => tapAt(x, y, true),
    worldToScreen: (x: number, y: number, z: number) => { const v = new THREE.Vector3(x, y, z).project(camera); return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight, onScreen: v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 }; },
    setTimeScale: (k: number) => { timeScale = k; },
    resetStats: () => { navi.stats.maxDy = 0; navi.stats.offMesh = 0; navi.stats.maxStep = 0; navi.stats.distance = 0; navi.stats.frames = 0; navi.stats.wallBlocks = 0; frameLog.length = 0; chunks.log.length = 0; cpuSamples.length = 0; frameMsMax = 0; rig.collisions = 0; },
    setCam: (v: number[] | null) => { camOverride = v; },
    /** test setup only: stream the chunks around (x, z) and stand on the nearest walkable point there */
    warp: async (x: number, z: number) => { navi.cancel(); navi.pos.x = x; navi.pos.z = z;
      const near = () => [...chunks.entries.values()].filter(e => chunks.distTo(e, { x, z }) < 60);
      for (let k = 0; k < 400; k++) { chunks.update({ x, z }); if (near().every(e => e.status === 'ready')) break; await new Promise(r => setTimeout(r, 50)); }
      const n = nav.nearest(x, z, 40, 0.15, 1.2); return n ? navi.place(n.x, n.z, n.y) : false; },
    gfx: () => ({ preset: gfxPreset, autoResolved: resolveGfx('auto', {}, isTouch).preset, gpu: gpuString(), values: G, post: { on: post.enabled, ao: post.ao.enabled, bloom: post.bloom.enabled, smaa: post.smaa.enabled, fxaa: post.fxaa.enabled }, sky: sky.enabled, ibl: sky.ibl, env: !!scene.environment,
      pbr: mats.pbrApplied.slice(), pbrPending: pbr.pending, frames: { drawn: fpsDrawn, skipped: fpsSkipped }, trees: (() => { let d = 0, t = 0; scene.traverse(o => { if (o.userData.treeTotal !== undefined) { d += (o as THREE.InstancedMesh).count; t += o.userData.treeTotal; } }); return { drawn: d, total: t }; })(), pbrFormat: pbr.format, pbrCpuFreedMB: pbr.cpuFreedMB, pbrMB: +(pbr.bytes / 1048576).toFixed(1), wet: +wet.wet.toFixed(3), pixelRatio: renderer.getPixelRatio(), shadow: sun.shadow.mapSize.x, shadowType: renderer.shadowMap.type, view: chunks.opts.loadRadius, npcsMax: npcs.max, trafficMax: traffic.max, waterPbr: mats.useWaterPbr, treesHD: { ready: treesHD.ready, radius: treesHD.radius, drawn: treesHD.drawn }, facade: (() => { let on = 0, all = 0; scene.traverse(o => { if (o.userData.facadeDetail) { all++; if (o.visible) on++; } }); return { meshes: all, visible: on }; })() }),
    setGfx: (k: string, v: unknown) => hud.onGfx(k, v as string),
    gfxDebug: { sky, post, mats, renderer, env, treesHD },
    openGraphics: () => hud.openGraphics(),
    renderStats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
      heapMB: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory ? +((performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1048576).toFixed(1) : null,
      gl: (() => { const gl = renderer.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info'); return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); })() }),
    frameLog: () => frameLog.slice(), events: () => navEvents.slice(), chunkLog: () => chunks.log.slice(), interiorLog: () => interiors.log.slice(),
    buildingsLoaded: () => [...chunks.entries.values()].flatMap(e => e.built ? [...e.built.buildings.values()] : []).map(b => ({ id: b.id, kind: b.kind, name: b.name, poly: b.poly, entrances: b.entrances, osm: b.osm, interior: b.interior })),
    interactables: () => interiors.interactables().map(a => ({ id: a.id, act: a.act, label: a.label, x: a.x, z: a.z, y: a.y, level: a.level, interior: a.interior, seat: a.seat, face: a.face })),
    interact: () => { const a = nearestAct(); if (a) { a.run(); return a.label; } return null; },
    walkToAct: (id: string, noElevator = false) => { const a = interiors.interactables().find(x => x.id === id); if (!a) return false; pendingAct = a; return navi.moveTo({ x: a.x, z: a.z, y: a.y, label: a.label, snap: 1.2, noElevator }); },
    setInput: (x: number, z: number) => { joy = { x: 0, y: 0 }; navi.setInput(x, z); keysOverride = { x, z }; },
    jump: () => navi.jump(), setCamMode: (m: CamMode) => { rig.setMode(m); hud.setCamName(m); },
    save: () => doSave(false), readSave: () => Sim.readSave(), closeSheet: () => hud.close(),
    ensureInterior: (id: string) => interiors.ensure(id).then(l => !!l),
    elevatorRide: (to: number) => { const off = nav.offs.find(o => (o.alevel === navi.level && o.blevel === to) || (o.blevel === navi.level && o.alevel === to)); return off ? navi.rideElevator(off, to) : false; },
    setDebug: (on: boolean) => { debugGroup.visible = on; if (on) rebuildNavWire(); },
    setWeather: (w: 'auto' | 'clear' | 'rain') => { env.forced = w; }, setHours: (h: number) => { sim.minutes = Math.floor(sim.minutes / 1440) * 1440 + h * 60; },
    vehicles, signals,
    enterVehicle: (id: string) => enterVehicle(id), exitVehicle: () => exitVehicle(),
    driveInput: (t: number, s: number) => { driveOverride = { t, s }; },
    vehicleState: () => ({ driving: vehicles.driving ? { id: vehicles.driving.id, x: vehicles.driving.x, z: vehicles.driving.z, h: vehicles.driving.h, v: vehicles.v } : null,
      ride: vehicles.ride ? { kind: vehicles.ride.kind, s: vehicles.ride.s, len: vehicles.ride.len, v: vehicles.ride.v, dest: vehicles.ride.dest.id, fare: vehicles.ride.fare } : null,
      parked: vehicles.snapshot(), stats: { ...vehicles.stats }, trafficStats: { ...traffic.stats, ...traffic.stats2 }, pedWaits, signalCycles: signals.stats.cycles }),
    rideOptions: () => { const st = region.transport?.stand; if (!st) return []; return rideDests().map(d => { const r = vehicles.route(st.x, st.z, d.approach[0], d.approach[1]); return { id: d.id, ok: !!r, len: r?.len ?? null, fare: r ? Vehicles.fare('moto', r.len) : null }; }); },
    callRide: (kind: 'moto' | 'tuktuk', destId: string) => startRide(kind, destId),
    signalState: () => signals.data.map((S, i) => ({ id: S.id, p0: signals.state(i, 0), p1: signals.state(i, 1), walk0: signals.walk(i, 0), walk1: signals.walk(i, 1), t: signals.t })),
    setSignalTime: (t: number) => { signals.t = t; },
    runBench: () => runBench(), lastBench: () => { try { return JSON.parse(localStorage.getItem('platoo-bench') ?? 'null'); } catch { return null; } },
    pixelRatio: () => renderer.getPixelRatio(), setDynres: (on: boolean) => { dynOn = on; },
    tripOptions: (id: string) => { const d = region.destinations.find(x => x.id === id); if (!d) return null; const r = busPlans(d); return { walk: r.walk, plans: r.plans.map(p => ({ line: p.L.id, from: p.L.stops[p.i].name, to: p.L.stops[p.j].name, total: p.total })) }; },
    trainInfo: () => interiors.trainInfo.slice(),
    ride: () => ride?.info() ?? null,
    rideCmd: (c: 'speed' | 'cam' | 'skip') => ride?.cmd(c),
    rideStart: (to: string) => startTrainRide(to),   // test helper (the game starts rides from the platform prompt)
    busState: () => ({ runs: buses.runs.map(r => ({ id: r.line.id, state: r.state, s: r.s, stopIdx: r.stopIdx, v: r.v })), trip: busTrip ? { ...busTrip } : null, stats: { ...buses.stats } }),
    setBusTime: (lineId: string, s: number) => { const r = buses.run(lineId); if (r) { r.state = 'run'; r.s = s; r.t = 0; r.v = 4; r.stopIdx = r.line.stops.findIndex(st => st.s > s); if (r.stopIdx < 0) r.stopIdx = r.line.stops.length; } },
    weather: () => ({ forced: env.forced, live: env.live, rain: env.rain, rainTarget: env.rainTarget, cloud: env.cloud, fog: env.fogAmt, sun: env.sunReal, label: env.weather, err: liveWx.error, timeMode, clock: sim.clock, minutes: sim.minutes }),
    refreshWeather: () => liveWx.refresh(),
    models: () => ({ loaded: !!models, hero: !!hero.rig, heroTris: hero.rig ? (hero.rig.mesh.geometry.index ? hero.rig.mesh.geometry.index.count / 3 : hero.rig.mesh.geometry.attributes.position.count / 3) : 0,
      npcRigs: npcs.list.filter(n => n.rig).length, npcs: npcs.list.length, variants: [...new Set(npcs.list.map(n => n.variant).filter(Boolean))], vehicles: models ? [...models.vehicles.keys()] : [], props: models ? [...models.props.keys()] : [],
      bones: hero.rig ? [...hero.rig.bones.keys()] : [] }),
    npcState: () => ({ n: npcs.list.length, walkers: npcs.list.filter(n => n.kind !== 'staff').length, activities: npcs.list.map(n => n.activity).filter(Boolean), stats: { ...npcs.stats } }),
    ferryState: () => ({ boats: ferries.boats.map(b => ({ id: b.f.id, state: b.state, x: b.x, z: b.z, t: b.stateT })), on: navi.ferryOff ? { phase: navi.ferryOff.phase, fwd: navi.ferryOff.fwd } : null, stats: { ...ferries.stats } }),
    setFerryTime: (t: number) => { for (const b of ferries.boats) b.t = t; },
    occluders: (yOff = 0.3) => { const t = new THREE.Vector3(navi.pos.x, navi.y + yOff, navi.pos.z); const d = t.clone().sub(camera.position); const L = d.length(); const rc = new THREE.Raycaster(camera.position.clone(), d.normalize(), 0, L); rc.camera = camera;
      return rc.intersectObjects(scene.children, true).filter(h => { let o: THREE.Object3D | null = h.object; while (o) { if (!o.visible) return false; o = o.parent; } return true; }).slice(0, 6).map(h => { const n: string[] = []; let o: THREE.Object3D | null = h.object; while (o && o !== scene) { n.unshift(o.name || o.type); o = o.parent; } return n.join('/') + ' @' + h.distance.toFixed(1) + ' ' + ((h.object as THREE.Mesh).material as THREE.Material)?.type; }); },
    perf: () => ({ fps, cpuMsAvg: cpuSamples.reduce((a, b) => a + b, 0) / Math.max(1, cpuSamples.length), cpuMsMax: frameMsMax, calls: renderer.info.render.calls, tris: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, heapMB: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory ? Math.round((performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1048576) : null }),
  };
  document.body.dataset.ready = '1';
  if (params.has('bench')) setTimeout(() => { void runBench(); }, 3000);
}

boot().catch(err => {
  console.error(err);
  const m = document.querySelector('#loader .msg'); if (m) m.textContent = 'โหลดไม่สำเร็จ: ' + (err?.message ?? err);
});
export {};
void itemById;
