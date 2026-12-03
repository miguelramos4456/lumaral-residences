"""
Lumaral master scene, stage: the tour camera. One continuous flight through the site's ten chapters, rendered frame
by frame in Cycles (blender/render_tour.py) and scrubbed by the page's scroll (src/tour/world.ts).

  blender -b -P blender/master/build.py -- --stages tour           (adds it to master.blend)
  python blender/master/tour.py                                     (path only: writes blender/data/tour.json)

Each chapter is a HOLD: a few frames of slow drift centred on the chapter's still camera (src/data/stills.json),
so the scene keeps moving while the visitor reads, and the chapter's pins, outlines and stills still line up.
Between two holds is a TRANSIT, a cubic Hermite flight through optional via points: the camera leaves a hold at the
hold's drift speed, accelerates, and settles into the next hold at its drift speed, so scrubbing never jerks.
Position and heading are separate splines (heading as yaw / pitch, so a turn never flips through the camera).

Coordinates here are the site's three.js metres (x east, y up, the sea towards +z), as in stills.json and
world.json; Blender is (x, -z, y).
"""
import json, math, os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
HOLD = 10          # frames per chapter hold
FOV = 40.0         # vertical field of view at 16:9, every frame (the stills' lens)
ASPECT = 16 / 9

# The chapter cameras: exactly the stills' cameras (position, target, lens shift as a fraction of the width).
CHAPTERS = [
    ('hero',     (104.0, 26.0, 132.0),        (-18.0, 14.0, -6.0),       0.0),
    ('location', (-150.0, 78.0, 300.0),       (20.0, 24.0, -160.0),      0.14),
    ('homes',    (26.283, 83.699, 121.657),   (0.0, 13.0, -8.0),         -0.17),
    ('inside',   (-56.491, 18.1, 29.48),      (-54.315, 14.2, 5.787),    0.15),
    ('pool',     (-36.0, 20.0, 60.0),         (2.0, 6.0, 17.0),          0.14),
    ('gardens',  (-30.0, 14.0, 72.0),         (-62.0, 3.0, 38.0),        -0.14),
    ('gym',      (57.0, 12.0, 45.5),          (36.0, 2.0, 32.5),         0.14),
    ('parking',  (-112.0, 48.0, -22.0),       (12.0, 2.0, -50.0),        -0.14),
    ('garage',   (-68.0, 12.0, -50.0),        (-34.0, 2.5, -44.0),       0.14),
    ('register', (0.0, 17.9, -6.0),           (-62.0, 8.9, 94.0),        0.0),
]
# How each hold drifts: metres in world axes over the whole hold (default: 3 % of the distance to the target, along
# the line from the previous chapter to the next, so the drift flows into the flights on either side).
DRIFT = {
    # the penthouse terrace: the glazing is right behind the camera and the balustrade in front: slide along it
    'register': (0.7, 0.0, 0.0),
    # the show apartment's façade: come a little closer
    'inside': (0.25, -0.1, -0.8),
}
# Transits: frames between the two holds and the via points (position, look-at) the flight passes through.
TRANSITS = [
    # hero -> location: rise and pull back over the beach and out over the bay
    (44, []),
    # location -> homes: glide in across the bay, the three buildings turning to face the camera
    (40, []),
    # homes -> inside: swoop down over the gardens and level out in front of building A
    (44, [((-44.0, 27.0, 54.0), (-54.0, 14.0, 6.0))]),
    # inside -> pool: pull back and turn to the pool deck
    (24, []),
    # pool -> gardens: drop towards the lawn and turn west to the olive grove
    (26, []),
    # gardens -> gym: slide east along the gardens, above the palm avenue, and swing round to the pavilion's open
    # side (a straight line skimmed its flat roof)
    (40, [((12.0, 21.0, 66.0), (8.0, 8.0, 10.0)), ((64.0, 15.5, 64.0), (40.0, 4.0, 36.0))]),
    # gym -> parking: rise over the buildings, turning north and round to the car park behind them
    (50, [((-12.0, 44.0, 14.0), (-30.0, 10.0, -70.0))]),
    # parking -> garage: dive to the garage ramp
    (28, []),
    # garage -> register: up over building A, out in front of building B, and back onto its penthouse terrace
    (48, [((-40.0, 34.0, -6.0), (-20.0, 4.0, 70.0)), ((-4.0, 21.5, 30.0), (-46.0, 8.0, 120.0))]),
]

# ------------------------------------------------------------------------------------------------- vector math --
add = lambda a, b: [a[i] + b[i] for i in range(len(a))]
sub = lambda a, b: [a[i] - b[i] for i in range(len(a))]
mul = lambda a, s: [x * s for x in a]
length = lambda a: math.sqrt(sum(x * x for x in a))
norm = lambda a: mul(a, 1 / (length(a) or 1))

