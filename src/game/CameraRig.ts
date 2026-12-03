// กล้องมุมเฉียงจากด้านบน ตามตัวละครแบบนุ่มนวล — หมุน/ซูมได้ด้วยเมาส์ ล้อเมาส์ นิ้วเดียว และสองนิ้ว
import * as THREE from 'three';

export type CamMode = 'iso' | 'third' | 'first';
interface Ptr { id: number; x: number; y: number; sx: number; sy: number; t: number; button: number; type: string; }

export class CameraRig {
  yaw = 1.0; pitch = 0.88; dist = 15;
  tYaw = this.yaw; tPitch = this.pitch; tDist = this.dist;
  minDist = 6; maxDist = 95; minPitch = 0.42; maxPitch = 1.4;
  mode: CamMode = 'iso';
  heading = 0; moving = false; private lastUser = -1e9;
  blockers: () => THREE.Object3D[] = () => [];
  private ray = new THREE.Raycaster();
  private camDist = 15;           // actual distance after collision
  collisions = 0;
  target = new THREE.Vector3();
  private ptrs = new Map<number, Ptr>();
  private dragging = false; private multi = false;
  private gesture: { d: number; a: number; my: number } | null = null;
  private keys = new Set<string>();
  onTap: (x: number, y: number) => void = () => {};
  onUserCamera: () => void = () => { this.lastUser = performance.now(); };
  stats = { taps: 0, drags: 0, pinches: 0 };

  constructor(public camera: THREE.PerspectiveCamera, private dom: HTMLElement) {
    dom.style.touchAction = 'none';
    dom.addEventListener('pointerdown', this.down);
    window.addEventListener('pointermove', this.move);
    window.addEventListener('pointerup', this.up);
    window.addEventListener('pointercancel', this.cancel);
    dom.addEventListener('wheel', this.wheel, { passive: false });
    dom.addEventListener('contextmenu', e => e.preventDefault());
    window.addEventListener('keydown', e => { if (!(e.target instanceof HTMLInputElement)) this.keys.add(e.key.toLowerCase()); });
    window.addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
  }

