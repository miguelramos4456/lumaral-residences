---
name: Lumaral Residences
description: A solar study laid over the live model; frosted acrylic sheets and ink hairlines framing a golden-hour render.
colors:
  ink: "#111518"
  ink-soft: "rgba(17, 21, 24, 0.72)"
  ink-fine: "rgba(17, 21, 24, 0.64)"
  rule: "rgba(17, 21, 24, 0.12)"
  rule-2: "rgba(17, 21, 24, 0.26)"
  rule-3: "rgba(17, 21, 24, 0.5)"
  paper: "#f6f6f3"
  paper-2: "#ebebe7"
  acrylic: "rgba(246, 246, 243, 0.96)"
  acrylic-hi: "rgba(248, 248, 246, 0.98)"
  light: "#ffffff"
  light-soft: "rgba(255, 255, 255, 0.86)"
  light-rule: "rgba(255, 255, 255, 0.42)"
  sun: "#e9a23b"
  error-sienna: "#a5564b"
  plan-night: "#f0f0ec"
  plan-wet: "#e6eef0"
typography:
  display:
    fontFamily: "Archivo, 'Sans Fallback', system-ui, sans-serif"
    fontSize: "clamp(2.5rem, 4.7vw, 4.7rem)"
    fontWeight: 250
    lineHeight: 1.04
    letterSpacing: "-0.02em"
    fontVariation: "'wdth' 116"
  headline:
    fontFamily: "Archivo, 'Sans Fallback', system-ui, sans-serif"
    fontSize: "clamp(1.8rem, 2.5vw, 2.6rem)"
    fontWeight: 300
    lineHeight: 1.04
    letterSpacing: "-0.02em"
    fontVariation: "'wdth' 116"
  title:
    fontFamily: "Archivo, 'Sans Fallback', system-ui, sans-serif"
    fontSize: "clamp(1.4rem, 1.8vw, 1.75rem)"
    fontWeight: 340
    lineHeight: 1.04
    letterSpacing: "-0.02em"
    fontVariation: "'wdth' 116"
  figure:
    fontFamily: "Archivo, 'Sans Fallback', system-ui, sans-serif"
    fontSize: "1.85rem"
    fontWeight: 280
    lineHeight: 1.04
    letterSpacing: "-0.02em"
    fontFeature: "'tnum'"
    fontVariation: "'wdth' 112"
  body:
    fontFamily: "Archivo, 'Sans Fallback', system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.62
  label:
    fontFamily: "Archivo, 'Sans Fallback', system-ui, sans-serif"
    fontSize: "0.64rem"
    fontWeight: 560
    letterSpacing: "0.12em"
    fontVariation: "'wdth' 125"
  button:
    fontFamily: "Archivo, 'Sans Fallback', system-ui, sans-serif"
    fontSize: "0.66rem"
    fontWeight: 560
    letterSpacing: "0.2em"
    fontVariation: "'wdth' 125"
  wordmark:
    fontFamily: "Archivo, 'Sans Fallback', system-ui, sans-serif"
    fontSize: "0.86rem"
    fontWeight: 440
    letterSpacing: "0.5em"
    fontVariation: "'wdth' 125"
  measure:
    fontFamily: "'Martian Mono', 'Mono Fallback', ui-monospace, monospace"
    fontSize: "0.68rem"
    fontWeight: 380
    fontFeature: "'tnum'"
rounded:
  r: "2px"
  dot: "50%"
