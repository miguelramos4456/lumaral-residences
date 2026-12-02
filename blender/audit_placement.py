"""
Lumaral Residences: placement audit of the Blender world (blender/out/lumaral.blend).

  blender -b blender/out/lumaral.blend -P blender/audit_placement.py -- [--map]

For every prop (trees, palms, cypresses, loungers, parasols, cars, the boat...) and every plant near the
development it finds:
  - the surface under it (ray cast straight down: which material of the site, a building, the pool, the sea)
  - how far its base floats above (or sinks below) that surface; for the boat, its draft in the sea
  - overlaps between footprints (oriented boxes on the ground plane) of things that must not overlap
Writes blender/diag/placement.json and prints a summary. --map also renders a top-down workbench map of the
site to blender/diag/placement_map.png.
"""
import bpy, json, math, os, sys
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DIAG = os.path.join(ROOT, 'blender', 'diag'); os.makedirs(DIAG, exist_ok=True)
dg = bpy.context.evaluated_depsgraph_get()

# ---------------------------------------------------------------- surfaces to cast against ----
surfaces = []  # (name, bvh, [material name per polygon])
def add_surface(ob):
    me = ob.evaluated_get(dg).to_mesh()
    M = ob.matrix_world
    verts = [M @ v.co for v in me.vertices]
    polys = [tuple(p.vertices) for p in me.polygons]
    mats = [(ob.material_slots[p.material_index].material.name if ob.material_slots and ob.material_slots[p.material_index].material else '') for p in me.polygons]
    surfaces.append((ob.name, BVHTree.FromPolygons(verts, polys), mats))
    ob.evaluated_get(dg).to_mesh_clear()
for cname in ('development', 'terrain'):
    for ob in bpy.data.collections[cname].objects:
        if ob.type == 'MESH': add_surface(ob)
for name in ('pool-water', 'sea'):
    ob = bpy.data.objects.get(name)
    if ob: add_surface(ob)
# the frozen parts (road surface, lamps, garden shrub clumps...): casts start just above each object's base,
# so only what is under it counts
for ob in bpy.data.collections['parts'].objects:
    mt = ob.material_slots[0].material if ob.type == 'MESH' and ob.material_slots else None
    # plants are not ground (the leafy garden shrubs are 600k-triangle meshes: building their BVHs took 9 GB)
    if ob.type == 'MESH' and not (mt and mt.name.startswith(('foliage2', 'shrub'))) and not ob.name.startswith(('bed-cover', 'garden-shrub')): add_surface(ob)

def under(p, lift=1.2):
    """nearest surface hit straight down from just above p (its base): (object, material, z)"""
    best = None
    o = Vector((p.x, p.y, p.z + lift))
    for name, bvh, mats in surfaces:
        loc, nor, idx, dist = bvh.ray_cast(o, Vector((0, 0, -1)), 400)
        if loc is not None and (best is None or dist < best[3]):
            best = (name, mats[idx] if idx is not None and idx < len(mats) else '', loc.z, dist)
    return best

# ------------------------------------------------------------------------------ the objects ----
def kind_of(ob):
    f = ob.get('file') or ''
    n = ob.name
    if n.startswith('garden-olive'): return 'tree'
    if f in ('palm.glb', 'olive-tree.glb', 'cypress.glb', 'potted-olive-tree.glb'): return 'tree'
    if f.startswith('car-'): return 'car'
    if 'lounger' in f: return 'lounger'
    if 'parasol' in f: return 'parasol'
    if 'yacht' in f or 'boat' in f: return 'boat'
    return 'prop'

def footprint(ob, shrink=1.0):
    """oriented ground rectangle of the object's mesh bounds: centre, half extents, axes (2D)"""
    bb = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    c = sum(bb, Vector()) / 8
    ax = (ob.matrix_world.to_3x3() @ Vector((1, 0, 0))); ax.z = 0
    ay = (ob.matrix_world.to_3x3() @ Vector((0, 1, 0))); ay.z = 0
    ax.normalize(); ay.normalize()
    hx = max(abs((v - c).dot(ax)) for v in bb) * shrink
    hy = max(abs((v - c).dot(ay)) for v in bb) * shrink
    zmin = min(v.z for v in bb); zmax = max(v.z for v in bb)
    return {'c': (c.x, c.y), 'h': (hx, hy), 'ax': (ax.x, ax.y), 'ay': (ay.x, ay.y), 'z': (zmin, zmax)}

