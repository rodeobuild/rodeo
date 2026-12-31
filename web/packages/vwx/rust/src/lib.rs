//! @rodeo.build/vwx's drawing helpers in Rust: the pure functions the 2D writers (SVG, PDF, DXF) and the rest share,
//! ported step for step from ../../src so they give the TypeScript's values to the bit (packages/RUST.md). Built to
//! WebAssembly as ../vwx.wasm (`npx tsx scripts/rust.ts build vwx`). Nothing routes through it yet: the TypeScript keeps
//! calling its own helpers, and the probe operations below put each helper to the check (src/vwxHelpersWasm.check.ts).
//!
//! Probe operations (the input is an array, its items the helper's arguments in order):
//!   0  arcPoint(c, rx, ry, deg)                         bounds.ts          -> Pt
//!   1  shapeBounds(shape)                               bounds.ts          -> BBox | null
//!   2  shownBounds(shape, clip)                         bounds.ts          -> BBox | null
//!   3  unionBounds(boxes)                               bounds.ts          -> BBox | null
//!   4  applyAffine(m, p)                                encode.ts          -> Pt
//!   5  composeAffine(outer, inner)                      encode.ts          -> Affine
//!   6  drawsPen(attrs)                                  attrs.ts           -> boolean
//!   7  fillPatternBits(pattern)                         attrs.ts          -> number[] | null
//!   8  mixByBits(fore, back, bits)                      attrs.ts          -> string
//!   9  hatchFamilies(hatch, map, box, k)                hatchLines.ts      -> HatchFamily[]
//!  10  hatchStrokes(hatch, map, rings, k, max?)         hatchLines.ts      -> {family, segments, capped}[]
//!  11  markerPaths(shape, markers, k)                   markers.ts         -> MarkerPath[]
//!  12  textBaselines(shape)                             geometry.ts        -> {size, angle, hAlign, lines} | null
//!  13  textFillCorners(shape)                           vwxTextFill.ts     -> Pt[] | null
//!  14  textIsFilled(fillPattern, nested)                vwxTextFill.ts     -> boolean
//!  15  shadowOffset(shadow, k)                          shadow.ts          -> {x, y}
//!  16  placedPlanLines(obj)                             planLines.ts      -> Float64Array | undefined
//!  17  isNarrowFont(name)                               fonts.ts           -> boolean
//!  18  isHoleOf(obj, parent)                            holes.ts           -> boolean
//!  19  holesOf(parent, children)                        holes.ts           -> ObjectInfo[]
//!  20  childrenByParent(objects)                        holes.ts           -> Map<string, ObjectInfo[]>
//!  21  shape(shape)                                     types.ts           -> Shape (from_value, then to_value)
//!  40  decompress(buf, pos)                             snappy.ts          -> {data, end}
//!  41  blockLength(buf, pos)                            snappy.ts          -> {size, start}
//!  42  decompressInto(buf, pos, size)                   snappy.ts          -> {data, end}
//!  43  compress(data)                                   snappy.ts          -> Uint8Array
//!  44  inflateChunks(chunks, first, at)                 container.ts       -> Uint8Array
//!  45  deflateChunks(raw)                               container.ts       -> Uint8Array
//!  46  readHead(data, size)                             container.ts       -> {body, createdWith, savedWith, build}
//!  47  hasSignature(data)                               container.ts       -> boolean
//!  48  findUnits(header)                                container.ts       -> string
//!  49  readContainer(data)                              container.ts       -> Container (a 2018+ body; else hands over)
//!  50  recordSizes(raw)                                 records.ts         -> number[] (each record's size)
//!  51  treeParents(lo, hi, kind)                        records.ts         -> Int32Array (parent index, -1 for a root)
//!  52  joinRecords(records)                             records.ts         -> Uint8Array
//!  53  writeContainer(header, raw)                      container.ts       -> Uint8Array
//! 200  readWall(d)                                   geometry.ts        -> {start, end, thickness, top, bottom} | null
//! 201  lightAim(d)                                    geometry.ts        -> number
//! 202  viewportScaleAt(d)                             geometry.ts        -> number | null
//! 203  viewportScale(d)                               geometry.ts        -> number | null
//! 204  onViewportSheet(g)                             geometry.ts        -> boolean
//! 205  isOnSheetTagData(d)                            geometry.ts        -> boolean
//! 206  isViewportCrop(g)                              geometry.ts        -> boolean
//! 207  isViewportAnnotations(g)                       geometry.ts        -> boolean
//! 208  viewportGroupDrawn(g)                          geometry.ts        -> boolean
//! 209  viewportDrawsCache(r)                          geometry.ts        -> boolean
//! 210  cachedTextPlacement(r)                         geometry.ts        -> Affine | null
//! 211  viewportDrawOrder(groups)                      geometry.ts        -> the groups' indices, in drawing order
//! 212  viewportIsPlan(d)                              geometry.ts        -> boolean
//! 213  viewportListAt(d)                              geometry.ts        -> {at, layers, classes} | null
//! 214  viewportEntryAt(at, i)                         geometry.ts        -> number
//! 215  viewportLists(d)                               geometry.ts        -> {layers, classes} | null
//! 216  modelGroupPlan(d)                              geometry.ts        -> BBox | null
//! 217  standsUp(shape, plan)                          geometry.ts        -> boolean
//! 218  bboxOfPoints(points)                           geometry.ts        -> BBox | null
//! 219  arcBounds(shape)                               geometry.ts        -> BBox | null
//! 220  readRectFrame(d)                               geometry.ts        -> RectFrame
//! 221  rectCorners(frame)                             geometry.ts        -> Pt[]
//! 222  roundedRectPoints(frame, rx, ry)               geometry.ts        -> Pt[]
//! 223  rectFrameOf(d)                                 geometry.ts        -> RectFrame | null
//! 224  rectFrameIn(rec)                               geometry.ts        -> RectFrame | null
//! 225  staleRectBounds(rec)                           geometry.ts        -> BBox | null
//! 226  readTextFrame(d, text)                         geometry.ts        -> TextFrame
//! 227  textTop(frame)                                 geometry.ts        -> number
//! 228  textCorners(frame)                             geometry.ts        -> Pt[]
//! 229  textBaselines(shape)                           geometry.ts        -> {size, angle, hAlign, lines} | null
//! 230  polylineOutline(points, kinds, closed)         geometry.ts        -> Pt[]
//! 231  circumradius(a, b, c)                          geometry.ts        -> number
//! 232  cubicControls(points, kinds, closed)           geometry.ts        -> (Pt | null)[]
//! 233  filletArcs(vertices, closed)                   geometry.ts        -> (FilletArc | null)[]
//! 234  decodeShape(rec)                               geometry.ts        -> Shape | null
//! 235  decodeShapes(recs)                             geometry.ts        -> (Shape | null)[] (the list, one call)
//! 236  polylineOutlineFlat(xy, codes, closed)         geometry.ts        -> Float64Array (x, y pairs; 230 over typed arrays)
//! 780 to 839: model.ts's helpers (slice 11a), see model_probe.rs
//! 910 to 922: edit.ts's last free functions (slice 12c), see edit_free.rs (910 to 916 now, 917 to 922 for the rest)
//! 920 to 925: edit.ts's record builders and readers over their records as data (slice 12d), see edit_stand.rs:
//!   925  plainMeshRecords for a whole call (meshPlace.ts) -> {bytes, ends, counts}, the parts' records in one buffer; with
//!        textures, uvs and uvStarts, each textured part's two aux records too, their headers left to the caller
//!   920  standExtrude(made, r, box, height, low)       edit.ts  -> made (the records, bytes)
//!   921  standSweep(made, r, box, arc)                 edit.ts  -> made
//!   922  meshRecords(shell, cls, like, faces, map)     edit.ts  -> {mesh, faces, term, bodies} (the aux bodies, unwrapped)
//!   923  readClipboard(data, drawing)                  edit.ts  -> PasteItem[]
//!   924  readTexture(data)                             edit.ts  -> {recs, formatOf, formats}
//! 1100 to 1139: Model.viewports and Model.viewportStyles on a held drawing (for the writers' gather), see model_viewports.rs (1100
//!   viewports, 1101 viewportStyles), and 1102 to 1109 the gather's other Model reads, see model_gather.rs (layers,
//!   classes, lineTypes, colors, viewportIds, viewport); 1110 resources, 1111 its collation probe and 1112 its count
//!   (timing), see model_resources_list.rs; 1121 to 1123 (resources in record order, a record format, the plain record formats' list) there too; 1117 exportDxfParts with its undecoded bodies (dxf_held.rs); 1118 meshPlanLines on flat input (mesh_plan_flat.rs); 1120 and 1136 to 1139 free (1119 params_flat.rs; 1124 to 1133 and 1135 held_reads.rs; 1134 formulaRecords, model_resources_list.rs)
//! 600 to 623: model3d.ts's 3D bodies, see model3d_body.rs (its transforms, wires, bodies, meshes, loci, polygons)
//! 1080 readMarkers [rec]                     markers.ts      -> LineMarkers | null
//! 1081 mirrorMarkers [markers]               markers.ts      -> LineMarkers
//! 1082 readDropShadow [rec]                  shadow.ts       -> DropShadow | null
//! 1083 byClassGroups [flags]                 attrs.ts        -> ByClassGroup[]
//! 1084 planLinesBox [obj]                    planLines.ts    -> BBox | null
//! 1085 worksheetAttributes []                model.ts        -> {fill, text} (WORKSHEET_FILL, WORKSHEET_TEXT)
//! 1086 typeNames []                          records.ts      -> TYPE_NAMES, in JavaScript's key order
//! 1087 typeName [type]                       records.ts      -> TYPE_NAMES[type] (undefined when there is none)
//! 1113 exportPdf [held, units, opts]   write.ts's exportPdf from the held drawing, see pdf_write/gather.rs
//! 1114 exportSvgParts [held, units, layerIds, warmOnly]   the svg package's exportSvgParts from the held drawing, see svg_held.rs
//! 1115 exportDxfParts [held, units, options, warmOnly]   the dxf package's exportDxfParts from the held drawing (phase 1), see dxf_held.rs
//! 1117 exportDxfPartsQueued [held, units, options, warmOnly, stop?]   1115's answer and the bodies its 3D walk met undecoded, for the editor to queue, see dxf_held.rs
//! 1116 layersPage [held, units, layerIds, scale, warmOnly, hidden, warmSample]the pdf package's layersPage (the Export EPSF and metafile page) from the held drawing, see pdf_write/gather.rs
//! 1090 objects [held, layer, units?]     model.ts's object index (slices 13g, 13h), see model_index.rs
//! 1091 info_ [held, rec, id, layer, parent, shape, m]  model.ts's info_ (slice 13g), see model_index.rs
//! 1092 indexCounts [held, units?]        builds and keeps the object index of every layer (slice 13h), see model_index.rs
//! 1471 layerObjects [heldId, units?]  every layer's walk for the object index's whole build, flat (unlisted entries and
//!        records included), see model_index.rs
//! 1093 recalcWorksheets [held, units, kept, only|null]  the session's recalculateWorksheets on the held drawing, its
//!      context built in the module (slice 14), see model_recalc.rs
//! 1183 worksheetLive [held, units, nameIndex, kept]  Model.worksheetLive on the held drawing (model_recalc.rs)
//! 1184 checkWorksheetFormula [held, text, row, col]  Model.checkWorksheetFormula on the held drawing (model_recalc.rs)
//! 1094  cornersBatch [pts, counts, frames]   buildingCorners.ts's cornersOf for a batch of elements (buildingWrite's
//!      own-frame corners and turned frames), see building_corners.rs -> [origins, cornerCounts, corners]
//! 1095 pdfIndexCounts [held, units]     builds and keeps the PDF export's index of every layer (the warm-up of exportPdf and
//!      layersPage), see pdf_write/gather.rs
//! 1096 exportPdfOnce [units, lengths, at, size, plan, opts]   exportPdf from the drawing's records in the module's room, for one call (no copy kept), see pdf_write/gather.rs
//! 1097 layersPageOnce [units, lengths, at, size, plan, layerIds, scale, hidden]   layersPage likewise (cold), see pdf_write/gather.rs
//! 1098 markerPathsMany [rows]                    markers.ts      -> Float64Array (per object: path count, then each path; markers.rs marker_paths_batch)
//! 1099: free
//! 1140 to 1149: yearExport.ts (Save for an older Vectorworks), see year_export.rs (1140 exportForYear whole, 1141 to 1144
//!   recordsForYear, fileYear, madeHeader and headerForYear as probes)
//! 1150 to 1159: mcd.ts (the MiniCAD 7 reader), see mcd.rs
//! 1160 to 1169: the last exports that had no Rust: 1160 to 1163 marionette.ts on a held drawing (marionetteNodes,
//!   marionetteNodeAt, marionetteWires, marionetteNetworks), see marionette.rs; 1164 documentScripts on a held drawing,
//!   see doc_scripts.rs; 1165 companionUnits and 1166 plainWallSize, see wall_size.rs; 1167, 1168 and 1431 the
//!   clipboard's expandClipboard (1167 the copied records' held parts found, 1168 a record put back), see clipboard.rs (clipboardHolds is 904, edit_solids.rs);
//!   1169 free
//! 1200 to 1206: units.ts (the unit labels, lengths and areas as text, and parseLength), see units_text.rs; 1440 and 1441: units.ts's batches formatLengths and formatLengthValues, see units_text.rs
//! 1220 to 1227: splice.ts (spanOfRuns, joinSpans, transformSplice, inOrder, based, sequenced, joinRuns, transformRuns), see splice.rs
//! 1290: simplify.ts (keptVertices), see simplify_kept.rs
//! 1304: simplify.ts (simplifiedRewrite: the kept record and its bounds), see simplify_record.rs
//! 1300 to 1303: meshSimplify.ts (meshTriangleCount, readMesh, meshHead, mapValues), see mesh_simplify.rs
//! 1464: radiusPolyline.ts (radiusVertices), see radius_polyline.rs
//! 1465: edit.ts's helixPoints (the helix spiral, sweep.ts), see edit_sweep.rs
//! 1466: turn3d.ts (turnPointsFlat: Rotate 3D's points carried round a turn), see turn3d.rs
//! 1474: turn3d.ts (turnedBox3D: the plan box of a turned object's triangles), see turn3d.rs
//! 1470, 1478: pointsBox.ts (rotate3d.ts selectionBox's box of a selection's triangles and edges; 1478 reads them in a room), see points_box.rs
//! 1467, 1468: wallJoin.ts (wallCrossing, wallTeeAt: the trim maths of Join Walls), see wall_join.rs
//! 1310 to 1313: lightingDevice.ts (colorOfRgb, rgbOfColor, deviceAxis, panTiltFor), see lighting_device.rs
//! 1320 to 1323 and 1433: textureEdit.ts (parseRgb, channelScale, checkShaderValue, withF64; 1433 withF64 for a list of records), see texture_edit.rs
//! 1350: drawOrder.ts (sortByDrawOrder's permutation), see draw_order.rs
//! 1370 to 1372: vwxMeasure.ts (sweepAngles, fontEntries, meshWords core), see vwx_measure.rs
//! 1360: viewObjects.ts (cameraDrawing), see view_objects.rs
//! 1380 and 1381: spaceVolume.ts (prismFaces, volumeSpan), see space_volume.rs
//! 1385 and 1386: wallLayers.ts (paler, plainWallTemplate), see wall_layers.rs
//! 1400 and 1429: dashes.ts (paperDashes, paperDashesMany), see dashes.rs
//! 1401 and 1402: simpleStair.ts (simpleStairParams, simpleStairSolid), see simple_stair.rs
//! 1403 and 1404: column2.ts (column2Params, column2Solid), see column2.rs
//! 1405 and 1406: builtins.ts (symbolDefinitionTemplate, pluginTemplate), see builtins_templates.rs
//! 1407 and 1428: helvetica.ts (helveticaWidth, helveticaWidths), see helvetica.rs
//! 1408: vwxHeaderProbe.ts (fileWords), see header_probe.rs
//! 1409: meshFile.ts (countOf), see count_words.rs
//! 1410: pointcloud.ts (cloudToMeshFile), see pointcloud_mesh.rs
//! 1442 to 1445: planClouds.ts (a cloud's plan points held in the module: hold, hit, pixels, drop), see plan_cloud.rs
//! 1411 and 1412: worksheet.ts (sheetEntriesFilled), worksheetLive.ts (isFormulaCell), see worksheet_gate.rs
//! 1413 and 1414: worksheetNew.ts (blockTemplate, blankWorksheetTemplate), see worksheet_new.rs
//! 1415: rodeoFile.ts (isRodeoName), 1416: edit.ts (growBoxFaces), 1417: fonts.ts (withFont), 1430: edit.ts (growBoxParts), see small_logic.rs
//! 1418: faces3d.ts (facesOf), see faces3d.rs
//! 1419: sourceData.ts (sourceDataProblems), see source_data.rs
//! 1420: edit.ts (flatParts), see flat_parts.rs
//! 1421 and 1422: marionette.ts (moduleReadsNodes, moduleReadsWires), see marionette_gate.rs
//! 1340, 1342, 1343: builtins.ts (symbolLibraryTemplate, worksheetImageTemplate, recordFormatTemplate), see builtins_templates.rs
//! 1280 and 1281: meshPlace.ts (flattenParts, plainFacesOk), see mesh_place_parts.rs
//! 1270 to 1272: pictureFit.ts (pictureFit, needsCanvas, pictureOpacity), see picture_fit.rs
//! 1260: resources.ts (imagePixels), see resources_image.rs
//! 1250: records.ts (uuidString), see records_guid.rs
//! 1240 to 1247: attrs.ts (drawsPen, fillPatternBits, mixByBits, shownFillColor, solidFillPatch, byClassGroups, byClassGroup, penFlags), see attrs_fields.rs
//! 1230 to 1236: space.ts (cleanRing, signedArea, perimeterOf, centroidOf, insideRing, roomSides, figuresOf), see space_rings.rs
//! 1210 to 1216: sun.ts (sunPlace, equationOfTime, sunriseSunset, dayOfYear, readHeliodonSun, heliodonFields, heliodonLight), see sun.rs
//! 1170 to 1179: rodeoFile.ts's bytes (the .rodeo container's headers, directory and listing, crc32Combine, entryName), probe-only,
//!   see rodeo_file.rs
//! 1450: wallInserts.ts's rework of a wall's plan parts (closes then cuts, one call per wall), see wall_rework.rs
//! 1460: branches' diffDocuments(a, b) (the drawing Compare: added, removed and changed units), see compare_units.rs
//! 1461: branches' readUnits(bytes), the units' summary the check compares (compare_units.rs)
//! 1462: branches' mergeDocuments(base, ours, theirs, choices), merge.ts (branch_merge.rs)
//! 1463: branches' keepOnly(bytes, keep), units.ts (branch_merge.rs)
//! 1469: units.ts's hashSpan over many spans at once (branch_merge.rs hash_spans)
//! 1473: scene3d.ts's placed (scene_place.rs)
//! 1472: units.ts's renumberNames over the copied records of a write (branch_merge.rs renumber_all)
//! 1476 holdUnits(key, bytes), 1477 dropUnits(key): the drawings writeDocument (1475) reads, kept in the module (branch_merge.rs)

