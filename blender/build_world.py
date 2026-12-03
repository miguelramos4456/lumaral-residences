"""
Lumaral Residences: the complete world, built in Blender (the website shows Cycles renders of it; nothing is
rendered in the browser any more).

  blender -b --factory-startup -P blender/build_world.py

Inputs
  blender/out/development.glb   buildings + site hardscape (blender/build_scene.py)
  blender/data/world.json       frozen placement data: prop slots, viewpoints, units, pins, rooms, road line
  blender/data/parts.glb        frozen geometry: road surface + lamps, show-apartment shell, unit glazing,
                                garden shrub clumps
  blender/models/*.glb          Meshy models at render quality (scripts/render-models.mjs)
  blender/textures/*.webp       material detail maps (see CREDITS.md there)
Output
  blender/out/lumaral.blend     the scene, with every camera the site needs (render with render_views.py)

Built natively here: the coastal terrain (twice the old web resolution), the maquis, hill trees, terraced olive
groves with dry-stone walls, rocks, scrub on the plain, the garden olives (scattered, not in rows), traffic on
the access road, materials, sky, sun, sea, pool water and interior light.
"""
import bpy, bmesh, json, math, os, random
import numpy as np
from mathutils import Matrix, Vector, noise as mnoise
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'blender', 'data')
MODELS = os.path.join(ROOT, 'blender', 'models')
TEX = os.path.join(ROOT, 'blender', 'textures')
OUT = os.path.join(ROOT, 'blender', 'out', 'lumaral.blend')
W = json.load(open(os.path.join(DATA, 'world.json'), encoding='utf8'))
PLATEAU = 6.0

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ------------------------------------------------------------------------------------- helpers --
C = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))  # three.js (Y up) -> Blender (Z up)
def m3(el):
    M = Matrix([[el[0], el[4], el[8], el[12]], [el[1], el[5], el[9], el[13]], [el[2], el[6], el[10], el[14]], [el[3], el[7], el[11], el[15]]])
    return C @ M @ C.inverted()
def v3(a):
    return Vector((a[0], -a[2], a[1]))
def B(x, y, z):  # three.js coordinates -> Blender
    return Vector((x, -z, y))
def rand(i):  # the web scene's hash (same doubles, same positions)
    s = math.sin(i * 91.345 + 47.853) * 43758.5453
    return s - math.floor(s)
def smooth(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a))); return t * t * (3 - 2 * t)
def collection(name):
    c = bpy.data.collections.new(name); scene.collection.children.link(c); return c
def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]
def bbox(ob):
    co = np.empty(len(ob.data.vertices) * 3); ob.data.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    return tuple(co.min(0)), tuple(co.max(0))

# ----------------------------------------------------------------------- terrain (src/scene/env.ts) --
def coast_z(x):
    ax = np.abs(x)
    return 150 + 26 * np.sin(x * 0.0021 + 0.4) + 10 * np.sin(x * 0.0063 + 1.3) + 4 * np.sin(x * 0.017) + nsmooth(430, 1150, ax) * 820
def nsmooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def nnoise(x, z):
    return (0.55 * np.sin(x * 1.13 + np.sin(z * 0.71) * 1.7) * np.cos(z * 0.93 + np.sin(x * 0.57) * 1.3)
            + 0.3 * np.sin(x * 2.31 - z * 1.77 + 1.1) + 0.15 * np.sin(x * 2.9 + np.cos(z * 2.3) * 1.5))
def height_at(x, z):
    """vectorised port of heightAt(x, z) (three.js coordinates, metres)"""
    x = np.asarray(x, dtype=float); z = np.asarray(z, dtype=float)
    d = coast_z(x) - z
    ax = np.abs(x)
    ridged = lambda u, v: 1 - np.abs(nnoise(u, v))
    h = nsmooth(0, 48, d) * PLATEAU
    h = h + nsmooth(150, 650, d) * (62 + 30 * nnoise(x * 0.0019, z * 0.0019) + 9 * nnoise(x * 0.007, z * 0.007))
    mtn = nsmooth(520, 1250, d)
    h = h + mtn * (120 + 55 * nnoise(x * 0.0011 + 3.0, z * 0.0011) + 38 * ridged(x * 0.0035, z * 0.0035) ** 2 + 10 * nnoise(x * 0.012, z * 0.012))
    h = h - nsmooth(200, 900, d) * 22 * (1 - ridged(x * 0.004 + 1.7, z * 0.0012)) ** 3
    head = nsmooth(380, 760, ax)
    h = h + head * nsmooth(0, 90, d) * (48 + 26 * nnoise(x * 0.004, z * 0.004) + 10 * ridged(x * 0.015, z * 0.015))
    away = nsmooth(160, 320, np.hypot(x * 0.8, (z + 10) * 1.1))
    h = h + away * nsmooth(50, 120, d) * 5 * nnoise(x * 0.012, z * 0.012)
    sx = np.maximum(ax - 96, 0); sz = np.maximum(-z - 72, 0)
    mask = 1 - nsmooth(0, 70, np.hypot(sx, sz))
    h = np.where(d > 48, h + (PLATEAU - h) * mask, h)
    return np.where(d < 0, np.maximum(-26, d * 0.16) - 0.4, h)
def hat(x, z):
    return float(height_at(x, z))
def ccoast(x):
    return float(coast_z(np.asarray(x, dtype=float)))

def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return np.array([v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c])

def build_terrain(N=560, S=1800.0):
    a = 0.25
    u = np.linspace(-1, 1, N + 1)
    g = S * (a * u + (1 - a) * u ** 3)
    X, Z = np.meshgrid(g, g)              # rows: z, cols: x (as in env.ts)
    Y = height_at(X, Z)
    d = coast_z(X) - Z
    sand, wet, scrubc, olive, hill, rock, site = (srgb(h) for h in ('#e9d3ae', '#c9b08a', '#9c9a66', '#6b7848', '#566640', '#a08a6c', '#8f9563'))
    lerp = lambda A, Bc, t: A + (Bc - A) * np.asarray(t)[..., None]
    n = 0.5 + 0.5 * nnoise(X * 0.006, Z * 0.006)
    col = lerp(np.broadcast_to(scrubc, X.shape + (3,)), olive, 0.35 + n * 0.6)
    col = lerp(col, hill, nsmooth(300, 1500, d))
    col = lerp(col, rock, nsmooth(140, 260, Y) * 0.5)
    beach = lerp(np.broadcast_to(sand, X.shape + (3,)), wet, np.maximum(0, 1 - d / 6))
    col = np.where((d < 46)[..., None], beach, col)
    col = np.where((d < 2)[..., None], np.broadcast_to(wet, X.shape + (3,)), col)
    in_site = 1 - nsmooth(70, 110, np.maximum(np.abs(X) * 0.9, np.abs(Z + 2) * 1.35))
    col = np.where((d > 46)[..., None], lerp(col, site, in_site), col)
    col = lerp(col, rock, nsmooth(60, 200, Y) * 0.35 * (0.5 + 0.5 * nnoise(X * 0.01, Z * 0.01)))
    sandw = 1 - nsmooth(40, 56, d)

    nv = (N + 1) ** 2
    co = np.stack([X.ravel(), -Z.ravel(), Y.ravel()], 1).astype(np.float32)
    ii, jj = np.meshgrid(np.arange(N), np.arange(N))
    p = (jj * (N + 1) + ii).ravel()
    quads = np.stack([p, p + N + 1, p + N + 2, p + 1], 1).astype(np.int32)
    me = bpy.data.meshes.new('terrain')
    me.vertices.add(nv); me.vertices.foreach_set('co', co.ravel())
    me.loops.add(quads.size); me.loops.foreach_set('vertex_index', quads.ravel())
    me.polygons.add(len(quads)); me.polygons.foreach_set('loop_start', np.arange(0, quads.size, 4, dtype=np.int32))
    me.update(calc_edges=True)
    me.polygons.foreach_set('use_smooth', np.ones(len(quads), dtype=bool))
    ca = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    ca.data.foreach_set('color', np.concatenate([col.reshape(-1, 3), np.ones((nv, 1))], 1).astype(np.float32).ravel())
    sa = me.attributes.new('sand', 'FLOAT', 'POINT')
    sa.data.foreach_set('value', sandw.ravel().astype(np.float32))
    me.validate()
    ob = bpy.data.objects.new('terrain', me)
    return ob

terrain_col = collection('terrain')
terr = build_terrain()
terrain_col.objects.link(terr)
print('terrain', len(terr.data.vertices), 'vertices', flush=True)

# ------------------------------------------------------------------------- development + frozen parts --
dev_col = collection('development')
for o in import_glb(os.path.join(ROOT, 'blender', 'out', 'development.glb')):
    for c in list(o.users_collection): c.objects.unlink(o)
    dev_col.objects.link(o)
parts_col = collection('parts')
for o in import_glb(os.path.join(DATA, 'parts.glb')):
    for c in list(o.users_collection): c.objects.unlink(o)
    parts_col.objects.link(o)
    o['part'] = True

