"""
Lumaral Residences: geometry audit of the Blender world (blender/out/lumaral.blend), the acceptance check for
the master scene. Complements audit_placement.py (props on the right surface, prop footprints).

  blender -b blender/out/lumaral.blend -P blender/audit_geometry.py -- [--site-margin 40]

Checks, within the site (plus a margin):
  coplanar   same-facing faces on one plane that overlap (z-fighting / Cycles speckle), incl. exact duplicates
  stacked    a surface 1-5 mm over another of a different finish (paving over paving, lawn over a path): too
             close to read as a deliberate step, it shows as a seam or a flicker. Thin layers on purpose (rugs,
             road markings, panels on frames) are thicker than that or listed in DECALS
  crowding   plants whose crowns overlap heavily (a bush inside a bush)
  wall       plant crowns pushed into a building, wall or the pool
  hard       plants rooted on paving, decking, asphalt or a roof instead of soil or a planting bed
  float      objects whose base hovers above, or sinks into, the surface under them
Writes blender/diag/geometry.json and prints a summary per check.

The 600k-triangle leafy meshes (garden shrubs, olives) are never put in a BVH or a face loop: plants are
judged by their bounding boxes (see the memory note in README: a BVH over them stalled at 9 GB).
"""
import bpy, json, math, os, sys
from collections import Counter, defaultdict
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
MARGIN = float(argv[argv.index('--site-margin') + 1]) if '--site-margin' in argv else 40.0
DIAG = os.path.join(ROOT, 'blender', 'diag'); os.makedirs(DIAG, exist_ok=True)
dg = bpy.context.evaluated_depsgraph_get()

HEAVY = ('garden-shrub', 'shrub', 'olive', 'bed-cover', 'tree-', 'palm', 'cypress', 'pine')
def heavy(ob):
    n = ob.name.lower()
    return (ob.get('plant') is not None or any(n.startswith(h) for h in HEAVY)
            or (ob.type == 'MESH' and len(ob.data.polygons) > 150000))
def mat_of(ob, i):
    if not ob.material_slots: return ''
    m = ob.material_slots[min(i, len(ob.material_slots) - 1)].material
    return (m.name if m else '').split('__')[0].split('.')[0]

# the site: the development's footprint, plus a margin
dev = [o for o in bpy.data.collections['development'].objects if o.type == 'MESH']
lo = Vector((1e9, 1e9)); hi = Vector((-1e9, -1e9))
for o in dev:
    for c in o.bound_box:
        p = o.matrix_world @ Vector(c); lo.x = min(lo.x, p.x); lo.y = min(lo.y, p.y); hi.x = max(hi.x, p.x); hi.y = max(hi.y, p.y)
lo -= Vector((MARGIN, MARGIN)); hi += Vector((MARGIN, MARGIN))
def in_site(p): return lo.x <= p.x <= hi.x and lo.y <= p.y <= hi.y
print('site box', [round(v, 1) for v in (lo.x, lo.y, hi.x, hi.y)], flush=True)

# ------------------------------------------------------------------------------- hard geometry ----
hard_obs = [o for c in ('development', 'parts', 'site-ground') if c in bpy.data.collections for o in bpy.data.collections[c].objects
            if o.type == 'MESH' and not heavy(o)]
F = []  # (object, polygon index, material, centre, normal, area, world verts)
for o in hard_obs:
    me = o.evaluated_get(dg).to_mesh(); M = o.matrix_world; N = M.to_3x3().inverted().transposed()
    wv = [M @ v.co for v in me.vertices]
    for p in me.polygons:
        c = M @ p.center
        if not in_site(c): continue
        n = (N @ p.normal).normalized()
        vs = [wv[i] for i in p.vertices]
        area = p.area * abs(M.determinant()) ** (2 / 3)
        if area < 1e-4: continue
        F.append((o.name, p.index, mat_of(o, p.material_index), c, n, area, vs))
    o.evaluated_get(dg).to_mesh_clear()
print('faces in site', len(F), 'from', len(hard_obs), 'objects', flush=True)

