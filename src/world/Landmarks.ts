// โมเดลที่ออกแบบเฉพาะ: หอชมเมือง, สถานี BTS (ยกระดับ), อุโบสถ, ศาลาพัก — เป็นงานออกแบบใหม่แบบ low-poly
import { GB, hex, type RGB } from './GeomBuilder';

const IVORY = hex(0xf4efe4), WHITE = hex(0xfbfbf8), GOLD = hex(0xd8a933), GLASS = hex(0x7fa9bd), CONCRETE = hex(0xcfc9be);
const DARK = hex(0x55595e), ROOF_ORANGE = hex(0xd9622b), ROOF_GREEN = hex(0x2f7d5b), RED = hex(0xa8322a), WOOD = hex(0x8a5a35);

function centroid(r: [number, number][]) {
  let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length] as [number, number];
}

/** หอชมเมือง (ตีความใหม่): ฐานทรงกลม + ลำต้นเรียว + จานชมวิวกระจก + ยอดแหลมสีทอง */
export function buildTower(gb: GB, footprint: [number, number][] | null, cx: number, cz: number, detail = true) {
  const segs = detail ? 40 : 14;
  if (footprint && detail) {
    // podium follows the OSM footprint
    gb.ringWalls([footprint], 0, 6.5, IVORY, 0.25);
    gb.polygon([footprint], 6.5, hex(0xb9c9a0), 0.2, true);
    // glass band
    const inner = footprint.map(p => [cx + (p[0] - cx) * 0.985, cz + (p[1] - cz) * 0.985] as [number, number]);
    gb.ringWalls([inner], 1.0, 4.6, GLASS, 0.25);
    // lotus petals around base of shaft
    for (let k = 0; k < 12; k++) {
      const a = k / 12 * Math.PI * 2;
      gb.cyl(cx + Math.cos(a) * 11, cz + Math.sin(a) * 11, 6.5, 12, 3.2, 0.2, 6, k % 2 ? WHITE : GOLD, false);
    }
  }
  // shaft (slightly tapered, fluted)
  gb.cyl(cx, cz, detail ? 6.5 : 0, 134, 7.2, 4.6, segs, WHITE, false);
  if (detail) for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2;
    gb.box(cx + Math.cos(a) * 6.4, 60, cz + Math.sin(a) * 6.4, 1.2, 108, 0.9, -a, IVORY);
  }
  // observation deck
  gb.cyl(cx, cz, 133, 136, 4.6, 14, segs, IVORY, false);
  gb.cyl(cx, cz, 136, 143.5, 14, 14.6, segs, GLASS, false);
  gb.cyl(cx, cz, 143.5, 146, 14.6, 12, segs, IVORY, true);
  gb.cyl(cx, cz, 146, 155, 5.5, 4.2, segs, WHITE, true);
  gb.cyl(cx, cz, 155, 159, 4.2, 2.2, segs, GOLD, true);
  gb.cyl(cx, cz, 159, 179.5, 1.2, 0.05, detail ? 12 : 6, GOLD, false);
}

/** สถานีรถไฟฟ้ายกระดับ ตามรูปทรงจาก OSM */
export function buildStation(gb: GB, poly: [number, number][]) {
  gb.polygon([poly], 7.6, CONCRETE, 0.2, false);
  gb.ringWalls([poly], 7.6, 8.4, CONCRETE, 0.25);
  gb.ringWalls([poly], 8.4, 11.2, GLASS, 0.25);
  gb.ringWalls([poly], 11.2, 12.0, WHITE, 0.25);
  gb.polygon([poly], 12.0, CONCRETE, 0.2, true);
  // platform roof (raised canopy with overhang)
  const [cx, cz] = centroid(poly);
  const big = poly.map(p => [cx + (p[0] - cx) * 1.06, cz + (p[1] - cz) * 1.06] as [number, number]);
  gb.polygon([big], 16.5, hex(0xe9eef1), 0.2, true);
  gb.polygon([big], 16.3, hex(0xb8c2c8), 0.2, false);
  gb.ringWalls([big], 16.3, 16.5, hex(0x2c7a54), 0.2);
  for (let k = 0; k < poly.length; k += Math.max(1, Math.floor(poly.length / 8))) {
    const p = poly[k]; gb.box(p[0] + (cx - p[0]) * 0.08, 14.2, p[1] + (cz - p[1]) * 0.08, 0.5, 4.2, 0.5, 0, DARK);
  }
  // station name band (green stripe)
  gb.ringWalls([poly.map(p => [cx + (p[0] - cx) * 1.002, cz + (p[1] - cz) * 1.002] as [number, number])], 11.3, 11.9, hex(0x3a9a4f), 0.25);
}

