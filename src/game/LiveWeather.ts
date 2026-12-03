// สภาพอากาศจริง ณ พิกัดของย่าน
//   1) /api/weather บนเซิร์ฟเวอร์ของเกม (server.mjs): ใช้ Google Weather API ถ้าตั้ง GOOGLE_MAPS_API_KEY ไว้ ไม่งั้นใช้ Open-Meteo
//   2) ถ้าไม่มีเซิร์ฟเวอร์ (เช่น vite preview) เรียก Open-Meteo จากเบราว์เซอร์โดยตรง
// ข้อมูล Open-Meteo: CC BY 4.0 (ต้องแสดงที่มา) · ใช้ฟรีเฉพาะงานไม่แสวงกำไร

export type WxKind = 'clear' | 'partly' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'heavy' | 'storm';
export interface LiveWx {
  source: 'open-meteo' | 'google'; time: string; fetchedAt: number;
  tempC: number; feelsC: number; humidity: number; windKmh: number; windDir: number; cloud: number; precipMm: number;
  kind: WxKind; desc: string; isDay: boolean; lat: number; lon: number;
}

export const KIND_TH: Record<WxKind, string> = {
  clear: 'ท้องฟ้าแจ่มใส', partly: 'มีเมฆบางส่วน', cloudy: 'เมฆมาก', fog: 'มีหมอก', drizzle: 'ฝนปรอย', rain: 'ฝนตก', heavy: 'ฝนตกหนัก', storm: 'พายุฝนฟ้าคะนอง',
};

/** WMO weather code (Open-Meteo) -> kind */
export function wmoKind(code: number, precip = 0): WxKind {
  if (code >= 95) return 'storm';
  if (code === 65 || code === 82 || code === 67) return 'heavy';
  if ((code >= 61 && code <= 66) || code === 80 || code === 81) return precip >= 4 ? 'heavy' : 'rain';
  if (code >= 51 && code <= 57) return 'drizzle';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 71 && code <= 77) return 'cloudy';      // snow does not happen here; treat as overcast
  if (code === 3) return 'cloudy';
  if (code === 1 || code === 2) return 'partly';
  return 'clear';
}
/** Google Weather API weatherCondition.type -> kind */
export function googleKind(type: string): WxKind {
  const t = type.toUpperCase();
  if (t.includes('THUNDER')) return 'storm';
  if (t.includes('HEAVY') && (t.includes('RAIN') || t.includes('SHOWER'))) return 'heavy';
  if (t.includes('LIGHT_RAIN') || t.includes('DRIZZLE') || t.includes('CHANCE_OF_SHOWERS') || t === 'LIGHT_RAIN_SHOWERS') return 'drizzle';
  if (t.includes('RAIN') || t.includes('SHOWER')) return 'rain';
  if (t.includes('FOG') || t.includes('HAZE') || t.includes('MIST')) return 'fog';
  if (t === 'CLOUDY' || t.includes('MOSTLY_CLOUDY')) return 'cloudy';
  if (t.includes('PARTLY') || t.includes('MOSTLY_CLEAR')) return 'partly';
  return 'clear';
}

export function parseOpenMeteo(j: any, lat: number, lon: number): LiveWx {
  const c = j.current;
  const kind = wmoKind(c.weather_code, c.precipitation ?? 0);
  return { source: 'open-meteo', time: c.time, fetchedAt: Date.now(), tempC: c.temperature_2m, feelsC: c.apparent_temperature ?? c.temperature_2m, humidity: c.relative_humidity_2m ?? 0,
    windKmh: c.wind_speed_10m ?? 0, windDir: c.wind_direction_10m ?? 0, cloud: c.cloud_cover ?? 0, precipMm: c.precipitation ?? 0, kind, desc: KIND_TH[kind], isDay: !!c.is_day, lat, lon };
}
export function parseGoogle(j: any, lat: number, lon: number): LiveWx {
  const kind = googleKind(j.weatherCondition?.type ?? 'CLEAR');
  return { source: 'google', time: j.currentTime, fetchedAt: Date.now(), tempC: j.temperature?.degrees, feelsC: j.feelsLikeTemperature?.degrees ?? j.temperature?.degrees,
    humidity: j.relativeHumidity ?? 0, windKmh: j.wind?.speed?.value ?? 0, windDir: j.wind?.direction?.degrees ?? 0, cloud: j.cloudCover ?? 0,
    precipMm: j.precipitation?.qpf?.quantity ?? 0, kind, desc: j.weatherCondition?.description?.text || KIND_TH[kind], isDay: j.isDaytime !== false, lat, lon };
}

