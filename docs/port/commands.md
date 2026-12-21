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

- [ ] ⬜ **Image effects** — `web/src/app/imageAdjust.ts` — — — — applyEffects, tone, boxPass, blurred, sharpen, soften: per-pixel loops on each slider change; ~150 lines
- [ ] ⬜ **PNG colour quantise** — `web/src/app/pngQuantise.ts` — — — — quantise: per-pixel palette reduction on PNG export and compress; ~110 lines
- [ ] ⬜ **Compress images transparency scans** — `web/src/app/compressImages.ts` — — — — hasClear, mayBeClear scan pixels; each compress run
- [ ] 🟡 **Roof creation** — `web/src/app/createRoof.ts` — building roofShapes (1–9), wallPolys 453 — `web/packages/building/src/roofShapesWasm.check.ts` — buildRoof's solid-face builder in `web/packages/building/src/roofShapes.ts` (~120 lines) still TS; each follow of the roof spec
- [ ] 🟡 **Spaces** — `web/src/app/spaces.ts` — building spaceWalls, wallPolys, spaceRooms; vwx space — `web/packages/building/src/spaceRoomsWasm.check.ts` — drawSpace, reshapeSpace, labelPoint in `web/packages/building/src/spaceDraw.ts` (134 lines, no Rust) and the perimeter loop in figuresOf; per command
- [ ] 🟡 **Massing model** — `web/src/app/massingModel.ts` — building massingShapes (floorLevels 2201) — `web/packages/building/src/massingShapesWasm.check.ts` — massing, limitsRing, shadowRings, floorUsages still TS; when the spec changes
- [ ] 🟡 **Adjacency diagrams** — `web/src/app/adjacency.ts` — building adjacencyShapes (1501, 1502) — `web/packages/building/src/adjacencyWasm.check.ts` — linkEnds, adjacencyScore, fingerprint still TS; site planShapes spaceOf unconfirmed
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
- [ ] ⬜ **Building write** — `web/src/app/buildingWrite.ts` — — — — writeBuilding (~415 lines), slabRing, boxUvs, areaOf, alikeCorners: building model to drawing shapes; on generate; one-off but large
- [ ] ➖ **Command dialogs and glue** — `web/src/app/scaleObjects.ts`, `web/src/app/segments.ts`, `web/src/app/dividingLines.ts`, `web/src/app/coincident.ts`, `web/src/app/modifyByRecord.ts`, `web/src/app/organization.ts`, `web/src/app/detailScrewTables.ts`, `web/src/app/purge.ts`, `web/src/app/multipleViewports.ts` — — — — dialogs, data tables, a few divisions, document walks

## Weak points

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

## Notes

Not opened yet (the next survey of this section): createJoists, roofFramer, surfaceArray, stationOnPolyline,
textAlongPath, duplicateAlongPath, joinFillet, textToPolylines, cutSection, siteView, rotate3d, georef,
simplifyPolys, simplify3DPolygons, simplifyMesh, boundary, pillar, beams, leaderLines, radiusPolyline, outlines,
alignDistribute3d, extrudeAlongPath, helixSpiral (all under web/src/app). Each needs a line.
