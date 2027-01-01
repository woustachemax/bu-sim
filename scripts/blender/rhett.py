import bpy, sys, os, math
from mathutils import Vector

OUT = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


def meta(name, balls, res=0.025):
    mb = bpy.data.metaballs.new(name)
    mb.resolution = res
    mb.render_resolution = res
    ob = bpy.data.objects.new(name, mb)
    sc.collection.objects.link(ob)
    for kind, co, r, scale in balls:
        e = mb.elements.new(type=kind)
        e.co = co
        e.radius = r
        if kind == 'ELLIPSOID':
            e.size_x, e.size_y, e.size_z = scale
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.convert(target='MESH')
    m = bpy.context.active_object
    m.name = name
    m.select_set(False)
    return m


body = meta('body', [
    ('ELLIPSOID', (0, 0, 0.32), 0.3, (1.5, 0.8, 0.85)),
    ('BALL', (0.15, 0, 0.35), 0.22, None),
    ('BALL', (-0.13, 0, 0.32), 0.2, None),
    ('BALL', (0.21, 0, 0.45), 0.15, None),
    ('BALL', (0.14, 0.07, 0.03), 0.075, None),
    ('BALL', (0.14, 0.07, 0.07), 0.075, None),
    ('BALL', (0.14, 0.07, 0.11), 0.075, None),
    ('BALL', (0.14, 0.07, 0.15), 0.075, None),
    ('BALL', (0.14, 0.07, 0.19), 0.075, None),
    ('BALL', (0.14, 0.07, 0.23), 0.075, None),
    ('BALL', (0.14, -0.07, 0.03), 0.075, None),
    ('BALL', (0.14, -0.07, 0.07), 0.075, None),
    ('BALL', (0.14, -0.07, 0.11), 0.075, None),
    ('BALL', (0.14, -0.07, 0.15), 0.075, None),
    ('BALL', (0.14, -0.07, 0.19), 0.075, None),
    ('BALL', (0.14, -0.07, 0.23), 0.075, None),
    ('BALL', (-0.15, 0.07, 0.03), 0.075, None),
    ('BALL', (-0.15, 0.07, 0.07), 0.075, None),
    ('BALL', (-0.15, 0.07, 0.11), 0.075, None),
    ('BALL', (-0.15, 0.07, 0.15), 0.075, None),
    ('BALL', (-0.15, 0.07, 0.19), 0.075, None),
    ('BALL', (-0.15, 0.07, 0.23), 0.075, None),
    ('BALL', (-0.15, -0.07, 0.03), 0.075, None),
    ('BALL', (-0.15, -0.07, 0.07), 0.075, None),
    ('BALL', (-0.15, -0.07, 0.11), 0.075, None),
    ('BALL', (-0.15, -0.07, 0.15), 0.075, None),
    ('BALL', (-0.15, -0.07, 0.19), 0.075, None),
    ('BALL', (-0.15, -0.07, 0.23), 0.075, None),
])
head = meta('head', [
    ('BALL', (0.0, 0, 0.0), 0.17, None),
    ('ELLIPSOID', (0.085, 0, -0.03), 0.1, (1.0, 1.0, 0.75)),
    ('ELLIPSOID', (-0.005, 0.065, 0.1), 0.09, (0.5, 0.35, 1.3)),
    ('ELLIPSOID', (-0.005, -0.065, 0.1), 0.09, (0.5, 0.35, 1.3)),
], 0.01)
tail = meta('tail', [
    ('BALL', (0.0, 0, 0.0), 0.06, None),
    ('BALL', (-0.03, 0, 0.005), 0.055, None),
    ('BALL', (-0.06, 0, 0.012), 0.045, None),
], 0.01)

def paint(ob, fn):
    me = ob.data
    if not me.color_attributes:
        me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    col = me.color_attributes['Col']
    for i, v in enumerate(me.vertices):
        col.data[i].color = (*fn(v.co), 1.0)

BLACK, WHITE, NOSE = (0.025, 0.022, 0.022), (0.86, 0.85, 0.82), (0.01, 0.01, 0.01)

def body_col(c):
    if c.x > 0.12 and c.z < 0.45 and abs(c.y) < 0.11 and c.z > 0.2:
        return WHITE
    if c.z < 0.12:
        return WHITE
    if c.z < 0.24 and c.x > 0.05 and abs(c.y) < 0.09:
        return WHITE
    return BLACK

def head_col(c):
    if c.x > 0.13:
        return NOSE if c.z > -0.03 and abs(c.y) < 0.025 else WHITE
    if c.x > 0.06 and c.z < 0.0:
        return WHITE
    if c.x > 0.07 and abs(c.y) < 0.018 and c.z < 0.1:
        return WHITE
    if c.x > 0.08 and abs(c.y) > 0.03 and abs(c.y) < 0.06 and 0.01 < c.z < 0.045:
        return (0.05, 0.03, 0.02)
    return BLACK

paint(body, body_col)
paint(head, head_col)
paint(tail, lambda c: BLACK)

mat = bpy.data.materials.new('RhettFur')
mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes['Principled BSDF']
attr = nt.nodes.new('ShaderNodeVertexColor')
attr.layer_name = 'Col'
nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = 0.65
collar = bpy.data.materials.new('RhettCollar')
collar.use_nodes = True
collar.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.6, 0.0, 0.0, 1)

for ob in (body, head, tail):
    ob.data.materials.append(mat)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.shade_smooth()
    ob.select_set(False)

bpy.ops.mesh.primitive_torus_add(major_radius=0.095, minor_radius=0.016, location=(0.25, 0, 0.5), rotation=(0, math.radians(60), 0))
c = bpy.context.active_object
c.name = 'collar'
c.data.materials.append(collar)

head.location = (0.28, 0, 0.56)
tail.location = (-0.27, 0, 0.42)
tail.rotation_euler = (0, math.radians(-35), 0)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_apply=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False)
print('rhett exported', OUT)
