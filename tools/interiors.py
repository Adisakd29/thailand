"""
interiors.py — สร้าง "Procedural Interior" (ภายในอาคารจำลอง) ภายในขอบเขตอาคารจริง/อาคารเติม

ทุกอย่างคำนวณในพิกัดท้องถิ่นของอาคาร (x = ตามแนวหน้าอาคาร/แกนยาว, y = ลึกเข้าไป) แล้วแปลงเป็นพิกัดโลก
ผลลัพธ์ต่ออาคาร:
  floors[]   : พื้น/ผนัง/หน้าต่าง/ห้อง ของแต่ละชั้น
  doors[]    : ประตู (ช่องเปิดในผนัง) พร้อมชนิดการเปิด
  stairs[]   : บันได (รอยต่อ seam ล่าง/บนสำหรับ navmesh)
  elevator   : ลิฟต์ (off-mesh link ระหว่างชั้น)
  furniture[]: เฟอร์นิเจอร์ (เป็นสิ่งกีดขวางใน navmesh) + จุดใช้งาน
  nav        : walkable ชั้นล่าง (รวมเข้ากับ navmesh ถนน) และ tile ของชั้นบน/บันได
ความถูกต้อง: ทั้งหมดเป็น 'procedural' — ไม่มีแบบแปลนจริง
"""
import math
import shapely
import shapely.affinity
from shapely.geometry import Polygon, LineString, Point, box, MultiPolygon, MultiLineString
from shapely.ops import unary_union, nearest_points

R_AGENT = 0.35
EXT_T = 0.25        # exterior wall thickness (inside the footprint)
INT_T = 0.15        # interior wall thickness
RISER, TREAD = 0.17, 0.28


def parts(g):
    if g is None or g.is_empty: return []
    return [p for p in getattr(g, 'geoms', [g]) if isinstance(p, Polygon) and not p.is_empty]


def lines(g):
    if g is None or g.is_empty: return []
    out = []
    for p in getattr(g, 'geoms', [g]):
        if isinstance(p, LineString) and p.length > 0.05: out.append(p)
        elif hasattr(p, 'geoms'): out += lines(p)
    return out


class Frame:
    """local (x, y) <-> world (X, Z)"""
    def __init__(self, ox, oz, ux, uz, ix, iz):
        self.o = (ox, oz); self.u = (ux, uz); self.i = (ix, iz)   # u: along x, i: along y (inward)
    def w(self, x, y):
        return (self.o[0] + self.u[0] * x + self.i[0] * y, self.o[1] + self.u[1] * x + self.i[1] * y)
    def l(self, X, Z):
        dx, dz = X - self.o[0], Z - self.o[1]
        det = self.u[0] * self.i[1] - self.u[1] * self.i[0]
        return ((dx * self.i[1] - dz * self.i[0]) / det, (self.u[0] * dz - self.u[1] * dx) / det)
    def geom_w(self, g):
        return shapely.ops.transform(lambda x, y, z=None: self.w(x, y), g)
    def geom_l(self, g):
        return shapely.ops.transform(lambda X, Z, z=None: self.l(X, Z), g)
    def angle(self, ax, ay):
        """world heading angle (atan2(dx,dz) convention) of a local direction"""
        X = self.u[0] * ax + self.i[0] * ay; Z = self.u[1] * ax + self.i[1] * ay
        return math.atan2(X, Z)


def rnd(v, n=3): return round(float(v), n)
def pt(p): return [rnd(p[0]), rnd(p[1])]


