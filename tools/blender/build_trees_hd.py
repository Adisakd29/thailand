"""Detailed street trees for the High / Ultra graphics presets, modelled procedurally with Blender (bpy).

    python3 tools/blender/build_trees_hd.py public/models [render_dir]

Output: trees_hd.glb — per variant two meshes, origin at ground level, metres:
  hd0_bark / hd0_leaf   broad umbrella-shaped shade tree (rain-tree-like, generic)  — game tree variant 0
  hd1_bark / hd1_leaf   taller round-crowned tree (generic)                         — game tree variant 1
  hd2_bark / hd2_leaf   coconut palm with pinnate fronds                            — game tree variant 2
Bark: tapered branch tubes (UV for the tiled bark texture). Leaves: alpha-tested cards (UV into
public/textures/foliage/leaves.png: top-left = small leaflets, top-right = larger leaves, bottom = palm frond).
Sizes match the low-poly trees they replace so the per-instance scale in the map data stays valid.
Designs are generic, not botanically exact.
"""
import math
import os
import random
import sys

import bpy
from mathutils import Vector, Matrix, Quaternion

sys.path.insert(0, os.path.dirname(__file__))
from common import export_glb, reset, render  # noqa: E402


class MeshAcc:
    def __init__(self):
        self.v, self.f, self.uv = [], [], []

    def quad(self, a, b, c, d, uva, uvb, uvc, uvd):
        i = len(self.v); self.v += [a, b, c, d]; self.f.append((i, i + 1, i + 2, i + 3)); self.uv.append((uva, uvb, uvc, uvd))

    def tube(self, p0, p1, r0, r1, sides, v0, ring_twist=0.0):
        """open tapered tube p0→p1; UV u around (0..1, repeats 1x per 0.6 m circumference), v along length in metres/1.2"""
        p0, p1 = Vector(p0), Vector(p1); d = p1 - p0; L = d.length
        q = d.to_track_quat('Z', 'Y')
        ring = lambda p, r, k: p + q @ Vector((math.cos(2 * math.pi * k / sides + ring_twist) * r, math.sin(2 * math.pi * k / sides + ring_twist) * r, 0))
        ru = max(1, round(2 * math.pi * r0 / 0.6))
        for k in range(sides):
            a0, a1 = ring(p0, r0, k), ring(p0, r0, k + 1); b0, b1 = ring(p1, r1, k), ring(p1, r1, k + 1)
            u0, u1 = ru * k / sides, ru * (k + 1) / sides
            self.quad(a0, a1, b1, b0, (u0, v0), (u1, v0), (u1, v0 + L / 1.2), (u0, v0 + L / 1.2))
        return v0 + L / 1.2

    def build(self, name, sxy=1.0, sz=1.0):
        me = bpy.data.meshes.new(name)
        me.from_pydata([(x[0] * sxy, x[1] * sxy, x[2] * sz) for x in self.v], [], self.f)
        uvl = me.uv_layers.new(name='UVMap')
        for poly, uvs in zip(me.polygons, self.uv):
            for li, uv in zip(poly.loop_indices, uvs):
                uvl.data[li].uv = uv
        me.update()
        o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o)
        for p in me.polygons: p.use_smooth = True
        return o


CELL = {'small': (0.0, 0.5, 0.5, 1.0), 'large': (0.5, 0.5, 1.0, 1.0), 'frond': (0.0, 0.0, 1.0, 0.5)}


def card(acc, c, size, cell, rng, up_bias=0.35):
    """leaf cluster: two crossed cards with random orientation (both faces drawn: material is double sided)"""
    u0, v0, u1, v1 = CELL[cell]
    base = Quaternion(Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1) + up_bias)).normalized(), rng.uniform(0, 2 * math.pi))
    for k in range(2):
        q = base @ Quaternion((0, 0, 1), k * math.pi / 2)
        h = size / 2
        pts = [Vector(c) + q @ Vector(p) for p in ((-h, 0, -h), (h, 0, -h), (h, 0, h), (-h, 0, h))]
        acc.quad(*pts, (u0, v0), (u1, v0), (u1, v1), (u0, v1))


def grow(bark, leaf, rng, p, d, length, radius, depth, maxd, spec):
    end = p + d * length
    sides = max(4, 7 - depth)
    bark.tube(p, end, radius, radius * spec['taper'], sides, rng.uniform(0, 1))
    if depth >= maxd or radius < 0.035:
        # leaf clusters around the twig end and along the last segment
        for k in range(spec['cards']):
            t = rng.uniform(0.35, 1.0)
            c = p + d * length * t + Vector((rng.gauss(0, spec['spread']), rng.gauss(0, spec['spread']), rng.gauss(0, spec['spread'] * 0.6)))
            card(leaf, c, spec['card'] * rng.uniform(0.8, 1.2), spec['cell'], rng)
        return
    n = rng.choice(spec['children'])
    for k in range(n):
        az = 2 * math.pi * (k + rng.uniform(-0.3, 0.3)) / n + rng.uniform(0, 1)
        # new direction: rotate away from the parent by 'angle', biased upwards/outwards per species
        side = d.orthogonal().normalized(); side.rotate(Quaternion(d, az))
        nd = (d * math.cos(spec['angle']) + side * math.sin(spec['angle'])).normalized()
        nd.z += spec['up']; nd.normalize()
        f = rng.uniform(0.25, 0.85) if depth > 0 else rng.uniform(0.8, 1.0)
        grow(bark, leaf, rng, p + d * length * f, nd, length * spec['ratio'] * rng.uniform(0.85, 1.1), radius * spec['rshrink'], depth + 1, maxd, spec)
    # the branch itself continues a little (gives a leader)
    if depth < maxd - 1 and rng.random() < spec['lead']:
        nd = (d + Vector((rng.gauss(0, 0.2), rng.gauss(0, 0.2), 0.1))).normalized()
        grow(bark, leaf, rng, end, nd, length * spec['ratio'], radius * spec['taper'], depth + 1, maxd, spec)


