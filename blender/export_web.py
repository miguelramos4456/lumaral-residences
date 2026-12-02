"""
Lumaral Residences: the Blender world (blender/out/lumaral.blend) exported for the live three.js site.

  blender -b blender/out/lumaral.blend -P blender/export_web.py -- [steps...] [--test] [--samples N]
  steps: protos sky static terrain (default: all). --test bakes small and fast (to check the pipeline).
  then: node scripts/publish-world.mjs   (WebP textures, mesh LODs, meshopt -> public/world/)

What is baked and what is live
  static geometry (buildings, site, planting beds, road, walls, the show-apartment shell) and the terrain are
  baked in Cycles: a diffuse-colour atlas (sharp, few samples) and a diffuse-lighting atlas (direct + indirect:
  the evening sun, every shadow, including those of the trees on the ground, and the bounce light; many samples,
  half the resolution). The site multiplies them and tone-maps like Blender (AgX).
  Everything instanced (12k plants, palms, cypresses, loungers, cars, boats...) is drawn live from one mesh per
  kind (LODs made by publish-world.mjs) and a list of transforms; each instance carries how much evening sun
  reaches it (ray cast here) so a tree in a building's shadow is darker, as in the renders.
  Glass, lamps, the pool and the sea are drawn with live materials.

Writes blender/web/: manifest.json, instances.bin, protos/*.glb, static/*.glb + *_albedo.png + *_light.png,
terrain/*.glb + *.png, sky.hdr. Coordinates in the manifest are three.js ones (Y up, sea towards +Z).
"""
import bpy, bmesh, json, math, os, sys, time, random
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
TEST = '--test' in argv
# Cycles baking of the full scene runs at ~44k samples/s on this machine's integrated GPU (renders: ~4M/s), hours per
# atlas: by default the static geometry and terrain export without bakes and are lit live; --bake for a strong GPU
BAKE = '--bake' in argv
def opt(name, default):
    if name in argv:
        i = argv.index(name); v = argv[i + 1]; del argv[i:i + 2]; return v
    return default
SAMPLES = int(opt('--samples', '8' if TEST else '160'))
STEPS = [a for a in argv if not a.startswith('--') and '=' not in a] or ['protos', 'static', 'terrain', 'sky']
OUT = os.path.join(ROOT, 'blender', 'web' + ('-test' if TEST else ''))
for d in ('', 'protos', 'static', 'terrain'): os.makedirs(os.path.join(OUT, d), exist_ok=True)
scene = bpy.context.scene
T0 = time.time()
def log(*a): print(f'[{time.time() - T0:7.1f}s]', *a, flush=True)

# Blender (Z up) -> three.js (Y up): (x, y, z) -> (x, z, -y), as the glTF exporter does
B2T = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
T2B = B2T.inverted()
def to3(v): return [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]

manifest_path = os.path.join(OUT, 'manifest.json')
manifest = json.load(open(manifest_path)) if os.path.exists(manifest_path) else {}
def save_manifest():
    json.dump(manifest, open(manifest_path, 'w'), indent=1)

# ------------------------------------------------------------------------------------ cycles --
def setup_cycles():
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for dt in ('OPTIX', 'CUDA', 'HIP', 'ONEAPI'):
        try:
            prefs.compute_device_type = dt; prefs.get_devices()
            devs = [d for d in prefs.devices if d.type == dt]
            if devs:
                for d in prefs.devices: d.use = d.type == dt
                scene.cycles.device = 'GPU'; log('device', dt, [d.name for d in devs]); return
        except Exception:
            pass
    scene.cycles.device = 'CPU'
setup_cycles()
# persistent data: the 12k-instance scene syncs to the GPU once for all the bakes. The sky render hides every
# object, and a cached scene carries that into later bakes (black colour atlases): so the sky goes last.
scene.render.use_persistent_data = True

