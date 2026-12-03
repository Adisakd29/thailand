#!/usr/bin/env python3
"""Whole-province layer for Samut Prakan, from OpenStreetMap data only (ODbL).

  python3 tools/province/build_province.py   ->  public/data/province/

Inputs
  tools/province/decoded/*.ndjson   OSM features (Protomaps basemap build, zoom 15) decoded by decode_tiles.mjs
  tools/province/boundaries/*.osm   OSM relations: province 1908815 and its six districts (API 0.6 /relation/<id>/full)
Projection
  transverse Mercator on the WGS84 ellipsoid centred on the province (k0 = 1): scale error < 0.002 % over the province,
  so distances in the game equal ground distances (as in Google Maps' measure tool)
Outputs
  province.json   boundary, districts, places, named POIs, detailed walkable areas, tile index, stats, notes
  overview.json   simplified major roads / water / land for the map screen
  graph.json      drivable road graph (OSM highway centre lines, topology from shared vertices), with names and kinds
  tiles/<i>_<j>.json  1 km tiles: buildings (footprint + height), roads, water, land use
Nothing is invented: features absent from OSM are not drawn. Building heights come from OSM height/levels when present,
otherwise an estimate by size (flagged per building).
"""
import json, math, os, glob, collections, xml.etree.ElementTree as ET
from pyproj import Transformer
from shapely.geometry import Polygon, MultiPolygon, LineString, Point, box, shape
from shapely.ops import unary_union, polygonize, linemerge
from shapely.prepared import prep
from shapely import STRtree

LAT0, LON0 = 13.60, 100.70
TILE = 1000.0
OUT = 'public/data/province'
SRC = 'tools/province/decoded'
tr = Transformer.from_crs('EPSG:4326', f'+proj=tmerc +lat_0={LAT0} +lon_0={LON0} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs', always_xy=True)
inv = Transformer.from_crs(f'+proj=tmerc +lat_0={LAT0} +lon_0={LON0} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs', 'EPSG:4326', always_xy=True)

def P(lonlat):   # -> game coords (x east, z south)
    xs, ys = tr.transform([p[0] for p in lonlat], [p[1] for p in lonlat])
    return [(x, -y) for x, y in zip(xs, ys)]

def rnd(v, k=1): return round(v, k)

# ---------- boundaries ----------
def relation_polygon(fn):
    r = ET.parse(fn).getroot()
    nodes = {n.get('id'): (float(n.get('lon')), float(n.get('lat'))) for n in r.findall('node')}
    ways = {w.get('id'): [nd.get('ref') for nd in w.findall('nd')] for w in r.findall('way')}
    rel = r.find('relation'); tags = {t.get('k'): t.get('v') for t in rel.findall('tag')}
    lines = []
    for m in rel.findall('member'):
        if m.get('type') == 'way' and m.get('role') in ('outer', '') and m.get('ref') in ways:
            pts = [nodes[x] for x in ways[m.get('ref')] if x in nodes]
            if len(pts) > 1: lines.append(LineString(P(pts)))
    polys = list(polygonize(unary_union(lines)))
    return unary_union(polys), tags

prov, ptags = relation_polygon('tools/province/boundaries/1908815.osm')
print('province', ptags.get('name'), round(prov.area / 1e6, 1), 'km² (incl. the sea part of the boundary)')
districts = []
for fn in sorted(glob.glob('tools/province/boundaries/*.osm')):
    if fn.endswith('1908815.osm'): continue
    g, t = relation_polygon(fn)
    districts.append(dict(id=os.path.basename(fn)[:-4], name=t.get('name'), en=t.get('name:en'), poly=g))
    print('district', t.get('name'), round(g.area / 1e6, 1), 'km²')

# land inside the province (OSM 'earth' polygons = land), used for the ground and to drop sea
earth = []
for line in open(f'{SRC}/earth.ndjson'):
    r = json.loads(line)
    for poly in r.get('g', []):
        try: earth.append(Polygon(P(poly[0]), [P(h) for h in poly[1:]]).buffer(0))
        except Exception: pass
