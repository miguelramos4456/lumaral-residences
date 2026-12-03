# Lumaral Residences: rendering overhaul, audit and plan

Status (2 December 2026): audit done, architecture chosen, milestone 1 in progress. The master scene
pipeline exists and the four test shots render from it; the architecture detailing and the shoreline
are still to do before milestone 1 is complete (see section 8). Numbers marked *measured* come from runs
logged in section 7; everything else is an estimate and says so.

## 1. Decision

**Render the architecture offline in Cycles and deliver it as scroll-scrubbed image sequences on a
canvas, with all text, navigation and forms as HTML above it. Retire the live three.js world.**

- One Blender master scene, rebuilt for the shots the story needs (not a 3.6 km landscape).
- One directed camera path through seven chapters, rendered frame by frame in Cycles.
- Frames encoded as WebP in two size tiers and played on a `<canvas>` in step with the scroll, with a
  bounded decode window and coarse-to-fine loading, so there is never a blank frame.
- The unit picker and hotspots become SVG overlays projected from the same Blender cameras onto the
  frames (no WebGL). No WebGL context is created on the page.

The visitor sees the same renderer at rest and in motion, so there is no quality switch to notice.

## 2. Audit

### 2.1 Why the scroll version looks worse than the stills

The site today runs two different renderers and cross-fades between them.

| | Moving (three.js, `src/live`) | At rest (Cycles still) |
|---|---|---|
| Light | sun shadow map + screen-space AO, no bounce light | path-traced global illumination |
| Glass | alpha blending, no refraction or interior light through it | real transmission; interiors visible |
| Plants | LOD meshes cut to a triangle budget, textures 1024 / 512 / 256 px; far plants omitted and painted into the terrain picture | full meshes everywhere |
| Materials | 1k diffuse textures | same 1k textures, but lit properly |
| Terrain | a top-down Cycles render used as a light map | geometry, lit live |

Every time the camera stops, the picture changes renderer. That is the "quality switch" in the brief,
and it cannot be tuned away: a browser cannot path-trace this scene at 60 fps on an ordinary laptop.

The live world also costs the visitor a lot for a camera that follows a fixed path: 39 MB of world
data (`public/world`), a 695 KB three.js bundle, a 1.8 km terrain and thousands of plant instances,
all rendered every frame.

### 2.2 Why the stills themselves are not yet architectural-visualisation quality

The Cycles stills are the better half, but they are a good preview, not studio work. The causes are
in the master scene, so offline rendering alone will not fix them:

- **Geometry comes from a stylised web scene.** `build_scene.py` builds the buildings from boxes that
  mirror the old three.js scene; `build_world.py` then imports it, moves the gym pavilion's vertices,
  and runs a "realism pass" to pull plants out of the paving. Side windows are dark boxes stuck onto the
  wall surface, not openings with reveals. Furniture in all units except the show apartment is boxes.
- **The pool is a flat plane on the deck slab:** no basin, no depth, no tile, no coping.
- **Materials are a flat colour multiplied by a 1k photo**, with bump taken from the same image. No
  roughness or normal maps, nothing above 1k for close shots, no wear or variation.
- **Landscaping is inherited placement, corrected after the fact**, rather than designed beds: lawns
  are flat textured planes, there is no edging, mulch or gravel, and shrubs are scattered.
- **Composition:** in the hero still about 60 % of the frame is empty hillside and brown ground, and
  the sea is not in the shot. The development reads as a white slab in a desert.
- **Exposure:** seen from outside, interiors are near black, so the glazing reads as dark bands.

### 2.3 Geometry and placement

`audit_placement.py` (existing) checks only props: what surface each tree, lounger or car stands on,
whether it floats, and prop-on-prop overlaps. It reports 0 issues, but it does not look at the problems
in the brief. `audit_geometry.py` (new) adds:

- coplanar same-facing faces that overlap (z-fighting, and speckle in Cycles), including duplicates;
- surfaces stacked 1 to 25 mm over a different finish (paving on paving, lawn over a path);
- plants crowding inside other plants, trunks inside bushes;
- plant crowns pushed into buildings, walls or the pool;
- plants rooted on paving, decking, asphalt or roofs;
- floating or sunken objects of any kind.

