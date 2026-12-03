# Lumaral Residences: 3D off-plan property website (concept build)

**Concept build by WorldOnOrbit. Fictional development, not a real property offer.**
Lumaral Residences and Ondaterra Living are invented names. All prices, unit counts, dates,
travel times and specifications are illustrative.

Live: https://miguelramos4456.github.io/lumaral-residences/

The development, its gardens, the coast and the bay are modelled in Blender. The site is that scene itself,
running in the browser with its Cycles light baked in, and the scroll flies the camera through it:

- **Scroll** flies the camera. It goes from chapter to chapter (arrival, the setting, the homes, the show
  apartment, five amenities, the penthouse terrace) and holds on each chapter while its text is read.
  Scrolling back flies it backwards. The pointer turns the camera a little.
- **The homes:** the 40 apartments are coloured outlines on the buildings, to hover and pick. Four
  viewpoints sit around the development, and a table lists the same homes for keyboard and screen-reader
  users.
- **The show apartment:** step inside, and move from room to room.
- **The gallery** shows Cycles stills of the same scene (`public/renders/`).

## The master scene in the browser (src/scene/)
`blender/export_scene.py` exports `blender/out/master.blend`, the scene the Cycles stills are rendered from.
Nothing is re-made for the web: the geometry, the materials' colours and textures and the light are the master
scene's, and Cycles computes the light. three.js only draws what Cycles baked.

- **Buildings, site, walls and small parts:** glass and water come off (they are drawn live). The faces that no
  camera of the tour can see are dropped, because the web model has many boxed-in and doubled faces. The rest is
  unwrapped into one atlas per group and baked in three maps: the diffuse colour, the diffuse light (direct and
  indirect, half size), and the rest of the light that leaves the surface (emission, plus gloss seen head-on).
  Radiance = colour x light + rest.
- **The PBR finishes are the original photos:** render, stone, paving, tiles, timber, concrete, asphalt, lawn,
  mulch and gravel are 2K CC0 photos (`blender/textures/pbr`) box-projected at their real size, about 1 mm a
  texel, which no atlas can hold. They ship as they are (`public/scene/textures/*.jpg`, byte for byte), and the
  browser projects them exactly as Cycles' BOX projection does: object space, the Mapping node, the blend
  between the three axes by the shading normal (checked against Cycles on 320 face directions), then the
  material's saturation. Their colour bake is made with the photo swapped for white, so it holds only what the
  material adds (tint, slow variation), and the browser multiplies the photo back in. Phones load 1K copies.
- **Terrain and sea:** Cycles renders the ground straight down in three nested windows: the whole terrain, the
  near hills and the site. Everything drawn in 3D is hidden from that camera but still casts its shadows and
  bounce light. The sea blends that colour from above with its reflection, by Fresnel: the reflected ray is
  marched through a height map of the terrain, so the hills and the headland show in the water, and where it
  misses, the sky. The sun's glint is masked by a render of the sun's direct light alone (`sunvis`), so it
  stops where the hills shade the water, and wherever a hill stands in the reflection.
- **Plants, trees, loungers, parasols, cars and furniture:** each kind is cleaned and decimated for the web.
  Foliage is thinned: the decimator cannot remove a leaf that is a piece of its own, so a share of the leaves is
  kept, each enlarged about its own centre. Cycles bakes every instance's light into its vertices, where it
  stands in the scene. The browser gets each kind's own light pattern (self-shadowing) per vertex, and 16 light
  probes per instance (a building's shadow over half a tree, the terrain's bounce). The olive trees (770) also get
  a finer mesh (16k triangles), drawn for the trees within about 40 m of the camera (25 m on phones); it takes its light pattern
  from the coarse mesh's nearest vertices. A leaf is a single sheet: Cycles shades the side the camera sees,
  so leaves are baked from both sides and the browser picks the side it is looking at (a crown against the
  sun is dark, as in the renders). Palms and cypresses (about 25 each) keep 20k and 10k triangles, and
  the furniture and other one-off props 20k. Their colour is the source model's own 2K base-colour image, byte
  for byte (from `blender/models/`, since lookdev scales the cars', boats', loungers' and parasols' to 1K in
  the master scene), wherever the material shows it unchanged; the tinted shrubs and pines are baked at 2K. Phones load 1K copies.
- **Colour:** `agx-lut.png` is Blender's view transform (AgX with its look) sampled on a 65^3 grid by Blender's
  own colour management. Every pixel is looked up in it, so light becomes colour exactly as in the renders.
- **The sky** is a Cycles panorama, mapped by Cycles' own equirectangular convention (measured with markers:
  Blender +Y at u 0.5, u grows to the right).
- **The camera** follows `blender/master/tour.py`: one continuous path through the ten chapters. Each chapter is
  a hold of 10 frames on that chapter's still camera (`src/data/stills.json`). Between holds the camera flies a
  cubic Hermite path through via points.
- **GSAP ScrollTrigger** scrubs a playhead over the whole page (`scrub: 0.85`, so a flick of the wheel glides).
  A chapter's hold takes the reading part of its section. A flight takes scroll in proportion to its length
  and straddles the boundary between two sections, so the next chapter's text appears while the camera arrives.
  Chapter links land on the hold, not on the section's top.
- **Overlays:** pins, landmark labels and the apartment outlines are projected with the live camera. They show
  while the camera is at a chapter's view.
- **Stills:** the viewpoints, the show apartment's rooms and the pins for other places open full Cycles stills
  over the scene (`public/renders/`).
- **Loading:** the buildings, ground, sea and sky come first and the scene appears. The plants stream in after.
  Phones and small devices load the 2K textures and draw the finer olive mesh only within 25 m. Plants are drawn in 140 m patches
  (48 m for the olives) so the camera culls what it does not see, and small plants stop being drawn past 320 m.
- Visitors who ask for reduced motion, and `?stills=1`, get the chapter stills with cross-fades instead
  (`src/stills/world.ts`). If WebGL 2 or the scene is missing, the page falls back to the same stills.
  `?live=1` still loads the retired real-time re-creation (`src/live/`).

## The retired live scene (src/live/, ?live=1)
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
blender -b -P blender/master/build.py                                   # the master scene -> blender/out/master.blend
python blender/master/tour.py                                           # the flight's camera path -> blender/data/tour.json
blender -b -P blender/render_tour.py -- --check                         # ray-cast clearance of the path (no render)
blender -b blender/out/master.blend -P blender/export_scene.py          # bake + export the master scene -> blender/scene-web/
blender -b blender/out/master.blend -P blender/export_scene.py -- plants   # one step (lut static terrain sunvis plants sky)
blender -b blender/out/master.blend -P blender/export_scene.py -- textures # only the plants' colour images (minutes)
node scripts/publish-scene.mjs                                          # meshopt, WebP, photos as they are, 2K tier -> public/scene/
node scripts/publish-scene.mjs --plants                                 # only the plants, into the published scene
node scripts/scene-test.mjs <dev url> <outDir> --raw                    # every chapter in Chrome: screenshots, draw calls, fps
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