land_all = unary_union(earth).buffer(0.5).buffer(-0.5)
land = land_all.intersection(prov)
print('land in province', round(land.area / 1e6, 1), 'km²')
# ground, water and land use are drawn 1.5 km past the boundary too (roads that leave the province would otherwise run over "sea");
# buildings, places and POIs stay inside the province
provM = prov.buffer(1500)
land_draw = land_all.intersection(provM)
provP = prep(prov.buffer(5))

# ---------- tiles ----------
tiles = collections.defaultdict(lambda: dict(b=[], r=[], w=[], l=[], g=[]))
def tkey(x, z): return (math.floor(x / TILE), math.floor(z / TILE))
def tile_box(k): return box(k[0] * TILE, k[1] * TILE, (k[0] + 1) * TILE, (k[1] + 1) * TILE)
def ring_out(coords, k):
    ox, oz = k[0] * TILE, k[1] * TILE
    return [[rnd(x - ox), rnd(z - oz)] for x, z in coords]

def add_polys(geom, layer, extra, simp=0.0):
    """clip polygons to the tiles they touch"""
    if geom.is_empty: return
    if simp: geom = geom.simplify(simp)
    x0, z0, x1, z1 = geom.bounds
    for i in range(math.floor(x0 / TILE), math.floor(x1 / TILE) + 1):
        for j in range(math.floor(z0 / TILE), math.floor(z1 / TILE) + 1):
            k = (i, j); c = geom.intersection(tile_box(k))
            for p in getattr(c, 'geoms', [c]):
                if isinstance(p, Polygon) and p.area > 2:
                    rings = [ring_out(list(p.exterior.coords)[:-1], k)] + [ring_out(list(h.coords)[:-1], k) for h in p.interiors]
                    tiles[k][layer].append([rings] + extra)

# ground (land) per tile
add_polys(land_draw, 'g', [], 0.8)

# buildings
EST_KIND = {}
nb = nb_h = 0
for line in open(f'{SRC}/buildings.ndjson'):
    r = json.loads(line)
    if r.get('kind') not in ('building', 'building_part'): continue
    for poly in r.get('g', []):
        pts = P(poly[0])
        if len(pts) < 3: continue
        c = (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
        if not provP.contains(Point(c)): continue
        try: pg = Polygon(pts).simplify(0.3)
        except Exception: continue
        if pg.is_empty or pg.area < 4 or pg.geom_type != 'Polygon': continue
        h = r.get('height'); est = 0
        if h is None:
            # estimate: OSM has no height here. Small footprints = 1–2 storey houses, large = halls / factories
            a = pg.area; h = 3.5 if a < 25 else 6.5 if a < 150 else 8.0 if a < 1500 else 10.0; est = 1
        else: nb_h += 1
        mh = r.get('min_height', 0) or 0
        k = tkey(*c)
        tiles[k]['b'].append([ring_out(list(pg.exterior.coords)[:-1], k), rnd(float(h)), rnd(float(mh)), est])
        nb += 1
print('buildings', nb, 'with OSM height', nb_h)

# roads (all kinds for drawing) + drivable graph
WIDTH = {'motorway': 24, 'trunk': 20, 'primary': 14, 'secondary': 11, 'tertiary': 9, 'unclassified': 6, 'residential': 6, 'service': 4,
         'road': 6, 'motorway_link': 7, 'trunk_link': 7, 'primary_link': 7, 'secondary_link': 6.5, 'tertiary_link': 6, 'living_street': 5,
         'busway': 7, 'taxiway': 18, 'runway': 45}
KIND = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'link', 'path', 'rail', 'ferry', 'runway']
def kind_code(r):
    k, d = r.get('kind'), r.get('kind_detail') or ''
    if k == 'rail': return 9
    if k == 'ferry': return 10
    if k == 'aeroway': return 11
    if k == 'path': return 8
    if d.endswith('_link'): return 7
    if d in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary'): return KIND.index(d)
    if d == 'service': return 6
    return 5
names = []; name_idx = {}
def nid(n):
    if not n: return -1
    if n not in name_idx: name_idx[n] = len(names); names.append(n)
    return name_idx[n]