class Interior:
    def __init__(self, id_, building, name, kind, frame, footprint_l, floor_heights, base_y=0.15):
        self.id = id_; self.building = building; self.name = name; self.kind = kind; self.f = frame
        self.fp = footprint_l                                   # local footprint polygon
        self.inner = footprint_l.buffer(-EXT_T, join_style=2)   # inside of exterior walls
        self.fh = floor_heights                                 # height of each floor (storey)
        self.ys = [base_y]
        for h in floor_heights[:-1]: self.ys.append(self.ys[-1] + h)
        self.n = len(floor_heights)
        self.accessible = list(range(self.n))
        self.rooms = {f: [] for f in range(self.n)}             # (name, poly)
        self.int_walls = {f: [] for f in range(self.n)}         # LineStrings (centre lines)
        self.glass = {f: [] for f in range(self.n)}             # LineStrings of glass walls (local)
        self.ext_gaps = {f: [] for f in range(self.n)}          # door gap polygons in exterior wall
        self.doors = []                                         # dicts (local)
        self.furn = []                                          # dicts (local)
        self.stairs = []                                        # dicts (local)
        self.elevator = None
        self.voids = {f: [] for f in range(self.n)}             # floor openings (stairwells)
        self.obst = {f: [] for f in range(self.n)}              # extra obstacles (polygons)
        self.npcs = []
        self.windows_on = True
        self.labels = []

    # ---------- helpers ----------
    def add_door(self, f, cx, cy, ax, ay, width, kind, ext=False, name=''):
        """door centred at (cx,cy), wall direction (ax,ay) unit"""
        self.doors.append(dict(f=f, c=(cx, cy), a=(ax, ay), w=width, kind=kind, ext=ext, name=name))
        gap = LineString([(cx - ax * width / 2, cy - ay * width / 2), (cx + ax * width / 2, cy + ay * width / 2)]).buffer(0.6, cap_style=2)
        return gap

    def add_furn(self, f, t, x, y, w, d, h, rot=0.0, act=None, solid=True, **kw):
        it = dict(f=f, t=t, x=x, y=y, w=w, d=d, h=h, rot=rot, act=act, solid=solid, **kw)
        self.furn.append(it); return it

    def furn_poly(self, it):
        r = box(it['x'] - it['w'] / 2, it['y'] - it['d'] / 2, it['x'] + it['w'] / 2, it['y'] + it['d'] / 2)
        return shapely.affinity.rotate(r, it['rot'], origin=(it['x'], it['y']), use_radians=True)

    def add_stairs(self, f_from, x0, y0, x1, y1, width):
        """straight flight from (x0,y0) at floor f_from up to (x1,y1) at f_from+1"""
        L = math.hypot(x1 - x0, y1 - y0); ux, uy = (x1 - x0) / L, (y1 - y0) / L; nx, ny = -uy, ux
        strip = Polygon([(x0 + nx * width / 2, y0 + ny * width / 2), (x1 + nx * width / 2, y1 + ny * width / 2),
                         (x1 - nx * width / 2, y1 - ny * width / 2), (x0 - nx * width / 2, y0 - ny * width / 2)])
        self.stairs.append(dict(f=f_from, a=(x0, y0), b=(x1, y1), w=width, strip=strip, u=(ux, uy), n=(nx, ny)))
        self.obst[f_from].append(strip)            # rising flight blocks the floor it starts on
        self.voids[f_from + 1].append(strip)       # and is an opening in the floor above

    # ---------- walls ----------
    def ext_wall_poly(self, f):
        ring = self.fp.difference(self.inner)
        for g in self.ext_gaps[f]: ring = ring.difference(g)
        return ring

    def int_wall_poly(self, f, door_gaps):
        ws = [l.buffer(INT_T / 2, cap_style=2, join_style=2) for l in self.int_walls[f]]
        g = unary_union(ws) if ws else Polygon()
        for d in door_gaps: g = g.difference(d)
        return g.intersection(self.inner.buffer(0.01))

    def door_gaps(self, f, ext):
        out = []
        for d in self.doors:
            if d['f'] != f or d['ext'] != ext: continue
            (cx, cy), (ax, ay), w = d['c'], d['a'], d['w']
            out.append(LineString([(cx - ax * w / 2, cy - ay * w / 2), (cx + ax * w / 2, cy + ay * w / 2)]).buffer(0.5, cap_style=2))
        return out

    # ---------- navigation ----------
    def floor_walk(self, f):
        """eroded walkable polygon of floor f (local), incl. bridges onto stair seams"""
        area = self.inner if (f > 0 or getattr(self, 'ground_inner', True)) else Polygon()
        for ex in getattr(self, 'extra_area', {}).get(f, []): area = area.union(ex)
        obst = [self.int_wall_poly(f, self.door_gaps(f, False))]
        obst += [self.furn_poly(it) for it in self.furn if it['f'] == f and it['solid']]
        obst += self.obst[f] + self.voids[f]
        for g in self.glass[f]: obst.append(g.buffer(0.06, cap_style=2))
        if self.elevator: obst.append(self.elevator['shaft'])
        obs = unary_union([o for o in obst if not o.is_empty])
        free = area.buffer(-R_AGENT, join_style=2).difference(obs.buffer(R_AGENT, join_style=2))
        # bridges: r-deep strips joining the eroded floor to each stair seam on this floor
        for st in self.stairs:
            for end, fl, sgn in ((st['a'], st['f'], -1), (st['b'], st['f'] + 1, 1)):
                if fl != f: continue
                (ex, ey), (ux, uy), (nx, ny) = end, st['u'], st['n']
                hw = st['w'] / 2 - R_AGENT
                d0 = 0.0; d1 = (R_AGENT + 0.08) * sgn
                br = Polygon([(ex + ux * d0 + nx * hw, ey + uy * d0 + ny * hw), (ex + ux * d1 + nx * hw, ey + uy * d1 + ny * hw),
                              (ex + ux * d1 - nx * hw, ey + uy * d1 - ny * hw), (ex + ux * d0 - nx * hw, ey + uy * d0 - ny * hw)])
                free = free.union(br)
        # keep the largest connected walkable pieces only
        ps = sorted(parts(free), key=lambda p: -p.area)
        return unary_union([p for p in ps if p.area > 0.4])

    def stair_tile(self, st):
        """eroded stair strip (local) with its two seams"""
        (ax, ay), (bx, by), (ux, uy), (nx, ny) = st['a'], st['b'], st['u'], st['n']
        hw = st['w'] / 2 - R_AGENT
        quad = [(ax + nx * hw, ay + ny * hw), (bx + nx * hw, by + ny * hw), (bx - nx * hw, by - ny * hw), (ax - nx * hw, ay - ny * hw)]
        bottom = ((ax + nx * hw, ay + ny * hw), (ax - nx * hw, ay - ny * hw))
        top = ((bx + nx * hw, by + ny * hw), (bx - nx * hw, by - ny * hw))
        return quad, bottom, top

    def exterior_passage(self, door, out_len):
        """walkable strip through the exterior wall door, local coords"""
        (cx, cy), (ax, ay), w = door['c'], door['a'], door['w']
        nx, ny = door['out']     # outward normal
        hw = w / 2 - R_AGENT
        a0, a1 = -(R_AGENT + EXT_T + 0.3), out_len
        return Polygon([(cx + ax * hw + nx * a0, cy + ay * hw + ny * a0), (cx + ax * hw + nx * a1, cy + ay * hw + ny * a1),
                        (cx - ax * hw + nx * a1, cy - ay * hw + ny * a1), (cx - ax * hw + nx * a0, cy - ay * hw + ny * a0)])

    # ---------- export ----------
    def export(self):
        F = self.f
        W = lambda g: F.geom_w(g)
        def rings(g):
            out = []
            for p in parts(W(g)):
                out.append([[pt(c) for c in list(p.exterior.coords)[:-1]]] + [[pt(c) for c in list(h.coords)[:-1]] for h in p.interiors])
            return out
        floors = []
        for f in range(self.n):
            slab = self.fp.buffer(0)
            for v in self.voids[f]: slab = slab.difference(v.buffer(0.02))
            ext = self.ext_wall_poly(f)
            intw = self.int_wall_poly(f, self.door_gaps(f, False))
            # windows: along exterior wall segments, every ~3 m, skipping door gaps (upper floors + side/back walls)
            wins = []
            if self.windows_on:
                ring = list(self.fp.exterior.coords)
                ccw = self.fp.exterior.is_ccw
                for k in range(len(ring) - 1):
                    a, b = ring[k], ring[k + 1]; L = math.dist(a, b)
                    if L < 2.2: continue
                    n = max(1, int(L // 3.2))
                    for s in range(n):
                        t = (s + 0.5) / n; cx, cy = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
                        if any(g.contains(Point(cx, cy)) for g in self.ext_gaps[f]): continue
                        if f == 0 and self.kind in ('store', 'restaurant') and k == 0: continue   # shop front handled separately
                        ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
                        hw = min(0.75, L / n / 2 - 0.3)
                        p0, p1 = F.w(cx - ux * hw, cy - uy * hw), F.w(cx + ux * hw, cy + uy * hw)
                        wins.append([pt(p0), pt(p1)])
            if f in getattr(self, 'skip_floor', set()):
                floors.append(dict(level=f, y=rnd(self.ys[f]), h=rnd(self.fh[f]), accessible=f in self.accessible, skip=True,
                                   slab=[], ext=[], int=[], glass=[], rooms=[], windows=[]))
                continue
            for ex in getattr(self, 'extra_area', {}).get(f, []): slab = slab.union(ex)
            floors.append(dict(level=f, y=rnd(self.ys[f]), h=rnd(self.fh[f]), wallH=getattr(self, 'wall_h', {}).get(f), accessible=f in self.accessible,
                               slab=rings(slab), ext=rings(ext), int=rings(intw),
                               glass=[[pt(F.w(*c)) for c in g.coords] for g in self.glass[f]],
                               rooms=[dict(name=n, poly=[pt(F.w(*c)) for c in list(p.exterior.coords)[:-1]], c=pt(F.w(p.representative_point().x, p.representative_point().y)))
                                      for n, p in self.rooms[f] if not p.is_empty and isinstance(p, Polygon)],
                               windows=wins))
        doors = []
        for d in self.doors:
            (cx, cy), (ax, ay) = d['c'], d['a']
            c = F.w(cx, cy); p0 = F.w(cx - ax * d['w'] / 2, cy - ay * d['w'] / 2); p1 = F.w(cx + ax * d['w'] / 2, cy + ay * d['w'] / 2)
            doors.append(dict(level=d['f'], a=pt(p0), b=pt(p1), c=pt(c), w=rnd(d['w']), kind=d['kind'], ext=d['ext'], name=d['name'],
                              y=rnd(self.ys[d['f']]), h=2.4 if d['kind'] != 'open' else rnd(self.fh[d['f']] - 0.4)))
        furn = []
        for it in self.furn:
            c = F.w(it['x'], it['y'])
            corners = [pt(F.w(*q)) for q in list(self.furn_poly(it).exterior.coords)[:4]]
            o = dict(t=it['t'], level=it['f'], x=rnd(c[0]), z=rnd(c[1]), y=rnd(self.ys[it['f']] + it.get('z0', 0)), h=rnd(it['h']),
                     corners=corners, solid=it['solid'])
            if 'table' in it: o['table'] = it['table']
            if it.get('act'):
                o['act'] = it['act']
                up = it.get('use')
                if up: uw = F.w(*up); o['use'] = [rnd(uw[0]), rnd(uw[1])]
                if 'face' in it: o['face'] = rnd(F.angle(*it['face']), 4)
            for k in ('label', 'items', 'v'):
                if k in it: o[k] = it[k]
            if 'seat' in it: sw_ = F.w(*it['seat']); o['seat'] = [rnd(sw_[0]), rnd(sw_[1])]
            furn.append(o)
        stairs = []
        kinds = getattr(self, 'stair_kind', [])
        for k_, st in enumerate(self.stairs):
            stairs.append(dict(from_=st['f'], a=pt(F.w(*st['a'])), b=pt(F.w(*st['b'])), w=rnd(st['w']),
                               y0=rnd(self.ys[st['f']]), y1=rnd(self.ys[st['f'] + 1]), kind=kinds[k_] if k_ < len(kinds) else 'stairs'))
        el = None
        if self.elevator:
            e = self.elevator
            el = dict(shaft=[pt(F.w(*c)) for c in list(e['shaft'].exterior.coords)[:-1]], cab=pt(F.w(*e['cab'])),
                      door=pt(F.w(*e['door'])), lobby=pt(F.w(*e['lobby'])), face=rnd(F.angle(*e['face']), 4),
                      floors=e['floors'], ys=[rnd(self.ys[f]) for f in e['floors']], w=e['w'])
        npcs = []
        for n in self.npcs:
            p = F.w(n['x'], n['y'])
            npcs.append(dict(role=n['role'], name=n['name'], level=n['f'], x=rnd(p[0]), z=rnd(p[1]), y=rnd(self.ys[n['f']]),
                             face=rnd(F.angle(*n['face']), 4), lines=n['lines'], hours=n.get('hours', [0, 24])))
        extra = {}
        if hasattr(self, 'station'): extra['station'] = {k: (rnd(v) if isinstance(v, float) else v) for k, v in self.station.items()}
        bridges = [dict(pts=[pt(F.w(*q)) for q in br['pts']], w=br['w'], level=br['level'], y=rnd(self.ys[br['level']])) for br in getattr(self, 'bridges', [])]
        return dict(floors=floors, doors=doors, furniture=furn, stairs=stairs, elevator=el, npcs=npcs, bridges=bridges, **extra)


# ===================================================================== builders

def shophouse_frame(front, normal):
    (x0, z0), (x1, z1) = front
    L = math.hypot(x1 - x0, z1 - z0)
    return Frame(x0, z0, (x1 - x0) / L, (z1 - z0) / L, -normal[0], -normal[1]), L


def build_store(id_, b, name):
    """ร้านสะดวกซื้อ ในตึกแถว 2 คูหา: ชั้นล่างใช้งาน ชั้นบนเป็นที่เก็บ (เข้าไม่ได้)"""
    F, W = shophouse_frame(b['front'], b['normal']); D = b['depth']
    lv = max(b['unitLevels'])
    fh = [3.6] + [3.1] * (lv - 1)
    it = Interior(id_, b['id'], name, 'store', F, box(0, 0, W, D), fh)
    it.accessible = [0]
    # glass storefront with automatic sliding door at the centre
    it.glass[0].append(LineString([(EXT_T, EXT_T / 2), (W - EXT_T, EXT_T / 2)]))
    it.ext_gaps[0].append(box(EXT_T, -0.1, W - EXT_T, EXT_T + 0.05))           # whole front is glass (no masonry)
    door = it.add_door(0, W / 2, EXT_T / 2, 1, 0, 1.8, 'slide', ext=True, name='ประตูอัตโนมัติ')
    it.doors[-1]['out'] = (0, -1)
    it.glass[0] = [g for g in [LineString([(EXT_T, EXT_T / 2), (W / 2 - 0.9, EXT_T / 2)]), LineString([(W / 2 + 0.9, EXT_T / 2), (W - EXT_T, EXT_T / 2)])]]
    # back storeroom
    yb = D - 3.2
    it.int_walls[0].append(LineString([(EXT_T, yb), (W - EXT_T, yb)]))
    it.add_door(0, W - 1.25, yb, 1, 0, 1.2, 'hinge', name='ห้องเก็บของ')
    it.rooms[0] = [('พื้นที่ขาย', box(EXT_T, EXT_T, W - EXT_T, yb)), ('ห้องเก็บของ', box(EXT_T, yb, W - EXT_T, D - EXT_T))]
    # fixtures
    it.add_furn(0, 'wallshelf', EXT_T + 0.3, 3.0, 0.6, 3.6, 1.9, act='shop', use=(EXT_T + 1.15, 3.0), face=(-1, 0),
                label='ชั้นขนม', items='snacks')
    it.add_furn(0, 'gondola', 2.5, 5.9, 0.9, 3.0, 1.5, act='shop', use=(3.4, 5.9), face=(-1, 0), label='ชั้นของใช้', items='goods')
    it.add_furn(0, 'gondola', 4.6, 5.9, 0.9, 3.0, 1.5, act='shop', use=(5.5, 5.9), face=(-1, 0), label='ชั้นอาหารแห้ง', items='food')
    it.add_furn(0, 'fridge', 2.6, yb - 0.45, 4.0, 0.8, 2.0, act='shop', use=(2.6, yb - 1.4), face=(0, 1), label='ตู้แช่เครื่องดื่ม', items='drinks')
    it.add_furn(0, 'hotfood', W - 0.65, 6.2, 0.8, 2.2, 1.0, act='shop', use=(W - 1.6, 6.2), face=(1, 0), label='อาหารพร้อมทาน', items='hot')
    it.add_furn(0, 'counter', W - 2.9, 2.3, 0.7, 2.6, 1.0, act='pay', use=(W - 3.75, 2.3), face=(1, 0), label='เคาน์เตอร์ชำระเงิน')
    it.add_furn(0, 'register', W - 2.9, 1.8, 0.4, 0.35, 0.3, solid=False, z0=1.0)
    it.add_furn(0, 'boxes', 2.0, D - 1.3, 2.4, 1.2, 1.3)
    it.add_furn(0, 'boxes', W - 2.6, D - 1.0, 1.4, 0.9, 1.0)
    it.npcs.append(dict(role='cashier', name='พนักงานแคชเชียร์', f=0, x=W - 1.6, y=2.3, face=(-1, 0), hours=[0, 24],
                        lines=['สวัสดีค่ะ รับอะไรเพิ่มไหมคะ', 'มีถุงไหมคะ', 'ร้านเปิด 24 ชั่วโมงค่ะ']))
    return it


def build_restaurant(id_, b, name):
    """ร้านอาหาร ในตึกแถว 2 คูหา: ชั้นล่าง + ชั้น 2 (บันไดด้านข้าง) ชั้นบนสุดเข้าไม่ได้"""
    F, W = shophouse_frame(b['front'], b['normal']); D = b['depth']
    lv = max(b['unitLevels'])
    fh = [3.6] + [3.1] * (lv - 1)
    it = Interior(id_, b['id'], name, 'restaurant', F, box(0, 0, W, D), fh)
    it.accessible = [0, 1]
    # open front (folding shutters pushed aside), 3 m wide opening
    it.ext_gaps[0].append(box(W / 2 - 1.6, -0.1, W / 2 + 1.6, EXT_T + 0.05))
    it.add_door(0, W / 2, EXT_T / 2, 1, 0, 3.2, 'open', ext=True, name='หน้าร้าน')
    it.doors[-1]['out'] = (0, -1)
    it.glass[0] = [LineString([(EXT_T, EXT_T / 2), (W / 2 - 1.6, EXT_T / 2)]), LineString([(W / 2 + 1.6, EXT_T / 2), (W - EXT_T, EXT_T / 2)])]
    it.ext_gaps[0].append(box(EXT_T, -0.1, W - EXT_T, EXT_T + 0.05))
    # kitchen at the back
    yk = D - 3.4
    it.int_walls[0].append(LineString([(1.55, yk), (W - EXT_T, yk)]))
    it.int_walls[0].append(LineString([(1.55, yk), (1.55, D - EXT_T)]))
    it.add_door(0, W - 1.6, yk, 1, 0, 1.2, 'swing', name='ครัว')
    it.rooms[0] = [('ห้องอาหาร', box(EXT_T, EXT_T, W - EXT_T, yk)), ('ครัว', box(1.55, yk, W - EXT_T, D - EXT_T))]
    # stairs along the left wall, rising towards the back
    run = fh[0] / RISER * TREAD * (RISER / RISER)
    run = round(fh[0] / RISER) * TREAD
    y0 = D - EXT_T - 1.25 - run
    it.add_stairs(0, EXT_T + 0.6, y0, EXT_T + 0.6, y0 + run, 1.2)
    it.int_walls[1].append(LineString([(EXT_T + 1.25, y0 - 0.1), (EXT_T + 1.25, y0 + run)]))   # railing wall upstairs
    # tables (chairs front/back), order counter, wash basin
    tid = 0
    for tx in (3.3, 6.2):
        for ty in (2.2, 4.7, 7.2):
            if ty > yk - 1.6: continue
            tid += 1
            it.add_furn(0, 'table', tx, ty, 1.0, 0.8, 0.75)
            for s, fy in ((-1, 1), (1, -1)):
                it.add_furn(0, 'chair', tx, ty + s * 0.72, 0.45, 0.45, 0.9, act='sit', use=(tx - 0.75, ty + s * 0.72), face=(0, fy),
                            seat=[tx, ty + s * 0.72], solid=True, label='เก้าอี้', table=tid)
    it.add_furn(0, 'counter', W - 0.7, 1.6, 0.8, 1.8, 1.0, act='order', use=(W - 1.55, 1.6), face=(1, 0), label='สั่งอาหาร/ชำระเงิน')
    it.add_furn(0, 'sink', W - 0.5, yk - 0.6, 0.6, 0.6, 0.9, act='wash', use=(W - 1.25, yk - 0.6), face=(1, 0), label='อ่างล้างมือ')
    it.add_furn(0, 'stove', 3.0, D - 0.65, 2.4, 0.8, 0.95)
    it.add_furn(0, 'kcounter', W - 1.0, D - 1.6, 1.0, 2.0, 0.95)
    # upstairs: dining room with 2 tables + a fan
    for tx, ty in ((3.6, 3.0), (6.0, 6.0)):
        tid += 1
        it.add_furn(1, 'table', tx, ty, 1.0, 0.8, 0.75)
        for s, fy in ((-1, 1), (1, -1)):
            it.add_furn(1, 'chair', tx, ty + s * 0.72, 0.45, 0.45, 0.9, act='sit', use=(tx - 0.75, ty + s * 0.72), face=(0, fy),
                        seat=[tx, ty + s * 0.72], label='เก้าอี้', table=tid)
    it.add_furn(1, 'cabinet', W - 0.6, 9.5, 0.6, 1.8, 1.8)
    it.rooms[1] = [('ห้องอาหารชั้น 2', box(EXT_T, EXT_T, W - EXT_T, D - EXT_T))]
    it.npcs.append(dict(role='cook', name='แม่ครัว', f=0, x=4.6, y=D - 1.6, face=(0, 1), hours=[6, 22],
                        lines=['กำลังผัดอยู่จ้า รอแป๊บนะ', 'วันนี้ปลาสดมาก', 'เผ็ดได้ไหมลูก']))
    it.npcs.append(dict(role='waiter', name='พนักงานรับออเดอร์', f=0, x=W - 0.55, y=2.9, face=(-1, 0), hours=[6, 22],
                        lines=['รับอะไรดีคะ', 'เมนูแนะนำคือข้าวผัดปูค่ะ', 'นั่งได้เลยค่ะ']))
    return it


def build_office(id_, b, name, door_world, levels=3, fh=3.4, mode='office'):
    """อาคารหลายชั้น: โถงบริการ ทางเดิน ห้องทำงาน บันได ลิฟต์ ห้องน้ำ
    mode='school': ห้องเรียน (โต๊ะนักเรียน กระดาน โต๊ะครู) แทนห้องทำงาน และโถงเป็นห้องธุรการ"""
    school = mode == 'school'
    poly_w = b['poly']
    mrr = poly_w.minimum_rotated_rectangle
    cs = list(mrr.exterior.coords)[:4]
    e1, e2 = math.dist(cs[0], cs[1]), math.dist(cs[1], cs[2])
    (ax_, az_), (bx_, bz_) = (cs[0], cs[1]) if e1 >= e2 else (cs[1], cs[2])
    L = math.hypot(bx_ - ax_, bz_ - az_); ux, uz = (bx_ - ax_) / L, (bz_ - az_) / L
    c = poly_w.centroid
    F = Frame(c.x, c.y, ux, uz, -uz, ux)
    fp = F.geom_l(poly_w).buffer(0)
    it = Interior(id_, b['id'], name, 'office', F, fp, [fh] * levels)
    inner = it.inner
    minx, miny, maxx, maxy = inner.bounds
    # corridor at the y with the longest clear run
    best = None
    y = miny + 1.5
    while y < maxy - 1.5:
        ln = LineString([(minx - 1, y), (maxx + 1, y)]).intersection(inner).length
        score = ln - abs(y - (miny + maxy) / 2) * 0.3
        if best is None or score > best[0]: best = (score, y)
        y += 0.25
    yc = best[1]
    corridor = box(minx - 1, yc - 1.2, maxx + 1, yc + 1.2).intersection(inner)
    corridor = max(parts(corridor), key=lambda p: p.area)
    # entrance door from OSM entrance (local), spur to the corridor
    dl = F.l(*door_world)
    dP = Point(dl)
    # wall direction at the door: nearest exterior edge
    ring = list(fp.exterior.coords); bestE = None
    for k in range(len(ring) - 1):
        seg = LineString([ring[k], ring[k + 1]]); dd = seg.distance(dP)
        if bestE is None or dd < bestE[0]: bestE = (dd, ring[k], ring[k + 1])
    (_, pa, pb) = bestE
    sl = math.dist(pa, pb); wax, way = (pb[0] - pa[0]) / sl, (pb[1] - pa[1]) / sl
    q = nearest_points(LineString([pa, pb]), dP)[0]
    # if this facade edge crosses the corridor axis, put the door on the axis (entrance at the corridor end)
    axis_hit = LineString([pa, pb]).intersection(LineString([(minx - 5, yc), (maxx + 5, yc)]))
    if not axis_hit.is_empty and axis_hit.geom_type == 'Point':
        tq = LineString([pa, pb]).project(axis_hit)
        if 1.6 < tq < sl - 1.6: q = axis_hit
    inx, iny = -way, wax
    if not fp.contains(Point(q.x + inx * 0.5, q.y + iny * 0.5)): inx, iny = -inx, -iny
    dc = (q.x + inx * EXT_T / 2, q.y + iny * EXT_T / 2)
    spur_len = 0
    for s in [k * 0.5 for k in range(1, 100)]:
        if corridor.buffer(0.3).contains(Point(dc[0] + inx * s, dc[1] + iny * s)): spur_len = s + 1.2; break
    spur = LineString([dc, (dc[0] + inx * max(spur_len, 6), dc[1] + iny * max(spur_len, 6))]).buffer(1.25, cap_style=2).intersection(inner)
    # rectangular lobby: 8 m deep from the door, up to 9 m wide
    lob_d, lob_w = 8.0, 9.0
    lobby = Polygon([(dc[0] + wax * lob_w / 2, dc[1] + way * lob_w / 2), (dc[0] + wax * lob_w / 2 + inx * lob_d, dc[1] + way * lob_w / 2 + iny * lob_d),
                     (dc[0] - wax * lob_w / 2 + inx * lob_d, dc[1] - way * lob_w / 2 + iny * lob_d), (dc[0] - wax * lob_w / 2, dc[1] - way * lob_w / 2)])
    lobby = lobby.intersection(inner).union(spur)
    lobby = max(parts(lobby), key=lambda p: p.area)
    halls_up = unary_union([corridor, spur])
    halls0 = unary_union([corridor, lobby])
    # stair core next to the corridor
    run = round(fh / RISER) * TREAD
    coreL, coreD, sw = run + 3.2, 3.2, 1.35
    core = None
    for side in (1, -1):
        y0 = yc + 1.2 if side > 0 else yc - 1.2 - coreD
        cands = []
        x = minx
        while x < maxx - coreL:
            r = box(x, y0, x + coreL, y0 + coreD)
            if inner.buffer(-0.05).contains(r) and not r.intersects(lobby.buffer(0.2)):
                cands.append((abs(x + coreL / 2 - fp.centroid.x), x))
            x += 0.5
        if cands:
            core = (side, min(cands)[1], y0); break
    if core is None: raise RuntimeError('no room for stair core in ' + name)
    side, cx0, cy0 = core
    xb, xt = cx0 + 1.6, cx0 + 1.6 + run
    # strip next to corridor = flight B (1->2); far strip = flight A (0->1)
    near = cy0 + 0.15 + sw / 2 if side > 0 else cy0 + coreD - 0.15 - sw / 2
    far = near + side * (sw + 0.2)
    it.add_stairs(0, xb, far, xt, far, sw)            # A: ground -> 1st, rising +x
    if levels > 2: it.add_stairs(1, xt, near, xb, near, sw)     # B: 1st -> 2nd, rising -x
    for f in range(3, levels):                          # further flights alternate (stacked)
        it.add_stairs(f - 1, *( (xb, far, xt, far) if f % 2 else (xt, near, xb, near) ), sw)
    core_poly = box(cx0, cy0, cx0 + coreL, cy0 + coreD)
    # wall between the two flights (spine) on all floors
    for f in range(levels):
        it.int_walls[f].append(LineString([(xb, (near + far) / 2), (xt, (near + far) / 2)]))
    # elevator on the other side of the corridor
    ey0 = yc - 1.2 - 2.3 if side > 0 else yc + 1.2
    eb = None; x = minx
    while x < maxx - 2.3:
        r = box(x, ey0, x + 2.3, ey0 + 2.3)
        if inner.buffer(-0.05).contains(r) and not r.intersects(lobby.buffer(0.2)):
            dd = abs(x + 1.15 - (cx0 + coreL / 2))
            if eb is None or dd < eb[0]: eb = (dd, x)
        x += 0.5
    shaft = None
    if eb:
        ex = eb[1]; shaft = box(ex, ey0, ex + 2.3, ey0 + 2.3)
        dy = ey0 + 2.3 if side > 0 else ey0
        it.elevator = dict(shaft=shaft, cab=(ex + 1.15, ey0 + 1.15), door=(ex + 1.15, dy), lobby=(ex + 1.15, dy + side * 1.0),
                           face=(0, side), floors=list(range(levels)), w=1.1)
        for f in range(levels): it.add_door(f, ex + 1.15, dy, 1, 0, 1.1, 'elevator', name='ลิฟต์')
    # rooms: remaining space sliced every ~6 m
    for f in range(levels):
        halls = halls0 if f == 0 else halls_up
        taken = unary_union([halls, core_poly] + ([shaft] if shaft else []))
        rest = inner.difference(taken.buffer(0.01))
        cells = []
        for p in parts(rest):
            if p.area < 3: continue
            pminx, _, pmaxx, _ = p.bounds
            n = max(1, round((pmaxx - pminx) / 6.0))
            for k in range(n):
                sl_ = box(pminx + (pmaxx - pminx) * k / n, -1e4, pminx + (pmaxx - pminx) * (k + 1) / n, 1e4)
                for q2 in parts(p.intersection(sl_)):
                    if q2.area > 0.5: cells.append(q2)
        # merge slivers into the neighbour with the longest shared edge
        cells.sort(key=lambda p: p.area)
        merged = True
        while merged:
            merged = False
            for i_, cpoly in enumerate(cells):
                if cpoly.area >= 7: continue
                bestN = None
                for j_, o in enumerate(cells):
                    if j_ == i_: continue
                    sh = cpoly.boundary.intersection(o.boundary).length
                    if sh > 0.3 and (bestN is None or sh > bestN[0]): bestN = (sh, j_)
                if bestN:
                    j_ = bestN[1]; cells[j_] = cells[j_].union(cpoly).buffer(0.001).buffer(-0.001); cells.pop(i_); merged = True; break
        cells = [cc for cc in cells if isinstance(cc, Polygon) and cc.area > 1.5]
        # name rooms; smallest decent one becomes the restroom
        named = []
        rest_i = min(range(len(cells)), key=lambda k: cells[k].area if cells[k].area > 8 else 1e9) if cells else -1
        for k, cpoly in enumerate(cells):
            if k == rest_i: nm = 'ห้องน้ำ'
            elif school and cpoly.area < 14: nm = 'ห้องเก็บของ (ปิด)'
            elif school: nm = ('ห้องพักครู' if (f == 0 and k == 0) else 'ห้องเรียน %d%02d' % (f + 1, k + 1))
            elif f == 0: nm = 'ห้องทำงาน %d' % (k + 1)
            else: nm = ('ห้องประชุม' if cpoly.area > 35 and k % 3 == 0 else 'ห้องทำงาน') + ' %d-%02d' % (f + 1, k + 1)
            named.append((nm, cpoly))
        # walls = cell boundaries (minus the exterior ring), doors to halls (or a connected neighbour)
        walls = unary_union([cc.boundary for cc in cells])
        walls = walls.difference(inner.exterior.buffer(0.05))
        if shaft: walls = walls.union(shaft.boundary.difference(inner.exterior.buffer(0.05)))
        for l in lines(walls): it.int_walls[f].append(l)
        connected = set()
        hall_b = halls.boundary.difference(core_poly.buffer(0.3))
        pending = list(range(len(cells)))
        for _ in range(4):
            for k in list(pending):
                cpoly = cells[k]
                if named[k][0].startswith('ห้องเก็บของ'): pending.remove(k); continue
                sh = lines(cpoly.boundary.intersection(hall_b.buffer(0.02)).intersection(cpoly.boundary))
                tgt = 'hall'
                if not sh or max(l.length for l in sh) < 1.6:
                    sh = []
                    for j_ in connected:
                        sh += lines(cpoly.boundary.intersection(cells[j_].boundary))
                    tgt = 'room'
                sh = [l for l in sh if l.length >= 1.6]
                if not sh: continue
                # door position: on the shared edge, with >= 1.4 m of usable room depth behind it (no slivers / stair sides)
                deep = cpoly.buffer(-0.5)
                best_d = None
                for l in sh:
                    p0, p1 = l.coords[0], l.coords[-1]; dl_ = math.dist(p0, p1)
                    if dl_ < 1.6: continue
                    ax2, ay2 = (p1[0] - p0[0]) / dl_, (p1[1] - p0[1]) / dl_
                    t2 = 0.8
                    while t2 <= dl_ - 0.8:
                        mx2, my2 = p0[0] + ax2 * t2, p0[1] + ay2 * t2
                        for sg in (1, -1):
                            ip = Point(mx2 - ay2 * sg * 1.4, my2 + ax2 * sg * 1.4)
                            if deep.contains(ip):
                                sc2 = abs(t2 - dl_ / 2)
                                if best_d is None or sc2 < best_d[0]: best_d = (sc2, mx2, my2, ax2, ay2)
                        t2 += 0.25
                if best_d is None: continue
                _, mx2, my2, ax2, ay2 = best_d
                it.add_door(f, mx2, my2, ax2, ay2, 1.2, 'hinge', name=named[k][0])
                connected.add(k); pending.remove(k)
        for k in pending:     # no usable doorway (sliver behind the stair core etc.): a closed store room
            named[k] = ('ห้องเก็บของ (ปิด)', cells[k])
        if f == 0:
            it.rooms[f] = [('ห้องธุรการ / ประชาสัมพันธ์' if school else 'โถงบริการประชาชน', lobby), ('ทางเดิน', corridor)] + named
        else:
            it.rooms[f] = [('ทางเดิน', unary_union([corridor, spur]))] + named
        # furniture per room
        for nm, cpoly in named:
            door_pts = [Point(d['c']) for d in it.doors if d['f'] == f]
            safe = cpoly.buffer(-0.55)
            keep_out = unary_union([p.buffer(1.6) for p in door_pts]) if door_pts else Polygon()
            def place(t, w, d, h, xx, yy, rot=0.0, **kw):
                r = shapely.affinity.rotate(box(xx - w / 2, yy - d / 2, xx + w / 2, yy + d / 2), rot, origin=(xx, yy), use_radians=True)
                if safe.contains(r) and not r.intersects(keep_out) and not any(it.furn_poly(o).buffer(0.75).intersects(r) for o in it.furn if o['f'] == f):
                    return it.add_furn(f, t, xx, yy, w, d, h, rot, **kw)
                return None
            bx0, by0, bx1, by1 = safe.bounds if not safe.is_empty else (0, 0, 0, 0)
            if safe.is_empty: continue
            if nm == 'ห้องน้ำ':
                for k in range(3):
                    xx = bx0 + 0.4 + k * 0.9; yy = (by0 + by1) / 2
                    if place('sink', 0.6, 0.5, 0.9, xx, by0 + 0.3, act='wash', use=(xx, by0 + 1.15), face=(0, -1), label='อ่างล้างมือ'): break
                continue
            if nm.startswith('ห้องประชุม'):
                cx_, cy_ = cpoly.centroid.x, cpoly.centroid.y
                if place('mtable', 2.6, 1.2, 0.75, cx_, cy_):
                    for dx in (-0.8, 0, 0.8):
                        for s in (-1, 1):
                            place('chair', 0.45, 0.45, 0.9, cx_ + dx, cy_ + s * 0.95, act='sit', use=(cx_ + dx - 0.7, cy_ + s * 0.95), face=(0, -s),
                                  seat=[cx_ + dx, cy_ + s * 0.95], label='เก้าอี้')
                continue
            if nm.startswith('ห้องเรียน'):
                # classroom: board + teacher's desk at the front (low y), pairs of student desks facing it
                bw = min(3.2, (bx1 - bx0) - 0.8)
                if bw > 1.5: place('board', bw, 0.1, 2.1, (bx0 + bx1) / 2, by0 + 0.06, label='กระดาน')
                place('desk', 1.2, 0.6, 0.75, bx0 + 0.9, by0 + 1.1, v=1)
                yy = by0 + 2.3; n_ = 0
                while yy < by1 - 0.5 and n_ < 12:
                    xx = bx0 + 0.8
                    while xx < bx1 - 0.8 and n_ < 12:
                        if place('desk', 1.1, 0.5, 0.72, xx, yy, v=2):
                            # the chair tucks under its own desk, so it skips the clearance test against furniture (still inside the room)
                            for cx_ in (xx - 0.27, xx + 0.27):
                                if safe.contains(Point(cx_, yy + 0.5).buffer(0.2)):
                                    it.add_furn(f, 'chair', cx_, yy + 0.5, 0.4, 0.4, 0.85, act='sit', use=(cx_, yy + 1.05), face=(0, -1),
                                                seat=[cx_, yy + 0.5], label='เก้าอี้นักเรียน')
                            n_ += 1
                        xx += 1.9
                    yy += 1.75
                if f >= 0 and not any(n['f'] == f and n.get('name', '').startswith('ครู') for n in it.npcs):
                    tx, ty = (bx0 + bx1) / 2 + 0.8, by0 + 1.2
                    if cpoly.buffer(-0.4).contains(Point(tx, ty)):
                        it.npcs.append(dict(role='clerk', name='ครูประจำวิชา', f=f, x=tx, y=ty, face=(0, 1), hours=[8.0, 16.0],
                                            lines=['วันนี้เรียนเรื่องงานช่างพื้นฐานนะ', 'นั่งตรงไหนก็ได้ ห้องนี้ว่างอยู่', 'อย่าลืมทำการบ้านส่งด้วยนะ']))
                continue
            # office: desks in a grid, chairs behind, cabinet on a wall
            n_ = 0
            yy = by0 + 0.6
            while yy < by1 - 0.6 and n_ < 6:
                xx = bx0 + 0.9
                while xx < bx1 - 0.9 and n_ < 6:
                    if place('desk', 1.4, 0.7, 0.75, xx, yy, v=n_ % 3):
                        place('chair', 0.45, 0.45, 0.9, xx, yy + 0.75, act='sit', use=(xx - 0.7, yy + 0.75), face=(0, -1), seat=[xx, yy + 0.75], label='เก้าอี้')
                        n_ += 1
                    xx += 2.4
                yy += 2.4
            place('cabinet', 1.2, 0.5, 1.9, bx1 - 0.7, by1 - 0.3)
        if f == 0:
            # lobby: service counters along one side (clerks behind), waiting benches on the other, queue kiosk near the door
            lb = lobby.buffer(-0.5)
            rot_in = math.atan2(iny, inx)
            k_ok = 0
            for sg in (1, -1):
                for k in range(3):
                    dd_ = 2.6 + k * 2.3
                    lat = lob_w / 2 - 1.3
                    cxp, cyp = dc[0] + inx * dd_ + wax * lat * sg, dc[1] + iny * dd_ + way * lat * sg
                    r = shapely.affinity.rotate(box(cxp - 1.0, cyp - 0.35, cxp + 1.0, cyp + 0.35), rot_in, origin=(cxp, cyp), use_radians=True)
                    if not lb.contains(r): continue
                    if any(Point(d_['c']).buffer(1.6).intersects(r.buffer(0.9)) for d_ in it.doors if d_['f'] == 0): continue   # keep room doors clear (clerk stands behind)
                    usep = (cxp - wax * sg * 0.95, cyp - way * sg * 0.95)
                    it.add_furn(0, 'svccounter', cxp, cyp, 2.0, 0.7, 1.05, rot=rot_in, act='service', use=usep, face=(wax * sg, way * sg),
                                label='ช่องบริการ %d' % (k_ok + 1))
                    clerk = (cxp + wax * sg * 0.75, cyp + way * sg * 0.75)
                    if lobby.buffer(-0.3).contains(Point(clerk)):
                        it.npcs.append(dict(role='clerk', name='เจ้าหน้าที่ช่อง %d' % (k_ok + 1), f=0, x=clerk[0], y=clerk[1], face=(-wax * sg, -way * sg),
                                            hours=[8.5, 16.5], lines=(['ติดต่อเรื่องสมัครเรียนหรือเอกสารคะ', 'รับบัตรคิวที่ตู้ก่อนนะคะ', 'ห้องเรียนอยู่ชั้น 2 กับชั้น 3 ค่ะ'] if school else
                                                                      ['ติดต่อเรื่องอะไรคะ', 'กรุณารับบัตรคิวที่ตู้ก่อนนะคะ', 'เอกสารครบแล้วค่ะ'])))
                    k_ok += 1
                if k_ok: 
                    for k in range(2):
                        dd_ = 3.2 + k * 2.6; lat = lob_w / 2 - 1.0
                        cxp, cyp = dc[0] + inx * dd_ - wax * lat * sg, dc[1] + iny * dd_ - way * lat * sg
                        r = shapely.affinity.rotate(box(cxp - 1.0, cyp - 0.25, cxp + 1.0, cyp + 0.25), rot_in, origin=(cxp, cyp), use_radians=True)
                        if lb.contains(r) and not any(Point(d_['c']).buffer(1.6).intersects(r) for d_ in it.doors if d_['f'] == 0):
                            it.add_furn(0, 'bench', cxp, cyp, 2.0, 0.5, 0.45, rot=rot_in, act='sit', use=(cxp + wax * sg * 0.8, cyp + way * sg * 0.8),
                                        face=(wax * sg, way * sg), seat=[cxp, cyp], label='เก้าอี้รอคิว')
                    break
            kx, ky = dc[0] + inx * 1.6 + wax * 2.2, dc[1] + iny * 1.6 + way * 2.2
            it.add_furn(0, 'kiosk', kx, ky, 0.5, 0.5, 1.4, rot=rot_in, act='queue', use=(kx - wax * 0.85, ky - way * 0.85), face=(wax, way), label='ตู้กดบัตรคิว')
    it.add_door(0, dc[0], dc[1], wax, way, 2.4, 'slide', ext=True, name='ทางเข้าหลัก')
    it.doors[-1]['out'] = (-inx, -iny)
    it.ext_gaps[0].append(LineString([(dc[0] - wax * 1.2, dc[1] - way * 1.2), (dc[0] + wax * 1.2, dc[1] + way * 1.2)]).buffer(EXT_T + 0.1, cap_style=2))
    it.npcs.append(dict(role='guard', name='รปภ.', f=0, x=dc[0] + inx * 1.6 - wax * 2.0, y=dc[1] + iny * 1.6 - way * 2.0, face=(-inx, -iny), hours=[0, 24],
                        lines=(['สวัสดีครับ มาติดต่อวิทยาลัยเชิญด้านในครับ', 'ห้องเรียนขึ้นบันไดหรือลิฟต์ตรงทางเดินครับ', 'อาคารนี้เป็นอาคารจำลองในเกมนะครับ'] if school else
                               ['สวัสดีครับ ติดต่อราชการเชิญด้านในครับ', 'ลิฟต์อยู่ตรงทางเดินครับ', 'เปิดให้บริการ 08:30–16:30 น.'])))
    return it


# ===================================================================== BTS station (elevated)

def build_station(id_, b, name, flights, levels_y=(0.15, 4.6, 10.9), roof_h=4.2):
    """สถานีรถไฟฟ้ายกระดับบนขอบเขตจริงจาก OSM
    flights: [dict(kind='stairs'|'escalator', ground=(x,z), top=(x,z), bridge=[(x,z),...] (top -> entrance))]  — ตำแหน่งจริงจาก OSM
    ชั้น 0 = ทางเท้า (ไม่มีพื้นในตัวอาคาร), ชั้น 1 = ชั้นจำหน่ายตั๋ว, ชั้น 2 = ชานชาลา"""
    F = Frame(0, 0, 1, 0, 0, 1)                         # world coordinates
    fp = b['poly'].buffer(0)
    ys = list(levels_y)
    fh = [ys[1] - ys[0], ys[2] - ys[1], roof_h]
    it = Interior(id_, b['id'], name, 'station', F, fp, fh, base_y=ys[0])
    it.ys = ys
    it.accessible = [0, 1, 2]
    it.ground_inner = False
    it.skip_floor = {0}
    it.wall_h = {2: 1.15}
    it.windows_on = False
    it.extra_area = {f: [] for f in range(3)}
    it.bridges = []
    it.stair_kind = []
    # station axes from the minimum rotated rectangle (long axis = along the tracks)
    mrr = fp.minimum_rotated_rectangle; cs = list(mrr.exterior.coords)[:4]
    e1, e2 = math.dist(cs[0], cs[1]), math.dist(cs[1], cs[2])
    (ax_, az_), (bx_, bz_) = (cs[0], cs[1]) if e1 >= e2 else (cs[1], cs[2])
    Lx = math.hypot(bx_ - ax_, bz_ - az_); ux, uz = (bx_ - ax_) / Lx, (bz_ - az_) / Lx; vx, vz = -uz, ux
    c = fp.centroid
    U = lambda x, z: (x - c.x) * ux + (z - c.y) * uz
    V = lambda x, z: (x - c.x) * vx + (z - c.y) * vz
    W = lambda u, v: (c.x + ux * u + vx * v, c.y + uz * u + vz * v)
    us = [U(*p) for p in fp.exterior.coords]; vs = [V(*p) for p in fp.exterior.coords]
    umin, umax, vmin, vmax = min(us), max(us), min(vs), max(vs)
    def rect(u0, u1, v0, v1): return Polygon([W(u0, v0), W(u1, v0), W(u1, v1), W(u0, v1)])
    # --- street -> concourse flights on real OSM stairs / escalator lines
    rise = ys[1] - ys[0]
    for fl in flights:
        gx, gz = fl['ground']; tx, tz = fl['top']
        L = math.hypot(tx - gx, tz - gz); dx, dz = (tx - gx) / L, (tz - gz) / L
        run = rise / math.tan(math.radians(30)) if fl['kind'] == 'escalator' else round(rise / RISER) * TREAD
        run = min(run, L - 0.5)
        w = 1.7 if fl['kind'] == 'escalator' else 1.8
        top = (gx + dx * run, gz + dz * run)
        it.add_stairs(0, gx, gz, top[0], top[1], w)
        it.stair_kind.append(fl['kind'])
        line = [top, (tx, tz)] + list(fl['bridge'])
        br = LineString(line).buffer(1.25, cap_style=2, join_style=2).union(Point(line[-1]).buffer(1.6))
        it.extra_area[1].append(br)
        it.bridges.append(dict(pts=line, w=2.5, level=1))
        ent = fl['bridge'][-1]
        it.ext_gaps[1].append(Point(ent).buffer(1.6))
        it.flights = getattr(it, 'flights', []) + [dict(kind=fl['kind'], a=(gx, gz), b=top, osm=fl.get('osm'))]
    # --- concourse: fare gates across the middle, ticket machines + office on the entrance side
    ent_u = sum(U(*fl['bridge'][-1]) for fl in flights) / max(1, len(flights))
    side = 1 if ent_u > 0 else -1                       # +u half holds the entrances (unpaid)
    gate_u = 0.0
    nG = int((vmax - vmin - 2.0) // 1.5)
    for k in range(nG):
        v = vmin + 1.2 + k * 1.5
        p = W(gate_u, v)
        if not it.inner.buffer(-0.6).contains(Point(p)): continue
        it.add_furn(1, 'gate', p[0], p[1], 1.2, 0.3, 1.05, rot=math.atan2(uz, ux), act='gate', label='ประตูอัตโนมัติ')
    uu = side * 9.0; vv = vmin + 1.0
    for k in range(4):
        p = W(uu + k * 1.1 - 1.6, vv)
        q = W(uu + k * 1.1 - 1.6, vv + 0.95)
        it.add_furn(1, 'ticket', p[0], p[1], 0.8, 0.5, 1.7, rot=math.atan2(uz, ux), act='ticket', use=q, face=(vx, vz), label='ตู้จำหน่ายบัตรโดยสาร')
    po = W(uu, vmax - 1.0)
    it.add_furn(1, 'svccounter', po[0], po[1], 2.4, 0.7, 1.05, rot=math.atan2(uz, ux), act='service', use=W(uu, vmax - 2.1), face=(-vx, -vz), label='ห้องจำหน่ายตั๋ว')
    cl = W(uu, vmax - 0.45)
    it.npcs.append(dict(role='clerk', name='พนักงานสถานี', f=1, x=cl[0], y=cl[1], face=(-vx, -vz), hours=[5.5, 24],
                        lines=['ซื้อบัตรที่ตู้ได้เลยครับ', 'ขบวนต่อไปมาในอีกไม่กี่นาทีครับ', 'ชานชาลาอยู่ชั้นบนครับ']))
    # --- platforms: side platforms along the long edges, tracks (void) in the middle
    pw = max(3.0, (vmax - vmin) / 2 - 3.6)      # side platforms reach the tracks (OSM tracks run ~2 m either side of the axis)
    band1, band2 = rect(umin - 1, umax + 1, vmin - 1, vmin + pw).intersection(it.inner), rect(umin - 1, umax + 1, vmax - pw, vmax + 1).intersection(it.inner)
    track = rect(umin - 1, umax + 1, vmin + pw, vmax - pw).intersection(it.fp)
    it.voids[2].append(track)
    it.rooms[1] = [('ชั้นจำหน่ายบัตร', it.inner)]
    it.rooms[2] = [('ชานชาลา ไป เคหะฯ', band1), ('ชานชาลา ไป คูคต', band2)]
    # concourse -> platform stairs in the paid half, one per platform
    rise2 = ys[2] - ys[1]; run2 = round(rise2 / RISER) * TREAD
    u_start = -side * 2.5
    for vband in (vmin + pw / 2, vmax - pw / 2):
        a = W(u_start, vband); bb = W(u_start - side * run2, vband)
        if not it.inner.buffer(-0.2).contains(Point(bb)): continue
        it.add_stairs(1, a[0], a[1], bb[0], bb[1], 1.6)
        it.stair_kind.append('stairs')
    # platform furniture: benches + edge strip, NPC guard
    for vband, s_ in ((vmin + pw * 0.3, 1), (vmax - pw * 0.3, -1)):
        for uk in (6.0, 14.0, -20.0):
            p = W(side * uk, vband); q = W(side * uk, vband + s_ * 0.8)
            if it.inner.buffer(-0.5).contains(Point(p)) and not any(st['strip'].buffer(1.0).contains(Point(q)) for st in it.stairs):
                it.add_furn(2, 'bench', p[0], p[1], 2.0, 0.5, 0.45, rot=math.atan2(uz, ux), act='sit', use=q, face=(vx * s_, vz * s_), seat=list(p), label='ม้านั่งชานชาลา')
    g = W(-side * 24, vmin + pw * 0.5)
    it.npcs.append(dict(role='guard', name='เจ้าหน้าที่ชานชาลา', f=2, x=g[0], y=g[1], face=(vx, vz), hours=[5.5, 24],
                        lines=['กรุณายืนหลังเส้นเหลืองครับ', 'ให้ผู้โดยสารลงก่อนนะครับ']))
    it.station = dict(u=(ux, uz), v=(vx, vz), c=(c.x, c.y), umin=umin, umax=umax, vmin=vmin, vmax=vmax, pw=pw, side=side, gateU=gate_u)
    return it


# ===================================================================== fresh market (open hall on a real OSM footprint)

def _frame_of(poly_w):
    mrr = poly_w.minimum_rotated_rectangle; cs = list(mrr.exterior.coords)[:4]
    e1, e2 = math.dist(cs[0], cs[1]), math.dist(cs[1], cs[2])
    (ax_, az_), (bx_, bz_) = (cs[0], cs[1]) if e1 >= e2 else (cs[1], cs[2])
    L = math.hypot(bx_ - ax_, bz_ - az_); ux, uz = (bx_ - ax_) / L, (bz_ - az_) / L
    c = poly_w.centroid
    return Frame(c.x, c.y, ux, uz, -uz, ux)

def _ext_doors(it, F, ped_w, width, kind, min_edge, name, max_doors=6, spacing=None):
    """openings in the exterior wall on edges that face a pedestrian area (world polygon)"""
    ring = list(it.fp.exterior.coords); ccw = it.fp.exterior.is_ccw; made = 0
    for k in range(len(ring) - 1):
        a, b = ring[k], ring[k + 1]; L = math.dist(a, b)
        if L < min_edge: continue
        ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
        nx, ny = (uy, -ux) if ccw else (-uy, ux)          # outward normal (local)
        n = 1 if spacing is None else max(1, int(L // spacing))
        for s in range(n):
            t = (s + 0.5) / n; cx, cy = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
            ow = F.w(cx + nx * 3.0, cy + ny * 3.0)
            if ped_w.distance(Point(ow)) > 6: continue
            it.add_door(0, cx - nx * EXT_T / 2, cy - ny * EXT_T / 2, ux, uy, width, kind, ext=True, name=name)
            it.doors[-1]['out'] = (nx, ny)
            it.ext_gaps[0].append(LineString([(cx - ux * width / 2, cy - uy * width / 2), (cx + ux * width / 2, cy + uy * width / 2)]).buffer(EXT_T + 0.1, cap_style=2))
            made += 1
            if made >= max_doors: return made
    return made

MARKET_STALLS = [('market_veg', 'แผงผัก', 'veg'), ('market_fruit', 'แผงผลไม้', 'fruit'), ('market_fish', 'แผงปลาและอาหารทะเล', 'fish'),
                 ('market_meat', 'แผงหมูไก่', 'meat'), ('market_sweet', 'แผงขนมไทย', 'sweet'), ('market_cook', 'แผงกับข้าว', 'cook')]
VENDORS = ['แม่ค้าผัก', 'ป้าขายผลไม้', 'เฮียขายปลา', 'เจ๊ขายหมู', 'ยายขายขนม', 'พี่ขายกับข้าว']

def build_market(id_, b, name, ped_w):
    """ตลาดสด: โถงโล่งหลังคาสูง แผงค้าเรียงเป็นแถว ทางเดินระหว่างแผง ประตูเปิดโล่งด้านที่ติดทางเดิน"""
    F = _frame_of(b['poly'])
    fp = F.geom_l(b['poly']).buffer(0)
    it = Interior(id_, b['id'], name, 'market', F, fp, [5.2])
    it.windows_on = False
    nd = _ext_doors(it, F, ped_w, 3.6, 'open', 5.0, 'ทางเข้าตลาด', max_doors=6, spacing=22)
    inner = it.inner; minx, miny, maxx, maxy = inner.bounds
    W = maxy - miny                                     # hall width across (local y); long axis = local x
    # stall rows: two rows back-to-back along the long axis in the middle, plus rows along both long walls
    rows = []
    if W >= 11: rows = [(miny + 1.0, 1), (0.0 - 0.65, -1), (0.0 + 0.65, 1), (maxy - 1.0, -1)]
    elif W >= 7: rows = [(miny + 1.0, 1), (maxy - 1.0, -1)]
    door_zone = unary_union([LineString([(d['c'][0] - d['a'][0] * 2.6, d['c'][1] - d['a'][1] * 2.6), (d['c'][0] + d['a'][0] * 2.6, d['c'][1] + d['a'][1] * 2.6)]).buffer(3.2) for d in it.doors]) if it.doors else Polygon()
    k = 0; vend = 0
    for (ry, face) in rows:
        x = minx + 2.5
        while x < maxx - 2.5:
            sw, sd = 2.4, 1.2
            r = box(x - sw / 2, ry - sd / 2, x + sw / 2, ry + sd / 2)
            if inner.buffer(-0.3).contains(r) and not r.intersects(door_zone):
                cat, label, look = MARKET_STALLS[k % len(MARKET_STALLS)]
                use = (x, ry + face * 1.35)
                it.add_furn(0, 'stall', x, ry, sw, sd, 0.85, act='buy', use=use, face=(0, -face), label=label, items=cat, v=look)
                if k % 2 == 0 and vend < 8:
                    it.npcs.append(dict(role='vendor', name=VENDORS[k % len(VENDORS)], f=0, x=x, y=ry - face * 0.95, face=(0, face), hours=[4.5, 18],
                                        lines=['ของสด ๆ เพิ่งมาเมื่อเช้า', 'เอาอะไรดีจ๊ะ', 'ลดให้นิดหน่อยก็ได้', 'ตลาดเช้าคนเยอะหน่อยนะ']))
                    vend += 1
                k += 1
            x += 3.1
    it.rooms[0] = [('โถงตลาด', inner)]
    it.stall_count = k; it.door_count = nd
    return it


def build_shrine(id_, b, name, front_w):
    """ศาลเจ้าขนาดเล็ก (อาคารสร้างเติม): ห้องเดียว แท่นบูชา กระถางธูป ตู้บริจาค ประตูเปิดด้านหน้า"""
    F = _frame_of(b['poly'])
    fp = F.geom_l(b['poly']).buffer(0)
    it = Interior(id_, b['id'], name, 'shrine', F, fp, [4.2])
    it.windows_on = False
    fx, fy = F.l(*front_w)
    # front = the exterior edge closest to the given world point
    ring = list(fp.exterior.coords); ccw = fp.exterior.is_ccw
    best = min(range(len(ring) - 1), key=lambda k: Point((ring[k][0] + ring[k + 1][0]) / 2, (ring[k][1] + ring[k + 1][1]) / 2).distance(Point(fx, fy)))
    a, bb = ring[best], ring[best + 1]; L = math.dist(a, bb); ux, uy = (bb[0] - a[0]) / L, (bb[1] - a[1]) / L
    nx, ny = (uy, -ux) if ccw else (-uy, ux)
    cx, cy = (a[0] + bb[0]) / 2, (a[1] + bb[1]) / 2; wdt = min(3.2, L - 1.2)
    it.add_door(0, cx - nx * EXT_T / 2, cy - ny * EXT_T / 2, ux, uy, wdt, 'open', ext=True, name='หน้าศาล')
    it.doors[-1]['out'] = (nx, ny)
    it.ext_gaps[0].append(LineString([(cx - ux * wdt / 2, cy - uy * wdt / 2), (cx + ux * wdt / 2, cy + uy * wdt / 2)]).buffer(EXT_T + 0.1, cap_style=2))
    # back wall = farthest point from the door along -n
    c = it.inner.centroid; depth = max((Point(p).distance(Point(cx, cy)) for p in it.inner.exterior.coords))
    bx, by = cx - nx * (depth - 1.0), cy - ny * (depth - 1.0)
    if not it.inner.buffer(-0.8).contains(Point(bx, by)): bx, by = c.x - nx * 1.5, c.y - ny * 1.5
    rot = math.atan2(uy, ux)
    it.add_furn(0, 'altar', bx, by, min(3.2, L - 2), 1.0, 1.2, rot=rot, act='pray', use=(bx + nx * 2.6, by + ny * 2.6), face=(-nx, -ny), label='ไหว้ขอพร')
    tx, ty = bx + nx * 1.6, by + ny * 1.6
    it.add_furn(0, 'incense', tx, ty, 0.7, 0.7, 0.9, rot=rot)
    dx_, dy_ = cx - nx * 1.8 + ux * (wdt / 2 + 0.6), cy - ny * 1.8 + uy * (wdt / 2 + 0.6)
    if it.inner.buffer(-0.5).contains(Point(dx_, dy_)):
        it.add_furn(0, 'donation', dx_, dy_, 0.5, 0.4, 0.8, rot=rot, act='donate', use=(dx_ - ux * 0.9, dy_ - uy * 0.9), face=(ux, uy), label='ตู้บริจาค')
    it.npcs.append(dict(role='keeper', name='ผู้ดูแลศาล', f=0, x=bx + ux * 1.9, y=by + uy * 1.9 + 0.0, face=(nx, ny), hours=[6, 19],
                        lines=['เชิญไหว้ขอพรได้เลย', 'ธูปเทียนอยู่ที่โต๊ะหน้าแท่นบูชา', 'ระวังธูปร้อนนะ']))
    it.rooms[0] = [('ห้องบูชา', it.inner)]
    return it
