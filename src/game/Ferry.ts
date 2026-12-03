// เรือข้ามฟากตามเส้นทาง OSM route=ferry (วิบูลย์ศรี ↔ พระสมุทรเจดีย์)
// ตารางเดินเรือ/ความเร็ว/ค่าโดยสารเป็นค่าตัวอย่าง: จอดท่าละ 35 วิ แล้ววิ่งตามเส้นทางด้วย 6 ม./วิ
import * as THREE from 'three';
import type { FerryData } from '../types';
import { GB, hex } from '../world/GeomBuilder';
import type { OffMesh } from '../nav/NavMesh';

const DOCK = 35, SPEED = 6, DECK_Y = 0.75;
type Leg = { pts: [number, number][]; cum: number[]; len: number };
function leg(pts: [number, number][]): Leg { const cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1])); return { pts, cum, len: cum[cum.length - 1] }; }
function at(L: Leg, s: number): [number, number, number] {
  s = Math.max(0, Math.min(L.len, s)); let k = 1; while (k < L.cum.length - 1 && L.cum[k] < s) k++;
  const t = (s - L.cum[k - 1]) / ((L.cum[k] - L.cum[k - 1]) || 1); const a = L.pts[k - 1], b = L.pts[k];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[0] - a[0], b[1] - a[1])];
}
/** cut a route polyline to run from dock p to dock q */
function trim(pts: [number, number][], p: [number, number], q: [number, number]): [number, number][] {
  const L = leg(pts); const proj = (x: number, z: number) => { let best = 0, bd = 1e9; for (let s = 0; s <= L.len; s += 1) { const [px, pz] = at(L, s); const d = Math.hypot(px - x, pz - z); if (d < bd) { bd = d; best = s; } } return best; };
  const s0 = proj(p[0], p[1]), s1 = proj(q[0], q[1]); const out: [number, number][] = [p];
  for (let k = 0; k < pts.length; k++) if (L.cum[k] > s0 + 0.5 && L.cum[k] < s1 - 0.5) out.push(pts[k]);
  out.push(q); return out;
}

export interface Boat { f: FerryData; mesh: THREE.Group; AB: Leg; BA: Leg; cycle: number; t: number; x: number; z: number; h: number; state: 'dockA' | 'AB' | 'dockB' | 'BA'; stateT: number; }