  private down = (e: PointerEvent) => {
    this.dom.setPointerCapture?.(e.pointerId);
    this.ptrs.set(e.pointerId, { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), button: e.button, type: e.pointerType });
    if (this.ptrs.size === 1) { this.dragging = false; this.multi = false; }
    if (this.ptrs.size === 2) { this.multi = true; this.gesture = this.measure(); }
  };
  private move = (e: PointerEvent) => {
    const p = this.ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (this.ptrs.size >= 2) {
      const g = this.measure(); const prev = this.gesture;
      if (prev && g) {
        if (prev.d > 0 && g.d > 0) this.tDist = THREE.MathUtils.clamp(this.tDist * prev.d / g.d, this.minDist, this.maxDist);
        let da = g.a - prev.a; if (da > Math.PI) da -= Math.PI * 2; if (da < -Math.PI) da += Math.PI * 2;
        this.tYaw -= da;
        this.tPitch = THREE.MathUtils.clamp(this.tPitch + (g.my - prev.my) * 0.004, this.minPitch, this.maxPitch);
        this.stats.pinches++; this.onUserCamera();
      }
      this.gesture = g; return;
    }
    const thr = p.type === 'mouse' ? 5 : 10;
    if (!this.dragging && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > thr) { this.dragging = true; this.stats.drags++; }
    if (this.dragging) {
      const fp = this.mode === 'first' ? -1 : 1;
      this.tYaw -= dx * 0.0065 * fp * (this.mode === 'first' ? -1 : 1);
      this.tPitch = THREE.MathUtils.clamp(this.tPitch + dy * 0.0045 * fp, this.minPitch, this.maxPitch);
      this.onUserCamera();
    }
  };
  private up = (e: PointerEvent) => {
    const p = this.ptrs.get(e.pointerId); if (!p) return;
    this.ptrs.delete(e.pointerId);
    if (this.ptrs.size < 2) this.gesture = null;
    const quick = performance.now() - p.t < 700;
    if (!this.dragging && !this.multi && quick && (p.button === 0 || p.type !== 'mouse')) { this.stats.taps++; this.onTap(e.clientX, e.clientY); }
    if (this.ptrs.size === 0) { this.dragging = false; this.multi = false; }
  };
  private cancel = (e: PointerEvent) => { this.ptrs.delete(e.pointerId); if (!this.ptrs.size) { this.dragging = false; this.multi = false; this.gesture = null; } };
  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    this.tDist = THREE.MathUtils.clamp(this.tDist * Math.exp(e.deltaY * 0.0012), this.minDist, this.maxDist);
    this.onUserCamera();
  };
  private measure() {
    const [a, b] = [...this.ptrs.values()]; if (!a || !b) return null;
    return { d: Math.hypot(b.x - a.x, b.y - a.y), a: Math.atan2(b.y - a.y, b.x - a.x), my: (a.y + b.y) / 2 };
  }

  setMode(m: CamMode) {
    this.mode = m;
    if (m === 'iso') { this.minDist = 6; this.maxDist = 95; this.minPitch = 0.42; this.maxPitch = 1.4; this.tPitch = Math.max(this.tPitch, 0.85); this.tDist = Math.max(this.tDist, innerWidth < 720 ? 21 : 15); }
    if (m === 'third') { this.minDist = 2.2; this.maxDist = 14; this.minPitch = -0.15; this.maxPitch = 1.0; this.tPitch = 0.3; this.tDist = 5.5; this.tYaw = this.heading + Math.PI; }
    if (m === 'first') { this.minDist = 0; this.maxDist = 0; this.minPitch = -1.2; this.maxPitch = 1.2; this.tPitch = 0.05; this.tDist = 0; this.tYaw = this.heading + Math.PI; }
    this.lastUser = -1e9;
  }
  rotate(dy: number) { this.tYaw += dy; }
  zoom(f: number) { this.tDist = THREE.MathUtils.clamp(this.tDist * f, this.minDist, this.maxDist); }
  reset() { this.setMode(this.mode); if (this.mode === 'iso') { const narrow = innerWidth < 720; this.tPitch = narrow ? 0.95 : 0.88; this.tDist = narrow ? 21 : 15; } }

  snap(focus: THREE.Vector3) { this.target.copy(focus); this.yaw = this.tYaw; this.pitch = this.tPitch; this.dist = this.tDist; this.camDist = this.dist; this.apply(); }

  update(dt: number, focus: THREE.Vector3) {
    // third/first person: swing behind the character while walking unless the player just moved the camera
    if (this.mode !== 'iso' && this.moving && performance.now() - this.lastUser > 1500) {
      let d = this.heading + Math.PI - this.tYaw; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
      this.tYaw += d * Math.min(1, dt * 2.2);
    }
    const k = this.keys;
    if (k.has('q')) this.tYaw += dt * 1.6; if (k.has('e')) this.tYaw -= dt * 1.6;
    if (k.has('pageup')) this.tPitch = Math.min(this.maxPitch, this.tPitch + dt); if (k.has('pagedown')) this.tPitch = Math.max(this.minPitch, this.tPitch - dt);
    if (k.has('=') || k.has('+')) this.zoom(1 - dt); if (k.has('-')) this.zoom(1 + dt);
    const a = 1 - Math.exp(-dt * 6), b = 1 - Math.exp(-dt * 10);
    this.target.lerp(focus, a);
    this.yaw += (this.tYaw - this.yaw) * b; this.pitch += (this.tPitch - this.pitch) * b; this.dist += (this.tDist - this.dist) * b;
    this.apply();
  }
  private apply() {
    const cp = Math.cos(this.pitch);
    if (this.mode === 'first') {
      const eye = this.target.clone(); eye.y += 1.55;
      this.camera.position.copy(eye);
      // looking direction is opposite to the orbit offset direction
      this.camera.lookAt(eye.x - Math.sin(this.yaw) * cp, eye.y - Math.sin(this.pitch), eye.z - Math.cos(this.yaw) * cp);
      return;
    }
    const look = this.target.clone(); look.y += this.mode === 'third' ? 1.45 : 0.9;
    const dir = new THREE.Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    // camera collision: never place the camera inside / behind walls or buildings
    let want = this.dist;
    const bl = this.blockers();
    if (bl.length) {
      this.ray.set(look, dir); this.ray.far = this.dist + 0.3; this.ray.near = 0.2;
      const hit = this.ray.intersectObjects(bl, false)[0];
      if (hit && hit.distance < this.dist + 0.3) { want = Math.max(0.6, hit.distance - 0.3); this.collisions++; }
    }
    // pull in fast, ease back out slowly
    this.camDist = want < this.camDist ? want : this.camDist + (want - this.camDist) * 0.08;
    this.camera.position.copy(look).addScaledVector(dir, this.camDist);
    this.camera.lookAt(look);
  }
}
