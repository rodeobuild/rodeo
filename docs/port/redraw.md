# Drawing, picking and the 3D view

Claimed by: edits team, 2026-12-22 (the edit-path items of the brief: copy and paste, duplicate, group, select all and nudge, the 3D view; see Resolved and Open). The ported lines are as they were: every line ported or judged 2026-12-21.
Paths: `web/src/app/renderer.ts` `web/src/app/scene.ts` `web/src/app/compose.ts` `web/src/app/snap.ts` `web/src/app/hittest.ts` `web/src/app/view3d.ts` `web/src/app/renderBitmap.ts` `web/src/app/hatchEditor.ts` `web/src/app/sectionViewport.ts` `web/src/app/interiorElevation.ts` `web/src/app/rulers.ts` `web/src/app/viewControl.ts` `web/src/app/view.ts`
Crates: geom (0 section cut, 14 snap core, 40 mesh pick, 60 snap grid, 80–81 hatch, 85 model build, bounds index), vwx (attrs, csg), stage (markers have no Rust yet).

## Brief

Every line here that can run in Rust does (2026-12-22); the ➖ lines say why the rest stays TypeScript. What is worth doing now
is speed and memory: the notes under the items say what was measured, tried and left, and [SPEED.md](SPEED.md) and
[OFFENDERS.md](OFFENDERS.md) say where the time goes. Measure before changing anything.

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

Edits team 2026-12-22, what the profiles say (not yet changed):
- Duplicate 1,000 (333 ms worst, unchanged): about 85 ms a run is garbage collection, from the copies of each record
  (`instantiateQuickly` slices every record, about 55 ms a run) and the per-object sets and walks (`objectWalk`,
  `objectChildren` about 30 ms a run, `sheetHeld`, `templateOf`). The object index is patched on the first read after the
  commit (`withinOf` reads it: `patchLayer` about 40 ms a run for 1,000 new objects). `refitGroups` and the rebuild stay
  local (`buildTree` about 5 ms). No whole rebuild found in the duplicate path.
- Select all on the 2018 DWG (25 to 38 ms a frame, worst 50 to 83): about 23 ms of it is the Object Info panel's multi-object
  summary (`src/app/panels/objectInfo.ts` `paint`, from store.emit on every selection: `measurementTotals`, `attributesContent`,
  `multiPanel`, all over the selected objects), and about 20 ms the selection's outlines (`drawSelection`: `stroke` and
  `fillRect`). The panel's repaint is not coalesced, and moving it to a frame would not shorten the frame.
- Select all, draw team 2026-12-22 (DWG 2018 blocks, `scripts/view-bench.ts dwg`, median of three runs per pair, paired old and new
  copies on a loaded machine: three pairs so far, `select all` work 27.2, 23.3, 28.6 ms before and 20.3, 24.9, 23.8 after;
  the panel's own paint in a CPU profile of select all went from 15.7 + 8.6 ms to 8.0 + 4.6 ms). Done: Object Info reads the
  selection once per selection and drawing (`selectedObjects` kept while the selection set and `doc.revision()` are the same;
  `factsFor` makes the ids, counts, shared class and layer, measurements and every attribute's shared value in one pass over
  it), and measureShapes packs its records into one Float64Array instead of a JS array spread per shape (dimensionLayout.ts;
  the module call is 10.8 to 4.8 ms of the paint). Check: `scripts/objectInfoPanelCheck.ts` compares the panels' text and
  controls for 36 selections of two public drawings (1, 2, 7, 50, 1,000 and all objects, 12 seeded random subsets):
  0 differ against HEAD, and a planted text change makes 29 differ. Still in the paint: measureShapes' module call (about
  4.8 ms) and the sections' own builders.
- Cull index on a first draw (item 1, not committed): `cullIndex` reads each mesh's plan lines to box it. Tried boxing an
  unread mesh by its vertices (planBounds of the 3D mesh, a superset that holds every line by construction). First cull
  of the public Revit 2018 (530 objects, 2.3 to 5 ms of reads), Revit 2023/2025, Revit 2014, omar-studio, the Sweet Home
  34 MB file: open and drawn 8.9 s and 3.3 s either way, no measurable change. The 170 to 190 ms of the brief is not
  reproduced on the public files; the reads happen anyway for every mesh the fit view draws. Not committed.
