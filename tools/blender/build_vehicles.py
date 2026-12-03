"""Vehicles for the game, modelled procedurally with Blender (bpy).

    python3 tools/blender/build_vehicles.py public/models [render_dir]

Output: vehicles.glb with static meshes: moto, tuktuk, car (taxi uses car + car_taxisign), pickup, songthaew, bus,
and seated riders moto_rider / tuktuk_rider (posed from the npc_man character).
Part 1 = body paint (recoloured per vehicle in the game), part 10 = taxi roof sign.
Generic designs: no real makes, models, logos or route liveries.
Facing Blender -Y (= game +Z), wheels on z = 0, centred on the vehicle's length (matches the game's lane code).
"""
import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector, Matrix

sys.path.insert(0, os.path.dirname(__file__))
from common import activate, apply_mods, cylinder, export_glb, join, paint, rbox, render, reset, smooth, solid, sphere, torus, tri_count  # noqa: E402

BODY, FIXED, SIGN = 1, 9, 10
GLASS = (0.16, 0.22, 0.27)
DARK = (0.12, 0.12, 0.13)
TYRE = (0.07, 0.07, 0.075)
RIM = (0.62, 0.63, 0.66)
CHROME = (0.72, 0.73, 0.75)
HEAD = (1.0, 0.95, 0.8)
TAIL = (0.8, 0.08, 0.08)
AMBER = (1.0, 0.6, 0.1)
SEAT = (0.15, 0.13, 0.13)
PAINT = (0.8, 0.2, 0.2)   # placeholder body paint


def body(o):
    return solid(o, PAINT, BODY)


def fixed(o, rgb):
    return solid(o, rgb, FIXED)


def taper(o, zcut, sx, sy, dy=0.0):
    """pull vertices above zcut toward the centre (cabin / windscreen slopes)"""
    for v in o.data.vertices:
        if v.co.z > zcut:
            v.co.x *= sx
            v.co.y = v.co.y * sy + dy


def wheel(x, y, r, w, hub=True, seg=20):
    parts = []
    t = cylinder('tyre', r, r, w, (x, y, r), seg=seg, axis='X')
    smooth(t); bev = t.modifiers.new('b', 'BEVEL'); bev.width = min(0.03, r * 0.15); bev.segments = 2; apply_mods(t); smooth(t)
    parts.append(fixed(t, TYRE))
    if hub:
        for sx in (-1, 1):
            h = cylinder('hub', r * 0.58, r * 0.5, 0.02, (x + sx * (w / 2 + 0.002), y, r), seg=12, axis='X')
            parts.append(fixed(h, RIM))
    return parts


def lamp(c, size, rgb, rot=None):
    o = rbox('lamp', size, c, bevel=min(size) * 0.3, segs=2, rot=rot)
    return fixed(o, rgb)


# ------------------------------------------------------------------ vehicles
def build_car():
    P = []
    lo = rbox('lower', (1.74, 4.36, 0.56), (0, 0, 0.6), bevel=0.16, segs=3); P.append(body(lo))
    # bonnet/boot slope: lower the front and back top edges a little
    for v in lo.data.vertices:
        if v.co.z > 0.7 and abs(v.co.y) > 1.6:
            v.co.z -= 0.06 * (abs(v.co.y) - 1.6) / 0.6
    gl = rbox('glass', (1.56, 2.3, 0.5), (0, 0.2, 1.12), bevel=0.12, segs=3); taper(gl, 1.12, 0.88, 0.74, 0.05); P.append(fixed(gl, GLASS))
    roof = rbox('roof', (1.4, 1.62, 0.07), (0, 0.25, 1.38), bevel=0.03, segs=2); P.append(body(roof))
    for sx in (-1, 1):   # B-pillars
        P.append(body(rbox('pillar', (0.05, 0.1, 0.5), (sx * 0.72, 0.25, 1.12), bevel=0.0)))
    for sx in (-1, 1):
        P.append(lamp((sx * 0.62, -2.17, 0.72), (0.36, 0.06, 0.13), HEAD))
        P.append(lamp((sx * 0.64, 2.17, 0.74), (0.34, 0.06, 0.12), TAIL))
        P.append(lamp((sx * 0.86, -1.1, 1.0), (0.04, 0.12, 0.06), DARK))   # mirrors
    P.append(fixed(rbox('bumperF', (1.7, 0.16, 0.18), (0, -2.2, 0.42), bevel=0.06), DARK))
    P.append(fixed(rbox('bumperR', (1.7, 0.16, 0.18), (0, 2.2, 0.42), bevel=0.06), DARK))
    P.append(fixed(rbox('grille', (0.8, 0.04, 0.12), (0, -2.19, 0.6), bevel=0.02), DARK))
    P.append(fixed(rbox('plate', (0.4, 0.02, 0.12), (0, 2.215, 0.5), bevel=0.0), (0.95, 0.95, 0.92)))
    for x in (-0.82, 0.82):
        for y in (-1.35, 1.35):
            P += wheel(x, y, 0.33, 0.22)
    car = join(P, 'car')
    sign = rbox('car_taxisign', (0.62, 0.26, 0.15), (0, 0.25, 1.46), bevel=0.04, segs=2)
    solid(sign, (0.95, 0.9, 0.3), SIGN)
    return [car, sign]


