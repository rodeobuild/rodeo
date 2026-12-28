# Imports, exports and conversion placement

Claimed by: rhinoopen (worktree-agent-a23b1e7cc167094fd, branch worktree-agent-a23b1e7cc167094fd, 2026-12-22; the Rhino face lines only)
Paths: `web/src/app/meshImport.ts` `web/src/app/dxfImport.ts` `web/src/app/pdfImport.ts` `web/src/app/shapefileImport.ts` `web/src/app/shapefileExport.ts` `web/src/app/resourceImport.ts` `web/src/app/rhinoLayouts.ts` `web/src/app/fileHealth.ts` `web/src/app/revitFile.ts` `web/src/import` `web/src/convert`
Crates: the format packages (reading and writing), vwx (pictureFit, pictureRaster), raster (texture maths).

## Brief

Every line here that can run in Rust does (2026-12-22) but one, Mesh placement (🟡: its very large parts stay TypeScript, and
why is in [redraw](redraw.md), "Placing one very large part"); the ➖ lines say why the rest stays TypeScript. What is worth doing now
is speed and memory: the notes under the items say what was measured, tried and left, and [SPEED.md](SPEED.md) and
[OFFENDERS.md](OFFENDERS.md) say where the time goes. Measure before changing anything.

## Items

- [x] ✅ **Rhino faces held flat** — `web/packages/rhino/src/read.ts`, `web/packages/rhino/src/rhinoTrip.ts`, `web/packages/rhino/src/rhinoMeshFaces.ts`, `web/packages/rhino/rust/src/mesh.rs` — rhino op 80 mesh_faces (every mesh's corners, bad-face test, mirror and places in one call), op 74 faces_print (the import prints' pieces and reach, one call; meshPieces copied from vwx's Rust) — `web/packages/rhino/src/rhinoMeshWasm.check.ts`, `web/packages/rhino/src/rhinoFacesPrintWasm.check.ts` — no array a face on the read or the print path any more (rhinoPrints' facesOf and addGroup, meshFaces' number[][] and rhino3dm's per-vertex get are gone). Made-up meshes: 48 cases, module and TypeScript against the frozen loop, 0 differences; printed batches 15, 0 differences; samples' vertices from toThreejsBuffers equal each get (0 differing). The `.vwx` and `.glb` of the wheel and the `.vwx` of the scene are byte-identical (`flow-bench --hash`). Measured 2026-12-22 on a shared machine (medians, runs interleaved before and after): rhino wheel open 3,126 to 2,060 ms and peak 1,136 to 973 MB (3 runs each; an earlier quiet-machine pair gave 2,558 to about 2,100); rhino scene open 927 to 1,019 ms (flow, 3 runs: within noise; the pose-estimation file's open alone, 4 interleaved runs, 860 to 790 ms), peak 521 to 506 MB; three more public files (interleaved, 3 runs each): disk brake 494 to 395 ms, clip 772 to 493, topography 1,724 to 940 (its mapping check built per-vertex arrays for every textured mesh: 140 ms, gone).
- [x] ✅ **DXF placement** — `web/src/app/dxfImport.ts` — dxf parseDxf (ops 7, 150, size-gated), vwx pictureFit, dxf fillRings (op 180), dxf scaleNumbers (op 181) — `web/packages/dxf/src/fillRingsWasm.check.ts`, `web/packages/dxf/src/scaleFacesWasm.check.ts` — every import’s fills (fillShapes with joinHoles) in one dxf.wasm call (372 made-up groups, 0 differences; 180 circles TypeScript 19.7 ms, module 1.8 ms warm). Colour matching is pdf operation 254 `nearestColours` (shared with PDF import, 0 differences). The 3D surfaces' faces times the file's scale go to dxf.wasm in one call (scaleNumbers 181, `scaleFaces.ts`; 500 made-up surface lists, 0 differences; 200,000 coordinates TypeScript 3.78 ms, module 3.54 ms warm, flatten and rebuild included). What is left is glue, not maths (➖): decodePictures and cutPicture (browser image decode and canvas), placeDrawing’s item loop (object building through the session, the opacity and line-weight roundings, placeLights' light positions in dxfExtras.ts), line types (lineStyles, vwx's dashes), attributes and document calls (addObjects, classes, layers); on import
- [x] ✅ **Conversion placement** — `web/src/convert/place.ts` — vwx pictureFit, pictureRaster; pdf pageWorld; dxf read — `web/packages/pdf/src/fillShapesFirstWasm.check.ts` — placeCorners now routes through a room, op 1255 in place (`web/packages/pdf/src/placeCornersWasm.check.ts`, 224 cases, 54,208 corners, 0 differences; 1,000,000 corners TypeScript 3.2 ms, module 1.8 ms, measured 2026-12-21); fillShapes, joinHoles, bridgeFrom, meets, sideOf, within now run in pdf.wasm as operation 261 (`fillShapesFirst`, rust/src/fill.rs): place.ts's older fill nests each ring from its first corner where pdf and dxf use innerPoint, so it is a port of its own (operation 260 is pdf's and stays), not a reroute; 372 made-up groups, 44 handed back, 0 differences; 200 nested circles TypeScript 2.90 ms, module 0.94 ms; 180 scattered circles 15.00 ms, module 1.84 ms (warm). Two pieces of maths are routed in pdf.wasm now: placeDxf's colour (nearestColor, the same palette search as PDF import's: operation 254) and placeMesh's flat corner transform (flatModel, operation 255 placeCorners: `web/packages/pdf/src/paletteWasm.check.ts`, `web/packages/pdf/src/placeCornersWasm.check.ts`; 224 part cases, 54,208 corners, 0 differences). Still TypeScript: the placeDxf and placeMesh loops (object building through the session: addObjects, addMeshes, addMeshModel, classes, the tree model's instances) are glue (➖). placeDxf's surfaces scale through dxf.wasm now (scaleNumbers 181, one call per class, `web/packages/dxf/src/scaleFacesWasm.check.ts`). The mesh tree's per-coordinate `v * mm` in node() is one multiply each, left in TypeScript between the tree's containers and the session (➖); the convert placement checks (importPlace, modelPlan, seededImports) pass
- [x] ✅ **Mesh import** — `web/src/app/meshImport.ts` — raster textureMaths, geom meshPlace, the format readers — `web/packages/raster/src/textureMathsWasm.check.ts` — the pixel maths is already in raster.wasm (ops 2002 alpha mask, 2003 colorize, 2004 average, textureMaths.ts; 0 differences; the raster lane's package, so not moved to psd). alphaMask, averageColor and colorized are canvas draw, read and encode glue around those calls (➖); textureMaker and attrsMaker are object glue (➖: they make textures and attributes through the session); importTree is the import driver (➖: file read, session, cards); on import
- [x] ✅ **PDF import** — `web/src/app/pdfImport.ts` — pdf read, vwx pictureRaster, pdf fillShapes (op 260) — `web/packages/pdf/src/fillShapesWasm.check.ts`, `web/packages/pdf/src/paletteWasm.check.ts` — fillShapes, innerPoint, inside, area2 in Rust (372 made-up groups, 0 differences; 180 circles TypeScript 21.6 ms, module 1.9 ms warm); colorMatcher's palette search is pdf operation 254 `nearestColours` (rust/src/palette.rs; 9,740 colours compared, 0 differences; 256-entry palette against 100,000 colours TypeScript 43.7 ms, module 31.2 ms warm), and since 2026-12-21 the palette is held in the module per palette object (ops 256, 257, 259 and the fast lane of 259, `web/packages/pdf/src/paletteHeldWasm.check.ts`: 10,260 colours compared, 0 differences, renewal and no-module paths included; measured 2026-12-21, warm, best of three, 100-entry palette: one colour TypeScript 0.31 µs, the old routed call 2.99 µs, the held call on a reused palette 0.27 µs; the first colour of a palette is searched in TypeScript, so a one-colour matcher costs what TypeScript costs; a new matcher asked twice holds its palette again each time, 4.5 µs against 0.70 TypeScript for the two colours, the copy in, paid once per matcher); the editor keeps the palette read and the per-colour memo; on import 2026-12-28, page texts: the module's page(n) (operation 162) hands a page to read.ts (the TypeScript reader, which takes its reading order and /ActualText) when a text in it has a right-to-left letter or a marked content has an /ActualText (`painter_draw_text.rs` READ_IN_TS, `document.rs` page_op); the module reads every other page's text itself, and `web/packages/pdf/src/pdfRtlOrder.check.ts` checks the module and read.ts give the same texts. Not ported: the reading order itself (`readingOrder`, `numberGroups`) and /ActualText, which stay in TypeScript.
- [x] ✅ **Rhino layouts** — `web/src/app/rhinoLayouts.ts` — geom 0 sectionView, vwx meshFile, geom 66 (triangle_box.rs, 6601 triangleBox: boxOf over the cut meshes) — `web/packages/geom/src/sectionCutWasm.check.ts`, `web/packages/geom/src/triangleBoxWasm.check.ts` (4,000 cases, 0 differences; 1,000,000 triangles in 10 lists: TS 5.5 ms, module 13.8 ms) — ➖ drawPage, planDetail, angledDetail and moved: they build the sheet's own objects and session calls (object glue, once per import); the box is the only numeric pass
- [x] ✅ **Shapefile export** — `web/src/app/shapefileExport.ts` — shapefile write, shapefile mergeRings (op 12) — `web/packages/shapefile/src/mergeRingsWasm.check.ts` — measured 2026-12-21 (weak points resolved): scaleXy routes through a room, op 1013 in place (`web/packages/shapefile/src/scaleWasm.check.ts`, 400 lists, 0 differences; 1,000,000 coordinates TypeScript 1.20 ms, module 0.61 ms); distinctPoints routes through a room, op 1015 (`featureWasm.check.ts`, 300 polylines, 0 differences; 1,000,000-point polyline TypeScript 3.6 ms, module 1.5 ms); convertAllWasm.check.ts passes; mergedPolygons' ring maths in Rust (314 made-up groups, 0 differences; 1,500 rings TS 88 ms, module 26 ms warm); featureOf's numbers are shapefile ops 14 `arcSamples` (each arc's steps, arcPoint's maths in feature.rs) and 15 `distinctPoints` (a polyline's repeats dropped): `web/packages/shapefile/src/featureWasm.check.ts`, 289 arcs and 44,364 points against the old featureOf loop, 300 polylines and 5,728 points against its filter, 0 differences (100,000 arc steps TypeScript 3.2 ms, module 3.1 ms; 1,000,000-point polyline TypeScript 3.7 ms, module 4.3 ms, warm). Still TS, all glue (➖): featureOf's reading of vwx shapes through vwx's TS API (the kind switch, the rectangle and polygon records, the feature's fields), its per-arc step count (`Math.max(8, Math.ceil(...))` before arcSamples, one line per arc), eastNorth (site's geoShapes: left to the georeferencing line in commands.md, which says so); scaled and mapped are one batch per export now (convertAll in `web/packages/shapefile/src/convertAll.ts`: every feature's points through scaleXy, or site's eastNorthMany for a geo export; `web/src/app/convertAllWasm.check.ts`, 300 batches, 886 geometries, 0 differences); on export
- [x] ✅ **Shapefile import** — `web/src/app/shapefileImport.ts` — shapefile read — `web/packages/shapefile/src/shapefileWasm.check.ts` — field glue left
- [ ] 🟡 **Mesh placement** — `web/packages/vwx/src/edit.ts` (addMeshModel's parts, meshBlock, plainCalls, nodePlainParts, quickPart, plainModelParts), `web/packages/vwx/src/model.ts` (splicedRecs, rebuild) — vwx 925 (plainMeshRecordsCall, edit_stand.rs; the nodes' parts in calls of 2^18 corner numbers, by elevation; parts above 2^19 numbers stay in TypeScript; since 2026-12-22 parts with a texture too, their UV map and texture settings made with them) — `web/packages/vwx/src/importPlace.check.ts`, `web/src/convert/importPlace.check.ts` — 918 and 332 checks, 0 differences; the op's own check (`meshPlaceWasm.check.ts`) and modelPlan, seededImports and write checks pass. Measured 2026-12-22 (sweet home flat, rhino wheel, ifc4 house: open, median of three alternating runs, machine loaded): sweet home 7.4 s to 6.8 s and peak 2.07 GB to 1.90 GB; rhino wheel 3.8 to 3.4 s; ifc4 house 2.0 to 1.8 s. Still TypeScript (➖ glue or ⬜ lines under Weak points): splicedRecs' per-record Rec and byData WeakMap, GC from per-record views, the textured parts' meshPieces path, growBoxParts (see Weak points)
- [ ] ➖ **File health** — `web/src/app/fileHealth.ts` — — — — judged 2026-12-21: the tests read the editor's ObjectInfo model (scene index, doc.object, vwx units), not file bytes, and vwx is off limits to this team; each test is a few comparisons per object (bounds, vertex count, opacity, hatch levels), so there is no Rust gain until vwx gives a flat object table (type, box, vertex count, opacity, levels, texture size); the dialog stays UI
- [ ] ➖ **PDF page import helpers** — `web/src/import/pdfPage.ts` — pdf pageWorld, pictureCompose, vwx pictureRaster and pictureFit — — — read 2026-12-21: its maths is already routed or Rust (placeTidy, decodePicture, drawPicture, composeCut, encodePng, pictureShow); what is left is per-path and per-text glue (line weights, opacity per cent, a text's baseline shift and colour slot) and the canvas picture decode and cut (OffscreenCanvas, no Rust path); the clip maths is the new Page clip line
- [x] ✅ **Page clip** — `web/packages/pdf/src/pageClip.ts` — pdf clip (ops 88 to 90, `rust/src/clip.rs`) — `web/packages/pdf/src/pageClipWasm.check.ts` — clipShape, isConvexRing, ringContains route through pdf.wasm with their `...Ts` bodies as the fallback; 1,200 made-up rings of 0 to 9 corners and shapes of every kind, 7,152 compared, 0 differences (error texts compared with polygon-clipping's segment numbers blanked: they count across calls); 20,000 cuts TypeScript 823 ms, module 370 ms warm. Closed shapes of fewer than three points run in Rust now: polyclip gives polygon-clipping's own RangeError where its rings enclose each other (2026-12-21, `format/rust/src/polyclip.rs`); the check runs 7,200 cases, 7,165 compared, 35 still handed to the TypeScript (empty rings and other field types), 0 differences. The colour check (`pdfColourWasm.check.ts`) now compares the clip through its TypeScript bodies, 0 failures
- [ ] ➖ **Resource import** — `web/src/app/resourceImport.ts` — — — — a dependency walk on a small graph; dialogs
- [ ] ➖ **Converter self-check** — `web/src/convert/check.ts` — — — — a test script, not app code
- [x] ✅ **Revit grids and levels** — `web/src/app/revitImport.ts` (revitCensus, revitGrids, revitLevels), `web/packages/rvt/src/rvtRecordGrids.ts`, `web/packages/rvt/src/rvtClassIds.ts` — rvt 5 (gridLinesOfFile, the whole file: partitions inflated and searched in the module, op 5), rvt 2 and 3 for the TypeScript's pieces; rvt-rs savedClassIds for the census — `web/src/import/rvtRecordGrids.check.ts`, `web/src/import/rvtRecordLevels.check.ts`, `web/src/app/revitGrids.check.ts` — the census read decoded every record and serialized 48 MB of JSON on a 34 MB Revit project (2.9 s); now only the Grid and Level records (0.6 s, the same ids on all 58 readable public samples). The grids step: 3.6 s → 0.73 s, peak 1.9 → 1.1 GB on magnetar 2024 Core Interior; the whole drawing is byte-identical on every public sample (`flow-bench --one` vwx hashes, before and after). The import worker reads the census once for its levels too: the grids worker's census (Grid and Level) is passed on with the grids (2026-12-22, about 0.45 s less on the worker's critical path on magnetar 2024). Weak points: rvt-rs's own open ("Reading the Revit model", 3.0 s on wasm) is untouched (see docs/formats/rvt.md Next)
- [x] ✅ **Revit rooms and railings** — `web/scripts/rvt-wasm.patch` (partition_room_parameters.rs, native_rails.rs, native_saved_scene.rs) — rvt-rs — `web/src/import/rvtBuilding.check.ts` — 59 public files give the same drawing, byte for byte (2026-12-22) — the room search looks 16 bytes at a time for offsets that can hold an id (392 → 159 ms of a 34 MB file), and the railings inflate only the groups their records are in (384 ms → under 20 on a 57 MB one): 7.1 → 6.7 s in all, 5.5 → 5.3. Left: pattern searches 1.1 s over some twenty scans, inflating 0.5 to 0.9 s, checksums of the data objects' headers 0.13 s. 2026-12-22 (the Revit team, `rvt` only): the levels read the whole file in one call (rvt.wasm op 6, `levelsOfFile`: no partition copied out and back, one inflated partition held at a time, the frame and layout-C names scanned once instead of twice); rst 2026 levels 1.15 → 0.44 s, and the grid and frame tests read a byte first (exact, same answers). The converter's open of the rst 2016 to 2027 samples is 15 to 25% faster (rst 2026 4.05 → 3.2 s, rst 2024 4.06 → 3.2 s, magnetar 2024 5.4 → 5.1 s), with the same drawing bytes on 21 public files, and the module's answers equal the TypeScript's on 42. Left: the big projects (dosymep 2018 to 2025, 11 to 14 s and 4 to 5 GB) are not a partition scan: rvt-rs's own read and the garbage collector (2.7 s of 13.8 s on dosymep 2025); see [formats/rvt.md](../formats/rvt.md) Next 12
- [ ] ⬜ **Revit walls and grids from the model** — `web/packages/rvt/src/rvtWalls.ts`, `web/packages/rvt/src/rvtModelGrids.ts` — — — `web/packages/rvt/src/rvtWalls.check.ts`, `web/src/import/rvtBuilding.check.ts` — TypeScript only, written with the reader of 2026-12-27: walls given as bodies read back as plain walls (112 ms for the 169 bodies of the heaviest public file) and a half-read set of grids filled, both before rvt op 70
- [ ] ➖ **Revit file view** — `web/src/app/revitFile.ts` — — — — display glue; reading is in rvt
- [ ] ➖ **Underlay frame** — `web/src/import/underlayFrame.ts` — — — — the clip corners, point scale, fade and picture fit are a few sums per frame; the page maths is pdf pageWorld (TypeScript, 11 lines), applied per point inside pageShapes in `web/src/import/pdfPage.ts` (the PDF page helpers line)
- [ ] ➖ **Shape look** — `web/src/import/shapeAttrs.ts` — — — — pen, plot weight and fill from the file's look: a few sums per imported 2D object
- [ ] ➖ **Model reader exports** — `web/src/import/mesh.ts` — — — — re-exports only; the readers are in their packages (parse3ds routed). The tree helpers it re-exports (unfoldTree, treeFaces, treeLines in `web/packages/format/src/tree.ts`) are TypeScript and run per import; they have no line on any page yet
- [x] ✅ **Mesh tree unfold** — `web/packages/format/src/tree.ts` — format tree.rs unfold_tree, tree_faces, tree_lines (probe ops 58 to 60) and sh3d's op 3 (`web/packages/sh3d/src/read.ts`: unfoldRouted, used by yUpModelTs and yUpModelInModule, the production route) — `web/packages/format/src/treeWasm.check.ts` (802 trees, 6,638 parts: unfoldTree 0 differences, treeFaces and treeLines 0; 2,000 instances of 200 parts: TypeScript 561 ms, module 412 ms warm) and `web/packages/sh3d/src/unfoldWasm.check.ts` (500 trees, 4,475 parts: sh3d.wasm and the routed unfold 0 differences); both give faces of any length and short placements. treeFaces and treeLines are in sh3d ops 4 and 5 (`web/packages/sh3d/src/tree.ts`, `rust/src/lib.rs`), kept for parity; the editor's `meshImport.ts` importTree and `convert/place.ts` treeModel count through `treeFacesRouted` and `treeLinesRouted` (`@rodeo.build/sh3d/tree`), which since 2026-12-21 are the TypeScript's (see Resolved weak points); check `web/packages/sh3d/src/treeCountWasm.check.ts` (500 trees, 4,918 faces and 4,645 lines, points and shapes: 0 differences; routed counts 0 differences). unfoldTree's other callers are checks (gltf, collada, step, rhino, format) or the editor's re-export. Known gap: an instance without a matrix throws in TypeScript, and the module gives NaN
- [x] ✅ **Converter starts the modules** — `web/src/convert/modules.ts`, `web/src/convert/read.ts`, `web/src/convert/write.ts` — vwx, csg and every reader's and writer's module — `web/src/convert/write.check.ts`, `web/scripts/flow-bench.ts --hash` — until 2026-12-22 the converter page, the chat viewer, the CLI and MCP never started vwx, csg, pdf, dxf, gltf, las or skp, so all of their Rust sat unused there and each file ran the TypeScript. readAny and writeAs start them now, and codecs and geom with them since 2026-12-22 (a PDF of pictures 677 → 561 ms), rvt and gltf for a Revit file (in a browser a save waits at most about 0.4 s plus the file's size for vwx.wasm, then goes on in TypeScript), and the CLI carries the modules beside its bundle. 25 public files, 89 stages with the modules and without: the same bytes but for random ids. Vectorworks saves 2x, PDF 2 to 2.5x and house-sized DXF 2.2x as fast; runs in [SPEED.md](SPEED.md)
- [x] ✅ **Converter's and DGN import's readers** — `web/src/convert/read.ts`, `web/src/app/dxfImport.ts` — dxf 7 and 150, dgn 0, svg 0, emf 0 and 1 — `web/src/convert/routedReaders.check.ts` — the converter called the TypeScript bodies (`@rodeo.build/dxf/read` and the like) and so did the editor's DGN import, though each package's entry has run in its module for weeks; they call the entries now. 677 public files, 0 differences: DXF 822 → 378 ms, SVG 75 → 36, EMF 230 → 68, WMF 17 → 5; DGN 1,212 → 1,361, then 1,045 → 430 (see Resolved weak points)
- [x] ✅ **3D of imported models** — `web/packages/vwx/src/model3d.ts` (model3dRouted), `web/packages/vwx/src/model.ts` (model3dTree) — vwx 941 and 1182 — `web/packages/vwx/src/vwxModel3dRoute.check.ts`, `web/packages/vwx/src/vwxModelTreeWasm.check.ts` — the gate counted a mesh as one record however many faces it has, so an imported model's 3D (the editor's first view, and glTF, FBX, OBJ and the like) was built in TypeScript. It counts the faces now, and the export tree opens the module's copy where the first build would. Public files: a wheel 258 → 115 ms and its tree 546 → 116; a house 234 → 102 and 494 → 132; same peak memory
- [x] ✅ **DGN V8 through cadkit** — `web/packages/dgn/src/dgnV8.ts` — dxf 7 (cadkit's DXF is read in dxf.wasm; it went to the TypeScript body) — `web/packages/dgn/src/dgnV8.check.ts`, `web/packages/dgn/src/dgnV8Wasm.check.ts` — cadkit's entities were all listed as objects to look for a named cell and for blank texts: it is asked only for groups and texts now. 31 public files, the same drawing: 5,128 → 3,064 ms (2026-12-22)
- [x] ✅ **Placing a big mesh's records (plain parts, one JavaScript object per record)** — `web/packages/vwx/src/meshPlace.ts` (plainMeshRecords, numberAt, hypot3), `web/packages/vwx/src/edit.ts` (instantiateQuickly, meshBlock, build, insert) — the TypeScript body, which a part over 262,144 numbers keeps (the op would hold its records in the module) — `web/packages/vwx/src/importPlace.check.ts` (918 cases, 0 failed) — the face records of a part are cut from 1 MB chunks (a view each, not a buffer each), the convexity test finds each edge's length once with a replica of Math.hypot that makes no array (equal on 5 million random and 9,261 special triples), the vertex table grows from a small start, a corner is read by index (no boxed numbers), and the loops over the record arrays are indexed. The Navisworks flow (rst_advanced_sample_project.nwc, 2.44 million records), median of 5 with the flow-bench: open 3.4 s and peak 2.5 GB (was 4.1 s and 3.3 GB on the same machine under the same load); the file's bytes are the same (flow hash 106062941 4eb5cf50de22). What is left, weak points: the record views and Rec objects (one of each per record, about 0.5 GB of JavaScript heap, and 1.2 s of garbage collection on this file), Map entries for the record index (splicedRecs), and the array growth of the record lists; a Rec that holds its bytes' offset in a shared chunk would take most of it out.
- [ ] ➖ **The records' index** — `web/packages/vwx/src/model.ts` (rebuild, splicedRecs) — — — — gone. Each record's Rec was kept in a map by its bytes (a WeakMap, then a Map: 2.8 s, then 0.3 s and about 100 MB for the 2.4 million records of a public Navisworks model, and filled again at the first edit after opening). A record that moves is always among those the edit takes out, so a map of only those, made for the edit, finds it; told nothing, rebuild walks only the window between where the two lists start and end alike. Checked by `web/packages/vwx/src/rebuildWalk.check.ts` (random edits of public drawings against a tree made afresh). The owner's halves on a Rec are signed now: past 2^31 each was a boxed number on every record. The model opens in 2.9 s from 3.4 on the same loaded machine, with the placing changes before it
- [ ] ➖ **A reader's memory** — `web/packages/format/src/wasm.ts` (letGoOfIdleMemory), `web/src/convert/modules.ts`, `web/src/app/meshImport.ts`, `web/src/app/dxfImport.ts` — format — `web/packages/format/src/wasm.check.ts` — a module past 64 MB is started again once idle, and an import that reads then places is never idle: a reader kept up to 1 GB all through the placing. The flows say when the reader is done now. Peaks: a public Navisworks model 3,948 → 3,323 MB, USDZ 1,131 → 875, RVM 1,009 → 868, a STEP part 914 → 577 (2026-12-22)
- [ ] ➖ **Joining an edit's spans** — `web/packages/vwx/src/splice.ts` (joinSpans) — vwx 1221, kept for its check — — — five sums on every edit. It was routed, and model.ts hands it a span that carries both record lists, so each edit sent the drawing's whole list into the module: 1.35 s of a 34 MB Revit file's rooms (1,508 → 237 ms without). TypeScript since 2026-12-22

## Weak points

- **How long an open holds the page** (`web/scripts/open-freeze-bench.ts`), measured 2026-12-22 on the largest public sample
  of each format, first open, total | longest stretch | held in all (ms): Sweet Home 3D 6,485 | 4,109 | 6,326; Revit 7,267 |
  404 | 568; IFC 1,408 | 535 | 1,049; 3MF 1,159 | 604 | 892; Rhino 959 | 223 | 686; DXF 749 | 447 | 615; SketchUp 731 | 166 |
  381; DWG 690 | 444 | 571; DGN 605 | 398 | 449; Blender 571 | 205 | 360; CityGML 376 | 105 | 177; FBX, glTF, Collada and
  Archicad next to nothing. The Sweet Home 3D home's placing (3.9 s of it) is fixed below; its reading is next.
- **Parts with a texture** (`web/packages/vwx/src/meshPlace.ts`, plainMeshRecords' `map`; `web/packages/vwx/src/edit.ts`,
  meshBlock), 2026-12-22: a part showing a texture was still placed the old way: an array for each face and each corner, and a
  text key of eight numbers for each corner to number the vertices by. It goes the way plain parts do now, its corners, (u, v)
  and face normals hashed as numbers, and texture places cross from the readers flat (MeshNode.uvs takes FlatUvs). The same
  records to the byte: `web/packages/vwx/src/importPlace.check.ts` (1,967 checks, 120 of them models of parts with textures,
  with missing, short and not-a-number places, repeated corners and -0). The home: 6.5 → 3.9 s, longest stretch 4.1 → 1.6 s.
  Tried and not kept: making the textures' previews with canvas.toBlob (Chromium encodes in the page's idle time: total
  +0.7 s for a tenth less held).
- **Reading off the page** (`web/src/app/meshRead.ts`, `web/src/app/meshRead.worker.ts`, `web/src/app/meshReaders.ts`),
  2026-12-22: a model file of 1 MB or more is read in a worker, by the readers the page uses (one table, 40 formats) with
  the page's compiled modules; the model's buffers are transferred (the 34 MB home crosses in 9 ms, the IFC house in 4).
  The worker is kept 30 s for the next file: ended at once, the IFC house's second open took 0.3 s longer. Held in all on a
  first open, before and after: IFC 1,049 → 556 ms, SketchUp 381 → 193, Blender 360 → 77, 3MF 892 → 232, Sweet Home 3D
  3,769 → 2,142, CityGML 177 → 0; totals level or lower. `web/scripts/mesh-read-check.ts` reads each file both ways in
  Chromium and compares the models to the bit, whole and cut in half: 94 public files of 33 kinds, 0 differences, the same
  errors. STEP, IGES, BREP, ACIS and FreeCAD have their own worker (`web/src/app/occtRead.ts`; see [formats](formats.md)).
  Still read on the page: Rhino (its progress and rhino3dm), LAS, DXF, DWG and DGN. What holds the page now is placing.
- **A model's pictures off the page** (`web/src/app/textureAside.ts`, `web/src/app/texture.worker.ts`,
  `web/src/app/textureSpecs.ts`), 2026-12-22: opening, recolouring, masking and previewing a model's pictures held the page 0.5 s
  on the home's 128; up to four workers share them (six pictures or 2 MB on). The home's held time 2,142 → 1,473 ms, its
  total 3,862 → 3,463. mesh-read-check compares both ways: the same pictures, masks and colours, previews 0 of 255 apart.
- **Parts with a texture in the same op** (vwx 925), 2026-12-22: 400 made-up parts, half with a texture, the same to the
  byte. The home's longest hold 1,473 → 1,210 ms, its total 3,463 → 3,210. What holds it now: the records and their
  rebuild ~0.6 s, the first object index ~0.28 s (0.17 of it the meshes' plan lines), the symbols' parts ~0.1 s.
- **LAS and LAZ off the page** (`web/src/app/meshReaders.ts`, the `las` entry; `meshImport.ts` loses its own case), 2026-12-22:
  laz-perf is located in a worker the same way the page locates it (lazLoader.ts), so a LAS or LAZ file of 1 MB or more is read
  in meshRead's worker like the other readers. Its model is the same to the bit: `web/scripts/mesh-read-check.ts` (`laz` read as
  `las`), 22 public files of 28 LAS and 29 LAZ (every fourth by size), whole and halved, 0 differences, the same errors.
  `open-freeze-bench` on the 3.2 MB LAZ: first open held 475 and 507 ms
  before (two runs), 58 and 110 after; longest stretch 363 and 370 → 58 and 60; total 657 and 666 → 674 and 680 (+2 to 3%,
  inside the run-to-run spread of 20 to 40 ms; the worker starts and compiles laz-perf on each first read). The 6 MB uncompressed
  LAS was already held for 56 ms and stays on the page's reader for its size (a LAS is not compressed: nothing to decode).
- **Rhino off the page** (`web/src/app/rhinoRead.ts`, `rhinoRead.worker.ts`, `meshImport.ts`'s readModel; `formatWarm.ts`
  starts the worker when a .3dm is chosen or dropped, so its code is loaded by the read), 2026-12-22: a Rhino file of 1 MB or
  more is read in a worker: rhino3dm and rhino.wasm read it through read3dm's steps, the breps with no render mesh are meshed
  by OpenCascade there, the model comes back with its numbers transferred (buffersOf: 2 to 4 ms to walk it, a structuredClone
  of the rest 7 to 10 ms), and each step is posted to the card, where rhinoWatch shows it as before. The worker is kept 30 s
  for the next file and then ends (its rhino3dm and OpenCascade memory with it); a worker that does not start leaves the read
  to the page. `web/scripts/mesh-read-check.ts` reads 22 public .3dm files (every ninth by size, 0.1 to 11 MB) both ways, whole
  and halved, and the models are the same to the bit: 0 differences. Two of them (v1_Smooth, v1_DeformCubes) give objects new
  ids on each page read (rhino3dm makes an id for a Rhino 1 object that has none), so those ids are told apart only as ids.
  `open-freeze-bench`, interleaved before and after (first open: total | longest stretch | held, ms):
  wheel (11.0 MB): before 1,320 | 389 | 1,019 and 1,331 | 405 | 965; after, the worker warmed by the pick: 1,262 | 397 | 497 and
  1,278 | 405 | 556; cold (no pick): 1,323 | 381 | 534 and 1,312 | 371 | 472. Second open held: 947, 929 before; 488, 464 after.
  pose estimation (16.8 MB): before 929 | 229 | 714 and 938 | 230 | 717; warm 910 | 227 | 279 and 968 | 221 | 341; cold 954 |
  225 | 325 and 946 | 217 | 344. Second open held: 494, 469 before; 194 after. Totals level (within 2%), longest stretches
  level (the placing after the read is the page's: the wheel's 380 to 400 ms is placing).
  Tried and not kept: without the warm and without keeping the worker, the pose's first open 1,002 and 1,010 total (+7%
  against 933), its second 783 (+19% against 656); with the worker kept, the second 695 (+6%); the warm is what brings the first
  open level. Production build (`vite build`, the drops of `prod-open-bench`, warm as the drop does it): the wheel 1,158 total,
  484 held; the pose 897, 290; a 3.2 MB LAZ 582, 0 held, longest 42. Worker alone (instrumented, pose): 462 ms the first read
  (the start included), 321 ms the kept worker's; the page's parse was 345 (254 warm). Still on the page: rhino3dm's own
  WebAssembly (not one of the prepared modules), compiled again by each read, page or worker.
- **DXF, DWG and DGN in a worker: not kept** (2026-12-22, a temporary in-page timer, the parse timed in the page
  against the structuredClone of its result, warm, medians; the open's first total and held time from the freeze bench above).
  The page's reading of these is a small share of the open; the rest is placing, which stays on the page. DXF example_2000
  (1.4 MB, 57,116 objects): parse 8 ms warm (29 first), clone 11, open 384 total, 121 held. DWG libredwg-2018-Dynblocks (2.2
  MB, 169,792 objects): parse 56 (98 first), clone 45. DWG libredwg-2004-material (1.5 MB): parse 2, clone 0, open 223 total, 93
  held. DGN 1264t (5.3 MB, 278,146 objects): parse 11 (26 first), clone 69, open 624 total, 390 held. A worker hands back what
  it parsed as a structuredClone that costs as much as the parse saves (DGN: more), and the clone's page-side half is about
  the same; a cheaper hand-over could save at most the parse, about 10 to 50 ms of 220 to 620 ms, so none is shipped. The
  reading of these formats is not what holds the page: placing is (the object building through the session; see the Mesh
  placement and DXF placement lines above). Rhino's parse is 300 ms of its page (below), so it is the one worth a worker.
- **Workers built in pieces** (`web/vite.config.ts`, `worker.format`), 2026-12-22: Vite builds a worker as one file unless
  told otherwise, so the converter's worker was 8.1 MB and fetched whole to read one file. As ES modules it starts with 2.1 MB
  and fetches the reader it needs: a DWG converted to PDF fetches 2.6 MB of script in all (was 8.2), a SketchUp file 3.7
  (was 9.0), each about 0.25 s sooner on localhost, more over a network.
- **Mesh placement: op 925's memory** (`web/packages/format/src/wasm.ts`, `rust/src/wasm.rs`): the module's memory grows (its doubling policy and the take-the-rest step) past live data. On the rst .nwc sample the op calls took external memory from 1.4 GB to 5.2 GB, peak 4.4 to 5.9 GB; parts above 2^18 corner numbers went back to TypeScript for that, and peaks are now at the TypeScript's level. The bridge is format's: a bridge change would let big parts use the op.

- **Where a JT's open memory goes** (place team, 2026-12-22; `san2.jt`, 0.57 MB, the survey's worst). The reader gives 850 parts,
  1,543,195 triangles and 4.63 million corners: 276 ms, 285 MB resident alone. After the placing, with a garbage collection, the
  drawing holds 305 MB of JavaScript heap (one `Rec` of about 104 bytes and one record view of about 80 bytes for each
  triangle: 116 MB and 115 MB of it, the rest chunk arrays) and 281 MB of record bytes (about 218 bytes a triangle, one record
  a face: the drawing's own count, so the floor of this model), and 114 MB outside both (WebAssembly). Before the collection the
  open held about 220 MB more of each as garbage: the reader's corners (112 MB), and arrays of 1.5 million pointers copied
  three or four times (`rebuild`'s walk and `toArray`, `Chunked.slice` in `record` for the undo step, `meshBlock`'s block and
  `build`'s recs): about 200 MB allocated in those lists, 136 MB of it `push` growth. Changed (output the same to the byte:
  hash 54132585 7533fe7bed73 before and after): `flatModel` (place.ts) lets go of the reader's corners as each part is placed
  when the caller will not read them again (read.ts, not for 3dm, whose write-back reads the model), `instantiateQuickly`
  (edit.ts) answers a template's own records without a second list, and `growBoxFacesTs` keeps the box in six locals. Open peak
  1,268 to 1,234 MB, vwx write peak 1,686 to 1,646 MB (median of five, alternating, fresh processes); open 1,009 to 1,002 ms,
  within noise, so no time is claimed. The checks pass: importPlace (2,167), growBoxParts, rebuild, rebuildWalk (1,423),
  meshPlaceWasm, smallLogicWasm, vwxEditWasm (edit helpers: 22.5 million compared, 0 differ), addMeshIds (100 checks, 60 drawings),
  and the convert importPlace (332). Hashes match on 50
  public files of 14 mesh formats (JT, VOX, RVM, STL, OBJ, PLY, GLB, GLTF, 3MF, OFF, 3DS, SH3D, IFC, SKP): three of them textured
  (`SweetHome3DExample5`, `3`, `6`, by the readers' texture counts; the glb files' texture use is not checked). Not changed,
  with the numbers that would move them: the record's `Rec` and view per triangle (about 190 of the 586 MB live; a `Rec`
  that held its bytes' offset in a shared buffer would take most of it, the records' representation in records.ts and
  model.ts, not a placing change); the list copies in `rebuild` and `Chunked.slice` (about 100 MB of churn; a walk that
  writes into one array sized up front). VOX `menger.vox` (0.64 MB, 495 MB peak, 385 ms open) places its big parts in
  TypeScript: `plainMeshRecords` 47 ms and `numberAt` 47 ms of the open's profile, `take` 15 ms, `splicedRecs` 15 ms; no change
  (495 to 491 MB). RVM `HE-STRU.RVM` (24.7 MB, a tree of symbols and instances, 810 MB peak, 770 ms open, 349 MB resident after
  its reader alone): not analysed past the reader.

- **Plan lines in the first draw, and the import's three rebuilds** (placing team, 2026-12-22, measured with the same
  bench and a CPU profile of the first open, Chromium): on Sweet Home 3D the first index's plan lines are not on the
  open's path any more, but the renderer's cull index (scene.ts cullIndex through rawBox, `planLinesBox`) reads every
  mesh's lines when the plan is first drawn: 170 to 190 ms in the module (op 1118, one call a mesh). Lever: one module
  call for a layer's meshes' lines, or a cull box that needs no lines (a superset is enough for the cull). Also: an
  IFC import makes three changes that each rebuild the drawing (addMeshes, groupEach's groupAround, the property
  attach): build 30 ms and rebuild 25 to 36 ms each on the IFC house. One plan for the meshes and their groups would
  remove two. After the import, quickstart's `hasObjects` (features/quickstart/index.ts) builds the object index whole
  (110 ms on Sweet Home 3D, outside importRead). Not changed yet.
- **What each module call sends** (2026-12-22, every flow of flow-bench, plain and `--wide`, with each op's encoding timed against its work): two ops sent far more than they worked on, both fixed the same day (`growBoxParts`, vwx 1430, joined every corner of an import for a bounding box: TypeScript again; `printGroups`, rhino 73: op 74 takes a file in one call). Everything else is under 65 ms a file. Handed back after working: only tekla's reader (92 ms, one file).


- **Rhino per-face calls** (`web/packages/rhino/src/read.ts`, meshFaces): rhino3dm gives each face only through `faces.get(f)`, which builds a JavaScript array per face inside the engine (0.4 µs a face: 122 ms for the wheel's 304,866 faces, 19 ms for the disk brake). rhino3dm's `toThreejsBuffers` would bulk it, but triangulates quads, so the quads can't come back from it. Needs a bulk face accessor in rhino3dm, or a read of openNURBS' mesh chunk (which rhino.wasm could do: the chunk's faces are plain integers).
- **Mapped and projected textures** still make one array a face (ops 70 and 71 in rhino.wasm, `fillMappedUvs` and `fillProjectedUvs`): a textured object whose mapping is not the mesh's own places. The flat faces are built first and the places written per face into slots, then flattened; moving the mapping maths into the mesh call would remove the arrays.
- **Rust copy of meshPieces**: `web/packages/rhino/rust/src/mesh.rs` copies vwx's `edit_sweep.rs` mesh_pieces (a crate of one package cannot depend on another's). The two should move to a shared crate; until then they are checked against the same TypeScript.

## Notes

The three files of `web/src/import` the Notes once listed have lines above; `pdfPage.ts` is still not read (its item above).


## Resolved weak points

- **Open holds the page: the first index and an import's property sets** (`web/packages/vwx/src/model.ts` planLinesWhenRead,
  `web/packages/vwx/src/edit.ts` groupShell and addMeshGroups' `meshes`, `web/src/app/meshImport.ts` carryPropertiesOf and
  attachSets, `web/src/app/scene.ts` anythingDrawn, `web/src/features/agents/panel.ts` suggestionSet; placing team,
  2026-12-22). (1) A mesh's plan lines are made when first read, not when the object index is built (the same arrays
  meshPlan gives; no mesh with none reads as planLines). (2) groupShell walks the drawing as objectWalk did, without the
  generators, and passes a mesh over whole when none of its faces holds anything (a group is never among a mesh's
  faces; the same template). (3) The property sets of an import's meshes are attached to the meshes the add gave, in
  its order: no scan of the layer's objects (the index it forced was built and patched after each add). (4) The empty
  agents chat asks scene.anythingDrawn (stops at the first thing drawn) instead of drawnBounds (every object's box).
  Measured by `scripts/open-freeze-bench.ts`, two interleaved pairs, head then changed, first open (held | longest |
  total, ms): IFC house 643 | 583 | 1,492 and 569 | 514 | 1,414 before; 464 | 464 | 1,364 and 486 | 429 | 1,321 after.
  Clinic (IFC2X3, 18 MB): held 466 and 530 before, 500 and 529 after; total 1,900 and 1,983 before, 1,779 and 1,819
  after. Sweet Home 3D (Loft, 34 MB): held 1,236 and 1,302 before, 1,294 and 1,247 after, total 3,160 and 3,258 before,
  3,264 and 3,081 after (level, within the noise of this machine). The .vwx is the same bytes before and after
  (seeded random and clock in Chromium, `documentBytes`): IFC house 15,214,407 bytes, Clinic 10,815,278, AC-20 Smiley
  West 41,327, Loft 122,433,343. Checks: `web/packages/vwx/src/importPlace.check.ts` (2,167) and
  `web/src/convert/importPlace.check.ts` (332) still pass; new: `web/packages/vwx/src/objectPlanLines.check.ts` (made-up
  meshes and 53 public vwx meshes: the lines are meshPlanThrough's to the bit), `web/packages/vwx/src/addMeshIds.check.ts`
  (60 drawings: the ids are the scan's, in order), `web/src/app/anythingDrawn.check.ts` (12 cases: equal to
  drawnBounds !== null). Still held (Weak points): the cull index reads every mesh's plan lines on the first draw
  (scene.ts cullIndex, rawBox), so Sweet Home's lines move, not go; and each import is three whole-drawing rebuilds
  (addMeshes, groupAround, the property attach: 25 to 37 ms each on the IFC house, build plus rebuild).

- A change for each record format, 2026-12-22: an IFC file's property sets each became a record format in a change of its own,
  with the building already placed. `createRecordFormats` makes them in one (`web/packages/vwx/src/importPlace.check.ts`,
  1,366). The IFC house opens in 1,410 ms and a second time in 899.
- The drawing rebuilt between an import's groups, 2026-12-22: the inner groups, the group round them and its name were three
  changes, each with a rebuild of every record. `groupEach` takes the outer group (`around`), and `addMeshGroups` and
  `addMeshModel` the top group's `name`, so each is one change with the same records (`web/packages/vwx/src/importPlace.check.ts`,
  1,286). With the flat parts below, the IFC house opens in 1,464 ms against 1,723, and a second time in 958 against 1,125.
- Parts cut into an array a face, only to be made flat again, 2026-12-22: the editor's import (meshImport.ts importRead) gave
  addMeshes and addMeshGroups each placed part as `number[][]`; they take format's FlatFaces now, as the converter's own
  placing did already. In Chromium (`scripts/view-bench.ts`) the IFC house opens in 1,580 ms against 1,723, the clinic in
  1,759 against 1,904. The same records whichever way a part is given (`web/packages/vwx/src/importPlace.check.ts`, 926).

- **An edit inside a big group** (`web/packages/vwx/src/model3d.ts` walkGroup and splitKept, `model.ts` meshKids, 2026-12-22): an
  imported model is often one group of thousands of meshes, and an edit of one of them read them all again. On the sweet home
  flat (1,275,126 records, 457 objects), moving one part: the layers list 98 to 122 ms, now 0.5 ms; the 3D after it 790 to
  1,015 ms, now 0.8 ms (a small loose object 120 ms, now 21 ms the first time and 0.3 ms after). Three causes. (1) The 3D was
  kept by top-level object only: a big group's members (16 or more, or a group holding such a group) are kept one by one, and
  the first edit splits what the build before made for the group by the part each mesh says it comes from. (2) The run-by-run
  build (below) kept nothing, so with it every edit built every run again (500 ms): the runs ask op 941 now and hand on the
  KeptModel the TypeScript's build would leave. (3) The object index scanned each mesh's face records five times (fill
  mapping, shadow, children twice, classes) and boxed its points: kept by the mesh's list of children and by its bytes.
  Checks: `recChange.check.ts` edits a big group (a mesh two groups deep, an extrusion, a class, a delete, an undo) against the
  file reopened and counts the meshes kept, and passes on 30 public drawings; `vwxModel3dRoute.check.ts` compares what the
  runs keep with the TypeScript's, object by object. Still whole: moving the whole house (1.1 million records) is 240 ms and
  its 3D 0.8 s, as every mesh in it changed.
- **3D of very large imports** (`web/packages/vwx/src/model3dRuns.ts`, team big3d, 2026-12-22): a drawing past MIRROR_MAX_BYTES (160 MB of records) was built in TypeScript, and the module never saw it. It is walked a run at a time now: each run of 16 MiB (RUN_BYTES) sends the module its own design-layer records with the records above them (their layer and the groups they sit in, and those groups' shell records), the drawing's tables and the symbol definitions it places, and the placements of the whole drawing (op 1185 sets them); op 941 (the meshes, by object) or 1182 (the tree) answers the run, and the answers join in the drawing's order. The runs are cut at object boundaries, or inside a plain group whose members are walked one at a time (never a group with a body or a wall). Checks: `vwxModel3dRoute.check.ts` cuts 42 public drawings and made-up mixes into 74 runs and compares their meshes with buildModel3d to the bit; `vwxModelTreeWasm.check.ts` joins 324 trees from runs and compares them with buildModelTree. The sweet home flat (1,275,126 records, 315 MB), medians of five interleaved in one process with forced collections: 3D 988 → 521 ms, export tree 2,547 → 878 ms (TypeScript → runs). Peak RSS (process, after the 3D and the tree): 2,197 MB TypeScript, 2,169 MB runs, against 2,150 MB after the open alone. flow-bench's glTF stage on the flat: 1,564–1,704 → 1,195–1,219 ms, peak 2,728–2,923 → 2,732–2,806 MB (TypeScript measured with the route switched off, same build). With 32 MiB runs the same medians were 564 and 1,026 ms and the peak 2,253 MB, so the runs are 16 MiB. Left, in order of size: (a) a drawing whose tree has symbols (32 of the 377 public drawings) builds its tree in TypeScript, since a run's symbol keys are not in its answer; (b) the mesh build keeps nothing for edits: each edit runs every run again (about 0.5 s on the flat, where TypeScript's rebuild is 1 s), so an edit is not incremental here, as before; (c) 21 of the 377 public drawings have no run (an object over a run that is not a plain group, or tables over half a run) and stay in TypeScript; (d) the glTF writer's TypeScript (about half of the glTF stage, 0.6 s on the flat) is untouched. Later the same day: the cutting itself reads sizes off
  a running total of the records' bytes and keeps a run as index ranges (it summed each subtree at every depth, and held a run in a
  Set it then sorted): about 170 to 60 ms on the Sweet Home flat, its GLB export 711 to 650. Compared with the old cutting on 32
  public drawings, before and after edits: 419 runs, 1,928,566 records, 0 different.

- **DGN reading** (`web/packages/dgn/src/index.ts`, dgn op 0; 2026-12-22, team dgn): the answer crossed as one object per element (each with its style and shape objects, and an Obj tree in Rust per element). It now crosses flat, as dxf's flat encoder sends entities (`dgn/rust/src/read.rs` builds typed shapes and calls `rodeo_dxf::flat::entities_flat`; `dxfFlat.ts` makes the objects back). A dashed line's pattern goes beside the entities (`lineStyles`), since the flat form has no line type; the converter's routed check (`web/src/convert/routedReaders.check.ts`, 117 public `.dgn` files, module cold per file) gives 0 differences and TypeScript 1,045 ms against the module 430 ms (before: TypeScript 1,212 against 1,361). Warm, 85 V7 files, 96 MB (a bench of parseDgn): TypeScript 941 to 1,041 ms against module 451 to 487 ms, about 2.1x. Also: each VAX double called Math.pow twice across the module boundary (js::pow, an import), now the exact powers of two in Rust (same bits); the file's byte flags are bits, not a Vec of bools; the names are shared (one allocation per type and level, not per entity). What is left, measured with node --cpu-prof on a named build: the module about 300 ms (draw_element and the flat encoder about a quarter each, allocation about 10%, the style Value of each plain entity and its drop about 6%: dxf's encoder takes a Placed of Value, so a typed style needs a flat.rs change in dxf, which this session did not make), and the JavaScript decode 120 to 180 ms (three objects an entity, 849,368 entities in 85 files; dxfFlat.ts is shared with dxf and dwg). The input is copied once, into the module's room (the file is read by the caller first; reading it straight into `wasm.room` is not done).
- DXF export hands back late (`web/packages/dxf`, exportDxfHeld, 2026-12-22).
  Resolved 2026-12-22 (dxfout): the DXF export was written twice. Measured 2026-12-22 (the converter's export, no dialog warm-up,
  flow-bench's dxf stage ms, before to after; peak MB after the stage): Ladybug 2018 (vwx) 122 to 81 (825 to 783), floor plan
  (vwx) 81 to 50 (404 to 387), libredwg 2018 Dynblocks DWG 216 to 97 (532 to 525), its DXF 264 to 120 (545 to 549). Two changes:
  the copy is no longer opened for an export the module can't answer without an index (4 ms a drawing, the whole drawing
  copied across: the converter's route, ~2 to 4 ms on these samples, was paid before the hand-back), and exportDxfParts asks
  the module to write the whole file (building its index in the call): on the same samples, a cold module export of 26 to 91
  ms against the TypeScript's 51 to 155 (floor plan 26 against 51, Dynblocks DWG 91 against 155). The hand-backs left, by reason
  (dxf_held.rs): a lighting device with a light, a registered light plug-in, an unanswered Parasolid body (now refused before the
  3D walk), a name whose lower case the engine may give differently (now refused before building, after R12), a layer or symbol
  the index hands over, a version the writer doesn't write. None fires on the public files tried (674 read in a census: symbol
  definitions, 3D and lights all route; a lighting device with a light is the one the editor can hit, and no public sample has one).
  Read by readAny: 52 of the public DWG, DXF and IFC files are refused, which is the readers' business, not this export's. Parity:
  dxfHeldPublic.check.ts (868 public drawings the converter opens, 3,472 files, R12 and 2018, cold and warm: 0 differences; 0 of
  1,736 warm exports handed back). The viewport fix (a cropped sheet viewport's outline was taken from the record's box and
  flagged even when level; now the clip's box and fills, as paperViewportsOf) took dxfHeldExport.check.ts from 6 failures to 0.
- treeFaces and treeLines (sh3d ops 4 and 5) are slower routed: 500 trees, TypeScript 0.73 ms (2.4 ms on the bench's larger trees) against module 9.85 ms warm (25.7 ms on the same larger trees, 2026-12-21). Measured 2026-12-21: an empty tree already costs 6 to 8 µs a call (the object's header and keys in format's wasm.ts encoder, the bridge, not the tree), against 0.85 µs for a number argument; the count itself is about 5 µs a tree in TypeScript. So any route must cross the object graph, which costs more than the walk. Not resolved: the lever is in format's bridge (an object's header written once per shape, not per call), which the lead owns.
  Resolved 2026-12-21 (lead): a count reads one length per part and node of a tree that lives in JavaScript, and the module needs the whole tree crossed first, every part's corners with it, so no bridge change can make it cheaper than the reads. The routed counts are now the TypeScript's (equal to it by construction); the module's ops 4 and 5 stay, checked to the bit by treeCountWasm.check.ts. The general lesson is in OFFENDERS.md ("Sums of what JavaScript already holds").
- **One rebuild per model import: looked at, not done (2026-12-22).** Placing a public IFC house rebuilds the record tree
  three times (meshes 32 ms, their groups 41 to 49, their property records 30 to 45) and builds the object index twice on
  the way (28 and 25 ms), as each step looks up by id what the one before made. Putting the rebuild off until it is read
  gives the same number of them. Fewer needs either one plan that adds the meshes, groups and records without reading back
  (allocating in the same order, or the bytes change), or an id-to-record map kept through a rebuild; the second is the
  smaller. Having the start screen's hint ask `hasObjects` rather than the index only moved the build to the layers panel
  (523 against 571 ms held, noise), so it was left.

## IFC property lines in one pass (ifc op 102, 2026-12-22)

- Three kinds of property line are read from the file's bytes in `props.rs`; any line it can't read exactly stays web-ifc's.
- Clinic_A (IFC2X3, 18 MB, 70,711 lines): open 1,612 to 1,445 ms, median of three alternating pairs, peak level. The pass is
  39 ms (58 as first written), its objects 14.
- A file with few property values skips the pass (`worthPass`): the IFC4 house (25 MB, 1,302 lines) stays at 1,065 ms.
  Without that it was 80 to 100 ms slower. Its geometry is passed eight bytes at a time, 63 to 20 ms.
- The editor's own import never started ifc.wasm, so none of the reader's Rust ran there; it does now (meshReaders.ts).
- In Chrome (open-freeze-bench, first and second open): Clinic_A 1,808 and 1,409 to 1,639 and 1,170 ms; the house level.
- Checks: `ifcPropertiesWasm.check.ts`, 700,093 comparisons on all public files, 0 differences, planted fault caught; the whole
  read of 194 public files with the module and without, the same to the bit (3 of them refused either way).
- Tried, no gain: type names remembered per line (noise), `GetLines` in batches (3%).

## Opening the Gallery Loft: inflate and the Sweet Home 3D reader (2026-12-22, team opening)

- Done: codecs' inflate decodes a symbol inline and hands its output back without a copy (commit 389b01319, the codecs
  only). Inflating all 396 entries of the Loft (110 MB, module, median of five): 377 to 287 ms. Fuzzed against the previous
  module and the TypeScript on 5,238 streams (every level and strategy, dictionaries, cuts, byte flips, garbage behind
  zlib and raw headers): the same bytes or the same message in all three. sh3d.wasm links the codecs, so it is rebuilt
  with it (fbcbfcb03): the Loft's open (`readAny`, fresh process, median of five alternating) 2.27 to 2.21 s, peak
  1.5 GB both. The six public .sh3d files give the same vwx and glb output (SAME=1 hashes) before and after.
- Done: the TypeScript reader (no module) read a split model's OBJ entry a second time (a second inflate and decode).
  It takes the bytes it already read (99bb7d3fd). TypeScript path, Loft, median of three: 6.49 to 6.09 s; the Loft's vwx
  is the same on both paths.
- Measured, not changed: the `objByMaterial` rewrite on borrowed lines (no per-line strings): 2.07 against 2.07 s, noise.
  Dropped. The codecs' rebuilt modules: 54 modules embed rodeo-codecs and `rust.ts check` lists them (the lead rebuilds
  them; skp.wasm is among them, see formats.md).
- Where the Loft's open goes now (sh3d.wasm, from a profile with symbols, about 2.2 s open in all): obj's `read_obj` about
  0.6 s (the statement loop, a corner and a uv Vec per face, `match_indices("mtllib")` over the whole text, SipHash maps in
  the reader), inflate about 0.29 s. The rest of sh3d.wasm is the home (about 0.4 s). Outside this item: format's
  `Doubling` GlobalAlloc (alloc, realloc and dealloc about 0.1 to 0.25 s in the profiles; packages/format, not changed),
  and the vwx placement (edit.ts, plainMeshRecordsCall, growBoxFacesTs, about 0.7 s; another team's).
- Remaining, in order of size: (a) the OBJ statement loop: borrow words and reuse the face buffers, keep the number parse
  (fast.rs already reads plain decimals on bytes); (b) decode_text runs two or three times per OBJ (declared_materials, the
  read, objby_material), each a full copy into a String; (c) peak 1.5 GB: the zip cache keeps every inflated entry (110 MB
  here) until the read ends, and the parts are built in full; (d) the JS and module copies: the open copies the 34 MB file in
  once and the parts out once, which is as few as the route allows (no double copy found on the module route).
- Checks: sh3dWasm.check.ts (5,060 inputs, 0 handed to read.ts), sh3d.check.ts, flateWasm.check.ts, flate.check.ts,
  tailWasm.check.ts, archiveWasm.check.ts; the fuzz above (not committed; its generator is in the commit message).

## Revit open: what allocates (bigrevit, 2026-12-22)

Measured on dosymep 2025 (`rvt/2025/dosymep_rac_basic_sample_project.rvt`, 18.8 MB, 2,243 entities, 30 MB of glb) with
`flow-bench.ts --one` (SAME=1), Node 22, heap sampling and `--trace-gc` per stage. Where the time goes, in Node:

- rvt-rs's wasm (`vendor/rvt-rs`, not changed): about 5 s of the open, most of it unnamed wasm functions in the open itself.
  Its glue (`vendor/rvt-rs/rvt.js`) takes about 0.25 s more in `__wbindgen_number_get` and `getDataViewMemory0`, a DataView
  check on each number it reads.
- The model comes back as JavaScript objects. Live after the read: 207 MB, of which 130 MB is `new Array()` from the glue
  (`__wbg_new_682678e2f47e32bc`, rvt.js:661). The arrays are the meshes: 1.62 million arrays of numbers (4.86 million numbers),
  1.615 million of them the `TriangulatedFaceSet` vertices and faces of `solid_shape`. Each full collection while they are live
  costs about 80 ms. The open ran 25 to 40 of them, about 2.4 s, the largest share of "(garbage collector)" in the profile.
  Their count, not the heap's size, is what makes a collection slow (the 1.6 million small objects are marked each time).
- `modelToGlb` and `modelToIfcStep` each copy the whole JavaScript model back into the wasm (both take the model as a JS
  object). The IFC text is 39 MB (1.0 s to make) and is copied to a JS string, then to the rodeo rvt module again for op 65.
- The drawing: `splicedRecs` (packages/vwx/src/model.ts), `splitRecords` and `subarray` (records.ts) hold about 200 MB live
  at the end of the writing: a Rec object and a typed-array view per record. Not changed here (the drawing model's shape).
- Peak memory, about 4.1 GB, is mostly rvt-rs's wasm memory: it only grows.

Done (2026-12-22, `web/src/convert/read.ts`, `releaseBodies`): a model whose glb is over 16 MB has its IFC text taken before
the build, then each `solid_shape` is set to `true`. The building only tests a solid shape for being there (rvtBuilding.ts),
so the drawing is the same to the byte. Hash check (flow-bench `--hash`, SAME=1, old against new, 19 public Revit files
2014 to 2027, every one the same output hash): all the same. Only the four dosymep files are over 16 MB of glb (omar-studio-34
is 13.6 MB and was left out: forcing the drop there cost 0.3 s for 65 MB less peak).

| file | open median ms old / new (5 runs, alternating) | peak MB old / new |
| --- | --- | --- |
| 2025 dosymep basic | 13,353 / 11,439 | 4,223 / 4,098 |
| 2023 dosymep basic | 11,127 / 10,255 | 4,760 / 4,627 |
| 2018 dosymep basic | 10,834 / 9,751 | 4,724 / 4,582 |
| 2020 dosymep advanced (one run each) | 13,829 / 12,537 | 4,289 / 4,123 |

The IFC text is made even for the files that never ask for it (dosymep 2018, 2020, 2023: 1 to 2 s), which the drop still
more than repays on those. Not done: the editor's worker (`revitImport.worker.ts`) keeps the model, because its detail
pass (`readDetailWith`, rvtModel.ts) builds the glb of the merged model from the same solid shapes, so the drop cannot
happen there until that pass is reworked. The editor's open keeps the collections.

Weak points and what remains:
- The glue returns each mesh as nested JavaScript arrays. In rvt-rs (not changed here) it should return the vertices as one
  `Float64Array` (3 per vertex) and the faces as one `Uint32Array` per `TriangulatedFaceSet`, and accept typed arrays back, so
  the model is a few hundred objects rather than 1.6 million. That alone would take the editor's collections away.
- `modelToGlb` and `modelToIfcStep` should take a handle to the model kept inside the wasm (`openRvt` returns it) rather than
  copy the JS object back in. And `modelToIfcStep` should return the openings' outlines (what rvtOpenings.ts reads) instead of
  the whole STEP text, which is 39 MB here.
- Op 70 answers `needIfc` before op 65 gets the text, so the IFC could be made only when a hole asks for it, without a second
  build, if the solid shapes could be dropped after op 65 instead of after the build. Measured as an alternative (drop after
  the build, lazy IFC): dosymep 2025 saved 0.5 s, against 1.9 s for the eager version here, so the eager version stays.
- The drawing's records: `splitRecords` with views keeps a Rec and a view per record for the life of the session.

## Survey of slow opens and exports, not yet on the ledger (2026-12-22, survey team)

Every folder of the public version samples: the two largest drawing files of each (169 picks; 24 are in a folder whose
files Rodeo doesn't read and are skipped; 132 opened, 13 refused by their reader, which is the reader's answer, not a
time). Each open and a vwx save, one process at a time, through `flow-bench --one`, in its SAME (hash) and profiled passes.
Ranked by the non-engine milliseconds (the JavaScript engines' own share is in the profile; vendored readers' WebAssembly
is not split out by the bench, so their rows are marked below), by absolute time, and by peak memory per MB of input.
The full tables are in the survey team's scratch folder, not in the repository; the run logged with this fix is the
top of the speed page, [SPEED.md](SPEED.md).

**Top 20 by absolute time** (file type and size; public samples only):

| # | Type, size | Open ms | Where it goes |
|---|---|--:|---|
| 1 | Revit 57.6 MB | 6,523 | excluded (Revit brief) |
| 2 | Revit 33.7 MB | 5,087 | excluded |
| 3 | Navisworks 15.5 MB | 2,522 + 751 write | excluded (Navisworks brief) |
| 4 | Sweet Home 3D 34.1 MB | 2,104 + 517 | excluded (Loft brief) |
| 5 | CATIA 2.9 MB | 2,589 | vendored: cadmpeg + OpenCascade, 91% WebAssembly |
| 6 | CATIA 4.0 MB | 2,476 | vendored, same |
| 7 | FreeCAD 2.1 MB | 3,143 | excluded (FreeCAD brief) |
| 8 | Fusion 1.3 MB | 2,147 | vendored, 93% WebAssembly |
| 9 | Sweet Home 3D 26.9 MB | 1,537 + 441 | excluded |
| 10 | SolidWorks 0.9 MB | 1,909 | vendored, 92% WebAssembly |
| 11 | STEP 5.3 MB | 2,030 + 42 | excluded (STEP brief) |
| 12 | NX 1.2 MB | 1,823 | vendored |
| 13 | SolidWorks 0.6 MB | 1,462 | vendored |
| 14 | Revit (flat) 6.8 MB | 1,547 | excluded |
| 15 | FreeCAD 1.9 MB | 1,745 | excluded |
| 16 | JT 0.57 MB | 825 + 411 write | ours: mesh placement in TypeScript, peak 1.7 GB (below) |
| 17 | IFC 18.1 MB | 1,274 | excluded (IFC house and clinic) |
| 18 | Navisworks 4.3 MB | 753 + 282 | excluded |
| 19 | IFC 25.4 MB | 963 + 124 | excluded |
| 20 | Revit (flat) 30.2 MB | 958 | excluded |

The next ones on our own code: RVM 24.7 MB (645 open, 202 write, 951 MB peak: mesh placement); VOX 0.64 MB (404 open,
124 write, 637 MB peak: `plainMeshRecords` and `numberAt` in `meshPlace.ts`, the same placement); DGN 5.0 MB (412 open,
71 write: 19% garbage collection, the converter's TypeScript); a DWG 0.40 MB with 3D solids (2,059 open: 84% in
OpenCascade's WebAssembly, the solids meshed through `meshSolids` in `src/convert/read.ts`; a sibling 0.33 MB DWG
in the same folder, with no solids, opens in 62 ms).

**Top 20 by time per MB of input** (0.5 MB and over): the CAD readers again (SolidWorks, Fusion, NX, CATIA, FreeCAD,
Solid Edge, 1.5 to 2.4 s per MB, vendored), then JT (2,150 ms per MB; 2,941 MB peak per MB of input), VOX (825 ms per MB),
two small BCF files (about 500 ms per MB, but that is the first import of the converter's modules inside the bench's fresh
process, a per-process cost, not the reader), Solid Edge, BREP, STEP, Navisworks, Revit (flat), DWF (195 ms per MB) and
RVM (186 ms per MB).

**Peak memory per MB of input** is worst on JT (2,941 MB per MB; 1.7 GB for a 0.57 MB file), then VOX (995), SolidWorks
(956), NX (890). Navisworks (193 per MB, 3.0 GB for 15 MB) and Revit (51 per MB, 2.9 GB for 58 MB) are excluded.

**What is ours and not yet fixed.**

- Mesh placement in TypeScript (`web/packages/vwx/src/meshPlace.ts` plainMeshRecords and numberAt, `edit.ts` meshBlock,
  instantiateQuickly, growBoxFacesTs, `model.ts` splicedRecs). It is the 🟡 line above, and it takes the JT (825 ms open, a
  peak of 1.26 GB at the end of the open, 21% garbage collection), VOX, RVM and Revit parts. The Rust placement stops at
  2^19 corner numbers because the module's memory grows past live data on big parts (Weak points above, "Mesh placement:
  op 925's memory"); lifting that is in `web/packages/format/src/wasm.ts`, the bridge, which this survey did not touch.
- DGN 5 MB: 412 ms open, 19% garbage collection, spread over `edit.ts` addObjectGroups, `encode.ts` writeGeometry and
  `place.ts`; no single cause in the profile. Not changed.
- BCF and the first open of each format: the bench's fresh process loads the converter's modules inside the first open,
  so small files show 40 to 400 ms of start-up. The CLI pays that once per process, not per file. Not a reader cost.

**Fixed in this survey.** vwx save: the Snappy compressor (`web/packages/vwx/rust/src/snappy.rs`, commit 1bb9f5a4c). Its
table now carries the candidate's bytes, so the input is read only where a copy runs. A 54 MB .vwx save went from 293 to
149 ms (median of five, fresh processes), and every vwx write of any format benefits. Same output: 145 public samples as
raw blocks and 12 .vwx files written through the flow, all by hash. OFFENDERS.md has the line.

**Not touched.** web/packages/skp, archicad source, format and codecs (other teams' or the bridge's), and the vendored
readers (cadmpeg, OpenCascade, rvt-rs, web-ifc, rhino3dm), which are most of the top twenty and are noted above.

## DGN, DXF and DWG placing: what allocates (2026-12-22, team dgn)

Not a port: the TypeScript placing (`web/src/convert/place.ts` placeDxf, `addObjectGroups` in `packages/vwx/src/edit.ts`)
measured with `--cpu-prof` over 30 opens in one process, through an esbuild bundle (see the tsx note below).

- **Done.** `writeGeometry` takes `own`: a record the caller made for the call (addObjectGroups's instantiated copy) is
  written in place, not copied again (line, rect, roundrect, arc, locus and light: one copy fewer per object). `encodeText`
  makes its record once: the head, the new advances and the text in UTF-16 go straight into it, where `concat` copied them
  (two copies and the text's own array fewer per text; a text is 36% of the 1264t file's 29,564 entities). Same bytes:
  12,976 made-up texts and shapes compared old against new (encodeText, writeGeometry with alignment and angle, every
  simple kind, own and not own), 0 differences. `vwxEncodeWasm.check.ts` 4,537,331 comparisons, 0 failures.
- **Measured.** 1264t (5.3 MB DGN V7), warm in one process, 8 alternating pairs: wall 116 to 110 ms, CPU 176 to 167 ms, peak
  1,528 to 1,516 MB. Fresh processes (`flow-bench --one`, alternating, median of 5): open 252 to 241 ms, peak 348 to 347 MB;
  the vwx write 37 to 38 ms. 2056t (1.8 MB) 152 and 155 ms, and the V8 Water main (3.8 MB, cadkit) 1,478 and 1,478 ms: within
  noise. Output hash identical on 107 public DGN, 29 DXF and 24 DWG (the rest refused the same way on both sides);
  `routedReaders.check.ts` 677 files, 0 differences; `importPlace.check.ts` 2,167 and 332 passed.
- **Where the time is** (1264t, bundled, 30 opens): 85% of the open is `placeDxf`, 70 ms of 110 in `addObjects`: `writeGeometry`
  40 ms (`encodeText` 15 ms of it), `instantiateQuickly` 12 ms, `commit`/`rebuild` 6 ms, `splicedRecs` 3 ms. The reader is about
  15 ms (the wasm parse and `entitiesOf`). GC is 28% of CPU: about 18 scavenges an open, each freeing ~11 MB, so most of what
  is allocated survives (the records are live). The hottest source lines are typed arrays made per record: the per-record
  `slice()` in `instantiateQuickly` (edit.ts, about 16% of ticks) and the new arrays of polylines and texts.
- **Left, and why.** The per-record copy is the lever for DGN, DXF and DWG alike, and it is the other team's
  (`instantiateQuickly`, `splicedRecs`, `meshBlock`): a placement that copied the template once per object and set its owner
  and address in place would remove one of the two copies every object gets (`instantiate`'s and the writer's). Not done here.
  Smaller, not done: `readTextFrame` and `textCorners` are run again on each text with an alignment (about 4 ms an open: an
  exact replay of the frame's read-back is needed); `recOfData(d).guid` per object (about 1 ms: the caller needs the ids);
  `whitePng` is computed for each blank drawing (about 1 ms an open, `builtins.ts`; cacheable, not changed); `placeDxf` keeps
  a colour key per object as a string (`nearestColor`; not measured, dropped).
- **Fresh process.** A DGN open in a fresh process is about 250 ms against about 110 ms warm: `drawingModules` waits for the
  vwx, geom, csg and codecs modules (`web/src/convert/modules.ts`), which is most of the difference. That is loading, not the
  reader; it is the first open of each process only.
- **Bench trap.** tsx keeps function names (`keepNames`), so every closure made in a hot function calls `__name` (a
  `defineProperty`); in a tsx profile that is about a third of `addObjectGroups`' own time (`__name` 280 ms of 6.5 s), and
  it is not in the app's build. Profile an esbuild bundle of the harness (`esbuild --bundle --platform=node --sourcemap`,
  placed two folders below `web/` so the modules resolve) and map its positions back with the source map.

## Slab copies and list copies: tried, not kept (2026-12-22, team slab)

Nothing in the code changed: both ideas were measured and dropped. The numbers are here so the next team does not repeat them.

- **Records copied into slabs** (`instantiateQuickly`, edit.ts: each template record's `slice()` as a subarray of a 64 KB slab,
  8-byte aligned, records over 4 KB keep a buffer of their own). Node microbench, 30,000 records of 120 bytes: `slice` 5.8 ms,
  slab 1.6 ms. Flow-bench (fresh processes, alternating, five each; open, median): DGN 1264t 242 to 237 ms (new faster in
  5 of 5 pairs), DXF 2018 318 to 311 (5 of 5), DWG 2018 259 to 254 (4 of 5); IFC4 house 995 to 986, JT san2 1,010 to 1,001,
  SweetHome flat 2,330 to 2,325 (within noise). Peaks: DXF 396 to 385 MB, DWG 369 to 358, DGN 346 to 349, JT 1,234 to 1,234.
  The vwx stage is unchanged on all of them and the output hashes are equal on the six files. Dropped: about 4 ms of a 240 ms
  open, mixed peaks, and a risk: a slab lives as long as any record in it, and a structured clone copies a whole slab
  (drawingWrite.ts posts `records: [...parts.datas]` to its worker; the sharing is kept, the bytes are the slab's).
- **Where it is safe to share a buffer.** Grepped `web/packages/vwx/src`, `web/src/app`, `web/src/convert`, `web/src/import`
  and `web/src/features` for `.buffer`, `byteLength` against a buffer's, `postMessage` and transfers. Record views are all
  offset-aware: cloudObject.ts (117-173, the readers check alignment; `cloudBody` makes its own buffer), edit.ts (560,
  `byteOffset` in the compare), heldModel.ts (184: records back to back in one buffer already go as one copy), wallBreaks,
  legacyOld, vwxDimension, model3d, docScripts, meshPlanLines. Not records: recordDelta.ts (179, 292 copy into `new
  Uint8Array(a)`), planCloud, settings, worksheet, warm.ts. Transfers of record buffers: none (texture, mesh and inflate
  workers transfer their own arrays); the one structured clone of records is drawingWrite.ts's.
- **The mesh's records are already in slabs.** meshPlace.ts's `RecordRoom` cuts face records from 1 MB chunks (no alignment
  kept), and op 925 returns one buffer per call that its records are `subarray`s of. The JT's per-triangle record buffers
  are therefore not buffers of their own; the 1.5 million `Rec` objects and their views are what is left (import.md above).
- **Lists (not done).** The rebuild walk makes `walked` and then `Chunked.of(walked)` copies it into chunks (12 MB on the JT).
  Both are needed: `buildTree` takes the flat array and the chunk table is what `spliceRuns` shares, so only a chunk builder
  that walks straight into chunks would save the copy (under 1% of the JT's 1,646 MB write peak). `record()`'s
  `before.slice(s, eb)` and `after.slice(s, ea)` run on editor commits only: a temporary trace showed no call on the three
  open-and-write flows tried (DGN, DWG, JT). Each costs 8 bytes a record of the changed span, transient (24 MB for a
  whole-drawing edit of 1.5 million records). Holding a range would change undoSteps.ts's readers (`cutDown`, `openStep`,
  `sharedRuns`), which is a change to undo, not to placing: left for an ops-bench case that shows it.
- **Not run.** ops-bench and the undo, timelapse and collab checks (no change to measure). Hashes checked only on the six
  files above, not 60.

## Sweet Home 3D and OBJ open: the OBJ reader and the zip cache (sh3dobj, 2026-12-22)

What changed (`web/packages/obj/rust/src/read.rs`, `fast.rs`; `web/packages/sh3d/rust/src/home.rs`; obj.wasm and sh3d.wasm rebuilt).
The OBJ reader reads each line in one pass when the line is ASCII: its comment cut, trim, head, rest and words come from the
same scan (`ascii_line`; a line with any other character goes the way it did, so no Unicode space is read differently). The
corner and place buffers of a face are the reader's own, kept from face to face. A word that is an optional sign and up to
15 digits is read as its integer (`small_int`), and the face index is taken from that, with the same range test. The
reader's bucket lookup and the material's texture are found once per group, material or usemtl, not per face. In
sh3d: the zip cache holds each inflated entry and each folder's files as weak references, so an entry's bytes go when the
last reader is done (before, all of them stayed until the read ended: about 110 MB on the Loft); an OBJ's text is borrowed
from its bytes when they are UTF-8 with no byte order mark (no copy); objByMaterial writes one buffer (no line strings).

Measured. Native reader alone (`rodeo-obj`'s read_obj over the Loft's 94 OBJ, 99.7 MB, median of 7, the sweet harness):
412 ms before, about 290 ms after (282 to 316 over four runs on the same machine). The 95 public OBJ files: 55 to 35 ms. The
Loft's open in flow-bench (fresh processes, five alternating pairs, medians): 2,403 to 2,170 ms, peak 1,519 to 1,436 MB;
AlpsHotel 1,618 to 1,549 ms (peak 1,493 both); Modern Flat 1,851 to 1,626 ms (peak 1,283 to 1,271). The named profile of the
Loft after the change: the reader's run 324 ms of a 1,965 ms open, codecs' inflate 312 ms, JavaScript's garbage collector 229
ms, sh3d's add_piece 56 ms, the reader's index and number parse 41 + 41 ms, split_model 31 ms.

Same output. The 12 public homes give the same vwx and glb hashes before and after (flow-bench, SAME=1); the 95 public OBJ
files give the same output per file (read_obj's whole Value, textures, UVs, materials, warnings, hashed); 3,100 made-up OBJ
texts (odd whitespace, CRLF and CR endings, U+2028 and U+3000, comments, bad and negative indexes, mtllib and usemtl, bad
UTF-8) give the same output per file. The integer path: `small_int` and the old index logic agree on 60 million random
words of every shape (0 differences). Checks passed: objWasm (6,413), objWriteWasm (397), obj, objWrite, surfaces; sh3dWasm
(5,060 inputs, 0 handed to read.ts), sh3d, yUpWasm (6,108 files), unfoldWasm, treeCountWasm.

Left, in order of size (none done here):
- The statement scan and the faces: about 320 ms of the Loft's open is the reader's per-byte work. The line scan, the word
  split, slash_parts and the index parse are four passes over each word; one pass that reads a face's words as they come
  would cut it further (the number parse, plain, is about 40 ms).
- inflate (codecs, 312 ms on the Loft) and the zip copy in codecs: not this team's (codecs and format are not changed here).
- JavaScript's garbage collector (229 ms) and the output: the homes' parts cross as JavaScript objects (format's wasm.ts
  rCopy, rTyped), and the output Value is built whole and then serialised (format's wasm.rs). Peak 1.44 GB is mostly those
  copies: the model's file kept per model, the output Value, its bytes, and the JavaScript copy. Streaming the output from
  the model would remove one, but that is format's bridge.
- mtllib is searched twice per OBJ: obj's read_obj (match_indices over the text, about 30 ms of the open) and sh3d's
  declared_materials (mtllib_names, about 25 ms). They use different rules (sh3d reads a keyword line; obj reads the joined
  text), so one search is not a drop-in: a single scan that gives both would need the two rules made the same first.
- A folder shared by several models is inflated twice at most: the second time it is asked for, it is held (`dirs_kept` in home.rs).
  Without that, a made-up home with 38 models in one folder opened in 560 ms against 330.
- The split path (a piece with material children) reads its OBJ again through objByMaterial: about 31 ms of the Loft's open
  is still spent in it.
