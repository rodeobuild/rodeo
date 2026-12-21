# Site, terrain and site context

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/app/siteModel.ts` `web/src/app/sitePath.ts` `web/src/app/siteCommands.ts` `web/src/app/grade.ts` `web/src/features/sitecontext`
Crates: site (siteModelShapes 1–4, terrain chain 2801, site model parts 50, site path, grading, grade shapes, clip, terrain, ground3d).

## Brief

Terrain, contours and the site model's parts run in site.wasm (the 200 × 200 redraw went from 2.4 s to 0.86 s). Left in
the site package's TypeScript: the site model's 3D face builders, flow arrows, cut and fill, draped and clipped
surfaces (every model redraw and edit), grading profiles, grade helpers, and site context's ground faces and OSM
parsing. Start with the 3D face builders in siteModelShapes.ts (facesByBand, skirtFaces, bandPieces, terracedFaces,
gridCells, columnFaces) and flowArrows.

## Items

- [x] ✅ **Site model surfaces and 3D faces** — `web/src/app/siteModel.ts` — site 1–4, 2801, 50 (5001–5006), 53 (5301 alignedHeights, 5302 borderRings), 44 (4401, 4404), heldGround — `web/packages/site/src/siteModelPartsWasm.check.ts`, `web/packages/site/src/surfacePickWasm.check.ts`, `web/packages/site/src/alignedBorderWasm.check.ts`, `web/packages/site/src/terrainChainWasm.check.ts` — flowArrows (site 44, op 4401) and drapedFaces (op 4404) run in Rust, the lookup grid and the draped ring included. The face builders (facesByBand, skirtFaces, bandPieces, terracedFaces, gridCells, columnFaces, cutAndFill, gappedLine, smoothed, differenceSurface) run in Rust inside module 50 (ops 5001 to 5006) on every redraw. alignedHeights (op 5301) and borderRings (op 5302) joined them this round. The modifier surfaces (proposedPoints, editedPoints, clippedSurface) run inside the terrain chain (2801) and drapedFaces' texture beds (4404), so their TS copies are only fallback bodies; nothing outside those calls runs them. Left in the editor: the bed loop's reading of the applied modifiers (JSON) and the drawing glue
- [x] ✅ **Site path** — `web/src/app/sitePath.ts` — site sitePathShapes 401–414, sitePathRedraw — `web/packages/site/src/sitePathRedrawWasm.check.ts` — glue left
- [x] ✅ **Grading** — `web/src/app/siteCommands.ts` — site siteGrading 101–112 (section_line.rs for 107–111, grade_limits.rs for 112) — `web/packages/site/src/siteGradingWasm.check.ts`, `web/packages/site/src/sectionLineWasm.check.ts`, `web/packages/site/src/limitsAroundWasm.check.ts` — ringCrosses (107), stationsOf (108), sectionProfile (109), pointAtStation (110), sectionStations (111) and limitsAround (112, batterReach with padHeight over the surface's own lookup; a surface-less call stays TS) now in Rust, per command
- [x] ✅ **Grade lines** — `web/src/app/grade.ts` — site gradeShapes 451–458 (closestOn 456, linesCross 457, slopeText 458) — `web/packages/site/src/gradeShapesWasm.check.ts`, `web/packages/site/src/gradeLineWasm.check.ts`, `web/packages/site/src/slopeTextWasm.check.ts` — closestOn and linesCross (6,001 cases, 0 differences); slopeLabel's numbers (toFixed of the slope in its unit, 58,299 cases, 0 differences); the words (%, ‰, °, Level, 1:) and the redraw glue stay TS Measured 2026-12-21 (weak points pass): slopeText routed 0.266 to 0.276 ms against TypeScript 0.50 to 0.56 ms for 2,000 labels (the check's own 'module' line is the general call, 0.51 to 0.53 ms, not the routed call).
- [x] ✅ **Site context import** — `web/src/features/sitecontext/importer.ts` — site clip 301–303, terrain 201–204, geometry 5401–5403 (polygonCentroid, stitchRings, ringsWithHoles; site_import.rs) — `web/packages/site/src/clipWasm.check.ts`, `web/packages/site/src/siteImportWasm.check.ts` — the import's geometry in Rust (1,026 cases, 0 differences); the OSM JSON walk (featuresFromOverpass: element and tag dispatch over the parsed response) stays TS: it is object walking with string keys, with little arithmetic to cross the boundary for
- [x] ✅ **Site context ground and trees** — `web/src/features/sitecontext/writer.ts` — site site_context 52 (5201 the faces of a batch laid on the surface, 5202 keyhole) — `web/packages/site/src/siteContextWasm.check.ts` — groundOf, areaFaces, stripFaces and keyhole run in Rust, one batch call per category on import (GroundLayer in ground3d.ts carries the last height between batches); the tree foot heights (GroundLayer.heightAt, a lookup per tree) and the tree spots stay TS
- [ ] ➖ **Site context dialog, services and anchor** — `web/src/features/sitecontext/dialog.ts`, `web/src/features/sitecontext/services.ts`, `web/src/features/sitecontext/anchor.ts` — — — — DOM, network, tiny tile sums
- [ ] ➖ **Site context self-check** — `web/src/features/sitecontext/check.ts` — — — — a test script, not app code

## Weak points

- sectionProfile (module 1, op 109, held form 2904): 800 samples of a 200 m section. Measured 2026-12-21 (sectionLineWasm.check.ts, twice): TypeScript 0.055 to 0.058 ms, routed 0.064 to 0.072 ms (0.77x to 0.91x). Not resolved. The surface is held, so only the line goes in; the 1,600 answer numbers come back through the general call (Value encode, decode, a copy), and the 800 objects are built in TypeScript as before. The next lever is a held fast form (the answer into a kept array, as fastInto does for the fast lane) in held_ground.rs.

## Notes

Resolved 2026-12-21 (the bullets that were here, with their numbers): stitchRings 3.84x and ringsWithHoles 1.11x and polygonCentroid 1.83x faster in the module; site model figure level-to-faster (44.6 against 52.3 ms, earlier run); flowArrows 1.83x faster (0.56 against 1.07 ms, 200 by 200 surface, surface's grid kept by ground_cache.rs); limitsAround 2.44x faster (0.083 against 0.202 ms; the surface is held in the module, heldGround.ts op 2903; the grid is now a flat table, site_model.rs). 
