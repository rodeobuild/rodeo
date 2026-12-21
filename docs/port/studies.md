# Studies (sun, moon, tide, climate, ground)

Claimed by: worktree-agent-aa0c417378699cd80 (team site3)
Paths: `web/src/features/studies` `web/src/features/sunstudy`
Crates: site (30 draw kit, 31–39 study kinds; the astro-backed helpers in the dispatcher), astro.

## Brief

Each study kind draws its diagram from astro maths (already Rust) and its own geometry (being moved, one kind per site
module; nine kinds are in site modules 31–39). Next: tide forces, tide levels, tide chart and shadow plan, then the
kinds whose astro helpers are routed but whose own drawing is still TypeScript (moon cycle, moon year, soil profile,
sun chart, sun path). A frame rarely gets faster: the time is in astro.wasm and drawLayer's hatching (Weak points).

## Items

- [x] ✅ **Draw kit** — `web/packages/site/src/draw.ts`, `web/packages/site/src/kit.ts` — site 30 (3001–3006) — `web/packages/site/src/drawKitWasm.check.ts` — arcs, sectors, boxes, text corners, moon limb, sun rays
- [x] ✅ **Wind rose** — `web/src/features/studies/kinds/windRose.ts` — site 31 (3101) — `web/packages/site/src/studies/windRoseWasm.check.ts` — percentsOf, niceMax, prevailingIndex are tiny
- [x] ✅ **Climate chart** — `web/src/features/studies/kinds/climateChart.ts` — site 32 (3201) — `web/packages/site/src/studies/climateChartWasm.check.ts` — scales, summary, points and bars moved; rainTicksOf (eight numbers) stays
- [x] ✅ **Ground block** — `web/src/features/studies/kinds/groundBlock.ts` — site 33 (3301) — `web/packages/site/src/studies/groundBlockWasm.check.ts` — thicknesses and every face's corners moved; drawLayer's hatching is the next line
- [x] ✅ **Soil triangle and texture** — `web/src/features/studies/kinds/soilTriangle.ts` — site 34 (3401) — `web/packages/site/src/studies/soilTriangleWasm.check.ts` — classes, centres, chord widths, grid and samples moved; labels and colours stay
- [x] ✅ **Daylight** — `web/src/features/studies/kinds/daylight.ts` — site 35 (3501) — `web/packages/site/src/studies/daylightWasm.check.ts` — own drawing (labels, pens, words) stays in the kind
- [x] ✅ **Moon phases** — `web/src/features/studies/kinds/moonPhases.ts` — site 36 (3601–3603) — `web/packages/site/src/studies/moonPhasesWasm.check.ts` — own drawing (labels, pens, words) stays in the kind
- [x] ✅ **Moon path** — `web/src/features/studies/kinds/moonPath.ts` — site 37 (3701) — `web/packages/site/src/studies/moonPathWasm.check.ts` — own drawing (labels, pens, words) stays in the kind
- [x] ✅ **Ground section** — `web/src/features/studies/kinds/groundSection.ts` — site 38 (3801) — `web/packages/site/src/studies/groundSectionWasm.check.ts` — own drawing (labels, pens, words) stays in the kind
- [x] ✅ **Sun section** — `web/src/features/studies/kinds/sunSection.ts` — site 39 (3901) — `web/packages/site/src/studies/sunSectionWasm.check.ts` — own drawing (labels, pens, words) stays in the kind
- [x] ✅ **Ground layer hatching** — `web/packages/site/src/ground.ts` — site 40 (4001) — `web/packages/site/src/groundHatchWasm.check.ts` — patternSegs: the sixteen patterns' marks as segments moved (`ground_hatch.rs`); drawLayer's fill and edge and the strokes' pen stay in TypeScript; the grass is already routed (site 27, op 2705)
- [x] ✅ **Tide forces** — `web/src/features/studies/kinds/tideForces.ts` — site 41 (4101) — `web/packages/site/src/studies/tideLabelWasm.check.ts` — label placement (clearOf, insideSea, the turns and gaps) moved to `studies/tideLabel.ts`; 1,926 placements; the picture and its arrows stay in the kind (seaOutline already routed)
- [x] ✅ **Tide levels** — `web/src/features/studies/kinds/tideLevels.ts` — site 42 (4201) — `web/packages/site/src/studies/tideShoreWasm.check.ts` — the shore (profile, scales, exaggeration) and the bands and sea outlines moved to `studies/tideShore.ts`; 1,500 shores, 61,408 values, 0 differences; the level names, brackets, zones, figure and words stay in the kind
- [x] ✅ **Tide chart** — `web/src/features/studies/kinds/tideChart.ts` — site 43 (4301) — `web/packages/site/src/studies/tideExtremesWasm.check.ts` — springsAndNeaps moved to `studies/tideExtremes.ts` (1,505 spans, 0 differences); the curve, spreadY and the moon row stay in the kind; 12 ms a frame is still almost all in astro's tide calls
- [ ] 🟡 **Shadow plan** (what is left is outside this crate: the astro grid trace is `web/packages/astro`, another team's crate, so the frame time waits on it; the scale bar and the words are ➖) — `web/src/features/studies/kinds/shadowPlan.ts` — site 45 (4501, 4502), site shadowGrid, astro grid (routed) — `web/packages/site/src/studies/shadowPlanWasm.check.ts`, `web/packages/site/src/studies/shadowMeasureWasm.check.ts` — the tip path of the highest point and the reach box moved (shadow_plan.rs, 1,200 cases, 160,864 values, 0 differences); the model's measure moved too (op 4502, measureOf: 1,500 models, 0 differences; 1.06 times the TypeScript on 300,000 triangles); the traced regions are astro's grid (packages/astro, not touched here), the scale bar and the words stay TS; 33 ms a frame, almost all in astro's grid trace
- [x] ✅ **Sun chart** — `web/src/features/studies/kinds/sunChart.ts` — site sunSweep (routed), site 46 (4601) — `web/packages/site/src/studies/sunChartWasm.check.ts`, `web/packages/site/src/sunSweepWasm.check.ts` — the sun tracks (paths, hour lines, the chosen date), their runs and tops, and the skyline polygon moved (sun_chart.rs; 900 frames, 2,003,164 values, 0 differences); the wash (its columns mapped to paper, a few hundred points), the axes, the sun at a clock time (astro's sunSky, one point), the legend and the words are ➖ (stay TS): each is one-off mapping or astro's own output, not a loop worth crossing for
- [x] ✅ **Sun path** — `web/src/features/studies/kinds/sunPath.ts` — site 47 (4701), sunCurves (routed) — `web/packages/site/src/studies/sunPathWasm.check.ts` — every curve, the wash, the sky grid and its anchors, the hour names and the sun moved (sun_path.rs; 700 diagrams, 385,988 values, 0 differences); the legend (kit) and the words stay TS
- [x] ✅ **Moon cycle** — `web/src/features/studies/kinds/moonCycle.ts` — site 48 (4801), astro moonPhase (routed) — `web/packages/site/src/studies/moonCycleWasm.check.ts` — the eight places, the orbit arrow and the date's moon, line and caption anchor moved (moon_cycle.rs; 2,000 cases, 363,524 values, 0 differences); the discs and arcs (kit) and the words stay TS
- [x] ✅ **Moon year** — `web/src/features/studies/kinds/moonYear.ts` — site daylight (routed), site 49 (4901) — `web/packages/site/src/studies/moonYearWasm.check.ts`, `web/packages/site/src/daylightWasm.check.ts` — the sun curve and its wash, the full moons, the marked date, the distance curve, the apsides, the supermoons, the new moons and the month names moved (moon_year.rs; 400 years, 788,390 values, 0 differences); the label placement (needs text widths, which only the screen has), the axes' fixed ticks, the discs and the words stay TS; sunWash stays as the reference the check uses
- [x] ✅ **Soil profile** — `web/src/features/studies/kinds/soilProfile.ts` — site soilBoundaries (routed), site 51 (5101) — `web/packages/site/src/studies/soilProfileWasm.check.ts`, `web/packages/site/src/soilBoundariesWasm.check.ts` — the grass blades, the depth ticks, the water triangle and the name leaders moved (soil_column.rs; 1,200 columns, 1,752,784 values, 0 differences); the layer marks were already in Rust (site 40, op 4001, ground_hatch.rs, through patternSegs); the words, the layer fills (one polygon each), the label blocks and the labelCentres shared with groundBlock and groundSection stay TS
- [ ] ➖ **Study engine, driver and animation** — `web/src/features/studies/engine.ts`, `web/src/features/studies/animate.ts` — — — — driver, animateWindow, gallery, preview (canvas), agentTool; planFrames date loops are tiny
- [ ] ➖ **Sun study bar** — `web/src/features/sunstudy/sun.ts` — — — — tiny trig; bar.ts UI; record.ts writes its GIF through codecs (ported)

## Weak points

- Soil profile column (site 5101): a four-layer column of 120 mm with grass and the water table, TypeScript 0.00234 ms against module 0.00751, warm, best of 4. The copy of the points back out costs more than the arithmetic. Left as it is (parity first).
- Moon year (site 4901): a year with 1,461 distance points and the sun every 5 days, TypeScript 0.0230 ms against module 0.0369, warm, best of 4. The copy of the 1,461 pairs in costs more than the arithmetic. Left as it is (parity first).
- Moon cycle (site 4801): a diagram at 150 mm with the date marked, TypeScript 0.00068 ms against module 0.00240, warm, best of 4. The work is eleven numbers a place and the copy back costs more than the trigonometry. Left as it is (parity first).
- Sun path (site 4701): a diagram of 40 curves (the year's paths, the hour lines and the sun), TypeScript 0.1150 ms against module 0.1798, warm, best of 4. The module computes each curve's sun itself (its own maths, not sunCurves), and the arrays it hands back are copied into TypeScript points. Left as it is (parity first).
- Sun chart (site 4601): a chart of 21 tracks of 145 and 13 points with a skyline, TypeScript 0.1020 ms against module 0.1251, warm, best of 4. Each track is 145 sun positions; the copy of the pairs in and the points out costs what the arithmetic saves. Left as it is (parity first).
- Shadow tips (site 4501): a frame of 41 suns with a reach box, TypeScript 0.0038 ms against module 0.0041, warm, best of 4. The arithmetic is three shadows a sun; the copy in and the flat answer cost as much. Left as it is (parity first).
- Per frame, 120 frames each (2026-12-20): tide chart 12.1 ms and shadow plan 33.0 ms, nearly all inside astro.wasm
  (grid trace, batch sun and tide calls). The lever is in astro, or in not redrawing unchanged frames.
- Tide extremes (site 4301): a month of waters (60), TypeScript 0.0009 ms against module 0.0091, warm, best of 4. A regression: three typed arrays are built per span and the answer rebuilt into objects; the TypeScript loop is tiny. Left as it is (parity first); the lever is to pass the waters once per span, not per call.
- Tide shore (site 4201): a sloping beach, TypeScript 0.0010 ms against module 0.0014, warm, best of 4. Small arrays: the copy of nine numbers in and the points out costs more than the arithmetic.
- Tide label placement (site 4101): 12 labels on a 170 mm picture, TypeScript 0.106 ms against module 0.137, warm, best of 4. The scene (discs, boxes, dots, pull lines) crosses in full on every label, so the copy costs more than the search.
- Ground marks (site 4001): a dots column of 5,335 marks (60 by 200 mm at 2.4) 1.56 ms TypeScript against 0.34 module, warm, best of 4 (`groundHatchWasm.check.ts`). The module returns segments in a flat array that TypeScript rebuilds into objects, so the module's share is the decoding.
- Climate chart: 0.066 ms a frame against 0.050 (six input arrays cross per frame). Draw kit: an arc of 360 degrees per
  2,000 calls 11.8 ms against 10.4; bounds of 60 items 1.4 against 0.7.

## Notes
