"""Builds the hazmat worker from CC0 parts (see CREDITS.md).

  python tools/build_character.py <AnimationLibrary_Godot_Standard.glb> <gasmask.blend> <gasmask.png> <out.glb>

Needs `pip install bpy`. The rigged human and its animations are Quaternius' CC0
Universal Animation Library mannequin. The suit is a loosened shell of that body,
draped with a cloth simulation; the gas mask is a separate CC0 model.
"""
import sys
import math
import bpy
import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SRC, MASK, MASK_TEX, OUT = sys.argv[-4:]
KEEP = {
    'Idle_Loop': 'idle', 'Walk_Loop': 'walk', 'Jog_Fwd_Loop': 'jog', 'Sprint_Loop': 'sprint',
    'Crouch_Idle_Loop': 'crouch_idle', 'Crouch_Fwd_Loop': 'crouch_walk', 'Jump_Loop': 'air',
    'Driving_Loop': 'drive', 'Sitting_Idle_Loop': 'sit', 'PickUp_Table': 'pickup', 'Interact': 'interact',
    'Push_Loop': 'push', 'Dance_Loop': 'dance', 'Idle_Talking_Loop': 'talk', 'Spell_Simple_Shoot': 'throw',
    'Pistol_Aim_Neutral': 'aim', 'Spell_Simple_Idle_Loop': 'hold', 'Fixing_Kneeling': 'fix', 'Hit_Chest': 'hit',
    'Punch_Jab': 'punch',
}

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
scene = bpy.context.scene
for o in list(bpy.data.objects):
    if o.name.startswith('Icosphere'):
        bpy.data.objects.remove(o)
rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
body = next(o for o in bpy.data.objects if o.type == 'MESH')
rig.data.pose_position = 'REST'
scene.frame_set(0)


def activate(o):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def apply_all(o):
    activate(o)
    for m in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def clone(o, name):
    c = o.copy()
    c.data = o.data.copy()
    c.name = name
    scene.collection.objects.link(c)
    return c


def bone(n):
    b = rig.data.bones['DEF-' + n]
    return rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local


# Work on an un-parented world-space copy of the body.
human = clone(body, 'human')
human.modifiers.clear()
mw = body.matrix_world.copy()
human.parent = None
human.matrix_world = Matrix()
human.data.transform(mw)

wrist_x = abs(bone('hand.L')[0].x)
ankle_z = bone('foot.L')[0].z
neck_z = bone('neck')[0].z
head_z = bone('head')[0].z
hd = [v.co for v in human.data.vertices if v.co.z > head_z + .02]
top_z = max(c.z for c in hd)
head_w = max(c.x for c in hd) - min(c.x for c in hd)
head_front = min(c.y for c in hd)
print('wrist', wrist_x, 'ankle', ankle_z, 'neck', neck_z, 'head', head_z, 'top', top_z, 'w', head_w, 'front', head_front)


def cut(o, keep):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep(f.calc_center_median())], context='FACES')
    bm.to_mesh(o.data)
    bm.free()


def remesh(o, voxel, smooth=0):
    m = o.modifiers.new('r', 'REMESH')
    m.mode = 'VOXEL'
    m.voxel_size = voxel
    if smooth:
        s = o.modifiers.new('s', 'SMOOTH')
        s.iterations = smooth
        s.factor = .5
    apply_all(o)


def inflate(o, fn):
    ns = [v.normal.copy() for v in o.data.vertices]
    for v, n in zip(o.data.vertices, ns):
        v.co += n * fn(v.co, n)


def snap(o, axis, pred):
    """Flatten a cut edge onto its average plane so cuffs and boot tops are straight."""
    bm = bmesh.new()
    bm.from_mesh(o.data)
    e = [v for v in bm.verts if v.is_boundary and pred(v.co)]
    for sign in (1, -1) if axis == 0 else (1,):
        side = [v for v in e if axis != 0 or v.co.x * sign > 0]
        mid = sum(v.co[axis] for v in side) / len(side)
        for v in side:
            v.co[axis] = mid
    bm.to_mesh(o.data)
    bm.free()


