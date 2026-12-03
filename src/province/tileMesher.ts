// สร้างเรขาคณิตของไทล์ชั้นจังหวัด (ใช้ได้ทั้งใน Web Worker และเธรดหลัก) — คืนค่าเป็น typed arrays ต่อกลุ่มวัสดุ
import { GB, hex, ringArea, type RGB } from '../world/GeomBuilder';

type XY = [number, number];
export interface TileData {
  g: [XY[][]][];                                   // land
  b: [XY[], number, number, number][];              // footprint, height, min height, estimated
  r: ([XY[], number, number, number] | [XY[], number, number, number, number[]])[];   // centre line, width, kind, bridge, deck heights (bridges)
  w: [XY[][]][];                                   // water
  l: [XY[][], number][];                           // land use (code)
}
export type MatKey = 'flat' | 'water' | 'wall' | 'roof' | 'concrete';
export interface GeoBuf { mat: MatKey; pos: Float32Array; nor: Float32Array; uv: Float32Array; col: Float32Array; idx: Uint32Array }

const LU: number[] = [0xbdb7a6, 0xc6b7a4, 0xb2afb6, 0xa3b274, 0x8fb06a, 0x6f8f56, 0x8ba68a, 0xcfc3a6, 0xc4c4bc, 0xdcd2ac, 0xaa9f8c];
const ROAD: Record<number, number> = { 0: 0x4f5357, 1: 0x53575b, 2: 0x575b5f, 3: 0x5c6064, 4: 0x606468, 5: 0x6a6d70, 6: 0x74767a, 7: 0x585c60, 8: 0x9c968a, 9: 0x5a4a3c, 11: 0x7c7e80 };
const WALL: RGB[] = [hex(0xece4d4), hex(0xdcd2c0), hex(0xf3efe6), hex(0xd2c9b8), hex(0xe6d8c2), hex(0xd4dad8), hex(0xead9c8), hex(0xcbc4b8), hex(0xe2e6ea), hex(0xd8c4b0)];
const CONCRETE: RGB = hex(0xc9c5bc), CONCRETE_D: RGB = hex(0xaaa69e);

export function meshTile(d: TileData): { bufs: GeoBuf[]; tris: number } {
  const flat = new GB(), water = new GB(), walls = new GB(), roofs = new GB(), conc = new GB();
  for (const [rings] of d.g) flat.polygon(rings, 0, hex(0xa7ab8e), 0.1);
  for (const [rings, code] of d.l) flat.polygon(rings, 0.02, hex(LU[code] ?? LU[0]), 0.1);
  for (const [rings] of d.w) water.polygon(rings, 0.04, [1, 1, 1], 0.1);
  // roads: wider/more important on top; bridges carry their deck heights (estimates, see build_province.py)
  const roads = d.r.slice().sort((a, b) => b[2] - a[2]);
  for (const r of roads) {
    const [pts, w, kind, br] = r; const ys = (r as [XY[], number, number, number, number[]])[4];
    const y0 = kind === 8 ? 0.055 : kind === 9 ? 0.06 : 0.07 + (7 - Math.min(7, kind)) * 0.004;
    const col = hex(ROAD[kind] ?? 0x666a6e);
    if (br === 1 && ys && Math.max(...ys) > 0.3) {
      const Y = ys.map(v => v + y0);
      ribbon(flat, pts, w, Y, col);
      deck(conc, pts, w, Y);
      if (kind <= 4 && w >= 9) dashes(flat, pts, Y, 0.003);
    } else {
      ribbon(flat, pts, w, pts.map(() => y0), col);
      if (kind <= 4 && w >= 9) dashes(flat, pts, pts.map(() => y0), 0.003);
    }
  }
  for (const [ring0, h, mh] of d.b) {
    const ring = ringArea(ring0) > 0 ? ring0 : ring0.slice().reverse();
    let hs = 0; for (const p of ring0) hs = (hs * 31 + Math.round(p[0] * 7 + p[1] * 13)) | 0;
    const col = WALL[Math.abs(hs) % WALL.length]; const floors = Math.max(1, h / 3.2);
    let u = 0;
    for (let q = 0; q < ring.length; q++) {
      const a = ring[q], b = ring[(q + 1) % ring.length]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) continue;
      walls.wall(b[0], b[1], a[0], a[1], mh, h, [(u + L) / 3.6, mh / 3.2, u / 3.6, floors], col);
      u += L;
    }
    roofs.polygon([ring], h, [col[0] * 0.7, col[1] * 0.68, col[2] * 0.66], 0.2);
  }
  const bufs: GeoBuf[] = []; let tris = 0;
  for (const [gb, mat] of [[flat, 'flat'], [water, 'water'], [walls, 'wall'], [roofs, 'roof'], [conc, 'concrete']] as const) {
    if (!gb.idx.length) continue;
    bufs.push({ mat, pos: new Float32Array(gb.pos), nor: new Float32Array(gb.nor), uv: new Float32Array(gb.uv), col: new Float32Array(gb.col), idx: new Uint32Array(gb.idx) });
    tris += gb.idx.length / 3;
  }
  return { bufs, tris };
}