pub mod affine;
pub mod edit_free;
pub mod edit_stand;
pub mod poly3d_block;
pub mod fast_map;
pub mod edit_section;
pub mod edit_geom;
pub mod edit_solids;
pub mod edit_records;
pub mod edit_walls;
pub mod edit_sweep;
pub mod attrs;
pub mod blank;
pub mod builtins;
pub mod worksheet_live;
pub mod blank_header;
pub mod bounds;
pub mod container;
pub mod decode;
pub mod dview;
pub mod fonts;
pub mod formula_ast;
pub mod formula_database;
pub mod formula_engine;
pub mod formula_names;
pub mod formula_ops;
pub mod formula_text;
pub mod formula_tokens;
pub mod geometry;
pub mod geom;
pub mod held;
pub mod held_doc;
pub mod held_lights;
pub mod hatch_lines;
pub mod holes;
pub mod index_helpers;
pub mod legacy;
pub mod legacy_doc;
pub mod legacy_2020;
pub mod text_2021;
pub mod legacy_early;
pub mod legacy_late;
pub mod legacy_mid;
pub mod legacy_probe;
pub mod legacy_read;
pub mod legacy_shapes;
pub mod markers;
pub mod mesh_origin;
pub mod model3d_solids;
pub mod picture_draw;
pub mod model3d_build;
pub mod model_doc;
pub mod model_resources;
pub mod model3d_textures;
pub mod params;
pub mod params_flat;
pub mod params_batch;
pub mod plan_lines;
pub mod records;
pub mod settings;
pub mod shadow;
pub mod snappy;
pub mod text_fill;
pub mod text_lines;
pub mod texcoords;
pub mod dataviz;
pub mod parasolid;
pub mod resources;
pub mod model_pictures;
pub mod decimate;
pub mod encode;
pub mod encode_probe;
pub mod encode_text;
pub mod encode_write;
pub mod encode_xform;
pub mod nurbs_mesh;
pub mod nurbs_surface;
pub mod xt_move;
pub mod wall_cut_plan;
pub mod wall_cut3d;
pub mod wall_rework;
pub mod texmap;
pub mod unit_size;
pub mod vwx_nurbs;
pub mod types;
pub mod wall_breaks;
pub mod jsx;
pub mod layer_view;
pub mod names;
pub mod readers;
pub mod style_records;
pub mod texture_shaders;
pub mod vwx_dimension;
pub mod column2;
pub mod simple_stair;
pub mod stories;
pub mod shape;
pub mod model3d_body;
pub mod model3d_faces;
pub mod model_layers;
pub mod model_reads;
pub mod mesh_plan_flat;
pub mod solid_plan_lines;
pub mod building_corners;
pub mod model_plan;
mod obj_build;
pub mod model_index;
pub mod model_index_plan;
pub mod model_recalc;
pub mod model_resources_list;
pub mod held_reads;
pub mod xray;
pub mod model_probe;
pub mod model_sheet;
pub mod model_tree;
pub mod model_gather;
pub mod model_viewports;
pub mod pdf_write;
pub mod dxf_write;
pub mod dxf_held;
pub mod svg_held;
pub mod svg_write;
pub mod year_export;
pub mod rodeo_file;
pub mod mcd;
pub mod marionette;
pub mod doc_scripts;
pub mod wall_size;
pub mod units_text;
pub mod sun;
pub mod splice;
pub mod space_rings;
pub mod attrs_fields;
pub mod records_guid;
pub mod resources_image;
pub mod picture_fit;
pub mod mesh_place_parts;
pub mod simplify_kept;
pub mod simplify_record;
pub mod mesh_simplify;
pub mod radius_polyline;
pub mod points_box;
pub mod scene_place;
pub mod turn3d;
pub mod wall_join;
pub mod lighting_device;
pub mod texture_edit;
pub mod draw_order;
pub mod vwx_measure;
pub mod view_objects;
pub mod space_volume;
pub mod wall_layers;
pub mod dashes;
pub mod builtins_templates;
pub mod helvetica;
pub mod header_probe;
pub mod count_words;
pub mod plan_cloud;
pub mod pointcloud_mesh;
pub mod worksheet_gate;
pub mod worksheet_new;
pub mod small_logic;
pub mod faces3d;
pub mod source_data;
pub mod flat_parts;
pub mod marionette_gate;
pub mod clipboard;
pub mod compare_units;
pub mod branch_merge;
pub mod worksheet;
pub mod worksheet_db;
pub mod worksheet_items;

