"""Builds the customers from MakeHuman's CC0 people and wardrobe (see CREDITS.md).

  python tools/build_customers.py <MPFB add-on folder> <unpacked asset packs> <AnimationLibrary_Godot_Standard.glb> <out folder> [name ...]

Needs `pip install bpy pillow`. Each person ends up on the same skeleton as the hazmat worker,
standing in the same rest pose, so the worker's animations play on them unchanged.
"""
import json
import os
import shutil
import sys
import bpy
import bmesh                                                 # only importable after bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from PIL import Image

ADDON, DATA, SRC, OUT = sys.argv[1:5]
ONLY = sys.argv[5:]
EU, AF, AS = (dict(asian=a, caucasian=c, african=f) for a, c, f in ((0, 1, 0), (0, 0, 1), (1, 0, 0)))
# macro: gender (1 = male), age, muscle, weight, height, proportions
PEOPLE = {
    'gary': dict(macro=(1, .66, .45, .86, .46, .35), race=EU, skin='middleage_caucasian_male', eyes='blue', brows='eyebrow006', hair='short02',
                 wear=['male_worksuit01', 'shoes02'], tint={'short02': (.8, .76, .72)}),
    'dolores': dict(macro=(0, .92, .3, .72, .28, .4), race=EU, skin='old_caucasian_female', eyes='lightblue', brows='eyebrow002', hair='bob02',
                    wear=['toigo_fisherman_sweater', 'toigo_harem_pants', 'toigo_ballet_flats', 'spamrakuen_tbm_glasses_frames_01']),
    'finch': dict(macro=(1, .86, .45, .38, .58, .5), race=AF, skin='old_african_male', eyes='brown', brows='eyebrow008', hair=None,
                  wear=['toigo_suit_with_dinner_jacket', 'shoes04']),
    'wes': dict(macro=(1, .56, .35, .3, .58, .5), race=AS, skin='young_asian_male', eyes='brown', brows='eyebrow010', hair='short04',
                wear=['male_casualsuit05', 'shoes05']),
    'dan': dict(macro=(1, .68, .6, .6, .6, .5), race=EU, skin='middleage_caucasian_male', eyes='grey', brows='eyebrow011', hair=None,
                wear=['toigo_male_suit_3', 'shoes04', 'fedora01', 'spamrakuen_sagerfrogs_glasses_04'], tint={'spamrakuen_sagerfrogs_glasses_04': (.05, .06, .07)}),
    'brenda': dict(macro=(0, .66, .5, .55, .55, .6), race=AF, skin='middleage_african_female', eyes='brown', brows='eyebrow004', hair='toigo_blunt_bob',
                   wear=['toigo_female_suit_2', 'toigo_ankle_boots_female'], tint={'toigo_blunt_bob': (.3, .2, .16)}),
}
FACES = {
    'talk': dict(jawOpen=.75, mouthLowerDownLeft=.4, mouthLowerDownRight=.4, mouthFunnel=.2),
    'happy': dict(mouthSmileLeft=.9, mouthSmileRight=.9, cheekSquintLeft=.6, cheekSquintRight=.6, browOuterUpLeft=.3, browOuterUpRight=.3),
    'angry': dict(browDownLeft=1, browDownRight=1, mouthFrownLeft=.8, mouthFrownRight=.8, noseSneerLeft=.6, noseSneerRight=.6, eyeSquintLeft=.4, eyeSquintRight=.4),
    'blink': dict(eyeBlinkLeft=1, eyeBlinkRight=1),
}
SIDE = {'pelvis': 'hips', 'spine_01': 'spine.001', 'spine_02': 'spine.002', 'spine_03': 'spine.003', 'neck_01': 'neck', 'head': 'head'}
for s in 'lr':
    S = s.upper()
    SIDE.update({f'clavicle_{s}': f'shoulder.{S}', f'upperarm_{s}': f'upper_arm.{S}', f'lowerarm_{s}': f'forearm.{S}', f'hand_{s}': f'hand.{S}',
                 f'thigh_{s}': f'thigh.{S}', f'calf_{s}': f'shin.{S}', f'foot_{s}': f'foot.{S}', f'ball_{s}': f'toe.{S}'})
    for f in ('index', 'middle', 'ring', 'pinky', 'thumb'):
        for i in (1, 2, 3):
            SIDE[f'{f}_0{i}_{s}'] = f'{"" if f == "thumb" else "f_"}{f}.0{i}.{S}'
