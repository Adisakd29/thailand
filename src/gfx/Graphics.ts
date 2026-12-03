// ระบบกราฟิก: ค่าตั้งกราฟิก (preset + ปรับแยก), post-processing (HDR + AO + Bloom + AA + Output/ACES),
// ท้องฟ้าแบบ physically based (Preetham) + IBL จากท้องฟ้า, เท็กซ์เจอร์ PBR (KTX2) และพื้นเปียก/แอ่งน้ำ
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

export type GfxPreset = 'low' | 'medium' | 'high' | 'ultra' | 'cinematic';
export interface Gfx {
  /** max device pixel ratio (resolution scale) */
  res: number;
  tex: 'basic' | '1k' | '2k';
  shadow: 0 | 1024 | 2048 | 4096;
  softShadow: boolean;
  aa: 'off' | 'fxaa' | 'smaa';
  ao: boolean;
  bloom: boolean;
  sky: 'basic' | 'physical';
  reflections: 'off' | 'sky';
  /** chunk load radius (m) — view distance */
  view: number;
  npcs: number; traffic: number;
  /** share of trees drawn (0–1) */
  trees: number;
  /** detailed trees (branches + leaf cards + wind) within this radius of the camera, m; 0 = off (low-poly trees everywhere) */
  treeDetail: number;
  /** Thai shophouse facade detail (awnings, window frames, shutters, AC units, signs) near the camera */
  facade: boolean;
  /** 'basic' = rain streaks only, 'full' = + wet roads, puddles, slow drying */
  weather: 'basic' | 'full';
  /** 0 = unlimited */
  fps: 0 | 30 | 60;
}
export const GFX_PRESETS: Record<GfxPreset, Gfx> = {
  low: { res: 1.0, tex: 'basic', shadow: 0, softShadow: false, aa: 'off', ao: false, bloom: false, sky: 'basic', reflections: 'off', view: 130, npcs: 6, traffic: 5, trees: 0.5, treeDetail: 0, facade: false, weather: 'basic', fps: 30 },
  medium: { res: 1.25, tex: '1k', shadow: 1024, softShadow: false, aa: 'fxaa', ao: false, bloom: false, sky: 'physical', reflections: 'sky', view: 160, npcs: 12, traffic: 9, trees: 0.8, treeDetail: 0, facade: true, weather: 'full', fps: 60 },
  high: { res: 1.5, tex: '2k', shadow: 2048, softShadow: true, aa: 'smaa', ao: true, bloom: true, sky: 'physical', reflections: 'sky', view: 190, npcs: 18, traffic: 14, trees: 1, treeDetail: 50, facade: true, weather: 'full', fps: 60 },
  ultra: { res: 2.0, tex: '2k', shadow: 4096, softShadow: true, aa: 'smaa', ao: true, bloom: true, sky: 'physical', reflections: 'sky', view: 240, npcs: 26, traffic: 20, trees: 1, treeDetail: 90, facade: true, weather: 'full', fps: 0 },
  cinematic: { res: 2.0, tex: '2k', shadow: 4096, softShadow: true, aa: 'smaa', ao: true, bloom: true, sky: 'physical', reflections: 'sky', view: 280, npcs: 26, traffic: 20, trees: 1, treeDetail: 120, facade: true, weather: 'full', fps: 30 },
};
export const PRESET_TH: Record<GfxPreset | 'auto', string> = { auto: 'อัตโนมัติ (ตามเครื่อง)', low: 'ต่ำ', medium: 'กลาง', high: 'สูง', ultra: 'สูงสุด (Ultra)', cinematic: 'ภาพยนตร์ (Cinematic, 30 FPS)' };
/** GPU name from a throw-away WebGL context (WEBGL_debug_renderer_info) */
export function gpuString(): string {
  try { const c = document.createElement('canvas'); const gl = c.getContext('webgl2') ?? c.getContext('webgl'); if (!gl) return '';
    const e = gl.getExtension('WEBGL_debug_renderer_info'); const n = String(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext(); return n; } catch { return ''; }
}
/** Auto Detect: software rendering → low; phones → low, tablets → medium; integrated desktop GPUs → medium; others → high */
export function autoPreset(isTouch: boolean, gpu = gpuString()): GfxPreset {
  if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpu)) return 'low';
  if (isTouch) return Math.min(screen.width, screen.height) >= 700 ? 'medium' : 'low';
  if (/intel|uhd|iris|mali|adreno|powervr|videocore/i.test(gpu) || (navigator.hardwareConcurrency ?? 8) <= 4) return 'medium';
  return 'high';
}
let autoCache: GfxPreset | undefined;
export function resolveGfx(preset: GfxPreset | 'auto', overrides: Partial<Gfx>, isTouch: boolean): { preset: GfxPreset; g: Gfx } {
  const p = preset === 'auto' ? (autoCache ??= autoPreset(isTouch)) : preset;
  return { preset: p, g: { ...GFX_PRESETS[p], ...overrides } };
}

