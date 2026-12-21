# Editing commands and calculators

Claimed by: —
Paths: `web/src/app`
Crates: geom (21 Make 2D, 24 calculators, loft and Power Pack), building (roofs, spaces, massing, adjacency, framing), site (retaining walls).

## Brief

The menu commands under web/src/app that no other section owns. Most of the big ones route their shapes through
building, geom and site. Left: per-pixel image effects (every slider change), the PNG quantiser, the engineering
calculators (beam statics, section properties, conductors, conduits), align and distribute, and the building
package helpers still in TypeScript (roof solid faces, space drawing, massing rings, adjacency scores). Start with the
image effects and the quantiser (per-pixel), then the building helpers, then the dialogs' maths.

## Items

- [ ] ⬜ **Image effects** — `web/src/app/imageAdjust.ts` — — — — applyEffects, tone, boxPass, blurred, sharpen, soften: per-pixel loops on each slider change; ~150 lines
- [ ] ⬜ **PNG colour quantise** — `web/src/app/pngQuantise.ts` — — — — quantise: per-pixel palette reduction on PNG export and compress; ~110 lines
- [ ] ⬜ **Compress images transparency scans** — `web/src/app/compressImages.ts` — — — — hasClear, mayBeClear scan pixels; each compress run
- [x] ✅ **Roof creation** — `web/src/app/createRoof.ts` — building roofShapes (1–10), wallPolys 453 — `web/packages/building/src/roofBuildWasm.check.ts` — buildRoof's solid-face builder is now roof shape op 10 (`web/packages/building/rust/src/roof_shape.rs`), one call per follow of the roof spec; setup parsing stays with the [building ledger](building.md) Roofs line
- [ ] 🟡 **Spaces** — `web/src/app/spaces.ts` — building spaceWalls, wallPolys, spaceRooms; vwx space — `web/packages/building/src/spaceRoomsWasm.check.ts` — drawSpace, reshapeSpace, labelPoint in `web/packages/building/src/spaceDraw.ts` (134 lines, no Rust) and the perimeter loop in figuresOf; per command
- [x] ✅ **Massing model** — `web/src/app/massingModel.ts` — building massingShapes (floorLevels 2201, massing 2202, limitsRing 2203) — `web/packages/building/src/massingBuildWasm.check.ts` — massing (walls, floors, roof in one call, the roof by buildRoof's composition) and limitsRing in Rust, `massingShapesWasm.check.ts` passes; shadowRings (a few sums) and floorUsages (a string split) stay TypeScript, too small to cross for; when the spec changes
- [x] ✅ **Adjacency diagrams** — `web/src/app/adjacency.ts` — building adjacencyShapes (1501, 1502, 1504) — `web/packages/building/src/adjacencyLinkWasm.check.ts` — linkEnds for every link in one call per plan (op 1504, cached on the plan); adjacencyScore (a sum of products) and fingerprint (a JSON text hash) stay TypeScript, too small to cross for; site planShapes spaceOf unconfirmed
- [ ] 🟡 **Power Pack surfaces** — `web/src/app/powerPack.ts` — geom loftShapes 402–403, powerPackShapes 601–613, solidOps 514 — `web/packages/geom/src/powerPackShapesWasm.check.ts` — openSurface's stitched and rimEdges helpers still TS; per command
- [ ] 🟡 **Retaining wall** — `web/src/app/retainingWall.ts` — site retainingShapes 1901–1904, sitePathShapes — `web/packages/site/src/retainingShapesWasm.check.ts` — withSlivers, heightBy, movedPart, partHeight are small; on wall edits
- [x] ✅ **Wall framer** — `web/src/app/wallFramer.ts` — building wallFramerShapes 301–303 — `web/packages/building/src/wallFramerShapesWasm.check.ts` — an opening-bounds loop and pieceLength left, small
- [x] ✅ **Roof face** — `web/src/app/roofFace.ts` — building roofFaceShapes 101–106 — `web/packages/building/src/roofFaceShapesWasm.check.ts` — dialog and document glue left
- [x] ✅ **Make 2D** — `web/src/app/make2d.ts` — geom 21 (2101) — `web/packages/geom/src/unseenPartsWasm.check.ts` — hidden-part maths in one call
- [x] ✅ **Calculators** — `web/src/app/calculators.ts` — geom 24 (2401–2407) — `web/packages/geom/src/calculatorMathsWasm.check.ts` — belts, chains, triangles, areas
- [ ] ⬜ **Simple beam statics** — `web/src/app/simpleBeam.ts` — — — — loadsOf, supportsOf, solveBeam; each dialog input change; ~130 lines
- [ ] ⬜ **Section properties** — `web/src/app/engineeringProperties.ts` — — — — polygonSection (moments), ellipseSection, sectionOf; dialog and centroid command; ~80 lines
- [ ] ⬜ **Conductor sizing** — `web/src/app/conductorSizing.ts` — — — — solveConductor, kAt, approxAwg; each dialog edit
- [ ] ⬜ **Conduit fill** — `web/src/app/conduitSizing.ts` — — — — suggestedFill, conduitFor; each dialog edit
- [ ] ⬜ **Align and distribute** — `web/src/app/alignDistribute.ts` — — — — alignAxis, distributeAxis, alignDistributeRows, axisRow; per command; ~180 lines
- [ ] ⬜ **Align by increment** — `web/src/app/alignIncrement.ts` — — — — incrementMoves; per command
- [ ] ⬜ **Scale objects maths** — `web/src/app/scaleObjectsMath.ts` — — — — per-point scaling for Scale Objects; not read yet
- [ ] ⬜ **Building write** — `web/src/app/buildingWrite.ts` — — — — writeBuilding (~415 lines), slabRing, boxUvs, areaOf, alikeCorners: building model to drawing shapes; on generate; one-off but large
- [ ] ➖ **Command dialogs and glue** — `web/src/app/scaleObjects.ts`, `web/src/app/segments.ts`, `web/src/app/dividingLines.ts`, `web/src/app/coincident.ts`, `web/src/app/modifyByRecord.ts`, `web/src/app/organization.ts`, `web/src/app/detailScrewTables.ts`, `web/src/app/purge.ts`, `web/src/app/multipleViewports.ts` — — — — dialogs, data tables, a few divisions, document walks

## Weak points

- Calculators, per call: beltCenter 245 ns against 282 in TypeScript, chainCenter 8 ns against 311, solveTriangle (sss)
  94 ns against 978 (the crossing on a one-off dialog sum).
- Adjacency links, per plan: fifty links 0.047 ms in the module against 0.015 ms in TypeScript (the rings and ends handed over as flat arrays per call).
- Massing, per massing: a pitched two-floor massing 0.046 ms against 0.070 ms in TypeScript (the faces handed back as flat arrays).
- Roof, per roof: a 24-sided polygon 0.770 ms against 2.843 ms in TypeScript; a hipped rectangle 0.026 against 0.048 ms.

## Notes

Not opened yet (the next survey of this section): createJoists, roofFramer, surfaceArray, stationOnPolyline,
textAlongPath, duplicateAlongPath, joinFillet, textToPolylines, cutSection, siteView, rotate3d, georef,
simplifyPolys, simplify3DPolygons, simplifyMesh, boundary, pillar, beams, leaderLines, radiusPolyline, outlines,
alignDistribute3d, extrudeAlongPath, helixSpiral (all under web/src/app). Each needs a line.