spacing:
  gutter: "clamp(16px, 4vw, 64px)"
  head: "72px"
  rail: "clamp(184px, 12.5vw, 216px)"
  frame-inset: "8px"
  plate: "34px"
  field: "20px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    typography: "{typography.button}"
    rounded: "{rounded.r}"
    padding: "0 24px"
    height: "52px"
  button-primary-hover:
    backgroundColor: "#2b3238"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.r}"
    padding: "0 24px"
    height: "52px"
  button-on-scene:
    backgroundColor: "{colors.light}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.r}"
    padding: "0 24px"
    height: "52px"
  button-ghost-on-scene:
    backgroundColor: "transparent"
    textColor: "{colors.light}"
    typography: "{typography.button}"
    rounded: "{rounded.r}"
    padding: "0 24px"
    height: "52px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink-soft}"
    typography: "{typography.label}"
    rounded: "{rounded.r}"
    padding: "0 13px"
    height: "34px"
  chip-on:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  plate:
    backgroundColor: "{colors.acrylic}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r}"
    padding: "34px 34px 28px"
    width: "440px"
  input:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "0"
    height: "44px"
  status-pill:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.r}"
    padding: "5px 10px"
  rail:
    backgroundColor: "{colors.acrylic}"
    textColor: "{colors.ink}"
    width: "{spacing.rail}"
---

# Design System: Lumaral Residences

## Overview

**Creative North Star: "The Solar Study"**

The interface is a drawing set laid over a building. The live golden-hour render is the subject; everything else is sheet material set on top of it: frosted white acrylic plates with an ink hairline frame inside the edge, a title-block rail down the right side, and a single sun dot that marks where you are. The scene carries all the colour and all the atmosphere. The chrome carries none, so that the render reads as the product and the interface reads as its annotation.

Density is low and deliberate, like a well-set architectural sheet. Headlines are wide and light; labels are engraved wide caps; every figure (bearing, price, area, travel time) is set in a monospace measurement face with tabular numerals. Status and state are drawn as line form (solid, ring, struck, dashed) before they are ever coloured. Corners are square to within 2px, surfaces are flat acrylic over a soft drop, and motion is a quiet opacity fade.

The system rejects the category's dark brochure: serif headlines, gold accents, grain, glow and scroll theatrics. It is pristine and architectural by the owner's binding decision.

**Key Characteristics:**
- One colour on chrome: the sun dot. Ink, paper and acrylic do everything else.
- Frosted acrylic plates (96-98% paper, 22-24px blur, 0.6 saturation) with an inset 8px hairline frame.
- Wide light Archivo for display, wide engraved caps for labels, Martian Mono for every measurement.
- Square 2px corners; dots are the only round forms.
- State as line form: solid, long, dashed, ringed, struck.
- Motion is an opacity fade; the only drawn motions are ink lines drawing along a baseline.

## Colors

A near-monochrome drawing palette (ink on paper, paper over the scene) with one warm sun accent held to a dot.

### Primary
- **Sun Amber** (sun): the only colour on chrome. The rail's sun marker beside the current chapter, the sun in the brand mark and intro solar study, the hotspot dot, the building pin centre, the mobile strip's chapter dot, and the glazing line on floor plans. Never a fill for a surface, a button or text.

### Neutral
- **Drawing Ink** (ink): text and rules on the plates, primary buttons, selected chips, the checked checkbox, the footer ground, plan walls.
- **Ink Soft** (ink-soft): secondary text on acrylic (plate paragraphs, labels, legend, figcaptions).
- **Ink Fine** (ink-fine): fine print and quiet labels on acrylic (rail chapter names at rest, table heads, spec terms); 4.6:1 on paper.
- **Hairline / Rule / Strong Rule** (rule, rule-2, rule-3): the three hairline weights. rule for row dividers and the inset plate frame; rule-2 for section tops, chip and filter borders, the rail scale; rule-3 for input baselines and the ghost button border.
- **Sheet Paper** (paper): the intro sheet, the gallery sheet, text on ink.
- **Paper Shade** (paper-2): the intro's lower sky, image placeholders, the scrollbar track.
- **Frosted Acrylic / Acrylic High** (acrylic, acrylic-hi): plates and the rail (acrylic); info cards, scene labels, hotspots, the stations strip, the compass and the mobile drawer (acrylic-hi).
- **Scene White / Soft / Rule** (light, light-soft, light-rule): text, buttons and hairlines set directly on the render (header, hero, pins).
- **Plan Night / Plan Wet** (plan-night, plan-wet): room fills on generated floor plans; bedrooms are faintly warm, bathrooms faintly cool, living rooms white.