def build_pickup():
    P = []
    lo = rbox('lower', (1.8, 4.96, 0.62), (0, 0, 0.72), bevel=0.14, segs=3); P.append(body(lo))
    gl = rbox('glass', (1.7, 1.75, 0.58), (0, -0.6, 1.3), bevel=0.12, segs=3); taper(gl, 1.3, 0.9, 0.8, -0.02); P.append(fixed(gl, GLASS))
    P.append(body(rbox('roof', (1.52, 1.36, 0.07), (0, -0.62, 1.6), bevel=0.03, segs=2)))
    P.append(body(rbox('cabback', (1.68, 0.12, 0.58), (0, 0.22, 1.3), bevel=0.03)))
    bed = rbox('bed', (1.62, 2.3, 0.12), (0, 1.25, 1.0), bevel=0.02); P.append(fixed(bed, DARK))
    for sx in (-1, 1):
        P.append(lamp((sx * 0.64, -2.47, 0.82), (0.38, 0.06, 0.14), HEAD))
        P.append(lamp((sx * 0.8, 2.47, 0.86), (0.14, 0.06, 0.3), TAIL))
    P.append(fixed(rbox('bumperF', (1.78, 0.18, 0.2), (0, -2.5, 0.48), bevel=0.06), CHROME))
    P.append(fixed(rbox('grille', (1.0, 0.04, 0.2), (0, -2.49, 0.75), bevel=0.03), DARK))
    for x in (-0.84, 0.84):
        for y in (-1.6, 1.5):
            P += wheel(x, y, 0.36, 0.25)
    return [join(P, 'pickup')]


def build_songthaew():
    P = []
    lo = rbox('lower', (1.85, 5.16, 0.62), (0, 0, 0.72), bevel=0.14, segs=3); P.append(body(lo))
    gl = rbox('glass', (1.75, 1.5, 0.6), (0, -1.65, 1.32), bevel=0.12, segs=3); taper(gl, 1.32, 0.9, 0.8, -0.02); P.append(fixed(gl, GLASS))
    P.append(body(rbox('cabroof', (1.56, 1.16, 0.07), (0, -1.67, 1.63), bevel=0.03, segs=2)))
    roof = rbox('roof', (1.92, 3.4, 0.1), (0, 0.85, 2.22), bevel=0.04, segs=2); P.append(body(roof))
    rack = rbox('rack', (1.6, 3.0, 0.05), (0, 0.85, 2.31), bevel=0.0); P.append(fixed(rack, CHROME))
    for sx in (-1, 1):
        for y in (-0.8, 0.85, 2.5):
            P.append(fixed(cylinder('post', 0.03, 0.03, 1.25, (sx * 0.9, y, 1.6), seg=8), CHROME))
        P.append(fixed(rbox('bench', (0.34, 3.0, 0.1), (sx * 0.62, 0.85, 1.25), bevel=0.03), (0.45, 0.3, 0.2)))
        P.append(fixed(rbox('rail', (0.04, 3.2, 0.04), (sx * 0.92, 0.85, 1.75), bevel=0.0), CHROME))
        P.append(lamp((sx * 0.66, -2.57, 0.84), (0.36, 0.06, 0.14), HEAD))
        P.append(lamp((sx * 0.82, 2.57, 0.86), (0.14, 0.06, 0.28), TAIL))
    P.append(fixed(rbox('floor', (1.7, 3.3, 0.06), (0, 0.85, 1.06), bevel=0.0), DARK))
    P.append(fixed(rbox('step', (1.4, 0.3, 0.06), (0, 2.65, 0.5), bevel=0.01), CHROME))
    P.append(fixed(rbox('bumperF', (1.8, 0.18, 0.2), (0, -2.6, 0.48), bevel=0.06), CHROME))
    for x in (-0.86, 0.86):
        for y in (-1.7, 1.6):
            P += wheel(x, y, 0.37, 0.25)
    return [join(P, 'songthaew')]


