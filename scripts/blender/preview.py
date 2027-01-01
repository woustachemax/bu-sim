import bpy, sys, math
from mathutils import Vector
args = sys.argv[sys.argv.index('--') + 1:]
glb, out = args[0], args[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=glb)
sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'
sc.display.shading.light = 'STUDIO'
sc.display.shading.color_type = 'MATERIAL'
sc.render.resolution_x, sc.render.resolution_y = 700, 900
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
sc.collection.objects.link(cam)
sc.camera = cam
target = Vector((0, 0, float(args[3]) if len(args) > 3 else 4))
for i, az in enumerate([0, 90]):
    a = math.radians(az)
    d = float(args[2]) if len(args) > 2 else 14
    cam.location = target + Vector((math.sin(a) * d, -math.cos(a) * d, 0.5))
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = out.replace('.png', f'_{az}.png')
    bpy.ops.render.render(write_still=True)
