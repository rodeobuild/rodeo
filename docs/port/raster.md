# Pixel editing (raster)

Claimed by: the raster lane (the integration session works web/src/app/raster and the raster package; ask before taking lines). Its lane has been idle since 2026-12-20 with two unpushed commits (raster/rust/src/colour.rs, mask.rs and select/ops.ts). The last five lines (Colour modes, Pixel selection tools, Scripted pixel steps, Retouch and heal, Perspective crop) are also taken by the filter team rasterG (2026-12-21, new files only: rust/src/mode.rs and the rest, modules 36 to 40) and by the port-ledger session 2026-12-21, while that lane was idle.
Paths: `web/src/app/raster`
Crates: raster (op 1906 is render layers' unpremultiply, from the editor port; other numbers belong to the raster lane).
Filters (blur, noise, pixelate, stylize, distort, other) taken by the port-ledger session 2026-12-21 while the lane was idle; the other lines stay the lane's.

## Brief

The Modify › Bitmap filters and tools still do their pixel loops in the editor: they import only the raster package's
types. Each filter is a per-pixel pass over the whole picture, run on Apply and on every preview step, so these are
heavy and plain: typed arrays in and out, no session. Start with the filters (blur, noise, pixelate, stylize,
distort, other), then the selection and retouch tools.

## Items

- [x] ✅ **Blur filters** — `web/src/app/raster/filters/blur.ts` — raster ops 3001 to 3005 (module 30, `rust/src/filters_blur.rs`; Average, Motion, Radial, edge-aware Smart and Surface Blur, Edge Only and Overlay Edge) — `web/packages/raster/src/filters/blurWasm.check.ts` — 1,005 cases, 0 differences; 2048 × 2048: average 24 → 16 ms, motion 4612 → 2316, radial 2023 → 1089, edge-aware 3050 → 680 (r 3) and 3649 → 1018 (r 100), edge map 133 → 59 ms
- [x] ✅ **Noise filters** — `web/src/app/raster/filters/noise.ts` — raster ops 3101 to 3105 (module 31, `rust/src/filters_noise.rs`; median, despeckle, dust, add noise, reduce noise) — `web/packages/raster/src/filters/noiseWasm.check.ts` — 1,003 cases, 0 differences; 2048 × 2048: median r 4 2319 → 1494 ms, despeckle 1813 → 837, dust 1979 → 1262, add noise 272 → 246, reduce noise 1984 → 3208 (slower, see Weak points)
- [x] ✅ **Pixelate filters** — `web/src/app/raster/filters/pixelate.ts` — raster ops 3201 to 3206 (module 32, `rust/src/filters_pixelate.rs`; Color Halftone, Crystallize, Fragment, Mezzotint, Mosaic, Pointillize; Facet is the median) — `web/packages/raster/src/filters/pixelateWasm.check.ts` — 1,225 cases, 0 differences; 2048 × 2048: halftone 649 → 468 ms, crystallize 401 → 205, fragment 206 → 83, mezzotint 39 → 19, mosaic 27 → 15, pointillize 872 → 240
- [x] ✅ **Stylize filters** — `web/src/app/raster/filters/stylize.ts` — raster ops 3301 to 3308 (module 33, `rust/src/filters_stylize.rs`; Diffuse, Emboss, Find Edges, Oil Paint, Solarize, Tiles, Trace Contour, Wind) — `web/packages/raster/src/filters/stylizeWasm.check.ts` — 1,825 cases, 0 differences; 2048 × 2048: diffuse 139 → 28 ms, emboss 34 → 30, find edges 340 → 145, oil paint 1197 → 432, solarize 42 → 10, tiles 49 → 39, trace contour 164 → 50, wind 209 → 115
- [x] ✅ **Distort filters** — `web/src/app/raster/filters/distort.ts` — raster ops 3401 to 3407 (module 34, `rust/src/filters_distort.rs`; Pinch, Polar Coordinates, Ripple, Spherize, Twirl, Wave, ZigZag; Wave's generator sums stay in TypeScript, O(generators × (w + h))) — `web/packages/raster/src/filters/distortWasm.check.ts` — 3,300 cases, 0 differences; 2048 × 2048: pinch 315 → 119 ms, polar 319 → 148, ripple 286 → 175, spherize 357 → 153, twirl 332 → 148, wave 338 → 252, zigzag 377 → 174
- [x] ✅ **Other filters** — `web/src/app/raster/filters/other.ts` — raster ops 3501 to 3505 (module 35, `rust/src/filters_other.rs`; Custom, High Pass combination (the blur is convolve's, routed already), HSB/HSL, Maximum and Minimum, Offset; the grid dialog stays in the editor) — `web/packages/raster/src/filters/otherWasm.check.ts` — 1,750 cases, 0 differences; 2048 × 2048: custom 678 → 313 ms, high pass r10 463 → 376, hsb 84 → 91 (slower, see Weak points), maximum square r5 1308 → 451, minimum round r5 6695 → 1842, offset wrap 63 → 44
- [x] ✅ **Colour modes** — `web/src/app/raster/adjust/mode.ts` — raster op 3601 to 3603 (module 36, `rust/src/mode.rs`) — `web/packages/raster/src/adjust/modeWasm.check.ts` — the maths moved to `packages/raster/src/adjust/mode.ts`; the editor file re-exports it; 6,300 cases, 0 differences
- [ ] ➖ **Pixel selection tools** — `web/src/app/raster/select/tool.ts` — — — — tool state only: a pointer gesture, the target's read, the selection's op and the ants. Every pixel pass it makes is a package call (floodMask, the select ops' mask builders, quick and brush dabs, sampleOnGrid, feather, compositeRaster for Sample All Layers), so what is routed is routed in those packages' own lines. Its own loops are the picture pick and insideSelection's one lookup; 787 lines
- [x] ✅ **Scripted pixel steps** — `web/src/app/raster/scripted.ts` — raster op 3801 to 3803 (module 38, `rust/src/scripted.rs`) — `web/packages/raster/src/scriptedWasm.check.ts` — clearRaster (the alpha cut), alphaMask and countSelected moved to `packages/raster/src/scripted.ts`, 325 compared, 0 differences; strokeRaster's loop stays TypeScript but sends each path's dabs to the mode once (`dabAll`, one call for each stroke path), so its pixels are the routed modes' own lines; cropRaster is row copies of typed arrays (already native), and fillRaster and refineMask call package functions that are routed or left by their own lines
- [x] ✅ **Retouch and heal** — `web/src/app/raster/paint/retouchHeal.ts` — raster op 3701 to 3705 (module 37, `rust/src/retouch.rs`) — `web/packages/raster/src/paint/retouchHealWasm.check.ts` — the dab, Red Eye and mover passes move to `packages/raster/src/paint/retouchHeal.ts`; a dab goes to the module as the window it touches; healBlend and inpaint stay package calls; 1,614 compared, 0 differences
- [x] ✅ **Paint modes** — `web/src/app/raster/paint/basic.ts` and the rest — raster ops 3901 to 3904 (module 39, `rust/src/paint_basic.rs`: Brush, Pencil, Color Replacement, Mixer Brush), 4001 to 4003 (module 40, `rust/src/paint_erase.rs`: Eraser, Background Eraser, Magic Eraser), 4101 to 4102 (module 41, `rust/src/paint_fill.rs`: Paint Bucket, Gradient), 4201 to 4202 (module 42, `rust/src/paint_retouch.rs`: Art History Brush, and the stamps Clone, Pattern and History) and 4301 to 4305 (module 43, `rust/src/paint_tone.rs`: Blur, Sharpen, Smudge, Dodge and Burn, Sponge) — `web/packages/raster/src/paint/basicStrokeWasm.check.ts` (375 batches, 0 differences), `web/packages/raster/src/paint/eraseStrokeWasm.check.ts` (300 strokes and clicks, 0 differences) and `web/packages/raster/src/paint/fillStrokeWasm.check.ts` (200 calls, 0 differences) — a move's or path's dabs go to the module in one call (`dabs` on the mode, `dabAll` in paint/stroke.ts; the Paint tool and the picture tool batch them); the retouch brushes are routed too: `web/packages/raster/src/paint/retouchStrokeWasm.check.ts` (375 batches: art history 75, clone 100, pattern 100, history 100; 0 differences in bytes, coverage, seed and dirty box) and `web/packages/raster/src/paint/toneStrokeWasm.check.ts` (400 batches: blur 75, sharpen 75, smudge 100, dodge 42, burn 33, sponge 75; 0 differences in bytes, coverage, carried colour and dirty box), each stroke's dabs in one call per move; the Pattern Stamp's tile is still made in TypeScript (`retouchPatterns.ts`, once per stroke); editor checks `paint/retouch.check.ts` and `paint/basic.check.ts` pass
- [x] ✅ **Perspective crop** — `web/src/app/raster/perspectiveCrop.ts` — raster op 1101 (module 11, `rust/src/perspective.rs`, through warpRaster; already in Rust) — `web/packages/raster/src/perspectiveWasm.check.ts` — the editor file is the tool, its shape and its UI; Apply's resample is warpRaster, routed before this session, so nothing new moved; 1,536 compared, 0 mismatches
- [x] ✅ **Render layers' unpremultiply** — `web/src/features/render/passes.ts` — raster op 1906 — `web/packages/raster/src/unpremultiplyWasm.check.ts` — 1,024 × 768 in 0.77 ms against 1.95

## Weak points

- Paint modes, basic (2048 × 2048, one call per 100-dab or 2,000-dab drag, then moves of 3 dabs; TypeScript ms against module ms, the
  paint check's run after the window copy became a row copy and the modes that do not read the start picture stopped sending it):
  brush 100 dabs 8.9 against 11.9 and moves 7.8 against 5.5; 2,000 dabs 129.7 against 70.7 and moves 130.5 against 78.6 (routed,
  faster); pencil 100 dabs 0.9 against 5.5 and moves 0.8 against 2.2; 2,000 dabs 4.5 against 8.7 and moves 4.6 against 9.9; colour
  replace 100 dabs 4.4 against 5.7 and moves 3.8 against 4.4; 2,000 dabs 67.8 against 61.7; mixer 100 dabs 4.7 against 5.6 and
  moves 5.6 against 3.9; 2,000 dabs 51.2 against 44.8. Before the copy change one 100-dab call was 10.1 against 94.5 and pencil
  1.0 against 80.7: each call copied its window element by element, which cost more than the dabs. Pencil stays routed for
  parity; the remaining gap is its small window copy, and the 100-dab brush (one call's copy of the window).
- Paint modes, erase (same drag; TypeScript ms against module ms): Eraser, one call for 100 dabs 6.0 against 11.7, in moves of
  3 dabs 4.6 against 4.8; 2,000 dabs one call 70.8 against 54.8, moves 71.2 against 64.0. Background Eraser 100 dabs one call 8.6
  against 12.1, moves 8.4 against 5.5; 2,000 dabs one call 128.5 against 68.6, moves 127.7 against 75.5. Magic Eraser click over
  the whole 2048 × 2048 picture: 14.6 against 13.9 (was 140.7 in the module against 14.7 in TypeScript before the window copy became a row copy; the module now
  wins). The eraser's 100-dab one-call case is still a little behind on its window copy.
- Paint modes, fill (2048 × 2048, same run): Gradient, radial over the whole picture, TypeScript 1186.4 ms against module
  223.9 ms (faster). Paint Bucket click (tolerance 32, contiguous), TypeScript 15.0 ms against module 14.2 ms (was 78.6 ms: the
  module copied the whole picture in and out for a fill that touches a small region; with a row copy of the window it now
  matches the TypeScript, so it is routed without a Weak point).

- Paint modes, retouch and tone (2048 × 2048, one run of the checks; TypeScript ms against module ms, one call for the whole
  drag, then moves of 3 dabs). Stamps: Art History, 100 dabs 826.5 against 440.3 and moves 807.6 against 445.2; 2,000 dabs
  15892.6 against 8892.2 (routed, faster). Clone Stamp, 100 dabs 9.1 against 9.9 and moves 9.3 against 6.1; 2,000 dabs 152.0
  against 79.7. Pattern Stamp, 100 dabs 14.0 against 13.3 and moves 14.1 against 10.1; 2,000 dabs 250.3 against 169.0. History
  Brush, 100 dabs 6.0 against 9.4 and moves 5.9 against 5.5; 2,000 dabs 110.6 against 77.2. Tone brushes: Blur, 100 dabs 6.0
  against 10.6 and moves 6.4 against 5.0; 2,000 dabs 110.7 against 75.6. Sharpen, 100 dabs 6.4 against 6.6; 2,000 dabs 138.1
  against 113.2. Smudge, 100 dabs 3.9 against 4.5; 2,000 dabs 69.6 against 51.7. Dodge, 100 dabs 14.9 against 5.3 and moves 14.8
  against 4.2; 2,000 dabs 307.5 against 80.9. Sponge, 100 dabs 3.7 against 5.7; 2,000 dabs 64.6 against 69.6. Before this pass one
  100-dab call was 52 to 121 ms in the module against 4 to 17 ms in TypeScript: each call copied its window in and out
  element by element, and the tone brushes copied the start picture and the cover too. Now the copies are row copies, and the
  smudge, dodge and sponge calls send no start picture (they never read it). The stamps' clone and history calls still copy
  their source window each move; the next step is one copy per stroke, and the Pattern Stamp's tile is still made in TypeScript.
- Colour modes, 2048 × 2048, TypeScript ms against module ms (warm, best of two): Bitmap diffusion 37.8 against 45.5 (the
  Float32 plane rounded on every store, and a Vec per call, not yet tuned); halftone 31.9 against 32.0 (level, not tuned); threshold 42.8 against 13.7; pattern 59.5 against 17.7; indexed local 8 colours 279 against 115; indexed
  web diffusion 426 against 93; indexed uniform 64 pattern 1256 against 448.
- Retouch and heal, 2048 × 2048, warm, best of two: a 100-dab spot stroke of 50 px 9.5 ms TypeScript against 17.9 module,
  a 100-dab heal stroke 10.9 against 28.9 (each dab crosses its window and comes back: about 0.1 to 0.2 ms of call and
  copy a dab, more than the TypeScript's own dab); Red Eye click 40.3 against 21.7, movedMask 11.6 against 5.2,
  shiftedEdge 23.3 against 10.0. The dab routes stay on for parity; a larger batch of dabs per call is the next step.

- Blur, edge-aware (Smart Blur normal, Surface Blur, `edgeAwareBlur`, op 3004): one run of the blur check, 2048 × 2048,
  TypeScript ms against module ms: radius 3 2645.6 against 679.6 and radius 100 (quality 2) 3496.1 against 1018.3 (it was 3050
  against 4212 and 3649 against 5381 before). The module now works out the neighbours' offsets and clamped columns once, and
  runs the same sums in the same order with no NaN test on the colour differences (whole numbers, never NaN); the general loop
  stays for a fractional or NaN radius or quality. The module is now the faster side, so this is no longer a Weak point.
- Noise, reduce noise (`reduceNoise`, op 3105): the module is 1.6 times slower (3208 ms against 1984 at 2048 × 2048).
  Likely cause: `js::exp` is an engine call for each of the 50 bilateral weights per pixel. Next: the 25 spatial weights
  (`exp(-(i²+j²)/8)`) as a table computed once (the same values), and the range weights in a native profile.
- Other, HSB/HSL (`hsb`, op 3503): the module is level with the TypeScript (91 against 84 ms at 2048 × 2048). Likely the
  `js::max`/`js::min` calls on the three channels and the f64 divisions; a native profile before any change.

## Notes

Which raster package functions already have Rust is in [web/packages/RUST.md](../../web/packages/RUST.md).
