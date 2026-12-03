"""
Lumaral Residences: the master scene itself, exported for the browser with its Cycles light baked in.

  blender -b blender/out/master.blend -P blender/export_scene.py -- [steps...] [--test] [--samples N] [group=a,b] [kinds=N]
  steps: lut static terrain plants sky (default: all, in that order; the sky goes last, see below)
  then:  node scripts/publish-scene.mjs   (meshopt, WebP -> public/scene/)

Nothing is re-made for the web: the geometry, the materials' colours and textures and the light are the master
scene's, and Cycles computes the light. The browser only multiplies what Cycles baked and puts it through
Blender's own view transform.
- Buildings, site, walls, small parts: glass and water come off (drawn live), the faces no camera of the tour can
  see are dropped (the web model has many boxed-in and doubled faces), the rest is unwrapped into atlases and
  baked in three maps: the diffuse colour (sharp), the diffuse light, direct + indirect (half size), and the
  rest of the light that leaves the surface, emission + gloss seen head-on (half size; metals are all gloss).
  radiance = colour x light + rest.
  The finishes made from a PBR photo (shading.pbr: render, stone, paving, timber, asphalt, lawn...) keep the photo
  itself: the original diff.jpg is shipped as it is (textures/), and the browser projects it exactly as Cycles'
  BOX projection does (same object space, mapping, blend and saturation). Their colour bake is made with the photo
  swapped for white, so it holds only what the material adds to it (tint, slow variation); the browser multiplies.
- Textured plants and props: their colour is the source model's own base-colour image, byte for byte (from
  blender/models/<file>, as lookdev scales some down in the master scene), when the material shows that image
  unchanged; otherwise Cycles bakes the material's colour at the image's own size.
- Terrain and sea: Cycles renders the ground straight down (orthographic: the whole terrain, the bay, the site)
  with everything the browser draws in 3D hidden from the camera but still casting its shadows and bounce light.
- Plants, trees, loungers, parasols, cars, furniture: each kind is cleaned, welded and decimated for the web (foliage
  is thinned first: a leaf that is a piece of its own cannot be collapsed, so a share of the leaves is kept, each
  enlarged about its centre). In batches, every instance stands in the scene as a copy of that web mesh and Cycles
  bakes its light into its vertices (sun, the shadows of the buildings and the other plants, sky, bounce, the
  flats' lamps). Kept as the kind's light pattern per vertex x 16 probes per instance. Textured kinds: Cycles also
  bakes the kind's colour (every node of its material evaluated) into a texture over its own UVs; procedural
  kinds (the designed planting) keep it per vertex; each instance has its tint relative to the kind.
- agx-lut.png: Blender's view transform (AgX + its look, sRGB) sampled on a 65^3 grid by Blender's own colour
  management; the browser looks every pixel up in it, so light becomes colour exactly as in the renders.
- The sky: a Cycles panorama with every object hidden. Last, because hiding everything in a render with persistent
  data carries into later bakes (black atlases).

Light (and radiance) maps are encoded for 8 bits as y = (L / (1 + L)) ^ (1 / 2.2), decoded L = y' / (1 - y'),
y' = y ^ 2.2. Bakes are multiplied by the film exposure (renders already are). Colour maps are sRGB, like the
original images (the manifest marks them albedo_srgb; older exports stored c ^ (1 / 2.2)).
Writes blender/scene-web/ (--test: blender/scene-web-test/, at 1/8 size and few samples): manifest.json, static/,
terrain/, plants/, textures/, sky.png, agx-lut.png.
Step `textures` remakes only the plants' colour images (minutes) into the plants already exported.
Positions in the manifest are three.js ones (Y up, the sea towards +Z).
"""
import bpy, bmesh, json, math, os, sys, time, random, shutil, struct, hashlib
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
TEST = '--test' in argv
def opt(name, default):
    if name in argv:
        i = argv.index(name); v = argv[i + 1]; del argv[i:i + 2]; return v
    return default
def kv(name, default=None):
    a = [x for x in argv if x.startswith(name + '=')]
    return a[0].split('=', 1)[1] if a else default
SAMPLES = int(opt('--samples', '16' if TEST else '256'))
STEPS = [a for a in argv if not a.startswith('--') and '=' not in a] or ['lut', 'static', 'terrain', 'sunvis', 'plants', 'sky']
OUT = os.path.join(ROOT, 'blender', 'scene-web' + ('-test' if TEST else ''))
for d in ('', 'static', 'terrain', 'plants', 'textures'): os.makedirs(os.path.join(OUT, d), exist_ok=True)
scene = bpy.context.scene
T0 = time.time()
def log(*a): print(f'[{time.time() - T0:7.1f}s]', *a, flush=True)
S = lambda px: max(64, px // 8) if TEST else px

to3 = lambda v: [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]
from3 = lambda v: Vector((v[0], -v[2], v[1]))
B2T = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
T2B = B2T.inverted()

manifest_path = os.path.join(OUT, 'manifest.json')
manifest = json.load(open(manifest_path)) if os.path.exists(manifest_path) else {}
def save_manifest(): json.dump(manifest, open(manifest_path, 'w'), indent=1)

# ------------------------------------------------------------------------------------------------ cycles --
scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
for dt in ('OPTIX', 'CUDA', 'HIP', 'ONEAPI'):
    try:
        prefs.compute_device_type = dt; prefs.get_devices()
        devs = [d for d in prefs.devices if d.type == dt]
        if devs:
            for d in prefs.devices: d.use = d.type == dt
            scene.cycles.device = 'GPU'; log('device', dt, [d.name for d in devs]); break
    except Exception:
        pass
scene.render.use_persistent_data = True
FILM = scene.cycles.film_exposure
log('film exposure', FILM, 'view', scene.view_settings.view_transform, scene.view_settings.look, scene.view_settings.exposure)
manifest['film_exposure'] = FILM

GLTF_PROPS = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
def export_glb(obs, path, materials=True, uv=True, images=False, attributes=False, normals=True):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    kw = dict(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
              export_texcoords=uv, export_normals=normals, export_materials='EXPORT' if materials else 'NONE',
              export_animations=False, export_cameras=False, export_lights=False, export_extras=True,
              export_attributes=attributes, export_vertex_color='NONE', export_colors=False,
              export_image_format='AUTO' if images else 'NONE')
    bpy.ops.export_scene.gltf(**{k: v for k, v in kw.items() if k in GLTF_PROPS or k == 'filepath'})

BAKED = None
def one_material(obs):
    """every face on one plain material (one draw per object in the browser; the bake already holds the look)"""
    global BAKED
    if BAKED is None:
        BAKED = bpy.data.materials.new('baked'); BAKED.use_nodes = True
    for o in obs:
        me = o.data
        if me.users > 1: o.data = me = me.copy()
        me.materials.clear(); me.materials.append(BAKED)
        me.polygons.foreach_set('material_index', np.zeros(len(me.polygons), dtype=np.int32))

def encode_light(L):
    """linear light (..., 3) -> 0..1, 8-bit friendly: (L / (1 + L)) ^ (1 / 2.2)"""
    L = np.clip(L, 0, None)
    return (L / (1 + L)) ** (1 / 2.2)

def encode_srgb(c):
    """linear colour 0..1 -> sRGB (the GPU decodes it exactly, as Blender decodes the original images)"""
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.maximum(c, 0.0031308), 1 / 2.4) - 0.055)

def save_pixels(arr, path):
    """(h, w, 3|4) float 0..1 -> PNG, written as data (no colour transform). Row 0 = the image's top."""
    h, w = arr.shape[:2]
    out = bpy.data.images.new('tmp-save', w, h, alpha=arr.shape[2] == 4)
    out.colorspace_settings.name = 'Non-Color'
    o4 = np.ones((h, w, 4), dtype=np.float32); o4[..., :arr.shape[2]] = arr
    out.pixels.foreach_set(o4[::-1].ravel()); out.filepath_raw = path; out.file_format = 'PNG'; out.save()
    bpy.data.images.remove(out)

def pixels(img):
    """(h, w, 4), row 0 = the image's top (Blender stores bottom-up)"""
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32); img.pixels.foreach_get(px)
    return px.reshape(h, w, 4)[::-1]

def blur3(a):
    k = np.zeros_like(a)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1): k += np.roll(np.roll(a, dy, 0), dx, 1)
    return a * 0.4 + (k / 9) * 0.6

# =================================================================================== the colour LUT ==
LUT_N, LUT_LO, LUT_HI = 65, -15.0, 4.0   # grid in log2 of linear light: 3e-5 .. 16 (AgX is white from ~3)
def lut_step():
    """Blender's own view transform (AgX + look, sRGB display) on a 65^3 grid of linear colours.
    Layout: 65 slices side by side (blue picks the slice), red across a slice, green down (row 0 = top).
    Coordinate per channel: t = (log2(clamp(c, 2^lo, 2^hi)) - lo) / (hi - lo)."""
    N = LUT_N
    g = 2.0 ** (LUT_LO + (LUT_HI - LUT_LO) * np.arange(N) / (N - 1))
    img = bpy.data.images.new('agx-lut', N * N, N, alpha=False, float_buffer=True)
    px = np.ones((N, N * N, 4), dtype=np.float32)   # top-down rows
    for b in range(N):
        px[:, b * N:(b + 1) * N, 0] = g[None, :]
        px[:, b * N:(b + 1) * N, 1] = g[:, None]
        px[:, b * N:(b + 1) * N, 2] = g[b]
    img.pixels.foreach_set(px[::-1].ravel())
    path = os.path.join(OUT, 'agx-lut.png')
    ims = scene.render.image_settings; ims.file_format = 'PNG'; ims.color_depth = '8'; ims.color_mode = 'RGB'
    img.save_render(path, scene=scene)
    bpy.data.images.remove(img)
    vs = scene.view_settings
    manifest['lut'] = {'file': 'agx-lut.png', 'n': N, 'lo': LUT_LO, 'hi': LUT_HI, 'view': vs.view_transform, 'look': vs.look,
                       'exposure': vs.exposure}
    save_manifest(); log('lut', vs.view_transform, vs.look)

