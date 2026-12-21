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

- One small layout per call is slower than TypeScript. Before 2026-12-21: dimensionLayout 17.0 against 2.7 ms per 20,000 calls,
  ordinateDrawing 16.0 against 0.9, angularLayout 25.9 against 12.7. Now on the fast lane (ops 2501, 2504, 2507; the check's counting
  wrapper is included in these): dimensionLayout 7.2 against 2.6 ms, ordinateDrawing 7.6 against 1.0, angularLayout 15.5 against
  12.2 ms per 20,000 calls (`dimensionLayoutWasm.check.ts`, 42,001 cases, 0 differences). Still outside the 50 ns floor: the fast
  lane returns its answer as a new Float64Array (about 100 ns a call, against 33 ns for a one-number answer, measured with a
  1,000,000-call loop), and the record's objects are built in TypeScript. Closing it needs the bridge to write the answer into a
  caller's buffer (format's wasm.ts: the lead's call).
- associatedFrame (op 2512): before 87 ms against 2.0 ms per 200,000 calls (44x). Now on the fast lane (modes 0 and 1): 30 ms
  against 1.7 to 3.2 ms per 200,000 calls (`associatedFrameWasm.check.ts`, 12,000 answers, 0 differences; the check's wrapper is
  included). The same array-answer cost as above, and each call is a few sums, so it stays outside the floor. Recorded; the fix is
  the bridge's buffer answer, or one call for an edit's frames, not a revert.

## Notes
