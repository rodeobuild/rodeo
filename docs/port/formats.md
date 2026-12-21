# File formats (readers and writers)

Claimed by: worktree-agent-ae1b254569ecf543d
Paths: `web/packages`
Crates: every format package has its own crate (`npx tsx scripts/rust.ts check` lists them: 79 modules).

## Brief

The format side is mostly in Rust: every format package has a module built from its crate, and an audit of the 383
public functions found 247 routed, 68 with checked Rust that isn't used (most measured slower) and 68 TypeScript only,
nearly all third-party engine work. What's left that pays is the Vectorworks model work on open, import and save (the
lines below, from the profile of the editor's flows). Function by function detail: [RUST-COVERAGE.md](../../web/packages/RUST-COVERAGE.md);
byte by byte decoding: [docs/formats/](../formats/README.md). Paths here are package code, so the unsurveyed count
doesn't apply.

## Items

- [ ] ⬜ **Records attached on import** — `web/packages/vwx/src/edit.ts` — — — — attachRecords: 58 ms of an 18 MB IFC import (the profile's 4th TypeScript hot spot); no Rust yet; flat answer for the records
- [ ] 🟡 **Record type lookups** — `web/packages/vwx/src/records.ts` — — — — `get type`: 56 ms over six flows. Done in TypeScript (no Rust): records.ts typesOf (flat Uint8Array per Chunked list, rebuilt after a type change via kindRevision), findRecOfType and filterRecsOfType; 30 recChunks scans in edit.ts and model.ts converted; checked by `web/packages/vwx/src/recordTypes.check.ts` (0 differences over 7.5M positions and 100k scans); the type-filter scan is about 2.7 times faster (floor plan 11.2 to 4.3 ms, 35,142 records). Left: about 53 `.find/.filter((x) => x.type ===)` on roots, layerRecs and children in edit.ts, and the `||` / `!==` forms
- [x] ✅ **Model walk** — `web/packages/vwx/src/model.ts` — vwx `web/packages/vwx/rust/src/model_index.rs` (op 1471 layerObjects, the walk with unlisted entries and records) — `web/packages/vwx/src/objectIndexBuildWasm.check.ts` — the visit of the whole build (indexSource's visitor) runs in the module when the held copy is open: 127 whole builds of the public samples, blank drawings and 100 seeded edits compared to the bit, 0 differences, 0 handed back; the TypeScript walk stays as the fallback. Weak point: see Object index
- [x] ✅ **Object index** — `web/packages/vwx/src/objectIndex.ts` — vwx `web/packages/vwx/rust/src/model_index.rs` (op 1471 layerObjects; 1090/1092 unchanged) — `web/packages/vwx/src/objectIndexBuildWasm.check.ts` — the whole build fills its lists, lookups, records, parts and class counts from the module's flat arrays (objectIndex.ts moduleLayersFor), validated per layer (id, records) with the TypeScript walk as fallback. Only when the held copy is open (Model.moduleLayers, which reads this.mirror and does not open one). Checked: 127 whole builds, 40,660 objects, 0 differences; largest public sample 0.7 ms TypeScript against 0.5 ms module-filled (warm, best of three; the module's walk alone 0.5 ms, so the TypeScript side is nearly all the build's cost)
- [ ] ⬜ **Record splicing** — `web/packages/vwx/src/model.ts` — — — — splicedRecs: 44 ms over four flows; a flat splice on a Vec of records
- [ ] ⬜ **Object info** — `web/packages/vwx/src/model.ts` — — — — info_: 41 ms over five flows; port, or cache per object in the held model
- [ ] 🟠 **Export PDF** — `web/packages/pdf/src/index.ts` — vwx op 1113 (held copy) — `web/packages/pdf/src/pdfHeldExport.check.ts` — routed once the dialog's warm-up has run; the cold total (warm-up plus first export) still loses at 100 and at 100,000+ objects; a typed PDF index is the lever. Cold path (checked 2026-12-21): with no copy open (no dialog warm-up) exportPdfHeld sends warmOnly, the module answers null, and write.ts's drawPdf and writePdfTs make the file. Routing that cold is not a call-site change: the export would open the copy and build the index in its own call, which measured 40 to 110% slower on small sheets (vwx model.ts, 2026-12-15) and 430 to 570 ms on 100,000 objects (write.ts warmExportPdf), so it stays TypeScript cold. Left: a typed PDF index, or a cheaper index build in the module, then route cold
- [ ] 🟠 **PDF layers page** — `web/packages/pdf/src/index.ts` — vwx op 1116 — `web/packages/pdf/src/layersPageHeld.check.ts` — same warm-up story as Export PDF; cold (no copy open) layersPageHeld answers undefined (warmOnly), so layersPage in write.ts draws the page in TypeScript; routing it cold opens the copy per call, the same measured loss, so left (checked 2026-12-21)
- [x] ✅ **Rust kept for checks only** — `web/packages/RUST-COVERAGE.md` — 68 functions — `web/packages/rvm/src/rvmWasm.check.ts`, `web/packages/ac3d/src/ac3dWasm.check.ts`, `web/packages/directx/src/directxWasm.check.ts`, `web/packages/off/src/offWasm.check.ts`, `web/packages/houdini/src/houdiniWasm.check.ts`, `web/packages/blend/src/blendWasm.check.ts`, `web/packages/collada/src/colladaWasm.check.ts`, `web/packages/usd/src/usdWasm.check.ts`, `web/packages/fbx/src/fbxWasm.check.ts`, `web/packages/citygml/src/citygmlWasm.check.ts`, `web/packages/cityjson/src/cityjsonWasm.check.ts` — — checked to the bit and measured slower than the TypeScript (allplan, citygml, rvt, shapefile, worksheet and others); their rows give the numbers; revisit once the crossings are cheaper. Routed 2026-12-21 (parity, TS bodies kept): shapefile projectionFile (op 11), gdtf plainName (op 5), rvt isRevitBytes directory case (op 64), jt jtUnitFactorMm (op 6); redraw's pen and pattern tests too (docs/port/redraw.md). Routed 2026-12-21 (parity, TS bodies kept, timings in each commit): codecs dibBitsOffset, encodeParts, imageMime, readCompoundFile; gdtf gdtfDate; worksheet csvSeparator and decodeText. Covered by a routed reader (RUST-COVERAGE.md rows): allplan allplanModel, categoryOf, elementType (parseAllplan op 0); citygml newell and triangulate (parseCityGml op 0, parseCityJson op 3); ifc ifcGuid (its random path is ifcGuidWith, op 101); worksheet cellOf and isPlainNumber (op 22 and op 23; the TypeScript runs below the cold 30,000-character gate). Routed 2026-12-21 (route8, one commit per package): format decodeLatin1 as step op 57, dxf op 70 and dwg op 6 (each package's own op over format's text.rs; step's schemaNote, IGES wire and empties, dxf's code page scan, windows-1252 decoder and proxy texts, dwg's WINDOWS_1252, dwgOld and file names; gated at 4 KB, ties or near ties; checks stepLatin1Wasm, dxfLatin1Wasm, dwgLatin1Wasm); svg gradientPaint's element as svg op 45 (paint.rs; the state stays in TypeScript; svgGradientWasm.check.ts, 6,013 inputs); dwg Bits and jt censusJt marked on their rows (glue of the TypeScript fallback below dwgRoutes' gate, no production caller). Resolved 2026-12-21 (route9, no code change; ✅ because every row is routed, covered by a routed reader or has no production caller): format triangulate runs in Rust inside the routed readers of rvm, ac3d, directx, off and houdini; format treeTop runs in Rust inside the routed readers of blend, collada and usd, and fbx, citygml and cityjson build the same top in their own Rust (their TypeScript treeTop calls are fallbacks only). The premise in the earlier note (callers in step, dwg and dxf) was wrong, as the rows in RUST-COVERAGE.md now say. third-party engines are not in this list
- [ ] ➖ **Third-party engines** — `web/packages/RUST-COVERAGE.md` — — — — rhino3dm, web-ifc, OpenCascade (STEP, IGES, BREP, ACIS, FCStd), cadmpeg, openskp, cadkit (DGN V8), rvt-rs, laz-perf; the packages' own steps around them are routed where it pays
- [x] ✅ **Format modules** — `web/packages/RUST.md` — 79 modules — `web/packages/vwx/src/vwxEditWasm.check.ts` — every format package reads and writes through its module, each with its own `*Wasm.check.ts`; 247 of 383 public functions routed
- [x] ✅ **Mesh simplify records** — `web/packages/vwx/src/meshSimplify.ts` — vwx ops 1301 readMesh, 1302 meshHead, 1303 mapValues (`web/packages/vwx/rust/src/mesh_simplify.rs`) — `web/packages/vwx/src/meshReadWasm.check.ts` — the mesh read (points, corners, UV map values and carried values), the simplified mesh's vertex records and bounds, and the rewritten map's normals, (u, v) and per-face values are Rust; 4,000 made-up meshes (27,417 faces, 34,560 vertices), 0 differences, 1,334 run end to end under the module (217 simplified); the records glue (headers, guids, directories, face records) stays TypeScript. Warm, 20,000 vertices and 40,000 faces: read 4.2 ms TypeScript against 5.4 module (Weak points), head 1.0 against 0.2. Found by the 2026-12-21 survey, ported 2026-12-21