# the gym pavilion (part of the site mesh, build_scene.py) stood turned 9 degrees across the lawn's edge, half
# over the cross path: square it to its lawn and move it 3.5 m north, clear of the path on every side
GYM_OLD, GYM_NEW, GYM_ROT = Vector((36.0, -36.0)), Vector((36.0, -32.5)), 0.16  # Blender x, y; turn back by +0.16
GYM_HALF = (9.2, 6.2)
site_ob = bpy.data.objects.get('site')
if site_ob is not None:
    bm = bmesh.new(); bm.from_mesh(site_ob.data)
    Mw = site_ob.matrix_world; Mi = Mw.inverted()
    cr, sr = math.cos(-GYM_ROT), math.sin(-GYM_ROT)
    def gym_local(p):
        d = Vector((p.x, p.y)) - GYM_OLD
        return Vector((d.x * cr - d.y * sr, d.x * sr + d.y * cr))
    def inside(v):
        p = Mw @ v.co; q = gym_local(p)
        return abs(q.x) < GYM_HALF[0] and abs(q.y) < GYM_HALF[1] and p.z > PLATEAU + 0.06
    # whole pieces only (each box of the pavilion is its own island): faces whose every corner is in the box
    verts = {v for f in bm.faces if all(inside(v) for v in f.verts) for v in f.verts}
    cR, sR = math.cos(GYM_ROT), math.sin(GYM_ROT)
    for v in verts:
        p = Mw @ v.co; d = Vector((p.x, p.y)) - GYM_OLD
        n = Vector((d.x * cR - d.y * sR, d.x * sR + d.y * cR)) + GYM_NEW
        v.co = Mi @ Vector((n.x, n.y, p.z))
    bm.to_mesh(site_ob.data); bm.free()
    print('gym pavilion moved:', len(verts), 'vertices', flush=True)

# ------------------------------------------------------------------------------- model prototypes --
proto_col = collection('protos'); proto_col.hide_render = True; proto_col.hide_viewport = True
protos = {}
def proto(file):
    """the Meshy model joined into one mesh, re-centred on its base; cars turned so their length runs along Y"""
    if file in protos:
        return protos[file]
    path = os.path.join(MODELS, file)
    if not os.path.exists(path):
        protos[file] = None; return None
    objs = [o for o in import_glb(path) if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for c in list(ob.users_collection): c.objects.unlink(ob)
    proto_col.objects.link(ob)
    lo, hi = bbox(ob)
    T = Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]))
    if file.startswith('car-') and (hi[0] - lo[0]) > (hi[1] - lo[1]):
        T = Matrix.Rotation(math.pi / 2, 4, 'Z') @ T  # Meshy cars come out lengthwise along X
    ob.data.transform(T)
    ob.name = 'proto-' + file
    lo, hi = bbox(ob)
    protos[file] = (ob, lo, hi)
    return protos[file]

def fit_scale(file, fit):
    ob, lo, hi = proto(file)
    sx, sy, sz = hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]
    if fit.get('box'):
        bx, by, bz = fit['box']; return min(bx / sx, by / sz, bz / sy)
    if fit.get('length'):
        return fit['length'] / max(sx, sy)
    return fit['height'] / sz

def place(col, file, M, name=None):
    pr = proto(file)
    if pr is None: return None
    o = bpy.data.objects.new(name or file, pr[0].data)
    o.matrix_world = M
    o['file'] = file
    col.objects.link(o)
    return o

# ---------------------------------------------------------------------- props from the frozen slots --
props_col = collection('props')
count = 0
for p in W['props']:
    if p['kind'] == 'garden-olive':
        continue  # re-planted below, scattered over the lawns
    if proto(p['file']) is None:
        continue
    s = fit_scale(p['file'], p['fit'])
    N = Matrix.Rotation(p.get('rotateY', 0), 4, 'Z') @ Matrix.Scale(s, 4)
    for el in p['slots']:
        place(props_col, p['file'], m3(el) @ N); count += 1
print('props', count, flush=True)

# ------------------------------------------------------------- what is on the ground, where --
# Ray casts against the real site (the development glb), the road and the terrain. Placement below uses them so
# trees stand in soil, loungers on the deck, cars on asphalt (the same rules as blender/audit_placement.py).
POOL_RECT = (-12.5, 12.5, -24.5, -15.5)  # the pool-water plane added with the materials (Blender x0, x1, y0, y1)
def _surfaces(obs):
    out = []
    for ob in obs:
        me = ob.data; M = ob.matrix_world
        keys = []
        for p in me.polygons:
            mt = ob.material_slots[p.material_index].material if ob.material_slots else None
            keys.append(mt.name.split('__')[0].split('.')[0] if mt else '')
        out.append((ob.name, BVHTree.FromPolygons([M @ v.co for v in me.vertices], [tuple(p.vertices) for p in me.polygons]), keys))
    return out
GROUND = _surfaces([o for o in dev_col.objects if o.type == 'MESH'] + [terr] +
                   [o for o in parts_col.objects if o.type == 'MESH' and o.name.startswith('road')])
def surface(x, y, z_from=400.0):
    """(material key, height) of the first surface under (x, y) below z_from; 'pool' and 'sea' for water"""
    if POOL_RECT[0] < x < POOL_RECT[1] and POOL_RECT[2] < y < POOL_RECT[3]: return 'pool', PLATEAU + 0.37
    best = None
    for name, bvh, keys in GROUND:
        loc, nor, idx, dist = bvh.ray_cast(Vector((x, y, z_from)), Vector((0, 0, -1)), 2000)
        if loc is not None and (best is None or dist < best[2]):
            k = keys[idx] if idx is not None and idx < len(keys) and keys[idx] else ('road' if name.startswith('road') else 'terrain')
            best = (k, loc.z, dist)
    if best is None: return 'none', 0.0
    if best[0] == 'terrain' and best[1] < 0.05: return 'sea', 0.0
    return best[0], best[1]
ROADS = [g for g in GROUND if g[0].startswith('road')]
def on_road(x, y, pad=1.0):
    """the access road (or its drive into the site) within pad metres"""
    for dx, dy in ((0, 0), (pad, 0), (-pad, 0), (0, pad), (0, -pad)):
        for name, bvh, keys in ROADS:
            if bvh.ray_cast(Vector((x + dx, y + dy, 400.0)), Vector((0, 0, -1)), 2000)[0] is not None: return True
    return False
CLUMPS = []  # garden shrub clumps of the frozen parts (Blender x, y)
for o in parts_col.objects:
    mt = o.material_slots[0].material if o.type == 'MESH' and o.material_slots else None
    if mt is not None and mt.name.startswith('foliage2'):
        bb = [o.matrix_world @ Vector(c) for c in o.bound_box]
        CLUMPS.append((sum(v.x for v in bb) / 8, sum(v.y for v in bb) / 8))
def lawn_ok(x, y, margin=2.0):
    """well inside a lawn: the point and a ring around it are all lawn"""
    pts = [(x, y)] + [(x + margin * math.cos(a * math.pi / 4), y + margin * math.sin(a * math.pi / 4)) for a in range(8)]
    return all(surface(px, py, PLATEAU + 6)[0] == 'lawn' for px, py in pts)
def obb(ob, shrink=1.0):
    """an object's oriented footprint on the ground: centre, half extents, axes (2D), z range"""
    bb = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    c = sum(bb, Vector()) / 8
    ax = ob.matrix_world.to_3x3() @ Vector((1, 0, 0)); ax.z = 0; ax.normalize()
    ay = ob.matrix_world.to_3x3() @ Vector((0, 1, 0)); ay.z = 0; ay.normalize()
    return {'c': (c.x, c.y), 'h': (max(abs((v - c).dot(ax)) for v in bb) * shrink, max(abs((v - c).dot(ay)) for v in bb) * shrink),
            'ax': (ax.x, ax.y), 'ay': (ay.x, ay.y), 'z': (min(v.z for v in bb), max(v.z for v in bb))}
def obb_hit(a, b, pad=0.0):
    def proj(r, axis):
        c = r['c'][0] * axis[0] + r['c'][1] * axis[1]
        e = (r['h'][0] + pad) * abs(r['ax'][0] * axis[0] + r['ax'][1] * axis[1]) + (r['h'][1] + pad) * abs(r['ay'][0] * axis[0] + r['ay'][1] * axis[1])
        return c - e, c + e
    for axis in (a['ax'], a['ay'], b['ax'], b['ay']):
        a0, a1 = proj(a, axis); b0, b1 = proj(b, axis)
        if a1 <= b0 or b1 <= a0: return False
    return True
def point_in(r, x, y, pad=0.0):
    dx, dy = x - r['c'][0], y - r['c'][1]
    return abs(dx * r['ax'][0] + dy * r['ax'][1]) < r['h'][0] + pad and abs(dx * r['ay'][0] + dy * r['ay'][1]) < r['h'][1] + pad
BLD_FP = [obb(o) for o in dev_col.objects if o.name.startswith('bld_')]
# the gym pavilion's footprint (squared and moved above) counts as a building: nothing grows into it
BLD_FP.append({'c': (GYM_NEW.x, GYM_NEW.y), 'h': (GYM_HALF[0] + 0.6, GYM_HALF[1] + 0.6), 'ax': (1.0, 0.0), 'ay': (0.0, 1.0), 'z': (PLATEAU, PLATEAU + 5)})

# ----------------------------------------------------------------- garden olives: scattered, not rows --
# lawns from src/scene/site.ts (x, z, w, d), kept clear of the beach path, the cross path, the gym pavilion
# and the palms; Poisson-disc sampling gives the loose, natural spacing of an old olive garden
LAWNS = [(-50, 34, 62, 22), (50, 34, 62, 22), (-62, 54, 44, 14), (62, 54, 44, 14), (0, 55, 24, 10), (-26, -40, 30, 14), (70, -38, 26, 22), (-72, -40, 22, 22)]
palm_xz = [(s[12], s[14]) for p in W['props'] if p['file'] == 'palm.glb' for s in p['slots']]
def garden_ok(x, z):
    if abs(x) < 4 and z > 22: return False               # path to the beach gate
    if -60 < x < 60 and 42.5 < z < 47.5: return False     # cross path
    if 24 < x < 50 and 26 < z < 46: return False          # gym pavilion
    if not all(math.hypot(x - px, z - pz) > 4.5 for px, pz in palm_xz): return False
    # the lawn rectangles above are approximate: the trunk and the ground under the canopy must be real lawn
    return (lawn_ok(x, -z, 2.2) and not any(point_in(b, x, -z, 3.0) for b in BLD_FP)
            and all(math.hypot(x - cx, -z - cy) > 2.4 for cx, cy in CLUMPS))  # no trunk inside a shrub clump