Results on the current world (within the site plus 40 m):

| Check | Count | What it is |
|---|---|---|
| coplanar | 1,163 face pairs | mostly window frames lying in the plane of their glass (408 + 96 + 78), doubled façade wall faces (about 76 m²), screens flush with slab faces |
| crowding | 181 | 154 shrub pairs packed inside each other; 27 cypress trunks growing inside bushes |
| wall | 15 | shrub crowns pushed into the stone boundary wall (y about -61) |
| hard | 5 | plants on glass or floors inside units (no soil) |
| float | 8 | small fittings and model parts hovering |

The site plan itself is the bigger landscaping problem: most of the plateau is plain paving with
rectangular lawn islands inside a white perimeter wall, so from the air it reads as a slab, and the
planting is inherited from the stylised scene and corrected after the fact rather than designed.

### 2.4 Where the render cost goes

*Measured* in `lumaral.blend`: about 62,000 instances adding up to 1.15 billion rendered triangles, from
18.4 million triangles of unique mesh data. Every Meshy model (each plant, each piece of furniture, each
car) is about 600,000 triangles, also where it covers a few pixels. 90 images total 329 megapixels,
mostly 2k maps on those same models. That, not the architecture, is what fills the RAM and makes the
first frame of every render take 18 minutes. The rebuilt scene budgets triangles and texture size by
how close each asset gets to a camera.

### 2.5 Machine and dependencies

| | |
|---|---|
| Blender | 5.2.1 LTS, installed |
| GPU | AMD Radeon (HIP), Cycles works |
| RAM | 16 GB; about 1 GB free while the 827 MB world is open (*measured*) |
| World load + BVH | several minutes per Blender process at this RAM level (*measured*) |
| Source assets | buildings and site are generated by script; furniture, palms, olives, cypresses, cars and the yacht are Meshy models (`models-src`, 2.7 GB; render copies in `blender/models`); textures are 1k CC0 |

Missing for studio quality, and how each is covered:

- **PBR texture sets at 2k** (render plaster, travertine, limestone, teak, pool mosaic, gravel, mulch,
  brushed aluminium): CC0 from Poly Haven / ambientCG, downloaded by script, credited in
  `blender/textures/CREDITS.md`.
- **Mediterranean planting models** (lavender, rosemary, agapanthus, ornamental grasses): the current
  shrubs are procedural. Usable for the first tests; a better plant library may be needed for close
  eye-level shots. This is the one asset gap that may need a purchase or more model generation.
- **Render time:** see section 4. The iGPU is slow but sufficient overnight; a rented GPU would cut a
  full pass from about a day to about an hour.

## 3. Delivery options compared

| | Live WebGL (today) | Scroll-controlled video | Image sequence on canvas | Chosen: sequences + full-res holds |
|---|---|---|---|---|
| Quality in motion | rasteriser | Cycles | Cycles | Cycles |
| Quality at rest | cross-fade to Cycles | Cycles, compressed | Cycles | Cycles at 2x size |
| Backwards and fast scrubbing | free | seeks to keyframes: janky unless every frame is a keyframe, then 3-5x bigger; Safari on iOS is weakest | exact, any direction | exact |
| Jump to a chapter | instant | seek | show the chapter's hold still at once, load around it | same |
| Payload | 39 MB world + 0.7 MB JS | about 25 MB (normal keyframes), about 80 MB (all keyframes) | about 60 MB desktop / 25 MB mobile, loaded by segment | same plus about 3 MB of holds |
| Device cost | GPU every frame | video decode | one `drawImage` per change; decode off the main thread | same |
| Interaction | 3D picking | none | SVG overlays from the Blender cameras | same |

Video is smaller only if keyframes are sparse, which is exactly what breaks reverse scrubbing. An image
sequence gives frame-exact control in both directions, priority loading per segment, and works the
same in Safari. Chapter holds are rendered again at 2x size from the identical camera, so the picture
gets sharper at rest without changing.

## 4. Pipeline and budget