/** บันไดขึ้นสถานี จากประตู (door) ไปทางจุด target ที่ความสูง h */
export function buildStairs(gb: GB, door: [number, number], target: [number, number], h = 8) {
  const dx = target[0] - door[0], dz = target[1] - door[1]; const d = Math.hypot(dx, dz) || 1;
  const len = Math.max(7, Math.min(13, d)); const ux = dx / d, uz = dz / d; const nx = -uz, nz = ux; const w = 1.6;
  const steps = 18;
  for (let k = 0; k < steps; k++) {
    const t0 = k / steps; const x = door[0] + ux * len * (t0 + 0.5 / steps), z = door[1] + uz * len * (t0 + 0.5 / steps);
    gb.box(x, h * t0 + h / steps / 2, z, len / steps + 0.02, h / steps, w, Math.atan2(uz, ux), k % 2 ? CONCRETE : hex(0xbdb6aa));
  }
  // side walls + roof
  for (const s of [-1, 1]) {
    const ox = nx * s * (w / 2 + 0.05), oz = nz * s * (w / 2 + 0.05);
    gb.quad([door[0] + ox, 0.2, door[1] + oz], [door[0] + ux * len + ox, h, door[1] + uz * len + oz], [door[0] + ux * len + ox, h + 1, door[1] + uz * len + oz], [door[0] + ox, 1.2, door[1] + oz], [0, 0, 1, 1], hex(0x8a9aa0));
    gb.quad([door[0] + ux * len + ox, h, door[1] + uz * len + oz], [door[0] + ox, 0.2, door[1] + oz], [door[0] + ox, 1.2, door[1] + oz], [door[0] + ux * len + ox, h + 1, door[1] + uz * len + oz], [0, 0, 1, 1], hex(0x8a9aa0));
  }
  gb.box(door[0] + ux * len / 2, h / 2 + 3.2, door[1] + uz * len / 2, len, 0.15, w + 0.6, Math.atan2(uz, ux), hex(0x2c7a54));
  gb.box(door[0] + ux * 0.2, 1.4, door[1] + uz * 0.2, 0.15, 2.8, 0.15, 0, DARK);
}

function gableRoof(gb: GB, cx: number, cz: number, y: number, L: number, W: number, rise: number, ang: number, col: RGB, edge: RGB) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const P = (x: number, yy: number, z: number): [number, number, number] => [cx + x * c - z * s, yy, cz + x * s + z * c];
  const hl = L / 2, hw = W / 2;
  // two slopes (each drawn both sides so winding never matters)
  const sl = (sg: number) => {
    const a = P(-hl, y, sg * hw), b = P(hl, y, sg * hw), r1 = P(hl, y + rise, 0), r0 = P(-hl, y + rise, 0);
    gb.quad(a, b, r1, r0, [0, 0, 1, 1], col); gb.quad(b, a, r0, r1, [0, 0, 1, 1], col);
  };
  sl(1); sl(-1);
  for (const ex of [-hl, hl]) {
    const a = P(ex, y, -hw), b = P(ex, y, hw), t = P(ex, y + rise, 0);
    gb.tri(a, b, t, [0, 0], [1, 0], [0.5, 1], edge); gb.tri(b, a, t, [0, 0], [1, 0], [0.5, 1], edge);
  }
  // chofa (ช่อฟ้า) — gold hooks on both gable tips
  for (const ex of [-hl, hl]) {
    const t = P(ex * 1.02, y + rise, 0);
    gb.cyl(t[0], t[2], t[1], t[1] + rise * 0.45, 0.22, 0.03, 5, GOLD, false);
  }
}