// ---------------- post-processing ----------------
export class PostFX {
  composer: EffectComposer; clamp: ShaderPass; render: RenderPass; ao: GTAOPass; bloom: UnrealBloomPass; smaa: SMAAPass; fxaa: FXAAPass; out: OutputPass;
  enabled = false;
  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    // HDR (half float) buffers: lighting is accumulated in linear HDR and tone-mapped once in OutputPass (ACES Filmic)
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 0 });
    this.composer = new EffectComposer(renderer, rt);
    this.render = new RenderPass(scene, camera);
    this.ao = new GTAOPass(scene, camera, 1, 1);
    this.ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: 12 });
    this.ao.blendIntensity = 0.85;
    // clamp HDR outliers (specular sun glints on water/wet roads, the sky next to the sun) before bloom, as engines do against fireflies
    this.clamp = new ShaderPass({ uniforms: { tDiffuse: { value: null }, maxL: { value: 6 } }, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform sampler2D tDiffuse; uniform float maxL; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); float l = max(max(c.r, c.g), c.b); gl_FragColor = vec4(c.rgb * min(1.0, maxL / max(l, 1e-4)), c.a); }' });
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.1, 0.4, 2.75);   // subtle: only very bright pixels (sun glints, lamps)
    this.out = new OutputPass();
    this.smaa = new SMAAPass(); this.fxaa = new FXAAPass();
    for (const p of [this.render, this.ao, this.clamp, this.bloom, this.out, this.smaa, this.fxaa]) this.composer.addPass(p);
  }
  configure(g: Gfx) {
    this.ao.enabled = g.ao; this.bloom.enabled = g.bloom;
    this.smaa.enabled = g.aa === 'smaa'; this.fxaa.enabled = g.aa === 'fxaa';
    // the composer is used whenever an effect is on; 'low' renders straight to the screen
    this.enabled = g.ao || g.bloom || g.aa !== 'off' || g.sky === 'physical';
  }
  setSize(w: number, h: number, pr: number) { this.composer.setPixelRatio(pr); this.composer.setSize(w, h); }
  /** bloom only from what is brighter than sunlit white plaster (HDR ≈ 2 at noon): lamps, lit signs, sun glints, sky near the sun */
  update(day: number) { this.bloom.threshold = 0.85 + 1.9 * day; }
}