# ============================================================================== what the cameras see ==
def viewpoints():
    """the tour camera's positions (every 4th frame), the stills' cameras, and jitter round them (look-around)"""
    pts = []
    T = json.load(open(os.path.join(ROOT, 'blender', 'data', 'tour.json')))
    for r in T['frames'][::4]: pts.append(from3(r[:3]))
    st = json.load(open(os.path.join(ROOT, 'src', 'data', 'stills.json')))['views']
    for k, v in st.items():
        if not k.startswith('room-'): pts.append(from3(v['p']))
    rnd = random.Random(7)
    for p in list(pts)[::3]:
        pts.append(p + Vector((rnd.uniform(-5, 5), rnd.uniform(-5, 5), rnd.uniform(-2, 4))))
    return pts

def occluder_bvh(obs):
    verts, polys, owner = [], [], []
    for o in obs:
        M = o.matrix_world; me = o.data; off = len(verts)
        co = np.empty(len(me.vertices) * 3, dtype=np.float64); me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3) @ np.array(M.to_3x3()).T + np.array(M.translation)
        verts += [Vector(v) for v in co]
        for p in me.polygons:
            polys.append(tuple(off + i for i in p.vertices)); owner.append((o.name, p.index))
    return BVHTree.FromPolygons(verts, polys, epsilon=0.0), owner

def cull_hidden(obs, bvh, owner, pts):
    """delete the faces of obs that no viewpoint sees (a ray from the viewpoint reaches the face first)"""
    index = {key: i for i, key in enumerate(owner)}
    for o in obs:
        me = o.data; M = o.matrix_world
        keep = np.zeros(len(me.polygons), dtype=bool)
        for p in me.polygons:
            me_i = index.get((o.name, p.index))
            c = M @ p.center
            samples = [c]
            if p.area > 1.0:
                samples += [c.lerp(M @ me.vertices[v].co, 0.85) for v in p.vertices]
            # nearest viewpoints first: most faces are settled by the first few rays
            order = sorted(pts, key=lambda v: (v - c).length_squared)
            seen = False
            for q in samples:
                for v in order:
                    d = q - v; dist = d.length
                    if dist < 1e-3: continue
                    hit = bvh.ray_cast(v, d / dist, dist + 0.05)
                    if hit[0] is not None and (hit[2] == me_i or hit[3] >= dist - 0.03):
                        seen = True; break
                if seen: break
            keep[p.index] = seen
        drop = int((~keep).sum())
        if drop:
            bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
            bmesh.ops.delete(bm, geom=[bm.faces[i] for i in np.nonzero(~keep)[0]], context='FACES')
            bm.to_mesh(me); bm.free()
        log(f'  cull {o.name}: {drop} of {len(keep)} faces unseen, dropped')

# ======================================================================================= the bakes ==
def new_image(name, size, data=True):
    im = bpy.data.images.get(name)
    if im: bpy.data.images.remove(im)
    im = bpy.data.images.new(name, size, size, alpha=False, float_buffer=True)
    if data: im.colorspace_settings.name = 'Non-Color'
    return im

def bake(obs, kind, samples, img=None, margin=4, images=None):
    """kind: albedo | light | gloss | emit; into img (an active image node in every material), into images
    ({material name: image}), or into each object's active colour attribute.
    One call per group: every bake call costs ~12 s of scene sync here, per object, whatever its size."""
    added = []
    if img is not None or images:
        for o in obs:
            for slot in o.material_slots:
                m = slot.material
                if m is None or not m.use_nodes or any(mm is m for mm, _ in added): continue
                im = images.get(m.name) if images else img
                if im is None: continue
                nd = m.node_tree.nodes.new('ShaderNodeTexImage'); nd.image = im
                m.node_tree.nodes.active = nd; added.append((m, nd))
        img = img or next(iter(images.values()))
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    scene.cycles.samples = samples
    target = 'IMAGE_TEXTURES' if img is not None else 'VERTEX_COLORS'
    t = time.time()
    try:
        if kind == 'emit':
            bpy.ops.object.bake(type='EMIT', margin=margin, use_clear=True, target=target)
        elif kind == 'gloss':
            bpy.ops.object.bake(type='GLOSSY', pass_filter={'DIRECT', 'INDIRECT', 'COLOR'}, margin=margin, use_clear=True, target=target)
        else:
            f = {'COLOR'} if kind == 'albedo' else {'DIRECT', 'INDIRECT'}
            bpy.ops.object.bake(type='DIFFUSE', pass_filter=f, margin=margin, use_clear=True, target=target)
    finally:
        for m, nd in added: m.node_tree.nodes.remove(nd)
    log(f'  baked {kind} {img.size[0] if img else "vertices"} x{samples} ({len(obs)} objects) in {time.time() - t:.0f}s')

def split_off(o, pred, name):
    """move the faces whose material matches pred into a new object (glass and water stay live)"""
    me = o.data
    idx = [i for i, s in enumerate(o.material_slots) if s.material and pred(s.material.name)]
    if not idx: return None
    if me.users > 1: o.data = me = me.copy()
    bm = bmesh.new(); bm.from_mesh(me)
    faces = [f for f in bm.faces if f.material_index in idx]
    if not faces: bm.free(); return None
    bm2 = bm.copy()
    bmesh.ops.delete(bm, geom=faces, context='FACES'); bm.to_mesh(me); bm.free()
    bmesh.ops.delete(bm2, geom=[f for f in bm2.faces if f.material_index not in idx], context='FACES')
    me2 = bpy.data.meshes.new(name); bm2.to_mesh(me2); bm2.free()
    for s in o.material_slots: me2.materials.append(s.material)
    o2 = bpy.data.objects.new(name, me2); o2.matrix_world = o.matrix_world.copy()
    for c in o.users_collection: c.objects.link(o2)
    return o2

def join(obs, name):
    """one object (one bake call); the first one's transform"""
    obs = [o for o in obs if o is not None]
    if len(obs) > 1:
        bpy.ops.object.select_all(action='DESELECT')
        for o in obs: o.select_set(True)
        bpy.context.view_layer.objects.active = obs[0]
        bpy.ops.object.join()
    o = obs[0]; o.name = name
    return o

def weld(o):
    """the web model has every vertex split per face (glTF flat shading): every face would be a UV island of its
    own. Weld coincident vertices and shade flat, which is how those faces rendered anyway."""
    me = o.data
    if 'custom_normal' in me.attributes: me.attributes.remove(me.attributes['custom_normal'])
    else:
        try:
            with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o], selected_editable_objects=[o]):
                bpy.ops.mesh.customdata_custom_splitnormals_clear()
        except Exception: pass
    n0 = len(me.vertices)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    for f in bm.faces: f.smooth = False
    bm.to_mesh(me); bm.free()
    log(f'  weld {o.name}: {n0} -> {len(me.vertices)} vertices')

def uv_area(me, name):
    """the share of the 0..1 square the UV faces cover, and whether they all lie inside it"""
    uv = np.empty(len(me.loops) * 2, dtype=np.float64); me.uv_layers[name].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
    tot = np.empty(len(me.polygons), dtype=np.int64); me.polygons.foreach_get('loop_total', tot)
    st = np.empty(len(me.polygons), dtype=np.int64); me.polygons.foreach_get('loop_start', st)
    area = 0.0
    for n in range(3, int(tot.max()) + 1):   # fan triangles, grouped by polygon size
        s = st[tot == n]
        if not len(s): continue
        a = uv[s]
        for i in range(1, n - 1):
            b, c = uv[s + i], uv[s + i + 1]
            area += float(np.abs((b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])).sum() / 2)
    return area, bool((uv >= -1e-4).all() and (uv <= 1 + 1e-4).all())

def cut_long(o, step=48.0):
    """split the mesh along vertical planes every `step` metres: one long island (a road, a ground slab) would set
    the scale of the whole atlas and leave every other island a few texels wide"""
    me = o.data
    co = arr(me.vertices, 'co', len(me.vertices), 3)
    lo, hi = co.min(0), co.max(0)
    if max(hi[0] - lo[0], hi[1] - lo[1]) <= step * 1.2: return
    bm = bmesh.new(); bm.from_mesh(me)
    cuts = set()
    for axis in (0, 1):
        n = np.zeros(3); n[axis] = 1.0
        x = (math.floor(lo[axis] / step) + 1) * step
        while x < hi[axis]:
            co_ = Vector((0, 0, 0)); co_[axis] = x
            r = bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces), plane_co=co_, plane_no=Vector(n), dist=1e-5)
            cuts.update(e for e in r['geom_cut'] if isinstance(e, bmesh.types.BMEdge))
            x += step
    cuts = [e for e in cuts if e.is_valid]
    if cuts: bmesh.ops.split_edges(bm, edges=cuts)
    bm.to_mesh(me); bm.free()
    log(f'  cut {o.name} every {step:.0f} m: {len(cuts)} edges split, {len(me.polygons)} faces')

def unwrap(o, size):
    """smart project with no margin (a margin there is per island and starves the many small ones), then pack
    with a gap of a few texels of the final atlas. (Blender 5.2: a FRACTION margin too large for the island count
    collapses every island to a point instead of failing, so check the result.)"""
    me = o.data
    for u in list(me.uv_layers): me.uv_layers.remove(u)
    uv = me.uv_layers.new(name='bake'); me.uv_layers.active = uv
    try: uv.active_render = True
    except Exception: pass
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    base = np.empty(len(me.loops) * 2, dtype=np.float32); uv.data.foreach_get('uv', base)
    for px in ((1.0,) if TEST else (4.0, 2.0, 1.0)):
        uv.data.foreach_set('uv', base); me.update()
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
        bpy.ops.uv.pack_islands(rotate=True, margin_method='FRACTION', margin=px / size)
        bpy.ops.object.mode_set(mode='OBJECT')
        area, inside = uv_area(me, 'bake')
        log(f'  unwrap {o.name}: gap {px:.0f} px of {size}, {area * 100:.0f}% of the atlas{"" if inside else ", OUTSIDE 0..1"}')
        if inside and area > 0.25: return
    if not (inside and area > 0.02):
        raise RuntimeError(f'unwrap {o.name} failed: {area:.4f} of the atlas')

def fill(A):
    """share of the atlas the islands cover (baked texels are not black)"""
    return float((A.max(axis=2) > 1e-4).mean())

LIVE = lambda n: any(k in n.lower() for k in ('glass', 'water'))
def realize_shared(col_name):
    out = []
    for o in list(bpy.data.collections[col_name].objects):
        if o.type != 'MESH' or o.hide_render or not o.data.polygons: continue
        if o.data.users > 1: o.data = o.data.copy()
        out.append(o)
    return out