use affine::{apply_affine, compose_affine};
use attrs::{draws_pen, fill_pattern_bits, mix_by_bits};
use bounds::{arc_point, shape_bounds, shown_bounds, union_bounds};
use hatch_lines::{hatch_families, hatch_strokes, HatchFamily, HatchStroke, MAX_HATCH_SEGMENTS};
use markers::{marker_paths, marker_paths_batch, MarkerPath};
use rodeo_format::{Obj, Value};
use text_fill::{text_fill_corners, text_is_filled};
use text_lines::text_baselines;
use types::{field, items, num, opt_num, Affine, Attributes, BBox, DropShadow, FillMapping, HatchFill, LineMarkers, Pt, Shape};

/// The bytes a TypeScript Uint8Array crossed as.
fn bytes_arg(input: &Value, i: usize) -> Result<&[u8], String> {
    arg(input, i).as_bytes().ok_or_else(|| format!("argument {i} is not bytes"))
}

/// A list of byte arrays (the records), as they crossed.
fn byte_list(v: &Value) -> Result<Vec<&[u8]>, String> {
    let recs = v.as_arr().ok_or_else(|| "the records are not an array".to_string())?;
    recs.iter().map(|r| r.as_bytes().ok_or_else(|| "a record is not bytes".to_string())).collect()
}