def heading(p, t):
    d = sub(t, p)
    return [math.atan2(d[0], -d[2]), math.atan2(d[1], math.hypot(d[0], d[2]))]

def forward(yaw, pitch):
    return [math.cos(pitch) * math.sin(yaw), math.sin(pitch), -math.cos(pitch) * math.cos(yaw)]

def unwrap(a, ref):
    while a - ref > math.pi: a -= 2 * math.pi
    while a - ref < -math.pi: a += 2 * math.pi
    return a

def hermite(keys, f):
    """keys: [(time, value, tangent per frame)], sorted; value at time f."""
    for k in range(len(keys) - 1):
        t0, v0, m0 = keys[k]; t1, v1, m1 = keys[k + 1]
        if t0 <= f <= t1:
            dt = t1 - t0; s = (f - t0) / dt
            h00 = 2 * s ** 3 - 3 * s ** 2 + 1; h10 = s ** 3 - 2 * s ** 2 + s
            h01 = -2 * s ** 3 + 3 * s ** 2; h11 = s ** 3 - s ** 2
            return [h00 * v0[i] + h10 * dt * m0[i] + h01 * v1[i] + h11 * dt * m1[i] for i in range(len(v0))]
    return list(keys[-1][1] if f > keys[-1][0] else keys[0][1])

def fill_tangents(keys, boost=1.0):
    """Catmull-Rom (non-uniform) tangents for keys whose tangent is None. A via sits between two legs that each
    start or end slow, so its plain Catmull-Rom speed is below the legs' peaks: `boost` lifts it, so the flight
    does not hesitate at a via."""
    out = []
    for k, (t, v, m) in enumerate(keys):
        if m is None:
            a = keys[max(k - 1, 0)]; b = keys[min(k + 1, len(keys) - 1)]
            m = mul(sub(b[1], a[1]), boost / ((b[0] - a[0]) or 1))
        out.append((t, v, m))
    return out

# ---------------------------------------------------------------------------------------------------- the path --
def build():
    n = len(CHAPTERS)
    assert len(TRANSITS) == n - 1
    # frame layout
    holds, f = [], 0
    for i in range(n):
        holds.append((f, f + HOLD - 1))
        f += HOLD - 1
        if i < n - 1: f += TRANSITS[i][0] + 1
    total = holds[-1][1] + 1

    # hold drift vectors and the hold keys
    centres = [c[1] for c in CHAPTERS]
    pos_keys, ang_keys = [], []
    hold_info = []
    for i, (name, p, t, off) in enumerate(CHAPTERS):
        if name in DRIFT:
            D = list(DRIFT[name])
        else:
            a = centres[max(i - 1, 0)]; b = centres[min(i + 1, n - 1)]
            dist = length(sub(t, p))
            D = mul(norm(sub(b, a)), min(6.0, max(0.4, 0.03 * dist)))
        p0 = sub(p, mul(D, 0.5)); p1 = add(p, mul(D, 0.5))
        f0, f1 = holds[i]
        v = mul(D, 1 / (f1 - f0))
        a0 = heading(p0, t); a1 = heading(p1, t)
        hold_info.append((p0, p1, t, a0, a1))
        pos_keys += [(f0, p0, v), (f1, p1, v)]
        # vias of the transit that follows
        if i < n - 1:
            frames, vias = TRANSITS[i]
            nxt = CHAPTERS[i + 1]
            D2 = list(DRIFT[nxt[0]]) if nxt[0] in DRIFT else None
            # time each via by chord length, the first and last legs longer (they accelerate / settle)
            nxt_p = nxt[1]
            pts = [p1] + [vp for vp, _ in vias] + [nxt_p]
            legs = [length(sub(pts[k + 1], pts[k])) for k in range(len(pts) - 1)]
            w = [l * (1.0 + 0.6 * (k == 0) + 0.9 * (k == len(legs) - 1)) for k, l in enumerate(legs)]
            span = holds[i + 1][0] - f1
            acc = f1
            for k, (vp, vt) in enumerate(vias):
                acc += span * w[k] / sum(w)
                pos_keys.append((acc, list(vp), None))
                ang_keys.append((acc, heading(vp, vt), None, i))
    pos_keys = fill_tangents(pos_keys, 1.3)

    # heading keys: holds (tangent = the hold's turn rate) and vias, unwrapped along the way
    keys = []
    for i in range(n):
        p0, p1, t, a0, a1 = hold_info[i]
        f0, f1 = holds[i]
        keys.append([f0, a0, 'h', i]); keys.append([f1, a1, 'h', i])
    for (tm, a, _, i) in ang_keys:
        keys.append([tm, a, 'v', i])
    keys.sort(key=lambda k: k[0])
    for k in range(1, len(keys)):
        keys[k][1] = [unwrap(keys[k][1][0], keys[k - 1][1][0]), keys[k][1][1]]
    akeys = []
    for k, (tm, a, kind, i) in enumerate(keys):
        if kind == 'h':
            f0, f1 = holds[i]
            pair = [kk for kk in keys if kk[2] == 'h' and kk[3] == i]
            m = mul(sub(pair[1][1], pair[0][1]), 1 / (f1 - f0))
        else:
            m = None
        akeys.append((tm, a, m))
    akeys = fill_tangents(akeys, 1.15)

    frames = []
    for f in range(total):
        p = hermite(pos_keys, f)
        yaw, pitch = hermite(akeys, f)
        # lens shift: constant in a hold, eased across a transit
        off = None
        for i in range(n):
            f0, f1 = holds[i]
            if f0 <= f <= f1: off = CHAPTERS[i][3]; break
            if i < n - 1 and f1 < f < holds[i + 1][0]:
                s = (f - f1) / (holds[i + 1][0] - f1); s = s * s * (3 - 2 * s)
                off = CHAPTERS[i][3] + (CHAPTERS[i + 1][3] - CHAPTERS[i][3]) * s; break
        frames.append({'p': p, 'yaw': yaw, 'pitch': pitch, 'off': off})
    chapters = [{'name': CHAPTERS[i][0], 'hold': list(holds[i])} for i in range(n)]
    return frames, chapters

