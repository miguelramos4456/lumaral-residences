"""
Lumaral Residences: detailed buildings + site, modelled and AO-baked in Blender, exported for three.js.

Run (headless):
  blender -b --factory-startup -P blender/build_scene.py -- <out_dir> [ao_size] [samples]

Writes <out_dir>/development.glb (geometry, one UV set for the baked AO, material names that map to
the three.js material library) and <out_dir>/ao_<object>.png (baked ambient occlusion per object).

Everything is authored in three.js coordinates (Y up, sea towards +Z, 1 unit = 1 m) and converted on
the fly, so the numbers match src/data/units.ts and src/scene/*.ts exactly.
"""
import bpy, bmesh, math, os, sys
from mathutils import Matrix, Euler, Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else 'blender_out')
AO_SIZE = int(argv[1]) if len(argv) > 1 else 2048
SAMPLES = int(argv[2]) if len(argv) > 2 else 48
os.makedirs(OUT, exist_ok=True)

# ----------------------------------------------------------------- constants (mirror the TS) --
UNIT_W, BUILDING_D, FLOOR_H, PLINTH, TERRACE_D, PLATEAU = 11.0, 14.0, 3.2, 0.6, 3.2, 6.0
BUILDINGS = [
    dict(id='A', x=-50, z=-2, rotY=0.16, cols=4, floors=4),
    dict(id='B', x=0, z=-14, rotY=0.0, cols=3, floors=4),
    dict(id='C', x=50, z=-2, rotY=-0.16, cols=4, floors=3),
]
SHOW = ('A', 2, 1)  # building, floor, col of the show apartment (interior is built in three.js)
Y = PLATEAU

# three.js (x, y, z) -> Blender (x, -z, y)
CONV = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
RX_Z_TO_Y = Matrix.Rotation(-math.pi / 2, 4, 'X')  # bmesh cones are built along Z; we want three's Y


def T(x=0.0, y=0.0, z=0.0, ry=0.0):
    """A transform in three.js space."""
    return Matrix.Translation((x, y, z)) @ Matrix.Rotation(ry, 4, 'Y')


class Group:
    """Collects geometry per material for one bake group (building or site)."""

    def __init__(self, name):
        self.name = name
        self.bms = {}

    def bm(self, mat):
        if mat not in self.bms:
            self.bms[mat] = bmesh.new()
        return self.bms[mat]

    def box(self, mat, M, w, h, d, x, y, z, ry=0.0, rx=0.0, rz=0.0):
        if w <= 0 or h <= 0 or d <= 0:
            return
        m = M @ Matrix.Translation((x, y, z)) @ Euler((rx, ry, rz), 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((w, h, d, 1))
        bmesh.ops.create_cube(self.bm(mat), size=1.0, matrix=CONV @ m)

    def cyl(self, mat, M, r, h, x, y, z, seg=12, r2=None, rx=0.0, rz=0.0):
        m = M @ Matrix.Translation((x, y, z)) @ Euler((rx, 0, rz), 'XYZ').to_matrix().to_4x4() @ RX_Z_TO_Y
        bmesh.ops.create_cone(self.bm(mat), cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h, matrix=CONV @ m)

    def rod(self, mat, M, a, b, r, seg=8):
        """cylinder between two points (three space, in frame M)"""
        a, b = Vector(a), Vector(b)
        d = b - a
        length = d.length
        mid = (a + b) / 2
        # rotation taking +Y to d
        q = Vector((0, 1, 0)).rotation_difference(d.normalized())
        m = M @ Matrix.Translation(mid) @ q.to_matrix().to_4x4() @ RX_Z_TO_Y
        bmesh.ops.create_cone(self.bm(mat), cap_ends=True, segments=seg, radius1=r, radius2=r, depth=length, matrix=CONV @ m)

    def finish(self, materials, bevel):
        objs = []
        for mat, bm in self.bms.items():
            mesh = bpy.data.meshes.new(f'{self.name}_{mat}')
            bm.to_mesh(mesh)
            bm.free()
            obj = bpy.data.objects.new(f'{self.name}_{mat}', mesh)
            bpy.context.collection.objects.link(obj)
            obj.data.materials.append(materials[mat])
            if bevel.get(mat):
                mod = obj.modifiers.new('bevel', 'BEVEL')
                mod.width = bevel[mat]
                mod.segments = 1
                mod.limit_method = 'ANGLE'
                mod.angle_limit = math.radians(40)
                mod.miter_outer = 'MITER_ARC'
            objs.append(obj)
        return objs


# --------------------------------------------------------------------------------- materials --
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

PALETTE = {
    'render': (0.93, 0.90, 0.85), 'stone': (0.84, 0.78, 0.68), 'deck': (0.72, 0.58, 0.42),
    'terra': (0.72, 0.38, 0.24), 'wood': (0.62, 0.45, 0.30), 'dark': (0.17, 0.15, 0.13),
    'roof': (0.78, 0.75, 0.70), 'solar': (0.10, 0.14, 0.19), 'lawn': (0.45, 0.55, 0.28),
    'leaf': (0.33, 0.42, 0.22), 'path': (0.88, 0.83, 0.74), 'asphalt': (0.40, 0.39, 0.38),
    'white': (0.96, 0.95, 0.92), 'metal': (0.75, 0.76, 0.77), 'tile': (0.55, 0.78, 0.80),
    'lamp': (1.0, 0.86, 0.62), 'line': (0.95, 0.95, 0.92), 'glassRail': (0.80, 0.90, 0.92),
    'glassClear': (0.75, 0.86, 0.88), 'canvas': (0.92, 0.88, 0.80),
}
MATS = {}
for k, c in PALETTE.items():
    m = bpy.data.materials.new(k)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*c, 1)
    bsdf.inputs['Roughness'].default_value = 0.8
    MATS[k] = m