GLTF_PROPS = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
def export_glb(obs, path, materials=True, uv=True, colors=False, images=True):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    kw = dict(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
              export_texcoords=uv, export_normals=True, export_materials='EXPORT' if materials else 'NONE',
              export_animations=False, export_cameras=False, export_lights=False, export_extras=False,
              export_vertex_color='ACTIVE' if colors else 'NONE', export_colors=colors,
              export_image_format='AUTO' if images else 'NONE')
    bpy.ops.export_scene.gltf(**{k: v for k, v in kw.items() if k in GLTF_PROPS or k == 'filepath'})

# =========================================================================== instanced protos ==
FOLIAGE_TINT = ((0.55, 0.70, 0.42), (0.85, 0.82, 0.60))  # the maquis shrub's colour ramp (lentisk -> broom)
def ramp_tint(me):
    """the two colours of a shrub material's ramp (multiplied into the leaf texture per bush)"""
    for m in me.materials:
        if m is None or not m.use_nodes: continue
        r = next((n for n in m.node_tree.nodes if n.type == 'VALTORGB'), None)
        if r is not None: return [list(r.color_ramp.elements[0].color)[:3], list(r.color_ramp.elements[1].color)[:3]]
    return FOLIAGE_TINT
def kind_of(name, o):
    f = o.get('file', '') if o else ''
    if name.startswith('shrub'): return 'shrub'
    if name == 'rock': return 'rock'
    if f in ('olive-tree.glb', 'palm.glb', 'cypress.glb') or (o and o.name.startswith(('hill-tree', 'grove-olive', 'plain-olive', 'garden-olive', 'pine', 'wild-olive'))): return 'tree'
    if f.startswith('car-'): return 'car'
    if f == 'yacht.glb': return 'boat'
    if o and o.material_slots and o.material_slots[0].material and o.material_slots[0].material.name.startswith('foliage2'): return 'clump'
    return 'prop'