drive_lines = []
bridge_parts = []        # (LineString, kind code) of every road/rail bridge piece
road_pieces = []         # (tile key, LineString in world coords, width, kind, bridge) — heights are added once bridges are known
for line in open(f'{SRC}/roads.ndjson'):
    r = json.loads(line)
    kc = kind_code(r); d = r.get('kind_detail') or ''
    w = WIDTH.get(d, 3.0 if kc == 8 else 1.6 if kc == 9 else 0)
    if kc == 10: w = 0
    bridge = 1 if r.get('is_bridge') else 2 if r.get('is_tunnel') else 0
    for part in r['l']:
        pts = P(part)
        if len(pts) < 2: continue
        g = LineString(pts)
        if not provP.intersects(g): continue
        if kc <= 7: drive_lines.append((pts, kc, nid(r.get('name')), r.get('oneway') or 'no', bridge, r.get('name:en')))
        if bridge == 1: bridge_parts.append((g, kc))
        if w <= 0: continue
        x0, z0, x1, z1 = g.bounds
        for i in range(math.floor(x0 / TILE), math.floor(x1 / TILE) + 1):
            for j in range(math.floor(z0 / TILE), math.floor(z1 / TILE) + 1):
                k = (i, j); c = g.intersection(tile_box(k).buffer(w))
                for l in getattr(c, 'geoms', [c]):
                    if isinstance(l, LineString) and l.length > 0.5:
                        road_pieces.append((k, l.simplify(0.25), w, kc, bridge))
print('road pieces drivable', len(drive_lines))

# ---------- bridge deck heights (ESTIMATE) ----------
# OSM (as tiled here) marks bridges but has no deck height. All bridge pieces are joined into bridge networks (an elevated
# expressway with its ramps is one network). A network's "real ends" are where it comes down to ground roads; the deck rises
# from 0 there over a ramp of ~8 % to a height by road class and network length:
#   < 80 m (canal crossings) 2 m · motorway/trunk ≥ 300 m (elevated expressways) 12 m · primary/secondary ≥ 250 m 7 m · other 3–6 m
# These are estimates for the game view, not measured heights.
def deck_h(L, kc):
    if L < 80: return 2.0
    if kc <= 1 and L >= 300: return 12.0
    if kc <= 3 and L >= 250: return 7.0
    if kc <= 1: return 6.0
    return 4.0 if L > 150 else 3.0
BS = 1.0
bcell = {}; bpos = []; badj = collections.defaultdict(dict); bkind = {}
def bvid(x, z):
    ci, cj = round(x / BS), round(z / BS)
    for di in (-1, 0, 1):
        for dj in (-1, 0, 1):
            for v in bcell.get((ci + di, cj + dj), ()):
                if math.dist(bpos[v], (x, z)) <= BS: return v
    v = len(bpos); bpos.append((x, z)); bcell.setdefault((ci, cj), []).append(v); return v
bsegs = []
for g, kc in bridge_parts:
    ids = [bvid(x, z) for x, z in g.coords]
    for a, b in zip(ids, ids[1:]):
        if a == b: continue
        d = math.dist(bpos[a], bpos[b]); badj[a][b] = d; badj[b][a] = d; bsegs.append((a, b))
    for v in ids: bkind[v] = min(bkind.get(v, 9), kc)
# ramp ends that stop on the middle of another bridge segment: join them (split that segment)
bseg_geo = [LineString([bpos[a], bpos[b]]) for a, b in bsegs]; bst = STRtree(bseg_geo)
for v in [v for v in list(badj) if len(badj[v]) == 1]:
    pv = Point(bpos[v])
    for si in bst.query(pv.buffer(1.5)):
        a, b = bsegs[si]
        if v in (a, b) or b not in badj[a] or bseg_geo[si].distance(pv) > 1.5: continue
        da, db = math.dist(bpos[v], bpos[a]), math.dist(bpos[v], bpos[b])
        badj[v][a] = da; badj[a][v] = da; badj[v][b] = db; badj[b][v] = db; break
# components, their length and class
comp_of = {}; comps = []
for s0 in badj:
    if s0 in comp_of: continue
    stack = [s0]; comp_of[s0] = len(comps); members = []
    while stack:
        u = stack.pop(); members.append(u)
        for w_ in badj[u]:
            if w_ not in comp_of: comp_of[w_] = len(comps); stack.append(w_)
    L = sum(d for u in members for d in badj[u].values()) / 2
    comps.append((L, min(bkind.get(u, 9) for u in members)))
