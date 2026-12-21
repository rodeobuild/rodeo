# Imports, exports and conversion placement

Claimed by: —
Paths: `web/src/app/meshImport.ts` `web/src/app/dxfImport.ts` `web/src/app/pdfImport.ts` `web/src/app/shapefileImport.ts` `web/src/app/shapefileExport.ts` `web/src/app/resourceImport.ts` `web/src/app/rhinoLayouts.ts` `web/src/app/fileHealth.ts` `web/src/app/revitFile.ts` `web/src/import` `web/src/convert`
Crates: the format packages (reading and writing), vwx (pictureFit, pictureRaster), raster (texture maths).

## Brief

The format readers and writers are Rust (see [formats](formats.md)); what's left is the editor's placement of what they
read: DXF's placeDrawing (~290 lines), the converter's hole-joining ring maths, PDF fills, mesh import's texture pixel
loops, Rhino layout pages, shapefile export features, and the file health scan. All run once per import or export, on
big files. Start with DXF placeDrawing and the converter's ring maths, then mesh import's pixel loops.

## Items

- [ ] 🟡 **DXF placement** — `web/src/app/dxfImport.ts` — dxf parseDxf (ops 7, 150, size-gated), vwx pictureFit — `web/packages/dxf/src/dxfWasm.check.ts` — placeDrawing (~290 lines), decodePictures, cutPicture still TS; on import
- [ ] 🟡 **Conversion placement** — `web/src/convert/place.ts` — vwx pictureFit, pictureRaster; pdf pageWorld; dxf read — `web/packages/vwx/src/pictureWasm.check.ts` — fillShapes, joinHoles, bridgeFrom, meets, sideOf, within (hole-joining ring maths) and the placeDxf and placeMesh loops; on import
- [ ] 🟡 **Mesh import** — `web/src/app/meshImport.ts` — raster textureMaths, geom meshPlace, the format readers — `web/packages/raster/src/textureMathsWasm.check.ts` — alphaMask, averageColor, colorized (canvas pixel loops), textureMaker, attrsMaker, importTree; on import
- [ ] 🟡 **PDF import** — `web/src/app/pdfImport.ts` — pdf read, vwx pictureRaster — `web/packages/vwx/src/pictureRasterWasm.check.ts` — fillShapes, innerPoint, inside, area2, colorMatcher still TS; on import
- [ ] 🟡 **Rhino layouts** — `web/src/app/rhinoLayouts.ts` — geom 0 sectionView, vwx meshFile — `web/packages/geom/src/sectionCutWasm.check.ts` — drawPage, planDetail, angledDetail, moved (~130 lines) and box helpers; on import
- [ ] 🟡 **Shapefile export** — `web/src/app/shapefileExport.ts` — shapefile write — `web/packages/shapefile/src/shapefileWriteWasm.check.ts` — featureOf, scaled, mapped, mergedPolygons still TS; on export
- [x] ✅ **Shapefile import** — `web/src/app/shapefileImport.ts` — shapefile read — `web/packages/shapefile/src/shapefileWasm.check.ts` — field glue left
- [ ] ⬜ **File health** — `web/src/app/fileHealth.ts` — — — — the health tests scan every object (contextOf, topBoxes and the tests); on the dialog; ~240 lines
- [ ] ⬜ **PDF page import helpers** — `web/src/import/pdfPage.ts` — — — — not read yet
- [ ] ➖ **Resource import** — `web/src/app/resourceImport.ts` — — — — a dependency walk on a small graph; dialogs
- [ ] ➖ **Converter self-check** — `web/src/convert/check.ts` — — — — a test script, not app code
- [ ] ➖ **Revit file view** — `web/src/app/revitFile.ts` — — — — display glue; reading is in rvt
- [ ] ➖ **Underlay frame** — `web/src/import/underlayFrame.ts` — — — — the clip corners, point scale, fade and picture fit are a few sums per frame; the page maths is pdf pageWorld (TypeScript, 11 lines), applied per point inside pageShapes in `web/src/import/pdfPage.ts` (the PDF page helpers line)
- [ ] ➖ **Shape look** — `web/src/import/shapeAttrs.ts` — — — — pen, plot weight and fill from the file's look: a few sums per imported 2D object
- [ ] ➖ **Model reader exports** — `web/src/import/mesh.ts` — — — — re-exports only; the readers are in their packages (parse3ds routed). The tree helpers it re-exports (unfoldTree, treeFaces, treeLines in `web/packages/format/src/tree.ts`) are TypeScript and run per import; they have no line on any page yet

## Weak points

## Notes

The three files of `web/src/import` the Notes once listed have lines above; `pdfPage.ts` is still not read (its item above).
