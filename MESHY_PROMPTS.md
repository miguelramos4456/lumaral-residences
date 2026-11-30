# GLB models for Lumaral Residences: exact file names + Meshy AI prompts

The site detects these files automatically. Put the raw Meshy exports in `models-src/` with the
**exact file name** below, run `npm run models` (compresses into `public/models/`), and restart the dev
server. Each model then replaces its procedural stand-in at every placement and is scaled to fit.

## Settings for every model (important for speed and realism)
- Meshy **Text to 3D**, art style **Realistic**, **PBR textures ON**, texture resolution **2K**
  (the compressor scales it to 1K/512 px).
- Remesh / target polycount: **props used many times = 3k–8k triangles**, **interior hero pieces = 15k–30k**.
- Orientation: model standing upright (Y up), **front facing +Z**. One single object, no ground plane.
- Export: **GLB**.
- Negative prompt for all: `ground, floor, base plate, pedestal, background, text, logo, multiple objects, cartoon, low quality, blurry texture`

## Exterior (biggest visual impact first)
| File name | Prompt |
|---|---|
| `palm.glb` | Tall Washingtonia robusta palm tree, slender slightly curved trunk with realistic ringed bark texture, dense crown of fan-shaped green fronds with a few dry brown fronds hanging below, photorealistic, Mediterranean resort landscaping |
| `olive-tree.glb` | Mature Mediterranean olive tree, thick twisted gnarled grey trunk splitting into several branches, dense rounded canopy of small silvery-green leaves, photorealistic, Andalusian garden |
| `cypress.glb` | Italian cypress tree (Cupressus sempervirens), tall narrow columnar flame shape, dense dark green foliage with realistic texture, photorealistic |
| `sun-lounger.glb` | Luxury resort pool sun lounger, white powder-coated aluminium frame, thick sand-coloured outdoor fabric cushion, backrest slightly raised, photorealistic, high-end hotel pool furniture |
| `parasol.glb` | Round luxury beach parasol, open, natural ecru linen canopy with a fringe, polished teak pole, heavy base, photorealistic |
| `yacht.glb` | Modern white 45-foot sailing yacht at anchor, mast with furled mainsail, teak deck, stainless fittings, photorealistic, no water |
| `car-sedan.glb` | Modern premium electric sedan car, metallic dark grey paint, realistic glass and wheels, photorealistic |
| `car-suv.glb` | Modern premium compact SUV, pearl white paint, realistic glass and alloy wheels, photorealistic |
| `car-hatchback.glb` | Modern compact hatchback car, metallic deep blue paint, realistic glass and wheels, photorealistic |

## Show apartment interior (seen up close, so it pays to use higher quality)
| File name | Prompt |
|---|---|
| `sofa.glb` | Contemporary low L-shaped modular sofa, natural oatmeal linen upholstery with soft creases, deep seat, slim oak legs, two terracotta cushions, photorealistic, luxury Mediterranean apartment |
| `armchair.glb` | Modern lounge armchair, curved oak frame, cream bouclé upholstery, photorealistic |
| `coffee-table.glb` | Low round travertine coffee table, honed beige travertine with natural pores, solid pedestal base, photorealistic |
| `rug.glb` | Large round hand-woven wool rug, natural ivory with subtle texture, flat, photorealistic |
| `sideboard.glb` | Long low modern sideboard, light oak with fluted doors and slim brass handles, photorealistic |
| `floor-lamp.glb` | Modern arched floor lamp, brushed brass stem, linen drum shade, photorealistic |
| `potted-olive-tree.glb` | Small olive tree in a large matte terracotta pot, indoor decor, photorealistic |
| `dining-set.glb` | Rectangular solid oak dining table for six with six woven-seat oak dining chairs, Scandinavian-Mediterranean style, photorealistic |
| `bar-stool.glb` | Counter-height bar stool, light oak frame, round woven rush seat, photorealistic |
| `pendant-light.glb` | Single dome pendant lamp, brushed brass shade, short black cord, photorealistic |
| `bed.glb` | King-size bed with tall upholstered sand-linen headboard, white crumpled linen bedding, pillows and a folded throw, photorealistic, boutique hotel bedroom |
| `nightstand.glb` | Small oak bedside table with one drawer and brass knob, photorealistic |
| `table-lamp.glb` | Ceramic table lamp, matte white glazed base, pleated linen shade, photorealistic |
| `bed-bench.glb` | Upholstered bed-end bench, sand linen seat, oak legs, photorealistic |
| `bistro-set.glb` | Outdoor terrace bistro set, small round teak table with two woven rope armchairs, photorealistic |
| `terrace-planter.glb` | Tall cylindrical terracotta planter with a lush rosemary and lavender plant, photorealistic |

## Notes
- The buildings and site are modelled in Blender (`blender/build_scene.py`) and don't need GLBs from you.
- Interior pieces are fitted into the space the procedural piece occupied, so proportions matter more
  than absolute size.
