"""Models the unmarked white van.  python tools/build_van.py <out.glb> [preview.png]   (needs `pip install bpy`)

Metres. x right, y forward, z up, ground at 0 and the wheelbase centred on 0.
"""
import math
import sys
import bpy
import bmesh
from mathutils import Matrix, Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
HW = .99                                  # half width
FRONT, REAR, WHEEL_R = 1.72, -1.68, .36   # axles
MATS = {}
COLORS = dict(paint=(.8, .81, .8), glass=(.02, .03, .035), trim=(.025, .026, .028), rubber=(.02, .02, .02), metal=(.45, .46, .47),
              interior=(.2, .21, .22), lining=(.5, .5, .48), floor=(.16, .11, .07), fabric=(.05, .055, .065), headlight=(1, 1, .95),
              taillight=(.5, .02, .02), amber=(.8, .3, .02), plate=(.8, .8, .75), gauge=(.1, .3, .2), mirror=(.6, .64, .68))


def mat(n):
    if n not in MATS:
        m = MATS[n] = bpy.data.materials.new(n)
        m.use_nodes = True
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (*COLORS[n], 1)
        b.inputs['Roughness'].default_value = .3 if n in ('paint', 'glass', 'headlight') else .04 if n == 'mirror' else .6
        b.inputs['Metallic'].default_value = 1 if n == 'mirror' else 0
    return MATS[n]


def step(a, b, v):
    t = min(1, max(0, (v - a) / (b - a)))
    return t * t * (3 - 2 * t)


def deform(v):
    """Body curves shared by every panel: sides lean in with height, the nose narrows and bows."""
    k = (1 - .1 * step(1.2, 2.55, v.z)) * (1 - .12 * step(1.5, 2.75, v.y)) * (1 - .02 * step(-2.2, -2.8, v.y))
    bow = .17 * step(1.0, 2.6, v.y) * (v.x / HW) ** 2
    return Vector((v.x * k, v.y - bow, v.z))


def rounded(points):
    """[(y, z, radius)] -> smooth closed outline."""
    out, n = [], len(points)
    for i, (y, z, r) in enumerate(points):
        p, a, b = Vector((y, z)), Vector(points[i - 1][:2]), Vector(points[(i + 1) % n][:2])
        if not r:
            out.append(p)
            continue
        da, db = (a - p).normalized(), (b - p).normalized()
        half = da.angle(db) / 2
        d = min(r / math.tan(half), (a - p).length * .48, (b - p).length * .48)
        s, e = p + da * d, p + db * d
        for j in range(6):
            t = j / 5
            out.append(s * (1 - t) ** 2 + p * 2 * t * (1 - t) + e * t * t)
    return out


def obj(bm, name, material, smooth=35):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat(material))
    for p in me.polygons:
        p.use_smooth = True
    me.set_sharp_from_angle(angle=math.radians(smooth))
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def slab(outline, x0, x1, name, material, cols=1, bevel=0., cuts=True, warp=True):
    """Side outline swept from x0 to x1, then bent to the body curves."""
    bm = bmesh.new()
    rings = [[bm.verts.new((x0 + (x1 - x0) * i / cols, p[0], p[1])) for p in outline] for i in range(cols + 1)]
    n = len(outline)
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
    caps = [bm.faces.new(rings[0]), bm.faces.new(rings[-1])]
    if bevel:
        bmesh.ops.bevel(bm, geom=list({e for f in caps for e in f.edges}), offset=bevel, segments=4, profile=.6, affect='EDGES')
    if cuts:
        for axis, values in (('z', (1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.35)), ('y', (1.0, 1.4, 1.7, 2.0, 2.25, 2.5))):
            no = Vector((0, 0, 1)) if axis == 'z' else Vector((0, 1, 0))
            for v in values:
                bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-5, plane_co=no * v, plane_no=no)
    if warp:
        for v in bm.verts:
            v.co = deform(v.co)
    return obj(bm, name, material)


def box(x, y, z, w, d, h, material, bevel=.01, name='part', rot=None, warp=False, seg=2):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, verts=bm.verts, vec=(w, d, h))
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bevel, w * .45, d * .45, h * .45), segments=seg, profile=.6, affect='EDGES')
    m = Matrix.Translation((x, y, z)) @ (rot or Matrix())
    for v in bm.verts:
        v.co = m @ v.co
        if warp:
            v.co = deform(v.co)
    return obj(bm, name, material)


