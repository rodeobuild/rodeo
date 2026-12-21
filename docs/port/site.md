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
- [x] ✅ **Grade lines** — `web/src/app/grade.ts` — site gradeShapes 451–458 (closestOn 456, linesCross 457, slopeText 458) — `web/packages/site/src/gradeShapesWasm.check.ts`, `web/packages/site/src/gradeLineWasm.check.ts`, `web/packages/site/src/slopeTextWasm.check.ts` — closestOn and linesCross (6,001 cases, 0 differences); slopeLabel's numbers (toFixed of the slope in its unit, 58,299 cases, 0 differences); the words (%, ‰, °, Level, 1:) and the redraw glue stay TS
- [x] ✅ **Site context import** — `web/src/features/sitecontext/importer.ts` — site clip 301–303, terrain 201–204, geometry 5401–5403 (polygonCentroid, stitchRings, ringsWithHoles; site_import.rs) — `web/packages/site/src/clipWasm.check.ts`, `web/packages/site/src/siteImportWasm.check.ts` — the import's geometry in Rust (1,026 cases, 0 differences); the OSM JSON walk (featuresFromOverpass: element and tag dispatch over the parsed response) stays TS: it is object walking with string keys, with little arithmetic to cross the boundary for
- [x] ✅ **Site context ground and trees** — `web/src/features/sitecontext/writer.ts` — site site_context 52 (5201 the faces of a batch laid on the surface, 5202 keyhole) — `web/packages/site/src/siteContextWasm.check.ts` — groundOf, areaFaces, stripFaces and keyhole run in Rust, one batch call per category on import (GroundLayer in ground3d.ts carries the last height between batches); the tree foot heights (GroundLayer.heightAt, a lookup per tree) and the tree spots stay TS
- [ ] ➖ **Site context dialog, services and anchor** — `web/src/features/sitecontext/dialog.ts`, `web/src/features/sitecontext/services.ts`, `web/src/features/sitecontext/anchor.ts` — — — — DOM, network, tiny tile sums
- [ ] ➖ **Site context self-check** — `web/src/features/sitecontext/check.ts` — — — — a test script, not app code

## Weak points

- slopeText (module 4, op 458, fast lane): 2,000 slope numbers, TypeScript 0.49 to 0.63 ms, module 0.55 ms (measured 2026-12-21; 0.87x to 1.16x across runs). Each label is one fast call and its text comes back as bytes. Within the bridge floor's order, not under it; kept.
- sectionProfile (module 1, op 109, held form 2904): 800 samples of a 200 m section, TypeScript 0.058 ms, module 0.065 ms (0.89x, measured 2026-12-21). The surface is held in the module (heldGround.ts), so a profile sends only its line; what is left is 800 lookups and 1,600 numbers out. Not profiled further.

## Notes

Resolved 2026-12-21 (the bullets that were here, with their numbers): stitchRings 3.84x and ringsWithHoles 1.11x and polygonCentroid 1.83x faster in the module; site model figure level-to-faster (44.6 against 52.3 ms, earlier run); flowArrows 1.83x faster (0.56 against 1.07 ms, 200 by 200 surface, surface's grid kept by ground_cache.rs); limitsAround 2.44x faster (0.083 against 0.202 ms; the surface is held in the module, heldGround.ts op 2903; the grid is now a flat table, site_model.rs). 
