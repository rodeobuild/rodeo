# Drawing, picking and the 3D view

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass; measured 2026-12-22, see Weak points)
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
- [x] ✅ **Document pass: culls, hatch and tile frames** — `web/src/app/renderer.ts` — geom boundsIndex touchMask, hatchLines (visibleHatchLines, tileCellOrigins), bboxOfPoints — `web/packages/geom/src/hatchLinesWasm.check.ts` — TS left: packHatchFamilies, hatchFrame, tileFrame, sourceBox, boxTouches per-object cull, drawShadow box maths, markerPaths, gradient stops, visibleDash; every redraw, per object. Not yet batched: hatchFrame (renderer.ts:254), tileFrame (:276) and sourceBox (:298) run once per filled object inside the fill loop (drawHatch at :987, drawTile at :989, sourceBox at :1217/1233/1329/1446). Done in Rust, geom 68 op 6800 frames (`web/packages/geom/rust/src/fill_frames.rs`, TS `web/packages/geom/src/fillFrames.ts`): hatchFrame, tileFrame and sourceBox for every filled object of a layer pass in one call (renderer `frameAnswers`, run once per layer before its objects draw; `drawObject` reads each answer, objects outside the pass work their own out as before). Check `web/packages/geom/src/fillFramesWasm.check.ts`: 3,000 records, 33,000 numbers, 0 differences. Not yet one call per whole redraw: a layer's pass (and each nested viewport) makes its own call. Still TS: packHatchFamilies, the per-object visibleHatchLines and tileCellOrigins calls (routed, one per hatched object), markerPaths batched per layer pass (markerBatch, vwx op 1098 in markers.ts, the TypeScript body markerPathsTs; `web/packages/vwx/src/markersBatchWasm.check.ts`: 96,000 made-up objects and the public samples, 0 differences; the single-object op 11 stays for the writers, `web/packages/vwx/src/vwxHelpersWasm.check.ts`; Weak points). drawShadow's box maths is routed (shadowFrame). Marked ✅ 2026-12-21 because what is left is glue: packHatchFamilies (JS objects of the hatch families), boxTouches and visibleDash (a few sums per object), gradient stops (canvas) Measured 2026-12-21: fill frames (geom 6800), 20,000 records: module 2.12 ms against 2.44 ms TypeScript (module faster, resolved). Measured 2026-12-21 on the markers batch (markerBatch, op 1098; `markersBatchWasm.check.ts`, 96,000 made-up objects, 0 differences): 20,000 lines with an arrow, TypeScript 3.37 ms against batch 3.41 (level); with an arrow and a dot, 4.40 against 3.97 (faster). Per-object routing stays at 82.5 ms and is not used by the renderer. Pen and pattern bits, batch (penFlags 1247, `penFlagsWasm.check.ts`, 30,959 objects over 200 passes, 0 differences): 0.80 ms per pass of 20,000 TypeScript against 0.40 module on prebuilt rows, 0.67 with the rows written per object (faster).
- [x] ✅ **Pen and pattern bit tests** — `web/src/app/renderer.ts` — vwx attrs 1240, 1241, penFlags 1247 (one batch per layer pass, `web/packages/vwx/rust/src/attrs_fields.rs`) — `web/packages/vwx/src/penFlagsWasm.check.ts` (30,959 objects in 200 passes, 0 differences; attrsWasm.check.ts still all match) — the renderer builds the pass rows (writePenRow) and reads each object's byte; drawObject and drawPlanLines fall back to drawsPenTs/fillPatternBitsTs only when called outside a pass (moves, shadows, viewports). 20,000 records: TypeScript loop 0.49 ms, batch 0.42 ms (0.57 ms with the row build), old one-crossing-per-object route 19.8 ms
- [x] ✅ **Snap candidates and edge snap** — `web/src/app/snap.ts` — geom 14 (1400), 60 (6000, 6001), snapHeld — `web/packages/geom/src/snapCoreWasm.check.ts`, `web/packages/geom/src/snapHeldWasm.check.ts` (op 1410 gesture: the window's points and the edge answer in one call per pointer move, 1,500 random queries, 0 differences; snapParity 25,149 answers, 0 differ) — ➖ prefer, hitAt, snapHitOf and the align/datum logic: a few comparisons over the hits of one move, cheaper in TypeScript than a call; the head is built by packEdgeHead in the module call
- [x] ✅ **Hit testing** — `web/src/app/hittest.ts` — geom boundsIndex pickMask, rectMask; geom 43 (4301 planLinesHit per object, 4302 and 4303 boxesInPolygon per selection polygon, `web/packages/geom/src/hitTestsWasm.check.ts`: 12,000 line cases and 213,374 box answers, 0 differences); geom distToPolyline, pointInPolygon (TS bodies on purpose) — `web/packages/geom/src/boundsIndexWasm.check.ts` — Done in Rust, geom 69 op 6900 hits (`web/packages/geom/rust/src/hit_shapes.rs`, TS `web/packages/geom/src/hitShapes.ts`): hittest's clickHits packs every candidate polyline and arc of a click once and gets each hit back in one call (`web/packages/geom/src/hitShapesWasm.check.ts`: 4,000 clicks, 23,959 candidate shapes, 0 differences; one click with 2,000 candidates of 40 points, TypeScript 3.52 ms, module 3.07 ms). Closed here: what is left in TS is glue, on purpose. The per-object geometry reads (scene.geometry, whose numbers are already routed: the arc's ellipsePoints is in geom.wasm, bridges and edge midpoints are ops 1101 and 1102, see the scene line) and the cheap filters (pickable, planLinesHit per mesh object, text, image, locus and light hits in hitsShape; a few comparisons each, cheaper in TS than a call); ➖ packEntries (it reads each entry object's visible flag and bounds, JS glue run once per rectangle select; the module gets the same numbers the module already takes in rectMask); per click and hover Measured 2026-12-21: boxesInPolygon (4302, 4303), 2,000 boxes round a 300-point lasso: module 2.35 ms against 12.3 ms TypeScript (module faster, resolved).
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

Measured 2026-12-22 with `scripts/view-bench.ts` (Chromium, port 5490, each step warmed once then the median of three; the
worst frame in ms, with the median of the three in brackets when they differ). "before" is the commit before the two
fixes below (3f6f27849), "after" the one after them. Only the worst frame over 100 ms is explained; everything else in
the bench is under 100 ms in all four samples, the edits in the small plan included.

| Sample | Action | before | after | Cause (profile, `--top 25`) |
|---|---|---|---|---|
| ifc2x3 clinic | IFC export | 3,983 | 3,850 | The IFC writer runs on the page (exportModel, app.ts), `ifc.wasm` plus the bridge's `put` and `putStr` (packages/format/src/wasm.ts), about 0.9 s a run; the output is 279 MB. Not moved to a worker: the writer reads the whole drawing, and an edit made meanwhile has to be held back. |
| ifc2x3 clinic | 3DM export | 1,333 | 1,069 | rhino3dm's own encoder (`rhino3dm.wasm`) about 0.5 s a run; the quad pairing now in the module (fixed below). |
| ifc2x3 clinic | copy + paste 1,000 | 1,533 | 517 | Base64 of each copied record, the cause fixed below. The rest was not profiled after that change (the 1,000-object clipboard path, as in the DWG row). |
| ifc2x3 clinic | duplicate 1,000 | 333 | 333 | Garbage collection about 0.08 s a run; `instantiateQuickly` (vwx edit.ts) about 0.05 s, one new record set per copy; `objectChildren`, `objectWalk` and `isStory` walks in model.ts (`change.changes`, line 1656, runs once per commit). |
| ifc2x3 clinic | group / ungroup 1,000 | 100 / 83 (383 in one run) | 83 / 100 | One commit a time, each rebuilding the record list: `splicedRecs` (model.ts:1760) about 30 ms a run, `isStory` and garbage collection. |
| ifc2x3 clinic | export DXF | 100 | 100 | The vwx writer's wasm and the `Blob` of the 22 MB file (`partsBlob`), each a few tens of ms a run; not changed. |
| ifc2x3 clinic | undo + redo 1,000 moves | 67 | 50 | `splicedRecs`, `changedRuns` (spliceTs.ts) and `isStory` in the rebuild, one walk per commit. |
| dwg 2018 blocks | copy + paste 1,000 | 167 | 167 | Garbage collection about 36 ms a run; the base64 and `fromBase64`/`atob` paths about 35 ms a run together; redrawing the 1,000 selected objects (`stroke` and `geometry` of scene.ts, about 50 ms a run). |
| dwg 2018 blocks | duplicate 1,000 | 150 | 167 | Selection outlines drawn for the copies (`drawSelection`), garbage collection, `instantiateQuickly`. |
| dwg 2018 blocks | export 3DM | 217 | 202 | rhino3dm's own encoder, as above. |
| vwx 2018, many records | duplicate 1,000 | 100 | 83 | Not profiled; under 100 ms after the change. |

Not measured: the DWG has no writer in the editor (it is read only; the File > Export list has no DWG), so there is no DWG
export row. The export rows are the editor's own `writeDrawingAs` with the dialog's default choices; the PDF's dialog
is pressed by the bench (exportDialog.ts). Edits, undo and save go through `scripts/view-bench.ts`'s `window.__cmd`
(the editor's commands module), not a click; `edit symbol` calls `editSymbol`, which a double-click also calls.

Open for an optimise pass, in this order: the IFC export (a worker, or the `put` bridge taking a whole string at once);
the grouping and duplication rebuild (`splicedRecs` and `isStory` walk the whole record list per commit, a change to
model.ts that needs the splice path extended to copies); the redraw of a 1,000-object selection after a paste
(`geometry` and `stroke` in scene.ts and renderer.ts, the selection outlines, not the copy). The bench's hover, pan,
zoom and 3D steps stay at one or two frames of work in all four samples.

- Panning a busy 2D drawing with all of it selected (as an import opens): 6 ms of work a frame on the public 2018 DWG, most
  of it stroking the outlines; select all is 26 ms, a nudge 17 ms a frame (`scripts/view-bench.ts dwg`, 2026-12-22).

## Resolved weak points

- Copy and paste of many objects, 2026-12-22: `toBase64` (`web/packages/vwx/src/edit.ts`) spread each copied record's
  bytes into `String.fromCharCode` and `btoa`-ed the result; it now writes the base64 characters as codes into one array
  and decodes it once. The ifc2x3 clinic's copy and paste of 1,000 objects went from a 1,533 ms worst frame to 517
  (`scripts/view-bench.ts`, median of three; the 1,000-record microbench 297 to 43 ms, module op 887 per record 76 ms, so
  the TypeScript was kept). The text is the same as `btoa` gives at every length to 700 and past a 32 KB chunk
  (`vwxEditWasm.check.ts`, a new block: 0 differences). That check file already fails at HEAD with 94,996 differences in
  `recOfData` (`ownerLo`), the same count with and without this change, so those are not from it.
- 3DM export without rhino.wasm, 2026-12-22: the app's 3DM export did not hand the module to the writer, so the quad
  pairing (`quadPairsTs`, 623 ms in the clinic sample) ran in TypeScript; the converter loads it. `app.ts` now loads
  `rhino.wasm` as the converter does. The writer draws random GUIDs and a running count, so the bytes differ between two
  writes even in TypeScript; `rhinoExport.check.ts` compares the values Rodeo's reader gives back for a write with and
  without the module (4 of 4 equal; `rhino.wasm` in use asserted). The clinic's 3DM export went from 1,333 to 1,069 ms
  worst, the 2018 DWG's from 217 to 202.
- Autosaves stopping the page, 2026-12-22: `documentBytes` (`web/src/app/writeOut.ts`), the browser's recovery copy and the
  timelapse's opening and saved copies wrote the whole drawing on the main thread. A drawing of 4 MB of records or more is
  now written a slice at a time and compressed in the workers, as Save to a file already was. In Chromium
  (`scripts/view-bench.ts`, "copy out") the longest frame goes from 283 to 17 ms on a 54 MB drawing, 67 to 17 on two others,
  and the copy is ready sooner. Same bytes, edits made meanwhile left out (`web/src/app/documentBytes.check.ts`). Save to Cloud
  notes edits from before the writing starts, not after it.
- Frames a moving pointer asks for, 2026-12-22: every hover frame drew the grid, the document and the selection's outlines
  again whenever the document pass took under 30 ms (KEEP_MS). A page that took over 1.5 ms is copied once the view rests
  (renderer.ts REST_MS) and later frames draw the copy; the selection's objects, geometry and boxes are found once for a
  selection, and a layer's pictures once for its list (raster/pixels.ts picturesIn). Work a frame in Chromium,
  `scripts/view-bench.ts`: the 2018 DWG, all selected, hover 14.5 to 0.8 ms, pan 12.8 to 6.3, zoom 5.5 to 3.0; the clinic's
  hover 3 to 2. The copy is of the finished canvas, not a clear one (text drawn on a clear canvas has heavier edges):
  compared pixel by pixel against frames drawn live, five drawings and five states, equal but for the soft edges of some
  outlines under a selection. Fonts that arrive late now ask for a frame.

- Path building per scene build (shapePaths.ts buildGeom, cached per object by scene.ts), 2026-12-21, measured in Chromium 156
  (`scripts/wasm-browser-bench`, interleaved: module and TypeScript alternate in three rounds, best of each; made-up
  drawing of 1,000 and 10,000 shapes, 40% rectangles, 25% polylines, 15% polygons, 5% polygons with a bridge, 15% arcs;
  "bbox null" leaves the box to be worked out, "bbox set" carries it as a loaded drawing does). Before the fast lane
  the module was 2.19 times the TypeScript at 1,000 shapes (1,543 against 705 ns a shape) and 1.86 at 10,000; the parts
  were edgesOf 430 against 132 ns a shape, bboxOfPoints (bounds, geom 107) about 385 more, handlesOf 242 against 35.
  Now, per shape, bbox null: 1,000 shapes TypeScript 550 ns, module 503 (0.91); 10,000 shapes 613 against 510 (0.83).
  bbox set: 1,000 shapes 506 against 438 (0.87); 10,000 shapes 563 against 450 (0.80). Parts, module against TypeScript:
  bridgeEdges (1101) 0.42 to 0.49 (the module's bridge walk is faster; it stays the general call), edgesOf (1102) 1.75
  to 2.25 (the fast lane, about 30 ns more a call, on a list where each polygon's edges are built as objects in both),
  bounds (107) 0.98 to 1.6 (fast lane now), handlesOf 1.3 to 1.5 (its rectangle check reads the bounds). Path2D, stroke and
  handle objects are the same in both (about 170 to 195 ns a shape, canvas and object glue). Resolved on the whole build:
  the module is level or faster on this input, so no whole-list batch was needed. What changed: geom 1102 and 107 now answer
  through the fast lane for a few points (`fast` in geom/rust/src/lib.rs, geom.rs, app_maths.rs; `FAST_PTS` 32 points,
  kept input lists in flatPoints.ts), and edgesOf reads the vertices without the ControlVertex objects. Bit-identical:
  every check beside them ran (see the commit), 0 differences in the bench's bridges and edges.

- Hit testing, planLinesHit (geom 4301), 2026-12-21: a held form (ops 4304 to 4306, hit_tests.rs HELD_PLANS, hitTests.ts
  heldPlanHit: the object's lines kept in the module from its second ask, the ask by key on the fast lane 4305). Measured
  with a bare harness: a miss over 5,000 pieces, TypeScript 155 us, module (held) 20.6 us (was 0.219 against 0.044 before
  holding, the copy per click); a hit found early in an 8-piece object, TypeScript 322 ns, module (held) 75 ns (was 549 ns
  routed against 615 to 629). `hitTestsWasm.check.ts`: 2,000 lines times 4 asks, 8,000 answered from the module copy, 0 differences.
- 3D view index, fillIndex (geom 4013), 2026-12-21: fill_index sizes its Vec once to the total visible length and extends
  it by range, so the module no longer grows the Vec piece by piece. Warm, 3.3 million triangles, 60,000 runs: TypeScript
  5.59 ms, module 2.51 ms (was 4.7 against 10.7).
- 3D view index, flatRuns (app/view3d.ts), 2026-12-21: the result is cached per runs array in a WeakMap (keyed by the array,
  with a length guard), so applyVisibility and the lighter frame's first build no longer copy the run list on each call.
  No module involved; not timed separately. Re-measured 2026-12-21 (weak points pass, bare loop): a WeakMap hit costs
  about what a property kept on the group does (18 against 23 ns), so keeping the list on the group moved no time and was
  not kept (the WeakMap's length guard also re-flattens a list that grew). What a visibility change still pays is geom's
  fillIndex (op 4013), already faster than the TypeScript (above). Resolved.
- Shadow box (geom 7100): on the fast lane since 2026-12-21 (the `fast` arm of geom's shadow_frame.rs, the members' numbers in a kept array): bare harness routed 146 ns against TypeScript 369 to 410 (faster; was 205 ns over with the general call). shadowFrameWasm.check.ts: 20,000 inputs, 20,000 answered by the module, 0 differences; the check's counter now also wraps fastInto, strictly, like its wasm.call wrapper.

- Shadow box (geom 7100): on the fast lane since 2026-12-21 (the `fast` arm of geom's shadow_frame.rs, the members' numbers in a kept array): bare harness routed 146 ns against TypeScript 369 to 410 (faster; was 205 ns over with the general call). shadowFrameWasm.check.ts: 20,000 inputs, 20,000 answered by the module, 0 differences; the check's counter now also wraps fastInto, strictly, like its wasm.call wrapper.

## Notes