BEVEL = {'render': 0.025, 'stone': 0.02, 'terra': 0.012, 'wood': 0.01, 'dark': 0.006, 'white': 0.015,
         'roof': 0.01, 'path': 0.01, 'deck': 0.008, 'metal': 0.004, 'leaf': 0.06, 'tile': 0.01}

# ---------------------------------------------------------------------------------- buildings --
groups = []
for b in BUILDINGS:
    g = Group('bld_' + b['id'])
    groups.append(g)
    W = b['cols'] * UNIT_W
    D = BUILDING_D
    F = b['floors']
    H = PLINTH + F * FLOOR_H
    Td = TERRACE_D
    P = T(b['x'], Y, b['z'], b['rotY'])

    def is_show(f, c):
        return (b['id'], f, c) == SHOW

    # plinth with a stone coping and a shadow gap at ground level
    g.box('stone', P, W + 3, PLINTH - 0.08, D + Td + 3, 0, (PLINTH - 0.08) / 2, Td / 2)
    g.box('stone', P, W + 3.12, 0.08, D + Td + 3.12, 0, PLINTH - 0.04, Td / 2)
    g.box('dark', P, W + 2.9, 0.06, D + Td + 2.9, 0, 0.03, Td / 2)
    # low box hedge along the front of the ground-floor gardens
    g.box('leaf', P, W + 2.2, 0.75, 0.7, 0, PLINTH + 0.37, D / 2 + Td + 1.05)

    # back wall, side walls (returned around the terraces), roof slab, parapet + coping
    g.box('render', P, W, H - PLINTH, 0.35, 0, PLINTH + (H - PLINTH) / 2, -D / 2 + 0.175)
    for sx in (-1, 1):
        g.box('render', P, 0.45, H - PLINTH + 0.4, D + Td + 0.2, sx * (W / 2 + 0.2), PLINTH + (H - PLINTH + 0.4) / 2, Td / 2)
        # vertical shadow reveal where the side wall meets the slabs
        g.box('dark', P, 0.04, H - PLINTH, 0.2, sx * (W / 2 - 0.02), PLINTH + (H - PLINTH) / 2, D / 2 + Td - 0.1)
        # side windows
        for f in range(F):
            y = PLINTH + f * FLOOR_H
            for zz in (-3.5, 1.5):
                g.box('dark', P, 0.08, 1.5, 1.2, sx * (W / 2 + 0.44), y + 1.55, zz)
                g.box('white', P, 0.12, 0.06, 1.36, sx * (W / 2 + 0.46), y + 0.78, zz)
    g.box('render', P, W + 1.2, 0.5, D + Td + 0.8, 0, H + 0.25, Td / 2)
    g.box('dark', P, W + 1.0, 0.05, D + Td + 0.6, 0, H - 0.02, Td / 2)  # shadow gap under the roof fascia
    g.box('roof', P, W - 0.8, 0.08, D + Td - 0.6, 0, H + 0.54, Td / 2)  # roof gravel
    for (w, d, x, z) in ((W + 1.2, 0.25, 0, -D / 2 - 0.27), (W + 1.2, 0.25, 0, D / 2 + Td + 0.27),
                         (0.25, D + Td + 0.8, -W / 2 - 0.47, Td / 2), (0.25, D + Td + 0.8, W / 2 + 0.47, Td / 2)):
        g.box('render', P, w, 0.75, d, x, H + 0.85, z)
        g.box('metal', P, w + 0.06, 0.04, d + 0.06, x, H + 1.24, z)

    for f in range(F):
        y = PLINTH + f * FLOOR_H
        if f > 0:
            # floor slab with a crisp edge band + drip groove
            g.box('render', P, W + 0.4, 0.34, D + Td, 0, y - 0.17, Td / 2)
            g.box('dark', P, W + 0.3, 0.03, 0.04, 0, y - 0.3, D / 2 + Td - 0.12)
            # soffit downlights over the terrace (glow at dusk)
            for c in range(b['cols']):
                x = -W / 2 + (c + 0.5) * UNIT_W
                for lx in (-2.5, 2.5):
                    g.cyl('lamp', P, 0.07, 0.02, x + lx, y - 0.345, D / 2 + Td * 0.55, seg=10)
        for c in range(b['cols']):
            x = -W / 2 + (c + 0.5) * UNIT_W
            show = is_show(f, c)
            if not show:
                # large-format terrace tiles (thin layer) with a perimeter joint
                g.box('path', P, UNIT_W - 0.5, 0.03, Td - 0.15, x, y + 0.015, D / 2 + Td / 2 - 0.02)
                # frameless glass balustrade: aluminium shoe, panels with joints, stainless handrail
                g.box('metal', P, UNIT_W - 0.35, 0.12, 0.1, x, y + 0.06, D / 2 + Td - 0.1)
                n = 6
                pw = (UNIT_W - 0.45) / n
                for i in range(n):
                    g.box('glassRail', P, pw - 0.025, 0.98, 0.022, x - (UNIT_W - 0.45) / 2 + (i + 0.5) * pw, y + 0.6, D / 2 + Td - 0.1)
                g.rod('metal', P, (x - (UNIT_W - 0.4) / 2, y + 1.1, D / 2 + Td - 0.1), (x + (UNIT_W - 0.4) / 2, y + 1.1, D / 2 + Td - 0.1), 0.025)
                # sliding door frames: head, sill, jambs and mullions in dark bronze aluminium
                fz = D / 2 - 0.25
                ow = UNIT_W - 0.6
                oh = FLOOR_H - 0.38
                g.box('dark', P, ow, 0.1, 0.16, x, y + oh - 0.05, fz)
                g.box('dark', P, ow, 0.05, 0.2, x, y + 0.025, fz)
                for jx in (-ow / 2 + 0.04, ow / 2 - 0.04):
                    g.box('dark', P, 0.08, oh, 0.16, x + jx, y + oh / 2, fz)
                for i in range(1, 4):
                    g.box('dark', P, 0.055, oh - 0.1, 0.14, x - ow / 2 + i * ow / 4, y + (oh - 0.1) / 2 + 0.05, fz + 0.01)
                # furnished room behind the glazing (seen through the semi-transparent glass in three.js)
                rz0, rz1 = fz - 4.4, fz - 0.12
                rw = UNIT_W - 0.8
                v1 = (c * 7 + f * 3) % 4
                g.box('wood', P, rw, 0.03, rz1 - rz0, x, y + 0.03, (rz0 + rz1) / 2)                    # timber floor
                g.box('white', P, rw, FLOOR_H - 0.45, 0.12, x, y + (FLOOR_H - 0.45) / 2, rz0)           # back wall
                for sxx in (-1, 1):
                    g.box('white', P, 0.12, FLOOR_H - 0.45, rz1 - rz0, x + sxx * rw / 2, y + (FLOOR_H - 0.45) / 2, (rz0 + rz1) / 2)
                cs = 1 if v1 % 2 else -1                                                               # curtains drawn to one side
                g.box('canvas', P, 1.7, FLOOR_H - 0.55, 0.06, x + cs * (rw / 2 - 1.0), y + (FLOOR_H - 0.55) / 2 + 0.05, rz1 - 0.18)
                g.box('canvas', P, 0.7, FLOOR_H - 0.55, 0.06, x - cs * (rw / 2 - 0.5), y + (FLOOR_H - 0.55) / 2 + 0.05, rz1 - 0.18)
                if v1 < 3:                                                                             # living: sofa, table, lamp, rug, art
                    sx0 = x - cs * 1.4
                    g.box('stone', P, 2.6, 0.42, 0.95, sx0, y + 0.24, rz0 + 0.65)
                    g.box('stone', P, 2.6, 0.5, 0.22, sx0, y + 0.62, rz0 + 0.24)
                    g.box('terra', P, 0.5, 0.36, 0.14, sx0 - 0.7, y + 0.62, rz0 + 0.42)
                    g.box('canvas', P, 3.2, 0.015, 2.1, sx0, y + 0.05, rz0 + 1.9)
                    g.box('wood', P, 1.1, 0.32, 0.6, sx0, y + 0.2, rz0 + 1.9)
                    g.cyl('metal', P, 0.025, 1.6, sx0 + 1.75, y + 0.8, rz0 + 0.45, seg=6)
                    g.cyl('lamp', P, 0.22, 0.3, sx0 + 1.75, y + 1.7, rz0 + 0.45, seg=12, r2=0.15)
                    g.box('terra', P, 1.2, 0.8, 0.04, sx0, y + 1.75, rz0 + 0.08)
                else:                                                                                  # dining: table + chairs + pendant
                    g.box('wood', P, 2.0, 0.05, 0.95, x, y + 0.75, rz0 + 1.8)
                    for lx in (-0.75, 0.75):
                        g.box('wood', P, 0.06, 0.73, 0.06, x + lx, y + 0.37, rz0 + 1.8)
                        for lz in (-0.75, 0.75):
                            g.box('stone', P, 0.45, 0.45, 0.45, x + lx, y + 0.24, rz0 + 1.8 + lz)
                    g.cyl('lamp', P, 0.3, 0.2, x, y + FLOOR_H - 1.0, rz0 + 1.8, seg=14, r2=0.12)
                # a planter with clipped shrubs on every terrace, a lounge chair pair on some
                side = 1 if (c + f) % 2 else -1
                g.box('stone', P, 1.6, 0.5, 0.5, x + side * 3.6, y + 0.25, D / 2 + Td - 0.5)
                g.box('leaf', P, 1.4, 0.45, 0.38, x + side * 3.6, y + 0.68, D / 2 + Td - 0.5)
                if (c * 3 + f) % 3 != 1:
                    for k in (-0.45, 0.45):
                        g.box('white', P, 0.65, 0.38, 0.7, x - side * 2.2 + k * 1.6, y + 0.22, D / 2 + Td * 0.55)
                        g.box('white', P, 0.65, 0.42, 0.12, x - side * 2.2 + k * 1.6, y + 0.55, D / 2 + Td * 0.55 - 0.3)
                    g.cyl('wood', P, 0.32, 0.04, x - side * 2.2, y + 0.42, D / 2 + Td * 0.55, seg=16)
                    g.cyl('metal', P, 0.03, 0.4, x - side * 2.2, y + 0.2, D / 2 + Td * 0.55, seg=6)
            # back elevation windows with frames and sills
            for (ww, wh, dx, wy) in ((4.2, 1.5, -2.2, 1.6), (1.4, 2.3, 2.6, 1.2)):
                g.box('dark', P, ww, wh, 0.06, x + dx, y + wy, -D / 2 - 0.02)
                g.box('white', P, ww + 0.16, 0.07, 0.18, x + dx, y + wy - wh / 2 - 0.035, -D / 2 - 0.06)
                g.box('dark', P, 0.05, wh, 0.1, x + dx, y + wy, -D / 2 - 0.05)
        # slatted terracotta privacy screens between terraces
        for c in range(1, b['cols']):
            sx = -W / 2 + c * UNIT_W
            z0, z1 = D / 2 - 0.2, D / 2 + Td - 0.05
            g.box('terra', P, 0.3, 0.12, z1 - z0, sx, y + FLOOR_H - 0.06, (z0 + z1) / 2)
            g.box('terra', P, 0.3, 0.12, z1 - z0, sx, y + 0.06, (z0 + z1) / 2)
            nz = int((z1 - z0) / 0.16)
            for i in range(nz):
                g.box('terra', P, 0.07, FLOOR_H - 0.24, 0.09, sx, y + FLOOR_H / 2, z0 + (i + 0.5) * (z1 - z0) / nz)

    # entrance: canopy, glazed doors, planters, house sign
    g.box('render', P, 6.5, 0.3, 3.2, 0, PLINTH + 3.1, -D / 2 - 1.6)
    g.box('dark', P, 3.0, 2.7, 0.08, 0, PLINTH + 1.35, -D / 2 - 0.03)
    g.box('glassClear', P, 2.8, 2.6, 0.04, 0, PLINTH + 1.3, -D / 2 - 0.08)
    for sx in (-2.6, 2.6):
        g.box('stone', P, 1.0, 0.8, 1.0, sx, PLINTH + 0.4, -D / 2 - 1.2)
        g.box('leaf', P, 0.85, 0.7, 0.85, sx, PLINTH + 1.1, -D / 2 - 1.2)
    g.box('metal', P, 1.6, 0.35, 0.03, 0, PLINTH + 2.65, -D / 2 - 0.1)

    # roof: lift/stair core with louvres, timber pergola, framed solar panels, AC units
    cx = -W / 2 + UNIT_W
    g.box('render', P, 5, 3.0, 5, cx, H + 1.5, -D / 2 + 3)
    g.box('metal', P, 5.1, 0.05, 5.1, cx, H + 3.02, -D / 2 + 3)
    for i in range(12):
        g.box('terra', P, 4.6, 0.06, 0.12, cx, H + 0.9 + i * 0.16, -D / 2 + 0.47, 0, 0.5)
    px0 = W / 2 - 7.4
    for i in range(18):
        g.box('wood', P, 0.08, 0.2, 7.4, px0 + 4.5 - i * 0.53, H + 2.95, 1)
    for zz in (-2.4, 4.4):
        g.box('wood', P, 10.2, 0.24, 0.2, px0, H + 2.74, zz)
    for pxx in (px0 + 4.8, px0 - 4.8):
        for zz in (-2.4, 4.4):
            g.box('wood', P, 0.2, 2.2, 0.2, pxx, H + 1.6, zz)
    g.box('deck', P, 10, 0.06, 6.6, px0, H + 0.61, 1)
    for i in range(4):
        sx2 = cx + 6 + i * 4
        g.box('solar', P, 3.6, 0.06, 2.0, sx2, H + 1.0, -3, 0, -0.35)
        g.box('metal', P, 3.7, 0.04, 2.1, sx2, H + 0.97, -3, 0, -0.35)
        g.box('metal', P, 0.06, 0.6, 0.06, sx2, H + 0.75, -2.3)
    for i in range(3):
        ax = cx + 7 + i * 2.2
        g.box('white', P, 1.0, 0.75, 0.45, ax, H + 0.95, -5.6)
        g.cyl('dark', P, 0.3, 0.02, ax, H + 0.95, -5.37, seg=14, rx=math.pi / 2)

