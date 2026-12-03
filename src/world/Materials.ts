// วัสดุและเท็กซ์เจอร์ที่วาดขึ้นเองด้วย canvas (ไม่ใช้ภาพจากภายนอก)
import * as THREE from 'three';
import type { PbrLibrary } from '../gfx/Graphics';

const THAI_FONT = '"Noto Sans Thai","Sarabun","Leelawadee UI","Thonburi","Tahoma","Loma","Garuda",sans-serif';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}
function tex(c: HTMLCanvasElement, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 4;
  return t;
}
function rnd(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function noise(ctx: CanvasRenderingContext2D, w: number, h: number, amt: number, seed = 1) {
  const r = rnd(seed); const img = ctx.getImageData(0, 0, w, h);
  for (let k = 0; k < img.data.length; k += 4) {
    const n = (r() - 0.5) * amt;
    img.data[k] += n; img.data[k + 1] += n; img.data[k + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

export const FACADE_VARIANTS = 4;
export const SIGN_TEXTS = ['ก๋วยเตี๋ยว', 'ข้าวมันไก่', 'ร้านยา', 'กาแฟสด', 'ซ่อมมือถือ', 'ร้านทอง', 'เครื่องเขียน', 'ข้าวแกง',
  'ร้านตัดผม', 'อะไหล่', 'ขนมปัง', 'ผลไม้', 'ร้านผ้า', 'ชาเย็น', 'ของชำ', 'ซักรีด'];

export class Materials {
  asphalt: THREE.MeshStandardMaterial;
  asphaltMinor: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  curb: THREE.MeshStandardMaterial;
  curbPlain: THREE.MeshStandardMaterial;
  path: THREE.MeshStandardMaterial;
  grass: THREE.MeshStandardMaterial;
  compound: THREE.MeshStandardMaterial;
  parking: THREE.MeshStandardMaterial;
  median: THREE.MeshStandardMaterial;
  paintWhite: THREE.MeshBasicMaterial;
  paintYellow: THREE.MeshBasicMaterial;
  water: THREE.ShaderMaterial;
  /** physically based river water (Fresnel + sky reflection from the IBL, two scrolling normal maps) — used when the sky/IBL is on */
  waterPbr: THREE.MeshStandardMaterial;
  private wetU = { uWet: { value: 0 }, uPud: { value: 0 }, uPuddle: { value: null as THREE.Texture | null } };
  private orig = new Map<THREE.MeshStandardMaterial, Record<string, unknown>>();
  pbrApplied: string[] = [];
  /** use the PBR water (needs the sky/IBL to have something to reflect) */
  useWaterPbr = false;
  shopfront: THREE.MeshStandardMaterial;
  upper: THREE.MeshStandardMaterial;
  wall: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
  signs: THREE.MeshStandardMaterial;
  plain: THREE.MeshStandardMaterial;   // vertex-coloured
  overhead: THREE.MeshStandardMaterial; // elevated structures (fade when blocking the view)
  glass: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial;
  wire: THREE.LineBasicMaterial;
  ground: THREE.MeshStandardMaterial;
  private uniforms = { uTime: { value: 0 } };

  constructor() {
    // asphalt
    {
      const [c, x] = canvas(256, 256); x.fillStyle = '#4a4c52'; x.fillRect(0, 0, 256, 256); noise(x, 256, 256, 26, 3);
      const r = rnd(9); x.globalAlpha = 0.12; for (let k = 0; k < 40; k++) { x.fillStyle = r() < .5 ? '#222' : '#777'; x.beginPath(); x.ellipse(r() * 256, r() * 256, 4 + r() * 18, 2 + r() * 8, r() * 3, 0, 7); x.fill(); }
      const t = tex(c); t.repeat.set(1 / 6, 1 / 6);
      this.asphalt = new THREE.MeshStandardMaterial({ map: t, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
      this.asphaltMinor = new THREE.MeshStandardMaterial({ map: t, color: 0xb8b4ac, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    }
    // sidewalk tiles (กระเบื้องทางเท้าแดง-เทา)
    {
      const [c, x] = canvas(256, 256); x.fillStyle = '#b9aea0'; x.fillRect(0, 0, 256, 256);
      const r = rnd(4);
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
        const red = (i + j) % 2 === 0;
        x.fillStyle = red ? `hsl(12,${22 + r() * 8}%,${58 + r() * 5}%)` : `hsl(35,${8 + r() * 5}%,${66 + r() * 5}%)`;
        x.fillRect(i * 32 + 1, j * 32 + 1, 30, 30);
      }
      noise(x, 256, 256, 18, 5);
      const t = tex(c); t.repeat.set(1 / 2.4, 1 / 2.4);
      this.sidewalk = new THREE.MeshStandardMaterial({ map: t, roughness: 0.85 });
    }
    // curb stripes (ขอบทางแดง-ขาว)
    {
      const [c, x] = canvas(128, 16); x.fillStyle = '#f2f0ea'; x.fillRect(0, 0, 128, 16); x.fillStyle = '#c8322b'; x.fillRect(0, 0, 64, 16);
      const t = tex(c); this.curb = new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 });
      this.curbPlain = new THREE.MeshStandardMaterial({ color: 0xb5b1aa, roughness: 0.9 });
    }
    {
      const [c, x] = canvas(128, 128); x.fillStyle = '#c9bfa9'; x.fillRect(0, 0, 128, 128); noise(x, 128, 128, 20, 6);
      const t = tex(c); t.repeat.set(1 / 3, 1 / 3);
      this.path = new THREE.MeshStandardMaterial({ map: t, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 });
    }
    {
      const [c, x] = canvas(256, 256); x.fillStyle = '#6f9a4a'; x.fillRect(0, 0, 256, 256); noise(x, 256, 256, 30, 7);
      const r = rnd(12); x.globalAlpha = .25; for (let k = 0; k < 60; k++) { x.fillStyle = r() < .5 ? '#5a8a3a' : '#8db060'; x.beginPath(); x.arc(r() * 256, r() * 256, 3 + r() * 14, 0, 7); x.fill(); }
      const t = tex(c); t.repeat.set(1 / 8, 1 / 8);
      this.grass = new THREE.MeshStandardMaterial({ map: t, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      this.compound = new THREE.MeshStandardMaterial({ map: t, color: 0xd8d0b8, roughness: 1, polygonOffset: true, polygonOffsetFactor: -0.5, polygonOffsetUnits: -0.5 });
      const [c2, x2] = canvas(256, 256); x2.fillStyle = '#a39d86'; x2.fillRect(0, 0, 256, 256); noise(x2, 256, 256, 22, 8);
      const tg = tex(c2); tg.repeat.set(1 / 10, 1 / 10);
      this.ground = new THREE.MeshStandardMaterial({ map: tg, roughness: 1 });
    }
    this.parking = new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this.median = new THREE.MeshStandardMaterial({ color: 0xc9c3b6, roughness: 0.9 });
    this.paintWhite = new THREE.MeshBasicMaterial({ color: 0xeeeeea, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    this.paintYellow = new THREE.MeshBasicMaterial({ color: 0xe8b830, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    // water shader
    this.water = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, uDeep: { value: new THREE.Color(0x4f6f68) }, uShallow: { value: new THREE.Color(0x7d9a86) }, fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 1000 } },
      vertexShader: `varying vec2 vXZ; varying float vFogDepth; void main(){ vec4 w = modelMatrix*vec4(position,1.); vXZ=w.xz; vec4 mv = viewMatrix*w; vFogDepth=-mv.z; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform float uTime; uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 fogColor; uniform float fogNear; uniform float fogFar; varying vec2 vXZ; varying float vFogDepth;
        void main(){ float a = sin(vXZ.x*0.35+uTime*0.9)+sin(vXZ.y*0.27-uTime*0.7)+sin((vXZ.x+vXZ.y)*0.6+uTime*1.3)*0.5;
          float sp = smoothstep(1.5,2.3,a);
          vec3 col = mix(uDeep,uShallow,0.5+0.18*a) + vec3(0.18)*sp;
          float f = smoothstep(fogNear,fogFar,vFogDepth); gl_FragColor = vec4(mix(col,fogColor,f),1.);
          #include <colorspace_fragment>
        }`,
      fog: false,
    });
    // facade atlases ----------------------------------------------------------
    this.shopfront = new THREE.MeshStandardMaterial({ map: this.makeShopfrontAtlas(), vertexColors: true, roughness: 0.8 });
    this.upper = new THREE.MeshStandardMaterial({ map: this.makeUpperAtlas(), vertexColors: true, roughness: 0.85 });
    this.wall = new THREE.MeshStandardMaterial({ map: this.makeOfficeAtlas(), vertexColors: true, roughness: 0.85 });
    this.signs = new THREE.MeshStandardMaterial({ map: this.makeSignAtlas(), roughness: 0.6 });
    {
      const [c, x] = canvas(128, 128); x.fillStyle = '#a7a39b'; x.fillRect(0, 0, 128, 128); noise(x, 128, 128, 24, 21);
      x.strokeStyle = 'rgba(60,60,60,.25)'; for (let k = 0; k < 128; k += 32) { x.beginPath(); x.moveTo(k, 0); x.lineTo(k, 128); x.stroke(); }
      const t = tex(c); t.repeat.set(1 / 4, 1 / 4);
      this.roof = new THREE.MeshStandardMaterial({ map: t, vertexColors: true, roughness: 0.95 });
    }
    this.plain = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    this.overhead = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, transparent: false });
    this.glass = new THREE.MeshStandardMaterial({ color: 0x9ec4d6, roughness: 0.15, metalness: 0.6 });
    this.concrete = new THREE.MeshStandardMaterial({ color: 0xd9d4cb, roughness: 0.85 });
    this.foliage = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
    this.wire = new THREE.LineBasicMaterial({ color: 0x1b1b1b, transparent: true, opacity: 0.85 });
    // ---- river water (PBR): Chao Phraya / canals are silty brown-green, not tropical blue ----
    {
      const nm = this.waterNormals(); nm.repeat.set(1 / 9, 1 / 9);
      const n2 = nm.clone(); n2.repeat.set(1 / 23, 1 / 23); n2.needsUpdate = true;
      this.waterPbr = new THREE.MeshStandardMaterial({ color: 0x4a5034, roughness: 0.14, metalness: 0.0, normalMap: nm, normalScale: new THREE.Vector2(0.22, 0.22) });
      this.waterPbr.userData.n2 = n2; this.waterPbr.envMapIntensity = 0.55;   // turbid river: less mirror-like than clear water
      this.waterPbr.onBeforeCompile = sh => {
        sh.uniforms.uN2 = { value: n2 }; sh.uniforms.uN1 = { value: nm };
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vWXZ;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWXZ = (modelMatrix * vec4(position, 1.0)).xz;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vWXZ; uniform sampler2D uN1; uniform sampler2D uN2;')
          .replace('#include <normal_fragment_maps>', `{
            vec3 a = texture2D(uN1, vWXZ * uN1R + uN1O).xyz * 2.0 - 1.0;
            vec3 b = texture2D(uN2, vWXZ * uN2R + uN2O).xyz * 2.0 - 1.0;
            vec3 mapN = normalize(vec3((a.xy + b.xy) * normalScale, 1.0));
            // water lies flat (y up): tangent space = world X / Z
            vec3 wn = normalize(vec3(mapN.x, mapN.z, -mapN.y));
            normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
          }`);
        sh.uniforms.uN1R = { value: nm.repeat }; sh.uniforms.uN1O = { value: nm.offset };
        sh.uniforms.uN2R = { value: n2.repeat }; sh.uniforms.uN2O = { value: n2.offset };
        sh.fragmentShader = sh.fragmentShader.replace('uniform sampler2D uN2;', 'uniform sampler2D uN2; uniform vec2 uN1R; uniform vec2 uN1O; uniform vec2 uN2R; uniform vec2 uN2O;');
      };
    }
    // ---- wet roads / puddles (ground materials) ----
    this.wetU.uPuddle.value = this.puddleMask();
    for (const m of [this.asphalt, this.asphaltMinor, this.sidewalk, this.path, this.parking, this.compound, this.curb, this.curbPlain, this.median]) this.addWet(m);
  }
  /** procedural ripple normal map (sum of sines, tileable) */
  private waterNormals() {
    const N = 256; const [c, x] = canvas(N, N); const img = x.createImageData(N, N); const r = rnd(77);
    const waves = Array.from({ length: 14 }, () => ({ kx: Math.round((r() - 0.5) * 12), kz: Math.round((r() - 0.5) * 12), a: 0.3 + r(), p: r() * 6.28 }));
    const h = (i: number, j: number) => waves.reduce((s, w) => s + w.a * Math.sin(2 * Math.PI * (w.kx * i + w.kz * j) / N + w.p), 0);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const dx = h(i + 1, j) - h(i - 1, j), dz = h(i, j + 1) - h(i, j - 1); const v = new THREE.Vector3(-dx * 1.2, -dz * 1.2, 1).normalize();
      const o = (j * N + i) * 4; img.data[o] = (v.x * 0.5 + 0.5) * 255; img.data[o + 1] = (v.y * 0.5 + 0.5) * 255; img.data[o + 2] = (v.z * 0.5 + 0.5) * 255; img.data[o + 3] = 255;
    }
    x.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; return t;
  }
  /** soft blotchy mask where water collects (puddles) — tileable value noise */
  private puddleMask() {
    const N = 256; const [c, x] = canvas(N, N); const img = x.createImageData(N, N); const r = rnd(31);
    const G = 8; const g = Array.from({ length: G * G }, () => r());
    const val = (u: number, v: number) => { const i = Math.floor(u), j = Math.floor(v); const fu = u - i, fv = v - j; const s = (t: number) => t * t * (3 - 2 * t);
      const q = (a: number, b: number) => g[((b % G + G) % G) * G + ((a % G + G) % G)];
      return (q(i, j) * (1 - s(fu)) + q(i + 1, j) * s(fu)) * (1 - s(fv)) + (q(i, j + 1) * (1 - s(fu)) + q(i + 1, j + 1) * s(fu)) * s(fv); };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const u = i / N * G, v = j / N * G; const n = 0.6 * val(u, v) + 0.3 * val(u * 2, v * 2) + 0.1 * val(u * 4, v * 4);
      const o = (j * N + i) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = n * 255; img.data[o + 3] = 255;
    }
    x.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; return t;
  }
  private addWet(m: THREE.MeshStandardMaterial) {
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, this.wetU);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPudUv;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPudUv = (modelMatrix * vec4(position, 1.0)).xz * 0.06;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vPudUv; uniform float uWet; uniform float uPud; uniform sampler2D uPuddle;')
        // wet surfaces get darker (water fills the pores), puddles darker still
        .replace('#include <map_fragment>', `#include <map_fragment>
          float pud = smoothstep(0.58, 0.72, texture2D(uPuddle, vPudUv).r) * uPud * smoothstep(0.35, 0.9, uWet);
          diffuseColor.rgb *= 1.0 - 0.32 * uWet - 0.25 * pud;`)
        // ... and much smoother, so the sky and lights reflect; inside puddles almost mirror-like
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.4, uWet);
          roughnessFactor = mix(roughnessFactor, 0.04, pud);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          normal = normalize(mix(normal, nonPerturbedNormal, pud));`);
    };
    m.customProgramCacheKey = () => 'wet1';
  }
  /** wetness 0..1 and whether puddles form ('full' weather effects) */
  setWet(w: number, puddles: boolean) { this.wetU.uWet.value = w; this.wetU.uPud.value = puddles ? 1 : 0; }
  /** swap in the CC0 PBR textures (KTX2) or restore the hand-drawn canvas textures (lib = null) */
  applyPbr(lib: PbrLibrary | null) {
    const A: [THREE.MeshStandardMaterial, string, number, { keepMap?: boolean; tint?: number; repeat?: [number, number]; rough?: number }][] = [
      // Thai main roads are dark, fairly fresh asphalt: the photo set (Asphalt 02) is sun-bleached, so it is toned down
      [this.asphalt, 'asphalt', 1, { tint: 0x6e6e6e }],
      [this.asphaltMinor, 'asphalt', 1, { tint: 0x8a8782 }],
      [this.sidewalk, 'pavement', 1, { tint: 0xe2c3b4 }],     // Thai pavement tiles are often salmon/grey: warm tint over the grey photo tiles
      [this.path, 'concrete_road', 1, {}],
      [this.parking, 'concrete_road', 1, { tint: 0xc9c6c0 }],
      [this.compound, 'concrete_road', 1, { tint: 0xe6e0d0 }],
      [this.median, 'concrete', 1, {}],
      [this.curbPlain, 'concrete', 1, {}],
      [this.concrete, 'concrete', 1, {}],
      [this.grass, 'grass', 1, { tint: 0xc4e0a0 }],      // the photo set is a dry lawn; Thai parks and verges are greener in the wet season
      [this.roof, 'roof_metal', 1, { tint: 0xd0d0d0 }],
      // facades keep their window atlas (Base Color); the plaster set adds surface relief + roughness variation per bay/floor
      [this.upper, 'plaster', 1, { keepMap: true, repeat: [1.8, 1.6] }],
      [this.wall, 'plaster', 1, { keepMap: true, repeat: [1.8, 1.6] }],
      [this.shopfront, 'plaster', 1, { keepMap: true, repeat: [1.8, 1.6] }],
    ];
    this.pbrApplied = [];
    for (const [m, key, , o] of A) {
      if (!this.orig.has(m)) this.orig.set(m, { map: m.map, normalMap: m.normalMap, roughnessMap: m.roughnessMap, aoMap: m.aoMap, metalnessMap: m.metalnessMap, color: m.color.clone(), roughness: m.roughness, metalness: m.metalness });
      const set = lib?.loaded.get(key);
      if (!set) { const o0 = this.orig.get(m)!; Object.assign(m, { map: o0.map, normalMap: o0.normalMap, roughnessMap: o0.roughnessMap, aoMap: o0.aoMap, metalnessMap: o0.metalnessMap, roughness: o0.roughness, metalness: o0.metalness }); m.color.copy(o0.color as THREE.Color); m.needsUpdate = true; continue; }
      const rep = o.repeat ?? [1 / set.sizeM, 1 / set.sizeM];
      const cl = (t: THREE.Texture) => { const c = t.clone(); c.repeat.set(rep[0], rep[1]); c.needsUpdate = true; return c; };
      if (!o.keepMap) { m.map = cl(set.map); m.color.set(o.tint ?? 0xffffff); }
      m.normalMap = cl(set.normalMap); m.normalScale.set(1, 1);
      const arm = cl(set.arm); m.roughnessMap = arm; m.aoMap = arm; m.metalnessMap = arm; m.aoMapIntensity = 0.8;
      m.roughness = 1; m.metalness = key === 'roof_metal' ? 1 : 1;    // factors multiply the maps (G = roughness, B = metallic)
      m.needsUpdate = true; this.pbrApplied.push(key);
    }
    // water: physically based when the sky/IBL exists
  }

  update(t: number, fog: THREE.Fog | null) {
    this.uniforms.uTime.value = t;
    const n = this.waterPbr.normalMap; if (n) { n.offset.set(t * 0.011, t * 0.007); }
    const n2 = (this.waterPbr.userData.n2 as THREE.Texture | undefined); if (n2) n2.offset.set(-t * 0.008, t * 0.012);
    if (fog) { this.water.uniforms.fogColor.value.copy(fog.color); this.water.uniforms.fogNear.value = fog.near; this.water.uniforms.fogFar.value = fog.far; }
  }

  // ร้านชั้นล่าง: 4 แบบ (ประตูม้วน, ร้านเปิด, กระจก, ประตูม้วนครึ่ง) — กว้าง 256 ต่อแบบ
  private makeShopfrontAtlas() {
    const W = 256, H = 256; const [c, x] = canvas(W * FACADE_VARIANTS, H); const r = rnd(31);
    for (let v = 0; v < FACADE_VARIANTS; v++) {
      const ox = v * W;
      x.fillStyle = '#ffffff'; x.fillRect(ox, 0, W, H);           // wall (tinted by vertex colour)
      x.fillStyle = '#e9e4da'; x.fillRect(ox, 0, 8, H); x.fillRect(ox + W - 8, 0, 8, H);
      const top = 40;
      if (v === 0 || v === 3) {        // roller shutter
        const sh = v === 3 ? 120 : H - top;
        x.fillStyle = '#9aa0a6'; x.fillRect(ox + 14, top, W - 28, sh);
        x.strokeStyle = '#7b8086'; x.lineWidth = 2;
        for (let y = top; y < top + sh; y += 7) { x.beginPath(); x.moveTo(ox + 14, y); x.lineTo(ox + W - 14, y); x.stroke(); }
        if (v === 3) { x.fillStyle = '#2b2622'; x.fillRect(ox + 14, top + sh, W - 28, H - top - sh); this.goods(x, ox + 20, top + sh + 6, W - 40, H - top - sh - 6, r); }
      } else if (v === 1) {            // open shop
        x.fillStyle = '#2b2622'; x.fillRect(ox + 14, top, W - 28, H - top);
        this.goods(x, ox + 20, top + 10, W - 40, H - top - 10, r);
      } else {                         // glass front
        x.fillStyle = '#5f7d8c'; x.fillRect(ox + 14, top, W - 28, H - top);
        x.fillStyle = 'rgba(255,255,255,.25)'; x.beginPath(); x.moveTo(ox + 30, top); x.lineTo(ox + 90, top); x.lineTo(ox + 40, H); x.lineTo(ox + 14, H); x.fill();
        x.strokeStyle = '#333'; x.lineWidth = 4; x.strokeRect(ox + 14, top, W - 28, H - top); x.beginPath(); x.moveTo(ox + W / 2, top); x.lineTo(ox + W / 2, H); x.stroke();
      }
    }
    noise(x, W * FACADE_VARIANTS, H, 10, 33);
    const t = tex(c, false); return t;
  }
  private goods(x: CanvasRenderingContext2D, ox: number, oy: number, w: number, h: number, r: () => number) {
    const cols = ['#d84b3f', '#f2c14e', '#4d9de0', '#7bc96f', '#e86fb0', '#f08a2c', '#ece4d4'];
    for (let row = 0; row < 4; row++) {
      const y = oy + row * h / 4;
      x.fillStyle = '#6b5a48'; x.fillRect(ox, y + h / 4 - 4, w, 4);
      for (let k = 0; k < 12; k++) { x.fillStyle = cols[Math.floor(r() * cols.length)]; const bw = 6 + r() * 12; x.fillRect(ox + r() * (w - bw), y + 4 + r() * 8, bw, h / 4 - 14 - r() * 8); }
    }
  }
  // ชั้นบน: หน้าต่างเหล็กดัด/บานเกล็ด 4 แบบ
  private makeUpperAtlas() {
    const W = 256, H = 256; const [c, x] = canvas(W * FACADE_VARIANTS, H);
    for (let v = 0; v < FACADE_VARIANTS; v++) {
      const ox = v * W;
      x.fillStyle = '#ffffff'; x.fillRect(ox, 0, W, H);
      x.fillStyle = '#e8e2d6'; x.fillRect(ox, H - 14, W, 14);  // floor band
      const wx = ox + 34, wy = 54, ww = W - 68, wh = 132;
      x.fillStyle = v === 2 ? '#7da1b0' : '#3c4a52'; x.fillRect(wx, wy, ww, wh);
      if (v === 0) { // iron grille
        x.strokeStyle = '#d9d2c3'; x.lineWidth = 3;
        for (let k = 1; k < 8; k++) { x.beginPath(); x.moveTo(wx + k * ww / 8, wy); x.lineTo(wx + k * ww / 8, wy + wh); x.stroke(); }
        x.beginPath(); x.moveTo(wx, wy + wh / 2); x.lineTo(wx + ww, wy + wh / 2); x.stroke();
      } else if (v === 1) { // louvres
        x.fillStyle = '#9e8466'; for (let y = wy; y < wy + wh; y += 10) x.fillRect(wx, y, ww, 6);
      } else if (v === 2) { // glass + AC unit
        x.fillStyle = 'rgba(255,255,255,.3)'; x.fillRect(wx + 8, wy + 8, ww / 3, wh - 16);
        x.fillStyle = '#e6e6e2'; x.fillRect(wx + ww - 70, wy + wh + 6, 64, 34); x.fillStyle = '#999'; x.beginPath(); x.arc(wx + ww - 38, wy + wh + 23, 12, 0, 7); x.fill();
      } else { // balcony with plants
        x.fillStyle = '#d0c7b5'; x.fillRect(wx - 12, wy + wh - 40, ww + 24, 40);
        x.fillStyle = '#4f8a3b'; for (let k = 0; k < 6; k++) { x.beginPath(); x.arc(wx + 10 + k * ww / 6, wy + wh - 44, 12, 0, 7); x.fill(); }
      }
      x.strokeStyle = '#8b8378'; x.lineWidth = 4; x.strokeRect(wx, wy, ww, wh);
    }
    noise(x, W * FACADE_VARIANTS, H, 10, 34);
    return tex(c, false);
  }
  // อาคารราชการ/ทั่วไป: แถบหน้าต่าง
  private makeOfficeAtlas() {
    const W = 256, H = 256; const [c, x] = canvas(W * FACADE_VARIANTS, H);
    for (let v = 0; v < FACADE_VARIANTS; v++) {
      const ox = v * W; x.fillStyle = '#ffffff'; x.fillRect(ox, 0, W, H);
      x.fillStyle = v % 2 ? '#41545e' : '#556b74';
      if (v < 2) { x.fillRect(ox + 20, 60, W - 40, 110); x.fillStyle = 'rgba(255,255,255,.18)'; x.fillRect(ox + 28, 66, 50, 98); }
      else { x.fillRect(ox + 24, 50, 80, 140); x.fillRect(ox + 152, 50, 80, 140); }
      x.fillStyle = '#e5dfd3'; x.fillRect(ox, H - 16, W, 16);
    }
    noise(x, W * FACADE_VARIANTS, H, 8, 35);
    return tex(c, false);
  }
  // ป้ายร้าน: 16 ป้ายในแอตลาส 4x4 (512x128 ต่อป้าย)
  private makeSignAtlas() {
    const SW = 512, SH = 128; const [c, x] = canvas(SW * 4, SH * 4);
    const bgs = ['#c0392b', '#1f6f8b', '#f1c40f', '#27ae60', '#8e44ad', '#d35400', '#2c3e50', '#16a085'];
    SIGN_TEXTS.forEach((txt, k) => {
      const ox = (k % 4) * SW, oy = Math.floor(k / 4) * SH;
      const bg = bgs[k % bgs.length]; x.fillStyle = bg; x.fillRect(ox, oy, SW, SH);
      x.fillStyle = 'rgba(255,255,255,.9)'; x.fillRect(ox + 6, oy + 6, SW - 12, 6); x.fillRect(ox + 6, oy + SH - 12, SW - 12, 6);
      x.fillStyle = bg === '#f1c40f' ? '#3a2a00' : '#ffffff';
      x.font = `bold 72px ${THAI_FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(txt, ox + SW / 2, oy + SH / 2 + 4, SW - 30);
    });
    const t = tex(c, false); return t;
  }
}

export function makeLabelTexture(text: string, sub = '', color = '#1d3557'): { tex: THREE.CanvasTexture; aspect: number } {
  const [c, x] = canvas(512, sub ? 168 : 112);
  const r = 26;
  x.fillStyle = 'rgba(255,255,255,0.94)';
  x.beginPath(); x.roundRect(4, 4, 504, c.height - 8, r); x.fill();
  x.strokeStyle = color; x.lineWidth = 6; x.stroke();
  x.fillStyle = color; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = `bold 52px ${THAI_FONT}`; x.fillText(text, 256, sub ? 58 : c.height / 2 + 2, 480);
  if (sub) { x.font = `34px ${THAI_FONT}`; x.fillStyle = '#555'; x.fillText(sub, 256, 122, 480); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return { tex: t, aspect: c.width / c.height };
}

export { THAI_FONT };
