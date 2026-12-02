"""
Lumaral Residences: the scenery around the residences, after aerial views of the Costa del Sol hills (Estepona,
Casares, Mijas). The plants follow the ground instead of a uniform scatter.

  blender -b blender/out/lumaral.blend -P blender/scenery.py -- [--save] [--preview view,view...] [--out DIR]

- Umbrella and Aleppo pines in stands: dense in the gullies and on north-facing slopes, thinning to lone trees on
  the dry south faces, none on the bare ridges; pine groves on the coastal flats either side of the residences.
  Wild olives (acebuche) on the lower slopes.
- Garrigue (lentisk, broom, rosemary) in patches between the stands, sparse on the crests; low dune scrub on the
  flat between the residences and the beach (nothing tall there: it is the hero's foreground).
- Limestone outcrops in clusters on steep, convex ground.
- The ground's colours from the same fields: dry golden grass on the open slopes, greener in the gullies, dark
  needle litter under the stands, red-brown soil higher up, pale rock on the ridges.
- The sea: turquoise over the sand at the shore, deepening to the open sea's blue, with a thin line of surf.
- Every plant beyond the live radius gets 'far' = 1: the web export leaves it out of the live instances, and the
  terrain's aerial textures (export_web.py terrain --ortho) carry it instead.
Kept from build_world.py: the terraced olive groves with their dry-stone walls, the garden olives and the site.
"""
import bpy, math, os, sys, time
import numpy as np
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def opt(name, default):
    return argv[argv.index(name) + 1] if name in argv else default