# ------------------------------------------------------------------------ the PBR photos, as they are --
def pbr_detail(m):
    """a finish made by shading.pbr: its colour photo (diff.jpg), box-projected in object space through a Mapping
    node, then only multiplied (Hue/Saturation's saturation, Mix MULTIPLY at factor 1) on its way to Base Color.
    -> (image node, params) or None. Then albedo = saturation(photo) x (the rest), and the rest is what a bake with
    the photo swapped for white gives."""
    if m is None or not m.use_nodes: return None
    nt = m.node_tree
    for n in nt.nodes:
        if not (n.type == 'TEX_IMAGE' and n.image and n.projection == 'BOX' and n.extension == 'REPEAT'
                and os.path.basename(n.image.filepath) == 'diff.jpg' and n.image.colorspace_settings.name == 'sRGB'):
            continue
        v = n.inputs['Vector']
        mp = v.links[0].from_node if v.is_linked else None
        if not (mp and mp.type == 'MAPPING' and mp.vector_type == 'POINT' and mp.inputs['Vector'].is_linked
                and mp.inputs['Vector'].links[0].from_node.type == 'TEX_COORD' and mp.inputs['Vector'].links[0].from_socket.name == 'Object'
                and not any(mp.inputs[k].is_linked for k in ('Location', 'Rotation', 'Scale'))):
            return None
        if n.outputs['Alpha'].is_linked or len(n.outputs['Color'].links) != 1: return None
        sat, sock = 1.0, n.outputs['Color'].links[0].to_socket
        while True:
            nd = sock.node
            if nd.type == 'BSDF_PRINCIPLED' and sock.name == 'Base Color': break
            if nd.type == 'HUE_SAT' and sock.name == 'Color' and sat == 1.0 and not any(nd.inputs[k].is_linked for k in ('Hue', 'Saturation', 'Value', 'Fac')) \
                    and abs(nd.inputs['Hue'].default_value - 0.5) < 1e-6 and nd.inputs['Value'].default_value == 1 and nd.inputs['Fac'].default_value == 1:
                sat = float(nd.inputs['Saturation'].default_value); out = nd.outputs['Color']
            elif nd.type == 'MIX' and nd.data_type == 'RGBA' and nd.blend_type == 'MULTIPLY' and not nd.clamp_result \
                    and not nd.inputs['Factor'].is_linked and nd.inputs['Factor'].default_value == 1:
                out = nd.outputs['Result']
            else:
                return None
            if len(out.links) != 1: return None
            sock = out.links[0].to_socket
        if sat > 1: return None     # the browser keeps hue and value: exact up to full saturation
        set_id = os.path.basename(os.path.dirname(bpy.path.abspath(n.image.filepath)))
        return n, {'set': set_id, 'file': bpy.path.abspath(n.image.filepath), 'sat': round(sat, 6), 'blend': round(float(n.projection_blend), 6),
                   'scale': [round(x, 7) for x in mp.inputs['Scale'].default_value], 'rot': [round(x, 7) for x in mp.inputs['Rotation'].default_value],
                   'loc': [round(x, 7) for x in mp.inputs['Location'].default_value]}
    return None

_WHITE = None
def white_photos(mats):
    """swap the PBR photos of these materials for one white texel; returns the undo list"""
    global _WHITE
    if _WHITE is None:
        _WHITE = bpy.data.images.new('white-texel', 1, 1, alpha=False); _WHITE.pixels.foreach_set([1.0, 1.0, 1.0, 1.0]); _WHITE.pack()
    undo = []
    for m in {id(m): m for m in mats if m is not None}.values():
        d = pbr_detail(m)
        if d: undo.append((d[0], d[0].image)); d[0].image = _WHITE
    return undo

def detail_materials(obs):
    """the export's materials: one per PBR finish (photo + projection; the browser draws the photo), 'baked' for the
    rest. Writes the photos to textures/ and their projections to the manifest. -> {material name: detail key}"""
    one_material([])   # makes BAKED
    keys, mats = {}, {}
    for o in obs:
        me = o.data
        if me.users > 1: o.data = me = me.copy()
        old = list(me.materials)
        new_mats, remap = [BAKED], np.zeros(max(1, len(old)), dtype=np.int32)
        for i, m in enumerate(old):
            d = pbr_detail(m)
            if not d: continue
            p = {k: v for k, v in d[1].items() if k != 'file'}
            key = 'd-' + p['set'] + '-' + hashlib.md5(json.dumps(p, sort_keys=True).encode()).hexdigest()[:6]
            if key not in mats:
                mats[key] = bpy.data.materials.get(key) or bpy.data.materials.new(key)
                dst = os.path.join(OUT, 'textures', p['set'] + '.jpg')
                if not os.path.exists(dst) or os.path.getsize(dst) != os.path.getsize(d[1]['file']): shutil.copyfile(d[1]['file'], dst)
                manifest.setdefault('detail_sets', {})[p['set']] = {'file': f'textures/{p["set"]}.jpg', 'size': list(d[0].image.size)}
                manifest.setdefault('details', {})[key] = p
            if mats[key] not in new_mats: new_mats.append(mats[key])
            remap[i] = new_mats.index(mats[key]); keys[key] = key
        mi = np.empty(len(me.polygons), dtype=np.int32); me.polygons.foreach_get('material_index', mi)
        me.materials.clear()
        for m in new_mats: me.materials.append(m)
        me.polygons.foreach_set('material_index', remap[np.clip(mi, 0, len(remap) - 1)])
    return keys

