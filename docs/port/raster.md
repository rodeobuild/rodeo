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

- [x] ✅ **Blur filters** — `web/src/app/raster/filters/blur.ts` — raster ops 3001 to 3005 (module 30, `rust/src/filters_blur.rs`; Average, Motion, Radial, edge-aware Smart and Surface Blur, Edge Only and Overlay Edge) — `web/packages/raster/src/filters/blurWasm.check.ts` — 1,005 cases, 0 differences; 2048 × 2048: average 24 → 16 ms, motion 4612 → 2316, radial 2023 → 1089, edge-aware 3050 → 4981 (r 3) and 3649 → 5818 (r 100), edge map 133 → 59 ms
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

- Paint modes, basic (2048 × 2048, warm, best of two; TypeScript ms against module ms): a 100-dab drag in one call brush
  10.1 against 94.5, pencil 1.0 against 80.7, colour replace 3.7 against 74.2, mixer 4.7 against 73.1; in moves of 3 dabs
  brush 8.9 against 10.3, pencil 0.7 against 3.6, colour replace 4.6 against 8.1, mixer 5.5 against 7.7. A 2,000-dab drag in
  one call: brush 130.8 against 150.1, pencil 4.5 against 84.1, colour replace 68.8 against 132.5, mixer 48.8 against 115.5;
  in moves of 3: brush 130.0 against 103.5 (routed and faster), pencil 4.5 against 11.6, colour replace 68.9 against 93.3,
  mixer 50.7 against 73.7. One call over a whole drag copies its window (about 1,660 px square here) in and out, which the
  TypeScript never copies; the moves are small. Pencil and colour replace stay routed for parity. Next: keep the cover and
  the picture's window in the module between a stroke's moves, and copy only the arrays a mode reads.
- Paint modes, erase (same drag; TypeScript ms against module ms): Eraser, one call for 100 dabs 5.8 against 98.4, in moves
  of 3 dabs 4.7 against 9.1; 2,000 dabs one call 71.9 against 141.6, moves 71.6 against 95.5. Background Eraser 100 dabs one
  call 7.9 against 97.3, moves 8.2 against 10.7; 2,000 dabs one call 136.5 against 156.8, moves 132.3 against 106.9 (faster
  in moves). Magic Eraser click over the whole 2048 × 2048 picture: 14.7 against 140.7. Both sides run the flood in the
  module (701); the module side also copies the whole picture and its mask in and out for one click, and the TypeScript
  body loops over the mask in place. Parity first: stays routed; next, a click's loop over the mask in the module without
  the copies, if the copies are the cost.
- Paint modes, fill (2048 × 2048, same warm run): Gradient, radial over the whole picture, TypeScript 1158.9 ms against module
  284.7 ms (faster). Paint Bucket click (tolerance 32, contiguous), TypeScript 14.8 ms against module 78.6 ms (slower: the
  module copies the whole picture in and out and the flood's mask with it, for a fill that touches a small region). Next for
  the bucket: copy only the window the flood reaches, not the whole picture.


- Paint modes, retouch (2048 × 2048, warm, best of two in the check; TypeScript ms against module ms, one call for the whole drag, then moves of 3 dabs): Art History, 100 dabs 892.9 against 603.8 and in moves 927.4 against 518.6; 2,000 dabs 16771.8 against 9432.6 (routed, faster). Clone Stamp, 100 dabs 10.4 against 121.1 (slower) and moves 10.8 against 14.2; 2,000 dabs 155.2 against 180.0 and moves 156.7 against 119.5. Pattern Stamp, 100 dabs 17.1 against 110.1 and moves 16.5 against 16.5; 2,000 dabs 260.8 against 254.0 and moves 264.4 against 202.4. History Brush, 100 dabs 7.6 against 119.3 and moves 7.0 against 12.6; 2,000 dabs 111.9 against 175.6 and moves 114.9 against 115.3. Blur, 100 dabs 8.2 against 58.3 and moves 6.9 against 8.2; 2,000 dabs 111.8 against 126.3. Sharpen, 100 dabs 7.3 against 55.2 and moves 7.2 against 8.4; 2,000 dabs 144.2 against 167.6. Smudge, 100 dabs 4.3 against 52.9 and moves 5.6 against 6.6; 2,000 dabs 73.6 against 107.2. Dodge, 100 dabs 15.8 against 53.7 and moves 17.3 against 7.2; 2,000 dabs 330.2 against 139.4 and moves 331.6 against 109.6. Sponge, 100 dabs 4.0 against 54.4 and moves 4.9 against 7.9; 2,000 dabs 69.4 against 126.5 and moves 70.9 against 98.3. The one-call 100-dab strokes are slower because each call copies its window (about 1,700 pixels square for a drag across the picture) into and out of the module, and the tone brushes copy the start picture and the cover too although most of them never read them; the TypeScript dab is only 4 to 18 ms there. The stamps' clone and history calls copy the source window as well. Parity first: all stay routed. Next: copy only the arrays a mode reads (smudge, dodge, sponge do not read the start picture; only the stamps need the cover), and copy the source window once per stroke, not per move.
- Colour modes, 2048 × 2048, TypeScript ms against module ms (warm, best of two): Bitmap diffusion 37.8 against 45.5 (the
  Float32 plane rounded on every store, and a Vec per call, not yet tuned); halftone 31.9 against 32.0 (level, not tuned); threshold 42.8 against 13.7; pattern 59.5 against 17.7; indexed local 8 colours 279 against 115; indexed
  web diffusion 426 against 93; indexed uniform 64 pattern 1256 against 448.
- Retouch and heal, 2048 × 2048, warm, best of two: a 100-dab spot stroke of 50 px 9.5 ms TypeScript against 17.9 module,
  a 100-dab heal stroke 10.9 against 28.9 (each dab crosses its window and comes back: about 0.1 to 0.2 ms of call and
  copy a dab, more than the TypeScript's own dab); Red Eye click 40.3 against 21.7, movedMask 11.6 against 5.2,
  shiftedEdge 23.3 against 10.0. The dab routes stay on for parity; a larger batch of dabs per call is the next step.

- Blur, edge-aware (Smart Blur normal, Surface Blur, `edgeAwareBlur`, op 3004): the module is slower than the TypeScript,
  2048 × 2048 at radius 3 1.6 times (4981 ms against 3050) and at radius 100 1.6 times (5818 against 3649). Cause not yet
  profiled: the inner loop calls `js::max` (NaN-aware) on four differences and takes `clamp_int` indexes with `as usize`
  per neighbour. Parity first: left as it is; next, a native profile and a `f64::max` version that keeps NaN behaviour.
- Noise, reduce noise (`reduceNoise`, op 3105): the module is 1.6 times slower (3208 ms against 1984 at 2048 × 2048).
  Likely cause: `js::exp` is an engine call for each of the 50 bilateral weights per pixel. Next: the 25 spatial weights
  (`exp(-(i²+j²)/8)`) as a table computed once (the same values), and the range weights in a native profile.
- Other, HSB/HSL (`hsb`, op 3503): the module is level with the TypeScript (91 against 84 ms at 2048 × 2048). Likely the
  `js::max`/`js::min` calls on the three channels and the f64 divisions; a native profile before any change.

## Notes

Which raster package functions already have Rust is in [web/packages/RUST.md](../../web/packages/RUST.md).
