// NPC: คนเดินถนน (สุ่มจุดหมายบน navmesh), ลูกค้าที่เดินเข้าร้าน, พนักงานประจำร้าน/สำนักงานตามเวลาทำงาน
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { NavMesh, PathPt, Tri } from '../nav/NavMesh';
import { GB, hex, type RGB } from '../world/GeomBuilder';
import type { InteriorManager } from '../world/InteriorManager';
import { instRig, modelMaterial, setBone, type Models, type Rig } from './Models';

const SKIN = [0xc68b59, 0xe0ac7e, 0xa8714a, 0xd9a273, 0x8d5a3b].map(hex);
const SHIRT = [0xe63946, 0x457b9d, 0xf4a261, 0x2a9d8f, 0xffffff, 0x6d597a, 0xe9c46a, 0x264653, 0xf28482, 0x84a59d].map(hex);
const PANTS = [0x2b2d42, 0x495057, 0x6b5b45, 0x1d3557, 0x343a40].map(hex);
const HAIR = [0x1d1a19, 0x2b211c, 0x3b2f2f].map(hex);
const GREY = [0xb8b5ae, 0x9e9a93, 0xd2cfc8].map(hex);
const SHOES = [0x2b2622, 0x4a3a2e, 0x6b4f3a, 0x30343a, 0xe9e6df].map(hex);
const ACC = [0x5b4636, 0xe9dcc0, 0x7a2e2e, 0x2f4858, 0xd9c48f].map(hex);
const NAMES = ['ป้าสมศรี', 'ลุงประยูร', 'พี่แจ็ค', 'น้องฝน', 'คุณวิภา', 'พี่ต้น', 'ป้านวล', 'น้องเบียร์', 'ลุงชาญ', 'พี่ปุ้ย'];
const SMALLTALK = ['วันนี้ร้อนจังเลยนะ', 'จะไปไหนเหรอ', 'ตลาดเช้าคึกคักดี', 'ระวังรถนะ ข้ามทางม้าลายดีกว่า', 'หอชมเมืองเดินไปไม่ไกลหรอก', 'ฝนทำท่าจะตกแล้ว', 'แถวนี้ของกินอร่อยเยอะ'];

function rng(seed: number) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// กิจวัตรตามเวลา (ค่าตั้งต้นในเกม ไม่ใช่สถิติจริง): จุดหมายประเภทต่าง ๆ ที่คนเดินถนนเลือกไปตามช่วงเวลา
export interface Poi { id: string; name: string; x: number; z: number; kind: 'commute' | 'food' | 'worship' | 'leisure' | 'pier' }
const ACT: Record<Poi['kind'], string> = { commute: 'กำลังไปขึ้นรถไฟฟ้า', food: 'ไปหาอะไรกิน', worship: 'ไปไหว้พระ', leisure: 'มาเดินเล่นพักผ่อน', pier: 'จะไปขึ้นเรือข้ามฟาก' };
function poiWeight(kind: Poi['kind'], h: number) {
  const In = (a: number, b: number) => h >= a && h < b;
  switch (kind) {
    case 'commute': return In(6, 9.5) || In(16.5, 19.5) ? 3 : In(9.5, 22) ? 0.6 : 0.1;
    case 'food': return In(6, 8) || In(11, 13.5) || In(17, 20.5) ? 3 : In(8, 22) ? 0.7 : 0.15;
    case 'worship': return In(6, 9) || In(15.5, 18.5) ? 1.5 : In(9, 18) ? 0.4 : 0;
    case 'leisure': return In(5.5, 8.5) || In(16, 19) ? 2 : In(8.5, 21) ? 0.5 : 0.1;
    case 'pier': return In(6, 19) ? 0.6 : 0;
  }
}
/** จำนวนคนบนถนนตามช่วงเวลา (สัดส่วนของค่าสูงสุดตามคุณภาพกราฟิก) */
export function crowd(h: number) { return h < 5 ? 0.25 : h < 7 ? 0.6 : h < 21 ? 1 : h < 23 ? 0.6 : 0.3; }

export interface Npc {
  id: number; kind: 'walker' | 'staff' | 'customer'; name: string; lines: string[];
  root: THREE.Group; mat: THREE.MeshStandardMaterial; uSwing: { value: THREE.Vector2 }; activity: string; rig?: Rig; variant?: string;
  x: number; z: number; y: number; heading: number; speed: number; vmax: number; tri: Tri | null;
  path: PathPt[]; idx: number; wait: number; blockT?: number; phase: number; plan: { x: number; z: number; y: number; wait: number }[];
  staffKey?: string; interior?: string; talkT: number; level: number;
}

