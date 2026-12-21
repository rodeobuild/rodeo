# 3D modelling tools

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/app/tools/pushPull.ts` `web/src/app/tools/solidEdit.ts` `web/src/app/tools/deform.ts` `web/src/app/tools/analysis.ts` `web/src/app/tools/attrmap3d.ts` `web/src/app/tools/chainExtrude.ts` `web/src/app/tools/loftSurface.ts` `web/src/app/tools/machine.ts` `web/src/app/tools/fasteners.ts` `web/src/app/tools/extract.ts`
Crates: geom (30 solid tools, solids3d, solidOps, loft, chain extrude, extract, deform, analysis), machine, building, stage.

## Brief

Push/Pull and Solid Edit run in geom module 30 (ops 3003–3007). Left: attribute mapping on solids (attrmap3dMath, 224 lines, planned for geom module 29), the deform and
analysis tools' remaining TypeScript, chain extrude's plan preview, and the loft tool's curve pick. Start with
attrmap3d, then chain extrude.

## Items

- [x] ✅ **Push/Pull** — `web/src/app/tools/pushPull.ts` — geom 30 (3003–3005) — `web/packages/geom/src/solidToolsWasm.check.ts` — ring lines, slabs, above-layer test
- [x] ✅ **Solid Edit** — `web/src/app/tools/solidEdit.ts` — geom 30 (3006–3007) — `web/packages/geom/src/solidToolsWasm.check.ts` — edge picks, sheet lines; op 3007 hands 220 of 3,000 made-up cases back to TypeScript
- [x] ✅ **Attribute mapping on solids** — `web/src/app/tools/attrmap3d.ts` — geom 41 (4101–4105) — `web/packages/geom/src/attrmap3dWasm.check.ts` — frameOf, coords, uvOf; dragChange (a whole move, scale or turn commit in one call); tileFromHit (the picked tile in one call). The tool has no loop over a solid's faces (it maps the one tile picked), so the per-face loops the brief named are not here; the drag preview's per-corner transform stays TypeScript (3 points a frame)
- [x] ✅ **Deform** — `web/src/app/tools/deform.ts` — geom deformShapes deformed, deformedAround, farHeight, sizeOfPoints, twistFaceLow (ops 1311–1313); preview lines mappedLines 1314 and the protractor ring 1315 — `web/packages/geom/src/deformShapesWasm.check.ts`, `web/packages/geom/src/deformSumsWasm.check.ts`, `web/packages/geom/src/deformLinesWasm.check.ts` (3,000 line sets and 3,000 rings, 0 differences; 2,000 lines of taper: TS 5.4 ms, module 4.2 ms) — ➖ the leftovers, each with a reason: previewBase (`deform.ts:303`) de-duplicates a face's edges through a Set of string keys, with no numeric maths, once per face pick, so it is a data structure walk; the bend's frameOf (`deform.ts:87`, one sub, a length and a unit), bendOf (:93) and mapFor (:103) are a few sums and the spec's object fields, per pick or per pointer move
- [x] ✅ **Solid analysis** — `web/src/app/tools/analysis.ts` — geom analysisShapes: circlePoints 707 (the 72-point curvature circle, every pointer move), surfaceData 708 (the surface's normals and point lists, once per pick) — `web/packages/geom/src/circlePointsWasm.check.ts` (3,000 circles, 0 differences), `web/packages/geom/src/surfaceDataWasm.check.ts` (2,000 meshes, 0 differences; 24,000 triangles: TS 53 ms, module 56 ms), `web/packages/geom/src/analysisShapesWasm.check.ts` passes — ➖ the leftovers, each with a reason: tangentLine and normalLine (`analysis.ts:218–222`) are two points each, one multiply-add per axis; circleAxis (`analysis.ts:238`) is one cross product; asLines (`analysis.ts:204`) flattens points: a few numbers per pointer move, where a crossing costs more than the work
- [x] ✅ **Chain extrude** — `web/src/app/tools/chainExtrude.ts` — geom chainExtrudeShapes chainSolids 901, chainPath 903, chainPlan 902, chainSections 904, ribTriangles 905, liftedFaces 906 (module 9, `web/packages/geom/src/chainPlanWasm.check.ts`: 6,000 paths, 3,035 plans, 0 differences; `web/packages/geom/src/chainSectionsWasm.check.ts`: 3,000 profiles, 3,000 ribs, 3,000 face lists, 0 differences) — `web/packages/geom/src/chainExtrudeShapesWasm.check.ts` — the tool's own preview glue (the drawing's parts and the addPart calls) stays TypeScript: session work, not maths
- [x] ✅ **Loft surface** — `web/src/app/tools/loftSurface.ts` — geom loftShapes (op 408 nearestSegment, the curve pick's scan; op 409 aligned, the proposed alignment per section) — `web/packages/geom/src/loftNearestWasm.check.ts`, `web/packages/geom/src/loftAlignedWasm.check.ts` (3,000 curves and 3 hand-backs, 0 differences; 2,000-point closed curve: TS 0.153 ms, module 0.223 ms) — the view's projection of each point (screenOf) stays with the view: it is the view's own maths, not geom's (➖ for that part)
- [x] ✅ **Machine parts** — `web/src/app/tools/machine.ts` — machine (13 shape modules), geom solids3d — `web/packages/machine/src/machineShapesWasm.check.ts` — hiddenParts dash loops, shaftOf, small
- [x] ✅ **Fasteners** — `web/src/app/tools/fasteners.ts` — machine fastenerShapes — `web/packages/machine/src/fastenerShapesWasm.check.ts` — size lookups
- [x] ✅ **Structural shapes** — `web/src/app/tools/structural.ts` — building structuralShapes — `web/packages/building/src/structuralWasm.check.ts` — small checks
- [x] ✅ **Rigging** — `web/src/app/tools/rigging.ts` — stage rigShapes, rigSolids — `web/packages/stage/src/rigShapesWasm.check.ts` — counts
- [x] ✅ **Planning fixtures** — `web/src/app/tools/planning.ts` — site planShapes — `web/packages/site/src/planShapesWasm.check.ts` — area label
- [x] ✅ **HVAC** — `web/src/app/tools/hvac.ts` — building hvacShapes — `web/packages/building/src/hvacWasm.check.ts` — small
- [x] ✅ **Align to plane** — `web/src/app/tools/alignPlane.ts` — geom alignPlaneShapes — `web/packages/geom/src/alignPlaneShapesWasm.check.ts` — upOf
- [x] ✅ **Torus** — `web/src/app/tools/torus.ts` — geom solids3d — `web/packages/geom/src/solids3dWasm.check.ts` — nothing left
- [x] ✅ **Extract curves and faces** — `web/src/app/tools/extract.ts` — geom extractShapes, solidOps — `web/packages/geom/src/extractShapesWasm.check.ts` — triangle flatten loops
- [ ] ➖ **Thin 3D tools** — `web/src/app/tools/locus3d.ts`, `web/src/app/tools/poly3d.ts`, `web/src/app/tools/navigate3d.ts`, `web/src/app/tools/camera.ts`, `web/src/app/tools/cylinder.ts`, `web/src/app/tools/solidTool.ts`, `web/src/app/tools/light.ts` — — — — UI, camera, picking, glue over routed calls

## Weak points

- Attribute mapping's dragChange, measured 2026-12-21 on the fast lane: 4.0 ms module against 2.9 ms TypeScript for 20,000 commits (was 27 against 5.5). About 55 ns a call over; the 28 numbers TypeScript writes in per call are most of it. Once per drag release.
- Deform's farHeight and sizeOfPoints over 20,000 points: the 200 ms figure no longer reproduces. Now on the fast lane (lib.rs arm 13, deform.rs `fast`, ops 1311 and 1312) with the points written into a kept array. Measured 2026-12-21: a probe, best of 3, routed 0.16 ms against 0.34 TypeScript (farHeight) and 0.09 against 0.17 (sizeOfPoints); `deformSumsWasm.check.ts` (all inputs match) times the module at 1.10x and 1.32x TypeScript, its TypeScript baseline moving between runs. The two readings disagree, so this stays open: the copy of 60,000 numbers per call is the cost left,. Both run on each pointer move while a Deform is set.
- Loft's nearestSegment (op 408) over 2,400 points: 82 ms against 43 in TypeScript for 500 picks (the screen lists cross
  as typed arrays on each pick; the scan itself is the cheap part). One pick per pointer move, so it is felt; recorded.
- Loft's aligned (op 409) over a 2,000-point closed curve: 0.22 ms against 0.15 in TypeScript. The points cross as one
  Float64Array and come back as a flat list on each show of the preview; the arithmetic is a few passes over the points.
  Recorded for parity; the copies are most of it.

- Chain extrude's chainPath (geom 903): 2,000 corners, TypeScript 0.147 ms, module 0.447 ms: the module builds the frames
  and sides into flat number lists the wrapper turns back into objects, which costs more than the loop. Once per path edit.
  chainPlan (902): 2,000 corners with ribs, TypeScript 0.478 ms, module 0.558 ms, about even.

## Notes

Team Z found unbounded `divide` recursion in solid.rs and solidOps.ts (Solid Edit's subdivision): bounded in neither
language; a depth limit needs the same change on both sides.
