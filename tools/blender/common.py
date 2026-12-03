"""Shared helpers for the Blender (bpy) model scripts.

Conventions (match the game):
  * metres, Blender Z-up; the model faces Blender -Y  ->  glTF/three.js +Z (forward)
  * colours are written to a FLOAT colour attribute "Col" with the same numbers the game's
    GeomBuilder uses (the game feeds them to the shader as-is), so models match the rest of the scene
  * a UV map "part" stores a part id per corner: u = (id + 0.5) / 16  (the game recolours some parts per NPC / vehicle)
"""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix

PARTS = 16


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)


def hexc(h):
    return ((h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255)


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def activate(obj):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def obj_from_bm(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return link(bpy.data.objects.new(name, me))


def paint(obj, fn):
    """fn(face_center: Vector, face_normal: Vector, face_index) -> (rgb, part_id). Writes Col + part UV for every corner."""
    me = obj.data
    if "Col" not in me.color_attributes:
        me.color_attributes.new("Col", 'FLOAT_COLOR', 'CORNER')
    col = me.color_attributes["Col"]
    if "part" not in me.uv_layers:
        me.uv_layers.new(name="part")
    uv = me.uv_layers["part"]
    for p in me.polygons:
        rgb, pid = fn(p.center.copy(), p.normal.copy(), p.index)
        for li in p.loop_indices:
            col.data[li].color = (rgb[0], rgb[1], rgb[2], 1.0)
            uv.data[li].uv = ((pid + 0.5) / PARTS, 0.5)


def solid(obj, rgb, pid):
    paint(obj, lambda c, n, i: (rgb, pid))
    return obj


def rigid(obj, group):
    """weight every vertex 100 % to one bone"""
    vg = obj.vertex_groups.get(group) or obj.vertex_groups.new(name=group)
    vg.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
    return obj


def apply_mods(obj):
    activate(obj)
    for m in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def smooth(obj, on=True):
    for p in obj.data.polygons:
        p.use_smooth = on


def sphere(name, r, center, seg=16, rings=10, scale=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)
    bmesh.ops.scale(bm, vec=Vector(scale), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    o = obj_from_bm(name, bm)
    smooth(o)
    return o


def rbox(name, size, center, bevel=0.02, segs=2, rot=None):
    """rounded box"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges), offset=bevel, segments=segs, affect='EDGES', profile=0.5)
    if rot:
        bmesh.ops.rotate(bm, cent=Vector((0, 0, 0)), matrix=Matrix.Rotation(rot[0], 3, rot[1]), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    o = obj_from_bm(name, bm)
    smooth(o, bevel > 0)
    return o


def cylinder(name, r1, r2, depth, center, seg=16, axis='Z', cap=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=seg, radius1=r1, radius2=r2, depth=depth)
    if axis == 'X':
        bmesh.ops.rotate(bm, cent=Vector((0, 0, 0)), matrix=Matrix.Rotation(math.pi / 2, 3, 'Y'), verts=bm.verts)
    elif axis == 'Y':
        bmesh.ops.rotate(bm, cent=Vector((0, 0, 0)), matrix=Matrix.Rotation(math.pi / 2, 3, 'X'), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    o = obj_from_bm(name, bm)
    return o


def torus(name, R, r, center, seg=24, rseg=8, scale=(1, 1, 1), arc=None, rot=None):
    bm = bmesh.new()
    verts = []
    n = seg + (1 if arc else 0)
    a0, a1 = (0, 2 * math.pi) if not arc else arc
    for i in range(n):
        a = a0 + (a1 - a0) * i / (seg if arc else seg)
        ring = []
        for j in range(rseg):
            b = 2 * math.pi * j / rseg
            x = (R + r * math.cos(b)) * math.cos(a)
            y = (R + r * math.cos(b)) * math.sin(a)
            z = r * math.sin(b)
            ring.append(bm.verts.new((x * scale[0], y * scale[1], z * scale[2])))
        verts.append(ring)
    m = n if not arc else n - 1
    for i in range(m):
        A, B = verts[i], verts[(i + 1) % n]
        for j in range(rseg):
            bm.faces.new((A[j], B[j], B[(j + 1) % rseg], A[(j + 1) % rseg]))
    if rot:
        bmesh.ops.rotate(bm, cent=Vector((0, 0, 0)), matrix=Matrix.Rotation(rot[0], 3, rot[1]), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    o = obj_from_bm(name, bm)
    smooth(o)
    return o


def join(objs, name):
    activate(objs[0])
    for o in objs[1:]:
        o.select_set(True)
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    o.data.name = name
    return o


def tri_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def preview_material():
    """vertex-colour material, only for the review renders (the game uses its own material)"""
    m = bpy.data.materials.get("preview") or bpy.data.materials.new("preview")
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    ca = nt.nodes.new("ShaderNodeVertexColor")
    ca.layer_name = "Col"
    nt.links.new(ca.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.7
    return m


def export_glb(path, objs):
    activate(objs[0])
    for o in objs:
        o.select_set(True)
        for c in o.children_recursive:
            c.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=False,
                              export_texcoords=True, export_normals=True, export_vertex_color='ACTIVE',
                              export_all_vertex_colors=False, export_materials='NONE', export_animations=False,
                              export_skins=True, export_yup=True, export_def_bones=True)


def render(path, objs, cam_loc, cam_target, size=(900, 700), lens=50, samples=48):
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = samples
    try:
        scn.cycles.use_denoising = True
    except Exception:
        pass
    scn.render.resolution_x, scn.render.resolution_y = size
    scn.render.film_transparent = False
    scn.view_settings.view_transform = 'Standard'
    w = bpy.data.worlds.new("w")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.78, 0.84, 0.9, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.8
    scn.world = w
    pm = preview_material()
    for o in objs:
        if o.type == 'MESH':
            o.data.materials.clear()
            o.data.materials.append(pm)
    # ground
    bpy.ops.mesh.primitive_plane_add(size=40)
    g = bpy.context.active_object
    gm = bpy.data.materials.new("ground")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.55, 0.55, 0.52, 1)
    g.data.materials.append(gm)
    sun = bpy.data.lights.new("sun", 'SUN')
    sun.energy = 3.2
    sun.angle = 0.2
    so = link(bpy.data.objects.new("sun", sun))
    so.rotation_euler = (math.radians(50), math.radians(10), math.radians(-35))
    cam = bpy.data.cameras.new("cam")
    cam.lens = lens
    co = link(bpy.data.objects.new("cam", cam))
    co.location = Vector(cam_loc)
    d = Vector(cam_target) - co.location
    co.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    scn.camera = co
    scn.render.filepath = path
    bpy.ops.render.render(write_still=True)