def build_bus():
    P = []
    b = rbox('body', (2.5, 10.96, 2.7), (0, 0, 1.7), bevel=0.22, segs=3); P.append(body(b))
    win = rbox('windows', (2.52, 9.6, 0.95), (0, 0.4, 2.2), bevel=0.1, segs=2); P.append(fixed(win, GLASS))
    ws = rbox('windscreen', (2.2, 0.06, 1.3), (0, -5.48, 2.05), bevel=0.06, segs=2); P.append(fixed(ws, GLASS))
    stripe = rbox('stripe', (2.53, 10.9, 0.22), (0, 0, 1.12), bevel=0.05); P.append(fixed(stripe, (0.95, 0.95, 0.95)))
    sign = rbox('dest', (1.6, 0.05, 0.28), (0, -5.49, 2.95), bevel=0.02); P.append(fixed(sign, (0.15, 0.12, 0.05)))
    for y in (-3.9, 1.2):     # doors on the left side (Thailand drives on the left, passengers board from the kerb)
        P.append(fixed(rbox('door', (0.04, 1.05, 2.0), (-1.255, y, 1.35), bevel=0.02), GLASS))
    for sx in (-1, 1):
        P.append(lamp((sx * 0.95, -5.49, 0.75), (0.34, 0.06, 0.16), HEAD))
        P.append(lamp((sx * 1.05, 5.49, 0.9), (0.18, 0.06, 0.34), TAIL))
        P.append(fixed(rbox('mirror', (0.06, 0.12, 0.3), (sx * 1.38, -5.25, 2.5), bevel=0.03), DARK))
    P.append(fixed(rbox('bumperF', (2.5, 0.2, 0.3), (0, -5.5, 0.5), bevel=0.08), DARK))
    P.append(fixed(rbox('bumperR', (2.5, 0.2, 0.3), (0, 5.5, 0.5), bevel=0.08), DARK))
    for x in (-1.12, 1.12):
        for y in (-3.6, 3.4):
            P += wheel(x, y, 0.5, 0.32)
    return [join(P, 'bus')]