def static_step():
    col = lambda n: [o for o in bpy.data.collections[n].objects if o.type == 'MESH' and not o.hide_render] if n in bpy.data.collections else []
    ob = lambda n: [bpy.data.objects[n]] if n in bpy.data.objects and not bpy.data.objects[n].hide_render else []
    groups = [
        ('bld_A', ob('bld_A'), 4096, 2048), ('bld_B', ob('bld_B'), 4096, 2048), ('bld_C', ob('bld_C'), 4096, 2048),
        ('site', ob('site') + col('site-ground') + ob('bay-paving'), 4096, 2048),
        ('parts', realize_shared('parts'), 2048, 1024),
        ('walls', ob('terrace-walls'), 2048, 1024),
    ]
    only = kv('group')
    if only: groups = [g for g in groups if g[0] in only.split(',')]
    # the PBR photos are projected in object space: an object with a transform has it applied (the browser takes
    # object space = world space), which a join would do anyway to every object but the first
    I = Matrix.Identity(4)
    for _, obs, _, _ in groups:
        for o in obs:
            if o.matrix_world != I and any(pbr_detail(s.material) for s in o.material_slots):
                if o.data.users > 1: o.data = o.data.copy()
                o.data.transform(o.matrix_world); o.matrix_world = I
                log(f'  {o.name}: transform applied (PBR photo in object space)')
    # glass and water come off first: they are drawn live, and the faces behind them count as seen
    lives = {}
    for gname, obs, _, _ in groups:
        lives[gname] = [x for x in (split_off(o, LIVE, o.name + '-live') for o in obs) if x]
    pts = viewpoints()
    occl = [o for _, obs, _, _ in groups for o in obs if o.name != 'terrace-walls'] + [bpy.data.objects['terrain']]
    t = time.time(); bvh, owner = occluder_bvh(occl)
    log('viewpoints', len(pts), 'occluder faces', len(owner), f'{time.time() - t:.0f}s')
    manifest.setdefault('static', {})
    for gname, obs, sa, sl in groups:
        obs = [o for o in obs if len(o.data.polygons)]
        if not obs: continue
        log('group', gname, len(obs), 'objects')
        cull_hidden([o for o in obs if o.name != 'terrace-walls'], bvh, owner, pts)
        obs = [o for o in obs if len(o.data.polygons)]
        o = join(obs, 'web-' + gname); obs = [o]
        weld(o)
        cut_long(o)
        unwrap(o, S(sa))
        # margins: the texels between islands take the nearest island's value, so filtering and mip levels near an
        # island's edge do not pull in black. The colour bake sees the PBR photos as white (the browser multiplies
        # the photos back in at their full size); the light bakes see them as they are (they colour the bounce light)
        undo = white_photos([s.material for s in o.material_slots])
        try:
            alb = new_image(gname + '-albedo', S(sa)); bake(obs, 'albedo', 4 if TEST else 16, alb, margin=16)
            A = pixels(alb)[..., :3].copy()
        finally:
            for nd, im in undo: nd.image = im
        if undo: log(f'  {len(undo)} PBR photos left out of the colour bake (drawn as they are)')
        lit = new_image(gname + '-light', S(sl)); bake(obs, 'light', SAMPLES, lit, margin=8)
        glo = new_image(gname + '-gloss', S(sl)); bake(obs, 'gloss', max(8, SAMPLES // 2), glo, margin=8)
        emi = new_image(gname + '-emit', S(sl)); bake(obs, 'emit', 1, emi, margin=8)
        log(f'  atlas {gname}: {fill(A) * 100:.0f}% covered, {len(o.data.polygons)} faces')
        L = blur3(pixels(lit)[..., :3]) * FILM
        X = (blur3(pixels(glo)[..., :3]) + pixels(emi)[..., :3]) * FILM
        save_pixels(encode_srgb(A), os.path.join(OUT, 'static', gname + '-albedo.png'))
        save_pixels(encode_light(L), os.path.join(OUT, 'static', gname + '-light.png'))
        save_pixels(encode_light(X), os.path.join(OUT, 'static', gname + '-extra.png'))
        for im in (alb, lit, glo, emi): bpy.data.images.remove(im)
        detail = detail_materials(obs)
        export_glb(obs, os.path.join(OUT, 'static', gname + '.glb'))
        entry = {'glb': f'static/{gname}.glb', 'albedo': f'static/{gname}-albedo.png', 'albedo_srgb': True, 'light': f'static/{gname}-light.png',
                 'extra': f'static/{gname}-extra.png', 'tris': sum(len(p.vertices) - 2 for o in obs for p in o.data.polygons)}
        if detail: entry['detail'] = sorted(detail)
        log(f'  {gname}: {len(detail)} PBR finishes drawn from their photos: {", ".join(sorted(detail))}')
        live = lives.get(gname) or []
        if live:
            export_glb(live, os.path.join(OUT, 'static', gname + '-glass.glb'), uv=False)
            entry['glass'] = f'static/{gname}-glass.glb'
        manifest['static'][gname] = entry; save_manifest()
    pw = bpy.data.objects.get('pool-water')
    if pw and (not only or 'site' in only):
        export_glb([pw], os.path.join(OUT, 'static', 'pool-water.glb'), materials=False, uv=False)
        manifest['pool'] = {'glb': 'static/pool-water.glb'}
        save_manifest()

# ===================================================================================== the terrain ==
WINDOWS = [  # Blender x0, x1, y0, y1 (None: the whole terrain), pixels, samples
    ('far', None, 4096, 24), ('near', (-500.0, 500.0, -350.0, 650.0), 4096, 32), ('close', (-180.0, 180.0, -200.0, 160.0), 4096, 48)]
DRAWN = {'development', 'site-ground', 'parts', 'planting', 'props', 'vegetation'}
def is_drawn_3d(o):
    """drawn as geometry in the browser (hidden from the aerial camera, which still sees its shadow)"""
    return not o.get('far') and bool({c.name for c in o.users_collection} & DRAWN)

def terrain_step():
    terr = bpy.data.objects['terrain']; sea = bpy.data.objects.get('sea')
    bb = [terr.matrix_world @ Vector(c) for c in terr.bound_box]
    full = (min(v.x for v in bb), max(v.x for v in bb), min(v.y for v in bb), max(v.y for v in bb))
    hide = [o for o in scene.objects if o.type == 'MESH' and o not in (terr, sea) and o.visible_camera and is_drawn_3d(o)]
    for o in hide: o.visible_camera = False
    log(f'terrain {full}: {len(hide)} objects hidden from the aerial camera (they keep their shadows)')
    cd = bpy.data.cameras.new('ortho-cam'); cd.type = 'ORTHO'; cd.clip_start = 1.0; cd.clip_end = 6000.0
    cam = bpy.data.objects.new('ortho-cam', cd); scene.collection.objects.link(cam)
    prev_cam = scene.camera; scene.camera = cam
    prev_res = (scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage)
    scene.render.resolution_percentage = 100; scene.render.film_transparent = False
    scene.cycles.use_denoising = True
    ims = scene.render.image_settings; ims.file_format = 'OPEN_EXR'; ims.color_depth = '32'; ims.color_mode = 'RGB'
    manifest['terrain'] = {'glb': 'terrain/terrain.glb', 'windows': []}
    for part, win, res, spp in WINDOWS:
        x0, x1, y0, y1 = win or full
        w_, h_ = x1 - x0, y1 - y0
        cd.ortho_scale = max(w_, h_)
        cam.location = ((x0 + x1) / 2, (y0 + y1) / 2, 2500.0); cam.rotation_euler = (0, 0, 0)
        scene.render.resolution_x = S(res) if w_ >= h_ else max(1, round(S(res) * w_ / h_))
        scene.render.resolution_y = S(res) if h_ >= w_ else max(1, round(S(res) * h_ / w_))
        scene.cycles.samples = 4 if TEST else spp
        exr = os.path.join(OUT, 'terrain', f'{part}.exr'); scene.render.filepath = exr
        t = time.time(); bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(exr)
        save_pixels(encode_light(pixels(im)[..., :3]), os.path.join(OUT, 'terrain', f'{part}.png'))
        bpy.data.images.remove(im); os.remove(exr)
        log(f'  aerial {part}: {scene.render.resolution_x}x{scene.render.resolution_y} x{scene.cycles.samples} in {time.time() - t:.0f}s')
        # three.js window: x = Blender x, z = -Blender y; the image's top row is at Blender y1 (three.js z = -y1)
        manifest['terrain']['windows'].append({'name': part, 'file': f'terrain/{part}.png', 'x0': x0, 'x1': x1, 'z0': -y1, 'z1': -y0})
        save_manifest()
    for o in hide: o.visible_camera = True
    scene.camera = prev_cam; bpy.data.objects.remove(cam)
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = prev_res
    c = terr.copy(); c.data = terr.data.copy(); c.name = 'terrain-web'
    for col in terr.users_collection: col.objects.link(c)
    for u in list(c.data.uv_layers): c.data.uv_layers.remove(u)
    md = c.modifiers.new('dec', 'DECIMATE'); md.ratio = 0.05 if TEST else 0.3
    export_glb([c], os.path.join(OUT, 'terrain', 'terrain.glb'), materials=False, uv=False)
    bpy.data.objects.remove(c)
    if sea:
        export_glb([sea], os.path.join(OUT, 'terrain', 'sea.glb'), materials=False, uv=False)
        manifest['terrain']['sea'] = 'terrain/sea.glb'
    manifest['terrain']['bounds'] = [full[0], full[1], -full[3], -full[2]]
    save_manifest(); log('terrain done')

# ======================================================================== where the sun reaches the sea ==
def sunvis_step():
    """The sea's sun glint is drawn live, but the hills shade parts of the bay from the low sun. A straight-down render
    of the whole terrain, everything white and matte, lit by the sun alone and without bounces, gives the sun's
    visibility on the sea (1 in full sun, 0 in shadow). Everything stays visible: the camera sees the tops, and every
    object casts its shadow."""
    terr = bpy.data.objects['terrain']; sun = bpy.data.objects['sun']
    bb = [terr.matrix_world @ Vector(c) for c in terr.bound_box]
    x0, x1, y0, y1 = (min(v.x for v in bb), max(v.x for v in bb), min(v.y for v in bb), max(v.y for v in bb))
    white = bpy.data.materials.new('sunvis-white'); white.use_nodes = True; nt = white.node_tree
    for n in list(nt.nodes): nt.nodes.remove(n)
    dif = nt.nodes.new('ShaderNodeBsdfDiffuse'); dif.inputs['Color'].default_value = (1, 1, 1, 1)
    out = nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(dif.outputs[0], out.inputs['Surface'])
    vl = bpy.context.view_layer; prev_ov = vl.material_override; vl.material_override = white
    lamps = [o for o in scene.objects if o.type == 'LIGHT' and o != sun and not o.hide_render]
    for o in lamps: o.hide_render = True
    prev_world = scene.world; scene.world = None
    prev_b = scene.cycles.max_bounces; scene.cycles.max_bounces = 0
    cd = bpy.data.cameras.new('sunvis-cam'); cd.type = 'ORTHO'; cd.clip_start = 1.0; cd.clip_end = 6000.0
    cd.ortho_scale = max(x1 - x0, y1 - y0)
    cam = bpy.data.objects.new('sunvis-cam', cd); scene.collection.objects.link(cam)
    cam.location = ((x0 + x1) / 2, (y0 + y1) / 2, 2500.0); cam.rotation_euler = (0, 0, 0)
    prev_cam = scene.camera; scene.camera = cam
    prev_res = (scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage)
    scene.render.resolution_x = scene.render.resolution_y = 256 if TEST else 1024; scene.render.resolution_percentage = 100
    scene.cycles.samples = 4 if TEST else 16
    ims = scene.render.image_settings; ims.file_format = 'OPEN_EXR'; ims.color_depth = '32'; ims.color_mode = 'RGB'
    exr = os.path.join(OUT, 'terrain', 'sunvis.exr'); scene.render.filepath = exr
    t = time.time()
    try:
        bpy.ops.render.render(write_still=True)
    finally:
        vl.material_override = prev_ov; scene.world = prev_world; scene.cycles.max_bounces = prev_b
        for o in lamps: o.hide_render = False
        scene.camera = prev_cam; bpy.data.objects.remove(cam)
        scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = prev_res
    im = bpy.data.images.load(exr); L = pixels(im)[..., 0]; bpy.data.images.remove(im); os.remove(exr)
    d = -(sun.matrix_world.to_3x3() @ Vector((0, 0, -1))).normalized()
    # white Lambertian, horizontal: radiance = E cos(theta) / pi (red: the lamp's colour is 1.0 there)
    vis = np.clip(L * math.pi / (sun.data.energy * sun.data.color[0] * max(d.z, 1e-3) * FILM), 0, 1)
    save_pixels(np.repeat(vis[..., None], 3, 2), os.path.join(OUT, 'terrain', 'sunvis.png'))
    manifest.setdefault('terrain', {})['sunvis'] = {'file': 'terrain/sunvis.png', 'x0': x0, 'x1': x1, 'z0': -y1, 'z1': -y0}
    save_manifest()
    log(f'sun visibility: {vis.shape[1]} px in {time.time() - t:.0f}s, sea in sun {(vis > 0.5).mean() * 100:.0f}% of the terrain square')

# ====================================================================================== the plants ==
BUDGET = [  # triangles of the web mesh, by what the source mesh is (first match)
    (lambda n, f: f == 'palm.glb', 20000), (lambda n, f: f == 'potted-olive-tree.glb', 12000),
    (lambda n, f: 'olive' in f or n.startswith('Mesh_0.025'), 3000), (lambda n, f: 'cypress' in f, 10000),
    (lambda n, f: n == 'tree-pine', 3000), (lambda n, f: n.startswith('shrub'), 500),
    (lambda n, f: f.startswith('car-'), 4000), (lambda n, f: 'yacht' in f, 5000),
    (lambda n, f: f in ('sun-lounger.glb', 'parasol.glb'), 6000),   # by the pool, metres from the camera; thin canopies
    (lambda n, f: n.startswith('grass'), 700), (lambda n, f: n.startswith(('lavender', 'rosemary', 'agave')), 520),
    (lambda n, f: n.startswith('ball'), 360), (lambda n, f: True, 3500)]
# kinds with many instances that the camera also passes close to: a second, finer mesh for the instances near it
# (the viewer swaps by distance). Its light pattern comes from the coarse mesh's nearest vertices: no bake of its own
HI = {'olive-tree.glb': 16000}
TREE_FILE = {'palm': 'palm.glb', 'cypress': 'cypress.glb', 'olive': 'olive-tree.glb'}   # siteplan's trees carry plant=
PROBES = 16          # light probes per instance
BATCH_VERTS = 2_500_000
def has_texture(me):
    return any(m and m.use_nodes and any(n.type == 'TEX_IMAGE' and n.image for n in m.node_tree.nodes) for m in me.materials)

def random_from_attribute(m):
    """Object Info > Random (scenery.py's per-tree tint, the planting's per-plant colour) read from a 'rand' attribute
    instead: the instances are baked as one mesh, where every part would get the same object random"""
    nt = m.node_tree
    for nd in [n for n in nt.nodes if n.type == 'OBJECT_INFO']:
        out = nd.outputs['Random']
        if not out.is_linked: continue
        at = nt.nodes.new('ShaderNodeAttribute'); at.attribute_type = 'GEOMETRY'; at.attribute_name = 'rand'
        for l in list(out.links): nt.links.new(at.outputs['Fac'], l.to_socket)

def clean(me, weld_dist=None):
    """drop loose vertices; weld coincident ones (the glTF models are split per face)"""
    bm = bmesh.new(); bm.from_mesh(me)
    loose = [v for v in bm.verts if not v.link_faces]
    if loose: bmesh.ops.delete(bm, geom=loose, context='VERTS')
    if weld_dist: bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld_dist)
    bm.to_mesh(me); bm.free()
    if 'custom_normal' in me.attributes: me.attributes.remove(me.attributes['custom_normal'])

def arr(coll, attr, n, width=1, dtype=np.float64):
    a = np.empty(n * width, dtype=dtype); coll.foreach_get(attr, a)
    return a.reshape(n, width) if width > 1 else a

def vertex_islands(me):
    """connected pieces: a label per vertex (union-find by edges, pointer jumping)"""
    ev = arr(me.edges, 'vertices', len(me.edges), 2, np.int64)
    lab = np.arange(len(me.vertices))
    for _ in range(500):
        old = lab.copy()
        m = np.minimum(lab[ev[:, 0]], lab[ev[:, 1]])
        np.minimum.at(lab, ev[:, 0], m); np.minimum.at(lab, ev[:, 1], m)
        lab = lab[lab]
        if (lab == old).all(): break
    return np.unique(lab, return_inverse=True)[1]

def thin_foliage(me, budget, rng):
    """Leaves are pieces of their own (a triangle, a needle tuft): the decimator cannot collapse a piece away, so a
    crown of 40,000 leaves stays 40,000 leaves. Keep a share of the small pieces, each enlarged about its own centre
    so the crown keeps its cover, and leave the big connected parts (trunk, branches) to the decimator."""
    nf = len(me.polygons)
    lt = arr(me.polygons, 'loop_total', nf, dtype=np.int64); ls = arr(me.polygons, 'loop_start', nf, dtype=np.int64)
    lv = arr(me.loops, 'vertex_index', len(me.loops), dtype=np.int64)
    vlab = vertex_islands(me); flab = vlab[lv[ls]]
    ftri = lt - 2
    n_isl = int(vlab.max()) + 1
    itri = np.bincount(flab, weights=ftri, minlength=n_isl)
    big = itri >= 64
    big_tris, small_tris = float(itri[big].sum()), float(itri[~big].sum())
    if small_tris < 0.15 * (big_tris + small_tris) or small_tris + big_tris <= budget * 1.15:
        return None
    share = clamp_(big_tris / (big_tris + small_tris), 0.3, 0.8)
    big_target = min(big_tris, budget * share)
    p = clamp_((budget - big_target) / small_tris, 0.002, 1.0)
    keep = big | (rng.random(n_isl) < p)
    s = min(10.0, 1.0 / math.sqrt(p))
    co = arr(me.vertices, 'co', len(me.vertices), 3)
    cnt = np.bincount(vlab, minlength=n_isl).astype(np.float64)
    cen = np.stack([np.bincount(vlab, weights=co[:, i], minlength=n_isl) for i in range(3)], 1) / np.maximum(cnt, 1)[:, None]
    grow = ~big[vlab]
    co[grow] = cen[vlab[grow]] + (co[grow] - cen[vlab[grow]]) * s
    me.vertices.foreach_set('co', co.ravel().astype(np.float32))
    bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
    drop = np.nonzero(~keep[flab])[0]
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in drop], context='FACES')
    loose = [v for v in bm.verts if not v.link_faces]
    if loose: bmesh.ops.delete(bm, geom=loose, context='VERTS')
    bm.to_mesh(me); bm.free()
    return n_isl, int(big.sum()), p, s

