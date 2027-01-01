import bpy, bmesh, math, random, sys, os
from mathutils import Vector, Matrix, Quaternion

OUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.path.abspath('free_at_last.glb')
random.seed(1975)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

BASE_W, BASE_D, BASE_H = 1.22, 1.22, 1.58
FLOCK_H = 6.3


def material(name, rgb, rough, metal):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    return m


corten = material('Corten', (0.32, 0.12, 0.05), 0.82, 0.35)
granite = material('GraniteBase', (0.46, 0.40, 0.38), 0.32, 0.0)


def add_object(name, bm, mat):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    me.materials.append(mat)
    return ob


def base():
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(BASE_W, BASE_H, BASE_D), verts=bm.verts)
    bmesh.ops.translate(bm, vec=(0, BASE_H / 2, 0), verts=bm.verts)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.012, segments=2, affect='EDGES')
    ob = add_object('base', bm, granite)
    return ob


def recessed_panels():
    bm = bmesh.new()
    for sgn in (1, -1):
        w, h, d = 0.86, 0.5, 0.004
        cy = BASE_H - 0.42
        z = sgn * (BASE_D / 2 + 0.0005)
        v = [bm.verts.new((x, y, z)) for x, y in [(-w / 2, cy - h / 2), (w / 2, cy - h / 2), (w / 2, cy + h / 2), (-w / 2, cy + h / 2)]]
        f = bm.faces.new(v if sgn > 0 else v[::-1])
    ob = add_object('inscription_panels', bm, material('GranitePanel', (0.36, 0.31, 0.30), 0.55, 0.0))
    return ob


def blade(bm, p0, p1, p2, width, twist, thick=0.011, n=12, taper0=0.35):
    pts, tans = [], []
    for i in range(n + 1):
        t = i / n
        p = p0 * (1 - t) ** 2 + p1 * 2 * (1 - t) * t + p2 * t * t
        d = (p1 - p0) * 2 * (1 - t) + (p2 - p1) * 2 * t
        pts.append(p)
        tans.append(d.normalized())
    side0 = tans[0].cross(Vector((0, 1, 0)))
    if side0.length < 1e-3:
        side0 = Vector((1, 0, 0))
    side0.normalize()
    top, bot = [], []
    for i, (p, tg) in enumerate(zip(pts, tans)):
        t = i / n
        w = width * (taper0 + (1 - taper0) * math.sin(math.pi * min(1.0, t * 1.6 + 0.05)) ** 0.7) * (1 - t) ** 0.8
        w = max(w, 0.004)
        rot = Quaternion(tg, twist * t)
        s = rot @ side0
        s = (s - tg * s.dot(tg)).normalized()
        nrm = tg.cross(s).normalized()
        for layer, off in ((top, thick / 2), (bot, -thick / 2)):
            layer.append((bm.verts.new(p + s * w * 0.5 + nrm * off), bm.verts.new(p - s * w * 0.5 + nrm * off)))
    for i in range(n):
        a, b = top[i], top[i + 1]
        bm.faces.new((a[0], a[1], b[1], b[0]))
        c, d = bot[i], bot[i + 1]
        bm.faces.new((c[0], d[0], d[1], c[1]))
        bm.faces.new((a[0], b[0], d[0], c[0]))
        bm.faces.new((a[1], c[1], d[1], b[1]))
    bm.faces.new((top[0][0], bot[0][0], bot[0][1], top[0][1]))
    bm.faces.new((top[-1][0], top[-1][1], bot[-1][1], bot[-1][0]))


