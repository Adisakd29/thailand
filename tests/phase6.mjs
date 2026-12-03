// การทดสอบ Phase 6 (โมเดลตัวละคร/ยานพาหนะที่ปั้นด้วย Blender): node tests/phase6.mjs <baseUrl> <desktop|mobile|ipad> <outDir>
import { chromium, devices } from 'playwright-core';
import fs from 'node:fs';
const [base, mode, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctxOpts = mode === 'mobile' ? devices['Pixel 7'] : mode === 'ipad' ? devices['iPad Pro 11 landscape'] : { viewport: { width: 1280, height: 800 } };
const ctx = await browser.newContext(ctxOpts);
const results = []; const T0 = Date.now();
const log = (id, name, ok, detail = {}) => { results.push({ id, name, ok, ...detail, t: ((Date.now() - T0) / 1000).toFixed(0) }); console.log((ok ? 'PASS' : 'FAIL') + ` [${id}] ${name} ` + JSON.stringify(detail).slice(0, 700)); };

async function open(query) {
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base + query);
  await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 120000 });
  await page.waitForTimeout(1000);
  const G = (fn, arg) => page.evaluate(fn, arg);
  const placeAt = async (x, z, y = 0.15) => {
    for (let k = 0; k < 60; k++) {
      const r = await G(([x, z, y]) => { const g = window.__game; const n = g.nav.nearest(x, z, 8, y, 1.2); if (!n) { g.navi.cancel(); g.navi.pos.x = x; g.navi.pos.z = z; return false; } g.navi.place(n.x, n.z, n.y); return [n.x, n.z]; }, [x, z, y]);
      if (r) return r; await page.waitForTimeout(500);
    }
    return false;
  };
  return { page, errors, G, placeAt, shot: n => page.screenshot({ path: `${outDir}/${mode}-p6-${n}.png` }) };
}

// ---------- with models ----------
const A = await open('?fresh=1');
await A.G(() => window.__game.setHours(10));
await A.page.waitForTimeout(4000);
const info = await A.G(() => window.__game.models());
const wantVeh = ['car', 'car_taxisign', 'pickup', 'songthaew', 'bus', 'moto', 'moto_rider', 'tuktuk', 'tuktuk_rider'];
log('M1', 'โหลดโมเดลจาก Blender: ตัวละครผู้เล่น (มีโครงกระดูก), NPC หลายแบบ, ยานพาหนะ 6 ชนิด + คนขี่',
  info.loaded && info.hero && info.heroTris > 5000 && info.bones.length >= 11 && info.npcRigs > 0 && info.npcRigs === info.npcs && info.variants.length >= 2 && wantVeh.every(v => info.vehicles.includes(v)), info);

// M2 skinning: thigh bone angle swings while walking; silhouette shares the same skeleton
const boneAng = () => A.G(() => { const h = window.__game.hero; const b = h.rig.bones.get('thighl'); const q = b.quaternion; return 2 * Math.acos(Math.min(1, Math.abs(q.w))); });
const pos0 = await A.G(() => { const h = window.__game.hero; const v = h.rig.bones.get('shinl').getWorldPosition(new (h.root.position.constructor)()); return [v.x - h.root.position.x, v.y - h.root.position.y, v.z - h.root.position.z]; });
await A.G(() => { window.__game.setCamMode('third'); window.__game.setInput(0, 1); });
const angs = []; const feet = [];
for (let k = 0; k < 10; k++) {
  await A.page.waitForTimeout(150); angs.push(await boneAng());
  feet.push(await A.G(() => { const h = window.__game.hero; const v = h.rig.bones.get('shinl').getWorldPosition(new (h.root.position.constructor)()); const r = h.root; const dx = v.x - r.position.x, dz = v.z - r.position.z; const c = Math.cos(-r.rotation.y), s = Math.sin(-r.rotation.y); return +(dx * s + dz * c).toFixed(3); }));
}
await A.shot('01-walk');
await A.G(() => window.__game.setInput(0, 0));
const silShared = await A.G(() => { const h = window.__game.hero; const s = h.silhouette.children[0]; return !!s && s.isSkinnedMesh && s.skeleton === h.rig.mesh.skeleton; });
const swing = Math.max(...angs) - Math.min(...angs), kneeTravel = Math.max(...feet) - Math.min(...feet);
log('M2', 'ตัวละครขยับด้วยโครงกระดูกจริง: ขาแกว่งขณะเดิน (มุมกระดูกต้นขาเปลี่ยน, หัวเข่าเคลื่อนหน้า-หลัง) และเงาทะลุตึกใช้โครงเดียวกัน',
  swing > 0.25 && kneeTravel > 0.08 && silShared, { thighSwingRad: +swing.toFixed(2), kneeTravelM: +kneeTravel.toFixed(2), silShared, restKnee: pos0.map(v => +v.toFixed(2)) });

