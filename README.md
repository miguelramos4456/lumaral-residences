# Lumaral Residences: 3D off-plan property website (concept build)

**Concept build by WorldOnOrbit. Fictional development, not a real property offer.**
Lumaral Residences and Ondaterra Living are invented names. All prices, unit counts, dates,
travel times and specifications are illustrative.

Live: https://miguelramos4456.github.io/lumaral-residences/

The development, its gardens, the coast and the bay are modelled in Blender. The site shows that same
world live in three.js, as a scene you move through:

- **Scroll** flies the camera from chapter to chapter.
- **In every chapter you can look around:** drag to turn, pinch or ctrl + wheel to come closer, or use
  the arrow keys. The view eases back when the next chapter starts.
- **The homes:** the 40 apartments are coloured volumes on the buildings, to hover and pick. Four
  viewpoints sit around the development, and a table lists the same homes for keyboard and screen-reader
  users.
- **The show apartment:** the camera walks into the apartment, and you move from room to room.
- **The gallery** shows Cycles renders of the same world (`public/renders/`).

## Photoreal at rest
When the camera comes to rest on a chapter, a viewpoint or a room, the live picture cross-fades into the Cycles render
of exactly that camera (`public/renders/<view>.webp`). The live canvas then draws only the interactive layer (the
apartment volumes) over it, and any movement brings the live scene back. For pixel alignment the live camera uses
the stills' own cameras (`src/data/stills.json`, from `blender/export_cams.py`). Those cameras cover the position,
target, field of view and lens shift (the panel offset), and the 16:9 picture is cover-fitted as the still is. The
camera never drifts or sways at rest. This applies to landscape desktop windows only; phones stay live.
By default only the stills rendered after the last world build are used (`src/data/renders.json`, written by
`scripts/publish-renders.mjs` from the file dates); views with an older still stay live until re-rendered.
`?photo=0` forces the live scene everywhere, and `?photo=1` uses every still, even out-of-date ones.

## The live scene (src/live/)
- **Geometry:** buildings, site, planting beds, road, walls and terrain are the Blender meshes.
- **Materials** are rebuilt from the table in `blender/build_world.py` (`src/live/materials.ts`): the
  same colours, textures, tiling and bump. The terrain shader mirrors the Blender terrain material.
- **Lighting:** the Blender sun (same direction, colour and strength), with a soft shadow map that follows
  what the camera looks at. The Cycles sky is the background and the image-based light, plus a warm bounce
  from the sunlit ground. Aerial haze fades distant hills and sea towards the sky's horizon colour.
- **After the render** (`src/live/post.ts`): ambient occlusion (GTAO; phones skip it, and slow devices drop
  it first), then AgX tone mapping and the renders' "Punchy" grade.
- **Grass:** near the camera, real blades are scattered over the lawn faces of the site mesh, in 10 m
  cells. Further away the lawn material carries the grass, with drier and lusher patches.
- **Terrain:** an aerial photograph of the Blender ground. Cycles renders it straight down (a near and a far
  window, `export_web.py`), with the far hills' trees, scrub and rocks in the picture. Buildings, the near
  plants and the sea are hidden from that camera but still cast their shadows into it. The browser shows the
  picture as the terrain's light, so the hills look as they do in the stills for the cost of two textures.
- **Sea:** coloured by depth, as in Blender: turquoise over the sand, teal, then the open sea's blue, with a
  line of surf at the beach.
- **Plants and props:** only those near the residences are live instances (pines, olives, shrubs, palms,
  cypresses, rocks, loungers, cars, boats), drawn from one mesh per kind at three levels of detail. Each
  frame the camera moves, every instance is tested against the view. Off-screen instances are not drawn,
  nearby ones get the detailed mesh, and distant ones lighter meshes. Each instance also carries how much
  evening sun reaches it (ray cast in Blender).
- **Loading:** the scene appears once the lightest level of every outdoor model is in. The finer levels
  follow two at a time, and the show apartment's furniture loads on idle or when the visitor steps inside.
  `node scripts/loadcost.mjs` measures the download and the frame rate against the running dev server.

## Develop
```
npm install
npm run dev      # http://localhost:5173/lumaral-residences/
npm run build    # static output in dist/
```
`scripts/page.mjs` takes page screenshots at a given size through the chapters.

## Pipeline (Blender 5.2)
```
blender -b --factory-startup -P blender/build_scene.py -- blender/out   # buildings + site -> blender/out/development.glb
node scripts/render-models.mjs                                          # Meshy models at render quality -> blender/models/
blender -b --factory-startup -P blender/build_world.py                  # the whole world -> blender/out/lumaral.blend
blender -b blender/out/lumaral.blend -P blender/scenery.py -- --save    # the hills' plants, ground colours, sea shallows
blender -b blender/out/lumaral.blend -P blender/audit_placement.py -- --map   # placement check -> blender/diag/
blender -b blender/out/lumaral.blend -P blender/export_web.py           # live scene export -> blender/web/
node scripts/publish-world.mjs                                          # meshopt, LODs, WebP -> public/world/
blender -b blender/out/lumaral.blend -P blender/export_cams.py          # the stills' cameras -> src/data/stills.json
blender -b -P blender/render_views.py -- <view> --samples 64           # one Cycles still (3-14 min, integrated GPU)
node scripts/publish-renders.mjs <view>                                 # -> public/renders/, marks it current
```
`scenery.py` follows aerial views of the Costa del Sol hills rather than a uniform scatter. Pine stands fill
the gullies and north-facing slopes and thin out on the dry south faces. Wild olives grow lower down,
garrigue in patches, and limestone outcrops on steep crests. The ground is painted from the same terrain
fields: slope, aspect, hollows and crests. Plants beyond the live radius are marked `far`. The web export
leaves them out of the live instances, and the terrain's aerial picture carries them instead. After a
rebuild, `node scripts/publish-renders.mjs --status` marks every older still as out of date. Render the 18
stills (the views in `src/data/stills.json`) one Blender process per view and publish each as it finishes:
all 18 take about 1 h 45 min, and a crash or reboot then costs only the still in progress.
`build_world.py` ends with a placement pass checked against the real site surface:
- Trees stand in soil: on a lawn, or in a planting bed with a stone curb where they line a path. None
  stand in walkways, thresholds or buildings.
- Loungers stand side by side on the deck or the sand, facing the sea, with a parasol between each pair.
- Cars stand on asphalt and follow the road surface. Boats float with a draft.

`audit_placement.py` re-checks the saved world with the same rules and should report 0 issues.

`export_web.py --bake` bakes Cycles colour and lighting atlases instead of lighting live. On this
machine's integrated GPU, baking the full scene runs about 90 times slower than rendering, so it needs a
discrete GPU.

The gallery stills come from `blender/render_views.py` followed by `node scripts/publish-renders.mjs`
(about an hour on an integrated AMD GPU).

Data:
- `blender/data/world.json` holds the placement, cameras, units, pins and rooms.
- `blender/data/parts.glb` holds the frozen geometry.
- `src/data/units.ts` holds the homes.