rng = random.Random(11)
garden = []
for (lx, lz, lw, ld) in LAWNS:
    tries = int(lw * ld / 6)
    for _ in range(tries):
        x = lx + (rng.random() - 0.5) * (lw - 5); z = lz + (rng.random() - 0.5) * (ld - 5)
        if garden_ok(x, z) and all(math.hypot(x - gx, z - gz) > 8.5 for gx, gz, _ in garden):
            garden.append((x, z, 3.4 + rng.random() * 1.8))
s_ol = fit_scale('olive-tree.glb', {'height': 1.0})
for i, (x, z, h) in enumerate(garden):
    place(props_col, 'olive-tree.glb', Matrix.Translation(B(x, PLATEAU + 0.15, z)) @ Matrix.Rotation(rng.random() * 6.283, 4, 'Z') @ Matrix.Scale(s_ol * h, 4), 'garden-olive')
print('garden olives', len(garden), flush=True)

# -------------------------------------------------------------- shrub mesh (maquis, plain scrub) --
# the olive model's canopy squashed into a low, wide bush; its trunk ends up below ground
ol, olo, ohi = proto('olive-tree.glb')
shrub = ol.data.copy(); shrub.name = 'shrub'
cz = olo[2] + (ohi[2] - olo[2]) * 0.45
shrub.transform(Matrix.Diagonal((2.0 / (ohi[0] - olo[0]), 2.0 / (ohi[1] - olo[1]), 1.0 / (ohi[2] - cz), 1)) @ Matrix.Translation((0, 0, -cz)))
for i, sm in enumerate(shrub.materials):
    mm = sm.copy(); mm.name = 'shrub-' + sm.name
    nt = mm.node_tree
    bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf is not None and bsdf.inputs['Base Color'].is_linked:
        src = bsdf.inputs['Base Color'].links[0].from_socket
        info = nt.nodes.new('ShaderNodeObjectInfo'); ramp = nt.nodes.new('ShaderNodeValToRGB')
        ramp.color_ramp.elements[0].color = (0.55, 0.70, 0.42, 1)   # lentisk: deep green
        ramp.color_ramp.elements[1].color = (0.85, 0.82, 0.60, 1)   # broom / rosemary: paler, drier
        nt.links.new(info.outputs['Random'], ramp.inputs['Fac'])
        mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs['Factor'].default_value = 1
        nt.links.new(src, mx.inputs['A']); nt.links.new(ramp.outputs['Color'], mx.inputs['B'])
        nt.links.new(mx.outputs['Result'], bsdf.inputs['Base Color'])
    shrub.materials[i] = mm

def shrub_at(col, x, z, s, k, name='shrub'):
    y = hat(x, z)
    o = bpy.data.objects.new(name, shrub)
    o.matrix_world = Matrix.Translation(B(x, y - 0.15 * s, z)) @ Matrix.Rotation(rand(k) * 6.28, 4, 'Z') @ Matrix.Diagonal((s * 1.3, s * 1.2, s * 0.75, 1))
    col.objects.link(o)

# ------------------------------------------------------------ hillside (src/scene/region.ts) --
NEAR_A, NEAR_Z0 = 1300, -1250
in_site = lambda x, z: abs(x) < 120 and -150 < z < 75
veg = collection('vegetation')
# hill trees (olive model; the web used stone pines here)
s_tree = fit_scale('olive-tree.glb', {'height': 6.5})
ti = 0
for k in range(1700 * 8):
    if ti >= 1700: break
    cl = k // 9
    cx = (rand(cl * 7 + 1) * 2 - 1) * NEAR_A; czz = NEAR_Z0 + rand(cl * 7 + 2) * (-NEAR_Z0 + 120)
    x = cx + (rand(k * 3 + 1) - 0.5) * 70; z = czz + (rand(k * 3 + 2) - 0.5) * 70
    d = ccoast(x) - z
    if d < 60 or in_site(x, z) or (abs(x) < 260 and z > 50): continue
    sc = 0.75 + rand(k * 7) * 0.7
    place(veg, 'olive-tree.glb', Matrix.Translation(B(x, hat(x, z) - 0.4, z)) @ Matrix.Rotation(rand(k * 5) * 6.28, 4, 'Z') @ Matrix.Diagonal((sc, sc, sc * (0.85 + rand(k * 11) * 0.35), 1)) @ Matrix.Scale(s_tree, 4), 'hill-tree')
    ti += 1
# maquis
si = 0
for k in range(8000 * 4):
    if si >= 8000: break
    x = (rand(k * 5 + 11) * 2 - 1) * 1050
    z = ccoast(x) - 52 - rand(k * 5 + 12) ** 1.3 * 1000
    d = ccoast(x) - z; ds = math.hypot(x, z + 5)
    if d < 52 or in_site(x, z) or ds < 130 or (abs(x) < 260 and z > 55): continue
    near = smooth(150, 600, ds)
    s1 = (1.0 + rand(k * 5 + 13) * 2.4) * (0.55 + 0.45 * near)
    shrub_at(veg, x, z, s1, k, 'maquis'); si += 1
# plain scrub near the residences (renders only: the web kept this ground bare) + a few lone olives
rng = random.Random(7)
pi = 0
for k in range(9000):
    if pi >= 1400: break
    x = (rng.random() * 2 - 1) * 420; z = ccoast(x) - 52 - rng.random() * 150
    if (abs(x) < 104 and -78 < z < 72) or (abs(x) < 7 and z > 60) or math.hypot(x, z + 5) > 330: continue
    if rng.random() < 0.025:
        place(veg, 'olive-tree.glb', Matrix.Translation(B(x, hat(x, z), z)) @ Matrix.Rotation(rng.random() * 6.28, 4, 'Z') @ Matrix.Scale(s_ol * (3.2 + rng.random() * 1.6), 4), 'plain-olive')
    else:
        shrub_at(veg, x, z, 0.45 + rng.random() ** 1.6 * 1.1, k + 50000, 'plain-shrub')
    pi += 1
print('hill trees', ti, 'maquis', si, 'plain', pi, flush=True)

# rocks: one displaced boulder mesh, instanced on steep or high ground
bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
for vt in bm.verts:
    n = vt.co.normalized()
    vt.co = n * (1 + 0.28 * mnoise.noise(n * 1.7) + 0.08 * mnoise.noise(n * 5.3))
    vt.co.z = max(vt.co.z, -0.35)
rock_me = bpy.data.meshes.new('rock'); bm.to_mesh(rock_me); bm.free()
for pl in rock_me.polygons: pl.use_smooth = True
slope_at = lambda x, z: math.hypot(hat(x + 6, z) - hat(x - 6, z), hat(x, z + 6) - hat(x, z - 6)) / 12
ri = 0
for k in range(560 * 12):
    if ri >= 560: break
    x = (rand(k * 7 + 301) * 2 - 1) * NEAR_A; z = NEAR_Z0 + rand(k * 7 + 302) * (-NEAR_Z0 + 400)
    if ccoast(x) - z < 70 or in_site(x, z) or math.hypot(x, z) < 200: continue
    sl = slope_at(x, z); y = hat(x, z)
    if sl < 0.36 and y < 120 and rand(k + 5) > 0.06: continue
    s1 = 2 + rand(k * 7 + 303) * (9 if sl > 0.6 else 5)
    o = bpy.data.objects.new('rock', rock_me)
    o.matrix_world = Matrix.Translation(B(x, y - s1 * 0.25, z)) @ Matrix.Rotation(rand(k + 1) * 6.28, 4, 'Z') @ Matrix.Rotation(rand(k) * 0.5, 4, 'X') @ Matrix.Diagonal((s1 * (0.8 + rand(k + 3) * 0.6), s1, s1 * (0.5 + rand(k + 4) * 0.5), 1))
    veg.objects.link(o); ri += 1

# terraced olive groves: dry-stone walls along contour lines + rows of olives on each terrace
def find_z(x, h):
    lo, hi = -700.0, -90.0
    if hat(x, lo) < h or hat(x, hi) > h: return None
    for _ in range(22):
        mid = (lo + hi) / 2
        if hat(x, mid) > h: lo = mid
        else: hi = mid
    return (lo + hi) / 2
bm = bmesh.new()
grove = []
for h in (14, 21, 28, 35, 42, 49, 56):
    prev = None
    for xi in range(int(1040 / 4.5) + 1):
        x = -520 + xi * 4.5
        zc = find_z(x, h)
        if zc is None or (abs(x) < 120 and zc > -80): prev = None; continue
        cur = (x, h, zc)
        if prev and math.dist(cur, prev) < 12 and rand(math.floor(x) * 3 + h) > 0.08:
            mx_, mz_ = (prev[0] + x) / 2, (prev[2] + zc) / 2
            ln = math.dist(cur, prev); ang = math.atan2(x - prev[0], zc - prev[2])
            M = Matrix.Translation(B(mx_, h - 0.2, mz_)) @ Matrix.Rotation(ang + math.pi / 2, 4, 'Z') @ Matrix.Diagonal((ln + 0.3, 0.8, 1.1, 1))
            bmesh.ops.create_cube(bm, size=1.0, matrix=M)
            if rand(math.floor(x * 7) + h) > 0.35: grove.append((x + (rand(x + h) - 0.5) * 2, zc - 3.2))
        prev = cur