def build_moto():
    P = []
    P += wheel(0, -0.65, 0.29, 0.1, seg=18)
    P += wheel(0, 0.65, 0.29, 0.11, seg=18)
    frame = rbox('frame', (0.12, 1.0, 0.1), (0, 0.0, 0.42), bevel=0.04, rot=(-0.15, 'X')); P.append(fixed(frame, DARK))
    shield = rbox('legshield', (0.42, 0.18, 0.6), (0, -0.38, 0.62), bevel=0.08, segs=3, rot=(0.25, 'X')); P.append(body(shield))
    rear = rbox('rearbody', (0.36, 0.78, 0.32), (0, 0.32, 0.72), bevel=0.12, segs=3); P.append(body(rear))
    for v in rear.data.vertices:
        if v.co.y > 0.5:
            v.co.z += 0.06
    seat = rbox('seat', (0.3, 0.7, 0.1), (0, 0.27, 0.92), bevel=0.05, segs=2); P.append(fixed(seat, SEAT))
    fork = rbox('fork', (0.06, 0.06, 0.62), (0, -0.6, 0.6), bevel=0.02, rot=(-0.3, 'X')); P.append(fixed(fork, CHROME))
    head = rbox('headset', (0.3, 0.2, 0.18), (0, -0.52, 0.98), bevel=0.07, segs=2); P.append(body(head))
    P.append(lamp((0, -0.63, 0.96), (0.16, 0.05, 0.1), HEAD))
    bar = cylinder('bar', 0.016, 0.016, 0.66, (0, -0.48, 1.03), seg=8, axis='X'); P.append(fixed(bar, CHROME))
    for sx in (-1, 1):
        P.append(fixed(cylinder('grip', 0.022, 0.022, 0.1, (sx * 0.3, -0.48, 1.03), seg=8, axis='X'), DARK))
        P.append(fixed(cylinder('mirror', 0.035, 0.035, 0.015, (sx * 0.22, -0.45, 1.22), seg=10, axis='Y'), CHROME))
        P.append(fixed(cylinder('stem', 0.007, 0.007, 0.18, (sx * 0.22, -0.46, 1.12), seg=5), CHROME))
    P.append(fixed(rbox('fender', (0.14, 0.4, 0.06), (0, -0.66, 0.6), bevel=0.03, rot=(0.0, 'X')), DARK))
    P.append(lamp((0, 0.74, 0.8), (0.14, 0.05, 0.07), TAIL))
    ex = cylinder('exhaust', 0.04, 0.035, 0.55, (0.15, 0.38, 0.3), seg=10, axis='Y'); P.append(fixed(ex, CHROME))
    P.append(fixed(rbox('foot', (0.42, 0.25, 0.03), (0, -0.12, 0.33), bevel=0.01), DARK))
    return [join(P, 'moto')]


def build_tuktuk():
    P = []
    P += wheel(0, -1.2, 0.25, 0.14, seg=16)
    for x in (-0.6, 0.6):
        P += wheel(x, 0.85, 0.27, 0.17, seg=16)
    base = rbox('base', (1.3, 1.95, 0.3), (0, 0.3, 0.6), bevel=0.08, segs=2); P.append(fixed(base, (0.15, 0.3, 0.6)))
    nose = rbox('nose', (0.6, 0.75, 0.62), (0, -0.95, 0.72), bevel=0.16, segs=3); taper(nose, 0.72, 0.8, 1.0); P.append(body(nose))
    for v in nose.data.vertices:
        if v.co.y < -1.1 and v.co.z > 0.7:
            v.co.y += 0.12
    screen = rbox('screen', (1.0, 0.05, 0.52), (0, -0.72, 1.32), bevel=0.04, rot=(-0.18, 'X')); P.append(fixed(screen, GLASS))
    roof = rbox('roof', (1.46, 2.6, 0.12), (0, 0.15, 1.86), bevel=0.05, segs=2); P.append(body(roof))
    trim = rbox('trim', (1.5, 2.64, 0.08), (0, 0.15, 1.76), bevel=0.03); P.append(fixed(trim, (0.95, 0.8, 0.2)))
    crest = rbox('crest', (1.2, 2.2, 0.1), (0, 0.15, 1.96), bevel=0.04); P.append(fixed(crest, (0.95, 0.8, 0.2)))
    for sx in (-1, 1):
        for y in (-0.72, 1.3):
            P.append(fixed(cylinder('post', 0.028, 0.028, 1.06, (sx * 0.68, y, 1.3), seg=8), CHROME))
        P.append(lamp((sx * 0.2, -1.33, 0.82), (0.12, 0.05, 0.12), HEAD))
        P.append(lamp((sx * 0.58, 1.27, 0.68), (0.1, 0.05, 0.1), TAIL))
    seat = rbox('bench', (1.16, 0.5, 0.18), (0, 0.85, 0.88), bevel=0.06, segs=2); P.append(fixed(seat, (0.6, 0.12, 0.12)))
    back = rbox('backrest', (1.16, 0.12, 0.45), (0, 1.13, 1.2), bevel=0.05, segs=2); P.append(fixed(back, (0.6, 0.12, 0.12)))
    dseat = rbox('driverseat', (0.4, 0.34, 0.1), (0, -0.25, 0.86), bevel=0.04, segs=2); P.append(fixed(dseat, SEAT))
    bar = cylinder('bar', 0.016, 0.016, 0.6, (0, -0.58, 1.06), seg=8, axis='X'); P.append(fixed(bar, CHROME))
    return [join(P, 'tuktuk')]


