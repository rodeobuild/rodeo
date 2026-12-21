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

- Deform's sizeOfPoints over 20,000 points: 2026-12-21, TypeScript 63 us, module 87 us (1.38x; `deformSumsWasm.check.ts`, 0
  differences). farHeight is resolved (see below). The copy left is the 60,000 numbers each call: the editor's `allPoints()` (app/tools/deform.ts)
  builds a new array of points on every call, so the module cannot hold them by key (the held form needs the caller to keep
  its points array, which is an app change); the module's min and max are branchy NaN-aware loops. Open.
- Chain extrude's chainPath (geom 903): 2,000 corners, 2026-12-21, TypeScript 0.135 to 0.164 ms, module 0.43 to 0.62 ms
  (was 0.447 against 0.147). The answer is now two Float64Arrays (frames 4 numbers a corner, sides 7 a side; were Nums, a number
  list per answer). The input crossing is 0.03 ms (a degenerate call answers a string), and the remaining cost is the answer's
  22,000 numbers crossing and TypeScript turning them into the objects, which TypeScript builds itself with no crossing. One
  profile was startup-dominated (tsx), so the split is not measured further. Once per path edit. Open.

## Resolved weak points

- Deform's farHeight over 20,000 points (fast lane, ops 1311 and 1312): measured 2026-12-21 with `deformSumsWasm.check.ts`,
  TypeScript 11.8 ms over 200 calls, module 11.1 ms (0.94x; the 0.16 against 0.34 probe reading did not reproduce as a
  per-call gap). The 200 ms figure of the old note no longer reproduces.
- Loft's nearestSegment (op 408) over 2,400 points, 500 picks: before 82 ms against 43 TypeScript (1.9x). Now the scan asks the
  engine's hypot only for a segment that could be nearest (a segment whose legs are clearly longer than the best distance so far,
  by 1e-9, is passed over: it never changes the pick), the lists are read in place in the module, and the screen points are
  written into kept arrays. `loftNearestWasm.check.ts`: 6,000 cases (1,857 picks), 0 differences; 35.7 ms module against 43.9 ms
  TypeScript (0.81x).
- Loft's aligned (op 409) over a 2,000-point closed curve: before 0.22 ms against 0.15 TypeScript. The points are written into a kept
  array (no flat list and no copy from it), read in place in the module, and the answer is a Float64Array. `loftAlignedWasm.check.ts`:
  0.167 ms module against 0.156 TypeScript (1.07x, level), 3,000 curves, 0 differences.

- dragChange (attribute mapping's 3D maths, geom op 4104, fast lane), bare harness 2026-12-21: routed 176 ns against TypeScript 165 to 190 (level; was 4.0 ms against 2.9 for 20,000 commits, about 55 ns over).

## Notes

Team Z found unbounded `divide` recursion in solid.rs and solidOps.ts (Solid Edit's subdivision): bounded in neither
language; a depth limit needs the same change on both sides.
