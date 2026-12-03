"""
build_region.py — แปลงข้อมูล OpenStreetMap (ODbL) ของย่านปากน้ำเป็นข้อมูลฉากแบบแบ่งพื้นที่ย่อย (chunk)

ผลลัพธ์:
  public/data/country.json                  ดัชนีระดับประเทศ (ขอบเขตประเทศ + รายชื่อย่าน)
  public/data/regions/paknam/region.json    manifest ของย่าน: grid, จุดหมาย, coarse graph, landmark LOD
  public/data/regions/paknam/chunks/*.json  เรขาคณิตฉาก + navmesh ของแต่ละพื้นที่ย่อย

ใช้:  python3 tools/build_region.py [area] [file.osm]
      area = paknam (ค่าเริ่มต้น) | bangpu   — ดู AREAS ด้านล่าง
"""
import json, math, random, sys, os, heapq, collections
import xml.etree.ElementTree as ET
import numpy as np
import shapely
import shapely.ops, shapely.affinity
import time
_T0=time.time()
def log(*a): print('[%.1fs]'%(time.time()-_T0), *a, flush=True)
from shapely.geometry import (Point, LineString, Polygon, MultiPolygon, box, GeometryCollection,
                              MultiLineString)
from shapely.ops import unary_union, split
from shapely.strtree import STRtree
import triangle as tr

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'data')
# ---------- areas (ย่าน) — แต่ละย่านเป็นชุดข้อมูลแยกกัน เดินทางข้ามย่านผ่านหน้าแผนที่ประเทศในเกม ----------
AREAS = {
    'paknam': dict(name='ย่านปากน้ำ', osm='tools/area.osm', bbox=(100.585, 13.590, 100.605, 13.612), lat0=13.6005, lon0=100.5975,
                   gx=12, gz=8, x0=-1440.0, z0=-480.0, seed=20261128, store='7117566089', restaurant='11015366258',
                   bus_rels=('16701515', '16701516')),
    # บางปู: รอบวิทยาลัยเทคนิคสมุทรปราการ (OSM way 1533023949) และถนนสุขุมวิทช่วงบางปูใหม่
    'bangpu': dict(name='ย่านบางปู', osm='tools/area_bangpu.osm', bbox=(100.604, 13.527, 100.634, 13.549), lat0=13.5382, lon0=100.6188,
                   gx=12, gz=9, x0=-640.0, z0=-1040.0, seed=20261130, store=None, restaurant=None,
                   bus_rels=('14166532', '14166533'), college='1533023949'),
    # สำโรง: รอบสถานี BTS สำโรง (OSM way 950296534) — OSM มีรูปทรงอาคารจริงหนาแน่น (~7,500 หลัง)
    'samrong': dict(name='ย่านสำโรง', osm='tools/area_samrong.osm', bbox=(100.584, 13.637, 100.607, 13.656), lat0=13.6465, lon0=100.5955,
                    gx=12, gz=8, x0=-900.0, z0=-700.0, seed=20261201,
                    store=['5174391621', '5549382236', '6574971750', '6574985139', '6574988076', '6574989285', '10316351146', '9753483813'],
                    restaurant=['5588024122', '5588022224', '8447882117'], bus_rels=('2465747', '13517979'),
                    market_area='1285921512', arrival='bts', station_walkin='950296534', station_name='สถานี BTS สำโรง'),
    # พระประแดง: ตัวเมืองเก่าริมแม่น้ำเจ้าพระยา (ตลาดสดเทศบาล ศาลเจ้าพ่อหลักเมือง ป้อมแผลงไฟฟ้า วัดทรงธรรมวรวิหาร ท่าเรือข้ามฟาก)
    # OSM มีรูปทรงอาคารจริง ~1,000 หลังในย่านนี้ — ร้านที่เดินเข้าได้ใช้ขอบเขตอาคารจริงจาก OSM (walkin_*)
    'phrapradaeng': dict(name='ย่านพระประแดง', osm='tools/area_phrapradaeng.osm', bbox=(100.523, 13.649, 100.545, 13.669), lat0=13.659, lon0=100.534,
                         gx=12, gz=10, x0=-960.0, z0=-800.0, seed=20261202, store=None,
                         # OSM has no convenience store in the old town; the restaurants mapped east of คลองลัดโพธิ์ are not reachable on
                         # foot from the town in this build (see report), so the walk-in restaurant is the noodle shop in the town centre
                         restaurant=['13179815878', '7966741105'],
                         bus_rels=('15431613', '15431614'), market_node='12548689611', shrine_way='1435605959', arrival_near='12548689611',
                         ferry_label=('ข้ามแม่น้ำเจ้าพระยา', 'กลับฝั่งตัวเมืองพระประแดง'),
                         pois=[('way/312888447', 'fort_plf', 'landmark', 'ป้อมแผลงไฟฟ้า (ขอบเขตจาก OSM historic=archaeological_site) · ภายนอกเท่านั้น'),
                               ('way/378173859', 'wat_st', 'landmark', 'วัด (ขอบเขตจาก OSM) · ภายนอกเท่านั้น'),
                               ('node/3188096138', 'municipal', 'poi', 'สำนักงานเทศบาล (ตำแหน่งจาก OSM) · ภายนอกเท่านั้น'),
                               ('way/1355904298', 'police', 'poi', 'สถานีตำรวจ (ขอบเขตจาก OSM) · ภายนอกเท่านั้น'),
                               ('node/1199631258', 'library', 'poi', 'ห้องสมุดเทศบาล (ตำแหน่งจาก OSM) · ภายนอกเท่านั้น')]),
}
_args = list(sys.argv[1:])
AREA = _args.pop(0) if _args and not _args[0].endswith('.osm') else 'paknam'
CFG = AREAS[AREA]
# store/restaurant: one OSM POI node or a list of candidates (the first one that gets a walk-in shophouse is used)
for _k in ('store', 'restaurant'):
    if CFG.get(_k) and not isinstance(CFG[_k], (list, tuple)): CFG[_k] = [CFG[_k]]
    CFG[_k] = list(CFG.get(_k) or [])
REGION_ID = AREA
RNG = random.Random(CFG['seed'])

# ---------- projection: local metres, x = east, z = south (three.js: -z = north) ----------
LAT0, LON0 = CFG['lat0'], CFG['lon0']
# metres per degree on the WGS84 ellipsoid at LAT0 (same ground distances as Google Maps / OSM measure tools)
_phi = math.radians(LAT0)
MLAT = 111132.954 - 559.822 * math.cos(2 * _phi) + 1.175 * math.cos(4 * _phi)
MLON = 111412.84 * math.cos(_phi) - 93.5 * math.cos(3 * _phi) + 0.118 * math.cos(5 * _phi)
def proj(lat, lon):
    return ((lon - LON0) * MLON, -(lat - LAT0) * MLAT)
def unproj(x, z):
    return (LAT0 - z / MLAT, LON0 + x / MLON)

CHUNK = 160.0
GX, GZ = CFG['gx'], CFG['gz']
X0, Z0 = CFG['x0'], CFG['z0']
WORLD = box(X0, Z0, X0 + GX * CHUNK, Z0 + GZ * CHUNK)
AGENT_R = 0.35

# ---------- parse OSM ----------
src = _args[0] if _args else os.path.join(ROOT, CFG['osm'])
root = ET.parse(src).getroot()
nodes, ntags = {}, {}
for n in root.iter('node'):
    nodes[n.get('id')] = proj(float(n.get('lat')), float(n.get('lon')))
    t = {x.get('k'): x.get('v') for x in n.findall('tag')}
    if t: ntags[n.get('id')] = t
ways = {}
for w in root.iter('way'):
    refs = [nd.get('ref') for nd in w.findall('nd') if nd.get('ref') in nodes]
    ways[w.get('id')] = dict(refs=refs, pts=[nodes[r] for r in refs],
                             tags={x.get('k'): x.get('v') for x in w.findall('tag')})
rels = []
for r in root.iter('relation'):
    rels.append(dict(id=r.get('id'), tags={x.get('k'): x.get('v') for x in r.findall('tag')},
                     members=[(m.get('type'), m.get('ref'), m.get('role')) for m in r.findall('member')]))

NEAR = WORLD.buffer(60)
def in_world(pts):
    return any(NEAR.contains(Point(p)) for p in pts)

def ring_poly(pts):
    if len(pts) < 4: return None
    p = Polygon(pts)
    if not p.is_valid: p = p.buffer(0)
    return p if not p.is_empty else None