def protos_step():
    users = {}
    for cname in ('vegetation', 'props', 'parts'):
        for o in bpy.data.collections[cname].objects:
            # far plants (blender/scenery.py) are drawn by the terrain's aerial textures, not as live instances
            if o.type == 'MESH' and not o.get('far'): users.setdefault(o.data.name, []).append((cname, o))
    groups = {}
    for mname, lst in users.items():
        cname, o = lst[0]
        if mname == 'terrace-walls': continue                     # static, baked
        if cname == 'parts' and len(lst) == 1 and kind_of(mname, o) != 'clump' and not o.name.startswith('bed-cover'): continue  # baked with the parts
        groups[mname] = [x[1] for x in lst]
    sun_d = (-(bpy.data.objects['sun'].matrix_world.to_3x3() @ Vector((0, 0, -1)))).normalized()  # towards the sun
    # what shades a plant in the evening: the hills and the buildings (not the other plants)
    from mathutils.bvhtree import BVHTree
    verts, polys = [], []
    for o in [bpy.data.objects['terrain']] + [o for o in bpy.data.collections['development'].objects if o.type == 'MESH']:
        M = o.matrix_world; off = len(verts)
        verts += [M @ v.co for v in o.data.vertices]
        polys += [tuple(off + i for i in p.vertices) for p in o.data.polygons]
    shade = BVHTree.FromPolygons(verts, polys)
    floats = []; protos = []
    for k_, (mname, obs) in enumerate(sorted(groups.items(), key=lambda kv: -len(kv[1]))):
        if TEST and k_ >= 3: break
        me = bpy.data.meshes[mname]
        safe = ''.join(c if c.isalnum() or c in '-_' else '_' for c in (obs[0].get('file', '') or mname).replace('.glb', ''))
        if mname == 'shrub': safe = 'shrub'
        if mname == 'rock': safe = 'rock'
        name = safe; n = 2
        while any(p['name'] == name for p in protos): name = f'{safe}-{n}'; n += 1
        kind = kind_of(mname, obs[0])
        # the prototype: the shared mesh at the origin (for the shrub, the olive's own textured materials)
        tmp = bpy.data.objects.new('export-' + name, me); scene.collection.objects.link(tmp)
        # the nearest level of detail: render meshes are ~600k triangles; publish-world.mjs simplifies further
        tris = sum(len(p.vertices) - 2 for p in me.polygons)
        budget = {'tree': 24000, 'shrub': 9000, 'car': 30000, 'boat': 20000, 'prop': 12000, 'rock': 4000, 'clump': 10 ** 9}.get(kind, 12000)
        if tris > budget:
            md = tmp.modifiers.new('lod0', 'DECIMATE'); md.ratio = budget / tris
        swapped = []
        tinted = mname.startswith('shrub') or bool(me.get('orig_mats'))  # shrubs, pines: a per-instance colour ramp
        if tinted:
            origs = list(me.get('orig_mats', []))
            for i, s in enumerate(me.materials):
                orig = bpy.data.materials.get(origs[i] if i < len(origs) else (s.name.replace('shrub-', '', 1) if s else ''))
                if orig: swapped.append((i, s)); me.materials[i] = orig
        export_glb([tmp], os.path.join(OUT, 'protos', name + '.glb'), colors=(kind == 'clump'))
        for i, s in swapped: me.materials[i] = s
        bpy.data.objects.remove(tmp)
        lo = Vector([min(v.co[i] for v in me.vertices) for i in range(3)]); hi = Vector([max(v.co[i] for v in me.vertices) for i in range(3)])
        # instances: three.js affine (3x4, column-major) + evening sun (0..1) + a random value
        start = len(floats) // 14
        for o in obs:
            M = B2T @ o.matrix_world @ T2B
            el = [M[r][c] for c in range(4) for r in range(3)]
            # sun: rays towards the sun from the top of the canopy and from its sunny side at mid height
            w = o.matrix_world
            half = 0.5 * max((w.to_3x3() @ Vector((hi.x - lo.x, 0, 0))).length, (w.to_3x3() @ Vector((0, hi.y - lo.y, 0))).length)
            ctop = w @ Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z * 0.92)); cmid = w @ Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z * 0.5))
            lit = 0.0
            for p in (ctop + sun_d * 0.3, cmid + sun_d * (half + 0.3)):
                lit += 0.0 if shade.ray_cast(p, sun_d, 800)[0] is not None else 0.5
            r = random.Random(hash(o.name) & 0xffffffff).random()
            floats += el + [lit, r]
        cnt = len(obs)
        radius = (hi - lo).length / 2 * max(o.matrix_world.to_3x3().col[0].length for o in obs[:50])
        protos.append({'name': name, 'mesh': mname, 'kind': kind, 'file': f'protos/{name}.glb', 'start': start, 'count': cnt,
                       'tris': sum(len(p.vertices) - 2 for p in me.polygons), 'radius': round(radius, 2),
                       'tint': ramp_tint(me) if tinted else None})
        if mname == 'tree-pine': protos[-1]['crown'] = 0.62  # the umbrella crown starts this high (far canopy volume)
        log(f'proto {name:22s} {kind:6s} x{cnt:5d} tris={protos[-1]["tris"]:,}')
    np.array(floats, dtype=np.float32).tofile(os.path.join(OUT, 'instances.bin'))
    manifest['instances'] = {'file': 'instances.bin', 'stride': 14, 'count': len(floats) // 14}
    manifest['protos'] = protos
    s = bpy.data.objects['sun']
    sun_dir = (s.matrix_world.to_3x3() @ Vector((0, 0, -1))).normalized()
    manifest['sun'] = {'dir': to3(-sun_dir), 'color': list(s.data.color), 'energy': s.data.energy}
    save_manifest()

# ===================================================================================== the sky ==
def sky_step():
    cam_d = bpy.data.cameras.new('sky-cam'); cam_d.type = 'PANO'
    try: cam_d.panorama_type = 'EQUIRECTANGULAR'
    except Exception: cam_d.cycles.panorama_type = 'EQUIRECTANGULAR'
    cam = bpy.data.objects.new('sky-cam', cam_d); scene.collection.objects.link(cam)
    cam.location = (0, 0, 40); cam.rotation_euler = (math.pi / 2, 0, 0)
    hidden = [o for o in bpy.data.objects if not o.hide_render and o.type != 'CAMERA']
    for o in hidden: o.hide_render = True
    prev = (scene.camera, scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples, scene.render.resolution_percentage)
    scene.camera = cam; scene.render.resolution_x, scene.render.resolution_y = (512, 256) if TEST else (2048, 1024)
    scene.render.resolution_percentage = 100; scene.cycles.samples = 16 if TEST else 64
    scene.render.image_settings.file_format = 'HDR'
    scene.render.filepath = os.path.join(OUT, 'sky.hdr')
    bpy.ops.render.render(write_still=True)
    for o in hidden: o.hide_render = False
    scene.camera, scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples, scene.render.resolution_percentage = prev
    manifest['sky'] = {'file': 'sky.hdr', 'strength': 1.0}
    save_manifest(); log('sky done')

# ================================================================================== the bakes ==
def new_image(name, size, data=False):
    im = bpy.data.images.get(name)
    if im: bpy.data.images.remove(im)
    im = bpy.data.images.new(name, size, size, alpha=False, float_buffer=data)
    if data: im.colorspace_settings.name = 'Non-Color'
    return im

def bake_into(obs, img, kind, samples, margin):
    """bake into img through an active image node in every material of obs (removed afterwards)"""
    added = []
    for o in obs:
        for slot in o.material_slots:
            m = slot.material
            if m is None or not m.use_nodes: continue
            nd = m.node_tree.nodes.new('ShaderNodeTexImage'); nd.image = img
            m.node_tree.nodes.active = nd; added.append((m, nd))
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    scene.cycles.samples = samples
    b = scene.render.bake
    b.use_clear = True; b.margin = margin; b.target = 'IMAGE_TEXTURES'; b.use_selected_to_active = False
    if kind == 'albedo':
        b.use_pass_direct = False; b.use_pass_indirect = False; b.use_pass_color = True
    else:
        b.use_pass_direct = True; b.use_pass_indirect = True; b.use_pass_color = False
    t = time.time()
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'} if kind == 'albedo' else {'DIRECT', 'INDIRECT'},
                        margin=margin, use_clear=True, target='IMAGE_TEXTURES', use_selected_to_active=False)
    for m, nd in added: m.node_tree.nodes.remove(nd)
    log(f'  baked {kind} {img.size[0]}px x{samples} in {time.time() - t:.0f}s')

