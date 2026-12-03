"""
Lumaral Residences: render the scroll tour, frame by frame, from the master scene (docs/rendering-overhaul.md).

  blender -b -P blender/render_tour.py -- --frames 0-437 [--out DIR] [--pct P] [--samples N] [--res W H]
  blender -b -P blender/render_tour.py -- --check            (clearance check of the camera path, no render)

The camera path is blender/master/tour.py, applied to blender/out/master.blend on open (the .blend is not changed).
Frames already in --out are skipped, so a crashed or killed process just starts again; scripts/render-tour.mjs
runs this in batches, watches for hangs and publishes each frame as it lands.
--frames takes ranges and lists (0-99,120,130-140) or a step (every:8).
"""
import bpy, math, os, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'blender', 'master'))
import tour

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def opt(name, default, n=1):
    if name in argv:
        i = argv.index(name); v = argv[i + 1:i + 1 + n]; del argv[i:i + 1 + n]
        return v[0] if n == 1 else v
    return default
CHECK = '--check' in argv
SAMPLES = int(opt('--samples', '64'))
PCT = int(opt('--pct', '100'))
RES = [int(x) for x in opt('--res', ['1280', '720'], 2)]
OUT = os.path.abspath(opt('--out', os.path.join(ROOT, 'blender', 'renders', 'tour')))
BLEND = os.path.abspath(opt('--blend', os.path.join(ROOT, 'blender', 'out', 'master.blend')))
SPEC = opt('--frames', 'all')
TILE = int(opt('--tile', '512'))

bpy.ops.wm.open_mainfile(filepath=BLEND)
scene = bpy.context.scene
log = {}
cam, frames, chapters = tour.apply(scene, log)
scene.camera = cam
print('TOUR', log['tour'], flush=True)

def parse(spec, n):
    if spec == 'all': return list(range(n))
    if spec.startswith('every:'):
        k = int(spec[6:]); return list(range(0, n, k)) + ([n - 1] if (n - 1) % k else [])
    out = []
    for part in spec.split(','):
        if '-' in part: a, b = part.split('-'); out += range(int(a), int(b) + 1)
        elif part: out.append(int(part))
    return [f for f in out if 0 <= f < n]

# ----------------------------------------------------------------------------------------------- path check --
if CHECK:
    from mathutils import Vector
    dg = bpy.context.evaluated_depsgraph_get()
    dirs = [Vector(d).normalized() for d in [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1),
                                             (1, 1, 1), (-1, 1, 1), (1, -1, 1), (-1, -1, 1), (1, 1, -1), (-1, 1, -1),
                                             (1, -1, -1), (-1, -1, -1)]]
    prev, worst = None, []
    for f in range(len(frames)):
        scene.frame_set(f)
        p = cam.matrix_world.translation.copy()
        near, what = 99.0, ''
        for d in dirs:
            hit, loc, nrm, idx, ob, mat = scene.ray_cast(dg, p, d, distance=3.0)
            if hit and (loc - p).length < near: near, what = (loc - p).length, ob.name
        # the ground straight below
        hit, loc, nrm, idx, ob, mat = scene.ray_cast(dg, p, Vector((0, 0, -1)), distance=500.0)
        agl = (p - loc).length if hit else -1
        seg = ''
        if prev is not None:
            d = p - prev
            if d.length > 1e-4:
                hit, loc, nrm, idx, ob, mat = scene.ray_cast(dg, prev, d.normalized(), distance=d.length)
                if hit: seg = ob.name
        prev = p
        flag = seg or near < 1.0
        if flag or f % 20 == 0:
            print(f'CHECK {f:4d} pos {p.x:8.1f} {p.y:8.1f} {p.z:6.1f} agl {agl:6.1f} near {near:5.2f} {what:28s} '
                  f'{"CROSSES " + seg if seg else ""}{" <-- " if flag else ""}', flush=True)
        if flag: worst.append(f)
    print('CHECK done, flagged frames:', worst, flush=True)
    sys.exit(0)

# ------------------------------------------------------------------------------------------------- render --
os.makedirs(OUT, exist_ok=True)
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
scene.render.use_persistent_data = True     # one BVH for every frame: only the camera moves
scene.cycles.use_auto_tile = True; scene.cycles.tile_size = TILE
scene.render.resolution_x, scene.render.resolution_y = RES
scene.render.resolution_percentage = PCT
scene.render.use_motion_blur = False        # each frame is shown at whatever speed the visitor scrolls
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_depth = '8'
scene.cycles.samples = SAMPLES
scene.cycles.seed = 0; scene.cycles.use_animated_seed = False   # same noise pattern every frame: less shimmer
scene.cycles.film_exposure = 1.0
scene.cycles.diffuse_bounces = 3
try: scene.cycles.denoiser = 'OPENIMAGEDENOISE'
except Exception: pass

todo = [f for f in parse(SPEC, len(frames)) if not os.path.exists(os.path.join(OUT, f'{f:04d}.png'))]
print('FRAMES', len(todo), flush=True)
for f in todo:
    t0 = time.time()
    scene.frame_set(f)
    path = os.path.join(OUT, f'{f:04d}.png')
    scene.render.filepath = path + '.part.png'
    bpy.ops.render.render(write_still=True)
    os.replace(path + '.part.png', path)     # a frame on disk is always a whole frame
    print(f'FRAME {f} {time.time() - t0:.1f}s', flush=True)
print('DONE', flush=True)