function ribbon(gb: GB, pts: XY[], w: number, ys: number[], col: RGB) {
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[k + 1]; const L = Math.hypot(bx - ax, bz - az); if (L < 0.05) continue;
    const ya = ys[k], yb = ys[k + 1];
    const nx = (bz - az) / L * w / 2, nz = -(bx - ax) / L * w / 2;
    const e = Math.min(w / 2, 4, L * 0.5); const ex = (bx - ax) / L * e, ez = (bz - az) / L * e;
    gb.quad([ax - ex + nx, ya, az - ez + nz], [ax - ex - nx, ya, az - ez - nz], [bx + ex - nx, yb, bz + ez - nz], [bx + ex + nx, yb, bz + ez + nz], [0, 0, 1, 1], col);
  }
}
/** bridge deck: side beams + parapets along both edges, and piers every ~30 m where the deck is high */
function deck(gb: GB, pts: XY[], w: number, ys: number[]) {
  let acc = 15;
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[k + 1]; const L = Math.hypot(bx - ax, bz - az); if (L < 0.05) continue;
    const ya = ys[k], yb = ys[k + 1]; if (ya < 0.25 && yb < 0.25) { acc = 15; continue; }
    const ux = (bx - ax) / L, uz = (bz - az) / L; const nx = uz * w / 2, nz = -ux * w / 2;
    for (const s of [1, -1]) {
      const pa: XY = [ax + nx * s, az + nz * s], pb: XY = [bx + nx * s, bz + nz * s];
      // outer face (facing away from the road) — wall() faces (-dz, dx) of a->b, so pick the order per side
      const [p, q] = s > 0 ? [pa, pb] : [pb, pa]; const [yp, yq] = s > 0 ? [ya, yb] : [yb, ya];
      gb.quad([p[0], yp - 1.1, p[1]], [q[0], yq - 1.1, q[1]], [q[0], yq + 0.75, q[1]], [p[0], yp + 0.75, p[1]], [0, 0, 1, 1], CONCRETE);
      gb.quad([q[0], yq - 1.1, q[1]], [p[0], yp - 1.1, p[1]], [p[0], yp + 0.75, p[1]], [q[0], yq + 0.75, q[1]], [0, 0, 1, 1], CONCRETE_D);
    }
    // underside
    gb.quad([bx - nx, yb - 1.1, bz - nz], [ax - nx, ya - 1.1, az - nz], [ax + nx, ya - 1.1, az + nz], [bx + nx, yb - 1.1, bz + nz], [0, 0, 1, 1], CONCRETE_D);
    // piers
    let s0 = acc;
    while (s0 < L) {
      const t = s0 / L; const y = ya + (yb - ya) * t;
      if (y > 3.2) gb.box(ax + ux * s0, (y - 1.1) / 2, az + uz * s0, Math.min(w * 0.6, 6), y - 1.1, 1.4, -Math.atan2(ux, uz), CONCRETE);
      s0 += 30;
    }
    acc = s0 - L;
  }
}
function dashes(gb: GB, pts: XY[], ys: number[], dy: number) {
  let carry = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[k + 1]; const L = Math.hypot(bx - ax, bz - az); if (L < 0.5) { carry = Math.max(0, carry - L); continue; }
    const ux = (bx - ax) / L, uz = (bz - az) / L; const nx = uz * 0.08, nz = -ux * 0.08;
    let s = carry;
    for (; s < L; s += 9) {
      const e = Math.min(L, s + 3); const y1 = ys[k] + (ys[k + 1] - ys[k]) * (s / L) + dy, y2 = ys[k] + (ys[k + 1] - ys[k]) * (e / L) + dy;
      const p: XY = [ax + ux * s, az + uz * s], q: XY = [ax + ux * e, az + uz * e];
      gb.quad([p[0] + nx, y1, p[1] + nz], [p[0] - nx, y1, p[1] - nz], [q[0] - nx, y2, q[1] - nz], [q[0] + nx, y2, q[1] + nz], [0, 0, 1, 1], [0.93, 0.92, 0.86]);
    }
    carry = s - L;
  }
}
