"""
Lumaral master scene: shader helpers shared by the stages.

  pbr(m, set_id, ...)  a CC0 PBR set (blender/textures/pbr, node scripts/fetch-textures.mjs) at its real-world size
  flat / glass / emit / water
"""
import bpy, json, os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PBR = os.path.join(ROOT, 'blender', 'textures', 'pbr')
SETS = json.load(open(os.path.join(PBR, 'sets.json'), encoding='utf8'))
WARM = (1.0, 0.74, 0.47)  # ~2800 K

_img = {}
def image(set_id, kind):
    key = (set_id, kind)
    if key not in _img:
        p = os.path.join(PBR, set_id, kind + '.jpg')
        im = bpy.data.images.load(p, check_existing=True) if os.path.exists(p) else None
        if im is not None and kind != 'diff': im.colorspace_settings.name = 'Non-Color'
        _img[key] = im
    return _img[key]

def material(name):
    return bpy.data.materials.get(name) or bpy.data.materials.new(name)

def reset(m):
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes): nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial'); bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs[0], out.inputs['Surface'])
    return nt, bsdf, out
def inp(bsdf, name, val):
    if name in bsdf.inputs: bsdf.inputs[name].default_value = val
def math_node(nt, op, a, b=None, c=None, clamp=False):
    n = nt.nodes.new('ShaderNodeMath'); n.operation = op; n.use_clamp = clamp
    for i, v in enumerate((a, b, c)):
        if v is None: continue
        if isinstance(v, (int, float)): n.inputs[i].default_value = v
        else: nt.links.new(v, n.inputs[i])
    return n.outputs[0]
def mixrgb(nt, a, b, fac, blend='MULTIPLY'):
    n = nt.nodes.new('ShaderNodeMix'); n.data_type = 'RGBA'; n.blend_type = blend
    for slot, v in (('A', a), ('B', b)):
        if isinstance(v, tuple): n.inputs[slot].default_value = (*v[:3], 1)
        else: nt.links.new(v, n.inputs[slot])
    if isinstance(fac, (int, float)): n.inputs['Factor'].default_value = fac
    else: nt.links.new(fac, n.inputs['Factor'])
    return n.outputs['Result']
def noise(nt, coord, scale, detail=3.0):
    n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = detail
    nt.links.new(coord, n.inputs['Vector']); return n.outputs['Fac']

def pbr(m, set_id, tint=(1, 1, 1), rough=(1.0, 0.0), nor=1.0, height=0.0, var=0.08, size=None, coord='Object',
        rot=0.0, metal=0.0, spec=0.5, coat=0.0, sat=1.0):
    """m rebuilt as the PBR set `set_id`, box-projected in object space at the set's real size (metres).
    rough: (scale, offset) on the roughness map; var: slow tonal variation (+-) so big surfaces breathe;
    sat: saturation of the photo (below 1 cools a warm stone towards limestone)"""
    nt, bsdf, _ = reset(m)
    size = size or SETS[set_id]['dims_mm'][0] / 1000
    tc = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1 / size,) * 3
    mp.inputs['Rotation'].default_value = (0, 0, rot)
    nt.links.new(tc.outputs[coord], mp.inputs['Vector'])
    def tex(kind):
        im = image(set_id, kind)
        if im is None: return None
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = im; t.projection = 'BOX'; t.projection_blend = 0.18
        nt.links.new(mp.outputs['Vector'], t.inputs['Vector']); return t
    d, r, n, h = tex('diff'), tex('rough'), tex('nor'), (tex('disp') if height else None)
    col = d.outputs['Color'] if d else tint
    if d is not None and sat != 1.0:
        hs = nt.nodes.new('ShaderNodeHueSaturation'); hs.inputs['Saturation'].default_value = sat
        nt.links.new(col, hs.inputs['Color']); col = hs.outputs['Color']
    if d is not None and tint != (1, 1, 1): col = mixrgb(nt, col, tint, 1.0)
    if var and d is not None:
        v = noise(nt, tc.outputs[coord], 0.11, 2.0)  # ~9 m blotches: render that dried unevenly, weathered stone
        k = nt.nodes.new('ShaderNodeMapRange'); nt.links.new(v, k.inputs['Value'])
        k.inputs['From Min'].default_value = 0.3; k.inputs['From Max'].default_value = 0.7
        k.inputs['To Min'].default_value = 1 - var; k.inputs['To Max'].default_value = 1 + var
        col = mixrgb(nt, col, k.outputs['Result'], 1.0)
    if isinstance(col, tuple): bsdf.inputs['Base Color'].default_value = (*col, 1)
    else: nt.links.new(col, bsdf.inputs['Base Color'])
    if r is not None:
        rv = math_node(nt, 'MULTIPLY_ADD', r.outputs['Color'], rough[0], rough[1])
        nt.links.new(math_node(nt, 'MINIMUM', rv, 1.0), bsdf.inputs['Roughness'])
    normal = None
    if n is not None:
        nm = nt.nodes.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = nor
        nt.links.new(n.outputs['Color'], nm.inputs['Color']); normal = nm.outputs['Normal']
    if h is not None:
        bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = height; bp.inputs['Distance'].default_value = 0.01
        nt.links.new(h.outputs['Color'], bp.inputs['Height'])
        if normal is not None: nt.links.new(normal, bp.inputs['Normal'])
        normal = bp.outputs['Normal']
    if normal is not None: nt.links.new(normal, bsdf.inputs['Normal'])
    inp(bsdf, 'Metallic', metal); inp(bsdf, 'Specular IOR Level', spec); inp(bsdf, 'Coat Weight', coat)
    return m

