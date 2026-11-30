# Lumaral Residences: 3D off-plan property website (concept build)

**Concept build by WorldOnOrbit. Fictional development, not a real property offer.**
Lumaral Residences and Ondaterra Living are invented names. All prices, unit counts, dates,
travel times and specifications are illustrative.

Live: https://miguelramos4456.github.io/lumaral-residences/

One continuous real-time Three.js scene, driven by GSAP ScrollTrigger:
aerial hero → 3D coast map with travel-time routes → 3D unit picker (40 selectable units,
with a list view for keyboard and screen-reader users) → walkable show apartment
(drag or gyroscope, room hotspots) → amenities fly-through → midday/sunset lighting →
enquiry form on a sunset terrace → gallery of stills rendered from the same scene.

## Performance approach
- The first screen is plain HTML with a still rendered from the scene (19 KB WebP), and the CSS is inlined.
- Three.js and GSAP (~223 KB gz) load only on the first interaction, or after 6 s idle.
- All geometry is procedural and merged by material (~45 draw calls). Shadows are baked once per lighting change.
- DPR is capped (1.25 to 1.75 by device tier) and drops further automatically if frames run slow.
  The render loop pauses when the tab is hidden or the gallery covers the canvas.
- `prefers-reduced-motion` and no-WebGL visitors get stills and the unit list.

## Develop
```
npm install
npm run dev      # http://localhost:5173/lumaral-residences/
npm run build    # static output in dist/
```
`scripts/` holds dev helpers: `shoot.mjs` renders the gallery stills from the scene (`?shot=` mode),
`page.mjs` takes page screenshots and `bootcost.mjs` measures the 3D boot.
Optional Meshy AI models: see `MESHY_PROMPTS.md`.