def obb_overlap(a, b):
    """separating-axis test of two oriented rectangles on the ground"""
    def proj(r, axis):
        cx, cy = r['c']; ex = r['h'][0]; ey = r['h'][1]
        c = cx * axis[0] + cy * axis[1]
        e = ex * abs(r['ax'][0] * axis[0] + r['ax'][1] * axis[1]) + ey * abs(r['ay'][0] * axis[0] + r['ay'][1] * axis[1])
        return c - e, c + e
    for axis in (a['ax'], a['ay'], b['ax'], b['ay']):
        a0, a1 = proj(a, axis); b0, b1 = proj(b, axis)
        if a1 <= b0 or b1 <= a0: return False
    return True

buildings = [footprint(o) for o in bpy.data.collections['development'].objects if o.name.startswith('bld_')]
PLATEAU_Z = 6.0
items = []
for ob in bpy.data.collections['props'].objects:
    k = kind_of(ob)
    fp = footprint(ob)
    # the show apartment's furniture and terrace (upper floor of building A) is checked by eye, not here
    if fp['z'][0] > PLATEAU_Z + 2.0 and any(obb_overlap(fp, b) for b in buildings): continue
    # trees: the trunk is what stands on the ground, the canopy may spread over paving or lawn edges
    trunk = footprint(ob, 0.12) if k == 'tree' else fp
    base = trunk if k == 'tree' else fp
    hit = under(Vector((base['c'][0], base['c'][1], fp['z'][0])))
    items.append({'name': ob.name, 'file': ob.get('file', ''), 'kind': k, 'fp': fp, 'trunk': trunk,
                  'surface': hit[0] if hit else None, 'material': hit[1] if hit else None,
                  'ground': hit[2] if hit else None, 'gap': (ob.matrix_world.translation.z - hit[2]) if hit else None})

# plants of the vegetation collection near the development (the rest is far hillside)
near = []
for ob in bpy.data.collections['vegetation'].objects:
    # 'far': blender/scenery.py's instancers (and their prototypes), which sit at the origin and hold far hillside
    if ob.type != 'MESH' or ob.get('far') or abs(ob.location.x) > 140 or abs(ob.location.y) > 110: continue
    fp = footprint(ob)
    hit = under(Vector((fp['c'][0], fp['c'][1], fp['z'][0])), 2.0)
    near.append({'name': ob.name, 'kind': 'plant:' + ob.data.name, 'fp': fp, 'trunk': footprint(ob, 0.25),
                 'surface': hit[0] if hit else None, 'material': hit[1] if hit else None,
                 'ground': hit[2] if hit else None, 'gap': (fp['z'][0] - hit[2]) if hit else None})

buildings = [footprint(o) for o in bpy.data.collections['development'].objects if o.name.startswith('bld_')]

# ---------------------------------------------------------------------------------- the rules ----
HARD = {'path', 'deck', 'asphalt', 'stone', 'line', 'pool-water', 'render', 'roof', 'terra', 'dark', 'metal', 'solar', 'glassclear', 'glassrail', 'canvas'}
def mat_base(m): return (m or '').split('__')[0].lower()
issues = []
def flag(it, what, detail=''):
    issues.append({'name': it['name'], 'file': it.get('file', ''), 'kind': it['kind'], 'what': what, 'detail': detail,
                   'at': [round(it['fp']['c'][0], 2), round(it['fp']['c'][1], 2)]})