export class NPCs {
  list: Npc[] = [];
  root = new THREE.Group();
  max = 14;
  private nextId = 1;
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
  pois: Poi[] = [];
  hold: ((x: number, z: number, path: PathPt[], idx: number) => boolean) | null = null;
  /** หนึ่งเมชต่อคน: แขนขาแกว่งใน vertex shader (attribute limb) → 1 draw call ต่อ NPC */
  private npcMat(): { mat: THREE.MeshStandardMaterial; uSwing: { value: THREE.Vector2 } } {
    const mat = this.mat.clone(); const uSwing = { value: new THREE.Vector2(0, 0) };
    mat.onBeforeCompile = sh => {
      sh.uniforms.uSwing = uSwing;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
        attribute float limb; uniform vec2 uSwing;
        vec3 swingIt(vec3 p) {
          if (limb < 0.5) return p;
          vec3 piv = limb < 1.5 ? vec3(-0.1, 0.78, 0.0) : limb < 2.5 ? vec3(0.1, 0.78, 0.0) : limb < 3.5 ? vec3(-0.27, 1.32, 0.0) : vec3(0.27, 1.32, 0.0);
          float sg = (limb < 1.5 || limb > 3.5) ? 1.0 : -1.0; float k = limb > 2.5 ? 0.8 : 1.0;
          float a = sg * sin(uSwing.x) * uSwing.y * k;
          vec3 q = p - piv; float c = cos(a), s = sin(a);
          return piv + vec3(q.x, q.y * c - q.z * s, q.y * s + q.z * c);
        }`).replace('#include <begin_vertex>', 'vec3 transformed = swingIt(vec3(position));').replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(normal);');
    };
    mat.customProgramCacheKey = () => 'npc-swing';
    return { mat, uSwing };
  }
  private r = rng(77);
  stats = { spawned: 0, despawned: 0, pathsFailed: 0, customers: 0, routines: 0, pedWaits: 0, marketShoppers: 0 };
  constructor(public nav: NavMesh, public interiors: InteriorManager) { this.root.name = 'npcs'; }

  /** Blender models (null → primitive-shape NPCs) */
  models: Models | null = null;
  private modelRig(seed: number, kind: Npc['kind']) {
    const r = rng(seed);
    const v = kind === 'staff' ? (r() < 0.6 ? 'npc_woman' : 'npc_man') : (() => { const x = r(); return x < 0.42 ? 'npc_man' : x < 0.8 ? 'npc_woman' : 'npc_elder'; })();
    const tpl = this.models!.chars.get(v); if (!tpl) return null;
    const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
    const C = (c: RGB) => new THREE.Color(c[0], c[1], c[2]);
    const elder = v === 'npc_elder';
    const pal = [C(pick(SKIN)), C(pick(SHIRT)), C(pick(PANTS)), C(elder ? pick(GREY) : pick(HAIR)), C(pick(SHOES)), C(pick(ACC))];
    const rig = instRig(tpl);
    const { mat } = modelMaterial({ palette: pal });
    rig.mesh.material = mat; rig.mesh.castShadow = true;
    const root = new THREE.Group(); root.add(rig.root);
    root.scale.setScalar((elder ? 0.95 : 0.96) + r() * 0.1);
    return { root, mat, uSwing: { value: new THREE.Vector2() }, rig, variant: v };
  }

  private model(seed: number) {
    const r = rng(seed);
    const skin = SKIN[Math.floor(r() * SKIN.length)], shirt = SHIRT[Math.floor(r() * SHIRT.length)], pants = PANTS[Math.floor(r() * PANTS.length)], hair = HAIR[Math.floor(r() * HAIR.length)];
    const tall = 0.92 + r() * 0.16;
    const root = new THREE.Group();
    const body = new GB();
    body.box(0, 1.08, 0, 0.42, 0.56, 0.24, 0, shirt);
    body.box(0, 0.78, 0, 0.4, 0.12, 0.23, 0, pants);
    body.box(0, 1.42, 0, 0.12, 0.1, 0.12, 0, skin);
    body.box(0, 1.6, 0, 0.27, 0.3, 0.27, 0, skin);
    body.box(0, 1.76, -0.01, 0.29, 0.1, 0.29, 0, hair);
    body.box(0, 1.66, -0.12, 0.28, 0.24, 0.06, 0, hair);
    for (const x of [-0.06, 0.06]) body.box(x, 1.62, 0.137, 0.035, 0.035, 0.01, 0, [0.1, 0.1, 0.1]);
    if (r() < 0.25) body.box(0, 1.1, -0.17, 0.3, 0.34, 0.12, 0, SHIRT[Math.floor(r() * SHIRT.length)]);   // bag
    const parts: THREE.BufferGeometry[] = [];
    const tag = (g: THREE.BufferGeometry, id: number) => { g.setAttribute('limb', new THREE.Float32BufferAttribute(new Array(g.attributes.position.count).fill(id), 1)); g.deleteAttribute('uv'); return g; };
    parts.push(tag(body.build(), 0));
    const limb = (id: number, x: number, y: number, w: number, len: number, c1: RGB, c2: RGB) => {
      const gb = new GB(); gb.box(x, y - len * 0.3, 0, w, len * 0.6, w, 0, c1); gb.box(x, y - len * 0.8, 0, w * 0.9, len * 0.4, w * 0.9, 0, c2);
      parts.push(tag(gb.build(), id));
    };
    limb(1, -0.1, 0.78, 0.15, 0.78, pants, pants); limb(2, 0.1, 0.78, 0.15, 0.78, pants, pants);
    limb(3, -0.27, 1.32, 0.11, 0.62, shirt, skin); limb(4, 0.27, 1.32, 0.11, 0.62, shirt, skin);
    const { mat, uSwing } = this.npcMat();
    const mesh = new THREE.Mesh(mergeGeometries(parts, false)!, mat); mesh.castShadow = true; mesh.frustumCulled = true; root.add(mesh);
    root.scale.setScalar(tall);
    return { root, mat, uSwing };
  }

  private spawn(kind: Npc['kind'], x: number, z: number, y: number, tri: Tri | null, extra: Partial<Npc> = {}): Npc {
    const m = (this.models && this.modelRig(this.nextId * 7919 + 13, kind)) || this.model(this.nextId * 7919 + 13);
    const n: Npc = { id: this.nextId++, kind, name: NAMES[Math.floor(this.r() * NAMES.length)], lines: SMALLTALK, activity: '', ...m,
      x, z, y, heading: this.r() * 6.28, speed: 0, vmax: 1.05 + this.r() * 0.5, tri, path: [], idx: 0, wait: this.r() * 2, phase: this.r() * 6, plan: [], talkT: 0, level: 0, ...extra };
    this.root.add(n.root); this.list.push(n); this.stats.spawned++;
    return n;
  }
  private remove(n: Npc) {
    this.root.remove(n.root); if (!n.rig) n.root.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); }); n.mat.dispose();   // model geometry is shared
    this.list = this.list.filter(k => k !== n); this.stats.despawned++;
  }

  /** สุ่มสามเหลี่ยมทางเท้า/ทางเดิน/สวน ภายในวงแหวนรอบจุด (เฉพาะ tile ที่โหลดแล้ว) */
  private randomWalkable(cx: number, cz: number, rMin: number, rMax: number): { x: number; z: number; y: number; tri: Tri } | null {
    for (let k = 0; k < 40; k++) {
      const a = this.r() * Math.PI * 2, d = rMin + this.r() * (rMax - rMin);
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      const t = this.nav.findTri(x, z, 0.1, 0.4);
      if (t && (t.type === 1 || t.type === 2 || t.type === 3) && t.tile.chunk) return { x, z, y: t.yAt(x, z), tri: t };
    }
    return null;
  }

  update(dt: number, player: { x: number; z: number; y: number }, hours: number) {
    // staff: one per interior NPC slot during working hours
    for (const L of this.interiors.loaded.values()) {
      L.data.npcs.forEach((s, k) => {
        const key = `${L.data.id}:${k}`;
        const on = hours >= s.hours[0] && hours < s.hours[1];
        const ex = this.list.find(n => n.staffKey === key);
        if (on && !ex) {
          const n = this.spawn('staff', s.x, s.z, s.y, null, { staffKey: key, interior: L.data.id, name: s.name, lines: s.lines, heading: s.face, level: s.level });
          n.vmax = 0;
        } else if (!on && ex) this.remove(ex);
      });
    }
    for (const n of [...this.list]) if (n.staffKey && !this.interiors.loaded.has(n.staffKey.split(':')[0])) this.remove(n);
    // walkers: keep a population around the player
    const walkers = this.list.filter(n => n.kind !== 'staff');
    if (walkers.length > Math.round(this.max * crowd(hours)) + 2) { const far = walkers.filter(n => Math.hypot(n.x - player.x, n.z - player.z) > 60 && n.kind === 'walker')[0]; if (far) this.remove(far); }
    if (walkers.length < Math.round(this.max * crowd(hours))) {
      const p = this.randomWalkable(player.x, player.z, 18, 75);
      if (p) {
        const store = this.interiors.loaded.get('store');
        const market = this.interiors.loaded.get('market');
        const shopper = market && hours >= 5 && hours < 18 && this.r() < 0.45 && Math.hypot(market.sum.center[0] - p.x, market.sum.center[1] - p.z) < 130;
        const cust = !shopper && store && this.r() < 0.3 && Math.hypot(store.sum.center[0] - p.x, store.sum.center[1] - p.z) < 90;
        const n = this.spawn(cust || shopper ? 'customer' : 'walker', p.x, p.z, p.y, p.tri);
        if (shopper && market) {
          // ลูกค้าตลาด: แวะ 2–3 แผง แล้วเดินออก
          const stalls = market.acts.filter(a => a.act === 'buy'); // exit point must be outside the hall: the market footprint is ~23 × 82 m, so a point 30–60 m from its centre can still be inside it
          const fp = market.data.footprint as [number, number][]; const inFp = (x: number, z: number) => { let ins = false; for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) { const [xi, zi] = fp[i], [xj, zj] = fp[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) ins = !ins; } return ins; };
          let out: { x: number; z: number; y: number } | null = null;
          for (let t = 0; t < 8 && !out; t++) { const c = this.randomWalkable(market.sum.center[0], market.sum.center[1], 30, 70); if (c && !inFp(c.x, c.z)) out = c; }
          const k = 2 + Math.floor(this.r() * 2);
          for (let q = 0; q < k && stalls.length; q++) { const a = stalls[Math.floor(this.r() * stalls.length)]; n.plan.push({ x: a.x + (this.r() - 0.5) * 0.8, z: a.z, y: a.y, wait: 3 + this.r() * 5 }); }
          if (out) n.plan.push({ x: out.x, z: out.z, y: out.y, wait: 1 });
          n.activity = 'มาซื้อกับข้าวที่ตลาด'; n.lines = ['ตอนนี้มาซื้อกับข้าวที่ตลาด', ...SMALLTALK]; this.stats.marketShoppers++;
        } else if (cust && store) {
          const shop = store.acts.filter(a => a.act === 'shop'); const pay = store.acts.find(a => a.act === 'pay');
          const s1 = shop[Math.floor(this.r() * shop.length)];
          const out = this.randomWalkable(store.sum.center[0], store.sum.center[1], 15, 40);
          if (s1 && pay && out) { n.plan = [{ x: s1.x, z: s1.z, y: s1.y, wait: 3 }, { x: pay.x + 0.6, z: pay.z, y: pay.y, wait: 3 }, { x: out.x, z: out.z, y: out.y, wait: 1 }]; this.stats.customers++; }
        }
      }
    }
    const others = [player, ...this.list];
    for (const n of [...this.list]) {
      const dp = Math.hypot(n.x - player.x, n.z - player.z);
      if (n.kind !== 'staff' && (dp > 130 || (n.tri && !this.nav.tiles.has(n.tri.tile.key)))) { this.remove(n); continue; }
      n.root.visible = dp < 85;
      if (n.kind === 'staff') { this.pose(n, dt, 0); this.face(n, player, dp, dt); continue; }
      if (n.talkT > 0) { n.talkT -= dt; this.pose(n, dt, 0); this.face(n, player, dp, dt); continue; }
      if (!n.path.length || n.idx >= n.path.length) {
        n.wait -= dt; n.speed = 0;
        if (n.wait <= 0) {
          let goal: { x: number; z: number; y: number; wait: number } | null = n.plan.shift() ?? null;
          if (!goal) {
            // daily routine: often head for a place that suits the time of day, otherwise stroll
            const near = this.pois.filter(p => Math.hypot(p.x - n.x, p.z - n.z) < 220).map(p => ({ p, w: poiWeight(p.kind, hours) }));
            const W = near.reduce((a, b) => a + b.w, 0);
            if (n.kind === 'walker' && W > 0 && this.r() < 0.55) {
              let r = this.r() * W; const pick = near.find(q => (r -= q.w) <= 0)!.p;
              const g = this.randomWalkable(pick.x, pick.z, 0, 8);
              if (g) { goal = { ...g, wait: 15 + this.r() * 40 }; n.activity = `${ACT[pick.kind]} (${pick.name})`; this.stats.routines++; }
            }
            if (!goal) { const g = this.randomWalkable(n.x, n.z, 10, 60); if (g) { goal = { ...g, wait: 1 + this.r() * 4 }; n.activity = 'เดินเล่นแถวนี้'; } }
            if (n.activity) n.lines = [`ตอนนี้${n.activity}`, ...SMALLTALK];
          }
          if (goal && n.tri) {
            const gt = this.nav.nearest(goal.x, goal.z, 1.5, goal.y, 1);
            const p = gt && this.nav.findPathFrom(n.tri, n.x, n.z, gt.tri, gt.x, gt.z, 20000);
            if (p && !p.points.some(q => q.off)) { n.path = p.points; n.idx = 1; n.wait = goal.wait; }
            else { this.stats.pathsFailed++; n.wait = 1; if (n.kind === 'customer') n.plan = []; }
          }
        }
      } else {
        // simple separation: slow down if someone is right in front
        let block = false;
        const fx = Math.sin(n.heading), fz = Math.cos(n.heading);
        for (const o of others) {
          if (o === n) continue; const dx = o.x - n.x, dz = o.z - n.z; const d = Math.hypot(dx, dz);
          if (d < 0.9 && (dx * fx + dz * fz) > 0.2 && Math.abs(o.y - n.y) < 1) { block = true; break; }
        }
        const held = !!this.hold && this.hold(n.x, n.z, n.path, n.idx);
        if (held) this.stats.pedWaits++;
        // two people facing each other in a narrow aisle would otherwise both crawl forever: after 1.5 s of being blocked, squeeze past
        n.blockT = block ? (n.blockT ?? 0) + dt : 0;
        if (n.blockT > 1.5) block = false;
        const want = held ? 0 : block ? 0.15 : n.vmax;
        n.speed += (want - n.speed) * Math.min(1, dt * 4);
        let step = n.speed * dt;
        while (step > 0 && n.idx < n.path.length) {
          const w = n.path[n.idx]; const dx = w.x - n.x, dz = w.z - n.z; const d = Math.hypot(dx, dz);
          if (d <= step) { n.x = w.x; n.z = w.z; n.y = w.y; step -= d; n.idx++; }
          else { n.x += dx / d * step; n.z += dz / d * step; step = 0; }
        }
        if (n.tri) { const r = this.nav.moveOnSurface(n.tri, n.x, n.z, 6); n.tri = r.tri; n.y += (r.y - n.y) * Math.min(1, dt * 12); }
        const w = n.path[Math.min(n.idx, n.path.length - 1)];
        const h = Math.atan2(w.x - n.x, w.z - n.z);
        if (Math.hypot(w.x - n.x, w.z - n.z) > 0.05) { let dh = h - n.heading; while (dh > Math.PI) dh -= 6.283; while (dh < -Math.PI) dh += 6.283; n.heading += dh * Math.min(1, dt * 6); }
      }
      this.pose(n, dt, n.speed);
    }
  }
  private face(n: Npc, p: { x: number; z: number }, d: number, dt: number) {
    if (d < 4) { const h = Math.atan2(p.x - n.x, p.z - n.z); let dh = h - n.heading; while (dh > Math.PI) dh -= 6.283; while (dh < -Math.PI) dh += 6.283; n.heading += dh * Math.min(1, dt * 3); }
  }
  private pose(n: Npc, dt: number, speed: number) {
    n.phase += dt * (3 + speed * 3.4) * (speed > 0.05 ? 1 : 0.15);
    const a = Math.min(1, speed / 1.3) * 0.6;
    n.uSwing.value.set(n.phase, a);
    if (n.rig) {
      const sw = Math.sin(n.phase), cw = Math.cos(n.phase), r = n.rig;
      setBone(r, 'thighl', sw * a); setBone(r, 'thighr', -sw * a);
      setBone(r, 'shinl', Math.max(0, -cw) * a * 1.1); setBone(r, 'shinr', Math.max(0, cw) * a * 1.1);
      setBone(r, 'upperarml', -sw * a * 0.85); setBone(r, 'upperarmr', sw * a * 0.85);
      setBone(r, 'forearml', -0.15 - 0.3 * a); setBone(r, 'forearmr', -0.15 - 0.3 * a);
      setBone(r, 'hips', 0.04 * a, sw * 0.05 * a, 0);
      if (n.kind === 'staff') setBone(r, 'head', 0.05, Math.sin(n.phase * 0.7) * 0.25, 0);
    }
    n.root.position.set(n.x, n.y + Math.abs(Math.cos(n.phase)) * 0.03 * Math.min(1, speed), n.z); n.root.rotation.y = n.heading;
  }
  nearest(x: number, z: number, y: number, r = 2.2): Npc | null {
    let best: Npc | null = null, bd = r;
    for (const n of this.list) { const d = Math.hypot(n.x - x, n.z - z); if (d < bd && Math.abs(n.y - y) < 1.2) { bd = d; best = n; } }
    return best;
  }
  agents() { return this.list.map(n => ({ x: n.x, z: n.z, y: n.y })); }
}