walls_me = bpy.data.meshes.new('terrace-walls'); bm.to_mesh(walls_me); bm.free()
walls = bpy.data.objects.new('terrace-walls', walls_me); veg.objects.link(walls)
s_gr = fit_scale('olive-tree.glb', {'height': 4.2})
for i, (x, z) in enumerate(grove):
    sc = 0.8 + ((i * 37) % 10) / 25
    place(veg, 'olive-tree.glb', Matrix.Translation(B(x, hat(x, z) - 0.1, z)) @ Matrix.Rotation(i * 2.1, 4, 'Z') @ Matrix.Scale(sc * s_gr, 4), 'grove-olive')
print('rocks', ri, 'grove olives', len(grove), flush=True)

# ------------------------------------------------------------------------------- traffic on the road --
# cars along the frozen centre line, lengthwise along the road, each in its right-hand lane
road = [v3(p) for p in W['road']]
seg = [0.0]
for a_, b_ in zip(road, road[1:]): seg.append(seg[-1] + (b_ - a_).length)
def road_at(u):
    t_ = u * seg[-1]
    i = max(0, min(len(seg) - 2, next((k for k in range(len(seg) - 1) if seg[k + 1] >= t_), len(seg) - 2)))
    f = (t_ - seg[i]) / max(1e-6, seg[i + 1] - seg[i])
    return road[i].lerp(road[i + 1], f), (road[i + 1] - road[i]).normalized()
cars = ['car-sedan.glb', 'car-suv.glb', 'car-hatchback.glb']
for i, (u, dirn) in enumerate(((0.12, 1), (0.58, 1), (0.35, -1), (0.83, -1), (0.27, 1), (0.7, -1))):
    pos, tan = road_at(u)
    fwd = tan * dirn
    right = Vector((fwd.y, -fwd.x, 0)).normalized()
    file = cars[i % 3]
    s = fit_scale(file, {'length': 4.5})
    yaw = math.atan2(fwd.y, fwd.x) - math.pi / 2  # model length runs along +Y
    place(props_col, file, Matrix.Translation(pos + right * 1.8 + Vector((0, 0, 0.02))) @ Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Scale(s, 4), 'road-car')

# ============================================================================ placement realism pass ==
# The frozen slots came from a stylised web scene: palms stood in the paving, cypresses in the paths, one palm
# inside each side building, loungers end to end along the pool, boats hovering, cars on a lawn. Fix it against
# the real site surface. blender/audit_placement.py re-checks the saved scene with the same rules.
log = {'tree removed': 0, 'tree moved to lawn': 0, 'tree in bed': 0, 'tree grounded': 0, 'clump in bed': 0,
       'clump removed': 0, 'beds': 0, 'loungers': 0, 'parasols': 0, 'car bays paved': 0, 'road cars': 0, 'boats': 0}
def alive(o):
    try: o.name; return True
    except ReferenceError: return False
def drop(o):
    bpy.data.objects.remove(o, do_unlink=True)
def set_z(o, z):
    M = o.matrix_world.copy(); M.translation.z = z; o.matrix_world = M
def set_xy(o, x, y):
    M = o.matrix_world.copy(); M.translation.x = x; M.translation.y = y; o.matrix_world = M
HARD_STOP = ('road', 'asphalt', 'stone', 'line', 'pool', 'sea')  # walkways, thresholds, water: nothing grows here
TREE_R = {'palm.glb': 1.2, 'cypress.glb': 0.75, 'olive-tree.glb': 1.3}
def is_tree(o): return o.get('file', '') in ('palm.glb', 'cypress.glb') or o.name.startswith('garden-olive')

# ---- trees: out of buildings and walkways; onto the lawn from the pool deck; a planting bed on a path
trees = [o for o in props_col.objects if is_tree(o) and o.matrix_world.translation.z < PLATEAU + 2]
bed_pts = []  # [x, y, radius, object, ground z, 'tree'|'clump']
kept = []
for o in trees:
    p = o.matrix_world.translation.copy(); r = TREE_R.get(o.get('file', ''), 1.0)
    if any(point_in(b, p.x, p.y, 0.8) for b in BLD_FP):
        drop(o); log['tree removed'] += 1; continue
    key, gz = surface(p.x, p.y, p.z + 1.2)
    if key in HARD_STOP or on_road(p.x, p.y, 1.0):
        drop(o); log['tree removed'] += 1; continue
    if key == 'deck':
        best = None
        for rad in [x * 0.5 for x in range(2, 15)]:
            for a in range(16):
                qx, qy = p.x + rad * math.cos(a * math.pi / 8), p.y + rad * math.sin(a * math.pi / 8)
                if lawn_ok(qx, qy, 1.6) and all(math.hypot(qx - k.matrix_world.translation.x, qy - k.matrix_world.translation.y) > 3.5 for k in kept):
                    best = (qx, qy); break
            if best: break
        if best:
            set_xy(o, *best); set_z(o, surface(*best, PLATEAU + 6)[1] - 0.05)
            log['tree moved to lawn'] += 1; kept.append(o); continue
    if key in ('lawn', 'terrain'):
        set_z(o, gz - 0.05); log['tree grounded'] += 1; kept.append(o); continue
    if key == 'leaf':  # already in a hedge bed
        kept.append(o); continue
    bed_pts.append([p.x, p.y, r, o, gz, 'tree']); kept.append(o)
# trunks too close together: keep the first
for i, a in enumerate(kept):
    if not alive(a): continue
    pa = a.matrix_world.translation
    for b in kept[i + 1:]:
        if not alive(b): continue
        pb = b.matrix_world.translation
        if math.hypot(pa.x - pb.x, pa.y - pb.y) < 0.6 * (TREE_R.get(a.get('file', ''), 1) + TREE_R.get(b.get('file', ''), 1)):
            bed_pts = [q for q in bed_pts if q[3] is not b]; drop(b); log['tree removed'] += 1

# ---- garden shrub clumps (frozen parts) on paving join the beds; on a threshold or a drive they go
for o in list(parts_col.objects):
    mt = o.material_slots[0].material if o.type == 'MESH' and o.material_slots else None
    if mt is None or not mt.name.startswith('foliage2'): continue
    f = obb(o)
    key, gz = surface(f['c'][0], f['c'][1], f['z'][0] + 1.0)
    if key in HARD_STOP or on_road(f['c'][0], f['c'][1], 0.6): drop(o); log['clump removed'] += 1; continue
    if key in ('path', 'deck', 'roof', 'render', 'terra'):
        bed_pts.append([f['c'][0], f['c'][1], max(f['h']) + 0.25, o, gz, 'clump'])

# ---- planting beds: plants in a line share one bed (a row of palms and shrubs is a planted border), a lone
# tree gets a square pit; never across a threshold or a drive
n = len(bed_pts); parent = list(range(n))
def find(i):
    while parent[i] != i: parent[i] = parent[parent[i]]; i = parent[i]
    return i
for i in range(n):
    for j in range(i + 1, n):
        a, b = bed_pts[i], bed_pts[j]
        dx, dy = abs(a[0] - b[0]), abs(a[1] - b[1])
        if not ((dy < 1.2 and dx < 4.2) or (dx < 1.2 and dy < 4.2)): continue
        if any(surface(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, PLATEAU + 1.5)[0] in HARD_STOP for t in (0.25, 0.5, 0.75)): continue
        parent[find(i)] = find(j)
clusters = {}
for i in range(n): clusters.setdefault(find(i), []).append(bed_pts[i])
def rect_of(pts):
    if len(pts) == 1:
        cx, cy, r = pts[0][0], pts[0][1], pts[0][2] + 0.2
        return [cx - r, cy - r, cx + r, cy + r]
    return [min(q[0] - q[2] for q in pts), min(q[1] - q[2] for q in pts), max(q[0] + q[2] for q in pts), max(q[1] + q[2] for q in pts)]
def crosses_walk(r, keep=()):
    """a bed over this rectangle would cover a threshold, a drive or the road (ground already under the beds in
    keep does not count)"""
    long_x = r[2] - r[0] >= r[3] - r[1]
    a0, a1 = (r[0], r[2]) if long_x else (r[1], r[3]); c = (r[1] + r[3]) / 2 if long_x else (r[0] + r[2]) / 2
    k = max(2, int((a1 - a0) / 0.75))
    for i in range(k + 1):
        t = a0 + (a1 - a0) * i / k
        x, y = (t, c) if long_x else (c, t)
        if any(q[0] <= x <= q[2] and q[1] <= y <= q[3] for q in keep): continue
        if surface(x, y, PLATEAU + 1.5)[0] in HARD_STOP or on_road(x, y, 0.3): return True
    return False
# a tree standing at the edge of a bed (on the lawn or the path beside it) is planted in it, so no curb runs
# through a trunk
groups = list(clusters.values())
in_bed = {id(q[3]) for q in bed_pts}
for o in kept:
    if not alive(o) or id(o) in in_bed: continue
    p = o.matrix_world.translation; r = TREE_R.get(o.get('file', ''), 1.0)
    for g in groups:
        x0, y0, x1, y1 = rect_of(g)
        if x0 - r < p.x < x1 + r and y0 - r < p.y < y1 + r:
            g.append([p.x, p.y, r, o, surface(p.x, p.y, p.z + 1.2)[1], 'tree']); in_bed.add(id(o)); break
# beds that touch or overlap become one (a palm pit beside a shrub strip is part of the border)
changed = True
while changed:
    changed = False
    for i in range(len(groups)):
        for j in range(i + 1, len(groups)):
            a, b = rect_of(groups[i]), rect_of(groups[j])
            if a[0] - 0.6 < b[2] and b[0] - 0.6 < a[2] and a[1] - 0.6 < b[3] and b[1] - 0.6 < a[3]:
                if not crosses_walk([min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])], (a, b)):
                    groups[i] = groups[i] + groups[j]; del groups[j]; changed = True; break
        if changed: break