def basis(n):
    a = Vector((1, 0, 0)) if abs(n.x) < 0.9 else Vector((0, 1, 0))
    u = n.cross(a).normalized(); return u, n.cross(u)
def poly2(vs, u, v): return [(p.dot(u), p.dot(v)) for p in vs]
def inside(pt, poly):
    x, y = pt; ins = False; j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]; xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi: ins = not ins
        j = i
    return ins
def overlap_area(pa, pb, step=8):
    """area shared by two convex-ish polygons in a plane, sampled on a grid over their bbox overlap"""
    ax0, ax1 = min(x for x, _ in pa), max(x for x, _ in pa); ay0, ay1 = min(y for _, y in pa), max(y for _, y in pa)
    bx0, bx1 = min(x for x, _ in pb), max(x for x, _ in pb); by0, by1 = min(y for _, y in pb), max(y for _, y in pb)
    x0, x1, y0, y1 = max(ax0, bx0), min(ax1, bx1), max(ay0, by0), min(ay1, by1)
    if x1 - x0 < 0.01 or y1 - y0 < 0.01: return 0.0
    hits = 0
    for i in range(step):
        for j in range(step):
            q = (x0 + (i + 0.5) * (x1 - x0) / step, y0 + (j + 0.5) * (y1 - y0) / step)
            if inside(q, pa) and inside(q, pb): hits += 1
    return (x1 - x0) * (y1 - y0) * hits / (step * step)

issues = defaultdict(list)
DECALS = {'line', 'canvas', 'int-linen', 'solar', 'ground-steel-edge'}  # markings, rugs, panels, edge strips: thin by design
# bucket faces by normal direction (5 degree bins); within a bucket sweep along the plane offset
buckets = defaultdict(list)
for k, f in enumerate(F):
    n = f[4]; buckets[(round(n.x * 12), round(n.y * 12), round(n.z * 12))].append(k)
for key, ks in buckets.items():
    n0 = Vector(key).normalized() if Vector(key).length else Vector((0, 0, 1))
    u, v = basis(n0)
    d = np.array([F[k][3].dot(n0) for k in ks]); order = np.argsort(d); ds = d[order]
    for a_i in range(len(order)):
        ka = ks[order[a_i]]; fa = F[ka]
        pa = None
        b_i = a_i + 1
        while b_i < len(order) and ds[b_i] - ds[a_i] <= 0.005:
            kb = ks[order[b_i]]; fb = F[kb]; gap = ds[b_i] - ds[a_i]; b_i += 1
            if fa[4].dot(fb[4]) < 0.999: continue
            same_mat = fa[2] == fb[2]
            if gap > 0.001 and same_mat: continue  # a layer of the same finish: a thickness, not a seam
            if gap > 0.001 and (fa[2] in DECALS or fb[2] in DECALS): continue
            # quick reject on 3D boxes
            amin = Vector((min(p.x for p in fa[6]), min(p.y for p in fa[6]), min(p.z for p in fa[6])))
            amax = Vector((max(p.x for p in fa[6]), max(p.y for p in fa[6]), max(p.z for p in fa[6])))
            bmin = Vector((min(p.x for p in fb[6]), min(p.y for p in fb[6]), min(p.z for p in fb[6])))
            bmax = Vector((max(p.x for p in fb[6]), max(p.y for p in fb[6]), max(p.z for p in fb[6])))
            if any(amax[i] < bmin[i] - 0.03 or bmax[i] < amin[i] - 0.03 for i in range(3)): continue
            if pa is None: pa = poly2(fa[6], u, v)
            ov = overlap_area(pa, poly2(fb[6], u, v))
            if ov < 0.02: continue
            kind = 'coplanar' if gap <= 0.001 else 'stacked'
            # a stacked layer only matters when the lower one shows at its edge: the upper face smaller than the lower
            issues[kind].append({'a': fa[0], 'b': fb[0], 'mat': '/'.join(sorted((fa[2], fb[2]))), 'gap_mm': round(gap * 1000, 1),
                                 'area': round(ov, 2), 'at': [round(fa[3].x, 2), round(fa[3].y, 2), round(fa[3].z, 2)],
                                 'facing': 'up' if fa[4].z > 0.9 else ('down' if fa[4].z < -0.9 else 'side')})