def save_albedo(img, path):
    img.filepath_raw = path; img.file_format = 'PNG'; img.save()

def save_light(img, path, blur=True):
    """diffuse lighting, encoded for 8 bits: y = (L / (1 + L)) ^ (1 / 2.2); decode L = y' / (1 - y'), y' = y ^ 2.2"""
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32); img.pixels.foreach_get(px); px = px.reshape(h, w, 4)
    L = np.clip(px[..., :3], 0, None)
    if blur:  # bakes: a light 3x3 box blur against the bake noise (renders are denoised already)
        k = np.zeros_like(L)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1): k += np.roll(np.roll(L, dy, 0), dx, 1)
        L = L * 0.5 + (k / 9) * 0.5
    y = (L / (1 + L)) ** (1 / 2.2)
    out = bpy.data.images.new(os.path.basename(path), w, h, alpha=False)
    out.colorspace_settings.name = 'Non-Color'
    o4 = np.ones((h, w, 4), dtype=np.float32); o4[..., :3] = y
    out.pixels.foreach_set(o4.ravel()); out.filepath_raw = path; out.file_format = 'PNG'; out.save()
    bpy.data.images.remove(out)

def split_off(o, pred, name):
    """move the faces whose material matches pred into a new object (glass, lamps, water stay live)"""
    me = o.data
    idx = [i for i, s in enumerate(o.material_slots) if s.material and pred(s.material.name)]
    if not idx: return None
    bm = bmesh.new(); bm.from_mesh(me)
    faces = [f for f in bm.faces if f.material_index in idx]
    if not faces: bm.free(); return None
    bm2 = bm.copy()
    bmesh.ops.delete(bm, geom=faces, context='FACES'); bm.to_mesh(me); bm.free()
    keep = [f for f in bm2.faces if f.material_index not in idx]
    bmesh.ops.delete(bm2, geom=keep, context='FACES')
    me2 = bpy.data.meshes.new(name); bm2.to_mesh(me2); bm2.free()
    for s in o.material_slots: me2.materials.append(s.material)
    o2 = bpy.data.objects.new(name, me2); o2.matrix_world = o.matrix_world.copy()
    for c in o.users_collection: c.objects.link(o2)
    return o2