### Tertiary
- **Error Sienna** (error-sienna): form validation only (the field baseline and its label). The build names this token `--sold`; it is not used to colour sold homes.

### Named Rules
**The One Sun Rule.** The sun amber is the only hue on the interface and it appears as a dot or a fine line, never as a fill, a button or text. If a second colour wants onto the chrome, it is wrong.

**The Line Before Colour Rule.** Status is drawn, not tinted: available is a filled ink dot, reserved an ink ring, sold a struck dash; on the buildings, available is frosted white, reserved a dashed outline, sold denser and fainter. Colour may never be the only carrier of state.

## Typography

**Display Font:** Archivo variable (wdth 62-125), with a metric-matched Arial fallback (size-adjust 106%)
**Body Font:** Archivo at normal width
**Label/Mono Font:** Archivo at 125% width for engraved caps; Martian Mono (with Consolas/Menlo fallback, size-adjust 116%) for measurements

**Character:** One grotesque stretched to three voices. Wide and light for headlines that sit calmly on the render, widest and caps-tracked for the engraved labels of a title block, and a monospace for the figures a surveyor would write.

### Hierarchy
- **Display** (250, clamp(2.5rem, 4.7vw, 4.7rem), 1.04, wdth 116): the hero headline only. Emphasis is a heavier weight (480), never italic or colour.
- **Headline** (300, clamp(1.8rem, 2.5vw, 2.6rem), 1.04, wdth 116): plate headings; the gallery heading steps up to clamp(2rem, 3.2vw, 3.2rem).
- **Title** (340, clamp(1.4rem, 1.8vw, 1.75rem), 1.04): captions and sub-headings; the unit id in the detail view is 2.1rem at 280.
- **Figure** (280, 1.85rem, wdth 112, tabular): prices and info-card titles.
- **Body** (400, 16px, 1.62): plate copy at ink-soft; lede capped at 520px; fine print 0.74rem at ink-fine.
- **Label** (560, 0.64rem, 0.12em, wdth 125, uppercase): chapter names, form labels, legend, table heads, figcaptions, status pills. Buttons use 0.66rem at 0.2em.
- **Measure** (Martian Mono 380, 0.66-0.74rem, tabular-nums): bearing, homes available, travel times, unit areas and prices in the table, spec values, plan dimensions, loader percentage.
- **Wordmark** (440, 0.86rem, 0.5em tracking, wdth 125, uppercase): the LUMARAL brand word; the intro sets it at 260 and 0.44em, the footer at 340 and 0.4em.

### Named Rules
**The Measured Figure Rule.** Every number a buyer reads as a measurement (bearing, area, distance, count, dimension) is in Martian Mono with tabular numerals. Headline prices are the one exception: they are figures, set in light wide Archivo.

**The Engraved Caps Rule.** Uppercase only ever appears at weight 560, 0.08-0.2em tracking and 0.64-0.66rem, at 125% width; cramped controls (chips, viewpoint names, spec terms, the rail button) drop to normal width. Never set caps at body size; the wordmark is the only exception.

## Layout

A full-bleed fixed scene with sheets placed over it. The right edge holds a fixed title-block rail (width clamp(184px, 12.5vw, 216px) plus the gutter); the header spans the rest at 72px. Page gutter is clamp(16px, 4vw, 64px).

Each chapter's plate holds in place beside the scene while its chapter scrolls: left-anchored at the gutter, or right-anchored beside the rail, 28px below the header, capped to the viewport height and scrolling internally. The register plate is centred. Plates are 440-520px wide with 34-40px padding. The hero sits bottom left over a left scrim with its actions in one row.

Inside plates, content is organised as a schedule: hairline-topped lists with name left and mono value right (travel times, rail readings, spec rows) and a five-column reading row for unit specs.

The gallery and footer are full sheets (paper, then ink) with a 1240px inner measure and a three-column grid where two wide renders each span two rows beside a stacked pair.