print('coplanar/stacked done', {k: len(v) for k, v in issues.items()}, flush=True)

# surfaces for ray casts: the hard geometry of the site (one BVH per object, materials per polygon)
surf = []
for o in hard_obs + [x for x in (bpy.data.objects.get('terrain'), bpy.data.objects.get('pool-water')) if x]:
    me = o.evaluated_get(dg).to_mesh(); M = o.matrix_world
    surf.append((o.name, BVHTree.FromPolygons([M @ v.co for v in me.vertices], [tuple(p.vertices) for p in me.polygons]),
                 [mat_of(o, p.material_index) for p in me.polygons]))
    o.evaluated_get(dg).to_mesh_clear()
def cast(p, d, dist):
    best = None
    for name, bvh, mats in surf:
        h = bvh.ray_cast(p, d, dist)
        if h[0] is not None and (best is None or h[3] < best[3]): best = (name, mats[h[2]] if h[2] is not None else '', h[0], h[3])
    return best

# ------------------------------------------------------------------------------------ plants ----
plants = []
for o in bpy.data.objects:
    if o.type not in ('MESH', 'EMPTY') or o.hide_render: continue
    n = o.name.lower(); f = o.get('file', ''); kind = o.get('plant')
    if not (kind is not None or any(n.startswith(h) for h in HEAVY) or f in ('palm.glb', 'cypress.glb', 'olive-tree.glb', 'potted-olive-tree.glb')): continue
    if o.type == 'MESH' and len(o.data.vertices) == 0: continue
    c = o.matrix_world.translation
    if not in_site(c): continue
    bb = [o.matrix_world @ Vector(x) for x in o.bound_box]
    zs = [p.z for p in bb]; xs = [p.x for p in bb]; ys = [p.y for p in bb]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    # radius from the local box times scale: a world box of a turned plant is up to 1.41x too wide
    lb = o.bound_box; sc = max(o.matrix_world.to_scale()[:2])
    r = max(max(v[0] for v in lb) - min(v[0] for v in lb), max(v[1] for v in lb) - min(v[1] for v in lb)) / 2 * sc
    tree = kind in ('olive', 'palm', 'cypress') if kind is not None else (f in ('palm.glb', 'cypress.glb', 'olive-tree.glb') or 'olive' in n or 'palm' in n or 'cypress' in n)
    plants.append({'name': o.name, 'tree': tree, 'c': (cx, cy), 'r': r, 'z0': min(zs), 'z1': max(zs)})
print('plants in site', len(plants), Counter('tree' if p['tree'] else 'shrub' for p in plants), flush=True)

# crowding: shrubs (trees overhang shrubs by design; only trunks matter there)
sh = [p for p in plants if not p['tree']]
if sh:
    C = np.array([p['c'] for p in sh]); R = np.array([p['r'] for p in sh])
    for i in range(len(sh)):
        dd = np.hypot(*(C[i + 1:] - C[i]).T) if i + 1 < len(sh) else np.array([])
        for j in np.nonzero(dd < 0.55 * (R[i] + R[i + 1:]))[0]:
            j = int(j) + i + 1
            issues['crowding'].append({'a': sh[i]['name'], 'b': sh[j]['name'], 'dist': round(float(dd[j - i - 1]), 2),
                                       'radii': [round(sh[i]['r'], 2), round(sh[j]['r'], 2)], 'at': [round(sh[i]['c'][0], 2), round(sh[i]['c'][1], 2)]})
for t in [p for p in plants if p['tree']]:
    for s in sh:
        if math.hypot(t['c'][0] - s['c'][0], t['c'][1] - s['c'][1]) < 0.35 * s['r'] + 0.2:
            issues['crowding'].append({'a': t['name'], 'b': s['name'], 'dist': round(math.hypot(t['c'][0] - s['c'][0], t['c'][1] - s['c'][1]), 2),
                                       'what': 'trunk inside a bush', 'at': [round(t['c'][0], 2), round(t['c'][1], 2)]})

