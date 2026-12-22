# Pixel editing (raster)

Claimed by: the raster lane (the integration session works web/src/app/raster and the raster package; ask before taking lines). Its lane has been idle since 2026-12-20 with two unpushed commits (raster/rust/src/colour.rs, mask.rs and select/ops.ts). The last five lines (Colour modes, Pixel selection tools, Scripted pixel steps, Retouch and heal, Perspective crop) are also taken by the filter team rasterG (2026-12-21, new files only: rust/src/mode.rs and the rest, modules 36 to 40) and by the port-ledger session 2026-12-21, while that lane was idle.
Paths: `web/src/app/raster`
Crates: raster (op 1906 is render layers' unpremultiply, from the editor port; other numbers belong to the raster lane).
Filters (blur, noise, pixelate, stylize, distort, other) taken by the port-ledger session 2026-12-21 while the lane was idle; the other lines stay the lane's.

## Brief

Every line here that can run in Rust does (2026-12-22); the ➖ lines say why the rest stays TypeScript. What is worth doing now
is speed and memory: the notes under the items say what was measured, tried and left, and [SPEED.md](SPEED.md) and
[OFFENDERS.md](OFFENDERS.md) say where the time goes. Measure before changing anything.

## Items

- [x] ✅ **Blur filters** — `web/src/app/raster/filters/blur.ts` — raster ops 3001 to 3005 (module 30, `rust/src/filters_blur.rs`; Average, Motion, Radial, edge-aware Smart and Surface Blur, Edge Only and Overlay Edge) — `web/packages/raster/src/filters/blurWasm.check.ts` — 1,005 cases, 0 differences; 2048 × 2048: average 24 → 16 ms, motion 4612 → 2316, radial 2023 → 1089, edge-aware 3050 → 680 (r 3) and 3649 → 1018 (r 100), edge map 133 → 59 ms. Edge-aware (Smart Blur, Surface Blur) is faster than the TypeScript on the check's own input: radius 3 2645.6 against 679.6 ms and radius 100 3496.1 against 1018.3 (2048 × 2048, from the blur check's run, 2026-12-21); the edge map 190.5 against 94.4 in the same run
- [x] ✅ **Noise filters** — `web/src/app/raster/filters/noise.ts` — raster ops 3101 to 3105 (module 31, `rust/src/filters_noise.rs`; median, despeckle, dust, add noise, reduce noise) — `web/packages/raster/src/filters/noiseWasm.check.ts` — 1,003 cases, 0 differences; 2048 × 2048: median r 4 2319 → 1494 ms, despeckle 1813 → 837, dust 1979 → 1262, add noise 272 → 246, reduce noise 1984 → 3208 before the spatial table, now 1791 → 1734 (TypeScript → module, level; the range exp is what is left, a difference-keyed cache of it would be the next step)
- [x] ✅ **Pixelate filters** — `web/src/app/raster/filters/pixelate.ts` — raster ops 3201 to 3206 (module 32, `rust/src/filters_pixelate.rs`; Color Halftone, Crystallize, Fragment, Mezzotint, Mosaic, Pointillize; Facet is the median) — `web/packages/raster/src/filters/pixelateWasm.check.ts` — 1,225 cases, 0 differences; 2048 × 2048: halftone 649 → 468 ms, crystallize 401 → 205, fragment 206 → 83, mezzotint 39 → 19, mosaic 27 → 15, pointillize 872 → 240
- [x] ✅ **Stylize filters** — `web/src/app/raster/filters/stylize.ts` — raster ops 3301 to 3308 (module 33, `rust/src/filters_stylize.rs`; Diffuse, Emboss, Find Edges, Oil Paint, Solarize, Tiles, Trace Contour, Wind) — `web/packages/raster/src/filters/stylizeWasm.check.ts` — 1,825 cases, 0 differences; 2048 × 2048: diffuse 139 → 28 ms, emboss 34 → 30, find edges 340 → 145, oil paint 1197 → 432, solarize 42 → 10, tiles 49 → 39, trace contour 164 → 50, wind 209 → 115
- [x] ✅ **Distort filters** — `web/src/app/raster/filters/distort.ts` — raster ops 3401 to 3407 (module 34, `rust/src/filters_distort.rs`; Pinch, Polar Coordinates, Ripple, Spherize, Twirl, Wave, ZigZag; Wave's generator sums stay in TypeScript, O(generators × (w + h))) — `web/packages/raster/src/filters/distortWasm.check.ts` — 3,300 cases, 0 differences; 2048 × 2048: pinch 315 → 119 ms, polar 319 → 148, ripple 286 → 175, spherize 357 → 153, twirl 332 → 148, wave 338 → 252, zigzag 377 → 174
- [x] ✅ **Other filters** — `web/src/app/raster/filters/other.ts` — raster ops 3501 to 3505 (module 35, `rust/src/filters_other.rs`; Custom, High Pass combination (the blur is convolve's, routed already), HSB/HSL, Maximum and Minimum, Offset; the grid dialog stays in the editor) — `web/packages/raster/src/filters/otherWasm.check.ts` — 1,750 cases, 0 differences; 2048 × 2048: custom 678 → 313 ms, high pass r10 463 → 376, hsb 84 → 91 (level, see the line below), maximum square r5 1308 → 451, minimum round r5 6695 → 1842, offset wrap 63 → 44. HSB/HSL measured 2026-12-21: TypeScript 92.2 ms against 97.8 module (6% slower, level within 10%, after the fmod guard; the run was on a loaded machine); HSB was 129.6 against 165.8 in the same session before the guard
- [x] ✅ **Colour modes** — `web/src/app/raster/adjust/mode.ts` — raster op 3601 to 3603 (module 36, `rust/src/mode.rs`) — `web/packages/raster/src/adjust/modeWasm.check.ts` — the maths moved to `packages/raster/src/adjust/mode.ts`; the editor file re-exports it; 6,300 cases, 0 differences. Measured 2026-12-21 (2048 × 2048, one run): threshold 69.9 against 18.5 ms (TypeScript against module), pattern 76.3 against 23.2, halftone round 45.4 against 43.1 (faster now), indexed local 8 colours 466.9 against 161.7, indexed web diffusion 808.2 against 266.8, indexed uniform 2741.6 against 675.1; bitmap diffusion is still a Weak point below
- [ ] ➖ **Pixel selection tools** — `web/src/app/raster/select/tool.ts` — — — — tool state only: a pointer gesture, the target's read, the selection's op and the ants. Every pixel pass it makes is a package call (floodMask, the select ops' mask builders, quick and brush dabs, sampleOnGrid, feather, compositeRaster for Sample All Layers), so what is routed is routed in those packages' own lines. Its own loops are the picture pick and insideSelection's one lookup; 787 lines
- [x] ✅ **Scripted pixel steps** — `web/src/app/raster/scripted.ts` — raster op 3801 to 3803 (module 38, `rust/src/scripted.rs`) — `web/packages/raster/src/scriptedWasm.check.ts` — clearRaster (the alpha cut), alphaMask and countSelected moved to `packages/raster/src/scripted.ts`, 325 compared, 0 differences; strokeRaster's loop stays TypeScript but sends each path's dabs to the mode once (`dabAll`, one call for each stroke path), so its pixels are the routed modes' own lines; cropRaster is row copies of typed arrays (already native), and fillRaster and refineMask call package functions that are routed or left by their own lines
- [x] ✅ **Retouch and heal** — `web/src/app/raster/paint/retouchHeal.ts` — raster op 3701 to 3705 (module 37, `rust/src/retouch.rs`) — `web/packages/raster/src/paint/retouchHealWasm.check.ts` — the dab, Red Eye and mover passes move to `packages/raster/src/paint/retouchHeal.ts`; a dab goes to the module as the window it touches; healBlend and inpaint stay package calls; 1,614 compared, 0 differences. Measured 2026-12-21 (same check, 2048 × 2048, one run): spot stroke of 100 dabs of 50 px 9.9 against 9.1 ms (TypeScript against module; was 9.5 against 17.9), heal stroke 8.6 against 9.1 (was 10.9 against 28.9), Red Eye click 31.0 against 17.3 (was 40.3 against 21.7), movedMask 9.1 against 3.9, shiftedEdge 19.0 against 8.7. Two causes: the dab's tip weight took the engine's hypot for every pixel (now only a pixel in the band between the core and the radius, `tip_weight_xy` in paint_basic.rs), and the heal's cut and put copied the window element by element (now row copies)
- [x] ✅ **Paint modes** — `web/src/app/raster/paint/basic.ts` and the rest — raster ops 3901 to 3904 and the start picture held under ops 3905 and 3906 (module 39, `rust/src/paint_basic.rs` and `held_start.rs`, `web/packages/raster/src/paint/heldStart.ts`: Brush, Pencil, Color Replacement, Mixer Brush), 4001 to 4003 (module 40, `rust/src/paint_erase.rs`: Eraser, Background Eraser, Magic Eraser), 4101 to 4102 (module 41, `rust/src/paint_fill.rs`: Paint Bucket, Gradient), 4201 to 4202 (module 42, `rust/src/paint_retouch.rs`: Art History Brush, and the stamps Clone, Pattern and History) and 4301 to 4305 (module 43, `rust/src/paint_tone.rs`: Blur, Sharpen, Smudge, Dodge and Burn, Sponge) — `web/packages/raster/src/paint/basicStrokeWasm.check.ts` (375 batches, 0 differences), `web/packages/raster/src/paint/eraseStrokeWasm.check.ts` (300 strokes and clicks, 0 differences) and `web/packages/raster/src/paint/fillStrokeWasm.check.ts` (200 calls, 0 differences) — a move's or path's dabs go to the module in one call (`dabs` on the mode, `dabAll` in paint/stroke.ts; the Paint tool and the picture tool batch them); the retouch brushes are routed too: `web/packages/raster/src/paint/retouchStrokeWasm.check.ts` (375 batches: art history 75, clone 100, pattern 100, history 100; 0 differences in bytes, coverage, seed and dirty box) and `web/packages/raster/src/paint/toneStrokeWasm.check.ts` (400 batches: blur 75, sharpen 75, smudge 100, dodge 42, burn 33, sponge 75; 0 differences in bytes, coverage, carried colour and dirty box), each stroke's dabs in one call per move; the Pattern Stamp's tile is still made in TypeScript (`retouchPatterns.ts`, once per stroke); editor checks `paint/retouch.check.ts` and `paint/basic.check.ts` pass. Measured 2026-12-21 after the tip-weight band fix (these checks, 0 differences in every one, TypeScript ms against module ms, one call for the 100- or 2,000-dab drag, then moves of 3 dabs): brush 100 10.3 against 11.6 and moves 8.8 against 5.0, 2,000 dabs 131.0 against 53.1 (was 161.0 against 86.7); colour replace 100 3.7 against 3.9 (level) and moves 3.6 against 2.5, 2,000 dabs 67.5 against 19.2; mixer 100 4.5 against 4.8 (level) and moves 5.0 against 3.5, 2,000 dabs 49.0 against 35.1; Eraser 100 5.4 against 10.5 (one call, see Weak points) and moves 4.6 against 4.2, 2,000 dabs 72.7 against 37.4; Background Eraser 100 8.3 against 8.9 (level) and moves 8.5 against 4.5, 2,000 dabs 132.4 against 33.0; gradient (2048 × 2048, radial) 1288.6 against 345.5 ms; Paint Bucket click 24.4 against 19.4; Art History 100 864 against 330 and 2,000 dabs 17,099 against 8,101; Pattern Stamp 100 17.2 against 15.0, moves 16.5 against 11.2, 2,000 dabs 259 against 154; Blur tone moves 13.9 against 6.4, Sharpen 100 14.3 against 12.2, Smudge 100 6.6 against 5.8, Dodge 100 23.9 against 7.3 and moves 22.0 against 3.9, Clone moves 12.9 against 8.7; History brush moves 8.5 against 7.1 Brush and Pencil moves are held per stroke now (ops 3907, 3908, 3911, 3912: `rust/src/paint_stroke.rs`, `paint/heldStroke.ts`; checked by `heldStrokeWasm.check.ts`; the weak-points bullet below has the numbers).
- [x] ✅ **Perspective crop** — `web/src/app/raster/perspectiveCrop.ts` — raster op 1101 (module 11, `rust/src/perspective.rs`, through warpRaster; already in Rust) — `web/packages/raster/src/perspectiveWasm.check.ts` — the editor file is the tool, its shape and its UI; Apply's resample is warpRaster, routed before this session, so nothing new moved; 1,536 compared, 0 mismatches
- [x] ✅ **Render layers' unpremultiply** — `web/src/features/render/passes.ts` — raster op 1906 — `web/packages/raster/src/unpremultiplyWasm.check.ts` — 1,024 × 768 in 0.77 ms against 1.95

## Weak points

Measured 2026-12-21 on a machine shared with other sessions (the TypeScript numbers moved by up to 2x between runs, so each
gap is read within one run). A gap under 10% is read as level.
- Paint modes, brush and pencil moves and the one-call drag (2,048 by 2,048, Chromium 156, `scripts/wasm-browser-bench`, held
  strokes of rust/src/paint_stroke.rs, module 39 ops 3907 hold, 3908 drop, 3911 brush, 3912 pencil; measured 2026-12-22, best
  of five, the picture's TypeScript body against the routed call, a stroke held and warm). Brush (size 30, hardness 0): a move
  of 1 dab 19.4 against 25.1 µs (1.30 times; was 19.7 against 33.7, 1.72); 3 dabs 61.6 against 71.6 (1.16; was 1.23); 8 dabs
  166.1 against 187.9 (1.13; was 1.19); one call of 100 dabs 2.00 against 2.38 ms (1.19; was 1.90 against 8.40, 4.2). Pencil
  (size 3, hard): a move of 1 dab 0.45 against 6.45 µs, 3 dabs 0.80 against 5.00, 8 dabs 2.10 against 4.20; 100 dabs 0.040
  against 0.040 ms. Not within 10% yet. Causes, from the split: (1) the module's `js::hypot2` is an import, one crossing a band
  pixel (about 3 to 4 ns on each of a dab's ~700), and the TypeScript pays Math.hypot the same way: a brush dab is about 6 µs of
  hypot in either; (2) a call's fixed cost through the bridge (about 3 µs for the message and the answer object) plus the
  TypeScript's write-back of each dab's box, which is per row, is what a small move pays on top; a pencil dab of size 3 is
  under a microsecond of arithmetic, so the bridge's fixed cost is the whole gap. The session took the copies out: a drag call
  now copies 0.77 MB (the raster and cover of its 100 boxes) against eight copies of its 10.4 MB window before, and a move copies
  a few KB. Memory: while a stroke is held the module keeps its working picture (4 bytes a pixel) and cover (4 bytes a pixel)
  next to the start picture: 33.5 MB at 2,048², dropped at the release (mode.end) or when the picture is collected. The
  window path still serves the first moves until the stroke's window traffic has cut the picture's bytes, so a click is
  unchanged. A module restart mid-stroke answers -1 and the stroke is held again from the TypeScript's own picture and cover
  (heldStrokeWasm.check.ts restarts the module on a stroke's middle move). Checks: `heldStrokeWasm.check.ts` (18 strokes, 2,720
  moves, 2,567 of them held, every byte, the coverage and the dirty box compared after every move, 0 differences, with masks, every
  blend mode, outside and non-finite dabs, and three restarts); basicStrokeWasm.check.ts and the editor's basic and retouch
  checks still pass. Not done: Eraser, Clone, Blur, Sponge and the other modes on this shape. They reach the same per-call floor
  on small moves; their per-pixel work (clone's window copies, blur's sums) is untried.
- Window-path brushes, per move (team retouch, 2026-12-22; Node, `scratchpad/retouch/bench.mts`: 4,096 × 4,096, 60 moves a stroke
  × 3 strokes, dabs a quarter of the tip apart, one move about two dabs; median ms per move, module against TypeScript, worst
  module, and MB across the module boundary per move, median). Size 50: every brush under 0.3 ms, left alone.
  Size 300 (module median / worst; TypeScript median): Eraser 3.9 / 5.7; 4.2. Clone 5.4 / 8.3; 9.9. Blur 5.6 / 8.5; 10.1.
  Sharpen 6.6 / 11.3; 10.6. Smudge 3.7 / 5.6; 6.4. Dodge 3.9 / 5.8; 28.4. Burn 4.0 / 6.4; 30.9. Sponge 5.4 / 8.2; 5.8.
  Size 800: Eraser 26.4 / 44.9; 31.3. Clone 37.2 / 56.0; 69.0. Blur 39.2 / 67.0; 71.2. Sharpen 49.3 / 84.3; 74.3.
  Smudge 25.6 / 38.9; 52.5. Dodge 27.5 / 42.0; 201.7. Burn 26.9 / 41.4; 210.2. Sponge 38.3 / 71.6; 41.3.
  MB a move, size 800: Eraser 14.1, Clone 17.1, the tone brushes 6.6 to 7.1. Size 300: 1.0 to 3.0.
  Where the time goes (size 800, Eraser): 25 of 26 ms is inside the module call. The window copies are 1 to 3 ms of it
  (a call of an off-picture dab on a 1,650² window: 1.1 ms blur, 2.3 ms eraser). The rest is the pixels. At hardness 0 (the
  default) every pixel of a round tip asks the engine for its hypot (`js_hypot2` is `Math.hypot`, one crossing a pixel):
  at hardness 100 the same stroke is 8.5 ms, so about 18 ms of the 27 is those crossings.
  Blur and Sharpen: the 3 × 3 average was the next cost (9 reads and float adds a pixel). Done: whole-number sums, one
  divide (`paint_tone.rs` average_at, module 43): Blur 300 5.6 → 4.5, 800 39.2 → 30.5; Sharpen 300 6.6 → 5.4, 800 49.3 →
  39.9 (the machine was shared: the TypeScript moved 71 → 62 ms in the same runs). toneStrokeWasm.check.ts: 400 batches,
  0 differences in bytes, coverage, carried colour and dirty box; plus a module restart after batch 4 of an 8-batch stroke
  for all five stroked brushes (Blur and Sharpen send the start picture by key before and after, so the -1 and the hold
  again run; 0 differences). A planted green-channel fault in average_at fails 62 comparisons, then is reverted.
  Open, the largest cost and not in this team's files: the engine's Math.hypot, one call a band pixel. In a plain Node loop
  it costs 20.6 ms a million calls, against 10.0 for sqrt(x² + y²) and 18.2 for the two-argument V8 formula that
  `js::hypot` in format's Rust uses (0 differences from Math.hypot in 10 million random pairs, Node). A batched import would
  not remove that cost, so it is not the fix. The fix is Rust that computes that formula in the module, which is exact on
  V8 and may differ in the last bit in JavaScriptCore (format's js.rs keeps the engine call for that reason). That is a
  decision for the lead, across every tip-weight brush (Brush, Pencil, Eraser, Clone, Blur, Dodge, Sponge). Smudge's carry
  is a float, so it needs the exact weight whatever the route.
- Paint modes, the window path's other copies (colour replace, mixer, erasers, retouch, tone): unchanged, the window path
  of the 2026-12-21 pass. Their one-call drags are copy-bound as before.

## Resolved weak points

- Colour modes, bitmap diffusion (`mode.rs` op 3601 with kind 2, Floyd–Steinberg on a Float32 luminosity plane), measured
  2026-12-21: `modeWasm.check.ts` at 2,048² TypeScript 42.8 ms, module 52.4 ms (the check's own run before: 38.7 against 45.3);
  the bench at 4,096² TypeScript 158.7 ms, module 173.9 ms (about 10% over). A threshold call (op 3601 kind 0, a trivial loop)
  at 4,096² costs 132.7 ms in the module against 134.4 ms in TypeScript: the crossing is most of the module's time, not the
  loop. Tried earlier and reverted (no gain): the error carried in a register, the rows split, a greys-only answer (op 3604).
  Not tried this pass: writing the input straight into `wasm.room`. The input is already one copy into the module (the message's
  holes), so `room` would not remove a copy; what would remove one is reading the answer out of module memory, which the
  bridge's answer read does not do (it copies the 67 MB answer into a fresh array, then `dst.data.set` copies it again). That
  needs a change to `format/src/wasm.ts` (the lead owns the bridge). Open: about 10% over, crossing-bound.
  Pass 2026-12-21 (lead): the bridge now has `DecodeOptions.into` (an answer that is one typed array of the destination's
  size is copied once, from module memory into it), mode.ts passes dst's bytes as `into`, and mode.rs takes the destination's
  bytes over instead of copying them (`dst.to_vec()`, a 16 MB copy at 2,048²). `modeWasm.check.ts`: 6,300 compared, 0
  differences, every answer went straight into the destination; diffusion at 2,048² TypeScript 39.3 ms, module 43.5 ms
  (1.11×; was 1.15×). A row-by-row rewrite of the loop on slices gave nothing (44.8 ms; the loop is bound by its chain of f32
  to f64 conversions, as V8's is) and was reverted. What is left is the picture crossing in (source and destination, 32 MB at
  2,048²): threshold, a trivial loop, costs 11.7 ms in the module. Open, just over the bar; the way down is a picture held in
  the module between passes. Halftone (op 3602) gained the same: 32.9 ms against 33.7 (was 37.5 against 33.0).
  Pass 2026-12-21 (analysis, no code change):
  At 2,048 by 2,048: the luminosity plane is already built in Rust from the source (mode.rs `diffusion`), so the plane
  does not cross. What crosses is the source (16.8 MB), dst's bytes (16.8 MB: they are an input only for their alpha, which
  the answer keeps), and the answer (into dst, once). Sending alpha alone needs a 4 M-pixel scan in TypeScript, which costs
  about what the copy saves. A held picture gains nothing on a single pass. Open, 1.11 times.
  Resolved 2026-12-21 (lead), measured in Chromium 156 (`web/scripts/wasm-browser-bench`, best of four, 2,048 by 2,048, the
  routed call against the TypeScript, 0 bytes different): diffusion 69.4 against 75.7 ms (0.92 times); in the same run
  threshold 49.6 against 50.4, halftone 50.4 against 52.1, indexed web diffusion 132.0 against 222.7 ms.

- Paint modes, Pencil (`paint_basic.rs` op 3902), the 3-dab move over a 52 × 52 window (the bench of `pencilDabs` against
  `pencilDabsTs`, 2,000 moves, best of seven, 2026-12-21, the same machine state): TypeScript 31.6 and 31.7 µs, module 26.2 and
  26.9 µs (27.9 µs in a third run, against 32.5): level or faster. The start picture is held (its window is cut in the module,
  the call sends a key), and the module's Rust copies of the window's inputs are taken over, not copied (`batch_with` takes its
  inputs). The cover still crosses. Before: 26.5 µs against 16.9 µs.
- Paint modes, Magic Eraser click over the whole picture: TypeScript 15.1 ms, module 15.0 ms in the check (was 15.0 against 23.0);
  level, the start picture is cut from the held copy like the other erasers.

## Notes

Which raster package functions already have Rust is in [web/packages/RUST.md](../../web/packages/RUST.md).

The two Weak points that the brief named under psd (the physical sky, the HDR scanline) are not raster: the sky is astro (module 5, its trig through
the js:: helpers) and the HDR scanline is geom 42 (`docs/port/render.md`). psd embeds raster and was rebuilt after the raster changes (`npx tsx scripts/rust.ts check` passes).
