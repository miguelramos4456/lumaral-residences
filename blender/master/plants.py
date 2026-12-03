"""
Lumaral master scene: the planting library. Procedural Mediterranean plants built as light meshes (a few thousand
triangles each), several variants per species, for instancing across the designed beds. Trees (olive, palm,
cypress) stay the Meshy models, decimated in lookdev.py.

  import plants; lib = plants.library()   ->  {'lavender': [mesh, ...], 'rosemary': [...], ...}

Every mesh has its origin at its base, sits on z = 0 and is sized in metres at maturity for a new garden.
"""
import bpy, bmesh, math, random
from mathutils import Vector, Matrix, noise

# ================================================================================== materials ==
def _mat(name, color, color2=None, rough=0.55, trans=0.25, sheen=0.0, scale=14.0, bump=0.35):
    """foliage: leaf-cluster normal from noise, tonal variation between two colours, light passing through"""
    m = bpy.data.materials.get(name)
    if m: return m
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes): nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    oi = nt.nodes.new('ShaderNodeObjectInfo')
    nz = nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = scale; nz.inputs['Detail'].default_value = 6.0
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'
    mx.inputs['A'].default_value = (*color, 1); mx.inputs['B'].default_value = (*(color2 or color), 1)
    # per-plant tint (object random) plus the leaf noise
    add = nt.nodes.new('ShaderNodeMath'); add.operation = 'MULTIPLY_ADD'
    nt.links.new(oi.outputs['Random'], add.inputs[0]); add.inputs[1].default_value = 0.5
    nt.links.new(nz.outputs['Fac'], add.inputs[2])
    cl = nt.nodes.new('ShaderNodeMath'); cl.operation = 'MULTIPLY'; cl.use_clamp = True; cl.inputs[1].default_value = 0.8
    nt.links.new(add.outputs[0], cl.inputs[0]); nt.links.new(cl.outputs[0], mx.inputs['Factor'])
    nt.links.new(mx.outputs['Result'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = rough
    if 'Sheen Weight' in b.inputs: b.inputs['Sheen Weight'].default_value = sheen
    bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = bump
    nz2 = nt.nodes.new('ShaderNodeTexVoronoi'); nz2.inputs['Scale'].default_value = scale * 2.5
    nt.links.new(tc.outputs['Object'], nz2.inputs['Vector']); nt.links.new(nz2.outputs['Distance'], bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    tr = nt.nodes.new('ShaderNodeBsdfTranslucent'); nt.links.new(mx.outputs['Result'], tr.inputs['Color'])
    ms = nt.nodes.new('ShaderNodeMixShader'); ms.inputs['Fac'].default_value = trans
    nt.links.new(b.outputs[0], ms.inputs[1]); nt.links.new(tr.outputs[0], ms.inputs[2])
    nt.links.new(ms.outputs[0], out.inputs['Surface'])
    return m

def materials():
    return {
        # linear albedo: foliage reflects 5-15 %, which is why these look dark as numbers
        'lav-leaf': _mat('plant-lavender-leaf', (0.075, 0.095, 0.060), (0.12, 0.14, 0.09), rough=0.75, trans=0.15, scale=22, bump=0.5),
        'lav-flower': _mat('plant-lavender-flower', (0.10, 0.06, 0.24), (0.17, 0.10, 0.36), rough=0.6, trans=0.2, scale=60, bump=0.2),
        'stem': _mat('plant-stem', (0.10, 0.12, 0.07), (0.14, 0.15, 0.08), rough=0.6, trans=0.2, bump=0.0),
        'rosemary': _mat('plant-rosemary', (0.030, 0.050, 0.025), (0.055, 0.080, 0.045), rough=0.6, trans=0.2, scale=26, bump=0.5),
        'ball': _mat('plant-clipped', (0.025, 0.055, 0.018), (0.05, 0.09, 0.03), rough=0.5, trans=0.25, scale=18, bump=0.45),
        'grass': _mat('plant-grass', (0.30, 0.24, 0.12), (0.45, 0.37, 0.20), rough=0.5, trans=0.45, scale=8, bump=0.0),
        'agave': _mat('plant-agave', (0.09, 0.16, 0.15), (0.13, 0.21, 0.18), rough=0.45, trans=0.15, sheen=0.2, scale=6, bump=0.1),
    }

# ================================================================================ geometry kit ==
def _blob(bm, r, h, rng, lumps=0.22, subdiv=3, mi=0, flat_base=0.08, freq=2.2):
    """a dense rounded mound, lumpy like a shrub crown, origin at its base"""
    res = bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    off = Vector((rng.random() * 50, rng.random() * 50, rng.random() * 50))
    for v in res['verts']:
        d = v.co.normalized()
        k = 1 + lumps * noise.noise(d * freq + off) + lumps * 0.5 * noise.noise(d * freq * 2.7 + off)
        p = Vector((d.x * r * k, d.y * r * k, d.z * h * 0.5 * k + h * 0.5))
        p.z = max(p.z, flat_base * h * (1 - min(1, Vector((d.x, d.y)).length)))
        v.co = p
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = mi; f.smooth = True
    return res

def _cyl(bm, a, b, r0, r1, seg, mi):
    """a tapered cylinder from a to b (stems, spikes, leaves seen edge-on)"""
    a, b = Vector(a), Vector(b); axis = b - a; L = axis.length
    q = axis.to_track_quat('Z', 'X')
    res = bmesh.ops.create_cone(bm, cap_ends=False, segments=seg, radius1=r0, radius2=r1, depth=L,
                                matrix=Matrix.Translation(a + axis / 2) @ q.to_matrix().to_4x4())
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = mi; f.smooth = True
    return res

def _blade(bm, base, direction, length, width, bend, segs, mi, twist=0.0):
    """a curved strap leaf (grass blade, agave leaf): a strip of quads that arcs over under its own weight"""
    d = Vector(direction).normalized(); side = d.cross(Vector((0, 0, 1)))
    if side.length < 1e-3: side = Vector((1, 0, 0))
    side.normalize()
    pts = []
    for i in range(segs + 1):
        t = i / segs
        p = Vector(base) + d * length * t + Vector((0, 0, -bend * length * t * t))
        w = width * (1 - t) ** 0.8 + 0.0005
        s = Matrix.Rotation(twist * t, 3, d) @ side
        pts.append((bm.verts.new(p - s * w / 2), bm.verts.new(p + s * w / 2)))
    for i in range(segs):
        f = bm.faces.new((pts[i][0], pts[i][1], pts[i + 1][1], pts[i + 1][0])); f.material_index = mi; f.smooth = True

def _finish(bm, name, mats):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    me.use_fake_user = True
    return me

# ==================================================================================== species ==
def lavender(seed, M):
    """Lavandula 'Hidcote': grey-green mound ~0.7 m across, a haze of violet spikes standing 25 cm above it"""
    rng = random.Random(seed); bm = bmesh.new()
    r = 0.32 + rng.random() * 0.08; h = 0.42 + rng.random() * 0.08
    _blob(bm, r, h, rng, lumps=0.22, subdiv=3, mi=0, freq=3.4)
    for _ in range(110 + rng.randint(0, 30)):
        a = rng.random() * 6.283; u = rng.random() ** 0.6
        base = Vector((math.cos(a) * r * 0.55 * u, math.sin(a) * r * 0.55 * u, h * 0.55))
        tip = Vector((math.cos(a) * r * (0.6 + 0.7 * u), math.sin(a) * r * (0.6 + 0.7 * u), h + 0.16 + rng.random() * 0.14))
        _cyl(bm, base, tip, 0.003, 0.002, 3, 1)
        d = (tip - base).normalized()
        _cyl(bm, tip, tip + d * (0.06 + rng.random() * 0.03), 0.011, 0.005, 5, 2)
    return _finish(bm, f'lavender-{seed}', (M['lav-leaf'], M['stem'], M['lav-flower']))

def rosemary(seed, M):
    """Rosmarinus officinalis: an upright, slightly irregular dark mound ~1 m across"""
    rng = random.Random(seed); bm = bmesh.new()
    r = 0.42 + rng.random() * 0.12; h = 0.75 + rng.random() * 0.25
    _blob(bm, r, h, rng, lumps=0.3, subdiv=4, mi=0, freq=2.6)
    for _ in range(5):  # a few stems poke out of the crown, the way rosemary grows
        a = rng.random() * 6.283
        b = Vector((math.cos(a) * r * 0.4, math.sin(a) * r * 0.4, h * 0.5))
        t = b + Vector((math.cos(a) * r * 0.5, math.sin(a) * r * 0.5, h * 0.55))
        _blob_at = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.09 + rng.random() * 0.05)
        for v in _blob_at['verts']: v.co += t
        for f in {f for v in _blob_at['verts'] for f in v.link_faces}: f.material_index = 0; f.smooth = True
    return _finish(bm, f'rosemary-{seed}', (M['rosemary'],))

def ball(seed, M, size=None):
    """a clipped evergreen ball (Pittosporum 'Golf Ball', Teucrium, box): crisp but not perfect"""
    rng = random.Random(seed); bm = bmesh.new()
    d = size or (0.7 + rng.random() * 0.5)
    _blob(bm, d / 2, d * 0.92, rng, lumps=0.05, subdiv=4, mi=0, flat_base=0.15, freq=4.0)
    return _finish(bm, f'ball-{seed}', (M['ball'],))

def grass(seed, M):
    """Stipa / Pennisetum: a fountain of ~180 fine blades, 0.7 m tall, blond with the low sun through it"""
    rng = random.Random(seed); bm = bmesh.new()
    n = 160 + rng.randint(0, 40); H = 0.6 + rng.random() * 0.2
    for _ in range(n):
        a = rng.random() * 6.283; lean = 0.15 + rng.random() ** 1.5 * 0.8
        d = Vector((math.cos(a) * lean, math.sin(a) * lean, 1.0))
        base = Vector((math.cos(a) * 0.05 * rng.random(), math.sin(a) * 0.05 * rng.random(), 0))
        _blade(bm, base, d, H * (0.7 + 0.5 * rng.random()), 0.008, 0.25 + lean * 0.5, 4, 0, twist=rng.random() * 1.2)
    return _finish(bm, f'grass-{seed}', (M['grass'],))

def agave(seed, M):
    """Agave americana: a blue-grey rosette of ~22 thick, curving leaves, about 1.2 m across"""
    rng = random.Random(seed); bm = bmesh.new()
    n = 18 + rng.randint(0, 8)
    for i in range(n):
        a = i * 2.399 + rng.random() * 0.2           # golden-angle spiral, as the plant grows
        rise = 0.35 + (i / n) * 0.9                  # inner leaves stand up
        d = Vector((math.cos(a), math.sin(a), rise))
        L = 0.55 + rng.random() * 0.25 - (i / n) * 0.15
        _blade(bm, (0, 0, 0.05), d, L, 0.16 * (1.1 - i / n * 0.4), 0.35 * (1 - i / n), 6, 0, twist=0.15)
    # leaves are thick: give the strips depth so they do not vanish edge-on
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.025)
    return _finish(bm, f'agave-{seed}', (M['agave'],))

SPECIES = {'lavender': lavender, 'rosemary': rosemary, 'ball': ball, 'grass': grass, 'agave': agave}

def library(variants=4):
    M = materials()
    return {k: [fn(i * 101 + 7, M) for i in range(variants)] for k, fn in SPECIES.items()}

def tris(me):
    return sum(len(p.vertices) - 2 for p in me.polygons)
