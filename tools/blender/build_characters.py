"""Characters for the game, modelled procedurally with Blender (bpy).

    python3 tools/blender/build_characters.py public/models [render_dir]

Output: characters.glb — one skinned mesh + armature per character:
  player      "ปลาทู" (งอบ, striped shirt, ผ้าขาวม้า sash, yellow backpack, sandals)
  npc_man, npc_woman, npc_elder   generic townspeople; the game recolours skin/top/bottom/hair/shoes per NPC

All designs are original and generic (no real people, brands or logos).
Bones (same set for every character): hips, spine, head, thigh.L/R, shin.L/R, upperarm.L/R, forearm.L/R
"""
import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector

sys.path.insert(0, os.path.dirname(__file__))
from common import (activate, apply_mods, export_glb, hexc, join, link, paint, rbox, render, reset, rigid,  # noqa: E402
                    smooth, solid, sphere, torus, cylinder, tri_count)

# part ids (see common.py) — the game may override 0..4 and 7 per NPC
SKIN, TOP, BOTTOM, HAIR, SHOES, DARK, WHITE, ACC, TOP2, FIXED = 0, 1, 2, 3, 4, 5, 6, 7, 8, 9


def skeleton(h=1.0, build='m'):
    """joint positions (Blender coords, facing -Y). h scales height; build: m(an) / w(oman) / e(lder)"""
    # proportions of an average Thai adult (a fuller body than the Phase 6 version, which read as stick-thin from the side)
    hipw = 0.095 if build != 'w' else 0.1
    sh = 0.185 if build != 'w' else 0.168
    J = {
        'pelvis': (0, 0, 0.80), 'waist': (0, 0.005, 0.95), 'ribs': (0, 0.0, 1.05), 'chest': (0, 0.0, 1.13), 'neck': (0, 0.01, 1.255),
        'hip.L': (hipw, 0, 0.80), 'knee.L': (hipw + 0.01, -0.012, 0.445), 'ankle.L': (hipw + 0.015, 0.01, 0.085), 'toe.L': (hipw + 0.02, -0.10, 0.035),
        'shoulder.L': (sh, 0.005, 1.2), 'elbow.L': (sh + 0.065, 0.015, 0.96), 'wrist.L': (sh + 0.095, -0.01, 0.76), 'hand.L': (sh + 0.1, -0.02, 0.7),
    }
    if build == 'e':     # elder: slight stoop
        J['chest'] = (0, -0.02, 1.11); J['ribs'] = (0, -0.01, 1.03); J['neck'] = (0, -0.045, 1.22)
        J['shoulder.L'] = (sh, -0.025, 1.175); J['elbow.L'] = (sh + 0.06, -0.01, 0.94)
    out = {}
    for k, v in J.items():
        out[k] = Vector(v) * h
        if k.endswith('.L'):
            out[k[:-2] + '.R'] = Vector((-v[0], v[1], v[2])) * h
    return out


def radii(build='m'):
    w = build == 'w'
    return {
        # (width, depth) skin radii — the subdivision shrinks these by ~25–35 %, so they are larger than the final half-sizes
        'pelvis': (0.16 if not w else 0.17, 0.16), 'waist': (0.145 if not w else 0.135, 0.15), 'chest': (0.18 if not w else 0.165, 0.2),
        # 'ribs' carries the chest volume: the skin modifier ignores the radius of a branch vertex (chest joins neck + both arms)
        'ribs': (0.165 if not w else 0.15, 0.17 if not w else 0.165),
        'neck': (0.062, 0.062), 'hip': (0.12, 0.135), 'knee': (0.082, 0.088), 'ankle': (0.052, 0.055), 'toe': (0.046, 0.033),
        'shoulder': (0.078, 0.078), 'elbow': (0.06, 0.06), 'wrist': (0.044, 0.038), 'hand': (0.034, 0.025),
    }


EDGES = [('pelvis', 'waist'), ('waist', 'ribs'), ('ribs', 'chest'), ('chest', 'neck')]
for s in ('L', 'R'):
    EDGES += [('pelvis', f'hip.{s}'), (f'hip.{s}', f'knee.{s}'), (f'knee.{s}', f'ankle.{s}'), (f'ankle.{s}', f'toe.{s}'),
              ('chest', f'shoulder.{s}'), (f'shoulder.{s}', f'elbow.{s}'), (f'elbow.{s}', f'wrist.{s}'), (f'wrist.{s}', f'hand.{s}')]


