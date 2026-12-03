// "ปลาทู" — นักเดินทางตัวเล็ก สวมงอบ เสื้อลายทาง ผ้าขาวม้าคาดเอว กระเป๋าเป้สีเหลือง (ออกแบบใหม่ทั้งหมด)
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { instRig, modelMaterial, offsetBone, setBone, type Rig } from './Models';

function mat(c: number, rough = 0.7) { return new THREE.MeshStandardMaterial({ color: c, roughness: rough }); }

function stripeTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d')!;
  x.fillStyle = '#2a9d8f'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#e9f5f2'; for (let y = 0; y < 64; y += 16) x.fillRect(0, y, 64, 6);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2); return t;
}
function plaidTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d')!;
  x.fillStyle = '#c0392b'; x.fillRect(0, 0, 64, 64);
  x.fillStyle = 'rgba(30,60,140,.75)'; for (let k = 0; k < 64; k += 16) { x.fillRect(k, 0, 7, 64); x.fillRect(0, k, 64, 7); }
  x.fillStyle = 'rgba(255,255,255,.35)'; for (let k = 8; k < 64; k += 16) { x.fillRect(k, 0, 2, 64); x.fillRect(0, k, 64, 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 1); return t;
}

export class Character {
  root = new THREE.Group();
  private body = new THREE.Group();
  private hips = new THREE.Group();
  private legL = new THREE.Group(); private legR = new THREE.Group();
  private kneeL = new THREE.Group(); private kneeR = new THREE.Group();
  private armL = new THREE.Group(); private armR = new THREE.Group();
  private head = new THREE.Group();
  private pack = new THREE.Group();
  private phase = 0;
  private idleT = 0;
  silhouette!: THREE.Group;
  speedNorm = 0; // 0..1 (walk), >1 run

  /** skinned model from Blender (null = fall back to the primitive-shape character below) */
  rig: Rig | null = null;