# crowns into walls; roots on hard surfaces; base height against the ground
SOFT = {'lawn', 'soil', 'leaf', 'terrain', 'grass', 'bed', 'mulch', 'gravel', 'sand', 'planter', 'ground-lawn', 'ground-mulch', 'ground-gravel'}
for p in plants:
    cx, cy = p['c']; zc = p['z0'] + 0.35 * (p['z1'] - p['z0']) if not p['tree'] else p['z0'] + 0.5
    rr = p['r'] * (0.7 if not p['tree'] else 0.0) + (0.15 if p['tree'] else 0.0)
    for a in range(8):
        d = Vector((math.cos(a * math.pi / 4), math.sin(a * math.pi / 4), 0))
        h = cast(Vector((cx, cy, zc)), d, rr)
        if h and h[0] not in ('terrain', 'pool-water') and not h[0].startswith('road'):
            issues['wall'].append({'plant': p['name'], 'hits': h[0], 'mat': h[1], 'depth': round(rr - h[3], 2), 'at': [round(cx, 2), round(cy, 2)]}); break
    g = cast(Vector((cx, cy, p['z0'] + 1.5)), Vector((0, 0, -1)), 6.0)
    if g is None: continue
    if g[1] and g[1].lower() not in SOFT and not any(s in g[1].lower() for s in SOFT) and g[0] != 'terrain':
        issues['hard'].append({'plant': p['name'], 'on': g[1], 'of': g[0], 'at': [round(cx, 2), round(cy, 2)]})
    dz = p['z0'] - g[2].z
    if dz > 0.06:  # floating; roots below grade are hidden and fine
        issues['float'].append({'name': p['name'], 'dz': round(dz, 3), 'on': g[1], 'at': [round(cx, 2), round(cy, 2)]})

# props and site furniture (not plants): base against the surface under their centre
for col in ('props', 'parts'):
    if col not in bpy.data.collections: continue
    for o in bpy.data.collections[col].objects:
        if heavy(o) or o.type not in ('MESH', 'EMPTY'): continue
        if any(o.name.lower().startswith(s) for s in ('road', 'boat', 'yacht', 'car-')): continue
        bb = [o.matrix_world @ Vector(x) for x in o.bound_box]
        z0 = min(p.z for p in bb); cx = sum(p.x for p in bb) / 8; cy = sum(p.y for p in bb) / 8
        if not in_site(Vector((cx, cy, 0))): continue
        # cast from just above the base, skipping the object itself
        g = None
        for name, bvh, mats in surf:
            if name == o.name: continue
            h = bvh.ray_cast(Vector((cx, cy, z0 + 0.25)), Vector((0, 0, -1)), 3.0)
            if h[0] is not None and (g is None or h[3] < g[3]): g = (name, mats[h[2]], h[0], h[3])
        if g is None: continue
        dz = z0 - g[2].z
        if dz > 0.04 or dz < -0.25:
            issues['float'].append({'name': o.name, 'file': o.get('file', ''), 'dz': round(dz, 3), 'on': g[1], 'at': [round(cx, 2), round(cy, 2)]})

summary = {k: len(v) for k, v in issues.items()}
print('GEOMETRY ISSUES', summary, flush=True)
for k in ('coplanar', 'stacked'):
    by = Counter(); area = Counter()
    for x in issues[k]: by[(x['mat'], x['facing'])] += 1; area[(x['mat'], x['facing'])] += x['area']
    for (m, fc), n in by.most_common(12): print(f'  {k:9s} {m:28s} {fc:5s} x{n:4d}  {area[(m, fc)]:8.1f} m2')
for k in ('crowding', 'wall', 'hard', 'float'):
    for x in issues[k][:12]: print(f'  {k:9s}', x)
json.dump({'site': [lo.x, lo.y, hi.x, hi.y], 'summary': summary, 'issues': issues},
          open(os.path.join(DIAG, 'geometry.json'), 'w'), indent=1)
print('-> blender/diag/geometry.json', flush=True)