def unwrap(obs, size):
    for o in obs:
        me = o.data
        if o.data.users > 1: o.data = me = me.copy()
        uv = me.uv_layers.get('bake') or me.uv_layers.new(name='bake')
        me.uv_layers.active = uv
        try: uv.active_render = True
        except Exception: pass
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    # smart project packs the islands itself (all selected objects into one atlas); pack_islands here shrank them 9x
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=1.5 / size, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    # only the bake UV goes to the web (TEXCOORD_0)
    for o in obs:
        for uv in [u for u in o.data.uv_layers if u.name != 'bake']: o.data.uv_layers.remove(uv)
    for o in obs:
        me = o.data; L = me.uv_layers['bake']
        area = sum(abs(sum(L.data[p.loop_indices[k]].uv[0] * L.data[p.loop_indices[(k + 1) % len(p.loop_indices)]].uv[1] - L.data[p.loop_indices[(k + 1) % len(p.loop_indices)]].uv[0] * L.data[p.loop_indices[k]].uv[1] for k in range(len(p.loop_indices)))) / 2 for p in me.polygons)
        log(f'  uv {o.name}: layers={[u.name for u in me.uv_layers]} active={me.uv_layers.active.name} area={area:.3f}')

LIVE = lambda n: any(k in n.lower() for k in ('glass', 'water', 'sea'))  # drawn with live materials
def static_step():
    S = lambda a: max(64, a // 8) if TEST else a
    dev = bpy.data.collections['development'].objects
    parts = [o for o in bpy.data.collections['parts'].objects if o.type == 'MESH' and o.data.users == 1
             and not (o.material_slots and o.material_slots[0].material and o.material_slots[0].material.name.startswith('foliage2'))
             and not o.name.startswith('bed-cover')]
    groups = [('bld_A', ['bld_A'], 4096, 2048), ('bld_B', ['bld_B'], 4096, 2048), ('bld_C', ['bld_C'], 4096, 2048),
              ('site', ['site', 'planting-beds', 'bay-paving'], 4096, 2048),
              ('parts', [o.name for o in parts], 2048, 1024), ('walls', ['terrace-walls'], 1024, 1024)]
    only = [a for a in argv if a.startswith('group=')]
    if only: groups = [g for g in groups if g[0] in only[0][6:].split(',')]
    manifest.setdefault('static', {})
    for gname, names, sa, sl in groups:
        obs = [bpy.data.objects[n] for n in names if n in bpy.data.objects and bpy.data.objects[n].type == 'MESH']
        if not obs: continue
        log('group', gname, [o.name for o in obs][:8], '...' if len(obs) > 8 else '')
        live = [x for x in (split_off(o, LIVE, o.name + '-live') for o in obs) if x]
        obs = [o for o in obs if len(o.data.polygons)]
        if not BAKE:
            # the materials are rebuilt live from their names (the same textures, colours and tiling as here)
            for o in obs:
                for uv in list(o.data.uv_layers): o.data.uv_layers.remove(uv)
            export_glb(obs, os.path.join(OUT, 'static', gname + '.glb'), materials=True, uv=False, images=False)
            if live: export_glb(live, os.path.join(OUT, 'static', gname + '-live.glb'), materials=True, uv=False, images=False)
            manifest['static'][gname] = {'glb': f'static/{gname}.glb', 'live': f'static/{gname}-live.glb' if live else None}
            save_manifest(); log('  exported', gname)
            continue
        unwrap(obs, sl)  # margin in texels of the full-size lighting map (thousands of islands: keep it thin)
        alb = new_image(gname + '_albedo', S(sa)); bake_into(obs, alb, 'albedo', 4 if TEST else 6, 8)
        lit = new_image(gname + '_light', S(sl), data=True); bake_into(obs, lit, 'light', SAMPLES, 6)
        save_albedo(alb, os.path.join(OUT, 'static', gname + '_albedo.png'))
        save_light(lit, os.path.join(OUT, 'static', gname + '_light.png'))
        export_glb(obs, os.path.join(OUT, 'static', gname + '.glb'), materials=True, images=False)
        if live: export_glb(live, os.path.join(OUT, 'static', gname + '-live.glb'), materials=True, uv=False, images=False)
        manifest['static'][gname] = {'glb': f'static/{gname}.glb', 'albedo': f'static/{gname}_albedo.png', 'light': f'static/{gname}_light.png',
                                     'live': f'static/{gname}-live.glb' if live else None}
        save_manifest()
    # the pool water: a live material, exported as a plain mesh
    pw = bpy.data.objects.get('pool-water')
    if pw:
        export_glb([pw], os.path.join(OUT, 'static', 'pool-water.glb'), materials=False, uv=False)
        manifest['pool'] = {'glb': 'static/pool-water.glb'}
        save_manifest()

# ================================================================================= the terrain ==
# The terrain as an aerial photograph: Cycles renders the ground straight down through an orthographic camera,
# with the far plants (blender/scenery.py: 'far') in the picture and everything drawn live in the browser
# (buildings, site, walls, near plants, props, the sea) hidden from the camera but still casting its shadows and
# bounce light. The picture is the lit ground (linear radiance, denoised), stored as the 'light' map over a white
# albedo, so the browser's terrain shader (albedo x light) shows exactly what Cycles saw: the far hills keep every
# tree, rock and shadow of the renders for the cost of two textures. Rendering is fast on this machine's GPU (a
# 4K window in minutes), unlike baking.
NEAR_ORTHO = (-500.0, 500.0, -350.0, 650.0)  # Blender x0, x1, y0, y1: the residences, the near hills, the bay
def ortho_terrain(terr, full):
    S = lambda a: max(256, a // 8) if TEST else a
    hide = []
    for o in scene.objects:
        if o.type not in ('MESH', 'CURVE', 'CURVES', 'POINTCLOUD', 'VOLUME') or o == terr: continue
        in_veg = any(c.name == 'vegetation' for c in o.users_collection)
        if in_veg and o.get('far') and o.name != 'terrace-walls': continue  # painted into the ground
        if o.visible_camera: hide.append(o); o.visible_camera = False
    log(f'  ortho: {len(hide)} objects hidden from the camera (kept for shadows and bounce light)')
    cd = bpy.data.cameras.new('ortho-cam'); cd.type = 'ORTHO'; cd.clip_start = 1.0; cd.clip_end = 4000.0
    cam = bpy.data.objects.new('ortho-cam', cd); scene.collection.objects.link(cam)
    prev = (scene.camera, scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage,
            scene.view_settings.view_transform, scene.view_settings.look, scene.render.image_settings.file_format,
            scene.cycles.samples, scene.render.filepath, scene.render.film_transparent)
    scene.camera = cam; scene.render.resolution_percentage = 100; scene.render.film_transparent = False
    scene.view_settings.view_transform = 'Standard'; scene.view_settings.look = 'None'
    scene.cycles.use_denoising = True
    ims = scene.render.image_settings; ims.file_format = 'OPEN_EXR'; ims.color_depth = '32'
    white = bpy.data.images.new('white', 8, 8, alpha=False); white.pixels.foreach_set(np.ones(8 * 8 * 4, np.float32))
    white.filepath_raw = os.path.join(OUT, 'terrain', 'white.png'); white.file_format = 'PNG'; white.save()
    # few samples: the denoiser cleans them, and the low sun's grazing shadow rays through ~60k plants are costly
    for part, (x0, x1, y0, y1), res, spp in (('far', full, 4096, 16), ('near', NEAR_ORTHO, 4096, 24)):
        w_, h_ = x1 - x0, y1 - y0
        cd.ortho_scale = max(w_, h_)
        cam.location = ((x0 + x1) / 2, (y0 + y1) / 2, 1500.0); cam.rotation_euler = (0, 0, 0)  # down, north up
        scene.render.resolution_x = S(res); scene.render.resolution_y = max(1, round(S(res) * h_ / w_))
        scene.cycles.samples = 4 if TEST else spp
        exr = os.path.join(OUT, 'terrain', f'{part}.exr'); scene.render.filepath = exr
        t = time.time(); bpy.ops.render.render(write_still=True)
        log(f'  ortho {part}: {scene.render.resolution_x}px x{scene.cycles.samples} in {time.time() - t:.0f}s')
        im = bpy.data.images.load(exr); save_light(im, os.path.join(OUT, 'terrain', f'{part}_light.png'), blur=False)
        bpy.data.images.remove(im); os.remove(exr)
        manifest['terrain'][part] = {'albedo': 'terrain/white.png', 'light': f'terrain/{part}_light.png',
                                     'x0': x0, 'x1': x1, 'z0': -y1, 'z1': -y0}
        save_manifest()
    for o in hide: o.visible_camera = True
    (scene.camera, scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage,
     scene.view_settings.view_transform, scene.view_settings.look, ims.file_format,
     scene.cycles.samples, scene.render.filepath, scene.render.film_transparent) = prev
    bpy.data.objects.remove(cam); bpy.data.images.remove(white)
    # the web mesh: the full terrain, decimated (the shader maps the pictures by position)
    c = terr.copy(); c.data = terr.data.copy(); c.name = 'terrain-web'
    for col in terr.users_collection: col.objects.link(c)
    for u in list(c.data.uv_layers): c.data.uv_layers.remove(u)
    md = c.modifiers.new('dec', 'DECIMATE'); md.ratio = 0.05 if TEST else 0.32
    export_glb([c], os.path.join(OUT, 'terrain', 'terrain.glb'), materials=False, uv=False)
    bpy.data.objects.remove(c)
    X0, X1, Y0, Y1 = full
    manifest['terrain']['bounds'] = [X0, X1, -Y1, -Y0]
    save_manifest(); log('terrain: aerial pictures done')

def terrain_step():
    S = lambda a: max(64, a // 8) if TEST else a
    terr = bpy.data.objects['terrain']
    bb = [terr.matrix_world @ Vector(c) for c in terr.bound_box]
    X0, X1 = min(v.x for v in bb), max(v.x for v in bb); Y0, Y1 = min(v.y for v in bb), max(v.y for v in bb)
    NEAR = (-340.0, 340.0, -330.0, 350.0)  # Blender x0, x1, y0, y1: the residences, the bay and the near hills
    manifest['terrain'] = {'glb': 'terrain/terrain.glb'}
    if not BAKE and '--live-terrain' not in argv:
        return ortho_terrain(terr, (X0, X1, Y0, Y1))
    if not BAKE:
        # the web mesh carries the terrain's own colours (the 'Color' attribute) with the beach mask ('sand') in
        # alpha; the shader adds the same textures, dry patches, sand and rock as the Blender material
        c = terr.copy(); c.data = terr.data.copy(); c.name = 'terrain-web'
        for col in terr.users_collection: col.objects.link(c)
        me = c.data
        col_a = me.color_attributes.get('Color'); sand = me.attributes.get('sand')
        if col_a is not None and sand is not None and col_a.domain == sand.domain:
            n = len(col_a.data)
            cv = np.empty(n * 4, dtype=np.float32); col_a.data.foreach_get('color', cv); cv = cv.reshape(n, 4)
            sv = np.empty(n, dtype=np.float32); sand.data.foreach_get('value', sv)
            cv[:, 3] = sv; col_a.data.foreach_set('color', cv.ravel())
            log('  terrain: sand mask packed into the colour alpha')
        elif col_a is not None and sand is not None:
            log('  terrain: colour and sand on different domains', col_a.domain, sand.domain)
        if col_a is not None: me.color_attributes.active_color = col_a
        for u in list(me.uv_layers): me.uv_layers.remove(u)
        md = c.modifiers.new('dec', 'DECIMATE'); md.ratio = 0.05 if TEST else 0.32
        export_glb([c], os.path.join(OUT, 'terrain', 'terrain.glb'), materials=False, uv=False, colors=True)
        bpy.data.objects.remove(c)
        manifest['terrain']['bounds'] = [X0, X1, -Y1, -Y0]
        save_manifest(); log('terrain exported')
        return
    for part, (x0, x1, y0, y1), sa, sl in (('far', (X0, X1, Y0, Y1), 4096, 1024), ('near', NEAR, 4096, 2048)):
        c = terr.copy(); c.data = terr.data.copy(); c.name = 'terrain-' + part
        for col in terr.users_collection: col.objects.link(c)
        if part == 'near':  # crop: faces fully outside the window go
            bm = bmesh.new(); bm.from_mesh(c.data)
            M = c.matrix_world
            out = [f for f in bm.faces if all(not (x0 - 8 < (M @ v.co).x < x1 + 8 and y0 - 8 < (M @ v.co).y < y1 + 8) for v in f.verts)]
            bmesh.ops.delete(bm, geom=out, context='FACES'); bm.to_mesh(c.data); bm.free()
        me = c.data
        uv = me.uv_layers.new(name='bake'); me.uv_layers.active = uv
        try: uv.active_render = True
        except Exception: pass
        M = c.matrix_world
        for loop in me.loops:
            p = M @ me.vertices[loop.vertex_index].co
            uv.data[loop.index].uv = ((p.x - x0) / (x1 - x0), (p.y - y0) / (y1 - y0))
        terr.hide_render = True
        alb = new_image(f'terrain_{part}_albedo', S(sa)); bake_into([c], alb, 'albedo', 4 if TEST else 6, 4)
        lit = new_image(f'terrain_{part}_light', S(sl), data=True); bake_into([c], lit, 'light', SAMPLES, 4)
        terr.hide_render = False
        save_albedo(alb, os.path.join(OUT, 'terrain', f'{part}_albedo.png'))
        save_light(lit, os.path.join(OUT, 'terrain', f'{part}_light.png'))
        # the window in three.js coordinates: x = Blender x, z = -Blender y
        manifest['terrain'][part] = {'albedo': f'terrain/{part}_albedo.png', 'light': f'terrain/{part}_light.png',
                                     'x0': x0, 'x1': x1, 'z0': -y1, 'z1': -y0}
        bpy.data.objects.remove(c)
        save_manifest()
    # the web mesh: the full terrain, decimated (UVs come from the position in the shader)
    c = terr.copy(); c.data = terr.data.copy(); c.name = 'terrain-web'
    for col in terr.users_collection: col.objects.link(c)
    for u in list(c.data.uv_layers): c.data.uv_layers.remove(u)
    md = c.modifiers.new('dec', 'DECIMATE'); md.ratio = 0.05 if TEST else 0.32
    export_glb([c], os.path.join(OUT, 'terrain', 'terrain.glb'), materials=False, uv=False)
    bpy.data.objects.remove(c)
    save_manifest(); log('terrain done')

for st in STEPS:
    log('step', st)
    {'protos': protos_step, 'sky': sky_step, 'static': static_step, 'terrain': terrain_step}[st]()
manifest['sea_level'] = 0.0
save_manifest()
log('export done ->', OUT)
