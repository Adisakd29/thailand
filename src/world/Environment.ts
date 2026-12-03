// วัฏจักรกลางวัน/กลางคืน และฝน (ใช้เวลาในเกมจาก Sim)
import * as THREE from 'three';
import type { LiveWx } from '../game/LiveWeather';

export class Environment {
  /** true sun direction (may be below the horizon) for the physical sky; sunDir is the light direction, clamped above the horizon (moonlight at night) */
  skyDir = new THREE.Vector3(0, 1, 0);
  rain = 0; rainTarget = 0; weather: string = 'แดดจัด';
  /** สภาพอากาศจริง (โหมด 'live') และตำแหน่งดวงอาทิตย์จริง (โหมดเวลาจริง) */
  live: LiveWx | null = null; sunReal: { el: number; az: number } | null = null;
  cloud = 0; fogAmt = 0; private flash = 0; private nextFlash = 0;
  private nextWeather = 60 * 3;           // game minutes until next weather roll
  private drops: THREE.LineSegments;
  private bgCanvas = document.createElement('canvas'); private bgTex: THREE.CanvasTexture;
  private lastBg = -1;
  night = 0;
  forced: 'auto' | 'clear' | 'rain' | 'live' = 'auto';
  constructor(private scene: THREE.Scene, private sun: THREE.DirectionalLight, private hemi: THREE.HemisphereLight, private fog: THREE.Fog, private renderer: THREE.WebGLRenderer) {
    this.bgCanvas.width = 4; this.bgCanvas.height = 256; this.bgTex = new THREE.CanvasTexture(this.bgCanvas); this.bgTex.colorSpace = THREE.SRGBColorSpace;
    scene.background = this.bgTex;
    const N = 2200; const pos = new Float32Array(N * 6);
    for (let k = 0; k < N; k++) { const x = (Math.random() - 0.5) * 60, y = Math.random() * 30, z = (Math.random() - 0.5) * 60; pos.set([x, y, z, x + 0.05, y - 0.7, z], k * 6); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.drops = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xaec6d6, transparent: true, opacity: 0 }));
    this.drops.frustumCulled = false; scene.add(this.drops);
  }
  sunDir = new THREE.Vector3(-0.55, 1, 0.35).normalize();
  /** fog distance multiplier (the province layer sees much further than the walkable areas) */
  fogScale = 1;

  update(dt: number, hours: number, minutes: number, camPos: THREE.Vector3) {
    // weather (game-time driven)
    const L = this.forced === 'live' ? this.live : null;
    let cloudT = 0, fogT = 0;
    if (L) {
      this.rainTarget = { drizzle: 0.35, rain: 0.7, heavy: 1, storm: 1 }[L.kind as 'rain'] ?? 0;
      cloudT = Math.max(L.cloud / 100, this.rainTarget > 0 ? 0.85 : 0); fogT = L.kind === 'fog' ? 1 : 0;
    } else if (this.forced === 'auto' || this.forced === 'live') {
      if (minutes > this.nextWeather) { this.nextWeather = minutes + 90 + Math.random() * 240; this.rainTarget = Math.random() < 0.3 ? 1 : 0; }
      cloudT = this.rainTarget * 0.9;
    } else { this.rainTarget = this.forced === 'rain' ? 1 : 0; cloudT = this.rainTarget * 0.9; }
    this.rain += (this.rainTarget - this.rain) * Math.min(1, dt * 0.4);
    this.cloud += (cloudT - this.cloud) * Math.min(1, dt * 0.4); this.fogAmt += (fogT - this.fogAmt) * Math.min(1, dt * 0.4);
    this.weather = L ? L.desc : this.rain > 0.4 ? 'ฝนตก' : this.rain > 0.1 ? 'มีเมฆ' : 'แดดจัด';
    // lightning during real thunderstorms
    if (L?.kind === 'storm') { this.nextFlash -= dt; if (this.nextFlash <= 0) { this.flash = 1; this.nextFlash = 6 + Math.random() * 14; } }
    this.flash = Math.max(0, this.flash - dt * 4);
    // sun path: rises ~06:00 in the east (+x), sets ~18:30 in the west
    let el: number;
    if (this.sunReal) {
      // real sun: azimuth from north (clockwise); game x = east, -z = north
      const e = this.sunReal.el, a = this.sunReal.az; el = Math.sin(e) * 1.15;
      this.sunDir.set(Math.sin(a) * Math.cos(e), Math.max(0.08, Math.sin(e)), -Math.cos(a) * Math.cos(e)).normalize();
      this.skyDir.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
    } else {
      const t = (hours - 6.2) / 12.4;                     // 0..1 during the day
      el = Math.sin(Math.PI * Math.max(-0.15, Math.min(1.15, t)));
      const az = Math.PI * Math.max(0, Math.min(1, t));
      this.sunDir.set(Math.cos(az) * 0.9, Math.max(0.08, el), 0.35).normalize();
      this.skyDir.set(Math.cos(az) * 0.9, el, 0.35).normalize();
    }
    const day = Math.max(0, Math.min(1, el * 2.2 + 0.1));
    this.night = 1 - day;
    const clouds = 1 - Math.max(this.rain * 0.55, this.cloud * 0.45);
    this.sun.intensity = (0.45 + 1.7 * day) * clouds;   // night: bluish moon/street-light fill
    this.sun.color.setHSL(day > 0.2 ? 0.1 : 0.62, day > 0.2 ? 0.6 : 0.35, 0.55 + 0.35 * Math.min(1, el * 3));
    this.hemi.intensity = (0.62 + 0.4 * day) * (1 - this.rain * 0.2) + this.flash * 2.5;
    this.hemi.color.setHSL(0.6, 0.45, 0.45 + 0.35 * day);
    this.renderer.toneMappingExposure = 0.92 + 0.05 * day;
    const grey = Math.max(this.rain, this.cloud * 0.6);
    const top = new THREE.Color().setHSL(0.6, 0.55 - grey * 0.4, 0.12 + 0.45 * day - this.cloud * 0.05);
    const hor = new THREE.Color().setHSL(0.08 + 0.48 * day, 0.25 - this.rain * 0.15, 0.25 + 0.55 * day - this.rain * 0.12);
    if (isSunset(hours)) hor.lerp(new THREE.Color(0xf4a261), 0.45 * (1 - this.rain));
    this.fog.color.copy(hor); this.fog.near = (120 - 80 * this.rain) * (1 - 0.8 * this.fogAmt) * this.fogScale; this.fog.far = (520 - 300 * this.rain) * (1 - 0.65 * this.fogAmt) * this.fogScale;
    const key = Math.round(hours * 20) + Math.round(this.rain * 20) * 1000 + Math.round(this.cloud * 10) * 100000;
    if (key !== this.lastBg) {
      this.lastBg = key; const g = this.bgCanvas.getContext('2d')!; const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, '#' + top.getHexString()); gr.addColorStop(0.6, '#' + hor.getHexString()); gr.addColorStop(1, '#' + hor.clone().multiplyScalar(0.9).getHexString());
      g.fillStyle = gr; g.fillRect(0, 0, 4, 256); this.bgTex.needsUpdate = true;
    }
    // rain particles follow the camera
    const m = this.drops.material as THREE.LineBasicMaterial; m.opacity = 0.55 * this.rain; this.drops.visible = this.rain > 0.02;
    if (this.drops.visible) {
      const p = this.drops.geometry.getAttribute('position') as THREE.BufferAttribute; const a = p.array as Float32Array;
      for (let k = 0; k < a.length; k += 6) { a[k + 1] -= 22 * dt; a[k + 4] -= 22 * dt; if (a[k + 1] < 0) { a[k + 1] += 30; a[k + 4] += 30; } }
      p.needsUpdate = true; this.drops.position.set(camPos.x, camPos.y - 15, camPos.z);
    }
  }
}
function isSunset(h: number) { return (h > 17.2 && h < 19.2) || (h > 5.4 && h < 6.8); }
