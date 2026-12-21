# 2D drawing tools

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/app/tools`
Crates: geom (appShapes, cutting, 26 tool hits, trim plan, custom shape), building, site, stage, machine, qr (each tool's shapes).

## Brief

Almost every object tool draws through a routed shapes module. What's left runs on every pointer move of the basic
drawing tools: the polyline outline with fillets (vwx geometry flattenPolyline, used by polygon, polyline, freehand,
cables and the reshape previews), the revision cloud, grip reshape, double lines, and the marker drawings (stage
markerShapes, shared with [redraw](redraw.md)). Start with flattenPolyline and the cloud outline, then reshape and the
marker tools.

## Items

- [x] ✅ **Polyline outline with fillets** — `web/src/app/tools/poly.ts` — vwx `web/packages/vwx/rust/src/geometry.rs` (op 236 polylineOutlineFlat; op 230 kept) — `web/packages/vwx/src/polylineOutlineWasm.check.ts` — polylineOutline (geometry.ts) crosses as two typed arrays per call and is routed for polygon, polyline, freehand, select, quarterArc; 20,003 polylines compared, 0 differences; on the fast lane (op 236 inside polylineOutline: closed flag, x and y, then the codes, in one kept Float64Array) measured 2026-12-21, µs a call TypeScript then routed: 4 vertices 1.63 then 1.52, 12 vertices 2.89 then 3.00, 100 vertices 18.30 then 19.69 (level, within 10%; the check ran 20,003 polylines, 641,637 outline points, 0 differences)
- [x] ✅ **Revision cloud outline** — `web/src/app/tools/cloud.ts` — geom 35 (3501; fast lane 3502 chords, 3503 points, trig inline in TypeScript) — `web/packages/geom/src/cloudOutlineWasm.check.ts` (4,000 cases, 0 differences; measured 2026-12-21: the check's 20-corner ellipse TypeScript 43 µs, routed 37 µs, was 64 against 81) — cloudOutline in `web/packages/geom/src/cloudOutline.ts` and `rust/src/cloud.rs`; the tool's preview and commit stay in the editor, and notes, site and paths call the same function
- [x] ✅ **Marker tools** — `web/src/app/tools/markers.ts`, `web/src/app/tools/sectionLine.ts` — stage markerShapes 6501–6518 (module 65, marker_shapes.rs) — `web/packages/stage/src/markerShapesWasm.check.ts` — 5,400 seeded markers of all 18 kinds (degenerate ones too) equal to their TypeScript bodies to the bit, 0 handed back; the words the bubbles, labels and slopes show, the tools' pointer glue and the callout and pick glue stay TypeScript (➖ for those)
- [x] ✅ **Freehand simplification** — `web/src/app/tools/freehand.ts` — geom 36 (3601) — `web/packages/geom/src/freehandWasm.check.ts` — simplifyPath in `web/packages/geom/src/freehand.ts` and `rust/src/freehand.rs`; strokeShape (its test and the shape object) stays in TypeScript and calls it; the pointer handling and overlay stay in the editor
- [x] ✅ **Site surface pick and contour labels** — `web/src/app/tools/siteSculpt.ts`, `web/src/app/tools/siteLabels.ts` — site 44 (4402, 4403) — `web/packages/site/src/surfacePickWasm.check.ts` — surfaceElement and labelsAlong route to site.wasm (surface_pick.rs); 7,028 cases with the module answering (wasm.strict) and the routed wrappers agreeing, 0 differences; on a 200 by 200 surface with 2,000 points surfaceElement 3.4 times and labelsAlong 1.4 times faster than the TypeScript
- [x] ✅ **Grip reshape** — `web/src/app/tools/select.ts` — geom appShapes 1103, 1104, 1105, 1106, edgesOf, bridgeEdges, snapPointsOf — `web/packages/geom/src/appShapesReshapeWasm.check.ts` — reshape() in `web/packages/geom/src/appShapes.ts`: the rectangle and arc maths (reshapeRectBox, reshapeArcMath) run in `rust/src/app_maths.rs`; the polygon and polyline vertex splice and the line stay TypeScript, having no arithmetic; textLines and setVertexKind stay TypeScript Measured 2026-12-21 on the fast lane: rectangle maths (1105) 64 ns module against 778 ns TypeScript (was 807 against 793); the arc (1106) too; reshape check 0 failures.
- [x] ✅ **Double lines** — `web/src/app/tools/doubleline.ts` — geom offsetPolyline, 37 (3701, 3702) — `web/packages/geom/src/doubleLineWasm.check.ts` — foldsBack and ringOrder (the ring's choice of outer outline and hole direction) in `web/packages/geom/src/doubleLine.ts` and `rust/src/double_line.rs`; ringOf joins the hole in with joinHoles, routed too (joinHoles.ts, geom module 72)
- [x] ✅ **Trim** — `web/src/app/tools/trim.ts` — geom trimPlan held, cutting — `web/packages/geom/src/trimPlanHeldWasm.check.ts` — nothing left: trimPlan runs in geom 90 (op 9001); pathOf and pathOutline only read shapes into records, and pathOutline's arc points are ellipsePoints (routed, op 109) with arcSteps one line of arithmetic
- [x] ✅ **Photometer grid** — `web/src/app/tools/photometer.ts` — stage photometerShapes 2002–2003 (gridFromClicks, inDrawing; photometer_shapes.rs) — `web/packages/stage/src/photometerShapesWasm.check.ts` — 2,000 seeded clicks and frames equal to their TypeScript bodies to the bit, 0 handed back; gridProblem's words and tiltOfOffset's one-line sum stay TypeScript (➖) Measured 2026-12-21: gridFromClicks 0.15 µs module against 0.15 µs TypeScript (was 0.82 against 0.10); inDrawing still 50 ns over, see Weak points.
- [x] ✅ **Hop over** — `web/src/app/tools/hopOver.ts` — stage hopOver 1603–1604 (distanceToPiece, hopPoints; hop_over.rs) — `web/packages/stage/src/hopOverWasm.check.ts` — 2,000 seeded pieces and points equal to the TypeScript bodies to the bit, 0 handed back; hopRefusal's words and withHop's shape building stay TypeScript (➖) Measured 2026-12-21: distanceToPiece on the fast lane, 68 ns module against 26 ns TypeScript (was 7.2 µs against 0.06); the 40 to 60 ns left is the engine Math.hypot called back from the module; strict check, 0 failures.
- [x] ✅ **Geographic tools** — `web/src/app/tools/gis.ts` — site geoShapes 2001–2009 (2007 eastNorth, 2008 drawingToGeo, 2009 geoToDrawing, each over a list of points: one call per gesture) — `web/packages/site/src/geoShapesWasm.check.ts` — the point conversions of a gesture (the great circle's points, the graticule's start and steps) in one batched call; 1,300 cases per batched op, 0 differences; degree text (formatDegrees, words and digits) stays TS
- [x] ✅ **Notes and redlines** — `web/src/app/tools/notes.ts` — site noteShapes; geom 35 (3501 cloudOutline) — `web/packages/geom/src/cloudOutlineWasm.check.ts` — the cloud style now takes geom's routed cloudOutline (through cloud.ts); notes' own shapes are site noteShapes (`web/packages/site/src/noteShapesWasm.check.ts`)
- [x] ✅ **References and grid bubbles** — `web/src/app/tools/references.ts` — building gridLineShapes 801, and 802 to 806 (nextGridLabel 802, offsetPath 803, radialPath 804, sideOf 805, turnedPath 806; `rust/src/grid_line.rs`) — `web/packages/building/src/gridPathsWasm.check.ts` — 13,000 made-up inputs agree to the bit (module strict); gridLineWasm.check.ts still passes
- [x] ✅ **Doors and windows in walls** — `web/src/app/tools/wallInsert.ts` — building doorWindowFields 1204 (doorParams), 1205 (windowParams), doorWindowShapes 1203 (arcPoints, the overlay's arc loop); `rust/src/door_window.rs` — `web/packages/building/src/doorParamsWasm.check.ts` — 7,500 made-up records and arcs agree to the bit (module strict)
- [x] ✅ **Custom shape** — `web/src/app/tools/customShape.ts` — geom 17 (1703 to 1707) — `web/packages/geom/src/customShapeGeometryWasm.check.ts` — boundsOf, dragBox, fitPoints, placedBox and parsePath in `web/packages/geom/src/customShapeMath.ts` and `rust/src/custom_shape_math.rs`; cubicAt and quadAt stay TypeScript (the TypeScript parse still uses them)
- [x] ✅ **Cables and linear material** — `web/src/app/tools/cables.ts`, `web/src/app/tools/linearMaterial.ts` — stage cableShapes 2603–2605 (pathLength, nearestAlong, cableParts; cable_shapes.rs) — `web/packages/stage/src/cableShapesWasm.check.ts` — 2,400 seeded paths, points and stock lists equal to their TypeScript bodies to the bit, the messages worded by the TypeScript (the module hands those back); bentPolyline's shape and outline glue stays TypeScript (➖, it calls the routed roundCorners)
- [x] ✅ **Lighting devices and focus** — `web/src/app/tools/lightingDevice.ts`, `web/src/app/tools/focusAlongPath.ts` — stage lightingDeviceShapes 401, photometry 301, focusPathShapes — `web/packages/stage/src/lightingDeviceWasm.check.ts` — nothing numeric left: aimTo is one line (an atan2 in degrees) and fixtureType is a table lookup, both ➖ (they stay TypeScript; the module's device and focus paths already answer)
- [x] ✅ **Detailing** — `web/src/app/tools/detailing.ts` — stage detailShapes — `web/packages/stage/src/detailShapesWasm.check.ts` — breaks, insulation, lumber, steel, fasteners, welds, plants, stipple
- [x] ✅ **Reshape vertices** — `web/src/app/tools/reshape.ts` — geom 26, appShapes — `web/packages/geom/src/toolHitsWasm.check.ts` — setVertexKind glue
- [x] ✅ **Split** — `web/src/app/tools/split.ts` — geom cutting, 26 — `web/packages/geom/src/cuttingWasm.check.ts` — path glue
- [x] ✅ **Dimension tool** — `web/src/app/tools/dimension.ts` — geom 25 — `web/packages/geom/src/dimensionLayoutWasm.check.ts` — value text
- [x] ✅ **Connect** — `web/src/app/tools/connect.ts` — geom cutting — `web/packages/geom/src/cuttingWasm.check.ts` — path glue
- [x] ✅ **Offset and fillet** — `web/src/app/tools/offset.ts`, `web/src/app/tools/fillet.ts` — geom — `web/packages/geom/src/geomWasm.check.ts` — small arc helpers
- [x] ✅ **Railings, stakes, parking along paths** — `web/src/app/tools/paths.ts` — building railingShapes, site stakeShapes, parkingShapes — `web/packages/building/src/railingWasm.check.ts` — path walking
- [x] ✅ **Site objects** — `web/src/app/tools/site.ts` — site siteShapes, planShapes — `web/packages/site/src/siteShapesWasm.check.ts` — labels
- [x] ✅ **Roads** — `web/src/app/tools/roads.ts` — site roadShapes — `web/packages/site/src/roadShapesWasm.check.ts` — nothing left
- [x] ✅ **Screens and speakers** — `web/src/app/tools/screens.ts` — stage screenShapes, building mepShapes — `web/packages/stage/src/screenShapesWasm.check.ts` — nothing left
- [x] ✅ **Hedgerow** — `web/src/app/tools/hedgerow.ts` — site 1001 — `web/packages/site/src/hedgerowShapesWasm.check.ts` — plant text
- [x] ✅ **Irrigation** — `web/src/app/tools/irrigation.ts` — site irrigationShapes — `web/packages/site/src/irrigationShapesWasm.check.ts` — zone checks
- [x] ✅ **Piping** — `web/src/app/tools/piping.ts` — building pipingShapes — `web/packages/building/src/pipingWasm.check.ts` — bendRadii, runPoints
- [x] ✅ **Members and columns** — `web/src/app/tools/members.ts` — building memberShapes — `web/packages/building/src/memberWasm.check.ts` — nothing left
- [x] ✅ **Framing** — `web/src/app/tools/framing.ts` — building framingShapes — `web/packages/building/src/framingWasm.check.ts` — nothing left
- [x] ✅ **Circulation** — `web/src/app/tools/circulation.ts` — building circulationShapes — `web/packages/building/src/circulationWasm.check.ts` — placement transform
- [x] ✅ **Stage plan objects** — `web/src/app/tools/stage.ts` — stage stageShapes — `web/packages/stage/src/stageShapesWasm.check.ts` — nothing left
- [x] ✅ **Power components** — `web/src/app/tools/power.ts` — building powerShapes — `web/packages/building/src/powerWasm.check.ts` — counts
- [x] ✅ **MEP devices** — `web/src/app/tools/mep.ts` — building mepShapes — `web/packages/building/src/mepWasm.check.ts` — nothing left
- [x] ✅ **Hatch** — `web/src/app/tools/hatch.ts` — geom 80–81 — `web/packages/geom/src/hatchLinesWasm.check.ts` — angle glue
- [x] ✅ **Sheet border** — `web/src/app/tools/sheetBorder.ts` — building sheetBorderShapes — `web/packages/building/src/sheetBorderWasm.check.ts` — nothing left
- [x] ✅ **Adjacency tool** — `web/src/app/tools/adjacency.ts` — building adjacencyShapes — `web/packages/building/src/adjacencyWasm.check.ts` — nothing left
- [x] ✅ **Welding symbol** — `web/src/app/tools/welding.ts` — stage weldShapes — `web/packages/stage/src/weldShapesWasm.check.ts` — text helpers
- [x] ✅ **Dimension tape, rack ruler, ganging** — `web/src/app/tools/dimTape.ts`, `web/src/app/tools/rackRuler.ts`, `web/src/app/tools/ganging.ts` — stage tapeShapes, rackRulerShapes, gangingShapes — `web/packages/stage/src/tapeShapesWasm.check.ts` — nothing left
- [x] ✅ **Curb, fence, existing tree, parking spaces** — `web/src/app/tools/curb.ts`, `web/src/app/tools/fence.ts`, `web/src/app/tools/existingTree.ts`, `web/src/app/tools/parkingSpaces.ts` — site curb, fence, tree, parking shapes — `web/packages/site/src/fenceShapesWasm.check.ts` — parkingSpacesSolid's upright is small
- [x] ✅ **Equipment key** — `web/src/app/tools/equipmentKey.ts` — stage equipmentKeyShapes — `web/packages/stage/src/equipmentKeyWasm.check.ts` — nothing left
- [x] ✅ **Hole and feature notes** — `web/src/app/tools/holeNote.ts` — stage gdtShapes — `web/packages/stage/src/holeNoteWasm.check.ts` — nothing left
- [x] ✅ **Hyperlink QR** — `web/src/app/tools/hyperlink.ts` — qr hyperlinkShapes — `web/packages/qr/src/hyperlinkShapesWasm.check.ts` — label text
- [x] ✅ **Video camera** — `web/src/app/tools/videoCamera.ts` — stage videoCameraShapes — `web/packages/stage/src/videoCameraWasm.check.ts` — lens lookups
- [x] ✅ **Space rooms from walls** — `web/src/app/tools/space.ts` — building spaceRooms — `web/packages/building/src/spaceRoomsWasm.check.ts` — wrapper glue
- [ ] ➖ **Closed-form and UI tools** — `web/src/app/tools/attrmap.ts`, `web/src/app/tools/arc.ts`, `web/src/app/tools/draw.ts`, `web/src/app/tools/wall.ts` — — — — arc, attrmap (fill mapping sums), callout, chamfer, clip, corner, dividing, eyedropper, fixedPoint, leader, locus, measure, mirror, oval, placeAt, protractor, regpoly, rotate, section, similar, slab, spiral, symbol, text, triangle, visibility, zoom and the rest: per-move arithmetic or UI
- [ ] ➖ **Plug-in insert** — `web/src/app/tools/pluginInsert.ts` — geom geom (snapAngle, dist; TypeScript) — — — — on each pointer move the preview turns the plug-in's outline (a few points) and runs snapAngle (`web/packages/geom/src/geom.ts` 159); a few sums, too small to cross
- [ ] ➖ **Roof face axis** — `web/src/app/tools/roofFaceAxis.ts` — building roofFaceShapes (pitchThrough 105, sideOf 106, routed through roofFace.ts slopeOf) — — — — the overlay's arrow is screen drawing (a few sums per redraw); the slope itself is routed
- [ ] ➖ **Site contour tool** — `web/src/app/tools/siteContour.ts` — — — — pick and draw modes and the mode menu are glue; the contour pick (siteContourAt in `web/src/app/siteModel.ts`, a click) is the site section's line
- [ ] ➖ **Vertical type** — `web/src/app/tools/verticalType.ts` — — — — the column split and x positions in `web/src/app/tools/verticalTypeMath.ts` are a few sums and string work per commit; the typing is a DOM editor
- [ ] ➖ **Wall join tool** — `web/src/app/tools/walljoin.ts` — — — — pick, hover and overlay glue; the join is a session call (vwx joinWallPair, edit.ts 3528), which has no line on any page; its wall-cut plan is routed (wallCutPlan 1450)

## Weak points

- Double lines, ringOrder on two outlines of 10,000 points: TypeScript 89 us, module 101 us. The module is level, and the pack costs as much as the areas; kept for parity.
- Custom shape boundsOf, 2,000 points: measured 2026-12-21 (`customShapeGeometryWasm.check.ts`): 5.8 µs routed against 3.8 µs TypeScript (was 64 µs). The 64 µs was the bug: the points were packed with flatMap and Float64Array.from, a new array per point. Now the points are written into a kept array and the answer read from a kept four-number array, on the fast lane (lib.rs arm 17, custom_shape_math.rs `fast`, op 1703). The 2 µs left is the copy of 4,000 numbers in and the loop, about the arithmetic; kept routed.
- Cables (per pointer move), measured 2026-12-21 on the fast lane: pathLength 0.19 µs module against 0.10 µs TypeScript (was 0.93 against 0.09); nearestAlong 0.42 against 0.24 (was 1.34 against 0.22); cableParts 1.68 against 0.21 for a 2,500 mm run that needs the parts search (was 1.09 against 0.19). The rest is one Math.hypot per segment, which the module makes as a call back into JavaScript (js::hypot2 must ask the engine for Safari's rounding), and the answer copy. Still over the bridge floor; kept routed.
- Photometer grid, inDrawing: 0.09 µs module against 0.04 µs TypeScript, measured 2026-12-21 (was 0.66 against 0.05). The 50 ns left is its two Math.sin and Math.cos calls, made from the module as calls back into JavaScript. Kept routed; within a pointer move, so one call is small in use.
- Marker tools: a section marker 5.0 µs module against 1.6 µs TypeScript, a slope dimension 2.4 µs against 0.5 (the per-call crossing costs more than the short geometry). Kept routed for parity.
- Grid paths nextGridLabel (building 802), measured 2026-12-21 on the fast lane: 0.40 µs module against 0.22 µs TypeScript (was 0.60 against 0.21). The label and skip cross as UTF-16 and code-point numbers each way, and the answer is rebuilt as a string; that string work is the gap. offsetPath (803) and sideOf (805) are resolved (see the Items lines).
- Door and window params (module 12, ops 1203 to 1205), per call on a typical record: doorParams TypeScript 0.22 µs against 4.32 µs module;
  windowParams 0.23 µs against 3.92 µs; the module pays for reading the record's fields as an object. Kept for parity; the editor calls these once per pointer move over a wall.

## Notes

The five files the Notes once listed (pluginInsert, walljoin, roofFaceAxis, siteContour, verticalType) have lines above.

## Resolved weak points

Weak points closed by the 2026-12-21 passes, with the numbers that closed them.

- Resolved 2026-12-21: geographic gesture batches (site.wasm 2007 to 2009) on 65 points: drawingToGeoMany 0.0219 ms module against 0.0351 TypeScript; geoToDrawingMany 0.0260 against 0.0364; eastNorthMany 0.0026 against 0.0179 (the georef frame is kept between calls, so a gesture computes it once).