def broad():
    rng = random.Random(3); bark, leaf = MeshAcc(), MeshAcc()
    # short trunk splitting into 4 limbs that spread wide (umbrella crown)
    bark.tube((0, 0, 0), (0.05, 0, 0.5), 0.42, 0.3, 8, 0)          # root flare
    bark.tube((0.05, 0, 0.5), (0.15, 0.05, 2.4), 0.3, 0.24, 8, 0.4)
    spec = dict(taper=0.72, children=[2, 3], angle=0.62, up=0.05, ratio=0.66, rshrink=0.62, lead=0.4, cards=7, card=1.5, spread=0.45, cell='small')
    for k in range(4):
        az = k * math.pi / 2 + 0.4
        d = Vector((math.cos(az) * 0.85, math.sin(az) * 0.85, 0.75)).normalized()
        grow(bark, leaf, rng, Vector((0.15, 0.05, 2.3)), d, 2.6, 0.18, 0, 3, spec)
    # fit the low-poly tree it replaces (≈ 6.5 m wide, 7 m tall)
    return bark.build('hd0_bark', 0.66, 0.88), leaf.build('hd0_leaf', 0.66, 0.88)


def tall():
    rng = random.Random(8); bark, leaf = MeshAcc(), MeshAcc()
    bark.tube((0, 0, 0), (0, 0, 0.4), 0.3, 0.22, 7, 0)
    bark.tube((0, 0, 0.4), (-0.1, 0.08, 3.8), 0.22, 0.16, 7, 0.3)
    spec = dict(taper=0.7, children=[2, 3], angle=0.38, up=0.45, ratio=0.62, rshrink=0.6, lead=0.6, cards=6, card=1.4, spread=0.3, cell='large')
    for k in range(3):
        az = k * 2 * math.pi / 3
        d = Vector((math.cos(az) * 0.55, math.sin(az) * 0.55, 0.85)).normalized()
        grow(bark, leaf, rng, Vector((-0.1, 0.08, 3.6 - k * 0.5)), d, 1.25, 0.11, 0, 3, spec)
    grow(bark, leaf, rng, Vector((-0.1, 0.08, 3.8)), Vector((0, 0, 1)), 2.0, 0.13, 1, 3, spec)
    # ≈ 3.5 m wide, 8.3 m tall
    return bark.build('hd1_bark'), leaf.build('hd1_leaf')


def palm():
    rng = random.Random(5); bark, leaf = MeshAcc(), MeshAcc()
    pts = [Vector((0.12 * k + 0.012 * k * k, 0, 1.0 * k)) for k in range(9)]
    v = 0
    for k in range(8):
        v = bark.tube(pts[k], pts[k + 1], 0.21 - k * 0.009, 0.21 - (k + 1) * 0.009, 9, v)
    top = pts[-1]
    # crown shaft / coconuts as a small tube cluster
    bark.tube(top - Vector((0, 0, 0.5)), top + Vector((0, 0, 0.25)), 0.24, 0.12, 9, 0)
    u0, v0, u1, v1 = CELL['frond']
    for k in range(15):
        az = k / 15 * 2 * math.pi + rng.uniform(-0.15, 0.15)
        rise = rng.uniform(0.35, 0.95) if k % 3 else rng.uniform(-0.1, 0.3)     # some fronds up, older ones droop
        L = rng.uniform(3.2, 4.0); W = 1.35
        out = Vector((math.cos(az), math.sin(az), 0)); side = Vector((-math.sin(az), math.cos(az), 0))
        segs = 5; prev = None
        for s in range(segs + 1):
            t = s / segs
            # arching frond: rises then droops (parabola), leaflets fold into a shallow V
            p = top + out * (L * t) + Vector((0, 0, rise * 1.6 * t - 2.0 * t * t))
            fold = Vector((0, 0, 0.18 * W))
            a, b = p - side * W / 2 + fold, p + side * W / 2 + fold
            if prev:
                pa, pb, pt_ = prev
                uu0, uu1 = u0 + (u1 - u0) * pt_, u0 + (u1 - u0) * t
                # rachis along u, leaflet width along v (image bottom half)
                mid_prev = (pa + pb) / 2 - fold; mid = p
                leaf.quad(pa, mid_prev, mid, a, (uu0, v0), (uu0, (v0 + v1) / 2), (uu1, (v0 + v1) / 2), (uu1, v0))
                leaf.quad(mid_prev, pb, b, mid, (uu0, (v0 + v1) / 2), (uu0, v1), (uu1, v1), (uu1, (v0 + v1) / 2))
            prev = (a, b, t)
    return bark.build('hd2_bark'), leaf.build('hd2_leaf')


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else 'public/models'
    rdir = sys.argv[2] if len(sys.argv) > 2 else None
    reset()
    objs = []
    for f in (broad, tall, palm):
        b, l = f(); objs += [b, l]
        print(b.name, len(b.data.polygons) * 2, 'tris;', l.name, len(l.data.polygons) * 2, 'tris')
    export_glb(os.path.join(out, 'trees_hd.glb'), objs)
    print('wrote', os.path.join(out, 'trees_hd.glb'))


if __name__ == '__main__':
    main()