export const OPEN_METEO = (lat: number, lon: number) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,is_day&timezone=Asia%2FBangkok`;

export class LiveWeather {
  data: LiveWx | null = null; error = ''; private timer = 0;
  onUpdate: (w: LiveWx) => void = () => {};
  constructor(public lat: number, public lon: number, public everyMs = 10 * 60 * 1000) {}
  async refresh(): Promise<LiveWx | null> {
    try {
      let w: LiveWx | null = null;
      // own server first (can use Google Weather with a server-side key; the key never reaches the browser)
      try {
        const r = await fetch(`api/weather?lat=${this.lat.toFixed(4)}&lon=${this.lon.toFixed(4)}`, { cache: 'no-store' });
        if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) { const j = await r.json(); if (j && j.tempC !== undefined) w = { ...j, fetchedAt: Date.now() }; }
        else if (r.status === 502 && (r.headers.get('content-type') ?? '').includes('json')) { const j = await r.json().catch(() => ({})); if (/429/.test(j.error ?? '')) throw new Error('บริการข้อมูลสภาพอากาศจำกัดจำนวนครั้งต่อวันแล้ว (HTTP 429)'); }
      } catch (e) { if (/429/.test(String(e))) throw e; /* no server route */ }
      if (!w) {
        const r = await fetch(OPEN_METEO(this.lat, this.lon));
        if (r.status === 429) throw new Error('บริการข้อมูลสภาพอากาศจำกัดจำนวนครั้งต่อวันของเครือข่ายนี้แล้ว (HTTP 429)');
        if (!r.ok) throw new Error('HTTP ' + r.status);
        w = parseOpenMeteo(await r.json(), this.lat, this.lon);
      }
      this.data = w; this.error = ''; this.onUpdate(w); return w;
    } catch (e) {
      this.error = String((e as Error).message ?? e);
      // try again sooner than the normal 10-minute cycle (network blip / temporary limit)
      clearTimeout(this.retry); this.retry = window.setTimeout(() => void this.refresh(), 90 * 1000);
      return null;
    }
  }
  private retry = 0;
  start() { void this.refresh(); clearInterval(this.timer); this.timer = window.setInterval(() => void this.refresh(), this.everyMs); }
  stop() { clearInterval(this.timer); }
}

/** minutes after local midnight in Thailand (UTC+7, no daylight saving) */
export function bangkokMinutes(now = Date.now()) { return (((now / 60000 + 420) % 1440) + 1440) % 1440; }

/** sun elevation/azimuth (radians) for a UTC time and position — NOAA approximation (±~0.5°) */
export function solarPosition(now: number, lat: number, lon: number) {
  const d = new Date(now); const jd = now / 86400000 + 2440587.5; const T = (jd - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T); const Mr = M * Math.PI / 180;
  const C = Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) + Math.sin(3 * Mr) * 0.000289;
  const lam = (L0 + C - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * T) * Math.PI / 180)) * Math.PI / 180;
  const eps = (23.439291 - 0.0130042 * T) * Math.PI / 180;
  const decl = Math.asin(Math.sin(eps) * Math.sin(lam));
  const y = Math.tan(eps / 2) ** 2, L0r = L0 * Math.PI / 180, e = 0.016708634 - T * 0.000042037;
  const eqt = 4 * (180 / Math.PI) * (y * Math.sin(2 * L0r) - 2 * e * Math.sin(Mr) + 4 * e * y * Math.sin(Mr) * Math.cos(2 * L0r) - 0.5 * y * y * Math.sin(4 * L0r) - 1.25 * e * e * Math.sin(2 * Mr));
  const utcMin = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
  const tst = (utcMin + eqt + 4 * lon) % 1440; const ha = (tst / 4 - 180) * Math.PI / 180;
  const la = lat * Math.PI / 180;
  const el = Math.asin(Math.sin(la) * Math.sin(decl) + Math.cos(la) * Math.cos(decl) * Math.cos(ha));
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(la) - Math.tan(decl) * Math.cos(la)) + Math.PI;   // from north, clockwise
  return { el, az };
}
