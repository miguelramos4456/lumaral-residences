# Meshy AI prompts for Lumaral Residences (optional GLB upgrades)

The live demo is 100 % procedural Three.js, with no models to download. These prompts are for
optional hero props that replace procedural ones. Drop the exported `.glb` into `public/models/`
and list it in `public/models/manifest.json`. The loader (`src/scene/glb.ts`) instances the model
onto the existing slots, scales it to `height` (metres) and hides the procedural version.

```json
{ "palms": { "file": "palm.glb", "height": 9 } }
```

Only `palms` is wired to slots today. The other props below come with their target slot so they
can be added the same way: pass a `Matrix4[]` for the slot from `site.ts` / `region.ts`.

## Settings that keep it fast (apply to every prompt)
- Meshy **Text to 3D**, art style **Realistic** for the base, then **Remesh**: *Quad / Triangle*,
  target **1 500–4 000 triangles** for props instanced dozens of times (palms, loungers), and
  **≤ 10 000** for one-off hero props.
- Texture: **1K (1024)** base colour only, no PBR maps needed (the scene is a stylised
  architectural model). Enable **"Remove lighting / delight"** so there is no baked shading.
- Export **GLB**, Y-up, origin at the base centre. Then compress with:
  `npx gltf-transform optimize in.glb out.glb --texture-compress webp --texture-size 1024`
  (adds Draco/meshopt; aim for **< 300 KB per prop**).
- Negative prompt for all: `photo background, ground plane, base, pedestal, text, logo, multiple objects, low quality, noisy texture`

## Prompts

### 1. Mediterranean palm (slot: `palms`, height 9 m)
> A single slender Washingtonia palm tree, gently curved trunk with subtle ring texture, crown of
> 12 long fan-shaped fronds drooping softly, warm Mediterranean style, clean stylised
> architectural-model look, muted olive-green leaves, sandy-brown trunk, isolated object, centered.

### 2. Stone pine for the hills (slot: hill trees in `region.ts`, height 12 m)
> A Mediterranean umbrella stone pine (Pinus pinea), straight bare trunk splitting into a broad
> flat umbrella-shaped canopy, low-poly stylised, dark olive-green canopy, reddish-brown bark,
> single tree, isolated, centered.

### 3. Olive tree (slot: garden olives in `site.ts`, height 4 m)
> A small old olive tree with a twisted gnarled trunk and a rounded silvery-green canopy,
> Andalusian garden style, stylised architectural model, soft muted colours, single tree,
> isolated, centered.

### 4. Pool sun lounger (slot: pool loungers, length 2 m)
> A modern minimalist outdoor sun lounger, white powder-coated aluminium frame, sand-coloured
> fabric cushion, adjustable backrest slightly raised, luxury resort pool deck furniture, clean
> simple geometry, isolated, centered.

### 5. Beach parasol (slot: pool & beach parasols, height 2.6 m)
> A round resort beach parasol, natural linen canopy in warm sand colour with a scalloped edge,
> slim teak pole, closed base, minimalist luxury Mediterranean style, isolated, centered.

### 6. Outdoor dining set for the show-apartment terrace (one-off, ~1 m tall)
> A round outdoor bistro table with two woven rope armchairs, teak and off-white rope, modern
> Mediterranean terrace furniture set, compact, clean geometry, isolated, centered.

### 7. Terracotta planter with olive sapling (terrace planters, height 1.6 m)
> A tall cylindrical terracotta planter with a small olive tree sapling, matte clay texture,
> modern Mediterranean terrace decor, isolated, centered.

### 8. Sailing yacht for the marina (slot: boats in `region.ts`, length 14 m)
> A modern white 45-foot sailing yacht moored, single mast with furled sail, teak deck, clean
> low-poly hull, viewed as a complete boat, isolated, centered, no water.

### 9. Lifeguard tower for the beach (one-off, height 4 m)
> A wooden Spanish beach lifeguard tower on stilts with a small shaded cabin and ladder,
> sun-bleached white and terracotta paint, stylised, isolated, centered.

### 10. Show-apartment sofa (interior upgrade, length 2.6 m)
> A contemporary low L-shaped sofa in natural linen, deep seat, slim oak legs, two terracotta
> cushions, high-end Mediterranean interior design, clean geometry, isolated, centered.

## Notes
- Keep prop counts in mind: every palm GLB is drawn ~40 times through instancing, so triangle
  count matters more than texture size.
- After adding a model, re-run Lighthouse. The GLB loader and the models load after the 3D is
  live, so they don't affect LCP. They do add to the total download.