# -------------------------------------------------------------------------------------- site --
s = Group('site')
groups.append(s)
I = T()
# plaza paving with stone kerbs and a perimeter wall with coping
s.box('path', I, 176, 0.12, 128, 0, Y + 0.04, 0)
for (w, d, x, z) in ((176, 0.5, 0, 64), (176, 0.5, 0, -64), (0.5, 128, 88, 0), (0.5, 128, -88, 0)):
    if z == 64:
        # leave the beach gate open in the middle of the sea wall
        for xx, ww in ((-46, 84), (46, 84)):
            s.box('render', I, ww, 1.0, 0.5, xx, Y + 0.5, z)
            s.box('stone', I, ww + 0.1, 0.08, 0.62, xx, Y + 1.04, z)
        continue
    if z == -64:
        # entrance gate in the north wall for the access road (x -34..-18), with stone pillars
        for x0, x1 in ((-88, -34), (-18, 88)):
            s.box('render', I, x1 - x0, 1.0, 0.5, (x0 + x1) / 2, Y + 0.5, z)
            s.box('stone', I, x1 - x0 + 0.1, 0.08, 0.62, (x0 + x1) / 2, Y + 1.04, z)
        for px in (-34.4, -17.6):
            s.box('render', I, 1.0, 2.6, 1.0, px, Y + 1.3, z)
            s.box('stone', I, 1.15, 0.12, 1.15, px, Y + 2.66, z)
            s.cyl('lamp', I, 0.18, 0.3, px, Y + 2.9, z, seg=12)
        continue
    s.box('render', I, w, 1.0, d, x, Y + 0.5, z)
    s.box('stone', I, w + 0.1, 0.08, d + 0.12, x, Y + 1.04, z)

