"""
Lumaral master scene, stage: look development on the built world (run by blender/master/build.py).

Replaces, in place (objects keep their material slots):
  materials      every hard finish rebuilt as a PBR set (colour, roughness, normal, height) at its real-world
                 scale (shading.pbr), with slow tonal variation so large surfaces are not uniform; glass, metals
                 and lamps as physically plausible shaders; hedges as clipped evergreen foliage
  pool           the timber slab that covered the tiled basin becomes a deck frame round it; the water a closed
                 body with depth, refraction and colour
  interiors      every apartment lit from its ceiling (warm, about three in four occupied), so the glazing reads
                 as rooms rather than dark bands at golden hour
  assets         the 600k-triangle Meshy models cut to a budget by how close the cameras get to each kind,
                 their textures to 1k where they are never seen up close
  colour         AgX with a medium-high contrast look, no bloom
"""
import bpy, bmesh, math, random
from mathutils import Matrix, Vector
import shading as S
import plants

PLATEAU = 6.0
BUILDINGS = [dict(id='A', x=-50, z=-2, rotY=0.16, cols=4, floors=4), dict(id='B', x=0, z=-14, rotY=0.0, cols=3, floors=4),
             dict(id='C', x=50, z=-2, rotY=-0.16, cols=4, floors=3)]
SHOW = ('A', 2, 1)

def finish(m, leaf):
    name = m.name.split('.')[0]
    key, _, owner = name.partition('__')
    bld = owner.startswith('bld_')
    if key == 'render':         return S.pbr(m, 'white_stucco', (0.95, 0.93, 0.89), rough=(0.9, 0.08), nor=0.7, var=0.05)
    # painted interiors and sills: clean warm white (the plaster photo's stains read as grey concrete indoors)
    if key == 'int-wall':       return S.flat(m, (0.80, 0.78, 0.74), rough=0.9)
    if key == 'white':          return S.flat(m, (0.84, 0.83, 0.80), rough=0.5)
    # limestone: the warm patio photo desaturated and cooled, so low sun reads as sun on stone, not terracotta
    if key == 'stone':          return S.pbr(m, 'patio_tiles', (0.97, 0.96, 0.93), rough=(1.0, 0.0), nor=0.9, height=0.25, var=0.06, sat=0.45)
    if key == 'path':
        if bld:                 return S.pbr(m, 'interior_tiles', (0.95, 0.93, 0.90), rough=(0.9, 0.0), nor=0.6, height=0.15, var=0.03, sat=0.7)
        return S.pbr(m, 'patio_tiles', (0.98, 0.97, 0.94), rough=(1.0, 0.0), nor=0.9, height=0.25, var=0.07, sat=0.4)
    if key == 'roof':           return S.pbr(m, 'rough_concrete', (0.92, 0.90, 0.86), rough=(1.0, 0.0), nor=0.8, var=0.08)
    if key in ('deck', 'wood'): return S.pbr(m, 'wood_floor_deck', (0.97, 0.93, 0.90), rough=(0.9, 0.05), nor=0.9, height=0.2, var=0.05, sat=0.75)
    if key == 'lawn':           return S.pbr(m, 'leafy_grass', (0.86, 0.95, 0.80), rough=(1.0, 0.1), nor=1.0, var=0.12)
    if key == 'asphalt':        return S.pbr(m, 'clean_asphalt', (0.85, 0.85, 0.85), rough=(1.0, 0.0), nor=0.8, var=0.08)
    if key == 'soil':           return S.pbr(m, 'wood_chips', (0.92, 0.88, 0.84), rough=(1.0, 0.0), nor=1.0, var=0.08)
    if key == 'tile':           return S.pbr(m, 'rounded_square_tiled_wall', (0.86, 0.95, 0.97), rough=(0.5, 0.0), nor=0.6, height=0.2, var=0.0, spec=0.6, sat=0.3)
    if key in ('dark', 'int-bronze'): return S.flat(m, (0.055, 0.048, 0.040), rough=0.32, metal=0.85, var=0.08)   # anodised bronze aluminium
    if key == 'metal':          return S.flat(m, (0.80, 0.80, 0.80), rough=0.22, metal=1.0, aniso=0.6, var=0.06)    # brushed stainless
    if key == 'int-brass':      return S.flat(m, (0.80, 0.60, 0.34), rough=0.28, metal=1.0, var=0.06)
    if key == 'solar':          return S.flat(m, (0.012, 0.022, 0.045), rough=0.08, metal=0.0)
    if key in ('glassRail', 'glassClear', 'int-glass'): return S.glass(m)
    if key == 'unit-glass':     return S.glass(m, (0.90, 0.95, 0.95), shadow=0.8)
    if key in ('lamp', 'int-glow'): return S.emit(m, S.WARM, 6.0)
    if key == 'pool-water':     return S.water(m)
    if key == 'leaf':           return leaf
    return None

