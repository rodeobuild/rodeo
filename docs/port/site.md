# Site, terrain and site context

Claimed by: worktree-agent-acd37c9f108cbcd4d
Paths: `web/src/app/siteModel.ts` `web/src/app/sitePath.ts` `web/src/app/siteCommands.ts` `web/src/app/grade.ts` `web/src/features/sitecontext`
Crates: site (siteModelShapes 1–4, terrain chain 2801, site model parts 50, site path, grading, grade shapes, clip, terrain, ground3d).

## Brief

Terrain, contours and the site model's parts run in site.wasm (the 200 × 200 redraw went from 2.4 s to 0.86 s). Left in
the site package's TypeScript: the site model's 3D face builders, flow arrows, cut and fill, draped and clipped
surfaces (every model redraw and edit), grading profiles, grade helpers, and site context's ground faces and OSM
parsing. Start with the 3D face builders in siteModelShapes.ts (facesByBand, skirtFaces, bandPieces, terracedFaces,
gridCells, columnFaces) and flowArrows.

## Items

- [ ] 🟡 **Site model surfaces and 3D faces** — `web/src/app/siteModel.ts` — site 1–4, 2801, 50 (5001–5006), heldGround — `web/packages/site/src/siteModelPartsWasm.check.ts`, `web/packages/site/src/surfacePickWasm.check.ts` — flowArrows (site 44, op 4401) and drapedFaces (op 4404) now run in Rust, the lookup grid and the draped ring included. The face builders (facesByBand, skirtFaces, bandPieces, terracedFaces, gridCells, columnFaces, cutAndFill, gappedLine, smoothed, differenceSurface) already run in Rust inside module 50 (ops 5001 to 5006) on every redraw; their TS copies are the fallback bodies. Still TS: alignedHeights and the modifier surfaces (proposedPoints, editedPoints, clippedSurface) outside terrain chain (module 28), and the border rings and texture beds in the editor; every model redraw and edit
- [x] ✅ **Site path** — `web/src/app/sitePath.ts` — site sitePathShapes 401–414, sitePathRedraw — `web/packages/site/src/sitePathRedrawWasm.check.ts` — glue left
- [ ] 🟡 **Grading** — `web/src/app/siteCommands.ts` — site siteGrading 104–106 — `web/packages/site/src/siteGradingWasm.check.ts` — sectionProfile (800 samples), limitsAround, stationsOf, sectionStations, pointAtStation, ringCrosses still TS; per command
- [ ] 🟡 **Grade lines** — `web/src/app/grade.ts` — site gradeShapes 451–455 — `web/packages/site/src/gradeShapesWasm.check.ts` — closestOn, linesCross, slopeLabel and the redraw glue still TS; each grade edit
- [ ] 🟡 **Site context import** — `web/src/features/sitecontext/importer.ts` — site clip 301–303, terrain 201–204 — `web/packages/site/src/clipWasm.check.ts` — featuresFromOverpass (OSM parse) and polygonCentroid still TS; on import
- [ ] 🟡 **Site context ground and trees** — `web/src/features/sitecontext/writer.ts` — site ground3d 501–504, shapes 502 — `web/packages/site/src/ground3dWasm.check.ts` — groundOf, areaFaces, stripFaces, keyhole still TS; on import
- [ ] ➖ **Site context dialog, services and anchor** — `web/src/features/sitecontext/dialog.ts`, `web/src/features/sitecontext/services.ts`, `web/src/features/sitecontext/anchor.ts` — — — — DOM, network, tiny tile sums
- [ ] ➖ **Site context self-check** — `web/src/features/sitecontext/check.ts` — — — — a test script, not app code

## Weak points

- Site model figure numbers: 44.6 ms in the module against 52.3 (the crossing of two large surfaces); nearly level.
- flowArrows (module 44, op 4401): 1.74 ms against 1.03 for the TypeScript on a 200 by 200 surface with 2,000 points at spacing 4. The module builds its lookup grid on each call and returns three segments an arrow; not optimised yet.

## Notes