SAVE = '--save' in argv
PREVIEW = [v for v in opt('--preview', '').split(',') if v]
OUTDIR = opt('--out', os.path.join(ROOT, 'blender', 'diag'))
scene = bpy.context.scene
T0 = time.time()
def log(*a): print(f'[{time.time() - T0:6.1f}s]', *a, flush=True)
def B(x, y, z): return Vector((x, -z, y))  # three.js -> Blender
def sm(a, b, x):
    t = np.clip((np.asarray(x, dtype=float) - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def srgb(h):
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)

# ===================================================================== the ground as height fields ==
# the terrain mesh is build_world.build_terrain's grid: N + 1 rows (three.js z) by N + 1 columns (x), cubic spacing
N, S, A = 560, 1800.0, 0.25
terr = bpy.data.objects['terrain']
assert terr.matrix_world == Matrix.Identity(4), 'terrain is expected untransformed'
tco = np.empty(len(terr.data.vertices) * 3, np.float32); terr.data.vertices.foreach_get('co', tco)
tco = tco.reshape(N + 1, N + 1, 3)
g = S * (A * np.linspace(-1, 1, N + 1) + (1 - A) * np.linspace(-1, 1, N + 1) ** 3)
assert np.allclose(tco[0, :, 0], g, atol=0.05) and np.allclose(-tco[:, 0, 1], g, atol=0.05), 'terrain grid changed'
HV = tco[..., 2].astype(np.float64)
def height(x, z):
    x = np.asarray(x, dtype=float); z = np.asarray(z, dtype=float)
    ix = np.clip(np.searchsorted(g, x) - 1, 0, N - 1); iz = np.clip(np.searchsorted(g, z) - 1, 0, N - 1)
    fx = np.clip((x - g[ix]) / (g[ix + 1] - g[ix]), 0, 1); fz = np.clip((z - g[iz]) / (g[iz + 1] - g[iz]), 0, 1)
    return (HV[iz, ix] * (1 - fx) + HV[iz, ix + 1] * fx) * (1 - fz) + (HV[iz + 1, ix] * (1 - fx) + HV[iz + 1, ix + 1] * fx) * fz
def coast_z(x):  # build_world.coast_z: the shoreline (three.js z) at x
    ax = np.abs(x)
    return 150 + 26 * np.sin(x * 0.0021 + 0.4) + 10 * np.sin(x * 0.0063 + 1.3) + 4 * np.sin(x * 0.017) + sm(430, 1150, ax) * 820

DX = 4.0
xs = np.arange(-1700, 1700 + DX, DX); zs = np.arange(-1780, 980 + DX, DX)
X, Z = np.meshgrid(xs, zs)
H = height(X, Z)
Hz, Hx = np.gradient(H, DX)
slope = np.hypot(Hx, Hz)
north = np.where(slope > 1e-4, Hz / np.maximum(slope, 1e-4), 0.0)  # +1: the ground falls away to the north (-z)
nf = np.clip(north, 0, 1) * sm(0.04, 0.2, slope)
sf = np.clip(-north, 0, 1) * sm(0.04, 0.2, slope)
def blur(a, r):
    k = 2 * r + 1
    p = np.pad(a, r, mode='edge')
    c = np.vstack([np.zeros((1, p.shape[1])), p.cumsum(0)]); a1 = (c[k:] - c[:-k]) / k
    c = np.hstack([np.zeros((a1.shape[0], 1)), a1.cumsum(1)]); return (c[:, k:] - c[:, :-k]) / k
C1 = blur(H, 5) - H; C2 = blur(H, 14) - H  # > 0: hollow (a gully), < 0: a crest
gully = np.clip(np.clip(C1 / 2.5, 0, 1) * 0.6 + np.clip(C2 / 7, 0, 1) * 0.7, 0, 1)
ridge = np.clip(np.clip(-C1 / 2.5, 0, 1) * 0.5 + np.clip(-C2 / 7, 0, 1) * 0.7, 0, 1)
dcoast = coast_z(X) - Z

def vnoise(cell, seed):
    """smooth value noise on the field grid, features of `cell` grid steps"""
    rng = np.random.default_rng(seed)
    G = rng.random((int(X.shape[0] / cell) + 3, int(X.shape[1] / cell) + 3))
    y = np.arange(X.shape[0]) / cell + rng.random(); x = np.arange(X.shape[1]) / cell + rng.random()
    iy = y.astype(int); ix = x.astype(int); fy = sm(0, 1, y - iy)[:, None]; fx = sm(0, 1, x - ix)[None, :]
    a = G[iy][:, ix]; b = G[iy][:, ix + 1]; c = G[iy + 1][:, ix]; d = G[iy + 1][:, ix + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
def fbm(cell, seed, octaves=4):
    s, w, tot = 0.0, 1.0, 0.0
    for o in range(octaves):
        s = s + vnoise(max(1.0, cell / 2 ** o), seed + o * 101) * w; tot += w; w *= 0.5
    return s / tot
n_big, n_mid, n_small, n_soil = fbm(25, 11), fbm(10, 23), fbm(4, 37), fbm(50, 53)

# where nothing of this grows: the residences, the beach, the sea
sx = np.maximum(np.abs(X) - 130, 0); sz = np.maximum(np.maximum(Z - 85, -160 - Z), 0)
site_soft = 1 - sm(0, 25, np.hypot(sx, sz))
land = sm(55, 80, dcoast) * (1 - site_soft) * (H > 0.5)
dune = sm(55, 70, dcoast) * (1 - sm(150, 230, dcoast)) * (H < 16)        # the coastal flat
front = dune * (1 - sm(180, 240, np.abs(X))) * sm(2, 8, np.hypot(sx, sz))  # ... in front of the residences, up to their wall
def sample(F, x, z):
    fx = np.clip((np.asarray(x) - xs[0]) / DX, 0, len(xs) - 1.001); fz = np.clip((np.asarray(z) - zs[0]) / DX, 0, len(zs) - 1.001)
    ix = fx.astype(int); iz = fz.astype(int); tx = fx - ix; tz = fz - iz
    return (F[iz, ix] * (1 - tx) + F[iz, ix + 1] * tx) * (1 - tz) + (F[iz + 1, ix] * (1 - tx) + F[iz + 1, ix + 1] * tx) * tz

# ---- the vegetation fields (0..1)
w = (0.10 + 0.75 * gully + 0.45 * nf - 0.35 * sf - 0.55 * ridge + 0.2 * sm(40, 200, H)
     + (n_big - 0.5) * 0.9 + (n_mid - 0.5) * 0.3)
stands = sm(0.3, 0.62, w) * land * (1 - front) * (1 - sm(0.8, 1.1, slope))
groves = dune * sm(200, 260, np.abs(X)) * sm(0.5, 0.7, n_big)             # coastal pine groves, either side
# lone trees are rare and come in loose groups (a few seedlings round an old tree), never an even scatter
lone = 0.012 * land * (1 - 0.8 * ridge) * (1 - front) * sm(0.55, 0.75, n_mid)
p_tree = np.clip(stands * 0.85 + lone + groves * 0.55, 0, 0.92)
# garrigue / maquis: the hills' main cover, in big patches (40-50 % of the open ground), sparse on the crests
gar = 0.3 + 0.7 * (n_mid - 0.5) + 0.3 * gully - 0.25 * ridge + 0.15 * nf + 0.25 * (n_small - 0.5)
patches = sm(0.2, 0.45, gar) * land * (1 - 0.7 * stands) * (1 - front)
p_shrub = np.clip(patches * 0.45 + 0.01 * land, 0, 0.8)
# the coastal flat in front of the residences: a protected dune, densely grown with low retama and lentisk
p_dune = np.clip(front * (0.55 + 0.3 * sm(0.3, 0.6, n_mid)), 0, 0.85)
rocky = np.clip(0.8 * ridge + sm(0.3, 0.75, slope) + 0.3 * sm(120, 280, H) - 0.3 * stands, 0, 1) * land * (1 - front)
p_rock = sm(0.45, 0.9, rocky * (0.6 + 0.8 * n_mid)) * 0.55
log('fields', X.shape, 'land %.0f ha' % (land.sum() * DX * DX / 1e4), 'stands %.0f ha' % (stands.sum() * DX * DX / 1e4))

# ============================================================================== remove the old scatter ==
veg = bpy.data.collections['vegetation']
OLD = ('maquis', 'hill-tree', 'plain-shrub', 'plain-olive', 'rock', 'pine', 'wild-olive', 'garrigue', 'dune-scrub', 'outcrop')
old = [o for o in veg.objects if o.name.split('.')[0] in OLD]
bpy.data.batch_remove(old)
far_old = [o for o in veg.objects if o.name.startswith('far-')]  # a previous run's instancers
bpy.data.batch_remove(far_old)
for ng in [n for n in bpy.data.node_groups if n.name.startswith('far-')]: bpy.data.node_groups.remove(ng)
log('removed', len(old), 'old plants and rocks,', len(far_old), 'instancers')

# ============================================================================== the models ==
olive = next(o.data for o in bpy.data.objects if o.name.startswith(('grove-olive', 'garden-olive')))
shrub = bpy.data.meshes.get('shrub')  # build_world's; gone from a saved world once nothing uses it (shrub-lo is kept)
rock_me = bpy.data.meshes['rock']
# the scrub: the shrub model decimated to ~6 % (45k triangles). Looks the same from a few metres on, and thousands of
# 1.4M-triangle crowns near a camera are what makes Cycles crawl
shrub_lo = bpy.data.meshes.get('shrub-lo')
if shrub_lo is None:
    tmp = bpy.data.objects.new('tmp-decimate', shrub); scene.collection.objects.link(tmp)
    md = tmp.modifiers.new('d', 'DECIMATE'); md.ratio = 0.06
    shrub_lo = bpy.data.meshes.new_from_object(tmp.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    shrub_lo.name = 'shrub-lo'; bpy.data.objects.remove(tmp)
shrub_lo.use_fake_user = True  # kept in the saved world even if a re-run momentarily leaves it unused
oco = np.empty(len(olive.vertices) * 3); olive.vertices.foreach_get('co', oco); oco = oco.reshape(-1, 3)
olo, ohi = oco.min(0), oco.max(0)
OLIVE_H = ohi[2] - olo[2]

def tinted(me, name, c0, c1):
    """a copy of the olive's materials with a per-instance colour ramp multiplied into the leaf texture (as the
    shrub); 'orig_mats' lets the web export ship the untinted materials with the ramp as the instance tint"""
    me['orig_mats'] = [m.name for m in olive.materials if m]
    for i, sm_ in enumerate(me.materials):
        mm = sm_.copy(); mm.name = f'{name}-{i}'
        nt = mm.node_tree
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if bsdf is not None and bsdf.inputs['Base Color'].is_linked:
            src = bsdf.inputs['Base Color'].links[0].from_socket
            info = nt.nodes.new('ShaderNodeObjectInfo'); ramp = nt.nodes.new('ShaderNodeValToRGB')
            ramp.color_ramp.elements[0].color = (*c0, 1); ramp.color_ramp.elements[1].color = (*c1, 1)
            nt.links.new(info.outputs['Random'], ramp.inputs['Fac'])
            mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs['Factor'].default_value = 1
            nt.links.new(src, mx.inputs['A']); nt.links.new(ramp.outputs['Color'], mx.inputs['B'])
            nt.links.new(mx.outputs['Result'], bsdf.inputs['Base Color'])
        me.materials[i] = mm

# umbrella pine: the olive reshaped. Tall bare trunk to ~64 % of the height, then a wide, flat crown; the olive's low
# branches join the underside of the crown. Normalised: 1 unit tall, crown ~0.95 wide.
pine = bpy.data.meshes.get('tree-pine'); new_pine = pine is None
if new_pine: pine = olive.copy(); pine.name = 'tree-pine'
if True:  # the shape is recomputed on every run (re-runs on a saved world pick up changes)
    co = oco.copy()
    c = (olo + ohi) / 2; R = max(ohi[0] - olo[0], ohi[1] - olo[1]) / 2
    zn = (co[:, 2] - olo[2]) / OLIVE_H; xy = (co[:, :2] - c[:2]) / R; r = np.hypot(xy[:, 0], xy[:, 1])
    # a mature Aleppo / stone pine: clear trunk to ~44 %, then a full, rounded crown, widest low down
    C0 = 0.42
    trunk = (zn < C0) & (r < 0.12)
    t = np.where(zn >= C0, 0.15 + 0.85 * (zn - C0) / (1 - C0), zn / C0 * 0.15)
    znew = np.where(trunk, zn / C0 * 0.44, 0.44 + t * 0.55)
    sxy = np.where(trunk, 0.34, 0.42 * (1.0 + 0.18 * (1 - t)))
    lean = 0.035 * znew ** 2
    out = np.stack([xy[:, 0] * sxy + lean, xy[:, 1] * sxy, znew], 1)
    pine.vertices.foreach_set('co', out.astype(np.float32).ravel()); pine.update()
    if new_pine: tinted(pine, 'pine', (0.40, 0.54, 0.34), (0.54, 0.63, 0.41))
log('models: olive %.2f units tall, pine %d vertices' % (OLIVE_H, len(pine.vertices)))

# Proxies for the plants far from every camera: a lumpy, solid crown (+ trunk) with a clumped-leaf shader, ~1.3k
# triangles and no alpha. The real models' see-through leaf cards are what makes Cycles slow here: under the low
# evening sun every shadow ray grazes across the hills through thousands of crowns, testing each leaf's texture.
import bmesh
from mathutils import noise as mnoise
FOLIAGE = (0.13, 0.16, 0.085); BARK = (0.20, 0.16, 0.12)  # the olive model's averages (linear), as the web's far level
def proxy_mat(name, base, tint):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    bsdf.inputs['Roughness'].default_value = 0.85
    tc = nt.nodes.new('ShaderNodeTexCoord')
    vor = nt.nodes.new('ShaderNodeTexVoronoi'); vor.inputs['Scale'].default_value = 7.0  # leaf clumps
    nz = nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 3.0; nz.inputs['Detail'].default_value = 6.0
    for n in (vor, nz): nt.links.new(tc.outputs['Object'], n.inputs['Vector'])
    def mul(a, b):
        n = nt.nodes.new('ShaderNodeMix'); n.data_type = 'RGBA'; n.blend_type = 'MULTIPLY'; n.inputs['Factor'].default_value = 1
        for i, v in ((6, a), (7, b)):
            if isinstance(v, tuple): n.inputs[i].default_value = (*v, 1)
            else: nt.links.new(v, n.inputs[i])
        return n.outputs[2]
    def rng_(v, a, b):
        n = nt.nodes.new('ShaderNodeMapRange'); n.inputs['To Min'].default_value = a; n.inputs['To Max'].default_value = b
        nt.links.new(v, n.inputs['Value']); c = nt.nodes.new('ShaderNodeCombineColor')
        for k in ('Red', 'Green', 'Blue'): nt.links.new(n.outputs['Result'], c.inputs[k])
        return c.outputs['Color']
    col = mul(base, rng_(vor.outputs['Distance'], 1.25, 0.55))     # lit clump tops, dark hollows
    col = mul(col, rng_(nz.outputs['Fac'], 0.75, 1.2))
    if tint:
        info = nt.nodes.new('ShaderNodeObjectInfo'); ramp = nt.nodes.new('ShaderNodeValToRGB')
        ramp.color_ramp.elements[0].color = (*tint[0], 1); ramp.color_ramp.elements[1].color = (*tint[1], 1)
        nt.links.new(info.outputs['Random'], ramp.inputs['Fac']); col = mul(col, ramp.outputs['Color'])
    nt.links.new(col, bsdf.inputs['Base Color'])  # (no bump: three Voronoi lookups per hit, invisible at this range)
    return m
def proxy_mesh(name, centre, radii, trunk, mat, seed, sub=2):
    """crown: an ellipsoid (centre, radii), bottom flattened, noise-lumped; trunk: (top z, radius) or None"""
    old = bpy.data.meshes.get(name)
    if old: bpy.data.meshes.remove(old)
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1.0)
    off = Vector((seed * 3.1, seed * 1.7, seed * 2.3))
    for v in bm.verts:
        n = v.co.normalized(); k = 1 + 0.16 * mnoise.noise(n * 2.1 + off) + 0.07 * mnoise.noise(n * 5.3 + off)
        p = n * k; v.co = Vector((centre[0] + p.x * radii[0], centre[1] + p.y * radii[1], centre[2] + max(p.z, -0.6) * radii[2]))
    if trunk:
        top, r = trunk
        bmesh.ops.create_cone(bm, cap_ends=False, segments=8, radius1=r * 1.3, radius2=r, depth=top,
                              matrix=Matrix.Translation((centre[0], centre[1], top / 2)))
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = True
    me.materials.append(mat)
    if trunk:
        bark = bpy.data.materials.get('proxy-bark') or proxy_mat('proxy-bark', BARK, None)
        me.materials.append(bark)
        for p in me.polygons: p.material_index = 1 if p.center.z < trunk[0] - 0.02 and math.hypot(p.center.x - centre[0], p.center.y - centre[1]) < trunk[1] * 2 else 0
    return me
oc = (olo + ohi) / 2; oR = max(ohi[0] - olo[0], ohi[1] - olo[1]) / 2
PROXY = {
    'pine': proxy_mesh('proxy-pine', (0, 0, 0.73), (0.45, 0.45, 0.27), (0.6, 0.022),
                       proxy_mat('proxy-pine', FOLIAGE, ((0.40, 0.54, 0.34), (0.54, 0.63, 0.41))), 1),
    'wild-olive': proxy_mesh('proxy-olive', (oc[0], oc[1], olo[2] + 0.66 * OLIVE_H), (oR * 0.9, oR * 0.9, 0.32 * OLIVE_H),
                             (olo[2] + 0.45 * OLIVE_H, 0.05 * oR), proxy_mat('proxy-olive', FOLIAGE, None), 2),
    'garrigue': proxy_mesh('proxy-garrigue', (0, 0, 0.05), (0.95, 0.95, 0.85), None,
                           proxy_mat('proxy-garrigue', FOLIAGE, ((0.55, 0.70, 0.42), (0.85, 0.82, 0.60))), 3, sub=1),
}
PROXY_R = {'pine': 650, 'wild-olive': 650, 'garrigue': 450}  # beyond this (from the residences): the proxy
DROP_R = {'garrigue': 900}  # beyond this the ground's maquis colour carries the scrub alone

# ============================================================================== placement ==
import json
W = json.load(open(os.path.join(ROOT, 'blender', 'data', 'world.json'), encoding='utf8'))
road_pts = [(p[0], p[2]) for p in W['road']]
ROAD = KDTree(len(road_pts))
for i, (x, z) in enumerate(road_pts): ROAD.insert((x, z, 0), i)
ROAD.balance()
KEEP = []  # the terraced groves and their walls (Blender -> three.js x, z)
for o in veg.objects:
    if o.name.startswith('grove-olive'): KEEP.append((o.matrix_world.translation.x, -o.matrix_world.translation.y, 4.5))
walls = bpy.data.objects.get('terrace-walls')
if walls:
    wco = np.empty(len(walls.data.vertices) * 3); walls.data.vertices.foreach_get('co', wco); wco = wco.reshape(-1, 3)[::2]
    KEEP += [(v[0], -v[1], 2.5) for v in wco]
KT = KDTree(len(KEEP))
for i, (x, z, _) in enumerate(KEEP): KT.insert((x, z, 0), i)
KT.balance()
def clear(x, z, road_pad):
    if ROAD.find((x, z, 0))[2] < road_pad: return False
    if abs(x) < 10 and z > 60: return False  # the path to the beach gate
    hit = KT.find((x, z, 0))
    return hit[1] is None or hit[2] > KEEP[hit[1]][2]

def scatter(spacing, P, seed):
    rng = np.random.default_rng(seed)
    gx = np.arange(xs[0], xs[-1] - spacing, spacing); gz = np.arange(zs[0], zs[-1] - spacing, spacing)
    PX, PZ = np.meshgrid(gx, gz)
    PX = PX.ravel() + rng.random(PX.size) * spacing; PZ = PZ.ravel() + rng.random(PZ.size) * spacing
    keep = rng.random(PX.size) < sample(P, PX, PZ)
    return PX[keep], PZ[keep], rng

LIVE_C = (0.0, -40.0)
def live_dist(x, z): return math.hypot(x - LIVE_C[0], (z - LIVE_C[1]) * 1.1)
counts = {}
FAR = {}  # name -> (mesh, [location], [rotation], [scale]): one Geometry Nodes instancer per kind
def put(name, me, x, z, loc, rot, scl, live_r, rng):
    """a plant: an object of its own near the residences (the web export makes it a live instance); further out,
    a point of the kind's instancer (Cycles syncs 100k instances from one object in seconds, 100k objects not)"""
    d = live_dist(x, z)
    if name in DROP_R and d > DROP_R[name] + (rng.random() - 0.5) * 120: return None
    far = d > live_r + (rng.random() - 0.5) * live_r * 0.25
    k = counts.setdefault(name, [0, 0]); k[0] += 1; k[1] += 0 if far else 1
    if far:
        key = name
        if name in PROXY and d > PROXY_R[name] + (rng.random() - 0.5) * 80: key = name + '-proxy'; me = PROXY[name]
        f = FAR.setdefault(key, (me, [], [], [])); f[1].append(tuple(loc)); f[2].append(rot); f[3].append(scl); return None
    o = bpy.data.objects.new(name, me); veg.objects.link(o)
    o.matrix_world = Matrix.Translation(loc) @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Diagonal((*scl, 1))
    return o

def far_instancer(name, me, locs, rots, scls):
    pts = bpy.data.meshes.new(name + '-points')
    pts.vertices.add(len(locs)); pts.vertices.foreach_set('co', np.array(locs, np.float32).ravel())
    for att, vals in (('rot', rots), ('scl', scls)):
        a = pts.attributes.new(att, 'FLOAT_VECTOR', 'POINT'); a.data.foreach_set('vector', np.array(vals, np.float32).ravel())
    ob = bpy.data.objects.new('far-' + name, pts); veg.objects.link(ob); ob['far'] = 1
    proto = bpy.data.objects.new('far-' + name + '-proto', me); veg.objects.link(proto); proto['far'] = 1
    proto.location = (0, 0, -3000)  # the instancer reads it in its own space; the object itself stays out of sight
    ng = bpy.data.node_groups.new('far-' + name, 'GeometryNodeTree')
    ng.interface.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    ng.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    gi = ng.nodes.new('NodeGroupInput'); go = ng.nodes.new('NodeGroupOutput')
    iop = ng.nodes.new('GeometryNodeInstanceOnPoints')
    oi = ng.nodes.new('GeometryNodeObjectInfo'); oi.inputs['Object'].default_value = proto; oi.transform_space = 'ORIGINAL'
    na = {}
    for att in ('rot', 'scl'):
        n = ng.nodes.new('GeometryNodeInputNamedAttribute'); n.data_type = 'FLOAT_VECTOR'; n.inputs['Name'].default_value = att; na[att] = n
    ng.links.new(gi.outputs[0], iop.inputs['Points']); ng.links.new(oi.outputs['Geometry'], iop.inputs['Instance'])
    ng.links.new(na['rot'].outputs['Attribute'], iop.inputs['Rotation']); ng.links.new(na['scl'].outputs['Attribute'], iop.inputs['Scale'])
    ng.links.new(iop.outputs['Instances'], go.inputs[0])
    md = ob.modifiers.new('instances', 'NODES'); md.node_group = ng
    return ob

# trees: pines in the stands and groves, wild olives lower down
tx_, tz_, rng = scatter(7.0, p_tree, 101)
pine_s = 1.0  # pine mesh is 1 unit tall
for x, z in zip(tx_, tz_):
    if not clear(x, z, 9.0): continue
    y = float(height(x, z)); st = float(sample(stands, x, z)); dn = float(sample(dune, x, z))
    if y < 70 and float(sample(dcoast, x, z)) < 650 and rng.random() < 0.42 and dn < 0.5:
        s = (3.6 + rng.random() * 2.6) / OLIVE_H
        put('wild-olive', olive, x, z, B(x, y - 0.15, z), (0.0, 0.0, rng.random() * 6.283), (s, s, s), 470, rng)
    else:
        h = (7.0 + rng.random() * 4.5) * (1 + 0.25 * st)
        wd = h * (0.75 + rng.random() * 0.3)
        put('pine', pine, x, z, B(x, y - 0.3, z), ((rng.random() - 0.5) * 0.08, 0.0, rng.random() * 6.283),
            (wd, wd * (0.9 + rng.random() * 0.2), h), 470, rng)
log('trees', {k: v for k, v in counts.items()})

# garrigue mounds (lentisk, broom: 1.5-5 m across)
sx_, sz_, rng = scatter(4.2, p_shrub, 202)
for x, z in zip(sx_, sz_):
    if not clear(x, z, 6.0) or float(sample(front, x, z)) > 0.5: continue
    y = float(height(x, z)); s = 0.6 + rng.random() ** 1.3 * 1.5
    put('garrigue', shrub_lo, x, z, B(x, y - 0.15 * s, z), (0.0, 0.0, rng.random() * 6.283),
        (s * 1.3, s * (1.0 + rng.random() * 0.4), s * (0.55 + rng.random() * 0.3)), 270, rng)
# the dune: low, close-grown mounds (0.8-3 m across, knee to waist high)
sx_, sz_, rng = scatter(2.5, p_dune, 212)
for x, z in zip(sx_, sz_):
    if not clear(x, z, 5.0): continue
    y = float(height(x, z)); s = 0.5 + rng.random() ** 1.4 * 0.9
    put('dune-scrub', shrub_lo, x, z, B(x, y - 0.2 * s, z), (0.0, 0.0, rng.random() * 6.283),
        (s * 1.4, s * (1.1 + rng.random() * 0.4), s * (0.45 + rng.random() * 0.25)), 10 ** 6, rng)
log('shrubs', {k: v for k, v in counts.items() if k in ('garrigue', 'dune-scrub')})

# outcrops: 3-9 boulders sharing one bedding tilt, part buried
cx_, cz_, rng = scatter(22.0, p_rock, 303)
for x0, z0 in zip(cx_, cz_):
    if not clear(x0, z0, 10.0): continue
    tilt = (rng.random() - 0.5) * 0.5; yaw = rng.random() * 6.283; big = 2.2 + rng.random() * 3.0
    for k in range(3 + int(rng.random() * 7)):
        a = rng.random() * 6.283; d = (rng.random() ** 0.7) * (3 + big * 1.6) * (0 if k == 0 else 1)
        x = x0 + math.cos(a) * d; z = z0 + math.sin(a) * d
        s = big if k == 0 else 0.6 + rng.random() * big * 0.6
        y = float(height(x, z))
        put('outcrop', rock_me, x, z, B(x, y - s * 0.3, z), (tilt, 0.0, yaw + (rng.random() - 0.5) * 0.6),
            (s * (0.9 + rng.random() * 0.7), s, s * (0.45 + rng.random() * 0.3)), 400, rng)
log('rocks', counts.get('outcrop'))
for name, (me, locs, rots, scls) in FAR.items(): far_instancer(name, me, locs, rots, scls)
log('far instancers', {k: len(v[1]) for k, v in FAR.items()})

# the terraced groves keep their olives: far ones leave the live scene too
for o in veg.objects:
    if o.name.startswith('grove-olive'):
        x, z = o.matrix_world.translation.x, -o.matrix_world.translation.y
        if live_dist(x, z) > 470: o['far'] = 1
        elif 'far' in o: del o['far']

# ============================================================================== the ground's colours ==
# seen from the air the cover is the texture: golden grass in the open, a dark mottled carpet of maquis, darker
# still under the pines
DRY, GREEN, MAQ, WOOD, RED, ROCK, DUNE, DUNEG = (srgb(h) for h in ('#b09360', '#7a7548', '#4f5435', '#3a3a26', '#8f5e3e', '#a59c8b', '#a9a37e', '#7b8459'))
lerp = lambda a, b, t: a + (b - a) * np.clip(t, 0, 1)[..., None]
col = lerp(np.broadcast_to(DRY, X.shape + (3,)), GREEN, gully * 0.7 + nf * 0.4)
col = lerp(col, MAQ, patches * (0.55 + 0.4 * n_small))
col = lerp(col, WOOD, stands * 0.85 + groves * 0.6)
col = lerp(col, lerp(np.broadcast_to(DUNE, X.shape + (3,)), DUNEG, 0.45 + 0.55 * sm(0.3, 0.6, n_mid)), front)
col = lerp(col, RED, sm(0.55, 0.8, n_soil) * sm(60, 160, H) * (1 - stands) * 0.7)
col = lerp(col, ROCK, np.clip(ridge * 0.7 + sm(0.35, 0.7, slope) * 0.6, 0, 1) * (0.5 + 0.5 * n_mid) * 0.8)
vx = tco[..., 0].ravel(); vz = -tco[..., 1].ravel()
wgt = np.clip(sample(land, vx, vz) + sample(dune, vx, vz), 0, 1)  # the hills and the coastal flat, not the beach or site
newc = np.stack([sample(col[..., i], vx, vz) for i in range(3)], 1)
ca = terr.data.color_attributes['Color']
cur = np.empty(len(ca.data) * 4, np.float32); ca.data.foreach_get('color', cur); cur = cur.reshape(-1, 4)
assert len(cur) == len(vx), 'terrain colours are expected per vertex'
if 'Color0' not in terr.data.attributes:  # keep build_world's colours, so re-runs start from them
    c0 = terr.data.attributes.new('Color0', 'FLOAT_COLOR', 'POINT'); c0.data.foreach_set('color', cur.ravel())
else:
    terr.data.attributes['Color0'].data.foreach_get('color', cur.ravel()); cur = cur.reshape(-1, 4)
cur[:, :3] = cur[:, :3] * (1 - wgt[:, None]) + newc * wgt[:, None]
ca.data.foreach_set('color', cur.ravel())
log('ground colours painted')

# ============================================================================== the sea ==
def sea_material():
    m = bpy.data.materials['sea']; nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    for n in [n for n in nt.nodes if n.get('shallows')]: nt.nodes.remove(n)
    def node(t, **kw):
        n = nt.nodes.new(t); n['shallows'] = 1
        for k, v in kw.items(): setattr(n, k, v)
        return n
    def math_(op, a, b=None):
        n = node('ShaderNodeMath', operation=op)
        for i, v in enumerate((a, b)):
            if v is None: continue
            if isinstance(v, (int, float)): n.inputs[i].default_value = v
            else: nt.links.new(v, n.inputs[i])
        return n.outputs[0]
    def smooth_(a, b, v):
        n = node('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP')
        n.inputs['From Min'].default_value = a; n.inputs['From Max'].default_value = b
        nt.links.new(v, n.inputs['Value']); return n.outputs['Result']
    geo = node('ShaderNodeNewGeometry'); sep = node('ShaderNodeSeparateXYZ'); nt.links.new(geo.outputs['Position'], sep.inputs[0])
    x = sep.outputs['X']
    s1 = math_('SINE', math_('ADD', math_('MULTIPLY', x, 0.0021), 0.4))
    s2 = math_('SINE', math_('ADD', math_('MULTIPLY', x, 0.0063), 1.3))
    s3 = math_('SINE', math_('MULTIPLY', x, 0.017))
    head = smooth_(430, 1150, math_('ABSOLUTE', x))
    cz = math_('ADD', math_('ADD', math_('MULTIPLY', s1, 26), math_('MULTIPLY', s2, 10)), math_('ADD', math_('MULTIPLY', s3, 4), math_('MULTIPLY', head, 820)))
    d = math_('ADD', math_('ADD', cz, 150), sep.outputs['Y'])          # coast_z(x) - z, z = -Blender y
    off = math_('MAXIMUM', math_('MULTIPLY', d, -1), 0)                 # metres offshore
    depth = math_('ADD', math_('MINIMUM', math_('MULTIPLY', off, 0.16), 26), 0.4)
    t = math_('SUBTRACT', 1, math_('EXPONENT', math_('DIVIDE', depth, -5.0)))
    ramp = node('ShaderNodeValToRGB'); nt.links.new(t, ramp.inputs['Fac'])
    el = ramp.color_ramp.elements
    el[0].position = 0.0; el[0].color = (0.075, 0.30, 0.29, 1)       # turquoise over the sand
    el[1].position = 1.0; el[1].color = (0.012, 0.075, 0.11, 1)      # the open sea
    e = el.new(0.45); e.color = (0.025, 0.15, 0.17, 1)               # teal
    # surf: a broken white line at the shore
    nz = node('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 0.35; nz.inputs['Detail'].default_value = 4
    nt.links.new(geo.outputs['Position'], nz.inputs['Vector'])
    foam = math_('MULTIPLY', math_('SUBTRACT', 1, smooth_(0.0, 3.5, off)), smooth_(0.42, 0.62, nz.outputs['Fac']))
    mx = node('ShaderNodeMix', data_type='RGBA'); mx.inputs['B'].default_value = (0.75, 0.78, 0.76, 1)
    nt.links.new(foam, mx.inputs['Factor']); nt.links.new(ramp.outputs['Color'], mx.inputs['A'])
    nt.links.new(mx.outputs['Result'], bsdf.inputs['Base Color'])
sea_material()
log('sea: shallows')

live = sum(v[1] for v in counts.values()); total = sum(v[0] for v in counts.values())
log(f'plants and rocks: {total} in the world, {live} live in the browser', {k: v for k, v in counts.items()})

# ============================================================================== preview, save ==
if PREVIEW:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for dt in ('OPTIX', 'CUDA', 'HIP', 'ONEAPI'):
        try:
            prefs.compute_device_type = dt; prefs.get_devices()
            if [d for d in prefs.devices if d.type == dt]:
                for d in prefs.devices: d.use = d.type == dt
                scene.cycles.device = 'GPU'; break
        except Exception: pass
    cams = {o['view']: o for o in bpy.data.objects if o.type == 'CAMERA' and 'view' in o}
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = 1920, 1080, 50
    scene.cycles.samples = int(opt('--samples', '32')); scene.cycles.use_denoising = True
    os.makedirs(OUTDIR, exist_ok=True)
    for v in PREVIEW:
        if v not in cams: log('no camera', v); continue
        scene.camera = cams[v]; scene.render.filepath = os.path.join(OUTDIR, f'scenery-{v}.png')
        t = time.time(); bpy.ops.render.render(write_still=True); log('preview', v, f'{time.time() - t:.0f}s')
if SAVE:
    bpy.ops.wm.save_mainfile(); log('saved', bpy.data.filepath)