```
build master scene  ->  audit_geometry (0 issues)  ->  camera path (shots + transitions)
   ->  animatic (Workbench, minutes)  ->  Cycles frames  ->  WebP tiers  ->  canvas player
```

**Render cost (*measured*, current world, AMD iGPU):** a warm frame takes 55-63 s at 1280 x 720 and
98 s at 1920 x 1080. Samples hardly matter (32 and 64 took the same time: adaptive sampling stops early
where the image is clean), so frames can use 64 samples for cleaner motion at no cost. The cost is about
25 s of fixed per-frame overhead plus a part that scales with pixels: about 75 s at 1600 x 900. The first
frame of each process adds the world load and BVH build (minutes, at this RAM level).

**Sequence (estimate):** seven chapters, each a slow hold of about 24 frames and a move of about 72
frames to the next: about 600 frames. At 1600 x 900 that is about 12-13 h, more for interiors. That is
one night per full pass on this machine, which is why the choreography is checked first as a fast
animatic. A lighter master scene (section 5, item 2) lowers both the per-frame cost and the load time.

**Payload (estimate):** desktop tier 1600 px WebP about 100 KB a frame, mobile tier 960 px about 40 KB.

**Player budgets:**
- LCP: the Arrival still as a real `<img fetchpriority="high">`, about 150-250 KB, so LCP is an image
  and not a canvas. Target 2.5 s or less.
- Decoded window: about 16 frames around the playhead (about 90 MB desktop, about 30 MB mobile), as
  `ImageBitmap`s, decoded with `createImageBitmap` off the main thread, LRU-evicted.
- Loading: the current segment first, every 8th frame, then every 4th, then all, then the next segment
  in scroll direction. If a frame is not decoded yet, the nearest decoded one is drawn.
- Reduced motion: chapter stills with cross-fades, no scrubbing.
- INP 200 ms or less, CLS 0.1 or less, no WebGL context.

## 5. Master scene rebuild

Detail goes where the cameras look. Order of payoff:

1. **Shots first.** Design the seven shots and the path between them, then model to them.
2. **Environment by distance.** Near (under about 400 m): real terrain, planting and shadows. Far: the
   hills rendered once into a backdrop seen only by camera rays (lighting still from the sky model),
   taking the far vegetation out of every frame's BVH and out of RAM.
3. **Architecture.** Same massing, units and storeys (so `units.ts` stays valid), rebuilt with real
   openings and reveals, slab edges with drip and shadow lines, window and door profiles, glazing with
   frames, balustrade fixings, soffits, parapet copings, an entrance with depth. Units seen up close are
   furnished with the real furniture models, a few layouts, instanced.
4. **Materials.** 2k PBR sets with roughness and normal maps, world-scaled, with subtle variation and
   dirt; glass with real reflection; a pool with a tiled basin, coping and water with depth.
5. **Landscaping as design.** A planting plan: beds with stone or steel edging, gravel and mulch,
   specimen olives, grouped palms, drifts of lavender and rosemary, lawns only inside defined edges,
   deliberate spacing, varied size and rotation.
6. **Light.** Golden-hour sun with consistent direction, exposure set for the façades, warm interior
   light so the glazing reads, mild atmospheric perspective, no bloom.

## 6. Milestones and checks

1. **Test renders:** hero, pool, façade, sea-facing terrace from the rebuilt scene. Checked against
   the brief before anything else is extended.
2. **Animatic:** the full camera path in Workbench, at web size, scroll-scrubbed in the real player,
   to check the choreography and the player before spending render time.
3. **Full Cycles pass:** one process per segment, published as each segment finishes.
4. **Production test:** the built site on desktop and a phone profile: LCP, INP, CLS, memory, frame
   pacing; results recorded here.

## 7. Run log

- Hero camera, current world, one process, 0.8 m dolly per frame: world load 9 s; first frame 1,106 s
  (BVH and GPU upload); then 1280 x 720 / 32 spp 62 s; 1280 x 720 / 64 spp 55 s; 1920 x 1080 / 32 spp
  99 s. 32 spp at 720p denoises cleanly.