# lawns stop short of the paths so no two surfaces ever share a plane (no z-fighting)
lawns = [(-50, 32.5, 62, 19), (50, 32.5, 62, 19), (-62, 54, 44, 14), (62, 54, 44, 14), (-8, 55, 11, 10), (8, 55, 11, 10),
         (-26, -40, 30, 14), (70, -38, 26, 22), (-72, -40, 22, 22)]
for (x, z, w, d) in lawns:
    s.box('lawn', I, w, 0.18, d, x, Y + 0.12, z)
    for (kw, kd, kx, kz) in ((w + 0.3, 0.15, x, z - d / 2), (w + 0.3, 0.15, x, z + d / 2), (0.15, d, x - w / 2, z), (0.15, d, x + w / 2, z)):
        s.box('stone', I, kw, 0.24, kd, kx, Y + 0.14, kz)
# promenade paths in contrasting stone, with bollard lights and benches
s.box('stone', I, 4, 0.16, 40, 0, Y + 0.12, 44)
s.box('stone', I, 120, 0.16, 3.2, 0, Y + 0.13, 45)
for i in range(16):
    bx = -56 + i * 7.5
    s.cyl('dark', I, 0.09, 0.85, bx, Y + 0.6, 46.9, seg=10)
    s.cyl('lamp', I, 0.08, 0.08, bx, Y + 1.0, 46.9, seg=10)
