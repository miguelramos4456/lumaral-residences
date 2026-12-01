"""Post-process blender/build_scene.py outputs for the web (run from the repo root):
   python blender/process_outputs.py
- compresses blender/out/development.glb -> public/scene/development.glb with meshopt
  (prune OFF: the lightmap UVs are not referenced by any glTF texture and would otherwise be stripped;
   palette OFF: it merges the per-object materials that own each lightmap)
- converts the Cycles lightmaps (PNG, rgb = sqrt(irradiance / 2)) to WebP at 1K and 512 px
"""
import subprocess, sys, os
from PIL import Image
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src, dst = os.path.join(root, 'blender', 'out'), os.path.join(root, 'public', 'scene')
os.makedirs(dst, exist_ok=True)
npx = 'npx.cmd' if sys.platform == 'win32' else 'npx'
subprocess.run([npx, '-y', '@gltf-transform/cli@4', 'optimize', os.path.join(src, 'development.glb'), os.path.join(dst, 'development.glb'),
                '--compress', 'meshopt', '--texture-compress', 'false', '--simplify', 'false', '--instance', 'false',
                '--join', 'false', '--flatten', 'false', '--palette', 'false', '--prune', 'false'], check=True)
for o in ['bld_A', 'bld_B', 'bld_C', 'site']:
    for k in ['sunset', 'day']:
        im = Image.open(os.path.join(src, f'lm_{o}_{k}.png')).convert('RGB')
        im.save(os.path.join(dst, f'lm_{o}_{k}_1k.webp'), 'WEBP', quality=84, method=6)
        im.resize((512, 512), Image.LANCZOS).save(os.path.join(dst, f'lm_{o}_{k}_512.webp'), 'WEBP', quality=84, method=6)
print('processed')