- `audit_geometry.py` on the current world: see 2.3. `blender/diag/geometry.json` has every case.
- Texture sets: `node scripts/fetch-textures.mjs`, 13 sets at 2k, 121 MB in `blender/textures/pbr`
  (gitignored).
- Master scene (`blender/master/build.py`, about 75 s): Meshy models cut to a budget, 7.2 M to 0.9 M
  triangles. First frame of a render process: 18 min before, about 60 s after. A 1286 x 723 frame at
  64 samples about 20 s; the four test shots including the cold start 136 s.
- `audit_geometry.py` on the master scene: plants crowding 0, plants in walls 1, plants on hard surfaces
  1 (plus one interior pot), floating 8 (small interior fittings, unchanged). Coplanar faces 1,120, all in
  the buildings: the architecture stage's job.

## 8. Interim player: the site shows only Cycles renders

Since 2 December 2026 the site no longer runs the real-time scene. `src/stills/world.ts` implements the
same `WorldApi` as `src/live/world.ts` with the 18 stills rendered from the master scene (`render_views.py
--blend blender/out/master.blend`): chapters cross-fade as the page scrolls, with a scroll-linked 3 %
drift while the visitor reads; the viewpoint strip, the show apartment's rooms and the amenity pins switch
stills; pins, landmark labels, room hotspots and the 40 apartment outlines are projected onto each still
with its Blender camera (`src/data/stills.json`), so picking a home works on the render. No WebGL context,
no 39 MB world, no three.js: the tour is 10 KB of code and 50 KB of camera and site data. `?live=1` still
loads the old real-time scene for comparison until the image sequences replace both.

*Measured* on the production build (`vite preview`, Lighthouse 13.6, 2 December 2026): desktop score 100,
LCP 0.3 s, CLS 0, TBT 30 ms; mobile profile score 98, LCP 1.1 s, CLS 0.001, TBT 140 ms; 62 KB before the
visitor engages. After Enter the first still shows in 1.3 s (desktop) and 0.65 s (phone on throttled 4G,
1280 px stills); JS heap 3 MB; no canvas. The other stills preload in viewing order (2-3 MB in 3 s).

Known limits until the sequences: chapter changes are cross-fades, not camera moves; phones see a
cover-cropped slice of each 16:9 still (portrait renders are part of the sequence pass); the drag-to-look
interaction of the live scene is gone.

## 9. Milestone 1: where it stands

Built (`blender/master/`, run with `blender -b -P blender/master/build.py`):

- `lookdev.py`: every hard finish as a 2k PBR set at real scale (limestone paving, render, porcelain
  terraces, teak deck, pool mosaic, anodised bronze, brushed steel, real glass); the timber slab that hid
  the pool basin removed, water as a body with depth; 33 apartments lit; asset budgets; AgX.
- `siteplan.py`: the old ground layer (one slab with lawns and paths stacked on it) and its 450 plant
  objects removed; the site laid again as a partition of convex zones, one surface per patch of ground,
  steel-edged lawns and beds; a planting plan of 2,400 plants (palm avenue on the sea axis, olive groves
  in ochre gravel, lavender drifts, clipped evergreens round the buildings, cypress screens).
- `plants.py`: procedural lavender, rosemary, clipped balls, ornamental grass, agave (1-3k triangles each).
- `shots.py`: the four test cameras.

Still to do for milestone 1:

- Architecture: the façade's coplanar frames and glass, screen rails flush with slab tops, side windows
  as real openings with reveals, terrace edge details.
- Shoreline: the sea meets the terrain in a flat white band; the dune strip between the wall and the
  beach is bare.
- Hero: the hills still take the top half of the frame; to be settled with the camera choreography.

## 10. The scroll flight (milestones 2 and 3, 3 December 2026)

The interim stills player (section 8) showed only the chapter views, so the site read as a slideshow of renders.
It is replaced by the flight itself: one Blender camera path through the ten chapters, every frame rendered
in Cycles, played by the scroll with GSAP ScrollTrigger. The animatic of milestone 2 was done as a quick Cycles
preview of every 6th frame (512 x 288, 16 samples, 4.5 s a frame *measured*) instead of Workbench, because
the composition of the flight only reads with real light.