export class Ferries {
  root = new THREE.Group();
  boats: Boat[] = [];
  stats = { crossings: 0, boardings: 0 };
  constructor(list: FerryData[]) {
    this.root.name = 'ferries';
    list.forEach((f, i) => {
      const AB = leg(trim(f.rAB, f.a.dock, f.b.dock)), BA = leg(trim(f.rBA, f.b.dock, f.a.dock));
      const mesh = this.model(); this.root.add(mesh);
      const cycle = 2 * DOCK + AB.len / SPEED + BA.len / SPEED;
      const b: Boat = { f, mesh, AB, BA, cycle, t: i * 13 + 5, x: 0, z: 0, h: 0, state: 'dockA', stateT: 0 };
      this.boats.push(b); this.place(b);
    });
  }
  private model() {
    const g = new THREE.Group(); const gb = new GB();
    const hull = hex(0x2f6db5), wood = hex(0x8a5a35), roof = hex(0xd6452f), white = hex(0xf1efe8);
    gb.box(0, 0.35, 0, 4.2, 0.9, 15, 0, hull);                    // hull
    gb.box(0, 0.86, 0, 4.0, 0.12, 14.4, 0, wood);                  // deck
    gb.box(0, 0.35, 7.7, 2.6, 0.7, 1.2, 0, hull);                  // bow
    for (const s of [-1, 1]) for (let k = -3; k <= 3; k++) gb.box(s * 1.85, 1.9, k * 2.1, 0.12, 2.0, 0.12, 0, white);   // roof posts
    const rb = new GB();
    rb.box(0, 3.0, -0.2, 4.4, 0.15, 13.2, 0, roof);                // roof (hidden from above while the player is on board)
    rb.box(0, 3.25, -0.2, 3.0, 0.35, 12.4, 0, roof);
    for (const s of [-1, 1]) gb.box(s * 1.95, 1.25, 0, 0.06, 0.6, 14, 0, white);              // rails
    for (const s of [-1, 1]) for (let k = -2; k <= 2; k++) gb.box(s * 1.1, 1.15, k * 2.4, 0.5, 0.45, 1.4, 0, wood);   // benches
    gb.box(0, 1.6, -6.6, 1.6, 1.4, 1.4, 0, white);                 // wheelhouse
    const m = gb.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }), { cast: true });
    if (m) g.add(m);
    const rm = rb.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }), { cast: true });
    if (rm) { g.add(rm); g.userData.roof = rm; }
    return g;
  }
  private place(b: Boat) {
    const tA = b.AB.len / SPEED, tB = b.BA.len / SPEED; let t = ((b.t % b.cycle) + b.cycle) % b.cycle;
    let x: number, z: number, h: number;
    if (t < DOCK) { b.state = 'dockA'; b.stateT = t; [x, z, h] = at(b.AB, 0); }
    else if ((t -= DOCK) < tA) { b.state = 'AB'; b.stateT = t; [x, z, h] = at(b.AB, t * SPEED); }
    else if ((t -= tA) < DOCK) { b.state = 'dockB'; b.stateT = t; [x, z, h] = at(b.BA, 0); }
    else { t -= DOCK; b.state = 'BA'; b.stateT = t; [x, z, h] = at(b.BA, Math.min(b.BA.len, t * SPEED)); }
    if (b.state === 'dockB') h = at(b.AB, b.AB.len)[2];
    if (b.state === 'dockA') h = at(b.BA, b.BA.len)[2];
    let dh = h - b.h; while (dh > Math.PI) dh -= Math.PI * 2; while (dh < -Math.PI) dh += Math.PI * 2;
    b.x = x; b.z = z; b.h += dh * 0.08;
    b.mesh.position.set(x, 0.05 + Math.sin(b.t * 1.3) * 0.04, z); b.mesh.rotation.y = b.h; b.mesh.rotation.z = Math.sin(b.t * 0.9) * 0.015;
  }
  /** ซ่อนหลังคาเรือลำที่ผู้เล่นอยู่ (มุมเฉียงมองจากด้านบน) */
  showRoofs(hideId: string | null) { for (const b of this.boats) { const r = b.mesh.userData.roof as THREE.Object3D | undefined; if (r) r.visible = b.f.id !== hideId; } }
  update(dt: number) {
    for (const b of this.boats) { const s0 = b.state; b.t += dt; this.place(b); if (s0 !== b.state && (b.state === 'dockA' || b.state === 'dockB')) this.stats.crossings++; }
  }
  private boat(o: OffMesh) { return this.boats.find(b => b.f.id === o.id) ?? null; }
  /** ผู้โดยสารขึ้นเรือได้ไหม (เรือจอดท่าฝั่งที่ยืนอยู่ และยังเหลือเวลาก่อนออก ≥ 6 วิ) */
  boarding(o: OffMesh, fwd: boolean) { const b = this.boat(o); if (!b) return false; return b.state === (fwd ? 'dockA' : 'dockB') && b.stateT < DOCK - 6; }
  /** ถึงท่าปลายทางแล้ว */
  arrived(o: OffMesh, fwd: boolean) { const b = this.boat(o); return !!b && b.state === (fwd ? 'dockB' : 'dockA'); }
  deck(o: OffMesh) { const b = this.boat(o)!; return { x: b.x - Math.sin(b.h) * 1.5, z: b.z - Math.cos(b.h) * 1.5, y: DECK_Y + 0.15, h: b.h }; }
  info(id: string) {
    const b = this.boats.find(x => x.f.id === id); if (!b) return null;
    const tA = b.AB.len / SPEED, tB = b.BA.len / SPEED;
    const left = b.state === 'dockA' || b.state === 'dockB' ? DOCK - b.stateT : (b.state === 'AB' ? tA : tB) - b.stateT;
    return { state: b.state, left, x: b.x, z: b.z, speed: b.state === 'AB' || b.state === 'BA' ? SPEED : 0, toGo: b.state === 'AB' ? b.AB.len - b.stateT * SPEED : b.state === 'BA' ? b.BA.len - b.stateT * SPEED : 0 };
  }
  /** วินาทีจนกว่าเรือจะเปิดให้ขึ้นที่ฝั่งนั้น */
  waitFor(id: string, side: 'a' | 'b') {
    const b = this.boats.find(x => x.f.id === id); if (!b) return null;
    const tA = b.AB.len / SPEED, tB = b.BA.len / SPEED; const start = side === 'a' ? 0 : DOCK + tA;
    const t = ((b.t % b.cycle) + b.cycle) % b.cycle; const rel = (t - start + b.cycle) % b.cycle;
    if (rel < DOCK - 6) return 0;
    return b.cycle - rel; void tB;
  }
}