BONES = {k: 'DEF-' + v for k, v in SIDE.items()}

ext = os.path.join(bpy.utils.user_resource('EXTENSIONS', path='user_default', create=True), 'mpfb')
if not os.path.exists(ext):
    shutil.copytree(ADDON, ext)


def activate(o):
    bpy.ops.object.select_all(action='DESELECT')
    o.hide_set(False)
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def coords(o):
    """World positions of every vertex as it is drawn now, without the modifiers that hide vertices."""
    hidden = [m for m in o.modifiers if m.type == 'MASK' and m.show_viewport]
    for m in hidden:
        m.show_viewport = False
    bpy.context.view_layer.update()
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me = e.to_mesh()
    a = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', a)
    a = a.reshape(-1, 3)
    m = np.array(o.matrix_world, np.float32)
    a = a @ m[:3, :3].T + m[:3, 3]
    e.to_mesh_clear()
    for m in hidden:
        m.show_viewport = True
    return a


def image_of(kind, name, field='diffuseTexture'):
    d = f'{DATA}/{kind}/{name}' if name else f'{DATA}/{kind}'
    for f in sorted(os.listdir(d)):
        if f.endswith('.mhmat'):
            for line in open(f'{d}/{f}', encoding='utf-8', errors='replace'):
                w = line.split(None, 1)
                if len(w) == 2 and w[0] == field and os.path.exists(f'{d}/{w[1].strip()}'):
                    return f'{d}/{w[1].strip()}'
    return None


def islands(me, uv):
    """Rectangles of the texture this mesh really uses, with overlapping ones merged, and the rectangle of each face."""
    parent = {}

    def find(a):
        while parent.setdefault(a, a) != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    key = {}
    for p in me.polygons:
        ks = [(me.loops[l].vertex_index, round(uv[l][0], 4), round(uv[l][1], 4)) for l in p.loop_indices]
        for k in ks[1:]:
            parent[find(k)] = find(ks[0])
        key[p.index] = ks[0]
    rects = {}
    for p in me.polygons:
        r = find(key[p.index])
        us = uv[list(p.loop_indices)]
        lo, hi = us.min(0), us.max(0)
        rects[r] = (np.minimum(rects[r][0], lo), np.maximum(rects[r][1], hi)) if r in rects else (lo, hi)
    boxes = [[lo, hi, [r]] for r, (lo, hi) in rects.items()]
    merged = True
    while merged:
        merged = False
        for i in range(len(boxes)):
            for j in range(len(boxes) - 1, i, -1):
                a, b = boxes[i], boxes[j]
                if (a[0] <= b[1] + .004).all() and (b[0] <= a[1] + .004).all():
                    boxes[i] = [np.minimum(a[0], b[0]), np.maximum(a[1], b[1]), a[2] + b[2]]
                    boxes.pop(j)
                    merged = True
            if merged:
                break
    where = {r: i for i, b in enumerate(boxes) for r in b[2]}
    return [(b[0], b[1]) for b in boxes], [where[find(key[p.index])] for p in me.polygons]


def crop(img, lo, hi, w, h):
    W, H = img.size
    x0, x1, y0, y1 = lo[0] * W, hi[0] * W, (1 - hi[1]) * H, (1 - lo[1]) * H
    if x0 < 0 or y0 < 0 or x1 > W or y1 > H:                 # a tiling texture
        a = np.asarray(img)
        n = 2 if max(x1 - x0, y1 - y0) > 1 else 1
        xs, ys = np.arange(int(x0), int(x1) + 1, n) % W, np.arange(int(y0), int(y1) + 1, n) % H
        return Image.fromarray(a[np.ix_(ys, xs)]).resize((w, h), Image.LANCZOS)
    return img.resize((w, h), Image.LANCZOS, box=(x0, y0, max(x1, x0 + 1), max(y1, y0 + 1)))