/** อุโบสถแบบเรียบง่าย หลังคาซ้อน 3 ชั้น */
export function buildTemple(gb: GB, cx: number, cz: number, L: number, W: number, ang: number) {
  gb.box(cx, 0.5, cz, L + 3, 1.0, W + 3, ang, hex(0xe8e2d6));
  gb.box(cx, 1.0 + 2.6, cz, L * 0.86, 5.2, W * 0.7, ang, WHITE);
  // columns
  const c = Math.cos(ang), s = Math.sin(ang);
  for (let k = 0; k <= 6; k++) for (const sg of [-1, 1]) {
    const x = -L * 0.45 + k * L * 0.9 / 6, z = sg * W * 0.42;
    gb.box(cx + x * c - z * s, 3.6, cz + x * s + z * c, 0.5, 5.2, 0.5, ang, WHITE);
  }
  gableRoof(gb, cx, cz, 6.2, L * 0.98, W * 0.98, W * 0.42, ang, ROOF_ORANGE, ROOF_GREEN);
  gableRoof(gb, cx, cz, 7.7, L * 0.72, W * 0.78, W * 0.42, ang, ROOF_GREEN, ROOF_ORANGE);
  gableRoof(gb, cx, cz, 9.2, L * 0.48, W * 0.6, W * 0.42, ang, ROOF_ORANGE, GOLD);
}

/** ศาลาพักไทยประยุกต์ พร้อมม้านั่ง */
export function buildPavilion(gb: GB, cx: number, cz: number) {
  gb.box(cx, 0.2, cz, 6.4, 0.4, 6.4, 0, hex(0xd8cfbf));
  for (const sx of [-2.8, 2.8]) for (const sz of [-2.8, 2.8]) gb.box(cx + sx, 1.9, cz + sz, 0.32, 3.0, 0.32, 0, RED);
  gb.box(cx, 3.45, cz, 6.6, 0.2, 6.6, 0, WOOD);
  gableRoof(gb, cx, cz, 3.5, 7.6, 7.6, 1.9, 0, ROOF_ORANGE, RED);
  gableRoof(gb, cx, cz, 4.6, 4.6, 5.2, 1.4, 0, RED, ROOF_ORANGE);
  // benches
  gb.box(cx, 0.65, cz - 2.2, 4.2, 0.12, 0.6, 0, WOOD); gb.box(cx, 0.65, cz + 2.2, 4.2, 0.12, 0.6, 0, WOOD);
  for (const sz of [-2.2, 2.2]) for (const sx of [-1.8, 1.8]) gb.box(cx + sx, 0.5, cz + sz, 0.1, 0.3, 0.5, 0, WOOD);
}

/** เจดีย์ทรงระฆังแบบทั่วไป (โมเดลจำลอง ไม่ใช่สัดส่วนจริงขององค์พระสมุทรเจดีย์) */
export function buildChedi(gb: GB, cx: number, cz: number, r: number) {
  const W = hex(0xf4f1ea), W2 = hex(0xe6e1d6), G = hex(0xd4a72c);
  const segs = 28;
  // stepped square base (ฐานเขียง/ฐานบัว) as octagon-ish cylinders with 4 segments rotated
  let y = 0;
  const tiers: [number, number][] = [[1.55, 1.2], [1.38, 1.0], [1.22, 0.9], [1.08, 0.8]];
  for (const [k, h] of tiers) { gb.cyl(cx, cz, y, y + h * r * 0.22, r * k, r * k, 4, k > 1.3 ? W2 : W, true); y += h * r * 0.22; }
  // lotus mouldings
  gb.cyl(cx, cz, y, y + r * 0.12, r * 0.98, r * 0.92, segs, W2, true); y += r * 0.12;
  // bell (องค์ระฆัง): stacked frusta approximating a bell curve
  const bell: [number, number][] = [[0.92, 0.0], [0.95, 0.12], [0.93, 0.28], [0.86, 0.45], [0.74, 0.62], [0.58, 0.78], [0.4, 0.9], [0.22, 0.98]];
  const bh = r * 1.35;
  for (let k = 0; k + 1 < bell.length; k++) gb.cyl(cx, cz, y + bell[k][1] * bh, y + bell[k + 1][1] * bh, r * bell[k][0], r * bell[k + 1][0], segs, W, false);
  y += bell[bell.length - 1][1] * bh;
  // harmika (บัลลังก์)
  gb.cyl(cx, cz, y, y + r * 0.3, r * 0.3, r * 0.3, 4, W2, true); y += r * 0.3;
  // spire rings (ปล้องไฉน) + gold finial
  const sp = r * 1.9;
  for (let k = 0; k < 9; k++) { const t0 = k / 9, t1 = (k + 1) / 9; gb.cyl(cx, cz, y + t0 * sp, y + t1 * sp, r * 0.2 * (1 - t0 * 0.85), r * 0.2 * (1 - t1 * 0.85), 16, k % 2 ? W : W2, true); }
  y += sp;
  gb.cyl(cx, cz, y, y + r * 0.6, r * 0.04, r * 0.005, 8, G, false);
}