clamp_ = lambda x, a, b: max(a, min(b, x))

def collapse(me, budget, name, passes=3):
    """the decimator (collapse), up to `passes` times towards the budget; returns a new mesh, `me` is freed"""
    tris = lambda m: sum(len(p.vertices) - 2 for p in m.polygons)
    for _ in range(passes):
        t = tris(me)
        if t <= budget * 1.15: break
        tmp = bpy.data.objects.new('dec-' + name, me); scene.collection.objects.link(tmp)
        md = tmp.modifiers.new('dec', 'DECIMATE'); md.ratio = budget / t; md.use_collapse_triangulate = True
        dg = bpy.context.evaluated_depsgraph_get()
        out = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        bpy.data.objects.remove(tmp); bpy.data.meshes.remove(me); me = out
        clean(me)
    return me

def cluster(me, dist, name):
    """vertex clustering: the Weld modifier merges every vertex within `dist`; faces that collapse go. For meshes the
    decimator cannot touch (needle fans: non-manifold everywhere)"""
    tmp = bpy.data.objects.new('weld-' + name, me); scene.collection.objects.link(tmp)
    md = tmp.modifiers.new('weld', 'WELD'); md.mode = 'ALL'; md.merge_threshold = dist
    dg = bpy.context.evaluated_depsgraph_get()
    out = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    bpy.data.objects.remove(tmp); bpy.data.meshes.remove(me)
    clean(out)
    return out

def web_mesh(src, budget, name, rng, foliage=True):
    """the kind's mesh for the browser: cleaned, welded, decimated to its budget, one UV map. Foliage the decimator
    cannot bring near the budget (leaves that are pieces of their own) is thinned first, then decimated."""
    tris = lambda m: sum(len(p.vertices) - 2 for p in m.polygons)
    me = src.copy(); clean(me, 1e-4)
    note = ''
    if tris(me) > budget * 1.15:
        # a crown of thousands of separate leaves: thin it (the decimator would delete whole leaves and leave it bare)
        crown = foliage and int(vertex_islands(me).max()) + 1 > 2000
        trial = None if crown else collapse(me.copy(), budget, name)
        if trial is not None and (tris(trial) <= budget * 1.5 or not foliage):
            bpy.data.meshes.remove(me); me = trial
        else:
            if trial is not None: bpy.data.meshes.remove(trial)
            th = thin_foliage(me, budget, rng)
            if th: note = f'  (foliage: {th[0]} pieces, {th[1]} big; kept {th[2] * 100:.1f}% x{th[3]:.1f})'
            me = collapse(me, budget, name)
    if tris(me) > budget * 1.5:
        co = arr(me.vertices, 'co', len(me.vertices), 3); diag = float(np.linalg.norm(co.max(0) - co.min(0)))
        for f in (0.005, 0.01, 0.02, 0.04, 0.08):
            trial = collapse(cluster(me.copy(), diag * f, name), budget, name)
            if tris(trial) <= budget * 1.5 or f == 0.08:
                bpy.data.meshes.remove(me); me = trial; note += f'  (clustered at {diag * f:.2f} m)'; break
            bpy.data.meshes.remove(trial)
    me.name = 'web-' + name
    for u in list(me.uv_layers)[1:]: me.uv_layers.remove(u)
    if me.uv_layers: me.uv_layers[0].name = 'UVMap'
    return me, note

def geo_of(web):
    nv, nl, nf = len(web.vertices), len(web.loops), len(web.polygons)
    geo = {'co': arr(web.vertices, 'co', nv, 3), 'lv': arr(web.loops, 'vertex_index', nl, dtype=np.int64),
           'ls': arr(web.polygons, 'loop_start', nf, dtype=np.int64), 'lt': arr(web.polygons, 'loop_total', nf, dtype=np.int64),
           'mi': arr(web.polygons, 'material_index', nf, dtype=np.int64)}
    geo['sharp'] = (arr(web.attributes['sharp_face'].data, 'value', nf, dtype=bool) if 'sharp_face' in web.attributes
                    else np.zeros(nf, dtype=bool))
    geo['uv'] = arr(web.uv_layers[0].data, 'uv', nl, 2) if web.uv_layers else np.zeros((nl, 2))
    return geo

def transfer(co_from, values, co_to, n=8):
    """values per vertex of one mesh -> another's vertices: inverse-distance mean of the n nearest"""
    from mathutils.kdtree import KDTree
    kd = KDTree(len(co_from))
    for i, c in enumerate(co_from): kd.insert(c, i)
    kd.balance()
    out = np.zeros((len(co_to),) + values.shape[1:], dtype=np.float64)
    for i, c in enumerate(co_to):
        hits = kd.find_n(c, n)
        w = np.array([1.0 / (d + 1e-3) for _, _, d in hits]); idx = [j for _, j, _ in hits]
        out[i] = (values[idx] * w.reshape((-1,) + (1,) * (values.ndim - 1))).sum(0) / w.sum()
    return out

def transfer_sides(web_from, front, back, web_to, n=8):
    """the two sides' values of single-sheet leaves -> another mesh's leaves: as transfer, each neighbour's sides
    swapped where its leaf faces the other way (so a vertex's front gets the light on the side its own normal is on)"""
    from mathutils.kdtree import KDTree
    nf, nt = len(web_from.vertices), len(web_to.vertices)
    cf, ct = arr(web_from.vertices, 'co', nf, 3), arr(web_to.vertices, 'co', nt, 3)
    Nf, Nt = arr(web_from.vertices, 'normal', nf, 3), arr(web_to.vertices, 'normal', nt, 3)
    kd = KDTree(nf)
    for i, c in enumerate(cf): kd.insert(c, i)
    kd.balance()
    F, B = np.zeros((nt, 3)), np.zeros((nt, 3))
    for i, c in enumerate(ct):
        hits = kd.find_n(c, n)
        idx = np.array([j for _, j, _ in hits]); w = np.array([1.0 / (d + 1e-3) for _, _, d in hits])[:, None]
        same = (Nf[idx] @ Nt[i] >= 0)[:, None]
        F[i] = (np.where(same, front[idx], back[idx]) * w).sum(0) / w.sum()
        B[i] = (np.where(same, back[idx], front[idx]) * w).sum(0) / w.sum()
    return F, B

def kmeans(P, k, rng, iters=12):
    k = min(k, len(P))
    C = P[rng.choice(len(P), k, replace=False)].copy()
    for _ in range(iters):
        lab = ((P[:, None, :] - C[None, :, :]) ** 2).sum(2).argmin(1)
        for j in range(k):
            m = lab == j
            if m.any(): C[j] = P[m].mean(0)
    return ((P[:, None, :] - C[None, :, :]) ** 2).sum(2).argmin(1)