for bx in (-30, -12, 12, 30):
    s.box('stone', I, 0.4, 0.42, 0.45, bx - 0.8, Y + 0.33, 43.2)
    s.box('stone', I, 0.4, 0.42, 0.45, bx + 0.8, Y + 0.33, 43.2)
    for k in range(5):
        s.box('wood', I, 2.1, 0.05, 0.08, bx, Y + 0.57, 43.0 + k * 0.1)

# pool: timber deck, white stone coping, tiled basin with steps, ladder, lights, shower
pc = (0.0, 20.0)
s.box('deck', I, 46, 0.3, 19, pc[0], Y + 0.16, pc[1])
pw, pd = 25.0, 9.0
for (w, d, x, z) in ((pw + 1.0, 0.5, 0, -pd / 2 - 0.25), (pw + 1.0, 0.5, 0, pd / 2 + 0.25), (0.5, pd, -pw / 2 - 0.25, 0), (0.5, pd, pw / 2 + 0.25, 0)):
    s.box('white', I, w, 0.14, d, pc[0] + x, Y + 0.38, pc[1] + z)
s.box('tile', I, pw, 0.1, pd, pc[0], Y - 1.1, pc[1])  # basin floor
for (w, d, x, z) in ((pw, 0.1, 0, -pd / 2), (pw, 0.1, 0, pd / 2), (0.1, pd, -pw / 2, 0), (0.1, pd, pw / 2, 0)):
    s.box('tile', I, w, 1.45, d, pc[0] + x, Y - 0.38, pc[1] + z)
for i in range(3):  # roman steps in the west end
    s.box('white', I, 2.4 - i * 0.6, 0.3, pd - 1.0, pc[0] - pw / 2 + (2.4 - i * 0.6) / 2, Y - 0.1 - i * 0.3, pc[1])