def dove(bm, centre, heading, spread, size, roll, seed):
    rnd = random.Random(seed)
    h = heading.normalized()
    up = Vector((0, 0, 1)) if abs(h.z) < 0.9 else Vector((1, 0, 0))
    side = h.cross(up).normalized()
    side = Quaternion(h, roll) @ side
    back = h.cross(side).normalized()
    L = size
    tail = centre - h * L * 0.45
    head = centre + h * L * 0.55
    blade(bm, tail, centre + back * L * 0.05, head, L * 0.22, rnd.uniform(-0.4, 0.4), n=8, taper0=0.5)
    for sgn in (1, -1):
        shoulder = centre + h * L * 0.12 + side * sgn * L * 0.04
        span = L * rnd.uniform(1.6, 2.2)
        sweep = rnd.uniform(0.15, 0.55)
        lift = spread + rnd.uniform(-0.2, 0.2)
        tip_dir = (side * sgn * math.cos(lift) + h * math.sin(lift) * 0.9 - h * sweep * 0.4 + back * rnd.uniform(-0.25, 0.25)).normalized()
        tip = shoulder + tip_dir * span
        ctrl = shoulder + (side * sgn * 0.55 + h * 0.35 + back * rnd.uniform(-0.2, 0.3)) * span * 0.55
        blade(bm, shoulder, ctrl, tip, L * rnd.uniform(0.27, 0.36), sgn * rnd.uniform(0.5, 1.3), n=16)
        if rnd.random() < 0.6:
            tip2 = shoulder + (tip_dir * 0.75 - h * 0.35 + back * rnd.uniform(-0.2, 0.2)).normalized() * span * 0.7
            blade(bm, shoulder + h * L * 0.05, (shoulder + tip2) * 0.5 + back * 0.08, tip2, L * 0.24, sgn * 0.6, n=10)


def silhouette(u):
    body = 0.2 + 0.32 * math.sin(math.pi * min(1.0, u * 1.08)) ** 1.3
    left = 1.45 * math.exp(-((u - 0.52) / 0.11) ** 2)
    right = 1.25 * math.exp(-((u - 0.62) / 0.1) ** 2)
    return body + left, body + right


def flock():
    centres = []
    tries = 0
    gap = 0.62
    while len(centres) < 50:
        tries += 1
        if tries % 3000 == 0:
            gap -= 0.02
        u = random.random() ** 0.9
        lw, rw = silhouette(u)
        x = random.uniform(-lw, rw)
        lean = 0.35 * u * u
        p = Vector((x + lean, 0.35 + u * FLOCK_H, random.uniform(-0.3, 0.3) * (1 - 0.4 * u)))
        if all((p - c).length > gap for c in centres):
            centres.append(p)
    centres.sort(key=lambda c: c.y)
    bm = bmesh.new()
    for i, c in enumerate(centres):
        u = (c.y - 0.35) / FLOCK_H
        outward = max(-1.0, min(1.0, c.x / 1.2))
        heading = Vector((outward * 0.55 + random.uniform(-0.25, 0.25), 1.0, random.uniform(-0.15, 0.15)))
        size = 0.78 + 0.32 * math.sin(math.pi * u) + random.uniform(-0.06, 0.08)
        dove(bm, Vector((c.x, c.z, c.y)), Vector((heading.x, heading.z, heading.y)), 0.55 + 0.4 * u, size, random.uniform(-0.6, 0.6), i)
    spine = [Vector((0.0, 0.0, -0.05)), Vector((0.05, 0.0, 1.6)), Vector((0.12, 0.0, 3.4))]
    for c in centres:
        target = Vector((c.x, c.z, c.y))
        near = min(spine, key=lambda s: (s - target).length)
        rod(bm, near, target, 0.011)
        spine.append(target)
    rod(bm, spine[0], spine[1], 0.05)
    rod(bm, spine[1], spine[2], 0.04)
    ob = add_object('flock', bm, corten)
    return ob, centres


def rod(bm, a, b, r, seg=6):
    d = b - a
    L = d.length
    if L < 1e-3:
        return
    z = d.normalized()
    x = z.cross(Vector((0, 0, 1)) if abs(z.z) < 0.9 else Vector((1, 0, 0))).normalized()
    y = z.cross(x)
    ring_a, ring_b = [], []
    for i in range(seg):
        t = i / seg * math.tau
        o = (x * math.cos(t) + y * math.sin(t)) * r
        ring_a.append(bm.verts.new(a + o))
        ring_b.append(bm.verts.new(b + o))
    for i in range(seg):
        j = (i + 1) % seg
        bm.faces.new((ring_a[i], ring_a[j], ring_b[j], ring_b[i]))


base_ob = base()
panels = recessed_panels()
flock_ob, centres = flock()
for ob in (flock_ob,):
    ob.location.z += BASE_H
for ob in (base_ob, panels):
    ob.rotation_euler.x = math.radians(90)
bpy.context.view_layer.update()
for ob in (base_ob, panels):
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    ob.select_set(False)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.shade_flat()
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_apply=True, export_materials='EXPORT')
print('doves', len(centres), 'exported', OUT)
