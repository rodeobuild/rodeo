# Editing commands and calculators

Claimed by: worktree-agent-a0eeb7d4cdc34a9ab (team geom)
Paths: `web/src/app`
Crates: geom (21 Make 2D, 24 calculators, loft and Power Pack), building (roofs, spaces, massing, adjacency, framing), site (retaining walls).

## Brief

The menu commands under web/src/app that no other section owns. Most of the big ones route their shapes through
building, geom and site. Left: per-pixel image effects (every slider change), the PNG quantiser, the engineering
calculators (beam statics, section properties, conductors, conduits), align and distribute, and the building
package helpers still in TypeScript (roof solid faces, space drawing, massing rings, adjacency scores). Start with the
image effects and the quantiser (per-pixel), then the building helpers, then the dialogs' maths.

## Items

- [x] ✅ **Image effects** — `web/src/app/imageAdjust.ts` — psd op 11 (applyEffects) — `web/packages/psd/src/imageEffectsWasm.check.ts` — applyEffects, tone, boxPass, blurred, sharpen and soften in `web/packages/psd/src/imageEffects.ts` (TS body `applyEffectsTs`) and `psd/rust/src/image_effects.rs`; one call per slider change, the result copied back into the picture; isPlain and needsAlpha go with them; 360 made-up pictures and 32 single-effect cases, 0 differences, nothing handed over. Auto-Level stays in `imageAdjust.ts` (see the new line below)
- [x] ✅ **PNG colour quantise** — `web/src/app/pngQuantise.ts` — psd op 12 (quantise) — `web/packages/psd/src/quantiseWasm.check.ts` — quantise (median cut, its key table in place of the Map) in `web/packages/psd/src/quantise.ts` (TS body `quantiseTs`) and `psd/rust/src/quantise.rs`; one call per picture, palette and indices back as bytes; 420 made-up pictures (sizes 0×0 to 33×9, four colour kinds, four alpha kinds, palette sizes 1 to 300), palette and indices equal byte for byte, 0 differences, nothing handed over; the PNG writing (indexedPng, deflate) stays in `pngQuantise.ts`, see the PNG row filter line
- [x] ✅ **Compress images transparency scans** — `web/src/app/compressImages.ts` — psd op 13 (hasClearPixels) — `web/packages/psd/src/clearScanWasm.check.ts` — hasClear's band scan in `web/packages/psd/src/clearScan.ts` and `psd/rust/src/clear.rs`, one call per band; 1,830 made-up pictures and lengths, 0 differences, nothing handed over; 4096 × 4096 opaque 18.8 ms TypeScript against 7.1 ms module, 512 × 512 0.28 against 0.10. mayBeClear stays in `compressImages.ts`: it walks a few PNG chunk headers and reads no pixels, so crossing the file's bytes would cost more than the walk
- [ ] ⬜ **Auto-Level** — `web/src/app/imageAdjust.ts` — — — — autoLevel: one histogram pass over the picture each time Auto-Level is clicked; a few dozen lines, kept TypeScript (one call per click)
- [ ] ⬜ **PNG row filter** — `web/src/app/pngQuantise.ts` indexedPng — — — — per-pixel choice of the Up or no filter for each row of indices on every indexed PNG write; the deflate is the browser's CompressionStream and stays there
- [x] ✅ **Roof creation** — `web/src/app/createRoof.ts` — building roofShapes (1–10), wallPolys 453 — `web/packages/building/src/roofBuildWasm.check.ts` — buildRoof's solid-face builder is now roof shape op 10 (`web/packages/building/rust/src/roof_shape.rs`), one call per follow of the roof spec; setup parsing stays with the [building ledger](building.md) Roofs line
- [ ] 🟡 **Spaces** — `web/src/app/spaces.ts` — building spaceWalls, wallPolys, spaceRooms; vwx space — `web/packages/building/src/spaceFiguresWasm.check.ts` — the perimeter loop (figuresOf, now `roomFigures`) and labelPoint (`web/packages/building/src/spaceFigures.ts`) run in building module 41 (ops 4101, 4102, `rust/src/space_figures.rs`), 5,600 inputs 0 differences. Left: drawSpace and reshapeSpace in `web/packages/building/src/spaceDraw.ts` are session calls (addObject, setSpaceValues, setRing) and stay TypeScript by nature; their maths already runs in Rust (vwx figuresOf 1236, prismFaces 1380, volumeSpan 1381, labelParts 601); figureValues is field text and units, words
- [x] ✅ **Massing model** — `web/src/app/massingModel.ts` — building massingShapes (floorLevels 2201, massing 2202, limitsRing 2203) — `web/packages/building/src/massingBuildWasm.check.ts` — massing (walls, floors, roof in one call, the roof by buildRoof's composition) and limitsRing in Rust, `massingShapesWasm.check.ts` passes; shadowRings (a few sums) and floorUsages (a string split) stay TypeScript, too small to cross for; when the spec changes
- [x] ✅ **Adjacency diagrams** — `web/src/app/adjacency.ts` — building adjacencyShapes (1501, 1502, 1504) — `web/packages/building/src/adjacencyLinkWasm.check.ts` — linkEnds for every link in one call per plan (op 1504, cached on the plan); adjacencyScore (a sum of products) and fingerprint (a JSON text hash) stay TypeScript, too small to cross for; site planShapes spaceOf unconfirmed
- [x] ✅ **Power Pack surfaces** — `web/src/app/powerPack.ts` — geom loftShapes 402–403, powerPackShapes 601–616, solidOps 514 — `web/packages/geom/src/rimEdgesWasm.check.ts` — rimEdges (op 616) runs in geom with the loops from openLoops (602); stitched is routed (solidOps 514), so nothing of openSurface is left in TypeScript; the command stays in TypeScript
- [ ] 🟡 **Retaining wall** — `web/src/app/retainingWall.ts` — site retainingShapes 1901–1904, sitePathShapes — `web/packages/site/src/retainingShapesWasm.check.ts` — withSlivers, heightBy, movedPart, partHeight are small; on wall edits
- [x] ✅ **Wall framer** — `web/src/app/wallFramer.ts` — building wallFramerShapes 301–303 — `web/packages/building/src/wallFramerShapesWasm.check.ts` — an opening-bounds loop and pieceLength left, small
- [x] ✅ **Roof face** — `web/src/app/roofFace.ts` — building roofFaceShapes 101–106 — `web/packages/building/src/roofFaceShapesWasm.check.ts` — dialog and document glue left
- [x] ✅ **Make 2D** — `web/src/app/make2d.ts` — geom 21 (2101) — `web/packages/geom/src/unseenPartsWasm.check.ts` — hidden-part maths in one call
- [x] ✅ **Calculators** — `web/src/app/calculators.ts` — geom 24 (2401–2407) — `web/packages/geom/src/calculatorMathsWasm.check.ts` — belts, chains, triangles, areas
- [x] ✅ **Simple beam statics** — `web/src/app/simpleBeam.ts` — geom 27 (2701) — `web/packages/geom/src/simpleBeamWasm.check.ts` — loadsOf, supportsOf, solveBeam in `rust/src/engineering.rs`; beamProblem returns codes
- [x] ✅ **Section properties** — `web/src/app/engineeringProperties.ts` — geom 27 (2702, 2703) — `web/packages/geom/src/sectionPropertiesWasm.check.ts` — polygonSection, ellipseSection, sectionOf in `web/packages/geom/src/sectionProperties.ts`; the dialog and words stay in the editor
- [x] ✅ **Conductor sizing** — `web/src/app/conductorSizing.ts` — geom 29 (2901 to 2903) — `web/packages/geom/src/conductorSizingWasm.check.ts` — solveConductor, kAt, approxAwg in `web/packages/geom/src/conductorSizing.ts` and `rust/src/conductor.rs`; the dialog and words stay in the editor
- [x] ✅ **Conduit fill** — `web/src/app/conduitSizing.ts` — geom 29 (2904, 2905) — `web/packages/geom/src/conduitSizingWasm.check.ts` — suggestedFill, conduitFor in `web/packages/geom/src/conduitSizing.ts` and `rust/src/conductor.rs`; the wire and conduit tables and words stay in the editor
- [x] ✅ **Align and distribute** — `web/src/app/alignDistribute.ts` — geom 33 (3301, 3302) — `web/packages/geom/src/alignDistributeWasm.check.ts` — alignAxis, distributeAxis in `web/packages/geom/src/alignDistribute.ts` and `rust/src/align_distribute.rs`; the menu rows, axisRow and the dialog stay in the editor
- [x] ✅ **Align by increment** — `web/src/app/alignIncrement.ts` — geom 33 (3303) — `web/packages/geom/src/alignIncrementWasm.check.ts` — incrementMoves in `web/packages/geom/src/alignIncrement.ts` and `rust/src/align_distribute.rs`; the document reads and the undo step stay in the editor
- [x] ✅ **Scale objects maths** — `web/src/app/scaleObjectsMath.ts` — geom 34 (3401, 3402) — `web/packages/geom/src/scaleObjectsWasm.check.ts` — scaleAbout, distanceFactor in `web/packages/geom/src/scaleObjects.ts` and `rust/src/scale_objects.rs`, with scaleObjectsIn and the text sizes; `scaleObjectsMath.ts` re-exports them for the dialog and `scaleObjects.check.ts` (passes)
- [ ] 🟡 **Building write** — `web/src/app/buildingWrite.ts` — building 42 (ops 4201 to 4206) — `web/packages/building/src/writeShapesWasm.check.ts` — the geometry under the walk, in `web/packages/building/src/writeShapes.ts` and `rust/src/write_shapes.rs`: areas (one call for every ready element), openingHoles (one call per generate), boxUvs (per body), firstAlike (per candidate frame), framesOf and ownBodies; 9,302 inputs, 0 differences. Left: the walk itself (walls, floors, meshes, sheets, rooms: session calls that stay TypeScript), propertyRecords and exactColors (field kinds and words); slabRing keeps its sign test in TypeScript (joinHoles is geom's)
- [ ] ➖ **Command dialogs and glue** — `web/src/app/scaleObjects.ts`, `web/src/app/segments.ts`, `web/src/app/dividingLines.ts`, `web/src/app/coincident.ts`, `web/src/app/modifyByRecord.ts`, `web/src/app/organization.ts`, `web/src/app/detailScrewTables.ts`, `web/src/app/purge.ts`, `web/src/app/multipleViewports.ts` — — — — dialogs, data tables, a few divisions, document walks
- [ ] 🟡 **Create Joists** — `web/src/app/createJoists.ts` — building joistShapes 1001, framingShapes 2101 — `web/packages/building/src/joistWasm.check.ts` — joistFraming (the outline on every pointer move) and framingMember are routed; takeOff (joistShapes.ts:272, 12 lines of per-member sums, once per Create Joists) stays TypeScript; the dialog, sheet and addMember are the editor's
- [ ] 🟡 **Roof Framer** — `web/src/app/roofFramer.ts` — building roofFramerShapes 201–203 — `web/packages/building/src/roofFramerShapesWasm.check.ts` — roofFaces, rafterPlaces and roofLines are routed; frameRoof (roofFramerShapes.ts:378, 132 lines of member placement, shortOf and hull loops) and roofTakeOff (511, 13 lines) stay TypeScript; once per Roof Framer OK
- [ ] 🟡 **Surface array** — `web/src/app/surfaceArray.ts` — geom surfaceArrayShapes 911–915 — `web/packages/geom/src/surfaceArrayShapesWasm.check.ts` — baseSurface, arrayLayout, cellLines, rimLines and itemBox are routed; itemMapper's placeFaces (surfaceArrayShapes.ts:464, one pass per copy of every face vertex) and trimmer (502, edge cells) stay TypeScript; once per Create Surface Array, up to the face cap
- [ ] 🟡 **Stations on polyline** — `web/src/app/stationOnPolyline.ts` — site stationShapes 2301, stakeShapes 2101 — `web/packages/site/src/stationShapesWasm.check.ts` — truePath (op 2301) and stake are routed; stationsAlong (stationShapes.ts:50, 22 lines), stationSpots (40), curvesOf (220, 22 lines), pathLength (32) and stationName and dms stay TypeScript; per command, a few lines per station
- [ ] 🟡 **Text along path** — `web/src/app/textAlongPath.ts` — geom pathWalk 1251–1253, raster trace 1001 — `web/packages/geom/src/pathWalkWasm.check.ts` — walkOf and atMany (the spots along the path) and traceOutlines (each glyph's outline) are routed; the per-point placement (rotate and scale of every traced glyph point, textAlongPath.ts:150–175) stays TypeScript; once per Text Along Path OK
- [ ] 🟡 **Text to polylines** — `web/src/app/textToPolylines.ts` — raster trace 1001 — `web/packages/raster/src/traceWasm.check.ts` — traceOutlines is routed; the ink threshold over every canvas pixel (traceDrawn, textToPolylines.ts:48–78, up to the pixel cap) and the world mapping stay TypeScript; per command, and per glyph in Text Along Path
- [ ] 🟡 **Zone of visual influence** — `web/src/app/siteView.ts` — site siteGrading 101–111 — `web/packages/site/src/siteGradingWasm.check.ts` — viewField, hiddenOutlines and hiddenFaces are routed; boxOf and heightRange (site siteModelShapes.ts:222, 233: bounds over the site surface's points) stay TypeScript; once per analysis click
- [ ] 🟡 **Simplify polys** — `web/src/app/simplifyPolys.ts` — vwx simplify 1290 — `web/packages/vwx/src/simplifyWasm.check.ts` — keptVertices (which corners go) is routed; simplifiedRecord in vwx simplify.ts (the record's bounds and rewrite per object) stays TypeScript; once per command
- [ ] 🟡 **Boundary** — `web/src/app/boundary.ts` — geom boundaryGraph 301–304 — `web/packages/geom/src/boundaryGraphWasm.check.ts` — buildGraph, innerBoundary and outerBoundary are routed; outlineSegments (boundary.ts:35–70) and the per-object loop of layerGraph (72–87, rebuilt on each pan, zoom or layer change) stay TypeScript; boundaryAt runs on pointer moves in the Polyline tool's boundary mode
- [ ] 🟡 **Outlines and booleans** — `web/src/app/outlines.ts` — geom geom 109, surfaceBooleans 1500 and up — `web/packages/geom/src/surfaceBooleansWasm.check.ts` — booleanRaw (unionOf, intersectionOf) and ellipsePoints (closedOutline) are routed; dropRepeats (point-by-point repeat removal) and arcRadii and isClosedShape (appShapes.ts) stay TypeScript; per call
- [ ] ⬜ **Section cut** — `web/src/app/cutSection.ts` — — — — partShapes (cutSection.ts:55–85) runs the library's polygon-clipping xor on the cut loops and places every point in JavaScript; booleanRaw is routed and could take the xor; per command (Cut 2D or 3D Section), ~40 lines; crate geom
- [ ] ⬜ **Align leader lines** — `web/src/app/leaderLines.ts` — — — — alignLeaders in `web/src/app/leaderAlign.ts` (lines 37–87: the reference-line crossing and parallel or equal spacing) and targetOf and threePoint (leaderLines.ts:61–115) run in TypeScript; per command, a few leaders; crate geom, beside alignDistribute (33)
- [x] ✅ **Convert arc to radius polyline** — `web/src/app/radiusPolyline.ts` — vwx radiusVertices 1464 (`web/packages/vwx/rust/src/radius_polyline.rs`), filletArcs 233 (geometry.rs) — `web/packages/vwx/src/radiusPolylineWasm.check.ts` — radiusVertices moved to the vwx package (`radiusPolyline.ts`); 50,024 answers over 270,166 vertices compared with the TypeScript, 0 differences; warm per call 4.2 / 7.7 / 52.7 µs TypeScript against 4.1 / 8.6 / 60.5 routed at 4, 12 and 100 vertices (Weak points)
- [x] ✅ **Extrude along path** — `web/src/app/extrudeAlongPath.ts` — vwx pathFrames 870 and sweepFaces 872 (`web/packages/vwx/rust/src/edit_sweep.rs`) — `web/packages/vwx/src/sweepWasm.check.ts` — pathFrames and sweepFaces moved to the vwx `sweep.ts`; 18,457 paths and 20,026 sweeps compared with the TypeScript, 1,322 of them with faces, 0 differences; warm: a 100-point path's frames 18 µs TypeScript against 35 routed, an 8-point profile swept along 100 points 910 µs against 228 routed (Weak points)
- [ ] ⬜ **Helix spiral** — `web/src/app/helixSpiral.ts` — — — — pathFrames and helixPoints (vwx edit.ts 10383–10411, 29 lines) build every coil point in TypeScript; per command, up to the helix point cap; crate vwx
- [ ] ⬜ **Rotate 3D** — `web/src/app/rotate3d.ts` — — — — rotateObjects3D (vwx edit.ts 5510–5570) turns every 3D point in TypeScript through turnPoint3D, turnPoints3D, turnFrame3D and turnBodyPoints (vwx encode.ts 663–725); selectionBox (rotate3d.ts:49) also loops over every triangle; per command, one pass over the vertices of the turned objects; crate vwx
- [ ] ⬜ **Georeferencing** — `web/src/app/georef.ts` — — — — the projection in site geoShapes.ts (tmForward, tmInverse, projected, unprojected, eastNorth, drawingAtEastNorth, drawingToGeo, geoToDrawing, georefThrough, about 130 lines) is TypeScript; destination, geodesic and the graticule are routed; per point in the KML export and tree survey import loops, and per georeferencing change; crate site
- [ ] ➖ **Duplicate along path** — `web/src/app/duplicateAlongPath.ts` — geom pathWalk 1251 to 1254 — — — — the spots and walk are routed; the per-copy transform (placing, a few sums) and the duplicate calls are session calls; per copy
- [ ] ➖ **Join and fillet** — `web/src/app/joinFillet.ts` — geom geom (filletLines, routed) — — — — filletLines is routed; intersectLines and unitVector (geom.ts) and the reach checks are a few sums per command; the menu and shape writes are the editor's
- [ ] ➖ **Simplify 3D polygons** — `web/src/app/simplify3DPolygons.ts` — — — — the dialog, the copies and the layer; the vertex work is simplifyPolys (the 🟡 line above) in vwx
- [ ] ➖ **Simplify mesh** — `web/src/app/simplifyMesh.ts` — — — — the dialog and the preview count; the decimation (op 120) and triangle count (1300) are routed; reading the mesh record and rewriting it (vwx meshSimplify.ts, simplifiedMesh) stays TypeScript and has no line on any page yet
- [ ] ➖ **Pillar** — `web/src/app/pillar.ts` — — — — screenFaces (four corners per segment) and the extrude or mesh are a few sums and session calls; per command
- [ ] ➖ **Light beams** — `web/src/app/beams.ts` — geom beamHits (firstHits, routed, `web/packages/geom/src/beamHitsWasm.check.ts`) — — — — the cones are three.js geometry and the box reach is THREE.Ray.intersectBox; per light, on each move of a light
- [ ] ➖ **Align and distribute 3D** — `web/src/app/alignDistribute3d.ts` — geom frameBoxes and alignDistribute (3301, 3302, routed) — — — — frameBoxes and the axis alignment are routed; the frame basis and the per-object move sums are a few multiplies per object; per command

## Weak points

- Image effects (psd op 11), 4096 × 4096, warm, median of three, TypeScript against the module: colour set 691 against 680 ms,
  blur 3,475 against 2,671, every effect 4,180 against 3,327; 512 × 512: 11.3 against 10.4, 25.2 against 17.7, 36.6 against 27.8.
  The colour set is level because the glue copies the 64 MB picture three times (in, out, and back into the picture), about what
  the arithmetic saves. A fresh instance's first colour call is slower (309 against 266 ms on 4096 square, Node). The blur's
  per-store clamp was a branchy ToUint8Clamp at first (the 512 blur at 28 ms against 23 in TypeScript, warm); WebAssembly's
  round-to-even instruction (`round_ties_even`) made it 18 against 22 ms, so keep that form.
- Calculators, per call: beltCenter 245 ns against 282 in TypeScript, chainCenter 8 ns against 311, solveTriangle (sss)
  94 ns against 978 (the crossing on a one-off dialog sum).
- Simple beam, solveBeam (fixed-point, 20,000 steps): TypeScript 370 ms, module 149 ms. Faster; the Rust loop is not yet
  profiled (the two passes over 20,001 steps are the likely cost).
- Section properties, polygonSection (10 corners): TypeScript 222 ns, module 586 ns. Slower: the flat corner list is built
  per call and the answer is read back into an object. Kept for parity; a batch form would take the list once per gesture.
- Conductor sizing, solveConductor: TypeScript 6.7 ns, module 404 ns. Slower: the call crosses an array of arrays and a
  string per solve, which costs more than the arithmetic. Kept for parity; a flat numbers-only form would cut it.
- Conduit fill, conduitFor: TypeScript 25 ns, module 498 ns; the same cause as the conductor (the trade areas cross as an
  array per call). suggestedFill is not timed on its own.
- Align and distribute, 12 boxes: alignAxis TypeScript 333 ns, module 1684 ns; distributeAxis (spacing) 466 ns against
  1542. Slower: each call packs the items into a flat array and reads the answer back. Kept for parity.
- Scale objects: scaleAbout TypeScript 10 ns, module 349 ns; distanceFactor TypeScript 4 ns, module 198 ns. Both are a few
  arithmetic steps, so the call costs more than the work. Kept for parity; in an editor loop a caller could hoist them.
- Align by increment, incrementMoves over 200 objects: TypeScript 1.35 ms, module 11.2 ms. Slower for the same reason
  (the rows cross as a flat array and the answer comes back as one). Kept for parity.
- Adjacency links, per plan: fifty links 0.047 ms in the module against 0.015 ms in TypeScript (the rings and ends handed over as flat arrays per call).
- Massing, per massing: a pitched two-floor massing 0.046 ms against 0.070 ms in TypeScript (the faces handed back as flat arrays).
- Roof, per roof: a 24-sided polygon 0.770 ms against 2.843 ms in TypeScript; a hipped rectangle 0.026 against 0.048 ms.

- Spaces, per call (module 41): roomFigures on a 4-corner room 0.36 µs TypeScript against 1.17 µs module (the rings cross as
  a flat array and the answer is an object); on a 200-corner room 7.5 µs against 6.7 µs. labelPoint on a 4-corner room 0.056
  µs against 1.16 µs; on 200 corners 0.41 µs against 5.3 µs (the module rebuilds the ring's flat copy each call). Both kept for
  parity; a drawSpace redraw calls each once.

- Building write, per call (module 42): areasOf over six faces of four corners 0.76 µs TypeScript against 1.76 µs module (the
  bodies cross as one flat array per call); boxUvsOf on the same body 3.3 µs against 3.9 µs; openingHoles over 200 openings
  16.5 µs against 15.9 µs (level). Both kept for parity; the writer calls areasOf once per generate, boxUvsOf once per body.
- Convert arc to radius polyline (radiusVertices, op 1464): at 12 and 100 vertices the routed call is slower than the TypeScript (8.6 and 60.5 µs against 7.7 and 52.7, warm, Node): the vertex objects cross in and the NewShape comes back as objects, which cost more than the arc sums. Kept for parity; the command runs once per conversion.
- Extrude along path (pathFrames, op 870): a 100-point path's frames take 35 µs routed against 18 µs TypeScript: the path crosses as arrays and the frames come back as objects. Kept for parity; sweepFaces (op 872), which runs the same frames inside Rust, is about 4 times faster than its TypeScript body (228 against 910 µs).

## Notes

The survey of `web/src/app` (every file the Notes once listed has a line above) is done. Two session-side maths
pieces have no line on any page yet: the mesh record rewrite in `web/packages/vwx/src/meshSimplify.ts` (named by the
Simplify Mesh line) and the sweep and turn maths in `web/packages/vwx/src/edit.ts` (named by the Extrude, Helix, Rotate 3D
and Radius lines).