At 760px and below the rail becomes a right-hand drawer (min(320px, 86vw)) behind a two-line toggle, its readings move to a 30px acrylic strip under the header, plates become full-width bottom sheets (max 56svh, the picker 64svh) with square corners and only a top hairline, the stations strip moves under the header without thumbnails, and the compass is dropped.

## Elevation & Depth

Depth is acrylic over a scene, not cards over a page. Plates are flat, frosted panes (backdrop blur 22-24px, saturate 0.6) carried by one soft, long, low drop that reads as a sheet standing off the model. Inside the edge, an ink hairline frame at 8px gives the plate its drawn border. There are no glows, no coloured shadows and no grain.

### Shadow Vocabulary
- **Lift** (`box-shadow: 0 34px 80px -40px rgba(5, 9, 13, 0.6), 0 2px 8px -3px rgba(5, 9, 13, 0.2)`): every acrylic sheet over the scene: plates, info card, stations strip, compass.
- **Tag** (`box-shadow: 0 10px 24px -14px rgba(5, 9, 13, 0.6)`): small callouts in the scene (labels, hotspots).
- **Sheet edge, mobile** (`box-shadow: 0 -20px 50px -30px rgba(5, 9, 13, 0.6)`): bottom sheets on phones.
- **Halo ring** (`box-shadow: 0 0 0 3px var(--paper), 0 0 0 4px var(--rule-2)`): the sun dot's paper ring and hairline, so it sits on the scale like a drafted mark.

### Named Rules
**The Acrylic Rule.** Anything set over the scene is frosted paper at 96-98% with blur and desaturation, carries Lift, and (if it holds reading content) an inset 8px hairline frame. Nothing over the scene is dark glass.

**The No Glow Rule.** Shadows are cool, neutral and soft, used only for lift and legibility over the render. No coloured shadows, no glow around the sun, no grain overlay.

## Shapes

Square drafting geometry. Every plate, button, chip, field box, pill, plan frame and image takes a 2px radius; phone bottom sheets go fully square. The only round forms are dots: the sun marker, status dots, pin dots, the compass. Inputs have no box at all, only an ink baseline. Lines are 1px hairlines in three ink weights; dashed and dotted lines mean "not yet" (chapters ahead, reserved homes, the sun path, terraces on plans). Interactive marks on the 3D buildings are hairline polygons with a round stroke join.

## Components

### Buttons
Restrained drafting tabs: engraved caps in a square, flat block.
- **Shape:** squared (2px), 52px tall (42px small, 44px in the unit detail), 24px side padding.
- **Primary:** ink block with paper text on acrylic or paper; on the scene it inverts to a white block with ink text.
- **Hover / Focus:** primary deepens to #2b3238 (on the scene, to #ecebe6); a trailing line arrow slides 4px right; 0.35s ease-out. Active presses down 1px. Focus is a 1.5px currentColor outline at 3px offset.
- **Ghost:** transparent with a strong-rule border (rule-3) that turns ink on hover; on the scene, a white-rule border that turns white with an 8% white wash.
- **Block:** full-width submit with label left, arrow right.

### Chips
- **Style:** 34px, transparent, rule-2 border, ink-soft label caps at normal width.
- **State:** hover borders and text go ink; selected is an ink fill with paper text. Filters join chips into one segmented strip divided by hairlines; never let a strip wrap to a second row.

### Cards / Containers
- **Corner Style:** 2px.
- **Background:** acrylic (plates) or acrylic-hi (info card).
- **Shadow Strategy:** Lift (see Elevation & Depth).
- **Border:** none on the outer edge; an inset hairline frame (rule) 8px inside.
- **Internal Padding:** 34px 34px 28px on plates, 30px on the picker and info card, 38-40px on the register form.