fn u32_list<'a>(v: &'a Value, what: &str) -> Result<&'a [u32], String> {
    match v {
        Value::U32s(a) => Ok(a.as_slice()),
        _ => Err(format!("{what} is not a Uint32Array")),
    }
}

fn block_obj(data: Vec<u8>, end: usize) -> Value {
    Obj::new().set("data", Value::Bytes(data)).set("end", end as f64).into()
}

fn arg(input: &Value, i: usize) -> &Value {
    input.at(i)
}

fn opt_bbox(b: Option<BBox>) -> Value {
    match b {
        Some(b) => b.to_value(),
        None => Value::Null,
    }
}

fn opt_map(v: &Value) -> Option<FillMapping> {
    match v {
        Value::Undefined | Value::Null => None,
        _ => Some(FillMapping::from_value(v)),
    }
}

fn family_value(f: &HatchFamily) -> Value {
    Obj::new()
        .set("color", f.color)
        .set("weight", f.weight)
        .set("base", f.base.to_value())
        .set("offset", f.offset.to_value())
        .set("dir", f.dir.to_value())
        .set("period", f.period)
        .set("on", f.on)
        .into()
}

fn segments_value(segments: &[[Pt; 2]]) -> Value {
    Value::Arr(segments.iter().map(|[a, b]| Value::Arr(vec![a.to_value(), b.to_value()])).collect())
}