- **Camera** (`blender/master/tour.py`): holds of 10 frames centred on each chapter's still camera, so the stills,
  pins and apartment outlines line up with the flight. A hold drifts 3 % of its distance to the subject (0.4 to
  6 m) along the line from the previous chapter to the next, so it flows into the flights on both sides. Flights
  are cubic Hermite splines through via points: a via's tangent is lifted 1.3x above Catmull-Rom so the camera
  does not hesitate there, and the last leg gets 1.9x its share of time to settle. Heading is a separate yaw /
  pitch spline. 444 frames: 100 in holds, 344 in flights; top speed 9.9 m a frame (high over the bay), turns at
  most 4.4 degrees a frame.
- **Checks:** `render_tour.py --check` ray-casts 14 directions around every frame's camera and the segment
  between frames: nothing within 3 m, no segment through geometry. The preview showed one bad composition (the
  flight to the gym skimmed the pavilion's flat roof), fixed with a second via round its open side.
- **Player** (`src/tour/world.ts`): see README, "The scroll flight".

## 11. The live baked scene (3 December 2026)

The scrubbed frame sequence of section 10 was rejected before it shipped ("I don't want frames"), and so were a
scrubbed video and the stills. The decision is now: **the master scene itself, live in the browser, with its
Cycles light baked in.** This supersedes the delivery choice in section 1. The camera path of section 10 stays;
the frames do not. three.js is only the viewer: nothing is modelled, lit or shaded again for the web.

- **Export** (`blender/export_scene.py`, from `blender/out/master.blend`):
  - *Buildings, site, walls, small parts:* faces no tour camera can see are dropped; the rest is unwrapped into one
    atlas per group (70-82 % covered) and baked: diffuse colour (4K, 16 spp), diffuse light (2K, 256 spp), gloss and
    emission (2K). Glass and water come off and are drawn live.
  - *Terrain:* three nested orthographic Cycles renders straight down (3.6 km, 1 km, 360 m windows, 4K each), with
    everything drawn in 3D hidden from the camera but still casting shadows and bounce light.
  - *Plants and props* (6,807 instances of 46 kinds): each kind gets a web mesh (decimated; foliage thinned and its
    pieces enlarged), a colour (texture baked over its UVs, or per vertex), and its light baked per vertex at every
    instance, then factored into a per-kind pattern and 16 probes per instance. Olives get a finer mesh for the
    trees near the camera. Thinned crowns have their leaves baked again with the original crowns in place, so
    the light is the real crown's (olive leaves 9 % darker than in the thinned crown), and baked a third time with
    their normals flipped: a leaf is a single sheet, Cycles shades the side the camera sees, and a bake only sees
    the side its normal points to, so each leaf carries a second pattern for its other side (without it a crown
    seen against the sun came out as bright as a sunlit one). The procedural plants take
    their colour from the full source mesh (selected-to-active), which gives lavender back its flower spikes' violet.
  - *Sun on the sea:* an orthographic render of the sun's direct light alone (white diffuse override, 1024 px)
    gives a visibility map, so the glint stops where the hills shade the water.
  - *Sky:* a Cycles equirectangular panorama (4K). *Colour:* Blender's AgX view transform sampled into a 65^3 LUT.
- **Publish** (`scripts/publish-scene.mjs`): meshopt glTF, WebP maps with 2K versions for phones.
- **Viewer** (`src/scene/world.ts`): draws colour x light + gloss/emission through the LUT. Glass reflects the sky
  panorama. The sea mixes the aerial render's colour with its reflection by Fresnel: the reflected ray is marched
  through a height map of the terrain (rendered from above once at load), so the hills and the headland appear in
  the water, and where it misses, the sky. The sun's glint is a GGX lobe for the water's gloss and waves, masked
  by the visibility map and by any hill standing in the reflection. Leaves seen from behind take their other
  side's light. The camera follows `tour.json`, scrubbed by GSAP ScrollTrigger.

*Measured* (RX 6600, Blender 5.2, Cycles HIP): buildings, terrain and sky export in 33 min (a building group
about 4 min; a terrain window about 4 min); plants 52 min (the leaves are baked three times); the sun's visibility
20 s; the sky 2 min. Published scene 32.6 MB (desktop download 28.2 MB; phones take the 2K maps instead, 4.4 MB).
On the dev server the scene appears 3.9 s after Enter, plants after 4.6 s; the chapters draw 2.5 to 6.2 M
triangles in 71 to 261 draw calls; headless Chrome flies at 139 fps (RX 6600), and at 141 fps in a 390 x 844 phone
viewport.

Fixed on the way: plant textures were lost because the exporter read them after later bakes had freed the image
buffers; the sky panorama was turned 72 degrees off (it was aligned on its brightest pixel, but the master sky's
glow does not sit on the sun lamp's bearing); the sea was hidden by the sky dome (a glTF root's renderOrder sorts
its whole subtree); palms and cypresses had missed their budgets and were thinned to shards; the parasols' canopies
were crumpled by decimation to 1,600 triangles; the sea under the hills showed a white patch (the aerial render
lights it, and the panorama it reflected was taken 40 m up, not from the water), fixed by reflecting the terrain
itself and masking the glint with the sun's visibility.

Known differences from the stills: foliage is coarser close up (thinned crowns), and leaf-level light varies less
than in Cycles (the probe model keeps where a tree stands and its self-shadowing, not each leaf's angle to the
sun); the sea glint is a smooth lobe, not Cycles' sparkle.

## 12. Original textures (3 December 2026)

Asked for: "the glb files' textures to original, even if they are heavy". Before, every colour reached the browser
re-made: the PBR photos baked into one atlas per building (4K over a whole building, centimetres a texel against
the photos' ~1 mm), the models' 2K images re-baked at 1K, and everything re-compressed to lossy WebP.

- **PBR finishes** (render, stone, paving, tiles, timber, concrete, asphalt, lawn, mulch, gravel: 11 photos, 2K):
  the original `diff.jpg` files ship byte for byte (`public/scene/textures/`, 36 MB; phones 1K WebP, 3 MB). The
  viewer projects them as Cycles' BOX image projection does: object coordinates (every textured object has the
  identity transform; the export applies any other), the Mapping node, the three axes blended by the shading
  normal turned towards the viewer, then the Hue/Saturation node's saturation. The port of Cycles' weights and
  per-axis uv was checked against a Cycles bake of a box-projected uv-gradient on 320 face directions (132
  blended): every face within one texel. The colour bake is made with the photos swapped for one white texel,
  so it holds only what the material multiplies in (tint, slow variation); the light bakes keep the photos (they
  colour the bounce light). A finish is drawn this way only if its node chain is exactly photo -> [Hue/Sat] ->
  Mix MULTIPLY (factor 1) -> Base Color (`pbr_detail` in export_scene.py); anything else stays baked.
- **Models** (25 kinds): the source model's own base-colour image (`blender/models/*.glb`, 2K WebP), byte for
  byte, where the material's Base Color is that image unchanged. Six of them (cars, yacht, loungers, parasols)
  were at 1K in the master scene (lookdev scales them for render cost); the web now has the 2K originals, checked
  to be the same picture by their mean colour. The tinted shrub and pine are baked at 2K (lossless WebP).
- Colour maps are now stored sRGB and decoded by the GPU (`albedo_srgb`), like the originals.
- `export_scene.py -- textures` remakes only the plants' colour images (45 s); static step 18 min.

*Measured:* published scene 99.6 MB on disk; a desktop downloads 85.8 MB (was 28.2 MB: photos 36, the models'
images and meshes 29, colour and light atlases 17), a phone 27.3 MB (1K photos and 1K copies of the models' images). On the dev server the scene appears 4.8 s after Enter
(was 3.9 s), plants 6.1 s; 134 fps flying (RX 6600); phone viewport 2.6 s, 144 fps. GPU memory for the photos
about 250 MB with mipmaps. Close-ups against the stills: the stucco grain, the coping's stone tiles, gravel,
paving joints, deck boards and terrace tiles match in scale and orientation.

