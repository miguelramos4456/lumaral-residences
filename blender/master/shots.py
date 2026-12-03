"""
Lumaral master scene, stage: cameras. The test shots of the rendering overhaul (docs/rendering-overhaul.md,
milestone 1); the full choreography (seven chapters and the moves between them) replaces them in milestone 2.

Blender coordinates: x east, y north (the sea is south, towards -y), z up; the plateau is at z = 6.
"""
import bpy
from mathutils import Vector

PLATEAU = 6.0
SHOW_FLOOR = PLATEAU + 0.6 + 2 * 3.2  # the show apartment: building A, second floor

def camera(view, p, t, lens, shift=(0.0, 0.0)):
    old = next((o for o in bpy.data.objects if o.type == 'CAMERA' and o.get('view') == view), None)
    if old: bpy.data.objects.remove(old)
    col = bpy.data.collections.get('cameras')
    cd = bpy.data.cameras.new(view); cd.lens = lens; cd.sensor_width = 36.0; cd.sensor_fit = 'HORIZONTAL'
    cd.shift_x, cd.shift_y = shift; cd.clip_start = 0.1; cd.clip_end = 20000
    ob = bpy.data.objects.new(view, cd); col.objects.link(ob)
    p, t = Vector(p), Vector(t)
    ob.location = p; ob.rotation_euler = (t - p).to_track_quat('-Z', 'Y').to_euler()
    ob['view'] = view; ob['target'] = list(t); ob['aspect'] = 16 / 9
    return ob

TESTS = {
    # Arrival: a drone 150 m out over the water, south-south-east, on a long lens: the sea across the bottom of the
    # frame, the beach and dunes compressed to a band, the three blocks lit side-on by the low sun from the south-west
    'test-hero': ((96.0, -330.0, 30.0), (-4.0, -12.0, 12.0), 50.0),
    # Amenities: low over the deck's south-west corner, the pool running diagonally into the frame towards the cabana
    # and building C, loungers to the right, the sun behind the left shoulder
    'test-pool': ((-21.0, -27.6, PLATEAU + 1.45), (10.0, -16.5, PLATEAU + 0.9), 26.0),
    # The homes: building A's sea façade in three-quarter view from its garden: terraces, screens, lit rooms
    'test-facade': ((-30.0, -42.0, PLATEAU + 3.4), (-50.0, -4.0, PLATEAU + 8.0), 32.0),
    # The views: standing at the show apartment's open glazing, the terrace floor and its glass balustrade leading
    # out to the bay and the sun low in the south-west
    'test-terrace': ((-55.6, -5.75, SHOW_FLOOR + 1.6), (-70.0, -60.0, SHOW_FLOOR - 0.6), 18.0),
}

def apply(scene, log):
    for view, (p, t, lens) in TESTS.items():
        camera(view, p, t, lens)
    log['cameras'] = sorted(TESTS)