def smoothstep(a, b, x):
    t = max(0, min(1, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


# ---- suit ----
suit = clone(human, 'suit')
remesh(suit, .0125, 6)
crotch = bone('thigh.L')[0].z


def looseness(c, n):
    ax = abs(c.x)
    d = .022
    if c.z > neck_z - .02:                             # hood
        d = .020 + .012 * smoothstep(0, .08, c.y) + .012 * smoothstep(top_z - .06, top_z, c.z)
    elif ax > .22:                                     # sleeves
        d = .021 - .013 * smoothstep(wrist_x - .16, wrist_x - .09, ax)
    elif c.z < crotch:                                 # trouser legs
        d = .028 - .008 * smoothstep(ankle_z + .16, ankle_z + .04, c.z)
    return d


inflate(suit, looseness)
face_c = Vector((0, head_front, head_z + (top_z - head_z) * .40))


def keep_suit(c):
    if abs(c.x) > wrist_x - .045 or c.z < ankle_z + .085:
        return False
    if c.y < head_front + .085 and c.z > neck_z:
        return ((c.x / .078) ** 2 + ((c.z - face_c.z) / .112) ** 2) > 1
    return True


cut(suit, keep_suit)
apply_all(suit)
bm = bmesh.new()                                       # snap the ragged face opening to a clean oval
bm.from_mesh(suit.data)
for v in bm.verts:
    if v.is_boundary and v.co.z > neck_z and v.co.y < head_front + .12:
        x, z = v.co.x / .078, (v.co.z - face_c.z) / .112
        k = 1 / math.hypot(x, z)
        v.co.x, v.co.z = x * k * .078, face_c.z + z * k * .112
rim = [v for v in bm.verts if v.is_boundary and v.co.z > neck_z and v.co.y < head_front + .12]
for _ in range(6):
    ys = {v: sum(e.other_vert(v).co.y for e in v.link_edges if e.is_boundary) / 2 for v in rim}
    for v, y in ys.items():
        v.co.y = v.co.y * .4 + y * .6
bm.to_mesh(suit.data)
bm.free()

pin = suit.vertex_groups.new(name='pin')
for v in suit.data.vertices:
    c = v.co
    w = max(
        smoothstep(neck_z - .03, neck_z + .05, c.z),
        smoothstep(wrist_x - .13, wrist_x - .07, abs(c.x)),
        1 - smoothstep(ankle_z + .10, ankle_z + .13, c.z),
        smoothstep(-.05, .02, .025 - abs(c.z - (crotch + .13))) * .6 if abs(c.x) < .25 else 0,
    )
    pin.add([v.index], min(1, w), 'REPLACE')
col = human.modifiers.new('c', 'COLLISION')
human.collision.thickness_outer = .006
cl = suit.modifiers.new('cloth', 'CLOTH')
st = cl.settings
st.quality = 6
st.mass = .25
st.tension_stiffness = 25
st.compression_stiffness = 25
st.shear_stiffness = 10
st.bending_stiffness = .12
st.vertex_group_mass = 'pin'
st.shrink_min = -.035                                  # loose: a little more cloth than body
cl.collision_settings.collision_quality = 3
cl.collision_settings.distance_min = .006
cl.collision_settings.use_self_collision = False
cl.point_cache.frame_start = 1
cl.point_cache.frame_end = 34
for f in range(1, 35):
    scene.frame_set(f)
apply_all(suit)
suit.vertex_groups.clear()
human.modifiers.clear()
sm = suit.modifiers.new('s', 'SMOOTH')
sm.iterations = 1
sm.factor = .4
so = suit.modifiers.new('t', 'SOLIDIFY')               # a visible thickness at hood, cuffs and ankles
so.thickness = .005
so.offset = -1
so.use_rim_only = True
apply_all(suit)
print('suit verts', len(suit.data.vertices))

# ---- gloves and boots ----
gloves = clone(human, 'gloves')
cut(gloves, lambda c: abs(c.x) > wrist_x - .085)
apply_all(gloves)
snap(gloves, 0, lambda c: abs(c.x) < wrist_x - .06)
inflate(gloves, lambda c, n: .0035 + .018 * (1 - smoothstep(wrist_x - .05, wrist_x + .012, abs(c.x))))

boots = clone(human, 'boots')
remesh(boots, .010, 5)                                 # remesh while closed, then cut
cut(boots, lambda c: c.z < ankle_z + .24)
inflate(boots, lambda c, n: .012 + .026 * smoothstep(ankle_z + .02, ankle_z + .10, c.z))
cut(boots, lambda c: c.z < ankle_z + .19)
snap(boots, 2, lambda c: c.z > ankle_z + .16)
for v in boots.data.vertices:                          # flat soles
    v.co.z = max(v.co.z, .002)

# ---- balaclava, seen only when the respirator is off ----
bala = clone(human, 'balaclava')
cut(bala, lambda c: c.z > neck_z + .01)
apply_all(bala)
inflate(bala, lambda c, n: .003)
bala.vertex_groups.clear()
bala.vertex_groups.new(name='DEF-head').add(range(len(bala.data.vertices)), 1, 'REPLACE')

# ---- gas mask ----
with bpy.data.libraries.load(MASK) as (src, dst):
    dst.objects = [n for n in src.objects]
mask = next(o for o in dst.objects if o and o.type == 'MESH')
scene.collection.objects.link(mask)
mask.name = 'mask'
mask.data.transform(mask.matrix_world)
mask.matrix_world = Matrix()
xs = [v.co for v in mask.data.vertices]
lo = Vector([min(c[i] for c in xs) for i in range(3)])
hi = Vector([max(c[i] for c in xs) for i in range(3)])
s = (head_w + .035) / (hi.x - lo.x)
mask.data.transform(Matrix.Translation(-Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z))))
mask.data.transform(Matrix.Scale(s, 4))
mask.data.transform(Matrix.Translation(Vector((0, head_front + .075, top_z + .010))))
cut(mask, lambda c: c.y < head_front + .115 or c.z < head_z)   # the hood hides the rest
apply_all(mask)
xs = [v.co for v in mask.data.vertices]
chin = min(xs, key=lambda c: c.z)
chin_c = Vector((0, chin.y, chin.z))
bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=.040, depth=.055, location=chin_c + Vector((0, -.004, -.004)), rotation=(math.radians(-22), 0, 0))
can = bpy.context.object
can.name = 'canister'
bv = can.modifiers.new('b', 'BEVEL')
bv.width = .005
bv.segments = 2
bv.limit_method = 'ANGLE'
apply_all(can)
can.data.transform(can.matrix_world)
can.matrix_world = Matrix()