def build_instances(parts, name, mats_of):
    """one mesh holding copies of web meshes: parts = [(kind, [Matrix world], [inst id], [rand])]. Built from arrays
    (copying and joining thousands of Blender meshes is slow and leaves their data behind)."""
    mats = []; mat_off = {}
    for k, *_ in parts:
        if k['name'] in mat_off: continue
        mat_off[k['name']] = len(mats); mats += list(mats_of(k))
    CO, LV, LS, LT, MI, UV, SH, INST, VID, RND = [], [], [], [], [], [], [], [], [], []
    voff = loff = 0
    for k, Ms, ids, rnds in parts:
        g = k['geo']; n = len(Ms)
        if not n: continue
        Mn = np.array([np.array(M) for M in Ms], dtype=np.float64)          # (n, 4, 4)
        co = np.einsum('nij,vj->nvi', Mn[:, :3, :3], g['co']) + Mn[:, None, :3, 3]
        CO.append(co.reshape(-1, 3))
        nv, nl, nf = len(g['co']), len(g['lv']), len(g['lt'])
        LV.append((g['lv'][None, :] + voff + nv * np.arange(n)[:, None]).ravel())
        LS.append((g['ls'][None, :] + loff + nl * np.arange(n)[:, None]).ravel())
        LT.append(np.tile(g['lt'], n)); MI.append(np.tile(g['mi'] + mat_off[k['name']], n)); SH.append(np.tile(g['sharp'], n))
        UV.append(np.tile(g['uv'], (n, 1)))
        INST.append(np.repeat(np.asarray(ids, dtype=np.int32), nv)); VID.append(np.tile(np.arange(nv, dtype=np.float32), n))
        RND.append(np.repeat(np.asarray(rnds, dtype=np.float32), nv))
        voff += nv * n; loff += nl * n
    cat = lambda L, dt: np.concatenate(L).astype(dt)
    me = bpy.data.meshes.new(name)
    co = cat(CO, np.float32); lv = cat(LV, np.int32); ls = cat(LS, np.int32); lt = cat(LT, np.int32)
    me.vertices.add(len(co)); me.loops.add(len(lv)); me.polygons.add(len(lt))
    me.vertices.foreach_set('co', co.ravel()); me.loops.foreach_set('vertex_index', lv)
    me.polygons.foreach_set('loop_start', ls); me.polygons.foreach_set('loop_total', lt)
    me.polygons.foreach_set('material_index', cat(MI, np.int32))
    me.update(calc_edges=True)
    sh = me.attributes.new('sharp_face', 'BOOLEAN', 'FACE'); sh.data.foreach_set('value', cat(SH, bool))
    uv = me.uv_layers.new(name='UVMap'); uv.data.foreach_set('uv', cat(UV, np.float32).ravel())
    for a, t, v in (('inst', 'INT', cat(INST, np.int32)), ('_vid', 'FLOAT', cat(VID, np.float32)), ('rand', 'FLOAT', cat(RND, np.float32))):
        me.attributes.new(a, t, 'POINT').data.foreach_set('value', v)
    for a in ('alb', 'light'): me.color_attributes.new(a, 'FLOAT_COLOR', 'POINT')
    for m in mats: me.materials.append(m)
    me.validate(clean_customdata=False)
    o = bpy.data.objects.new(name, me); scene.collection.objects.link(o)
    me.uv_layers.active = me.uv_layers['UVMap']
    try: me.uv_layers['UVMap'].active_render = True
    except Exception: pass
    return o

def read(o, name, kind='value', width=1):
    me = o.data; n = len(me.vertices)
    a = me.color_attributes[name] if kind == 'color' else me.attributes[name]
    buf = np.empty(n * width, dtype=np.int32 if name == 'inst' else np.float32); a.data.foreach_get(kind, buf)
    return buf.reshape(n, width) if width > 1 else buf

def plant_kinds():
    """the kinds of plant and prop: one per mesh, most instances first -> [(name, mesh name, instances, source file)]"""
    users = {}
    for cname in ('vegetation', 'planting', 'props'):
        if cname not in bpy.data.collections: continue
        for o in bpy.data.collections[cname].objects:
            # static_step, earlier in the same run, joins terrace-walls into 'web-walls' (and splits '-live' parts off)
            if o.type != 'MESH' or o.hide_render or o.get('far') or o.name == 'terrace-walls' or o.name.startswith('web-'): continue
            if not o.data.polygons: continue
            users.setdefault(o.data.name, []).append(o)
    log('plants:', sum(len(v) for v in users.values()), 'instances of', len(users), 'meshes')
    order = sorted(users.items(), key=lambda kv_: -len(kv_[1]))
    lim = kv('kinds')
    if lim: order = order[:int(lim)]
    out = []
    for mname, obs in order:
        f = (next((o.get('file') for o in obs if o.get('file')), '') or TREE_FILE.get(obs[0].get('plant', ''), '')).lower()
        safe = ''.join(c if c.isalnum() or c in '-_' else '_' for c in (f.replace('.glb', '') or mname))
        name = safe; n = 2
        while any(k[0] == name for k in out): name = f'{safe}-{n}'; n += 1
        out.append((name, mname, obs, f))
    return out

# ------------------------------------------------------------------------------- the kinds' own colour --
def glb_base_color(path):
    """the base-colour image of a .glb's first textured material, as stored in it -> (bytes, mime) or (None, None)"""
    b = open(path, 'rb').read()
    n = struct.unpack_from('<I', b, 12)[0]; J = json.loads(b[20:20 + n])
    o = 20 + n; BIN = b[o + 8:o + 8 + struct.unpack_from('<I', b, o)[0]]
    for m in J.get('materials', []):
        t = m.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        if t is None: continue
        tex = J['textures'][t['index']]
        ext = tex.get('extensions', {})
        src = next((ext[e]['source'] for e in ('EXT_texture_webp', 'EXT_texture_avif') if e in ext), tex.get('source'))
        im = J['images'][src]
        if 'bufferView' not in im: return None, None
        bv = J['bufferViews'][im['bufferView']]; s = bv.get('byteOffset', 0)
        return BIN[s:s + bv['byteLength']], im.get('mimeType')
    return None, None

def sniff(data):
    return '.webp' if data[:4] == b'RIFF' and data[8:12] == b'WEBP' else '.png' if data[:4] == b'\x89PNG' else '.jpg' if data[:2] == b'\xff\xd8' else None

