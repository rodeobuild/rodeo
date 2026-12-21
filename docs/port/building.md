# Building objects

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/features/building` `web/src/app/doorWindowDraw.ts` `web/src/app/doorWindow.ts`
Crates: building (each kind's geometry module; 31 curved joins and doors, 32 dormers, 34 picture SVG).

## Brief

Most kinds build their geometry in building.wasm. Five kinds still build solids in TypeScript on every redraw, all on
the building kit's helpers (`web/packages/building/src/kit.ts`, 389 lines, no Rust): sanitary, column, chimney, beam,
slab. Port the kit first (prism, sloped prism, swept, turned, volume, bounds, rings), then each kind as one call;
roofs' buildRoof composition after.

## Items

- [x] ✅ **Building kit solids** — `web/packages/building/src/kit.ts` — building 3501–3511 (module 35, `rust/src/kit_ops.rs`) — `web/packages/building/src/kitWasm.check.ts` — prism, slopedPrism (heights per corner), swept, turned, volume, boundsOf, pathLength, centroid, offsetRing, cleanRing, ringArea route through the module; each keeps a `...Ts` body and a `...Wasm` strict form. Left in TS: rectRing, arcPoints, circleRing, moved, mirroredY, plan helpers, alongPath (pure, no maths worth a call) Measured 2026-12-21 (kitWasm.check.ts): slopedPrism 24 corners and a hole TypeScript 0.042 ms against 0.024 module (resolved); swept bar with a bend 0.001 against 0.003 on the fast lane (see Resolved weak points).
- [x] ✅ **Sanitary fixtures** — `web/src/features/building/kinds/sanitary.ts` — building 3601 (module 36, `rust/src/sanitary.rs`) — `web/packages/building/src/sanitaryWasm.check.ts` — every Type's parts and plan in one call per redraw (`web/packages/building/src/sanitaryShapes.ts`, its `...Ts` body the fallback); the mark's words stay in TS Measured 2026-12-21 (sanitaryWasm.check.ts): a WC TypeScript 0.171 ms against 0.105 module (was 0.295); shower enclosure 0.021 against 0.017. The face arrays are built by a loop (kit.ts faceAt), not Array.from on a view (weak point resolved).
- [x] ✅ **Columns** — `web/src/features/building/kinds/column.ts` — building 3701 (module 37, `rust/src/column.rs`) — `web/packages/building/src/columnWasm.check.ts` — parts, plan (sections, holes, dashed runs) and area in one call per redraw (`web/packages/building/src/columnShapes.ts`); the cross, the mark and the volume stay in TS Measured 2026-12-21 (columnWasm.check.ts): rectangular TypeScript 0.006 ms against 0.004 module; classical 0.047 against 0.024, on the fast lane (see Resolved weak points).
- [x] ✅ **Chimneys** — `web/src/features/building/kinds/chimney.ts` — building 3801 (module 38, `rust/src/chimney.rs`) — `web/packages/building/src/chimneyWasm.check.ts` — stack, recess and lintel, cap, pots, flashing, hearth, outline, flues and dashed runs in one call per redraw (`web/packages/building/src/chimneyShapes.ts`); the mark's words and the volume stay in TS Measured 2026-12-21 (chimneyWasm.check.ts): TypeScript 0.066 ms against 0.056 module (resolved).
- [x] ✅ **Beams** — `web/src/features/building/kinds/beam.ts` — building 3901 (module 39, `rust/src/beam.rs`) — `web/packages/building/src/beamWasm.check.ts` — the pieces (sections, flitch, end plates), total volume and weight in one call per redraw (`web/packages/building/src/beamShapes.ts`); the plan stays in TS (dashed outline, centre line, bearings, mark) Measured 2026-12-21 (beamWasm.check.ts): steel I-beam TypeScript 0.016 ms against 0.006 module; timber beam 0.004 against 0.002, on the fast lane (see Resolved weak points).
- [x] ✅ **Slabs** — `web/src/features/building/kinds/slab.ts` — building 4001 (module 40, `rust/src/slab.rs`) — `web/packages/building/src/slabWasm.check.ts` — outline cleaned and offset, holes kept, each layer's prism, area and perimeter in one call per redraw (`web/packages/building/src/slabShapes.ts`); the thickness and volume stay in TS, and the kind has no check file of its own (engine.check.ts and ramp.check.ts pass) Measured 2026-12-21 (engine check plus a timing run): a rectangular slab with a hole and five layers TypeScript 0.042 ms against 0.022 module (resolved).
- [x] ✅ **Roofs** — `web/src/features/building/kinds/roof.ts` — building roofShapes 1–11 — `web/packages/building/src/roofBuildWasm.check.ts`, `web/packages/building/src/roofTopAreaWasm.check.ts` — buildRoof composition (op 10, `rust/src/roof_shape.rs`, the whole roof in one call), and the dormer roofs' area summed in one call (op 11, roofTopArea; 4,000 made-up face lists agree to the bit, 0 differences). The dormers are module 32 (already Rust)
- [ ] ➖ **Roof setup and dormer glue** — `web/src/features/building/kinds/roof.ts` — building roofShapes 10 and dormers 3202, 3203, 32 (routed) — — — setupOf reads the typed settings (gable numbers, pitch rows) and their messages, once per settings change; the numbers go straight into buildRoof (Rust). dormersFor only assembles the record its routed dormer calls read (the slope lookup is a closure). No maths of its own left
- [x] ✅ **Door and window drawing** — `web/src/app/doorWindowDraw.ts` — building doorWindowShapes — `web/packages/building/src/doorWindowWasm.check.ts` — prismFaces now calls the kit prism (routed to module 35; `doorWindow.check.ts` and `doorWindowWasm.check.ts` pass); ➖ the field data is glue: each record field is read one at a time by get (doorParams and windowParams, ops 1204 and 1205, take the packed fields and are routed); the tag beside a door (tagShapesOf, tagAngleOf, frameEdge in doorWindowDraw.ts) is a max over the frame points and six cos and sin pairs, a few sums per object built, cheaper in TypeScript than packing its points; both stay TypeScript on purpose
- [ ] ➖ **Space refit** — `web/packages/building/src/spaceRefit.ts` — — — — stays TypeScript: the room finding it calls is `roomsOf` in `spaceRooms.ts`, already module 501 (tools2d ledger, `spaceRoomsWasm.check.ts`); what is left here is session orchestration (signatures, batches, `wallFootprints`, `followOn`) and a few ring compares and point-in-ring tests for one Space per refit, not worth a module crossing
- [x] ✅ **Curved walls** — `web/src/features/building/kinds/curvedWall.ts` — building 2802 — `web/packages/building/src/curvedWallWasm.check.ts` — curvedArcPoint
- [x] ✅ **Stairs** — `web/src/features/building/kinds/stair.ts` — building stairShapes — `web/packages/building/src/stairWasm.check.ts` — the frozen copy is `web/src/features/building/kinds/stairReference.ts`
- [x] ✅ **Spiral stairs** — `web/src/features/building/kinds/spiralStair.ts` — building spiralStairShapes — `web/packages/building/src/spiralStairWasm.check.ts` — nothing left
- [x] ✅ **Ramps** — `web/src/features/building/kinds/ramp.ts` — building rampShapes — `web/packages/building/src/rampWasm.check.ts` — nothing left
- [x] ✅ **Railings** — `web/src/features/building/kinds/railing.ts` — building railingBuildShapes — `web/packages/building/src/railingBuildWasm.check.ts` — nothing left
- [x] ✅ **Kitchens** — `web/src/features/building/kinds/kitchen.ts` — building kitchenShapes — `web/packages/building/src/kitchenWasm.check.ts` — nothing left
- [x] ✅ **Furniture** — `web/src/features/building/kinds/furniture.ts` — building furnitureShapes — `web/packages/building/src/furnitureWasm.check.ts` — nothing left
- [x] ✅ **Curtain walls** — `web/src/features/building/kinds/curtainWall.ts` — building curtainWallShapes — `web/packages/building/src/curtainWallWasm.check.ts` — nothing left
- [x] ✅ **Curved joins and doors** — `web/src/features/building/curvedJoins.ts`, `web/src/features/building/curvedDoors.ts` — building 31 (3101–3106) — `web/packages/building/src/curvedJoinsWasm.check.ts` — per-edit pairing and document scan loops left
- [x] ✅ **Dormers** — `web/src/features/building/dormers.ts` — building 32 — `web/packages/building/src/dormersWasm.check.ts` — re-export
- [x] ✅ **Picture SVG** — `web/src/features/building/picture.ts` — building 34 — `web/packages/building/src/pictureSvgWasm.check.ts` — nothing left
- [x] ✅ **Door and window glue** — `web/src/app/doorWindow.ts` — building doorWindowShapes — `web/src/app/doorWindow.check.ts` — glue only
- [ ] ➖ **Engine, tool, grips and UI** — `web/src/features/building/engine.ts`, `web/src/features/building/tool.ts`, `web/src/features/building/grips3d.ts` — — — — registration, field checks, mesh assembly glue, ghost preview, 3D grips, layers, wall types, materials, gallery, paint

## Weak points

None open after the 2026-12-21 weak-points pass (swept, columns and beams: see Resolved weak points).


## Notes

## Resolved weak points

Weak points closed by the 2026-12-21 passes, with the numbers that closed them.

- Resolved 2026-12-21 by the fast lane (columns, beams, swept): columns, rectangular with base and capital, 0.006 ms TypeScript against 0.004 module (was 0.012), classical 0.047 against 0.024 (was 0.060); timber beam 0.004 against 0.002 (was 0.004); swept bar with a bend (op 3503) 0.003 against 0.001 (was 0.004). Where the time went, by a timing split: the column's module answer was a general call whose finish() called boundsOf through a second general call (about 6 µs), and the plan's hidden gaps were read with Array.from on a view. The module now answers the box and the gaps flat, and the TypeScript reads them with a loop. Swept packs the path and section as numbers into kept buffers and reads the faces back with faceAt; the check compares the fast form to the TypeScript (kitWasm.check.ts 8,800 cases, 0 differences; columnWasm.check.ts and beamWasm.check.ts 1,600 cases each, 0 differences).

- Resolved 2026-12-21 (removed from this list): sanitary fixtures (a WC 0.171 ms TypeScript against 0.105 module, from 0.295), chimneys (0.066 against 0.056), slabs (0.042 against 0.022), slopedPrism (0.042 against 0.024), roof area (roofTopArea 15.3 µs against 16.0 µs, level; within 10%).