# distance from each bridge vertex to the nearest real end (degree-1 vertex), multi-source Dijkstra
import heapq
dist = {v: 0.0 for v in badj if len(badj[v]) == 1}
pq = [(0.0, v) for v in dist]; heapq.heapify(pq)
while pq:
    d, u = heapq.heappop(pq)
    if d > dist.get(u, 1e18): continue
    for w_, l in badj[u].items():
        if d + l < dist.get(w_, 1e18): dist[w_] = d + l; heapq.heappush(pq, (d + l, w_))
bh = {}
for v in badj:
    L, kc = comps[comp_of[v]]; H = deck_h(L, kc); Rr = max(25.0, H / 0.08)
    u = min(1.0, dist.get(v, L / 2) / Rr); bh[v] = H * u * u * (3 - 2 * u)
bseg_all = [(a, b) for a in badj for b in badj[a] if a < b]
bseg_all_geo = [LineString([bpos[a], bpos[b]]) for a, b in bseg_all]; btree = STRtree(bseg_all_geo)
def bridge_y(x, z):
    pt = Point(x, z); best = None; bd = 1.3
    for i in btree.query(pt.buffer(1.3)):
        d = bseg_all_geo[i].distance(pt)
        if d < bd:
            bd = d; a, b = bseg_all[i]; L = bseg_all_geo[i].length or 1; t = bseg_all_geo[i].project(pt) / L
            best = bh[a] + (bh[b] - bh[a]) * t
    return round(best or 0.0, 2)
print('bridge networks', len(comps), 'elevated (deck >= 6 m)', sum(1 for L, kc in comps if deck_h(L, kc) >= 6), 'longest', round(max(L for L, _ in comps)), 'm')
for k, l, w, kc, br in road_pieces:
    rec = [ring_out(l.coords, k), w, kc, br]
    if br == 1: rec.append([bridge_y(x, z) for x, z in l.coords])
    tiles[k]['r'].append(rec)

# water + land use
LU = {'residential': 0, 'commercial': 1, 'retail': 1, 'industrial': 2, 'farmland': 3, 'meadow': 3, 'grass': 4, 'park': 4, 'garden': 4, 'recreation_ground': 4,
      'golf_course': 4, 'pitch': 4, 'playground': 4, 'wood': 5, 'forest': 5, 'scrub': 5, 'wetland': 6, 'grassland': 3, 'school': 7, 'hospital': 7, 'university': 7,
      'aerodrome': 8, 'railway': 2, 'cemetery': 4, 'sand': 9, 'beach': 9, 'pier': 10, 'pedestrian': 10, 'platform': 10}
for name, layer in (('water', 'w'), ('landuse', 'l')):
    for line in open(f'{SRC}/{name}.ndjson'):
        r = json.loads(line)
        if 'g' not in r: continue
        code = 0
        if layer == 'l':
            if r.get('kind') not in LU: continue
            code = LU[r['kind']]
        elif r.get('kind') in ('swimming_pool', 'fountain'): continue
        for poly in r['g']:
            try: pg = Polygon(P(poly[0]), [P(h) for h in poly[1:] if len(h) >= 3]).buffer(0)
            except Exception: continue
            pg = pg.intersection(provM)
            add_polys(pg, layer, [code] if layer == 'l' else [], 0.6)
    # water lines (canals, ditches drawn as ribbons)
for line in open(f'{SRC}/water.ndjson'):
    r = json.loads(line)
    if 'l' not in r: continue
    w = {'river': 20, 'canal': 8, 'ditch': 2.5, 'drain': 2.5, 'stream': 3}.get(r.get('kind'), 3)
    for part in r['l']:
        g = LineString(P(part))
        if not provP.intersects(g): continue
        add_polys(g.buffer(w / 2, cap_style=2).intersection(provM), 'w', [], 0.5)

# ---------- road graph ----------
SNAP = 0.9
cell = {}; parent = []; pos = []; posy = []
def find(a):
    while parent[a] != a: parent[a] = parent[parent[a]]; a = parent[a]
    return a
