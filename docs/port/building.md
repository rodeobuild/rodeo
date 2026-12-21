# Building objects

Claimed by: worktree-agent-ab68e1a582d4ea4bf
Paths: `web/src/features/building` `web/src/app/doorWindowDraw.ts` `web/src/app/doorWindow.ts`
Crates: building (each kind's geometry module; 31 curved joins and doors, 32 dormers, 34 picture SVG).

## Brief

Most kinds build their geometry in building.wasm. Five kinds still build solids in TypeScript on every redraw, all on
the building kit's helpers (`web/packages/building/src/kit.ts`, 389 lines, no Rust): sanitary, column, chimney, beam,
slab. Port the kit first (prism, sloped prism, swept, turned, volume, bounds, rings), then each kind as one call;
roofs' buildRoof composition after.

## Items

- [ ] ⬜ **Building kit solids** — `web/src/features/building/kit.ts` — — — — re-exports `web/packages/building/src/kit.ts` (prism, slopedPrism, swept, turned, volume, bounds, rings, path length); every redraw of the five kinds below
- [ ] ⬜ **Sanitary fixtures** — `web/src/features/building/kinds/sanitary.ts` — — — — ellipse, loft, halfEllipse, lofted, stacked (~120 lines) per redraw
- [ ] ⬜ **Columns** — `web/src/features/building/kinds/column.ts` — — — — iRing, loft, profile builders (~100 lines) per redraw
- [ ] ⬜ **Chimneys** — `web/src/features/building/kinds/chimney.ts` — — — — flueCentres, stackOutline, potFaces (~150 lines) per redraw
- [ ] ⬜ **Beams** — `web/src/features/building/kinds/beam.ts` — — — — piece assembly, materialFor (~120 lines) per redraw
- [ ] ⬜ **Slabs** — `web/src/features/building/kinds/slab.ts` — — — — outline cleaning and layer prisms (~60 lines) per redraw
- [ ] 🟡 **Roofs** — `web/src/features/building/kinds/roof.ts` — building roofShapes 1–9 — `web/packages/building/src/roofShapesWasm.check.ts` — buildRoof composition, setup parsing, eaveTop, highest, faceArea, dormersFor per redraw (the same buildRoof as [commands](commands.md)' roof creation)
- [ ] 🟡 **Door and window drawing** — `web/src/app/doorWindowDraw.ts` — building doorWindowShapes — `web/packages/building/src/doorWindowWasm.check.ts` — prismFaces (a TS copy of the kit prism) per redraw; field data
- [ ] ⬜ **Space refit** — `web/packages/building/src/spaceRefit.ts` — — — — room matching loops, no Rust; on space refit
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

## Notes