def body_mesh(name, J, build, subdiv):
    names = list(J.keys())
    me = bpy.data.meshes.new(name)
    me.from_pydata([J[n] for n in names], [(names.index(a), names.index(b)) for a, b in EDGES], [])
    o = link(bpy.data.objects.new(name, me))
    sk = o.modifiers.new('skin', 'SKIN')
    sk.branch_smoothing = 0.6
    sk.use_smooth_shade = True
    R = radii(build)
    for i, n in enumerate(names):
        key = n.split('.')[0]
        sv = me.skin_vertices[0].data[i]
        sv.radius = R[key]
        sv.use_root = (n == 'pelvis')
    ss = o.modifiers.new('sub', 'SUBSURF')
    ss.levels = subdiv
    ss.render_levels = subdiv
    apply_mods(o)
    smooth(o)
    return o


def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(1e-9, ab.length_squared)))
    return (p - (a + ab * t)).length, t


def region(p, J):
    """nearest skeleton segment -> (name, t along it)"""
    best = None
    for a, b in EDGES:
        d, t = seg_dist(p, J[a], J[b])
        if best is None or d < best[0]:
            best = (d, a, b, t)
    _, a, b, t = best
    if a in ('pelvis', 'waist', 'ribs', 'chest'):
        return ('torso' if not b.startswith('hip') else 'hipjoint'), t
    ka = a.split('.')[0]
    return {'hip': 'thigh', 'knee': 'shin', 'ankle': 'foot', 'shoulder': 'upperarm', 'elbow': 'forearm', 'wrist': 'hand'}.get(ka, 'torso'), t


def head_parts(c, R, style, hair_rgb, skin_rgb, cheeks=False, brows_rgb=(0.12, 0.08, 0.06), lo=False):
    """head sphere + face + hair; all rigid to 'head'. c = head centre"""
    parts = []
    hd = sphere('head', R, c, seg=16 if lo else 24, rings=12 if lo else 16, scale=(1.0, 0.96, 1.04))
    # slightly flatter face / fuller cheeks
    for v in hd.data.vertices:
        d = v.co - c
        if d.y < 0 and d.z < 0:
            v.co.y += 0.01 * (-d.z / R)       # jaw a little back
    solid(hd, skin_rgb, SKIN); parts.append(hd)
    fwd = Vector((0, -1, 0))

    def on_face(x, z, inset=0.0):
        y = -math.sqrt(max(0.0, (R * 0.96) ** 2 - x * x - (z / 1.04) ** 2 * 1.0)) + inset
        return Vector((c.x + x, c.y + y, c.z + z))
    for sx in (-1, 1):
        e = sphere('eye', 0.024, on_face(sx * 0.055, 0.005, 0.006), seg=8 if lo else 12, rings=6 if lo else 8, scale=(0.85, 0.5, 1.2))
        solid(e, (0.06, 0.05, 0.05), DARK); parts.append(e)
        hl = sphere('hl', 0.0075, on_face(sx * 0.055 + 0.007, 0.016, -0.004), seg=8, rings=6, scale=(1, 0.5, 1))
        solid(hl, (1, 1, 1), WHITE); parts.append(hl)
        br = rbox('brow', (0.045, 0.012, 0.011), on_face(sx * 0.058, 0.052, 0.0), bevel=0.004, segs=1, rot=(sx * 0.15, 'Y'))
        solid(br, brows_rgb, HAIR if style != 'player' else DARK); parts.append(br)
        ear = sphere('ear', 0.03, (c.x + sx * R * 0.97, c.y + 0.005, c.z - 0.005), seg=8 if lo else 10, rings=6 if lo else 8, scale=(0.45, 0.8, 1.1))
        solid(ear, skin_rgb, SKIN); parts.append(ear)
        if cheeks:
            ck = sphere('cheek', 0.022, on_face(sx * 0.085, -0.035, 0.004), seg=10, rings=6, scale=(1, 0.3, 0.75))
            solid(ck, (0.93, 0.52, 0.45), FIXED); parts.append(ck)
    nose = sphere('nose', 0.019, on_face(0, -0.02, -0.012), seg=10, rings=8, scale=(1, 0.9, 0.9))
    solid(nose, skin_rgb, SKIN); parts.append(nose)
    mouth = torus('mouth', 0.022, 0.0055, on_face(0, -0.045, 0.002), seg=10, rseg=6, arc=(math.pi * 1.15, math.pi * 1.85), rot=(math.pi / 2, 'X'))
    solid(mouth, (0.45, 0.14, 0.12), FIXED); parts.append(mouth)
    # hair
    hair = sphere('hair', R * 1.07, c + Vector((0, 0.01, 0.01)), seg=18 if lo else 28, rings=12 if lo else 18, scale=(1.0, 0.98, 1.04))
    bm = bmesh.new(); bm.from_mesh(hair.data)
    kill = []
    for v in bm.verts:
        d = v.co - c
        front = -d.y / R          # 1 at the face, -1 at the back
        if style in ('short', 'player', 'elder'):
            lim = 0.045 + (0.03 if style == 'elder' else 0) + 0.05 * max(0, front) - 0.13 * max(0, -front)   # hairline: high at the forehead, low at the nape
        elif style == 'bob':
            lim = 0.05 + 0.04 * max(0, front) - 0.2 * max(0, -front) - 0.09 * (1 - abs(front))
        else:
            lim = 0.0
        side = abs(d.x) / R
        if style in ('short', 'player', 'elder') and side > 0.75 and front > -0.2:
            lim = max(lim, 0.0)    # above the ears
        if d.z < lim:
            kill.append(v)
        else:
            # tufts: gentle noise on the shell
            a = math.atan2(d.y, d.x); b = d.z / R
            v.co += d.normalized() * (0.006 * math.sin(a * 9) * math.sin(b * 7 + 1) + (0.008 if style == 'bob' else 0))
    bmesh.ops.delete(bm, geom=kill, context='VERTS')
    bm.to_mesh(hair.data); bm.free()
    sol = hair.modifiers.new('sol', 'SOLIDIFY'); sol.thickness = 0.012; sol.offset = 1
    apply_mods(hair)
    solid(hair, hair_rgb, HAIR); parts.append(hair)
    if style == 'bob':      # small bun at the back
        bun = sphere('bun', 0.055, c + Vector((0, R * 0.95, 0.04)), seg=14, rings=10)
        solid(bun, hair_rgb, HAIR); parts.append(bun)
    for p in parts:
        rigid(p, 'head')
    return parts


