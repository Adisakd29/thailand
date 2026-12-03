// เซิร์ฟเวอร์ static สำหรับ production (Railway ฯลฯ) — ไม่ต้องใช้แพ็กเกจเพิ่ม
// เสิร์ฟโฟลเดอร์ dist/ ที่พอร์ตจากตัวแปร PORT (ค่าเริ่มต้น 8080)
// GOOGLE_MAPS_API_KEY (ไม่บังคับ): ถ้าตั้งไว้ /api/weather จะใช้ Google Weather API (มีค่าใช้จ่ายตามการเรียก) แทน Open-Meteo
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const PORT = Number(process.env.PORT) || 8080;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.glb': 'model/gltf-binary',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.glb']);

// ---------- /api/weather: สภาพอากาศจริง ณ พิกัด (ใช้ Google Weather API ถ้ามี GOOGLE_MAPS_API_KEY ไม่งั้นใช้ Open-Meteo) ----------
const GKEY = process.env.GOOGLE_MAPS_API_KEY || '';
const KIND_TH = { clear: 'ท้องฟ้าแจ่มใส', partly: 'มีเมฆบางส่วน', cloudy: 'เมฆมาก', fog: 'มีหมอก', drizzle: 'ฝนปรอย', rain: 'ฝนตก', heavy: 'ฝนตกหนัก', storm: 'พายุฝนฟ้าคะนอง' };
function wmoKind(code, p = 0) {
  if (code >= 95) return 'storm'; if (code === 65 || code === 82 || code === 67) return 'heavy';
  if ((code >= 61 && code <= 66) || code === 80 || code === 81) return p >= 4 ? 'heavy' : 'rain';
  if (code >= 51 && code <= 57) return 'drizzle'; if (code === 45 || code === 48) return 'fog';
  if ((code >= 71 && code <= 77) || code === 3) return 'cloudy'; if (code === 1 || code === 2) return 'partly'; return 'clear';
}
function googleKind(t) {
  t = String(t || '').toUpperCase();
  if (t.includes('THUNDER')) return 'storm'; if (t.includes('HEAVY') && (t.includes('RAIN') || t.includes('SHOWER'))) return 'heavy';
  if (t.includes('LIGHT_RAIN') || t.includes('DRIZZLE') || t.includes('CHANCE_OF_SHOWERS')) return 'drizzle';
  if (t.includes('RAIN') || t.includes('SHOWER')) return 'rain'; if (t.includes('FOG') || t.includes('HAZE') || t.includes('MIST')) return 'fog';
  if (t === 'CLOUDY' || t.includes('MOSTLY_CLOUDY')) return 'cloudy'; if (t.includes('PARTLY') || t.includes('MOSTLY_CLEAR')) return 'partly'; return 'clear';
}
const wxCache = new Map();   // Open-Meteo only (CC BY 4.0 data may be cached); Google responses are passed through, not stored
async function weather(lat, lon) {
  if (GKEY) {
    const r = await fetch(`https://weather.googleapis.com/v1/currentConditions:lookup?key=${encodeURIComponent(GKEY)}&location.latitude=${lat}&location.longitude=${lon}&languageCode=th`);
    if (r.ok) {
      const j = await r.json(); const kind = googleKind(j.weatherCondition?.type);
      return { source: 'google', time: j.currentTime, tempC: j.temperature?.degrees, feelsC: j.feelsLikeTemperature?.degrees ?? j.temperature?.degrees, humidity: j.relativeHumidity ?? 0,
        windKmh: j.wind?.speed?.value ?? 0, windDir: j.wind?.direction?.degrees ?? 0, cloud: j.cloudCover ?? 0, precipMm: j.precipitation?.qpf?.quantity ?? 0,
        kind, desc: j.weatherCondition?.description?.text || KIND_TH[kind], isDay: j.isDaytime !== false, lat, lon };
    }
    console.warn('google weather', r.status, '— falling back to Open-Meteo');
  }
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`; const c = wxCache.get(key);
  if (c && Date.now() - c.at < 10 * 60 * 1000) return c.data;
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,is_day&timezone=Asia%2FBangkok`);
  if (!r.ok) throw new Error('open-meteo ' + r.status);
  const j = await r.json(); const cu = j.current; const kind = wmoKind(cu.weather_code, cu.precipitation ?? 0);
  const data = { source: 'open-meteo', time: cu.time, tempC: cu.temperature_2m, feelsC: cu.apparent_temperature ?? cu.temperature_2m, humidity: cu.relative_humidity_2m ?? 0,
    windKmh: cu.wind_speed_10m ?? 0, windDir: cu.wind_direction_10m ?? 0, cloud: cu.cloud_cover ?? 0, precipMm: cu.precipitation ?? 0, kind, desc: KIND_TH[kind], isDay: !!cu.is_day, lat, lon };
  wxCache.set(key, { at: Date.now(), data }); return data;
}

if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.error('ไม่พบ dist/index.html — รัน "npm run build" ก่อน');
  process.exit(1);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (urlPath === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok'); return; }
  if (urlPath === '/api/weather') {
    const q = new URL(req.url, 'http://x').searchParams; const lat = Number(q.get('lat')), lon = Number(q.get('lon'));
    // Thailand only (the game's areas) — keeps the proxy from being used as a general weather API
    if (!(lat > 5 && lat < 21 && lon > 97 && lon < 106)) { res.writeHead(400, { 'Content-Type': 'application/json' }).end('{"error":"out of range"}'); return; }
    weather(+lat.toFixed(4), +lon.toFixed(4)).then(d => res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(d)))
      .catch(e => res.writeHead(502, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: String(e.message || e) })));
    return;
  }
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  const file = path.normalize(path.join(ROOT, urlPath));
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403).end(); return; }

  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found'); return; }
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      // ไฟล์ใน assets/ มี hash ในชื่อ → แคชได้นาน; ข้อมูลแผนที่แคชสั้น ๆ; index.html ไม่แคช
      'Cache-Control': urlPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable'
        : urlPath.startsWith('/data/') || urlPath.startsWith('/models/') ? 'public, max-age=3600' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Vary': 'Accept-Encoding',
    };
    const gzip = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (gzip) headers['Content-Encoding'] = 'gzip'; else headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.destroy());
    (gzip ? stream.pipe(zlib.createGzip({ level: 6 })) : stream).pipe(res);
  });
});

server.listen(PORT, '0.0.0.0', () => console.log(`ปลาทูเดินเที่ยว: http://0.0.0.0:${PORT}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
