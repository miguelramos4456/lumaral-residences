"""
Lumaral master scene, stage: the designed site (run by blender/master/build.py after lookdev).

The inherited site was one 176 x 128 m paving slab with lawns, kerbs and paths stacked on top of it as boxes, and
planting placed for a stylised web scene then corrected. This stage removes that ground layer and its plants and
lays the site again as a plan:

  ground    a partition of the plateau into zones (paving, lawn, mulch beds, gravel, drive). Zones are convex
            polygons laid in priority order; each is cut by every zone above it, so every patch of ground is one
            surface at one level and nothing is stacked or coplanar. Levels step down from paving (+10 cm) to lawn
            and beds, and soft zones get a steel edge.
  planting  a palm avenue on the sea axis and palm groups on the sun lawns, olive groves on a staggered grid in
            the gravel gardens, lavender in drifts between them with grass tufts, clipped evergreens and grasses in
            the beds round each building, rosemary along the walls, cypresses at the gates and along the north wall.
            Every plant checks the zone under its crown and keeps its spacing from its neighbours.

Blender coordinates: x east, y north (sea to the south, -y), z up; plateau at z = 6; inner wall faces x = +-87.75,
y = +-63.75.
"""
import bpy, bmesh, math, random
from mathutils import Matrix, Vector
import shading as S
import plants as P

PLATEAU = 6.0
X0, Y0, X1, Y1 = -87.75, -63.75, 87.75, 63.75
TOP = {'paving': PLATEAU + 0.10, 'drive': PLATEAU + 0.09, 'lawn': PLATEAU + 0.075, 'mulch': PLATEAU + 0.07, 'gravel': PLATEAU + 0.065}
BOTTOM = PLATEAU - 0.12

# ================================================================================ 2D geometry ==
def area(p):
    return 0.5 * sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p)))
def ccw(p):
    return p if area(p) > 0 else p[::-1]
