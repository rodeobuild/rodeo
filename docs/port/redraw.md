# Drawing, picking and the 3D view

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/app/renderer.ts` `web/src/app/scene.ts` `web/src/app/compose.ts` `web/src/app/snap.ts` `web/src/app/hittest.ts` `web/src/app/view3d.ts` `web/src/app/renderBitmap.ts` `web/src/app/hatchEditor.ts` `web/src/app/sectionViewport.ts` `web/src/app/interiorElevation.ts` `web/src/app/rulers.ts` `web/src/app/viewControl.ts` `web/src/app/view.ts`
Crates: geom (0 section cut, 14 snap core, 40 mesh pick, 60 snap grid, 80–81 hatch, 85 model build, bounds index), vwx (attrs, csg), stage (markers have no Rust yet).

## Brief

The hottest code in the editor: every redraw, pointer move and 3D frame. The big pieces are routed; what's left runs
per object per frame (the renderer's culls and hatch frames, the snap's candidate packing, hit tests), so it's worth
porting whole, ideally as one call per redraw rather than per object. Start with the annotation markers (540 lines of
pure geometry in stage's markerShapes.ts with no Rust, every section redraw), then the snap candidates, then the
renderer's per-object pass. The redraw's whole scene walk in one call is the end goal (a queued team, "redraw-whole").

## Items

- [x] ✅ **Annotation markers** — `web/packages/stage/src/markerShapes.ts` — stage markerShapes 6501–6518 (module 65) — `web/packages/stage/src/markerShapesWasm.check.ts` — every kind (section, section line, elevation, interior elevation, detail, label, reference, benchmark, north arrow, scale bar, data tag, legend, symmetry, centre mark, slope, bubble arrow) routed; the words stay with the caller
- [x] ✅ **Document pass: culls, hatch and tile frames** — `web/src/app/renderer.ts` — geom boundsIndex touchMask, hatchLines (visibleHatchLines, tileCellOrigins), bboxOfPoints — `web/packages/geom/src/hatchLinesWasm.check.ts` — TS left: packHatchFamilies, hatchFrame, tileFrame, sourceBox, boxTouches per-object cull, drawShadow box maths, markerPaths, gradient stops, visibleDash; every redraw, per object. Not yet batched: hatchFrame (renderer.ts:254), tileFrame (:276) and sourceBox (:298) run once per filled object inside the fill loop (drawHatch at :987, drawTile at :989, sourceBox at :1217/1233/1329/1446). Done in Rust, geom 68 op 6800 frames (`web/packages/geom/rust/src/fill_frames.rs`, TS `web/packages/geom/src/fillFrames.ts`): hatchFrame, tileFrame and sourceBox for every filled object of a layer pass in one call (renderer `frameAnswers`, run once per layer before its objects draw; `drawObject` reads each answer, objects outside the pass work their own out as before). Check `web/packages/geom/src/fillFramesWasm.check.ts`: 3,000 records, 33,000 numbers, 0 differences. Not yet one call per whole redraw: a layer's pass (and each nested viewport) makes its own call. Still TS: packHatchFamilies, the per-object visibleHatchLines and tileCellOrigins calls (routed, one per hatched object), markerPaths batched per layer pass (markerBatch, vwx op 1098 in markers.ts, the TypeScript body markerPathsTs; `web/packages/vwx/src/markersBatchWasm.check.ts`: 96,000 made-up objects and the public samples, 0 differences; the single-object op 11 stays for the writers, `web/packages/vwx/src/vwxHelpersWasm.check.ts`; Weak points). drawShadow's box maths is routed (shadowFrame). Marked ✅ 2026-12-21 because what is left is glue: packHatchFamilies (JS objects of the hatch families), boxTouches and visibleDash (a few sums per object), gradient stops (canvas)
- [x] ✅ **Pen and pattern bit tests** — `web/src/app/renderer.ts` — vwx attrs 1240, 1241, penFlags 1247 (one batch per layer pass, `web/packages/vwx/rust/src/attrs_fields.rs`) — `web/packages/vwx/src/penFlagsWasm.check.ts` (30,959 objects in 200 passes, 0 differences; attrsWasm.check.ts still all match) — the renderer builds the pass rows (writePenRow) and reads each object's byte; drawObject and drawPlanLines fall back to drawsPenTs/fillPatternBitsTs only when called outside a pass (moves, shadows, viewports). 20,000 records: TypeScript loop 0.49 ms, batch 0.42 ms (0.57 ms with the row build), old one-crossing-per-object route 19.8 ms
- [x] ✅ **Snap candidates and edge snap** — `web/src/app/snap.ts` — geom 14 (1400), 60 (6000, 6001), snapHeld — `web/packages/geom/src/snapCoreWasm.check.ts`, `web/packages/geom/src/snapHeldWasm.check.ts` (op 1410 gesture: the window's points and the edge answer in one call per pointer move, 1,500 random queries, 0 differences; snapParity 25,149 answers, 0 differ) — ➖ prefer, hitAt, snapHitOf and the align/datum logic: a few comparisons over the hits of one move, cheaper in TypeScript than a call; the head is built by packEdgeHead in the module call
- [x] ✅ **Hit testing** — `web/src/app/hittest.ts` — geom boundsIndex pickMask, rectMask; geom 43 (4301 planLinesHit per object, 4302 and 4303 boxesInPolygon per selection polygon, `web/packages/geom/src/hitTestsWasm.check.ts`: 12,000 line cases and 213,374 box answers, 0 differences); geom distToPolyline, pointInPolygon (TS bodies on purpose) — `web/packages/geom/src/boundsIndexWasm.check.ts` — Done in Rust, geom 69 op 6900 hits (`web/packages/geom/rust/src/hit_shapes.rs`, TS `web/packages/geom/src/hitShapes.ts`): hittest's clickHits packs every candidate polyline and arc of a click once and gets each hit back in one call (`web/packages/geom/src/hitShapesWasm.check.ts`: 4,000 clicks, 23,959 candidate shapes, 0 differences; one click with 2,000 candidates of 40 points, TypeScript 3.52 ms, module 3.07 ms). Closed here: what is left in TS is glue, on purpose. The per-object geometry reads (scene.geometry, whose numbers are already routed: the arc's ellipsePoints is in geom.wasm, bridges and edge midpoints are ops 1101 and 1102, see the scene line) and the cheap filters (pickable, planLinesHit per mesh object, text, image, locus and light hits in hitsShape; a few comparisons each, cheaper in TS than a call); ➖ packEntries (it reads each entry object's visible flag and bounds, JS glue run once per rectangle select; the module gets the same numbers the module already takes in rectMask); per click and hover
- [x] ✅ **Scene cull and pick bounds** — `web/src/app/scene.ts` — geom boundsIndex packShownBoxes, held layers — `web/packages/geom/src/boundsIndexHeldWasm.check.ts` — packing and the held layers are in the module (packShownBoxes, pickMask, one call per list change); ➖ the per-object fill loops in cullIndex and pickBounds read each object's geometry cache, clip and plan lines, which live in JavaScript (object glue, run once per object-list change, not per gesture); ➖ the child index, holesOf (no Rust yet, vwx) and planLinesBox (object reads)
- [x] ✅ **3D view index and helpers** — `web/src/app/view3d.ts` — geom 40 (4001–4003; fillIndex 4013, lightTriangles 4014, ownUvs 4015 in `web/packages/geom/rust/src/view_index.rs`, `web/packages/geom/src/viewIndex.ts`), 85 (8501–8504) — `web/packages/geom/src/viewIndexWasm.check.ts` (2,004 comparisons, 0 differences) — ➖ flatRuns (a copy of the run list into an Int32Array: the crossing itself, see Weak points), ➖ averageColour (canvas bitmap read, glue), ➖ buildLookGrid (THREE line set-up), ➖ nearestLamps (shares lamp places among Light3D kinds by object lists, a few sums per redraw); the rest is THREE scene set-up
- [x] ✅ **Section viewport** — `web/src/app/sectionViewport.ts` — geom 0 (sectionView op 1, nearestHit op 2; clipRing, clipLine, straighten and chain are already in `web/packages/geom/rust/src/section.rs`) — `web/packages/geom/src/sectionCutWasm.check.ts` (existing, unchanged this session) — what stays in TypeScript is the fallback bodies and the layout glue (sectionMeshes, nextSpot), which reads the store and sheets
- [ ] ➖ **Interior elevations** — `web/src/app/interiorElevation.ts` — geom 0 — `web/packages/geom/src/sectionCutWasm.check.ts` — cutRoom's cuts are sectionDrawing and nearestHit, both routed; its triangle extents scan is one pass over every triangle, and handing the module the triangles would copy them all first, so the scan stays in TypeScript on purpose (on build only)
- [x] ✅ **Compose: join, smooth, booleans** — `web/src/app/compose.ts` — vwx csg (unionMeshes, subtractMeshes), geom solidOps, outlinePoints 6703 — `web/packages/geom/src/solidOpsWasm.check.ts`, `web/packages/geom/src/chainRunsWasm.check.ts` (510 cases, 515 chains, 0 differences) — chainSegments, findJoin and joinPts (with near and meets) are routed as chainRuns (`web/packages/geom/src/outlinePoints.ts`, `rust/src/outline_points.rs` op 3, 2,000 runs in order TypeScript 68 ms against 11.5 module); ➖ sampleArc (wraps the routed ellipsePoints for an arc's sample), ➖ edgeLines and polygonOf (shape records), ➖ bendable (an index filter), ➖ controlVertices (reads the shape's kinds), ➖ joinedFaces (concatenates the parts; the outward pass is the solid's own routed op); per command
- [x] ✅ **Hatch editor preview** — `web/src/app/hatchEditor.ts` — geom 44 (op 4401 segments, `web/packages/geom/src/hatchPreview.ts`, rust `hatch_preview.rs`) — `web/packages/geom/src/hatchPreviewWasm.check.ts` — 6,000 seeded hatches, 0 differences; the editor keeps the canvas strokes. Own module rather than module 80: the preview has no visible box or clip, and its tile span is its own rule
- [x] ✅ **Bitmap and SVG render** — `web/src/app/renderBitmap.ts` — raster unmixed 2001, svg write 40–44 — `web/packages/raster/src/unmixedWasm.check.ts` — canvas glue left; one-off export
- [ ] ➖ **Rulers** — `web/src/app/rulers.ts` — — — — canvas ticks
- [ ] ➖ **View control widget** — `web/src/app/viewControl.ts` — — — — SVG and DOM widget
- [ ] ➖ **View transforms** — `web/src/app/view.ts` — — — — a 2D affine; tiny

## Weak points

- markerPaths, one object per call (vwx op 11, markers.ts): 20,000 lines with an arrow at the end, TypeScript 3.1 ms against
  70 ms routed (warm, best of five, 2026-12-21). The renderer now makes one call per layer pass (markerBatch, op 1098: each
  object's row is packed, the module answers one flat list, and drawMarkers reads its object's paths out): 3.1 ms, the same
  as TypeScript, and 23 times faster than the per-object call. Not faster than TypeScript, and the 2.5 ms target is not met:
  each line end costs one Math.hypot in both bodies (V8's allocates; from the module it is a call back into JavaScript, about
  50 ns), so the TypeScript loop and the batch spend most of their time on the same calls. The batch packs and reads the
  tan, cos and sin of each whole-degree marker angle from a table (one of each per angle, not per object), and works out
  only the ends that have a marker. Read out per object (markerPathsAt, 3.5 ms) for a caller that needs the objects.
- Fill frames (geom 6800): the batch is about even with the TypeScript (warm, 20,000 records: TypeScript 2.44 ms, module
  2.12 ms; the module call copies the records in), so it stays routed for parity. A browser redraw of many hatched objects
  before and after is not measured yet.
- Pen and pattern bit tests, routed one object at a time (vwx 1240, 1241; measured 2026-12-21, not shipped): 20,000 records
  module 21.4 ms against 0.25 ms TypeScript (1.07 against 0.012 µs a record). The editor runs the batch (penFlags 1247) instead.
- Hit testing, planLinesHit (geom 4301): one object per call, so each click pays the copy of the object's lines. Checked
  on a miss over 5,000 pieces, TypeScript 0.219 ms, module 0.044 ms; but a hit found early in the list is cheaper in
  TypeScript, which stops at the first piece, while the module copies the whole list first. Packing the plan lines once
  per object (held in the module) is the next step if clicks over dense plans are slow.
- Hit testing, boxesInPolygon (geom 4302, 4303): 2,000 boxes round a 300-point lasso, TypeScript 12.3 ms, module 2.35 ms.
- 3D view index, fillIndex (geom 4013): the module answers a copy of the visible vertex numbers, which the view then
  copies into the index buffer. Timed warm on 3.3 million triangles in 60,000 runs (about half the objects hidden),
  TypeScript 4.7 ms, module 10.7 ms, so it stays routed for parity and is the first to speed up (write the numbers into
  a buffer the module keeps).
- 3D view index, flatRuns: the run list is copied to an Int32Array on each call (applyVisibility, the lighter frame's
  first build). Keeping the flat list on the face group would remove that copy.

- Path building per scene build (shapePaths.ts buildGeom, cached per object by scene.ts): its numbers are already in
  geom per object (bridgeEdges op 1101, edgesOf op 1102, shapeBBox's bounds, handlesOf's trig for an arc's grip); the
  Path2D calls and the handle objects are canvas and object glue. A whole-list batch over the polygons would save one
  call per polygon at each object-list change, not per gesture, and changes scene.ts's lazy cache; not done.
- Shadow box (geom 7100): one call per shadowed group, 6 members each, warm best of 5 over 20,000 groups: TypeScript
  15.7 ms, module 18.3 ms. The module copies the member bounds in, which the box maths does not repay. Routed for parity;
  the next step is one call for a whole layer pass, like frameAnswers.

## Notes