# ------------------------------------------------------------------ riders (posed character, baked)
def rider(name, seat_z, seat_y, hand_y, hand_z, helmet=True):
    from build_characters import build_person   # noqa: E402  (same folder)
    arm, mesh = build_person(name + '_tmp', 'm', 'short', 1.0, 1, dict(skin=(0.72, 0.5, 0.34), top=(0.3, 0.45, 0.7), bottom=(0.22, 0.24, 0.3),
                                                                        hair=(0.08, 0.07, 0.07), shoes=(0.15, 0.13, 0.12), sleeve=0.6, pants='long', collar=True))
    activate(arm)
    bpy.ops.object.mode_set(mode='POSE')
    pb = arm.pose.bones

    def rot(bn, ax, a):
        b = pb[bn]; b.rotation_mode = 'XYZ'
        e = list(b.rotation_euler); e['XYZ'.index(ax)] = a; b.rotation_euler = e
    # bones point along +Y in their own space; for the down-pointing leg bones, local X ≈ world X
    for s in ('L', 'R'):
        rot(f'thigh.{s}', 'X', math.radians(-80))
        rot(f'shin.{s}', 'X', math.radians(95))
        rot(f'upperarm.{s}', 'X', math.radians(-55))
        rot(f'forearm.{s}', 'X', math.radians(-30))
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.context.view_layer.update()
    apply_mods(mesh)
    mesh.parent = None
    bpy.data.objects.remove(arm)
    # place on the seat: hips at seat height
    hips_z = 0.80
    mesh.location = (0, seat_y, seat_z - hips_z + 0.1)
    parts = [mesh]
    if helmet:
        hc = Vector((0, -0.005, 1.255 + 0.125))
        h = sphere('helmet', 0.185, hc, seg=20, rings=12, scale=(1.0, 1.08, 0.95))
        bm = bmesh.new(); bm.from_mesh(h.data)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < hc.z - 0.07 and v.co.y < hc.y + 0.05 or v.co.z < hc.z - 0.11], context='VERTS')
        bm.to_mesh(h.data); bm.free()
        so = h.modifiers.new('s', 'SOLIDIFY'); so.thickness = 0.015; apply_mods(h); smooth(h)
        solid(h, (0.92, 0.92, 0.9), FIXED)
        vis = rbox('visor', (0.2, 0.03, 0.06), (0, hc.y - 0.19, hc.z + 0.05), bevel=0.01); solid(vis, DARK, FIXED)
        h.location = mesh.location; vis.location = mesh.location
        parts += [h, vis]
    r = join(parts, name)
    for vg in list(r.vertex_groups):
        r.vertex_groups.remove(vg)
    return r


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else 'public/models'
    rdir = sys.argv[2] if len(sys.argv) > 2 else None
    reset()
    objs = []
    objs += build_car(); objs += build_pickup(); objs += build_songthaew(); objs += build_bus(); objs += build_moto(); objs += build_tuktuk()
    objs.append(rider('moto_rider', 0.92, 0.22, -0.48, 1.03))
    objs.append(rider('tuktuk_rider', 0.88, -0.22, -0.58, 1.06, helmet=False))
    for o in objs:
        activate(o); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        o.data.color_attributes.active_color = o.data.color_attributes['Col']
        print(o.name, 'triangles', tri_count(o))
    path = os.path.join(out, 'vehicles.glb')
    export_glb(path, objs)
    print('wrote', path, os.path.getsize(path) // 1024, 'KB')
    if rdir:
        lay = {'car': (-9, 0), 'car_taxisign': (-9, 0), 'pickup': (-6, 0), 'songthaew': (-3, 0), 'bus': (1.5, 4), 'moto': (5.0, -1.5), 'moto_rider': (5.0, -1.5),
               'tuktuk': (7.5, -1), 'tuktuk_rider': (7.5, -1)}
        for o in objs:
            dx, dy = lay.get(o.name, (0, 0)); o.location = (dx, dy, 0); o.rotation_euler = (0, 0, math.radians(-25))
        render(os.path.join(rdir, 'vehicles.png'), objs, (-0.5, -19, 6.5), (-0.5, 0, 1.0), size=(1600, 700), lens=36)


main()