def armature(name, J):
    arm_d = bpy.data.armatures.new(name + '_rig')
    arm = link(bpy.data.objects.new(name + '_rig', arm_d))
    activate(arm)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm_d.edit_bones

    def bone(n, h, t, parent=None):
        b = eb.new(n); b.head = h; b.tail = t
        if parent:
            b.parent = eb[parent]
        b.use_connect = False
        return b
    bone('hips', J['pelvis'], J['waist'])
    bone('spine', J['waist'], J['neck'], 'hips')
    bone('head', J['neck'], J['neck'] + Vector((0, 0, 0.25)), 'spine')
    for s in ('L', 'R'):
        bone(f'thigh.{s}', J[f'hip.{s}'], J[f'knee.{s}'], 'hips')
        bone(f'shin.{s}', J[f'knee.{s}'], J[f'ankle.{s}'], f'thigh.{s}')
        bone(f'upperarm.{s}', J[f'shoulder.{s}'], J[f'elbow.{s}'], 'spine')
        bone(f'forearm.{s}', J[f'elbow.{s}'], J[f'hand.{s}'], f'upperarm.{s}')
    bpy.ops.object.mode_set(mode='OBJECT')
    return arm


def weights_from_segments(obj, J):
    """skin weights by distance to bone segments (smooth falloff); robust and deterministic (no heat solver)"""
    bones = {'hips': ('pelvis', 'waist'), 'spine': ('waist', 'neck'), 'head': ('neck', None)}
    for s in ('L', 'R'):
        bones[f'thigh.{s}'] = (f'hip.{s}', f'knee.{s}'); bones[f'shin.{s}'] = (f'knee.{s}', f'toe.{s}')
        bones[f'upperarm.{s}'] = (f'shoulder.{s}', f'elbow.{s}'); bones[f'forearm.{s}'] = (f'elbow.{s}', f'hand.{s}')
    groups = {b: (obj.vertex_groups.get(b) or obj.vertex_groups.new(name=b)) for b in bones}
    for v in obj.data.vertices:
        p = v.co
        side = 'L' if p.x > 0 else 'R'
        ds = {}
        for b, (a, t) in bones.items():
            if b.endswith('.L') and side == 'R' and abs(p.x) > 0.03: continue
            if b.endswith('.R') and side == 'L' and abs(p.x) > 0.03: continue
            if t is None:
                d = (p - J[a]).length if p.z < J[a].z else 0.0
            elif b == 'shin.L' or b == 'shin.R':
                d1, _ = seg_dist(p, J[a], J[f'ankle.{side}']); d2, _ = seg_dist(p, J[f'ankle.{side}'], J[t]); d = min(d1, d2)
            else:
                d, _ = seg_dist(p, J[a], J[t])
            ds[b] = d
        # limbs belong to their chain: anything clearly on the leg/arm side gets no torso weight
        dmin = min(ds.values())
        w = {b: math.exp(-((d - dmin) / 0.03) ** 2) for b, d in ds.items() if d - dmin < 0.08}
        tot = sum(w.values())
        for b, x in w.items():
            if x / tot > 0.02:
                groups[b].add([v.index], x / tot, 'REPLACE')