def build(name, who):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    import addon_utils
    addon_utils.disable('bl_ext.user_default.mpfb', default_set=True)
    bpy.ops.preferences.addon_enable(module='bl_ext.user_default.mpfb')
    from bl_ext.user_default.mpfb.services.humanservice import HumanService
    from bl_ext.user_default.mpfb.services.targetservice import TargetService
    from bl_ext.user_default.mpfb.services.clothesservice import ClothesService
    from bl_ext.user_default.mpfb.entities.clothes.mhclo import Mhclo
    scene = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=SRC)
    src = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    for o in list(bpy.data.objects):
        if o is not src:
            bpy.data.objects.remove(o)
    src.animation_data_clear()
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)

    g, age, muscle, weight, height, prop = who['macro']
    human = HumanService.create_human(scale=.1, macro_detail_dict=dict(gender=g, age=age, muscle=muscle, weight=weight, proportions=prop, height=height,
                                                                       cupsize=.5, firmness=.4, race=who['race']))
    TargetService.bake_targets(human)
    rig = HumanService.add_builtin_rig(human, 'game_engine')
    parts = [(human, 'skins', who['skin'], None)]
    worn = [('eyes', 'low-poly', 'Eyes'), ('teeth', 'teeth_base', 'Teeth'), ('eyebrows', who['brows'], 'Eyebrows'), ('eyelashes', 'eyelashes01', 'Eyelashes')]
    if who['hair']:
        worn.append(('hair', who['hair'], 'Hair'))
    worn += [('clothes', c, 'Clothes') for c in who['wear']]
    for kind, item, typ in worn:
        d = f'{DATA}/{kind}/{item}'
        f = next(f'{d}/{x}' for x in sorted(os.listdir(d)) if x.endswith('.mhclo'))
        o = HumanService.add_mhclo_asset(f, human, asset_type=typ, subdiv_levels=0, material_type='NONE')
        parts.append((o, kind, item, f))

    # Put the person into the worker's rest pose: every bone points the way the worker's does.
    pose = rig.pose.bones
    kids = {b: [c for c in BONES if rig.data.bones[c].parent and rig.data.bones[c].parent.name == b] for b in BONES}

    def src_at(b, end='head_local'):
        return src.matrix_world @ getattr(src.data.bones[BONES[b]], end)

    def mine(b, end='head'):
        return rig.matrix_world @ getattr(pose[b], end)

    def basis(d, side):
        d = d.normalized()
        s = (side - d * side.dot(d)).normalized()
        return Matrix((d, s, d.cross(s))).transposed()
    NEXT = {'pelvis': 'spine_01', 'spine_03': 'neck_01'}
    order = [b.name for b in rig.data.bones if b.name in BONES]
    order.sort(key=lambda b: len(rig.data.bones[b].parent_recursive))
    for b in order:
        bpy.context.view_layer.update()
        if b in ('pelvis', 'spine_01', 'spine_02', 'spine_03', 'head'):
            continue                                                # keep the person's own posture
        c = NEXT.get(b) or (kids[b][0] if len(kids[b]) == 1 else None)
        if b.startswith('hand_'):
            s = b[-1]
            R = basis(src_at(f'middle_01_{s}') - src_at(b), src_at(f'index_01_{s}') - src_at(f'pinky_01_{s}')) @ \
                basis(mine(f'middle_01_{s}') - mine(b), mine(f'index_01_{s}') - mine(f'pinky_01_{s}')).transposed()
        elif b.startswith('foot_'):
            a, d = src_at(c) - src_at(b), mine(c) - mine(b)          # turn feet only; the ankle height stays the person's own
            a.z = d.z = 0
            R = d.rotation_difference(a).to_matrix()
        elif c:
            R = (mine(c) - mine(b)).rotation_difference(src_at(c) - src_at(b)).to_matrix()
        else:
            R = (mine(b, 'tail') - mine(b)).rotation_difference(src_at(b, 'tail_local') - src_at(b)).to_matrix() if b[:3] not in ('bal',) else Matrix.Identity(3)
        h = mine(b).copy()
        W = Matrix.Translation(h) @ R.to_4x4() @ Matrix.Translation(-h)
        pose[b].matrix = rig.matrix_world.inverted() @ W @ rig.matrix_world @ pose[b].matrix
    bpy.context.view_layer.update()

    # Shapes for the face: load each, refit whatever sits on it, and note where every vertex went.
    names = [o.name for o, *_ in parts]
    rest = [coords(o) for o, *_ in parts]
    clo = []
    for o, kind, item, f in parts:
        m = None
        if f and kind != 'clothes':
            m = Mhclo()
            m.load(f)
            m.clothes = o
        clo.append(m)

    def refit():
        for (o, *_), m in zip(parts, clo):
            if m:
                ClothesService.fit_clothes_to_human(o, human, m, set_parent=False)
    shapes = {}
    for face, mix in FACES.items():
        keys = [TargetService.load_target(human, f'{DATA}/fu/targets/faceunits/{k}.target', weight=v, name=k) for k, v in mix.items()]
        keys = [human.data.shape_keys.key_blocks[k] for k in mix]
        refit()
        shapes[face] = [coords(o) - r for (o, *_), r in zip(parts, rest)]
        for k in list(keys):
            human.shape_key_remove(k)
    if human.data.shape_keys:
        human.shape_key_clear()
    refit()
    joints = {b: (mine(b).copy(), mine(b, 'tail').copy()) for b in BONES}

    # Freeze the pose, and drop the skin that clothes hide.
    for (o, *_), co in zip(parts, rest):
        activate(o)
        for m in list(o.modifiers):
            if m.type == 'ARMATURE':
                o.modifiers.remove(m)
        o.parent = None
        o.matrix_world = Matrix()
        o.data.vertices.foreach_set('co', co.ravel())
    for i, (o, *_) in enumerate(parts):
        at = o.data.attributes.new('was', 'INT', 'POINT')
        at.data.foreach_set('value', np.arange(len(o.data.vertices), dtype=np.int32))
        activate(o)
        for m in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=m.name)
        was = np.empty(len(o.data.vertices), np.int32)
        o.data.attributes['was'].data.foreach_get('value', was)
        o.data.attributes.remove(o.data.attributes['was'])
        for f in shapes:
            shapes[f][i] = shapes[f][i][was]

    # Whatever lies just under (or pokes just through) an outer layer goes too, except a rim along its edge.
    layers = [i for i, (o, kind, item, f) in enumerate(parts) if kind == 'skins' or kind == 'clothes' and not any(k in item for k in ('glasses', 'fedora'))]
    layers.sort(key=lambda i: (parts[i][1] != 'skins', not any(k in parts[i][2] for k in ('shoes', 'boots', 'flats')), 'pants' not in parts[i][2]))
    for a, i in enumerate(layers[:-1]):
        o = parts[i][0]
        if parts[i][1] != 'skins' and 'pants' not in parts[i][2] and not any('pants' not in parts[k][2] and 'suit' in parts[k][2] for k in layers[a + 1:]):
            continue
        vs, fs = [], []
        for k in layers[a + 1:]:
            n = len(vs)
            vs += [v.co.copy() for v in parts[k][0].data.vertices]
            fs += [[n + q for q in p.vertices] for p in parts[k][0].data.polygons]
        tree = BVHTree.FromPolygons(vs, fs)
        me = o.data
        reach = .03 if parts[i][1] == 'skins' else .04
        under = [any(tree.ray_cast(v.co + v.normal * s * -.001, v.normal * s, reach)[0] is not None for s in (1, -1)) for v in me.vertices]
        for _ in range(2):
            edge = [False] * len(under)
            for e in me.edges:
                x, y = e.vertices
                if under[x] != under[y]:
                    edge[x] = edge[y] = True
            under = [u and not e for u, e in zip(under, edge)]
        me.attributes.new('was', 'INT', 'POINT').data.foreach_set('value', np.arange(len(me.vertices), dtype=np.int32))
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(under[v.index] for v in f.verts)], context='FACES')
        bm.to_mesh(me)
        bm.free()
        was = np.empty(len(me.vertices), np.int32)
        me.attributes['was'].data.foreach_get('value', was)
        me.attributes.remove(me.attributes['was'])
        for f in shapes:
            shapes[f][i] = shapes[f][i][was]

    # The worker's skeleton, stretched onto this person.
    activate(src)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    bpy.ops.object.mode_set(mode='EDIT')
    for b in src.data.edit_bones:
        b.use_connect = False
    for ue, d in BONES.items():
        b = src.data.edit_bones[d]
        v, r = b.tail - b.head, b.roll
        b.head = joints[ue][0]
        b.tail = joints[ue][0] + v
        b.roll = r
    bpy.ops.object.mode_set(mode='OBJECT')

    # One texture sheet per person. The face gets the most room.
    size, soft = 2048, ('hair', 'eyebrows', 'eyelashes')
    jobs = []
    for i, (o, kind, item, f) in enumerate(parts):
        me = o.data
        uv = np.empty(len(me.loops) * 2, np.float32)
        me.uv_layers[0].data.foreach_get('uv', uv)
        uv = uv.reshape(-1, 2)
        path = f'{DATA}/eyes/materials/{who["eyes"]}_eye.png' if kind == 'eyes' else image_of(kind, item)
        img = Image.open(path).convert('RGBA')
        t = who.get('tint', {}).get(item)
        if t:
            a = np.asarray(img).astype(np.float32)
            a[..., :3] *= t
            img = Image.fromarray(a.clip(0, 255).astype(np.uint8))
        npath = image_of(kind, item, 'normalmapTexture') or image_of(kind, item, 'bumpTexture') if kind == 'clothes' else None
        nrm = Image.open(npath).convert('RGB') if npath and ('norm' in npath.lower()) else None
        boxes, of = islands(me, uv)
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)
        area = np.zeros(len(boxes))
        for p, k in zip(me.polygons, of):
            v = co[list(p.vertices)]
            area[k] += p.area * (5 if kind == 'skins' and v[:, 2].mean() > joints['neck_01'][0].z else 6 if kind in ('eyes',) else 2.2 if kind in soft else 1.6 if kind == 'teeth' else 1)
        for k, (lo, hi) in enumerate(boxes):
            ext = np.maximum(hi - lo, 1e-3) * img.size
            jobs.append(dict(part=i, box=k, lo=lo, hi=hi, img=img, nrm=nrm, aspect=ext[0] / ext[1], full=ext, want=area[k]))
        parts[i] = (o, kind, item, uv, of)
    scale = size * .95 / np.sqrt(sum(j['want'] for j in jobs))
    while True:
        for j in jobs:
            h = scale * np.sqrt(j['want'] / j['aspect'])
            w = h * j['aspect']
            k = min(1, j['full'][0] * 1.2 / w, size / 2 / max(w, h))
            j['w'], j['h'] = max(6, int(w * k)), max(6, int(h * k))
        x = y = row = 0
        ok = True
        for j in sorted(jobs, key=lambda j: -j['h']):
            if x + j['w'] + 8 > size:
                x, y, row = 0, y + row, 0
            j['x'], j['y'] = x + 4, y + 4
            x += j['w'] + 8
            row = max(row, j['h'] + 8)
            ok &= y + row <= size
        if ok:
            break
        scale *= .97
    sheet, normal = Image.new('RGBA', (size, size), (90, 80, 75, 0)), Image.new('RGB', (size, size), (128, 128, 255))
    for j in jobs:
        solid = parts[j['part']][1] not in soft
        c = crop(j['img'], j['lo'], j['hi'], j['w'], j['h'])
        pad = np.pad(np.asarray(c), ((4, 4), (4, 4), (0, 0)), mode='edge').copy()
        if solid:
            keep = pad[..., 3].min() < 40 and 'glasses' in parts[j['part']][2]
            if not keep:
                pad[..., 3] = 255
        sheet.paste(Image.fromarray(pad), (j['x'] - 4, j['y'] - 4))
        if j['nrm']:
            n = np.pad(np.asarray(crop(j['nrm'], j['lo'], j['hi'], j['w'], j['h'])), ((4, 4), (4, 4), (0, 0)), mode='edge')
            normal.paste(Image.fromarray(n), (j['x'] - 4, j['y'] - 4))
    a = np.asarray(sheet).copy()                                    # colour under the clear parts of hair, so edges stay clean
    rgb = Image.fromarray(a[..., :3])
    from PIL import ImageFilter
    al = a[..., 3:4].astype(np.float32) / 255
    pre, w = a[..., :3] * al, al
    for r in (4, 16, 48):
        bp = np.stack([np.asarray(Image.fromarray(pre[..., c].astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)), np.float32) for c in range(3)], -1)
        bw = np.asarray(Image.fromarray((w[..., 0] * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)), np.float32)[..., None] / 255
        m = (w < .02) & (bw > .03)
        fill = np.where(bw > 0, bp / np.maximum(bw, 1e-3), 0).clip(0, 255)
        pre, w = np.where(m, fill, pre), np.where(m, 1, w)
    a[..., :3] = np.where(al > .02, a[..., :3], pre).clip(0, 255).astype(np.uint8)
    os.makedirs(OUT, exist_ok=True)
    Image.fromarray(a).save(f'{OUT}/{name}_color.png')
    normal.resize((1024, 1024), Image.LANCZOS).save(f'{OUT}/{name}_normal.png')

    def material(label, alpha):
        m = bpy.data.materials.new(label)
        m.use_nodes = True
        nt, p = m.node_tree, m.node_tree.nodes['Principled BSDF']
        p.inputs['Roughness'].default_value = .72
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load(f'{OUT}/{name}_color.png', check_existing=True)
        nt.links.new(t.outputs[0], p.inputs['Base Color'])
        if alpha:
            nt.links.new(t.outputs[1], p.inputs['Alpha'])
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(f'{OUT}/{name}_normal.png', check_existing=True)
        n.image.colorspace_settings.name = 'Non-Color'
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(n.outputs[0], nm.inputs['Color'])
        nt.links.new(nm.outputs[0], p.inputs['Normal'])
        return m
    solid, hair = material('body', False), material('hair', True)
    spots = {(j['part'], j['box']): j for j in jobs}
    for i, (o, kind, item, uv, of) in enumerate(parts):
        me = o.data
        new = uv.copy()
        for p, k in zip(me.polygons, of):
            j = spots[(i, k)]
            ls = list(p.loop_indices)
            r = (uv[ls] - j['lo']) / np.maximum(j['hi'] - j['lo'], 1e-6)
            new[ls, 0] = (j['x'] + r[:, 0] * j['w']) / size
            new[ls, 1] = 1 - (j['y'] + (1 - r[:, 1]) * j['h']) / size
        while len(me.uv_layers) > 1:
            me.uv_layers.remove(me.uv_layers[1])
        me.uv_layers[0].name = 'UVMap'
        me.uv_layers['UVMap'].data.foreach_set('uv', new.ravel())
        me.materials.clear()
        me.materials.append(hair if kind in soft or 'glasses' in item else solid)
        for p in me.polygons:
            p.use_smooth = True
            p.material_index = 0
        o.shape_key_add(name='Basis', from_mix=False)
        base = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get('co', base)
        for f in FACES:
            k = o.shape_key_add(name=f, from_mix=False)
            k.value = 0
            d = shapes[f][i] if kind not in ('clothes', 'hair') else 0
            k.data.foreach_set('co', base + np.asarray(d, np.float32).ravel() if kind not in ('clothes', 'hair') else base)
        for v in list(o.vertex_groups):
            if v.name in BONES:
                v.name = BONES[v.name]
            elif v.name != 'DEF-' + v.name:
                o.vertex_groups.remove(v)
    activate(parts[0][0])
    for o, *_ in parts[1:]:
        o.select_set(True)
    bpy.ops.object.join()
    body = bpy.context.view_layer.objects.active
    body.name = body.data.name = name
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(lock_active=False)
    bpy.data.objects.remove(rig)
    body.parent = src
    body.matrix_parent_inverse = src.matrix_world.inverted()
    body.modifiers.new('Armature', 'ARMATURE').object = src
    z = np.array([v.co.z for v in body.data.vertices])
    print('PERSON', name, 'verts', len(z), 'tris', sum(len(p.vertices) - 2 for p in body.data.polygons), 'height', round(float(z.max()), 3), 'lowest', round(float(z.min()), 3),
          'hips', round(joints['pelvis'][0].z, 3), 'eyes', round(joints['head'][0].z, 3), names[-1])
    bpy.ops.export_scene.gltf(filepath=f'{OUT}/{name}.glb', export_format='GLB', export_animations=False, export_morph=True, export_morph_normal=False, export_yup=True)


for n, w in PEOPLE.items():
    if not ONLY or n in ONLY:
        build(n, w)