# ---------- roads ----------
ROAD = {  # lane width, default lanes (two-way), sidewalk width, major (not walkable carriageway)
    'trunk': (3.3, 4, 3.0, True), 'primary': (3.3, 4, 3.0, True),
    'secondary': (3.2, 2, 2.6, True), 'tertiary': (3.0, 2, 2.2, True),
    'trunk_link': (3.3, 1, 0.0, True), 'secondary_link': (3.2, 1, 0.0, True), 'primary_link': (3.2, 1, 0.0, True),
    'residential': (2.8, 2, 1.4, False), 'unclassified': (2.8, 2, 1.4, False), 'living_street': (2.6, 2, 0.0, False),
    'service': (3.4, 1, 0.0, False),
}
PATHS = {'footway', 'path', 'pedestrian', 'steps', 'cycleway'}
roads, paths, elevated = [], [], []
for wid, w in ways.items():
    t = w['tags']; hw = t.get('highway')
    if not hw or len(w['pts']) < 2 or not in_world(w['pts']): continue
    line = LineString(w['pts'])
    is_bridge = t.get('bridge') in ('yes', 'viaduct') or int(t.get('layer', '0') or 0) >= 1
    if hw in PATHS:
        if is_bridge or hw == 'steps':
            elevated.append(dict(id=wid, line=line, kind=hw, low=(hw != 'steps' and int(t.get('layer', '1') or 1) <= 1) or (hw == 'steps' and 'layer' not in t and 'bridge' not in t)))
        else:
            paths.append(dict(id=wid, line=line))
        continue
    if hw not in ROAD: continue
    lw, ln, sw, major = ROAD[hw]
    oneway = t.get('oneway') in ('yes', 'true', '1', '-1') or t.get('junction') == 'roundabout'
    if t.get('oneway') == '-1':   # traffic runs against the drawing direction of the way
        line = LineString(w['pts'][::-1]); w = dict(w, refs=w['refs'][::-1], pts=w['pts'][::-1])
    try: lanes = int(t.get('lanes', '0'))
    except ValueError: lanes = 0
    if not lanes: lanes = max(1, ln // 2) if oneway and ln > 1 else ln
    if hw == 'service': lanes = 1
    width = lanes * lw
    roads.append(dict(id=wid, line=line, hw=hw, name=t.get('name', ''), name_en=t.get('name:en', ''),
                      oneway=oneway, lanes=lanes, hwidth=width / 2, sidewalk=sw, major=major, refs=w['refs'],
                      bridge=is_bridge))

def buf_lines(items, fn, cap=1):
    gs = [it['line'].buffer(fn(it), cap_style=cap, join_style=1) for it in items if fn(it) > 0]
    return unary_union(gs) if gs else Polygon()

# low footbridges / boardwalks (layer<=1) that do not cross any road are walked at ground level (mangrove walks, pier bridges)
_carr_all = unary_union([r['line'].buffer(r['hwidth']) for r in roads if not r['bridge']] or [Polygon()])
for e_ in list(elevated):
    if e_.get('low') and e_['line'].intersection(_carr_all).length < 6.0 and not any(e_['line'].distance(Point(nodes[n_])) < 70 for n_, t_ in ntags.items() if n_ in nodes and (t_.get('railway') == 'station' or t_.get('public_transport') == 'station')):
        paths.append(dict(id=e_['id'], line=e_['line'], boardwalk=True)); elevated.remove(e_)
major = [r for r in roads if r['major']]
minor = [r for r in roads if not r['major']]
major_carriage = buf_lines(major, lambda r: r['hwidth'])
minor_carriage = buf_lines(minor, lambda r: r['hwidth'])
# fill narrow medians between dual carriageways (closing)
major_closed = major_carriage.buffer(4.5, join_style=1).buffer(-4.5, join_style=1).union(major_carriage)
medians = major_closed.difference(major_carriage).buffer(-0.05)
medians = unary_union([g for g in getattr(medians, 'geoms', [medians]) if g.area > 8]) if not medians.is_empty else medians
# flyovers (long major-road bridges, e.g. Sukhumvit over the Samrong junction): OSM draws the deck and the ground-level link
# roads under it at the same place in 2D, so the link carriageways would swallow the sidewalks — the links get their own
# sidewalk (the deck keeps its sidewalk where it crosses the canal)
_fly = [r for r in roads if r['major'] and r['bridge'] and r['line'].length > 150]
if _fly:
    _flyb = unary_union([r['line'].buffer(r['hwidth'] + 14) for r in _fly])
    for r in roads:
        if r['hw'].endswith('_link') and not r['bridge'] and r['line'].intersection(_flyb).length > 0.5 * r['line'].length:
            r['sidewalk'] = 2.4
    print('flyovers', [r['id'] for r in _fly])
sidewalk_outer = buf_lines([r for r in roads if r['sidewalk'] > 0], lambda r: r['hwidth'] + r['sidewalk'])
sidewalks = sidewalk_outer.difference(major_closed).difference(minor_carriage)
minor_walk = minor_carriage.difference(major_closed)
# close small mapping gaps between boardwalk ends and other footpaths (< 9 m, logged as generated)
_ends = [(p_, q_) for p_ in paths for q_ in (p_['line'].coords[0], p_['line'].coords[-1])]
for p_, q_ in _ends:
    if not p_.get('boardwalk'): continue
    best_ = None
    for o_ in paths:
        if o_ is p_: continue
        d_ = o_['line'].distance(Point(q_))
        if d_ < 0.5: best_ = None; break
        if d_ < 9 and (best_ is None or d_ < best_[0]): best_ = (d_, o_)
    if best_:
        r_ = shapely.ops.nearest_points(best_[1]['line'], Point(q_))[0]
        paths.append(dict(id='gap', line=LineString([q_, (r_.x, r_.y)]), boardwalk=True)); print('path gap closed %.1f m at' % best_[0], [round(v) for v in q_])
paths_poly = buf_lines(paths, lambda p: 1.1).difference(major_closed)

# ---------- water ----------
water_parts = []
for r in rels:
    if r['tags'].get('natural') == 'water' or r['tags'].get('waterway') == 'riverbank':
        lines = [LineString(ways[ref]['pts']) for typ, ref, role in r['members']
                 if typ == 'way' and role == 'outer' and ref in ways and len(ways[ref]['pts']) > 1]
        islets = [ring_poly(ways[ref]['pts']) for typ, ref, role in r['members']
                  if typ == 'way' and role == 'inner' and ref in ways]
        if not lines: continue
        frame = WORLD.buffer(200)
        pieces = split(frame, unary_union(lines))
        probe = Point(*proj(13.6000, 100.5925))   # จุดกลางแม่น้ำเจ้าพระยา
        river = unary_union([g for g in pieces.geoms if g.contains(probe)])
        for isl in islets:
            if isl is not None: river = river.difference(isl)
        water_parts.append(river)
for wid, w in ways.items():
    t = w['tags']
    if not in_world(w['pts']): continue
    if t.get('natural') == 'water' and w['refs'][0] == w['refs'][-1]:
        p = ring_poly(w['pts'])
        if p: water_parts.append(p)
    elif t.get('waterway') in ('canal', 'river', 'ditch', 'drain', 'stream'):
        wd = {'canal': 5, 'river': 8, 'ditch': 1.5, 'drain': 1.5, 'stream': 3}[t['waterway']]
        water_parts.append(LineString(w['pts']).buffer(wd / 2, cap_style=2))
water = unary_union(water_parts).intersection(WORLD.buffer(5)) if water_parts else Polygon()
# bridges: road over water stays (carriageway cuts water for walkability check later)

# ---------- areas ----------
parks, compounds, parking = [], [], []
for wid, w in ways.items():
    t = w['tags']
    if len(w['pts']) < 4 or w['refs'][0] != w['refs'][-1] or not in_world(w['pts']): continue
    p = ring_poly(w['pts'])
    if p is None: continue
    if t.get('leisure') in ('park', 'garden', 'playground') or t.get('landuse') in ('grass', 'recreation_ground'):
        parks.append(dict(id=wid, poly=p, name=t.get('name', '')))
    elif t.get('amenity') in ('parking',):
        parking.append(p)
    elif (t.get('amenity') in ('school', 'college', 'university', 'place_of_worship', 'townhall', 'hospital',
                               'police', 'fire_station', 'kindergarten') or t.get('landuse') in
          ('governmental', 'military', 'religious', 'commercial')) and 'building' not in t:
        compounds.append(dict(id=wid, poly=p, kind=t.get('amenity') or t.get('landuse'), name=t.get('name', '')))
parks_poly = unary_union([p['poly'] for p in parks]) if parks else Polygon()
parking_poly = unary_union(parking) if parking else Polygon()
compound_poly = unary_union([c['poly'] for c in compounds]) if compounds else Polygon()

# ---------- buildings (OSM footprints) ----------
buildings = []
entr_nodes = [(nid, nodes[nid]) for nid, t in ntags.items() if 'entrance' in t]
station_poly = None
for wid, w in ways.items():
    t = w['tags']
    if 'building' not in t or w['refs'][0] != w['refs'][-1] or not in_world(w['pts']): continue
    p = ring_poly(w['pts'])
    if p is None or p.area < 6: continue
    try: lv = float(t.get('building:levels', '0'))
    except ValueError: lv = 0
    kind = 'osm'
    name = t.get('name', '')
    if t.get('building') == 'train_station' or 'BTS' in name: kind = 'station'; station_poly = p
    elif 'หอชมเมือง' in name: kind = 'tower'
    elif t.get('building') == 'house': kind = 'house'
    elif t.get('amenity') or t.get('office') or 'Office' in name or 'สถานี' in name or 'กรม' in name or 'ที่ว่าการ' in name:
        kind = 'civic'
    if not lv: lv = {'house': 2, 'civic': 3, 'osm': 2}.get(kind, 2) + (RNG.random() < .3)
    buildings.append(dict(id='w' + wid, poly=p, kind=kind, levels=int(lv), name=name,
                          name_en=t.get('name:en', ''), osm=True))

# landmark compounds (temples) get a procedural ubosot inside the compound
CHEDI = None
for c in compounds:
    if c['kind'] == 'place_of_worship' and c['name'] == 'องค์พระสมุทรเจดีย์' and CHEDI is None and WORLD.contains(c['poly'].centroid):
        inner = c['poly'].buffer(-8); cc = inner.centroid
        rad = max(6.0, min(8.0, math.sqrt(inner.area) * 0.22))
        CHEDI = dict(x=round(cc.x, 2), z=round(cc.y, 2), r=round(rad, 2), name=c['name'], osm='way/' + c['id'],
                     note='โมเดลเจดีย์ทรงระฆังแบบทั่วไปวางกลางเขตองค์พระสมุทรเจดีย์ตาม OSM — สัดส่วน/รายละเอียดไม่ได้มาจากแบบจริง')
        buildings.append(dict(id='chedi', poly=Point(cc.x, cc.y).buffer(rad * 1.25, 24), kind='chedi', levels=1, name=c['name'], osm=False, center=[cc.x, cc.y], width=rad))
        continue
    if c['kind'] == 'place_of_worship' and c['poly'].area > 400 and WORLD.contains(c['poly'].centroid):
        mrr = c['poly'].buffer(-6).minimum_rotated_rectangle if c['poly'].buffer(-6).area > 50 else None
        if mrr is None or mrr.is_empty: continue
        cs = list(mrr.exterior.coords)[:4]
        e1 = math.dist(cs[0], cs[1]); e2 = math.dist(cs[1], cs[2])
        ang = math.atan2(cs[1][1] - cs[0][1], cs[1][0] - cs[0][0]) if e1 > e2 else math.atan2(cs[2][1] - cs[1][1], cs[2][0] - cs[1][0])
        L = min(max(e1, e2) * 0.6, 34); Wd = min(min(e1, e2) * 0.6, 16)
        cx, cz = c['poly'].centroid.x, c['poly'].centroid.y
        rect = shapely.affinity.rotate(box(cx - L / 2, cz - Wd / 2, cx + L / 2, cz + Wd / 2), ang, origin=(cx, cz), use_radians=True)
        if any(rect.intersects(b['poly']) for b in buildings): continue
        buildings.append(dict(id='t' + c['id'], poly=rect, kind='temple', levels=3, name=c['name'], osm=False,
                              angle=ang, length=L, width=Wd, center=[cx, cz]))

def blocked_base():
    return unary_union([major_closed.buffer(0.6), minor_carriage.buffer(0.6), paths_poly.buffer(0.3),
                        water.buffer(1), parks_poly, compound_poly, parking_poly,
                        sidewalks.buffer(0.2)])

# ---------- infill shophouses (ตึกแถว) — สร้างเติมเพราะ OSM ยังไม่มีรูปทรงอาคารในย่านนี้ ----------
infill = []
def try_row(line, s, side, units, depth, unit_w, blocked, setback):
    L = line.length
    if s + units * unit_w > L: return None
    a = line.interpolate(s); b = line.interpolate(s + units * unit_w)
    dx, dz = b.x - a.x, b.y - a.y; d = math.hypot(dx, dz)
    if d < units * unit_w * 0.93: return None   # curve too tight
    ux, uz = dx / d, dz / d; nx, nz = -uz * side, ux * side
    f0 = (a.x + nx * setback, a.y + nz * setback); f1 = (b.x + nx * setback, b.y + nz * setback)
    poly = Polygon([f0, f1, (f1[0] + nx * depth, f1[1] + nz * depth), (f0[0] + nx * depth, f0[1] + nz * depth)])
    if not WORLD.buffer(-2).contains(poly): return None
    if blocked(poly): return None
    return dict(poly=poly, front=[f0, f1], normal=(-nx, -nz))

def place_rows(static_blocked, anchors):
    placed = []
    placed_polys = []
    shapely.prepare(static_blocked)
    def blocked(poly):
        if static_blocked.intersects(poly): return True
        return any(p.intersects(poly) for p in placed_polys if p.bounds[0] <= poly.bounds[2] and p.bounds[2] >= poly.bounds[0] and p.bounds[1] <= poly.bounds[3] and p.bounds[3] >= poly.bounds[1])
    cand_roads = [r for r in roads if r['hw'] in ('trunk', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street') and not r['bridge']]
    def commit(row, units, levels_seed, depth, tag=None):
        bid = 'g%d' % (len(infill) + len(placed))
        lv = [max(2, min(5, levels_seed + RNG.choice([0, 0, 0, 1, -1]))) for _ in range(units)]
        placed.append(dict(id=bid, poly=row['poly'], kind='shophouse', units=units, levels=max(lv), unitLevels=lv,
                           front=[list(row['front'][0]), list(row['front'][1])], normal=list(row['normal']),
                           depth=depth, osm=False, name='', tag=tag, palette=RNG.randrange(8)))
        placed_polys.append(row['poly'].buffer(1.2))
    # 1) rows anchored on OSM shop/amenity nodes that have no footprint
    for a in anchors:
        P = Point(a['pt'])
        best = None
        for r in cand_roads:
            dd = r['line'].distance(P)
            if dd < 25 and (best is None or dd < best[0]): best = (dd, r)
        if not best: continue
        r = best[1]; line = r['line']; s0 = line.project(P)
        q = line.interpolate(s0); nxt = line.interpolate(min(line.length, s0 + 0.5)); prv = line.interpolate(max(0, s0 - 0.5))
        tx, tz = nxt.x - prv.x, nxt.y - prv.y
        side = 1 if (-tz * (P.x - q.x) + tx * (P.y - q.y)) > 0 else -1
        setback = r['hwidth'] + r['sidewalk'] + 0.5
        for units in (5, 4, 3, 2):
            for off in (0, -4, 4, -8, 8):
                s = s0 - units * 4.2 / 2 + off
                row = try_row(line, max(0, s), side, units, 13, 4.2, blocked, setback)
                if row:
                    commit(row, units, 3, 13, tag=a['tag']); break
            else: continue
            break
    # 2) generic infill
    for r in sorted(cand_roads, key=lambda r: -r['line'].length):
        line = r['line']
        for side in (1, -1):
            s = 2.0; setback = r['hwidth'] + max(r['sidewalk'], 0.8) + 0.5
            while s < line.length - 8:
                units = RNG.randint(3, 8); depth = RNG.uniform(11, 16); uw = RNG.choice([4.0, 4.2, 4.5])
                row = None
                while units >= 2 and row is None:
                    row = try_row(line, s, side, units, depth, uw, blocked, setback)
                    if row is None: units -= 1
                if row:
                    commit(row, units, RNG.choice([2, 3, 3, 4]), depth); s += units * uw + RNG.uniform(2.5, 8)
                else:
                    s += 3.0
    return placed

# ---------- วิทยาลัย (บางปู): ขอบเขตวิทยาลัยและถนนภายในจาก OSM แต่ OSM ไม่มีรูปทรงอาคาร → สร้างอาคารจำลองริมถนนภายใน ----------
COLLEGE = None
if CFG.get('college') and CFG['college'] in ways:
    _cw = ways[CFG['college']]; _cp = ring_poly(_cw['pts'])
    _in = _cp.buffer(-4)
    _blk = unary_union([major_closed.buffer(1.0), minor_carriage.buffer(1.5), paths_poly.buffer(1.0), water.buffer(1), parks_poly, parking_poly] +
                       [b['poly'].buffer(3) for b in buildings])
    _cands = []
    for r in roads:
        g_ = r['line'].intersection(_cp)
        for ln in [x for x in getattr(g_, 'geoms', [g_]) if isinstance(x, LineString) and x.length > 30]:
            for (Lb, Db, lv) in ((46.0, 14.0, 3), (34.0, 12.0, 3), (24.0, 11.0, 2)):
                for s0 in range(0, int(ln.length - Lb), 4):
                    for side in (1, -1):
                        row = try_row(ln, s0, side, 1, Db, Lb, lambda q: (not _in.contains(q)) or _blk.intersects(q), r['hwidth'] + 3.0)
                        if row: _cands.append((Lb, row, lv))
    _cands.sort(key=lambda c: (-c[0], c[1]['poly'].centroid.distance(_cp.centroid)))
    _picked = []
    for Lb, row, lv in _cands:
        if any(row['poly'].buffer(7).intersects(q['poly']) for q in _picked): continue
        _picked.append(dict(row, lv=lv))
        if len(_picked) >= 6: break
    for k, q in enumerate(_picked):
        buildings.append(dict(id='college%d' % k, poly=q['poly'], kind='civic', levels=q['lv'] + (1 if k == 0 else 0),
                              name='อาคารเรียน (จำลอง) ' + _cw['tags'].get('name', ''), osm=False, front=[list(q['front'][0]), list(q['front'][1])]))
    COLLEGE = dict(way=CFG['college'], name=_cw['tags'].get('name', ''), poly=_cp, main=buildings[-len(_picked)] if _picked else None)
    log('college: generated buildings', len(_picked))

anchors = []
for nid, t in ntags.items():
    if ('shop' in t or t.get('amenity') in ('cafe', 'restaurant', 'pharmacy', 'bank')) and WORLD.contains(Point(nodes[nid])):
        pt = nodes[nid]
        if not any(b['poly'].buffer(2).contains(Point(pt)) for b in buildings):
            anchors.append(dict(pt=pt, tag=nid, name=t.get('name', '')))
anchors.sort(key=lambda a: 0 if a['tag'] in CFG['store'] else 1 if a['tag'] in CFG['restaurant'] else 2)   # destination store/restaurant first
blocked = blocked_base().union(unary_union([b['poly'].buffer(1.5) for b in buildings]))
if station_poly is not None: blocked = blocked.difference(station_poly).union(major_closed)
infill = place_rows(blocked, anchors)
buildings += infill

# ---------- interiors (Procedural Interior — ไม่มีแบบแปลนจริง) ----------
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import interiors as INT

def split_row(b, k0, k1):
    """แบ่งแถวตึกแถวเป็น [0,k0) [k0,k1) [k1,units) — ส่วนกลางคือคูหาที่มีภายใน"""
    f0, f1 = b['front']; u = b['units']; out = []
    fx = (f1[0] - f0[0]) / u; fz = (f1[1] - f0[1]) / u; nx, nz = b['normal']; d = b['depth']
    for a_, c_, suf in ((0, k0, 'a'), (k0, k1, 'i'), (k1, u, 'b')):
        if c_ <= a_: continue
        F0 = (f0[0] + fx * a_, f0[1] + fz * a_); F1 = (f0[0] + fx * c_, f0[1] + fz * c_)
        poly = Polygon([F0, F1, (F1[0] - nx * d, F1[1] - nz * d), (F0[0] - nx * d, F0[1] - nz * d)])
        nb = dict(b); nb.update(id=b['id'] + suf, poly=poly, units=c_ - a_, unitLevels=b['unitLevels'][a_:c_],
                                levels=max(b['unitLevels'][a_:c_]), front=[list(F0), list(F1)])
        if suf != 'i': nb.pop('tag', None)
        out.append(nb)
    return out

INTERIORS = []
def interior_row(tag, id_, maker, name, poi_name):
    global buildings
    row = next((b for b in buildings if b.get('tag') == tag), None)
    if row is None or row['units'] < 2:
        print('interior: row for', tag, 'not found'); return None
    P = nodes[tag]
    f0, f1 = row['front']; u = row['units']
    k = min(range(u), key=lambda k: math.dist(P, (f0[0] + (f1[0] - f0[0]) * (k + 0.5) / u, f0[1] + (f1[1] - f0[1]) * (k + 0.5) / u)))
    k0 = max(0, min(u - 2, k - (0 if k == 0 else 1) if k == u - 1 else k))
    parts_ = split_row(row, k0, k0 + 2)
    buildings = [b for b in buildings if b is not row] + parts_
    ib = next(b for b in parts_ if b['id'].endswith('i'))
    it = maker(id_, ib, name)
    ib['interior'] = id_; ib['name'] = name
    it.meta = dict(poi='node/' + tag, poi_name=poi_name, footprint='generated', footprint_note='ตึกแถวสร้างเติม (OSM ไม่มีขอบเขตอาคารที่จุดนี้)')
    INTERIORS.append(it)
    return ib

STORE_NODE = RESTAURANT_NODE = None
for _n in CFG['store']:
    if _n in ntags and interior_row(_n, 'store', INT.build_store, 'ร้านสะดวกซื้อ', ntags[_n].get('name', '')): STORE_NODE = _n; break
for _n in CFG['restaurant']:
    if _n in ntags and interior_row(_n, 'restaurant', INT.build_restaurant, 'ร้านอาหาร', ntags[_n].get('name', '')): RESTAURANT_NODE = _n; break
if CFG['restaurant'] and RESTAURANT_NODE is None:
    # listed restaurants sit inside OSM buildings: use any other food POI that got a generated shophouse row
    for b_ in list(buildings):
        t_ = ntags.get(b_.get('tag') or '', {})
        if t_.get('amenity') in ('restaurant', 'fast_food', 'cafe', 'food_court') and b_.get('units', 0) >= 2:
            if interior_row(b_['tag'], 'restaurant', INT.build_restaurant, 'ร้านอาหาร', t_.get('name', '')): RESTAURANT_NODE = b_['tag']; break
log('walk-in store', STORE_NODE, 'restaurant', RESTAURANT_NODE)

# ---------- walk-in rooms inside REAL OSM building footprints ----------
# For a shop/restaurant mapped in OSM as a building (or as a node inside one): the footprint's minimum rotated rectangle becomes
# the shell (only when the footprint is close to a rectangle, area ratio >= 0.9); the front is the side facing the nearest
# walkway. The room layout inside is procedural (no floor plans), stated in the interior's meta.
_ped0 = unary_union([sidewalks, paths_poly, minor_walk])
def interior_osm(ref, id_, maker, name, wmin=5.5, wmax=14.0, dmin=8.0, dmax=26.0):
    global buildings
    kind_, oid = ref.split('/')
    if kind_ == 'way': b_ = next((b for b in buildings if b['id'] == 'w' + oid and b['osm']), None); poi_pt = None
    else:
        if oid not in nodes: return None
        poi_pt = Point(nodes[oid]); b_ = next((b for b in buildings if b['osm'] and b['poly'].buffer(1.5).contains(poi_pt)), None)
    if b_ is None or b_.get('interior'): print('interior_osm: no free OSM building for', ref); return None
    poly_ = b_['poly']; mrr = poly_.minimum_rotated_rectangle
    if poly_.area / mrr.area < 0.9: print('interior_osm: footprint not rectangular enough', ref, round(poly_.area / mrr.area, 2)); return None
    cs = list(mrr.exterior.coords)[:4]
    best_ = None
    for k in range(4):
        a_, c_ = cs[k], cs[(k + 1) % 4]; mid = ((a_[0] + c_[0]) / 2, (a_[1] + c_[1]) / 2)
        d_ = _ped0.distance(Point(mid)); W_ = math.dist(a_, c_); D_ = math.dist(c_, cs[(k + 2) % 4])
        if wmin <= W_ <= wmax and dmin <= D_ <= dmax and (best_ is None or d_ < best_[0]): best_ = (d_, a_, c_, W_, D_)
    if best_ is None or best_[0] > 12: print('interior_osm: no street-facing side of usable size', ref, [round(math.dist(cs[k], cs[(k + 1) % 4]), 1) for k in range(4)]); return None
    _, F0, F1, W_, D_ = best_
    cx, cz = mrr.centroid.x, mrr.centroid.y; mx, mz = (F0[0] + F1[0]) / 2, (F0[1] + F1[1]) / 2
    nl = math.hypot(mx - cx, mz - cz); normal = ((mx - cx) / nl, (mz - cz) / nl)       # outward (towards the street)
    lv_ = max(2, int(b_['levels']))
    b_.update(kind='shophouse', poly=mrr, front=[list(F0), list(F1)], normal=list(normal), depth=D_, units=2, unitLevels=[lv_, lv_],
              palette=b_.get('palette', 0))
    it = maker(id_, b_, name)
    b_['interior'] = id_; b_['name'] = name
    it.meta = dict(poi=ref, poi_name=(ntags.get(oid, {}) if kind_ == 'node' else ways.get(oid, {}).get('tags', {})).get('name', ''),
                   footprint='osm', footprint_note='ขอบเขตอาคารจริงจาก OSM way %s (ใช้สี่เหลี่ยมล้อมรอบที่เล็กที่สุด ต่างจากรูปจริง < 10%%)' % b_['id'][1:],
                   levels_note='ภายในเป็นแบบจำลอง (Procedural Interior) ไม่ได้อ้างอิงผังจริงของร้าน', door_note='ประตูอยู่ด้านที่ใกล้ทางเดินที่สุด (OSM ไม่มี entrance)')
    INTERIORS.append(it); log('walk-in (OSM footprint)', id_, ref, 'W', round(W_, 1), 'D', round(D_, 1))
    return b_
STORE_REF = RESTAURANT_REF = None
if STORE_NODE is None:
    for _r in CFG.get('walkin_store', []):
        if interior_osm(_r, 'store', INT.build_store, 'ร้านสะดวกซื้อ', wmin=6.0, dmin=8.0): STORE_REF = _r; break
if RESTAURANT_NODE is None:
    for _r in CFG.get('walkin_restaurant', []):
        if interior_osm(_r, 'restaurant', INT.build_restaurant, 'ร้านอาหาร', wmin=6.0, dmin=9.0): RESTAURANT_REF = _r; break
# market hall inside an OSM marketplace area (no building footprint in OSM): roof + stalls are generated
if CFG.get('market_area') and CFG['market_area'] in ways:
    _ma = ways[CFG['market_area']]; _mp = ring_poly(_ma['pts'])
    if _mp is not None and sum(_mp.intersection(b_['poly']).area for b_ in buildings if b_['osm']) < 0.03 * _mp.area:
        buildings = [b_ for b_ in buildings if b_['osm'] or not b_['poly'].intersects(_mp)]
        # keep the street sidewalks / lanes that OSM draws through the market area walkable
        _keep = unary_union([sidewalk_outer, major_closed, minor_carriage, paths_poly]).buffer(0.8)
        _cut = _mp.buffer(-1.0).difference(_keep)
        _cut = max(getattr(_cut, 'geoms', [_cut]), key=lambda g: g.area).simplify(0.3)
        _mb = dict(id='m' + CFG['market_area'], poly=_cut, kind='civic', levels=1, name=_ma['tags'].get('name', 'ตลาด'), osm=False)
        buildings.append(_mb)
        it = INT.build_market('market', _mb, _mb['name'], unary_union([sidewalks, paths_poly, minor_walk]))
        _mb['interior'] = 'market'
        it.meta = dict(poi='way/' + CFG['market_area'], poi_name=_mb['name'], footprint='osm-area',
                       footprint_note='ขอบเขตตลาดจาก OSM way %s (amenity=marketplace) — หลังคาและแผงค้าเป็นแบบจำลอง' % CFG['market_area'],
                       levels_note='ความสูง/ผังแผงค้าเป็นแบบจำลอง', door_note='ช่องทางเข้าวางด้านที่ติดทางเดิน')
        INTERIORS.append(it); log('market (osm area) stalls', it.stall_count)
_th = next((b for b in buildings if b['id'] == 'w1151914728'), None)
if _th:
    # door: middle of the facade edge closest to a pedestrian area (OSM has no entrance node here)
    _ped = unary_union([sidewalks, paths_poly, minor_walk])
    cs_ = list(_th['poly'].exterior.coords); best_ = None
    for k in range(len(cs_) - 1):
        if math.dist(cs_[k], cs_[k + 1]) < 5: continue
        m_ = ((cs_[k][0] + cs_[k + 1][0]) / 2, (cs_[k][1] + cs_[k + 1][1]) / 2)
        dd = _ped.distance(Point(m_))
        if best_ is None or dd < best_[0]: best_ = (dd, m_)
    it = INT.build_office('office', _th, 'ที่ว่าการอำเภอเมืองสมุทรปราการ', best_[1], levels=3, fh=3.4)
    _th['levels'] = 3
    _th['interior'] = 'office'
    it.meta = dict(poi='way/1151914728', poi_name=_th['name'], footprint='osm', footprint_note='ขอบเขตอาคารจริงจาก OSM way 1151914728',
                   levels_note='OSM ไม่มี building:levels — ใช้ 3 ชั้นเป็นค่าสมมติ', door_note='ตำแหน่งประตูประมาณจากด้านที่ติดทางเดิน (OSM ไม่มี entrance)')
    INTERIORS.append(it)
# ---------- ตลาดสด (ขอบเขตจริง OSM way 1243632161 ครอบจุด POI ตลาดสดสมุทรปราการ) และศาลหลักเมือง (อาคารสร้างเติมที่จุด POI) ----------
_ped_all = unary_union([sidewalks, paths_poly, minor_walk])
_mk = next((b for b in buildings if b['id'] == 'w1243632161'), None)
if _mk:
    it = INT.build_market('market', _mk, 'ตลาดสดสมุทรปราการ', _ped_all)
    _mk['interior'] = 'market'; _mk['name'] = 'ตลาดสดสมุทรปราการ'; _mk['kind'] = 'civic'; _mk['levels'] = 1
    it.meta = dict(poi='node/3667974665', poi_name='ตลาดสดสมุทรปราการ', footprint='osm', footprint_note='ขอบเขตอาคารจริงจาก OSM way 1243632161 (ครอบจุด POI ตลาด)',
                   levels_note='ความสูง/ผังแผงค้าเป็นแบบจำลอง', door_note='ช่องทางเข้าวางด้านที่ติดทางเดิน (OSM ไม่มี entrance)')
    INTERIORS.append(it); log('market stalls', it.stall_count, 'doors', it.door_count)
if CFG.get('market_node') and CFG['market_node'] in nodes:
    _mpt = Point(nodes[CFG['market_node']])
    _mkb = min((b for b in buildings if b['osm'] and not b.get('interior') and b['poly'].distance(_mpt) < 15 and b['poly'].area >= 150), key=lambda b: b['poly'].distance(_mpt), default=None)
    if _mkb is not None:
        _mname = ntags[CFG['market_node']].get('name', 'ตลาดสด')
        it = INT.build_market('market', _mkb, _mname, _ped_all)
        _mkb['interior'] = 'market'; _mkb['name'] = _mname; _mkb['kind'] = 'civic'; _mkb['levels'] = 1
        it.meta = dict(poi='node/' + CFG['market_node'], poi_name=_mname, footprint='osm',
                       footprint_note='ขอบเขตอาคารจริงจาก OSM way %s (อาคารที่จุด POI ตลาดอยู่ข้างใน/ติดกัน)' % _mkb['id'][1:],
                       levels_note='ความสูง/ผังแผงค้าเป็นแบบจำลอง', door_note='ช่องทางเข้าวางด้านที่ติดทางเดิน (OSM ไม่มี entrance)')
        INTERIORS.append(it); log('market (OSM building)', _mkb['id'], 'stalls', it.stall_count, 'doors', it.door_count)
    else: print('market_node: OSM has no market hall footprint here (only the POI point) — market is an exterior destination')
if CFG.get('shrine_way'):
    _sh = next((b for b in buildings if b['id'] == 'w' + CFG['shrine_way']), None)
    if _sh is not None:
        _sname = ways[CFG['shrine_way']]['tags'].get('name', 'ศาลเจ้า')
        _rd = min(roads, key=lambda r: r['line'].distance(_sh['poly'].centroid), default=None)
        fpt = shapely.ops.nearest_points(_rd['line'], _sh['poly'].centroid)[0] if _rd else _sh['poly'].centroid
        it = INT.build_shrine('shrine', _sh, _sname, (fpt.x, fpt.y))
        _sh['interior'] = 'shrine'; _sh['name'] = _sname; _sh['kind'] = 'civic'; _sh['levels'] = 1
        it.meta = dict(poi='way/' + CFG['shrine_way'], poi_name=_sname, footprint='osm', footprint_note='ขอบเขตอาคารจริงจาก OSM way ' + CFG['shrine_way'],
                       levels_note='ภายในเป็นแบบจำลอง ไม่ได้อ้างอิงศาลจริง')
        INTERIORS.append(it); log('shrine (OSM building)', CFG['shrine_way'])
_shp = Point(*nodes['5303267321']) if '5303267321' in nodes else None
if _shp is not None:
    _host = next((b for b in buildings if not b['osm'] and b['poly'].distance(_shp) < 1.0), None)
    if _host is not None:
        poly_ = _host['poly'].buffer(0)
        if poly_.area > 140: poly_ = shapely.affinity.scale(poly_, math.sqrt(110 / poly_.area), math.sqrt(110 / poly_.area), origin=_shp)
        buildings = [b for b in buildings if b is not _host]
        _sb = dict(id='shrine_b', poly=poly_, kind='civic', levels=1, name='ศาลหลักเมืองปากน้ำ', osm=False)
        buildings.append(_sb)
        # front: the closer of the two nearby roads (ถนนหลักเมือง)
        _rd = min((r for r in roads if r['name'] == 'ถนนหลักเมือง'), key=lambda r: r['line'].distance(_shp), default=None)
        fpt = shapely.ops.nearest_points(_rd['line'], _shp)[0] if _rd else _shp
        it = INT.build_shrine('shrine', _sb, 'ศาลหลักเมืองปากน้ำ', (fpt.x, fpt.y))
        _sb['interior'] = 'shrine'
        it.meta = dict(poi='node/5303267321', poi_name='ศาลหลักเมือง ปากน้ำ', footprint='generated',
                       footprint_note='อาคารสร้างเติม ณ จุด POI (OSM ไม่มีขอบเขตอาคารของศาล)', levels_note='ภายในเป็นแบบจำลอง ไม่ได้อ้างอิงศาลจริง')
        INTERIORS.append(it); log('shrine built at', [round(v, 1) for v in (_shp.x, _shp.y)])
if COLLEGE and COLLEGE['main']:
    _cb = COLLEGE['main']; f0_, f1_ = _cb['front']
    _door = ((f0_[0] + f1_[0]) / 2, (f0_[1] + f1_[1]) / 2)
    it = INT.build_office('school', _cb, 'อาคารเรียน ' + COLLEGE['name'], _door, levels=3, fh=3.5, mode='school')
    _cb['levels'] = 3; _cb['interior'] = 'school'
    it.meta = dict(poi='way/' + COLLEGE['way'], poi_name=COLLEGE['name'], footprint='generated',
                   footprint_note='อาคารสร้างเติมภายในขอบเขตวิทยาลัยจาก OSM way %s (OSM ยังไม่มีรูปทรงอาคารในวิทยาลัย)' % COLLEGE['way'],
                   levels_note='จำนวนชั้น ห้องเรียน และเฟอร์นิเจอร์เป็นแบบจำลอง ไม่ได้อ้างอิงอาคารจริง', door_note='ประตูอยู่กลางด้านที่หันเข้าถนนภายในวิทยาลัย')
    INTERIORS.append(it)
_stb = next((b for b in buildings if b['kind'] == 'station'), None) if AREA == 'paknam' else None
if CFG.get('station_walkin'):
    # walk-in BTS station from OSM: flights = OSM highway=steps near the station; the end touching an elevated footway (bridge/layer)
    # is the top, the other end is on the street; the skywalk is followed (OSM footway bridge) until it reaches the station
    _sw = next((b for b in buildings if b['id'] == 'w' + CFG['station_walkin']), None)
    if _sw:
        _adj = collections.defaultdict(list)
        for wid_, w_ in ways.items():
            if w_['tags'].get('highway') in ('footway', 'steps', 'path', 'pedestrian', 'corridor'):
                for a_, b_ in zip(w_['refs'], w_['refs'][1:]): _adj[a_].append((b_, wid_)); _adj[b_].append((a_, wid_))
        _elev = lambda wid_: bool(ways[wid_]['tags'].get('bridge')) or ways[wid_]['tags'].get('layer', '0') not in ('0', '')
        _flights = []
        for wid_, w_ in ways.items():
            if w_['tags'].get('highway') != 'steps' or len(w_['refs']) < 2: continue
            if _sw['poly'].distance(LineString(w_['pts'])) > 70: continue
            e0, e1 = w_['refs'][0], w_['refs'][-1]
            el0 = any(_elev(x_) for _, x_ in _adj[e0] if x_ != wid_); el1 = any(_elev(x_) for _, x_ in _adj[e1] if x_ != wid_)
            if el0 == el1: continue
            top, ground = (e0, e1) if el0 else (e1, e0)
            # BFS along elevated footways from the top to the first node at the station edge
            prev = {top: None}; dq = collections.deque([top]); goal = None
            while dq:
                n_ = dq.popleft()
                if _sw['poly'].exterior.distance(Point(nodes[n_])) < 3.0 or _sw['poly'].contains(Point(nodes[n_])): goal = n_; break
                for m_, x_ in _adj[n_]:
                    if m_ not in prev and _elev(x_) and math.dist(nodes[m_], nodes[top]) < 150: prev[m_] = n_; dq.append(m_)
            if goal is None: continue
            path_ = []; n_ = goal
            while n_ is not None: path_.append(nodes[n_]); n_ = prev[n_]
            path_ = path_[::-1][1:] or [nodes[top]]
            _flights.append(dict(kind='escalator' if w_['tags'].get('conveying') else 'stairs', osm='way/' + wid_, ground=nodes[ground], top=nodes[top], bridge=path_))
        log('station flights', [(f_['osm'], f_['kind'], len(f_['bridge'])) for f_ in _flights])
        if _flights:
            it = INT.build_station('station', _sw, CFG.get('station_name', _sw['name']), _flights)
            _sw['interior'] = 'station'; _sw['name'] = CFG.get('station_name', _sw['name'])
            it.meta = dict(poi='way/' + CFG['station_walkin'], poi_name=_sw['name'], footprint='osm', footprint_note='ขอบเขตสถานีจริงจาก OSM way ' + CFG['station_walkin'],
                           stairs_note='บันได/บันไดเลื่อนและทางเดินลอยฟ้าจากเส้น OSM ' + ', '.join(f_['osm'] for f_ in _flights),
                           levels_note='ความสูงชั้นจำหน่ายบัตร/ชานชาลาเป็นค่าประมาณ ผังภายในเป็น Procedural')
            INTERIORS.append(it)
if _stb:
    # ทางขึ้นสถานีจากเส้น OSM highway=steps (conveying=yes = บันไดเลื่อน) และสะพานทางเดิน (bridge=yes, layer=1)
    _SF = [dict(kind='escalator', osm='way/1559028618', ground=(-21.3, -171.9), top=(-17.7, -158.1), bridge=[(-16.2, -151.4), (-20.0, -150.4)]),
           dict(kind='escalator', osm='way/1559028622', ground=(-41.3, -118.5), top=(-45.5, -135.6), bridge=[(-46.8, -140.7), (-45.5, -141.1)]),
           dict(kind='stairs', osm='way/1559028623', ground=(-51.9, -163.2), top=(-48.1, -146.6), bridge=[(-46.8, -140.7), (-45.5, -141.1)]),
           dict(kind='stairs', osm='way/281148852', ground=(-22.3, -56.0), top=(-27.1, -76.0), bridge=[(-34.8, -105.8)])]
    # use the exact OSM node positions (the numbers above are rounded): snap to the nearest OSM steps/bridge vertices
    _vx = [p_ for w_ in ways.values() if w_['tags'].get('highway') in ('steps', 'footway') for p_ in w_['pts']]
    def _snapv(q): return min(_vx, key=lambda v: math.dist(v, q)) if _vx else q
    for fl in _SF:
        fl['ground'] = _snapv(fl['ground']); fl['top'] = _snapv(fl['top']); fl['bridge'] = [_snapv(q) for q in fl['bridge']]
    it = INT.build_station('station', _stb, 'สถานี BTS ปากน้ำ', _SF)
    _stb['interior'] = 'station'
    it.meta = dict(poi='way/' + _stb['id'][1:], poi_name=_stb['name'], footprint='osm', footprint_note='ขอบเขตสถานีจริงจาก OSM ' + _stb['id'],
                   stairs_note='ตำแหน่งบันได/บันไดเลื่อน/สะพานทางเดินจากเส้น OSM ' + ', '.join(f['osm'] for f in _SF),
                   levels_note='ความสูงชั้นจำหน่ายบัตร/ชานชาลาเป็นค่าประมาณ ผังภายในเป็น Procedural')
    INTERIORS.append(it)
log('interiors:', [i.id for i in INTERIORS])
log('buildings: osm=%d infill=%d' % (sum(1 for b in buildings if b['osm']), len(infill)))

# ---------- crossings (ทางม้าลาย) at junctions of major roads + OSM crossing nodes ----------
node_roads = collections.defaultdict(list)
for r in roads:
    for i, ref in enumerate(r['refs']): node_roads[ref].append((r, i))
crossings = []
ped_area = unary_union([sidewalks, paths_poly, minor_walk, parks_poly.difference(major_closed)])
ped_area_b = ped_area.buffer(0.3); shapely.prepare(ped_area_b)
carr_b = major_carriage.buffer(0.25)
def add_crossing(r, s_at, wfac=1.0):
    line = r['line']
    if s_at < 0 or s_at > line.length: return False
    p = line.interpolate(s_at); q = line.interpolate(min(line.length, s_at + 0.5)); o = line.interpolate(max(0, s_at - 0.5))
    tx, tz = q.x - o.x, q.y - o.y; d = math.hypot(tx, tz) or 1; tx, tz = tx / d, tz / d
    nx, nz = -tz, tx
    ray = LineString([(p.x - nx * 45, p.y - nz * 45), (p.x + nx * 45, p.y + nz * 45)])
    inter = ray.intersection(carr_b)
    if inter.is_empty: return False
    # 1D intervals along the ray (t in [0, 90]); merge across medians narrower than 18 m
    iv = sorted((min(ray.project(Point(g.coords[0])), ray.project(Point(g.coords[-1]))),
                 max(ray.project(Point(g.coords[0])), ray.project(Point(g.coords[-1]))))
                for g in getattr(inter, 'geoms', [inter]) if isinstance(g, LineString))
    merged = []
    for lo, hi in iv:
        if merged and lo - merged[-1][1] < 18: merged[-1][1] = max(merged[-1][1], hi)
        else: merged.append([lo, hi])
    span = next((m for m in merged if m[0] - 0.5 <= 45 <= m[1] + 0.5), None)
    if span is None: return False
    lo, hi = span[0] - 1.0, span[1] + 1.0
    a = ray.interpolate(lo).coords[0]; b = ray.interpolate(hi).coords[0]
    ln = math.dist(a, b)
    if ln < 4 or ln > 48: return False
    if not (ped_area_b.contains(Point(a)) and ped_area_b.contains(Point(b))): return False
    cx, cz = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    for k in crossings:
        if math.dist(k['c'], (cx, cz)) < 10: return False
    wdt = 3.2
    poly = LineString([a, b]).buffer(wdt / 2, cap_style=2)
    if any(poly.intersects(bb['poly']) for bb in buildings if bb['kind'] != 'station'): return False
    crossings.append(dict(c=(cx, cz), a=(a[0] + nx * 0.0, a[1]), b=b, w=wdt, poly=poly, dir=(tx, tz)))
    return True

for ref, lst in node_roads.items():
    if len(lst) < 2 and not (ref in ntags and ntags[ref].get('highway') in ('crossing', 'traffic_signals')): continue
    if not WORLD.contains(Point(nodes[ref])): continue
    if len(lst) < 3 and not (ref in ntags and ntags[ref].get('highway') in ('crossing', 'traffic_signals')): continue
    for r, i in lst:
        if not r['major'] or r['bridge']: continue
        s_node = r['line'].project(Point(nodes[ref]))
        others = [o for o, _ in lst if o is not r]
        clear = max([o['hwidth'] + o['sidewalk'] for o in others] + [4]) + 3.5
        if ref in ntags and ntags[ref].get('highway') == 'crossing':
            add_crossing(r, s_node); continue
        for sgn in (1, -1):
            for extra in (0, 3, 6, 10):
                if add_crossing(r, s_node + sgn * (clear + extra)): break
# mid-block crossings every ~110 m along major roads
for r in major:
    if r['bridge'] or r['line'].length < 30: continue
    s_ = min(50.0, r['line'].length / 2)          # short OSM way pieces (split at bridges/junctions) still get a crossing
    while s_ < r['line'].length - 30:
        p = r['line'].interpolate(s_)
        if WORLD.contains(p) and not any(math.dist(k['c'], (p.x, p.y)) < 60 for k in crossings):
            for extra in (0, 4, -4, 8, -8):
                if add_crossing(r, s_ + extra): break
        s_ += 110.0
crossing_poly = unary_union([c['poly'] for c in crossings]) if crossings else Polygon()
log('crossings:', len(crossings))

# ---------- trees, poles, pillars ----------
obst_pts = []   # (x,z,r)
trees, poles, wires, pillars = [], [], [], []
bld_union = unary_union([b['poly'] for b in buildings if b['kind'] != 'station'])
cross_b15 = crossing_poly.buffer(1.5); bld_b05 = bld_union.buffer(0.5); bld_b2 = bld_union.buffer(2); bld_b3 = bld_union.buffer(3)
paths_b18 = paths_poly.buffer(1.8)
for _g in (cross_b15, bld_b05, bld_b2, bld_b3, paths_b18, major_carriage): shapely.prepare(_g)
for r in major:
    if r['bridge'] or r['sidewalk'] <= 0: continue
    line = r['line']
    for side in (1, -1):
        off = line.offset_curve(side * (r['hwidth'] + 0.55), join_style=1)
        if off.is_empty: continue
        offs = list(getattr(off, 'geoms', [off]))
        for g in offs:
            prev = None
            n = int(g.length // 32)
            for k in range(n + 1):
                p = g.interpolate(k * 32 + 4)
                if not WORLD.contains(p) or cross_b15.contains(p) or major_carriage.contains(p): prev = None; continue
                if bld_b05.contains(p): prev = None; continue
                if side == 1:
                    poles.append([round(p.x, 2), round(p.y, 2)]); obst_pts.append((p.x, p.y, 0.22))
                    if prev: wires.append([prev[0], prev[1], round(p.x, 2), round(p.y, 2)])
                    prev = (round(p.x, 2), round(p.y, 2))
                else:
                    if RNG.random() < 0.8:
                        trees.append([round(p.x, 2), round(p.y, 2), round(RNG.uniform(0.8, 1.2), 2), 0]); obst_pts.append((p.x, p.y, 0.45))
# park trees
for pk in parks:
    poly = pk['poly'].intersection(WORLD)
    if poly.is_empty: continue
    minx, minz, maxx, maxz = poly.bounds
    n = int(poly.area / 170)
    inner = poly.buffer(-1.5); shapely.prepare(inner)
    pts = []
    for _ in range(n * 6):
        if len(pts) >= n: break
        p = Point(RNG.uniform(minx, maxx), RNG.uniform(minz, maxz))
        if not inner.contains(p) or paths_b18.contains(p) or bld_b2.contains(p): continue
        if any((p.x - q[0]) ** 2 + (p.y - q[1]) ** 2 < 81 for q in pts): continue
        pts.append((p.x, p.y))
    for x, z in pts:
        trees.append([round(x, 2), round(z, 2), round(RNG.uniform(0.9, 1.5), 2), RNG.choice([0, 1, 1, 2])]); obst_pts.append((x, z, 0.5))
# compound trees (decoration only; compounds are not walkable)
for c in compounds:
    poly = c['poly'].intersection(WORLD)
    if poly.is_empty: continue
    minx, minz, maxx, maxz = poly.bounds
    inner = poly.buffer(-2); shapely.prepare(inner)
    for _ in range(int(poly.area / 250)):
        p = Point(RNG.uniform(minx, maxx), RNG.uniform(minz, maxz))
        if inner.contains(p) and not bld_b3.contains(p):
            trees.append([round(p.x, 2), round(p.y, 2), round(RNG.uniform(0.9, 1.4), 2), RNG.choice([0, 2])])

# BTS viaduct (railway=subway, layer 3) — deck + pillars in the median
viaduct = []
for wid, w in ways.items():
    t = w['tags']
    if t.get('railway') in ('subway', 'light_rail', 'rail') and in_world(w['pts']) and len(w['pts']) > 1:
        viaduct.append(LineString(w['pts']))
viaduct_lines = [v.intersection(WORLD.buffer(30)) for v in viaduct]
for v in viaduct:
    n = int(v.length // 30)
    for k in range(n + 1):
        p = v.interpolate(k * 30)
        if WORLD.contains(p) and not any(math.dist((p.x, p.y), q) < 12 for q in pillars):
            pillars.append((round(p.x, 2), round(p.y, 2)))
for x, z in pillars: obst_pts.append((x, z, 1.0))

# rest pavilion (ศาลาพัก) in Rama IX Health Park
rest = None
for pk in parks:
    if 'Rama IX' in pk['name'] or 'ร.9' in pk['name']:
        poly = pk['poly']
        c = poly.representative_point()
        best = None
        for dx in range(-14, 15, 2):
            for dz in range(-14, 15, 2):
                q = Point(c.x + dx, c.y + dz)
                fp = q.buffer(3.4, cap_style=3)
                if poly.buffer(-1).contains(fp) and not fp.intersects(paths_poly) and not fp.intersects(bld_union):
                    d = q.distance(poly.centroid)
                    if best is None or d < best[0]: best = (d, q)
        if best:
            q = best[1]
            rest = dict(x=q.x, z=q.y, name=pk['name'])
            for sx in (-2.8, 2.8):
                for sz in (-2.8, 2.8): obst_pts.append((q.x + sx, q.y + sz, 0.3))
            # remove trees near pavilion
            trees = [t for t in trees if math.dist((t[0], t[1]), (q.x, q.y)) > 5]
            obst_pts = [o for o in obst_pts if o[2] != 0.5 or math.dist((o[0], o[1]), (q.x, q.y)) > 5]

# ---------- walkable area ----------
walk_types = [  # (type, polygon, cost, height)
    ('crossing', crossing_poly, 1.0, 0.0),
    ('sidewalk', sidewalks, 1.0, 0.15),
    ('path', paths_poly, 1.0, 0.06),
    ('park', parks_poly.difference(major_closed).difference(minor_carriage), 1.15, 0.06),
    ('street', minor_walk.union(parking_poly.difference(major_closed)), 1.35, 0.0),
]
# ท่าเรือ: OSM man_made=pier (พื้นที่หรือเส้น) เดินได้
pier_parts = []
for wid, w in ways.items():
    if w['tags'].get('man_made') != 'pier' or len(w['pts']) < 2 or not in_world(w['pts']): continue
    g = ring_poly(w['pts']) if w['refs'][0] == w['refs'][-1] else LineString(w['pts']).buffer(1.6, cap_style=2)
    if g is not None and not g.is_empty: pier_parts.append(g)
pier_poly = unary_union(pier_parts).intersection(WORLD) if pier_parts else Polygon()
walk_types += [('interior', Polygon(), 1.0, 0.15), ('stairs', Polygon(), 1.25, 0.0), ('pier', pier_poly, 1.0, 0.15)]
TYPE_IDS = {t[0]: i for i, t in enumerate(walk_types)}
# ways tagged covered=yes pass through a building (e.g. the passage through the Chedi Pier terminal)
_covered = unary_union([LineString(w_['pts']).buffer(1.6) for w_ in ways.values() if w_['tags'].get('covered') == 'yes' and w_['tags'].get('highway') and len(w_['pts']) > 1 and in_world(w_['pts'])] or [Polygon()])
# roads that cross a canal on a short bridge/culvert keep their sidewalks across the water (OSM draws the road over the canal)
_road_over_water = unary_union([r_['line'].buffer(r_['hwidth'] + r_['sidewalk'] + 0.3, cap_style=2).intersection(water.buffer(3))
                                for r_ in roads if not water.is_empty and r_['line'].intersects(water) and r_['line'].intersection(water).length < 100] or [Polygon()])
obstacles = unary_union([b['poly'].difference(_covered) for b in buildings if b['kind'] != 'station'] +
                        [Point(x, z).buffer(r, 8) for x, z, r in obst_pts] +
                        ([water.difference(unary_union([p_['line'].buffer(1.8, cap_style=2) for p_ in paths if p_.get('boardwalk')] or [Polygon()])).difference(_road_over_water)] if not water.is_empty else []) +
                        ([medians.difference(crossing_poly.buffer(0.6))] if not medians.is_empty else []))   # zebra crossings cut through the median
walk = unary_union([g for _, g, _, _ in walk_types if not g.is_empty])
walk = walk.intersection(WORLD)
walk_free = walk.buffer(-AGENT_R, join_style=2).difference(obstacles.buffer(AGENT_R, 6))
walk_free = walk_free.simplify(0.12)
walk_free = unary_union([g for g in getattr(walk_free, 'geoms', [walk_free]) if g.area > 4])

# boardwalk ends that stop just short of another walkable area (mapping gaps): join them (< 12 m, logged as generated)
_bld_u = unary_union([b_['poly'] for b_ in buildings]); shapely.prepare(_bld_u)
for p_ in [p_ for p_ in paths if p_.get('boardwalk')]:
    for q_ in (p_['line'].coords[0], p_['line'].coords[-1]):
        parts_ = [g_ for g_ in getattr(walk_free, 'geoms', [walk_free])]
        own = next((g_ for g_ in parts_ if g_.buffer(0.5).contains(Point(q_))), None)
        if own is None: continue
        cand = [(g_.distance(Point(q_)), g_) for g_ in parts_ if g_ is not own and g_.area > 200]
        cand = [c_ for c_ in cand if c_[0] < 12]
        if not cand: continue
        d_, g_ = min(cand, key=lambda c_: c_[0]); r_ = shapely.ops.nearest_points(g_, Point(q_))[0]
        conn = LineString([q_, (r_.x, r_.y)]).buffer(1.0, cap_style=1)
        if conn.intersects(_bld_u): continue
        walk_free = walk_free.union(conn); print('walk gap joined %.1f m at' % d_, [round(v) for v in q_])
# ---------- ferry (OSM route=ferry) : boarding points on land, docks in the water ----------
FERRIES = []; FERRY_GEN = []
for wid_, w_ in ways.items():
    if w_['tags'].get('route') == 'ferry': w_['id'] = wid_
_fw = [w_ for w_ in ways.values() if w_['tags'].get('route') == 'ferry' and len(w_['pts']) > 1]
_pairs = {}
for w_ in _fw: _pairs.setdefault(frozenset((w_['refs'][0], w_['refs'][-1])), []).append(w_)
for key_, lst in _pairs.items():
    wa = lst[0]; wb = lst[1] if len(lst) > 1 else None
    A_ = wa['pts'][0]; B_ = wa['pts'][-1]
    if not (WORLD.buffer(-5).contains(Point(A_)) and WORLD.buffer(-5).contains(Point(B_))): continue
    ends = []
    for E in (A_, B_):
        pE = Point(E); d = walk_free.distance(pE)
        if d > 0.4:
            # shortest walkway over dry land (1 m grid BFS) from the pier to the nearest walkable ground
            land = box(E[0] - 160, E[1] - 160, E[0] + 160, E[1] + 160).difference(water.buffer(0.8)).difference(
                unary_union([b_['poly'] for b_ in buildings if b_['poly'].distance(pE) < 170] or [Polygon()]).buffer(1.0))
            land = land.union(pE.buffer(2.5)); shapely.prepare(land)
            wf_ = unary_union([g_ for g_ in getattr(walk_free, 'geoms', [walk_free]) if g_.area > 1500]).buffer(-0.4); shapely.prepare(wf_)
            start = (round(E[0]), round(E[1])); prevc = {start: None}; dq = collections.deque([start]); goal = None
            while dq:
                c_ = dq.popleft()
                if wf_.contains(Point(c_)): goal = c_; break
                for dx_, dz_ in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
                    n_ = (c_[0] + dx_, c_[1] + dz_)
                    if n_ in prevc or abs(n_[0] - start[0]) > 160 or abs(n_[1] - start[1]) > 160: continue
                    prevc[n_] = c_
                    if land.contains(Point(n_)): dq.append(n_)
            if goal is None: print('WARNING no dry-land walkway to ferry pier', E); ends.append(E); continue
            path_ = [goal]
            while prevc[path_[-1]] is not None: path_.append(prevc[path_[-1]])
            conn = LineString([E] + path_[::-1][1:]).simplify(1.5).buffer(1.6, cap_style=1, join_style=1)
            print('ferry walkway over land: %d m' % LineString(path_).length)
            walk_free = walk_free.union(conn.buffer(-AGENT_R, join_style=2).union(Point(E).buffer(1.5 - AGENT_R)))
            FERRY_GEN.append(conn); print('ferry connector (generated) %.0f m at' % d, [round(v) for v in E])
        ends.append(E)
    def dock(line_pts, E):
        L_ = LineString(line_pts); s_ = L_.project(Point(E)); s2 = min(L_.length, s_ + 9) if s_ < 1 else max(0, s_ - 9)
        q = L_.interpolate(s2); return (q.x, q.y)
    rAB = [list(p) for p in wa['pts']]; rBA = [list(p) for p in (wb['pts'] if wb else wa['pts'][::-1])]
    if wb and math.dist(wb['pts'][0], A_) < 1: rBA = [list(p) for p in wb['pts'][::-1]][::-1]   # make sure B->A starts at B
    if math.dist(rBA[0], B_) > 1: rBA = rBA[::-1]
    nm = lambda nid: ntags.get(nid, {}).get('name', '')
    FERRIES.append(dict(id='ferry%d' % len(FERRIES), name=wa['tags'].get('name', 'เรือข้ามฟาก'), osm=['way/' + str(x_['id']) for x_ in lst if 'id' in x_] or [],
                        a=dict(x=A_[0], z=A_[1], name=nm(wa['refs'][0]), osm='node/' + wa['refs'][0], dock=dock(wa['pts'], A_)),
                        b=dict(x=B_[0], z=B_[1], name=nm(wa['refs'][-1]), osm='node/' + wa['refs'][-1], dock=dock(wa['pts'], B_)),
                        rAB=rAB, rBA=rBA, len=round(LineString(rAB).length), fare=10,
                        note='เส้นทางเรือและท่าเรือจาก OSM · ตารางเดินเรือ ความเร็ว และค่าโดยสารเป็นค่าตัวอย่าง'))
if FERRY_GEN:
    for k_, t_ in enumerate(walk_types):
        if t_[0] == 'pier': walk_types[k_] = ('pier', t_[1].union(unary_union(FERRY_GEN)), t_[2], t_[3])
log('ferries', [(f['name'], f['a']['name'], f['b']['name'], f['len']) for f in FERRIES])

# merge interior ground floors (+ door passages) into the street walkable area
INT_FLOOR0 = {}
# stairs that rise from the open street (station): their footprint is blocked at street level
for it in INTERIORS:
    if getattr(it, 'ground_inner', True): continue
    for st in it.stairs:
        if st['f'] == 0: walk_free = walk_free.difference(it.f.geom_w(st['strip']).buffer(AGENT_R, join_style=2))
_wf_prep = walk_free.buffer(0); shapely.prepare(_wf_prep)
for it in INTERIORS:
    pieces = [it.f.geom_w(it.floor_walk(0))]
    for d in it.doors:
        if not d['ext']: continue
        (cx, cy), (nx_, ny_) = d['c'], d['out']; L_ = 1.2
        for s_ in [k * 0.25 for k in range(1, 160)]:
            if _wf_prep.contains(Point(it.f.w(cx + nx_ * s_, cy + ny_ * s_))): L_ = s_ + 0.7; break
        pieces.append(it.f.geom_w(it.exterior_passage(d, L_)))
    g_ = unary_union(pieces)
    INT_FLOOR0[it.id] = g_
    walk_free = walk_free.union(g_)
log('walkable area m2: %.0f' % walk_free.area)

type_trees = [(TYPE_IDS[name], g.buffer(0.4)) for name, g, _, _ in walk_types if not g.is_empty]
for _, g in type_trees: shapely.prepare(g)
_int_b = unary_union(list(INT_FLOOR0.values())).buffer(0.05) if INT_FLOOR0 else Polygon()
shapely.prepare(_int_b)
def classify(x, z):
    p = Point(x, z)
    if _int_b.contains(p): return TYPE_IDS['interior']
    for tid, g in type_trees:
        if g.contains(p): return tid
    return TYPE_IDS['sidewalk']

# ---------- entrances ----------
walk_in05 = walk_free.buffer(-0.05); walk_in12 = walk_free.buffer(-0.12); shapely.prepare(walk_in05)
def snap_walk(pt, maxd=12.0):
    p = Point(pt)
    if walk_in05.contains(p): return (p.x, p.y)
    if walk_free.distance(p) > maxd: return None
    q = shapely.ops.nearest_points(walk_in12, p)[0]
    return (q.x, q.y)

for b in buildings:
    ents = []
    poly = b['poly']
    for nid, pt in entr_nodes:
        if poly.exterior.distance(Point(pt)) < 2.0 or poly.contains(Point(pt)):
            ap = snap_walk(pt, 15)
            if ap: ents.append(dict(door=list(pt), approach=list(ap), osm=nid))
    if not ents:
        if b['kind'] == 'shophouse':
            f0, f1 = b['front']; nx, nz = b['normal']
            for u in range(b['units']):
                t0 = (u + 0.5) / b['units']
                door = (f0[0] + (f1[0] - f0[0]) * t0, f0[1] + (f1[1] - f0[1]) * t0)
                ap = snap_walk((door[0] + nx * 1.2, door[1] + nz * 1.2), 8)
                if ap: ents.append(dict(door=list(door), approach=list(ap)))
        else:
            cs = list(poly.exterior.coords)
            best = None
            for i in range(len(cs) - 1):
                m = ((cs[i][0] + cs[i + 1][0]) / 2, (cs[i][1] + cs[i + 1][1]) / 2)
                if math.dist(cs[i], cs[i + 1]) < 2: continue
                d = walk_free.distance(Point(m))
                if best is None or d < best[0]: best = (d, m)
            if best and best[0] < 25:
                ap = snap_walk(best[1], 25)
                if ap: ents.append(dict(door=list(best[1]), approach=list(ap)))
    b['entrances'] = [dict(door=[round(v, 2) for v in e['door']], approach=[round(v, 2) for v in e['approach']])
                      for e in ents]


INT_BY_ID = {it.id: it for it in INTERIORS}
for b in buildings:
    if 'interior' in b:
        it = INT_BY_ID[b['interior']]; ents = []
        for d in it.doors:
            if not d['ext']: continue
            (cx, cy), (nx_, ny_) = d['c'], d['out']
            door = it.f.w(cx, cy); inside = it.f.w(cx - nx_ * 1.8, cy - ny_ * 1.8)
            ap = snap_walk(inside, 3)
            if ap: ents.append(dict(door=[round(door[0], 2), round(door[1], 2)], approach=[round(ap[0], 2), round(ap[1], 2)]))
        if not getattr(it, 'ground_inner', True):
            # station: entrances are the street-level feet of the stairs / escalators
            ents = []
            for st in it.stairs:
                if st['f'] != 0: continue
                (ax_, ay_), (ux_, uy_) = st['a'], st['u']
                ap = snap_walk((ax_ - ux_ * 3.0, ay_ - uy_ * 3.0), 3) or snap_walk((ax_ - ux_ * 0.8, ay_ - uy_ * 0.8), 3)
                if ap: ents.append(dict(door=[round(ax_, 2), round(ay_, 2)], approach=[round(ap[0], 2), round(ap[1], 2)]))
                else: print('WARNING station stair foot not on walkable area', st['a'])
        b['entrances'] = ents
# ---------- destinations ----------
def bld_by(pred):
    for b in buildings:
        if pred(b): return b
station = bld_by(lambda b: b.get('interior') == 'station') or bld_by(lambda b: b['kind'] == 'station')
tower = bld_by(lambda b: b['kind'] == 'tower')
store = bld_by(lambda b: b.get('tag') == STORE_NODE) if STORE_NODE else None
dests = []
def add_dest(id_, name, desc, approach, marker, kind, bid=None, osm_ref=None, y=None, level=None, interior=None):
    dests.append(dict(id=id_, name=name, desc=desc, approach=[round(approach[0], 2), round(approach[1], 2)],
                      marker=[round(marker[0], 2), round(marker[1], 2)], kind=kind, building=bid, osm=osm_ref))
    if y is not None: dests[-1].update(y=round(y, 3), level=level, interior=interior)
if station and AREA == 'paknam':
    # use the street-level entrance on the east side (Sukhumvit, towards the store)
    # the east escalator (OSM way 1559028618) on the Sukhumvit side
    e = min(station['entrances'], key=lambda e: math.dist(e['door'], (-21.3, -171.9))) if station['entrances'] else None
    if e:
        add_dest('bts', 'สถานี BTS ปากน้ำ', 'ทางขึ้นสถานีรถไฟฟ้าฝั่งถนนสุขุมวิท', e['approach'], e['door'], 'station', station['id'], 'node/14182447642')
def use_point(it_id, act, f=0):
    it = INT_BY_ID.get(it_id)
    if not it: return None
    for fu in it.furn:
        if fu.get('act') == act and fu['f'] == f and fu.get('use'): return it.f.w(*fu['use']), it.f.w(fu['x'], fu['y'])
    return None
if CFG.get('arrival') == 'bts':
    # จุดมาถึง: ตีนบันได/บันไดเลื่อน (OSM highway=steps) ของสถานี BTS ที่ใกล้สถานีที่สุด บนพื้นที่เดินได้ระดับถนน
    _st = next((b for b in buildings if b['kind'] == 'station' and 'สำโรง' in b.get('name', '') and b['poly'].area > 1500), None) or \
          next((b for b in buildings if b['kind'] == 'station'), None)
    _best = None
    if _st:
        for w_ in ways.values():
            if w_['tags'].get('highway') != 'steps' or len(w_['pts']) < 2: continue
            for q_ in (w_['pts'][0], w_['pts'][-1]):
                d_ = _st['poly'].distance(Point(q_))
                if 3 < d_ < 60 and (_best is None or d_ < _best[0]):
                    ap_ = snap_walk(q_, 6)
                    if ap_: _best = (d_, ap_, q_, w_)
    if _best:
        add_dest('arrival', _st['name'] or 'สถานี BTS', 'ทางขึ้น-ลงสถานี BTS (ตำแหน่งบันไดจาก OSM) — มาถึง/ออกเดินทางไปย่านอื่นด้วย BTS · ตัวสถานียังเดินขึ้นไม่ได้ในย่านนี้',
                 _best[1], _best[2], 'station', _st['id'], 'way/' + _st['id'][1:])
    else: print('WARNING: no BTS arrival point')
if AREA == 'bangpu':
    # จุดมาถึงจากย่านอื่น: ป้ายรถเมล์ของสาย ต.1140 (OSM) บนถนนสุขุมวิทที่ใกล้วิทยาลัยที่สุด
    # (สมาชิกป้ายของ relation สาย ต.1140 อยู่นอกไฟล์ที่ดาวน์โหลด จึงใช้ทุกจุด highway=bus_stop ในย่าน)
    _stops = [nid for nid, t in ntags.items() if t.get('highway') == 'bus_stop' and WORLD.buffer(-10).contains(Point(nodes[nid]))]
    _ref = min(_stops, key=lambda r: COLLEGE['poly'].distance(Point(nodes[r])) if COLLEGE else 0) if _stops else None
    _ap = snap_walk(nodes[_ref], 12) if _ref else None
    if _ap:
        add_dest('arrival', ntags.get(_ref, {}).get('name') or 'ป้ายรถเมล์ถนนสุขุมวิท (ใกล้วิทยาลัย)', 'ป้ายรถเมล์ (ตำแหน่งจาก OSM ไม่มีชื่อป้าย) — จุดมาถึง/ออกเดินทางไปย่านอื่น',
                 _ap, nodes[_ref], 'bus', None, 'node/' + _ref)
    else: print('WARNING bangpu: no bus stop for arrival')
if CFG.get('arrival_near') and CFG['arrival_near'] in nodes:
    # จุดมาถึงจากย่านอื่น: ป้ายรถเมล์ (highway=bus_stop จาก OSM) ที่ใกล้จุดอ้างอิงที่สุด
    _ref_pt = Point(nodes[CFG['arrival_near']])
    _stops = sorted((nid for nid, t in ntags.items() if t.get('highway') == 'bus_stop' and WORLD.buffer(-10).contains(Point(nodes[nid]))), key=lambda r: _ref_pt.distance(Point(nodes[r])))
    for _ref in _stops[:6]:
        _ap = snap_walk(nodes[_ref], 12)
        if _ap:
            add_dest('arrival', ntags[_ref].get('name') or 'ป้ายรถเมล์', 'ป้ายรถเมล์ (ตำแหน่งจาก OSM) — จุดมาถึง/ออกเดินทางไปย่านอื่น', _ap, nodes[_ref], 'bus', None, 'node/' + _ref); break
    else: print('WARNING: no bus stop for arrival')
if store and 'interior' in store:
    up = use_point('store', 'pay')
    add_dest('shop', 'ร้านสะดวกซื้อ', 'เดินเข้าร้าน · ภายในจำลอง · ตำแหน่งร้านจาก OSM', snap_walk(up[0], 2), store['entrances'][0]['door'], 'shop', store['id'], 'node/' + STORE_NODE)
_osb = bld_by(lambda b: b.get('interior') == 'store') if STORE_REF else None
if _osb and _osb.get('entrances'):
    up = use_point('store', 'pay')
    add_dest('shop', 'ร้านสะดวกซื้อ', 'เดินเข้าร้าน · ขอบเขตอาคารจริงจาก OSM · ภายในจำลอง', snap_walk(up[0], 2), _osb['entrances'][0]['door'], 'shop', _osb['id'], STORE_REF)
_rb = bld_by(lambda b: b.get('interior') == 'restaurant')
if _rb:
    up = use_point('restaurant', 'order')
    add_dest('restaurant', 'ร้านอาหาร', 'นั่งกินข้าว · มีชั้น 2 · ' + ('ขอบเขตอาคารจริงจาก OSM · ' if RESTAURANT_REF else '') + 'ภายในจำลอง', snap_walk(up[0], 2), _rb['entrances'][0]['door'], 'restaurant', _rb['id'], RESTAURANT_REF or 'node/' + str(RESTAURANT_NODE))
if rest:
    ap = snap_walk((rest['x'], rest['z'] + 4.2), 10)
    add_dest('rest', 'ศาลาพักในสวนสุขภาพ ร.9', 'จุดนั่งพักร่มไม้ ข้ามถนนจากสถานี', ap, (rest['x'], rest['z']), 'rest', None, 'way/543657502')
_ob = bld_by(lambda b: b.get('interior') == 'office')
if _ob:
    up = use_point('office', 'queue')
    add_dest('office', 'ที่ว่าการอำเภอเมือง', 'อาคาร 3 ชั้น · บันได/ลิฟต์ · ภายในจำลอง', snap_walk(up[0], 2), _ob['entrances'][0]['door'], 'office', _ob['id'], 'way/1151914728')
if 'station' in INT_BY_ID:
    up = use_point('station', 'sit', 2)
    if up: add_dest('platform', 'ชานชาลา BTS ' + ('ปากน้ำ' if AREA == 'paknam' else station['name'].replace('สถานี BTS ', '')), 'ขึ้นบันไดเลื่อน · ซื้อบัตร · รอรถไฟ · ภายในจำลอง', up[0], up[1], 'station', station['id'], 'way/' + station['id'][1:],
                    y=INT_BY_ID['station'].ys[2], level=2, interior='station')
_big_walk = unary_union([g_ for g_ in getattr(walk_free, 'geoms', [walk_free]) if g_.area > 3000]).buffer(-0.12)
def poi_dest(id_, name, desc, pt, kind, osm_ref, snap=30, bid=None):
    # snap onto a large connected walkable network (not a stray path fragment inside a compound)
    q_ = shapely.ops.nearest_points(_big_walk, Point(pt))[0]
    ap = (q_.x, q_.y) if q_.distance(Point(pt)) <= snap else None
    if ap and WORLD.contains(Point(pt)): add_dest(id_, name, desc, ap, pt, kind, bid, osm_ref)
    else: print('WARNING dest not reachable on foot', id_, pt)
for fi_, f in enumerate(FERRIES):
    for e_, did in (('b', 'pier' + (str(fi_ + 1) if fi_ else '')), ('a', 'pier_w' + (str(fi_ + 1) if fi_ else ''))):
        _fl = CFG.get('ferry_label', ('ข้ามไปฝั่งพระสมุทรเจดีย์', 'กลับฝั่งปากน้ำ'))
        E = f[e_]; poi_dest(did, E['name'] or 'ท่าเรือ', 'ท่าเรือข้ามฟาก (ตำแหน่งจาก OSM) · ' + f['name'] + ' · ' + (_fl[0] if did.startswith('pier') and not did.startswith('pier_w') else _fl[1]), (E['x'], E['z']), 'pier', E['osm'], 6)
for nid, t in ntags.items():
    if nid == '3667974665': poi_dest('market', t.get('name', 'ตลาด'), 'เดินเข้าได้ · ขอบเขตอาคารจาก OSM · แผงค้าเป็นแบบจำลอง', nodes[nid], 'market', 'node/' + nid, 30, 'w1243632161')
    if nid == '5303267321': poi_dest('shrine', t.get('name', 'ศาลหลักเมือง'), 'เดินเข้าไหว้ได้ · ตำแหน่งจาก OSM · อาคารและภายในเป็นแบบจำลอง', nodes[nid], 'market', 'node/' + nid, 30, 'shrine_b')
if CHEDI: poi_dest('chedi', 'องค์พระสมุทรเจดีย์', 'ฝั่งตรงข้ามแม่น้ำ — นั่งเรือข้ามฟาก · โมเดลเจดีย์จำลอง', (CHEDI['x'], CHEDI['z']), 'landmark', CHEDI['osm'], 60)
_fort = next((b for b in buildings if b['id'] == 'w1224439624'), None)
if _fort: poi_dest('fort', 'พิพิธภัณฑ์ป้อมผีเสื้อสมุทร', 'ฝั่งพระสมุทรเจดีย์ (ตำแหน่ง/ขอบเขตจาก OSM) · ภายนอกเท่านั้น', (_fort['poly'].centroid.x, _fort['poly'].centroid.y), 'landmark', 'way/1224439624', 40)
_smk = bld_by(lambda b: b.get('interior') == 'market') if CFG.get('market_area') or CFG.get('market_node') else None
if _smk and _smk.get('entrances'):
    e_ = _smk['entrances'][0]
    add_dest('market', _smk['name'], 'เดินเข้าได้ · ขอบเขตตลาดจาก OSM · หลังคาและแผงค้าเป็นแบบจำลอง', e_['approach'], e_['door'], 'market', _smk['id'], 'way/' + CFG['market_area'] if CFG.get('market_area') else 'node/' + CFG['market_node'])
_shb = bld_by(lambda b: b.get('interior') == 'shrine') if CFG.get('shrine_way') else None
if _shb and _shb.get('entrances'):
    e_ = _shb['entrances'][0]
    add_dest('shrine', _shb['name'], 'เดินเข้าไหว้ได้ · ขอบเขตอาคารจาก OSM · ภายในเป็นแบบจำลอง', e_['approach'], e_['door'], 'market', _shb['id'], 'way/' + CFG['shrine_way'])
if CFG.get('market_node') and not _smk and CFG['market_node'] in nodes:
    poi_dest('market', ntags[CFG['market_node']].get('name', 'ตลาด'), 'ตลาด (ตำแหน่งจาก OSM — OSM ไม่มีขอบเขตอาคารตลาด) · ภายนอกเท่านั้น', nodes[CFG['market_node']], 'poi', 'node/' + CFG['market_node'], 40)
for ref_, did, kind, desc in CFG.get('pois', []):
    k_, oid = ref_.split('/')
    if k_ == 'node' and oid in nodes: poi_dest(did, ntags.get(oid, {}).get('name', did), desc, nodes[oid], kind, ref_, 60)
    elif k_ == 'way' and oid in ways and len(ways[oid]['pts']) > 3:
        poi_dest(did, ways[oid]['tags'].get('name', did), desc, Polygon(ways[oid]['pts']).centroid.coords[0], kind, ref_, 140)
if AREA == 'samrong':
    for nid, did, kind, desc in ():
        pass
    for wid_, did, desc in (('376417872', 'wat_ds', 'วัด (ขอบเขตจาก OSM) · ภายนอกเท่านั้น'), ('376417875', 'bigc', 'ห้าง (ขอบเขตจาก OSM) · ภายนอกเท่านั้น'),
                            ('1085144435', 'imperial', 'ห้าง (ขอบเขตจาก OSM) · ภายนอกเท่านั้น'), ('1533122947', 'police', 'สถานีตำรวจ (ขอบเขตจาก OSM) · ภายนอกเท่านั้น')):
        w_ = ways.get(wid_)
        if w_ and len(w_['pts']) > 3: poi_dest(did, w_['tags'].get('name') or did, desc, Polygon(w_['pts']).centroid.coords[0], 'poi' if did != 'wat_ds' else 'landmark', 'way/' + wid_, 140)
_sc = bld_by(lambda b: b.get('interior') == 'school')
if _sc:
    up = use_point('school', 'queue')
    add_dest('college', COLLEGE['name'] or 'วิทยาลัย', 'อาคารเรียนจำลอง 3 ชั้น (OSM ยังไม่มีรูปทรงอาคารในวิทยาลัย) · ขอบเขตวิทยาลัยจาก OSM', snap_walk(up[0], 2),
             _sc['entrances'][0]['door'], 'office', _sc['id'], 'way/' + COLLEGE['way'])
if AREA == 'bangpu':
    for nid, did, kind, desc in (('7684784433', 'bp_market', 'poi', 'ตลาด (ตำแหน่งจาก OSM) · ภายนอกเท่านั้น'),
                                 ('7684788215', 'makro', 'poi', 'ร้านค้าส่ง (ตำแหน่งจาก OSM) · ภายนอกเท่านั้น'),
                                 ('9752145541', 'post', 'poi', 'ที่ทำการไปรษณีย์ (ตำแหน่งจาก OSM) · ภายนอกเท่านั้น'),
                                 ('12610203591', 'wat_hlt', 'landmark', 'วัด (ตำแหน่งจาก OSM) · ภายนอกเท่านั้น')):
        if nid in nodes: poi_dest(did, ntags.get(nid, {}).get('name', did), desc, nodes[nid], kind, 'node/' + nid, 40)
    _mun = ways.get('1520823784')
    if _mun: poi_dest('municipal', _mun['tags'].get('name', 'สำนักงานเทศบาล'), 'สำนักงานเทศบาล (ตำแหน่ง/ขอบเขตจาก OSM) · ภายนอกเท่านั้น', Polygon(_mun['pts']).centroid.coords[0], 'poi', 'way/1520823784', 40)
if tower and tower['entrances']:
    e = tower['entrances'][0]
    add_dest('tower', 'หอชมเมืองสมุทรปราการ', 'แลนด์มาร์กริมแม่น้ำ — ปลายทางของเส้นทาง', e['approach'], e['door'], 'landmark', tower['id'], 'way/544931901')
print('destinations:', [(d['id'], d['approach']) for d in dests])

# ---------- per-chunk navmesh ----------
def chunk_of(x, z):
    i = int((x - X0) // CHUNK); j = int((z - Z0) // CHUNK)
    return (min(max(i, 0), GX - 1), min(max(j, 0), GZ - 1))

def triangulate(poly):
    verts, segs, holes = [], [], []
    vidx, sset = {}, set()
    def add_ring(coords):
        cs = list(coords)[:-1]
        base = len(verts)
        # dedupe consecutive near-identical
        clean = []
        for c in cs:
            if not clean or math.dist(clean[-1], c) > 0.02: clean.append(c)
        if len(clean) > 2 and math.dist(clean[0], clean[-1]) < 0.02: clean.pop()
        if len(clean) < 3: return False
        # shared vertices between rings (touching holes) crash the Triangle library: merge identical points, drop repeated/zero segments
        ids = []
        for c in clean:
            key = (round(c[0], 3), round(c[1], 3))
            if key not in vidx: vidx[key] = len(verts); verts.append(c)
            ids.append(vidx[key])
        for k in range(len(ids)):
            a_, b_ = ids[k], ids[(k + 1) % len(ids)]
            if a_ != b_ and (a_, b_) not in sset and (b_, a_) not in sset: sset.add((a_, b_)); segs.append((a_, b_))
        return True
    if not add_ring(poly.exterior.coords): return None
    for h in poly.interiors:
        if add_ring(h.coords):
            hp = Polygon(h)
            if hp.area > 1e-4: holes.append(hp.representative_point().coords[0])
    A = dict(vertices=np.array(verts), segments=np.array(segs))
    if holes: A['holes'] = np.array(holes)
    try:
        B = tr.triangulate(A, 'pq22a45')
    except Exception as ex:
        print('triangulate failed', ex); return None
    if 'triangles' not in B: return None
    return B['vertices'], B['triangles']

nav = {}
for i in range(GX):
    for j in range(GZ):
        cb = box(X0 + i * CHUNK, Z0 + j * CHUNK, X0 + (i + 1) * CHUNK, Z0 + (j + 1) * CHUNK)
        part = walk_free.intersection(cb)
        V, T, TT = [], [], []
        for g in getattr(part, 'geoms', [part]):
            if not isinstance(g, Polygon) or g.area < 0.5: continue
            res = triangulate(g)
            if res is None: continue
            v, t = res
            base = len(V)
            # snap verts on chunk borders exactly
            for x, z in v:
                bx0, bz0, bx1, bz1 = cb.bounds
                if abs(x - bx0) < 0.01: x = bx0
                if abs(x - bx1) < 0.01: x = bx1
                if abs(z - bz0) < 0.01: z = bz0
                if abs(z - bz1) < 0.01: z = bz1
                V.append((round(float(x), 2), round(float(z), 2)))
            for a, b, c in t:
                pa, pb, pc = V[base + a], V[base + b], V[base + c]
                area2 = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0])
                if abs(area2) < 1e-4: continue
                T.append((base + int(a), base + int(b), base + int(c)))
                TT.append(classify((pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3))
        nav[(i, j)] = dict(v=V, t=T, ty=TT, bounds=cb.bounds)
log('nav tris total:', sum(len(n['t']) for n in nav.values()))

# ---------- offline stitching + coarse graph + validation (mirrors client logic) ----------
COSTS = [t[2] for t in walk_types]
def build_adj(n):
    em = {}
    adj = [[-1, -1, -1] for _ in n['t']]
    for ti, tri in enumerate(n['t']):
        for e in range(3):
            a, b = tri[e], tri[(e + 1) % 3]
            k = (min(a, b), max(a, b))
            if k in em:
                tj, ej = em.pop(k); adj[ti][e] = tj; adj[tj][ej] = ti
            else: em[k] = (ti, e)
    n['adj'] = adj
    border = []
    x0, z0, x1, z1 = n['bounds']
    for (a, b), (ti, e) in em.items():
        pa, pb = n['v'][a], n['v'][b]
        for side, axis, val in (('W', 0, x0), ('E', 0, x1), ('N', 1, z0), ('S', 1, z1)):
            if pa[axis] == val and pb[axis] == val:
                o = 1 - axis
                border.append(dict(side=side, lo=min(pa[o], pb[o]), hi=max(pa[o], pb[o]), tri=ti, val=val))
    n['border'] = border
for k, n in nav.items(): build_adj(n)
# global triangle ids
gid = {}; tris_g = []
for k, n in nav.items():
    for ti in range(len(n['t'])):
        gid[(k, ti)] = len(tris_g)
        tri = n['t'][ti]; pts = [n['v'][x] for x in tri]
        tris_g.append(dict(k=k, ti=ti, c=(sum(p[0] for p in pts) / 3, sum(p[1] for p in pts) / 3), ty=n['ty'][ti]))
G = collections.defaultdict(list)
for k, n in nav.items():
    for ti, nb in enumerate(n['adj']):
        for tj in nb:
            if tj >= 0: G[gid[(k, ti)]].append(gid[(k, tj)])
opp = {'E': ('W', 1, 0), 'S': ('N', 0, 1)}
for (i, j), n in nav.items():
    for side, (os_, di, dj) in opp.items():
        m = nav.get((i + di, j + dj))
        if not m: continue
        for e in n['border']:
            if e['side'] != side: continue
            for f in m['border']:
                if f['side'] != os_: continue
                if min(e['hi'], f['hi']) - max(e['lo'], f['lo']) > 0.05:
                    a, b = gid[((i, j), e['tri'])], gid[((i + di, j + dj), f['tri'])]
                    G[a].append(b); G[b].append(a)


# ---------- interior nav tiles (upper floors + stairs), seams and elevator links ----------
def open_edges(n):
    em = {}
    for ti, tri in enumerate(n['t']):
        for e in range(3):
            a_, b_ = tri[e], tri[(e + 1) % 3]
            k_ = (min(a_, b_), max(a_, b_))
            if k_ in em: em.pop(k_)
            else: em[k_] = ti
    return [(n['v'][a_], n['v'][b_], ti) for (a_, b_), ti in em.items()]

def seam_intervals(n, sa, sb, tol=0.04):
    L_ = math.dist(sa, sb); ux_, uz_ = (sb[0] - sa[0]) / L_, (sb[1] - sa[1]) / L_
    out = []
    for p_, q_, ti in open_edges(n):
        ok = True; ts = []
        for c_ in (p_, q_):
            dx, dz = c_[0] - sa[0], c_[1] - sa[1]
            t_ = dx * ux_ + dz * uz_; off = abs(-dx * uz_ + dz * ux_)
            if off > tol or t_ < -0.05 or t_ > L_ + 0.05: ok = False; break
            ts.append(t_)
        if ok and abs(ts[1] - ts[0]) > 0.01: out.append((min(ts), max(ts), ti))
    return out

INT_TILES = {}       # key -> dict(v=[(x,z)], y=[..], t=[...], ty=[...], level)
INT_SEAMS = []       # dict(a, b, y, tiles=[keyA, keyB])
INT_LINKS = []
def add_tile(key, poly_or_quads, y_of, level, ty):
    V, Y, T, TT = [], [], [], []
    polys = poly_or_quads if isinstance(poly_or_quads, list) else [g_ for g_ in getattr(poly_or_quads, 'geoms', [poly_or_quads]) if isinstance(g_, Polygon)]
    for g_ in polys:
        res = triangulate(g_) if isinstance(g_, Polygon) else None
        if res is None: continue
        v_, t_ = res; base = len(V)
        for x_, z_ in v_: V.append((round(float(x_), 3), round(float(z_), 3))); Y.append(round(y_of(x_, z_), 3))
        for a_, b_, c_ in t_:
            T.append((base + int(a_), base + int(b_), base + int(c_))); TT.append(ty)
    INT_TILES[key] = dict(v=V, y=Y, t=T, ty=TT, level=level)

for it in INTERIORS:
    for f in it.accessible:
        if f == 0: continue
        add_tile('I:%s:f%d' % (it.id, f), it.f.geom_w(it.floor_walk(f)), lambda x, z, f=f: it.ys[f], f, TYPE_IDS['interior'])
    for k, st in enumerate(it.stairs):
        if st['f'] + 1 not in it.accessible: continue
        quad, bot, top = it.stair_tile(st)
        qa, qb, qc, qd = [it.f.w(*c_) for c_ in quad]
        y0_, y1_ = it.ys[st['f']], it.ys[st['f'] + 1]
        (bax, bay), (bbx, bby) = it.f.w(*bot[0]), it.f.w(*bot[1])
        (tax, tay), (tbx, tby) = it.f.w(*top[0]), it.f.w(*top[1])
        Lr = math.dist(((bax + bbx) / 2, (bay + bby) / 2), ((tax + tbx) / 2, (tay + tby) / 2))
        def ystair(x_, z_, bm=((bax + bbx) / 2, (bay + bby) / 2), tm=((tax + tbx) / 2, (tay + tby) / 2), y0_=y0_, y1_=y1_):
            ux_, uz_ = tm[0] - bm[0], tm[1] - bm[1]; l2 = ux_ * ux_ + uz_ * uz_
            t_ = max(0, min(1, ((x_ - bm[0]) * ux_ + (z_ - bm[1]) * uz_) / l2)); return y0_ + (y1_ - y0_) * t_
        # split the flight into 6 slices so the mesh follows the slope
        quads = []
        for q in range(6):
            t0_, t1_ = q / 6, (q + 1) / 6
            P = lambda A, B, t: (A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t)
            quads.append(Polygon([P((bax, bay), (tax, tay), t0_), P((bax, bay), (tax, tay), t1_), P((bbx, bby), (tbx, tby), t1_), P((bbx, bby), (tbx, tby), t0_)]))
        skey = 'I:%s:s%d' % (it.id, k)
        add_tile(skey, [unary_union(quads)], ystair, st['f'] + 0.5, TYPE_IDS['stairs'])
        fk = lambda f, x_, z_: ('C:%d,%d' % chunk_of(x_, z_)) if f == 0 else 'I:%s:f%d' % (it.id, f)
        INT_SEAMS.append(dict(a=[round(bax, 3), round(bay, 3)], b=[round(bbx, 3), round(bby, 3)], y=round(y0_, 3),
                              tiles=[fk(st['f'], (bax + bbx) / 2, (bay + bby) / 2), skey]))
        INT_SEAMS.append(dict(a=[round(tax, 3), round(tay, 3)], b=[round(tbx, 3), round(tby, 3)], y=round(y1_, 3),
                              tiles=[fk(st['f'] + 1, 0, 0), skey]))
    if it.elevator:
        e_ = it.elevator; lp = it.f.w(*e_['lobby']); cab = it.f.w(*e_['cab'])
        fl = [f for f in e_['floors'] if f in it.accessible]
        for i_ in range(len(fl)):
            for j_ in range(i_ + 1, len(fl)):
                INT_LINKS.append(dict(kind='elevator', id=it.id, a=dict(x=round(lp[0], 3), z=round(lp[1], 3), y=round(it.ys[fl[i_]], 3), level=fl[i_]),
                                      b=dict(x=round(lp[0], 3), z=round(lp[1], 3), y=round(it.ys[fl[j_]], 3), level=fl[j_]),
                                      cab=[round(cab[0], 3), round(cab[1], 3)], cost=round(10 + 3 * (fl[j_] - fl[i_]), 1)))

# add interior tiles to the offline graph
for key, n in INT_TILES.items():
    n['adj'] = [[-1, -1, -1] for _ in n['t']]
    em = {}
    for ti, tri in enumerate(n['t']):
        for e in range(3):
            a_, b_ = tri[e], tri[(e + 1) % 3]; k_ = (min(a_, b_), max(a_, b_))
            if k_ in em: tj = em.pop(k_); n['adj'][ti][e] = tj
            else: em[k_] = ti
    for ti in range(len(n['t'])):
        gid[(key, ti)] = len(tris_g)
        pts = [n['v'][x] for x in n['t'][ti]]
        tris_g.append(dict(k=key, ti=ti, c=(sum(p[0] for p in pts) / 3, sum(p[1] for p in pts) / 3), ty=n['ty'][ti], interior=True,
                           y=sum(n['y'][x] for x in n['t'][ti]) / 3))
    for ti, tri in enumerate(n['t']):
        for e in range(3):
            a_, b_ = tri[e], tri[(e + 1) % 3]
    # internal adjacency via shared vertex indices
    em = {}
    for ti, tri in enumerate(n['t']):
        for e in range(3):
            a_, b_ = tri[e], tri[(e + 1) % 3]; k_ = (min(a_, b_), max(a_, b_))
            if k_ in em:
                tj = em.pop(k_); A_, B_ = gid[(key, ti)], gid[(key, tj)]; G[A_].append(B_); G[B_].append(A_)
            else: em[k_] = ti
def tile_by_key(key):
    if key.startswith('C:'):
        i_, j_ = map(int, key[2:].split(',')); return (i_, j_), nav[(i_, j_)]
    return key, INT_TILES[key]
seam_links = 0
for sm in INT_SEAMS:
    (ka, na), (kb, nb_) = tile_by_key(sm['tiles'][0]), tile_by_key(sm['tiles'][1])
    ia, ib = seam_intervals(na, sm['a'], sm['b']), seam_intervals(nb_, sm['a'], sm['b'])
    sm['_n'] = 0
    for lo1, hi1, t1 in ia:
        for lo2, hi2, t2 in ib:
            if min(hi1, hi2) - max(lo1, lo2) > 0.05:
                A_, B_ = gid[(ka, t1)], gid[(kb, t2)]; G[A_].append(B_); G[B_].append(A_); sm['_n'] += 1; seam_links += 1
    if sm['_n'] == 0: print('WARNING seam not stitched', sm['tiles'], len(ia), len(ib))
def tri_in_tile(key, x, z):
    k_, n = tile_by_key(key)
    for ti, tri in enumerate(n['t']):
        a_, b_, c_ = [n['v'][q] for q in tri]
        d1 = (b_[0] - a_[0]) * (z - a_[1]) - (b_[1] - a_[1]) * (x - a_[0])
        d2 = (c_[0] - b_[0]) * (z - b_[1]) - (c_[1] - b_[1]) * (x - b_[0])
        d3 = (a_[0] - c_[0]) * (z - c_[1]) - (a_[1] - c_[1]) * (x - c_[0])
        if (d1 >= -1e-6 and d2 >= -1e-6 and d3 >= -1e-6) or (d1 <= 1e-6 and d2 <= 1e-6 and d3 <= 1e-6): return gid[(k_, ti)]
    return None
for ln in INT_LINKS:
    ka = 'C:%d,%d' % chunk_of(ln['a']['x'], ln['a']['z']) if ln['a']['level'] == 0 else 'I:%s:f%d' % (ln['id'], ln['a']['level'])
    kb = 'I:%s:f%d' % (ln['id'], ln['b']['level'])
    A_, B_ = tri_in_tile(ka, ln['a']['x'], ln['a']['z']), tri_in_tile(kb, ln['b']['x'], ln['b']['z'])
    ln['_ok'] = A_ is not None and B_ is not None
    if ln['_ok']: G[A_].append(B_); G[B_].append(A_)
    else: print('WARNING elevator link endpoint off-mesh', ln['a'], ln['b'], A_, B_)
log('interior tiles', len(INT_TILES), 'seam links', seam_links, 'elevator links', sum(1 for l in INT_LINKS if l['_ok']))

def tri_at(x, z):
    k = chunk_of(x, z); n = nav[k]
    for ti, tri in enumerate(n['t']):
        a, b, c = [n['v'][q] for q in tri]
        d1 = (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0])
        d2 = (c[0] - b[0]) * (z - b[1]) - (c[1] - b[1]) * (x - b[0])
        d3 = (a[0] - c[0]) * (z - c[1]) - (a[1] - c[1]) * (x - c[0])
        if (d1 >= -1e-6 and d2 >= -1e-6 and d3 >= -1e-6) or (d1 <= 1e-6 and d2 <= 1e-6 and d3 <= 1e-6):
            return gid[(k, ti)]
    return None

def astar(s, g):
    if s is None or g is None: return None
    gc = tris_g[g]['c']
    dist = {s: 0}; prev = {}; pq = [(0, s)]
    while pq:
        f, u = heapq.heappop(pq)
        if u == g:
            path = [u]
            while u in prev: u = prev[u]; path.append(u)
            return path[::-1], dist[g]
        cu = tris_g[u]['c']
        for v in G[u]:
            cv = tris_g[v]['c']
            nd = dist[u] + math.dist(cu, cv) * COSTS[tris_g[v]['ty']]
            if nd < dist.get(v, 1e18):
                dist[v] = nd; prev[v] = u
                heapq.heappush(pq, (nd + math.dist(cv, gc), v))
    return None

# ferry = off-mesh link between the two boarding points (same as an elevator, but across the river)
for f in FERRIES:
    ta_, tb_ = tri_at(f['a']['x'], f['a']['z']), tri_at(f['b']['x'], f['b']['z'])
    if ta_ is None or tb_ is None:
        for e_ in ('a', 'b'):
            q = snap_walk((f[e_]['x'], f[e_]['z']), 4)
            if q: f[e_]['x'], f[e_]['z'] = q
        ta_, tb_ = tri_at(f['a']['x'], f['a']['z']), tri_at(f['b']['x'], f['b']['z'])
    f['_ok'] = ta_ is not None and tb_ is not None
    if f['_ok']: G[ta_].append(tb_); G[tb_].append(ta_)
    else: print('WARNING ferry endpoints off-mesh', f['a'], f['b'])

# connected components → keep track, report
comp = {}; cid = 0
for t0 in range(len(tris_g)):
    if t0 in comp: continue
    st = [t0]; comp[t0] = cid
    while st:
        u = st.pop()
        for v in G[u]:
            if v not in comp: comp[v] = cid; st.append(v)
    cid += 1
sizes = collections.Counter(comp.values())
print('nav components:', cid, 'largest:', sizes.most_common(3))
for d in dests:
    t = tri_at(*d['approach']) if not d.get('interior') else tri_in_tile('I:%s:f%d' % (d['interior'], d['level']), *d['approach'])
    d['_tri'] = t
    print('dest', d['id'], 'tri', t, 'component', comp.get(t), 'chunk', chunk_of(*d['approach']))
report = []
for a in dests:
    for b in dests:
        if a is b: continue
        r = astar(a['_tri'], b['_tri'])
        chunks = sorted(set(str(tris_g[t]['k']) for t in r[0])) if r else []
        if not r: print('WARNING destination pair not connected:', a['id'], '->', b['id'])
        report.append(dict(frm=a['id'], to=b['id'], ok=bool(r), cost=round(r[1], 1) if r else None, chunks=len(chunks)))
        print('path %s -> %s: %s cost=%s chunks=%s' % (a['id'], b['id'], bool(r), r[1] if r else None, chunks))


INT_REPORT = []
_bts = dests[0]   # the region's start point (BTS in Pak Nam, the bus stop in Bang Pu)
for it in INTERIORS:
    for f in it.accessible:
        for nm, rp in it.rooms[f]:
            if nm in ('ทางเดิน',) or nm.startswith('ห้องเก็บของ (ปิด)') or not isinstance(rp, Polygon): continue
            q = rp.representative_point(); X_, Z_ = it.f.w(q.x, q.y)
            key = ('C:%d,%d' % chunk_of(X_, Z_)) if f == 0 else 'I:%s:f%d' % (it.id, f)
            t_ = tri_in_tile(key, X_, Z_)
            if t_ is None:
                # room centre may hold furniture: try the room's door side
                for dx in (-1.5, 1.5, 0):
                    for dz in (-1.5, 1.5, 0):
                        t_ = tri_in_tile(key, X_ + dx, Z_ + dz)
                        if t_ is not None: break
                    if t_ is not None: break
            r_ = astar(_bts['_tri'], t_) if t_ is not None else None
            INT_REPORT.append(dict(interior=it.id, level=f, room=nm, ok=bool(r_)))
            if not r_: print('UNREACHABLE room', it.id, f, nm, 'tri', t_)
log('interior rooms reachable from BTS: %d/%d' % (sum(r['ok'] for r in INT_REPORT), len(INT_REPORT)))

# coarse graph: one node per (12m cell × connected piece)
CELL = 12.0
cell_of = {}
for t, info in enumerate(tris_g):
    cx, cz = info['c']; cell_of[t] = (int((cx - X0) // CELL), int((cz - Z0) // CELL)) if not info.get('interior') else None
cnode = {}; cnodes = []
for t in range(len(tris_g)):
    if t in cnode or cell_of[t] is None: continue
    cell = cell_of[t]; st = [t]; cnode[t] = len(cnodes); members = [t]
    while st:
        u = st.pop()
        for v in G[u]:
            if v not in cnode and cell_of[v] == cell:
                cnode[v] = len(cnodes); st.append(v); members.append(v)
    mx = sum(tris_g[m]['c'][0] for m in members) / len(members)
    mz = sum(tris_g[m]['c'][1] for m in members) / len(members)
    rep = min(members, key=lambda m: (tris_g[m]['c'][0] - mx) ** 2 + (tris_g[m]['c'][1] - mz) ** 2)
    cnodes.append(dict(x=round(tris_g[rep]['c'][0], 2), z=round(tris_g[rep]['c'][1], 2), n=len(members)))
cedges = set()
for u, vs in G.items():
    for v in vs:
        if u not in cnode or v not in cnode: continue
        a, b = cnode[u], cnode[v]
        if a != b: cedges.add((min(a, b), max(a, b)))
cedges = sorted(cedges)
print('coarse nodes', len(cnodes), 'edges', len(cedges))

# ---------- write chunk files ----------
def rings_of(geom, prec=2):
    out = []
    for g in getattr(geom, 'geoms', [geom]):
        if not isinstance(g, Polygon) or g.is_empty or g.area < 0.05: continue
        out.append([[[round(x, prec), round(z, prec)] for x, z in list(r.coords)[:-1]]
                    for r in [g.exterior] + list(g.interiors)])
    return out

def lines_of(geom):
    out = []
    for g in getattr(geom, 'geoms', [geom]):
        if isinstance(g, LineString) and g.length > 0.3:
            out.append([[round(x, 2), round(z, 2)] for x, z in g.coords])
    return out

# lane markings: centre lines of two-way roads, lane separators of multi-lane one-ways
markings = []
for r in roads:
    if r['bridge']: continue
    if r['hw'] in ('service', 'living_street') or r['hwidth'] < 2.6: continue
    if not r['oneway'] and r['lanes'] >= 2:
        markings.append(dict(line=r['line'], kind='center' if r['major'] else 'dash'))
    elif r['oneway'] and r['lanes'] >= 2:
        for k in range(1, r['lanes']):
            off = r['line'].offset_curve(-r['hwidth'] + k * 2 * r['hwidth'] / r['lanes'])
            if not off.is_empty: markings.append(dict(line=off, kind='dash'))
mark_union_clip = []
for m in markings:
    g = m['line'].difference(crossing_poly.buffer(1.0))
    g = g.difference(major_closed.difference(major_carriage.buffer(-0.5))) if m['kind'] != 'dash' else g
    mark_union_clip.append((m['kind'], g))

os.makedirs(os.path.join(OUT, 'regions', REGION_ID, 'chunks'), exist_ok=True)
chunk_index = []
road_layers = dict(major=major_carriage, minor=minor_carriage.difference(major_closed), median=medians,
                   sidewalk=sidewalks, path=paths_poly, park=parks_poly.difference(major_closed).difference(minor_carriage),
                   water=water, parking=parking_poly.difference(major_closed),
                   compound=compound_poly.difference(major_closed).difference(minor_carriage))
for (i, j), n in nav.items():
    cb = box(*n['bounds'])
    inside = lambda x, z: chunk_of(x, z) == (i, j)
    data = dict(id='c_%d_%d' % (i, j), i=i, j=j, bounds=[round(v, 2) for v in n['bounds']])
    data['layers'] = {name: rings_of(g.intersection(cb)) for name, g in road_layers.items() if not g.is_empty}
    data['markings'] = [dict(kind=k, pts=pl) for k, g in mark_union_clip for pl in lines_of(g.intersection(cb))]
    data['crossings'] = [dict(a=[round(c['a'][0], 2), round(c['a'][1], 2)], b=[round(c['b'][0], 2), round(c['b'][1], 2)], w=c['w'])
                         for c in crossings if inside(*c['c'])]
    blds = []
    for b in buildings:
        c = b['poly'].centroid
        if not inside(c.x, c.y): continue
        o = dict(id=b['id'], kind=b['kind'], levels=b['levels'], name=b.get('name', ''),
                 poly=[[round(x, 2), round(z, 2)] for x, z in list(b['poly'].exterior.coords)[:-1]],
                 entrances=b.get('entrances', []), osm=b['osm'],
                 acc='interior-procedural' if 'interior' in b else 'exterior-only')
        for key in ('units', 'unitLevels', 'front', 'normal', 'depth', 'palette', 'tag', 'angle', 'length', 'width', 'center', 'interior'):
            if key in b: o[key] = b[key]
        if o.get('front'): o['front'] = [[round(v, 2) for v in p] for p in o['front']]
        if o.get('normal'): o['normal'] = [round(v, 4) for v in o['normal']]
        blds.append(o)
    data['buildings'] = blds
    data['trees'] = [t for t in trees if inside(t[0], t[1])]
    data['poles'] = [p for p in poles if inside(p[0], p[1])]
    data['wires'] = [w for w in wires if inside(w[0], w[1])]
    data['pillars'] = [list(p) for p in pillars if inside(*p)]
    data['viaduct'] = [pl for v in viaduct for pl in lines_of(v.intersection(cb))]
    data['elevated'] = [dict(kind=e['kind'], pts=pl) for e in elevated for pl in lines_of(e['line'].intersection(cb))]
    if rest and inside(rest['x'], rest['z']): data['pavilion'] = [round(rest['x'], 2), round(rest['z'], 2)]
    data['nav'] = dict(v=[c for p in n['v'] for c in p], t=[c for tri in n['t'] for c in tri], ty=n['ty'])
    fn = 'c_%d_%d.json' % (i, j)
    with open(os.path.join(OUT, 'regions', REGION_ID, 'chunks', fn), 'w') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    chunk_index.append(dict(id=data['id'], i=i, j=j, file='chunks/' + fn, tris=len(n['t']), buildings=len(blds)))

# landmark LOD (always loaded, visible from far away)
landmarks = []
if tower:
    c = tower['poly'].centroid
    landmarks.append(dict(id='tower', kind='tower', x=round(c.x, 2), z=round(c.y, 2), height=179.5, building=tower['id']))
if station:
    c = station['poly'].centroid
    landmarks.append(dict(id='bts', kind='station', x=round(c.x, 2), z=round(c.y, 2), building=station['id']))


# ---------- traffic lanes (ขับชิดซ้าย) ----------
LANES = []
def offset_line(pts, d):
    """offset polyline to the driver's LEFT by d metres (left of direction (dx,dz) is (dz,-dx) in x-east/z-south)"""
    out = []
    for k_ in range(len(pts)):
        a_ = pts[max(0, k_ - 1)]; b_ = pts[min(len(pts) - 1, k_ + 1)]
        dx, dz = b_[0] - a_[0], b_[1] - a_[1]; L_ = math.hypot(dx, dz) or 1
        out.append((pts[k_][0] + dz / L_ * d, pts[k_][1] - dx / L_ * d))
    return out
_ncount = collections.Counter(ref for r in roads for ref in set(r['refs']))
for r in roads:
    if r['bridge'] or r['hw'] == 'service': continue
    cs_all = list(r['line'].coords)
    cuts = [0]
    if len(cs_all) == len(r['refs']):
        cuts += [k_ for k_ in range(1, len(cs_all) - 1) if _ncount[r['refs'][k_]] >= 2]     # split at junction nodes
    cuts.append(len(cs_all) - 1)
    for c0, c1 in zip(cuts[:-1], cuts[1:]):
        piece = LineString(cs_all[c0:c1 + 1])
        g_ = piece.intersection(WORLD.buffer(40))
        for ln in getattr(g_, 'geoms', [g_]):
            if not isinstance(ln, LineString) or ln.length < 4: continue
            pts = list(ln.coords)
            lw = 2 * r['hwidth'] / max(1, r['lanes'])
            speed = 9.0 if r['hw'] == 'trunk' else 7.0 if r['major'] else 5.0
            kind = 'major' if r['major'] else 'minor'
            if r['oneway']:
                for k_ in range(max(1, r['lanes'])):
                    off = r['hwidth'] - lw * (k_ + 0.5)          # leftmost lane first
                    LANES.append(dict(pts=offset_line(pts, off), road=r['name'], speed=speed, kind=kind))
            else:
                LANES.append(dict(pts=offset_line(pts, lw / 2 if r['lanes'] > 1 else r['hwidth'] / 2), road=r['name'], speed=speed, kind=kind))
                LANES.append(dict(pts=offset_line(pts[::-1], lw / 2 if r['lanes'] > 1 else r['hwidth'] / 2), road=r['name'], speed=speed, kind=kind))
for k_, l_ in enumerate(LANES): l_['id'] = k_
for a_ in LANES:
    ea = a_['pts'][-1]; pa = a_['pts'][-2]; ha = math.atan2(ea[0] - pa[0], ea[1] - pa[1])
    nxt = []
    for b_ in LANES:
        if b_ is a_: continue
        sb = b_['pts'][0]; qb = b_['pts'][1]
        if math.dist(ea, sb) > 12: continue
        hb = math.atan2(qb[0] - sb[0], qb[1] - sb[1]); dh = abs((hb - ha + math.pi) % (2 * math.pi) - math.pi)
        if dh < math.radians(110): nxt.append(b_['id'])
    a_['next'] = nxt
# ---------- traffic signals (สัญญาณไฟจราจร) at OSM highway=traffic_signals nodes ----------
SIG_NODES = [(nid, nodes[nid]) for nid, t in ntags.items() if t.get('highway') == 'traffic_signals' and nid in nodes and WORLD.buffer(-20).contains(Point(nodes[nid]))]
SIGNALS = []
_used = set()
for nid, p0 in SIG_NODES:
    if nid in _used: continue
    grp = [(m, q) for m, q in SIG_NODES if math.dist(q, p0) < 40]
    for m, _ in grp: _used.add(m)
    cx = sum(q[0] for _, q in grp) / len(grp); cz = sum(q[1] for _, q in grp) / len(grp)
    SIGNALS.append(dict(id=len(SIGNALS), osm=['node/' + m for m, _ in grp], x=cx, z=cz, pts=[q for _, q in grp], stops=[], heads=[]))
def _lane_s(pts):
    cum = [0.0]
    for k_ in range(1, len(pts)): cum.append(cum[-1] + math.dist(pts[k_ - 1], pts[k_]))
    return cum
for sg in SIGNALS:
    ref = None
    for l_ in LANES:
        pts = l_['pts']; cum = _lane_s(pts); ln_ = LineString(pts)
        best = None
        for q in sg['pts']:
            d_ = ln_.distance(Point(q))
            if d_ < 13 and (best is None or ln_.project(Point(q)) < best[1]): best = (d_, ln_.project(Point(q)))
        if best is None: continue
        s_stop = best[1] - 13.0                       # stop line ~13 m before the signal node (junction box)
        if s_stop < 3: continue
        P_ = ln_.interpolate(s_stop); Q_ = ln_.interpolate(s_stop + 1.0)
        h_ = math.atan2(Q_.x - P_.x, Q_.y - P_.y)
        if ref is None: ref = h_
        ph = 0 if abs(math.cos(h_ - ref)) > 0.70 else 1
        sg['stops'].append(dict(lane=l_['id'], s=round(s_stop, 2), phase=ph, x=round(P_.x, 2), z=round(P_.y, 2), h=round(h_, 3)))
    # signal heads: one pole per approach on the kerb side (left of the driver), facing the drivers
    seen = []
    for st_ in sg['stops']:
        if any(math.dist((st_['x'], st_['z']), q) < 8 for q in seen): continue
        seen.append((st_['x'], st_['z']))
        h_ = st_['h']; dx, dz = math.sin(h_), math.cos(h_)
        lx, lz = dz, -dx                             # left of the driver
        sg['heads'].append(dict(x=round(st_['x'] + lx * 4.2, 2), z=round(st_['z'] + lz * 4.2, 2), h=round(h_ + math.pi, 3), phase=st_['phase']))
    # pedestrian heads on signalised zebra crossings within 45 m: walk when the crossed road is red
    sg['peds'] = []
    for ci, c in enumerate(crossings):
        if math.dist(c['c'], (sg['x'], sg['z'])) > 45: continue
        tx, tz = c['dir']; h_ = math.atan2(tx, tz)
        ph = 0 if ref is None or abs(math.cos(h_ - ref)) > 0.70 else 1
        sg['peds'].append(dict(crossing=ci, phase=ph, a=[round(c['a'][0], 2), round(c['a'][1], 2)], b=[round(c['b'][0], 2), round(c['b'][1], 2)]))
log('signals', [(sg['osm'], len(sg['stops']), len(sg['heads']), len(sg['peds'])) for sg in SIGNALS])
SIGNALS_OUT = [dict(id=sg['id'], osm=sg['osm'], x=round(sg['x'], 2), z=round(sg['z'], 2), stops=sg['stops'], heads=sg['heads'], peds=sg['peds'],
                    cycle=dict(green=[24, 20], yellow=3, allRed=2, note='รอบไฟเป็นค่าสมมติ (ไม่มีข้อมูลจังหวะไฟจริง)')) for sg in SIGNALS if sg['stops']]
# ---------- รถเมล์: เส้นทางจาก OSM route=bus relation + ป้ายจริง (platform) ในแผนที่ ----------
BUSES = []
def _chain(member_ways):
    """ต่อ way ตามลำดับใน relation ให้เป็นเส้นต่อเนื่อง (กลับทิศ way ตามปลายที่ต่อกัน) — คืนชิ้นที่ยาวที่สุดในแผนที่"""
    pieces = []; cur = []
    for wid_ in member_ways:
        if wid_ not in ways: 
            if cur: pieces.append(cur); cur = []
            continue
        pts = list(ways[wid_]['pts'])
        if not cur: cur = pts; continue
        if math.dist(cur[-1], pts[0]) < 1: cur += pts[1:]
        elif math.dist(cur[-1], pts[-1]) < 1: cur += pts[::-1][1:]
        elif len(cur) == len(ways[member_ways[member_ways.index(wid_) - 1]]['pts']) and math.dist(cur[0], pts[0]) < 1: cur = cur[::-1] + pts[1:]
        elif len(cur) == len(ways[member_ways[member_ways.index(wid_) - 1]]['pts']) and math.dist(cur[0], pts[-1]) < 1: cur = cur[::-1] + pts[::-1][1:]
        else: pieces.append(cur); cur = pts
    if cur: pieces.append(cur)
    best = None
    for pc in pieces:
        g = LineString(pc).intersection(WORLD.buffer(-8))
        for ln in getattr(g, 'geoms', [g]):
            if isinstance(ln, LineString) and (best is None or ln.length > best.length): best = ln
    return best
for rid_ in CFG['bus_rels']:
    rel = next((r_ for r_ in rels if r_['id'] == rid_), None)
    if rel is None: continue
    line = _chain([ref for typ, ref, role in rel['members'] if typ == 'way' and role in ('', 'forward', 'backward')])
    if line is None or line.length < 150: print('bus route too short in map', rid_); continue
    pts = offset_line(list(line.coords), 1.7)            # ชิดซ้าย
    L_ = LineString(pts); stops = []
    for typ, ref, role in rel['members']:
        if typ != 'node' or ref not in nodes: continue
        nt_ = ntags.get(ref, {})
        if not (nt_.get('highway') == 'bus_stop' or nt_.get('public_transport') == 'platform' or role.startswith('platform') or role == 'bus_stop'): continue
        q = Point(nodes[ref]); d_ = L_.distance(q)
        if d_ > 25 or not WORLD.buffer(-8).contains(q): continue
        sx = L_.project(q); bp = snap_walk(nodes[ref], 10)
        if not bp: continue
        stops.append(dict(id='node/' + ref, name=ntags.get(ref, {}).get('name') or 'ป้ายรถเมล์ (ไม่มีชื่อใน OSM)', s=round(sx, 1), x=round(bp[0], 2), z=round(bp[1], 2), stopAt=[round(v, 2) for v in L_.interpolate(sx).coords[0]]))
    if len(stops) < 2:
        # relation ไม่มีสมาชิกป้ายในไฟล์ → ใช้จุด highway=bus_stop จาก OSM ที่อยู่ห่างเส้นทางไม่เกิน 25 ม. ฝั่งเดียวกับทิศรถ (ชิดซ้าย)
        stops = []
        for ref, nt_ in ntags.items():
            if nt_.get('highway') != 'bus_stop': continue
            q = Point(nodes[ref]); d_ = L_.distance(q)
            if d_ > 25 or not WORLD.buffer(-8).contains(q): continue
            sx = L_.project(q); a_ = L_.interpolate(max(0, sx - 1)); b_ = L_.interpolate(min(L_.length, sx + 1))
            if ((b_.x - a_.x) * (q.y - a_.y) - (b_.y - a_.y) * (q.x - a_.x)) > 0: continue     # stop must be on the kerb side (left of travel)
            bp = snap_walk(nodes[ref], 10)
            if not bp: continue
            stops.append(dict(id='node/' + ref, name=nt_.get('name') or 'ป้ายรถเมล์ (ไม่มีชื่อใน OSM)', s=round(sx, 1), x=round(bp[0], 2), z=round(bp[1], 2), stopAt=[round(v, 2) for v in L_.interpolate(sx).coords[0]]))
    stops.sort(key=lambda st: st['s'])
    if len(stops) < 2: print('bus: fewer than 2 stops in map', rid_); continue
    BUSES.append(dict(id='bus' + rid_, ref=rel['tags'].get('ref', ''), name=rel['tags'].get('name', ''), osm='relation/' + rid_,
                      pts=[[round(x_, 2), round(z_, 2)] for x_, z_ in pts], len=round(L_.length), stops=stops,
                      note='เส้นทางและป้ายจาก OSM · ความถี่รถ ความเร็ว และค่าโดยสารเป็นค่าตัวอย่าง · ในเกมวิ่งเฉพาะช่วงที่อยู่ในแผนที่'))
log('buses', [(b_['name'], b_['len'], [s_['name'] for s_ in b_['stops']]) for b_ in BUSES])
LANES_OUT = [dict(id=l_['id'], pts=[[round(x_, 2), round(z_, 2)] for x_, z_ in l_['pts']], next=l_['next'], speed=l_['speed'], road=l_['road'], kind=l_['kind']) for l_ in LANES]
CROSS_OUT = [[round(c['a'][0], 2), round(c['a'][1], 2), round(c['b'][0], 2), round(c['b'][1], 2), c['w']] for c in crossings]
log('lanes', len(LANES_OUT), 'with next', sum(1 for l_ in LANES_OUT if l_['next']))
# ---------- transport: player vehicles (fictional) and a tuk-tuk / motorbike-taxi stand near BTS ----------
_start = (dests[0]['approach'][0], dests[0]['approach'][1])
TRANSPORT = dict(parked=[], stand=None, note='รถของผู้เล่นและวินมอเตอร์ไซค์/ตุ๊กตุ๊กเป็นของสมมติในเกม (ไม่ได้อ้างอิงจุดจอดจริง) · ค่าโดยสารเป็นราคาตัวอย่าง')
def _road_heading(pt):
    best = None
    for r in roads:
        d_ = r['line'].distance(Point(pt))
        if best is None or d_ < best[0]: best = (d_, r)
    ln_ = best[1]['line']; s_ = ln_.project(Point(pt)); a_ = ln_.interpolate(max(0, s_ - 1)); b_ = ln_.interpolate(min(ln_.length, s_ + 1))
    return math.atan2(b_.x - a_.x, b_.y - a_.y)
_drive = unary_union([major_carriage, minor_carriage, parking_poly]).difference(medians)
_pk = [g for g in getattr(parking_poly, 'geoms', [parking_poly]) if isinstance(g, Polygon) and g.buffer(-2.6).area > 4]
if _pk:
    g = min(_pk, key=lambda g: g.distance(Point(_start)))
    inner = g.buffer(-2.6); q = shapely.ops.nearest_points(inner, Point(_start))[0]
    mrr = g.minimum_rotated_rectangle; cs = list(mrr.exterior.coords)
    e = max(((cs[k], cs[k + 1]) for k in range(4)), key=lambda e_: math.dist(*e_))
    TRANSPORT['parked'].append(dict(id='car', kind='car', name='รถเก๋งของคุณ', x=round(q.x, 2), z=round(q.y, 2), h=round(math.atan2(e[1][0] - e[0][0], e[1][1] - e[0][1]) + math.pi / 2, 3)))
# motorbike: on a minor-road lane near the BTS stairs with >= 30 m of clear, drivable lane ahead (keep left)
_drv_in = _drive.buffer(-0.9); shapely.prepare(_drv_in)
_cands = []
for l_ in LANES:
    if l_['kind'] != 'minor': continue
    ln_ = LineString(l_['pts'])
    for s0 in range(0, int(ln_.length) - 30, 3):
        p0 = ln_.interpolate(s0)
        d0 = math.dist((p0.x, p0.y), _start)
        if d0 > 120: continue
        if all(_drv_in.contains(ln_.interpolate(s0 + k_)) for k_ in range(0, 31, 2)):
            q1 = ln_.interpolate(s0 + 1)
            _cands.append((d0, p0, math.atan2(q1.x - p0.x, q1.y - p0.y)))
if _cands:
    d0, q, h_ = min(_cands, key=lambda c: c[0])
    TRANSPORT['parked'].append(dict(id='moto', kind='moto', name='มอเตอร์ไซค์ของคุณ', x=round(q.x, 2), z=round(q.y, 2), h=round(h_, 3)))
# stand: a sidewalk point next to a major-road lane, closest to the BTS stairs
_lp = [(l_['id'], k_, p_) for l_ in LANES for k_, p_ in enumerate(l_['pts'])]
_best = None
for cand in [shapely.ops.nearest_points(walk_in05, Point(_start[0] + dx, _start[1] + dz))[0] for dx in range(-30, 31, 3) for dz in range(-30, 31, 3)]:
    if not walk_in05.contains(cand) or _int_b.contains(cand): continue
    d_lane = min((math.dist(p_, (cand.x, cand.y)), lid) for lid, _, p_ in _lp)
    if d_lane[0] > 9: continue
    sc_ = math.dist((cand.x, cand.y), _start) + d_lane[0] * 2
    if _best is None or sc_ < _best[0]: _best = (sc_, cand, d_lane[1])
if _best:
    TRANSPORT['stand'] = dict(x=round(_best[1].x, 2), z=round(_best[1].y, 2), name='วินมอเตอร์ไซค์ / ตุ๊กตุ๊ก (จุดสมมติ)', lane=_best[2])
log('transport', TRANSPORT)
os.makedirs(os.path.join(OUT, 'regions', REGION_ID, 'interiors'), exist_ok=True)
if 'station' in INT_BY_ID:
    _it = INT_BY_ID['station']; _tr = []
    for v in viaduct:
        g = v.intersection(_it.fp.buffer(90))
        for l in getattr(g, 'geoms', [g]):
            if isinstance(l, LineString) and l.length > 40: _tr.append([[round(x_, 2), round(z_, 2)] for x_, z_ in l.coords])
    _it.station['tracks'] = _tr; _it.station['trackY'] = 10.0
    _it.station['note'] = 'ขบวนรถไฟเป็นภาพจำลองที่จอดรับส่งตามรอบสมมติ · ขึ้นรถไฟไป' + ('ย่านสำโรงได้ (ข้ามเวลาไปที่สถานีสำโรง)' if AREA == 'paknam' else 'ย่านปากน้ำได้ (ข้ามเวลาไปที่สถานีปากน้ำ)')
INT_SUMMARY = []
for it in INTERIORS:
    ex = it.export()
    fp_w = it.f.geom_w(it.fp)
    minx_, minz_, maxx_, maxz_ = fp_w.bounds
    tiles = []
    for key, n in INT_TILES.items():
        if not key.startswith('I:%s:' % it.id): continue
        tiles.append(dict(key=key, level=n['level'], v=[c for (x_, z_), y_ in zip(n['v'], n['y']) for c in (x_, y_, z_)],
                          t=[c for tri in n['t'] for c in tri], ty=n['ty']))
    seams = [dict(a=sm['a'], b=sm['b'], y=sm['y'], tiles=[k_[2:] if k_.startswith('C:') else k_ for k_ in sm['tiles']])
             for sm in INT_SEAMS if any(k_.startswith('I:%s:' % it.id) for k_ in sm['tiles'])]
    links = [{k_: v_ for k_, v_ in ln.items() if not k_.startswith('_')} for ln in INT_LINKS if ln['id'] == it.id and ln['_ok']]
    data = dict(id=it.id, building=it.building, name=it.name, kind=it.kind,
                accuracy='procedural', accuracyText='Procedural Interior — พื้นที่ภายในจำลองตามขนาดและประเภทอาคาร ไม่ได้มาจากแบบแปลนจริง',
                source=it.meta, levels=it.n, accessible=it.accessible, ys=[round(y_, 3) for y_ in it.ys], heights=it.fh,
                footprint=[[round(x_, 3), round(z_, 3)] for x_, z_ in list(fp_w.exterior.coords)[:-1]],
                bbox=[round(minx_, 2), round(minz_, 2), round(maxx_, 2), round(maxz_, 2)],
                nav=dict(tiles=tiles, seams=seams, links=links), **ex)
    fn = 'interiors/%s.json' % it.id
    with open(os.path.join(OUT, 'regions', REGION_ID, fn), 'w') as f_:
        json.dump(data, f_, ensure_ascii=False, separators=(',', ':'))
    INT_SUMMARY.append(dict(id=it.id, building=it.building, name=it.name, kind=it.kind, file=fn, bbox=data['bbox'],
                            center=[round((minx_ + maxx_) / 2, 2), round((minz_ + maxz_) / 2, 2)], levels=it.n, accessible=it.accessible,
                            accuracy='procedural', source=it.meta))
region = dict(
    id=REGION_ID, name=CFG['name'], province='สมุทรปราการ', version=1, bbox=CFG['bbox'],
    origin=dict(lat=LAT0, lon=LON0), metresPerDeg=dict(lat=MLAT, lon=MLON),
    chunkSize=CHUNK, grid=dict(x0=X0, z0=Z0, nx=GX, nz=GZ), agentRadius=AGENT_R,
    walkTypes=[dict(id=i, name=t[0], cost=t[2], height=t[3]) for i, t in enumerate(walk_types)],
    chunks=chunk_index, destinations=[{k: v for k, v in d.items() if not k.startswith('_')} for d in dests],
    start=dict(x=dests[0]['approach'][0], z=dests[0]['approach'][1], dest=dests[0]['id']),
    coarse=dict(cell=CELL, nodes=[[n['x'], n['z']] for n in cnodes], edges=[list(e) for e in cedges]),
    landmarks=landmarks,
    interiors=INT_SUMMARY, interiorReport=INT_REPORT, lanes=LANES_OUT, crossings=CROSS_OUT, signals=SIGNALS_OUT, transport=TRANSPORT,
    buses=BUSES,
    ferries=[{k_: ([[round(a_, 2), round(b_, 2)] for a_, b_ in v_] if k_ in ('rAB', 'rBA') else {kk: ([round(q, 2) for q in vv] if kk == 'dock' else round(vv, 2) if isinstance(vv, float) else vv) for kk, vv in v_.items()} if k_ in ('a', 'b') else v_) for k_, v_ in f.items() if not k_.startswith('_')} for f in FERRIES if f.get('_ok')],
    chedi=CHEDI,
    attribution=dict(text='© OpenStreetMap contributors', license='ODbL 1.0',
                     url='https://www.openstreetmap.org/copyright',
                     note='ถนน ขอบเขตอาคาร สวน แหล่งน้ำ ทางรถไฟฟ้า และจุด POI มาจาก OpenStreetMap; ตึกแถวเติม ต้นไม้ เสาไฟ และทางม้าลายส่วนใหญ่สร้างตามกฎในโปรแกรม'),
    stats=dict(osmBuildings=sum(1 for b in buildings if b['osm']), generatedBuildings=sum(1 for b in buildings if not b['osm']),
               crossings=len(crossings), navTriangles=len(tris_g), walkableM2=round(walk_free.area)),
    offlinePathReport=report,
)
with open(os.path.join(OUT, 'regions', REGION_ID, 'region.json'), 'w') as f:
    json.dump(region, f, ensure_ascii=False, separators=(',', ':'))

# ---------- country index ----------
ne = json.load(open(os.path.join(ROOT, 'tools', 'ne_countries.geojson')))
th = next(f for f in ne['features'] if f['properties'].get('ADM0_A3') == 'THA')
geom = shapely.geometry.shape(th['geometry']).simplify(0.03)
outline = [[[round(x, 3), round(y, 3)] for x, y in g.exterior.coords] for g in getattr(geom, 'geoms', [geom]) if g.area > 0.01]
country = dict(
    id='TH', name='ประเทศไทย', outline=outline,
    outlineSource='Natural Earth (public domain)',
    cities=[
        dict(id='bangkok', name='กรุงเทพมหานคร', lat=13.7563, lon=100.5018, status='planned'),
        dict(id='paknam', name='ปากน้ำ สมุทรปราการ', lat=13.6005, lon=100.5975, status='detailed', region='regions/paknam/region.json'),
        dict(id='bangpu', name='บางปู สมุทรปราการ', lat=13.5382, lon=100.6188, status='detailed', region='regions/bangpu/region.json',
             note='รอบวิทยาลัยเทคนิคสมุทรปราการ'),
        dict(id='samrong', name='สำโรง สมุทรปราการ', lat=13.6465, lon=100.5955, status='detailed', region='regions/samrong/region.json',
             note='รอบสถานี BTS สำโรง'),
        dict(id='phrapradaeng', name='พระประแดง สมุทรปราการ', lat=13.659, lon=100.534, status='detailed', region='regions/phrapradaeng/region.json',
             note='ตัวเมืองพระประแดงริมแม่น้ำเจ้าพระยา'),
        dict(id='ayutthaya', name='พระนครศรีอยุธยา', lat=14.3532, lon=100.5684, status='planned'),
        dict(id='chiangmai', name='เชียงใหม่', lat=18.7883, lon=98.9853, status='planned'),
        dict(id='khonkaen', name='ขอนแก่น', lat=16.4419, lon=102.8360, status='planned'),
        dict(id='phuket', name='ภูเก็ต', lat=7.8804, lon=98.3923, status='planned'),
        dict(id='songkhla', name='หาดใหญ่ สงขลา', lat=7.0086, lon=100.4747, status='planned'),
    ],
    links=[['bangkok', 'samrong', 'BTS สายสุขุมวิท'], ['samrong', 'paknam', 'BTS สายสุขุมวิท'], ['paknam', 'bangpu', 'ถนนสุขุมวิท'], ['samrong', 'bangpu', 'ถนนสุขุมวิท'], ['samrong', 'phrapradaeng', 'ถนนปู่เจ้าสมิงพราย'], ['bangkok', 'ayutthaya', 'รถไฟ'], ['ayutthaya', 'chiangmai', 'รถไฟ'],
           ['bangkok', 'khonkaen', 'รถไฟ'], ['bangkok', 'songkhla', 'รถไฟ'], ['songkhla', 'phuket', 'ถนน']],
)
with open(os.path.join(OUT, 'country.json'), 'w') as f:
    json.dump(country, f, ensure_ascii=False, separators=(',', ':'))
print('done')

if os.environ.get('DEBUG_PLOT'):
    exec(open(os.path.join(ROOT, 'tools', 'debug_plot.py')).read())
if os.environ.get('DEBUG_INT'):
    exec(open(os.path.join(ROOT, 'tools', 'debug_interior.py')).read())

if os.environ.get('DEBUG_INT2'):
    exec(open('/tmp/dbg_int.py').read())