def to_json(frames, chapters):
    rows = []
    for fr in frames:
        t = add(fr['p'], mul(forward(fr['yaw'], fr['pitch']), 50.0))
        rows.append([round(x, 3) for x in fr['p']] + [round(x, 3) for x in t] + [round(-0.0 + fr['off'], 4)])
    return {'note': 'Generated by blender/master/tour.py: the tour camera per frame, three.js metres. Each row: '
                    'px, py, pz, tx, ty, tz, lens shift (fraction of the width, + moves the subject right). '
                    'Vertical fov ' + str(FOV) + ' deg at 16:9.',
            'fov': FOV, 'aspect': round(ASPECT, 5), 'count': len(frames), 'chapters': chapters, 'frames': rows}

def write_json(path=None):
    frames, chapters = build()
    data = to_json(frames, chapters)
    path = path or os.path.join(ROOT, 'blender', 'data', 'tour.json')
    with open(path, 'w') as fh:
        json.dump(data, fh, separators=(',', ':'))
    return data, path

# ------------------------------------------------------------------------------------------------ Blender stage --
def apply(scene, log):
    import bpy
    from mathutils import Vector
    frames, chapters = build()
    old = bpy.data.objects.get('tour')
    if old: bpy.data.objects.remove(old)
    col = bpy.data.collections.get('cameras') or scene.collection
    cd = bpy.data.cameras.new('tour'); cd.sensor_width = 36.0; cd.sensor_fit = 'HORIZONTAL'
    cd.lens = 18.0 / (math.tan(math.radians(FOV) / 2) * ASPECT)
    cd.clip_start = 0.1; cd.clip_end = 20000
    ob = bpy.data.objects.new('tour', cd); col.objects.link(ob)
    ob['view'] = 'tour'; ob['aspect'] = ASPECT
    to_b = lambda v: Vector((v[0], -v[2], v[1]))
    prev = None
    for f, fr in enumerate(frames):
        p = to_b(fr['p']); d = to_b(forward(fr['yaw'], fr['pitch']))
        ob.location = p
        e = d.to_track_quat('-Z', 'Y').to_euler('XYZ', prev) if prev else d.to_track_quat('-Z', 'Y').to_euler('XYZ')
        ob.rotation_euler = e; prev = e
        cd.shift_x = -fr['off']
        ob.keyframe_insert('location', frame=f); ob.keyframe_insert('rotation_euler', frame=f)
        cd.keyframe_insert('shift_x', frame=f)
    for fc in list(ob.animation_data.action.fcurves if hasattr(ob.animation_data.action, 'fcurves') else []):
        for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'
    scene.frame_start, scene.frame_end = 0, len(frames) - 1
    scene.render.fps = 24
    log['tour'] = f'{len(frames)} frames, chapters ' + ', '.join(f"{c['name']} {c['hold'][0]}-{c['hold'][1]}" for c in chapters)
    return ob, frames, chapters

if __name__ == '__main__':
    data, path = write_json()
    print('tour', data['count'], 'frames ->', path)
    for c in data['chapters']: print(' ', c['name'], c['hold'])