for zz in (-0.3, 0.3):
    s.rod('metal', I, (pw / 2 - 0.6, Y + 0.3, pc[1] + zz), (pw / 2 - 0.3, Y + 1.1, pc[1] + zz), 0.025)
    s.rod('metal', I, (pw / 2 - 0.3, Y + 1.1, pc[1] + zz), (pw / 2 - 0.05, Y - 0.6, pc[1] + zz), 0.025)
for k in range(5):
    s.cyl('lamp', I, 0.1, 0.03, pc[0] - 10 + k * 5, Y - 0.6, pc[1] - pd / 2 + 0.07, seg=10, rx=math.pi / 2)
s.cyl('metal', I, 0.04, 2.3, 14.5, Y + 1.45, 26.5, seg=8)
s.box('metal', I, 0.5, 0.04, 0.04, 14.5, Y + 2.6, 26.25)
# pool bar / cabana with timber canopy and counter
s.box('render', I, 7, 3, 4, 19, Y + 1.8, 14)
s.box('wood', I, 8.4, 0.22, 5.4, 19, Y + 3.42, 14)
s.box('stone', I, 6.0, 1.05, 0.7, 19, Y + 0.83, 16.4)
s.box('wood', I, 6.3, 0.06, 0.95, 19, Y + 1.38, 16.45)
for k in range(4):
    s.cyl('dark', I, 0.2, 0.05, 16.8 + k * 1.45, Y + 0.95, 17.4, seg=12)
    s.cyl('metal', I, 0.03, 0.6, 16.8 + k * 1.45, Y + 0.62, 17.4, seg=6)

# gym pavilion: plinth, deep roof with fascia, glazed walls with mullions, equipment
G = T(36, Y, 36, -0.16)
s.box('stone', G, 16, 0.4, 10, 0, 0.3, 0)
s.box('render', G, 17.6, 0.42, 11.6, 0, 4.25, 0)
s.box('dark', G, 17.4, 0.05, 11.4, 0, 4.02, 0)
s.box('render', G, 16, 3.6, 0.4, 0, 2.3, -4.8)
s.box('glassClear', G, 15.6, 3.5, 0.06, 0, 2.25, 4.8)
for sx in (-1, 1):
    s.box('glassClear', G, 0.06, 3.5, 9.4, sx * 7.9, 2.25, 0)
for i in range(9):
    s.box('dark', G, 0.08, 3.6, 0.12, -7.8 + i * 1.95, 2.3, 4.82)
for i in range(4):
    s.box('dark', G, 0.8, 1.25, 2.0, -5 + i * 2.4, 1.15, -2.5)
    s.box('dark', G, 0.6, 0.6, 0.06, -5 + i * 2.4, 1.85, -3.4, 0, -0.4)
s.box('dark', G, 3.2, 1.8, 0.4, 4.5, 1.4, -3.9)
s.box('terra', G, 4.2, 0.04, 2.6, 3, 0.52, 1.5)
for i in range(6):
    s.cyl('metal', G, 0.12, 0.25, 2.4 + i * 0.45, 0.62, -3.5, seg=10, rx=math.pi / 2)

# car park at real scale: 2 rows x 26 bays of 2.6 m facing a 6 m aisle, 12 EV chargers, zebra crossing,
# wheel stops, kerbs + clipped hedges, steel solar canopies over both rows, gated ramp to the basement garage
pk = (10.0, -48.0)
X0, BAY, NB = -25.0, 2.6, 26
ROWS = {'north': (-56.0, -51.0), 'south': (-45.0, -40.0)}  # z extents of each bay row
s.box('asphalt', I, 74, 0.14, 22, pk[0], Y + 0.12, pk[1])
for name, (z0, z1) in ROWS.items():
    zc = (z0 + z1) / 2
    for i in range(NB + 1):
        s.box('line', I, 0.1, 0.02, z1 - z0, X0 + i * BAY, Y + 0.2, zc)          # bay separators
    back = z0 + 0.45 if name == 'north' else z1 - 0.45
    for i in range(NB):
        s.box('stone', I, 1.5, 0.13, 0.2, X0 + (i + 0.5) * BAY, Y + 0.25, back)  # wheel stop
    s.box('line', I, NB * BAY, 0.02, 0.1, X0 + NB * BAY / 2, Y + 0.2, z1 if name == 'north' else z0)  # aisle edge
for k in range(6):                                                             # zebra crossing over the aisle
    s.box('line', I, 0.5, 0.02, 5.6, 9.0 + k * 0.9, Y + 0.2, pk[1])
for k in range(12):                                                            # EV chargers behind the north row
    ex = X0 + BAY + k * 2 * BAY
    s.box('white', I, 0.36, 1.35, 0.28, ex, Y + 0.82, -56.75)
    s.box('dark', I, 0.26, 0.36, 0.04, ex, Y + 1.12, -56.59)
    s.cyl('lamp', I, 0.12, 0.03, ex, Y + 1.38, -56.59, seg=14, rx=math.pi / 2)
for zz in (-58.9, -37.1):
    s.box('stone', I, 74.4, 0.3, 0.3, pk[0], Y + 0.27, zz)                     # kerb
    s.box('leaf', I, 73.6, 0.6, 1.1, pk[0], Y + 0.6, zz + (0.75 if zz > -48 else -0.75))  # hedge