clusters = {i: g for i, g in enumerate(groups)}
bm = bmesh.new()
mat_soil = bpy.data.materials.new('soil__beds'); mat_curb = bpy.data.materials.new('stone__beds')
def box(x0, y0, z0, x1, y1, z1, mi):
    r = bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)) @ Matrix.Diagonal((x1 - x0, y1 - y0, z1 - z0, 1)))
    for fc in {f for v in r['verts'] for f in v.link_faces}: fc.material_index = mi
green = next((o for o in parts_col.objects if o.type == 'MESH' and o.material_slots and o.material_slots[0].material and o.material_slots[0].material.name == 'foliage2-green'), None)
cover_rng = random.Random(23)
for pts in clusters.values():
    x0, y0, x1, y1 = rect_of(pts)  # one point: a square tree pit
    gz = max(q[4] for q in pts); top = gz + 0.10; cw = 0.14
    box(x0 + cw, y0 + cw, gz - 0.3, x1 - cw, y1 - cw, top, 0)
    for bx in ((x0, y0, x1, y0 + cw), (x0, y1 - cw, x1, y1), (x0, y0 + cw, x0 + cw, y1 - cw), (x1 - cw, y0 + cw, x1, y1 - cw)):
        box(bx[0], bx[1], gz - 0.3, bx[2], bx[3], gz + 0.16, 1)
    for q in pts:
        o = q[3]
        if q[5] == 'tree': set_z(o, top - 0.05); log['tree in bed'] += 1
        else:
            f = obb(o); M = o.matrix_world.copy(); M.translation.z += top - f['z'][0] - 0.03; o.matrix_world = M; log['clump in bed'] += 1
    # ground cover around a lone tree, so a pit reads as planted, not bare
    if len(pts) == 1 and green is not None:
        for k in range(3):
            a = k * 2.1 + cover_rng.random(); rr = pts[0][2] * 0.55
            c = bpy.data.objects.new('bed-cover', green.data); parts_col.objects.link(c)
            gf = obb(green); sc = 0.55 + cover_rng.random() * 0.25
            # the clump's world geometry, re-centred on its base, turned, scaled and set down in the pit
            c.matrix_world = (Matrix.Translation((pts[0][0] + rr * math.cos(a), pts[0][1] + rr * math.sin(a), top - 0.03)) @ Matrix.Rotation(a, 4, 'Z')
                              @ Matrix.Scale(sc, 4) @ Matrix.Translation((-gf['c'][0], -gf['c'][1], -gf['z'][0])) @ green.matrix_world)
    log['beds'] += 1
beds_me = bpy.data.meshes.new('planting-beds'); bm.to_mesh(beds_me); bm.free()
beds_me.materials.append(mat_soil); beds_me.materials.append(mat_curb)
beds_ob = bpy.data.objects.new('planting-beds', beds_me); dev_col.objects.link(beds_ob)

# ---- garden shrubs: the frozen card clumps (96 triangles, flat leaves) become leafy bushes: the olive-leaf shrub
# at the clump's size, tinted per species (the ramp multiplies the leaf texture, varied per bush)
TYPE_TINT = {'green': ((0.60, 0.80, 0.46), (0.76, 0.92, 0.58)), 'lavender': ((0.66, 0.66, 0.90), (0.78, 0.74, 0.98)),
             'rosemary': ((0.70, 0.80, 0.64), (0.84, 0.88, 0.76)), 'bougain': ((0.92, 0.52, 0.70), (0.70, 0.84, 0.52))}
TYPE_H = {'green': 0.95, 'lavender': 0.6, 'rosemary': 0.75, 'bougain': 1.35}
type_mesh = {}
def shrub_mesh(t):
    if t in type_mesh: return type_mesh[t]
    me = shrub.copy(); me.name = 'shrub-' + t
    me['orig_mats'] = [m.name.replace('shrub-', '', 1) for m in shrub.materials if m]
    for i, sm in enumerate(me.materials):
        mm = sm.copy(); mm.name = f'shrub-{t}-{i}'
        ramp = next((n for n in mm.node_tree.nodes if n.type == 'VALTORGB'), None)
        if ramp is not None:
            ramp.color_ramp.elements[0].color = (*TYPE_TINT[t][0], 1); ramp.color_ramp.elements[1].color = (*TYPE_TINT[t][1], 1)
        me.materials[i] = mm
    type_mesh[t] = me
    return me
bush_rng = random.Random(41); log['garden shrubs'] = 0
for o in list(parts_col.objects):
    mt = o.material_slots[0].material if o.type == 'MESH' and o.material_slots else None
    if mt is None or not (mt.name.startswith('foliage2') or o.name.startswith('bed-cover')): continue
    t = mt.name.split('-', 1)[1] if mt.name.startswith('foliage2-') else 'green'
    t = t if t in TYPE_TINT else 'green'
    f = obb(o); r = max(0.35, max(f['h']) * 1.05); h = TYPE_H[t] * (0.8 + bush_rng.random() * 0.4)
    b_ = bpy.data.objects.new('garden-shrub', shrub_mesh(t)); parts_col.objects.link(b_)
    b_.matrix_world = Matrix.Translation((f['c'][0], f['c'][1], f['z'][0] - 0.04)) @ Matrix.Rotation(bush_rng.random() * 6.283, 4, 'Z') @ Matrix.Diagonal((r, r * (0.85 + bush_rng.random() * 0.3), h, 1))
    drop(o); log['garden shrubs'] += 1

# ---- loungers: side by side, length across the row, backrest to the north so they face the sea and the sun;
# in pairs with the parasol between them; pool rows on the deck, beach groups on the sand
pr_l = proto('sun-lounger.glb')
if pr_l:
    lob, llo, lhi = pr_l
    long_x = (lhi[0] - llo[0]) > (lhi[1] - llo[1]); ai = 0 if long_x else 1
    zp = max((v.co.z for v in lob.data.vertices if v.co[ai] > 0), default=0); zn = max((v.co.z for v in lob.data.vertices if v.co[ai] < 0), default=0)
    back = (1 if zp >= zn else -1)
    back_ang = math.atan2(back if not long_x else 0, back if long_x else 0)
    THETA = math.pi / 2 - back_ang  # proto backrest direction -> world +Y (north)
    LL, LW = (lhi[ai] - llo[ai]), (lhi[1 - ai] - llo[1 - ai])
    loungers = [o for o in props_col.objects if o.get('file') == 'sun-lounger.glb']
    parasols = [o for o in props_col.objects if o.get('file') == 'parasol.glb']
    def scale_of(o): return o.matrix_world.to_3x3().col[0].length
    def put(o, x, y, z):
        o.matrix_world = Matrix.Translation((x, y, z)) @ Matrix.Rotation(THETA, 4, 'Z') @ Matrix.Scale(scale_of(o), 4)
    def fits(x, y, ll_, wl_, want, zf):
        return all(surface(x + sx * wl_ / 2, y + sy * ll_ / 2, zf)[0] in want for sx in (-1, 1) for sy in (-1, 1)) and surface(x, y, zf)[0] in want
    def clone(o, name):
        c = bpy.data.objects.new(name, o.data); c['file'] = o.get('file'); props_col.objects.link(c); c.matrix_world = o.matrix_world.copy(); return c
    # sort them before anything moves: the terrace (show apartment), the pool deck, the beach
    pool_l = [o for o in loungers if o.matrix_world.translation.z < PLATEAU + 2 and surface(o.matrix_world.translation.x, o.matrix_world.translation.y, PLATEAU + 1.5)[0] == 'deck']
    pool_p = [o for o in parasols if surface(o.matrix_world.translation.x, o.matrix_world.translation.y, PLATEAU + 1.5)[0] == 'deck']
    beach_l = [o for o in loungers if o.matrix_world.translation.z < PLATEAU + 2 and o.matrix_world.translation.y < -90]
    beach_p = [o for o in parasols if o.matrix_world.translation.y < -90]
    for o in loungers:
        if o.matrix_world.translation.z > PLATEAU + 2:
            p = o.matrix_world.translation.copy(); put(o, p.x, p.y, p.z); log['loungers'] += 1
    rows = {}
    for o in pool_l: rows.setdefault(round(o.matrix_world.translation.y / 3), []).append(o)
    for key_, row in rows.items():
        s = scale_of(row[0]); ll, wl = LL * s, LW * s
        ry = sum(o.matrix_world.translation.y for o in row) / len(row)
        xs = [o.matrix_world.translation.x for o in row]; cx = (min(xs) + max(xs)) / 2
        rp = [o for o in pool_p if abs(o.matrix_world.translation.y - ry) < 3.0]
        pairs = math.ceil(len(row) / 2); pitch = 2 * wl + 0.75 + 1.3
        away = 1 if ry > -20 else -1  # away from the pool centre line
        best = None
        for dy in (0, 0.5, 1.0, 1.5, -0.5):
            yy = ry + away * dy
            ok = [k for k in range(pairs) if all(fits(cx + (k - (pairs - 1) / 2) * pitch + sx * (wl / 2 + 0.375), yy, ll + 0.1, wl, ('deck',), PLATEAU + 1.5) for sx in (-1, 1))]
            if best is None or len(ok) > len(best[1]): best = (yy, ok)
        yy, ok = best
        need_l, need_p = 2 * len(ok), len(ok)
        while len(row) < need_l: row.append(clone(row[0], 'sun-lounger.glb'))
        while len(rp) < need_p and rp: rp.append(clone(rp[0], 'parasol.glb'))
        for extra in row[need_l:]: drop(extra)
        for extra in rp[need_p:]: drop(extra)
        for i_, k in enumerate(ok):
            pc = cx + (k - (pairs - 1) / 2) * pitch
            for j_, sx in enumerate((-1, 1)):
                put(row[2 * i_ + j_], pc + sx * (wl / 2 + 0.375), yy, surface(pc, yy, PLATEAU + 1.5)[1]); log['loungers'] += 1
            if i_ < len(rp):
                pz = surface(pc, yy + ll * 0.22, PLATEAU + 1.5)[1]
                set_xy(rp[i_], pc, yy + ll * 0.22); set_z(rp[i_], pz); log['parasols'] += 1
    # beach: pairs on the sand
    used = set(); groups = []
    for o in beach_l:
        if o.name in used: continue
        p = o.matrix_world.translation
        mate = min((q for q in beach_l if q.name not in used and q is not o), key=lambda q: (q.matrix_world.translation - p).length, default=None)
        g = [o]; used.add(o.name)
        if mate is not None and (mate.matrix_world.translation - p).length < 3.2: g.append(mate); used.add(mate.name)
        groups.append(g)
    taken = set()
    for g in groups:
        s = scale_of(g[0]); ll, wl = LL * s, LW * s
        cx = sum(o.matrix_world.translation.x for o in g) / len(g); cy = sum(o.matrix_world.translation.y for o in g) / len(g)
        for _ in range(6):
            if all(surface(cx + sx, cy + sy, 60)[0] != 'sea' for sx in (-1.5, 1.5) for sy in (-ll / 2 - 0.3, ll / 2)): break
            cy += 2.0
        offs = (0,) if len(g) == 1 else (-(wl / 2 + 0.35), wl / 2 + 0.35)
        for o, ox in zip(g, offs):
            zc = min(surface(cx + ox + sx * wl / 2, cy + sy * ll / 2, 60)[1] for sx in (-1, 1) for sy in (-1, 1))
            put(o, cx + ox, cy, zc - 0.02); log['loungers'] += 1
        pa = min((q for q in beach_p if q.name not in taken), key=lambda q: math.hypot(q.matrix_world.translation.x - cx, q.matrix_world.translation.y - cy), default=None)
        if pa is not None and math.hypot(pa.matrix_world.translation.x - cx, pa.matrix_world.translation.y - cy) < 5:
            taken.add(pa.name); set_xy(pa, cx, cy + ll * 0.22); set_z(pa, surface(cx, cy + ll * 0.22, 60)[1] - 0.15); log['parasols'] += 1