def vid(x, z, y=0.0):
    # a vertex up on a bridge deck (y > 0.5) must not join a road passing underneath: separate namespace
    ns = 1 if y > 0.5 else 0
    ci, cj = round(x / SNAP), round(z / SNAP)
    for di in (-1, 0, 1):
        for dj in (-1, 0, 1):
            for v in cell.get((ns, ci + di, cj + dj), ()):
                if abs(pos[v][0] - x) <= SNAP and abs(pos[v][1] - z) <= SNAP: return v
    v = len(pos); pos.append((x, z)); posy.append(y); parent.append(v); cell.setdefault((ns, ci, cj), []).append(v); return v
# T-junctions: the tile builder drops collinear vertices, so a side road often ends on the middle of a straight segment of the
# road it joins (OSM has a shared node there). Re-insert that vertex: endpoints within 1.5 m of another road's segment are snapped.
segs = []; seg_ref = []
for li, (pts, *_r) in enumerate(drive_lines):
    for k in range(len(pts) - 1):
        if pts[k] != pts[k + 1]: segs.append(LineString([pts[k], pts[k + 1]])); seg_ref.append((li, k))
tree = STRtree(segs)
ins = collections.defaultdict(list)
for li, (pts, kc, ni, ow, br, en) in enumerate(drive_lines):
    if br: continue                      # bridges/tunnels join only where OSM ends them on another road (their own end vertices)
    for e in (pts[0], pts[-1]):
        pe = Point(e)
        for si in tree.query(pe.buffer(1.5)):
            lj, k = seg_ref[si]
            if lj == li or drive_lines[lj][4]: continue
            sg = segs[si]; d = sg.distance(pe)
            if d > 1.5: continue
            t = sg.project(pe)
            if t < 0.05 or t > sg.length - 0.05: continue      # already at a vertex: the snapping below joins it
            q = sg.interpolate(t); ins[(lj, k)].append((t, (q.x, q.y)))
n_ins = sum(len(v) for v in ins.values())
for li in range(len(drive_lines)):
    pts = drive_lines[li][0]; out = []
    for k in range(len(pts)):
        out.append(pts[k])
        for t, q in sorted(ins.get((li, k), [])): out.append(q)
    drive_lines[li] = (out,) + tuple(drive_lines[li][1:])
print('T-junction vertices inserted', n_ins)
seqs = []
use = collections.Counter()
for pts, kc, ni, ow, br, en in drive_lines:
    ids = [vid(x, z, bridge_y(x, z) if br == 1 else 0.0) for x, z in pts]
    ids = [v for k, v in enumerate(ids) if k == 0 or v != ids[k - 1]]
    if len(ids) < 2: continue
    seqs.append((ids, kc, ni, ow, br))
    for k, v in enumerate(ids): use[v] += 2 if 0 < k < len(ids) - 1 else 1
nodes = {}; node_list = []
def node(v):
    if v not in nodes: nodes[v] = len(node_list); node_list.append(pos[v])
    return nodes[v]
edges = []
for ids, kc, ni, ow, br in seqs:
    start = 0
    for k in range(1, len(ids)):
        if k == len(ids) - 1 or use[ids[k]] > 2:
            seg = ids[start:k + 1]
            pts = [pos[v] for v in seg]
            L = sum(math.dist(pts[q], pts[q + 1]) for q in range(len(pts) - 1))
            if L > 0.3:
                a, b = node(seg[0]), node(seg[-1])
                if ow == '-1': a, b = b, a; pts = pts[::-1]
                inner = [[rnd(x), rnd(z)] for x, z in list(LineString(pts).simplify(0.3).coords)[1:-1]] if len(pts) > 2 else []
                if br == 1: inner = [[x, z, bridge_y(x, z)] for x, z in inner]
                edges.append([a, b, kc, ni, 1 if ow in ('yes', '-1') else 0, br, round(L, 1), inner])
            start = k
# largest connected component (ignoring direction)
adj = collections.defaultdict(list)
for e in edges: adj[e[0]].append(e[1]); adj[e[1]].append(e[0])
comp = {}; best = None
for s in range(len(node_list)):
    if s in comp: continue
    stack = [s]; comp[s] = s; n_ = 0
    while stack:
        u = stack.pop(); n_ += 1
        for v in adj[u]:
            if v not in comp: comp[v] = s; stack.append(v)
    if best is None or n_ > best[1]: best = (s, n_)