- An edit inside a group (2026-12-22): an imported DWG, DXF or PDF is one group that holds everything, so `patchLayer`, which
  keeps whole objects directly on the layer, read all 33,330 objects of the public 2018 DWG again for one line moved.
  `patchInside` (objectIndex.ts) reads again only the objects that changed and the groups round them, when each record
  went in the place of the one before it, and keeps every other object. Moving the line: 30.5 to 10.3 ms in Chromium
  (`moveObjects` to the document change's end). Anything else (an object added, deleted or reordered inside a group) goes
  the old way. `objectIndexInside.check.ts` runs random edits against an index built whole: 2,237 checks on made-up and
  ten public drawings, 0 failed. Left: `refitGroups` reads every member's bounds for each move (about 1 ms here).
- Found by that check, and fixed: Bring to Front or Send to Back with one object picked inside a group and one outside it
  wrote the group's objects into the drawing twice (`arrangeObjects`).
- Everyday commands, timed in the editor (2026-12-22, `web/scripts/ops-bench.ts`: from the call to the frame that shows it,
  median of three). The public files, before and after this pass:

  | Command | Drawing | Before | After |
  |---|---|--:|--:|
  | undo | Sweet Home home, 1.27 million records | 257 ms | 59 ms |
  | redo | the same | 233 ms | 39 ms |
  | delete one | the same | 154 ms | 60 ms |
  | hide a layer | the same | 149 ms | 53 ms |
  | new class | the same | 104 ms | 35 ms |
  | move 200 | the same | 256 ms | 170 ms |
  | undo | IFC4 house | 76 ms | 20 ms |
  | move 200 | DWG 2018, 33,336 objects | 138 ms | 26 ms |
  | move, colour or draw one | Revit 2023 project | 96 to 100 ms | 36 to 41 ms |

  - Undo and redo gave the rebuild one splice from the step's first change to its last (an object and the name table: most of
    the drawing). They, and a change from someone else in a shared drawing, now give the runs that differ (`Session.swap`).
  - A record put back in its place with its owner and type as they were (`rehangInPlace`, records.ts) takes what the old one
    held. A layer's or a group's own record changed had everything it holds walked.
  - The types of the records are kept by chunk (`chunkTypes`), so the lists of stories, resources, line types, formats and
    cameras skip the chunks with none, and an edit reads again only the chunks it made. They were kept by list, so for no edit.
  - The joins and curved doors kept in step after each edit read every object's records five times over, in drawings with no
    Rodeo building object too (46 ms an edit on the Revit project). `buildingsIn` goes by the plug-in's name, once a change.
  - The lights list looked through every mesh face for a light after each edit (13 ms on the home).

  - Bring to Front and its three like it wrote every object from the first of the list again; only the objects picked are
    taken out and put back. The home 409 to 116 ms, the IFC4 house 75 to 18; the bytes are the same as before on 458 random orders of 14 public
    drawings.

  With the drawing in 3D (`ops-bench.ts --3d`: to the frame after the model is made again, the wait for a pause in the edits
  with it), which nothing had timed before:

  | Command, in 3D | Sweet Home home | IFC4 house | Revit project |
  |---|--:|--:|--:|
  | hide a layer | 906 to 68 ms | 255 to 118 | 530 to 119 |
  | new layer | 904 to 84 ms | 299 to 119 | 407 to 119 |
  | hide a class | 912 to 140 ms | 307 to 124 | 489 to 101 |
  | undo | 921 to 329 ms | 338 to 106 | level (79) |
  | delete one | 954 to 362 ms | 294 to 135 | level (77) |
  | draw a line | 327 to 83 ms | level (100) | level (81) |

  The view then still merged every mesh anew at each edit, one geometry a colour, and sent them all to the graphics card. A
  group whose meshes are the very ones it was made of now carries its geometry, its buffers on the card, its picking boxes and
  the module's copy to the next model (`build`, view3d.ts), so an edit remakes the one or two groups it is in:

  | Command, in 3D | Sweet Home home | IFC4 house |
  |---|--:|--:|
  | move, colour, turn or class one | 285 to 85 ms | 80 |
  | duplicate one | 282 to 86 ms | 77 |
  | move one to a layer | 249 to 86 ms | 102 |
  | delete one | 362 to 213 ms | 119 |
  | undo | 329 to 77 ms | 83 |
  | group 20 | 418 to 220 ms | |
  | move 200 | 629 to 604 ms | 185 |

  Of the 85 ms, 50 are the wait for a pause in the edits (`REBUILD_3D_LEAST_MS`), which was up to 400. The scene's meshes and
  materials are still new each time, so faces that lie on each other are drawn in the same order as before. `ops-bench.ts
  --same` holds each command's view to one made from nothing (picture, what is picked at 713 points, boxes, groups): 65 steps
  on the home (Shaded, Textured), 65 on the IFC4 house (Shaded, Dashed) and 32 on the Revit project: none differ; a planted fault does.

  - An edit that touched anything outside the layers' objects threw every mesh away: a named object deleted (its name leaves
    the name table), a layer or class shown or hidden (two bytes), a layer added. The walk reads none of those, so the meshes
    are kept (`drawnAsBefore`, model3d.ts). `recChange.check.ts` holds it to the file read whole, with 150 random edits.
  - The 3D view leaves its model alone when the meshes are the very ones it shows (`isShown`, view3d.ts), so a line drawn in
    plan no longer restarts a Path Traced picture. 62 pictures after edits, each against one of a whole rebuild: the same.
  - three.js walked every vertex for a bounding sphere at the frame after each edit (41 ms); it is given the box known already.

  - A symbol made or edited let every mesh go; now only the objects that place a changed definition, themselves or through
    another symbol, are made again (`keptAfter`). Making a symbol: 883 to 109 ms on the home, 265 to 104 on the IFC4 house.
  - The wait for a pause in the edits is as long as the last rebuild (50 to 400 ms), not three times it: moving 200 objects on
    the home shows in 322 ms, not 604. A held arrow key still has no rebuild between its steps.
  - The timelapse, undo's packing and shared drawings each compared the whole drawing's lists for the runs an edit changed (50 ms
    a step when half the home moves), which the edit knew: it hands them on (`noteRuns`, spliceTs.ts; noteRuns.check.ts).
  - Undo's memory: a mesh that was only moved is kept as how far it went and what rounding leaves wrong (recordDelta.ts,
    `movedOf`), not as its changed bytes. 200 moves of the home's objects: 26 MB, was 668; the page's buffers 931 MB, was 1,575.
    A mesh of 100,000 corners takes 115 KB, was 1.6 MB, and less time to make and to undo. The timelapse keeps the same.
  - An edit that puts in over 16 MB of records lets the module's copy of the drawing go; the next read opens it again
    (`SYNC_MAX_BYTES`, heldModel.ts). A call reserves four times its input in memory that never goes back: copying the IFC4
    house, one 70 MB group, took the module to 787 MB in two copies; it now stays at 340.
  - The commands used less often (`ops-bench.ts --more`, 2026-12-22), on the home. Purge looked for exact copies by hashing every
    byte of every object; it now compares only objects alike in size and in a few of their bytes: 3,911 to 381 ms with 800
    copies in the drawing (the same list on 32 public drawings). Duplicating a layer of over 64 MB failed ("clipboard data is
    too large", the limit for a paste from outside): it takes up to 1 GB now, and big copies hold the drawing's own records
    rather than two copies of them, 6.7 to 3.7 s for all 463 MB of the home.
  - A class's changed colour or texture threw every 3D mesh away and made them all again. Now only what is in the class, or
    places a symbol with something in it, is made again (`inClasses`, `web/packages/vwx/src/model3d.ts`): 1,501 to 135 ms on the
    home, 775 to 102 on the IFC house. `model3dClasses.check.ts`: 776 class edits on 32 public drawings equal to a build from
    nothing, 87% of meshes kept, two planted faults caught.
  - Big 2D drawings (2026-12-22, a DGN of 66,054 objects, one of 29,565 and a DXF of 33,336): every everyday command is shown
    within 95 ms, most within 50; past 150 only a layer duplicated (699), deleted (235) or raised (219) and 20 objects grouped
    and ungrouped (170), all on the biggest. `ops-bench.ts` has the three.
  - Left, measured: duplicating the 200 biggest objects 1,070 ms (some 200 MB of new records), a layer's elevation 770 (every
    mesh's plan lines are made again for a change of height), turning or resizing 200 165. Colouring all of an imported house
    copied four times 1.5 s: every face carries its mesh's colour.
  - What a drawing shown in 3D holds, on the home (830 MB of buffers): 463 MB is the drawing's records (1.27 million faces, 282
    MB), with 5 MB of slack; 130 the card's lists, 105 the 3D model's. Less needs records kept in another shape.
  - Not done: a new or deleted layer has the object index built whole (60 ms on the Revit project), as the layers are then not
    the same number; making one is rare.

  Left, each with what it is: moving 200 meshes of the home (170 ms: the meshes' plan lines read again at their new place,
  and the rebuild of 1.27 million records), grouping there (125 ms: the rebuild), copying and pasting 20 meshes of the IFC4
  house (100 and 180 ms: an entry for each face), an object added or deleted inside an imported group (40 ms on the DWG: its
  layer's list is read again, where a change in place is not; patchInside, objectIndex.ts).
- The 3D view (`view3d.ts` `setModel`): `clearModel(true)` and `build(meshes)` rebuild every merged group for each edit.
  Not started in this pass.

Open for an optimise pass, in this order: the IFC export (a worker, or the `put` bridge taking a whole string at once);
the grouping and duplication rebuild (`splicedRecs` and `isStory` walk the whole record list per commit, a change to
model.ts that needs the splice path extended to copies); the redraw of a 1,000-object selection after a paste
(`geometry` and `stroke` in scene.ts and renderer.ts, the selection outlines, not the copy). The bench's hover, pan,
zoom and 3D steps stay at one or two frames of work in all four samples.

- Panning a busy 2D drawing with all of it selected (as an import opens): 6 ms of work a frame on the public 2018 DWG, most
  of it stroking the outlines; select all is 26 ms, a nudge 17 ms a frame (`scripts/view-bench.ts dwg`, 2026-12-22).

### Memory held by the editor

`web/scripts/open-memory-bench.ts` opens and closes a file three times and gives what is held, in MB (JavaScript objects +
array buffers + wasm memories), garbage collected. Start: 81 + 79 + 50 on the dev server.

| Public sample | open | closed before | closed after (2026-12-22) |
|---|---|---|---|
| Sweet Home 3D, 34 MB | 288 + 582 + 82 | the same as open | 85 + 88 + 82 |
| Revit 2018, 17 MB | 300 + 587 + 67 (now 283 + 532 + 67) | the same as open | 86 + 88 + 67 |
| Vectorworks 2018, 50 MB | 113 + 146 + 367 (now 124) | 113 + 146 + 59 | 84 + 83 + 59 |
| Vectorworks floor plan, 16 MB | 92 + 152 + 67 | 92 + 238 + 67, 43 more each time | 84 + 79 + 67 |

What held closed drawings: ten module variables naming the last session (view and selection history, theatre and
ConnectCAD readings, spaces, Object Info, file health, crop grips, the Photoshop history), two maps of decoded pictures
and the slice canvas, and a Revit file's slower second read still running for a closed tab. Use `perDrawing` and `markOf`
(`web/src/app/perDrawing.ts`) for anything remembered of a drawing, and `onDrawingClosed` for the rest.

A drawing with Marionette formats is copied into vwx.wasm for its reads (`formatWarm.ts`): the copy began before the
memory its opening took was given back, and then kept it. That memory now goes first: 367 to 124 MB of wasm.

**With the 3D view** (`open-memory-bench.ts --3d`: shown in 3D, 200 objects moved, undone; 2026-12-22):

| | open before | open after, left 20 s | closed before | closed after |
| --- | --- | --- | --- | --- |
| Sweet Home 3D, 34 MB | 305 + 1010 + 423 | 305 + 1010 + 95 | 91 + 329 + 423 | 88 + 98 + 95 |
| IFC house, 25 MB | 146 + 223 + 641 | 146 + 223 + 143 | 88 + 118 + 143 | 87 + 101 + 59 |

The view kept the closed drawing's meshes, pictures and highlight until the next model (`View3D.letGo` now lets them go, and
when another drawing comes to the front in 2D). The modules kept what they had been sent: the drawing's copy in vwx.wasm that
a 3D build opens (`Model.restMirror`), the 3D groups and the plan's boxes in geom.wasm (`packages/geom/src/heldRest.ts`). Each is let go after
20 s without a read and sent again by the next: edits took the same time without the copy (IFC 130 ms against 135), and the first click
in 3D after a rest about 20 ms more. A module holding nothing is started again small, so 330 to 500 MB goes back.
Still open: the 3D view's positions are held twice in the page (the model's meshes and three's merged ones, 107 MB each on the home).

