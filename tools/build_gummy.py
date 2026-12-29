"""Models the blue gummy bear.  python tools/build_gummy.py <out.glb>   (needs `pip install bpy`)"""
import sys
import bpy
from mathutils import Matrix

bpy.ops.wm.read_factory_settings(use_empty=True)
parts = []


def ball(x, y, z, rx, ry, rz, mirror=False):
    for side in ((1, -1) if mirror else (1,)):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=20, location=(x * side, y, z))
        bpy.context.object.scale = (rx, ry, rz)
        parts.append(bpy.context.object)


ball(0, 0, .60, .40, .33, .52)                     # body
ball(0, -.03, 1.24, .37, .33, .33)                 # head
ball(0, -.30, 1.17, .17, .16, .13)                 # snout
ball(.27, .0, 1.52, .13, .09, .13, True)           # ears
ball(.31, -.24, .82, .13, .22, .12, True)          # arms
ball(.25, -.28, .17, .17, .28, .17, True)          # legs
bpy.ops.object.select_all(action='DESELECT')
for p in parts:
    p.select_set(True)
o = bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
m = o.modifiers.new('r', 'REMESH')
m.mode = 'VOXEL'
m.voxel_size = .03
bpy.ops.object.modifier_apply(modifier='r')
for t, kw in (('SMOOTH', {'iterations': 7, 'factor': .5}), ('DECIMATE', {})):
    m = o.modifiers.new(t, t)
    for k, v in kw.items():
        setattr(m, k, v)
    if t == 'DECIMATE':
        m.ratio = min(1, 1400 / sum(len(p.vertices) - 2 for p in o.data.polygons))
    bpy.ops.object.modifier_apply(modifier=m.name)
zs = [v.co.z for v in o.data.vertices]
s = .055 / (max(zs) - min(zs))                     # 5.5 cm: chunky enough to read from across a table
o.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation((0, 0, -min(zs))))
for p in o.data.polygons:
    p.use_smooth = True
low = o.copy()                                     # light version for trays full of them
low.data = o.data.copy()
bpy.context.scene.collection.objects.link(low)
o.name = o.data.name = 'GummyBear'
low.name = low.data.name = 'GummyBearLow'
bpy.context.view_layer.objects.active = low
m = low.modifiers.new('d', 'DECIMATE')
m.ratio = .2
bpy.ops.object.modifier_apply(modifier='d')
bpy.ops.export_scene.gltf(filepath=sys.argv[-1], export_format='GLB', export_yup=True, export_materials='NONE')
print('DONE', len(low.data.polygons), len(o.data.vertices), [round(d, 3) for d in o.dimensions])