# ---- parked cars: a bay on the lawn gets asphalt under it (the canopy already covers it)
bad = []
for o in props_col.objects:
    f = o.get('file', '')
    if not f.startswith('car-') or o.name.startswith('road-car'): continue
    p = o.matrix_world.translation
    key, gz = surface(p.x, p.y, p.z + 1.0)
    if key not in ('asphalt', 'line'): bad.append((o, gz))
if bad:
    corners = []
    for o, gz in bad:
        f = obb(o)
        for sx in (-1, 1):
            for sy in (-1, 1):
                corners.append((f['c'][0] + sx * (f['h'][0] + 0.5) * f['ax'][0] + sy * (f['h'][1] + 0.8) * f['ay'][0],
                                f['c'][1] + sx * (f['h'][0] + 0.5) * f['ax'][1] + sy * (f['h'][1] + 0.8) * f['ay'][1]))
    top = max(gz for _, gz in bad) + 0.02
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation(((min(c[0] for c in corners) + max(c[0] for c in corners)) / 2, (min(c[1] for c in corners) + max(c[1] for c in corners)) / 2, top - 0.15)) @ Matrix.Diagonal((max(c[0] for c in corners) - min(c[0] for c in corners), max(c[1] for c in corners) - min(c[1] for c in corners), 0.3, 1)))
    pme = bpy.data.meshes.new('bay-paving'); bm.to_mesh(pme); bm.free()
    pme.materials.append(bpy.data.materials.new('asphalt__bays'))
    dev_col.objects.link(bpy.data.objects.new('bay-paving', pme))
    for o, gz in bad: set_z(o, top); log['car bays paved'] += 1

# ---- traffic: wheels on the road surface, pitched and rolled with it
for o in [o for o in props_col.objects if o.name.startswith('road-car')]:
    pr = proto(o.get('file')); lo, hi = pr[1], pr[2]
    s = o.matrix_world.to_3x3().col[0].length
    p = o.matrix_world.translation.copy()
    fwd = (o.matrix_world.to_3x3() @ Vector((0, 1, 0))); fwd.z = 0; fwd.normalize()
    rgt = Vector((fwd.y, -fwd.x, 0))
    hl, hw = (hi[1] - lo[1]) * s * 0.38, (hi[0] - lo[0]) * s * 0.40
    def rz(q):
        best = None
        for name, bvh, keys in GROUND:
            if not (name.startswith('road') or name == 'terrain'): continue
            loc, nor, idx, dist = bvh.ray_cast(Vector((q.x, q.y, q.z + 4)), Vector((0, 0, -1)), 50)
            if loc is not None and (best is None or (name.startswith('road') and not best[1])): best = (loc.z, name.startswith('road'))
        return best[0] if best else q.z
    zf, zb, zr, zl = rz(p + fwd * hl), rz(p - fwd * hl), rz(p + rgt * hw), rz(p - rgt * hw)
    pitch = math.atan2(zf - zb, 2 * hl); roll = -math.atan2(zr - zl, 2 * hw)
    yaw = math.atan2(fwd.y, fwd.x) - math.pi / 2
    o.matrix_world = Matrix.Translation((p.x, p.y, (zf + zb + zr + zl) / 4)) @ Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Rotation(pitch, 4, 'X') @ Matrix.Rotation(roll, 4, 'Y') @ Matrix.Scale(s, 4)
    log['road cars'] += 1

# ---- boats: afloat, with a draft
for o in [o for o in props_col.objects if o.get('file') == 'yacht.glb']:
    d = obb(o)['z'][0] + 0.75
    M = o.matrix_world.copy(); M.translation.z -= d; o.matrix_world = M; log['boats'] += 1

# ---- last sweep: nothing grows through a car, a lounger or a parasol pole
blockers = [obb(o) for o in props_col.objects if o.get('file', '').startswith(('car-', 'sun-lounger', 'parasol'))]
for o in [o for o in props_col.objects if is_tree(o)]:
    p = o.matrix_world.translation
    if any(point_in(b, p.x, p.y, 0.6) for b in blockers):
        if o.name.startswith('garden-olive') or o.get('file') != 'palm.glb': drop(o); log['tree removed'] += 1
for o in [o for o in dev_col.objects if o.name.startswith('Plane')] + [o for o in terrain_col.objects if o.name.startswith('Plane')]:
    print('plane', o.name, tuple(round(v, 1) for v in o.dimensions), tuple(round(v, 2) for v in o.matrix_world.translation), [s.material.name for s in o.material_slots if s.material])
print('realism pass', log, flush=True)

# ===================================================================================== materials ==
_img = {}
def image(name):
    if name not in _img:
        p = os.path.join(TEX, name)
        _img[name] = bpy.data.images.load(p, check_existing=True) if os.path.exists(p) else None
        if _img[name] is not None and '_nor_' in name: _img[name].colorspace_settings.name = 'Non-Color'
    return _img[name]
def principled(m):
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes): nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs[0], out.inputs[0])
    return nt, bsdf
def setin(bsdf, name, val):
    if name in bsdf.inputs: bsdf.inputs[name].default_value = val
def boxtex(nt, file, size, blend=0.25, coord='Object'):
    im = image(file)
    if im is None: return None
    tc = nt.nodes.new('ShaderNodeTexCoord'); mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (1 / size, 1 / size, 1 / size)
    nt.links.new(tc.outputs[coord], mp.inputs['Vector'])
    tx = nt.nodes.new('ShaderNodeTexImage'); tx.image = im; tx.projection = 'BOX'; tx.projection_blend = blend
    nt.links.new(mp.outputs['Vector'], tx.inputs['Vector'])
    return tx
def mix(nt, a, b, fac=1.0, blend='MIX'):
    m = nt.nodes.new('ShaderNodeMix'); m.data_type = 'RGBA'; m.blend_type = blend
    for slot, val in (('A', a), ('B', b)):
        if isinstance(val, tuple): m.inputs[slot].default_value = (*val[:3], 1)
        else: nt.links.new(val, m.inputs[slot])
    if isinstance(fac, float): m.inputs['Factor'].default_value = fac
    else: nt.links.new(fac, m.inputs['Factor'])
    return m.outputs['Result']
def maprange(nt, val, a, b, c=0.0, d=1.0):
    r = nt.nodes.new('ShaderNodeMapRange')
    r.inputs['From Min'].default_value = a; r.inputs['From Max'].default_value = b
    r.inputs['To Min'].default_value = c; r.inputs['To Max'].default_value = d
    nt.links.new(val, r.inputs['Value']); return r.outputs['Result']