def apply(scene, log):
    # ------------------------------------------------------------------------------- materials --
    leaf = plants.materials()['ball']
    n = 0
    for m in list(bpy.data.materials):
        try:
            r = finish(m, leaf)
            if r is not None and r is not m:  # hedges take the shared clipped-evergreen material
                for o in bpy.data.objects:
                    for s in getattr(o, 'material_slots', []):
                        if s.material is m: s.material = r
            if r is not None: n += 1
        except Exception as e:
            print('material failed', m.name, e, flush=True)
    log['materials'] = n

    # ------------------------------------------------------------------------------------ pool --
    # build_scene.py laid a solid 46 x 19 m timber slab over the tiled basin and the water was a plane on top of
    # it. The slab goes; the deck becomes a frame that stops under the coping, the water a closed body.
    site = bpy.data.objects.get('site')
    PX0, PX1, PY0, PY1 = -23.0, 23.0, -29.5, -10.5      # deck (Blender x, y)
    HX0, HX1, HY0, HY1 = -12.55, 12.55, -24.55, -15.45  # under the coping's inner edge
    if site is not None:
        bm = bmesh.new(); bm.from_mesh(site.data); Mw = site.matrix_world
        deck_idx = {i for i, s in enumerate(site.material_slots) if s.material and s.material.name.split('.')[0] == 'deck__site'}
        def in_slab(f):
            return f.material_index in deck_idx and all(PX0 - 0.05 <= (Mw @ v.co).x <= PX1 + 0.05 and PY0 - 0.05 <= (Mw @ v.co).y <= PY1 + 0.05
                                                       and PLATEAU - 0.02 <= (Mw @ v.co).z <= PLATEAU + 0.33 for v in f.verts)
        slab = [f for f in bm.faces if in_slab(f)]
        bmesh.ops.delete(bm, geom=slab, context='FACES')
        mi = min(deck_idx) if deck_idx else 0
        Mi = Mw.inverted()
        for (x0, y0, x1, y1) in ((PX0, PY0, PX1, HY0), (PX0, HY1, PX1, PY1), (PX0, HY0, HX0, HY1), (HX1, HY0, PX1, HY1)):
            r = bmesh.ops.create_cube(bm, size=1.0, matrix=Mi @ Matrix.Translation(((x0 + x1) / 2, (y0 + y1) / 2, PLATEAU + 0.16))
                                      @ Matrix.Diagonal((x1 - x0, y1 - y0, 0.30, 1)))
            for f in {f for v in r['verts'] for f in v.link_faces}: f.material_index = mi
        bm.to_mesh(site.data); bm.free(); site.data.update()
        log['pool deck'] = f'slab of {len(slab)} faces replaced by a frame round the basin'
    pw = bpy.data.objects.get('pool-water')
    if pw is not None:
        wm = pw.data.materials[0] if pw.data.materials else bpy.data.materials.get('pool-water')
        bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0); me = bpy.data.meshes.new('pool-water'); bm.to_mesh(me); bm.free()
        me.materials.append(wm); pw.data = me
        # the body reaches 3 cm into the basin's walls and floor: a water surface that only touches them leaves a seam
        top, floor = PLATEAU + 0.26, PLATEAU - 1.08
        pw.location = (0.0, -20.0, (top + floor) / 2); pw.scale = (24.96, 8.96, top - floor); pw.rotation_euler = (0, 0, 0)

    # ------------------------------------------------------------------------------- interiors --
    # apartments (build_scene.py): 11 m units, 14 m deep, 3.2 m floors on a 0.6 m plinth over the 6 m plateau; the
    # furnished room behind the glazing spans 2.35..6.63 m from the building centre towards the sea, 10.2 m wide
    lights_col = bpy.data.collections.get('lights') or bpy.data.collections.new('lights')
    if lights_col.name not in scene.collection.children: scene.collection.children.link(lights_col)
    rng = random.Random(7); n_on = 0
    for b in BUILDINGS:
        W_ = b['cols'] * 11.0; th = b['rotY']
        for f in range(b['floors']):
            y = PLATEAU + 0.6 + f * 3.2
            for c in range(b['cols']):
                if (b['id'], f, c) == SHOW or rng.random() > 0.78: continue
                lx = -W_ / 2 + (c + 0.5) * 11.0; lz = (2.35 + 6.63) / 2
                X = b['x'] + lx * math.cos(th) + lz * math.sin(th); Z = b['z'] - lx * math.sin(th) + lz * math.cos(th)
                ld = bpy.data.lights.new(f'unit-{b["id"]}{f}{c}', 'AREA'); ld.shape = 'RECTANGLE'; ld.size, ld.size_y = 8.0, 3.2
                ld.energy = 260 * (0.7 + 0.6 * rng.random()); ld.color = S.WARM
                ob = bpy.data.objects.new(ld.name, ld); ob.location = (X, -Z, y + 2.68); ob.rotation_euler = (0, 0, th)
                lights_col.objects.link(ob); n_on += 1
    log['lit units'] = n_on

    # ---------------------------------------------------------------------------------- assets --
    BUDGET = {'palm.glb': 160e3, 'olive-tree.glb': 220e3, 'cypress.glb': 120e3, 'potted-olive-tree.glb': 90e3,
              'car-hatchback.glb': 45e3, 'car-sedan.glb': 45e3, 'car-suv.glb': 45e3, 'yacht.glb': 60e3,
              'sun-lounger.glb': 30e3, 'parasol.glb': 25e3, 'terrace-planter.glb': 30e3, 'bistro-set.glb': 60e3}
    FAR = {'car-hatchback.glb', 'car-sedan.glb', 'car-suv.glb', 'yacht.glb', 'sun-lounger.glb', 'parasol.glb'}
    kind_of_mesh = {}
    for o in bpy.data.objects:
        if o.type == 'MESH' and o.get('file') in BUDGET: kind_of_mesh.setdefault(o.data.name, o.get('file'))
    tri0 = tri1 = 0
    for mname, file in kind_of_mesh.items():
        me = bpy.data.meshes[mname]
        tris = sum(len(p.vertices) - 2 for p in me.polygons)
        if tris <= BUDGET[file] * 1.2: continue
        tmp = bpy.data.objects.new('_dec', me); scene.collection.objects.link(tmp)
        md = tmp.modifiers.new('dec', 'DECIMATE'); md.ratio = BUDGET[file] / tris; md.use_collapse_triangulate = True
        dg = bpy.context.evaluated_depsgraph_get()
        new = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
        bpy.data.objects.remove(tmp)
        new.name = mname + '-lod'
        me.user_remap(new)
        tri0 += tris; tri1 += sum(len(p.vertices) - 2 for p in new.polygons)
        if file in FAR:
            for mat in new.materials:
                if not (mat and mat.use_nodes): continue
                for nd in mat.node_tree.nodes:
                    if nd.type == 'TEX_IMAGE' and nd.image and max(nd.image.size) > 1024:
                        nd.image.scale(1024, 1024)
                        if nd.image.packed_file: nd.image.pack()
    log['decimated'] = f'{tri0 / 1e6:.1f}M -> {tri1 / 1e6:.1f}M triangles in {len(kind_of_mesh)} model meshes'

    # -------------------------------------------------------------------------- colour, render --
    vs = scene.view_settings
    vs.view_transform = 'AgX'
    for look in ('AgX - Medium High Contrast', 'AgX - Base Contrast', 'None'):
        try: vs.look = look; break
        except TypeError: pass
    vs.exposure = 0.0
    c = scene.cycles
    c.use_adaptive_sampling = True; c.adaptive_threshold = 0.02
    c.max_bounces = 10; c.glossy_bounces = 4; c.transmission_bounces = 8
    c.transparent_max_bounces = 16; c.caustics_reflective = False; c.caustics_refractive = False
    c.blur_glossy = 1.0
