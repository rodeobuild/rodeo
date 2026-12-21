# Imports, exports and conversion placement

Claimed by: worktree-agent-a82e9dba11bc94642
Paths: `web/src/app/meshImport.ts` `web/src/app/dxfImport.ts` `web/src/app/pdfImport.ts` `web/src/app/shapefileImport.ts` `web/src/app/shapefileExport.ts` `web/src/app/resourceImport.ts` `web/src/app/rhinoLayouts.ts` `web/src/app/fileHealth.ts` `web/src/app/revitFile.ts` `web/src/import` `web/src/convert`
Crates: the format packages (reading and writing), vwx (pictureFit, pictureRaster), raster (texture maths).

## Brief

The format readers and writers are Rust (see [formats](formats.md)); what's left is the editor's placement of what they
read: DXF's placeDrawing (~290 lines), the converter's hole-joining ring maths, PDF fills, mesh import's texture pixel
loops, Rhino layout pages, shapefile export features, and the file health scan. All run once per import or export, on
big files. Start with DXF placeDrawing and the converter's ring maths, then mesh import's pixel loops.

## Items

- [ ] 🟡 **DXF placement** — `web/src/app/dxfImport.ts` — dxf parseDxf (ops 7, 150, size-gated), vwx pictureFit, dxf fillRings (op 180) — `web/packages/dxf/src/fillRingsWasm.check.ts` — every import’s fills (fillShapes with joinHoles) in one dxf.wasm call (372 made-up groups, 0 differences; 180 circles TypeScript 19.7 ms, module 1.8 ms warm). Still TS: decodePictures and cutPicture (browser image decode and canvas), placeDrawing’s item loop, attributes and document calls (addObjects, classes, layers); on import
- [ ] 🟡 **Conversion placement** — `web/src/convert/place.ts` — vwx pictureFit, pictureRaster; pdf pageWorld; dxf read — `web/packages/vwx/src/pictureWasm.check.ts` — fillShapes, joinHoles, bridgeFrom, meets, sideOf, within (hole-joining ring maths) and the placeDxf and placeMesh loops; on import
- [ ] 🟡 **Mesh import** — `web/src/app/meshImport.ts` — raster textureMaths, geom meshPlace, the format readers — `web/packages/raster/src/textureMathsWasm.check.ts` — alphaMask, averageColor, colorized (canvas pixel loops), textureMaker, attrsMaker, importTree; on import
- [ ] 🟡 **PDF import** — `web/src/app/pdfImport.ts` — pdf read, vwx pictureRaster, pdf fillShapes (op 260) — `web/packages/pdf/src/fillShapesWasm.check.ts` — fillShapes, innerPoint, inside, area2 in Rust (372 made-up groups, 0 differences; 180 circles TypeScript 21.6 ms, module 1.9 ms warm); colorMatcher (a palette search per distinct colour, reads the session palette) still TS; on import
- [ ] 🟡 **Rhino layouts** — `web/src/app/rhinoLayouts.ts` — geom 0 sectionView, vwx meshFile — `web/packages/geom/src/sectionCutWasm.check.ts` — drawPage, planDetail, angledDetail, moved (~130 lines) and box helpers; on import
- [ ] 🟡 **Shapefile export** — `web/src/app/shapefileExport.ts` — shapefile write, shapefile mergeRings (op 12) — `web/packages/shapefile/src/mergeRingsWasm.check.ts` — mergedPolygons' ring maths in Rust (314 made-up groups, 0 differences; 1,500 rings TS 88 ms, module 26 ms warm); featureOf reads vwx shapes and stays TS; scaled and mapped (per-point maps over JS objects) still TS; on export
- [x] ✅ **Shapefile import** — `web/src/app/shapefileImport.ts` — shapefile read — `web/packages/shapefile/src/shapefileWasm.check.ts` — field glue left
- [ ] ⬜ **File health** — `web/src/app/fileHealth.ts` — — — — the health tests scan every object (contextOf, topBoxes and the tests); on the dialog; ~240 lines
- [ ] ⬜ **PDF page import helpers** — `web/src/import/pdfPage.ts` — — — — not read yet
- [ ] ➖ **Resource import** — `web/src/app/resourceImport.ts` — — — — a dependency walk on a small graph; dialogs
- [ ] ➖ **Converter self-check** — `web/src/convert/check.ts` — — — — a test script, not app code
- [ ] ➖ **Revit file view** — `web/src/app/revitFile.ts` — — — — display glue; reading is in rvt

## Weak points

## Notes

Not read yet: web/src/import's underlayFrame.ts, shapeAttrs.ts, mesh.ts.