**An edit seen in 3D** (2026-12-22, one object moved with the 3D view shown, until the new model is drawn; median of five). Keeping the
unchanged merged groups was the plan, but merging them again takes 1 to 8 ms on most models and 35 ms on the Sweet Home one: the
time was a fixed 400 ms wait for a pause in the edits. The wait is now three times what the last rebuild took, from 50 to
400 ms (`rebuild3dMs`, app.ts).

| Model | before | after |
| --- | --- | --- |
| Rhino wheel | 480 | 114 |
| Revit 2018 structure | 453 | 89 |
| floor plan .vwx | 431 | 81 |
| Sweet Home model | 732 | 732 |

Moving every mesh of a model (the 3D meshes are read again from their records): each vertex is now read once, not at each of
the six or so corners that share it (`meshGeometry`, model3d.ts), and the shared float reader joins two words where it copied
eight bytes (`f64`, web/packages/codecs/src/bytes.ts: 11.4 to 7.7 ns; 1.2 million offsets the same to the bit).

| | reading the meshes, before | after | the whole edit, before | after |
| --- | --- | --- | --- | --- |
| Sweet Home model | 561 to 575 | 378 | 1,556 | 1,343 |
| Rhino wheel | 135 | 65 | 686 | 410 |

- Open: the rest of the whole-home move is spread thin: finding the changed runs 107 ms, hanging the records 75, keeping the
  undo step 67, UV maps 56.

**Over many edits** (2026-12-22, 3D shown, five objects nudged or pasted 300 times, MB as above). A mesh keeps its vertices in world
places, so a nudge of an import rewrites them: 5.3 MB on the IFC house, 75 MB on the Sweet Home model (457 vertex lists), and a step
held those and two lists of every record between its first change and its last (346,000 and 1.27 million references). The
timelapse's recorder held the new records again, for as long as the drawing was open.

| IFC house | before | after |
| --- | --- | --- |
| opened | 141 + 223 + 189 | 144 + 223 + 59 |
| 300 nudges | 1101 + 1807 + 189 | 257 + 622 + 189 |
| 300 nudges, each undone | 1194 + 3397 + 359 | 227 + 490 + 359 |

- **Undo steps** (`web/packages/vwx/src/undoSteps.ts`, `recordDelta.ts`): cut to the runs that changed soon after the edit, and past 64 MB
  of the newest a big record is kept as the difference between its two sides (4% of its bytes change in a whole-unit nudge along
  an axis, 19% in a fractional one, 43% along two), made again from the drawing on undo. At most 1 GB is kept, the oldest
  steps going first. undoSteps.check.ts: 22,616 comparisons over made-up meshes and 35 public drawings, 0 different.
- **Timelapse** (`web/src/features/timelapse/record.ts`): big records kept and stored as differences too; past 64 MB, changes
  already in the browser's storage are let go of and read back when a timelapse is made.
- 60 nudges of the Sweet Home model add 0.4 GB; the vertex lists alone were 4.5 GB, more than a tab has.
- A move is kept as its arithmetic since 2026-12-22 (`movedOf`, above): about 4% of a mesh's bytes along any axes. Open: a turn still
  keeps about half.

What is left open is the format's own: the Sweet Home drawing is 1.28 million records, 463 MB of bytes in buffers with
5 MB to spare, 282 MB of it mesh faces at 221 bytes each, of which 206 are the same head on every face of a mesh; and
143 MB of `Rec` and `Uint8Array` objects, one of each a record. Less would take faces kept packed under their mesh and
made into records only when asked for, a change to `Rec`, the chunked lists and every edit that splices them.

### Editor start

Measured 2026-12-22 on production builds (`vite build`), headless Chromium, localhost, `start-bench` copies run from
`web/scripts` on ports the other sessions were not using. The machine was shared, so the welcome time swung between
630 and 1,270 ms from one run to the next, with base and lazy builds alike: its medians are no signal here. Long tasks
(150 to 165 ms before the welcome) and bytes were steady.

- **Wasm "twice" is not a second download.** CDP on the page, its workers and the service worker: every module is
  transferred once. The page's request is answered by `public/sw.js` (cacheFirst), and the worker's own network fetch
  is the transfer (initiator `sw.js`, its body bytes); the page's copy is `fromServiceWorker` with no bytes. The bench
  counts both responses, so its wasm figures double. Real transfer at start: 10.8 MB (vwx 4.95, geom 1.83, dwg 1.84,
  dxf 1.75, codecs 0.33, csg 0.09), not 21.5. On a repeat load everything but csg comes from the disk cache; csg is
  fetched by the page before the service worker controls it on a first visit, so it is fetched once more on the next
  visit. Left as it is.
- **dwg.wasm and dxf.wasm at start, kept.** Without the start-time warm (`startFormats` = vwx only), the bench's
  welcome median was 1,087 ms against 1,055 (noise), long tasks 161 against 156, heap 40 MB both. The 3.6 MB they add
  arrive after the welcome, at idle. Waiting for a picker or a drag would make a DWG opened a few seconds in wait for
  1.8 MB to fetch and compile, which the brief rules out.
- **Menu commands loaded on first use: tried, not merged.** 34 modules of 41 click-only commands (branch
  worktree-agent-a69009608ff2e7ddc, a4728d55c): start JS 10.60 to 10.48 MB, no time gained, and a command's first click
  could then fail offline or across a deploy. Not worth it for 1%. Moving their stylesheets with them changed a dialog's
  width through the cascade order.
- **The big start-time code is registered eagerly, not by a command.** Tool classes are constructed in app.ts's tool
  lists (`new XTool(env)`): tools/machine.ts (87 KB of output in main), tools/fasteners.ts (75 KB) with their tables
  (fastenerTables, screwTables, detailScrewTables, setScrewTables: about 100 KB), the ConnectCAD section of
  features/theatre (about 200 KB, added by `addStageRows` and side-effect imports), features/agents/panel.ts (39 KB).
  Loading them on first use needs a tool registry that knows a tool's name, icon and keys without its class, which is not
  a small change.
- **Release notes and the script library out of the start-up code (2026-12-22).** The main script held 316 KB of release
  notes and 452 KB of Python source (the vs module and the Vectorscript translator, pulled in because the Rhino host and
  the plug-ins import runner.ts directly). The notes now load beside the editor and the start screen repaints when they
  arrive; the library is fetched when a script first runs. main 4,483 to 3,715 KB (1,439 to 1,209 KB compressed). The
  notes are still fetched on each first visit (110 KB compressed), only no longer ahead of the editor; the library's
  120 KB is not fetched until used. Checked in Chromium: scripts, Vectorscript, a stop during the fetch, two runs
  started together (the second says Busy), and What's new with its file blocked.