  constructor(model?: THREE.Object3D | null) {
    const skin = mat(0xc68b59, 0.6), shirt = new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.8 });
    const shorts = mat(0x6b5b45), sandal = mat(0x3b2b20), hair = mat(0x1d1a19, 0.5), hat = mat(0xd9b46a, 0.9), hatBand = mat(0x8c3b2a);
    const packM = mat(0xf2c14e, 0.6), packD = mat(0xc99a2e), cloth = new THREE.MeshStandardMaterial({ map: plaidTexture(), roughness: 0.8 });
    const eye = new THREE.MeshBasicMaterial({ color: 0x1a1a1a }), cheek = new THREE.MeshBasicMaterial({ color: 0xe07a6a });
    const box = (w: number, h: number, d: number, m: THREE.Material, r = 0) => {
      const g = r > 0 ? new THREE.CapsuleGeometry(Math.min(w, d) / 2, Math.max(0.01, h - Math.min(w, d)), 4, 10) : new THREE.BoxGeometry(w, h, d);
      const mesh = new THREE.Mesh(g, m); mesh.castShadow = true; return mesh;
    };
    // proportions: total ~1.25 m tall, chibi head
    this.root.add(this.body);
    this.body.scale.setScalar(1.28);
    this.body.add(this.hips); this.hips.position.y = 0.52;
    // legs
    for (const [leg, knee, x] of [[this.legL, this.kneeL, -0.085], [this.legR, this.kneeR, 0.085]] as const) {
      leg.position.set(x, 0, 0); this.hips.add(leg);
      const thigh = box(0.12, 0.26, 0.12, shorts, 1); thigh.position.y = -0.12; leg.add(thigh);
      knee.position.y = -0.25; leg.add(knee);
      const shin = box(0.095, 0.24, 0.095, skin, 1); shin.position.y = -0.11; knee.add(shin);
      const foot = box(0.11, 0.05, 0.2, sandal); foot.position.set(0, -0.245, 0.04); knee.add(foot);
    }
    // torso
    const torso = box(0.34, 0.36, 0.22, shirt, 1); torso.position.y = 0.2; this.hips.add(torso);
    const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.165, 0.08, 16), cloth); sash.position.y = 0.03; sash.castShadow = true; this.hips.add(sash);
    const knot = box(0.07, 0.14, 0.04, cloth); knot.position.set(0.1, -0.03, 0.12); knot.rotation.z = 0.3; this.hips.add(knot);
    // arms
    for (const [arm, x] of [[this.armL, -0.21], [this.armR, 0.21]] as const) {
      arm.position.set(x, 0.33, 0); this.hips.add(arm);
      const sleeve = box(0.11, 0.14, 0.11, shirt, 1); sleeve.position.y = -0.05; arm.add(sleeve);
      const fore = box(0.08, 0.24, 0.08, skin, 1); fore.position.y = -0.2; arm.add(fore);
    }
    // backpack
    this.pack.position.set(0, 0.24, -0.15); this.hips.add(this.pack);
    const pb = box(0.28, 0.3, 0.13, packM, 1); this.pack.add(pb);
    const pf = box(0.2, 0.12, 0.05, packD); pf.position.set(0, -0.06, -0.08); this.pack.add(pf);
    // head
    this.head.position.y = 0.52; this.hips.add(this.head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 16), skin); skull.scale.set(1, 1.02, 0.95); skull.position.y = 0.05; skull.castShadow = true; this.head.add(skull);
    const hairM = new THREE.Mesh(new THREE.SphereGeometry(0.175, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), hair); hairM.position.y = 0.07; hairM.rotation.x = -0.25; this.head.add(hairM);
    for (const x of [-0.06, 0.06]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), eye); e.position.set(x, 0.05, 0.155); e.scale.set(1, 1.3, 0.5); this.head.add(e);
      const ch = new THREE.Mesh(new THREE.CircleGeometry(0.025, 10), cheek); ch.position.set(x * 1.6, 0.0, 0.152); ch.rotation.y = x > 0 ? 0.4 : -0.4; this.head.add(ch);
    }
    const smile = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.007, 6, 12, Math.PI), eye); smile.position.set(0, -0.015, 0.158); smile.rotation.z = Math.PI; this.head.add(smile);
    // งอบ (conical hat)
    const hatM = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.2, 24, 1, true), hat); hatM.position.y = 0.27; hatM.castShadow = true;
    (hatM.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide; this.head.add(hatM);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 0.035, 18), hatBand); band.position.y = 0.2; this.head.add(band);
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.006, 4, 20, Math.PI), hatBand); strap.position.set(0, 0.1, 0.02); strap.rotation.set(0, 0, Math.PI); this.head.add(strap);

    // fewer draw calls: within every joint, merge the untextured parts into one vertex-coloured mesh
    const flat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, side: THREE.DoubleSide });
    const joints: THREE.Object3D[] = []; this.root.traverse(o => { if (!(o as THREE.Mesh).isMesh) joints.push(o); });
    for (const j of joints) {
      const parts = j.children.filter(c => (c as THREE.Mesh).isMesh && !((c as THREE.Mesh).material as THREE.MeshStandardMaterial).map) as THREE.Mesh[];
      if (parts.length < 2) continue;
      const geos = parts.map(m => {
        m.updateMatrix(); let g = m.geometry.clone().applyMatrix4(m.matrix); if (g.index) g = g.toNonIndexed();
        const c = ((m.material as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1));
        const n = g.attributes.position.count; const col = new Float32Array(n * 3); for (let k = 0; k < n; k++) { col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b; }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3)); for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(a)) g.deleteAttribute(a);
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
        return g;
      });
      const merged = mergeGeometries(geos, false); if (!merged) continue;
      for (const m of parts) j.remove(m);
      j.add(new THREE.Mesh(merged, flat));
    }
    this.root.traverse(o => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).castShadow = true; o.renderOrder = 20; } });

    // see-through silhouette (drawn where the character is hidden behind buildings)
    // opaque pass ordering: world (0) -> silhouette (10) -> character (20)
    const silM = new THREE.MeshBasicMaterial({ color: 0x3fb8a8, depthFunc: THREE.GreaterDepth, depthWrite: false });
    if (model) {
      // Blender model: the joint groups above stay as an invisible pose source; the pose is copied onto the bones each frame
      const r = this.rig = instRig(model);
      r.mesh.material = modelMaterial({ stripes: new THREE.Color(0.91, 0.96, 0.95) }).mat;
      r.mesh.castShadow = true; r.mesh.renderOrder = 20; r.mesh.frustumCulled = false;
      this.root.remove(this.body); this.root.add(r.root); r.root.position.y = 0.015;   // soles just above the walk surface (no z-fighting with the ground)
      const sil = new THREE.SkinnedMesh(r.mesh.geometry, silM); sil.bind(r.mesh.skeleton, r.mesh.bindMatrix);
      sil.renderOrder = 10; sil.frustumCulled = false;
      this.silhouette = new THREE.Group(); this.silhouette.add(sil);
    } else {
      this.silhouette = this.root.clone(true);
      this.silhouette.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = silM; m.castShadow = false; m.renderOrder = 10; } });
    }
  }

  /** copy the joint-group pose onto the skinned model's bones (joint names: the procedural rig's left side is at -x = the model's .R side) */
  private applyRig() {
    const r = this.rig!; const ws = this.w.sit;
    setBone(r, 'hips', this.hips.rotation.x, this.hips.rotation.y, this.hips.rotation.z);
    offsetBone(r, 'hips', 0, (this.hips.position.y - 0.52) * 1.28 * 1.2 - 0.07 * ws, 0);
    setBone(r, 'thighr', this.legL.rotation.x, this.legL.rotation.y, this.legL.rotation.z);
    setBone(r, 'thighl', this.legR.rotation.x, this.legR.rotation.y, this.legR.rotation.z);
    setBone(r, 'shinr', this.kneeL.rotation.x); setBone(r, 'shinl', this.kneeR.rotation.x);
    // the model is built in a relaxed A-pose, so the procedural rig's default 0.12 rad arm spread is removed
    setBone(r, 'upperarmr', this.armL.rotation.x, 0, this.armL.rotation.z + 0.12);
    setBone(r, 'upperarml', this.armR.rotation.x, 0, this.armR.rotation.z - 0.12);
    const s = Math.min(1, this.speedNorm);
    const bend = -0.18 - 0.35 * s;
    setBone(r, 'forearmr', bend - 0.5 * this.w.eat * 0.4);
    setBone(r, 'forearml', bend - 1.5 * this.w.eat - 0.6 * this.w.act);
    setBone(r, 'head', this.head.rotation.x, this.head.rotation.y, 0);
  }

  private w = { sit: 0, eat: 0, act: 0, air: 0 };
  private eatT = 0;
  hidden = false;
  /** speed in m/s; dt seconds; st = pose flags (blended smoothly) */
  animate(dt: number, speed: number, st: { sit?: boolean; eat?: boolean; interact?: boolean; air?: boolean } = {}) {
    const walk = Math.min(1.6, speed / 2.6);
    this.speedNorm += (walk - this.speedNorm) * Math.min(1, dt * 8);
    const s = this.speedNorm;
    this.phase += dt * (4.2 + 3.5 * Math.min(s, 1.6)) * (s > 0.02 ? 1 : 0);
    const sw = Math.sin(this.phase), cw = Math.cos(this.phase);
    const amp = Math.min(1, s) * 0.62 + Math.max(0, s - 1) * 0.35;
    this.legL.rotation.x = sw * amp; this.legR.rotation.x = -sw * amp;
    this.kneeL.rotation.x = Math.max(0, -cw) * amp * 1.1; this.kneeR.rotation.x = Math.max(0, cw) * amp * 1.1;
    this.armL.rotation.x = -sw * amp * 0.9; this.armR.rotation.x = sw * amp * 0.9;
    this.armL.rotation.z = -0.12; this.armR.rotation.z = 0.12;
    this.hips.position.y = 0.52 + Math.abs(cw) * 0.035 * Math.min(1, s * 1.5);
    this.hips.rotation.x = 0.05 * s + 0.08 * Math.max(0, s - 1);
    this.hips.rotation.y = sw * 0.06 * s;
    this.pack.rotation.x = -Math.abs(sw) * 0.06 * s;
    // idle: breathing + occasional look-around
    this.idleT += dt;
    const idle = Math.max(0, 1 - s * 3);
    this.head.rotation.y = idle * Math.sin(this.idleT * 0.6) * 0.45 * (Math.sin(this.idleT * 0.21) > 0.3 ? 1 : 0.2);
    this.head.rotation.x = -0.04 + idle * Math.sin(this.idleT * 1.7) * 0.015;
    this.hips.scale.y = 1 + idle * Math.sin(this.idleT * 2.4) * 0.012;
    // ---- pose blending (sit / eat / interact / jump) ----
    const k = Math.min(1, dt * 7);
    this.w.sit += ((st.sit ? 1 : 0) - this.w.sit) * k; this.w.eat += ((st.eat ? 1 : 0) - this.w.eat) * k;
    this.w.act += ((st.interact ? 1 : 0) - this.w.act) * Math.min(1, dt * 10); this.w.air += ((st.air ? 1 : 0) - this.w.air) * Math.min(1, dt * 12);
    const L = (a: number, b: number, t: number) => a + (b - a) * t;
    const ws = this.w.sit, wa = this.w.air;
    if (ws > 0.001) {
      this.legL.rotation.x = L(this.legL.rotation.x, -1.5, ws); this.legR.rotation.x = L(this.legR.rotation.x, -1.5, ws);
      this.kneeL.rotation.x = L(this.kneeL.rotation.x, 1.5, ws); this.kneeR.rotation.x = L(this.kneeR.rotation.x, 1.5, ws);
      this.hips.position.y = L(this.hips.position.y, 0.37, ws); this.hips.rotation.x = L(this.hips.rotation.x, -0.05, ws);
      this.armL.rotation.x = L(this.armL.rotation.x, -0.55, ws); this.armR.rotation.x = L(this.armR.rotation.x, -0.55, ws);
    }
    if (wa > 0.001) {
      this.legL.rotation.x = L(this.legL.rotation.x, -0.7, wa); this.legR.rotation.x = L(this.legR.rotation.x, -0.2, wa);
      this.kneeL.rotation.x = L(this.kneeL.rotation.x, 1.1, wa); this.kneeR.rotation.x = L(this.kneeR.rotation.x, 0.6, wa);
      this.armL.rotation.x = L(this.armL.rotation.x, -2.2, wa); this.armR.rotation.x = L(this.armR.rotation.x, -2.2, wa);
    }
    if (this.w.eat > 0.001) {
      this.eatT += dt;
      const bite = (Math.sin(this.eatT * 3.2) + 1) / 2;
      this.armR.rotation.x = L(this.armR.rotation.x, -1.0 - bite * 1.3, this.w.eat); this.armR.rotation.z = L(this.armR.rotation.z, -0.35, this.w.eat);
      this.armL.rotation.x = L(this.armL.rotation.x, -0.9, this.w.eat);
      this.head.rotation.x = L(this.head.rotation.x, 0.15 + bite * 0.1, this.w.eat);
    }
    if (this.w.act > 0.001) { this.armR.rotation.x = L(this.armR.rotation.x, -1.35, this.w.act); this.head.rotation.x = L(this.head.rotation.x, 0.12, this.w.act); }
    this.root.visible = !this.hidden; this.silhouette.visible = !this.hidden;
    if (this.rig) { this.applyRig(); return; }
    // copy pose to silhouette
    const src: THREE.Object3D[] = []; const dst: THREE.Object3D[] = [];
    this.root.traverse(o => src.push(o)); this.silhouette.traverse(o => dst.push(o));
    for (let k = 1; k < src.length && k < dst.length; k++) { dst[k].position.copy(src[k].position); dst[k].rotation.copy(src[k].rotation); dst[k].scale.copy(src[k].scale); }
    this.silhouette.position.copy(this.root.position); this.silhouette.rotation.copy(this.root.rotation);
  }
}
