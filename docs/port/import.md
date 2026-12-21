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
- [x] ✅ **Rhino layouts** — `web/src/app/rhinoLayouts.ts` — geom 0 sectionView, vwx meshFile, geom 66 (triangle_box.rs, 6601 triangleBox: boxOf over the cut meshes) — `web/packages/geom/src/sectionCutWasm.check.ts`, `web/packages/geom/src/triangleBoxWasm.check.ts` (4,000 cases, 0 differences; 1,000,000 triangles in 10 lists: TS 5.5 ms, module 13.8 ms) — ➖ drawPage, planDetail, angledDetail and moved: they build the sheet's own objects and session calls (object glue, once per import); the box is the only numeric pass
- [ ] 🟡 **Shapefile export** — `web/src/app/shapefileExport.ts` — shapefile write, shapefile mergeRings (op 12) — `web/packages/shapefile/src/mergeRingsWasm.check.ts` — mergedPolygons' ring maths in Rust (314 made-up groups, 0 differences; 1,500 rings TS 88 ms, module 26 ms warm); featureOf reads vwx shapes and stays TS; scaled and mapped (per-point maps over JS objects) still TS; on export
- [x] ✅ **Shapefile import** — `web/src/app/shapefileImport.ts` — shapefile read — `web/packages/shapefile/src/shapefileWasm.check.ts` — field glue left
- [ ] ⬜ **File health** — `web/src/app/fileHealth.ts` — — — — judged 2026-12-21: the tests read the editor's ObjectInfo model (scene index, doc.object, vwx units), not file bytes, and vwx is off limits to this team; each test is a few comparisons per object (bounds, vertex count, opacity, hatch levels), so there is no Rust gain until vwx gives a flat object table (type, box, vertex count, opacity, levels, texture size); the dialog stays UI
- [ ] ➖ **PDF page import helpers** — `web/src/import/pdfPage.ts` — pdf pageWorld, pictureCompose, vwx pictureRaster and pictureFit — — — read 2026-12-21: its maths is already routed or Rust (placeTidy, decodePicture, drawPicture, composeCut, encodePng, pictureShow); what is left is per-path and per-text glue (line weights, opacity per cent, a text's baseline shift and colour slot) and the canvas picture decode and cut (OffscreenCanvas, no Rust path); the clip maths is the new Page clip line
- [ ] ⬜ **Page clip** — `web/packages/pdf/src/pageClip.ts` — — — — clipShape, isConvexRing, ringContains: each shape of a clipped page or underlay, polygon clipping in TypeScript only (199 lines in the pdf package); needs a Rust port and a check
- [ ] ➖ **Resource import** — `web/src/app/resourceImport.ts` — — — — a dependency walk on a small graph; dialogs
- [ ] ➖ **Converter self-check** — `web/src/convert/check.ts` — — — — a test script, not app code
- [ ] ➖ **Revit file view** — `web/src/app/revitFile.ts` — — — — display glue; reading is in rvt
- [ ] ➖ **Underlay frame** — `web/src/import/underlayFrame.ts` — — — — the clip corners, point scale, fade and picture fit are a few sums per frame; the page maths is pdf pageWorld (TypeScript, 11 lines), applied per point inside pageShapes in `web/src/import/pdfPage.ts` (the PDF page helpers line)
- [ ] ➖ **Shape look** — `web/src/import/shapeAttrs.ts` — — — — pen, plot weight and fill from the file's look: a few sums per imported 2D object
- [ ] ➖ **Model reader exports** — `web/src/import/mesh.ts` — — — — re-exports only; the readers are in their packages (parse3ds routed). The tree helpers it re-exports (unfoldTree, treeFaces, treeLines in `web/packages/format/src/tree.ts`) are TypeScript and run per import; they have no line on any page yet
- [ ] ⬜ **Mesh tree unfold** — `web/packages/format/src/tree.ts` — format tree.rs has tree_top only — — — unfoldTree, treeFaces, treeLines: every import that reads a mesh tree (instances unfolded to parts); found by the 2026-12-21 survey

## Weak points

## Notes

The three files of `web/src/import` the Notes once listed have lines above; `pdfPage.ts` is still not read (its item above).