def cut_boundaries(obj, J, C):
    """add edge loops exactly where clothing ends, so colour borders are clean lines instead of jagged face edges"""
    bm = bmesh.new(); bm.from_mesh(obj.data)
    planes = [(Vector((0, 0, J['pelvis'].z + 0.07 - C.get('top_len', 0.0))), Vector((0, 0, 1)))]
    sl = C.get('sleeve', 0.55)
    for s in ('L', 'R'):
        if sl <= 1.0:
            a, b = J[f'shoulder.{s}'], J[f'elbow.{s}']
        else:
            a, b = J[f'elbow.{s}'], J[f'wrist.{s}']; sl -= 1.0
        planes.append((a + (b - a) * sl, (b - a).normalized()))
        sl = C.get('sleeve', 0.55)
        pants = C.get('pants', 'long')
        if pants == 'capri':
            a, b = J[f'knee.{s}'], J[f'toe.{s}']
            planes.append((J[f'knee.{s}'] + (J[f'ankle.{s}'] - J[f'knee.{s}']) * 0.6, (J[f'ankle.{s}'] - J[f'knee.{s}']).normalized()))
        elif pants == 'long':
            planes.append((J[f'ankle.{s}'], (J[f'ankle.{s}'] - J[f'knee.{s}']).normalized()))
        else:
            planes.append((J[f'knee.{s}'], (J[f'knee.{s}'] - J[f'hip.{s}']).normalized()))
    for co, no in planes:
        geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=co, plane_no=no)
    bm.to_mesh(obj.data); bm.free()
    smooth(obj)


def outfit_painter(J, top, bottom, skin, shoes, sleeve=0.55, pants='shorts', stripes=None, top_len=0.0):
    knee_z = J['knee.L'].z
    def fn(c, n, i):
        reg, t = region(c, J)
        if reg in ('upperarm', 'forearm'):
            # faces on the side of the chest that happen to be nearer the hanging arm still belong to the shirt
            d, tt = seg_dist(c, J['waist'], J['neck']); q = J['waist'] + (J['neck'] - J['waist']) * tt
            if ((c.x - q.x) / 0.165) ** 2 + ((c.y - q.y) / 0.115) ** 2 < 1.0:
                reg = 'torso'
        if reg in ('torso', 'hipjoint'):
            if c.z < J['pelvis'].z + 0.07 - top_len:
                return bottom, BOTTOM
            if stripes and (int((c.z - 0.5) / 0.035) % 2 == 0):
                return stripes, TOP2
            return top, TOP
        if reg == 'upperarm':
            if t < sleeve:
                return (stripes if stripes and int((c.z - 0.5) / 0.035) % 2 == 0 else top), (TOP2 if stripes and int((c.z - 0.5) / 0.035) % 2 == 0 else TOP)
            return skin, SKIN
        if reg == 'forearm':
            return (top, TOP) if sleeve > 1.0 and t < sleeve - 1.0 else (skin, SKIN)
        if reg == 'hand':
            return skin, SKIN
        if reg == 'thigh':
            return bottom, BOTTOM
        if reg == 'shin':
            if pants == 'long' or (pants == 'capri' and t < 0.6):
                return bottom, BOTTOM
            return skin, SKIN
        if reg == 'foot':
            return (shoes, SHOES) if pants != 'shorts' else (skin, SKIN)
        return skin, SKIN
    return fn