def tnoise(nt, scale, detail=4.0):
    tc = nt.nodes.new('ShaderNodeTexCoord'); n = nt.nodes.new('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = detail
    nt.links.new(tc.outputs['Object'], n.inputs['Vector']); return n.outputs['Fac']
def textured(m, color, tex=None, size=2.0, rough=0.8, metal=0.0, mix_=0.85, bump=0.25):
    nt, bsdf = principled(m)
    setin(bsdf, 'Roughness', rough); setin(bsdf, 'Metallic', metal)
    tx = boxtex(nt, f'{tex}_diff_1k.webp', size) if tex else None
    if tx is None:
        bsdf.inputs['Base Color'].default_value = (*color, 1); return
    bw = nt.nodes.new('ShaderNodeRGBToBW'); nt.links.new(tx.outputs['Color'], bw.inputs[0])
    k = maprange(nt, bw.outputs[0], 0.0, 0.6, 1 - mix_, 1 + mix_ * 0.35)
    nt.links.new(mix(nt, color, k, 1.0, 'MULTIPLY'), bsdf.inputs['Base Color'])
    if bump:
        bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = bump; bp.inputs['Distance'].default_value = 0.02
        nt.links.new(bw.outputs[0], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
def glass(m, tint=(0.92, 0.96, 0.97), rough=0.02, reflect=False):
    nt, bsdf = principled(m)
    bsdf.inputs['Base Color'].default_value = (*tint, 1)
    setin(bsdf, 'Roughness', rough); setin(bsdf, 'IOR', 1.5); setin(bsdf, 'Transmission Weight', 1.0)
    if reflect: setin(bsdf, 'Coat Weight', 0.3)
def emissive(m, color, strength):
    nt, bsdf = principled(m)
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    setin(bsdf, 'Emission Color', (*color, 1)); setin(bsdf, 'Emission Strength', strength)

def assign(m):
    key = m.name.split('__')[0].split('.')[0]
    if key in ('render', 'int-wall'):        textured(m, (0.90, 0.87, 0.82), 'stucco', 2.4, 0.88, mix_=0.25 if key == 'render' else 0.12)
    elif key == 'stone':                      textured(m, (0.80, 0.74, 0.63), 'paving', 1.4, 0.6, mix_=0.6)
    elif key == 'path':                       textured(m, (0.86, 0.82, 0.74), 'paving', 2.2, 0.75, mix_=0.5)
    elif key == 'roof':                       textured(m, (0.66, 0.63, 0.57), 'paving', 1.5, 0.9, mix_=0.5)
    elif key == 'deck':                       textured(m, (0.62, 0.44, 0.29), 'deck', 2.0, 0.6, mix_=0.8)
    elif key in ('terra', 'int-terracotta'):  textured(m, (0.62, 0.30, 0.17), 'clay', 1.4, 0.7, mix_=0.6)
    elif key in ('wood', 'int-oak'):          textured(m, (0.55, 0.38, 0.24), 'floor' if key == 'int-oak' else 'oak', 1.4, 0.55, mix_=0.8, bump=0.1)
    elif key == 'lawn':                       textured(m, (0.25, 0.38, 0.12), 'grass', 2.2, 0.95, mix_=0.8, bump=0.5)
    elif key in ('leaf', 'int-olive'):        textured(m, (0.14, 0.22, 0.08), 'grass', 0.8, 0.9, mix_=0.8, bump=0.6)
    elif key == 'asphalt':                    textured(m, (0.13, 0.13, 0.13), 'asphalt', 9, 0.9, mix_=0.6)
    elif key == 'soil':                       textured(m, (0.27, 0.20, 0.14), 'ground', 1.0, 0.95, mix_=0.85, bump=0.6)
    elif key == 'white':                      textured(m, (0.88, 0.87, 0.84), None, rough=0.45)
    elif key in ('canvas', 'int-linen'):      textured(m, (0.80, 0.74, 0.64), 'linen', 0.9, 0.9, mix_=0.4)
    elif key in ('dark', 'int-bronze'):       textured(m, (0.05, 0.045, 0.04), None, rough=0.35, metal=0.6)
    elif key == 'metal':                      textured(m, (0.75, 0.76, 0.78), None, rough=0.2, metal=1.0)
    elif key == 'int-brass':                  textured(m, (0.78, 0.58, 0.32), None, rough=0.3, metal=1.0)
    elif key == 'int-charcoal':               textured(m, (0.17, 0.16, 0.15), 'linen', 0.45, 0.9, mix_=0.4)
    elif key == 'int-travertine':             textured(m, (0.85, 0.79, 0.69), 'marble', 1.1, 0.35, mix_=0.5)
    elif key == 'solar':                      textured(m, (0.015, 0.03, 0.06), None, rough=0.1, metal=0.4)
    elif key == 'tile':                       textured(m, (0.30, 0.66, 0.70), None, rough=0.12)
    elif key == 'line':                       textured(m, (0.88, 0.88, 0.84), None, rough=0.7)
    elif key in ('lamp', 'int-glow'):         emissive(m, (1.0, 0.72, 0.42), 8.0)
    elif key in ('glassRail', 'glassClear', 'int-glass'): glass(m)
    elif key == 'unit-glass':                 glass(m, (0.80, 0.88, 0.90), 0.01, True)
    else: return False
    return True
for m in list(bpy.data.materials):
    if not m.name.startswith('shrub-'):
        try: assign(m)
        except Exception as e: print('material fail', m.name, e)

# vertex-coloured parts (garden shrub clumps): use their colours
for o in parts_col.objects:
    if o.type != 'MESH' or not o.data.color_attributes: continue
    for slot in o.material_slots:
        mt = slot.material
        if mt is None or not mt.use_nodes: continue
        nt = mt.node_tree
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if bsdf is None or bsdf.inputs['Base Color'].is_linked: continue
        vc = nt.nodes.new('ShaderNodeVertexColor'); vc.layer_name = o.data.color_attributes[0].name
        nt.links.new(vc.outputs['Color'], bsdf.inputs['Base Color'])

# terrain: vertex colours x aerial detail x grass grain, dry patches, sand on the beach, rock on steep slopes
m = bpy.data.materials.new('terrain')
nt, bsdf = principled(m)
setin(bsdf, 'Roughness', 0.95)
attr = nt.nodes.new('ShaderNodeAttribute'); attr.attribute_name = 'Color'
sandw = nt.nodes.new('ShaderNodeAttribute'); sandw.attribute_name = 'sand'
hills = boxtex(nt, 'hills_diff_1k.webp', 34); rock = boxtex(nt, 'rock_diff_1k.webp', 22)
grass = boxtex(nt, 'grass_diff_1k.webp', 6); sand = boxtex(nt, 'sand_diff_1k.webp', 5)
geo = nt.nodes.new('ShaderNodeNewGeometry'); sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(geo.outputs['Normal'], sep.inputs[0])
slope = maprange(nt, sep.outputs['Z'], 0.92, 0.72)
bw = nt.nodes.new('ShaderNodeRGBToBW'); nt.links.new(hills.outputs['Color'], bw.inputs[0])
base = mix(nt, attr.outputs['Color'], maprange(nt, bw.outputs[0], 0.0, 0.6, 0.55, 1.35), 1.0, 'MULTIPLY')
gw = nt.nodes.new('ShaderNodeRGBToBW'); nt.links.new(grass.outputs['Color'], gw.inputs[0])
base = mix(nt, base, maprange(nt, gw.outputs[0], 0.0, 0.6, 0.7, 1.15), 1.0, 'MULTIPLY')
base = mix(nt, base, (0.36, 0.30, 0.17), maprange(nt, tnoise(nt, 0.006, 5), 0.42, 0.68, 0.0, 0.55))
base = mix(nt, base, (0.11, 0.14, 0.07), maprange(nt, tnoise(nt, 0.05, 3), 0.35, 0.7, 0.0, 0.35))
beach = mix(nt, (0.86, 0.74, 0.56), sand.outputs['Color'], 1.0, 'MULTIPLY') if sand else (0.78, 0.66, 0.5)
base = mix(nt, base, beach, sandw.outputs['Fac'])
rk = mix(nt, (0.42, 0.37, 0.30), rock.outputs['Color'], 1.0, 'MULTIPLY')
nt.links.new(mix(nt, base, rk, slope), bsdf.inputs['Base Color'])
bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.35
nt.links.new(bw.outputs[0], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
terr.data.materials.append(m)

# rocks and dry-stone walls
m = bpy.data.materials.new('rock')
textured(m, (0.62, 0.55, 0.46), 'rock', 3.0, 0.9, mix_=0.9, bump=0.6)
rock_me.materials.append(m)
m = bpy.data.materials.new('drystone')
textured(m, (0.50, 0.44, 0.36), 'rock', 1.6, 0.95, mix_=0.9, bump=0.8)
walls_me.materials.append(m)

# sea
bpy.ops.mesh.primitive_plane_add(size=200000, location=(0, 0, 0))
sea = bpy.context.active_object; sea.name = 'sea'
for c in list(sea.users_collection): c.objects.unlink(sea)
terrain_col.objects.link(sea)
m = bpy.data.materials.new('sea')
nt, bsdf = principled(m)
bsdf.inputs['Base Color'].default_value = (0.012, 0.075, 0.11, 1)
setin(bsdf, 'Roughness', 0.05); setin(bsdf, 'IOR', 1.333)
tc = nt.nodes.new('ShaderNodeTexCoord')
w1 = nt.nodes.new('ShaderNodeTexWave'); w1.inputs['Scale'].default_value = 0.004; w1.inputs['Distortion'].default_value = 6; w1.inputs['Detail'].default_value = 6
n1 = nt.nodes.new('ShaderNodeTexNoise'); n1.inputs['Scale'].default_value = 0.08; n1.inputs['Detail'].default_value = 8
nt.links.new(tc.outputs['Object'], w1.inputs['Vector']); nt.links.new(tc.outputs['Object'], n1.inputs['Vector'])
add = nt.nodes.new('ShaderNodeMath'); add.operation = 'ADD'
nt.links.new(w1.outputs['Fac'], add.inputs[0]); nt.links.new(n1.outputs['Fac'], add.inputs[1])
bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.18; bp.inputs['Distance'].default_value = 0.3
nt.links.new(add.outputs[0], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
sea.data.materials.append(m)

# pool water: opaque and reflective (the modelled deck is one slab over the basin)
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, -20, PLATEAU + 0.37))
pool = bpy.context.active_object; pool.name = 'pool-water'; pool.scale = (25, 9, 1)
for c in list(pool.users_collection): c.objects.unlink(pool)
dev_col.objects.link(pool)
m = bpy.data.materials.new('pool-water')
nt, bsdf = principled(m)
tc = nt.nodes.new('ShaderNodeTexCoord')
sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(tc.outputs['Generated'], sep.inputs[0])
ex = nt.nodes.new('ShaderNodeMath'); ex.operation = 'PINGPONG'; ex.inputs[1].default_value = 0.5; nt.links.new(sep.outputs['X'], ex.inputs[0])
ey = nt.nodes.new('ShaderNodeMath'); ey.operation = 'PINGPONG'; ey.inputs[1].default_value = 0.5; nt.links.new(sep.outputs['Y'], ey.inputs[0])
emn = nt.nodes.new('ShaderNodeMath'); emn.operation = 'MINIMUM'
nt.links.new(maprange(nt, ex.outputs[0], 0.0, 0.08), emn.inputs[0]); nt.links.new(maprange(nt, ey.outputs[0], 0.0, 0.2), emn.inputs[1])
body = mix(nt, (0.30, 0.78, 0.80), (0.03, 0.40, 0.50), emn.outputs[0])
wpos = nt.nodes.new('ShaderNodeNewGeometry').outputs['Position']
vor = nt.nodes.new('ShaderNodeTexVoronoi'); vor.feature = 'DISTANCE_TO_EDGE'; vor.inputs['Scale'].default_value = 3.2
nt.links.new(wpos, vor.inputs['Vector'])
nt.links.new(mix(nt, body, (0.75, 0.95, 0.95), maprange(nt, vor.outputs['Distance'], 0.0, 0.035, 0.16, 0.0)), bsdf.inputs['Base Color'])
setin(bsdf, 'Roughness', 0.03); setin(bsdf, 'IOR', 1.333); setin(bsdf, 'Coat Weight', 0.6); setin(bsdf, 'Coat Roughness', 0.02)
nz = nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 0.9; nz.inputs['Detail'].default_value = 3
nt.links.new(wpos, nz.inputs['Vector'])
bpz = nt.nodes.new('ShaderNodeBump'); bpz.inputs['Strength'].default_value = 0.06
nt.links.new(nz.outputs['Fac'], bpz.inputs['Height'])
nt.links.new(bpz.outputs['Normal'], bsdf.inputs['Normal']); nt.links.new(bpz.outputs['Normal'], bsdf.inputs['Coat Normal'])
pool.data.materials.append(m)

# ============================================================================== sky, sun, lights ==
sd = v3(W['sun']['sunset']).normalized()
az = math.atan2(sd.y, sd.x)
e = math.radians(9)  # golden hour: the lamp at ~9 degrees, the sky model evaluated just above the horizon
sd = Vector((math.cos(e) * math.cos(az), math.cos(e) * math.sin(az), math.sin(e)))
world = bpy.data.worlds.new('sky'); scene.world = world
world.use_nodes = True
wn = world.node_tree
for n in list(wn.nodes): wn.nodes.remove(n)
wout = wn.nodes.new('ShaderNodeOutputWorld'); bg = wn.nodes.new('ShaderNodeBackground')
wn.links.new(bg.outputs[0], wout.inputs['Surface'])
sky = wn.nodes.new('ShaderNodeTexSky')
types = [i.identifier for i in sky.bl_rna.properties['sky_type'].enum_items]
sky.sky_type = 'MULTIPLE_SCATTERING' if 'MULTIPLE_SCATTERING' in types else ('NISHITA' if 'NISHITA' in types else sky.sky_type)
for k, val in (('sun_disc', False), ('sun_elevation', math.radians(2.5)), ('sun_rotation', math.atan2(sd.x, -sd.y)),
               ('air_density', 1.0), ('aerosol_density', 1.6), ('dust_density', 1.6), ('ozone_density', 1.0)):
    if hasattr(sky, k): setattr(sky, k, val)
wn.links.new(sky.outputs['Color'], bg.inputs['Color'])
bg.inputs['Strength'].default_value = 0.3
sun_data = bpy.data.lights.new('sun', 'SUN'); sun_data.energy = 6.0; sun_data.color = (1.0, 0.58, 0.31); sun_data.angle = math.radians(0.6)
sun = bpy.data.objects.new('sun', sun_data); scene.collection.objects.link(sun)
sun.rotation_euler = (-sd).to_track_quat('-Z', 'Y').to_euler()

lights = collection('lights')
def area(name, loc, size, energy, color=(1.0, 0.76, 0.52), rotz=0.0):
    ld = bpy.data.lights.new(name, 'AREA'); ld.shape = 'RECTANGLE'; ld.size, ld.size_y = size; ld.energy = energy; ld.color = color
    lo_ = bpy.data.objects.new(name, ld); lo_.location = loc; lo_.rotation_euler = (0, 0, rotz); lights.objects.link(lo_)
    return lo_
# show apartment: soft warm ceiling light per room (its downlights are small emissive discs)
for r in W['rooms']:
    if r['id'] == 'terrace': continue
    p, t = v3(r['eye']), v3(r['lookAt'])
    mid = p.lerp(t, 0.45)
    area('fill-' + r['id'], (mid.x, mid.y, p.z + 1.15), (2.4, 2.4), 110)
# gym pavilion: lit at dusk, like the show apartment
area('fill-gym', B(36, PLATEAU + 3.8, 36), (13.0, 7.5), 900, rotz=-0.16)

# ======================================================================================= cameras ==
cams_col = collection('cameras')
def camera(name, p, t, fov_v=40.0, off=(0.0, 0.0), aspect=16 / 9, up=None):
    cd = bpy.data.cameras.new(name)
    cd.sensor_fit = 'HORIZONTAL'
    cd.angle_x = 2 * math.atan(math.tan(math.radians(fov_v) / 2) * aspect)
    cd.shift_x = -off[0]; cd.shift_y = off[1] / aspect
    cd.clip_start = 0.05 if fov_v > 50 else 0.5; cd.clip_end = 30000
    co = bpy.data.objects.new('cam-' + name, cd); cams_col.objects.link(co)
    co.location = p
    co.rotation_euler = ((t - p).to_track_quat('-Z', 'Y') if up is None else up).to_euler()
    co['view'] = name; co['aspect'] = aspect; co['target'] = list(t)
    return co
# chapters and the four viewpoints (homes = the sea-side viewpoint)
for name, c in W['cameras'].items():
    if name == 'homes': continue
    camera(name, v3(c['p']), v3(c['t']), c['fov'], tuple(c['off']))

# show apartment: one still per room, from an open spot near the room's viewpoint
deps = bpy.context.evaluated_depsgraph_get()
# the show apartment's own meshes (the frozen parts), not the plants: the leafy garden shrubs are 600k-triangle
# meshes and building this BVH over 365 of them took 9 GB and stalled the build
apt = [o for o in parts_col.objects if o.type == 'MESH' and o.get('part') and not o.name.startswith(('garden-shrub', 'bed-cover'))]
verts, polys = [], []
for o in apt:
    me = o.evaluated_get(deps).to_mesh()
    base_i = len(verts)
    verts += [o.matrix_world @ v.co for v in me.vertices]
    polys += [[base_i + i for i in p.vertices] for p in me.polygons]
    o.evaluated_get(deps).to_mesh_clear()
FURN = {p['file'] for p in W['props'] if p['kind'] == 'furniture'}
for o in props_col.objects:
    if o.get('file') in FURN:
        lo, hi = [Vector(x) for x in bbox(o)]
        corners = [o.matrix_world @ Vector((a, b_, c_)) for a in (lo.x, hi.x) for b_ in (lo.y, hi.y) for c_ in (lo.z, hi.z)]
        bi = len(verts); verts += corners
        polys += [[bi + 0, bi + 1, bi + 3, bi + 2], [bi + 4, bi + 6, bi + 7, bi + 5], [bi + 0, bi + 4, bi + 5, bi + 1], [bi + 2, bi + 3, bi + 7, bi + 6], [bi + 0, bi + 2, bi + 6, bi + 4], [bi + 1, bi + 5, bi + 7, bi + 3]]
apt_bvh = BVHTree.FromPolygons(verts, polys)
def clearance(p):
    dirs = [Vector((math.cos(a), math.sin(a), 0)) for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)] + [Vector((0, 0, 1)), Vector((0, 0, -1))]
    return min((apt_bvh.ray_cast(p, d_)[3] or 99) for d_ in dirs)
PANO = {}
for r in W['rooms']:
    p, t = v3(r['eye']), v3(r['lookAt'])
    fwd = Vector((t.x - p.x, t.y - p.y, 0)).normalized()
    best = None
    for f in (0.0, 0.08, 0.16, 0.24, 0.32, 0.4, 0.5):
        q = p.lerp(Vector((t.x, t.y, p.z)), f)
        q.z = p.z - 0.1  # ~1.55 m above the floor
        c_ = clearance(q)
        if best is None or c_ > best[1] + 0.05: best = (q, c_)
        if c_ > 0.9: break
    q = best[0]
    PANO[r['id']] = {'pos': list(q), 'fwd': list(fwd), 'clear': round(best[1], 2)}
    # a framed 16:9 still (gallery, room thumbnails), looking slightly down like the web view
    camera('room-' + r['id'], q, q + fwd * 5 + Vector((0, 0, -0.45)), 56.0)
print('room camera spots (clearance m)', {k: v['clear'] for k, v in PANO.items()}, flush=True)

# ============================================================================ render defaults, save ==
scene.render.engine = 'CYCLES'
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.03
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5; scene.cycles.diffuse_bounces = 3; scene.cycles.glossy_bounces = 3
scene.cycles.transmission_bounces = 6; scene.cycles.transparent_max_bounces = 16
scene.cycles.caustics_reflective = False; scene.cycles.caustics_refractive = False
scene.cycles.sample_clamp_indirect = 8.0
scene.view_settings.view_transform = 'AgX'
for look in ('AgX - Punchy', 'AgX - Medium High Contrast'):
    try: scene.view_settings.look = look; break
    except Exception: pass
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=OUT, compress=True)
print('saved', OUT, round(os.path.getsize(OUT) / 1e6), 'MB', flush=True)