def plain_image(mats):
    """the image a kind's colour is, unchanged: every material's Base Color straight from one Image Texture (its
    Color, sRGB, flat on the first UV map) -> the image, or None"""
    ims = set()
    for m in mats:
        if m is None: continue
        if not m.use_nodes: return None
        bs = [n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED']
        if len(bs) != 1 or not bs[0].inputs['Base Color'].is_linked: return None
        l = bs[0].inputs['Base Color'].links[0]; tn = l.from_node
        if tn.type != 'TEX_IMAGE' or l.from_socket.name != 'Color' or not tn.image or tn.projection != 'FLAT': return None
        if tn.image.colorspace_settings.name != 'sRGB': return None
        v = tn.inputs['Vector']
        if v.is_linked and not (v.links[0].from_node.type == 'UVMAP' and v.links[0].from_node.uv_map in ('', 'UVMap')): return None
        ims.add(tn.image)
    return ims.pop() if len(ims) == 1 else None

def image_mean(im):
    px = np.empty(im.size[0] * im.size[1] * 4, dtype=np.float32); im.pixels.foreach_get(px)
    return px.reshape(-1, 4)[:, :3].mean(0)

def kind_albedo(name, mname, mats, f):
    """the kind's colour image in plants/: the source model's own image when the material shows it unchanged, else
    Cycles' bake of the material's colour (Object Info random at 0.5, as the tints expect) at the size of its images.
    -> (manifest path, how)"""
    im = plain_image(mats)
    if im is not None:
        data = None; how = 'original'
        src = os.path.join(ROOT, 'blender', 'models', f) if f else ''
        if src and os.path.exists(src):
            d, _ = glb_base_color(src)
            ext = sniff(d) if d else None
            if ext:
                # the model's image, if it is the one the master scene shows (lookdev scales some to 1k there)
                tmp = os.path.join(OUT, 'plants', '_check' + ext); open(tmp, 'wb').write(d)
                chk = bpy.data.images.load(tmp)
                same = chk.size[0] >= im.size[0] and float(np.abs(image_mean(chk) - image_mean(im)).max()) < 0.02
                how = f'original from {f} ({chk.size[0]} px; {im.size[0]} px in the master scene)'
                bpy.data.images.remove(chk); os.remove(tmp)
                if same: data = d
        if data is None and im.packed_file:
            data = bytes(im.packed_file.data); how = f'original as packed in the scene ({im.size[0]} px)'
        if data is None and os.path.exists(bpy.path.abspath(im.filepath)):
            data = open(bpy.path.abspath(im.filepath), 'rb').read(); how = f'original file {os.path.basename(im.filepath)} ({im.size[0]} px)'
        ext = sniff(data) if data else None
        if ext:
            for e in ('.webp', '.png', '.jpg'):
                p = os.path.join(OUT, 'plants', name + '-albedo' + e)
                if os.path.exists(p): os.remove(p)
            open(os.path.join(OUT, 'plants', name + '-albedo' + ext), 'wb').write(data)
            return f'plants/{name}-albedo{ext}', how
    size = max([max(n.image.size) for m in mats if m and m.use_nodes for n in m.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image] or [1024])
    size = S(min(4096, max(1024, size)))
    me = bpy.data.meshes[mname].copy(); me.name = 'tex-' + name
    for u in list(me.uv_layers)[1:]: me.uv_layers.remove(u)
    me.uv_layers.active = me.uv_layers[0]
    try: me.uv_layers[0].active_render = True
    except Exception: pass
    me.attributes.new('rand', 'FLOAT', 'POINT').data.foreach_set('value', np.full(len(me.vertices), 0.5, dtype=np.float32))
    for i, m in enumerate(list(me.materials)):
        if m is None: continue
        mc = m.copy(); mc.name = f'tex-{name}-{i}'
        if mc.use_nodes: random_from_attribute(mc)
        me.materials[i] = mc
    o = bpy.data.objects.new('tex-' + name, me); scene.collection.objects.link(o); o.location = (0, 0, -3000.0)
    img = new_image(name + '-albedo', size)
    bake([o], 'albedo', 4, images={m.name: img for m in me.materials if m is not None}, margin=8)
    px = pixels(img)[..., :3].copy()
    mc = [m for m in me.materials if m is not None]
    bpy.data.images.remove(img); bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
    for m in mc: bpy.data.materials.remove(m)
    for e in ('.webp', '.png', '.jpg'):
        p = os.path.join(OUT, 'plants', name + '-albedo' + e)
        if os.path.exists(p): os.remove(p)
    save_pixels(encode_srgb(px), os.path.join(OUT, 'plants', name + '-albedo.png'))
    return f'plants/{name}-albedo.png', f'baked at {size} px (covered {(px.sum(2) > 0).mean() * 100:.0f}%)'

def textures_step():
    """the textured kinds' colour images again, into the plants already exported (their meshes keep the source's UVs)"""
    entries = {e['name']: e for e in manifest.get('plants', [])}
    n = 0
    for name, mname, obs, f in plant_kinds():
        e = entries.get(name)
        if not e or not e.get('textured'): continue
        e['albedo'], how = kind_albedo(name, mname, list(bpy.data.meshes[mname].materials), f)
        e['albedo_srgb'] = True; n += 1
        log(f'  {name}: {how}')
    save_manifest(); log('textures done:', n, 'kinds')

def plants_step():
    """Every plant, tree and prop instance in the scene, as Cycles lights it, at a size the browser can hold:
    light(instance, vertex) ~ pattern(vertex) x probe(instance, cluster(vertex)). The pattern is the kind's own
    light structure (self-shadowing, the shaded inside of a crown), the 16 probes per instance carry where it stands
    (a building's shadow over half a tree, the terrain's bounce, the lamps). Both come from Cycles bakes of every
    instance's vertices, in batches: the instances of a batch stand in for their originals, the rest of the scene
    (the other plants included) is the master scene as it renders."""
    rng = np.random.default_rng(11)
    # 1. the web mesh of each kind, its own copies of its materials, its probe clusters, its arrays
    kinds = []
    for name, mname, obs, f in plant_kinds():
        src = bpy.data.meshes[mname]
        src_tris = sum(len(p.vertices) - 2 for p in src.polygons)
        budget = next(b for test, b in BUDGET if test(mname, f))
        foliage = any(c.name in ('vegetation', 'planting') for o in obs[:1] for c in o.users_collection)
        # the show flat's furniture and the few one-off props: the camera stands a few metres off, and there are few
        if len(obs) <= 4 and not foliage: budget = max(budget, 20000)
        web, note = web_mesh(src, budget, name, rng, foliage)
        for i, m in enumerate(list(web.materials)):
            if m is None: continue
            mc = m.copy(); mc.name = f'web-{name}-{i}'
            if mc.use_nodes: random_from_attribute(mc)
            web.materials[i] = mc
        nv = len(web.vertices); geo = geo_of(web)
        hi = None
        if f in HI and src_tris > HI[f] * 1.5 and len(obs) > 40:
            hme, hnote = web_mesh(src, HI[f], name + '-hi', rng, foliage)
            for i, m in enumerate(web.materials): hme.materials[i] = m
            hi = {'name': name + '-hi', 'web': hme, 'geo': geo_of(hme), 'tris': sum(len(p.vertices) - 2 for p in hme.polygons)}
            note += f'; near the camera {hi["tris"]:,d} tris{hnote}'
        textured = has_texture(src) and bool(web.uv_layers)
        leaf = None
        if 'foliage:' in note.split(';')[0]:
            lab = vertex_islands(web); ftri = geo['lt'] - 2
            itri = np.bincount(lab[geo['lv'][geo['ls']]], weights=ftri, minlength=int(lab.max()) + 1)
            leaf = itri[lab] < 64
        kinds.append({'name': name, 'mesh': mname, 'file': f, 'web': web, 'hi': hi, 'leaf': leaf, 'obs': obs, 'textured': textured, 'nv': nv, 'geo': geo,
                      'clus': kmeans(geo['co'], PROBES, rng), 'rand': rng.random(len(obs)).astype(np.float32),
                      'tris': sum(len(p.vertices) - 2 for p in web.polygons), 'src_tris': src_tris})
        log(f'  {name:24s} x{len(obs):5d}  {src_tris:8,d} -> {kinds[-1]["tris"]:6,d} tris, {nv:6,d} vertices{"  textured" if textured else ""}{note}')
    start = 0
    for k in kinds:
        k['start'] = start; start += len(k['obs'])
        k['L'] = np.zeros((len(k['obs']), k['nv'], 3), dtype=np.float32); k['A'] = np.zeros_like(k['L'])
        k['Lb'] = np.zeros_like(k['L']) if k['leaf'] is not None else None    # the leaves' other side
    log(f'  instances: {start}, {sum(k["nv"] * len(k["obs"]) for k in kinds):,d} vertices, {sum(k["tris"] * len(k["obs"]) for k in kinds):,d} triangles')
    mats_of = lambda k: [m for m in k['web'].materials]
    def active(o, name): o.data.color_attributes.active_color = o.data.color_attributes[name]
    # 2. the kinds' own colour: the textured kinds' image (the source model's own, or a bake at its size: see
    #    kind_albedo); one reference each (random 0.5) far below the world, and every reference's colour per vertex
    for k in kinds:
        if k['textured']:
            k['albedo'], how = kind_albedo(k['name'], k['mesh'], list(bpy.data.meshes[k['mesh']].materials), k['file'])
            log(f'  {k["name"]} colour: {how}')
    rot = lambda k: k['obs'][0].matrix_world.to_3x3().to_4x4()
    R = build_instances([(k, [Matrix.Translation((i * 40.0, 0, -3000.0)) @ rot(k)], [i], [0.5]) for i, k in enumerate(kinds)] +
                        [(k['hi'], [Matrix.Translation((i * 40.0, 40.0, -3000.0)) @ rot(k)], [len(kinds) + i], [0.5])
                         for i, k in enumerate(kinds) if k['hi']], 'web-plant-refs', mats_of)
    active(R, 'alb'); bake([R], 'albedo', 4)
    Rinst, Rvid, Ralb = read(R, 'inst'), read(R, '_vid').astype(np.int64), read(R, 'alb', 'color', 4)[:, :3]
    for i, k in enumerate(kinds):
        m = Rinst == i; k['a_ref'] = np.zeros((k['nv'], 3), dtype=np.float32); k['a_ref'][Rvid[m]] = Ralb[m]
    # 2b. the procedural kinds' colour as Cycles sees the source plant from just outside the web mesh: decimation
    #     leaves lavender's flower spikes as slivers, and the web mesh's own material on itself misses their violet.
    #     a_ref (self-baked, like every instance's colour) still sets the tints; a_out is the colour that is drawn
    proc = [(i, k) for i, k in enumerate(kinds) if not k['textured']]
    if proc:
        srcs = []
        for i, k in proc:
            t = bpy.data.objects.new('sta-' + k['name'], bpy.data.meshes[k['mesh']]); scene.collection.objects.link(t)
            t.matrix_world = Matrix.Translation((i * 40.0, 0, -3000.0)) @ rot(k); srcs.append(t)
        R.data.color_attributes.new('alb2', 'FLOAT_COLOR', 'POINT'); active(R, 'alb2')
        bpy.ops.object.select_all(action='DESELECT')
        for t in srcs: t.select_set(True)
        R.select_set(True); bpy.context.view_layer.objects.active = R
        scene.cycles.samples = 16
        t0 = time.time()
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, use_selected_to_active=True, cage_extrusion=0.25,
                            max_ray_distance=0.6, target='VERTEX_COLORS', use_clear=True)
        log(f'  baked the colour of {len(srcs)} procedural kinds from their sources in {time.time() - t0:.0f}s')
        Ralb2 = read(R, 'alb2', 'color', 4)[:, :3]
        for t in srcs: bpy.data.objects.remove(t)
        for i, k in proc:
            m = Rinst == i; a = np.zeros((k['nv'], 3), dtype=np.float32); a[Rvid[m]] = Ralb2[m]
            miss = a.sum(1) <= 0
            a[miss] = k['a_ref'][miss]                     # rays that found nothing keep the web mesh's own colour
            k['a_out'] = a
            log(f'  {k["name"]}: colour {k["a_ref"].mean(0).round(3)} on itself, {a.mean(0).round(3)} from the source ({miss.mean() * 100:.0f}% missed)')
    me = R.data; bpy.data.objects.remove(R); bpy.data.meshes.remove(me)
    # 3. the instances, in batches: colour and light per vertex
    batches, cur, size = [], [], 0
    for k in kinds:
        per = max(1, (BATCH_VERTS - 1) // max(1, k['nv']))
        for j0 in range(0, len(k['obs']), per):
            js = list(range(j0, min(len(k['obs']), j0 + per)))
            v = len(js) * k['nv']
            if cur and size + v > BATCH_VERTS: batches.append(cur); cur, size = [], 0
            cur.append((k, js)); size += v
    if cur: batches.append(cur)
    for bi, batch in enumerate(batches):
        t = time.time()
        for k, js in batch:
            for j in js: k['obs'][j].hide_render = True
        J = build_instances([(k, [k['obs'][j].matrix_world for j in js], [k['start'] + j for j in js], [float(k['rand'][j]) for j in js])
                             for k, js in batch], f'web-plants-{bi}', mats_of)
        log(f'  batch {bi + 1}/{len(batches)}: {len(J.data.vertices):,d} vertices, {sum(len(js) for _, js in batch)} instances ({time.time() - t:.0f}s)')
        active(J, 'alb'); bake([J], 'albedo', 4)
        active(J, 'light'); bake([J], 'light', max(16, SAMPLES // 4))
        inst, vid = read(J, 'inst'), read(J, '_vid').astype(np.int64)
        alb, lig = read(J, 'alb', 'color', 4)[:, :3], read(J, 'light', 'color', 4)[:, :3] * FILM
        lig2 = None
        if any(k['leaf'] is not None for k, _ in batch):
            # a thinned crown lets the sun far deeper in than the real one: bake its leaves again with the originals
            # back in place and the thinned copy invisible to rays, so each leaf vertex gets the light at that point
            # inside the real crown. Trunks and branches keep the first bake (their decimated surface lies on the
            # original's and would shadow itself)
            for k, js in batch:
                for j in js: k['obs'][j].hide_render = False
            for a in ('visible_shadow', 'visible_diffuse', 'visible_glossy', 'visible_transmission', 'visible_volume_scatter'):
                if hasattr(J, a): setattr(J, a, False)
            J.data.color_attributes.new('light2', 'FLOAT_COLOR', 'POINT'); active(J, 'light2')
            bake([J], 'light', max(16, SAMPLES // 4))
            lig2 = read(J, 'light2', 'color', 4)[:, :3] * FILM
            # and their other side: a leaf is a single sheet, and Cycles shades the side the camera sees with the
            # light on that side (the bake only sees the side its normal points to). Against the sun the camera
            # sees the shaded sides: without this a backlit crown came out as bright as a sunlit one
            J.data.flip_normals()
            J.data.color_attributes.new('light3', 'FLOAT_COLOR', 'POINT'); active(J, 'light3')
            bake([J], 'light', max(16, SAMPLES // 4))
            lig3 = read(J, 'light3', 'color', 4)[:, :3] * FILM
        for k, js in batch:
            m = (inst >= k['start']) & (inst < k['start'] + len(k['obs']))
            L_ = lig[m]
            if lig2 is not None and k['leaf'] is not None:
                lf = k['leaf'][vid[m]]
                L_ = np.where(lf[:, None], lig2[m], L_)
                k['Lb'][inst[m] - k['start'], vid[m]] = np.where(lf[:, None], lig3[m], L_)
                if js: log(f'    {k["name"]}: leaves {lig[m][lf].mean():.3f} in the thinned crown, {lig2[m][lf].mean():.3f} in the real one, '
                           f'{lig3[m][lf].mean():.3f} on their other side')
            k['L'][inst[m] - k['start'], vid[m]] = L_; k['A'][inst[m] - k['start'], vid[m]] = alb[m]
            for j in js: k['obs'][j].hide_render = False
        me = J.data; bpy.data.objects.remove(J); bpy.data.meshes.remove(me)
    # 4. per kind: pattern and probes, colour (texture or per vertex) and each instance's tint, its mesh
    manifest['plants'] = []
    xf, probes = [], []
    for k in kinds:
        cnt = len(k['obs']); nv = k['nv']; cl = k['clus']; L = k['L']; A = k['A']; Lb = k['Lb']
        # probes: each cluster's mean light per instance (both sides of the leaves); pattern: each vertex over its
        # probe, averaged over instances (a second one for the leaves' other side)
        Lp = L if Lb is None else 0.5 * (L + Lb)
        P = np.zeros((cnt, PROBES, 3), dtype=np.float32)
        for j in range(PROBES):
            sel = cl == j
            if sel.any(): P[:, j] = Lp[:, sel].mean(1)
        wgt = P[:, cl].mean(2, keepdims=True)          # instances in the dark say little about the pattern
        fit = lambda L_: (L_ / (P[:, cl] + 1e-4) * wgt).sum(0) / (wgt.sum(0) + 1e-6)
        pattern = fit(L); pattern2 = fit(Lb) if Lb is not None else None
        err = float(np.abs(pattern[None] * P[:, cl] - L).mean() / (L.mean() + 1e-6))
        if Lb is not None: log(f'  {k["name"]}: leaves front {L[:, k["leaf"]].mean():.3f}, back {Lb[:, k["leaf"]].mean():.3f}, '
                               f'back fit error {np.abs(pattern2[None] * P[:, cl] - Lb).mean() / (Lb.mean() + 1e-6) * 100:.0f}%')
        probes.append(P)
        tints = A.mean(axis=1) / (k['a_ref'].mean(axis=0) + 1e-4)
        web = k['web']
        web.attributes.new('_pattern', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', pattern.ravel().astype(np.float32))
        web.attributes.new('_probe', 'FLOAT', 'POINT').data.foreach_set('value', cl.astype(np.float32))
        if pattern2 is not None:
            web.attributes.new('_pattern2', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', pattern2.ravel().astype(np.float32))
        entry = {'name': k['name'], 'glb': f'plants/{k["name"]}.glb', 'start': k['start'], 'count': cnt, 'vertices': nv,
                 'tris': k['tris'], 'textured': k['textured']}
        if k['textured']:
            entry['albedo'] = k['albedo']; entry['albedo_srgb'] = True
        else:
            web.attributes.new('_albedo', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', k.get('a_out', k['a_ref']).ravel().astype(np.float32))
        tmp = bpy.data.objects.new('export-' + k['name'], web); scene.collection.objects.link(tmp)
        one_material([tmp])
        export_glb([tmp], os.path.join(OUT, 'plants', k['name'] + '.glb'), uv=k['textured'], attributes=True, normals=False)
        bpy.data.objects.remove(tmp)
        if k['hi']:
            h = k['hi']; hw = h['web']; hco = h['geo']['co']
            if pattern2 is not None: hp, hp2 = transfer_sides(k['web'], pattern.astype(np.float64), pattern2.astype(np.float64), hw)
            else: hp = transfer(k['geo']['co'], pattern.astype(np.float64), hco)
            hc = transfer(k['geo']['co'], np.eye(PROBES)[cl], hco).argmax(1)    # majority of the neighbours' clusters
            hw.attributes.new('_pattern', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', hp.ravel().astype(np.float32))
            hw.attributes.new('_probe', 'FLOAT', 'POINT').data.foreach_set('value', hc.astype(np.float32))
            if pattern2 is not None:
                hw.attributes.new('_pattern2', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', hp2.ravel().astype(np.float32))
            if not k['textured']:
                ha = transfer(k['geo']['co'], k.get('a_out', k['a_ref']).astype(np.float64), hco)
                hw.attributes.new('_albedo', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', ha.ravel().astype(np.float32))
            tmp = bpy.data.objects.new('export-' + h['name'], hw); scene.collection.objects.link(tmp)
            one_material([tmp])
            export_glb([tmp], os.path.join(OUT, 'plants', h['name'] + '.glb'), uv=k['textured'], attributes=True, normals=False)
            bpy.data.objects.remove(tmp)
            entry['hi'] = {'glb': f'plants/{h["name"]}.glb', 'tris': h['tris'], 'vertices': len(hco)}
        for o, tint in zip(k['obs'], tints):
            M = B2T @ o.matrix_world @ T2B
            xf.append([M[r][cc] for cc in range(4) for r in range(3)] + [float(x) for x in tint])
        manifest['plants'].append(entry)
        save_manifest()
        log(f'  {k["name"]}: probe fit error {err * 100:.0f}%, light {L.mean():.3f}, tint {tints.min(axis=0).round(2)}..{tints.max(axis=0).round(2)}')
        k['L'] = k['A'] = k['Lb'] = None
    np.array(xf, dtype=np.float32).tofile(os.path.join(OUT, 'plants', 'instances.bin'))
    # the probes: PROBES texels per instance, one after another, 256 texels a row
    flat = encode_light(np.concatenate(probes).reshape(-1, 3))
    W = 256; H = -(-len(flat) // W)
    pad = np.zeros((W * H, 3), dtype=np.float32); pad[:len(flat)] = flat
    save_pixels(pad.reshape(H, W, 3), os.path.join(OUT, 'plants', 'probes.png'))
    manifest['instances'] = {'file': 'plants/instances.bin', 'stride': 15, 'count': len(xf),
                             'layout': '3x4 matrix column-major (three.js space), tint rgb'}
    manifest['probes'] = {'file': 'plants/probes.png', 'per': PROBES, 'width': W, 'height': H,
                          'layout': 'instance i, probe p -> texel i * per + p, row-major from the top'}
    save_manifest(); log('plants done:', len(xf), 'instances,', sum(k['tris'] * len(k['obs']) for k in kinds), 'triangles')

# ========================================================================================= the sky ==
def sky_step():
    cam_d = bpy.data.cameras.new('sky-cam'); cam_d.type = 'PANO'
    try: cam_d.panorama_type = 'EQUIRECTANGULAR'
    except Exception: cam_d.cycles.panorama_type = 'EQUIRECTANGULAR'
    cam = bpy.data.objects.new('sky-cam', cam_d); scene.collection.objects.link(cam)
    cam.location = (0, 0, 40); cam.rotation_euler = (math.pi / 2, 0, 0)
    hidden = [o for o in scene.objects if not o.hide_render and o.type not in ('CAMERA', 'LIGHT')]
    for o in hidden: o.hide_render = True
    scene.render.use_persistent_data = False
    scene.camera = cam; scene.render.resolution_x, scene.render.resolution_y = (512, 256) if TEST else (4096, 2048)
    scene.render.resolution_percentage = 100; scene.cycles.samples = 16 if TEST else 64
    ims = scene.render.image_settings; ims.file_format = 'OPEN_EXR'; ims.color_depth = '32'; ims.color_mode = 'RGB'
    exr = os.path.join(OUT, 'sky.exr'); scene.render.filepath = exr
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(exr)
    P = pixels(im)[..., :3]
    save_pixels(encode_light(P), os.path.join(OUT, 'sky.png'))
    bpy.data.images.remove(im); os.remove(exr)
    for o in hidden: o.hide_render = False
    s = bpy.data.objects['sun']
    # Cycles' equirectangular, measured with coloured markers (camera turned to look along Blender +Y): +Y at u 0.5,
    # +X at u 0.75 (u grows turning right), v from the top = acos(z) / pi. The sky's glow is no guide: the sky
    # model's sun_rotation in build_world.py puts it some 75 degrees off the sun lamp's bearing
    d = -(s.matrix_world.to_3x3() @ Vector((0, 0, -1))).normalized()
    manifest['sky'] = {'file': 'sky.png', 'camera_z': 40.0, 'u0': 0.5,
                       'u0_is': 'u of three.js -Z (Blender +Y); u grows towards +X',
                       'sun_uv': [0.5 + math.atan2(d.x, d.y) / (2 * math.pi), math.acos(max(-1.0, min(1.0, d.z))) / math.pi]}
    manifest['sun'] = {'dir': to3(-(s.matrix_world.to_3x3() @ Vector((0, 0, -1))).normalized()),
                       'strength': s.data.energy, 'angle': s.data.angle, 'color': list(s.data.color)}
    save_manifest(); log('sky done')

if __name__ == '__main__':
    for st in STEPS:
        log('step', st)
        {'lut': lut_step, 'static': static_step, 'terrain': terrain_step, 'sunvis': sunvis_step, 'plants': plants_step,
         'textures': textures_step, 'sky': sky_step}[st]()
    save_manifest()
    log('export done ->', OUT)