main = best[0]
print('graph nodes', len(node_list), 'edges', len(edges), 'main component nodes', best[1])
node_y = {}
for v, i in nodes.items():
    if posy[v] > 0.05: node_y[i] = posy[v]
graph = dict(nodes=[[rnd(x), rnd(z)] for x, z in node_list], nodeY=node_y, edges=edges, names=names, kinds=KIND,
             main=[1 if comp.get(i) == main else 0 for i in range(len(node_list))],
             note='เส้นกลางถนนจาก OSM; จุดเชื่อมได้จากจุดยอดที่ใช้ร่วมกัน (ภายใน 0.9 ม.) — สะพาน/ทางด่วนเชื่อมเฉพาะที่ปลายสะพาน · ความสูงพื้นสะพาน (nodeY, จุดที่ 3 ของ inner) เป็นค่าประมาณ')

# ---------- places & POIs ----------
places = []
for line in open(f'{SRC}/places.ndjson'):
    r = json.loads(line)
    if 'p' not in r or not r.get('name'): continue
    x, z = P([r['p']])[0]
    if not provP.contains(Point(x, z)): continue
    places.append(dict(name=r['name'], en=r.get('name:en'), kind=r.get('kind_detail') or r.get('kind'), x=rnd(x), z=rnd(z)))
POI_KINDS = {'place_of_worship': 'วัด/ศาสนสถาน', 'school': 'โรงเรียน', 'college': 'วิทยาลัย', 'university': 'มหาวิทยาลัย', 'hospital': 'โรงพยาบาล', 'marketplace': 'ตลาด',
             'supermarket': 'ซูเปอร์มาร์เก็ต', 'mall': 'ห้าง', 'department_store': 'ห้าง', 'townhall': 'ที่ว่าการ/สำนักงาน', 'police': 'ตำรวจ', 'attraction': 'สถานที่ท่องเที่ยว',
             'museum': 'พิพิธภัณฑ์', 'park': 'สวนสาธารณะ', 'station': 'สถานี', 'fuel': 'ปั๊มน้ำมัน', 'hotel': 'โรงแรม', 'aerodrome': 'สนามบิน', 'ferry_terminal': 'ท่าเรือ',
             'pier': 'ท่าเรือ', 'post_office': 'ไปรษณีย์', 'fire_station': 'ดับเพลิง', 'zoo': 'สวนสัตว์', 'beach': 'ชายหาด', 'viewpoint': 'จุดชมวิว', 'stadium': 'สนามกีฬา'}
pois = []
for line in open(f'{SRC}/pois.ndjson'):
    r = json.loads(line)
    if 'p' not in r or not r.get('name') or r.get('kind') not in POI_KINDS: continue
    x, z = P([r['p']])[0]
    if not provP.contains(Point(x, z)): continue
    pois.append(dict(name=r['name'], en=r.get('name:en'), kind=r['kind'], label=POI_KINDS[r['kind']], x=rnd(x), z=rnd(z)))
print('places', len(places), 'pois', len(pois))

# ---------- detailed walkable areas (their own OSM bbox, see tools/build_region.py) ----------
AREAS = [('paknam', 'ย่านปากน้ำ', (100.585, 13.590, 100.605, 13.612), (13.6005, 100.5975)),
         ('bangpu', 'ย่านบางปู (วิทยาลัยเทคนิคสมุทรปราการ)', (100.604, 13.527, 100.634, 13.549), (13.5382, 100.6188)),
         ('samrong', 'ย่านสำโรง', (100.584, 13.637, 100.607, 13.656), (13.6465, 100.5955)),
         ('phrapradaeng', 'ย่านพระประแดง', (100.5252, 13.6518, 100.5428, 13.6662), (13.659, 100.534))]
areas = []
for id_, nm, bb, (la, lo) in AREAS:
    ring = P([(bb[0], bb[1]), (bb[2], bb[1]), (bb[2], bb[3]), (bb[0], bb[3])])
    cx, cz = P([(lo, la)])[0]
    areas.append(dict(id=id_, name=nm, ring=[[rnd(x), rnd(z)] for x, z in ring], x=rnd(cx), z=rnd(cz), lat=la, lon=lo))

# ---------- overview for the map screen ----------
ov_roads = collections.defaultdict(list)
for pts, kc, ni, ow, br, en in drive_lines:
    if kc <= 4 or kc == 7 and False: ov_roads[kc].append(LineString(pts))
