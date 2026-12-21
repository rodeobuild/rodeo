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

- [x] ✅ **Dimension layout and measures** — `web/src/app/dimension.ts` — geom 25 (2501–2511) — `web/packages/geom/src/dimensionLayoutWasm.check.ts` — 42,001 cases; measureShape over 10,000 shapes 37 ms against 51
- [x] ✅ **Exterior wall chains** — `web/src/app/dimensionExteriorWalls.ts` — building exteriorDims (exteriorChains 3301; wall join and building chains in `rust/src/exterior_dims.rs`) — `web/packages/building/src/exteriorDimsWasm.check.ts` — 513 cases, 509 answered by the module, the 4 non-finite ones handed to the TypeScript that throws on them, 0 failures; 48 boxes 2.43 ms module against 9.65 ms TypeScript
- [x] ✅ **Selection measure totals** — `web/src/app/panels/measureTotals.ts` — geom 25 (2510, measureShapes) — `web/src/app/panels/measureTotals.check.ts` — one call to measureShapes for the whole selection (it was one call per shape); the sums stay in TypeScript, in the list's order
- [x] ✅ **Associated dimensions** — `web/src/app/assocDimensions.ts` — geom 25 via frameLayout, associatedFrame and pieceDirection (ops 2512) — `web/packages/geom/src/associatedFrameWasm.check.ts`, `web/packages/geom/src/dimensionLayoutWasm.check.ts` — frameFor and the pieces' direction are in geom now; ➖ stepFor: the link's measured points and boxes against the document are object reads, and the decision is a few comparisons per link per edit (a wasm call would cost more than it saves); the follow step's writes to the document are object glue
- [x] ✅ **Convert to dimensions** — `web/src/app/convertToDimension.ts` — geom 25 (2501, 2508) — `web/packages/geom/src/dimensionLayoutWasm.check.ts` — selection glue
- [ ] ➖ **Object Info panel** — `web/src/app/panels/objectInfo.ts` — geom 25 (routed) — — — DOM; small rotate and corner sums
- [ ] ➖ **Report rows** — `web/src/app/reportRows.ts` — geom 25 (routed) — — — column formatting and sorting

## Weak points

- One small layout per call is slower than TypeScript (the crossing: numbers in, objects out): dimensionLayout 17.0
  against 2.7 ms per 20,000 calls, ordinateDrawing 16.0 against 0.9, angularLayout 25.9 against 12.7.
- associatedFrame (op 2512): 87 ms against 2.0 ms per 200,000 calls (44x). Each call is a few sums, so the crossing is
  all of it; it runs once per associated dimension an edit moves. Recorded; the fix is to batch an edit's frames into
  one call, not to revert.

## Notes