def lathe(profile, material, seg=28, name='part', at=None):
    """[(radius, along x)] spun around the x axis."""
    bm = bmesh.new()
    rings = [[bm.verts.new((x, r * math.cos(a), r * math.sin(a))) for a in (2 * math.pi * i / seg for i in range(seg))] for r, x in profile]
    for a, b in zip(rings, rings[1:]):
        for i in range(seg):
            bm.faces.new((a[i], a[(i + 1) % seg], b[(i + 1) % seg], b[i]))
    if at is not None:
        for v in bm.verts:
            v.co = at @ v.co
    return obj(bm, name, material, 40)


def both(f):
    return [f(1), f(-1)]


def cut(o, cutters):
    for c in cutters:
        m = o.modifiers.new('cut', 'BOOLEAN')
        m.object, m.operation, m.solver = c, 'DIFFERENCE', 'EXACT'
        m.material_mode = 'TRANSFER'
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=m.name)
        bpy.data.objects.remove(c)


# ---- shell ----
body = slab(rounded([(-2.72, .36, .05), (-2.76, .8, .3), (-2.70, 2.50, .13), (1.02, 2.56, .32), (1.93, 1.46, .22), (2.56, 1.2, .2), (2.70, .92, .12), (2.70, .40, .1), (2.4, .30, .1)]),
            -HW, HW, 'Body', 'paint', cols=14, bevel=.085)
cavity = slab([(-3, .62), (1.1, .62), (1.42, .88), (1.80, .95), (1.90, 1.36), (1.80, 1.44), (.99, 2.42), (-2.60, 2.38), (-2.60, 2.30), (-3, 2.30)], -HW + .075, HW - .075, 'cavity', 'lining')
frame = both(lambda s: box(s * .945, -2.85, 1.45, .2, .42, 2.2, 'paint', 0))      # keeps the rear pillars solid
cut(cavity, frame)
arches = [lathe([(0, -.17), (.44, -.17), (.44, .17), (0, .17)], 'trim', 36, 'arch', Matrix.Translation((s * .86, y, WHEEL_R))) for s in (1, -1) for y in (FRONT, REAR)]
side = [(.24, 1.45), (1.70, 1.45), (1.02, 2.24), (.24, 2.24)]
window = slab(rounded([(y, z, .07) for y, z in side]), -1.2, 1.2, 'window', 'trim')
shield = slab([(.90, 2.36), (1.5, 2.5), (2.3, 1.5), (1.62, 1.49)], -HW + .15, HW - .15, 'shield', 'trim', cols=10)
grille = slab(rounded([(2.60, .84, .02), (2.60, 1.04, .02), (3, 1.04, 0), (3, .84, 0)]), -.52, .52, 'grille', 'trim', cols=8, cuts=False)
intake = slab([(2.62, .46), (2.62, .60), (3, .60), (3, .46)], -.62, .62, 'intake', 'trim', cols=8, cuts=False)
cut(body, [cavity, *arches, window, shield, grille, intake])


def groove(pts, w=.011):
    """Panel gap: a thin channel following a line on the side of the body."""
    out = []
    for a, b in zip(pts, pts[1:]):
        a, b = Vector(a), Vector(b)
        d = (b - a).normalized()
        n = Vector((-d.y, d.x)) * w / 2
        a, b = a - d * w / 2, b + d * w / 2
        for s in (1, -1):
            out.append(slab([a + n, b + n, b - n, a - n], s * (HW - .014), s * 1.1, 'groove', 'trim'))
    return out


cut(body, groove([(.12, .5), (.12, 2.36), (1.0, 2.36), (1.80, 1.44), (1.86, 1.0)]) + groove([(-1.12, .5), (-1.12, 2.36), (.06, 2.36)]) + groove([(-2.5, 1.32), (-1.2, 1.32)], .02)
    + groove([(1.12, .5), (.12, .5)]) + groove([(1.92, 1.36), (2.42, 1.17)]))

# ---- glass ----
inset = [(y, z) for y, z in side]
glass = both(lambda s: slab(inset, s * (HW - .055), s * (HW - .048), 'glass', 'glass'))
glass.append(slab([(1.055, 2.40), (1.062, 2.405), (1.852, 1.455), (1.842, 1.45)], -HW + .13, HW - .13, 'glass', 'glass', cols=12))

