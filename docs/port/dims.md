# Dimensions and measuring

Claimed by: —
Paths: `web/src/app/dimension.ts` `web/src/app/assocDimensions.ts` `web/src/app/dimensionExteriorWalls.ts` `web/src/app/convertToDimension.ts` `web/src/app/reportRows.ts` `web/src/app/panels`
Crates: geom (25 dimension layout, 2501–2511), building (exterior dims).

## Brief

Nearly done. Left: exterior wall chains' buildingChains in the building package (~113 lines of TS), and the
selection's measure totals still asking measureShape one shape at a time where the batch call exists.

## Items

- [x] ✅ **Dimension layout and measures** — `web/src/app/dimension.ts` — geom 25 (2501–2511) — `web/packages/geom/src/dimensionLayoutWasm.check.ts` — 42,001 cases; measureShape over 10,000 shapes 37 ms against 51
- [ ] 🟡 **Exterior wall chains** — `web/src/app/dimensionExteriorWalls.ts` — building exteriorDims (exteriorChains 3301) — `web/packages/building/src/exteriorDimsWasm.check.ts` — buildingChains in `web/packages/building/src/exteriorDims.ts` (~113 lines) and the wallPolysTs fallback still TS; per command
- [x] ✅ **Selection measure totals** — `web/src/app/panels/measureTotals.ts` — geom 25 (2510, measureShapes) — `web/src/app/panels/measureTotals.check.ts` — one call to measureShapes for the whole selection (it was one call per shape); the sums stay in TypeScript, in the list's order
- [ ] 🟡 **Associated dimensions** — `web/src/app/assocDimensions.ts` — geom 25 via frameLayout — `web/packages/geom/src/dimensionLayoutWasm.check.ts` — frameFor, stepFor, follow are small sums; after each edit
- [x] ✅ **Convert to dimensions** — `web/src/app/convertToDimension.ts` — geom 25 (2501, 2508) — `web/packages/geom/src/dimensionLayoutWasm.check.ts` — selection glue
- [ ] ➖ **Object Info panel** — `web/src/app/panels/objectInfo.ts` — geom 25 (routed) — — — DOM; small rotate and corner sums
- [ ] ➖ **Report rows** — `web/src/app/reportRows.ts` — geom 25 (routed) — — — column formatting and sorting

## Weak points

- One small layout per call is slower than TypeScript (the crossing: numbers in, objects out): dimensionLayout 17.0
  against 2.7 ms per 20,000 calls, ordinateDrawing 16.0 against 0.9, angularLayout 25.9 against 12.7.

## Notes
