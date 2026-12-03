"""
Lumaral master scene: build blender/out/master.blend from the world (blender/out/lumaral.blend), stage by stage.

  blender -b -P blender/master/build.py -- [--base FILE] [--out FILE] [--stages lookdev,siteplan,shots]

Stages (each a module with apply(scene, log)), in order:
  lookdev   PBR finishes, the pool basin and water, lit interiors, model budgets, colour   (lookdev.py)
  siteplan  the designed site: one surface per patch of ground, the planting plan         (siteplan.py)
  shots     the cameras                                                                    (shots.py)
Always rebuilt from the base world, so a stage can be changed and the chain re-run (about two minutes).
"""
import bpy, importlib, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def opt(name, default):
    return argv[argv.index(name) + 1] if name in argv else default
BASE = os.path.abspath(opt('--base', os.path.join(ROOT, 'blender', 'out', 'lumaral.blend')))
OUT = os.path.abspath(opt('--out', os.path.join(ROOT, 'blender', 'out', 'master.blend')))
STAGES = opt('--stages', 'lookdev,siteplan,shots').split(',')

bpy.ops.wm.open_mainfile(filepath=BASE)
scene = bpy.context.scene
log = {}
for name in STAGES:
    t0 = time.time()
    mod = importlib.import_module(name)
    mod.apply(scene, log)
    print(f'STAGE {name} {time.time() - t0:.0f}s', flush=True)
bpy.ops.wm.save_as_mainfile(filepath=OUT, compress=False)
print('MASTER', json.dumps(log), '->', OUT, flush=True)