# ---- outside parts ----
P = []
P += [slab(rounded([(2.62, .40, .05), (2.62, .66, .03), (2.78, .66, .05), (2.78, .44, .06), (2.70, .34, .05)]), -HW + .02, HW - .02, 'bumper', 'trim', cols=14, bevel=.04, cuts=False)]
P += [slab(rounded([(-2.70, .38, .03), (-2.70, .60, .02), (-2.88, .60, .03), (-2.88, .42, .05)]), -HW + .03, HW - .03, 'step', 'trim', bevel=.03, cuts=False)]
P += [slab([(2.625, .855 + i * .045), (2.625, .87 + i * .045), (2.70, .875 + i * .045), (2.70, .86 + i * .045)], -.5, .5, 'bar', 'trim', cols=8, cuts=False) for i in range(4)]
P += both(lambda s: slab(rounded([(-1.24, .70, .02), (-1.24, .80, .02), (1.2, .80, .02), (1.2, .70, .02)]), s * (HW - .02), s * (HW + .022), 'rub', 'trim', bevel=.008))
P += both(lambda s: slab(rounded([(-2.66, .70, .02), (-2.66, .80, .02), (-2.14, .80, .02), (-2.14, .70, .02)]), s * (HW - .02), s * (HW + .022), 'rub', 'trim', bevel=.008))
P += both(lambda s: slab(rounded([(.18, 1.22, .015), (.18, 1.27, .015), (.36, 1.27, .015), (.36, 1.22, .015)]), s * (HW - .01), s * (HW + .028), 'handle', 'trim', bevel=.01))
P += [slab(rounded([(-1.06, 1.22, .015), (-1.06, 1.27, .015), (-.88, 1.27, .015), (-.88, 1.22, .015)]), HW - .01, HW + .028, 'handle', 'trim', bevel=.01)]
# Mirrors.
for s, a in ((-1, .22), (1, -.55)):  # both turned to face the driver (client/mirrors.ts draws the pictures at the same angles)
    turn = Matrix.Rotation(a, 4, 'Z')
    P += [box(s * 1.17, 1.52, 1.62, .27, .10, .42, 'trim', .035, seg=3, rot=turn)]
    P += [box(s * 1.17 + .054 * math.sin(a), 1.52 - .054 * math.cos(a), 1.62, .23, .006, .36, 'mirror', .002, rot=turn)]
P += both(lambda s: box(s * 1.0, 1.52, 1.48, .16, .05, .06, 'trim', .015))
# Lamps: glass blocks set into the corners.
P += both(lambda s: slab(rounded([(2.30, .84, .03), (2.42, 1.10, .06), (2.70, 1.06, .05), (2.76, .84, .04)]), s * .56, s * .955, 'lamp', 'headlight', cols=5, bevel=.012, cuts=False))
P += both(lambda s: slab(rounded([(2.24, .87, .03), (2.24, .98, .03), (2.36, 1.04, .03), (2.34, .87, .03)]), s * .93, s * 1.004, 'amber', 'amber', cols=1, bevel=.008, cuts=False))
P += both(lambda s: box(s * .915, -2.765, 1.12, .10, .05, .46, 'taillight', .015))
P += both(lambda s: box(s * .915, -2.768, 1.42, .10, .05, .11, 'amber', .012))
P += [box(0, -2.60, 2.47, .34, .10, .03, 'taillight', .01)]
P += both(lambda s: box(s * .28, 1.92, 1.50, .52, .018, .018, 'trim', .004, rot=Matrix.Rotation(s * .07 - .05, 4, 'Y')))        # wipers
P += [box(0, 2.80, .53, .52, .012, .11, 'plate', .003)]
P += both(lambda s: slab(rounded([(REAR - .5, .52, .02), (REAR + .5, .52, .02), (REAR + .5, .86, .02), (REAR - .5, .86, .02)]), s * .64, s * .93, 'well', 'interior', bevel=.02))
P += both(lambda s: slab([(FRONT - .5, .5), (FRONT + .4, .5), (FRONT + .4, .87), (FRONT - .5, .87)], s * .64, s * .90, 'well', 'interior', cuts=False))

# ---- inside ----
P += [box(0, -1.2, .628, 1.78, 2.72, .016, 'floor', .002)]
for y in (-2.2, -1.5, -.8):                                                   # ribs and lashing rails
    P += both(lambda s, y=y: slab([(y - .025, .64), (y + .025, .64), (y + .025, 2.36), (y - .025, 2.36)], s * (HW - .11), s * (HW - .07), 'rib', 'interior'))
