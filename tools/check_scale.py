"""check_scale.py — ตรวจว่าระยะในเกม (เมตร) ตรงกับระยะบนโลกจริงหรือไม่

    python3 tools/check_scale.py

สำหรับแต่ละย่าน: สุ่มคู่จุด OSM (node) แล้วเทียบ
  - ระยะในเกม  = ระยะตรงระหว่างพิกัดเมตรที่ build_region.py ใช้ (region.json: origin + metresPerDeg)
  - ระยะจริง   = ระยะ geodesic บนทรงรี WGS84 (สูตร Vincenty) — แบบเดียวกับที่ Google Maps / OSM ใช้วัดระยะ
"""
import json, math, os, random, xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
A, F = 6378137.0, 1 / 298.257223563
B = A * (1 - F)


def vincenty(lat1, lon1, lat2, lon2):
    L = math.radians(lon2 - lon1)
    U1, U2 = math.atan((1 - F) * math.tan(math.radians(lat1))), math.atan((1 - F) * math.tan(math.radians(lat2)))
    sU1, cU1, sU2, cU2 = math.sin(U1), math.cos(U1), math.sin(U2), math.cos(U2)
    lam = L
    for _ in range(200):
        sl, cl = math.sin(lam), math.cos(lam)
        ss = math.hypot(cU2 * sl, cU1 * sU2 - sU1 * cU2 * cl)
        if ss == 0: return 0.0
        cs = sU1 * sU2 + cU1 * cU2 * cl
        sig = math.atan2(ss, cs)
        sa = cU1 * cU2 * sl / ss
        c2a = 1 - sa * sa
        c2sm = cs - 2 * sU1 * sU2 / c2a if c2a else 0
        C = F / 16 * c2a * (4 + F * (4 - 3 * c2a))
        lp = lam
        lam = L + (1 - C) * F * sa * (sig + C * ss * (c2sm + C * cs * (-1 + 2 * c2sm * c2sm)))
        if abs(lam - lp) < 1e-12: break
    u2 = c2a * (A * A - B * B) / (B * B)
    Ak = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)))
    Bk = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)))
    ds = Bk * ss * (c2sm + Bk / 4 * (cs * (-1 + 2 * c2sm * c2sm) - Bk / 6 * c2sm * (-3 + 4 * ss * ss) * (-3 + 4 * c2sm * c2sm)))
    return B * Ak * (sig - ds)


def check(area, osm):
    reg = json.load(open(os.path.join(ROOT, 'public', 'data', 'regions', area, 'region.json')))
    la0, lo0 = reg['origin']['lat'], reg['origin']['lon']; ml, mo = reg['metresPerDeg']['lat'], reg['metresPerDeg']['lon']
    W, S, E, N = reg['bbox']
    pts = [(float(n.get('lat')), float(n.get('lon'))) for n in ET.parse(os.path.join(ROOT, osm)).getroot().iter('node')]
    pts = [p for p in pts if S <= p[0] <= N and W <= p[1] <= E]      # only points inside the area's map
    R = random.Random(1); worst = 0; rows = []
    for _ in range(400):
        (a, b), (c, d) = R.sample(pts, 2)
        real = vincenty(a, b, c, d)
        if real < 200: continue
        game = math.hypot((d - b) * mo, (c - a) * ml)
        err = (game - real) / real
        worst = max(worst, abs(err)); rows.append((real, game, err))
    far = max(rows, key=lambda r: r[0])
    return dict(area=area, pairs=len(rows), worstErrPct=round(worst * 100, 4), longestPair=dict(realM=round(far[0], 2), gameM=round(far[1], 2), errCm=round((far[1] - far[0]) * 100, 1)))


if __name__ == '__main__':
    out = [check('paknam', 'tools/area.osm'), check('bangpu', 'tools/area_bangpu.osm')]
    print(json.dumps(out, ensure_ascii=False, indent=1))
    json.dump(out, open(os.path.join(ROOT, 'docs', 'scale_check.json'), 'w'), ensure_ascii=False, indent=1)