def build_person(name, build='m', style='short', h=1.0, subdiv=1, cols=None, player=False):
    J = skeleton(h, build)
    C = cols
    body = body_mesh(name + '_body', J, build, subdiv)
    if not player:
        dec = body.modifiers.new('dec', 'DECIMATE'); dec.ratio = 0.5; apply_mods(body); smooth(body)
    cut_boundaries(body, J, C)
    paint(body, outfit_painter(J, C['top'], C['bottom'], C['skin'], C['shoes'], sleeve=C.get('sleeve', 0.55), pants=C.get('pants', 'long'),
                               stripes=C.get('stripes'), top_len=C.get('top_len', 0.0)))
    weights_from_segments(body, J)
    extra = []
    def torso_at(z, band=0.03):
        # front (-y), back (+y) and half-width of the torso at height z (vertices near the centre line, arms excluded)
        vs = [v.co for v in body.data.vertices if abs(v.co.z - z) < band and abs(v.co.x) < 0.2 * h]
        return min(v.y for v in vs), max(v.y for v in vs), max(abs(v.x) for v in vs)
    def surf(x, z, r=0.025):
        # front y, back y and top z of the body surface around (x, z)
        vs = [v.co for v in body.data.vertices if abs(v.co.x - x) < r and abs(v.co.z - z) < r]
        if not vs: return (9.0, -9.0)      # nothing there (e.g. the gap between the legs)
        return min(v.y for v in vs), max(v.y for v in vs)
    def top_at(x, zmax, r=0.02):
        return max(v.co.z for v in body.data.vertices if abs(v.co.x - x) < r and abs(v.co.y) < 0.05 and v.co.z < zmax)
    Rh = 0.155 * h
    hc = J['neck'] + Vector((0, -0.005, 0.125 * h))
    extra += head_parts(hc, Rh, 'player' if player else style, C['hair'], C['skin'], cheeks=player, lo=not player)
    # mitten hands
    for s in ('L', 'R'):
        w_, hd_ = J[f'wrist.{s}'], J[f'hand.{s}']
        d_ = (hd_ - w_).normalized()
        hand = sphere('hand', 0.04 * h, (0, 0, 0), seg=8 if not player else 12, rings=6 if not player else 8, scale=(0.75, 0.55, 1.25))
        hand.location = hd_ - d_ * 0.005; hand.rotation_mode = 'QUATERNION'; hand.rotation_quaternion = (-d_).to_track_quat('Z', 'Y')
        solid(hand, C['skin'], SKIN); extra.append(rigid(hand, f'forearm.{s}'))
    # shoes / sandals
    for s in ('L', 'R'):
        a, t = J[f'ankle.{s}'], J[f'toe.{s}']
        mid = (a + t) / 2
        if player:
            sole = rbox('sole', (0.085, 0.2, 0.022), (mid.x, mid.y - 0.005, 0.011), bevel=0.01, segs=2)
            solid(sole, (0.23, 0.16, 0.11), SHOES)
            strap = rbox('strap', (0.088, 0.03, 0.03), (mid.x, mid.y - 0.03, 0.045), bevel=0.008, segs=1)
            solid(strap, (0.36, 0.2, 0.13), FIXED)
            extra += [rigid(sole, f'shin.{s}'), rigid(strap, f'shin.{s}')]
        else:
            sh = rbox('shoe', (0.09, 0.21, 0.065), (mid.x, mid.y - 0.01, 0.032), bevel=0.025, segs=2)
            solid(sh, C['shoes'], SHOES); extra.append(rigid(sh, f'shin.{s}'))
    if player:
        # งอบ (conical farmer's hat) — woven look by alternating radial strips
        hat = cylinder('hat', 0.30 * h, 0.0, 0.17 * h, hc + Vector((0, 0, 0.17 * h)), seg=32, cap=False)
        so = hat.modifiers.new('sol', 'SOLIDIFY'); so.thickness = 0.012; apply_mods(hat); smooth(hat)
        paint(hat, lambda c, n, i: (((0.86, 0.72, 0.43) if (int((math.atan2(c.y - hc.y, c.x - hc.x) + 4) * 16 / math.pi) % 2) else (0.78, 0.62, 0.35)), FIXED))
        band = cylinder('band', 0.14 * h, 0.135 * h, 0.04, hc + Vector((0, 0, 0.115 * h)), seg=24)
        solid(band, (0.55, 0.23, 0.16), FIXED)
        extra += [rigid(hat, 'head'), rigid(band, 'head')]
        # ผ้าขาวม้า sash (plaid) at the waist + knot
        sz = J['pelvis'].z + 0.075
        f_, b_, hw_ = torso_at(sz)
        sash = torus('sash', hw_ + 0.012, 0.03, (0, (f_ + b_) / 2, sz), seg=28, rseg=8, scale=(1.0, ((b_ - f_) / 2 + 0.012) / (hw_ + 0.012), 1.0))
        def plaid(c, n, i):
            a = math.atan2(c.y, c.x); u = int((a + 4) * 10) % 4; v = int((c.z - sz + 0.05) / 0.018) % 3
            if u == 0 or v == 0:
                return (0.18, 0.3, 0.62), FIXED
            return ((0.95, 0.9, 0.85) if (u == 2 and v == 1) else (0.75, 0.16, 0.13)), FIXED
        paint(sash, plaid)
        knot = rbox('knot', (0.055, 0.03, 0.07), (0.08, f_ - 0.02, sz - 0.03), bevel=0.014, segs=2)
        paint(knot, plaid)
        extra += [rigid(sash, 'hips'), rigid(knot, 'hips')]
        # yellow backpack + straps
        pz = J['chest'].z - 0.04
        cf_, cb_, _ = torso_at(pz, 0.06); by_ = cb_ + 0.055     # pack sits against the back
        pack = rbox('pack', (0.25, 0.12, 0.3), (0, by_, pz), bevel=0.04, segs=3)
        solid(pack, (0.95, 0.76, 0.3), ACC)
        pocket = rbox('pocket', (0.18, 0.05, 0.12), (0, by_ + 0.07, pz - 0.07), bevel=0.02, segs=2)
        solid(pocket, (0.79, 0.6, 0.18), FIXED)
        flap = rbox('flap', (0.24, 0.13, 0.03), (0, by_, pz + 0.15), bevel=0.012, segs=2)
        solid(flap, (0.79, 0.6, 0.18), FIXED)
        extra += [rigid(pack, 'spine'), rigid(pocket, 'spine'), rigid(flap, 'spine')]
        for sx in (-1, 1):
            # strap: from the top of the pack, over the shoulder surface, down the front of the chest
            xs = sx * 0.1; zt = top_at(xs, J['neck'].z + 0.02) + 0.012
            zb = pz + 0.12; zf = J['chest'].z - 0.06
            pts_ = [(xs, by_ - 0.05, zb), (xs, surf(xs, zb + 0.06)[1] + 0.012, zb + 0.06), (xs, 0.0, zt), (xs * 1.08, surf(xs * 1.08, zt - 0.08)[0] - 0.012, zt - 0.08), (xs * 1.12, surf(xs * 1.12, zf)[0] - 0.012, zf)]
            for (a, b) in zip(pts_, pts_[1:]):
                A, B = Vector(a), Vector(b); m = (A + B) / 2; d = B - A
                st = rbox('st', (0.035, 0.012, d.length + 0.01), (0, 0, 0), bevel=0.004, segs=1)
                st.location = m; st.rotation_mode = 'QUATERNION'; st.rotation_quaternion = d.to_track_quat('Z', 'Y')
                solid(st, (0.6, 0.45, 0.12), FIXED); extra.append(rigid(st, 'spine'))
    else:
        if C.get('collar'):
            col = torus('collar', 0.06, 0.014, J['neck'] + Vector((0, 0, -0.02)), seg=16, rseg=6, scale=(1.05, 1.0, 1))
            solid(col, C['top'], TOP); extra.append(rigid(col, 'spine'))
        if C.get('bag'):
            _, _, phw_ = torso_at(J['pelvis'].z + 0.02, 0.04)
            bag = rbox('bag', (0.07, 0.2, 0.16), (-(phw_ + 0.045), 0.03, J['pelvis'].z + 0.02), bevel=0.02, segs=2)
            solid(bag, (0.3, 0.2, 0.14), ACC); extra.append(rigid(bag, 'hips'))
            bf_ = torso_at(J['chest'].z - 0.04, 0.08)[0] - 0.004
            strap = rbox('bst', (0.02, 0.012, 0.6), (0, 0, 0), bevel=0.0, rot=(-0.55, 'Y'))
            for v in strap.data.vertices:
                v.co.y = (bf_ - 0.012) if v.co.y < 0 else bf_
            strap.location = (0.0, 0, J['chest'].z - 0.04)
            solid(strap, (0.25, 0.16, 0.1), ACC); extra.append(rigid(strap, 'spine'))
        if C.get('apron'):
            # apron: follows the front of the body at each corner height (front of the belly/thighs) so it never sinks inside
            _, _, ahw_ = torso_at(J['pelvis'].z + 0.05, 0.04)
            aw_ = 2 * ahw_ - 0.08; az_ = J['pelvis'].z
            ap = rbox('apron', (aw_, 0.015, 0.34), (0, 0, az_), bevel=0.006, segs=1)
            # hangs flat in front of the front-most point of the belly/thighs it covers (rbox vertices are already in body space)
            fy = min(v.co.y for v in body.data.vertices if abs(v.co.x) < aw_ / 2 + 0.02 and abs(v.co.z - az_) < 0.2)
            for v in ap.data.vertices:
                v.co.y += fy - 0.016
            solid(ap, C['apron'], ACC); extra.append(rigid(ap, 'hips'))
    mesh = join([body] + extra, name)
    mesh.data.color_attributes.active_color = mesh.data.color_attributes['Col']
    arm = armature(name, J)
    mesh.parent = arm
    md = mesh.modifiers.new('arm', 'ARMATURE'); md.object = arm
    # limit to 4 influences (glTF), normalise
    activate(mesh)
    bpy.ops.object.vertex_group_limit_total(limit=4)
    bpy.ops.object.vertex_group_normalize_all(lock_active=False)
    print(name, 'triangles', tri_count(mesh), 'verts', len(mesh.data.vertices))
    return arm, mesh


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else 'public/models'
    rdir = sys.argv[2] if len(sys.argv) > 2 else None
    os.makedirs(out, exist_ok=True)
    reset()
    skin = (0.78, 0.55, 0.37)
    chars = []
    chars.append(build_person('player', 'm', 'player', 1.0, 2, dict(skin=skin, top=(0.16, 0.62, 0.56), bottom=(0.42, 0.36, 0.27),
                                                                  hair=(0.1, 0.09, 0.09), shoes=(0.23, 0.16, 0.11), sleeve=0.5, pants='shorts'), player=True))
    chars.append(build_person('npc_man', 'm', 'short', 1.0, 1, dict(skin=(0.72, 0.5, 0.34), top=(0.25, 0.42, 0.7), bottom=(0.22, 0.24, 0.3), hair=(0.08, 0.07, 0.07),
                                                                 shoes=(0.15, 0.13, 0.12), sleeve=0.6, pants='long', collar=True, bag=True)))
    chars.append(build_person('npc_woman', 'w', 'bob', 0.96, 1, dict(skin=(0.82, 0.62, 0.47), top=(0.85, 0.45, 0.5), bottom=(0.3, 0.27, 0.4), hair=(0.1, 0.08, 0.07),
                                                                   shoes=(0.5, 0.3, 0.25), sleeve=0.45, pants='capri', top_len=0.06, apron=(0.9, 0.86, 0.7))))
    chars.append(build_person('npc_elder', 'e', 'elder', 0.95, 1, dict(skin=(0.7, 0.5, 0.36), top=(0.9, 0.88, 0.82), bottom=(0.35, 0.3, 0.25), hair=(0.72, 0.71, 0.69),
                                                                     shoes=(0.3, 0.22, 0.16), sleeve=1.6, pants='long', collar=True)))
    path = os.path.join(out, 'characters.glb')
    export_glb(path, [a for a, m in chars])
    print('wrote', path, os.path.getsize(path) // 1024, 'KB')
    if rdir:
        os.makedirs(rdir, exist_ok=True)
        for i, (a, m) in enumerate(chars):
            a.location.x = (i - 1.5) * 0.75
        render(os.path.join(rdir, 'characters.png'), [m for a, m in chars], (1.2, -4.2, 1.45), (0, 0, 0.85), size=(1200, 800), lens=55)
        # side view: checks body depth (the Phase 6 bodies were paper-thin from the side)
        for i, (a, m) in enumerate(chars):
            a.location.x = 0; a.location.y = (i - 1.5) * 0.75
        render(os.path.join(rdir, 'characters_side.png'), [m for a, m in chars], (5.2, 0.0, 1.2), (0, 0, 0.85), size=(1200, 800), lens=55)


if __name__ == '__main__':
    main()
