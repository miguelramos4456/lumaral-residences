"""
Top-down orthographic plan of the site (Workbench, material colours), 10 px per metre, for designing against.

  blender -b blender/out/master.blend -P blender/master/plan_view.py -- OUT.png [x0 y0 x1 y1]

The image covers Blender x0..x1 (left to right) and y0..y1 (bottom to top); scripts/plan-grid.mjs overlays the grid.
"""
import bpy, sys
argv = sys.argv[sys.argv.index('--') + 1:]
out = argv[0]
x0, y0, x1, y1 = (float(v) for v in argv[1:5]) if len(argv) >= 5 else (-95.0, -72.0, 95.0, 72.0)
PX = 10
s = bpy.context.scene
s.render.engine = 'BLENDER_WORKBENCH'
sh = s.display.shading
sh.light = 'STUDIO'; sh.color_type = 'TEXTURE'; sh.show_shadows = False; sh.show_cavity = True
s.render.resolution_x, s.render.resolution_y = int((x1 - x0) * PX), int((y1 - y0) * PX)
s.render.resolution_percentage = 100
cd = bpy.data.cameras.new('plan'); cd.type = 'ORTHO'; cd.ortho_scale = max(x1 - x0, y1 - y0); cd.clip_end = 2000
cam = bpy.data.objects.new('plan', cd); s.collection.objects.link(cam)
cam.location = ((x0 + x1) / 2, (y0 + y1) / 2, 500); cam.rotation_euler = (0, 0, 0)
s.camera = cam
for c in ('vegetation',):  # hill plants clutter the plan
    col = bpy.data.collections.get(c)
    if col: col.hide_render = True
s.render.filepath = out
bpy.ops.render.render(write_still=True)
print('PLAN', out, s.render.resolution_x, s.render.resolution_y)