for it in items + near:
    m = mat_base(it['material']); k = it['kind']
    if k == 'tree' or k.startswith('plant:'):
        if it['surface'] in ('pool-water', 'sea') and k != 'plant:terrace-walls': flag(it, 'plant in water', it['surface'])
        elif m in HARD: flag(it, 'plant on hard surface', it['material'])
        if any(obb_overlap(it['trunk'], b) for b in buildings): flag(it, 'plant inside a building')
    if k == 'car':
        if m not in ('asphalt', 'line') and it['surface'] != 'road-surface': flag(it, 'car not on asphalt', f"{it['surface']}/{it['material']}")
        if any(obb_overlap(it['fp'], b) for b in buildings): flag(it, 'car inside a building')
    if k == 'lounger':
        if it['surface'] == 'pool-water': flag(it, 'lounger in the pool')
        elif m not in ('deck', 'stone', 'path') and not (it['surface'] == 'terrain' and it['fp']['c'][1] < -90): flag(it, 'lounger off the deck', it['material'])
    if k == 'boat':
        sea = bpy.data.objects.get('sea')
        lvl = sea.matrix_world.translation.z if sea else 0.0
        draft = lvl - it['fp']['z'][0]
        if draft < 0.3: flag(it, 'boat not in the water', f'hull bottom {it["fp"]["z"][0]:.2f} m, sea {lvl:.2f} m, draft {draft:.2f} m')
    if it['gap'] is not None and k not in ('boat',) and not k.startswith('plant:'):
        if it['gap'] > 0.12: flag(it, 'floating', f"{it['gap']:.2f} m above {it['material']}")
        if it['gap'] < -0.35 and not (k == 'tree' and m in ('leaf', 'soil')): flag(it, 'sunk', f"{-it['gap']:.2f} m below {it['material']}")  # planted in a hedge or bed

# overlaps between objects that must not intersect
solid = [it for it in items if it['kind'] in ('car', 'lounger', 'tree', 'prop', 'boat')]
for i in range(len(solid)):
    for j in range(i + 1, len(solid)):
        a, b = solid[i], solid[j]
        ka, kb = a['kind'], b['kind']
        fa = a['trunk'] if ka == 'tree' else a['fp']
        fb = b['trunk'] if kb == 'tree' else b['fp']
        if obb_overlap(fa, fb):
            issues.append({'name': a['name'] + ' x ' + b['name'], 'kind': ka + '/' + kb, 'what': 'overlap',
                           'detail': f"{a.get('file','')} / {b.get('file','')}", 'at': [round(fa['c'][0], 2), round(fa['c'][1], 2)]})
# trees too close to each other (trunks within 1.5 m) and plants into props
for it in near:
    for p in items:
        if p['kind'] in ('car', 'lounger', 'boat') and obb_overlap(it['trunk'], p['fp']):
            flag(it, 'plant overlaps ' + p['kind'], p['name'])

from collections import Counter
print('items', len(items), 'near plants', len(near))
print('by kind', Counter(i['kind'] for i in items))
print('surfaces under props', Counter((i['kind'], mat_base(i['material'])) for i in items))
print('ISSUES', len(issues), Counter(i['what'] for i in issues))
for x in issues[:400]: print(' ', x['what'], '|', x['kind'], '|', x['name'], '|', x.get('detail', ''), '|', x['at'])
json.dump({'issues': issues, 'items': [{k: v for k, v in i.items()} for i in items]}, open(os.path.join(DIAG, 'placement.json'), 'w'), indent=1, default=str)

# ------------------------------------------------------------------------------- top-down map ----
if '--map' in argv:
    scene = bpy.context.scene
    cam_d = bpy.data.cameras.new('audit'); cam_d.type = 'ORTHO'; cam_d.ortho_scale = float(dict(zip(argv, argv[1:])).get('--scale', 230))
    cam = bpy.data.objects.new('audit', cam_d); scene.collection.objects.link(cam)
    cx, cy = float(dict(zip(argv, argv[1:])).get('--cx', 0)), float(dict(zip(argv, argv[1:])).get('--cy', 5))
    cam.location = (cx, cy, 300); cam.rotation_euler = (0, 0, 0)
    scene.camera = cam
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'; scene.display.shading.color_type = 'TEXTURE'
    scene.render.resolution_x = scene.render.resolution_y = int(dict(zip(argv, argv[1:])).get('--res', 2400))
    scene.render.resolution_percentage = 100
    scene.render.filepath = os.path.join(DIAG, dict(zip(argv, argv[1:])).get('--name', 'placement_map') + '.png')
    for ob in bpy.data.collections['vegetation'].objects:
        if ob.get('far') or abs(ob.location.x) > 160 or abs(ob.location.y) > 130: ob.hide_render = True
    bpy.ops.render.render(write_still=True)
    print('map ->', scene.render.filepath)
