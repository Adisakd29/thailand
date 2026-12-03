// ดึงไทล์ OSM (Protomaps basemap, ข้อมูล OpenStreetMap — ODbL) เฉพาะกรอบจังหวัดสมุทรปราการ ด้วย HTTP range request
// node tools/province/fetch_tiles.mjs <build YYYYMMDD> <z>  ->  tools/province/cache/<z>/<x>_<y>.mvt
// รันด้วย NODE_USE_ENV_PROXY=1 เมื่ออยู่หลัง proxy
import { PMTiles } from 'pmtiles';
import fs from 'node:fs';
const [build = '20261130', zs = '15'] = process.argv.slice(2); const z = +zs;
const BBOX = [100.4444, 13.2189, 100.9639, 13.7185];   // OSM relation 1908815 bounding box (includes the sea part)
const p = new PMTiles(`https://build.protomaps.com/${build}.pmtiles`);
const h = await p.getHeader();
console.log('header', { minZoom: h.minZoom, maxZoom: h.maxZoom, tileType: h.tileType, compression: h.tileCompression });
const t2 = (lon, lat) => { const n = 2 ** z; const x = Math.floor((lon + 180) / 360 * n); const r = lat * Math.PI / 180; const y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n); return [x, y]; };
const [x0, y1] = t2(BBOX[0], BBOX[1]), [x1, y0] = t2(BBOX[2], BBOX[3]);
const dir = `tools/province/cache/${z}`; fs.mkdirSync(dir, { recursive: true });
const jobs = []; for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y]);
console.log('tiles', jobs.length, { x0, x1, y0, y1 });
let done = 0, bytes = 0, empty = 0;
async function worker() {
  while (jobs.length) {
    const [x, y] = jobs.shift(); const fn = `${dir}/${x}_${y}.mvt`;
    if (fs.existsSync(fn) || fs.existsSync(fn + '.empty')) { done++; continue; }
    for (let a = 0; a < 4; a++) {
      try {
        const r = await p.getZxy(z, x, y);
        if (!r || !r.data) { fs.writeFileSync(fn + '.empty', ''); empty++; }
        else { fs.writeFileSync(fn, Buffer.from(r.data)); bytes += r.data.byteLength; }
        break;
      } catch (e) { if (a === 3) console.log('fail', x, y, e.message); await new Promise(r => setTimeout(r, 2000 * (a + 1))); }
    }
    if (++done % 100 === 0) console.log(done, 'tiles', Math.round(bytes / 1e6), 'MB', empty, 'empty');
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
console.log('done', done, Math.round(bytes / 1e6), 'MB', empty, 'empty');