for i in range(3):                                                             # solar canopies over both rows
    cx2 = pk[0] - 24 + i * 24
    for pxx in (-9, 9):
        s.box('metal', I, 0.25, 3.6, 0.25, cx2 + pxx, Y + 1.9, pk[1])
        s.box('metal', I, 0.2, 0.25, 15, cx2 + pxx, Y + 3.62, pk[1] + 2.2)
    for (zz, tilt) in ((-2, -0.12), (6.5, 0.12)):
        s.box('solar', I, 22, 0.1, 9, cx2, Y + 3.82, pk[1] + zz, 0, tilt)
        s.box('metal', I, 22.2, 0.06, 9.2, cx2, Y + 3.76, pk[1] + zz, 0, tilt)
        for c in range(1, 8):                                                  # module seams on the panels
            s.box('metal', I, 0.04, 0.02, 9.0, cx2 - 11 + c * 2.75, Y + 3.88, pk[1] + zz, 0, tilt)
s.box('dark', I, 7, 0.2, 16, -36, Y + 0.05, -46)
for sx in (-39.7, -32.3):
    s.box('render', I, 0.4, 1.2, 16, sx, Y + 0.6, -46)
    s.box('stone', I, 0.5, 0.06, 16.1, sx, Y + 1.23, -46)
# garage entrance canopy with a linear light, stone cheeks and a gate; "P" totem at the entrance drive
s.box('render', I, 9.0, 0.35, 6.0, -36, Y + 3.2, -40.5)
s.box('lamp', I, 6.5, 0.04, 0.12, -36, Y + 3.0, -40.5)
for sx in (-40.2, -31.8):
    s.box('stone', I, 0.6, 3.0, 6.0, sx, Y + 1.5, -40.5)
s.box('dark', I, 7.2, 2.6, 0.1, -36, Y + 1.3, -43.4)
s.box('render', I, 0.9, 3.2, 0.5, -26, Y + 1.6, -60.5)
s.box('dark', I, 0.62, 0.62, 0.04, -26, Y + 2.7, -60.24)
s.box('lamp', I, 0.5, 0.06, 0.04, -26, Y + 2.25, -60.24)

# beach gate pillars, timber gate leaves and stone steps down to the sand
for sx in (-4.2, 4.2):
    s.box('render', I, 0.8, 2.4, 0.8, sx, Y + 1.2, 64)
    s.box('stone', I, 0.95, 0.1, 0.95, sx, Y + 2.45, 64)
for i in range(16):
    s.box('stone', I, 3.8, 0.18, 0.55, 0, Y - 0.09 - i * 0.18, 64.6 + i * 0.5)

# --------------------------------------------------------------------- objects, join, unwrap --
for g in groups:
    objs = g.finish(MATS, BEVEL)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    for o in objs:
        bpy.context.view_layer.objects.active = o
        for mod in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=mod.name)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = g.name
    obj.data.name = g.name
    # one UV set used only for the baked AO
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    g.obj = obj
    print('built', g.name, len(obj.data.polygons), 'faces')

# ------------------------------------------------------------------- bake Cycles lightmaps --
# Sky light + its bounces (soft shading, colour bleed, occlusion) path-traced into a lightmap per
# object for two skies. The direct sun stays real-time in three.js (crisp, moving shadows).
import numpy as np
LM_SIZE = AO_SIZE
LM_MAX = 2.0  # encode: rgb8 = sqrt(irradiance / LM_MAX)
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = SAMPLES
scene.cycles.max_bounces = 3
scene.cycles.diffuse_bounces = 3
scene.render.bake.margin = 8

def three_to_blender(v):
    return (v[0], -v[2], v[1])

SKIES = {
    'sunset': dict(zenith=(0.16, 0.24, 0.44), horizon=(1.0, 0.60, 0.38), ground=(0.17, 0.15, 0.10),
                   sun=three_to_blender((-0.789, 0.225, 0.572)), glow=(1.0, 0.55, 0.28), glow_amt=2.2, glow_pow=6.0, strength=1.0),
    'day': dict(zenith=(0.22, 0.42, 0.85), horizon=(0.78, 0.86, 0.94), ground=(0.26, 0.25, 0.19),
                sun=three_to_blender((0.38, 0.86, 0.34)), glow=(1.0, 0.95, 0.85), glow_amt=0.8, glow_pow=8.0, strength=1.25),
}