- **The PDF reader stays in the start-up code (2026-12-22).** It is the largest reader there (about 300 of 10,160 KB, in
  the chunk Vite names csgWasm). Its two callers are asynchronous already, so it could be fetched with the first PDF, but
  a PDF would then fail to open offline, or in a tab kept open across a deploy, for 3% less script. SVG, EMF, IFC, DGN
  and DWF readers are 30 to 60 KB each: the same answer.
- **Start CPU (CDP profile, 200 us sampling, before the welcome).** Script self time 140 ms: the menubar chunk 63
  (dock placeShelf and fit, the menu rows), main 35 (module bodies about 12 ms), viewPanes chips and apply 13, `h()` 9,
  renderer.resize 7.6 (its self time is the layout forced by `clientWidth`), toolbar fitSlots 6, viewbar fit 5, dock fit
  4.6. The trace shows 287 style recalculations (about 100 ms) and 56 layouts. Forced reads after writes are the pattern:
  toolbar fitSlots reads `scrollWidth` after each slot it hides (up to nine layouts), dock fit and placeShelf, viewbar
  fit, viewPanes placeChips. Batching those reads changes the code of four layouts and was not done here.
- **Tried, not kept.** A canvas size guard in `Renderer.resize` (no reallocation when the size is the same): the profile
  showed the same 7.6 ms, since that time is the layout, not the bitmap. Reverted. An icon-markup cache in `h()`
  (783 calls, 28 distinct strings): the page's own `innerHTML` time was 6 ms before and 5 ms after, so the 65 ms of
  ParseHTML events in the trace is not parse time in the page. The DOM after the start and after three menu commands
  matched the base build except for random layer ids. Reverted.

### Editor start, measured again (2026-12-22, start-up team)

Production builds (`vite build` of HEAD 8e80a97ff, served by `vite preview`), Playwright's Chromium, headless. Each
number is the median of five runs, and the three builds (base, the PDF table change, and that with the release-log change)
ran interleaved, one after another, five times over. "Fast" is this Mac unthrottled; "slow" is CPU at 4 times and the
page on a 20 Mbit/s line (20 ms latency; the service worker's own fetches are not throttled). Cold: a fresh browser context
for each file. Warm: a second visit in a context whose service worker is in. Files: a public vwx (vw2018, 509 KB), dwg
(AC1027 gh109_1, 102 KB) and skp (SU2016 box, 131 KB), each dropped on the start screen as a File.

Base build, milliseconds from navigation start (welcome: the start page's own HTML is visible; menu: the first click on
the menu button that opens a `.menu-panel`; drawn: the file name set and two frames painted):

| condition | welcome | menu answers | drawn (vwx / dwg / skp) | longest task, all | sum of long tasks | heap MB settled |
|---|---|---|---|---|---|---|
| fast, cold | 65 to 74 | 506 to 534 | 833 / 827 / 792 | 113 to 114 | 185 to 279 | 27 to 29 |
| fast, warm | 63 to 167 | 363 to 490 | 781 / 725 / 662 | 105 to 107 | 179 to 265 | 27 to 29 |
| slow, cold | 144 to 146 | 2,560 to 2,587 | 3,254 / 3,351 / 3,083 | 442 to 445 | 1,233 to 1,396 | 27 to 30 |
| slow, warm | 1,085 to 1,260 | 1,322 to 1,541 | 2,103 / 2,269 / 1,855 | 414 to 435 | 995 to 1,432 | 26 to 29 |

At start, cold: 125 to 127 files, 64 of them JavaScript (about 9.9 MB parsed: main 3.7, menubar 2.0, three.module 0.75,
csgWasm 0.77 with the PDF reader in it, releases 0.32, still 0.34, edit 0.33, model 0.40 MB); 3.4 MB transferred over the
network. Wasm fetched at start (about 10.8 MB): vwx 4.97, dwg 1.84, geom 1.84, dxf 1.75, codecs 0.33, csg 0.09 MB, the
first five between 440 and 580 ms of the fast cold load. The dwg and dxf warm-ups were in place before this pass (startFormats)
and are kept, as above.

The CPU profile (slow, cold, 200 us sampling, up to the menu answer; 1.24 s in all, 0.40 s of it the browser's own parse,
compile, style and layout) puts the cost here, self time at 4 times CPU (about a quarter of it on this Mac):

- `menubar` chunk, 302 ms: `viewPanes.ts` `apply`, `chipsOnly`, `ringOnly`, `placeChips` (about 60 ms: the chip rect is read
  after each write in its loop); `dock.ts` `fit` and `placeShelf` (about 45 ms, forced reads after writes); `toolbar.ts`
  `over` and `scrollTools` (about 30 ms); `viewbar.ts` `fit` (about 20 ms); `docTabs.ts` `render`; `looks/thumbs.ts`
  `lookThumb` (about 10 ms). Forced layout, not parse.
- `main` chunk, 160 ms: `app.ts` `start` (about 11 ms), the `app.ts` fit of the ends, `panels/navigation.ts` `mountPanels`.
- `dom.ts` `h()`, 52 ms self: every UI builder, not one caller.
- `renderer.ts` `resize`, 30 ms: the layout forced by `clientWidth` (the notes above: a size guard did not help).
- `menu.ts` `open`, `update`, `buildPanel`, 35 ms: about 75 `.menu-panel` elements are built at start, most hidden.
- `csgWasm` chunk: `pdfCrypt.ts` module body, about 9 ms (`gmul`: the S-box's inverses found by a 255-step search, 2.8 ms
  in node; the SHA constants, 0.6 ms of BigInt).
- `still` (10 ms) and `three.module` (9 ms): on the start path through static imports (`still.ts` by the render feature's
  importers, `three` by `view3d.ts` and `cornerShade.ts`).

Tried and dropped (within noise against base, the same interleaved medians):

- `pdfCrypt.ts` inverse in the S-box by x^254 (14 multiplies) instead of the search. The table is the same: 255 of 255
  inverses equal, and `pdfCrypt.check.ts` passes. Module body 2.8 ms to 0.8 ms in node. In the page, menu and drawn moved by
  less than their spread (slow, cold, vwx: menu 2,640 against 2,587, spread about 60).
- The release log fetched when the editor is idle, not at start (`news.ts`, `releasesReady`). The chunk still arrives at about
  450 ms, since the start screen asks for it as soon as the editor is idle, and the parsed total is unchanged (10.02 MB).
  Menu and drawn within noise. The "What's new" link is still shown once the log is in, and its click reads the list.
- Warming the csg module at idle instead of at start: not built. The `csgWasm` chunk stays at start (`app.ts` imports the PDF
  reader statically), so only 90 KB of wasm would move, and `csgLimit()` caps a boolean's triangles until that module is in, so
  a boolean in the first second would be done differently. Not worth it.

Remaining, with who could take it: the menubar's layout reads (viewPanes, dock, toolbar, viewbar: the forced reads after
writes, about 150 ms of the slow menu time) belong to the UI team, and batching them changes four layouts. `three.module`
and the render engine's `still` chunk (about 1 MB parsed at start) need the render and view teams to make them lazy with
their first use waiting. The PDF reader (about 300 KB) stays at start by the decision above.

Measurement notes: the start page's HTML is visible before any script runs, so "welcome" is not a working screen; the
first real answer is the menu. First paint is not captured in the cold runs (reads 0). The page's script parse is the
Debugger's scriptParsed (it counts wasm too); workers are not counted. One thing not explained: on the slow warm load the
start page shows at 1,085 to 1,260 ms against 144 ms cold, which the service worker's path for the HTML or the styles may
explain; not looked into here.

## Resolved weak points

