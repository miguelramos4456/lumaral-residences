# Product

<!-- impeccable:product-schema 1 -->

> Written unattended on 3 December 2026 from repository evidence (index.html, README.md, docs/). Facts marked
> *(inferred)* were not confirmed by the owner; correct them here.

## Platform

web

## Users

- **Prospective buyers (in-fiction):** people shopping for a second home or a move to the Costa del Sol, browsing
  on a laptop or a phone in the evening, who want to see the view, the homes and the price before visiting a
  sales suite. Their job: find an apartment they want, check its status, plan and price, and register.
- **Property developers and their agencies (real audience)** *(inferred)*: they arrive from WorldOnOrbit's
  service page and judge whether a 3D website like this would sell their own off-plan scheme.

## Product Purpose

Lumaral Residences is a concept build: the sales website of an invented off-plan development (40 apartments in
three low-rise buildings above a bay, by the invented developer Ondaterra Living). It shows what WorldOnOrbit's
3D websites for property developers do. Success is a visitor who flies through the scheme, picks an apartment,
and reaches the register form, and a developer who wants the same for their project.

## Positioning

The site is the developer's actual Blender model running live in the browser with its Cycles light baked in:
the same scene the marketing stills are rendered from, not a re-lit approximation or a video. Visitors pick
apartments on the buildings themselves and walk through a furnished show apartment room by room.

## Operating Context

- A scroll-driven tour in seven chapters: Arrival, The setting, The homes, Show apartment, Amenities, Register,
  Gallery. Scroll moves the camera along a fixed path; text panels appear in place over the scene.
- The homes chapter is the working tool: building and bedroom filters, a 40-row table, a detail view with a
  floor plan, and clickable apartment outlines on the 3D buildings.
- Points of interest (pool, gardens, gym, beach gate, parking, garage, buildings) open an info card.
- Phones get the same tour with bottom sheets; reduced motion and no-WebGL get the Cycles stills.

## Capabilities and Constraints

- The register form is a demo: it validates and sends nothing, and says so. *(inferred: stays a demo)*
- Prices, availability, travel times and specifications are illustrative and are labelled as such.
- Heavy 3D payload (about 86 MB desktop, 27 MB phone): the intro screen doubles as the loader.
- Stack: Vite + TypeScript, three.js, GSAP, Lenis; plain CSS in src/styles.css.

## Brand Commitments

- Names: Lumaral Residences, Ondaterra Living (invented), WorldOnOrbit (real, the builder).
- The disclaimer must stay visible on the intro and in the footer: "Concept build by WorldOnOrbit. Fictional
  development, not a real property offer."
- The Lumaral sun-over-two-waves mark. *(inferred: kept)*
- British English, plain and specific copy; no invented testimonials, awards or sales figures.

## Evidence on Hand

- The live scene (public/scene/) and Cycles renders (public/renders/), all from blender/out/master.blend.
- Unit data in src/data/units.ts (40 apartments, illustrative prices and statuses).
- No real buyers, testimonials, press or sales figures exist; none may be invented.

## Product Principles

1. The scene is the product: interface never competes with the render for attention.
2. Everything a buyer needs to decide stays reachable without the 3D (table, plans, stills, form).
3. Honesty over hype: fictional and illustrative facts are always labelled.
4. Every chapter ends in an action: find a home, step inside, register.

## Accessibility & Inclusion

Keyboard and screen-reader access to the unit picker (the table is the accessible picker), a skip link,
reduced-motion support, and touch-first behaviour on phones.
