# 2D drawing tools

Claimed by: —
Paths: `web/src/app/tools`
Crates: geom (appShapes, cutting, 26 tool hits, trim plan, custom shape), building, site, stage, machine, qr (each tool's shapes).

## Brief

Almost every object tool draws through a routed shapes module. What's left runs on every pointer move of the basic
drawing tools: the polyline outline with fillets (vwx geometry flattenPolyline, used by polygon, polyline, freehand,
cables and the reshape previews), the revision cloud, grip reshape, double lines, and the marker drawings (stage
markerShapes, shared with [redraw](redraw.md)). Start with flattenPolyline and the cloud outline, then reshape and the
marker tools.

## Items

- [ ] ⬜ **Polyline outline with fillets** — `web/src/app/tools/poly.ts` — — — — polylineOutline calls flattenPolyline in `web/packages/vwx/src/geometry.ts` (TS); every pointer move of polygon and polyline; freehand, select, cables and reshape previews use it
- [ ] ⬜ **Revision cloud outline** — `web/src/app/tools/cloud.ts` — — — — cloudOutline and bulge (per-edge arc sampling) per pointer move; notes.ts' cloud style calls it
- [ ] ⬜ **Marker tools** — `web/src/app/tools/markers.ts`, `web/src/app/tools/sectionLine.ts` — stage markerShapes (no Rust; the redraw section's first line) — — — section, elevation, detail, benchmark, north arrow, scale bar, legend, slope, data tag; per pointer move and commit
- [ ] ⬜ **Freehand simplification** — `web/src/app/tools/freehand.ts` — — — — simplifyPath (~35 lines) and strokeShape on pointer up
- [ ] ⬜ **Site surface pick and contour labels** — `web/src/app/tools/siteSculpt.ts`, `web/src/app/tools/siteLabels.ts` — — — — surfaceElement scans every triangle per pointer move; labelsAlong per click (both in `web/packages/site/src/siteModelShapes.ts`)
- [ ] 🟡 **Grip reshape** — `web/src/app/tools/select.ts` — geom appShapes 1103, 1104, edgesOf, bridgeEdges, snapPointsOf — `web/packages/geom/src/appShapesWasm.check.ts` — reshape() in `web/packages/geom/src/appShapes.ts` (~50 lines) per grip-drag move; textLines, setVertexKind
- [ ] 🟡 **Double lines** — `web/src/app/tools/doubleline.ts` — geom offsetPolyline — `web/packages/geom/src/geomWasm.check.ts` — foldsBack and ring (TS joinHoles in surfaceBooleans) per pointer move
- [ ] 🟡 **Trim** — `web/src/app/tools/trim.ts` — geom trimPlan held, cutting — `web/packages/geom/src/trimPlanHeldWasm.check.ts` — trimPlanTs fallback, pathOf and pathOutline glue per hover
- [ ] 🟡 **Photometer grid** — `web/src/app/tools/photometer.ts` — stage photometerShapes 2001 — `web/packages/stage/src/photometerShapesWasm.check.ts` — gridFromClicks, gridProblem, inDrawing, tiltOfOffset per pointer move
- [ ] 🟡 **Hop over** — `web/src/app/tools/hopOver.ts` — stage hopOver hopArc, straightPieces — `web/packages/stage/src/hopOverWasm.check.ts` — distanceToPiece, hopPoints, hopRefusal, withHop per pointer move
- [ ] 🟡 **Geographic tools** — `web/src/app/tools/gis.ts` — site geoShapes 2001–2006 — `web/packages/site/src/geoShapesWasm.check.ts` — geoToDrawing per sampled point, drawingToGeo, eastNorth, degree text
- [ ] 🟡 **Notes and redlines** — `web/src/app/tools/notes.ts` — site noteShapes — `web/packages/site/src/noteShapesWasm.check.ts` — cloud style through the TS cloudOutline
- [x] ✅ **References and grid bubbles** — `web/src/app/tools/references.ts` — building gridLineShapes 801, and 802 to 806 (nextGridLabel 802, offsetPath 803, radialPath 804, sideOf 805, turnedPath 806; `rust/src/grid_line.rs`) — `web/packages/building/src/gridPathsWasm.check.ts` — 13,000 made-up inputs agree to the bit (module strict); gridLineWasm.check.ts still passes
- [x] ✅ **Doors and windows in walls** — `web/src/app/tools/wallInsert.ts` — building doorWindowFields 1204 (doorParams), 1205 (windowParams), doorWindowShapes 1203 (arcPoints, the overlay's arc loop); `rust/src/door_window.rs` — `web/packages/building/src/doorParamsWasm.check.ts` — 7,500 made-up records and arcs agree to the bit (module strict)
- [ ] 🟡 **Custom shape** — `web/src/app/tools/customShape.ts` — geom customShapeMath — `web/packages/geom/src/customShapeMathWasm.check.ts` — fitPoints per overlay, parsePath, placedBox, dragBox, boundsOf
- [ ] 🟡 **Cables and linear material** — `web/src/app/tools/cables.ts`, `web/src/app/tools/linearMaterial.ts` — stage cableShapes, linearMaterialShapes — `web/packages/stage/src/cableShapesWasm.check.ts` — cableParts, nearestAlong, pathLength, bentPolyline (through the TS polylineOutline) per pointer move
- [ ] 🟡 **Lighting devices and focus** — `web/src/app/tools/lightingDevice.ts`, `web/src/app/tools/focusAlongPath.ts` — stage lightingDeviceShapes 401, photometry 301, focusPathShapes — `web/packages/stage/src/lightingDeviceWasm.check.ts` — aimTo and fixtureType in `web/packages/stage/src/fixture.ts` (437 lines, no Rust)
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

## Weak points

- Grid paths, per call (module 8, ops 802 to 806), a four-point cornered line: offsetPath TypeScript 0.38 µs against 1.42 µs
  module; nextGridLabel 0.21 µs against 0.60 µs; sideOf 0.20 µs against 1.08 µs. The module is slower for each (the
  points cross as a flat array and the answer comes back as objects); kept for parity. Called once per pointer move in the
  Duplicate and radial modes and once per grid line placed.

- Door and window params (module 12, ops 1203 to 1205), per call on a typical record: doorParams TypeScript 0.22 µs against 4.32 µs module;
  windowParams 0.23 µs against 3.92 µs; the module pays for reading the record's fields as an object. Kept for parity; the editor calls these once per pointer move over a wall.

## Notes

Not traced: pluginInsert.ts, walljoin.ts, roofFaceAxis.ts, siteContour.ts, verticalType.ts (raster type masks).