- Copy + paste of 1,000 objects, edits team 2026-12-22 (IFC clinic, `scripts/view-bench.ts clinic`, worst frame, median of
  three; the machine was shared, load 5 to 10): 433 to 300 ms before this, 517 in the 2026-12-22 pass above. The profile
  (`BENCH_INCLUSIVE=1 ... --top 30`, now over the timed runs only) showed the copy's own base64 (`toBase64`, about 115 ms
  a run) and the paste's decode of each record (`fromBase64`, `atob`, about 130 ms a run), both made on the frame.
  Now: a copy keeps its records' bytes (edit.ts `copiedBytes`), the paste and the held-part check read those, and a record's
  text is made only when it is read; the system clipboard's text is written after the copy's frame, in slices of 32
  records a task (`src/app/clipboardText.ts`, `publishCopy` in commands.ts), and a paste while that write is pending takes
  this window's copy rather than wait for the browser to answer. Checks: `packages/vwx/src/clipboardKept.check.ts` (kept
  bytes read back the same as a JSON read, held check the same, a changed text read as its new text: 0 differences),
  `src/app/clipboardText.check.ts` (the sliced text is JSON.stringify's for 0 to 2,000 records: 0 differences).
  Not done: the copy's own array copy of each record (`slice`, the GC it makes), the paste's slice of each kept record,
  and reading a Rodeo copy from the system clipboard in another window (JSON.parse of its whole text on each paste there).
- Paste and duplicate renumbering, edits team 2026-12-22: `withinOf` (src/app/copyNumbers.ts) scanned a layer for every
  id pasted or duplicated, so 1,000 objects on one layer scanned it 1,000 times (50 ms a run in the profile). It now scans
  a layer again only after the set has grown since its last scan, in the same order (`src/app/copyNumbersWithin.check.ts`:
  7 orders on 577 to 608 made-up objects, 0 differences).
- Splicing many records, edits team 2026-12-22: `Model.splicedRecs` (model.ts) took each splice's new records with
  `Chunked.slice`, which walks every chunk before the splice, so a group of 1,000 walked the list 1,000 times. It reads
  them one by one now. `rebuild.check.ts`, `rebuildWalk.check.ts`, `spliceWasm.check.ts` and `objectIndex.check.ts` all
  pass (the same records, the same tree). Group and ungroup of 1,000 stay near 83 to 100 ms worst, within the noise here.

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

## Exports

Big exports no longer hold the page: the writer runs in a worker of its own (`ifcWrite.ts`, `rhinoWrite.ts`, `modelWrite.ts`,
with the shared `writeInWorker` in `exportAside.ts`), and a model under 50,000 triangles stays on the page (the worker's start
costs more than the page is held for). A drawing export that reads the drawing itself (SketchUp, DXF, EPS, OBJ) goes to
`drawingWrite.worker.ts`: the page sends the drawing's records in one message and the worker makes the drawing from them and
runs the same job (`drawingRun.ts`) as the page would; a drawing under 10,000 records for SketchUp, 50,000 for DXF and EPS
or 100,000 for OBJ, or one with parts still in its file, stays on the page. The page's 3D resolution and the Parasolid solids
it has decoded go too, as neither is in the records. The bytes are the same on both routes: `web/scripts/export-check.ts` writes each
drawing both ways on the dev server and compares SHA-256 digests, with the clock and the random numbers seeded
(`exportAside.ts`, compiled out of a production build; the production JavaScript has no trace of it). Latest run: 37 of 37
pairs the same over 10 public files (IFC, 3DM, 3MF, COLLADA), the worker route ran for 17 of them. Drawing exports, 2026-12-22:
44 of 44 pairs the same over 11 files (SketchUp, DXF, EPS, OBJ), the worker route ran for all 44, with a resolution that isn't
the default and 31 decoded solids in one file (leaving either out of the message was caught). A planted one-byte
fault was reported as DIFFERENT; a worker that fails before it is ready falls back to the page with the same bytes; a
worker that fails mid-write rejects with its message.

- The interface, 2026-12-22 (`web/scripts/ui-bench.ts`: palettes, dialogs, searches, selection commands, views; it cancels or
  undoes each). Three big drawings with nothing selected, and the 344,000-record IFC house with 200 objects and with everything
  selected: nothing there needed fixing. With a selection the slowest are Detach Record 108 ms and the 3D display modes 85 to 98;
  on the 1.27-million-record home Center Drawing on Internal Origin takes 199 (one walk of the drawing, run once: left). A 300 px
  turn of the 3D view paints in 360 to 390 ms over about 20 frames. Not measured: the home and the Revit file with a selection,
  what opens no dialog in that state (about half the rows), and how long a first 3D model takes to show after a view switch.
- Chrome against Node for each export, 2026-12-22, on the same house: only SketchUp was slower in Chrome (a route not taken,
  below). 3DM was the slowest left there, 3.1 s, and 3.7 of its 5.2 s in Node was rhino3dm deflating at zlib's level 9, which it
  has no setting for: its table's level 9 row is now given level 6's numbers before the module starts
  (`packages/rhino/src/quickDeflate.ts`; left alone when the table isn't there once). 5.2 to 1.8 s in Node, 3.3 to 1.3 s in
  Chrome, files 0.3% bigger. Checks: `quickDeflate.check.ts`, `scripts/export-check.ts 3dm` 11 of 11 the same. STL, USDZ, STEP and IGES gave no file to compare.
- EPS and EMF writers, 2026-12-22 (`packages/pdf/rust/src/page_ops.rs`, `packages/eps/rust/src/write.rs`): the page's tokens
  are read one at a time out of its text rather than copied into a list, a number is read without a string of its own, and EPS
  lines are written straight into the file's pieces. EPS 4.9 to 2.7 s on the home, 2.4 to 1.3 on the Revit file, 1.2 to 0.6 on
  the house; EMF 2.6 to 1.7, 1.1 to 0.7, 0.57 to 0.37. 17 public files, 34 outputs, the same bytes; `epsWriteWasm.check.ts`,
  `emfWriteWasm.check.ts`. Left: a page of a drawing over the mirror's cap (`MIRROR_MAX_BYTES`) is drawn by the TypeScript
  (1 s on the home), which is that cap's choice.
- Big text files made by the converter in Node, 2026-12-22 (`encodeParts`, codecs): a million characters or more goes to the
  engine's encoder, not through codecs.wasm (217 to 23 ms at 248 M characters, and no two copies kept in its memory). STEP
  of the house 1.6 to 1.0 s, the run's peak 690 MB lower; STEP, OBJ, IFC and Collada the same bytes with time and chance fixed.
- Placing one very large part, measured and left, 2026-12-22 (a public 2.44-million-record Navisworks model, 2.7 s, peak 2.4 GB
  in Node): 719 of the TypeScript's 901 ms is garbage collection, for one view a face. Tried: a young-generation heap of 32, 64
  and 128 MB, no gain on it, on a smaller one or on the home (the faces live on, so they are copied whatever the size). A
  record costs about 230 bytes of heap in Node besides its own bytes: a 96-byte view, a 104-byte `Rec` and its places in lists
  (`Rec` has ten slots, only `keyed` could go). Less than that needs faces held as packed runs with no object each until one
  is read, which changes every reader of records: a project of its own, for Cal to choose.
- What the slowest opens are made of, 2026-12-22 (Node, public samples), for the next session: the IFC clinic (1.55 s) is mostly
  web-ifc, 440 ms of it handing property lines over one by one (`GetLines`); the STEP part (2.0 s) is OpenCascade; the Sweet
  Home loft (2.4 s) is its own reader's inflating and OBJ text (1.5 s) and placing (0.6 s); a 2.7 s Navisworks file is placing
  one very large part, which is over the batch op's part cap and made by the TypeScript on purpose (memory).
- EMF, 3DS and PDF exports (and Print) in the same worker, 2026-12-22, from 100,000, 300,000 and 500,000 records. The page is
  held on the Loft: EMF 1,483 to 233 ms, 3DS 850 to 300, PDF 533 to 233; in all they take 1 to 1.4 s longer there. 33 of 33 pairs
  the same bytes over the 11 files (`export-check.ts emf 3ds pdf`; it presses Export in PDF's dialog). Print uses the same job,
  not run by the check.
- SketchUp export by the Rust writer in the worker, 2026-12-22: skp's writer takes its module only once warm, a page warms it
  while the export asks its version, and nothing did in a worker, so there (and for a Save As that asks nothing) the whole file
  went through openskp's TypeScript. `formatWasm.ts` now warms a module as a worker starts it (the codecs' XML reader, gated the
  same way, gets it in the import workers too). The Loft (567 MB) then ran the module out of its 4 GB: the stream was copied
  before it was read, the file was held up to three times, and each edge and textured face had a list or a map of its own. Now
  the stream is taken, the file is written once as the answer, sections grow by a quarter, and the maps hash cheaply
  (`packages/skp/rust/src/fast.rs`). In all, worker against the TypeScript on the page (the same bytes): Loft 13.3 s against 33.6,
  344,000-record IFC 1.6 against 3.0, 187,000-record one 0.95 against 1.5. The module's memory: over 4 GB (it failed) to 2.56 GB,
  most of it one 162 MB object's faces. In Node 10.2 to 7.9 s. Left: the recorder's TypeScript, 1.5 s of that.
- Drawing exports in a worker, 2026-12-22 (`drawingWrite.ts`, `drawingRun.ts`, `drawingWrite.worker.ts`). Sweet Home 3D Loft,
  1,276,192 records, 463 MB of record bytes; one structured clone of them takes 334 ms on the page (the worker route's worst
  frame). Dev server, one run each, shared Mac (other teams' jobs ran alongside, so totals move by about 5 to 10%):

  | Export (output) | Page before: total / worst frame | Page now: total / worst frame | Worker forced: total / worst frame | Gate (worker): total / worst frame |
  |---|---|---|---|---|
  | SketchUp (567 MB) | 35,446 / 34,965 ms | 37,823 / 37,265 ms | 36,954 / 217 ms | 33,971 / 183 ms |
  | DXF (281 MB) | 1,520 / 1,517 ms | 1,513 / 1,483 ms | 2,497 / 200 ms | 2,565 / 200 ms |
  | EPS (61 MB) | 3,850 / 3,217 ms | 3,892 / 3,217 ms | 4,195 / 217 ms | 4,182 / 150 ms |
  | OBJ (102 MB) | 810 / 783 ms | 819 / 783 ms | 1,764 / 167 ms | 1,784 / 183 ms |

  Peak JS heap of the page: SketchUp 3,724 MB on the page against 968 MB with the worker (the worker's own heap is not
  measured). The worker costs wall time (DXF +0.9 to +1.0 s, OBJ +0.9 s, EPS +0.3 s, SketchUp about +0 to +3 s in noise): the
  clone and the worker's own build of the drawing (its index and meshes, which the page had already). The worker is
  worth it where the page is held: the SketchUp page hold is the writer's whole time, DXF, EPS and OBJ are held 0.8 to 3 s
  on the Loft and 17 to 100 ms on a 21,000-record drawing (under the gate, the page keeps them).
- Gate, drawing exports, 2026-12-22 (page and worker forced; worst frame, total): Sweet Home 3D Example2, 21,242 records:
  SketchUp page 17 ms worst (288 total), worker 17 (325); DXF 17 (31), worker 17 (110); EPS 50 (85), worker 17 (138); OBJ
  17 (22), worker 17 (92). Example3, 180,177 records: SketchUp page 2,033 (2,166), worker 17 (2,429); DXF 300 (308), worker 17
  (440); EPS 650 (761), worker 17 (878); OBJ 100 (142), worker 17 (288). SketchUp holds the page 533 ms for a drawing of 18,240 records of
  solids, so its gate is 10,000.
- Checks, drawing exports: `export-check.ts skp dxf eps obj` over 10 public files (IFC x5, SH3D, DXF, SKP, 3DM, VWX): 39 of 39
  pairs the same (SketchUp 566,749,473 bytes, DXF 280,980,347, EPS 60,986,696, OBJ 102,222,609 on the Loft). A planted fault
  (the worker drops one record from the middle of the Loft) was reported DIFFERENT (the file came out 123 bytes shorter); the
  plant was removed. Production build (`vite build`, main chunk 3,718,709 bytes before, 3,721,823 after: +3.1 KB raw, +1.2 KB
  gzip; `drawingWrite.worker` 361 KB, its own asset): Loft dropped on the window, File > Export > Export SketchUp, the download
  566,749,473 bytes (the dev server's size), `drawingWrite.worker` fetched, 36.5 s to the download.
- Not moved: glTF (worst frame 100 ms) and FBX (worst 200 to 233 ms). A FBX worker held the page 400 ms on the Loft (the clone),
  so it would have held longer than the page does.
- Explained, no fault: the OBJ text of the same imported file differs from one run to the next, in Node too (AC20-FZK-Haus,
  416 lines of diff, every one an `o` line's name). An object's name ends in eight digits of its id, and an import gives its
  objects new ids each time. Order, vertices and faces are the same; `SAME=1` in flow-bench fixes the ids for a comparison.
- IFC export in a worker, 2026-12-22: clinic (279 MB output) page held 3,833 to 3,967 ms worst, a worker with the input
  sent in pieces about 100 ms worst, median wall 3,635 ms against 3,900 (-7%). Sweet Home 3D Loft (196 MB): page 2,300 to
  2,717 ms worst, worker 17 ms steady (417 to 667 ms on the first, cold, export).
- 3DM export in a worker, 2026-12-22: Loft (56 MB): page held 20,216 to 20,566 ms worst, worker 17 ms steady (383 to 600
  ms on the first export); wall 21,044 against 20,457 ms (+3%). Peak renderer memory 2.7 GB against 3.7 GB.
- STEP and IGES in a worker, 2026-12-22 (`brepWrite.ts`, `modelWrite.ts`, from 20,000 triangles; `export-check.ts step iges`, same bytes
  as on the page). Worst frame, page to worker: STEP Loft (1.7 GB) 22,816 to 300 ms, bedlam 1,000 to 33, ifc4rac 967 to 67, Smiley
  350 to 33; IGES ifc4rac (617 MB) 1,933 to 67, bedlam 1,567 to 17, Smiley 583 to 33. Wall time 1 to 17% more, none more on the Loft.
  An IGES the module can't hold (from about 800,000 triangles) is refused with "Try STEP": the TypeScript it fell back to ran out
  of a 4 GB heap at every size tried, and took the tab with it.
- 3MF in a worker, 2026-12-22: Loft (46.6 MB): page 5,000 to 6,683 ms worst, worker 17 ms; wall 5,106 against 5,096 ms.
- COLLADA in a worker, 2026-12-22: Loft (112 MB): page 833 to 900 ms worst, worker 17 ms steady (400 ms first export);
  wall 958 against 880 ms (+9%, the worker's own start).
- Small drawings stay on the page: Two-Building IFC sample (AP14, 10 to 60 KB output) page held 7 to 33 ms; a worker
  took 36 ms against 12 for 3MF, 25 against 20 for COLLADA and 146 against 39 for 3DM (median wall).
- Not kept, 2026-12-22: a single structured-clone of the whole IFC input to the worker (worst 600 ms, wall +13%; the
  pieces of about 100,000 objects replaced it); the IFC module's encode on the page (one synchronous wasm call, about 0.9 s
  of encode plus about 2.4 s of module, so it cannot be sliced); a 30-second keep-alive worker for COLLADA (the cold start
  is the same either way, so it was dropped).
- Gates per format, 2026-12-22 (dev server, page and worker forced, `exportAside.minTriangles`; median wall and worst frame):
  3DM 15,000 triangles. Sphere Decals (18,752 triangles) held the page 450 to 480 ms, the SketchUp sample (18,792) 83 to 133 ms,
  AC20-FZK-Haus (21,842) 117 to 150 ms, Building-Architecture (1,170) 17 to 33 ms; the worker costs 80 to 100 ms of wall time
  at 18,000 triangles (AC20 160 against 281 ms, SketchUp 123 against 227 ms, Sphere Decals 477 against 573 ms), so below
  that size the page is kept. Between 1,170 and 18,000 triangles is not measured.
  3MF 50,000: at 18,752 to 21,842 triangles the page held 17 ms and the worker added 50 to 80% wall time; at 342,426 (ifc4rac)
  the page held 450 ms and the worker 487 against 536 ms.
  COLLADA 300,000: at 18,752 to 21,842 the page held 11 to 17 ms and the worker doubled the wall time (20 to 23 against 45
  to 52 ms); at 342,426 the page held 67 ms and the worker was 30% slower in wall time (107 against 138 ms). Between 21,842 and
  342,426 is not measured.
- Production build, 2026-12-22: `vite build` (main chunk 3,715,320 bytes before, 3,718,676 after, +1.2 KB gzip; the three writer
  workers are bundled as their own assets) and `vite preview`, the Loft sample dropped on the window and each export run from the
  File menu in Playwright: IFC 195,982,877 bytes, 3DM 56,435,584, 3MF 46,590,260, COLLADA 112,198,610, each with its worker
  started (`ifcWrite`, `rhinoWrite`, `modelWrite`), worst frame 400 to 417 ms on the first export in a fresh page (the
  first export's own warm-up; the same export on the dev server is 17 ms once warm). Not measured: a second export in the
  same page on the production build.
- Mid-write failure, 2026-12-22: a throw in the 3DM worker's `try` reached the user as the toast "Rhino 3DM export failed:
  planted: worker failed mid-write" (dev server, Playwright). The plant was removed afterwards.
- Other exports on the Loft sample (page held, worst frame, median wall, from `scripts/.export-bench-scratch.ts`, not kept
  in the repo, 2026-12-22 before the drawing exports above): SketchUp 38,815 ms (38,893), EPS 2,767 (3,382), 3MF and 3DM and
  IFC and COLLADA as above, DXF 1,350 (1,388), 3DS 733 (775), OBJ 767 (821), EMF 1,100 (1,717), PDF 583 (637), FBX 183 (235),
  SVG 283 (304), PLY 83 (131), GLB 117 (158). Not worth a worker: GLB, PLY, SVG and FBX (under 300 ms held). SketchUp, DXF, EPS, OBJ, EMF, 3DS
  and PDF are done (above): no export holds the page over 300 ms now.

## Notes
- **Memory still held by a big open drawing (measured 2026-12-22, not started).** Of about 1 GB of buffers behind a public
  1.27M-record home, 468 MB is the drawing's own record bytes, held once. Only packing runs of mesh-face records goes
  lower, and every reader of records would have to know the packed form. Separately, about 107 MB is 3D positions held
  twice (the model's and the view's); sharing them must keep the copies that worker posts transfer away.
- **Undo, the timelapse and a shared drawing work an edit out once between them (2026-12-22).** Each compared the same two
  record lists (changedRuns), and undo and the timelapse each packed the same big records as differences (deltaOf) and
  kept a copy. They now share one answer, held weakly by the list or record it is about (sharedRuns, sharedDelta). A move
  in a public 1.27M-record home: changedRuns 127 to 69 ms, deltaOf 71 to 44 ms. `undoSteps.check.ts` compares shared
  answers with fresh ones; 19,851 checks over ten public drawings, 0 failed. What a move of that home still costs is its
  size: it is one object, so every mesh is moved, redrawn and hung again.

## 2026-12-22 commands bench (commands team): what is over 100 ms, and why it stays

`web/scripts/ops-bench.ts` now times 12 more menu commands (align, distribute, rotate, rotate each, mirror, scale, align to
grid, select similar, zoom to selection, isolate (Show Only), unhide all, switch layer), which call the menus' own functions
through `window.__cmd`, and six more drawings: a Revit 2022 basic project (935 objects), a JT 9.5 coffee maker (65), a glTF
Avocado (1 object), a Navisworks cache (`.nwc`, 7,279), a FreeCAD 1.1 file (15) and the bedlam floor plan with its textures
(3,170). The glTF and FreeCAD files have no objects the everyday edits can take ids from, so their delete, move-to-layer and
symbol rows fail (`TypeError`), and their group rows say nothing to group. Not timed: find and replace (a dialog, no command
function), offset and trim (no menu command function), edit symbol and leave (`editSymbol` needs a definition index the bench
does not read), object info changes (they go through `setAttributes`, as colour one does), and a saved view switch (its code
is in the panels, not exported). Two bench fixes came with it: the menu rows run on the active layer, and the modules they
use are imported by address when the page has not loaded them.

Timed 2026-12-22, one run of each drawing in Chromium (`npx tsx scripts/ops-bench.ts`, and `--3d`), median of three per
command, milliseconds from the call to the frame that shows it (the call alone in brackets where it differs).

| Drawing | Mode | Command over 100 ms | Shown | In the call |
|---|---|---|--:|--:|
| sh3d home, 457 objects | 2D | bytes to save | 646 | 635 |
| sh3d home | 2D | move 200 | 163 | 81 |
| sh3d home | 2D | group 20 | 124 | 85 |
| ifc4 house, 809 | 2D | paste 20 | 132 | 111 |
| ifc4 house | 2D | bytes to save | 202 | 187 |
| rvt omar, 3,651 | 2D | bytes to save | 170 | 156 |
| nwc cache, 7,279 | 2D | bytes to save | 271 | 262 |
| nwc cache | 2D | to a layer | 102 | 48 |
| vwx 2018, 15,946 | 2D | bytes to save | 103 | 97 |
| sh3d home | 3D | move 200 | 319 | 80 |
| sh3d home | 3D | group 20 | 170 | 98 |
| sh3d home | 3D | delete one | 136 | 69 |
| sh3d home | 3D | hide a class | 139 | 18 |
| sh3d home | 3D | make a symbol | 105 | 35 |
| dgn water mains, 66,054 | 3D | duplicate one, delete one, undo, redo, group 20, hide a layer, to the front, to a layer, make a symbol | 119 to 149 | 40 to 74 |
| nwc cache | 3D | move 200, group 20, to a layer, make a symbol, duplicate one, delete one, undo, hide a class, turn one, and 5 more | 101 to 153 | 24 to 61 |
| ifc4 house | 3D | move 200 | 111 | 20 |
| rvt 2022, 935 | 3D | align 20 | 104 | 23 |
| JT 9.5 coffee maker | 3D | move 200 | 104 | 19 |
| dwg 2018, dxf, dgn plan | 3D | 4 to 10 edits each at 100 to 103 | 100 to 103 | 25 to 36 |

Where the time goes (`--top 12` profiles, the worst of each):

- **bytes to save, sh3d home (646 ms).** `toBytes` → `writeContainer` → one vwx.wasm function (465 ms of self time) and
  `joinRecordChunks` (46 ms). It is the container's own write, which compresses the whole drawing: a format writer's cost,
  not an everyday edit's. Not changed (format territory, and changing the compression changes the bytes).
- **move 200, sh3d home, 2D (155 shown, 78 in the call).** `scene.ts` `cullIndex` rebuilds the layer's cull boxes after
  every edit, and 53 of its 78 ms is `meshPlan` for the 200 moved meshes: a moved mesh has new record bytes, so its plan
  lines (WeakMap by record bytes) are made again. Not changed. Shifting the old plan lines by (dx, dy) would be the fix, but
  `meshPlanLinesTs` merges points by their coordinates rounded to 1/1000, so a shifted plan could merge differently at the
  rounding edges: not exact, and correct comes first.
- **move 200, sh3d home, 3D (319 shown, 80 in the call).** `buildModel3d` → `walkGroup` → `meshGeometry` (59 ms of self
  time). The untouched meshes are kept (the walk is incremental); the 200 moved ones are made again, for the same reason as
  above. Not changed.
- **paste 20, ifc4 house (111 in the call).** `pasteAt` (edit.ts), its own 25 ms, garbage collection 20, `instantiateQuickly`
  14, the commit's `rebuild` 16. One suspect was tried and dropped: `pasteAt` built its plug-in format table by scanning
  `doc.recs` (a flat copy of the whole record list, rebuilt after every edit). Building it only when a pasted item has a
  format, from the chunks, gave 112.0 ms against 112.0 ms for the old code (median of five pairs, alternated, `ab` runs):
  no gain, reverted.
- **group 20, sh3d home, 2D (85 in the call).** `commit` → `rebuild` (model.ts:1567) 51 ms: `rehangSpliced`, `hold`
  (recChange.ts) and `splicedRecs`. The rebuild of a structural edit, not one object's cost. Not changed.
- **3D edits on the dgn water mains (about 120 ms each, 34 ms of it in the call).** After delete, duplicate and undo the first
  read goes through `onDocChange` → `pruneSelection` → `doc.object` → the object index's `patch` (34 ms). The same edit in 2D
  stays under 100 ms. A node probe of the same deletes (no editor, no 3D view) costs 1 to 2 ms in all, so the extra time
  comes from what the editor does around the edit in 3D, not from the index alone. The line numbers the profiler gives for `objectIndex.ts` do not match the file, so the cause inside `patch`
  was not pinned here; it was found the same evening, see the next section.

Fixes this pass: none committed. The one tried (the paste's format table) showed no gain and was reverted; each of the causes
above is exact-or-nothing, and the two that would be big (the moved meshes' plan lines and geometry) need a shift that is
not bit-exact, or a change to the 3D builder's keeping, which is the sh3d team's and the 3D view's area.

## 2026-12-22: objects put in or taken out of a big group

An imported drawing is one group, and `patchInside` only answered when each record had another in its place. A delete, copy,
group, undo or redo changes how many there are, so the object index read the whole group again: all 66,054 objects of the DGN
water mains for one line. (The Node probe above missed it because the drawing has no group until the editor imports it.)
`patchHeld` (objectIndex.ts) reads what is new, drops what is gone, reads the groups round them again and keeps the rest. It
hands back to the old way inside anything but plain groups, when the change could move which records are objects, and when
something that draws in plan comes or goes beside a mesh.

DGN water mains, `ops-bench.ts mains`, median of three, two runs each way, alternated, ms to the frame that shows it:

| Command | 2D before | 2D now | 3D before | 3D now |
|---|--:|--:|--:|--:|
| duplicate one | 77, 105 | 47, 51 | 118, 133 | 99, 106 |
| delete one | 73, 75 | 55, 56 | 120, 133 | 97, 107 |
| undo | 68, 82 | 47, 54 | 119, 133 | 82, 83 |
| redo | 66, 71 | 46, 47 | 118, 119 | 82, 82 |
| group 20 | 86, 90 | 42, 57 | 119, 133 | 83, 83 |

`objectIndexInside.check.ts` now also groups and ungroups, and fails if `patchHeld` never answers: 2,422 checks on made-up
and public drawings, 0 failed. Planted faults in the runs after the change, in the groups' own bounds and in the mesh rule
each fail it. Dropping three of the guards (`owned !== known`, `eb += next - ea`, a kept record whose parent changed) does
not, so no case in the check reaches those. `ops-bench.ts --same`, 2D: 45 steps on the DGN and 46 on the sh3d home, 0
differ. The rest of a 3D edit is in the next section.

## 2026-12-22: one edit shows in 3D at once

With the index out of the way, about 40 ms of a 3D edit on the DGN was work and the rest a timer: the 3D model waits for at
least 50 ms of quiet after an edit (`REBUILD_3D_LEAST_MS`, app.ts), so a held arrow key does not rebuild it at every repeat.
An edit more than 100 ms after the last one, when the last rebuild took 25 ms or less, now goes straight through; the ones
that follow it closely wait as before.

`ops-bench.ts --3d`, ms to the frame that shows it, median of three (before: two runs; now: one):

| Command | DGN before | DGN now | sh3d before | sh3d now |
|---|--:|--:|--:|--:|
| move one | 82, 97 | 35 | 71, 86 | 28 |
| colour one | 81, 83 | 42 | 73, 87 | 21 |
| duplicate one | 83, 106 | 60 | 86, 86 | 20 |
| delete one | 97, 108 | 58 | 103, 105 | 52 |
| undo | 82, 93 | 42 | 70, 71 | 54 |
| to the front | 119, 135 | 84 | 70, 71 | 41 |

Move 200 and group 20 on the sh3d home are unchanged (about 300 and 165 ms): there the meshes themselves are made again.

## 2026-12-22 night: many meshes moved or grouped (redraw team): tried, nothing landed

Target: move 200 and group 20 on the sh3d home in 3D (about 300 and 165 ms to the frame). Nothing is committed: the two
ideas below were measured, and neither beat the TypeScript. `BENCH_PORT=5521 ops-bench.ts --3d --op "move 200" --top 40 sh3d`,
ms to the frame (`call` is the call alone).

Where the time goes now (one profile, `--top 40`): after the call (about 220 of 297 ms),
- `meshGeometry` (model3d.ts) remakes the 200 moved meshes: 69 ms inside `walkGroup`, 56 ms of it its own loop (per face:
  `readAttrs` 4.5 ms, `tdmdInt` 6.5 ms, which runs twice per face, `ownTexture` and then `textureOf` on the same record;
  `Growing.take` 3.9 ms; the `Map` key string). `apply` (model3d.ts:249) 8 ms.
- `view3d.ts` `build` and `merge` 18 ms: a group holding a moved mesh is merged again whole (`sameMeshes` fails for it).
- `buildModel3d` 105 ms in all with `walkChildren`; `setModel` 18 ms; `bufferData` 2.6 ms.

Inside the call (about 79 ms): `moveObjects` → `translate` 19 ms (`translateRecord`, `planBounds` 9 ms self), `commit` 56 ms
(`onDocChange`: quickstart's `hasObjects` → `index` → `objectIndex.update` 42 ms, of which `patch` 19, and `replaceInfo`'s
`indexOf` per moved object; the timelapse's `pack` → `movedOf` 12 ms).

Tried, in this order (median of three per row, alternated where two were run):

| Variant | Shown, ms | In the call, ms | Result |
|---|--:|--:|---|
| Before (HEAD) | 304, 303, 320 | 81, 83, 84 | |
| `textureOf` given the face's own texture already read (`textureFrom`, no second `tdmdInt` per face) | 292, 316, 320 | 80, 85, 86 | no gain beyond the noise (about 15 ms run to run); reverted |
| `meshGeometry` through vwx.wasm op 619 (`mesh_geometry` in model3d_body.rs), TypeScript body kept as the fallback | 634, 585, 552 | 92, 87, 82 | about twice as slow: each walked mesh's children, grandchildren and class data are copied into the call's objects, and the loop in Rust is not where the time is; reverted |

Check run on the op 619 variant: `vwxModel3dBodyWasm.check.ts` passed (113,957 comparisons, 0 failures, 0 handed to the
TypeScript). That only means something once its reference is the TypeScript body: with `meshGeometry` routed to the module
its reference was the module itself, so the check compared it with itself. Any future route of `meshGeometry` must point
the check's `meshShape` at `meshGeometryTs`.

Not tried, and why: shifting the old plan lines for a moved mesh (not bit-exact, see 2026-12-22 above); batching the 200
remade meshes into one wasm call (the variant above shows the per-mesh boundary cost; a batch would need the whole walk
inside the module, which op 941 already does for big drawings, and the sh3d home is below its threshold); group 20's rebuild
(`rehangSpliced`, `hold`, `splicedRecs`, 51 ms: already walks only the records the splice reached, so no whole-list walk was
found to remove; not profiled further). Open for a next session: `objectIndex.replaceInfo` looks each moved object up
with `indexOf` in its layer's list (a map from object to position would drop it: about 0.5 ms here, more on a layer of
thousands); the timelapse's `movedOf` (12 ms per move) could run after the frame, if its inputs are kept.
