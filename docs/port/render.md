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

- Physical sky, 512 columns: 46 ms in the module against 32 in TypeScript. Not worked on 2026-12-21 (astro, module 5): the sky's
  trig goes through the bit-exact js:: helpers, which is the likely cost; not profiled.
- cameraAt one call at a time over 10,000: 172 ms against 74 before 2026-12-21; now 96 ms against 73 (1.3x, `animationPathWasm.check.ts`,
  6,006 cases, 0 failures). Done: the encoders write the numbers in place (they made an array per point and key) and cameraAt
  runs on the fast lane (op 2306, the path packed flat). Left, about 2 µs a call: the path is packed each call (300 points and 40
  keys, about 1,200 numbers) and the module reads and measures it again per call. Closing it needs the path kept in the module
  between calls; a cache would go stale on an in-place edit of a path, so it is not done.
- HDR scanline, 4,096 pixels: 108 ms module against 94 TypeScript for 300 rows (the row's floats cross as a Float32Array
  per row; about level, recorded).
- spinPath: 12.6 ms against 6.7 for 2,000 before 2026-12-21; now 2.07x (`spinFitWasm.check.ts`). It is not the crossing: each spin
  computes 73 points with about four bit-exact js:: trig calls each, and those helpers are the likely cost; not profiled further.
- gatherCorners (geom 3102) on 200,000 corners with UVs: module 3.6 ms against 3.1 in TypeScript. Once per pack; the
  copy of the attribute arrays into the module is the cost. Recorded for parity.

## Notes

`finalRender.ts` is read now: its line is in the items above (a dialog and job file; the pixel work is in the engine lines).
