// แปลงไทล์ MVT ที่ดึงไว้ (tools/province/cache/15) เป็นข้อมูลพิกัด lon/lat ทีละชั้น (NDJSON) ให้ build_province.py ใช้ต่อ
// - อาคาร: เก็บเฉพาะหลังที่จุดศูนย์กลางอยู่ในไทล์นั้น (ไม่ซ้ำข้ามไทล์)
// - ถนน/น้ำ/การใช้ที่ดิน: ตัดตามขอบไทล์ (ชิ้นที่ต่อกันจะมาบรรจบที่ขอบ)
import fs from 'node:fs'; import { VectorTile } from '@mapbox/vector-tile'; import Pbf from 'pbf';
const z = 15, dir = `tools/province/cache/${z}`, out = 'tools/province/decoded'; fs.mkdirSync(out, { recursive: true });
const W = {}; for (const k of ['buildings', 'roads', 'water', 'landuse', 'pois', 'places', 'transit', 'boundaries', 'earth']) W[k] = fs.openSync(`${out}/${k}.ndjson`, 'w');
const n = 2 ** z;
const ll = (tx, ty, px, py, ext) => { const X = tx + px / ext, Y = ty + py / ext; return [+(X / n * 360 - 180).toFixed(7), +(Math.atan(Math.sinh(Math.PI * (1 - 2 * Y / n))) * 180 / Math.PI).toFixed(7)]; };
// Sutherland–Hodgman against the tile square [0, ext]
function clipPoly(ring, ext) {
  let r = ring;
  const edges = [[p => p.x >= 0, (a, b) => { const t = (0 - a.x) / (b.x - a.x); return { x: 0, y: a.y + (b.y - a.y) * t }; }],
                 [p => p.x <= ext, (a, b) => { const t = (ext - a.x) / (b.x - a.x); return { x: ext, y: a.y + (b.y - a.y) * t }; }],
                 [p => p.y >= 0, (a, b) => { const t = (0 - a.y) / (b.y - a.y); return { x: a.x + (b.x - a.x) * t, y: 0 }; }],
                 [p => p.y <= ext, (a, b) => { const t = (ext - a.y) / (b.y - a.y); return { x: a.x + (b.x - a.x) * t, y: ext }; }]];
  for (const [inside, cut] of edges) {
    const o = []; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; const ia = inside(a), ib = inside(b);
      if (ia) o.push(a); if (ia !== ib) o.push(cut(a, b)); }
    r = o; if (r.length < 3) return null;
  }
  return r;
}
function clipLine(line, ext) {   // Liang–Barsky per segment, joined into runs
  const runs = []; let cur = null;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1]; let t0 = 0, t1 = 1; const dx = b.x - a.x, dy = b.y - a.y; let ok = true;
    for (const [p, q] of [[-dx, a.x], [dx, ext - a.x], [-dy, a.y], [dy, ext - a.y]]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const t = q / p; if (p < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; } else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; }
    }
    if (!ok) { cur = null; continue; }
    const A = { x: a.x + dx * t0, y: a.y + dy * t0 }, B = { x: a.x + dx * t1, y: a.y + dy * t1 };
    if (!cur || t0 > 0) { cur = [A]; runs.push(cur); }
    cur.push(B); if (t1 < 1) cur = null;
  }
  return runs.filter(r => r.length >= 2);
}
const ringArea = r => { let s = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; s += p.x * q.y - q.x * p.y; } return s / 2; };
let count = {};
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.mvt')) continue;
  const [tx, ty] = f.replace('.mvt', '').split('_').map(Number);
  const vt = new VectorTile(new Pbf(fs.readFileSync(`${dir}/${f}`)));
  for (const [name, L] of Object.entries(vt.layers)) {
    if (!W[name]) continue; const ext = L.extent;
    for (let i = 0; i < L.length; i++) {
      const ft = L.feature(i); const P = ft.properties; const geo = ft.loadGeometry(); const type = ft.type;   // 1 point 2 line 3 polygon
      const toLL = ring => ring.map(p => ll(tx, ty, p.x, p.y, ext));
      let rec = null;
      if (type === 1) {
        const p = geo[0][0]; if (p.x < 0 || p.y < 0 || p.x >= ext || p.y >= ext) continue;
        rec = { p: ll(tx, ty, p.x, p.y, ext), ...P };
      } else if (type === 2) {
        const parts = []; for (const l of geo) for (const r of clipLine(l, ext)) parts.push(toLL(r));
        if (!parts.length) continue; rec = { l: parts, ...P };
      } else {
        // polygons: outer rings (positive area in tile coords = clockwise on screen) start a new polygon, holes follow
        const polys = []; let cur = null;
        if (name === 'buildings') {
          let sx = 0, sy = 0, k = 0; for (const p of geo[0]) { sx += p.x; sy += p.y; k++; } sx /= k; sy /= k;
          if (sx < 0 || sy < 0 || sx >= ext || sy >= ext) continue;
          for (const r of geo) { const a = ringArea(r); if (a > 0 || !cur) { cur = [toLL(r)]; polys.push(cur); } else cur.push(toLL(r)); }
        } else {
          for (const r of geo) { const a = ringArea(r); const c = clipPoly(r, ext); if (a > 0 || !cur) { if (!c) { cur = null; continue; } cur = [toLL(c)]; polys.push(cur); } else if (cur && c) cur.push(toLL(c)); }
        }
        if (!polys.length) continue; rec = { g: polys, ...P };
      }
      for (const k of Object.keys(rec)) if (k.startsWith('name:') && !['name:en', 'name:th'].includes(k)) delete rec[k];
      fs.writeSync(W[name], JSON.stringify(rec) + '\n'); count[name] = (count[name] ?? 0) + 1;
    }
  }
}
console.log(count);