P += both(lambda s: slab([(-2.55, 1.45), (.1, 1.45), (.1, 1.53), (-2.55, 1.53)], s * (HW - .125), s * (HW - .07), 'rail', 'floor'))
wall = slab([(.12, .62), (.16, .62), (.16, 2.40), (.12, 2.40)], -HW + .06, HW - .06, 'bulkhead', 'interior', cols=2)
cut(wall, [box(0, .14, 1.85, .9, .3, .42, 'trim', .03)])
P.append(wall)
P += [box(x, .14, 1.85, .012, .012, .44, 'trim', 0) for x in (-.3, -.15, 0, .15, .3)]
P += [box(0, .5, .632, 1.7, .74, .018, 'trim', .003)]
# Dashboard.
P += [slab(rounded([(1.42, 1.10, .05), (1.36, 1.30, .05), (1.45, 1.39, .05), (1.98, 1.44, .02), (1.98, .95, .02), (1.55, .92, .05)]), -HW + .07, HW - .07, 'dash', 'interior', cols=8, bevel=.01, cuts=False)]
P += [slab(rounded([(1.34, 1.30, .02), (1.42, 1.44, .04), (1.62, 1.44, .04), (1.62, 1.32, .02)]), -.68, -.22, 'binnacle', 'trim', cols=2, bevel=.02, cuts=False)]
tilt = Matrix.Rotation(math.radians(-24), 4, 'X')
P += [box(-.45, 1.355, 1.372, .36, .006, .11, 'gauge', .002, name='Gauge', rot=tilt)]
P += [box(0, 1.352, 1.24, .26, .02, .09, 'trim', .006), box(0, 1.34, 1.24, .19, .006, .045, 'gauge', .001)]
P += [box(x, 1.352, 1.14, .045, .03, .045, 'trim', .012) for x in (-.08, 0, .08)]
P += both(lambda s: box(s * .72, 1.37, 1.30, .16, .04, .07, 'trim', .012))
P += [box(.45, 1.40, 1.20, .40, .02, .16, 'trim', .008)]
# Seats: driver on the left.
for x in (-.45, .45):
    P += [box(x, .62, .78, .46, .46, .30, 'trim', .03), box(x, .64, 1.0, .52, .54, .16, 'fabric', .06, seg=3)]
    P += [box(x, .33, 1.36, .50, .15, .68, 'fabric', .06, seg=3, rot=Matrix.Rotation(math.radians(9), 4, 'X')), box(x, .27, 1.80, .28, .11, .19, 'fabric', .045, seg=3)]
P += [box(-.10, 1.0, .92, .03, .03, .34, 'trim', .008, rot=Matrix.Rotation(.2, 4, 'X')), box(-.10, .965, 1.11, .055, .055, .07, 'trim', .022, seg=3)]
P += both(lambda s: slab([(.2, .66), (1.45, .66), (1.62, 1.40), (.2, 1.40)], s * (HW - .10), s * (HW - .07), 'card', 'interior'))
P += both(lambda s: slab(rounded([(.35, 1.10, .02), (.35, 1.17, .02), (.95, 1.17, .02), (.95, 1.10, .02)]), s * (HW - .17), s * (HW - .09), 'rest', 'trim', bevel=.015))
P += [box(0, 1.10, 2.28, .20, .05, .06, 'trim', .02)]
P += both(lambda s: box(s * .45, 1.02, 2.33, .46, .20, .02, 'lining', .008, rot=Matrix.Rotation(.5, 4, 'X')))


def join(parts, name):
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = o.data.name = name
    return o


def pivot(o, at):
    o.data.transform(Matrix.Translation(-Vector(at)))
    o.location = at


join([body, *P], 'Van')
join(glass, 'Glass')

# ---- moving parts ----
for s, n in ((-1, 'DoorL'), (1, 'DoorR')):
    door = [box(s * .425, -2.715, 1.46, .842, .06, 1.665, 'paint', .02, seg=3), box(s * .425, -2.68, 1.46, .74, .03, 1.5, 'lining', .01)]
    cut(door[0], [box(s * .425, -2.755, z, .60, .03, h, 'paint', .012) for z, h in ((1.90, .52), (1.12, .66))])
    door += [box(s * .845, -2.74, z, .05, .07, .12, 'trim', .015) for z in (.85, 2.05)]
    if s < 0:
        door += [box(-.06, -2.765, 1.40, .05, .05, .22, 'trim', .015), box(-.43, -2.75, .80, .5, .012, .11, 'plate', .003)]
    for d in door:                                                                # follow the lean of the sides
        for v in d.data.vertices:
            v.co.x *= 1 - .1 * step(1.2, 2.55, v.co.z)
    pivot(join(door, n), (s * .86, -2.72, 0))