### Inputs / Fields
- **Style:** no box; 44px tall, transparent, a single strong-rule baseline, 16px text. Labels are engraved caps above; "optional" is set in normal sentence case at ink-fine.
- **Focus:** a 2px ink line draws across the baseline from the left (0.55s ease-out). No outline glow.
- **Error:** baseline and label turn error sienna.
- **Checkbox:** 18px square, strong-rule border, fills ink with a paper tick.

### Navigation
- **Title-block rail:** the chapters hang from a single vertical hairline scale. Each chapter has a tick drawn as line form: ahead dotted and short, done solid, current solid and full length, and the sun dot settles beside the current chapter. Chapter names are engraved caps at ink-fine, ink when current or hovered. Below, a hairline schedule of readings (heading with a rotating north needle, homes available) in mono, then the rail's ink Register interest button.
- **Header:** brand mark and wordmark in white over a soft top scrim; it turns ink over the paper gallery.
- **Mobile:** the rail is an acrylic drawer from the right; the header strip shows the current chapter with a sun dot and the readings in mono.

### Status Pill
Engraved caps in a 2px rule-2 frame with the line-form status dot in front. Used for a single home's status in the detail view.

### Unit Schedule and Floor Plan (signature)
The homes plate is a drawing schedule: a legend in line-form dots, a segmented filter strip, then a sticky-headed table whose ids, areas and prices are in mono; the selected row takes an 8% ink wash. The detail view takes the whole plate: the apartment id becomes its title (the list heading stays for screen readers; legend, hint and filters step aside), then a price figure, a five-column spec reading row between hairlines, and a generated plan on a white field: heavy ink walls, hairline rooms in white, warm and cool tints, a hatched dashed terrace, the glazing line and sea arrow in sun amber, labels in Archivo and dimensions in mono. Both actions sit on one line so the drawing keeps the height; on desktop the plan fills what the plate has left and scales whole inside it, on phones it takes the sheet's width at its own proportions. Dimensions are drawn only in rooms at least 3.2 m wide.

### Scene Annotations (signature)
- **Pins:** a white dot with an ink centre (sun centre for buildings) that opens a hairline-led name card on hover or proximity.
- **Labels and hotspots:** acrylic-hi tags with a white leader line, like notes on a drawing; the home label inverts to ink.
- **Apartment outlines:** white hairline polygons on the buildings, status in line form (available frosted, reserved dashed, sold denser and dimmer); hover brightens, selection thickens the stroke to 2.5px.
- **Stations strip and compass:** acrylic-hi sheets bottom left; viewpoints are desaturated thumbnails with an ink underline that draws in when chosen.

## Do's and Don'ts

### Do:
- **Do** keep the sun amber to dots and fine lines: the rail marker, the mark, hotspot and building pin centres, plan glazing.
- **Do** set every plate over the scene as frosted acrylic (96-98% paper, 22-24px blur, saturate 0.6) with Lift and an inset 8px hairline frame.
- **Do** draw state as line form (solid, ring, struck, dashed, long tick) and pair any colour with a shape.
- **Do** set measurements in Martian Mono with tabular numerals, and labels in 125%-width caps at 0.64rem.
- **Do** bring plates and their contents in with an opacity fade only (0.45-0.7s, children staggered 60ms).
- **Do** use a drawing ink line (2px, scaleX from the left) for focus and selection on baselines and viewpoints.
- **Do** keep corners at 2px, and go fully square only for phone bottom sheets.

### Don't:
- **Don't** number chapters or sections anywhere: no 01-07, no "01 / 07", no counters beside chapter names.
- **Don't** add scroll theatrics: no chapter-change wipe, no word-by-word heading rise, no blur-in, no cursor tilt.
- **Don't** use serif headlines, gold accents, grain, glow or a dark-glass plate; that is the category brochure this system refuses.
- **Don't** introduce a second chrome colour; the status tokens are line forms in ink, not traffic-light colours.
- **Don't** put eyebrow or kicker labels above headings; a heading leads its plate.
- **Don't** set caps at body size or above (the wordmark excepted), or set italic for emphasis (emphasis is weight 480).
- **Don't** box the inputs; a field is a baseline.
