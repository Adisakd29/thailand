"""Street props for the game, modelled procedurally with Blender (bpy).

    python3 tools/blender/build_props.py public/models [render_dir]

Output: props.glb — static meshes (vertex colours), origin at ground level:
  tree_broad   broad canopy shade tree (generic, low poly)        — replaces tree variant 0
  tree_tall    taller slim tree                                    — replaces tree variant 1
  tree_palm    coconut palm                                        — replaces tree variant 2
  pole         concrete utility pole with cross-arms, insulators, transformers and a street lamp
               (wire attachment heights are the same as the game's wires: 8.75 / 8.05 / 7.2 / 6.9 m)
  bus_shelter  generic bus stop shelter with bench and sign (front = game +Z)
Generic designs; trees are not botanically specific.
"""
import math
import os
import random
import sys

import bpy
import bmesh
from mathutils import Vector, Matrix, noise

sys.path.insert(0, os.path.dirname(__file__))
from common import activate, apply_mods, cylinder, export_glb, join, obj_from_bm, paint, rbox, render, reset, smooth, solid, sphere, tri_count  # noqa: E402

R = random.Random(7)
TRUNK = (0.42, 0.29, 0.19)
GREENS = [(0.31, 0.54, 0.23), (0.42, 0.63, 0.27), (0.25, 0.48, 0.23), (0.36, 0.58, 0.25)]


def blob(name, c, r, sq=0.8, sub=1, seed=0):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    for v in bm.verts:
        n = noise.noise(v.co * 1.7 + Vector((seed, seed * 2, 0))) * 0.22 * r
        v.co += v.co.normalized() * n
        v.co.z *= sq
        v.co += Vector(c)
    o = obj_from_bm(name, bm)
    base = GREENS[seed % len(GREENS)]
    # lighter on top, darker underneath (cheap ambient occlusion), slight per-face variation
    paint(o, lambda cc, nn, i: (tuple(ch * (0.62 + 0.42 * (0.5 + 0.5 * nn.z) + 0.05 * ((i * 7) % 3)) for ch in base), 0))
    smooth(o)
    return o


def trunk(h, r0, r1, lean=(0, 0), segs=6, pieces=4):
    """tapered, slightly bent trunk from several cylinders"""
    parts = []; p = Vector((0, 0, 0))
    for k in range(pieces):
        a = Vector((lean[0] * k / pieces, lean[1] * k / pieces, h * k / pieces))
        b = Vector((lean[0] * (k + 1) / pieces, lean[1] * (k + 1) / pieces, h * (k + 1) / pieces))
        ra = r0 + (r1 - r0) * k / pieces; rb = r0 + (r1 - r0) * (k + 1) / pieces
        d = b - a
        c = cylinder('tr', ra, rb, d.length * 1.04, (0, 0, 0), seg=segs, cap=False)
        c.location = (a + b) / 2; c.rotation_mode = 'QUATERNION'; c.rotation_quaternion = d.to_track_quat('Z', 'Y')
        solid(c, TRUNK, 0); smooth(c); parts.append(c)
    return parts


def branch(a, b, r):
    a, b = Vector(a), Vector(b); d = b - a
    c = cylinder('br', r, r * 0.7, d.length, (0, 0, 0), seg=5, cap=False)
    c.location = (a + b) / 2; c.rotation_mode = 'QUATERNION'; c.rotation_quaternion = d.to_track_quat('Z', 'Y')
    solid(c, TRUNK, 0); smooth(c)
    return c


def tree_broad():
    P = trunk(3.0, 0.3, 0.2, lean=(0.15, 0.05))
    P += [branch((0.1, 0, 2.6), (1.4, 0.4, 4.0), 0.12), branch((0.1, 0, 2.6), (-1.3, -0.6, 3.9), 0.12), branch((0.15, 0, 2.9), (0.2, 1.2, 4.3), 0.1)]
    for k, (c, r) in enumerate((((0, 0, 4.7), 2.2), ((1.7, 0.5, 4.3), 1.6), ((-1.6, -0.7, 4.2), 1.7), ((0.3, 1.6, 4.6), 1.5), ((0.1, -0.3, 5.8), 1.5),
                                 ((-0.6, 1.0, 5.4), 1.2), ((1.1, -1.1, 5.0), 1.3), ((-1.2, 0.4, 3.7), 1.1))):
        P.append(blob('leaf', c, r, sq=0.72, seed=k))
    return join(P, 'tree_broad')


