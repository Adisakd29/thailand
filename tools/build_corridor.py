#!/usr/bin/env python3
"""Corridor scene for the train ride between two modelled BTS stations, built only from OpenStreetMap data (ODbL).

python3 tools/build_corridor.py  ->  public/data/corridor/e19_e15.json

Input: tools/corridor/c*.osm — OSM API 0.6 map tiles along Sukhumvit Road (100.584–100.610 E, 13.596–13.653 N).
Contents (all positions in metres, x east / z south, from ORIGIN on the WGS84 ellipsoid — same projection as the areas):
  tracks    the two BTS tracks between Pak Nam (E19) and Samrong (E15): shortest path on the OSM railway=subway graph
            between the OSM stop positions (railway=stop) of the two stations, one path per track/direction
  stations  every OSM stop position on the path (E19, E18, E17, E16, E15) with its distance along the track
  buildings OSM building footprints within RADIUS of the track; height from OSM height / building:levels,
            otherwise an estimate by building type (flagged est=1 — the OSM data has no height there)
  roads     OSM highway centre lines (width by class), water areas and canals, parks — within RADIUS
No place is invented: anything not in OSM is not drawn (the platforms and viaduct are generic shapes along the real track).
"""
import xml.etree.ElementTree as ET, glob, json, math, heapq, os, collections
from shapely.geometry import LineString, Polygon, Point
from shapely.ops import unary_union

RADIUS = 260.0
LAT0, LON0 = 13.6243, 100.5955
_phi = math.radians(LAT0)
MLAT = 111132.954 - 559.822 * math.cos(2 * _phi) + 1.175 * math.cos(4 * _phi)
MLON = 111412.84 * math.cos(_phi) - 93.5 * math.cos(3 * _phi) + 0.118 * math.cos(5 * _phi)
xy = lambda lat, lon: ((lon - LON0) * MLON, -(lat - LAT0) * MLAT)

N, W = {}, {}
for f in sorted(glob.glob('tools/corridor/c*.osm')):
    r = ET.parse(f).getroot()
    for n in r.findall('node'):
        N[n.get('id')] = (float(n.get('lat')), float(n.get('lon')), {t.get('k'): t.get('v') for t in n.findall('tag')})
    for w in r.findall('way'):
        W[w.get('id')] = ({t.get('k'): t.get('v') for t in w.findall('tag')}, [x.get('ref') for x in w.findall('nd')])
P = {i: xy(la, lo) for i, (la, lo, _) in N.items()}
print('nodes', len(N), 'ways', len(W))

# ---------- rail graph ----------
G = collections.defaultdict(list)
for wid, (t, refs) in W.items():
    if t.get('railway') != 'subway': continue
    refs = [r for r in refs if r in P]
    for a, b in zip(refs, refs[1:]):
        d = math.dist(P[a], P[b]); G[a].append((b, d)); G[b].append((a, d))