// M3 NPCs: skinned, one mesh each, legs move
await A.G(() => window.__game.setCamMode('iso'));
await A.page.waitForTimeout(2500);
const npc = await A.G(() => { const g = window.__game; const L = g.npcs.list.filter(n => n.rig && n.kind !== 'staff');
  return { n: L.length, meshes: [...new Set(L.map(n => { let k = 0; n.root.traverse(o => { if (o.isMesh) k++; }); return k; }))], moving: L.filter(n => n.speed > 0.3).length,
    swing: L.filter(n => n.speed > 0.3).map(n => { const q = n.rig.bones.get('thighl').quaternion, r0 = n.rig.rest.get('thighl').q; return +q.angleTo(r0).toFixed(2); }).slice(0, 6),
    sharedGeo: L.length > 1 && L.filter(n => n.variant === L[0].variant).every(n => n.rig.mesh.geometry === L[0].rig.mesh.geometry),
    palettes: new Set(L.map(n => n.rig.mesh.material.uuid)).size };
});
log('M3', 'NPC ใช้โมเดลมีโครงกระดูก (1 เมชต่อคน, ใช้ geometry ร่วมกัน, สีเสื้อผ้า/ผิวสุ่มต่อคน) และขาขยับขณะเดิน',
  npc.n > 0 && npc.meshes.length === 1 && npc.meshes[0] === 1 && npc.moving > 0 && npc.swing.some(a => a > 0.05) && npc.sharedGeo, npc);
await A.shot('02-npcs');

// M4 vehicles: traffic + parked player vehicles use the model geometry
await A.G(() => window.__game.setTimeScale(3)); await A.page.waitForTimeout(6000); await A.G(() => window.__game.setTimeScale(1));
const veh = await A.G(() => { const g = window.__game;
  const t = g.traffic.list.map(v => ({ kind: v.kind, verts: v.mesh.geometry.attributes.position.count }));
  const p = g.vehicles.list.map(v => ({ kind: v.kind, verts: v.mesh.geometry.attributes.position.count }));
  return { traffic: t.length, trafficKinds: [...new Set(t.map(v => v.kind))], minVerts: Math.min(...t.map(v => v.verts), ...p.map(v => v.verts)), parked: p }; });
log('M4', 'รถในเกม (รถวิ่งและรถที่ผู้เล่นขับได้) ใช้โมเดลใหม่จาก Blender', veh.traffic > 0 && veh.minVerts > 1000 && veh.parked.length > 0, veh);
// close-up of the parked moto and a road view
const pv = await A.G(() => { const v = window.__game.vehicles.list.find(v => v.kind === 'moto') ?? window.__game.vehicles.list[0]; return { x: v.x, z: v.z, h: v.h }; });
await A.placeAt(pv.x + 2.2, pv.z + 1.2);
await A.G(() => window.__game.setCamMode('third')); await A.page.waitForTimeout(2500);
await A.shot('03-vehicle');
const perfA = await A.G(() => window.__game.perf());
const errA = A.errors.slice();
await A.page.close();

// ---------- fallback (?models=0) ----------
const B = await open('?fresh=1&models=0');
await B.G(() => window.__game.setHours(10));
await B.page.waitForTimeout(2000);
const fb = await B.G(() => window.__game.models());
await B.placeAt(pv.x + 2.2, pv.z + 1.2);
await B.G(() => window.__game.setCamMode('third')); await B.page.waitForTimeout(2500);
const perfB = await B.G(() => window.__game.perf());
log('M5', 'โหมดสำรอง ?models=0 (ถ้าโหลดโมเดลไม่ได้) กลับไปใช้รูปทรงพื้นฐานเดิมได้ ไม่มี error', !fb.loaded && !fb.hero && fb.npcRigs === 0 && B.errors.length === 0, { ...fb, errors: B.errors.slice(0, 3) });
log('M6', 'เทียบภาระการเรนเดอร์ ณ จุดเดียวกัน: โมเดลใหม่ vs รูปทรงเดิม (SwiftShader)', true,
  { models: { calls: perfA.calls, tris: perfA.tris, cpuMs: +perfA.cpuMsAvg.toFixed(1) }, fallback: { calls: perfB.calls, tris: perfB.tris, cpuMs: +perfB.cpuMsAvg.toFixed(1) } });
await B.page.close();
log('Z6', 'ไม่มี error ในหน้าเว็บ', errA.length === 0, { errors: errA.slice(0, 5) });
fs.writeFileSync(`${outDir}/${mode}-phase6.json`, JSON.stringify({ mode, results }, null, 1));
console.log(`${mode}: ${results.filter(r => r.ok).length}/${results.length} passed`);
await browser.close();