// ---------------- physical sky + image based lighting ----------------
export class PhysicalSky {
  sky = new Sky(); private envSky = new Sky(); private envScene = new THREE.Scene();
  private pmrem: THREE.PMREMGenerator; private envRT: THREE.WebGLRenderTarget | null = null;
  private lastDir = new THREE.Vector3(); private lastCloud = -1; private t = 0;
  enabled = false; ibl = false;
  /** calibration: IBL strength relative to the directional sun light (the sun itself is excluded from the environment map) */
  envScale = 0.45; private time = 0; private envGround: THREE.Mesh;
  /** average sky radiance just above the horizon (linear HDR), measured at each bake — the fog fades distant objects to this colour */
  horizon = new THREE.Color(0.6, 0.65, 0.7); horizonValid = false;
  private hRT = new THREE.WebGLRenderTarget(8, 2, { type: THREE.HalfFloatType }); private hCam = new THREE.PerspectiveCamera(90, 4, 1, 3000); private hBuf = new Uint16Array(8 * 2 * 4);
  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene) {
    this.sky.scale.setScalar(4500); this.sky.frustumCulled = false; this.sky.visible = false;
    (this.sky.material as THREE.ShaderMaterial).depthWrite = false;
    this.sky.renderOrder = -1;
    { const m = this.sky.material as THREE.ShaderMaterial; m.uniforms.skyClamp = { value: 2.2 };
      m.fragmentShader = m.fragmentShader.replace('uniform float time;', 'uniform float time;\nuniform float skyClamp;').replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( min( texColor - sundiscColor, vec3( skyClamp ) ) + min( sundiscColor, vec3( 40.0 ) ), 1.0 );'); }
    scene.add(this.sky);
    this.envSky.scale.setScalar(1000); this.envScene.add(this.envSky);
    // the sun is already a directional light with shadows: leave its disc out of the environment map, or it is counted twice
    (this.envSky.material as THREE.ShaderMaterial).uniforms.showSunDisc.value = 0;
    // ... and clamp the bright Mie glow around the sun (also direct sunlight, already in the light) so the IBL is the diffuse sky only
    { const m = this.envSky.material as THREE.ShaderMaterial; m.uniforms.envClamp = { value: 1.2 };
      m.fragmentShader = m.fragmentShader.replace('uniform float time;', 'uniform float time;\nuniform float envClamp;').replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( min( texColor, vec3( envClamp ) ), 1.0 );');
      if (!m.fragmentShader.includes('envClamp )')) console.warn('PhysicalSky: env clamp not applied'); }
    // ground below the horizon in the environment map (instead of the Preetham sky's lower half, which would light everything
    // from below like bright sky); its colour is set per bake from the sun height
    this.envGround = new THREE.Mesh(new THREE.CircleGeometry(900, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    this.envGround.position.y = -2; this.envScene.add(this.envGround);
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }
  private setU(s: Sky, dir: THREE.Vector3, cloud: number, rain: number) {
    const u = (s.material as THREE.ShaderMaterial).uniforms;
    // humid tropical air: higher turbidity than the defaults; clouds/rain wash the colour out
    u.turbidity.value = 6 + 10 * cloud + 6 * rain; u.rayleigh.value = 1.6 - 1.0 * Math.max(cloud, rain);
    u.mieCoefficient.value = 0.006 + 0.02 * cloud; u.mieDirectionalG.value = 0.82;
    u.sunPosition.value.copy(dir).multiplyScalar(1000);
    // procedural clouds (three r187 Sky): coverage follows the weather; slow drift
    u.cloudCoverage.value = 0.18 + 0.62 * cloud + 0.2 * rain; u.cloudDensity.value = 0.35 + 0.5 * Math.max(cloud, rain);
    u.cloudElevation.value = 0.55; u.time.value = this.time;
  }
  private measureHorizon() {
    const r = this.renderer, prev = r.getRenderTarget(); const acc = [0, 0, 0]; let n = 0;
    const disc = (this.envSky.material as THREE.ShaderMaterial).uniforms.showSunDisc; disc.value = 0;
    for (let k = 0; k < 4; k++) {
      // a thin band 0°–6° above the horizon, four directions
      this.hCam.position.set(0, 0, 0); this.hCam.lookAt(Math.cos(k * Math.PI / 2), 0.05, Math.sin(k * Math.PI / 2)); this.hCam.updateMatrixWorld();
      this.hCam.projectionMatrix.makePerspective(-1, 1, 0.1, 0, 1, 3000);   // top = 0.1 (≈ 6°), bottom = 0 (horizon)
      r.setRenderTarget(this.hRT); r.render(this.envScene, this.hCam);
      r.readRenderTargetPixels(this.hRT, 0, 0, 8, 2, this.hBuf);
      for (let i = 0; i < 16; i++) { for (let c = 0; c < 3; c++) acc[c] += THREE.DataUtils.fromHalfFloat(this.hBuf[i * 4 + c]); n++; }
    }
    r.setRenderTarget(prev);
    this.horizon.setRGB(acc[0] / n, acc[1] / n, acc[2] / n); this.horizonValid = isFinite(this.horizon.r);
  }
  /** dir = direction towards the sun; day = 0..1 */
  update(dt: number, dir: THREE.Vector3, cloud: number, rain: number, day: number) {
    if (!this.enabled) { this.sky.visible = false; this.scene.environment = null; return; }
    this.sky.visible = dir.y > -0.12;            // below the horizon the night gradient background shows
    this.setU(this.sky, dir, cloud, rain);
    this.t += dt; this.time += dt;
    if (this.ibl) {
      // re-bake the environment map from the sky when the sun moved > ~0.6° or the clouds changed (max every 0.5 s)
      if (this.t > 0.5 && (dir.angleTo(this.lastDir) > 0.01 || Math.abs(cloud - this.lastCloud) > 0.05 || !this.envRT)) {
        this.t = 0; this.lastDir.copy(dir); this.lastCloud = cloud;
        const d = dir.y < 0.02 ? new THREE.Vector3(dir.x, 0.02, dir.z).normalize() : dir;   // keep some sky light at dusk
        this.setU(this.envSky, d, cloud, rain);
        // ground bounce ≈ albedo 0.12 × sun-lit sky level
        // weak warm bounce from sunlit pavement: a little less sky-blue in the shade (brighter values washed the image out in tests)
        (this.envGround.material as THREE.MeshBasicMaterial).color.setRGB(0.07, 0.064, 0.054).multiplyScalar(0.08 + 0.92 * Math.max(0, Math.min(1, d.y * 2.5)) * (1 - 0.6 * Math.max(cloud, rain)));
        const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 2000);
        this.envRT?.dispose(); this.envRT = rt;
        this.scene.environment = rt.texture;
        this.measureHorizon();
      }
      this.scene.environmentIntensity = this.envScale * (0.12 + 0.88 * day);
    } else this.scene.environment = null;
  }
}

// ---------------- PBR textures (KTX2) ----------------
interface PbrManifest { sets: Record<string, { id: string; url: string; sizeM: number; files: Record<string, { file: string; bytes: number }> }> }
export interface PbrSet { map: THREE.Texture; normalMap: THREE.Texture; arm: THREE.Texture; sizeM: number }
export class PbrLibrary {
  private loader: KTX2Loader; manifest: PbrManifest | null = null;
  loaded = new Map<string, PbrSet>(); bytes = 0; anisotropy = 8; format = ''; software = false;
  constructor(renderer: THREE.WebGLRenderer, private base: string) {
    this.loader = new KTX2Loader().setTranscoderPath(base + 'basis/').detectSupport(renderer);
    // which GPU format the Basis transcoder targets (reported in the test API / graphics report)
    const wc = (this.loader as unknown as { workerConfig: Record<string, boolean> }).workerConfig;
    this.format = wc.astcSupported ? 'ASTC' : wc.bptcSupported ? 'BC7' : wc.dxtSupported ? 'BC1/BC3' : wc.etc2Supported ? 'ETC2' : wc.etc1Supported ? 'ETC1' : wc.pvrtcSupported ? 'PVRTC' : 'RGBA8 (uncompressed)';
    // software renderers (SwiftShader / llvmpipe) decode BC7/ASTC per texel on the CPU — measured 7× slower frames than plain RGBA8 —
    // so there the transcoder outputs RGBA8; real GPUs keep the compressed format (decoded in hardware, 4–8× less VRAM)
    const gl = renderer.getContext(); const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    this.software = /swiftshader|llvmpipe|softpipe|software/i.test(name);
    if (this.software || new URLSearchParams(location.search).has('ktxraw')) { for (const k in wc) wc[k] = false; this.format = 'RGBA8 (' + (this.software ? 'software renderer' : 'forced') + ')'; }
  }
  async load(keys: string[], res: '1k' | '2k') {
    this.pending = true;
    this.manifest ??= await fetch(this.base + 'textures/pbr/manifest.json').then(r => r.json());
    const M = this.manifest!;
    const r = await Promise.allSettled(keys.map(async k => {
      const s = M.sets[k]; if (!s) return;
      const get = async (m: string) => {
        const f = s.files[`${m}_${res}`]; this.bytes += f.bytes;
        const t = await this.loader.loadAsync(this.base + f.file);
        t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = this.anisotropy;
        if (m === 'diff') t.colorSpace = THREE.SRGBColorSpace; else t.colorSpace = THREE.NoColorSpace;
        return t;
      };
      const [map, normalMap, arm] = await Promise.all([get('diff'), get('nor'), get('arm')]);
      { const o = this.loaded.get(k); if (o) { o.map.dispose(); o.normalMap.dispose(); o.arm.dispose(); } }
      this.loaded.set(k, { map, normalMap, arm, sizeM: s.sizeM });
    }));
    r.forEach((x, i) => { if (x.status === 'rejected') console.warn('PBR set failed', keys[i], x.reason); });
    this.pending = false;
  }
  pending = false;
  /** after the textures are on the GPU, drop the CPU copies of the mip levels (the transcoded data would otherwise stay in the JS heap:
   *  ≈ 110 MB for the 2K sets in BC7/ASTC, ≈ 440 MB as RGBA8 on software renderers). Clones share the mip objects and the GPU texture. */
  releaseCpu(renderer: THREE.WebGLRenderer, used: THREE.Texture[]) {
    for (const t of used) renderer.initTexture(t);
    let freed = 0;
    for (const s of this.loaded.values()) for (const t of [s.map, s.normalMap, s.arm]) for (const m of (t as THREE.CompressedTexture).mipmaps ?? []) { freed += (m.data as ArrayBufferView)?.byteLength ?? 0; m.data = new Uint8Array(0) as unknown as typeof m.data; }
    this.cpuFreedMB = +(freed / 1048576).toFixed(1);
  }
  cpuFreedMB = 0;
  dispose() { for (const s of this.loaded.values()) { s.map.dispose(); s.normalMap.dispose(); s.arm.dispose(); } this.loaded.clear(); this.bytes = 0; }
}

/** wetness: rises while it rains, dries slowly (minutes) after the rain stops */
export class Wetness {
  wet = 0;
  update(dtGameMin: number, rain: number) {
    if (rain > 0.15) this.wet = Math.min(1, this.wet + dtGameMin * (0.15 + rain * 0.6));
    else this.wet = Math.max(0, this.wet - dtGameMin * 0.025);      // ~40 game minutes from soaked to dry
  }
}