- [x] ✅ **Wall join** — `web/packages/vwx/src/wallJoin.ts` — vwx `web/packages/vwx/rust/src/wall_join.rs` (ops 1467 wallCrossing, 1468 wallTeeAt) — `web/packages/vwx/src/wallJoinWasm.check.ts` — the trim maths of joinWallPair (L, T, X and no-trim) and teeWall is routed: 20,004 crossings and 20,002 tees compared to the bit, 0 differences, 0 handed over. The mitre cuts are routed too (mitreCuts.ts, op 846, the Rust in edit_geom.rs: mitreCutsWasm.check.ts, 20,000 made-up corners, 1,805 mitred, 0 differences; vwxEditWasm.check.ts's 846 rows compare with mitreCutsTs now). What is left is only TypeScript by nature: the throws, the wall records and the placeWall/commit calls in edit.ts (the done line is the maths, which is all the module has). Weak point: a routed call costs 0.81 µs against 0.012 µs TypeScript on a two-line trim; a join is one call, so here the module is for parity, not speed. Found by the 2026-12-21 survey

## Weak points

- Wall join, mitre cuts (mitreCuts.ts, op 846): 21.4 ms TypeScript against 41.6 ms routed for 20,000 made-up corners (warm, best of three). The module call costs more than the maths it replaces; kept routed for parity.

- vwx op 737 (partUvs) differs from the TypeScript on a flipped-record mutation of a version sample (vwxModel3dTexturesWasm.check.ts, 14 failures, e.g. part 3's first u 1.5628… against 2.4467…); found 2026-12-21, fails the same on 823712f93, not yet looked into.
- Vectorworks open of a 50 MB file: 560 ms wall, 267 of it TypeScript, 109 in the module (2026-12-15 profile in
  RUST-COVERAGE.md); the hot spots above are most of the TypeScript.
- Export PDF and DXF: the first export on a fresh page waits for the dialog's warm-up (the held copy and object index,
  70 to 112 ms on a 50 MB drawing).
- Export PDF cold (2026-12-21, `pdfHeldExport.check.ts` timing and a made-up run of 100, 10,000 and 100,000 text and line
  objects, best of 3, copy opened per run): exportPdf in TypeScript with its index built against the module cold (copy and
  index made on the call) and warm. 100 objects: 0.56 to 0.87 ms TypeScript, 0.64 to 0.67 cold, 0.22 to 0.25 warm (a tie).
  10,000: 25 to 36 ms TypeScript, 14 to 26 cold, 6 to 7 warm. 100,000: 170 to 219 ms TypeScript, 114 to 303 cold, 58 to 62
  warm (the check's own run: 219 TypeScript, 114 cold, 62 warm; the other runs had the cold side slower). Real samples are
  the other way: the largest public sample exports in 0.7 ms TypeScript and 4.4 ms cold (copy and index on the call).
  Layer pages (`layersPage`) the same shape: 100 objects 0.71 TypeScript, 0.66 cold; 10,000 25.5, 12.9; 100,000 205, 304.
  Lever: the copy open and the index build are vwx's (op 1092, model_index.rs; the gate `warmOnly` in vwx model.ts), so a
  pdf-side change cannot make cold win on real sheets; cold routing stays off until the copy opens cheaper.
- Record type lookups (line 1, partly done): the flat type array (records.ts typesOf) is built on the second scan of a list and kept per Chunked list; a type change (rekey) invalidates all of them. Built on a list scanned once it would cost more than it saves, so single scans stay on the getter. Not in Rust.
  Node micro-benchmark over 147,423 Rec objects, 50 passes: `rec.type` 45 to 49 ms, a flat Uint8Array of the types
  5.7 to 7.0 ms (about 8 times per read). The lever is real, but the flat array must be kept per record list
  (keyed on the revision) and about 72 whole-list scans (`recChunks.find/filter` by type in edit.ts) rewritten to
  read it by index. Not done.
- Record splicing (line 3, not ported): splicedRecs already splices flat on its fallback path (`flat.concat`,
  `Chunked.of`); the rest is a WeakMap from each record's data array to its Rec, keyed on JavaScript identity, which
  Rust cannot hold.
- Object info (line 4, not ported): info_ builds one ObjectInfo object per record; the objects are the cost (RUST.md:
  objects cost what the TypeScript spends making them). Caching per Rec would need invalidation on names, classes,
  layers and the matrix. Not done.
- Records attached on import (line 2, not ported): the Rust batch (op 1120) already writes the values; the 58 ms left
  is the per-object Rec lookups, children scans and plan calls in edit.ts attachRecords. Not done.
- Object index and model walk (lines 4 and 5, ✅): the whole build walk runs in the module (op 1471) and fills the TypeScript structures from flat arrays; the lists, lookups and class counts are still built in TypeScript (objectIndex.ts whole, the adder). Only with the held copy open (warm-up opens it; a cold drawing walks in TypeScript). Measured 2026-12-21 on the largest public sample: 0.7 ms TypeScript whole build against 0.5 ms module-filled, warm, best of three. Kept routed for parity; a lever is to build the per-id lookups in Rust too.

- Worksheet text decode (routed 2026-12-21 with no gate, parity first): readWorksheetFile now decodes every text file in worksheet op 4 and finds a CSV's separator in op 3, so its unwarmed first call loses below its own 30,000-character gate (10 rows: 1.64 ms against 0.51 TypeScript; 400 rows: 2.81 against 1.90). Warmed (the editor warms worksheet when a CSV dialog opens) it wins (0.29 to 0.59 ms). worksheetRoute.check.ts logs these as weak points and still fails a warmed loss.

- Mesh simplify records (line 2, ported): readMesh (op 1301) hands 40,000 face records across as separate Bytes, which costs more than the read: 5.4 ms module against 4.2 TypeScript at 20,000 vertices and 40,000 faces (warm, 5 runs). The head (op 1302) is 4 to 5 times faster. A lever: one concatenated Uint8Array with the face offsets, not a list of Bytes. Not done.

## Notes

The Vectorworks and Archicad decoders move slice by slice in [docs/formats/vwx.md](../formats/vwx.md) and
[docs/formats/pln.md](../formats/pln.md).