ov = dict(roads={str(k): [[[rnd(x, 0), rnd(z, 0)] for x, z in l.coords] for l in getattr(linemerge(v), 'geoms', [linemerge(v)])] for k, v in ov_roads.items()},
          land=[[[rnd(x, 0), rnd(z, 0)] for x, z in p.exterior.coords] for p in getattr(land.simplify(25), 'geoms', [land.simplify(25)]) if p.area > 20000],
          boundary=[[[rnd(x, 0), rnd(z, 0)] for x, z in p.exterior.coords] for p in getattr(prov.simplify(20), 'geoms', [prov.simplify(20)])],
          districts=[dict(name=d['name'], rings=[[[rnd(x, 0), rnd(z, 0)] for x, z in p.exterior.coords] for p in getattr(d['poly'].simplify(25), 'geoms', [d['poly'].simplify(25)])]) for d in districts])
# simplify overview roads
for k in ov['roads']:
    ov['roads'][k] = [[[x, z] for x, z in LineString(l).simplify(6).coords] for l in ov['roads'][k] if len(l) >= 2]

# ---------- write ----------
os.makedirs(f'{OUT}/tiles', exist_ok=True)
for f in glob.glob(f'{OUT}/tiles/*.json'): os.remove(f)
index = []
for k, t in tiles.items():
    if not any(t.values()): continue
    json.dump(t, open(f'{OUT}/tiles/{k[0]}_{k[1]}.json', 'w'), ensure_ascii=False, separators=(',', ':'))
    index.append([k[0], k[1], len(t['b']), len(t['r'])])
x0, z0, x1, z1 = prov.bounds
meta = dict(id='province', name='จังหวัดสมุทรปราการ', en='Samut Prakan', osm='relation/1908815',
            origin=dict(lat=LAT0, lon=LON0), projection=f'+proj=tmerc +lat_0={LAT0} +lon_0={LON0} +k=1 +ellps=WGS84', tile=TILE, bounds=[rnd(x0), rnd(z0), rnd(x1), rnd(z1)],
            tiles=sorted(index), districts=[dict(id=d['id'], name=d['name'], en=d['en'], osm='relation/' + d['id'],
                                                  rings=[[[rnd(x, 0), rnd(z, 0)] for x, z in p.exterior.coords] for p in getattr(d['poly'].simplify(15), 'geoms', [d['poly'].simplify(15)])]) for d in districts],
            places=places, pois=pois, areas=areas,
            stats=dict(buildings=nb, buildingsWithOsmHeight=nb_h, roadEdges=len(edges), roadNodes=len(node_list), landKm2=round(land.area / 1e6, 1), tiles=len(index)),
            notes=['ข้อมูลทั้งหมดจาก OpenStreetMap (ODbL) ผ่านไฟล์ Protomaps basemap (build 20261130, ซูม 15) และขอบเขตจังหวัด/อำเภอจาก OSM relation',
                   f'ความสูงอาคาร: มีใน OSM {nb_h} หลัง ที่เหลือ {nb - nb_h} หลังเป็นค่าประมาณตามขนาดฐาน',
                   'สะพานและทางด่วนยกระดับ: ตำแหน่งจาก OSM แต่ความสูงพื้นสะพานเป็นค่าประมาณตามประเภทถนนและความยาว (OSM ไม่มีค่าความสูง)',
                   'เดินเท้าได้เฉพาะย่านละเอียด'],
            attribution='© OpenStreetMap contributors · ODbL 1.0')
json.dump(meta, open(f'{OUT}/province.json', 'w'), ensure_ascii=False, separators=(',', ':'))
json.dump(ov, open(f'{OUT}/overview.json', 'w'), ensure_ascii=False, separators=(',', ':'))
json.dump(graph, open(f'{OUT}/graph.json', 'w'), ensure_ascii=False, separators=(',', ':'))
tot = sum(os.path.getsize(f) for f in glob.glob(f'{OUT}/**/*.json', recursive=True))
print('tiles', len(index), 'total', tot // 1024 // 1024, 'MB', {f: os.path.getsize(f'{OUT}/{f}') // 1024 for f in ('province.json', 'overview.json', 'graph.json')})