# ---- materials ----


def mat(name, color, rough, metal=0, tex=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    if tex:
        n = m.node_tree.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(tex)
        m.node_tree.links.new(n.outputs[0], p.inputs['Base Color'])
    return m


for o, m in ((suit, mat('suit', (.86, .55, .015), .5)), (gloves, mat('rubber', (.018, .02, .022), .42)),
             (boots, bpy.data.materials['rubber']), (mask, mat('mask', (1, 1, 1), .5, 0, MASK_TEX)),
             (can, mat('canister', (.07, .09, .07), .45, .5)), (bala, mat('balaclava', (.012, .012, .014), .95))):
    o.data.materials.clear()
    o.data.materials.append(m)
    for p in o.data.polygons:
        p.use_smooth = True
        p.material_index = 0

# ---- reduce, UVs, skin weights ----
for o, tris in ((suit, 17000), (boots, 3600), (gloves, 5200)):
    n = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if n > tris:
        d = o.modifiers.new('d', 'DECIMATE')
        d.ratio = tris / n
        apply_all(o)
    while o.data.uv_layers:
        o.data.uv_layers.remove(o.data.uv_layers[0])
    uv = o.data.uv_layers.new(name='UVMap')            # box mapping in metres, for tiling detail
    for p in o.data.polygons:
        ax = max(range(3), key=lambda i: abs(p.normal[i]))
        for li in p.loop_indices:
            c = o.data.vertices[o.data.loops[li].vertex_index].co
            uv.data[li].uv = [(c.y, c.z), (c.x, c.z), (c.x, c.y)][ax]
if not can.data.uv_layers:
    can.data.uv_layers.new(name='UVMap')
can.data.uv_layers[0].name = 'UVMap'
mask.data.uv_layers[0].name = 'UVMap'
while len(bala.data.uv_layers) > 1:
    bala.data.uv_layers.remove(bala.data.uv_layers[1])
if not bala.data.uv_layers:
    bala.data.uv_layers.new(name='UVMap')
bala.data.uv_layers[0].name = 'UVMap'

for o in (suit, gloves, boots):
    o.vertex_groups.clear()
    for g in human.vertex_groups:
        o.vertex_groups.new(name=g.name)
    dt = o.modifiers.new('w', 'DATA_TRANSFER')
    dt.object = human
    dt.use_vert_data = True
    dt.data_types_verts = {'VGROUP_WEIGHTS'}
    dt.vert_mapping = 'POLYINTERP_NEAREST'
    apply_all(o)
    activate(o)
    bpy.ops.object.mode_set(mode='WEIGHT_PAINT')
    if o is not gloves:
        bpy.ops.object.vertex_group_smooth(group_select_mode='ALL', factor=.5, repeat=5)
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(lock_active=False)
    bpy.ops.object.mode_set(mode='OBJECT')
hg = suit.vertex_groups['DEF-head'].index                # the hood around the face must follow the mask exactly
for v in suit.data.vertices:
    w = smoothstep(neck_z + .02, head_z + .05, v.co.z)
    if w > 0:
        for g in list(v.groups):
            if g.group != hg:
                suit.vertex_groups[g.group].add([v.index], g.weight * (1 - w), 'REPLACE')
        cur = next((g.weight for g in v.groups if g.group == hg), 0)
        suit.vertex_groups[hg].add([v.index], cur * (1 - w) + w, 'REPLACE')
for o in (mask, can):
    o.vertex_groups.clear()
    o.vertex_groups.new(name='DEF-head').add(range(len(o.data.vertices)), 1, 'REPLACE')

# ---- ambient occlusion baked into vertex colours ----
occ = [suit, gloves, boots, mask, can]
vs, fs = [], []
for o in occ:
    b = len(vs)
    vs += [v.co.copy() for v in o.data.vertices]
    fs += [[b + i for i in p.vertices] for p in o.data.polygons]
tree = BVHTree.FromPolygons(vs, fs)
N = 40
dirs = []
for i in range(N):
    z = 1 - (i + .5) / N
    r = math.sqrt(1 - z * z)
    a = i * 2.399963
    dirs.append(Vector((r * math.cos(a), r * math.sin(a), z)))
for o in occ:
    ca = o.data.color_attributes.new(name='COLOR_0', type='FLOAT_COLOR', domain='POINT')
    for v in o.data.vertices:
        q = Vector((0, 0, 1)).rotation_difference(v.normal)
        hit = tot = 0
        for d in dirs:
            tot += d.z
            loc, *_ = tree.ray_cast(v.co + v.normal * .004, q @ d, .16)
            if loc is not None:
                hit += d.z
        ao = max(.42, 1 - .85 * hit / tot)
        ca.data[v.index].color = (ao, ao, ao, 1)

for o in (bala,):
    while o.data.color_attributes:
        o.data.color_attributes.remove(o.data.color_attributes[0])
    ca = o.data.color_attributes.new(name='COLOR_0', type='FLOAT_COLOR', domain='POINT')
    for d in ca.data:
        d.color = (1, 1, 1, 1)

# ---- join, first-person arms, export ----
bpy.data.objects.remove(human)
bpy.data.objects.remove(body)
activate(suit)
for o in occ + [bala]:
    o.select_set(True)
bpy.ops.object.join()
suit.name = suit.data.name = 'Worker'
arm_groups = {g.index for g in suit.vertex_groups if any(k in g.name for k in ('arm.', 'hand', 'f_', 'thumb'))}
arms = clone(suit, 'Arms')
arms.data.name = 'Arms'
in_arm = [sum(g.weight for g in v.groups if g.group in arm_groups) for v in arms.data.vertices]
bm = bmesh.new()
bm.from_mesh(arms.data)
bm.verts.ensure_lookup_table()
bmesh.ops.delete(bm, geom=[f for f in bm.faces if sum(in_arm[v.index] for v in f.verts) / len(f.verts) < .55], context='FACES')
bm.to_mesh(arms.data)
bm.free()
for o in (suit, arms):
    o.parent = rig
    o.matrix_parent_inverse = rig.matrix_world.inverted()
    m = o.modifiers.new('Armature', 'ARMATURE')
    m.object = rig
rig.data.pose_position = 'POSE'
if rig.animation_data:
    for t in list(rig.animation_data.nla_tracks):
        rig.animation_data.nla_tracks.remove(t)
    rig.animation_data.action = None
for a in list(bpy.data.actions):
    if a.name in KEEP:
        a.name = KEEP[a.name]
    else:
        bpy.data.actions.remove(a)
for b in rig.pose.bones:
    b.matrix_basis = Matrix()
rig.animation_data_create()
for a in bpy.data.actions:
    t = rig.animation_data.nla_tracks.new()
    t.name = a.name
    t.strips.new(a.name, 0, a)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_animation_mode='NLA_TRACKS', export_vertex_color='ACTIVE',
                          export_all_vertex_colors=False, export_yup=True, export_optimize_animation_size=True)
print('DONE', len(suit.data.vertices), 'arms', len(arms.data.vertices))
