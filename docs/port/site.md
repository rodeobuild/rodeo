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

- stitchRings and ringsWithHoles (site import, module 54): both faster in the module (3.55x and 1.17x). polygonCentroid 1.48x.
- Site model figure numbers: 44.6 ms in the module against 52.3 (the crossing of two large surfaces); nearly level.
- slopeText (module 4, op 458): one label's number, 0.37 µs module against 0.25 µs TypeScript (0.69 times, 2,000 labels
  in 0.73 ms against 0.50 ms). Each label is one call into the module for a toFixed the engine does in a few hundred
  nanoseconds, so it stays slower; the words stay TypeScript. Kept for parity, not optimised.
- limitsAround (module 1, op 112): a 40-corner pad with batters over a 2,000-point surface, 0.42 ms module against 0.25 ms
  TypeScript (0.59 times). The module decodes the surface and checks its grid on every call (the TypeScript keeps one
  closure per run); the batters' 120 steps are the same work on both sides. Not optimised yet.
- flowArrows (module 44, op 4401): 0.91 ms against 1.02 for the TypeScript on a 200 by 200 surface with 2,000 points at spacing 4 (1.74 before the grid of the last surface was kept between calls, in `ground_cache.rs`). Its arrows cross as one list of segments.
- sectionProfile (module 1, op 109): 800 samples of a 3-corner 200 m section over a 2,000-point surface, 0.128 ms against 0.065 for the TypeScript (0.51 times). What is left is the surface crossing (2,000 points and triangles, flattened and compared bit for bit each call) and the 800 lookups; not optimised yet.

## Notes
