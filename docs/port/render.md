# Render, movies and pictures

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/features/render`
Crates: geom (22 panorama, 23 camera paths, render build, BVH, pack faces), astro (5 sky), raster (1906 unpremultiply).

## Brief

The heavy render maths (BVH, scene build, sky, panorama, camera paths) is in Rust. Left: the HDR encoder (a per-pixel
pass on every HDR still), the scene build's per-triangle owner loop and per-vertex UVs, the pack job's face gather,
and the camera set-up for spins and movies. Start with the HDR encoder and the scene build loops.

## Items

- [x] ✅ **HDR encoder** — `web/src/features/render/hdr.ts` — geom 42 (4201) — `web/packages/geom/src/hdrScanlineWasm.check.ts` (and the feature's `web/src/features/render/hdr.check.ts`) — rgbe and encodeChannel now one scanline call (HdrWriter.row); the header and Blob stay in TypeScript
- [x] ✅ **Scene build triangle owners** — `web/src/features/render/sceneBuilder.ts` — geom renderBuild (compactCopy, libraryAttributesOf 8602, runsOfTriangles, slopingOf 8603), geom 86 op 8605 firstRuns (trianglesOwners' numbering; `web/packages/geom/src/firstRunsWasm.check.ts`: 3,000 run lists, 1,488,349 triangles, 0 differences) — `web/packages/geom/src/renderBuildWasm.check.ts` — libraryAttributes is read in full now: its per-vertex UV and tangents are libraryAttributesOf (8602, routed); what is left in TS is the THREE.BufferAttribute set-up (setAttribute of the two arrays), glue, not maths
- [x] ✅ **Pack job face gather** — `web/src/features/render/pack.ts` — geom packFaces remapFaces (3101), gatherCorners (3102) — `web/packages/geom/src/gatherCornersWasm.check.ts` (3,000 cases, 0 differences; 200,000 corners TS 3.1 ms, module 3.6 ms), `web/packages/geom/src/packFacesWasm.check.ts` passes — the interleaved attributes keep the getter loop in pack.ts (gatherCornersByGetters), as the same numbers
- [x] ✅ **Camera paths: spin and fit** — `web/src/features/render/animationPath.ts` — geom 23 (2301–2315; spinPath 2314, fitDistance 2315, spinSetup 2316) — `web/packages/geom/src/spinFitWasm.check.ts`, `web/packages/geom/src/animationPathWasm.check.ts`, `web/packages/geom/src/spinSetupWasm.check.ts` (4,000 cases, 0 differences; 20,000 calls TS 10.9 ms, module 26.9 ms), `web/src/features/render/animationPath.check.ts` — spin and fit moved to geom. ➖ the keyframe edits (addKeyframe, deleteKeyframe, setKeyframe) stay TS: they rebuild the path's key and point lists as objects, once per click, and their sums are the routed locate and cameraAt already Measured 2026-12-21: fitDistance on the fast lane (op 2315) 36.9 ns against 10.9 TypeScript (`fastLaneWasm.check.ts`, the gap inside the 50 ns floor); spinSetup on the fast lane (op 2316) 4.3 ms against 11.4 TypeScript for 20,000 calls (`spinSetupWasm.check.ts`, 4,000 cases, 0 differences); cameraAt (op 2306, fast lane with the path packed in place): see Weak points.
- [x] ✅ **Movie orbit and spin set-up** — `web/src/features/render/movie.ts` — `web/packages/geom/src/spinSetupWasm.check.ts` — spinOf's set-up is spinSetup (2316, routed); ➖ selectionBounds' parent loop (movie.ts:280–291: it grows the selection through the objects' parent ids, a set walk with no numbers); ➖ geom cutting pathOf (cutting.ts:81–87: reads a shape's fields into a path, cached per shape, glue); ➖ orbitOf (its framing loop asks the View3D for framedState at eight angles, the view's own maths, and its eye and radius sums are four lines); per Create Movie
- [x] ✅ **Walkthrough route corners** — `web/src/features/render/movie.ts` (selectedRoute) — geom 70 op 7000 (`web/packages/geom/rust/src/route_corners.rs`, TS `web/packages/geom/src/routeCorners.ts`) — `web/packages/geom/src/routeCornersWasm.check.ts` (4,000 routes, 101,050 points, 29,063 corners, 0 differences; 5,000-point route warm: TypeScript 0.245 ms, module 0.292 ms, kept routed for parity) — the turn at each point in one call per Create Movie; the arc's apex stays TS (one number)
- [x] ✅ **Panorama unroll** — `web/src/features/render/panorama.ts` — geom 22 (2201) — `web/packages/geom/src/panoramaWasm.check.ts` — 4096 × 2048 in 350 ms against 1,150
- [x] ✅ **Sky texture** — `web/src/features/render/sky.ts` — astro 5 (501, 502) — `web/packages/astro/src/skyWasm.check.ts` — sunColour, skyParams, rgbOf are a few sums
- [x] ✅ **Render layers' unpremultiply** — `web/src/features/render/passes.ts` — raster 1906 — `web/packages/raster/src/unpremultiplyWasm.check.ts` — farthestAlongView and hashColour are tiny
- [x] ✅ **Animation path object** — `web/src/features/render/animationPathObject.ts` — geom 23 — `web/packages/geom/src/animationPathWasm.check.ts` — ring and drawInto are drawing glue
- [x] ✅ **BVH build** — `web/src/features/render/bvh.worker.ts` — geom bvhBuild — `web/packages/geom/src/bvhBuildWasm.check.ts` — worker glue only
- [ ] ➖ **Finish passes** — `web/src/features/render/finish.ts` — — — — depthNoise, edgeFar, whiteBalance are a few sums
- [ ] ➖ **GPU engines, viewers and cloud** — `web/src/features/render/gpuEngine.ts`, `web/src/features/render/finalRender.ts`, `web/src/features/render/still.ts` — — — — THREE, shaders, DOM, network: viewer, motion, pathtrace, live, post, ssr, camera, batch, cloud, ai, studio and library UI
- [ ] ➖ **Render image dialog and jobs** — `web/src/features/render/finalRender.ts` — codecs zip (zipFiles, routed; zip.ts is its fallback) — — — — the dialog, plan, job and picture glue; a few sums (the fit to a side, the shot sizes); the pixel work is in the engine lines above; per job

## Weak points

## Resolved weak points

- Physical sky, 512 columns (astro, module 5, sky.rs op 501): 2026-12-21, `skyWasm.check.ts` timing, best of five: before 48.2 ms
  in the module against 35.1 in TypeScript; now 41.3 against 32.3 (1,628 cases, 0 failures). The sky's extinction depends on
  the height alone, so each row of texels (one theta) now takes its acos, pow and three exps once (`extinction` in sky.rs,
  the same operations in the same order). What is left is per texel and cannot be hoisted without changing a bit: 11 pow
  calls (the Preetham phases and the three channels' inscatter and radiance), each an engine import (js::pow) that the
  TypeScript makes directly (about 720,000 host calls a frame; the gap is that crossing, not profiled further). About 28% over
  the TypeScript, so still open; the only way down is a pure-Rust pow that matches V8's bit for bit, which the bit-exact rule
  does not allow here.
  Pass 2026-12-21 (weak points, this pass): the loop was checked for what else can move. Each texel's extinction is already
  once per row; the edge and floor are once per column; there are no Vec pushes (the rows write by index); the answer is one
  F32s copy of 2 MB, and `{ into }` would not remove it, because skyTexture (render/sky.ts) hands the array to THREE.DataTexture
  and has no buffer of its own. The 11 pows per texel are 720,896 engine calls a frame (65,536 texels above the horizon): two
  phase pows (cos_sun is per texel), and three per channel (inscatter, the low-sun term, the curve). None repeats across texels
  or channels with the same bits, so the count stays; the module's own arithmetic is not the cost. Still open, by the bit-exact
  rule: a pure-Rust pow would have to match V8's pow bit for bit.
  Resolved 2026-12-21 (lead), measured in the engine the editor runs in: headless Chromium 156, best of nine, the same
  astro.wasm, TypeScript 17.2 and 16.8 ms against the module 10.8 ms (0 differences of 524,288 values; the module 1.6 times
  faster). The Node numbers above are Node 22's V8, where a module's call to an imported Math.pow costs about 110 ns
  against 22 ns in Chromium 156 (`web/scripts/wasm-browser-bench`, OFFENDERS.md "Which engine to measure in"). WebKit not
  measured (Playwright's WebKit is not installed at the version it asks for).

- gatherCorners (geom 3102) on 200,000 corners with UVs, measured 2026-12-21 (bare harness, best of seven): TypeScript 0.97 to
  1.31 ms, module 0.85 ms (was 1.84 routed). A profile showed the module's own loop was the cost, not the bridge: the gather
  pushed each number onto a Vec (a capacity check per push, about 7 ns a corner). It now writes by index into arrays made full
  size. `gatherCornersWasm.check.ts`: 3,000 cases, 0 differences; check's own timing 2.39 ms module against 3.42 TypeScript.
- cameraAt, one call at a time over 10,000 times (300 points, 40 keys): before 2026-12-21 172 ms, then 96 ms routed against 73 TypeScript.
  Measured 2026-12-21 (`animationPathWasm.check.ts`, 7,506 cases, 0 failures): TypeScript 81.7 to 83.5 ms, module 3.1 to 3.3 ms
  (2.3 ms for cameraAtMany). The path is held in the module from its second ask (ops 2320 to 2322, anim_path.rs HELD_PATHS,
  keyed per path object, its vertex distances and keyframe timing worked out once there), and each later camera asks by key
  and t on the fast lane (2321, cameraAtHeld, -1 when not held). The held check (1,500 asks) is in the same check.
- spinPath (2,000 calls): before 2026-12-21, TypeScript 7.06 ms, module 12.39 ms (1.75x). Now it runs on the fast lane (op 2317,
  the path flat in a kept array, read into the objects in TypeScript) and the turn's cosines are worked out once in the module:
  TypeScript 7.09 ms, module 6.02 ms in the bench; `spinFitWasm.check.ts` ratio 1.04x, 2,000 spins to the bit (0 differences).
  The general op 2314 was removed (nothing called it).
- HDR scanline, 4,096 pixels, 300 rows: before 108 ms module against 94 TypeScript (1.15x). Measured 2026-12-21: module 45.5 ms,
  TypeScript 106.2 ms (0.43x; `hdrScanlineWasm.check.ts`, 3,260 rows, 0 differences). The per-pixel log2 stays an engine call
  (it decides the exponent); 2 to the power e is taken from its bits instead of the engine's pow, and the check asks the engine
  for every exponent a row can reach (2 ** e must be that exact power, 2,045 checks).

## Notes

`finalRender.ts` is read now: its line is in the items above (a dialog and job file; the pixel work is in the engine lines).
