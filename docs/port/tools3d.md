# 3D modelling tools

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/app/tools/pushPull.ts` `web/src/app/tools/solidEdit.ts` `web/src/app/tools/deform.ts` `web/src/app/tools/analysis.ts` `web/src/app/tools/attrmap3d.ts` `web/src/app/tools/chainExtrude.ts` `web/src/app/tools/loftSurface.ts` `web/src/app/tools/machine.ts` `web/src/app/tools/fasteners.ts` `web/src/app/tools/extract.ts`
Crates: geom (30 solid tools, solids3d, solidOps, loft, chain extrude, extract, deform, analysis), machine, building, stage.

## Brief

Every line here that can run in Rust does (2026-12-22); the ➖ lines say why the rest stays TypeScript. What is worth doing now
is speed and memory: the notes under the items say what was measured, tried and left, and [SPEED.md](SPEED.md) and
[OFFENDERS.md](OFFENDERS.md) say where the time goes. Measure before changing anything.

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

None open (2026-12-21).

## Resolved weak points

- Deform's sizeOfPoints over 20,000 points, measured 2026-12-21 (`deformSumsWasm.check.ts`, 18,000 inputs, 0 differences; bare
  harness: TypeScript 61 to 64 us, module 60 us, 0.95x to 0.98x): held. The chosen solids' points are one array while what's
  chosen stays (app/tools/deform.ts `allPoints` memoised on the `chosen` identity; chosen is only ever replaced), and the module
  keeps that array under a key (ops 1317 hold, 1318 sizeOfHeldPoints, 1319 drop; FinalizationRegistry drops it), so a call sends
  a key. Before: 1.38x (a copy of 60,000 numbers each call); a room write was 1.40x, and the module's min and max are now selects
  (the branchy loop cost as much as the copy). The min and max loop itself runs about the TypeScript's speed.
- Chain extrude's chainPath (geom 903), 2,000 corners, measured 2026-12-21 (`chainPlanWasm.check.ts`: 6,000 paths, 0 differences):
  TypeScript 0.136 to 0.147 ms, module 0.088 to 0.096 ms (was 0.43 to 0.62 ms). Two causes: the module's pushes (one per number,
  with a capacity check each) are now indexed writes into arrays made full size, and the TypeScript wrapper reads the answer
  in place with no closure per side (tsx's closure wrapper cost most of the rest in the profile).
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

## Memory, measured 2026-12-22 (team memory)

- Pick 4006 (gatherSelection by key), 1,000,000 triangles, measured 2026-12-22 (module memory is the instance's memory.buffer; the medians are of 5 warm calls):
  - 20 groups of 50,000 triangles, 324,000 picked: hold alone 42.4 MB; hold and gather 107.1 MB; warm gather 1.2 to 1.3 ms. Unchanged by the fix below.
  - One group of 1,000,000 triangles: hold and gather 222.2 MB before, 84.8 MB now (hold alone 84.8 MB too); hold and gather, median of 5 warm: 4.6 ms before, 3.8 ms now.
  - The kept copy is the group's own 36 bytes a triangle (f32 positions, i32 runs, one 16-number matrix a set): no duplicates, no f64 boxes, no spare tree. The 20-group peak is the gather's answer (its list and its encoded room, about 23 MB for 11.7 MB of answer) and the allocator's doubling on growth, which belong to the bridge (rodeo_format wasm.rs), not to the held copy.
  - The one-group peak was the bridge's room: a call reserves 4 times its input (RESERVE_PER_BYTE, capped at 256 MB) and the room stays, so a 36 MB message took about 144 MB. A group over 1,000,000 numbers is now sent in 256K-number pieces (holdStart 4011, holdPart 4012; PIECE and HOLD_WHOLE in meshPick.ts). The check is web/packages/geom/src/meshPickPiecesWasm.check.ts; PLANT=1 must FAIL.
  - In real memory (resident, Node, a fresh process each, 3 runs alike): that one group costs 103 MB sent whole and 38 MB in
    pieces, so the pieces save 65 MB, not the 137 the module's size suggests. The room a call reserves is address space: pages
    nothing writes to are not resident. What costs is the message, its decoded copy and the kept copy, 36 MB each. So a smaller
    reserve in `rodeo_format` (all 79 modules rebuilt) would save next to nothing: not done.
  - Tried and dropped: taking the decoded arrays into the kept group instead of cloning them (20 groups 120.8 MB against 107.1): the allocator, not a copy, moved the numbers.
- Simplify Mesh checked again by the lead, old and new modules in turn, fresh processes, 3 runs each, same digest: a million
  triangles 2,030 to 2,027 ms (level), 80,000 plain 88 to 78, 80,000 with texture coordinates 57 to 46, 2,000 bodies of 512
  894 to 838; process peak 742 to 670 MB.

## Simplify Mesh and Marionette, measured 2026-12-22 (team memory, round 2)

- Simplify Mesh (vwx op 120, decimate.rs), median of 5 warm (`measure.mts`, `big.mts` in the team scratchpad; module memory is the instance's memory.buffer; process peak is the process's max RSS):
  - 1,000,000 triangles, keep 0.5: 1301 to 1388 ms before, 1390 ms after (level). One call on its own: module memory 434 MB before, 402 MB after; process peak 724 MB before, 697 MB after.
  - 2,000 bodies of 512 triangles, keep 0.5: 250 to 260 ms before, 243 ms after (about 7% less). Module memory after the whole run 690 MB before, 658 MB after.
  - Output identical to the bit: digests of every output match the committed module (1M body and the 2,000 bodies).
  - What changed: one reused state per module (its buffers keep their capacity, no allocation per body); a point's triangles are a linked list in one pool, not a Vec per point; wedge keys (with carried values) are one arena with hash chains, not a Vec per wedge; a state that grew past 262,144 triangles is let go after its call, so a big body does not hold its size for the small ones; maps that grew for a big mesh are let go before a small one (clearing a big table cost each small call).
  - Tried and dropped: reserving the input's full size for the position and edge maps (2 M points reserved for 0.5 M used: 130 MB of nothing; the single-call peak went to 648 MB until the over-reserves were removed).
  - Checks: decimateWasm.check.ts (1,210 comparisons, 0 differences), bigMeshSimplify.check.ts, meshSimplifyWasm.check.ts, simplifiedMeshWasm.check.ts pass. Planted fault: held flags not cleared between meshes, decimateWasm.check.ts FAILED with 1,358 differences; restored, passes.
- Marionette (the reader, marionette.ts): not worth doing. 200 made-up nodes read here: nodes 0.93 ms, wires 0.65 ms, networks 0.58 ms (median of 5, warm). The reader carries no lists between nodes: a node has two ports and its controls (scalars), and the networks hold references to the nodes that already exist; nothing passes 10,000-item lists. Its lists are cached per drawing version (listCache), so nothing is copied per call. Nothing changed.


## Notes

Team Z found unbounded `divide` recursion in solid.rs and solidOps.ts (Solid Edit's subdivision): bounded in neither
language; a depth limit needs the same change on both sides.