def make_world(name, k):
    w = bpy.data.worlds.new('sky_' + name)
    w.use_nodes = True
    nt = w.node_tree
    nodes, links = nt.nodes, nt.links
    bg = nodes.get('Background')
    tc = nodes.new('ShaderNodeTexCoord')
    sep = nodes.new('ShaderNodeSeparateXYZ')
    links.new(tc.outputs['Generated'], sep.inputs[0])
    remap = nodes.new('ShaderNodeMapRange')
    remap.inputs['From Min'].default_value = -1.0
    remap.inputs['From Max'].default_value = 1.0
    links.new(sep.outputs['Z'], remap.inputs['Value'])
    ramp = nodes.new('ShaderNodeValToRGB')
    els = ramp.color_ramp.elements
    els[0].position = 0.0; els[0].color = (*k['ground'], 1)
    els[1].position = 1.0; els[1].color = (*k['zenith'], 1)
    e = els.new(0.495); e.color = (*k['ground'], 1)
    e = els.new(0.505); e.color = (*k['horizon'], 1)
    e = els.new(0.62); e.color = tuple(0.5 * (k['horizon'][i] + k['zenith'][i]) for i in range(3)) + (1,)
    links.new(remap.outputs['Result'], ramp.inputs['Fac'])
    # warm glow towards the sun
    dot = nodes.new('ShaderNodeVectorMath'); dot.operation = 'DOT_PRODUCT'
    links.new(tc.outputs['Generated'], dot.inputs[0])
    dot.inputs[1].default_value = k['sun']
    mx = nodes.new('ShaderNodeMath'); mx.operation = 'MAXIMUM'; mx.inputs[1].default_value = 0.0
    links.new(dot.outputs['Value'], mx.inputs[0])
    pw = nodes.new('ShaderNodeMath'); pw.operation = 'POWER'; pw.inputs[1].default_value = k['glow_pow']
    links.new(mx.outputs['Value'], pw.inputs[0])
    am = nodes.new('ShaderNodeMath'); am.operation = 'MULTIPLY'; am.inputs[1].default_value = k['glow_amt']
    links.new(pw.outputs['Value'], am.inputs[0])
    glow = nodes.new('ShaderNodeMix'); glow.data_type = 'RGBA'; glow.blend_type = 'ADD'
    links.new(am.outputs['Value'], glow.inputs['Factor'])
    links.new(ramp.outputs['Color'], glow.inputs['A'])
    glow.inputs['B'].default_value = (*k['glow'], 1)
    links.new(glow.outputs['Result'], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = k['strength']
    return w

# a large ground disc so the buildings receive bounce light and contact occlusion from the ground
bpy.ops.mesh.primitive_plane_add(size=900, location=(0, 0, Y - 0.02))
ground = bpy.context.active_object
ground.name = 'bake_ground'
gm = bpy.data.materials.new('bake_ground_mat'); gm.use_nodes = True
gm.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = (0.32, 0.31, 0.22, 1)
ground.data.materials.append(gm)

# per-object material copies (each object owns its lightmaps; keeps optimisers from merging them)
for g in groups:
    for slot in g.obj.material_slots:
        base = slot.material
        m = base.copy()
        m.name = base.name + '__' + g.name
        m.node_tree.nodes.get('Principled BSDF').inputs['Roughness'].default_value = 0.8 + 0.001 * groups.index(g)
        slot.material = m

def blur(rgb):
    out = rgb.copy()
    for ax in (0, 1):
        out = (np.roll(out, 1, axis=ax) + out * 2 + np.roll(out, -1, axis=ax)) / 4
    return out

for sky_name, k in SKIES.items():
    scene.world = make_world(sky_name, k)
    for g in groups:
        obj = g.obj
        img = bpy.data.images.new(f'lm_{g.name}_{sky_name}', LM_SIZE, LM_SIZE, alpha=False, float_buffer=True)
        for slot in obj.material_slots:
            nodes = slot.material.node_tree.nodes
            node = nodes.new('ShaderNodeTexImage')
            node.image = img
            node.name = 'bake_target'
            nodes.active = node
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        print('baking', sky_name, g.name, flush=True)
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=8, use_clear=True)
        px = np.array(img.pixels[:], dtype=np.float32).reshape(LM_SIZE, LM_SIZE, 4)
        rgb = blur(px[..., :3])
        enc = np.sqrt(np.clip(rgb / LM_MAX, 0.0, 1.0))
        out = bpy.data.images.new(f'lm8_{g.name}_{sky_name}', LM_SIZE, LM_SIZE, alpha=False, float_buffer=False)
        out.colorspace_settings.name = 'Non-Color'
        o = np.ones((LM_SIZE, LM_SIZE, 4), dtype=np.float32)
        o[..., :3] = enc
        out.pixels[:] = o.ravel()
        out.filepath_raw = os.path.join(OUT, f'lm_{g.name}_{sky_name}.png')
        out.file_format = 'PNG'
        out.save()
        print('lightmap', sky_name, g.name, 'mean irradiance', round(float(rgb.mean()), 3), flush=True)
        for slot in obj.material_slots:
            nodes = slot.material.node_tree.nodes
            n = nodes.get('bake_target')
            if n:
                nodes.remove(n)

bpy.data.objects.remove(ground, do_unlink=True)

# ---------------------------------------------------------------------------------- export --
bpy.ops.object.select_all(action='DESELECT')
for g in groups:
    g.obj.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=os.path.join(OUT, 'development.glb'), export_format='GLB', use_selection=True,
    export_yup=True, export_apply=True, export_texcoords=True, export_normals=True,
    export_materials='EXPORT', export_image_format='NONE', export_extras=False,
)
print('done', OUT)