def rect(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
def bbox(p):
    xs = [q[0] for q in p]; ys = [q[1] for q in p]; return min(xs), min(ys), max(xs), max(ys)
def clip(poly, a, b, left=True):
    """Sutherland-Hodgman against the line a->b: keep the left (or right) half-plane"""
    out = []
    def side(p):
        s = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
        return s if left else -s
    for i in range(len(poly)):
        p, q = poly[i], poly[(i + 1) % len(poly)]
        sp, sq = side(p), side(q)
        if sp >= 0: out.append(p)
        if (sp >= 0) != (sq >= 0):
            t = sp / (sp - sq); out.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
    return out
def subtract(A, B):
    """convex A minus convex B: the convex pieces of A outside B (one half-plane per edge of B)"""
    ax0, ay0, ax1, ay1 = bbox(A); bx0, by0, bx1, by1 = bbox(B)
    if ax1 <= bx0 or bx1 <= ax0 or ay1 <= by0 or by1 <= ay0: return [A]
    pieces, rest = [], A
    for i in range(len(B)):
        a, b = B[i], B[(i + 1) % len(B)]
        out = clip(rest, a, b, left=False)
        if len(out) >= 3 and area(out) > 0.01: pieces.append(out)
        rest = clip(rest, a, b, left=True)
        if len(rest) < 3 or area(rest) < 0.01: break
    return pieces
def inside(pt, poly):
    x, y = pt
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        if (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < -1e-9: return False
    return True

# ================================================================================== buildings ==
# build_scene.py: three.js (x, y, z) -> Blender (x, -z, y); a rotation rotY about three's y is rotZ = rotY here.
BUILDINGS = [dict(id='A', x=-50, z=-2, rotY=0.16, W=44.0), dict(id='B', x=0, z=-14, rotY=0.0, W=33.0),
             dict(id='C', x=50, z=-2, rotY=-0.16, W=44.0)]
def bpoly(b, lx0, lz0, lx1, lz1):
    """a rectangle in the building's local frame (three.js x along the façade, z towards the sea) -> Blender xy"""
    th = b['rotY']; pts = []
    for lx, lz in ((lx0, lz0), (lx1, lz0), (lx1, lz1), (lx0, lz1)):
        X = b['x'] + lx * math.cos(th) + lz * math.sin(th); Z = b['z'] - lx * math.sin(th) + lz * math.cos(th)
        pts.append((X, -Z))
    return ccw(pts)
def plinth(b, grow=0.0, z0=None, z1=None):
    hw = (b['W'] + 3) / 2 + grow
    return bpoly(b, -hw, -8.5 - grow if z0 is None else z0, hw, 11.7 + grow if z1 is None else z1)

# ===================================================================================== the plan ==
def plan():
    """(kind, polygon) in priority order: a zone is cut by every zone before it. kind None = kept as built."""
    Z = []
    keep = lambda p: Z.append((None, ccw(p)))
    add = lambda k, p: Z.append((k, ccw(p)))
    for b in BUILDINGS: keep(plinth(b))
    keep(rect(-23, -29.5, 23, -10.5))                       # pool deck (lookdev.py)
    # under what is built on its own (gym, car park, garage ramp): paving at the old plaza level, so nothing floats
    add('paving', rect(28, -37.5, 44, -27.5))               # gym pavilion
    add('paving', rect(-27.2, 35.7, 47.2, 60.3))            # car park, kerbs and hedges
    add('paving', rect(-40.6, 37.4, -31.4, 54.2))           # garage ramp
    add('drive', rect(-34.0, 54.2, -27.2, 64.25))           # from the north gate
    add('paving', rect(-27.2, 60.3, -18.1, 64.25))          # pedestrian entrance
    add('paving', rect(-4.0, -64.33, 4.0, -63.4))           # beach gate threshold
    for b in BUILDINGS: add('paving', plinth(b, 2.0))       # aprons round each building
    add('paving', rect(-2.5, -64.33, 2.5, -29.5))           # the sea axis, pool to beach gate
    add('paving', rect(-2.5, 22.5, 2.5, 35.7))              # car park to building B
    add('paving', rect(-64, 29, 64, 33))                    # north walk
    add('paving', rect(-53.5, 12, -49.5, 29)); add('paving', rect(49.5, 12, 53.5, 29))  # to A and C
    add('paving', rect(-23, -10.5, 23, -5.7))               # B's garden to the deck
    add('paving', rect(-70, -24, -23, -21)); add('paving', rect(23, -24, 70, -21))     # west and east walks
    add('paving', rect(34, -27.5, 38, -24))                 # to the gym
    add('paving', rect(-70, -49.5, 70, -47))                # sea walk
    for b in BUILDINGS: add('lawn', plinth(b, 0.0, 13.7, 19.7))  # ground-floor gardens on the sea side
    add('lawn', rect(-23, -45, -2.5, -29.5)); add('lawn', rect(2.5, -45, 23, -29.5))  # sun lawns south of the pool
    for b in BUILDINGS: add('mulch', plinth(b, 3.5))        # planted ring round each building
    add('mulch', rect(X0, Y0, X1, -61.5)); add('mulch', rect(X0, 61.5, X1, Y1))       # along the sea and north walls
    add('mulch', rect(X0, -61.5, -85.5, 61.5)); add('mulch', rect(85.5, -61.5, X1, 61.5))
    add('gravel', rect(X0, Y0, X1, Y1))                     # everything else: a gravel garden
    return Z

def partition(Z):
    placed, out = [], []
    for kind, poly in Z:
        pieces = [poly]
        for q in placed:
            pieces = [r for p in pieces for r in subtract(p, q)]
            if not pieces: break
        if kind is not None: out += [(kind, p) for p in pieces]
        placed.append(poly)
    return out

def zone_at(Z, x, y):
    for kind, poly in Z:
        if inside((x, y), poly): return kind or 'built'
    return 'outside'

# ============================================================================ the old ground ==
def clear_old(log):
    site = bpy.data.objects.get('site')
    bm = bmesh.new(); bm.from_mesh(site.data); Mw = site.matrix_world
    mats = [s.material.name.split('.')[0] if s.material else '' for s in site.material_slots]
    bm.faces.ensure_lookup_table()
    # the glTF import split every vertex per face (flat shading), so no two faces share an edge: islands are found
    # by coincident vertex positions instead (union-find), leaving the mesh and its normals untouched
    parent = list(range(len(bm.faces)))
    def find(i):
        while parent[i] != i: parent[i] = parent[parent[i]]; i = parent[i]
        return i
    owner = {}
    for f in bm.faces:
        for v in f.verts:
            key = (round(v.co.x, 3), round(v.co.y, 3), round(v.co.z, 3))
            if key in owner:
                a, b = find(owner[key]), find(f.index)
                if a != b: parent[a] = b
            else: owner[key] = f.index
    groups = {}
    for f in bm.faces: groups.setdefault(find(f.index), []).append(f)
    drop, why = [], {}
    for isl in groups.values():
        co = [Mw @ v.co for g in isl for v in g.verts]
        x0, x1 = min(c.x for c in co), max(c.x for c in co); y0, y1 = min(c.y for c in co), max(c.y for c in co)
        z0, z1 = min(c.z for c in co) - PLATEAU, max(c.z for c in co) - PLATEAU
        dx, dy, h = x1 - x0, y1 - y0, z1 - z0; cy = (y0 + y1) / 2
        m = max(set(mats[g.material_index] for g in isl), key=lambda k: sum(1 for g in isl if mats[g.material_index] == k))
        k = None
        if m == 'path__site' and max(dx, dy) > 100: k = 'plaza slab'
        elif m == 'lawn__site': k = 'lawn'
        elif m == 'stone__site' and 0.18 < h < 0.30 and min(dx, dy) < 0.25 and -0.02 < z0 < 0.08: k = 'lawn kerb'
        elif m == 'stone__site' and 0.13 < h < 0.19 and -0.02 < z0 < 0.08 and max(dx, dy) > 3: k = 'promenade'  # not the beach steps (below grade)
        elif m in ('dark__site', 'lamp__site') and abs(cy + 46.9) < 0.35 and max(dx, dy) < 0.35: k = 'bollard'
        elif m in ('stone__site', 'wood__site') and -44.0 < cy < -42.3 and max(dx, dy) < 2.6 and z1 < 0.7: k = 'bench'
        if k:
            drop += isl; why[k] = why.get(k, 0) + 1
    bmesh.ops.delete(bm, geom=list(set(drop)), context='FACES')
    bm.to_mesh(site.data); bm.free(); site.data.update()
    log['removed from site'] = why
    # the realism pass's beds and bushes, the card clumps, and every tree inside the walls
    trees, gone = {}, 0
    for o in list(bpy.data.objects):
        n = o.name.split('.')[0]; f = o.get('file', '')
        if n in ('planting-beds',) or n.startswith(('garden-shrub', 'bed-cover', 'shrubs-')):
            bpy.data.objects.remove(o); gone += 1; continue
        if f in ('olive-tree.glb', 'palm.glb', 'cypress.glb') and o.type == 'MESH':
            p = o.matrix_world.translation
            trees.setdefault(f, []).append((o.data, o.matrix_world.to_scale()[0]))
            if X0 - 1 <= p.x <= X1 + 1 and Y0 - 1 <= p.y <= Y1 + 1:
                bpy.data.objects.remove(o); gone += 1
    log['removed objects'] = gone
    # one mesh per tree kind, at the median scale the old placement used
    out = {}
    for f, lst in trees.items():
        lst.sort(key=lambda t: t[1]); me, sc = lst[len(lst) // 2]
        zmin = min(v.co.z for v in me.vertices)
        out[f.split('.')[0].replace('-tree', '')] = (me, sc, zmin)
    return out

# ================================================================================== the ground ==
def ground_materials():
    m = {}
    m['paving'] = S.pbr(S.material('ground-paving'), 'patio_tiles', (0.98, 0.97, 0.94), rough=(1.0, 0.0), nor=0.9, height=0.25, var=0.07, sat=0.4)
    m['drive'] = S.pbr(S.material('ground-drive'), 'clean_asphalt', (0.85, 0.85, 0.85), rough=(1.0, 0.0), nor=0.8, var=0.08)
    m['lawn'] = S.pbr(S.material('ground-lawn'), 'leafy_grass', (0.80, 0.95, 0.70), rough=(1.0, 0.1), nor=1.0, var=0.10, size=1.6)
    m['mulch'] = S.pbr(S.material('ground-mulch'), 'wood_chips', (0.80, 0.74, 0.68), rough=(1.0, 0.0), nor=1.0, var=0.08, size=1.4)
    # ochre gravel at a natural albedo (~0.3): a pale stone in full sun reads as snow
    m['gravel'] = S.pbr(S.material('ground-gravel'), 'sandy_gravel', (0.62, 0.55, 0.45), rough=(1.0, 0.0), nor=1.3, var=0.14, sat=0.9)
    # the boundary and garden walls: a warm render, not the buildings' white, so the walls sit back in the garden
    wall = bpy.data.materials.get('render__site')
    if wall: S.pbr(wall, 'white_stucco_02', (0.80, 0.73, 0.62), rough=(1.0, 0.05), nor=0.8, var=0.08)
    m['edge'] = S.flat(S.material('ground-steel-edge'), (0.10, 0.06, 0.035), rough=0.6, metal=0.4)
    return m

def prism(bm, poly, z0, z1):
    bot = [bm.verts.new((x, y, z0)) for x, y in poly]
    top = [bm.verts.new((x, y, z1)) for x, y in poly]
    bm.faces.new(top); bm.faces.new(bot[::-1])
    for i in range(len(poly)):
        j = (i + 1) % len(poly)
        bm.faces.new((bot[i], bot[j], top[j], top[i]))

def build_ground(Z, log):
    col = bpy.data.collections.get('site-ground') or bpy.data.collections.new('site-ground')
    if col.name not in bpy.context.scene.collection.children: bpy.context.scene.collection.children.link(col)
    mats = ground_materials()
    pieces = partition(Z)
    counts = {}
    for kind in TOP:
        bm = bmesh.new()
        for k, p in pieces:
            if k == kind: prism(bm, p, BOTTOM, TOP[kind]); counts[kind] = counts.get(kind, 0) + 1
        if not counts.get(kind): bm.free(); continue
        me = bpy.data.meshes.new('ground-' + kind); bm.to_mesh(me); bm.free()
        me.materials.append(mats[kind])
        ob = bpy.data.objects.new('ground-' + kind, me); col.objects.link(ob)
    # steel edging round every lawn and bed as drawn (under paving it runs inside the slab, out of sight)
    bm = bmesh.new(); n = 0
    for kind, poly in Z:
        if kind not in ('lawn', 'mulch'): continue
        for i in range(len(poly)):
            a, b = Vector((*poly[i], 0)), Vector((*poly[(i + 1) % len(poly)], 0))
            d = b - a; L = d.length
            if L < 0.2: continue
            mid = (a + b) / 2; ang = math.atan2(d.y, d.x)
            bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((mid.x, mid.y, PLATEAU + 0.045)) @ Matrix.Rotation(ang, 4, 'Z')
                                  @ Matrix.Diagonal((L, 0.008, 0.09, 1)))
            n += 1
    me = bpy.data.meshes.new('ground-edge'); bm.to_mesh(me); bm.free(); me.materials.append(mats['edge'])
    col.objects.link(bpy.data.objects.new('ground-edge', me))
    log['ground pieces'] = counts; log['edge runs'] = n
    return col

# ==================================================================================== planting ==
class Garden:
    def __init__(self, Z, trees, lib, col, seed=11):
        self.Z, self.trees, self.lib, self.col = Z, trees, lib, col
        self.rng = random.Random(seed); self.grid = {}; self.count = {}
    def _cells(self, x, y, r):
        c = 3.0
        for i in range(int((x - r) // c), int((x + r) // c) + 1):
            for j in range(int((y - r) // c), int((y + r) // c) + 1): yield (i, j)
    def free(self, x, y, r, k=0.9):
        for cell in self._cells(x, y, r + 6):
            for (px, py, pr) in self.grid.get(cell, ()):
                if math.hypot(px - x, py - y) < (r + pr) * k: return False
        return True
    def ground(self, x, y, r, kinds):
        if zone_at(self.Z, x, y) not in kinds: return False
        for a in range(8):
            if zone_at(self.Z, x + r * math.cos(a * 0.785), y + r * math.sin(a * 0.785)) not in kinds: return False
        return True
    _rad = {}
    def footprint(self, me):
        """half the widest horizontal extent of a mesh: grass fans out well past its base, lavender spikes past its mound"""
        if me.name not in self._rad:
            xs = [v.co.x for v in me.vertices]; ys = [v.co.y for v in me.vertices]
            self._rad[me.name] = max(max(xs) - min(xs), max(ys) - min(ys)) / 2
        return self._rad[me.name]
    def put(self, kind, x, y, r, scale=1.0, rot=None, kinds=('gravel',), reach=None, k=0.9):
        """plant `kind` at x, y if its crown stands on `kinds` and clears its neighbours. Shrubs are spaced by their
        measured footprint (never closer than 0.62 of the two radii: touching, as a planting fills in, not inside
        one another)"""
        me = None if kind in self.trees else self.rng.choice(self.lib[kind])
        reach = reach if reach is not None else r * 0.8
        if me is not None:
            r = max(r, self.footprint(me) * scale); k = 0.64
        if not self.ground(x, y, reach, kinds) or not self.free(x, y, r, k): return False
        z = TOP[zone_at(self.Z, x, y)] - 0.03
        if kind in self.trees:
            tme, sc, zmin = self.trees[kind]; s = sc * scale
            ob = bpy.data.objects.new('pl-' + kind, tme)
            ob.matrix_world = Matrix.Translation((x, y, z - zmin * s)) @ Matrix.Rotation(rot if rot is not None else self.rng.random() * 6.283, 4, 'Z') @ Matrix.Scale(s, 4)
        else:
            ob = bpy.data.objects.new('pl-' + kind, me)
            ob.matrix_world = Matrix.Translation((x, y, z)) @ Matrix.Rotation(rot if rot is not None else self.rng.random() * 6.283, 4, 'Z') @ Matrix.Scale(scale, 4)
        ob['plant'] = kind; self.col.objects.link(ob)
        # a tree claims its trunk and root plate (1.2 m), not its whole crown: lavender may grow under an olive's edge
        for cell in self._cells(x, y, 0): self.grid.setdefault(cell, []).append((x, y, min(r, 1.2) if kind in self.trees else r))
        self.count[kind] = self.count.get(kind, 0) + 1
        return True

def plant(Z, trees, log):
    col = bpy.data.collections.get('planting') or bpy.data.collections.new('planting')
    if col.name not in bpy.context.scene.collection.children: bpy.context.scene.collection.children.link(col)
    lib = P.library(variants=4)
    G = Garden(Z, trees, lib, col); rng = G.rng
    soft = ('gravel', 'mulch', 'lawn')
    # ---- trees first: they set the structure
    for sx in (-1, 1):
        for y in (-33.5, -40.5, -54.5, -59.8):   # palm avenue on the sea axis
            G.put('palm', sx * 4.7, y, 1.6, rng.uniform(0.95, 1.1), kinds=soft, reach=0.5)
        for dx, dy in ((-19.0, -41.6), (-16.4, -43.2), (-20.2, -38.6)):  # a group of three on each sun lawn
            G.put('palm', sx * -dx if sx > 0 else dx, dy, 1.6, rng.uniform(0.85, 1.15), kinds=('lawn',), reach=0.5)
    for x in (-37.0, -15.5):                     # either side of the north entrance
        G.put('palm', x, 62.4, 1.4, 1.05, kinds=('mulch', 'gravel'), reach=0.4)
    for x in (-6.6, 6.6):                        # cypresses framing the beach gate
        G.put('cypress', x, -62.6, 0.7, 1.05, kinds=('mulch',), reach=0.3)
    for x in [v * 4.0 for v in range(-21, -9)] + [v * 4.0 for v in range(13, 22)]:  # north wall screen
        G.put('cypress', x, 62.6, 0.7, rng.uniform(0.9, 1.05), kinds=('mulch',), reach=0.3)
    for x in (-55.6, -47.4, 47.4, 55.6):         # pairs at the walks to A and C
        G.put('cypress', x, 26.8, 0.7, 1.0, kinds=('gravel',), reach=0.3)
    groves = [(-85, -60, -25, -26, 9.0), (25, -60, 85, -26, 9.0), (-85, 16, -42, 58, 10.0), (56, 16, 85, 58, 10.0)]
    olives = []
    for (gx0, gy0, gx1, gy1, sp) in groves:     # staggered grid, loosely: an old grove, not a car park
        row = 0; y = gy0 + sp / 2
        while y < gy1:
            x = gx0 + sp / 2 + (sp / 2 if row % 2 else 0)
            while x < gx1:
                px, py = x + rng.uniform(-2.0, 2.0), y + rng.uniform(-1.8, 1.8)
                if rng.random() < 0.12: x += sp; continue  # gaps: an old grove has lost trees
                if G.put('olive', px, py, 3.2, rng.uniform(0.85, 1.15), kinds=('gravel',), reach=2.2, k=0.75): olives.append((px, py))
                x += sp
            y += sp * 0.87; row += 1
    # ---- lavender drifts between the olives (south gardens), grass tufts at their ends
    for (gx0, gy0, gx1, gy1, sp) in groves[:2]:
        y = gy0 + sp * 0.9
        while y < gy1:
            x = gx0 + sp * 0.2
            while x < gx1:
                cx, cy = x + rng.uniform(-1.5, 1.5), y + rng.uniform(-1.0, 1.0)
                a, b, ang = rng.uniform(2.6, 3.8), rng.uniform(0.9, 1.3), rng.uniform(-0.3, 0.3)
                ca, sa = math.cos(ang), math.sin(ang)
                hx = 0.72; hy = hx * 0.866
                j = -int(b / hy) - 1
                while j * hy <= b + hy:
                    i = -int(a / hx) - 1
                    while i * hx <= a + hx:
                        u = i * hx + (hx / 2 if j % 2 else 0); v = j * hy
                        if (u / a) ** 2 + (v / b) ** 2 <= 1:
                            G.put('lavender', cx + u * ca - v * sa + rng.uniform(-0.06, 0.06), cy + u * sa + v * ca + rng.uniform(-0.06, 0.06),
                                  0.36, rng.uniform(0.9, 1.1), kinds=('gravel',), k=0.95)
                        i += 1
                    j += 1
                for e in (-1, 1):  # grasses where the drift ends
                    ex, ey = cx + e * (a + 0.6) * ca, cy + e * (a + 0.6) * sa
                    for t in range(rng.randint(3, 5)):
                        G.put('grass', ex + rng.uniform(-0.7, 0.7), ey + rng.uniform(-0.6, 0.6), 0.38, rng.uniform(0.85, 1.15), kinds=('gravel',), k=0.9)
                x += sp * 1.05
            y += sp * 0.87
    # ---- north gardens: rosemary and grass drifts, agave accents
    for (gx0, gy0, gx1, gy1, sp) in groves[2:]:
        for _ in range(int((gx1 - gx0) * (gy1 - gy0) / 18)):
            x, y = rng.uniform(gx0, gx1), rng.uniform(gy0, gy1)
            kind = rng.choice(('rosemary', 'rosemary', 'grass', 'grass', 'lavender'))
            for t in range(rng.randint(3, 6)):
                G.put(kind, x + rng.uniform(-1.4, 1.4), y + rng.uniform(-1.0, 1.0), 0.5 if kind == 'rosemary' else 0.38,
                      rng.uniform(0.85, 1.15), kinds=('gravel',), k=0.95)
    for (x, y) in ((-66.0, 36.0), (66.0, 36.0), (46.5, -37.0), (25.8, -12.5), (-25.8, -32.5)):
        for t in range(3):
            G.put('agave', x + rng.uniform(-1.2, 1.2), y + rng.uniform(-1.2, 1.2), 0.65, rng.uniform(0.8, 1.1), kinds=('gravel',), k=0.95)
    # ---- the beds round each building: clipped evergreen balls with grasses between, along the bed's centre line
    for b in BUILDINGS:
        ring = plinth(b, 2.75)
        for i in range(4):
            a, c = Vector((*ring[i], 0)), Vector((*ring[(i + 1) % 4], 0))
            L = (c - a).length; nstep = int(L / 1.6)
            for s in range(nstep):
                p = a.lerp(c, (s + 0.5) / nstep)
                if s % 3 == 2: G.put('grass', p.x, p.y, 0.38, rng.uniform(0.9, 1.1), kinds=('mulch',), reach=0.3)
                else: G.put('ball', p.x, p.y, 0.5, rng.uniform(0.85, 1.05), kinds=('mulch',), reach=0.3)
    # ---- along the walls: rosemary and grasses alternating, the sea wall softened from the beach
    for (x0, y0, x1, y1) in ((X0 + 1, -62.6, X1 - 1, -62.6), (X0 + 1, 62.6, X1 - 1, 62.6), (-86.6, -60, -86.6, 60), (86.6, -60, 86.6, 60)):
        L = math.hypot(x1 - x0, y1 - y0); nstep = int(L / 1.25)
        for s in range(nstep):
            t = (s + 0.5) / nstep; x, y = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
            G.put('rosemary' if s % 2 == 0 else 'grass', x, y, 0.5, rng.uniform(0.85, 1.1), kinds=('mulch',), reach=0.3, k=0.85)
    log['planting'] = G.count
    return col

def apply(scene, log):
    trees = clear_old(log)
    Z = plan()
    build_ground(Z, log)
    plant(Z, trees, log)