rim = [(.0, .02), (.05, .022), (.07, .03), (.09, .012), (.15, .0), (.19, .03), (.215, .055), (.235, .06), (.235, -.09)]
tyre = [(.225, .075), (.25, .095), (.33, .10), (.355, .075), (.36, .04), (.36, -.06), (.355, -.095), (.33, -.12), (.23, -.10)]
nuts = [lathe([(0, .012), (.014, .012), (.014, -.01)], 'metal', 6, at=Matrix.Translation((.02, .06 * math.cos(a), .06 * math.sin(a)))) for a in (i * math.pi * .4 for i in range(5))]
holes = [box(.017, .125 * math.cos(a), .125 * math.sin(a), .012, .055, .03, 'trim', .008, rot=Matrix.Rotation(a, 4, 'X')) for a in (i * math.pi / 4 for i in range(8))]
join([lathe(rim, 'metal'), lathe(tyre, 'rubber', 36), *nuts, *holes], 'Wheel')
bpy.ops.object.select_all(action='DESELECT')
ring = bmesh.new()
R, r, N, K = .20, .016, 32, 8
vs = [[ring.verts.new(((R + r * math.cos(b)) * math.cos(a), r * math.sin(b), (R + r * math.cos(b)) * math.sin(a))) for b in (2 * math.pi * j / K for j in range(K))] for a in (2 * math.pi * i / N for i in range(N))]
for i in range(N):
    for j in range(K):
        ring.faces.new((vs[i][j], vs[(i + 1) % N][j], vs[(i + 1) % N][(j + 1) % K], vs[i][(j + 1) % K]))
spokes = [box(math.cos(a) * .10, .012, math.sin(a) * .10, .20, .016, .034, 'trim', .006, rot=Matrix.Rotation(-a, 4, 'Y')) for a in (0, math.pi, -math.pi / 2)]
join([obj(ring, 'w', 'trim', 180), box(0, 0, 0, .13, .035, .11, 'trim', .02, seg=3), *spokes], 'SteeringWheel')

if len(sys.argv) > 2 and sys.argv[-1].endswith('.png'):
    out = sys.argv[-2]
else:
    out = sys.argv[-1]
for o in bpy.data.objects:
    m = o.modifiers.new('n', 'WEIGHTED_NORMAL')
    m.keep_sharp = True
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=True, export_apply=True)
print('DONE', {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects})

if sys.argv[-1].endswith('.png'):
    sc = bpy.context.scene
    w = bpy.data.objects['Wheel']
    for s in (1, -1):
        for y in (FRONT, REAR):
            c = w.copy()
            c.location, c.rotation_euler = (s * .86, y, WHEEL_R), (0, 0, 0 if s > 0 else math.pi)
            sc.collection.objects.link(c)
    w.hide_render = True
    sw = bpy.data.objects['SteeringWheel']
    sw.location, sw.rotation_euler = (-.45, 1.17, 1.22), (math.radians(-28), 0, 0)
    bpy.data.objects['DoorR'].rotation_euler = (0, 0, math.radians(95))
    world = sc.world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (.55, .62, .7, 1)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy, sun.data.angle, sun.rotation_euler = 3, .2, (.8, .3, .5)
    sc.collection.objects.link(sun)
    g = box(0, 0, -.05, 30, 30, .1, 'interior', 0)
    MATS['glass'].node_tree.nodes['Principled BSDF'].inputs['Transmission Weight'].default_value = .9
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.engine, sc.cycles.samples, sc.cycles.use_denoising = 'CYCLES', 12, False
    sc.render.resolution_x, sc.render.resolution_y = 640, 400
    for i, (p, t, l) in enumerate([((-5.2, 5.6, 1.9), (0, .3, 1.1), 45), ((5, -5.6, 2.2), (0, -.3, 1.2), 45), ((-.45, .52, 1.72), (-.2, 3, 1.35), 16), ((-7.5, 0, 1.4), (0, 0, 1.2), 45)]):
        cam.location, cam.data.lens = p, l
        cam.data.clip_start = .02
        cam.rotation_euler = (Vector(t) - Vector(p)).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = sys.argv[-1].replace('.png', f'{i}.png')
        bpy.ops.render.render(write_still=True)
