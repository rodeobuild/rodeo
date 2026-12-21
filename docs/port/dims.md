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

- One small layout per call is still slower than TypeScript for dimensionLayout and ordinateDrawing. Bare harness 2026-12-21 (2,000,000 calls, best of 7): dimensionLayout routed 311 ns against TypeScript 199 to 225 (gap 112); ordinateDrawing routed 226 ns against 74 to 87 (gap 152). Checked by dimensionLayoutWasm.check.ts (42,001 cases, 0 differences). Still outside the 50 ns floor: the module's answer copy and the record's objects built in TypeScript; each is made once per pointer move over a dimension. angularLayout is now level (13.6 against 12.8 ms) and is resolved, see its line. Open.
- associatedFrame (op 2512), bare harness 2026-12-21: routed 98 to 114 ns against TypeScript 13 to 18 (gap 85 to 101; was about 110 in the check). Over the 50 ns floor: each call is a few sums, and the module's frame is read back as two numbers plus the axis, with the object built in TypeScript. Kept routed for parity; open.

## Notes