def flat(m, color, rough=0.5, metal=0.0, aniso=0.0, var=0.0):
    nt, bsdf, _ = reset(m)
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    inp(bsdf, 'Roughness', rough); inp(bsdf, 'Metallic', metal); inp(bsdf, 'Anisotropic', aniso)
    if var:  # fine streaks: brushed or anodised metal is never a perfect mirror
        tc = nt.nodes.new('ShaderNodeTexCoord')
        n = noise(nt, tc.outputs['Object'], 40.0, 6.0)
        nt.links.new(math_node(nt, 'MULTIPLY_ADD', n, var, rough - var / 2), bsdf.inputs['Roughness'])
    return m

def _shadow_pass(nt, bsdf, out, color):
    """shadow rays pass (tinted) through glass and water: rooms behind glazing and pool floors are lit as they
    would be in reality, without the cost of caustics"""
    lp = nt.nodes.new('ShaderNodeLightPath'); tr = nt.nodes.new('ShaderNodeBsdfTransparent')
    tr.inputs['Color'].default_value = (*color, 1)
    mx = nt.nodes.new('ShaderNodeMixShader')
    nt.links.new(lp.outputs['Is Shadow Ray'], mx.inputs['Fac'])
    nt.links.new(bsdf.outputs[0], mx.inputs[1]); nt.links.new(tr.outputs[0], mx.inputs[2])
    nt.links.new(mx.outputs[0], out.inputs['Surface'])

def glass(m, tint=(0.94, 0.97, 0.96), rough=0.0, ior=1.52, shadow=0.85):
    nt, bsdf, out = reset(m)
    bsdf.inputs['Base Color'].default_value = (*tint, 1)
    inp(bsdf, 'Roughness', rough); inp(bsdf, 'IOR', ior); inp(bsdf, 'Transmission Weight', 1.0)
    _shadow_pass(nt, bsdf, out, tuple(shadow * c for c in tint))
    return m

def emit(m, color, strength):
    nt, bsdf, _ = reset(m)
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    inp(bsdf, 'Emission Color', (*color, 1)); inp(bsdf, 'Emission Strength', strength)
    return m

def water(m):
    """pool water: clear, reflective, a slow ripple; absorption gives depth its colour over the pale mosaic"""
    nt, bsdf, out = reset(m)
    bsdf.inputs['Base Color'].default_value = (1, 1, 1, 1)
    inp(bsdf, 'Roughness', 0.01); inp(bsdf, 'IOR', 1.333); inp(bsdf, 'Transmission Weight', 1.0)
    tc = nt.nodes.new('ShaderNodeTexCoord')
    n1 = noise(nt, tc.outputs['Object'], 0.7, 4.0)
    bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.08; bp.inputs['Distance'].default_value = 0.02
    nt.links.new(n1, bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
    vol = nt.nodes.new('ShaderNodeVolumeAbsorption'); vol.inputs['Color'].default_value = (0.55, 0.86, 0.88, 1)
    vol.inputs['Density'].default_value = 0.6
    nt.links.new(vol.outputs[0], out.inputs['Volume'])
    _shadow_pass(nt, bsdf, out, (0.86, 0.96, 0.96))
    return m
