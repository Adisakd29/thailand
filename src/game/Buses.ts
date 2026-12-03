// รถเมล์ตามเส้นทาง OSM (route=bus relation) จอดที่ป้ายจริง (platform) — ความถี่/ความเร็ว/ค่าโดยสารเป็นค่าตัวอย่าง
import * as THREE from 'three';
import type { BusData } from '../types';
import { hex } from '../world/GeomBuilder';
import { buildVehicle, type Signals, type Traffic } from './Traffic';

const DWELL = 14, GAP = 45, VMAX = 8.5;
export interface BusRun { line: BusData; mesh: THREE.Mesh; cum: number[]; s: number; v: number; state: 'run' | 'dwell' | 'gap'; t: number; stopIdx: number; dwellAt: number;
  sigStops: { s: number; sig: number; phase: number }[]; }

export class Buses {
  root = new THREE.Group(); runs: BusRun[] = [];
  stats = { stopsServed: 0, stopsForRed: 0, boardings: 0 };
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15, side: THREE.DoubleSide });
  constructor(lines: BusData[], private traffic: Traffic, private signals: Signals) {
    this.root.name = 'buses';
    lines.forEach((L, i) => {
      const g = buildVehicle('bus', hex(i % 2 ? 0x1d4e89 : 0xd6452f));
      const mesh = new THREE.Mesh(g.geo, this.mat); mesh.castShadow = true; this.root.add(mesh);
      const cum = [0]; for (let k = 1; k < L.pts.length; k++) cum.push(cum[k - 1] + Math.hypot(L.pts[k][0] - L.pts[k - 1][0], L.pts[k][1] - L.pts[k - 1][1]));
      // signal stop lines that lie on this route (same heading, within 4 m of the route line)
      const sigStops: BusRun['sigStops'] = [];
      for (const st of signals.stopLines()) {
        let best = -1, bd = 4;
        for (let k = 0; k + 1 < L.pts.length; k++) {
          const [ax, az] = L.pts[k], [bx, bz] = L.pts[k + 1]; const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
          const t = Math.max(0, Math.min(1, ((st.x - ax) * dx + (st.z - az) * dz) / l2)); const d = Math.hypot(ax + dx * t - st.x, az + dz * t - st.z);
          const head = Math.sin(st.h) * dx / Math.sqrt(l2) + Math.cos(st.h) * dz / Math.sqrt(l2);
          if (d < bd && head > 0.7) { bd = d; best = cum[k] + t * Math.sqrt(l2); }
        }
        if (best >= 0) sigStops.push({ s: best, sig: st.sig, phase: st.phase });
      }
      this.runs.push({ line: L, mesh, cum, s: 0, v: 0, state: 'gap', t: GAP - 3 - i * 20, stopIdx: 0, dwellAt: -1, sigStops });
    });
  }
  at(r: BusRun, s: number): [number, number, number] {
    const P = r.line.pts; s = Math.max(0, Math.min(r.cum[r.cum.length - 1], s)); let k = 1; while (k < r.cum.length - 1 && r.cum[k] < s) k++;
    const t = (s - r.cum[k - 1]) / ((r.cum[k] - r.cum[k - 1]) || 1); const a = P[k - 1], b = P[k];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[0] - a[0], b[1] - a[1])];
  }
  update(dt: number, peds: { x: number; z: number; y: number }[]) {
    for (const r of this.runs) {
      const len = r.cum[r.cum.length - 1];
      r.t += dt;
      if (r.state === 'gap') { r.mesh.visible = false; if (r.t > GAP) { r.state = 'run'; r.s = 0; r.v = 4; r.stopIdx = 0; r.t = 0; r.dwellAt = -1; } continue; }
      r.mesh.visible = true;
      if (r.state === 'dwell') { r.v = 0; if (r.t > DWELL) { r.state = 'run'; r.t = 0; r.stopIdx++; } }
      else {
        let want = VMAX;
        const st = r.line.stops[r.stopIdx];
        if (st) { const ahead = st.s - r.s; want = Math.min(want, Math.sqrt(2 * 1.6 * Math.max(0, ahead)) + 0.15); if (ahead < 0.4) { r.state = 'dwell'; r.t = 0; r.dwellAt = r.stopIdx; r.v = 0; this.stats.stopsServed++; } }
        for (const ss of r.sigStops) {
          const ahead = ss.s - r.s - 5.5; if (ahead < -0.5 || ahead > 40) continue;
          const L = this.signals.state(ss.sig, ss.phase);
          if (L === 'r' || (L === 'y' && ahead > r.v * r.v / 8 + 1)) { want = Math.min(want, Math.max(0, (ahead - 0.8) * 0.6)); if (r.v < 0.2) this.stats.stopsForRed++; }
        }
        const [x, z, h] = this.at(r, r.s); const fx = Math.sin(h), fz = Math.cos(h);
        for (const o of this.traffic.list) { const dx = o.mesh.position.x - x, dz = o.mesh.position.z - z; const ah = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
          if (ah > 0 && ah < 10 + o.len / 2 + r.v * 1.2 && lat < 1.8) want = Math.min(want, Math.max(0, (ah - o.len / 2 - 8) * 0.8)); }
        for (const p of peds) { if (p.y > 1) continue; const dx = p.x - x, dz = p.z - z; const ah = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx); if (ah > 0 && ah < 9 && lat < 1.6) want = 0; }
        if (r.state === 'run') { const a = want > r.v ? 1.4 : 5; r.v += Math.sign(want - r.v) * Math.min(Math.abs(want - r.v), a * dt); r.s += r.v * dt; }
        if (r.s >= len - 0.5) { r.state = 'gap'; r.t = 0; continue; }
      }
      const [x, z, h] = this.at(r, r.s);
      r.mesh.position.set(x, 0.02, z);
      let dh = h - r.mesh.rotation.y; while (dh > Math.PI) dh -= 6.283; while (dh < -Math.PI) dh += 6.283; r.mesh.rotation.y += dh * Math.min(1, dt * 4);
    }
  }
  /** รถคันที่กำลังจอดรับที่ป้าย i ของสาย */
  dwelling(lineId: string, stopIdx: number) { const r = this.runs.find(x => x.line.id === lineId); return !!r && r.state === 'dwell' && r.dwellAt === stopIdx && r.t < DWELL - 2; }
  run(lineId: string) { return this.runs.find(x => x.line.id === lineId) ?? null; }
  /** ระยะ (ม. ตามเส้นทาง) ที่รถยังต้องวิ่งก่อนถึงป้าย i (null = ผ่านไปแล้ว รอรอบหน้า) */
  distTo(lineId: string, stopIdx: number) { const r = this.run(lineId); if (!r || r.state === 'gap') return null; const st = r.line.stops[stopIdx]; const d = st.s - r.s; return d >= -1 ? Math.max(0, d) : null; }
  obstacles() { return this.runs.filter(r => r.state !== 'gap').map(r => { const [x, z, h] = this.at(r, r.s); return { x, z, h, len: 11 }; }); }
}