fn marker_value(p: &MarkerPath) -> Value {
    match p {
        MarkerPath::Polygon { points } => Obj::new().set("kind", "polygon").set("points", Value::Arr(points.iter().map(|q| q.to_value()).collect())).into(),
        MarkerPath::Circle { center, r } => Obj::new().set("kind", "circle").set("center", center.to_value()).set("r", *r).into(),
        MarkerPath::Segment { a, b } => Obj::new().set("kind", "segment").set("a", a.to_value()).set("b", b.to_value()).into(),
    }
}

fn rings_of(v: &Value) -> Vec<Vec<Pt>> {
    items(v).iter().map(|r| items(r).iter().map(Pt::from_value).collect()).collect()
}

/// The module's operations, for @rodeo.build/format's wasm.ts: see the list above.
///
/// A module compiles each function the first time it runs, as a whole, so the dispatch below is kept small: an
/// operation that goes straight to its own module (1160 to 1163, marionette.rs) compiles only this, not every arm of
/// `call_arms` (about 11 KB of Liftoff code, 2026-12-16).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    if (1160..=1163).contains(&op) {
        return marionette::call(op, &input);
    }
    call_arms(op, input)
}

/// The operations other than marionette's four (see `call`).
#[inline(never)]
fn call_arms(op: u32, input: Value) -> Result<Value, String> {
    if (60..=90).contains(&op) {
        return legacy_probe::call(op, &input);
    }
    let out = match op {
        0 => {
            let c = Pt::from_value(arg(&input, 0));
            arc_point(c, num(arg(&input, 1)), num(arg(&input, 2)), num(arg(&input, 3))).to_value()
        }
        1 => opt_bbox(shape_bounds(&Shape::from_value(arg(&input, 0)))),
        2 => {
            let shape = Shape::from_value(arg(&input, 0));
            let clip = match arg(&input, 1) {
                Value::Undefined | Value::Null => None,
                c => Some(BBox::from_value(c)),
            };
            opt_bbox(shown_bounds(&shape, clip))
        }
        3 => {
            let boxes: Vec<BBox> = items(arg(&input, 0)).iter().map(BBox::from_value).collect();
            opt_bbox(union_bounds(&boxes))
        }
        4 => apply_affine(&Affine::from_value(arg(&input, 0)), Pt::from_value(arg(&input, 1))).to_value(),
        5 => compose_affine(&Affine::from_value(arg(&input, 0)), &Affine::from_value(arg(&input, 1))).to_value(),
        6 => {
            let a = match arg(&input, 0) {
                Value::Undefined | Value::Null => None,
                v => Some(Attributes::from_value(v)),
            };
            Value::Bool(draws_pen(a.as_ref()))
        }
        7 => match fill_pattern_bits(num(arg(&input, 0))) {
            Some(bits) => Value::Nums(bits),
            None => Value::Null,
        },
        8 => {
            let bits = arg(&input, 2).nums().ok_or("mixByBits: bits are not numbers")?;
            Value::Str(mix_by_bits(arg(&input, 0).as_str().unwrap_or(""), arg(&input, 1).as_str().unwrap_or(""), &bits)?)
        }
        9 => {
            let hatch = HatchFill::from_value(arg(&input, 0));
            let map = opt_map(arg(&input, 1));
            let b = BBox::from_value(arg(&input, 2));
            Value::Arr(hatch_families(&hatch, map.as_ref(), &b, num(arg(&input, 3))).iter().map(family_value).collect())
        }
        10 => {
            let hatch = HatchFill::from_value(arg(&input, 0));
            let map = opt_map(arg(&input, 1));
            let rings = rings_of(arg(&input, 2));
            let refs: Vec<&[Pt]> = rings.iter().map(|r| r.as_slice()).collect();
            let max = opt_num(arg(&input, 4)).unwrap_or(MAX_HATCH_SEGMENTS);
            let strokes: Vec<HatchStroke> = hatch_strokes(&hatch, map.as_ref(), &refs, num(arg(&input, 3)), max);
            Value::Arr(
                strokes
                    .iter()
                    .map(|s| {
                        Obj::new()
                            .set("family", family_value(&s.family))
                            .set("segments", segments_value(&s.segments))
                            .set("capped", s.capped)
                            .into()
                    })
                    .collect(),
            )
        }
        11 => {
            let shape = Shape::from_value(arg(&input, 0));
            let markers = LineMarkers::from_value(arg(&input, 1));
            Value::Arr(marker_paths(&shape, &markers, num(arg(&input, 2))).iter().map(marker_value).collect())
        }
        1098 => {
            let rows = arg(&input, 0).nums().unwrap_or_default();
            Value::F64s(marker_paths_batch(&rows))
        }
        12 => match text_baselines(&Shape::from_value(arg(&input, 0))) {
            Some(t) => Obj::new()
                .set("size", t.size)
                .set("angle", t.angle)
                .set("hAlign", t.h_align)
                .set(
                    "lines",
                    Value::Arr(t.lines.iter().map(|l| Obj::new().set("text", l.text.as_str()).set("at", l.at.to_value()).into()).collect()),
                )
                .into(),
            None => Value::Null,
        },
        13 => match text_fill_corners(&Shape::from_value(arg(&input, 0))) {
            Some(c) => Value::Arr(c.iter().map(|p| p.to_value()).collect()),
            None => Value::Null,
        },
        14 => {
            let nested = matches!(arg(&input, 1), Value::Bool(true));
            Value::Bool(text_is_filled(num(arg(&input, 0)), nested))
        }
        15 => shadow::shadow_offset(&DropShadow::from_value(arg(&input, 0)), num(arg(&input, 1))).to_value(),
        16 => {
            let obj = arg(&input, 0);
            let lines = match field(obj, "planLines") {
                Value::Undefined => None,
                v => Some(v.nums().ok_or("planLines are not numbers")?),
            };
            let place = match field(obj, "planPlace") {
                Value::Undefined | Value::Null => None,
                p => Some(Affine::from_value(p)),
            };
            match plan_lines::placed_plan_lines(lines.as_deref(), place.as_ref()) {
                Some(v) => Value::F64s(v),
                None => Value::Undefined,
            }
        }
        17 => {
            let name = match arg(&input, 0) {
                Value::Str(s) => Some(s.as_str()),
                _ => None,
            };
            Value::Bool(fonts::is_narrow_font(name))
        }
        18 => Value::Bool(holes::is_hole_of(arg(&input, 0), arg(&input, 1))),
        19 => Value::Arr(holes::holes_of(arg(&input, 0), arg(&input, 1))),
        20 => holes::children_by_parent(arg(&input, 0)),
        21 => Shape::from_value(arg(&input, 0)).to_value(),
        40 => {
            let (data, end) = snappy::decompress(bytes_arg(&input, 0)?, num(arg(&input, 1)) as usize)?;
            block_obj(data, end)
        }
        41 => {
            let (size, start) = snappy::block_length(bytes_arg(&input, 0)?, num(arg(&input, 1)) as usize)?;
            Obj::new().set("size", size).set("start", start as f64).into()
        }
        42 => {
            let size = num(arg(&input, 2));
            if size > snappy::MAX_BLOCK {
                return Err(rodeo_format::wasm::to_typescript("a block longer than 2 GB is the TypeScript's to allocate"));
            }
            let mut out = Vec::with_capacity(size as usize);
            let end = snappy::decode_into(bytes_arg(&input, 0)?, num(arg(&input, 1)) as usize, size as usize, &mut out)?;
            block_obj(out, end)
        }
        43 => Value::Bytes(snappy::compress(bytes_arg(&input, 0)?)),
        44 => Value::Bytes(container::inflate_chunks(bytes_arg(&input, 0)?, num(arg(&input, 1)), num(arg(&input, 2)))?),
        45 => Value::Bytes(container::deflate_chunks(bytes_arg(&input, 0)?)),
        46 => {
            let head = container::read_head(bytes_arg(&input, 0)?, num(arg(&input, 1)))?;
            Obj::new()
                .set("body", head.body)
                .set("createdWith", head.created_with)
                .set("savedWith", head.saved_with)
                .set("build", head.build as f64)
                .set("sized", head.sized)
                .into()
        }
        47 => Value::Bool(container::has_signature(bytes_arg(&input, 0)?)),
        48 => Value::Str(container::find_units(bytes_arg(&input, 0)?)),
        49 => container::read_container(bytes_arg(&input, 0)?)?,
        50 => Value::F64s(records::record_sizes(bytes_arg(&input, 0)?)?),
        51 => {
            let lo = u32_list(arg(&input, 0), "the owners' low halves")?;
            let hi = u32_list(arg(&input, 1), "the owners' high halves")?;
            let kind = u32_list(arg(&input, 2), "the kinds")?;
            if lo.len() != hi.len() || lo.len() != kind.len() {
                return Err("treeParents: the lists differ in length".to_string());
            }
            Value::I32s(records::tree_parents(lo, hi, kind))
        }
        52 => Value::Bytes(records::join_records(&byte_list(arg(&input, 0))?)?),
        53 => Value::Bytes(container::write_container(bytes_arg(&input, 0)?, bytes_arg(&input, 1)?)?),
        100..=159 => geom::call(op, &input)?,
        260..=279 => return worksheet::call(op, &input),
        280..=299 => return worksheet_db::call(op, &input),
        300..=339 => return worksheet_items::call(op, &input),
        340..=419 => return formula_ops::call(op, &input),
        160..=199 => return decode::call(op, input),
        200..=236 => return geometry::call(op, input),
        420..=499 => return encode_probe::call(op, &input),
        500..=599 | 1432 => return readers::call(op, &input),
        700..=719 => return held_doc::call(op, input),
        650..=699 => return model3d_solids::call(op, &input),
        600..=649 => return model3d_body::call(op, &input),
        720..=779 => return model3d_textures::call(op, &input),
        780..=839 => return model_probe::call(op, &input),
        1080..=1089 => return index_helpers::call(op, &input),
        1090..=1092 | 1471 => return model_index::call(op, &input),
        1093 | 1183 | 1184 => return model_recalc::call(op, &input),
        1094 => return building_corners::call(&input),
        1095 => return pdf_write::gather::pdf_index_counts_op(&input),
        1118 => return mesh_plan_flat::call(&input),
        1119 => return params_flat::call_flat(&input),
        1120 => return params_batch::call_batch(&input),
        940..=999 => return model3d_build::call(op, &input),
        869..=874 | 1465 => return edit_sweep::call(op, &input),
        875..=909 => return edit_solids::call(op, &input),
        920..=925 => return edit_stand::call(op, &input),
        926 | 927 => return poly3d_block::call(op, &input),
        917..=918 => return edit_section::call(op, &input),
        910..=916 | 919 => return edit_free::call(op, &input),
        862..=868 => return edit_walls::call(op, &input),
        851..=861 => return edit_records::call(op, &input),
        840..=850 => return edit_geom::call(op, &input),
        1040..=1079 => return worksheet_live::call(op, &input),
        1140..=1149 => return year_export::call(op, &input),
        1170..=1179 => return rodeo_file::call(op, &input),
        1150..=1159 => return mcd::call(op, &input),
        1164 => return doc_scripts::call(op, &input),
        1165 | 1166 => return wall_size::call(op, &input),
        1167 | 1168 | 1431 => return clipboard::call(op, &input),
        1102..=1109 => return model_gather::call(op, &input),
        1110..=1112 | 1121..=1123 | 1134 => return model_resources_list::call(op, &input),
        1113 => return pdf_write::gather::export_op(&input),
        1114 => return svg_held::export_op(&input),
        1115 => return dxf_held::export_op(&input),
        1116 => return pdf_write::gather::layers_page_op(&input),
        1096 => return pdf_write::gather::export_once_op(&input),
        1097 => return pdf_write::gather::layers_page_once_op(&input),
        1117 => return dxf_held::export_queued_op(&input),
        1124..=1133 | 1135 => return held_reads::call(op, &input),
        1136 => return xray::call(op, &input),
        1180..=1182 | 1185 => return model_reads::call(op, &input),
        1100..=1139 => return model_viewports::call(op, &input),
        1000..=1039 => return builtins::call(op, &input),
        1200..=1206 | 1440 | 1441 => return units_text::call(op, &input),
        1210..=1216 => return sun::call(op, &input),
        1220..=1227 => return splice::call(op, &input),
        1230..=1236 => return space_rings::call(op, &input),
        1240..=1247 => return attrs_fields::call(op, &input),
        1250 => return records_guid::call(op, &input),
        1260 => return resources_image::call(op, &input),
        1270..=1272 => return picture_fit::call(op, &input),
        1280 | 1281 => return mesh_place_parts::call(op, &input),
        1290 => return simplify_kept::call(op, &input),
        1304 => return simplify_record::call(op, &input),
        1300..=1303 => return mesh_simplify::call(op, &input),
        1310..=1313 => return lighting_device::call(op, &input),
        1320..=1323 | 1433 => return texture_edit::call(op, &input),
        1350 => return draw_order::call(op, &input),
        1370 | 1371 | 1372 => return vwx_measure::call(op, &input),
        1360 => return view_objects::call(op, &input),
        1380 | 1381 => return space_volume::call(op, &input),
        1385 | 1386 => return wall_layers::call(op, &input),
        1400 | 1429 => return dashes::call(op, &input),
        1401 | 1402 => return simple_stair::call(op, &input),
        1403 | 1404 => return column2::call(op, &input),
        1407 | 1428 => return helvetica::call(op, &input),
        1408 => return header_probe::call(op, &input),
        1409 => return count_words::call(op, &input),
        1410 => return pointcloud_mesh::call(op, &input),
        1411 | 1412 => return worksheet_gate::call(op, &input),
        1413 | 1414 => return worksheet_new::call(op, &input),
        1415..=1417 | 1430 => return small_logic::call(op, &input),
        1418 => return faces3d::call(op, &input),
        1419 => return source_data::call(op, &input),
        1420 => return flat_parts::call(op, &input),
        1421 | 1422 => return marionette_gate::call(op, &input),
        1405 | 1406 => return builtins_templates::call(op, &input),
        1423 => return legacy_read::call(op, &input),
        1424..=1426 => return picture_draw::call(op, &input),
        1427 => return mesh_origin::call(op, &input),
        1340 | 1342 | 1343 => return builtins_templates::call(op, &input),
        1450 => return wall_rework::call(op, &input),
        1460 | 1461 => return compare_units::call(op, &input),
        1462 | 1463 | 1469 | 1472 | 1475 | 1476 | 1477 => return branch_merge::call(op, &input),
        1464 => return radius_polyline::call(op, &input),
        1466 | 1474 => return turn3d::call(op, &input),
        1470 | 1478 => return points_box::call(op, &input),
        1442..=1445 => return plan_cloud::call(op, &input),
        1473 => return scene_place::call(op, &input),
        1467 | 1468 => return wall_join::call(op, &input),
        _ => return Err(format!("no operation {op}")),
    };
    Ok(out)
}

/// The fast lane (see rodeo_format's exports): mitreCuts (846) and polylineOutline (236), the same maths as their
/// general calls. Other ops answer false, and the TypeScript runs its own body.
pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match op {
        846 => edit_geom::fast_mitre(input, out),
        236 => geometry::fast_outline(input, out),
        870 => edit_sweep::fast_path_frames(input, out),
        1464 => radius_polyline::fast_radius(input, out),
        _ => false,
    }
}

rodeo_format::exports!(call, fast);
