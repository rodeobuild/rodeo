# Dimensions and measuring

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/app/dimension.ts` `web/src/app/assocDimensions.ts` `web/src/app/dimensionExteriorWalls.ts` `web/src/app/convertToDimension.ts` `web/src/app/reportRows.ts` `web/src/app/panels`
Crates: geom (25 dimension layout, 2501–2511), building (exterior dims).

## Brief

Nearly done. The exterior wall chains are in building 33 (op 3301: wall join, building chains, the three chain kinds);
the TypeScript buildingChains and wallPolysTs are only the body that runs without building.wasm. Left in geom: the
selection's measure totals still asking measureShape one shape at a time where the batch call exists, and the
associated dimensions' small sums.

## Items

- [x] ✅ **Dimension layout and measures** — `web/src/app/dimension.ts` — geom 25 (2501–2511) — `web/packages/geom/src/dimensionLayoutWasm.check.ts` — 42,001 cases; measureShape over 10,000 shapes 37 ms against 51. Weak points closed 2026-12-21 (bare harness, best of 7): dimensionLayout 191 ns routed against 152 TypeScript (was 311 against 199 to 225; gap 39, inside the 50 ns floor); ordinateDrawing 101 ns against 57 (was 226 against 74 to 87; gap 44). Fixes: the layout's extension lines kept in place and the fast answer written straight into the kept output (no Vec per call), the inputs written by index (no array per call), and the ordinate's text length counted without an array (charsOf)
- [x] ✅ **Exterior wall chains** — `web/src/app/dimensionExteriorWalls.ts` — building exteriorDims (exteriorChains 3301; wall join and building chains in `rust/src/exterior_dims.rs`) — `web/packages/building/src/exteriorDimsWasm.check.ts` — 513 cases, 509 answered by the module, the 4 non-finite ones handed to the TypeScript that throws on them, 0 failures; 48 boxes 2.43 ms module against 9.65 ms TypeScript
- [x] ✅ **Selection measure totals** — `web/src/app/panels/measureTotals.ts` — geom 25 (2510, measureShapes) — `web/src/app/panels/measureTotals.check.ts` — one call to measureShapes for the whole selection (it was one call per shape); the sums stay in TypeScript, in the list's order
- [x] ✅ **Associated dimensions** — `web/src/app/assocDimensions.ts` — geom 25 via frameLayout, associatedFrame and pieceDirection (ops 2512) — `web/packages/geom/src/associatedFrameWasm.check.ts`, `web/packages/geom/src/dimensionLayoutWasm.check.ts` — frameFor and the pieces' direction are in geom now; ➖ stepFor: the link's measured points and boxes against the document are object reads, and the decision is a few comparisons per link per edit (a wasm call would cost more than it saves); the follow step's writes to the document are object glue. associatedFrame (op 2512) closed 2026-12-21 (bare harness): routed 43 ns against TypeScript 6 (was 98 to 114 against 13 to 18; gap 37, inside the floor): the level frame no longer asks the engine for a length it does not use, and the inputs are written by index
- [x] ✅ **Convert to dimensions** — `web/src/app/convertToDimension.ts` — geom 25 (2501, 2508) — `web/packages/geom/src/dimensionLayoutWasm.check.ts` — selection glue
- [ ] ➖ **Object Info panel** — `web/src/app/panels/objectInfo.ts` — geom 25 (routed) — — — DOM; small rotate and corner sums
- [ ] ➖ **Report rows** — `web/src/app/reportRows.ts` — geom 25 (routed) — — — column formatting and sorting

## Weak points

None open after the 2026-12-21 weak-points pass (dimensionLayout, ordinateDrawing and associatedFrame: see their lines).

## Notes