def tree_tall():
    P = trunk(5.0, 0.22, 0.13, lean=(-0.1, 0.1))
    for k, (c, r) in enumerate((((0, 0.1, 5.6), 1.7), ((0.3, 0.2, 6.9), 1.3), ((-0.25, -0.2, 4.5), 1.4), ((0.6, -0.4, 5.2), 1.0), ((-0.5, 0.5, 6.2), 1.0))):
        P.append(blob('leaf', c, r, sq=0.95, seed=k + 5))
    return join(P, 'tree_tall')


def tree_palm():
    P = []
    pts = [Vector((0.12 * k + 0.012 * k * k, 0, 1.0 * k)) for k in range(9)]
    for k in range(8):
        a, b = pts[k], pts[k + 1]; d = b - a
        c = cylinder('pt', 0.2 - k * 0.009, 0.2 - (k + 1) * 0.009, d.length * 1.03, (0, 0, 0), seg=7, cap=False)
        c.location = (a + b) / 2; c.rotation_mode = 'QUATERNION'; c.rotation_quaternion = d.to_track_quat('Z', 'Y')
        paint(c, lambda cc, nn, i: (((0.55, 0.45, 0.33) if int((cc.z) * 3) % 2 else (0.47, 0.38, 0.28)), 0)); smooth(c); P.append(c)
    top = pts[-1]
    nut = sphere('nuts', 0.32, top + Vector((0, 0, -0.15)), seg=8, rings=6); solid(nut, (0.45, 0.5, 0.2), 0); P.append(nut)
    # fronds: arched strips with leaflets, both faces (single-sided material in the game)
    bm = bmesh.new()
    col_l = []
    for k in range(10):
        a = k / 10 * 2 * math.pi + 0.2
        ex, ey = math.cos(a), math.sin(a)
        droop = 0.9 + 0.5 * (k % 3)
        prev = None
        for s in range(7):
            t = s / 6
            x = top.x + ex * 3.4 * t; y = top.y + ey * 3.4 * t; z = top.z + 0.5 * math.sin(t * math.pi * 0.7) - droop * t * t
            w = 0.55 * math.sin(t * math.pi) + 0.05
            sx, sy = -ey * w, ex * w
            l = bm.verts.new((x + sx, y + sy, z - 0.1 * w)); c_ = bm.verts.new((x, y, z)); r_ = bm.verts.new((x - sx, y - sy, z - 0.1 * w))
            if prev:
                for f in ((prev[0], prev[1], c_, l), (prev[1], prev[2], r_, c_)):
                    bm.faces.new(f)
            prev = (l, c_, r_)
    o = obj_from_bm('fronds', bm)
    so = o.modifiers.new('s', 'SOLIDIFY'); so.thickness = 0.015; apply_mods(o)     # two-sided leaves
    paint(o, lambda cc, nn, i: (GREENS[(i // 2) % 2] if nn.z > -0.2 else (0.27, 0.45, 0.2), 0)); P.append(o)
    return join(P, 'tree_palm')


def pole():
    P = []
    C = (0.73, 0.71, 0.67); GREY = (0.47, 0.47, 0.47); DARK = (0.25, 0.27, 0.28)
    p = cylinder('pole', 0.18, 0.11, 9.4, (0, 0, 4.7), seg=8); solid(p, C, 0); smooth(p); P.append(p)
    for (z, L, w) in ((8.6, 1.9, 0.12), (7.9, 1.4, 0.1)):           # cross-arms along the wire direction (game z)
        a = rbox('arm', (w, L, w), (0, 0, z), bevel=0.0); solid(a, GREY, 0); P.append(a)
        for y in (-L / 2 + 0.1, 0, L / 2 - 0.1):
            ins = cylinder('ins', 0.04, 0.03, 0.14, (0, y, z + w / 2 + 0.07), seg=6); solid(ins, (0.88, 0.88, 0.86), 0); P.append(ins)
    for k, y in enumerate((-0.25, 0.25)):                          # pole-mounted transformers
        tf = cylinder('tf', 0.22, 0.22, 0.8, (0.38, y, 6.6), seg=10); solid(tf, (0.45, 0.5, 0.52), 0); smooth(tf); P.append(tf)
        cap = cylinder('tfc', 0.23, 0.18, 0.08, (0.38, y, 7.04), seg=10); solid(cap, DARK, 0); P.append(cap)
    br = rbox('bracket', (0.5, 0.7, 0.08), (0.25, 0, 6.15), bevel=0.0); solid(br, DARK, 0); P.append(br)
    # street lamp arm (towards game -x) + luminaire
    arm = cylinder('lamparm', 0.035, 0.03, 1.6, (0, 0, 0), seg=6, axis='X'); arm.location = (-0.8, 0, 7.4); arm.rotation_euler = (0, 0.18, 0); solid(arm, DARK, 0); P.append(arm)
    lum = rbox('lum', (0.5, 0.2, 0.09), (-1.6, 0, 7.27), bevel=0.03, segs=2); solid(lum, DARK, 0); P.append(lum)
    glow = rbox('glow', (0.4, 0.14, 0.02), (-1.6, 0, 7.215), bevel=0.0); solid(glow, (1.0, 0.95, 0.8), 0); P.append(glow)
    band = cylinder('band', 0.182, 0.18, 0.5, (0, 0, 2.0), seg=8); solid(band, (0.86, 0.84, 0.8), 0); P.append(band)
    stripe = cylinder('stripe', 0.183, 0.181, 0.18, (0, 0, 1.2), seg=8); solid(stripe, (0.85, 0.75, 0.15), 0); P.append(stripe)
    return join(P, 'pole')


def bus_shelter():
    P = []
    POST = (0.18, 0.36, 0.42); ROOF = (0.83, 0.86, 0.88); TRIM = (0.2, 0.43, 0.71)
    W, D, H = 3.2, 1.5, 2.45
    for x in (-W / 2 + 0.1, W / 2 - 0.1):
        for y in (0.55,):
            p = rbox('post', (0.08, 0.08, H), (x, y, H / 2), bevel=0.015); solid(p, POST, 0); P.append(p)
    roof = rbox('roof', (W + 0.3, D + 0.2, 0.08), (0, 0.0, H + 0.02), bevel=0.03, segs=2, rot=(0.06, 'X')); solid(roof, ROOF, 0); P.append(roof)
    fas = rbox('fascia', (W + 0.32, 0.06, 0.2), (0, -D / 2 - 0.12, H - 0.05), bevel=0.01); solid(fas, TRIM, 0); P.append(fas)
    back = rbox('back', (W - 0.1, 0.04, 1.7), (0, 0.6, 1.25), bevel=0.0); solid(back, (0.55, 0.66, 0.72), 0); P.append(back)
    for x in (-W / 2 + 0.1, W / 2 - 0.1):
        side = rbox('side', (0.04, 0.9, 1.5), (x, 0.15, 1.25), bevel=0.0); solid(side, (0.55, 0.66, 0.72), 0); P.append(side)
    seat = rbox('seat', (W - 0.6, 0.38, 0.05), (0, 0.32, 0.45), bevel=0.015); solid(seat, (0.6, 0.62, 0.64), 0); P.append(seat)
    for x in (-0.9, 0, 0.9):
        leg = rbox('leg', (0.05, 0.3, 0.44), (x, 0.32, 0.22), bevel=0.0); solid(leg, POST, 0); P.append(leg)
    # sign post at the kerb end
    sp = cylinder('signpost', 0.05, 0.05, 2.6, (W / 2 + 0.45, -0.6, 1.3), seg=8); solid(sp, (0.6, 0.62, 0.64), 0); P.append(sp)
    plate = rbox('plate', (0.06, 0.55, 0.42), (W / 2 + 0.45, -0.6, 2.4), bevel=0.02); solid(plate, TRIM, 0); P.append(plate)
    icon = rbox('icon', (0.07, 0.3, 0.18), (W / 2 + 0.45, -0.6, 2.42), bevel=0.01); solid(icon, (0.97, 0.97, 0.95), 0); P.append(icon)
    return join(P, 'bus_shelter')


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else 'public/models'
    rdir = sys.argv[2] if len(sys.argv) > 2 else None
    reset()
    objs = [tree_broad(), tree_tall(), tree_palm(), pole(), bus_shelter()]
    for o in objs:
        activate(o); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        o.data.color_attributes.active_color = o.data.color_attributes['Col']
        print(o.name, 'triangles', tri_count(o))
    path = os.path.join(out, 'props.glb')
    export_glb(path, objs)
    print('wrote', path, os.path.getsize(path) // 1024, 'KB')
    if rdir:
        for k, o in enumerate(objs):
            o.location = ((k - 2) * 6.0, 0, 0)
        render(os.path.join(rdir, 'props.png'), objs, (0, -30, 6.0), (0, 0, 3.8), size=(1600, 700), lens=38)


main()