def dijkstra(src, dst):
    dist = {src: 0.0}; prev = {}; pq = [(0.0, src)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == dst: break
        if d > dist[u]: continue
        for v, w in G[u]:
            if d + w < dist.get(v, 1e18): dist[v] = d + w; prev[v] = u; heapq.heappush(pq, (d + w, v))
    if dst not in dist: return None, None
    path = [dst]
    while path[-1] != src: path.append(prev[path[-1]])
    return path[::-1], dist[dst]

stops = collections.defaultdict(list)   # ref -> stop nodes on the rail graph
names = {}
for i, (la, lo, t) in N.items():
    if t.get('railway') == 'stop' and t.get('ref', '').startswith('E') and i in G:
        stops[t['ref']].append(i); names[t['ref']] = (t.get('name'), t.get('name:en'))
print({k: len(v) for k, v in sorted(stops.items())})
cands = []
for a in stops['E19']:
    for b in stops['E15']:
        p, d = dijkstra(a, b)
        if p: cands.append((d, a, b, p))
cands.sort()
assert cands, 'no rail path E19 -> E15'
first = cands[0]
# second track: the path between the other two stop positions (each station has one stop per track)
second = next((c for c in cands if c[1] != first[1] and c[2] != first[2]), None)
tracks = []
for c in [first] + ([second] if second else []):
    d, a, b, path = c
    pts = [P[n] for n in path]
    cum = [0.0]
    for k in range(1, len(pts)): cum.append(cum[-1] + math.dist(pts[k - 1], pts[k]))
    st = []
    for n_, s_ in zip(path, cum):
        t = N[n_][2]
        if t.get('railway') == 'stop' and t.get('ref', '').startswith('E'):
            st.append(dict(ref=t['ref'], name=t.get('name'), en=t.get('name:en'), s=round(s_, 1), osm='node/' + n_))
    tracks.append(dict(pts=[[round(x, 2), round(z, 2)] for x, z in pts], len=round(cum[-1], 1), stops=st, osm_from='node/' + a, osm_to='node/' + b))
    print('track', round(cum[-1]), 'm', [(s['ref'], s['s']) for s in st])
line = unary_union([LineString(t['pts']) for t in tracks])
zone = line.buffer(RADIUS)
# geodesic check: sum of straight segments between station stops vs WGS84 distance of the stop nodes
def geodesic(la1, lo1, la2, lo2):
    # Vincenty is overkill for < 10 km at this latitude: local ellipsoid metres per degree (error < 0.01 %)
    p = math.radians((la1 + la2) / 2)
    ml = 111132.954 - 559.822 * math.cos(2 * p) + 1.175 * math.cos(4 * p); mo = 111412.84 * math.cos(p) - 93.5 * math.cos(3 * p)
    return math.hypot((la2 - la1) * ml, (lo2 - lo1) * mo)
a_, b_ = N[first[1]], N[first[2]]
straight = geodesic(a_[0], a_[1], b_[0], b_[1])
print('straight-line E19-E15', round(straight), 'm')

# ---------- buildings ----------
EST = {'house': 6.5, 'detached': 6.5, 'residential': 7.0, 'terrace': 9.0, 'commercial': 10.0, 'retail': 8.0, 'apartments': 18.0,
       'industrial': 8.5, 'warehouse': 8.5, 'school': 10.0, 'hospital': 15.0, 'temple': 9.0, 'roof': 4.5, 'shed': 3.5, 'garage': 3.0,
       'office': 16.0, 'hotel': 20.0, 'train_station': 14.0, 'service': 3.5, 'hut': 3.0, 'kiosk': 3.0}
buildings = []
nb_est = 0
for wid, (t, refs) in W.items():
    if 'building' not in t or len(refs) < 4 or refs[0] != refs[-1]: continue
    if t.get('building') == 'train_station' or t.get('railway') == 'station': continue   # the viaduct stations are drawn generically
    if not all(r in P for r in refs): continue
    poly = Polygon([P[r] for r in refs])
    if not poly.is_valid or poly.area < 6: continue
    if not zone.intersects(poly): continue
    poly = poly.simplify(0.4)
    h = None; est = 0
    try:
        if 'height' in t: h = float(t['height'].replace('m', '').strip())
        elif 'building:levels' in t: h = float(t['building:levels']) * 3.2 + 0.8
    except ValueError: h = None
    if h is None:
        h = EST.get(t.get('building'), 7.0); est = 1; nb_est += 1
        if poly.area > 2500: h = max(h, 9.0)
    if poly.geom_type != 'Polygon': continue
    ring = [[round(x, 1), round(z, 1)] for x, z in list(poly.exterior.coords)[:-1]]
    if len(ring) < 3: continue
    buildings.append([ring, round(min(h, 120), 1), est, int(wid)])
print('buildings', len(buildings), 'with estimated height', nb_est)

# ---------- roads / water / parks ----------
RW = {'motorway': 22, 'trunk': 20, 'primary': 14, 'secondary': 11, 'tertiary': 9, 'unclassified': 6, 'residential': 5.5, 'service': 4,
      'living_street': 4.5, 'primary_link': 7, 'secondary_link': 6, 'trunk_link': 7, 'motorway_link': 7}
roads, water, waterways, parks = [], [], [], []
for wid, (t, refs) in W.items():
    refs = [r for r in refs if r in P]
    if len(refs) < 2: continue
    pts = [P[r] for r in refs]
    g = LineString(pts)
    if not zone.intersects(g): continue
    hw = t.get('highway')
    if hw in RW:
        c = g.intersection(zone.buffer(40))
        for l in getattr(c, 'geoms', [c]):
            if isinstance(l, LineString) and l.length > 2:
                lw = RW[hw]
                try: lw = max(lw, float(t.get('lanes', 0)) * 3.3)
                except ValueError: pass
                roads.append([[[round(x, 1), round(z, 1)] for x, z in l.simplify(0.5).coords], lw, 1 if (t.get('bridge') or t.get('layer', '0') not in ('0', '')) else 0])
    elif t.get('waterway') in ('canal', 'river', 'stream', 'ditch', 'drain'):
        c = g.intersection(zone.buffer(40))
        for l in getattr(c, 'geoms', [c]):
            if isinstance(l, LineString) and l.length > 2:
                waterways.append([[[round(x, 1), round(z, 1)] for x, z in l.simplify(0.5).coords], {'river': 30, 'canal': 9, 'stream': 4}.get(t['waterway'], 3)])
    elif refs[0] == refs[-1] and len(refs) > 3 and (t.get('natural') == 'water' or t.get('landuse') in ('reservoir', 'basin') or t.get('leisure') in ('park', 'garden') or t.get('landuse') in ('grass', 'recreation_ground', 'cemetery')):
        try: poly = Polygon(pts).buffer(0).intersection(zone.buffer(40))
        except Exception: continue
        for p in getattr(poly, 'geoms', [poly]):
            if isinstance(p, Polygon) and p.area > 30:
                ring = [[round(x, 1), round(z, 1)] for x, z in list(p.simplify(0.8).exterior.coords)[:-1]]
                (water if t.get('natural') == 'water' or t.get('landuse') in ('reservoir', 'basin') else parks).append(ring)
print('roads', len(roads), 'waterways', len(waterways), 'water', len(water), 'parks', len(parks))

out = dict(id='e19_e15', name='BTS สายสุขุมวิท ปากน้ำ (E19) – สำโรง (E15)', origin=dict(lat=LAT0, lon=LON0), metresPerDeg=dict(lat=MLAT, lon=MLON),
           radius=RADIUS, tracks=tracks, straightLineE19E15=round(straight, 1),
           areas=dict(E19='paknam', E15='samrong'),
           buildings=buildings, roads=roads, waterways=waterways, water=water, parks=parks,
           stats=dict(buildings=len(buildings), estimatedHeights=nb_est, roads=len(roads)),
           notes=['อาคาร ถนน คลอง สวน และตำแหน่งสถานีจาก OpenStreetMap (ODbL)',
                  'ความสูงอาคารจาก OSM (height / building:levels) — ถ้า OSM ไม่มี ใช้ค่าประมาณตามประเภทอาคาร (est=1)',
                  'ทางวิ่งยกระดับ ตอม่อ ชานชาลา และขบวนรถเป็นรูปทรงทั่วไปตามแนวรางจริง ไม่ได้อ้างว่าตรงกับแบบจริง'],
           attribution='© OpenStreetMap contributors · ODbL 1.0')
os.makedirs('public/data/corridor', exist_ok=True)
fn = 'public/data/corridor/e19_e15.json'
json.dump(out, open(fn, 'w'), ensure_ascii=False, separators=(',', ':'))
print('wrote', fn, os.path.getsize(fn) // 1024, 'KB')
