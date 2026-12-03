"""
Lumaral Residences: render the website's stills (photo mode, gallery) from the Blender world
(blender/out/lumaral.blend, made by blender/build_world.py).

  blender -b -P blender/render_views.py -- [views or groups...] [--samples N] [--pct P] [--out DIR] [--blend FILE]

Groups: chapters, stations, rooms, all (default: all). Single views by name, e.g. hero st-east.
Writes blender/renders/<view>.png at 1920x1080 (then: node scripts/publish-renders.mjs).
"""
import bpy, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def opt(name, default):
    if name in argv:
        i = argv.index(name); v = argv[i + 1]; del argv[i:i + 2]; return v
    return default
SAMPLES = int(opt('--samples', '96'))
PCT = int(opt('--pct', '100'))  # resolution percentage, for quick tests
OUT = os.path.abspath(opt('--out', os.path.join(ROOT, 'blender', 'renders')))
BLEND = os.path.abspath(opt('--blend', os.path.join(ROOT, 'blender', 'out', 'lumaral.blend')))
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.open_mainfile(filepath=BLEND)
scene = bpy.context.scene
# worlds built before 2026-12-02 also carry orbit-NN and cube-<room>-<face> cameras for the retired viewer: skip them
CAMS = {o['view']: o for o in bpy.data.objects
        if o.type == 'CAMERA' and 'view' in o and not o['view'].startswith(('orbit-', 'cube-'))}

def group(name):
    if name == 'rooms':    return sorted(v for v in CAMS if v.startswith('room-'))
    if name == 'stations': return sorted(v for v in CAMS if v.startswith('st-'))
    if name == 'chapters': return [v for v in CAMS if not v.startswith(('room-', 'st-'))]
    if name == 'all':      return group('chapters') + group('stations') + group('rooms')
    return [name] if name in CAMS else []

cprefs = bpy.context.preferences.addons['cycles'].preferences
gpu = False
for dt in ('OPTIX', 'CUDA', 'HIP', 'ONEAPI'):
    try:
        cprefs.compute_device_type = dt; cprefs.get_devices()
        devs = [d for d in cprefs.devices if d.type == dt]
        if devs:
            for d in cprefs.devices: d.use = d.type == dt
            gpu = True; print('render device', dt, [d.name for d in devs], flush=True); break
    except Exception:
        pass
scene.cycles.device = 'GPU' if gpu else 'CPU'
scene.render.use_persistent_data = True  # build the BVH once, reuse it for every camera
# smaller tiles hold less in GPU memory at once: the integrated GPU shares system RAM and a full-HD frame of the
# master scene crashed Blender silently at the default tile size
TILE = int(opt('--tile', '0'))
if TILE: scene.cycles.use_auto_tile = True; scene.cycles.tile_size = TILE
scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
scene.render.resolution_percentage = PCT
scene.render.image_settings.file_format = 'PNG'
try: scene.cycles.denoiser = 'OPENIMAGEDENOISE'
except Exception: pass

names = []
for a in (argv or ['all']):
    names += [n for n in group(a) if n not in names]
print('views:', len(names), flush=True)
for name in names:
    scene.camera = CAMS[name]
    # interiors are exposed like interior photography (windows bloom, rooms read) and need more light paths
    inside = name.startswith('room-') and 'terrace' not in name
    scene.cycles.film_exposure = 2 ** 1.7 if inside else 1.0
    scene.cycles.diffuse_bounces = 6 if inside else 3
    scene.cycles.samples = SAMPLES * 2 if inside else SAMPLES
    scene.render.filepath = os.path.join(OUT, name + '.png')
    print('rendering', name, flush=True)
    bpy.ops.render.render(write_still=True)
print('done', flush=True)
