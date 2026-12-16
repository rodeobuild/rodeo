# Rust coverage of the packages' public functions

Which public functions of the format packages run in Rust, which have Rust that the TypeScript doesn't call, and which
run only in TypeScript, export by export, as of 2026-12-12. vwx and archicad are left out: their ports are tracked slice
by slice in their own ledgers ([docs/formats/vwx.md](../../docs/formats/vwx.md),
[docs/formats/pln.md](../../docs/formats/pln.md); its whole-file building, archicad.wasm operation 464, is routed for
files of 32 to 128 MB since 2026-12-14, Next 18). [RUST.md](RUST.md) has the porting rules.

## How it was made

Every value each package's `src/index.ts` exports that does work: the `*Spec` constants and the `wasm` slot are left out,
and so are one-line re-exports of values. For each export we followed what it reaches in its own package, and read the
code to settle what a name-matching map gets wrong. That map counts pdf's fax, JBIG2 and JPX decoders and vwx's
container as uncovered, misses an engine passed in as a loader, and can't see a route behind a size gate.

- **routed**: its work goes to the package's module (`wasm.call` / `wasm.strict`, falling back on `NO_WASM`), always or
  behind a gate the Notes name. "partly" means a large share stays in TypeScript or in a third-party engine.
- **rust, not routed**: the crate has an operation doing the same work, bit-identical and checked, but the
  TypeScript doesn't call it outside its check. Most of these were measured slower; see below.
- **TypeScript only**: no operation does this work.
- **Pure**: bytes or plain values in, plain values out. That means no Session or EditSession, no DOM, and no
  third-party WebAssembly engine: rhino3dm, web-ifc, occt-import-js, cadmpeg, openskp, cadkit, rvt-rs or laz-perf,
  whether imported or passed in. Plain JavaScript libraries (earcut, polygon-clipping) are named but don't count
  against it.

## What it found

383 exports in 67 packages: 247 routed, 68 with Rust that isn't routed, 68 TypeScript only (as first audited). Since then (2026-12-12): the IFC, glTF, KML, STEP and IGES writers are routed behind size gates (the crossing itself made faster with the same bytes: RUST.md rule 6), and twelve of the TypeScript-only functions have Rust twins checked to the bit, all probe-only on measurement (allplan, citygml, rvt, shapefile, worksheet; their rows give the numbers).

**Nothing pure and TypeScript-only is left whose port would speed up the editor.** The TypeScript-only exports are of
four kinds:

- **Engine work.** These aren't pure: rhino's `export3dm` and `parse3dm` run through rhino3dm, ifc's `parseIfc` through
  web-ifc, the step, iges, brep, acis and fcstd meshing through OpenCascade, mcad through cadmpeg and OpenCascade, skp
  through openskp, dgn V8 through cadkit, rvt's model through rvt-rs, and las's LAZ through laz-perf. The packages' own
  steps around those engines are already routed where it pays: rhino 0–3, 42, 48; ifc 30, 31; step 0, 1, 55; rvt 2–4,
  45; mcad 0, 3.
- **Fallback-only readers.** These run only when no module is in use, because the routed parser does the same work:
  maya `buildMayaModel` (op 2 since 2026-12-14, probe-only; it stays TypeScript, since the scene crossing costs more),
  allplan `allplanModel`, and jt `readTriStripJt8`. sh3d `yUpModel` is routed (op 2, from 10,000 triangles, in
  formatWarm's warm-up; below that the TypeScript). (fbx's `fbxRecords`, maya's `mayaSceneOf` and jt's `readJtFile` were
  ones; since 2026-12-14 they are routed behind gates, fbx op 2, maya op 1 and jt op 4, and jt's census and unit lookup
  have Rust that loses: their rows.)
- **Light loops that would lose to the copy in.** These do less work than the copy into the module would cost:
  collada `colladaModelOf` (the model op 4 writes
  from; op 5 since 2026-12-14, probe-only), and the adapters over a routed result, vox `modelOf` and ply `plyFromWasm`.
- **Tiny helpers and sniffs.** These are the header checks, lookups and constants. One of them, rvt's `isRevitBytes`,
  scans an OLE file byte by byte for "BasicFileInfo", but only in the headless converter's sniff of a file whose name
  names no format (`src/convert/read.ts`), so it never runs on the editor's open.

**Kept in TypeScript on measurement** (the Rust is checked to the bit and kept for Rust programs and the checks):

| Export | Op | Measured |
|---|---|---|
| pdf `exportPdf` | 202, 210 | the writer 4.1 ms against 0.43 on a 100,000-object page; the drawing no faster than the TypeScript after 61.5 MB of copy-in. Profiled 2026-12-12 (200,000 made-up objects): op 210 takes 1,003 ms against the TypeScript drawing's 620, of which 270 encode its 38 MB input and about 130 decode it; the Rust drawing itself is about 486 against drawItems' 544. Halving it still leaves the module path about 800 ms against 718, so the fix is a gather in Rust from the held drawing, not this crate. Op 202 should run in the same call as 210, never alone (97 ms against 4). The gather in Rust was then measured and not built (2026-12-12): on 100,000 made-up rectangles a TypeScript export takes 245 ms warm, of which the gather is about 50 and drawItems about 200, so even a free gather and crossing would save about 75 ms, less a second mirror of the records in pdf.wasm and 10.7 MB of content streams crossing out. The lever is drawItems in TypeScript. Re-run 2026-12-12: the largest drawn sample 8.0 ms against 4.0, and 100,000 made-up objects 340 against 178 (warm). Then (2026-12-12) write_draw.rs writes every item's operators into one buffer (Lines, the characters join gives) in place of a string per operator: the module's drawing of the 100,000 objects about 60 ms against drawPagesTs' 143 (it was about 115); op 210 214 against 143 with its 153 ms of input. What is left is the input: the next slice gathers in Rust from the held drawing, with nothing crossing in. Then (2026-12-13) the gather went into Rust from the held drawing: the writer moved into the vwx crate (vwx/rust/src/pdf_write, pdf.wasm re-exporting it) and vwx.wasm's operation 1113 gathers, draws and writes the file in one call from its own copy of the drawing (pdf_write/gather.rs), with nothing crossing in. Warm (its object index built): 100,000 made-up objects 122 ms against 195, the samples and made-up drawings from 300 objects 1.03 to 2.4 times faster, under 50 objects up to 0.01 ms slower. Cold (an edit drops the module's whole Doc, index included) 243 against 195, as building the index costs about 178 ms at 100,000 objects while the editor keeps the TypeScript's patched. So exportPdf goes to the module only with its index built and at least 300 objects (HELD_MIN_OBJECTS); the lever for the cold case is an object index in Rust that follows edits as objectIndex.ts's patch does. Then (2026-12-13) the module's index follows edits: held_doc.rs keeps it across a change to the records and model_index.rs patches it where the change was, as objectIndex.ts's patch does (vwxIndexPatchWasm.check.ts: 5,007 layer lists after seeded edits the same as built whole, 946 patched at 0.38 ms). Right after moving two of the 100,000 objects the export takes 126 ms against the TypeScript's 218, its index patched in 9 ms where building it took 103. exportPdf now goes to the module when its index is built or patchable (an edit to objects inside one layer); an edit to a class, a layer, a symbol definition or a worksheet, and a drawing just opened, still go to the TypeScript. Measured like for like (2026-12-13, 100,000 objects), the module wins every cold case too: just opened 228 ms against the TypeScript's 393 (its index built on the call too), after a class edit 215 against 332, after a layer rename 219 against 378; it loses only where the TypeScript's index is warm and the module's isn't (228 against 184), which is the editor's case: the canvas keeps the TypeScript's index and nothing in the editor builds the module's, so in the app the route never fires yet. The kept index costs memory: the module grows from 182 to 364 MB for 100,000 objects (its values are Obj trees, about 1.8 KB an object). The index build was cut from 103 to 77 ms (objects made at their size, keys added without looking for them first, obj_build.rs); the next lever is an index of typed objects in Rust turned into values only when crossing, smaller and quicker to build and to read. The editor's Export PDF of a drawing with hidden objects passes a Proxy whose objects() leaves them out: exportPdfHeld is withheld there (hiddenObjects.ts), as the module's copy has them 2026-12-15 (branch opt-pdf-route, 0964538f): an unwarmed export (no dialog warm: Publish, the converter and CLI, the agent tool, labels) no longer opens the held copy before the TypeScript makes the file; exportPdfHeld and layersPageHeld return at once with warmOnly and no copy open (model.ts). Unwarmed against the TypeScript (index built in both): 9.2 against 9.3 ms on a 20-object sheet, 72 against 71 on a 1.27 MB sample, 443 against 385 to 450 on 200,000 made-up objects, the same bytes. The warmed route (the Export PDF and Print dialogs, and the EPSF page): Node, 3 interleaved runs, first / warm, ms: 20-object sheet 0.34 / 0.07 against TypeScript 9.1 / 0.14; 1.27 MB sample 20 / 18.5 against 71 / 30; 200,000 objects 213 / 210 against 420 / 320. Chromium (the editor's Export PDF, 5 interleaved runs, medians, first / second export): 20-object sheet 18 / 11 against 19 / 11; 1.27 MB sample 30 / 33 against 38 / 30; 200,000 objects 721 / 272 against 283 / 270. The bytes match in every case. So the warmed route wins in Node, is level on the sheet and the sample in Chromium, and LOSES the first export of the 200,000-object drawing in Chromium (721 against 283, fixed below). Op 202 (the writer alone) is 2.6 against 1.1 ms warm on 200,000 objects and is on no editor route, and op 210 is check-only. Hidden objects go to the module as a flat id list (op 1113 opts.hidden, op 1116 input 5), each hiding its children, so Export PDF, Print and EPSF of such a drawing are routed too (2026-12-15; pdfHeldExport.check.ts and layersPageHeld.check.ts compare them with the TypeScript, byte for byte). The DXF held export is withheld for hidden drawings too: it had let hidden objects through. The first export after the dialog was 721 against 283 in Chromium because the dialog's warm-up ran as one call (copy 18 ms, index 156, one export made and dropped 220) before the dialog showed; it now runs as three steps, each after a paint. Chromium, five rounds, 1 s from the dialog to OK: big 297 ms against the TypeScript's 301 first, 218 against 264 on the second export; mid 29 against 52; small 18 against 22. At 0.2 s the big case is 447 against 373, because the click lands while the steps still run (the export itself is 219 against 254). |
| pdf `layersPage` | rust, routed when the drawing is held (vwx.wasm 1116, the Export EPSF page; the Export EPSF dialog readies it with `warmLayersPage`, which builds the index, the line types, hatches, fonts and lookups) | vwx.wasm 1116 (pdf_write/gather.rs `layers_page`: the gather, the drawing and the page from the held drawing in one call; its pictures and fonts come back as the TypeScript's) | yes (polygon-clipping, plain JS) | To the module when the object index is built or patchable and the drawing has objects (layersPageHeld); the TypeScript otherwise, and for a drawing whose layers the module hands over. Measured 2026-12-13 by layersPageHeld.check.ts: 1,440 pages compared, none differ (made-up drawings with edits, every layer list at two scales, all 168 public Vectorworks samples, the EPS and EMF written from both pages byte for byte on the first 40 samples and seeds 1 to 6). Made-up drawings, layersPage in TypeScript / module first after warmLayersPage / module warm, ms: 300 objects 0.97 / 0.46 / 0.41; 1,000 2.24 / 1.21 / 1.12; 10,000 23.8 / 10.4 / 10.3; 100,000 242 / 113 / 112 (2.0 to 2.4 times faster). Public samples of 3,000 to 8,000 objects 5.7 / 4.3 / 4.2 (bedlam), 6.0 / 3.1 / 3.1 (floor plan), 8.3 / 4.7 / 4.6 (sample). Below 300 objects the module is gated out: its first call took 1.5 to 8.9 ms against the TypeScript's 1.0 to 1.3 on 54 to 137 objects (its warm call 0.6 to 0.8), and a drawing with nothing on its shown layers gives 0.07 ms in TypeScript against 0.13 to 0.14 in the module. Export Metafile asks nothing, so it has no dialog to warm in: it takes the module only when the index is already built. 2026-12-14, no size gate: any drawing with objects goes to the module once warmed. Measured bundled (no tsx), the first export after the warm-up and the best warm, TypeScript / module, ms, on the public samples of 1 to 137 objects: SVG first 1.0 to 13.3 / 0.07 to 0.90, warm 0.0028 to 0.63 / 0.0025 to 0.46; PDF first 1.2 to 13.3 / 0.15 to 1.04, warm 0.033 to 0.66 / 0.024 to 0.41 from 7 objects; the page first 0.34 to 15.6 / 0.07 to 1.2, warm 0.024 to 0.69 / 0.018 to 0.46 from 7 objects. What closed it: the PDF warm-up makes one export and drops it (the index alone left the writer's code to compile in the first export, 3 to 8 ms); layers() and classes() made once per held Doc (model_gather.rs's lists); pdf_text.rs's per-character units hold their font borrowed and their escaped bytes inline, the glyph widths in dense tables instead of SipHash maps, a CJK collection's spec inserted once (the Ladybug samples' text went from level to 1.4 to 1.6 times faster); write.rs frames the file's objects and xref with no format!. Left: on the 1-object sample the PDF is level warm (0.0052 against 0.0053) and the page, which draws nothing there, is 0.0012 against the TypeScript's 0.0003 (the call's own cost); format.wasm's per-call encoder cache and wasm.ts's per-call closures are being cut for that. 2026-12-14: the gate no longer builds the TypeScript object index on a drawing just opened (Model.hasObjects reads the layer records; heldGates.check.ts: the same answer as layers() and objects() on 471 drawings). The warm-up of a lazily opened drawing, before / after, ms (fresh processes, median of 5): the largest public sample PDF 165 / 59, SVG 151 / 73, the page 153 / 76; 100,000 made-up objects 566 / 250, 516 / 212, 565 / 241; the first export unchanged; level with the index already built (pdf.md). |
| rvt `readRevit` | 41 | Stale, corrected 2026-12-15: the TypeScript hands the module only the five streams (0.3 to 21 KB each), so the whole-file copy this row named no longer happens. Fresh processes, five interleaved rounds, the module compiled as the editor's warm-up leaves it (warmHere), TypeScript against module, medians: 57.6 MB omar-studio-34.rvt, first 4.21 against 3.17 ms, warm 0.83 against 0.82; 30 MB rac_basic_sample_project.rvt, first 4.61 against 4.13 ms, warm 0.51 against 0.52. Routed when warm (warm.ts; unwarmed it stays TypeScript, as before). Earlier numbers (5.3 against 1.1 on 30 MB, 10.4 against 1.5 on 57.6 MB, 2026-12-12) were before the five-stream hand-over. |
| dxf `parseDxf` with xrefs, `dxfSource` | 0, 60, 7, 8 | Stale, corrected 2026-12-15: the editor reads xref files in the module (op 8, `xrefSourceFor`) and the drawing through the routed parseDxf (op 7), so the copy of each entity this row named is no longer a second pass. Re-measured with `dxfXrefRoute.check.ts` (fresh processes, the module warmed as the editor warms it, read.ts against the module): 5 KB of ENTITIES 3.9 against 3.1 ms first, 0.33 against 0.33 warm; 46 KB 8.1 against 4.8 first, 1.84 against 1.24 warm; 174 KB 18.6 against 9.8 first, 5.59 against 3.75 warm; 40,000 xref entities 174 against 113 first, 131 against 67 warm; the largest public sample as the xref 48.6 against 29.8 first, 20.0 against 11.5 warm. The module is no slower anywhere, so the gate stays where it is (under it, read.ts reads the file). |
| dxf `parseDxfWasm` (flat), `dxfSource` | 7, 8, 60 | routed with xref files (2026-12-14): the editor's import reads each xref DXF in the module once (op 8, `xrefSourceFor`, kept there for op 7) and the drawing with them through the routed parseDxf; 1.3 to 3.7 times faster than read.ts in Node and Chromium, first call and warm, from 5 KB of ENTITIES (`dxfXrefRoute.check.ts`). Before, the editor read every drawing with xrefs in read.ts. |
| ply ASCII `exportPly` | 1, 2 | Superseded later on 2026-12-14: op 2 (the model flat) routes the text from 180 numbers once warm, 30,000 unwarmed, in pieces of 4 triangles or more on average; (as of 2026-12-15 no piece size stays here: see the ply row below). Earlier: routed 2026-12-14 (moduleWritesAscii): 100,000 to 3,100,000 numbers in pieces of 8 triangles or more. Below 100,000 the first call loses (a fresh instance costs about 1.5 ms more; 1.06 to 1.5 times at 10,000 numbers, 1.14 at 30,000 on integer mm, 6 to 7 times at 10 triangles). Before the Rust fixes the warm writer lost 1.2 to 1.8 times at small sizes and 1.45 to 1.5 at 10,000 integer-mm numbers. The fixes (write.rs: numbers printed straight into one string, no format! per face, a multiplicative hasher for the corner map instead of SipHash) made it 1.6 times faster; warm it now wins 0.35 to 0.9 times at 30,000 numbers and 0.23 to 0.44 at 3,000,000. Stale, corrected 2026-12-15 (plyExportRoute.check.ts, fresh processes, pieces of 1 triangle from 3 to 100,008 numbers): pieces of 1 or 2 triangles now win warm too: 100,008 numbers in pieces of 1, TypeScript 15.1 ms warm against 5.7 in the module; 10 triangles in pieces of 1, 0.012 against 0.007 ms; 3 triangles, 0.0038 against 0.0031 ms. The gate (moduleWritesAscii) routes from 9 numbers a piece, so one triangle a piece is routed; the 1.02-to-1.08 figure above is from before the 2026-12-14 writer changes. Numbers from profiling: push_num (rodeo_format js.rs, the shortest text of each float) is about half the module's time and stays; the per-line UTF-8 check inside it (from_utf8, about 10%) is in the shared format crate and was not changed Warming (2026-12-14): once `wasm.warm(1)` (the editor warms ply.wasm while Export PLY asks) the floor is 20,000 numbers (MODULE_ASCII_WARM_MIN_NUMBERS): in Chromium 156 a warmed first text of 20,000 numbers takes 4.9 ms against 5.2, 50,000 8.7 against 9.8; 10,000 loses (3.3 against 3.0, a fresh instance's memory growing), 1,000 to 5,000 win. plyExportRoute.check.ts times the warmed route. |
| worksheet CSV, TSV, DIF and SYLK | 2–11 | each alone crosses its text for little work. The whole file now reads in the module (op 0, 2026-12-13): its number test (is_plain_number, most of the time) trimmed and parsed each cell twice with the general Number(); plain_number checks the shape, counts the digits and parses once (240,000 fuzzed strings the same as isPlainNumber and cellOf, to the bit). 50,000 rows: CSV 60 ms against 105, TSV 58 against 106, DIF 89 against 177, SYLK 195 against 282; 2,000 rows 1.5 to 1.9 times faster; a 20-row file even. Since 2026-12-14 text no longer goes whole to op 0, whose first call lost at 100,000 rows of CSV (155 ms against 148): CSV and TSV go to op 22, DIF and SYLK through their own gates (the readWorksheetFile row) |
| ply ASCII `exportPly` | 1 | routed 2026-12-14 (moduleWritesAscii): 100,000 to 3,100,000 numbers in pieces of 8 triangles or more. Below 100,000 the first call loses (a fresh instance costs about 1.5 ms more; 1.06 to 1.5 times at 10,000 numbers, 1.14 at 30,000 on integer mm, 6 to 7 times at 10 triangles). Before the Rust fixes the warm writer lost 1.2 to 1.8 times at small sizes and 1.45 to 1.5 at 10,000 integer-mm numbers. The fixes (write.rs: numbers printed straight into one string, no format! per face, a multiplicative hasher for the corner map instead of SipHash) made it 1.6 times faster; warm it now wins 0.35 to 0.9 times at 30,000 numbers and 0.23 to 0.44 at 3,000,000. Stale, corrected 2026-12-15 (plyExportRoute.check.ts, fresh processes, pieces of 1 triangle from 3 to 100,008 numbers): pieces of 1 or 2 triangles now win warm too: 100,008 numbers in pieces of 1, TypeScript 15.1 ms warm against 5.7 in the module; 10 triangles in pieces of 1, 0.012 against 0.007 ms; 3 triangles, 0.0038 against 0.0031 ms. The gate (moduleWritesAscii) routes from 9 numbers a piece, so one triangle a piece is routed; the 1.02-to-1.08 figure above is from before the 2026-12-14 writer changes. Numbers from profiling: push_num (rodeo_format js.rs, the shortest text of each float) is about half the module's time and stays; the per-line UTF-8 check inside it (from_utf8, about 10%) is in the shared format crate and was not changed Warming (2026-12-14): once `wasm.warm(1)` (the editor warms ply.wasm while Export PLY asks) the floor is 20,000 numbers (MODULE_ASCII_WARM_MIN_NUMBERS): in Chromium 156 a warmed first text of 20,000 numbers takes 4.9 ms against 5.2, 50,000 8.7 against 9.8; 10,000 loses (3.3 against 3.0, a fresh instance's memory growing), 1,000 to 5,000 win. plyExportRoute.check.ts times the warmed route. |

**Worksheet, 2026-12-14.** Its text functions were measured one by one in fresh processes (first call, the median of
three) and warm. The reason most lost is the crossing: a string per cell costs more than the TypeScript's work. So the
flat forms (worksheet.wasm ops 16 to 19, flat.rs) send a sheet's text once, with the cells as offsets into it (parse) or
as each row's count (writers), and the writers stream into one buffer rather than a string per cell. Routed where the
first call wins: difText from 2,500 rows, sylkText from 4,000, parseDif from 640,000 characters, readSylk from 170,000,
windows1252 from 24,000 (the numbers are the worksheet rows above; worksheetRoute.check.ts times them). Kept in
TypeScript then: parseDelimited, delimitedText and formattedRows, routed since by ops 20 to 23 (cells.rs, made to win on
a first call: their rows give the numbers, with a cold gate and a warmed one each; the editor warms the module when a
worksheet or table picker or Export Worksheet opens), and the per-value cellOf and isPlainNumber.
The package's full-check (`npx tsx scripts/packages.ts check`) could not run here: blend's import of fzstd fails, as
fzstd is not in this checkout's node_modules.

**Smaller loose ends found on the way:**

- dgn's `call` doc comment (rust/src/lib.rs) still says ops 0 and 1 "are not ported yet". They are, and the match calls
  `read::parse_dgn` and `read::inspect_dgn`.
- shapefile exports `dbfTableWasm`, a probe wrapper for op 6 that nothing outside the check calls. `shapefileSetWasm`
  (op 5) is what shapefileSet runs from 1,500 features; its input is the flat form (write.ts `flatPlan`).
- format's `triangulate`, `decodeLatin1` and `treeTop` have Rust in format's crate, but format builds no module of its own;
  each package that uses them links them into its own crate.
- citygml's `triangulate` and `newell` now have ops 1 and 2, probe-only. Their one caller outside citygml is cityjson's
  TypeScript reader, which stays TypeScript (above).
- The shapefile geometry helpers `fieldsOf`, `recordsOf`, `polygonOf`, `shapefileSets` and `projectionFile` now have
  ops 7 to 11, probe-only. They are used by the GeoJSON and KML imports (geojson's flat operation, routed, has its own Rust of the work).
- dwg's `dwgAcisObjects`, `dwgAttdefs` and `dwgMlineStyles` have probes 27–29 but no route. They are check-only
  readers, so the editor never calls them.

To redo it: list each package's index.ts exports, follow each one's same-package calls to a `wasm.call` / `wasm.strict`, look up
an unrouted function's name in `rust/src`, and read the comment beside an unrouted op for its measurement.

## The table

| Package | Export | Status | Ops | Pure? | Notes |
|---|---|---|---|---|---|
| 3ds | `export3ds` | routed | 2 (export3dsWasm) | no (takes VwxDocument) | Writer chunks in Rust. The TS builds the per-mesh keys, colours and triangle lists first: about 2% of the module time at 100,000 boxes, so it stays in TS. Vertex keys written into one buffer (2026-12-13): 100,000 boxes 726 ms warm against 2,101 TS (921 before), bedlam-v2 190 against 616 (269 before). |
| 3ds | `parse3ds` | routed | 0 | yes | Whole reader in Rust. 2026-12-15: a face's material is an interned id (no format! key, no String map lookup, no clone per face), and each face is copied once into its output Value (was three copies). Native, the ghibli's three 3DS models (69, 56 and 174 KB) 1.64 ms before, 0.42 ms after; the output is identical on all 31 public 3DS and GDTF samples (Debug of the Values, diffed). |
| 3ds | `parse3dsZip` | routed | 1 | yes | Zip of a 3DS with its pictures, whole read. |
| 3ds | `threeds` | routed | 0, 1 (read); 2 (write) | no (write takes VwxDocument) | FormatLib. Reader is pure; writer goes through export3ds. |
| 3dtiles | `enuMatrix` | rust, not routed | none (geo.rs enu_matrix, rlib only) | yes | Stays TypeScript: called once per tileset (read.ts line 613), and readTiles3d, which calls it, is routed to op 0 with geo.rs's enu_matrix inside. A probe op would cost a crossing for one 4x4 matrix. Kept audit 2026-12-15: rlib only (no op), not timed; called once per tileset. |
| 3dtiles | `readTiles3d` | routed | 0, always | yes | Whole read in Rust; TS fallback. Draco is not decoded on either path (warning only). |
| 3dtiles | `readTiles3dZip` | routed | 1, always | yes | Whole read in Rust. |
| 3dtiles | `tiles3d` | routed | 0 (read) | yes | FormatLib read goes to readTiles3d. |
| 3mf | `export3mf` | routed | op 1 (always) | yes | Zip writer in Rust. input3mf makes the zip's time and date in TS. |
| 3mf | `parse3mf` | routed | op 0 (always) | yes | Whole reader in Rust; read.ts is the fallback. |
| 3mf | `threemf` | routed | ops 0, 1 | yes | FormatLib wrapper. |
| ac3d | `ac3d (const)` | routed | 0 | Yes | earcut (JS). |
| ac3d | `readAc3d` | routed | 0 | Yes |  |
| acis | `meshSolids` | routed (read part only) | 0 (via parseAcis, per solid) | no (async; takes an occt loader and a DxfDrawing) | Each solid's ACIS read is routed. OCCT meshing and the placing stay in TS. |
| acis | `parseSat` | routed (read part only) | 0 (via parseAcisReport) | no (async; occt loader passed in) | Report read is routed. Grouping by colour and OCCT meshing stay in TS. |
| acis | `sat` | routed (read part only) | 0 (via parseAcisReport) | no (async; occt loader) | FormatLib around parseSat, same split. |
| alembic | `alembic` | routed | 0 | yes | FormatLib, read only. |
| alembic | `readAbc` | routed | 0 | yes | Ogawa parts at first frame, whole read. |
| alembic | `readAbcInfo` | routed | 1 | yes | Parts plus file facts, whole read. |
| allplan | `allplanModel` | rust, not routed | 3 | Yes | Drawing to MeshFile; no caller in production (parseAllplan routes op 0 whole). Op 3 is checked to the bit and stays unrouted (2026-12-14): 75 ms against 3.5 on 30,000 bodies (best of 3). Taking the drawing in flat doesn't help: flattening only its faces into a Float64Array takes 3.7 ms, more than the whole TypeScript model (1.9 ms, best of 5), and the MeshFile still has to be built as objects. 2026-12-15: the answer is the same shape as sh3d's yUpModel (240,000 face arrays), and decoding 100,000 face arrays alone takes 2.9 ms in plain node (yup.bench.ts), so 240,000 cost about 7 ms, against the TypeScript's 2.0: the module cannot win on this output. Stays TypeScript. Re-measured 2026-12-14, bundled, plain node: TypeScript 2.0 ms warm (best of 5), the module 75 ms, the module's call on a one-number input 0.003 ms. The TypeScript does not copy the faces: each part's `faces` is the body's own array (number[][], by reference), so its 30,000 parts cost 0.13 ms and the per-body category and colour lookups most of the rest. The module must answer with 240,000 face arrays (eight a body), which MeshPart's `faces: number[][]` needs as JavaScript arrays. Even the bare loop building them from one flat Float64Array takes 9.4 ms, before the drawing's 3.6 million numbers have crossed in (its encode is most of the 75 ms). So a typed-array answer would have to change MeshPart's type, and a module answer with the faces in it cannot beat 2 ms. A hybrid that sends back only per-body metadata and lets TypeScript attach the faces by reference would still cross 30,000 bodies' fields to do work that costs 0.3 ms. Stays TypeScript. 2026-12-14: reached only on the TypeScript read path; with the module, parseAllplan reads the whole file in op 0, so the editor never builds the model in TypeScript and op 3 has no work left to take (allplanWasm.check.ts: 9,813 comparisons to the bit). |
| allplan | `categoryOf` | stays TypeScript | 4 | Yes | Per-body lookup, called per value: 0.02 µs in TypeScript against 46,480 µs a call in the module, which takes the whole drawing in each call. Not routed alone; its one big caller, allplanModel, stays TypeScript too. Kept audit 2026-12-15: not re-timed. Its input is the whole drawing and the body, which the module copies on every call (the 46,480 us per call above, 2026-12-14); no line of that changed. Stays TypeScript. |
| allplan | `elementType` | stays TypeScript | 5 | Yes | Table lookup, called per value: 0.010 µs in TypeScript against 0.82 µs a call in the module (2026-12-14; 2.7 against 0.014 on 2026-12-12). Not routed alone; its callers are TypeScript. Kept audit 2026-12-15 (Node, per call): TypeScript 0.015 us warm against the module's 0.43 us (28 times). Stays TypeScript. |
| allplan | `allplan (const)` | routed | 0 | Yes |  |
| allplan | `parseAllplan` | routed | 0 | Yes | earcut (JS). |
| allplan | `readAllplan` | routed | 2 | Yes |  |
| allplan | `readColourTable` | routed | 1 | Yes | Small. |
| amf | `amf` | routed | 0 | yes | FormatLib, read only. |
| amf | `parseAmf` | routed | 0 | yes | Whole reader. |
| bcf | `bcfRows` | TypeScript only | none | yes | Builds the issues worksheet, per topic and per comment. Not ported (2026-12-14): the input is the parsed file's objects and the output is one object per cell, so a module pays to take in and hand back about what the TypeScript spends making them. Timed in TypeScript on synthetic files of 1,000 topics (3 comments each, 8,001 rows): 1.9 ms; 10,000 topics: 11 to 15 ms. |
| bcf | `bcfView` | TypeScript only | none | yes | One camera to one named view; constant work for one camera. Not ported (2026-12-14): one camera is too little work to repay a call. |
| bcf | `bcfViews` | TypeScript only | none | yes | Per topic, camera to view naming. Not ported (2026-12-14): the same object crossing as bcfRows. Timed in TypeScript: 1,000 topics 0.6 to 0.8 ms; 10,000 topics 9.5 to 19 ms. |
| bcf | `bcf` | routed | op 0 | yes | FormatLib read. |
| bcf | `readBcf` | routed | op 0 (always) | yes | Rust returns attachments as a path only. withZipReaders inflates them in TS when asked. |
| bcf | `withZipReaders` | routed (adapter) | none; post-step on op 0's result | yes | Wraps each attachment with an inflating reader. |
| blend | `blend` | routed | 0 (read) | yes | FormatLib read goes to parseBlend. Ops 3 to 7 (bevel) are not exported from index. |
| blend | `blendMaterials` | routed | 1, always | yes |  |
| blend | `blendUvSums` | routed | 2, always | yes |  |
| blend | `parseBlend` | routed | 0, always | yes (earcut, fzstd are plain JS) | Whole reader in Rust. |
| brep | `bodyMesher` | routed (partial) | 0 | No | Closure over meshBreps; needs OCCT. |
| brep | `brepToStep` | routed | 0 | Yes | Calls writeBrep. |
| brep | `meshBreps` | routed (partial) | 0 | No | STEP step routed; OCCT (occt parameter) meshes the bodies. |
| brep | `writeBrep` | routed | 0 | Yes | Packing in TS; STEP text in Rust when inUse. |
| c4d | `c4dPolygonObjects` | stays TypeScript | none (private polygon_objects in rust/src/read.rs, used inside op 0) | yes | Per-object walk over the tree in TS. Its only caller is readC4d's TypeScript fallback, which the module replaces; a module op would return the points and polygons as JS tuples, the cost it would save. Measured 2026-12-14 on a 14.4 MB grid of 360,000 quads: 8.3 ms of readC4d's 132 ms in TypeScript (6%); c4d.wasm reads the whole scene in 139 ms against 162 (the check's own run). The Rust walk runs inside op 0. |
| c4d | `c4d` | routed | 0 (readC4d) | yes | FormatLib, read only. |
| c4d | `c4dHeader` | routed | 1 | yes | Header only. |
| c4d | `readC4d` | routed | 0 | yes | Whole reader. |
| citygml | `COLOUR` | TypeScript only | none | yes | Lookup table; no work. |
| citygml | `newell` | rust, not routed | 2 | yes | Stays TypeScript: called per ring, crossing costs more (2.2 µs a call against 0.06). Its bigger callers are routed: citygml's reader (op 0) and cityjson's reader (its flat operation). Op 2 is checked to the bit. Kept audit 2026-12-15 (Node, 4-vertex ring): TypeScript 0.057 us warm against the module's 0.69 (12 times): the ring crosses in as nested arrays per call. Stays TypeScript. |
| citygml | `triangulate` | rust, not routed | 1 | yes (earcut) | Stays TypeScript: called per surface, and the crossing costs more (5.6 µs a call against 3.9; 59 ms against 45 on 5,000 rings). The bigger callers, citygml's reader (op 0) and cityjson's reader, are in Rust. Op 1 is checked to the bit. Kept audit 2026-12-15 (Node, 4-vertex outer ring, no holes): TypeScript 0.094 us warm against the module's 1.60 (17 times). Stays TypeScript. |
| citygml | `citygml` | routed | op 0 | yes | FormatLib read; the bytes are decoded to text in TS first. |
| citygml | `parseCityGml` | routed | op 0 (always) | yes | Whole reader in Rust (read.rs, tree.rs). |
| cityjson | `cityjson` | routed | 3 via parseCityJson | yes | FormatLib read uses parseCityJson. |
| cityjson | `parseCityJson` | routed | 3 (cityjson.wasm, flat), every text; op 2 (parseCityJsonWasm) a probe | yes (earcut reached via citygml) | 2026-12-14: parseCityJson goes to operation 3 (read.rs flat_model: every part's triangles in one Float64Array, its name, group, tag, colour and attribute list as indexes, the texts as one string; cityjsonFlat.ts makes the model, a colour and an object's attributes one object for its parts as in read.ts), with a bucket found per object (the joined key only where a string has the escape \u0001) and the whole text parsed before any split into lines. Plain node, fresh processes (cityjsonRoute.check.ts): warm 1.1 to 3.8 times read.ts on every public sample and made-up file (15,000 buildings 126 ms against 238, 40,000 400 against 619, delft 22.9 against 52.6), and every first call faster, unwarmed (minimal 3.4 ms against 8.7, 40,000 buildings 470 against 605), warmed (0.19 against 8.7) and on a reused module. No gate (MODULE_MIN_CHARS and MODULE_WARM_MIN_CHARS 0); the editor warms cityjson.wasm while Import CityJSON's picker is open and after a .city.json was opened. The 2026-12-13 measurements below were taken under tsx, which hid operation 2 falling behind from about 1,000 buildings in plain node (15,000: 202 ms against 182). Before: Op 2 sends flat faces, made rows by parseCityJsonWasm; the editor's import and the converter load the module (withWasm). Refitted 2026-12-13 after the crate's JSON tree went into flat lists (jtree.rs) on cityjsonRoute.check.ts (first calls from a collected heap): faster first and warm on every public sample from 0.9 kB (1.2 to 3.2 times warm; delft 37 against 62 ms first, 34 against 55 warm) and every made-up file to 27.6 MB (1.03 to 1.3 warm; 27.6 MB 572 against 644 warm, 653 against 726 first). Small texts (2026-12-13): the route's gate of 1,000 characters is gone. Measured in fresh processes (cityjsonRoute.check.ts, the first parse of each text, best of three): the 341-byte minimal files 4.8 ms against read.ts's 13.9, every public sample first and warm faster in the module, and the 27.6 MB made-up file 902 against 934 first, 813 against 945 warm. The route check now times the first parse in a fresh process (an in-process first call ran on read.ts's JIT code warmed by the texts before it, and on the 341-byte files it read 0.1 ms steps). 2026-12-15 (opt-cityjson-route; plain node, five interleaved rounds, minimum / median, first call then warm): 40,000 buildings (27.6 MB) first 472 / 490 against read.ts's 743 / 792, warm 367 / 378 against 626 / 667; 15,000 first 178 / 179 against 284 / 292, warm 118 / 121 against 217 / 220; 1,000 first 25 / 26 against 42 / 43, warm 7.8 / 7.9 against 13.2 / 13.3. The module is faster at every size, so routing is unchanged. Operation 0 (`parse_city_json`, the MeshModel as objects, not routed, a probe) is level or ahead as well: 27.6 MB first 668 / 683, warm 561 / 568 (op 0 is no longer a reason to keep the reader in TypeScript; the 2026-12-12 reading of 950 against 710 to 760 does not reproduce). Checks: cityjson.check.ts, cityjsonWasm.check.ts (42,205 comparisons), cityjsonRoute.check.ts and cityjsonReadRoute.check.ts all pass. 2026-12-15 (opt-cityjson-utf8): the crate parses the UTF-8 bytes directly (no UTF-16 widening on the way in); the shipped build is faster on every size, first call and warm (1,000 buildings 19.5 against 21.8 ms first, 40,000 367 against 423; warm 304 against 334), with identical results (cityjsonWasm.check.ts 42,205 comparisons, cityjsonRoute.check.ts). Peak module memory fell at every size: 1,000 buildings 15.9 to 11.9 MiB, 15,000 184.7 to 120.7, 40,000 387.2 to 323.2 (a 12-byte node, see docs/formats/cityjson.md). |
| cityjson | `readCityJson` | routed | 4 (`readCityJsonFlat`, gate `readCityJsonRouted`: every text) | yes | 2026-12-14: operation 4 is operation 3's flat lists with the stats added (`read.rs` `read_city_json_lists`, `flat_model`'s `stats`), made into the mesh by cityjsonFlat.ts and the stats kept as they are; op 1 (mesh and stats as objects) stays, a probe. Compared to the bit on every text of cityjsonWasm.check.ts (its 27.6 MB file too). Timed by `cityjsonReadRoute.check.ts` in fresh plain-node processes, the median of three first calls, and warm (best of three). read.ts first call against the module unwarmed / warmed: 27.6 MB, 40,000 buildings 657 against 483 / 470 ms (warm 654 against 451); 15,000 buildings 256 against 178 / 185 (warm 225 against 127); 1,000 buildings 41 against 27 / 20 (warm 15 against 8); the 341-byte minimal file 9.4 against 4.0 / 4.0 ms (warm 0.008 against 0.010 ms, level within the check's 0.05 ms). Every public sample and made-up file of 1 to 40,000 buildings is routed; the module wins warm and on each first call. 2026-12-15: re-timed by cityjsonReadRoute.check.ts, the module is faster unwarmed and warm at every size (27.6 MB first call 487 unwarmed against read.ts's 673; warm 437 against 768). |
| codecs | `concat` | TypeScript only | none | yes | Byte copy helper. |
| codecs | `f32` | TypeScript only | none | yes | DataView helper. |
| codecs | `f64` | TypeScript only | none | yes | DataView helper. |
| codecs | `i16` | TypeScript only | none | yes | DataView helper. |
| codecs | `i32` | TypeScript only | none | yes | DataView helper. |
| codecs | `paeth` | TypeScript only | none | yes | Per-byte helper; no op. Rust has it only inside unfilter. |
| codecs | `PartsWriter` | TypeScript only | none | yes | Class: collects lines, emits a part per chunk. Rust parts.rs has join and encode but no writer. |
| codecs | `setF64` | TypeScript only | none | yes | DataView helper. |
| codecs | `setI16` | TypeScript only | none | yes | DataView helper. |
| codecs | `setI32` | TypeScript only | none | yes | DataView helper. |
| codecs | `setU16` | TypeScript only | none | yes | DataView helper. |
| codecs | `setU32` | TypeScript only | none | yes | DataView helper. |
| codecs | `setU64` | TypeScript only | none | yes | DataView helper. |
| codecs | `u16` | TypeScript only | none | yes | DataView helper. |
| codecs | `u32` | TypeScript only | none | yes | DataView helper. |
| codecs | `u64` | TypeScript only | none | yes | DataView helper. |
| codecs | `decodeEntities` | routed (long texts with an entity, once warm) | 601 | yes | 2026-12-15: only once op 601 is warm (the editor warms codecs at start, main.ts → warmFormat("codecs")); cold its first call was behind in Chromium (229 KB 2.8 ms against 2.2), warm it is ahead (1.2 against 2.2). 2026-12-14: texts of 4 KB or more holding an '&' go to the module: 200 KB with an entity every 20 characters 0.34 ms against 0.79, every 2,000 0.08 against 0.09; 4 KB 7 against 16 µs dense, level sparse. Shorter texts stay TypeScript (level at 1 KB). |
| codecs | `dibBitsOffset` | rust, not routed | 1103 | yes | Header read only; the copy into the module costs more. Kept audit 2026-12-15 (Node, 1 KB buffer per call): TypeScript 0.039 us warm against the module's 0.45 (about 12 times). The whole buffer crosses per call. Stays TypeScript. |
| codecs | `encodeParts` | rust, not routed | 1301 | yes | 2026-12-15 (opt-ts-rows; fresh processes, 5 rounds, warm medians): 8.3 M characters in the 200,000-line join's pieces, TypeScript 0.80 ms (first 2.0) against the module 1.9 (first 7); 200 lines 0.0026 against 0.0050. Stays TypeScript: the module's floor is the copy in and the copy out. TextEncoder is native: 2026-12-14, 200 KB 0.073 ms against 0.12, 16 MB 5.7 against 9.6, copy in included. The exporters in Rust write their bytes in their own modules, so only TypeScript writers reach this. 2026-12-15 (encparts.bench.ts, parts of 16 MB as parts.ts makes them, warm best, plain node): 1 MB TypeScript 0.77 ms against op 1301 0.95; 16 MB 11.3 against 15.2. The module pays a copy in (wasm.ts writes each string's UTF-8 into its memory), a copy into a Rust String per part, a copy into the output Vec and a copy out to JavaScript: four copies where TextEncoder and one set make one. Stays TypeScript (the earlier 200 KB win did not repeat with these pieces). Kept audit 2026-12-15 (Node, 16 parts): 3.1 M characters, TypeScript 2.2 warm (2.4 median; 2.4 first) against the module's 3.8 (6.4 first); 50 M characters 35 against 61 warm. The module pays a copy in and a copy out of every part; TextEncoder is native. Stays TypeScript. |
| codecs | `imageMime` | rust, not routed | 800 | yes | Header sniff; copy cost dominates. Kept audit 2026-12-15 (Node, a 16-byte PNG header per call): TypeScript 0.15 us warm against the module's 0.43. Stays TypeScript. |
| codecs | `joinParts` | routed (lines 30,000 or more, once op 1300 is warm) | 1300 | yes | 2026-12-15 (opt-ts-rows; Node, fresh processes, warm medians ms, TypeScript / module): 2,000 lines 0.24 / 0.42; 20,000 4.1 / 4.5 (module 8% behind, so below the gate); 30,000 8.1 / 7.0; 36,000 11.6 / 9.0; 50,000 15.9 / 10.8; 100,000 32.5 / 22.1; 200,000 60 / 42. Cold the module is about twice as slow at 50,000 (32 against 16), so the call waits for warm (warmWith on op 1300). The routed form is index.ts's joinParts; archiveWasm.check.ts compares it to the TypeScript. Callers: the TypeScript writers of svg, obj, collada, stl, dxf, usd, eps and ifc (they import it from codecs). Earlier note: 2026-12-14: 200 KB 0.13 ms against 1.03 in the module (every part crosses in). Only TypeScript writers reach it; the Rust writers join in their own modules. 2026-12-15: not re-measured; the module copies every line in and every part out, against a TypeScript join that is a slice and a native join. Stays TypeScript. Kept audit 2026-12-15 (Node, 5,000 lines of about 40 characters): TypeScript 0.24 warm (0.47 first) against the module's 1.28 (6.2 first). Every line crosses in and every piece comes back out as a string, so the call is about 5 times the join. Stays TypeScript; its only callers are the TypeScript writers. |
| codecs | `maskAlpha` | routed for its two fixed predicates (`darkMaskAlpha`, `keyedMaskAlpha`, once op 1102 is warm and from 128 x 128 pixels); the callback form stays TypeScript | 1102 (two fixed predicates only) | yes | 2026-12-15 (opt-ts-rows; Node, fresh processes, 5 interleaved rounds for 2048 x 2048, warm medians ms, TypeScript / module): 2048 x 2048 28.6 / 7.4 (first 31 / 24); 512 x 512 1.71 / 0.44; 384 x 384 0.92 / 0.25; 256 x 256 0.32 / 0.12; 128 x 128 0.044 / 0.035; 96 x 96 0.027 / 0.022; 64 x 64 0.011 / 0.012 (so the gate is 128 x 128). Cold, the module is 15% behind at 128 x 128, so the call waits for warm. The callers are emf's read.ts (SRCPAINT at 1226 and 1258 with the dark predicate; TRANSPARENTBLT at 1273 with the colour key): they still call the callback form, so the route is idle until emf calls darkMaskAlpha / keyedMaskAlpha (another package: wiring pending). jpegWasm.check.ts compares both routed forms to the TypeScript, with and without the module. |
| codecs | `parseXml` | routed (tag-dense texts, once warm) | 600 | yes | 2026-12-15: only once op 600 is warm (codecs' warmWith: a small tag-dense document through op 600 and xmlOfFlat; the editor warms codecs at start). Cold, its first call in Chromium was never ahead (157 KB of tags 4.8 ms against 2.5, 1 MB 14.9 against 13.7, 2.1 MB level); warmed, fresh pages' first calls are ahead (157 KB 2.2 against 2.4, 2.1 MB 19.6 against 22.4) and warm 1.2 against 1.5 and 15.6 against 19.6; the same trees and errors, and with codecs.wasm blocked the same. 2026-12-14: op 600 gives the tree flat (xml.rs `parse_xml_flat`), built into the same XmlNodes by xml.ts's xmlOfFlat; the scan reads 8 bytes a step in one walk (swar.rs: '<', whether an '&' came first, and the UTF-16 length). Routed from 16K units when a probe of 64 windows of 512 characters finds at least 4 '<' per 256: 17 MB gbXML 89 ms against 118, 2.6 MB LandXML 12.5 against 16.0, 3.5 MB CityGML 12.0 against 14.0, 200 KB of tags 1.5 against 2.1 (first call 7.2 against 8.9). Text-heavy documents stay TypeScript: V8 slices their text without copying and searches with SIMD (200 KB of floats 0.009 ms against 0.104; a 489 KB COLLADA 0.53 against 0.63). Building codecs with +simd128 gave nothing without intrinsics (48.0 against 48.8 ms). |
| codecs | `readCompoundFile` | rust, not routed | 501 | yes | 2026-12-15 (opt-ts-rows; fresh processes, warm medians, every stream read once, rac_basic_sample_project.rvt 30 MB): TypeScript 1.09 (first 3.6) against op 501 3.9 (first 16). Stays TypeScript; the module's eager copy of the whole file is the cost. TS returns lazy thunks that read each stream with one copy and never copy the file. 2026-12-14: reading every stream of a 30 MB Revit file takes TypeScript 0.58 ms against the eager op's 2.6; one stream 2.35 against 2.65. A lazy module design would copy the whole file in once, which alone costs more than TypeScript's whole read, so it was not built. The Rust readers that need streams (rvt, archicad, …) call cfb inside their own modules. 2026-12-15: the module's copy of the file in alone is the floor: a 16 MB memcpy-sized fill measures 0.63 ms, so a 30 MB file costs about 1.2 ms to copy in, twice TypeScript's whole read of every stream (0.58 ms). Stays TypeScript. Kept audit 2026-12-15 (Node, every stream read once): the 30 MB rac_basic_sample_project.rvt, TypeScript 0.59 warm (2.9 first) against the module's 2.7 (11.0 first); the 57.6 MB omar-studio-34.rvt 2.3 against 8.5 warm. The module copies the whole file in and every stream out. Stays TypeScript. |
| codecs | `unzip` | routed (entries) | 101 | yes | 2026-12-13: index.ts's unzip reads the directory in TypeScript (only it, lazily) and inflates each deflated entry through the routed inflateRaw (op 101 from 96 bytes); unzip.ts had inflated in TypeScript (it imported flate.ts's inflate, and copied each entry behind a zlib header). Every entry of the 110 public archive samples read: 3,034 ms to 1,911, each archive 1.5 to 2.3 times faster, none slower (archiveWasm.check.ts, which also compares the routed unzip on 3,068 made-up, cut and changed zips and the samples). Op 300 (every entry at once) stays unused: it copies the whole archive in. |
| codecs | `adam7Rows` | routed | 904 | yes | Gate: raw of 128 bytes or more; TS below. |
| codecs | `crc32` | routed | 0 | yes | Gate: 1,024 bytes or more. |
| codecs | `crc32Update` | routed | 1 | yes | Gate on the piece b: 1,024 bytes or more. |
| codecs | `decodeJpeg` | routed | 1000 | yes | Always. |
| codecs | `decodeJpegSamples` | routed | 1001 | yes | Always. |
| codecs | `decodePng` | routed | 900 | yes | Always. |
| codecs | `deflate` | routed | 102 | yes | Always. |
| codecs | `encodeBmp` | routed | 1200 | yes | Gate: pixel data of 65,536 bytes (128 x 128 RGBA) or more. |
| codecs | `encodePng` | routed | 901 | yes | Always. |
| codecs | `encodeTiff` | routed | 1201 | yes | Gate: 65,536 bytes or more. |
| codecs | `gunzip` | routed | 200 | yes | Gate: 96 bytes or more. |
| codecs | `inflate` | routed | 100 | yes | Gate: 96 bytes or more. 2026-12-13: flate.rs's bit reader refills a 64-bit buffer eight bytes at a time (bits above those counted are 0 or the stream's own next bits) and a back-reference copies in runs (extend_from_within, d, 2d, 4d... for an overlap): about 1.3 times faster than before, the same bytes and errors (flateWasm.check.ts). |
| codecs | `inflateRaw` | routed | 101 | yes | Gate: 96 bytes or more; dictionary passed through. |
| codecs | `inflateZlib` | routed | 902 | yes | Always (PNG image data). |
| codecs | `pictureOf` | routed (only names ending .tga) | 801 | yes | Other pictures return in TS. |
| codecs | `pngOf` | routed | 701 | yes | Always. |
| codecs | `pngRgb` | routed | 1101 | yes | Gate: RGB of 12,288 bytes or more. |
| codecs | `readDib` | routed | 1100 | yes | Gate: bitmap of 1,024 bytes or more. |
| codecs | `readTga` | routed | 700 | yes | Gate: 1,024 bytes or more. |
| codecs | `recolor` | routed | 1202 | yes | Gate: 65,536 bytes or more; in-place copy back. |
| codecs | `stepString` | routed | 1400 | yes | Gate: 8,192 UTF-16 units or more. |
| codecs | `tgaPng` | routed | 702 | yes | Always. |
| codecs | `unfilterRows` | routed | 903 | yes | Gate: raw of 1,024 bytes or more. |
| codecs | `zipFiles` | routed (deflated archives only) | 400 | yes | Stored archives stay TS (copy cost). |
| collada | `colladaModelOf` | rust, not routed | 5 | yes | Builds the model (textures, pieces) from the document; model_of.rs has it to the bit (colladaModelOfWasm.check.ts, 2026-12-14: 6,000 made-up and mutated drawings and the 67 public samples, the model and op 6's document both the same). Measured 2026-12-14 (esbuild bundle, plain node, first call the median of 3 fresh processes, warm the best of 8; boxes of 12 triangles, a tenth textured), TypeScript / op 5, ms: 10 boxes first 0.13 / 2.3, warm 0.011 / 0.12; 1,000 0.23 / 7.5, 0.08 / 1.5; 10,000 1.2 / 30, 0.34 / 15; 100,000 6.4 / 180, 6.4 / 138. The TypeScript only spreads objects and shares the pieces and their arrays, while the module copies the whole model in and back. A fold into the writer (op 6, model in and document out) was tried and dropped on 2026-12-14: the export is level with it, since colladaModelOf is under 1% of an export. Instead the placed model crosses to the writer (op 4) as flat typed arrays, so colladaModelOf stays TypeScript and the export's lever is the flat crossing. 2026-12-15 (op 5 unchanged, bench: 100,000 objects, a tenth textured, warm best, plain node): TypeScript 5.4 ms, op 5 115 ms. The floor is the output's objects: decoding an output-shaped tree of the same 100,000 objects alone takes 25 ms (oneBuffer; 49 without), so no module that answers the object tree can win. A flat contract (the textured pieces' places in typed arrays, the TypeScript rebuilding the objects) would still make the spreads that rebuild the same objects (the bulk of the TypeScript's 5.4 ms; not timed on their own) plus a JavaScript walk of the textured pieces, 0.83 ms: it can at best tie. Stays TypeScript.  2026-12-15 (flat faces, phase 2): colladaModelOf's input is ModelPiece's Float32Array triangles, not MeshPart faces, so flat faces change nothing here; the 2026-12-15 numbers above stand (100,000 objects, a tenth textured: TypeScript 5.4 ms, op 5 115 ms). Stays TypeScript. |
| collada | `collada` | routed | 0 to 3 (read), 4 (write) | yes | FormatLib read and write both go to Rust. |
| collada | `decodeCollada` | routed | 0, always | yes |  |
| collada | `exportCollada` | routed | 4, always | yes | Model built in TS, the placed model sent as flat typed arrays (colladaFlat), UTF-8 XML out of Rust. |
| collada | `exportColladaParts` | routed when warm or ≥ 8,192 triangle and uv numbers; else TS | 4 | yes | Falls back to TS on NO_WASM. Measured 2026-12-14 (Node, fresh process first call, warm best): 10 boxes first 3.5 vs TS 2.2, warm 0.25 vs 0.42; 100 boxes first 4.5 vs 5.4, warm 1.2 vs 3.0; 300 first 6.3 vs 11.6, warm 2.6 vs 8.9; 1,000 warm writer 3.9 vs 24.9 ms; 10,000 first 72, warm 50 (old whole-document module 217 / 160); 100,000 first 650, warm 476 (old module 2,067 / 1,662). Warm-up: formatWarm.ts warms collada with the export submenu and the export dialog. |
| collada | `parseCollada` | routed only without a pictures callback | 1 | yes | With a callback it stays TS; the callback cannot cross. JSON's route note is incomplete. |
| collada | `parseColladaFiles` | routed | 1, always | yes | Files passed as a Map. |
| collada | `parseKmz` | routed | 2, always | yes |  |
| collada | `parseZae` | routed | 3, always | yes |  |
| dgn | `loadCadkit` | TypeScript only | none | no (loads cadkit-wasm) | Loader for the V8 path. |
| dgn | `readDgnV8` | routed in part | 41 (`readV8MeshSurfacesRouted`, the mesh step, from 100,000 list bytes, 48 by 48 vertices); the header (40) and sheet headers (42) stay TypeScript | no (cadkit-wasm reads the file; the rest is cadkit's output, so the function stays TypeScript) | 2026-12-14: the mesh step wins from its gate (dgnV8MeshRoute.check.ts: fresh first calls, median of three, 3.8 against 4.1 ms at 4,418 triangles, 23.9 against 34.5 at 79,202, 45.5 against 77.5 at 178,802; warm 1.3 to 3.7 times faster from 18,050 triangles on) and loses below it (its first call carries about 1.8 ms of fixed cost). The header op 40 loses (dgnV8Wasm.check.ts: 0.32 ms against 0.16 on the largest public V8 file) and so does sheet headers, op 42 (0.33 against 0.13); both stay TypeScript. |
| dgn | `dgn` | routed (V7 only) | 0 (via parseDgn); V8 is not routed | no (async; V8 branch uses cadkit-wasm) | V7 files take the module. V8 files go to cadkit-wasm in TS. |
| dgn | `inspectDgn` | routed | 1 | yes | Whole V7 read in Rust. |
| dgn | `parseDgn` | routed | 0 | yes (earcut, polygon-clipping are plain JS) | Whole V7 read. Refuses V8 files. |
| directx | `directx` | routed | 0 (read) | yes |  |
| directx | `readDirectX` | routed | 0, always | yes (earcut) |  |
| dwf | `dwfDrawing` | TypeScript only as a helper: its work is op 0's, routed by `parseDwf` | 0 (inside parseDwf); 3 (parsePathData, routed) | yes | Decided 2026-12-14, nothing routed. parseDwf already takes op 0, which makes the drawing in Rust (the parseDwf row's numbers: 1-IRD-Addition.dwf 95 ms warm against 157). dwfDrawing is only reached by parseDwfTs, which runs when no module is in use, so a route for it could never be taken with the module in use, and handing it a DwfRead's objects across would cost more than it saves. Op 2 (parsePathData, XPS path data to subpaths, the objects' answer) lost at every size, for two reasons found by profiling (2026-12-14): the answer's objects crossing, and the module's cubic curves calling the engine's `pow` 48 times a curve (4.2 µs a curve, 1,000 curves 4.2 ms). Op 3 fixes both: its points cross flat (xps.rs `path_data_flat`, rebuilt by dwfFlat.ts `pathDataOfFlat`, 0.03 ms for 10,900 points), and `mt ** 3` and `t ** 3` are worked out once per parse, since the 12 samples are the same for every curve. Its numbers are in the `parsePathData` row below. |
| dwf | `parsePathData` | routed from WASM_MIN_PATH_CHARS (18,000 characters, about 650 commands): op 3 (flat points, rebuilt by dwfFlat.ts) | 3 | yes | Fresh processes (dwfPathRoute.check.ts, median of 3 first calls, best of 3 warm, TypeScript against module, ms): 700 commands (19,139 characters) first 3.34 against 2.70, warm 0.64 against 0.28; 1,000 commands (27,963) 5.38 against 4.33, warm 1.05 against 0.56; 3,000 (88,460) 10.35 against 6.42, warm 2.87 against 1.27; 10,000 (309,246) 25.3 against 14.6, warm 11.5 against 4.5. Below the gate the first call loses at 400 commands (1.81 against 2.13), so it stays TypeScript there; the warm call wins from 50 commands. 500 and 600 commands win both ways but sit under the gate, where their first call is within the noise (600: 2.65 against 2.34 one run, 2.38 against 2.48 another). Bit-identical: dwfWasm.check.ts compares ops 2 and 3 and the routed call with parsePathDataTs, including long paths with paired and lone surrogates (a string with a lone surrogate never crosses, so it goes to TypeScript). |
| dwf | `dwf` | routed (through parseDwf) | 0 (parseDwfWasm), 1 (readDwfWasm) | yes | The FormatLib reads through index.ts, so the module once it is in use (the editor preloads it). Same values as read.ts, checked by dwfWasm.check.ts. |
| dwf | `parseDwf` | routed: parseDwfWasm (op 0), read.ts until the module is in use | 0 | yes | Flat entity arrays (rust/src/flat.rs) made into objects by src/dwfFlat.ts (2026-12-13). Warm and first call in a fresh process, best of two: 1-IRD-Addition.dwf (890 KB, 150,826 entities) 95 ms warm against 157 in read.ts, first call 155 against 215; autodesk-floor-plans.dwfx (16.9 MB) 132 against 214 warm, 181 against 296 first; blocks-and-tables.dwf 6.4 against 18 warm, 20 against 37 first; content.dwf 6 against 26 warm, 21 against 52 first; a 60,000-polyline sheet 22 against 53 (dwfWasm.check.ts). Before this (2026-12-13, the object-building answer) the module was 181 ms against 148. |
| dwf | `readDwf` | routed: readDwfWasm (op 1), read.ts until the module is in use | 1 | yes | Same answer as parseDwf, with each page: 1-IRD-Addition.dwf 97 ms warm against 166 in read.ts, first call 163 against 230; autodesk-floor-plans.dwfx 148 against 220 warm, 187 against 306 first; blocks-and-tables.dwf 5.9 against 18.3; content.dwf 5.8 against 25.8. |
| dwg | `isDwg` | TypeScript only | none | yes | Two-byte signature check. Tiny. |
| dwg | `Bits` | rust, not routed | 19 (probe, bits.rs) | yes | Bit-stream class used per object. Rust has the same bit reader. Stays TypeScript (2026-12-15): a call per field of the TypeScript reader, its fallback; the routed reads (ops 1 and 3) read their bits in Rust. Kept audit 2026-12-15: not re-timed. It is a per-field call of the TypeScript fallback reader; the routed reads (ops 1 and 3) read their bits in Rust. |
| dwg | `crcFailuresOf` | routed | 15 (probe) | yes | Whole-file CRC scan, routed 2026-12-15 when the module is in use: the public AC1015 samples, 170 KB 0.011 ms against the TypeScript's 3.8, 569 KB 0.026 against 14.3 (Node, warm), the same lists on all of them (dwgFileWasm.check.ts against crcFailuresOfTs, which parseDwgTs's strictCrc keeps). |
| dwg | `dwgAcisObjects` | routed | 27 | yes | Routed 2026-12-13: the module's full object read is about 3.8 times faster on the 90 public samples (124 ms against 469 in all) and faster on every one; dwgAcisObjectsTs is the reference and fallback. |
| dwg | `dwgAttdefs` | routed | 28 | yes | Routed 2026-12-13, as dwgAcisObjects (123 ms against 470 on the 90 samples, faster on each); dwgAttdefsTs the reference. |
| dwg | `dwgHeaderOf` | rust, not routed | 11 (probe, header) | yes | Header variables and end bit. Small input. No caller in the editor or the packages (2026-12-15): the routed read (ops 1 and 3) reads this in Rust; the export stays TypeScript as a helper for others, its answer as a Map not worth a crossing until something calls it. Kept audit 2026-12-15 (Node, whole file in each case): the module is ahead of the TypeScript here: Line.dwg (AC1027) TypeScript 0.82 warm / 6.0 first against 0.49 / 1.8; Constraints.dwg (320 KB) 0.76 / 6.7 against 0.56 / 2.0; libredwg-2004-material.dwg (1.5 MB) 1.12 / 6.6 against 0.60 / 2.4; libredwg-2018-Dynblocks.dwg (2.2 MB) 12.0 / 24 against 4.5 / 7.3 ms. No product caller (a check helper, dwgFileWasm.check.ts uses op 11), so no route: it becomes a candidate the day something calls it. Re-checked 2026-12-15 (opt-ts-rows): its only callers are src/import/dwg.check.ts and a comment in dwgHeaderDefaults.ts; nothing in the product reads it. |
| dwg | `dwgMlineStyles` | routed | 29 | yes | Routed 2026-12-13, as dwgAcisObjects (125 ms against 472 on the 90 samples, faster on each); dwgMlineStylesTs the reference. |
| dwg | `dwgSource` | routed for DWG xrefs of a DWG drawing read in the module (dwgXrefSource, op 4; 25 the probe) | 4 | yes | 2026-12-15: xrefSourceFor reads the file into dwg.wasm's xref cache (op 4, its xrefs answered, the rest from dwgSource only if asked), and op 3 takes it from there instead of reading it again; dwgRoutes no longer counts cached DWG xrefs against XREF_SHARE. Chromium, warmed: 47 + 47 KB 6.2 ms against 13.2, 749 + 749 KB 57.5 against 83.4 (dwgXrefRoute.check.ts). A DXF main's DWG xrefs are read as before. DXF xrefs of a DWG drawing likewise (dwgDxfXrefSource, op 5, dxfXrefSourceFor; 2026-12-15): dwg.wasm keeps its own cache of DXF files (it links dxf's dxf_xref), and dxfImport now hands such a file over as one string (before, as pieces of text, which left no file for the module, so the whole drawing read in TypeScript). Chromium, warmed: 47 + 41 KB 6.9 ms against 12.8, 749 KB + 1.3 MB 62.5 against 94.7; 117 DXF files' sources equal dxfSource's (115 public samples). |
| dwg | `fileInfoOf` | rust, not routed | none (private file_info_of in rust/src/info.rs, used inside op 1) | yes | Summary, preview and app info. Small input. No caller in the editor or the packages (2026-12-15): the routed read (ops 1 and 3) reads this in Rust; the export stays TypeScript as a helper for others, its answer as a Map not worth a crossing until something calls it. |
| dwg | `headerVariablesOf` | rust, not routed | 12 (probe) | yes | Header variables from a section. No caller in the editor or the packages (2026-12-15): the routed read (ops 1 and 3) reads this in Rust; the export stays TypeScript as a helper for others, its answer as a Map not worth a crossing until something calls it. |
| dwg | `dwg` | routed | 3 (parseDwg) | yes | FormatLib read, through parseDwg. |
| dwg | `dwgFromDxf` | routed | 2 | yes (GUIDs from Web Crypto getRandomValues, Date.now) | DXF text to DWG bytes, always when the module is in use. |
| dwg | `exportDwg` | routed (partial) | 2 (via dwgFromDxf) | no (takes VwxDocument) | exportDxf builds the DXF text in TS, the largest step. Only the DXF-to-DWG step is routed. |
| dwg | `parseDwg` | routed (gated) | 3 (flat; op 1 the nested answer, kept) | yes | Whole read. Op 3 (2026-12-14) gives op 1's drawing with each entity list flat (typed arrays and string tables, dxf's `entities_flat`), rebuilt by `dwgFlat.ts` to parseDwgTs's drawing to the bit; warm it is up to half op 1's time where the entities are most of the drawing (example_2000 6.4 ms against 12.8, example_r13 10.3 against 16.5, Dynblocks 80 against 114) and level with it on the 2004 to 2018 samples; 24 to 71% of parseDwgTs's time on every release's largest sample of 32 KB or more (dwgReadWasm.check.ts). Gates (`dwgRoutes`): 32 KiB once `wasm.warm(3)` (the package warms with `warm.ts`'s 2.9 KB DWG), 2 MiB before; xref files up to 0.5 of the drawing's bytes once warm, none before (`XREF_SHARE`, unchanged for the warm route: the module reads them again, where parseDwgTs is given them read; at 1 times a 30,000-entity host's size the warm read loses in Chromium, 101 ms against 91). Fresh first calls, best of three (Node / Chromium, ms, module against parseDwgTs): Dynblocks 2,128 KB unwarmed 120/235, 106/167, warmed 115/235, 93/167, warm 76/163, 65/107; 30,000 made-up entities 2,247 KB unwarmed 136/182, 98/117, warm 72/114, 58/72; 100,000 made-up 7.5 MB unwarmed 331/525, 287/323; block_acad2027 32 KB warmed 3.9/14.7, 3.8/9.0, warm 1.03/2.80, 0.72/2.05; gh44-error 562 KB warmed 78/155, 64/98; with xrefs of half its size, 30,000 entities warmed 147/178, 123/139, warm 95/136, 80/84. Below the gates the module loses: 26 KB files warm (0.13 against 0.06 ms), 1.3 MB sample_AC1014 unwarmed in Chromium (24.9 against 21.8). dwgReadRoute.check.ts fails on any routed loss. Pre-R13 files go through old*.rs. 2026-12-15: the editor warms dwg.wasm while File › Import DWG's picker is open (formatWarm.ts PACKAGES, read.ts's warm-up; it was only compiled before, so op 3 stayed cold and files under 2 MB read in TypeScript): Chromium first reads 40 KB 4.1 ms against 7.7, 1 MB 19.4 against 43.2. |
| dxf | `acadVersions` | TypeScript only | none | yes | Version name table. |
| dxf | `dxfCodePage` | TypeScript only | none (code_page_label is internal) | yes | Regex over the first 64 KB of the header. 2026-12-15 (opt-ts-rows; Node, a 64 KB head): 148 us warm, 1.36 ms first, most of it decodeLatin1 of the head. It runs once per file (dxf/read.ts, fileio.ts, convert/read.ts), so the most a port could save is about 1 ms on an import that takes tens of milliseconds at least. Stays TypeScript for now; a port needs a build (not done in this slice). |
| dxf | `dxfTextDecoder` | TypeScript only | none | yes | Returns a TextDecoder, or Johab's own stream. |
| dxf | `isBinaryDxf` | TypeScript only | none (is_binary is internal) | yes | 22-byte sentinel compare. |
| dxf | `dxfSource` | routed for the editor's xref reads (as `xrefSourceFor`) | op 8 (`dxfXrefSource`: the file read and kept in the module, its xrefs answered; the rest read in read.ts only if asked); op 60 (dxfSource whole) a probe | yes | xrefSourceFor takes an xref DXF to the module when parseDxf's gate would take the drawing with it (dxfXrefRoute.check.ts). read.ts's dxfSource stays for a DWG main drawing's DXF xrefs, binary DXF pieces and files under the gate. |
| dxf | `dxf` | routed | op 0 (read, when no xref files); op 149 (write, gated) | yes (polygon-clipping) | Read is routed only when no xrefs are passed. Write is routed only through exportDxfParts. |
| dxf | `dxfHeaderVariables` | routed | op 1, for text or bytes | yes | Pieces of text (an Iterable) stay in TS. |
| dxf | `dxfMlineStyles` | routed | op 6, for text or bytes | yes | Pieces of text (an Iterable) stay in TS. |
| dxf | `exportDxf` | routed (held, phase 3) | op 1117 in vwx (held drawing, no gate on size; 1115's export with the Parasolid bodies its 3D walk met undecoded, which Model.exportDxfHeld queues as model3d() would, so such a drawing stays in the module) unless a lighting device that holds a light or a light the editor registers is in the drawing (symbol definitions, 3D meshes, 3D symbols placed as blocks, site models (DTM6, 2026-12-14), plain lights (held_lights.rs), names in any script and a layer id the drawing doesn't have (findLayer's error) included) (a plug-in only when it can: see dxf.md's Held route); otherwise op 149 when the 3D mesh is large; otherwise TS | yes | Hand-overs (2026-12-14, branch dxf-held-full): of the check's 3,828 earlier exports, 935 were handed over and none is now: an unknown layer id (573, and 82 more behind the device gate: now findLayer's own error from the module), a lighting device with no light under it (306 on six made-up drawings, which give no light either way; in the editor the warm-up still hands such a drawing over, so its export is the TypeScript's unless the index is built), a Parasolid body not yet decoded (32 drawings' first export, and every export of bedlam v2 and the floor plan in the editor, whose warm-up handed over before building the index), and a non-ASCII symbol name in 2007 to 2018 files (24 on eight public samples, now lower-cased as toLowerCase does). Plain node on an esbuild bundle, median of 5 fresh processes, first call after warmExportDxf / warm, ms, the TypeScript's against the module's: bedlam v2 1,223 / 1,036 against 258 / 257 (with the whole export in the warm-up; now in steps, see below: 399 against 1,286); the floor plan 106 / 21 against 7.9 / 7.3; Entertainment_Modeling 9.8 / 0.81 against 0.70 / 0.39; Ladybug-sample_v2018 (2018) 97 / 12 against 6.7 / 5.1; the onoken sample (2018) 33 / 14 against 8.7 / 6.4. Left: a symbol name with a letter whose case mapping came in Unicode 14 or later, or a capital sigma beside other scripts (engines lower-case those differently), a lit lighting device and a plug-in light the editor registers. Speed (2026-12-14): the export's reads kept with the Doc (DxfCache: typed objects per layer, colours, gate, resources, 3D meshes and lights), parts read in place, the Doc's colour strings written by hand. First call after warm-up / warm, module against TS (ms): BeamAngles 0.41 / 0.020 against 2.84 / 0.035; 300 objects 0.69 / 0.13 against 4.83 / 0.35; Ladybug-sample_v2018 (15,946) 4.7 / 3.0 against 91 / 6.3 (warm was 20.0, slower than TS); 100,000 53 / 50 against 278 / 196. After an edit: BeamAngles 0.42 against 0.60, 100,000 124 against 251. Every routed row of the check's table beats the TypeScript warm and on the first call; 2,893 exports, 0 differences. Held route (2026-12-13): vwx's dxf_held.rs gathers the drawing from the module's own copy and writes it with the writer now in vwx (dxf_write). Phase 1's gate was widened to the walk's types and plug-ins (the spatial.poly3d.asym sample came out short): 2,019 checks, 0 differences; the objects are read in place from the index (no Value per object), and warmExportDxf runs one export and drops it. The check's table (2026-12-13): the module's first call after warm-up and its warm call both beat the TypeScript's warm call from 300 objects up (300: 0.64 and 0.51 against 0.83 ms; 10,000: 10.9 and 11.2 against 25.8; 100,000: 143 and 149 against 305) and BeamAngles (7 objects) 0.24 and 0.23 against 0.28. Older checks (148 exports, before the gate fix): 0 differences. Timing (TS warm / module warm): made-up 300 objects 1.54x, 1,000 1.12x, 10,000 1.35x, 100,000 1.33x; the public samples routed are small (Entertainment_BeamAngles 0.96x, 7 objects). 13 of 18 public samples are handed (symbols, walls, 3D). Symbols, placements, lights and 3D model are not ported yet (see dxf_held.rs). Earlier: op 149 writes from a TS gather; gatherDxf still runs in TS for every drawing that is not held. Writer faster (2026-12-13, not a new route): object strings borrowed from the gather, fields read in one pass, a toFixed(6) fast path (`num` checked on 20 million values, 0 differ). The module's parse and writing of a warm Ladybug sample (15,946 objects) take 5.9 ms against the TS writer's 9.4 (was 9.2); crossing the gather is 22 to 28 ms, so the route stays gated. A held gather (no crossing) is still unbuilt: the TS gather is 0.4 ms warm, the 3D model (modelOf) is not built in the module (walkChildren, emit, buildModel3d). Mesh-heavy bedlam writes in 228 ms native against TS 1,086. 2026-12-14: `num`'s millionths (write_text.rs, toFixed(6) with its zeros off, where the product is clear of a half) are written by rodeo-format's `js::push_decimal` (num_text.rs, the printer behind push_num) instead of a digit loop of their own: the same bytes (dxfHeldExport.check.ts: 2,893 exports, 0 differences; floatPrint.check.ts holds push_decimal to the digits), the export's warm time unchanged within noise (100,000 made-up objects 47 to 49 ms either way: printing is not where it goes). |
| dxf | `exportDxfParts` | routed (gated) | op 149, same gate | yes | Same as exportDxf. |
| dxf | `parseDxf` | routed when the ENTITIES sections (file and xref files) total 88 KB and up, or 4 KB once the module is warm; text or bytes | op 7 (`parseDxfWasm`, flat); TypeScript below | yes | Gate `WASM_MIN_ENTITY_BYTES` in `dxf/src/index.ts`, counted over the ENTITIES sections because a file of mostly objects (dictionaries, layouts) is large but draws little (`Line.dxf` is 272 KB with one LINE and loses the first call). Bundled, plain node (`esbuild` then `node`), 3 fresh processes per side, best first call and best warm: all 14 public samples at or above the gate win both (`example_r12` first 30.5 against TypeScript 45.4, warm 11.2 against 17.5; `example_r13` 36.9 against 70.4, warm 13.5 against 31.2; `example_2000` 32.1 against 56.4, warm 10.0 against 20.9; `Surface` 12.3 against 15.5, warm 2.6 against 4.4; `gh109_1` 17.5 against 23.4, warm 4.3 against 6.5; `exav-hatch-gallery` 25.4 against 51.1, warm 6.3 against 13.4; `sample_AC1032_binary` 30.5 against 83.1, warm 10.5 against 54.1). The module wins warm at every size measured (line-100 0.4 ms against 0.7; 200,000 lines 350 against 726). The first call at small sizes (bundled, one fresh process each): 500 entities 7.7 against 8.7, 700 is 9.0 against 11.5, 800 is 9.4 against 11.9, 2,000 is 13.3 against 20.0 (tsx had 700 losing by 0.6 ms, 800 winning by 0.8: the crossover is near 700 to 800). Below the gate the module loses the first call on samples with ENTITIES of 0.2 to 80 KB by 1 to 2 ms (e.g. `Leader` 6.6/9.3, `images` 11.2/12.1), and wins warm; `Helix` (14 KB ENTITIES) wins both. ASCII bytes that are not UTF-8 are read as Windows-1252 when the header names that page or none (`ascii_is_windows_1252`); other code pages are handed to the TypeScript. The first call's loss below the gate is the Liftoff compile of about 186 functions. Warming (2026-12-14, RUST.md rule 6, web/src/app/formatWarm.ts: the editor warms dxf.wasm while its picker is open or files are dragged in) closes it: once `wasm.warm(7)`, the gate is `WASM_WARM_MIN_ENTITY_BYTES`, 4 KB. dxfReadRoute.check.ts times every public text sample and made-up files three ways: warmed, 55 of 117 routed and each wins or is level within 0.05 ms (15 KB of lines 0.55 ms against 0.62, 100 KB 2.8 against 4.0); below 4 KB a call's fixed cost leaves it 0.03 to 0.06 ms behind read.ts in Node. In Chromium 156 (a fresh browser a sample, median of 5): one line 0.09 ms warmed against 4.96 cold and read.ts's 1.16; 100 lines 0.40 against 5.14 and 2.66; 2,000 lines 5.7 against 10.9 and 12.0. The cold gate stays 88 KB: from fresh starts in Chromium the cold module is level at 1,000 lines (8.1 against 7.9) and wins at 2,000. |
| e57 | `e57` | routed | op 0 | yes | FormatLib read. |
| e57 | `parseE57` | routed | op 0 (always) | yes | Whole reader in Rust. XML uses codecs. |
| emf | `emf` | routed | 0 (reader), 3 (writer) | yes | FormatLib. Writer is pageEmf. |
| emf | `pageEmf` | routed | 3 | yes (DrawnPage is plain data) | Whole EMF writer. |
| emf | `plusOnlyFile` | routed | 2 | yes | EMF+ only check. |
| emf | `readEmf` | routed (with fallback) | 0 | yes | A read a DataView would throw on is handed back to TS (to_typescript). |
| emf | `readWmf` | routed | 1 | yes | WMF page. |
| emf | `wmf` | routed | 1 | yes | FormatLib, read only. |
| eps | `eps` | routed (write) | op 4 | yes | Write-only format. Ops 2 and 3 (psPicture, ascii85) are used only by the TS path. |
| eps | `epsiGrey` | routed | op 1 (always) | yes | Grey samples of the EPSI preview. |
| eps | `pageEps` | routed | op 4 (always) | yes | Whole page writer; pageEpsTs is the fallback. |
| eps | `readEps` | routed | op 0 (always) | yes | Header and DSC comment scan. |
| fbx | `fbxRecords` | routed (gated) | 2 | Yes | Whole-file FBX record tree; the TS parseFbx fallback calls read.ts's own, and nothing in the editor calls it (checks and censuses do). Op 2 (flat.rs, 2026-12-14) sends the tree flat: names and texts once in one string, the nesting and properties as u32s and f64s, a binary file's raw arrays and R bytes as where they lie in the file the TypeScript holds (fbxFlat.ts copies them with a typed array's own conversion, never a loop), zlib arrays inflated in the module; the same Node[] to the bit, bigints and BigInt64Arrays included (fbxRecordsWasm.check.ts: 13,615 files). Gate (recordsRoute.ts, from a glance at the headers or 64 sampled windows): binary from 128 KB of work (bytes outside Video records, raw arrays counted a quarter, and at least an eighth of the Video bytes), ASCII from 32 KB outside long words and quoted texts. Measured 2026-12-14 (fbxRecordsRoute.check.ts: esbuild bundle, plain node; first calls the median of 3 fresh processes, unwarmed / reused; read.ts first / warm; module warm), ms: 1 MB Maya slime (ASCII) 25.7 / 14.4 against 8.0 / 3.5, warm 2.6; 7.7 MB ASCII grid 399 / 290 against 67 / 43, warm 37; 5,000 models zlib 89 / 75 against 52 / 48, warm 39; 5,000 models raw arrays 43 / 32 against 30 / 28, warm 16; 300 × 300 raw grid 6.5 / 2.8 against 5.4 / 3.1, warm 1.06; 191 KB animation sample 14.2 / 2.6 against 5.5 / 2.2, warm 1.5; 42 of 149 inputs routed, every one faster first and warm. Left in TypeScript: below the gate (the module's first call costs about 1.5 ms more before any work: a 27 KB binary sample 2.2 against 1.8), a file mostly embedded picture (8 MB: read.ts 0.6 first, the module 4.5, as read.ts only copies the bytes the module must copy in and out) or base64 text (the 588 KB ASCII box: 1.6 against 3.1, warm 0.27 against 0.39), and a file mostly raw arrays under about 400 KB (a 335 KB grid 1.6 against 1.7). The ASCII tokenizer of both ops was made faster on the way (token spans, not values; quotes and line ends found eight bytes at a time; numbers by Rust's float parse, which rounds as Number does): op 2 on the 7.7 MB ASCII grid went from 99 ms warm to 38, and op 0 (parseFbx) reads ASCII through the same tokenizer. |
| fbx | `exportFbx` | routed | 1 | Yes | Scene gathered in TS; op 1 writes the bytes. Measured 2026-12-13 and left in TS: the gather is 55 ms of about 670 ms at 100,000 boxes (8%; 4% on bedlam-v2, 35 ms of 350 ms in the module) and the rest is the crossing of the scene's objects and the writer, so moving the gather into Rust would save at most that share and cost a bit-exact port of its transforms. |
| fbx | `fbx (const)` | routed | 0, 1 | Yes |  |
| fbx | `parseFbx` | routed | 0 | Yes | TS fallback when no module. |
| fcstd | `fcstd` | routed (document part only) | 0 (via documentOf) | no (async; OCCT loader passed in as load) | Document XML and views routed. Meshing through OCCT stays in TS. |
| fcstd | `readFcstd` | routed (document part only) | 0 (via documentOf) | no (async; OCCT loader) | Same split. |
| format | `treeLines` | TypeScript only | none | yes | Count walk over tree nodes; cheap. |
| format | `unfoldTree` | TypeScript only | none | yes | Per-part walk over the whole tree, multiplying matrices. Stays TypeScript, measured flat (2026-12-15, Node, 200,000 triangles, median of 15): today's placement 11.1 ms, of which making the per-face arrays its callers keep (MeshPart.faces, number[][]) is 9.6 and the arithmetic about 1.5. A module, sent the faces flat, would add packing them (2.0) to its arithmetic and still make the same arrays from its answer (10.1): about 12.4, slower. It wins only for a caller that takes flat faces, a change of MeshPart.faces everywhere it is read.  2026-12-15 (flat faces, phase 1): MeshPart.faces is now flat (`xyz` and `starts`, format's flatFaces.ts), so the case above is unblocked. Not routed; the routing decision is still open. |
| format | `versionRow` | TypeScript only | none | yes | Builds one row object; trivial. |
| format | `decodeLatin1` | rust, not routed (rlib only) | none (text.rs decode_latin1) | yes | format has no .wasm build, so no op; 4,096-char chunks. Kept audit 2026-12-15: rlib only (no op), not timed. |
| format | `treeTop` | rust, not routed (rlib only) | none (tree.rs tree_top) | yes | Rust takes plain values; no op. Kept audit 2026-12-15: rlib only (no op), not timed. |
| format | `triangulate` | rust, not routed (rlib only) | none (geometry.rs triangulate, earcut port) | yes (earcut is a plain JS library) | Per polygon: fan when convex, earcut otherwise. The Rust exists, needs an op and a build. Kept audit 2026-12-15: rlib only (no op), so not timed; format has no .wasm build. Needs an op and a build of format's own, which the package rules leave to the format team. |
| gbxml | `decodeGbXml` | routed | 0 | Yes |  |
| gbxml | `gbxml (const)` | routed | 0, 1 | Yes | earcut (JS). |
| gbxml | `parseGbXml` | routed | 1 | Yes |  |
| gdtf | `unescapeXml` | TypeScript only | - | Yes | Per text run and attribute in the TS XML parse; fallback only. |
| gdtf | `gdtfDate` | rust, not routed | 4 | Yes | Tiny. Kept audit 2026-12-15: not re-timed; a one-date formatter, and its module op (4) takes a Date the editor never sends. |
| gdtf | `gdtfFileName` | rust, not routed | 5 (via plainName) | Yes | Tiny. |
| gdtf | `plainName` | rust, not routed | 5 | Yes | Tiny. Kept audit 2026-12-15 (Node, per call): TypeScript 0.30 us warm against the module's 0.68; first call 83 against 38 us. Stays TypeScript (the warm call is the one that runs repeatedly). |
| gdtf | `gdtf (const)` | routed | 0 | Yes |  |
| gdtf | `gdtfFile` | routed (gated, warmed gate) | 3 | Yes | Module from 64 channels unwarmed, every size once op 3 is warm (warmWith in write.ts, gdtf in formatWarm's PACKAGES; 2026-12-15). Chromium, cached-module fresh page, first call TypeScript against module, ms: 16 channels 2.78 against 3.10 (loses), 64 channels 3.64 against 3.45 (wins 5%), 512 channels 8.38 against 6.08 (wins 27%); warm 1 channel 125 against 52 µs, 512 channels 3,096 against 1,420. Warmed fresh page, first call: 1 channel 2.26 against 0.23 ms, 64 channels 3.51 against 0.60. Zip date and time from the clock in TS. |
| gdtf | `gdtfXml` | rust, not routed | 2 | Yes | TypeScript only. af0d96a3 writes the channels into one String (native 512 channels 0.161 to 0.053 ms, 64 channels 0.028 to 0.012); outputs identical on 336 made-up types. Still loses to the TypeScript in Chromium at every footprint measured, cold and warm (1 channel 0.41 against 2.11 ms first, 5.0 against 11.1 µs warm; 512 channels 116 against 257 µs warm). Kept audit 2026-12-15: Node says the module wins at 512 channels (warm 0.18 against 0.28 ms, first 0.39 against 0.87) and ties at 1 channel; Chromium (headless, batched warm, 512 channels, module after warmHere) says the TypeScript keeps the warm call (0.112 against 0.123 ms) while the module's first call is ahead (0.2 against 0.8 ms). Nothing in the editor calls it (gdtfFile writes through op 3), so no gate. Stays TypeScript. |
| gdtf | `parseGdtf` | routed (warm-gated) | 0 | Yes | Routed warm (2026-12-15): the module reads the file once op 0 has run on the page (`wasm.warm(0)`, the warm-up in write.ts, gdtf in formatWarm's PACKAGES); cold it is the TypeScript. Chromium, cached-module fresh page, routed parseGdtf, ms: lib_virtual_channel 4.9 KB 1.3 cold, 0.2 warm; td_blizzard_tornado 135 KB 1.5 cold, 0.7 warm; td_ayrton_ghibli 2.8 MB 11.3 cold, 7.5 warm (TypeScript first call 11.5 to 11.6). Module first call (unwarmed) loses: 4.2, 4.6, 11.6 ms. Native 3.77 to 1.62 ms on the ghibli (c93ea585). gdtfWasm.check.ts compares it to the bit. |
| gdtf | `parseXml` | TypeScript only | 1 | Yes | Routed off (2026-12-15): op 1 loses warm at every size measured (Chromium: 1 channel's description 23 against 67 µs warm; 512 channels 1,778 against 4,389 µs warm). Kept audit 2026-12-15 (Node, fresh process, 5 rounds): 1 channel 16.5 KB TypeScript 0.59 first / 0.22 warm against the module's 3.03 / 0.44 ms; the 2.8 MB .gdtf's description (td_ayrton_ghibli) 3.3 / 1.55 against 8.5 / 2.4 ms. The weak part is the answer's object building (the element tree as Rust Values, decoded in JavaScript). The flat tree of codecs' op 600 with its xmlOfFlat builder ties the TypeScript on that file (2.97 / 1.53 against 3.30 / 1.55), so no flat op is worth building here. Stays TypeScript. |
| geojson | `geojson (const)` | routed (gated) | 2 (via readGeoJson) | Yes | The FormatLib reads through readGeoJson. |
| geojson | `parseGeoJson` | routed (gated) | 2 (via readGeoJson); probe parseGeoJsonWasm (op 1) | Yes | readGeoJson's sets. |
| geojson | `readGeoJson` | routed (gated) | 2 (flat); probe readGeoJsonWasm (op 0) | Yes | 2026-12-14: op 2 (flat.rs on jb.rs, a byte JSON parser with flat nodes, eight-digit SWAR numbers and a hashed key dedupe) answers each kind's vertices and counts and its attribute table as two typed arrays and one string; geojsonFlat.ts makes read.ts's objects. Warm (Node 22, made-up mixed FeatureCollections): 10 features 0.020 ms against read.ts's 0.032, 1,000 1.34 against 2.89, 10,000 14.2 against 36.8, 100,000 (44 MB) 241 against 409. Fresh processes, first call: unwarmed the module loses or is level below about 600,000 characters (V8 compiles its code on the first call, about 2.5 ms; 1,200 features, 528 KB: 8.96 against 8.74; 1,500, 660 KB: 10.1 against 10.4), so MODULE_MIN_CHARS is 600,000; warmed it wins from 2,000 characters (10 features 0.25 against 0.92), so MODULE_WARM_MIN_CHARS is 2,000. The editor warms geojson.wasm while File > Import > Shapefile's picker is open, and after a .geojson was opened. geojsonRoute.check.ts times every public sample and made-up sizes either side of both gates (unwarmed, warmed, reused); geojsonWasm.check.ts and geojson.check.ts compare op 2 to read.ts. Ops 0 and 1 (every set as objects) stay as probes: no faster than read.ts (2026-12-13: 100,000 features, 19 MB, 319 against 311). |
| gltf | `exportGlb` | routed (gated) | op 6 (writeGlb; op 5 kept) | yes | writeGlb sends the scene flat (glbFlat: one string of the names and colours, a Float64Array of the counts, the triangles in one Float32Array, or a list of each mesh's where meshes average 4,096 numbers or more) to op 6, the same writer as op 5. Gate (moduleWritesGlb, 2026-12-14): a scene with a mesh goes to the module once it is warm (`wasm.warm(6)`) or hot (`wasm.hot(6)`); unwarmed, from 400,000 numbers (20,000 until later on 2026-12-14, below) or 1,000 meshes; a scene of no meshes never (warm 0.0010 ms against 0.0007). write.rs since: a local integer writer for whole numbers (Ryu's `push_num` only for the rest; it stays the largest cost, in the format crate), each answer written straight into the module's answer buffer, the GLB built around the binary chunk in its own buffer (no 40 MB copy on a 10M-number scene), and the corner and normal loop in an `#[inline(never)]` block of 2,304 floats so V8's optimised code takes over within one first call. Before and after (plain node, esbuild bundle; first call the median of 5 fresh processes, warm the best of 3; op 5 at tail-rust-w8 against op 6): 1 mesh of 9 numbers 0.0049 ms warm, now 0.0033 (TypeScript 0.0038); 10 of 9 0.028, now 0.017 (0.024); 100 of 9 0.22, now 0.13 (0.21); 10,000 of 9 21.6, now 12.6 (21.7), first call 35.9, now 21.8 (35.8); 100 of 1,024 0.54, now 0.42 (0.79); 2 of 500,000 2.99, now 2.06 (5.32), first 11.1, now 5.7 (14.5); 4 of 2,500,000 30.4, now 21.1 (50.2), first 74.3, now 44.9 (74.7). gltfExportRoute.check.ts times every public sample and made-up scenes of 1 to 10,000 meshes, unwarmed, compiled, reused and warmed, with no tolerance: all 39 pass. First calls unwarmed still lose under the floor (one small mesh 2.0 ms against 0.36: compiling); warmed 0.20. Later on 2026-12-14 push_num (RUST.md, Printing numbers) became faster than V8's String(n); op 6 before and after, ms, TypeScript in brackets: warm 10 meshes of 9 numbers 0.017, now 0.0093 (0.026); 1,000 of 9 1.30, now 0.62 (2.18); 10,000 of 9 13.0, now 6.09 (24.2); 4 of 2,500,000 21.2, now 20.6 (75.8); unwarmed first 1,000 of 9 4.57, now 3.30 (5.10), in Chromium 156 4.7, now 3.4 (3.7); 10,000 of 9 22.5, now 14.1 (32.2). The unwarmed gate stays: in Node 500 meshes of 9 would win (2.75 against 2.93) but in Chromium it loses (2.7 against 2.5), and 10 meshes of 2,048 numbers (above the 20,000-number floor) loses there before and after (1.9 against 1.4). Floor raised to 400,000 numbers (2026-12-14, fresh headless Chromium 156, each first call the median of 15 pages, the two sides in turn): below it Chromium's unwarmed first call loses or is level (10 meshes of 2,048 numbers 2.2 ms against 1.5, 10 of 4,096 2.4 against 1.8, 100 of 1,024 3.1 against 3.1, 100 of 3,000 4.5 against 4.6); from it every shape tried wins by 0.6 ms or more (1 of 409,600 4.1 against 5.4, 4 of 102,400 4.3 against 6.4, 100 of 4,096 4.9 against 5.5, 200 of 2,048 5.3 against 5.9, 800 of 512 6.4 against 7.5) and so do 1,000 meshes of 9 numbers (3.9 against 4.5). The module's flat form (one array or each mesh's) makes no difference there. gltfExportRoute.check.ts gained 10 of 4,096, 100 of 3,000, 100 of 4,096 and 1 of 409,600: 43 scenes pass (13 routed unwarmed). 2026-12-15, headless Chromium (fresh page on a cached module, first call best of 3, the machine loaded by other sessions): the gate stays. Unwarmed, one mesh of 9 numbers loses (2.06 against 0.39 ms), 300 meshes lose (2.21 against 1.84), 400 are level (2.53 against 2.55), 500 to 600 are within noise (2.79 against 2.47 and 3.13 against 3.44 on separate runs), 800 and 1,000 win (3.24 against 3.60, 3.23 against 3.64), so 1,000 meshes stays; 10 meshes of 4,500 numbers lose 8% (2.48 against 2.29). Warm (any scene with a mesh): 1 mesh 0.06 ms against 0.39 first, 1,000 meshes 1.49 against 3.64. gltfExportRoute.check.ts now runs its default scenes and every fourth public sample (GLTF_ROUTE_FULL=1 for all): 31 s, 13 scenes, all pass. |
| gltf | `decodeExponential` | routed | op 2 | yes | Index wrapper. |
| gltf | `decodeMeshopt` | routed | op 1 | yes | Index wrapper. read.ts calls meshopt.ts directly. |
| gltf | `decodeOctahedral` | routed | op 3 | yes | Index wrapper. |
| gltf | `decodeQuaternion` | routed | op 4 | yes | Index wrapper. |
| gltf | `gltf` | routed (read); write gated | op 0 | yes | Write is exportGlb (writeGlb, op 6 behind moduleWritesGlb). |
| gltf | `parseGltf` | routed | op 0 (always) | yes | Whole reader in Rust. Flat (2026-12-15, flat-p2): op 0 answers each part's xyz and starts as typed arrays, uvs flat, so flatWasmModel and flatModelSlot are gone from gltf and the per-face arrays are never built on the module path (parse_gltf keeps the per-face shape for 3dtiles and gdtf). Same output: the 22 public harness samples hash the same as base; gltfWasm, gltf, gltfMadeUp, gltfGlass, gltfExportRoute, gltfWriteWasm, meshopt, modes all pass; 3dtiles, gdtf, i3s dependent checks pass. Node, alone: the largest public .glb (Avocado, 8 MB) 42 to 41 ms, peak 47.5 to 47.1 MB (its faces are few, so the gain is small there). Not re-measured on dosymep's glTF: the 306 ms of per-face arrays noted under rvt's flat-faces row is an earlier figure. |
| grasshopper | `gh (const)` | routed | 0 | Yes |  |
| grasshopper | `readGrasshopper` | routed | 0 | Yes | Errors come back as [kind, message]. |
| houdini | `houdini` | routed | 0 | yes | FormatLib, read only. |
| houdini | `readHoudiniGeo` | routed | 0 | yes | Whole reader. JSON parse in jsx.rs. |
| hpgl | `hpgl (const)` | routed | 1 | Yes |  |
| hpgl | `hpglCommands` | routed | 0 | Yes |  |
| hpgl | `parseHpgl` | routed | 1 | Yes |  |
| i3s | `i3s` | routed | 0 | yes (3dtiles placement helpers are plain JS) | FormatLib, read only. |
| i3s | `readI3s` | routed | 0 | yes | Whole SLPK read. |
| ifc | `ifcReader` | TypeScript only | - | No | Loads web-ifc; returns a Promise. |
| ifc | `isIfcJsonHead` | TypeScript only | - | Yes | Tiny header sniff. |
| ifc | `parseIfc` | TypeScript only | - | No | web-ifc (passed in as reader) does the geometry; TS builds the parts. Plain function, not async. |
| ifc | `releaseIfc` | TypeScript only | - | No | web-ifc teardown. |
| ifc | `exportIfc` | routed (gated) | 100 | Yes | Through exportIfcParts and its gate (moduleWritesIfc). |
| ifc | `exportIfcParts` | routed (gated, warmed) | 100 | Yes | 2026-12-14 (second pass): the routed export sends the module only what the writers read (gatherIfcSlim: meshes without edges or class, an object only where a mesh, a Space or an identity record names it, records only for those, layer objects only on layers with an identity record, layers, stories and shown pictures trimmed), with a GUID pool sized to the drawing (guidPoolFor: it drew 64 KB more for every export). The per-object gate is gone: once `wasm.warm(100)` (the warm-up in write.ts, which the editor runs while Export IFC asks its version), a drawing of 300 mesh numbers or 50 objects (moduleWritesIfc: MODULE_WARM_FLOATS, MODULE_WARM_OBJECTS); never warmed, 5,000 or 10,000 (MODULE_MESH_FLOATS, MODULE_OBJECTS; a first export compiles about 200 KB of the writer). The Rust side lost a quadratic (pieces() looked each piece key up in a list: 10,000 made-up objects with a box each went from 1,067 ms to 337 in the module). Warm, best of N, module against TypeScript (was, with the whole gather and old pool): a public sample of 8,048 objects and no meshes 1.9 ms against 2.6 (21.3); 10,000 made-up plug-in objects with two records each, no meshes, 1.1 against 4.7 (99.4); the same with a box each 342 against 633 (1,163); a public sample of 15,946 objects 25.8 against 57.0 (80.1); 7 objects and no meshes 0.013 against 0.024 (0.068). ifcExportRoute.check.ts times the whole export in fresh processes, unwarmed, warmed and reused, and fails any routed input that loses (48 inputs, among them made-up drawings of 10 to 10,000 objects with no meshes, a box on every tenth and a box each; 44 routed warmed, 23 unwarmed); bedlam v2 360 ms against 1,170 first. ifcWriteWasm.check.ts checks gatherIfcSlim on every public sample, each version: the same text as gatherIfc's, op 100 to the bit, no pool run short. Not done: a flat op for the records (typed arrays and a string table), measured at 15.8 ms of encode against 11.4 flat for 10,000 objects with two records each (and none for an object that has no mesh, Space or identity, since those no longer cross); the writers key records by JSON.stringify, so the object form would have to be rebuilt in its key order. The editor, the converter and the agents hand ifc.wasm over at export since 2026-12-14. |
| ifc | `ifcGuid` | rust, not routed | 47 | Yes | TS builds the GUID from random bytes; op 47 unrouted. Kept audit 2026-12-15 (Node, per call with a uuid and 16 bytes): TypeScript 0.68 us warm, 74 us first, against the module's 1.18 and 339 us. Per-call crossing of an object of two fields. Stays TypeScript. Slot pass 2026-12-15 (opt-slot-call, a uuid only, Node, 5 rounds, medians): TypeScript 0.57 us warm, 50 us first; module 0.92 us warm on the base slot, 0.79 now, 1.4 ms first (compile, unchanged). Of the 0.79: the export crossings and Rust's value parse take about 0.28 us even for a call that does no work (op 200 on the same input), the GUID work about 0.2 us (ifc's guid.rs builds a String per call), and the slot's encode and decode about 0.25 us. Still stays TypeScript: 0.79 against 0.57. Not measured: a BigInt-free TypeScript guidOfHex (its 22 digits from 32-bit limbs) might be faster still, which would leave the module further behind. |
| ifc | `asIfcSpf` | routed (gated) | 30, 31 | Yes (async) | IFC-XML/JSON to SPF via ifcText.ts when ifc.wasm is in use; the sniff is in TS. |
| ifc | `ifc (const)` | routed (partial) | 30, 31 | No | Read via parseAnyIfc; write in TS. |
| ifc | `parseAnyIfc` | routed (partial) | 30, 31 | No | Async. Conversion routed, then web-ifc does the geometry. |
| jt | `censusJt` | rust, not routed | 5 | yes | Summary over a JtFile, checked to the bit (jtFileWasm.check.ts: the samples, 120 made-up files, odd made-up JtFiles; a key of `__proto__`, a lone surrogate or a segment type of NaN goes to the TypeScript). Loses on the crossing: its input is the whole JtFile, every element's bytes copied in. Measured 2026-12-14 (esbuild bundle, fresh processes, first call the median of 3, warm the best): a 591 KB public 9.5 sample 0.77 / 0.12 ms TypeScript against 12.8 / 3.4 module; made-up 9.5 files of 100, 4,000 and 120,000 elements 0.24 / 0.009 against 3.5 / 0.19, 1.3 / 0.34 against 22.6 / 5.4, 24 / 10.6 against 213 / 152. 2026-12-15: the TypeScript itself was the weak part: its element-by-element record updates (17.0 ms on 120,000 elements, warm best) are now a dictionary of type ids and two flat arrays, the names made once per type id in the same key order (1.8 ms; 1,200 × 100 elements 2.0 ms, 100 elements 0.016 ms), checked against the old census on the public samples, 3,000 made-up files and odd shapes (same JSON, key order included, 0 differ). The module is not routed: copying every element's bytes into it alone costs about twice the new TypeScript (a JavaScript copy of the 120,000 buffers measures 3.4 ms, against 1.8 for the whole census), and a flat module contract would still need the same dictionary walk in JavaScript, which is the cost. No caller outside jt's checks. Kept audit 2026-12-15 (Node, CoffeeMaker.jt 591 KB, JtFile already parsed): TypeScript 0.89 first / 0.25 warm against the module's 13.6 / 3.15 ms. The weak part is the copy in of every element's bytes (the census itself is the dictionary walk in TypeScript). Stays TypeScript. |
| jt | `jtUnitFactorMm` | rust, not routed | 6 | yes | Checked on 34 names (spaces, case, the Kelvin sign, Object's own names; a lone surrogate goes to the TypeScript). A lookup of one short string: the call costs more than the work (warm 0.0006 ms against 0.0001; first call 1.2 ms against 0.016). Kept audit 2026-12-15 (Node, 10 names per call): TypeScript 0.027 us warm, 16.7 us first, against the module's 0.54 us warm and 1,237 us first. Per-call crossing. Stays TypeScript. |
| jt | `readJtFile` | routed (gated) | 4 (flat: file.rs; jtFileFlat.ts makes the JtFile) | yes (codecs inflate, TS lzma) | Since 2026-12-14. The module gives the segments and elements as one Float64Array with text lists and the inflated or decoded payloads; a payload that is the file's own bytes does not cross (jtFileFlat.ts takes the subarray read.ts takes), so the JtFile is read.ts's to the bit, refusals in its words (jtFileWasm.check.ts: 7 samples and 2,100 mutants, 240 made-up files of 8.0 to 10.6 and 2,880 mutants). Gate (jtFileRoute.ts, from fresh starts, nothing warms it): 20,000 bytes of zlib segments (was 10,000: 2026-12-15 Chromium, 11.9 KB lost 10 to 24% on the first call, 23 KB won 4%), 4,000 of XZ (6.2 KB level, 14 KB won 12%), or 128 KB in all, from a peek at the table of contents and each segment's header; the module's first call costs about 2.3 ms before any work, which read.ts spends only on packed data. Fresh first call (median of 3) / warm, ms, TypeScript against module: public samples 30 KB 4.6 / 0.54 against 3.3 / 0.28, 562 KB 26 / 12.2 against 10.9 / 3.2, 577 KB 16.3 / 4.7 against 6.8 / 1.7, 10 KB of XZ 5.6 / 1.0 against 3.8 / 0.49; made-up zlib 12 KB 3.8 / 0.58 against 3.2 / 0.22, 826 KB 51 / 41 against 26 / 13.5, 4.9 MB 230 / 256 against 125 / 91; XZ 6.5 KB 4.7 / 0.85 against 3.3 / 0.34, 4.9 MB 854 / 886 against 397 / 368; plain 150 KB 3.9 / 1.9 against 3.6 / 0.31, 9.5 MB 107 / 141 against 48 / 24. Left in TypeScript: plain files under 128 KB (83 KB 2.6 against 3.1 first), zlib under 10,000 bytes (6 KB 2.5 against 3.0), XZ under 4,000 (1.6 KB 2.3 against 2.8). jtFileRoute.check.ts. |
| jt | `readTriStripJt8` | rust, in the routed read | none (read.rs's read_tri_strip_jt8, inside op 0) | yes | Per-shape tri-strip decode for JT 8. 2026-12-15: parseJt always runs op 0, the whole reader in Rust, strips and all; this export is the TypeScript reader's own step (its fallback) and a helper, with no other caller. |
| jt | `jt` | routed | op 0 | yes | FormatLib read. |
| jt | `parseJt` | routed | op 0 (always) | yes | Whole reader in Rust. Ops 2 and 3 (xz, lzma) exist; nothing in TS calls them. |
| kml | `kmlDocument` | routed (gated) | 4 (via kmlDocumentWasm) | Yes | Warm first (2026-12-15, op 4 warmed by kml's warmWith, kml in formatWarm's PACKAGES; Chromium, fresh page, synthetic meshes, ms, TypeScript against module warm: 100 triangles 0.4 against 0.3, 1,000 2.5 against 2.1, 5,000 7.9 against 6.1; unwarmed 30,000 39.8 against 26.3 here, the real-sample figures below are kept). The module from 30,000 triangles unwarmed (moduleWritesKml; 2026-12-15, cached-module fresh page, first call, TypeScript against module: 5,000 triangles loses 51% (4.9 against 7.4 ms), 10,000 loses 24% (9.1 against 11.2), 20,000 is level (17.2 against 17.1), 30,000 wins 6% (24.3 against 22.8); was 5,000), and from one triangle once warmed. Warm it is 0.27 to 0.45 times the TypeScript's at every size measured (30 to 450,000 triangles), and it writes toFixed's digits straight when they have 15 significant digits or fewer. The first call on a fresh process is the gate: the module's first call costs 1.5 to 2 ms before any work (V8 compiles the ~25 functions the call reaches; `--no-liftoff` makes the same call 23 ms), so it loses below about 700 triangles (30: 2.1 against 0.45 ms; 300: 2.6 against 1.6; 500: 2.9 against 2.2), is level or slower from 700 to 800 (three runs: 3.2 to 3.3 against 3.0 to 3.1 at 700; 3.35 against 3.10 at 800, one run 8% over), wins from 1,000 (3.7 to 3.8 against 3.8 to 3.9 at 1,000; 20,000: 26 against 63; a public sample of 447,728 triangles: 360 to 415 against 890 to 900). The 2026-12-14 change to write.rs: `fixed` reads push_fixed's digits by byte position (no char search, no trim, no second copy) and the document is written by pushes, not format!; warm about 7% less at 1,000 triangles. kmlExportRoute.check.ts times each first call in its own fresh process (the median of three) and allows 5% on a first call where the warm win is 20% or more. Warming (2026-12-14, RUST.md rule 6's first calls): once `wasm.warm(4)` (the editor warms kml.wasm while Export KML asks, web/src/app/formatWarm.ts) every drawing goes to the module, whose first call then wins from one triangle (Chromium 156: 0.07 ms against 0.20, 1,000 triangles 2.0 against 2.3); unwarmed the gate was 5,000 (2026-12-14; superseded 2026-12-15 by the cached-module numbers above), as in Chromium the unwarmed first call loses to 3,000 triangles (1,000: 3.6 against 2.3; 5,000: 7.7 against 7.9), though in fresh Node processes it wins from 1,000. kmlExportRoute.check.ts times unwarmed, warmed and reused first calls. |
| kml | `kmlDocumentWasm` | routed (gated) | 4 | Yes | What kmlDocument calls past its gate. |
| kml | `kml (const)` | routed (read) | 0, 2 | Yes |  |
| kml | `parseKml` | routed | 1 | Yes |  |
| kml | `parseKmzPlacemarks` | routed | 3 | Yes |  |
| kml | `readKml` | routed | 0 | Yes |  |
| kml | `readKmz` | routed | 2 | Yes |  |
| landxml | `landxml` | routed (same gate) | 0 (read) | yes |  |
| landxml | `parseLandXml` | routed (only when text has no lone surrogate) | 0 | yes | Otherwise TS. |
| las | `las` | routed for the LAS part only | 0 (read) | no (laz-perf) | Async FormatLib (Promise). |
| las | `parseLas` | routed | 0, always | yes | Sync. |
| las | `readLasFile` | routed for the LAS part only | 0 | no (laz-perf, a third-party WebAssembly engine) | Async. LAZ is decoded by laz-perf in TS, then the LAS bytes go to op 0. JSON said third=[]. |
| lwo | `lwo` | routed | 0 (read) | yes |  |
| lwo | `readLwo` | routed | 0, always | yes (earcut) |  |
| max | `readClassTable` | TypeScript only | none (read_class_table in read.rs is what readMax runs, so the class table is in Rust already) | yes | Walks the class directory. Not ported as an op (2026-12-14): TypeScript takes 0.13 microseconds a class (500 classes 67 microseconds, 5,000 0.68 ms), which a call's own overhead and the object of each class exceed. |
| max | `max` | routed | op 0 | yes | FormatLib read. |
| max | `maxRelease` | routed | op 2 | yes | Release from the summary stream. |
| max | `readMax` | routed | op 0 | yes (earcut in TS fallback) | Whole reader in Rust. |
| max | `scanMax` | routed | op 1 | yes | Scan of the streams. |
| maya | `buildMayaModel` | rust, not routed | 2 (probe) | Yes | Scene to MeshFile. Op 2 builds the model of a scene sent in flat (mayaFlat.ts `flatOfScene`, null for a scene not as mayaSceneOf makes one), checked to the bit in mayaWasm.check.ts. Kept in TS on measurement (2026-12-14, fresh processes, warm best / first median of 3, TS against module): sending the scene in costs about what read.ts takes to build (300 × 300 stored mesh: flatOfScene 23 ms, read.ts's whole build 46); 73 KB grid 0.68 / 3.1 against 1.35 / 6.3; 892 KB grid 5.8 / 15 against 9.2 / 25; 8.8 MB grid 46 / 72 against 105 / 152; 1,000 primitive nodes 11.0 / 22.0 against 9.9 / 21.6; 10,000 primitive nodes 105 / 130 against 84 / 134 (warm wins only where the work is generating primitives, and no first call wins). parseMaya's op 0 does the whole read and build in Rust. 2026-12-14: superseded by op 0. parseMaya reads the whole file from its bytes in op 0 (the scene never crosses), so op 2's scene-in-flat path has no caller in the editor. Op 0's ASCII numbers now take a plain-decimal fast path (ascii.rs `plain_number`, Rust's correctly rounded parse, the same values as Number; others still go through js::to_number): the native ASCII parse of a 300×300 grid 64.7 to 45.0 ms, the whole read 98.7 to 73.1. Before that fix op 0 already beat the TypeScript from about 8 KB (grid300 225 ms against 420, nodes10000 116 against 300) and lost about 0.5 ms below it (an 8 KB grid 3.5 against 2.9); what remains is decoding the answer's faces, one array each. 2026-12-15 (not re-timed): op 2 has no route since op 0 reads the file whole in Rust; its scene-in path starts with flatOfScene (23 ms on the 300 × 300 grid, JavaScript) and returns face arrays, which decode at about 29 ns each (yup.bench.ts). Stays TypeScript.  2026-12-15 (flat faces, phase 2): op 2 answers flat parts. Still TypeScript: the scene has to cross flattened (`flatOfScene`, inside the module's time here), and that costs more than the TypeScript build. Fresh processes, TypeScript / op 2, ms, first / warm: UsdExportDisplacement (383 KB) 9.2 / 12.8 and 1.5 / 3.0; ml_retarget (235 KB) 1.5 / 7.7 and 0.45 / 2.5; CubeGrid1 (189 KB) 5.0 / 8.6 and 1.2 / 2.8. The module loses first call and warm on every public scene tried. Stays TypeScript. |
| maya | `mayaSceneOf` | routed (ASCII from 200,000 bytes) | 1 | Yes | The scene sent flat (flat.rs: texts once, nodes, attributes and connections as u32 and f64 arrays), made into read.ts's MayaScene by mayaFlat.ts `sceneOfFlat` (byName shares the node objects). Gate `MODULE_MIN_BYTES` from mayaRoute.check.ts (2026-12-14, fresh processes): routed inputs win first and warm (209 KB grid 9.2 / 3.1 ms against 11.5 / 6.6; 2.7 MB of scripts 23 / 8.8 against 50 / 34; 8.8 MB grid 177 / 103 against 293 / 258; 4.6 MB of 10,000 nodes 80 / 44 against 111 / 93). Below it script-heavy text loses the first call (100 KB 3.8 against 2.8). Binary .mb stays TS at every size (20,000 nodes 37 against 33 warm, 61 against 35 first: building the scene's strings and indexes in Rust costs about read.ts's whole read). No editor caller, so no warm-up. Re-measured 2026-12-14 (mayaBin bench, bundled, plain node, a 4.87 MB FOR8 scene of 20,000 transforms): TypeScript 28.3 ms warm, 39.3 first; op 1 with sceneOfFlat 28.3 warm, 50.3 first. The binary path is already flat: op 1 sends binary scenes the same way (flat.rs's scene_flat), so the cost is elsewhere: op 1 alone is 22.8 ms warm, and building the Rust scene takes about a dozen owned Strings a node (create_node_at's path, parents, by-path and by-name keys, each attribute's key and values) plus the hashing of each text, which read.ts's objects also pay; sizing the scene's tables up front saved 0.4 ms and was reverted. A tie warm and a loss first call, so binary stays TypeScript (the route needs the scene's strings interned, not a crossing change). |
| maya | `maya (const)` | routed | 0 | Yes |  |
| maya | `parseMaya` | routed | 0 | Yes | TS fallback. |
| mcad | `answerNative` | TypeScript only | none | no: loads cadmpeg through the passed loader | async. Dispatcher for the worker's request. |
| mcad | `candidatesOf` | TypeScript only | none | yes | Extension to candidate formats. Tiny. |
| mcad | `readConverted` | TypeScript only | none | yes | Maps cadmpeg output to Converted. Tiny. |
| mcad | `alibre, catpart, edrawings, f3d, ipt, ironcad, par, prt, pvz, sldprt` | routed (via readNative) | op 0, op 3 | no: cadmpeg, OCC | async. Each is libOf(spec), so each one goes through readNative. |
| mcad | `CAD_LIBS` | routed (via readNative) | op 0, op 3 | no: cadmpeg, OCC | async. |
| mcad | `readNative` | routed (partly) | op 0 (sniff per candidate); op 3 (transmit fallback) | no: cadmpeg (convert), OCC (load), @rodeo.build/fcstd, @rodeo.build/step/read | async. Conversion and meshing are third-party engines. |
| mcad | `sniffOf` | routed | op 0 (always) | yes | Header sniff per candidate format. |
| mcad | `solidEdgeTransmitStreams` | routed | op 3 | yes | Scan of the compound file's transmit streams; TS fallback. |
| ms3d | `ms3d` | routed | op 0 | yes | FormatLib read. |
| ms3d | `readMs3d` | routed | op 0 (always) | yes | Whole reader in Rust. |
| navisworks | `navisworks` | routed | 4 (via navisworksModel) | yes | FormatLib, read only. |
| navisworks | `navisworksDirectory` | routed | 1 | yes | DbCache directory. |
| navisworks | `navisworksModel` | routed | 4 | yes | .nwc or .nwd model. |
| navisworks | `navisworksSections` | routed | 0 | yes | Section headers. |
| navisworks | `parseNavisworks` | routed | 2 | yes | Model and stats. The TS only copies the stats and converts face arrays (triangleRows). |
| navisworks | `readNwf` | routed | 3 | yes | Federation model list. |
| obj | `exportObj` | routed | op 3 when the module is in use (via objFiles) | yes | Joins exportObjParts. |
| obj | `exportObjFile` | routed | op 3 (via objFiles) | yes | Zip is made in TS by zipFiles. |
| obj | `exportObjParts` | routed | op 3 (via objFiles) | yes |  |
| obj | `obj` | routed | ops 0, 2 (read); op 3 (write) | yes | FormatLib. |
| obj | `objFiles` | routed | op 3 when the module is in use | yes | Names, colours and pictures resolved in TS (1 to 14% of the module time); lines in Rust, face indices pushed as digits (2026-12-13): bedlam-v2 162 ms warm against 416 to 454 TS, 100,000 boxes 607 against 1,147. |
| obj | `parseObj` | routed | op 0 (always) | yes (earcut, polygon-clipping in TS fallback) | Whole reader in Rust. |
| obj | `parseObjZip` | routed | op 2 | yes | Zip with its .mtl and pictures. |
| obj | `readObj` | routed | op 1 | yes | Same input; gives { file, materials }. |
| off | `off` | routed | 0 | yes | FormatLib, read only. |
| off | `readOff` | routed | 0 | yes | The files argument is ignored. |
| pdf | `exportPdf` | rust, routed when warm or patched (warmed by the editor's Export PDF and Print dialogs; the tables, lookups by id and children by parent kept with the module's copy since 2026-12-13, shared with SVG's op 1114) | vwx.wasm 1113 (pdf_write/gather.rs: the gather from the held drawing, the drawing and the writer in one call); pdf.wasm 202 and 210 as before | yes (polygon-clipping, plain JS) | To the module when its object index of the drawing is built, or kept from before an edit and patchable, and the drawing has objects (exportPdfHeld); the TypeScript otherwise. JSON third=[] misses polygon-clipping. 2026-12-13: write_draw.rs's push_num has svg.wasm's fast path for toFixed(3) (the double v * 1000 rounded where its fraction is more than 2^-12 from a half, below 2^40; js::push_fixed otherwise), so a warm export of 100,000 made-up objects takes 110 to 120 ms (was 124), against the TypeScript's 166 to 215; pdfHeldExport.check.ts compares 2,992 exports, none differ. A drawing just opened still goes to the TypeScript, and not for the Rust: the module's own work on a first export is about 200 ms (index 70, gather 53, drawing 61), level with the TypeScript, but its memory grows about 235 MB during the call, and V8 answers each grow of tens of MB by starting a collection of the whole JavaScript heap and finishing it at once inside the call (--trace-gc: two Mark-Compacts of 169 ms, "external memory pressure", "finalize incremental marking via stack guard"), so the first export takes 570 ms. A grow made while the page is idle would let that collection run alongside; growing the module's memory ahead (when it is started again after a call, to the size it last needed) keeps untouched pages out of RAM but counts against Windows' commit limit, a trade not yet made. Then pdf_text.rs's pieces sets a line of only WinAnsi's own characters (0x20 to 0x7E, 0xA0 to 0xFF, tabs, control characters left out) as one piece straight away, with no unit per character (pdfTextWasm.check.ts: 26,306 comparisons agree): a warm export 105 to 112 ms. With the module's memory grown ahead while idle (tried from outside, through rodeo_alloc and rodeo_free, after the renewal), a first export took 218 to 229 ms against the TypeScript's 212, the collection running during the idle wait. Nothing in the editor built that index before (no other call asks for operation 1092 or 1090), so the editor's exports all went to the TypeScript; now the Export PDF and Print dialogs build it while the user chooses (warmExportPdf, Model.warmHeldExport, operation 1092, after the dialog has painted), the drawing as the export sees it (one with hidden objects is not warmed), and a first export a second later goes to the module: 163 to 184 ms against the TypeScript's 186 to 274 on 100,000 made-up objects (the index and its collection, 82 ms, taken while the dialog is open). The index stays for later exports and edits patch it: about 170 MB of the module's memory for those 100,000 objects. pdfHeldExport.check.ts holds it (a warmed drawing's first export is the module's and the TypeScript's bytes, a small one's too). 2026-12-14, no size gate: any drawing with objects goes to the module once warmed. Measured bundled (no tsx), the first export after the warm-up and the best warm, TypeScript / module, ms, on the public samples of 1 to 137 objects: SVG first 1.0 to 13.3 / 0.07 to 0.90, warm 0.0028 to 0.63 / 0.0025 to 0.46; PDF first 1.2 to 13.3 / 0.15 to 1.04, warm 0.033 to 0.66 / 0.024 to 0.41 from 7 objects; the page first 0.34 to 15.6 / 0.07 to 1.2, warm 0.024 to 0.69 / 0.018 to 0.46 from 7 objects. What closed it: the PDF warm-up makes one export and drops it (the index alone left the writer's code to compile in the first export, 3 to 8 ms); layers() and classes() made once per held Doc (model_gather.rs's lists); pdf_text.rs's per-character units hold their font borrowed and their escaped bytes inline, the glyph widths in dense tables instead of SipHash maps, a CJK collection's spec inserted once (the Ladybug samples' text went from level to 1.4 to 1.6 times faster); write.rs frames the file's objects and xref with no format!. Left: on the 1-object sample the PDF is level warm (0.0052 against 0.0053) and the page, which draws nothing there, is 0.0012 against the TypeScript's 0.0003 (the call's own cost); format.wasm's per-call encoder cache and wasm.ts's per-call closures are being cut for that. 2026-12-14: an export asked for a layer id the drawing doesn't have was the only hand-over left on the samples and made-up drawings (208 exports each in pdfHeldExport and svgHeldExport); ops 1113 and 1114 answer findLayer's error (`unknown layer id: <id>`) now, 0 handed. The route sends it to the module too: drawPdf alone throws in 0.003 ms warm against the call's 0.010, but checking the ids in the TypeScript first would read the layers on every export the module makes (pdf.md). 2026-12-14: the gate no longer builds the TypeScript object index on a drawing just opened (Model.hasObjects reads the layer records; heldGates.check.ts: the same answer as layers() and objects() on 471 drawings). The warm-up of a lazily opened drawing, before / after, ms (fresh processes, median of 5): the largest public sample PDF 165 / 59, SVG 151 / 73, the page 153 / 76; 100,000 made-up objects 566 / 250, 516 / 212, 565 / 241; the first export unchanged; level with the index already built (pdf.md). |
| pdf | `openPdf` | routed (module holds files up to 256 MiB; needs-CMap pages go to TS) | 161 (open), 162 (page); inner decoders 0 to 2, 3 to 14, 18 to 19, 20 to 23 | yes (async) | Summary and pages come from the module; fallback to openPdfTs. |
| pdf | `pdf` | routed (read) / rust, not routed (write) | 161, 162 | yes (async read) | FormatLib. |
| plan | `chiefPlanRefusal` | routed | 1 | Yes |  |
| plan | `chiefPlanSave` | routed | 0 | Yes |  |
| plan | `plan (const)` | none (spec only) | - | Yes | No reader or writer. |
| ply | `exportPly` | routed (gated) | op 2 (op 1 kept) when moduleWritesPly, the model sent flat (plyFlat) | yes | Gate (2026-12-15, headless Chromium 156, fresh page on a cached module, best of 3, gates/ scratch): unwarmed, binary and text both cross near 2,000 triangles (1,600: 2.50 against 2.32 and 3.71 against 3.30 ms; 2,222: 2.62 against 2.87 and 4.28 against 4.47), so 20,000 numbers stays; warm or hot (ply.wasm warmed by the editor's formatWarm), binary and text from three triangles (27 numbers, was 90 binary and 27 text): the first call wins at every size measured from one triangle, 0.055 ms against TypeScript's 0.23 at one triangle, 0.78 against 1.63 binary at 1,024, 1.48 against 2.22 text at 1,024; the warm call is level at one or two triangles (Chromium 1.4 and 1.6 µs against 1.6 and 1.9; Node loses by 20%), so the floor stays above them. Before 2026-12-15 the gate was 2026-12-14's: binary from 20,000 numbers unwarmed, 90 warm or hot (op 1's binary went to the module at every size and lost a tiny model's first call, 1.3 ms against 0.2); text from 20,000 unwarmed, 27 warm or hot, where pieces average 9 numbers or more (every piece with a triangle; was 30,000, 180 and 36 until push_num's faster printing, below). Before (op 1 at tail-rust-w8) and after (op 2), warm, ms, TypeScript in brackets: binary 10 triangles in pieces of 1 0.0055, now 0.0035 (0.0056); 1,000 in pieces of 4 0.19, now 0.092 (0.74); 11,112 in pieces of 4 1.91, now 0.96 (4.53); 333,334 in one piece 31.9, now 23.6 (327); text 100 in pieces of 4 0.077, now 0.057 (0.068); 1,000 in pieces of 2 1.01, now 0.78 (0.82); 11,112 in pieces of 4 8.46, now 6.46 (8.46); 111,112 in pieces of 64 58.4, now 44.0 (98.4). First calls unwarmed: binary 11,112 in pieces of 4 6.76, now 4.23 (10.1); text 11,112 in pieces of 4 15.4, now 11.8 (17.2). What changed: one stamped corner table for all pieces (no HashMap per piece), float32 vertices and u32 faces, integers by their own digits, the answer written in place, blocked loops (tier-up within a first call). Text in pieces of 1 or 2 triangles stayed in TS until push_num (the format crate's number printing, RUST.md Printing numbers) became faster than V8's (2026-12-14): text warm, op 2 before and after it, ms, TypeScript in brackets: 3 triangles in pieces of 1 0.0047, now 0.0031 (0.0038); 100 in pieces of 1 0.11, now 0.044 (0.11); 1,000 in pieces of 4 0.59, now 0.23 (0.98); 11,112 in pieces of 1 12.3, now 5.27 (14.4); 333,334 in one piece 92.4, now 49.8 (397). First calls unwarmed: 11,112 in pieces of 1 18.6, now 11.1 (22.1); 2,223 in one piece 2.42, now 1.97 (2.66), in Chromium 156 2.2 (2.5). plyExportRoute.check.ts: 46 models, both forms, unwarmed, compiled, reused and warmed, no tolerance. |
| ply | `parsePly` | routed | op 0 (always) | yes | Whole reader in Rust. |
| ply | `ply` | routed | ops 0, 1 | yes | FormatLib. |
| ply | `plyFromWasm` | routed (adapter) | none; post-step on op 0's point run | yes | Per-point loop in TS that builds {at, tag} for every point. |
| rhino | `export3dm` | routed (partly): prismOf and flatOf per piece, when the module is in use | 60 (prism), 61 (flat), as flat numbers that prism.ts and flat.ts make into objects; 43 and 46 are the object forms, checked only | No | Writes through rhino3dm (passed in), which is most of the time. Measured 2026-12-14 (fresh processes, median of 3; made-up drawings of boxes, floors and tilted boxes, one piece per object, module in use against not): first call 1,000 objects 182.5 against 176.8 ms, 10,000 objects 1,190 against 1,150; warm 114 against 110 and 1,073 against 1,069 (about 3% on a first call, level warm). Per piece, 10,000 pieces, warm: prismOf 23.3 against 19.7 ms, flatOf 52.5 against 18.0 (flatOf's 2,000 flat surfaces and 4,000 tilted boxes). The object forms (43, 46) lost on prisms: 34 against 25 ms, the crossing of 4,000 prisms' rings as objects. The file read back is the TypeScript's, ids and uuids left out (rhinoExportRoute.check.ts). Not done: the TypeScript's pieceMesh (about a quarter of an export by profile: its quadPairs, corner and id helpers, then rhino3dm's calls, which stay) is the next lever, outside prism and flat; a batch prism call per export was not built, since the per-call overhead is 0.5 µs and the Rust part is the cost. earcut and polygon-clipping are JS. |
| rhino | `parse3dm` | routed (partial) | 0, 1, 2, 3, 42, 48 | No | rhino3dm walks the file; Rust covers pages, properties, linetypes, mappings, subd, hatch. |
| rhino | `read3dm` | routed (partial) | 0, 1, 2, 3, 42, 48 | No | Generator; same path as parse3dm. |
| rhino | `read3dmAll` | routed (partial) | 0, 1, 2, 3, 42, 48 | No | Async; same path. |
| rhino | `rhino (const)` | routed (partial) | 0, 1, 2, 3, 42, 48 | No | Read is the parse path; write is export3dm. |
| rvm | `parseRvmAtt` | routed | 1, always | yes |  |
| rvm | `readRvm` | routed | 0, always | yes (earcut) |  |
| rvm | `rvm` | routed | 0 (read) | yes |  |
| rvt | `isRevitBytes` | rust, not routed | 64 | Yes | Format detect. 2026-12-14: reads the root directory (the header, then the directory chain's sectors through the FAT, as far as it needs) instead of scanning every byte for the name, so a 200 MB file takes 0.002 to 0.004 ms, not up to 345 ms with the name absent. Op 64 takes the header and directory only and agrees to the bit, but at these sizes the call itself costs more (0.003 to 0.009 ms), so the walk stays TypeScript: there is no bulk left to move. A compound file whose directory can't be followed (cut short, a damaged chain) falls back to the old scan, so a damaged .rvt still goes to the reader, which says what is wrong. The answer changes only where the old scan found the name outside a readable root directory (in stream data, under a storage, unlinked); all 695 public samples answer as before (rvtIsRevitBytesWasm.check.ts). Kept audit 2026-12-15 (Node): a 30 MB .rvt, TypeScript 4.3 us warm against the module's 1,509 us (the whole file crosses in). A 1 KB head of a .rvt: TypeScript 3.5 us warm, module 0.47 us warm, but the module's first call 1,287 us against 238 us, and the gain is about 3 us per open. Stays TypeScript; a head-only op would be needed for any gain. |
| rvt | `readDetailWith` | TypeScript only | - | No | Drives rvt-rs, second build. |
| rvt | `readerTrapped` | TypeScript only | - | Yes | Tests the error type only. |
| rvt | `readPlainWith` | TypeScript only | - | No | Drives rvt-rs. |
| rvt | `readWith` | TypeScript only | - | No | Drives rvt-rs (third-party WebAssembly). |
| rvt | `readRevit` | routed (when warm) | 41 | Yes | 2026-12-14: the TypeScript reads the five streams it needs (BasicFileInfo, PartAtom, ProjectInformation, TransmissionData, RevitPreview4.0; 0.3 to 21 KB each) and hands only those to the module, so the file never crosses. Routed once op 41 is warm: warm.ts's made-up families and projects warm it when a picker opens or a .rvt/.rfa drop starts (formatWarm.ts `warmFormat("revit")`). First call after the warm-up, TypeScript / module: 30 MB project 4.2 / 1.3 ms in Node, 2.8 / 0.8 in Chromium; 0.3 MB family 1.5 / 0.94 in Node, 1.6 / 0.8 in Chromium. Warm in Node: 0.27 / 0.17 on the project, 0.23 / 0.26 on the family (within noise). Unwarmed, the module still loses (5.2 against 4.2 ms), so an unwarmed call stays TypeScript. The answer is still built as objects. All 695 public samples read the same (rvtReadRevitWasm.check.ts). |
| rvt | `readRevitBuilding` | routed (partial) | 2, 3, 4, 45 | No | rvt-rs reads the model. Op 45 via revitBuilding's ifcOpenings; op 4 via levelsOfPartitions; 2, 3 via grids. Op 21 is not reached on this path. |
| rvt | `revitBuilding` | routed (partial) | 45 | No | The optional ifc callback runs rvt-rs; cutVoids and earcut in TS. Op 70 stays TypeScript (`revitBuildingTs`), not routed. Its one pass now finishes in one run: where a door's outline is wanted and the IFC text is not yet given, the module answers needIfc and keeps the run, and op 65 finishes that same run with the text (`revitBuildingWasm`; no second read of the input, no restart from the first entity). It matches the TypeScript on every public project sample of 100 KB or more (42 files; the 2025 sample is the one that waits for the text). It still loses in Chromium's import worker, timed with the IFC text made once so only the build is compared: omar-studio-34 first call 288 ms against 210, warm 207 against 133; dosymep 2025 warm 747 ms against 569 to 598 (the first call 314 for the pass to the text, 724 for the finish). Of the finish, the 39 MB text goes in and the 147 MB answer comes out; the answer's face lists are the cost, each face a JavaScript number array. buildingWrite.ts's addMeshElements (ownBodies, cornersOf, areaOf, boxUvs, partsOf) and vwx's mesh placement read those faces as number[][][], so they cannot come back flat without changing those consumers, which is not done here. Op 45's STEP parse reads numbers without a String (native 270 to 240 ms). |
| vwx | `cornersOf` (buildingCorners.ts: the building write's element comparison) | routed (own frames in runs of about 1M points; turned frames one job a call; module in use) | 1094 | Yes | Flat in, flat out (building_corners.rs): the pieces of every element's bodies, the counts and the frames in three typed arrays, the corners back as views. Same numbers to the bit: Math.cos/sin and Math.min/round through the engine's own functions and js::, no fused multiply-add; corners unique by rounded place (first place, last value), sorted by place. Non-finite input hands over. Two fixes on the way: the Rust hash mixes the high bits (rounded coordinates have zero low bits: the first version took 700 ms native, now 84 ms). Measured 2026-12-15 in Node, fresh processes, five interleaved pairs, TypeScript / module (corners total, whole write, ms, medians): dosymep 596 / 307 corners, write 4433 / 3738; omar 180 / 98, write 2442 / 1687. The first call is inside those numbers (each process fresh). buildingCornersWasm.check.ts: 375 + 314 elements of both samples, every turned and mirrored frame, 6,818 made-up comparisons, all agree; dumps of the seeded Revit import unchanged (sha 187efdd2, 79319cb4). |
| rvt | `rvt (const)` | routed (partial) | 2, 3, 4, 45 | No | As readRevitBuilding. |
| rvt | `revitBuilding`, flat faces (RUST-COVERAGE: needs flat `MeshPart.faces`) | unblocked; op 70 unrouted | 70 | No | Revit import, Chromium, 2026-12-15 (the split is in the commit message): the glTF faces that `revitBuilding` reads come from gltf op 0 as `number[][]` (`parseGltf(read.glb, …, facesOnly)`), 306 ms on dosymep (2025 sample, 532 parts) and 142 ms on omar (found-2026-12-07b, 1,241 parts), measured alone. Op 70 in Rust would free that and the TypeScript's own rebuild of each face (the x1000 and axis swap in `revitBuilding`, inside its 409 ms TypeScript rest on dosymep, not timed alone), but its answer is 147 MB of `number[][]` faces that cost more to make than Rust saves. A flat `Float64Array` per part (faces, not arrays) would free the 306 and 142 ms plus that copy, once MeshPart.faces can be flat: the Cal decision.  2026-12-15 (flat faces, phase 1): MeshPart.faces is now flat (`xyz` and `starts`, format's flatFaces.ts), so the case above is unblocked. Not routed; the routing decision is still open. 2026-12-15 (flat-p2): rvt's glTF read is flat now: bodies_by_entity takes the flat parts from rodeo_gltf::read::read_parts (no Value per face), and rvtBuilding.ts makes the bodies from xyz and starts. The Node harness on the whole editor import, alone: dosymep 2025 23.5 s to 22.5 s, peak 1229 to 1179 MB; omar-studio-34 12.5 s to 12.4 s, peak 680 to 702 MB (peak noisy). Op 70 is still not routed and was not timed in Chromium: its answer is the same 147 MB of number[][] bodies, because vwx's Body.faces (and src/app/buildingWrite.ts) take number[][]; flat bodies need that type changed, outside rvt. The rvt bridge (flatModelSlot) is dropped: no rvt answer has a parts, tree, file or mesh wrapper. |
| rvt | `rvt-rs` `modelToGlb`, `savedParameters`, `open`, `modelToIfcStep` | third-party WebAssembly | none | No | Not Rodeo's code (vendor/rvt-rs). Chromium, 2026-12-15: open 8,044 / 6,045 ms, glTF 640 / 390, savedParameters over 3,000,000 ids 762 / 913, modelToIfcStep 982 / 0 (dosymep / omar). Their share of the import is about two thirds on dosymep. The grids' savedParameters now runs in its own worker (revitGrids.worker.ts), beside the open. |
| sh3d | `yUpModel` | rust, not routed | 2 | Yes | Per-vertex rotation of every face of an imported 3DS/Collada/KMZ model; called only on the TS read path (read.ts's parseModelEntry); ops 0 and 1 turn the models they read in model.rs. Op 2 (y_up.rs) is yUpModel on the whole MeshFile, to the bit (yUpWasm.check.ts, 2026-12-14: 6,000 made-up and mutated files and the 105 public models). Measured 2026-12-14 (esbuild bundle, plain node, first call the median of 3 fresh processes, warm the best of 8), a z-up file of triangles in parts of 100, TypeScript / op 2, ms: 10 triangles first 0.08 / 2.1, warm 0.005 / 0.07; 1,000 0.28 / 3.2, 0.07 / 0.53; 100,000 2.8 / 47, 1.4 / 17; 1,000,000 42 / 363, 38 / 181; a tree of one instance, 1,000 1.9 / 3.4, 0.09 / 0.59; 100,000 14 / 50, 9 / 21. The TypeScript makes one array per face and nothing else, so the copy of the faces in and out costs 2 to 12 times the work; it stays TypeScript. 2026-12-14: reached only by readHome's TypeScript fallback for 3DS, Collada and KMZ models; with the module, readSh3d reads homes of 4,096 bytes or more in op 0, which turns their models in Rust; smaller homes read in TypeScript (the gate, 2026-12-15) and call yUpModel, where it is the faster side. Its answer is number[][] faces, so the arrays are made on the JavaScript side whatever the module does (the row's 2.8 against 47 ms is that copy). 2026-12-15 (yup.bench, 100,000 triangles in parts of 100, warm best, plain node): TypeScript yUpModel 1.87 ms, op 2 17.5 ms; decoding the output's 100,000 faces alone (encodeValue's bytes, decodeValue oneBuffer) takes 2.9 ms, more than the whole TypeScript, so no module that answers number[][] faces can win; the flat variant in the same bench (every coordinate copied into one Float64Array, the rotated faces built in JavaScript) takes 5.9 ms, three times the TypeScript. Stays TypeScript.  2026-12-15 (flat faces, phase 2): op 2 answers and reads flat parts, and yUpModel is routed from 10,000 triangles (`yUpModelRouted` in read.ts, the three reader calls). Measured in fresh processes on flat parts of 100 triangles, TypeScript / op 2, ms, first call / warm best of 8: 100 triangles 0.17 / 2.0 and 0.077 / 0.035; 1,000: 1.2 / 2.8 and 0.33 / 0.18; 10,000: 5.5 / 5.2 and 3.9 / 1.6; 100,000: 39 / 24 and 35 / 13. Below 10,000 the module loses its first call by about 2 ms, so the gate is there, where first call is level (5.5 against 5.2) and warm wins 2.4 times. The routed and TypeScript results agree to the bit (`.flat` check, 100 to 30,000 triangles, module in use and not). Routed. |
| sh3d | `readSh3d` | routed (gated) | 0 | Yes | Module from 4,096 bytes of home (SH3D_MODULE_MIN_BYTES, 2026-12-15; was every size once in use, which lost on a 2-wall home: 1.6 against 3.4 ms first). Chromium, cached-module fresh page, first call, TypeScript against module, ms: 150 walls (1,350 bytes) 4.58 against 4.98 (loses 9%), 250 walls (2,025) 5.21 against 5.45, 500 walls (3,666) 8.01 against 7.39 (wins 8%), 451 KB public home 49.4 against 38.1 (wins 23%). Warm: 150 walls 428 against 384 µs; 50 walls 146 against 138. No warm-up yet. |
| sh3d | `sh3d (const)` | routed (gated) | 0 | Yes | Read as readSh3d. |
| sh3d | `sh3dCuts` | routed (gated) | 1 | Yes | Module from 4,096 bytes of home (SH3D_MODULE_MIN_BYTES, 2026-12-15). Chromium, cached-module fresh page, first call, TypeScript against module, ms: 150 walls 4.38 against 4.12 (wins 6%), 500 walls 7.65 against 5.83 (wins 24%), 451 KB public home 50.4 against 34.6 (wins 31%). |
| shapefile | `expandSets` | glue (the read is routed) | none (decodes routed output of op 0) | yes | Per-feature and per-vertex expansion of the flat form. Not ported (2026-12-14): TypeScript takes 6 to 28 nanoseconds a vertex (1,000 features of 100 corners 0.59 ms; 100,000 features of 3 corners 19 ms; 300,000 vertices 2.3 ms), and a module would have to return one object per vertex, which costs at least as much to decode. compact.ts's head records the same finding for the module building objects. 2026-12-15: this is the glue that makes the API's JavaScript objects from op 0's flat answer; the reading itself runs in Rust, and objects made in JavaScript can only be made here. |
| shapefile | `expandShpRead` | glue (the read is routed) | none (decodes routed output of op 1) | yes | Same, for the .shp read (its expansion is expandSets' loop, the same numbers). Not ported (2026-12-14), for the same reason. 2026-12-15: this is the glue that makes the API's JavaScript objects from op 1's flat answer; the reading itself runs in Rust, and objects made in JavaScript can only be made here. |
| shapefile | `projectionFile` | rust, not routed | 11 | yes | EPSG to .prj text lookup. Op 11 checked on every code to 40,000; 3.6 µs a call against 0.1. Kept audit 2026-12-15 (Node, 4 codes per run): TypeScript 0.033 us warm, 27.5 us first, against the module's 0.49 us warm and 37.7 us first (about 15 times). Per-call crossing of the text. Stays TypeScript. |
| shapefile | `dbfTable` | rust, in the routed export | 6 (probe, dbf_op); 5 (set_op writes the .dbf with write.rs dbf_table) | yes | Export Shapefile's tables are written in Rust: shapefileSet's routed op 5 writes each set's .dbf with the same dbf_table. The TypeScript dbfTable is that route's fallback; op 6 alone (a table without its shapes) is a probe and TS is faster on long tables there. |
| shapefile | `dbfTableWasm` | routed (gated: DBF_MODULE_MIN_ROWS 1,000, 2026-12-15) | 6 | yes | dbfTable (write.ts) writes through it from 1,000 rows when the module is in use. Headless Chromium, fresh page first call (median of 5), TypeScript against module, ms: 500 rows 2.2 / 3.3 (loses, so the gate is above it), 1,000 4.3 / 3.9, 2,000 7.5 / 5.2, 3,000 11.4 / 6.4, 10,000 34.5 / 12.1; warm best 500 rows 1.2 / 0.4, 10,000 24.5 / 5.2. The same bytes: shapefileWriteWasm.check.ts (400 made-up sets, the public samples), shapefileExportRoute.check.ts passes. Earlier 2026-12-15 notes: 2026-12-15: the Rust cloned every text cell, built a String for each number's fixed-point text (twice: the width and the record) and allocated in decimalsOf on every try; now one reused buffer and borrowed text, the same bytes (shapefileWriteWasm.check.ts: 400 made-up sets and the public samples). Native (dbfbench, best of 8): 10,000 rows 10.0 → 2.8 ms, 200,000 rows 193 → 67. Node, warm best, TypeScript against module: 10,000 rows 19.4 / 6.3 ms, 200,000 rows 411 / 133. First call in a fresh process, TypeScript against module: 100 rows 1.3 / 3.1 ms, 1,000 rows 4.5 / 4.8, 3,000 rows 9.8 / 8.1. Routed from 1,000 rows, the gate the Chromium numbers above set. |
| shapefile | `fieldsOf` | rust, in the routed KML and GeoJSON reads | 7 | yes | In Rust in the product (2026-12-14): kml.wasm's ops 0 and 2 and geojson.wasm's op 2 link shapefile's crate and run geo.rs's fields_of (shapefile_sets' table) inside their one call, and those reads are routed; the TypeScript runs only as their fallback. Op 7, one call per set of records, is a probe and loses on its crossing (416 ms against 109 at 100,000 records), so nothing calls it. |
| shapefile | `polygonOf` | rust, in the routed KML and GeoJSON reads | 9 | yes | In Rust in the product (2026-12-14): kml.wasm's ops 0 and 2 and geojson.wasm's op 2 link shapefile's crate and run geo.rs's polygon_of inside their one call, and those reads are routed; the TypeScript runs only as their fallback. Op 9, one call per polygon, is a probe and loses on its crossing (190 ms against 28 at 300,000 corners), so nothing calls it. |
| shapefile | `recordsOf` | rust, in the routed KML and GeoJSON reads | 8 | yes | In Rust in the product (2026-12-14): kml.wasm's ops 0 and 2 and geojson.wasm's op 2 link shapefile's crate and run geo.rs's records_owned inside their one call, and those reads are routed; the TypeScript runs only as their fallback. Op 8, one call per feature, is a probe and loses on its crossing (366 ms against 7 at 100,000), so nothing calls it. |
| shapefile | `shapefileFiles` | routed (gated) | 5 (via shapefileSet) | yes | Builds the zip's files; the set goes to the module as shapefileSet routes it. |
| shapefile | `shapefileSet` | routed (gated) | 5 (set_op) | yes | Re-timed 2026-12-14 with the flat input (the features cross as a structure of counts and typed arrays of vertices, not an object a vertex: the module 2.0 to 2.3 times faster warm from 300 features, 2,000 polygons of 100 corners 9.7 ms against 20.6 in TypeScript, where it was 1.5 to 1.9 times faster with objects). Fresh-process first calls (shapefileExportRoute.check.ts, median of three processes each side): the module's first call pays about 2 ms over TypeScript's, the floor the probe dbfTableWasm pays too, so it wins or ties only from a size where that is covered: points from 1,500 (8.0 against 8.1 ms; 1,000 is 6.8 against 6.0, a 13% loss), lines from 750 and polygons from 500 (at 300 to 500 features the module's first call was 10 to 55% slower, so the gate went up from 300 to 1,500 for one gate). MODULE_MIN_FEATURES is now 1,500, one gate for the three kinds; below it sets stay in TypeScript (at 1,000 lines and polygons the module wins its first call too, but a single gate was kept). Export Shapefile starts the module for one. Warming (2026-12-14): once `wasm.warm(5)` (the editor warms shapefile.wasm while Export Shapefile asks) every set goes to the module, whose first call then wins from one feature (Chromium 156: 0.07 ms against 0.54, 1,000 lines 2.8 against 5.6); unwarmed the gate goes from 1,500 to 2,000 (fresh Node processes: 1,500 points with heights 7.9 ms against 7.4 in a later run, 2,000 points 9.0 against 9.4; Chromium wins from 1,000 lines, 5.5 against 5.6). shapefileExportRoute.check.ts times unwarmed, warmed and reused first calls. |
| shapefile | `shapefileSets` | rust, in the routed KML and GeoJSON reads | 10 | yes | In Rust in the product (2026-12-14): kml.wasm's ops 0 and 2 and geojson.wasm's op 2 link shapefile's crate and run geo.rs's shapefile_sets inside their one call, and those reads are routed; the TypeScript runs only as their fallback. Op 10, one call per set of records, is a probe and loses on its crossing (620 ms against 155 at 100,000), so nothing calls it. |
| shapefile | `shapefileSetWasm` | routed | 5 | yes | What shapefileSet runs for 1,500 features or more (MODULE_MIN_FEATURES). |
| shapefile | `Tally` | rust, in the routed KML and GeoJSON reads | none (Tally in rust/src/geo.rs, no op) | yes | Counter class; the KML and GeoJSON modules' reads keep theirs in Rust. |
| shapefile | `checkIndex` | routed | 4 | yes | .shx against records. |
| shapefile | `parseDbf` | routed | 2 | yes | Attribute table, whole read. |
| shapefile | `parsePrj` | routed | 3 | yes | WKT to coordinate system. |
| shapefile | `parseShp` | routed | 1 | yes | Geometry per record. |
| shapefile | `readShapefiles` | routed | 0 | yes | Set read, whole .shp, .shx, .dbf, .prj read. Names sorted in TS. |
| shapefile | `shp` | routed (read) | 0 | yes (write takes a Shapefile object, plain) | FormatLib. Read routed, write is shapefileFiles in TS. |
| skp | `exportSkp` | routed (geometry) | 5 | no (openskp) | 2026-12-15: writeNode's geometry is op 5 (geometry.rs: faces joined, healed and outlined, corners welded, soft edges, UV pins, polylines), handed out flat and fed to openskp by write.ts `emitRouted`; the bytes are routed and TypeScript's the same (skpWriteWasm.check.ts, 2017 and 2025, GUIDs seeded). On bedlam-v2 (447,000 triangles) TypeScript 370 to 482 ms, routed first 417 then 301 to 339 (warm about 20% faster); small drawings level (9 against 11 ms, 3 against 4). openskp's writers (plain JavaScript) are 63% of the export and still TypeScript: next. 2026-12-15 (classic writer): the 2017 export's writer is Rust too (classic.rs, op 6, with textures, UV-pinned faces and construction points; openskp's GUIDs are replayed on fallback); routed only when warm (formatWarm warms skp when Export SketchUp asks its version). The check writes 12 of 12 2017 exports with the module, byte-identical to TypeScript and openskp. 2026-12-15 (2025 writer, step 3): texture materials, UV pins, non-ASCII names and construction points in Rust; the 2025 export routes too: 15 of 15 public 2025 exports agree to the byte, addCircle still openskp. Timings, Node (skpWriteWasm.check.ts, SKP_TIMING=1): bedlam-v2 (7,673 KB) TypeScript 376 to 442 ms, module 107 to 111 ms after warm-up, warm 100 to 130 ms; a 40x made-up drawing TypeScript 58 to 63 ms, module 28 to 29 ms, warm 23 to 27 ms. Chromium (playwright, dev server, fresh page each, module from the HTTP cache): bedlam-v2 TypeScript 303 to 460 ms, module first call after warm-up 203 to 206 ms, warm 94 to 117 ms; 40x drawing TypeScript 47 to 85 ms, module first 41 to 44 ms, warm 22 to 26 ms. Output identical on both drawings. 2026-12-15 (2025 writer, not yet ported): openskp's createVff is still every 2025 export (0 routed; the check counts them as fallback2025). Node, bedlam-v2: openskp 546 to 667 ms over three runs in one process, 1.59 MB out; the time is openskp's own writer (GC, addCurveEdges, deflate, crc32, the record writer), not the geometry. Scope and port order are in docs/formats/skp.md, Next 0. 2026-12-15 (stage 2, step 1): addLayer and addMaterial (colour) are recorded by vffRecord.ts and replayed by op 8 (vff.rs); model.dat is openskp's to the byte for made-up drawings (skpVff.check.ts); not routed, as the material.xml entries are still openskp's. 2026-12-15 (stage 2, step 2): faces on the root editor (addFace with holes, its vertices, edges, loops and pools) are op 8 too, model.dat openskp's to the byte for a box, holes and 1,000 quads (skpVff.check.ts); not routed. 2026-12-15 (stage 2, step 3): definitions, groups and instances (begin, end, place) are op 8 too, model.dat openskp's to the byte for symbols placed three times, nested groups, empty groups and 160 seeded definitions (skpVff.check.ts); not routed. 2026-12-15 (stage 2, step 2b): edge flags from the flagger, polylines and arcs (addPolyline, addArc: runs and curve records) are op 8 too, model.dat openskp's to the byte for soft faces, polylines and arcs (skpVff.check.ts); not routed. 2026-12-15 (stage 2, steps 3 and 4): the whole 2025 file is openskp's to the byte (openskp's zip around the module's model.dat); write.ts routes 2025 warm-gated with a replay fallback; 0 of 10 made-up 2025 exports routed (9 textured, 1 non-ASCII name), all agreeing with openskp (skpWriteWasm.check.ts). 2026-12-15 (opt-skp-2025-s4, step 1): texture materials (addTextureMaterial, applied size in the stream) and faces positioned by three UV pins are op 8 too; model.dat and the whole file openskp's to the byte with textures (skpVff.check.ts); still not routed: all 10 2025 drawings hold construction points (step 3); non-ASCII names are routed (step 2, opt-skp-2025-s4): openskp folds names with toLowerCase, and Rust's str::to_lowercase gives the same strings for every code point and every final-sigma context (swept against V8: 1,460 changed code points, 1,112,064 sigma contexts, 0 differences), so vff.rs folds with it; skpVff.check.ts compares a clash pair for every changed code point, and named words, to openskp to the byte. 2026-12-15 (opt-skp-2025-s5, step 1): the 2025 recorder's addCurveEdges copied the editor's whole edge map per curve (quadratic) and no longer does; vff.rs keeps its maps in a fast hash and moves its pools instead of cloning them. bedlam-v2 2025 export, Node, warm: 430 to 265 ms, the same bytes (sha256 before and after). Native op 8 replay 98 to 28 ms. Step 2: the recorder's keys are typed arrays (no string per vertex or edge): Node warm 265 to 215 ms, same bytes. Step 3: addCircle is op 8 (CALL_CIRCLE) and routed in the 2025 recorder, byte-identical to openskp for circles in the root and in a definition and 40 seeded ones (skpVff.check.ts); write.ts does not call it. Step 4, timings (2026-12-15): Chromium, bedlam-v2 2025 export, fresh page, module from the HTTP cache: openskp 657 to 705 ms first and 470 to 528 ms after; routed first call after the warm-up 340 to 347 ms, warm 193 to 229 ms; the bytes are openskp's. Node warm: 426 to 431 ms at the base, 207 to 237 ms now. Step 5 (opt-skp-2025-zip, 2026-12-15): the zip container is Rust too. zip.rs (op 10) builds openskp's buildSkp, buildZip, integrity word and history constant from the entries vffRecord.ts lists in openskp's order (after openskp's finalize), and deflate.rs (op 9) is fflate 0.8.3's deflateSync byte for byte (deflateWasm.check.ts: 1,672 buffers at levels 0, 1, 6, 9 from 0 B to 8 MB; skpWriteWasm.check.ts: all 187 zip entries of the 2025 files). The whole files equal openskp's to the byte (skpWriteWasm.check.ts, 31 cases, 12 of 12 2025 zips from the module, and skpVff.check.ts, three runs each); a refusal falls back to openskp's build. bedlam-v2 in Node, warm: openskp 576 to 743 ms, routed 152 to 163 ms (193 to 199 ms with openskp's zip in its place); the 43 entries deflate in 24 ms in the module against fflate's 44 ms. Chromium, headless, fresh page: openskp 635 to 643 ms first and 446 to 480 ms after; routed first call after the warm-up 275 to 284 ms, warm 145 to 166 ms; the identity run gives the same bytes. The recorder is still TypeScript (vffRecord.ts) and calls op 8 for the model.dat. |
| skp | `parseSkp` | routed for the location only | 0 | no (openskp, a third-party WebAssembly engine) | The geometry comes from openskp; only readSkpLocation is routed. |
| skp | `readSkpLocation` | routed | 0, always | yes | Bytes in; location and shadow settings. |
| skp | `skp` | routed (location) | 0 | no (openskp) | FormatLib read is parseSkp. |
| step | `brep` | TypeScript only | none; OCC reads it | no: OCC via `load` | async. |
| step | `readBrep` | TypeScript only (text side) | none. No op; header check in TS; OCC meshes | no: OCC via `load` | async. |
| step | `schemaNote` | TypeScript only | none (the same note is made inside op 0's body.rs) | yes | Header scan of the first 64 KB. 2026-12-15 (opt-ts-rows; Node, a 64 KB head): 155 us warm, 1.36 ms first, most of it decodeLatin1 of the head. Once per file, on the TypeScript read path only (step/read.ts; the routed read, op 0, makes the same note), so a port saves about 1 ms per file. Stays TypeScript for now; a port needs a build (not done in this slice). |
| step | `stepTextBytes` | routed (through codecs) | none (step_text_bytes inside op 0's body.rs) | yes | Gunzip or unzip of the whole file, only when it is zipped or gzipped. Its work runs in Rust (2026-12-15): codecs' gunzip (op 200) and unzip's inflateRaw (op 101) are routed; what is left here is the zip's member pick. |
| step | `exportIges` | routed (gated, warmed) | op 51 | yes | 2026-12-14: every model with a triangle once `wasm.warm(51)` (the warm-up in write.ts, run while Export IGES's options are asked), from 12,000 mesh numbers before (moduleWritesIges: a never-warmed module's first export compiles about 125 KB of code; a public Rhino sample of 1,116 numbers lost in Node, 3.6 ms against 2.9, and a flat grid merged into one face wins in Chromium 156 only from 24 by 24, 10,368 numbers). Fresh Node processes (igesExportRoute.check.ts): warmed, one box 0.33 ms against 3.10 first; BeTSSi_mod2 459 against 1,202 first; 1,080,000 made-up 645 against 1,638 warm. The check fails any routed input that loses, unwarmed, warmed or reused. Each entity's parameters and lines are written as it is added, no String per number. |
| step | `exportStep` | routed (gated, warmed) | op 50 | yes | 2026-12-14: every model with a triangle once `wasm.warm(50)` (the editor warms step.wasm while Export STEP's or Export IGES's options are asked), from 20,000 mesh numbers before (moduleWritesStep; Chromium 156 sets it: a never-warmed module's first export compiles about 135 KB of code, 3.5 ms on one box against the TypeScript's 1.4, and wins from 19 boxes but only from a 32 by 32 flat grid, 18,432 numbers merged into one face). Fresh Node processes (stepExportRoute.check.ts): warmed, one box 0.29 ms against 2.23 first; nist_stc_10 (930,087 numbers) 331 against 1,039 first, 288 against 911 warm; 1,080,000 made-up 277 against 833 warm. The check fails any routed input that loses, unwarmed, warmed or reused (71 inputs, 70 routed warmed, 53 unwarmed). Entities are written straight into the text with js::push_num; the dispatch, an entity line's framing and AP203's configuration are their own functions, so a first export compiles less (133 KB, not 180). |
| step | `iges` | routed (read and write) | read: ops 55 (and OCC). write: op 51 (exportIges, from one triangle once warm: ca710131) | read: no (OCC). write: yes |  |
| step | `readIges` | routed (text side); meshing in OCC | op 55 (one reading of the text) | no: OCC via `load` | async. readShapes calls batchTextOf only for STEP, so op 1 is not used here. |
| step | `readStep` | routed (text side); meshing in OCC | op 0 (body split); op 1 per STEP batch (batchTextOf) | no: OCC meshes via the `load` option | async. The mesh is most of the work and stays in OCC. |
| step | `step` | routed (read and write) | read: ops 0, 1 (and OCC). write: op 50 (exportStep, warmed while Export STEP asks, from one triangle once warm: 8ad5c0a0) | read: no (OCC). write: yes |  |
| stl | `stlTriangleCount` | routed from STL_COUNT_MIN_NUMBERS (45,000 corner numbers, about 5,000 triangles) | 3 | yes | Ported 2026-12-14 (write.rs facet_count). The module decides a facet from its squared normal length and asks Math.hypot only for a length within a millionth of 1e-9 (no crossing into JavaScript per triangle). Fresh processes (stlCountRoute.check.ts, first call the median of 3, warm the best of 3; TypeScript against module, ms): 4,500 triangles 1.19 against 1.21 first (not routed), 5,000 1.38 against 1.13, 6,000 1.62 against 1.17, 10,000 2.88 against 1.27, 100,000 11.6 against 2.5, 1,000,000 60.4 against 15.4; warm 50.5 against 5.3 at a million. Bit-identical: stlWriteWasm.check.ts compares the counts on made-up lists, normals either side of 1e-9 and NaN or infinite corners. |
| stl | `exportStlAscii` | routed | 2, always | yes | Joins op 2's parts. |
| stl | `exportStlAsciiParts` | routed | 2, always | yes |  |
| stl | `exportStlBinary` | routed | 1, always | yes |  |
| stl | `parseStl` | routed; an exact-size binary under 10,000 facets stays TS | 0 | yes | Gate: binary whose facet count fits its length and is under 10,000 facets (2026-12-15, flat faces: the module answers xyz and starts, Node per-call, read.ts against stl.wasm: 1 facet 1.7 against 4.2 us, 10 facets 4.1 against 9.2, 100 21.6 against 49.1, 1,000 120 against 152, 10,000 1,162 against 1,075 us, 80,000 12.6 against 8.1 ms; the module wins from 10,000). |
| stl | `stl` | routed | 0 (read), 1 and 2 (write) | yes |  |
| svg | `exportSvg` | routed (gated) | 30 (via exportSvgParts) | Yes | Routed by hatched objects since 2026-12-12 (moduleWritesSvg: 10 or more since 2026-12-15, was 50, and one in 15 of the objects or more; headless Chromium: 10 hatched of 100 objects level on the first call, 7.8 against 7.6 ms, and 1.6 against 2.9 warm; 20 of 100 9.3 against 12.5; 50 of 1,000 19.2 against 25.1; 10 of 150 8.7 against 8.9, 1.9 against 3.7 warm; no warm-up needed, the first call already wins): the module draws a hatch's lines faster (about 85 µs an object against 150) and every other object slower, so all 13 public samples and made-up plain drawings of 300 to 100,000 objects stay TypeScript (1.4 to 2.7 times slower in the module); made-up drawings 10% to 30% hatched are 1.36 to 1.76 times faster warm and on the first call (10,000 objects, 30%: 351 ms against 541 first). The editor's Export SVG and the converter load svg.wasm (withWasm). svgExportRoute.check.ts holds the gate to its measurements. |
| svg | `exportSvgParts` | routed (from the held drawing when warm, any size) | 30; vwx.wasm 1114 | Yes | Same writer, in pieces; exportSvgPartsTs is the TypeScript alone. 2026-12-13, svg.wasm's writer (op 30) made faster in the crate: a coordinate is written straight into its path (no format! and no string per point), with a fast path for num's toFixed(3) where the double product v * 1000 is more than 2^-12 from a half below 2^40 (the same n as toFixed's exact rounding; js::push_fixed decides the rest; a copy of the fast path in JavaScript agreed with write.ts's num on 16.5 million values), and an entry's and its attributes' fields are read in one pass over their keys. Made-up plain drawings went from 1.4 to 2.7 times slower in the module to 0.89 to 1.0 (30,000 objects: 180 ms to 130, TypeScript 125 to 140), hatched ones to 1.05 to 2.06 times faster (30% hatched, 10,000 objects: 263 against 541 ms warm). The public samples stay 0.54 to 0.97: their lines and loci cost TypeScript about 1.1 µs each, less than passing an entry in (encoding it, the module's decode and its drop, about 1.3 µs), so an ordinary drawing can only win in a writer that reads the module's own copy of the drawing, as Export PDF does (op 1113); moduleWritesSvg keeps its gate. 2026-12-13, that writer: vwx.wasm's op 1114 (svg_held.rs) gathers from the module's held copy of the drawing (gatherSvg's walk: the layer's own objects, then its viewports, the class visibility, the shadows by their outermost holder) and writes with the same writer, moved into the vwx crate (svg_write.rs; svg.wasm keeps op 30 on it). exportSvgParts asks it first for a drawing of 300 objects or more whose index is built (exportSvgHeld, the warmOnly gate), else the TypeScript or op 30 as before; the editor's Export SVG dialog readies it (warmExportSvg: an export of every layer made in the module and dropped, which builds the index, the line types, hatches and fonts, the lookups by id and each layer's children by parent, all kept with the module's copy until an edit). Warm, the four public samples of 3,170 to 15,946 objects take 2.96 to 6.14 ms against TypeScript's 4.17 to 7.72 (1.21 to 1.55 times faster), made-up drawings of 300 to 100,000 objects 1.08 to 1.80 times faster; the first export after the dialog's warm-up came to 10 to 23 ms against TypeScript's first 22 to 55. svgHeldExport.check.ts compares the module's parts with the TypeScript's on made-up drawings (edited too), the route, and every public sample. 2026-12-14, no size gate: any drawing with objects goes to the module once warmed. Measured bundled (no tsx), the first export after the warm-up and the best warm, TypeScript / module, ms, on the public samples of 1 to 137 objects: SVG first 1.0 to 13.3 / 0.07 to 0.90, warm 0.0028 to 0.63 / 0.0025 to 0.46; PDF first 1.2 to 13.3 / 0.15 to 1.04, warm 0.033 to 0.66 / 0.024 to 0.41 from 7 objects; the page first 0.34 to 15.6 / 0.07 to 1.2, warm 0.024 to 0.69 / 0.018 to 0.46 from 7 objects. What closed it: the PDF warm-up makes one export and drops it (the index alone left the writer's code to compile in the first export, 3 to 8 ms); layers() and classes() made once per held Doc (model_gather.rs's lists); pdf_text.rs's per-character units hold their font borrowed and their escaped bytes inline, the glyph widths in dense tables instead of SipHash maps, a CJK collection's spec inserted once (the Ladybug samples' text went from level to 1.4 to 1.6 times faster); write.rs frames the file's objects and xref with no format!. Left: on the 1-object sample the PDF is level warm (0.0052 against 0.0053) and the page, which draws nothing there, is 0.0012 against the TypeScript's 0.0003 (the call's own cost); format.wasm's per-call encoder cache and wasm.ts's per-call closures are being cut for that. 2026-12-14: an unknown layer id is answered in the module (findLayer's error, after the layers before it are read for what can fail, their own objects skipped): first / warm, TypeScript against the module, 100,000 made-up objects 40.6 / 15.4 against 0.33 / 0.13, the largest public sample 27.8 / 0.067 against 0.30 / 0.039 (svg.md); it was handed over (83.4 / 57.9). 2026-12-14: the gate no longer builds the TypeScript object index on a drawing just opened (Model.hasObjects reads the layer records; heldGates.check.ts: the same answer as layers() and objects() on 471 drawings). The warm-up of a lazily opened drawing, before / after, ms (fresh processes, median of 5): the largest public sample PDF 165 / 59, SVG 151 / 73, the page 153 / 76; 100,000 made-up objects 566 / 250, 516 / 212, 565 / 241; the first export unchanged; level with the index already built (pdf.md). |
| svg | `gradientPaint` | rust, not routed | none exposed (inside 30) | Yes | Stays TypeScript: called per filled gradient inside exportSvg's TypeScript writer, which the module replaces above its gate (op 30 writes the gradient elements itself, in Rust). A per-paint call across the boundary costs more than the paint. Kept audit 2026-12-15: no module op exposes it (inside op 30), so there is nothing to time; the per-paint call argument stands, and the editor's gradients are written inside op 30. |
| svg | `parseSvg` | routed | 0 | Yes | Whole reader in Rust when the module loads, else TS. |
| svg | `parseSvgFile` | routed | 0 | Yes | Gunzip done in the module. |
| svg | `parseSvgReport` | routed | 1 | Yes | Drawing plus notes. |
| svg | `svg (const)` | routed (read and write, gated) | 0, 1, 30 | Yes | Writer as exportSvgParts. |
| tekla | `readTekla` | routed | 0 | yes | Whole .db1 read. |
| tekla | `readTeklaContainer` | routed | 1 | yes | Container header and tables. |
| tekla | `tekla` | routed | 0 | yes | FormatLib, read only. |
| tekla | `teklaSection` | routed | 2 | yes | Profile string to section. |
| u3d | `pdf3dStreams` | rust, not routed (rlib only) | none (read.rs pdf3d_streams) | yes | Helper; no op. Kept audit 2026-12-15: rlib only (no op), not timed. |
| u3d | `parsePdf3d` | routed | 1, always | yes |  |
| u3d | `parseU3d` | routed | 0, always | yes |  |
| u3d | `u3d` | routed | 0 (read) | yes |  |
| usd | `parseUsd` | routed | op 0 (always) | yes | Whole reader in Rust. |
| usd | `parseUsda` | routed | op 1; TS when an asset callback is given | yes | Asset-backed layers stay in TS. |
| usd | `usd` | routed | ops 0, 1 (read); 2, 3 (write) | yes | FormatLib. |
| usd | `usdScene` | routed | op 2 when the module is in use | yes | usdPlan and textures are built in TS (1 to 6% of the module time). The writer pushes its text into buffers, not a format! per corner (2026-12-13; it was slower than TS on bedlam-v2, 815 ms against 667): bedlam-v2 373 ms warm against 698 TS, 100,000 boxes 1,638 against 4,643. Long record texts no longer cross (2026-12-13): a record text of 24 or more UTF-16 units stays in the TypeScript as its literal (usdPlan's lits, numbered in the plan's litLengths), the module writes its line without it and gives the piece back as a list of texts and literal numbers, and usdScene puts the literals in. The sample's 87 records hold names of 18,133 characters (386,000 of the scene's 514,000), which crossed in as UTF-8 and back out to be decoded. Warm, best of 3: Ladybug-sample 2.63 ms against TypeScript's 3.23 (was 9.11), CatProps 2.25 against 4.43, floor-plan 7.72 against 10.33, bedlam-v2 376 against 632; first calls in fresh processes level on Ladybug (77 to 92 against 72 to 101, mostly the JavaScript both share), floor-plan 42 to 43 against 46 to 47, bedlam-v2 444 to 458 against 687 to 720. usdWriteWasm.check.ts's record values include long texts (quotes, CR LF, accents, 15,000 CJK characters, 23 and 24 units). |
| usd | `usdzPackage` | routed | op 3 when the module is in use | yes | Zip of files in Rust. |
| vox | `modelOf` | routed (adapter) | none; post-step on op 0 or 1 | yes | Per-rectangle loop in TS that writes two triangles per rectangle straight into each part's flat xyz and starts (2026-12-15: no per-face arrays; menger.vox import time and heap unchanged within noise). |
| vox | `readVox` | routed | op 0 (merge default); op 1 (merge false) | yes |  |
| vox | `vox` | routed | op 0 | yes | FormatLib read. |
| vrml | `parseVrml` | routed | 0, always | yes | Module traps on deep nesting; TS takes over. |
| vrml | `vrml` | routed | 0 (read) | yes |  |
| vwplugin | `readVwPlugin` | routed | op 0 (always) | yes | Whole reader in Rust. |
| vwplugin | `vwplugin` | routed | op 0 | yes | FormatLib read. |
| worksheet | `formattedRows` | routed (gated, warmed gate) | 23 (cells.rs, the number test); 14 and 15 probes | yes | index.ts's formattedRows is xlsx.ts's loop with each grid cell's isPlainNumber (nine tenths of its time) answered by op 23 in one call: the texts cross joined by NUL, a byte a cell comes back (131,072 cells a call at most). Op 14 (the whole function, the grid's objects crossing) stays a probe: 50,000 rows 278 ms against 48. Routed from 60,000 cells cold, from 800 once warm (2026-12-14). worksheetRoute.check.ts, fresh processes, first call TypeScript / cold module / warmed module: 100 rows of eight 0.30 / 0.30 / 0.27 ms, 1,000 rows 1.81 / 1.93 / 1.40, 7,500 rows 10.0 / 9.6 / 8.5, 100,000 rows 95.7 / 66.3 / 65.2, 200,000 rows 197 / 129 / 129; warm 100,000 rows 90.3 against 55.0. Below 800 cells the call's own cost loses even warmed (10 rows 0.17 against 0.12). |
| worksheet | `cellOf` | rust, not routed | 7 | yes | Single cell parse, called per value. Stays TypeScript: 100,000 values 10 to 15 ms against 76 to 94 in the module (warm, 2026-12-14). Re-measured 2026-12-15 (fresh processes, 5 interleaved rounds, 100,000 made-up values, module warm-up before each): TypeScript 15.6 ms warm (25 to 30 first) against 96 to 110 warm (123 to 168 first), so about 0.8 us of crossing per call. Slot pass 2026-12-15 (Node, 5 rounds, medians): TypeScript 0.17 us warm against the module's 0.73 on the base slot and 0.70 now (its answer is an object: the module's {value} is still read through a Reader). The weak part is the per-call crossing, not the parse. Its TypeScript callers (readSylk's fallback, parseDif, readWorksheetFile's rows.map) are already Rust in one call: op 6, op 0, op 22 and op 20 parse the cells in the module. |
| worksheet | `csvSeparator` | rust, not routed | 3 | yes | Reads the first line only. Stays TypeScript: the module crosses the whole text to read it (50,000 rows: 0.003 ms against 0.31, 2026-12-14). Re-measured 2026-12-15 (50,000-row CSV, 2.3 MB): TypeScript 0.034 ms first, 0.001 warm, against 1.8 first and 0.23 warm in the module. The weak part is the copy of the whole text in (the module takes it as a string); the module's own read_worksheet_file (op 0) finds the separator in Rust without the crossing, so the reader does not call this one. |
| worksheet | `decodeText` | rust, not routed | 4 | yes | Stays TypeScript: TextDecoder is native (50,000 rows: 0.32 ms against 0.71 in the module, 2026-12-14). Re-measured 2026-12-15 (2.3 MB of UTF-8 bytes in, 2.3 million characters out): TypeScript 0.37 ms first, 0.31 warm, against 2.3 to 3.8 first and 0.58 to 0.91 warm. The weak part is the two crossings (the bytes in and the text back out, each copied); the decode itself is native in TextDecoder. The reader's module path (op 0) decodes inside the module, so the text never crosses. |
| worksheet | `delimitedText` | routed (gated, warmed gate) | 21 (cells.rs); 8 and flat form 17 probes | yes | Op 21 (2026-12-14) takes the cells as one text joined by NUL and U+0001 with each row's count, copies a plain row whole and patches its NULs, and builds no Value for its answer; a sheet over 131,072 cells goes a part of whole rows at a time. Routed from 80,000 cells cold, every size once warm. worksheetRoute.check.ts, first call TypeScript / cold module / warmed module: 10 rows 0.17 / 0.20 / 0.10 ms, 1,000 rows 0.92 / 0.88 / 0.59, 9,000 rows 5.75 / 5.80 / 4.07, 10,000 rows 5.94 / 5.64 / 4.39, 100,000 rows 51.8 / 36.8 / 34.7, 400,000 rows 237 / 145 / 142; warm 100,000 rows 49.1 against 29.8. Before (op 17): its first call lost at every size, 37.9 against 31.2 ms at 50,000 rows. |
| worksheet | `difText` | routed (gated) | 9 (write.rs); flat form 18 | yes | index.ts gives the module the cells as one text from 8,000 rows (op 18; 2026-12-15, cached-module fresh page, first call: 2,500 rows loses 22%, 5,000 loses 4%, 8,000 wins 12%, 12,000 wins 13%; warm wins at every size). Route check (worksheetRoute.check.ts, fresh processes, first call, TypeScript against module): 2,600 rows 8.9 against 6.1 ms; 5,000 rows 15.2 against 8.8; 20,000 rows 52.8 against 24.2. Below the gate, measured separately in fresh processes: 200 rows 0.56 against 2.05 ms in the module, 2,000 rows 5.6 against 5.9, 3,000 rows 7.8 against 6.9. Warm at 50,000 rows 132 against 55 (before the streamed writer it was 411 against 95 ms). |
| worksheet | `isPlainNumber` | rust, not routed | 13 | yes | Small predicate, called per value. Stays TypeScript: 100,000 strings 9 to 14 ms against 42 to 49 in the module (warm, 2026-12-14); op 13 checked on 4,035 strings. Re-measured 2026-12-15 (same method, 100,000 values): TypeScript 15.5 ms warm (22 to 25 first) against 43 to 56 warm (70 to 95 first). The weak part is the per-call crossing (about 0.3 us a call). The caller that moves it whole is formattedRows: op 23 answers every grid cell's test in one call (routed from 60,000 cells). Slot pass 2026-12-15 (opt-slot-call, Node, fresh processes, 5 rounds, medians, `node --import tsx` per run): TypeScript 0.150 us warm, 68 us first; module 0.41 us warm (base slot) against 0.29 now, 1.1 ms first (the first call is compile, unchanged). The answer is a boolean and now read in place, with no Reader. Still stays TypeScript: 0.29 against 0.15. |
| worksheet | `parseDelimited` | routed (gated, warmed gate) | 20 (cells.rs); 2 and flat form 16 probes | yes | Op 20 (2026-12-14) answers with one Uint32Array of offsets (each value a slice of the text, or the slices of its pieces), written as the answer's own bytes; the row loop is one small function; a text over 1,048,576 characters goes a part at a time, each to its last whole row. Routed from 640,000 characters cold, every size once warm. worksheetRoute.check.ts, first call TypeScript / cold module / warmed module: 10 rows 0.15 / 0.14 / 0.10 ms, 1,000 rows 1.14 / 1.15 / 0.72, 9,000 rows 5.43 / 5.58 / 4.40, 12,000 rows 7.52 / 6.36 / 5.14, 100,000 rows (6.7 million characters) 46.3 / 37.7 / 33.9, 400,000 rows 185 / 146 / 143; warm 100,000 rows 43.8 against 30.1. Before (op 16): its first call lost at every size (44.6 against 27.0 at 50,000 rows); sent whole, the 100,000-row text grew the module to 41 MB on its first call, which brought on two full collections (53 ms against 45), hence the parts. |
| worksheet | `parseDif` | routed (gated) | 5 | yes | index.ts reads DIF text in the module from 900,000 characters unwarmed and from 2,000 once warm (op 5 is in the warm-up since 2026-12-15; cached-module fresh page, first call: 640,000 loses 11%, 800,000 loses 11%, 900,000 wins 10%; warm wins at every size measured) (op 5, expanded by expandRows). The gate was 200,000 until 2026-12-14: the module's first call lost from 331,000 characters (TypeScript 9.97 ms, module 10.63), at 384,000 to 510,000 characters it loses by up to 5%, and at 575,000 it wins by 2%. Fresh processes, five a side, TypeScript first call against module: 510,000 characters 13.6 against 13.8 (loses); 575,000 14.9 against 14.6; 640,000 (5,000 rows) 17.5 against 16.1; 769,000 20.2 against 18.9; 1.0 million 27.4 against 22.2; 2.6 million 56.3 against 45.6; 6.6 million 137 against 110. Warm wins at every size. Below the gate it stays TypeScript. Checked by worksheetRoute.check.ts (no tolerance: a routed size whose first call loses fails). |
| worksheet | `parseSylk` | routed (gated) | 6 (through readSylk) | yes | readSylk's rows (below). |
| worksheet | `readSylk` | routed (gated) | 6 | yes | index.ts reads SYLK text in the module from 500,000 characters unwarmed and from 2,000 once warm (op 6 is in the warm-up since 2026-12-15; cached-module fresh page, first call: 170,000 loses 42%, 300,000 loses 15%, 500,000 wins 1%; warm wins at every size measured) (op 6, expanded by expandRows). The gate was 100,000 until 2026-12-14: the first call lost at 107,000 to 138,000 characters (123,000: TypeScript 6.75 ms, module 7.21). Fresh processes, five a side, TypeScript first call against module: 172,000 characters 8.87 against 8.40 (5%); 187,000 9.42 against 8.85; 422,000 17.8 against 14.7; 822,000 31.6 against 23.3; 3.4 million 89.7 against 75.9; 8.8 million 205 against 188. Warm wins at every size. Checked by worksheetRoute.check.ts. |
| worksheet | `sylkText` | routed (gated) | 10 (write.rs); flat form 19 | yes | index.ts gives the module the cells as one text from 8,000 rows (op 19; 2026-12-15, cached-module fresh page, first call: 4,000 rows loses 11%, 8,000 wins 5%). Route check, first call: 5,000 rows 13.7 against 9.6 ms; 20,000 rows 53.2 against 27.6. Fresh-process benchmark (2026-12-14): 3,000 rows level (7.7 against 7.7 ms), 4,000 rows 9.4 against 10.7; 2,000 rows lose (6.2 against 4.9). |
| worksheet | `windows1252` | routed (gated) | 11 (write.rs) | yes | index.ts converts text of 400,000 characters or more in the module (op 11; 2026-12-15, cached-module fresh page, first call: 24,000 loses 48%, 200,000 loses 8%, 400,000 wins 3%; warm level at 12,000 to 48,000, wins from 200,000). Route check, first call: 24,900 characters 1.57 against 1.71 ms; 331,000 2.9 against 5.7; 2.6 million 12.9 against 33.7. Warm at 331,000: 0.79 against 3.2. Below 24,000 it stays TypeScript. |
| worksheet | `readWorksheetFile` | routed | 0 (workbooks); 22 (CSV and TSV, gated, warmed gate); DIF and SYLK through parseDif and readSylk | yes | Workbooks go to op 0. Text is decoded in TypeScript (TextDecoder) and read as read.ts reads it, each kind through its own gate (2026-12-14): op 0 for text lost its first call from about 10,000 rows of CSV (20.5 against 20.0 ms) and at 100,000 rows warm or not. CSV and TSV go to op 22: op 20's offsets with cellOf's numbers parsed in the module (a Float64Array), JavaScript making the {value} cells. Routed from 30,000 characters cold (2026-12-15, cached-module fresh page, first call: 25,000 loses 8%, 30,000 loses 3%, 40,000 wins 10%), every size once warm. worksheetRoute.check.ts, first call TypeScript / cold module / warmed module: 10 rows 0.43 / 0.42 / 0.26 ms, 800 rows 3.19 / 3.19 / 1.00, 1,000 rows 4.15 / 2.64 / 1.23, 10,000 rows 20.2 / 8.1 / 7.1, 100,000 rows 149 / 55 / 56, 400,000 rows 587 / 189 / 184; warm 100,000 rows 138 against 45. An .xls keeps read.ts's refusal. |
| worksheet | `readXlsx` | routed | 1 | yes | Whole workbook read. |
| worksheet | `xlsxWorkbook` | routed (gated) | 12 (via xlsxWorkbookWasm) | yes | Module when handed over, else xlsxWorkbookTs. Its first call wins at every size (2026-12-14, fresh processes, esbuild bundle, TypeScript / cold module / warmed module: 10 rows of eight 5.16 / 3.85 / 2.94 ms, 1,000 rows 24.5 / 16.0 / 15.1, 10,000 rows 130 / 101 / 100), so Export Worksheet warming the module (which puts it in use for small sheets too) routes nothing slower. |
| worksheet | `xlsxWorkbookTs` | routed (as fallback) | none (its work is op 12 via xlsxWorkbookWasm) | yes | The reference and fallback for xlsxWorkbook. |
| worksheet | `xlsxWorkbookWasm` | routed | 12 | yes | Op 12, returns undefined when no module. |

## vwx

Added 2026-12-12, by the same method: index.ts's exports, plus the Model's public methods in model.ts. Left out are
model3d() and symbolModel3d(), and the kept walk, which are tracked in their own slices (9l).

The walk probes (model3d_walk.rs ops 962 to 966, checked by vwxModel3dBuildWasm.check.ts) read what they need from the
Doc's memo: the forest (from an earlier slice), walkResources with its textures (DocMemo.walk_res) and the placements map
(DocMemo.walk_placements). Op 965 used to read the resources and build the placements map on every call. Each op's total
over the check's 17,174 probes (one run each, the check's own samples, on a machine other teams were also using), before
and after 2026-12-16: 963 mappingBox 6.51 s and 6.68 s (unchanged code), 964 objectTriangles 6.35 s and 6.63 s, 965
walkObject 19.54 s to 7.01 s, 966 emitOne 0.57 s to 0.27 s (2,740 calls). Ops 963 and 964 take about the same time per
call as 965 now, and none of them does work that the memo could hold, so the rest is not profiled here. Model3d's first
build (op 940) is routed behind its gate as before.

"Ops naming it" lists the op numbers whose op-list comment in rust/src names the function. vwx's crate lists its ops
that way (lib.rs, model_probe.rs, model_index.rs, model_viewports.rs and the others). A Model method marked
"TypeScript only" here is usually a short method over structures the Model built at open. Its work is in helpers with
Rust probes of their own: layerName is ops 780–784, placedShape and shapeOf are 804–805, the object index is 1090–1092,
viewports and viewportStyles on a held drawing are 1100–1139, and decodeShape is 234–235.

**Where the TypeScript time goes on open.** Measured with a CPU profile of opening the three largest public drawings
(the bedlam floor plan, bedlam v2, and a public sample of 8,048 objects) and then reading every layer's objects,
viewports, classes, resources, symbols, stories and record formats.

- 34–80 ms per open and 59–67 ms for the reads, about 300 ms of vwx TypeScript in all.
- About 50 ms of that was in vwx.wasm already.
- The rest is spread thin. The largest items are `splitRecords` (24 ms: a `Rec` and a byte slice for every record),
  `resolveAttrs` (13 ms: an attributes object per object), codecs' `f64` (13 ms), `guidOf` and `uuidString`
  (13 ms), `info_` and the object index (16 ms), and the garbage collector (53 ms).

Every one of these builds small JavaScript objects. The module can't make them cheaper, because a module result has to
be decoded back into objects, which is the cost measured to lose in 17g (rodeoListing) and 17h (mcd). The win that
remains is the held drawing's: answering from the module's own copy of the records (HeldMirror, op 704) so that
JavaScript never builds the objects. viewportIds (1090s) and recalcWorksheetsHeld (1093) already work that way. The
next candidates are the per-object reads the editor makes most often, by call sites in web/src:

- `object` (456)
- `objects` (210)
- `records` (147)
- `resources` (99), already from the module's index since 9l step 1
- `color` (63)
- `recordFormats` (51)
- `symbolDefs` (40)
- `wall` (32)
- `viewport` (23)

Each of these is only a lookup once the Model is built, so routing it pays only if the Model stops building what it
looks up. That is a design change to the Model, not a port.

**Decided (2026-12-12):** the Model's lookups (object, objects, records, resources, color and the rest above) stay in
TypeScript, answered from the structures built at open. Routed one by one, each call would carry a small object
across, the shape that lost in 17g and 17h, while a JavaScript map lookup is already well under a microsecond. The held
drawing (HeldMirror) is for bulk work that hands back flat answers: the 3D build, exports, recalculation, gathers, the
object index and viewports.

**Survey: what open() builds, and who reads it (2026-12-13).** open() is `openVwx` = `new Session(new Model(bytes))`.
Its routed readers in this branch are two: `recalcWorksheetsHeld` (op 1093, which reads `worksheets` for its size gate
and the held mirror) and `viewportIds` (op 1106, which reads only the mirror). The other module ops that read a held
drawing (object index 1090–1092, viewports 1100s, resources 1110) are checked against the TypeScript but not routed, so
no TypeScript structure is read only by a routed function. Each structure's readers are listed below; "lazy" marks the
two made lazy by this slice.

| Structure | Built at open by | Read by (TypeScript) | Routed readers | Verdict |
|---|---|---|---|---|
| Rec per record (`recs`, `recByData`) | splitRecords / `new Rec` in rebuild | everything: objectWalk, rec, the object index, edits | none | eager: the tree is the TypeScript model |
| `roots`, `layerRecs` | buildTree (or rehang) in rebuild | layers(), layerRec, the index, edits | none | eager |
| `names` (name table) | readNameTable in rebuild | layerName, the index's info_, resources(), classes(), newNames | none | eager: the first redraw's index reads it |
| `classRecs` | rebuild | classes(), className, classIndexByName, info_ (class attributes), textureUses | none | eager: the index reads it |
| `symbols` (type 16) | rebuild | symbolDefs(), openSymbol, the index's expandSymbol, the 3D build | none | eager: the index reads it |
| `worksheets` (type 18) | rebuild | the index's worksheet images, worksheetContents, worksheetLive, recalcWorksheetsHeld's gate | the recalc gate only | eager: the index needs it on first redraw of a drawing with worksheet images, and it is one pass over the records |
| `palette`, `colorTable`, `colorNames` | readPalette, readColorTable, readColorNames in rebuild | color(), colors(), attribute colours in the index | none | eager: the index reads colours |
| `Session.templates` (harvestTemplates) | the Session constructor | template(), canAdd(), templateAttributes(): all edit or creation paths | none | **lazy** (settleOpen): read only by edits |
| `Session.nextName`, `nextAddr` (reseat) | the Session constructor | freshName, freshAddr, newNames, the remote-change paths: all edits | none | **lazy** (settleOpen): read only by edits |
| `HeldMirror` | not at open (heldMirror(), on the first routed call) | recalc, viewportIds | the routed ones | already not built at open |
| object index `idx` | first layers / objects / object call, not open | the editor's every list | 1090–1092 exist, not routed | not open: first redraw; kept, since it returns per-object ObjectInfo |

Settling is one-shot and runs before the first change of the records (Model.beforeChange: the `datas` setter and
rebuild call it first), so names and addresses are the ones of the drawing as opened, and an edit's answers do not
move. The accessors (`nextName`, `nextAddr`, `templates`) settle too, for the first read. vwxLazyOpen.check.ts opens
every public sample both ways (lazy and settled straight after the open, as the constructor did before), compares
their reads, edits and states, and drops the name table and the top address before the next name is read: with the
hook removed, that last step fails on 4 drawings.

Moving open work to the module: nothing moved. The candidates that remain are the reseat maxima (a scan of every
record's name and owner, which the module could do only from its held copy; opening that copy at open costs more than
the scan it saves), splitRecords and buildTree (they must return Rec objects), and the object index (it returns
ObjectInfo, which the rule keeps in TypeScript). The earlier note that the object index, viewports and the 3D build
read the held copy describes the ops, not this branch's routing: only the two routed readers above read it.

**Timing, lazy session against the base (b01f98b3).** Median of five fresh-process runs each, alternated, module in use,
ms, base / lazy. "open + first edit" is the first addObject on the first layer; it is valid only where that edit
succeeds (CatProps, bedlam-v2, floor-plan). On the other three it throws at once ("no None class"), so the column is
the open alone and is not shown.

| Drawing (size) | open | open + first redraw | open + first edit |
|---|---|---|---|
| Entertainment_CatProps (0.25 MB) | 8.8 / 7.6 | 15.6 / 14.2 | 10.3 / 9.9 |
| ladybug install, Windows 2018 (0.5 MB) | 9.0 / 8.9 | 22.2 / 24.6 (noise: 2 ms on 9) | not valid |
| onoken sample.vwx (6.7 MB) | 65.7 / 55.0 | 157.8 / 149.7 | not valid |
| bedlam-v2 (7.7 MB) | 76.9 / 67.8 | 172.0 / 162.0 | 83.6 / 82.8 |
| bedlam floor plan (15.6 MB) | 110.5 / 93.6 | 179.8 / 164.9 | 120.2 / 116.7 |
| Ladybug sample 2018 (50 MB) | 329.6 / 278.7 | 483.2 / 430.8 | not valid |

The session's name and template work moves to the first edit (about 8 ms on bedlam-v2 and 13 ms on the floor plan), so
an open that is read and never edited is 9 to 51 ms faster on the drawings of 6 MB and more (1 ms on the small one), and
an open followed by an edit costs about the same as before. No first-redraw read got slower beyond the noise above.

**TypeScript-only exports with no Rust:** the held images (`imageBytes`, `withHeldImages`, `heldTables`, `HeldEntry`,
`FileStream`, which are async or streamed and read the file). None of them runs on open, on a redraw or on an edit.

**The clipboard (2026-12-14, clipboard.rs ops 1167 and 1168, edit_solids.rs op 904).** expandClipboard puts the parts
of a big drawing left in its file back into a copy that leaves the window. Its records are still decoded and their parts
found in TypeScript (so a damaged copy throws as before, and a copy that holds nothing costs what it did), the parts are
read from the file in TypeScript (async), and each record that held one is put back and written as base64 by the module
(1168). Op 1167 finds the parts from the copy's text in Rust and op 904 is clipboardHolds; both are checked but not
used, because sending every record's text into the module costs more than the TypeScript's whole scan. All are checked
to the bit by vwxClipboardWasm.check.ts on copies of every top-level object of 296 public drawings opened with parts held
(from 128 bytes and from the app's 64 KB: 592 copies, 611,616 records, 2,668 holding parts) and on 480 seeded mutations
(damaged, cut, spaced or unpadded base64; tokens naming no entry, the wrong length or table; moved section offsets;
sizes). The same check times fresh processes (first call the median of three, warm the best) and fails if the routed
expandClipboard loses on a copy holding parts. Times in ms:

| Copy | read | TypeScript first / warm | module first / warm |
|---|---|---|---|
| 12,250 records, 6.4 MB of text, 3 parts held | expandClipboard (routed) | 42.2 / 33.5 | 20.1 / 15.7 |
| 10 records, 36 KB, 1 part held | expandClipboard (routed) | 6.66 / 3.44 | 2.00 / 0.55 |
| 1,602 records, 6.8 MB, 22 parts held | expandClipboard (routed) | 464.9 / 413.2 | 82.2 / 75.9 |
| 146,155 records, 63 MB, none held | expandClipboard (same code both sides) | 109.2 / 110.4 | 110.4 / 112.2 |
| 12,250 records, 3 parts held | clipboardHolds (op 904, not routed) | 6.81 / 5.44 | 21.5 / 15.3 |
| 146,155 records, none held | clipboardHolds (op 904, not routed) | 22.1 / 19.5 | 138.6 / 59.4 |

The put-back wins because the TypeScript's toBase64 (String.fromCharCode in 32 KB pieces, then btoa) is slow on a part
of megabytes. A browser's btoa may be quicker than Node's, so the gain there may be smaller. With nothing held, the two
sides run the same TypeScript, and the difference in the table is noise between processes.

**Marionette (2026-12-14, marionette.rs, ops 1160 to 1163).** The four network reads are in Rust, read from the held
drawing, their answers flat (string table, typed arrays) and made into the same objects in marionette.ts; checked to the
bit by vwxMarionetteWasm.check.ts on every public sample, made-up drawings of up to 101 copies of their networks, and
seeded mutations (port and control JSON, names, widths, arcs, wires, matrices, GUIDs, formats, cut records). The node
JSON (2 MB of it on the big public sample, mostly fields nothing reads) is scanned where it lies, only the fields read
being made. marionetteWires and marionetteNetworks go to the module when its mirror of the drawing is open and the nodes
number 100 or more; marionetteNodes and marionetteNodeAt stay in TypeScript. vwxMarionetteRoute.check.ts, first calls
the median of three fresh processes (module cold: the module's index of the drawing built by the call; built: by an
earlier held read), ms:

| Drawing | read | TypeScript first / warm | module first cold / built | module warm |
|---|---|---|---|---|
| Ladybug sample 2018 (1,366 nodes) | wires | 150.5 / 142.7 | 18.4 / 9.8 | 3.6 |
| Ladybug sample 2018 | networks | 152.4 / 144.6 | 27.8 / 20.5 | 5.8 |
| Ladybug sample 2018 × 2 (2,732 nodes) | networks | 485.5 / 511.8 | 60.8 / 48.6 | 16.1 |
| ladybug install, Windows 2022 × 101 (1,414 nodes) | networks | 15.9 / 10.8 | 7.4 / 4.5 | 1.1 |
| ladybug install, Mac 2018 × 7 (126 nodes) | networks | 4.07 / 0.89 | 3.03 / 2.11 | 0.13 |
| ladybug install, Windows 2018 × 7 (98 nodes, not routed) | networks | 2.66 / 0.58 | 2.75 / 2.85 | 0.08 |
| ladybug install, Windows 2018 (14 nodes, not routed) | networks | 0.95 / 0.09 | 1.03 / 1.04 | 0.02 |
| Ladybug sample 2018 | nodes | 22.9 / 15.6 | 24.3 / 15.9 | 8.0 |
| Ladybug sample 2018 | nodeAt | 4.7 / 1.05 | 10.3 / 3.1 | 0.26 |
| ladybug install, Windows 2022 × 101 | nodes | 17.7 / 8.8 | 13.5 / 11.0 | 4.4 |
| ladybug install, Windows 2022 (14 nodes) | nodes | 0.80 / 0.085 | 2.87 / 1.98 | 0.06 |
| ladybug install, Windows 2022 (14 nodes) | nodeAt | 0.42 / 0.008 | 2.71 / 1.93 | 0.008 |

The module ties or wins every read warm (up to 40 times), but a first call compiles the op's code (about 1 to 2 ms; nothing in
the editor warms vwx.wasm's Marionette ops) and, when no held read came first, builds the module's index of the drawing
(about 5 ms on the big sample). The wires and networks win that back from 100 nodes; the nodes and nodeAt do not (a
first nodeAt is 1.9 ms at best against 0.4 to 7 in TypeScript, a cold first nodes loses on the big sample), so they stay
in TypeScript until vwx warms its module (RUST.md rule 6) or the editor can tell that the index is built (both done since: below).

**vwx.wasm warmed after a drawing opens (2026-12-14, warm.ts, web/src/app/formatWarm.ts).** vwx declares its warm-up
like the format packages (warmWith): a made-up drawing (blank, in mm, two Marionette nodes and a wire, a rectangle, a
sheet with a viewport), never the user's, held under its own id and read by ops 1106, 1160 to 1163, 1092, 1090, 1100,
1101 and 1110. Once a drawing is shown the editor makes that drawing a few edits at a time in idle moments (about 15 ms in
all, steps of at most 4 to 5 ms), runs the calls on a worker's instance for 20 ms (the page's instance shares its
compiled code) and once on the page, and marks the module warm and hot. Then, for a drawing with Marionette formats
only, the module is given its copy of the drawing 2 MB at a time (HeldMirror.opening, ops 704 and 705: a piece 0.1 to
4 ms) and its tree is built (HeldMirror.build, 0.1 to 7.5 ms) in later idle moments; a drawing over 16 MB of records is
copied only in moments that start with 40 ms free, since V8 counts the module's growing memory and about every 64 MB of
it collects the page's heap within a piece (31 ms twice in Node with an 84 MB heap for the largest public sample; none
seen in Chromium). Nothing runs during the open or a redraw, and a drawing put behind another stops being copied.

The gates take that state (wasm.warm, HeldMirror.built): marionetteNodes goes to the module from 4,000 records and
marionetteNodeAt from 25,000, only once warm with the tree built; marionetteWires and marionetteNetworks from 10 nodes
once warm with the tree built, and from 100 otherwise (an edit drops the tree; one node in 18,000 records loses warm by
0.01 to 0.03 ms). vwxWarmRoute.check.ts times each read in fresh processes on its own (first calls the median of three,
warm the best of three 20 ms batches) warmed, warmed then edited, and unwarmed, and fails on any routed loss, gate left
untested or answer unlike marionette.ts's; formatWarm.check.ts checks the warm-up and the gates on a small drawing.
Before (what the editor ran) and after warming, first call / warm, ms, Node 22:

| Drawing | read | before | after (warmed) |
|---|---|---|---|
| Ladybug sample 2018 (147,423 records, 1,366 nodes) | nodeAt | TypeScript 6.39 / 1.05 | module 1.42 / 0.37 |
| Ladybug sample 2018 | nodes | TypeScript 22.77 / 13.78 | module 11.55 / 7.89 |
| Ladybug sample 2018 | wires | module, cold 17.53 / 2.94 | module 6.59 / 2.94 |
| Ladybug sample 2018 | networks | module, cold 27.50 / 5.58 | module 9.38 / 5.58 |
| ladybug install, Windows 2022 × 101 (51,918 records, 1,414 nodes) | nodeAt | TypeScript 3.95 / 0.27 | module 0.56 / 0.10 |
| ladybug install, Windows 2022 × 101 | nodes | TypeScript 15.96 / 9.19 | module 6.94 / 4.69 |
| ladybug install, Windows 2022 × 101 | wires | module, cold 6.31 / 0.82 | module 1.97 / 0.82 |
| ladybug install, Windows 2022 × 101 | networks | module, cold 7.54 / 1.11 | module 2.94 / 1.11 |
| ladybug install, Windows 2022 × 31 (16,078 records, 434 nodes) | nodes | TypeScript 6.73 / 2.57 | module 2.73 / 1.38 |
| ladybug install, Windows 2022 × 11 (5,838 records, 154 nodes) | nodes | TypeScript 2.98 / 0.86 | module 1.48 / 0.48 |
| ladybug install, Windows 2022 × 4 (2,254 records, 56 nodes) | wires | TypeScript 1.69 / 0.34 | module 0.27 / 0.035 |
| ladybug install, Windows 2022 (718 records, 14 nodes) | wires | TypeScript 0.75 / 0.087 | module 0.14 / 0.010 |
| ladybug install, Windows 2022 | networks | TypeScript 0.82 / 0.088 | module 0.25 / 0.017 |
| floor plan + 10 made-up nodes (35,174 records) | nodeAt | TypeScript 1.45 / 0.11 | module 0.43 / 0.040 |
| floor plan + 10 made-up nodes | nodes | TypeScript 2.04 / 0.26 | module 0.84 / 0.095 |
| floor plan + 10 made-up nodes | wires | TypeScript 0.55 / 0.028 | module 0.17 / 0.011 |
| floor plan + 10 made-up nodes | networks | TypeScript 0.67 / 0.029 | module 0.23 / 0.022 |
| CatProps + 10,000 made-up rectangles + 1 node | nodes | TypeScript 1.43 / 0.058 | module 0.41 / 0.023 |

Under the gates the TypeScript stays: nodes and nodeAt of the 14-node drawings (0.70 / 0.080 against the module's 0.66 /
0.054 warmed: a tie first) and nodeAt under 25,000 records (bedlam v2 with 10 nodes, 18,272 records: 0.71 / 0.035
against 0.97 / 0.028). Chromium (Playwright, headless, fresh pages, cross-origin isolated timers, median of five) agrees:
the Ladybug sample's nodeAt 5.16 → 1.29, nodes 17.70 → 10.06, wires 83.06 (TypeScript; 15.17 cold module) → 5.41,
networks 85.07 (19.92 cold) → 7.99; the 14-node drawing's wires 0.74 → 0.17 and networks 0.81 → 0.22; the floor plan
with 10 nodes nodeAt 1.27 → 0.35, nodes 1.72 → 0.72, wires 0.48 → 0.16, networks 0.55 → 0.19; there the copy took
17 ms in pieces of at most 1.4 ms and the tree 6.5 ms on the largest sample.

**Marionette nodes and nodeAt re-measured (2026-12-15).** Once the TypeScript read a record's type from a field (Rec.kind)
and its GUID through a hex table, it beat the routed module warm on two reads (vwxWarmRoute.check.ts): the Ladybug sample's
nodeAt (0.23 ms against 0.37) and nodes with one made-up node in bedlam v2 (0.050 against 0.056). The module now compares
nodeAt's id as the 16 bytes a record stores, not as text written out for every plug-in record, and format_kinds looks for a
repeated index in its own few entries, not in a set of every index the drawing names. After: nodeAt 0.28 against 0.27
(level), bedlam v2's nodes 0.045 against 0.052, floor plan's 0.065 against 0.074; the gates are unchanged.
Then the held Doc keeps its plug-in records' list (DocMemo.plugins, built by the first Marionette read and new with any
edit's Doc), so nodes and nodeAt pass over the plug-ins alone: the Ladybug sample's nodeAt 0.016 ms warm against the
TypeScript's 0.24, its first call 2.1 against 3.5 (the list made in it).

Warmed and measured the same way, the other held reads still lose and stay in TypeScript: documentScripts (1164) 0.26
to 0.37 ms first and 0.4 to 1.1 µs warm against the TypeScript's 0.11 to 0.18 ms and 0.1 to 0.3 µs; viewports (1100s)
win the first call everywhere (2.84 against 4.63 ms on the largest sample) but lose warm (1 µs against 0.1 on a small
drawing, 0.060 against 0.038 ms on bedlam v2); resources (1110) win the first call (the TypeScript's first sort builds
its collator, 6 to 15 ms) but lose warm on bedlam v2 and the floor plan (0.95 against 0.43, 0.94 against 0.49 ms) and on
small drawings (11 µs against 1.6). The object index (1090 to 1092) stays as decided on 2026-12-12: the editor needs the
TypeScript index for object() anyway. The held exports were not changed: their dialogs already warm them.

**The held tree built again after edits (2026-12-14, formatWarm.ts, held_doc.rs).** The module already takes edits as
deltas: each edit sends it only the records it changed (Model.rebuild → HeldMirror.sync, op 705; 0.01 to 0.03 ms in the
module), so nothing is copied again. What an edit loses is the module's tree and Doc of the drawing (with the object
index kept aside, to be patched), and until a read builds them again the Marionette gates send their reads to the
TypeScript (or to the module, building the tree inside the call), and the first held export (1113 to 1116) or
recalculateWorksheets (1093) after the edit builds them in its own call. Now warmDrawingReads follows the drawing's
session: once no edit has come for 500 ms, it builds the tree again (HeldMirror.build, op 1106) in an idle moment with
room for it (12 ms, or half as much again as its last build took; never forced: an edit first puts it off to the next
quiet spell), for any drawing the module holds a copy of (the Marionette warm-up's, or an export's or recalculation's),
and copies a Marionette drawing again (in pieces, the same quiet-moment rule past 16 MB) when its copy was let go. An
edit costs a counter and a timer. The held exports and recalculateWorksheets now call through HeldMirror.read, so a tree
they built counts as built. Freeing the old tree had been part of the next edit's op 705 (0.16 ms on a 35,000-record
drawing, 0.57 ms on the Ladybug sample's 147,423 records, when the tree was built); held_doc.rs now keeps it (Retired),
with every record buffer the edits take out, until the next build frees it first, so op 705 takes 0.017 and 0.034 ms
whatever the tree's state (Node 22, 100 edits). Since the copy is already a delta, the idle step re-sends nothing.

Edit, then read: before (the tree not built again, what the editor did until now) and after (built again in idle), first
call ms. Node 22 (vwxWarmRoute.check.ts, fresh processes, median of three; the edit moves a node):

| Drawing | read | before | after | tree built again (idle) |
|---|---|---|---|---|
| Ladybug sample 2018 (147,423 records, 1,366 nodes) | nodeAt | TypeScript 7.00 | module 1.48 | 6.48 |
| Ladybug sample 2018 | nodes | TypeScript 23.13 | module 12.76 | |
| Ladybug sample 2018 | wires | module, tree built in the call 12.76 | module 6.92 | |
| Ladybug sample 2018 | networks | module, tree built in the call 16.22 | module 9.45 | |
| ladybug install, Windows 2022 × 101 (51,918 records, 1,414 nodes) | nodeAt | TypeScript 4.01 | module 0.63 | 2.02 |
| ladybug install, Windows 2022 × 101 | nodes | TypeScript 15.89 | module 7.33 | |
| ladybug install, Windows 2022 × 101 | networks | module, tree built in the call 4.97 | module 2.98 | |
| floor plan + 10 made-up nodes (35,174 records) | nodeAt | TypeScript 1.46 | module 0.37 | 2.00 |
| floor plan + 10 made-up nodes | nodes | TypeScript 2.08 | module 0.74 | |
| floor plan + 10 made-up nodes | wires | TypeScript 0.57 | module 0.15 | |
| floor plan + 10 made-up nodes | networks | TypeScript 0.67 | module 0.19 | |
| ladybug install, Windows 2022 (718 records, 14 nodes) | wires | TypeScript 0.87 | module 0.21 | 0.19 |
| ladybug install, Windows 2022 | networks | TypeScript 0.87 | module 0.28 | |

Chromium 156 (Playwright, headless, fresh pages, cross-origin isolated timers, median of five), formatWarm.ts's own
warmDrawingReads driving it (its warm-up on a worker, the copy in idle moments, the session's edit followed): the tree was
built again 526 to 544 ms after the edit. Before → after: the Ladybug sample's nodeAt 4.31 → 1.24, nodes 17.41 → 10.06,
wires 10.29 → 4.92, networks 13.19 → 7.59; the floor plan with 10 nodes nodeAt 0.83 → 0.33, nodes 1.23 → 0.66, wires
0.34 → 0.08, networks 0.38 → 0.10; the 14-node drawing's wires 0.49 → 0.11 and networks 0.56 → 0.14 (its nodeAt and
nodes stay in the TypeScript either way, as the gates say). Every answer was marionette.ts's. The first held export after
an edit gains the build too (Node, the same object moved each time, median of seven): the floor plan's SVG 6.18 → 4.67 ms,
PDF 5.30 → 4.07, EPSF page 5.53 → 4.29; bedlam v2's SVG 15.22 → 13.31, PDF 6.88 → 5.96 (patching the object index in idle
as well was tried, through op 1116 with no layers, and gained nothing more, so it isn't done). Both of those drawings'
DXF exports were handed to the TypeScript by dxf_held.rs (bedlam v2's took 957 ms there): its warm-up export met their
Parasolid bodies undecoded and handed over before building the object index, so the export's warm gate handed over too.
Since 2026-12-14 (op 1117) the module writes them with those bodies queued for the editor's decoder: bedlam v2's first
export after the warm-up 258 ms against the TypeScript's 1,223 (warm 257 against 1,036), the floor plan's 7.9 against 106.
The export dialog's warm-up (warmExportDxf, run after the dialog's first paint) is steps since 2026-12-14, so no call blocks longer than the warm-up did when it handed such a drawing over: a drawing with a Parasolid body the decoder may not have answered ends its first call before the 3D walk (op 1117's stop 1: the copy, resources and gate), the next idle moment builds the object index (op 1092), the one after walks the layers' 3D (stop 2, ending at the first walk that queues a body, its bodies queued), and the export makes the rest; a drawing with a lighting device is handed over at the gate as before (a made-up one of 20,000 objects: the index alone 24 ms against 14 for the hand-over), so its export is the TypeScript's, as before this branch. Longest single warm-up call, before (f8a6cacd) against now, and the first export after it, now against the TypeScript's (plain node, esbuild bundle, median of 5 fresh processes, ms): bedlam v2 113 against 85 (steps 22, 22, 88; 466 in one call in 1d92164b), export 399 against 1,286 (warm 283 against 1,095); the floor plan 58 against 28, 23 against 129; Entertainment_Modeling 7.4 against 5.9, 5.1 against 10; the Rosetta solid.csg.add 16 against 9.6, 6.2 against 24; Ladybug-sample_v2018 (2018) 160 against 66, 7.2 against 100; the onoken sample (2018) 67 against 63 (one call), 9.7 against 37; ladybug_install_mac_2022 (2018) 24 against 23, 2.6 against 17; Entertainment_BeamAngles 19 against 19, 0.70 against 10; Entertainment_CatProps 33 against 28, 2.6 against 59; made-up drawings with a lighting device, 1,000 objects 10.6 against 10.5 and 20,000 15.1 against 15.2 (nine runs of each, interleaved), their exports the TypeScript's.

Edits are no slower (Chromium, 100 edits of a node moved, median edit ms, the rebuild off / on): back to back, where the
quiet spell never ends, 0.065 / 0.065 (14 nodes), 0.430 / 0.445 (floor plan), 2.045 / 1.935 (Ladybug sample); 600 ms
apart, the tree built again between every two, 0.230 / 0.235, 0.905 / 0.890, 3.300 / 3.270 (median of three pages, the tree
built again 110 times in each page with the rebuild on; op 705 0.025 to 0.040 ms either way). vwxWarmRoute.check.ts now times the edited reads as above
(a real edit, not op 705 called empty) and the rebuilt ones, and checks in process that after an edit the reads go where
the gates say for a tree not built and once it is built again to the module, with marionette.ts's answers both times;
formatWarm.check.ts checks the gates the same way and that the copy follows seven edits, undos and redos with the tree
built between some (digests and reads). The mirror's own check in sync (an identity walk of every record, about 1 ms an
edit on the Ladybug sample in Node) is the next lever on edits to a held drawing; it was left as it is (and taken next,
below).

**The mirror follows an edit by its runs alone (2026-12-14, heldModel.ts, edit.ts).** HeldMirror.sync proved that the
Model's new list was its own copy with the edit's runs applied by comparing every record outside the runs (one identity
walk of the whole drawing per edit, undo and redo). Now the code that makes an edit's list says how it made it: Plan.build
(every commit) and spliced (undo, redo) call noteSpliced(made, from, runs), a WeakMap entry naming the list it came from
by a number (holding the list itself chained every list to the one before it, back through every edit: Chromium edits
0.15 ms slower until changed) and the runs. sync looks at the runs alone when the list it is given was noted as made from
the list the mirror last followed (kept as `synced`) by exactly the runs it is given; anything else (no runs, other runs,
a list made some other way or from another list: a remote change, a failed batch put back, the timelapse's replay, which
changes the list in place and rebuilds with no runs) is walked as before. The mirror keeps its own copy of the list for
those walks. What an edit's sync costs now is op 705 and the copy's splice (0.01 to 0.04 ms). No Rust changed.
vwxHeldModelWasm.check.ts counts the walks (HeldMirror.walks): none in 460 seeded edits that changed the records across
the public samples, the blank drawings and a made-up drawing of 199,112 records, the digest agreeing after each; its
detector probe adds a list noted with other runs and one noted from another list, both refused, and a noted list followed
without a walk. The heap after 300 edits on the Ladybug sample is the same (74 MB) before and after.

Median edit ms over 100 edits (move, set attributes, undo, redo in turn, the drawing held and its mirror open), and the
sync's part of it, before → after. Node 22: esbuild bundles, a fresh process each, median of nine. Chromium (Playwright,
headless, cross-origin isolated timers): a fresh page each, median of seven.

| Drawing | records | Node edit | Node sync | Chromium edit | Chromium sync |
|---|---|---|---|---|---|
| ladybug install, Windows 2022 (14 nodes) | 718 | 0.138 → 0.125 | 0.021 → 0.010 | 0.050 → 0.045 | 0.010 → 0.005 |
| floor plan | 35,142 | 0.965 → 0.911 | 0.110 → 0.020 | 0.565 → 0.505 | 0.055 → 0.010 |
| Ladybug sample 2018 | 147,423 | 7.554 → 6.495 | 1.132 → 0.042 | 3.720 → 3.420 | 0.415 → 0.025 |

The rest of an edit to a big drawing is the Session's and the Model's own walks of the list (Plan.build's copy, record's
and guardChange's common prefix and suffix, the Model's rebuild), each O(records) in TypeScript.

**Held copy memory (2026-12-15, opt-mirror-cap-2, Node, module fresh).** The module's memory doubles at every grow (format's
wasm.rs allocator, which vwx does not change), so a peak is about twice the need at the last grow. omar's Revit records (134
MiB, the .vwx open, then a held Save, DXF, PDF, SVG, a Save and 50 edits): the open peaked at 1,599 MB, because the
container read (container.rs read_chunks, op 49) grew its decoded stream by pushes, so each realloc held the old and new
copies, and the doubling took the module to 1,599. read_chunks now sizes the stream from the chunk headers first
(decoded_total, capped at 32 times the input, the most snappy expands it): the open peaks at 543 MB, one grow (48 to 543),
and nothing after it grows the module. Every answer is the same to the byte (held Save sha edd23da6595547c0 with the module
on and off, and after the 50 edits 104ef6a743758007). Timings, base against new, 5 interleaved runs each, medians: open 466
against 477 ms (the stream's header pass, 3%), Save 203 / 199, DXF 1,588 / 1,622, PDF 198 / 203, SVG 5 / 5, 50 edits 192 /
179. The exports did not change. Padding omar's records with non-drawable records (the exports draw the same; made in the
harness, its Save keeps the held path): 192 MiB keeps every step at 543 MB; 200 and 208 MiB take the PDF export to 1,125 MB
(the grow doubles 543), past wasm.ts's 1 GB, so the copy is lost there. MIRROR_MAX_BYTES is set to 160 MiB, about 20% of records under that step, since padding draws nothing and a real drawing's exports may grow sooner.
Left: the PDF export's need grows with the records (about 4% more records than the cap gives the next doubling); not found
in gather.rs (no copy of every record there), so the cliff's cause is open. Format's allocator and a JavaScript-side grow
were both tried for a fixed reserve: a WebAssembly.Memory.grow from JavaScript before an open is not used by the allocator
(200 MB grown, then a 100 MB allocation: the memory went to 602 MB, the grown room lost), so it cannot pre-size the module.

**Big drawings and the held copy (2026-12-14, heldModel.ts).** A drawing whose records pass MIRROR_MAX_BYTES (128 MB) is
never copied into the module, so the held exports (PDF, SVG, DXF, the EPSF and metafile page), recalculation, the
Marionette reads and the 3D build stay in TypeScript for the biggest drawings. Measured whether they could be held:
made-up drawings of 110, 150, 300 and 600 MB of records (the public bedlam floor plan's objects pasted again, never
committed), the Ladybug sample, and two private samples (170 and 416 MB of records). Each exported in PDF, SVG, DXF
and the page with the TypeScript alone and with the copy made past the limit, one call each way (the copy as one value,
HeldMirror.open's way until now, and in 2 MB pieces, HeldMirror.opening's), then its tree built. Every answer the
module gave matched the TypeScript's (CRC of each file). Node 22 (`process.memoryUsage`, `resourceUsage().maxRSS`)
and Chromium 156 (Playwright, headless, the renderer's RSS by `ps` every 100 ms; esbuild bundle). Memory in MB, times
in ms, first / warm (best of two more).

| Drawing (records, objects) | copy as one value: module MB, ms | in pieces: module after copy / tree / exports, ms | renderer RSS peak / settled: TypeScript, pieces | exports, TypeScript | exports, module (pieces) |
|---|---|---|---|---|---|
| made-up 110 MB (219,322, 50,871), Chromium | 481, 62 to 74 | 138 / 138 / 573, 35 to 37 (4 MB pieces) | 1,025 / 678; 1,130 to 1,194 / 1,089 (one value: 1,080 to 1,142 / 1,038) | PDF 92 / 59, SVG 82 / 74, DXF 600 / 303, page 73 / 67 | PDF 150 / 50, SVG 83 / 53, DXF 179 / 173, page 55 / 54 |
| made-up 150 MB (305,128, 73,089), Chromium | 561, 85; lost at the DXF export | 168 / 340 / 694, 46 | 1,144 / 670; 1,315 / 1,146 | PDF 131 / 82, SVG 114 / 109, DXF 810 / 435, page 103 / 97 | PDF 220 / 76, SVG 121 / 80, DXF 262 / 248, page 80 / 77 |
| private sample, 170 MB (40,215, 18,760), Chromium | 599, 77; lost at the first PDF export | 199 / 199 / 866, 41 | 2,367 / 915; 1,374 / 877 | PDF 11,443 / 11,019, SVG 93 / 86, page 10,761 / 10,780 | PDF 7,600 / 5,707, SVG 69 / 49, page 5,633 / 5,660 |
| made-up 300 MB (629,403, 157,177), Node | | 328 / 671 / past 1 GB at the first export, 525 (pieces up to 30) | process 2,944 peak in TypeScript | PDF 422 / 289, DXF 2,456 / 1,264 | PDF 508, then lost |
| private sample, 416 MB (360,922, 123,945), Node | | 435 / 878 / past 1 GB at the first export, 671 (pieces up to 133) | process 4,024 peak in TypeScript | PDF 8,887 / 8,386 | PDF 4,085, then lost |
| made-up 600 MB (1,273,510, 323,835), Node | | 831 / 831 / past 1 GB at the first export, 1,615 (pieces up to 109) | process 4,970 peak in TypeScript | PDF 836 / 620, DXF 5,921 / 2,616 | PDF 1,021, then lost |

The DXF of the private samples is handed to the TypeScript by dxf_held.rs (and overflows the stack there, both ways).
Node agrees with Chromium below 300 MB (made-up 150 MB in pieces: module 168 / 340 / 694, the process's peak 1,684
against the TypeScript's 1,418; as one value 1,821, the copy lost at the DXF).

What bounds it is the module, not the device:
- Holding a drawing takes about 1.1 times its records in the module, its tree about 2.3, and the exports' index and
  tables 2.6 to 3. format's allocator doubles the memory at each grow, so the memory ends between that need and twice
  it. wasm.ts starts a module afresh past 1 GB (HOLD_CAP_BYTES) even while it holds something, and the copy is lost:
  the module stays under it only while its need stays under about 512 MB, about 170 MB of records. At 300, 416 and
  600 MB the first export passed it; the Model then reads "the file was closed" and every later export goes to the
  TypeScript, and each edit after it copies the drawing again (0.5 to 1.6 s) for one more export.
- Raising HOLD_CAP_BYTES to 2 GB would hold about 340 MB, but the allocator's next grow past 2 GB takes the module to
  wasm32's 4 GB maximum in one step, on top of a drawing that already takes 2.9 to 5.0 GB of the process in TypeScript.
- Chromium gives no signal that would lift it: navigator.deviceMemory stops at 8 (and Safari, Firefox and the desktop
  app's WebKit give none), and performance.memory's jsHeapSizeLimit (Chromium only) is at most 4 GB and counts the
  JavaScript heap, not the module. An ArrayBuffer of 4.5 GB opens and one of 9 GB fails (openvwx's huge-file notes).
- Between 128 MB and about 160 MB the copy would hold, but the gain is small for drawings of many objects (made-up
  150 MB in Chromium: 1.1 to 1.75 times warm, the first PDF slower, 220 against 131) and costs 0.48 GB more for the
  whole session (the module's memory never shrinks while it holds the copy); the 3D build reads the same copy and
  would go to the module too. The drawing that gained most (the private 170 MB sample: PDF and page 1.9 to 2 times, 11 s
  to 5.7 s) sat closest to the line (866 MB), and is past 160 MB anyway.

So MIRROR_MAX_BYTES stays 128 MB for every device. What changed is how the copy is made: HeldMirror.open (every routed
export, recalculation and 3D build that finds no copy) sent the records as one value, which was in memory five times at
once (the buffer of them, the call's encoding, the module's copy of it, the value read from it, and the records) and
left the module at 3.7 times the records' size before anything else; at 150 and 170 MB that room, taken at the copy,
put the first export past 1 GB. It now sends pieces in the same call (ops 704 then 705, as the idle copy does): a first
of a quarter of the records, then about 4 MB each, and records of 4 MB or less in one call as before. The module holds
the same records (vwxHeldModelWasm.check.ts's digests), no buffer of them all is made, and the copy takes 1.1 to 1.5
times their size. The first piece is a quarter because format's call takes four times its input before it starts: 4 MB
pieces alone grew the module by 16 MB every few pieces, and Node (not Chromium) answers each grow of a module's memory
with a full collection of its heap, about 37 ms each.

Then timed against the one value on everyday drawings (the 718-record Ladybug install drawing, the bedlam floor plan,
the Ladybug sample, made-up drawings of 40 to 126 MB of records): HeldMirror.open alone, after the drawing's read, ms,
first / warm (median of 7), median of 5 fresh processes (Node 22, an esbuild bundle) or browsers (Chromium 156):

| Drawing (records, MB of records) | Node: one value | Node: 4 MB pieces | Node: now | Chromium: one value | Chromium: 4 MB pieces | Chromium: now |
|---|---|---|---|---|---|---|
| Ladybug install (718, 0.5) | 0.54 / 0.25 | 0.71 / 0.26 | 0.62 / 0.25 | 0.7 / 0.2 | 0.7 / 0.3 | 0.7 / 0.2 |
| bedlam floor plan (35,142, 23.8) | 12.2 / 7.4 | 11.6 / 5.8 | 12.0 / 5.9 | 12.1 / 8.8 | 8.8 / 4.6 | 8.7 / 5.3 |
| made-up (71,274, 40.5) | 29.8 / 13.2 | 32.1 / 22.8 | 29.2 / 10.4 | 21.0 / 15.7 | 14.3 / 11.5 | 13.9 / 8.9 |
| Ladybug sample (147,423, 49.1) | 33.2 / 18.0 | 68.0 / 69.0 | 48.4 / 33.9 | 24.4 / 21.7 | 20.2 / 16.3 | 20.3 / 17.6 |
| made-up (121,258, 64.8) | 42.0 / 35.1 | 28.5 / 45.2 | 27.3 / 33.6 | 33.9 / 29.1 | 22.2 / 18.7 | 22.3 / 19.3 |
| made-up (178,637, 90.9) | 90.5 / 106.2 | 167.8 / 164.6 | 54.9 / 52.3 | 47.5 / 43.5 | 30.7 / 26.0 | 33.0 / 29.8 |
| made-up (255,751, 126.4) | 126.5 / 145.8 | 254.8 / 261.2 | 69.4 / 65.2 | 65.7 / 62.1 | 39.9 / 36.6 | 44.9 / 42.5 |

In Chromium, where the editor holds its copies, no drawing opens slower than as one value. In Node the Ladybug sample
does (48 against 33 ms first): one full collection of the heap lands in its open, in every share of a first piece tried
(a quarter to 0.6); no Rodeo program holds a copy in Node (the CLI and the server load no module), only the checks.

Memory after a held PDF, SVG, DXF and page export (three each, the copy and tree made first), Chromium's renderer RSS
in MB after the copy / after the exports (two or three fresh browsers, which agreed within 5 MB but for one run), and
the module's memory after the exports:

| Drawing (MB of records) | one value | 4 MB pieces | now | module: one value / 4 MB pieces / now |
|---|---|---|---|---|
| bedlam floor plan (23.8) | 375 / 382 | 327 / 390 | 306 / 368 | 146 / 84 / 113 |
| made-up (40.5) | 495 / 538 | 404 / 516 | 377 / 498 | 247 / 148 / 275 |
| Ladybug sample (49.1) | 611 / 592 | 523 / 593 | 468 / 538 | 300 / 151 / 159 |
| made-up (64.8) | 626 / 705 | 530 / 738 | 496 / 690 | 389 / 367 / 407 |
| made-up (90.9) | 776 / 894 | 640 / 940 | 600 / 896 | 442 / 525 / 552 |
| made-up (110.4) | 885 / 1,033 | 718 / 1,086 | 668 / 1,035 | 481 / 573 / 676 |
| made-up (126.4) | 976 / 1,126 | 786 / 1,190 | 724 / 1,128 | 513 / 632 / 770 |

4 MB pieces settled 33 to 64 MB higher from 64 MB of records up, every run. Not the module: its memory past what is
in use is not resident (a WebAssembly.Memory grown from 100 to 700 MB adds nothing to the renderer's RSS until written),
and the 705 path keeps nothing (no prior index or retired records with no Doc built). It was format's encoding scratch
(wasm.ts), kept between calls up to 64 MB: the drawing's read leaves it at 32 to 64 MB (the file passed to the module),
and one value of every record, itself past 64 MB, let it go as a side effect; pieces never did, and the JavaScript heap
stayed 68 MB bigger (262 against 194 MB at 110 MB of records). The copy now lets it go when done (format's
letGoOfScratch, past 8 MB), in HeldMirror.open and the idle copy alike, and the renderer settles within 2 MB of the one
value at 90 to 126 MB of records and 14 to 54 MB under it below. The module's own memory is bigger after the exports
(770 MB at 126 MB of records: it starts smaller, and each export that needs more doubles it, where the one value's room
was reused); it is under wasm.ts's 1 GB at every size the limit lets in. Node's process settles within 4 MB of
the one value or lower at every size (1,373 against 1,500 MB at 126 MB of records).

The same in WebKit (JavaScriptCore, as in Safari and the desktop app's Tauri shell): Playwright's WebKit 26.0
(webkit-2227, driven by playwright-core 1.57), the same drawings and pages, the timer there 1 ms. Open, ms first / warm,
median of 5 fresh browsers; then the web content process's RSS in MB after the copy / after the held exports (median of
3 fresh browsers, 7 at 110 MB; WebKit has no forced collection, so its runs spread by up to 250 MB), and the module's
memory after the exports (as in Chromium):

| Drawing (records, MB of records) | open: one value | open: 4 MB pieces | open: now | RSS: one value | RSS: 4 MB pieces | RSS: now |
|---|---|---|---|---|---|---|
| Ladybug install (718, 0.5) | 1 / 0 | 1 / 0 | 1 / 0 | | | |
| bedlam floor plan (35,142, 23.8) | 14 / 9 | 9 / 4 | 10 / 4 | 506 / 573 | 441 / 525 | 443 / 527 |
| made-up (71,274, 40.5) | 23 / 15 | 15 / 12 | 16 / 8 | 757 / 887 | 624 / 784 | 648 / 817 |
| Ladybug sample (147,423, 49.1) | 25 / 24 | 22 / 22 | 24 / 21 | 1,031 / 1,068 | 933 / 1,003 | 903 / 971 |
| made-up (121,258, 64.8) | 34 / 29 | 22 / 21 | 24 / 22 | 1,170 / 1,375 | 979 / 1,237 | 994 / 1,256 |
| made-up (178,637, 90.9) | 46 / 40 | 31 / 32 | 30 / 33 | 1,310 / 1,552 | 1,189 / 1,502 | 1,154 / 1,510 |
| made-up (219,322, 110.4) | | | | 1,571 / 1,858 | 1,445 / 1,877 | 1,447 / 1,835 |
| made-up (255,751, 126.4) | 61 / 56 | 37 / 44 | 45 / 47 | 1,669 / 2,066 | 1,543 / 2,072 | 1,541 / 2,064 |

No size opens slower or settles bigger than the one value in WebKit, so both engines take the same rule. WebKit holds
the same module memory as Chromium (the allocator's), and its page settles higher in all three ways (it collects
later); the scratch the copy lets go of mattered less there (4 MB pieces were already under the one value but at
110 and 126 MB, by 6 to 19 MB). Every export matched the one value's (CRC).

The lever left for the biggest drawings is a smaller need in the module (the object index's Obj trees, about 1.8 KB an
object) or a copy made for one export and let go after it where the TypeScript is slow (the private 170 MB sample: a
41 ms copy and 7.6 s against 11.4).

**An edit costs what it changes (2026-12-14, records.ts, model.ts, edit.ts, objectIndex.ts, splice.ts).** Those walks
now look only where the edit's runs say the records changed; no Rust changed, and none was needed: what is left of an
edit is copying arrays of references, which a module could only add a crossing to. Pass by pass, before → now:

- The tree (Model.rebuild). rehang walked every record to hang it again. rehangSpliced walks from each splice (the open
  lists there found from the record before it and its holders, stackAfter), through the records it put in, and on
  until the walk's open lists are those the record had after it before the edit (from its holders as they were); past
  that point every record hangs where it hung. Only the holders whose children came, went or moved have their lists
  made again, from pieces of their old ones and over only the walks they got or lost records in (so it costs the walks
  plus the holders, not walks times holders: a first version remade every touched holder over every walk, and moving
  3,000 groups of a 72,124-record drawing took its rebuild from 13.5 to 164 ms); indexes are written only where a walk
  went or the splices moved records along. Nothing is kept on the records for it: a field more on every record cost a
  147,423-record drawing's first redraw about 8 ms of collection in Node, so the lists are found from the tree (open
  and first redraw are as before). A walk still costs about what rehang spends on 50 records, so an edit with a splice
  for every 128 records or fewer (rehangTuning.walkCost: hundreds or thousands of groups moved or reclassed), or past 4,096
  splices, is hung again by rehang as before.
- The Model's list of records (splicedRecs) checked every record kept against the new list. When Plan.build or spliced
  noted the list as made from the one last built by these splices (noteSpliced, splicedFrom), it is put together from
  pieces of the old list with no check. A list changed in place since it was built (the timelapse's replay does, then
  rebuilds with no runs, which builds it again) is refused where its length, the records either side of each splice or
  those at both ends show it, and walked as before.
- The layer guard and the undo step (guardChange, record) compared the lists from both ends. changedSpan gives the same
  answer looking only around the span the plan's runs say (spanOfRuns; a batch joins its commits' spans).
- The object index's patch compared the lists from both ends, filtered every child of the edited layer
  (objectChildren) and compared its objects from the front. The rebuild says where the records and tree changed
  (Model.idxSpan, IndexSource.changed); patchLayer finds by binary search the old objects wholly before the change and
  those from where the tree hangs as it hung, and reads only the children between (objectChildrenIn); a layer with no
  unlisted objects keeps its list as its shown list. Which children are objects depends on where the layer's aux part
  ends (auxCount); objectChildrenIn answers only when the child that ends it is before the change (the same child, so
  the same aux part, as before), and the patch reads the whole layer otherwise.
- Undo and redo of an edit that put back as many records as it took out (a move, attributes) copy the list once and
  write over it (spliced), in place of three copies.

What is still O(records): one copy of the list of bytes and one of the list of records an edit (each edit makes new
lists: the caches, undo steps and the mirror's notes go by which list), and renumbering the records after a splice that
changes the count. Median edit ms over 100 edits, before (03f48beb, whose edit path is 77508f20's) → after; Node 22 esbuild bundles, a fresh process
each, median of seven (five for undo); Chromium (Playwright, headless, cross-origin isolated timers, 5 µs steps), a fresh
page each, median of seven. "mix": move, set attributes, undo, redo in turn; "add/delete": add a rectangle, delete it,
undo, redo; "undo": undo and redo of a move; "mix + redraw": mix, then every layer's objects (the index patched).

| Drawing | records | mix Node | mix Chromium | add/delete Node | add/delete Chromium | undo Node | mix + redraw Node |
|---|---|---|---|---|---|---|---|
| ladybug install, Windows 2022 | 718 | 0.106 → 0.056 | 0.040 → 0.030 | 0.066 → 0.042 | 0.030 → 0.020 | 0.028 → 0.017 | 0.124 → 0.117 |
| floor plan | 35,142 | 0.712 → 0.221 | 0.465 → 0.105 | 0.643 → 0.209 | 0.425 → 0.065 | 0.445 → 0.094 | 0.964 → 0.458 |
| Ladybug sample 2018 | 147,423 | 5.048 → 0.311 | 2.715 → 0.085 | 5.376 → 0.651 | 2.805 → 0.275 | 2.589 → 0.219 | 5.544 → 0.289 |

Opening and the first index are as before (median of nine fresh processes, ms): 10.5 and 5.5 → 10.5 and 5.5, 72.7
and 36.3 → 72.1 and 35.9, 246.1 and 95.3 → 245.3 and 93.2.

Many objects in one edit: groups of two rectangles added to the floor plan, to a blank drawing holding 60,000
rectangles and to the 2018 sample, then all of them moved, or their class set, in one edit. Median ms of the edit and
the redraw after it (rebuild's part in brackets), five fresh processes of seven edits each, before → after; a move
makes two splices a group and a class one, and "whole" marks the edits rehangSpliced leaves to rehang (a splice for
every 128 records or fewer), which take the same path as before. The Ladybug 1,000-group move, timed again over ten
processes of fifteen edits, is 27.40 (4.13) → 27.37 (4.16); blank 400 groups' class, over ten of twenty-five, 3.83
(1.04) → 3.43 (0.69).

| Drawing | groups | records | move | class |
|---|---|---|---|---|
| floor plan | 30 | 35,292 | 1.95 (0.64) → 1.13 (0.28) | 1.00 (0.45) → 0.51 (0.16) |
| floor plan | 100 | 35,642 | 4.27 (0.88) → 3.46 (0.64) | 1.69 (0.51) → 1.20 (0.26) |
| floor plan | 200 | 36,142 | whole: 5.93 (1.02) → 5.80 (1.14) | 2.13 (0.56) → 1.87 (0.49) |
| floor plan | 1,000 | 40,142 | whole: 23.09 (2.72) → 23.02 (2.76) | whole: 9.72 (1.30) → 9.76 (1.42) |
| floor plan | 3,000 | 50,142 | whole: 69.22 (6.64) → 71.45 (7.07) | whole: 31.03 (3.25) → 30.36 (3.18) |
| floor plan | 10,000 | 85,142 | whole: 233.63 (14.78) → 237.82 (15.41) | whole: 123.46 (12.66) → 120.77 (12.55) |
| blank + 60,000 | 100 | 60,524 | 4.02 (1.24) → 2.82 (0.58) | 2.25 (0.93) → 1.24 (0.28) |
| blank + 60,000 | 250 | 61,124 | whole: 7.87 (1.60) → 6.43 (1.06) | 3.12 (1.03) → 2.27 (0.58) |
| blank + 60,000 | 400 | 61,724 | whole: 9.50 (1.76) → 8.71 (1.40) | 4.32 (1.17) → 4.95 (1.29) |
| blank + 60,000 | 1,000 | 64,124 | whole: 31.39 (3.77) → 32.67 (3.88) | whole: 10.32 (1.87) → 10.22 (1.81) |
| blank + 60,000 | 3,000 | 72,124 | whole: 62.07 (6.91) → 62.33 (6.84) | whole: 30.79 (3.22) → 31.48 (3.19) |
| blank + 60,000 | 10,000 | 100,124 | whole: 203.55 (14.18) → 200.99 (15.86) | whole: 115.33 (9.92) → 112.65 (10.14) |
| Ladybug sample 2018 | 100 | 148,123 | 9.81 (2.68) → 4.49 (1.00) | 5.94 (1.94) → 1.50 (0.34) |
| Ladybug sample 2018 | 300 | 149,523 | 13.15 (2.78) → 9.44 (1.41) | 7.26 (2.06) → 3.22 (0.63) |
| Ladybug sample 2018 | 600 | 151,623 | whole: 18.95 (3.12) → 18.63 (3.86) | 10.96 (2.34) → 7.04 (1.55) |
| Ladybug sample 2018 | 1,000 | 154,423 | whole: 27.72 (4.13) → 29.41 (4.73) | 15.07 (2.66) → 12.47 (3.07) |
| Ladybug sample 2018 | 3,000 | 168,423 | whole: 74.42 (8.47) → 76.36 (9.19) | whole: 43.54 (5.34) → 42.05 (5.07) |
| Ladybug sample 2018 | 10,000 | 217,423 | whole: 245.35 (24.62) → 242.58 (25.03) | whole: 138.77 (13.28) → 136.05 (13.65) |

The "whole" rows differ by what one run to the next does (a 60-edit profile of the Ladybug 1,000-group move spends
7,247 samples in rebuild before and 7,264 after). The reviewer's case, 3,000 groups moved in a blank drawing of 72,124
records, which the first version took from 17 to 155 ms of rebuild, is 18.9 → 16.0 ms (one cold edit, median of
three processes).

Checked by a seeded differential run (not committed: two copies of the package side by side) of 250 to 300 edits on a
blank drawing and the three drawings above (moves, attributes, deletes, copies, groups, ungroups, arranges, adds, layer
moves, batches, classes, renames, undo, redo): every edit's records and answers the same before and after, the tree the
same as built whole, the module's copy's digest agreeing (and, with every edit walked, rehangTuning.walkCost 0, the
tree the same as rehang's); and by rebuild.check.ts, which walks every edit, counts the rebuilds that walked only
around their splices, and checks that moving every object of a drawing is hung by rehang and as built whole.

**documentScripts (2026-12-14, doc_scripts.rs, op 1164).** In Rust on the held drawing, checked to the bit by
vwxDocScriptsWasm.check.ts on 369 public drawings (two keep a script) and 120 mutations of those two (texts that are
not UTF-8, hold a NUL or start with a byte-order mark, length fields off by one, records cut short, scripts and
palettes copied, names and types changed). Not routed: the TypeScript reads only the class list's palettes and their
children, 0.24 ms on a fresh first call and 0.9 µs warm on the 2018 Node_List drawing, against the module's 0.6 ms
(index built) or 10.4 ms (index cold) first and 3.2 µs warm: the call costs more than the work.

**companionUnits and plainWallSize (2026-12-14, wall_size.rs, ops 1165 and 1166).** In Rust with JavaScript's
Number(), decodeURIComponent and JSON.parse, checked to the bit by vwxWallSizeWasm.check.ts on every unit name and near
misses, and on 20,017 wall ids (made by plainWallTemplate, hand-written at the edges, seeded mixes with broken escapes;
934 of them hold a lone surrogate and do not cross, so the TypeScript reads them). Not routed: they are a lookup and a
short parse. companionUnits 0.018 ms first and 0.03 µs warm in TypeScript against the module's 1.5 ms and 1.5 µs;
plainWallSize of a three-layer id 0.12 ms and 1.17 µs against 1.9 ms and 3.9 µs.

**Placing an import (2026-12-14): kept in TypeScript, made quicker there.** A CPU profile of placing 600,000 faces
(600 parts of 1,000) in plain Node: 5.5 s, of which meshBlock 3.7 (instantiate 1.8, 0.84 of it a GUID's text made and
read back for each record; meshRecords' `x,y,z` text keys 1.4; meshPieces 0.4), the object index 1.4 (meshPlan's text
keys 1.2) and the commit 0.2. Placing is already one batch with one commit, so batching saved nothing but for DXF's
layers (1,000 layers: 1,000 createClass commits, 0.5 s, mostly the rebuild's colour table, left to the rebuild work).
What changed, the same bytes and undo (importPlace.check.ts in vwx and web/src/convert): meshPlace.ts makes an
untextured part's records in one pass; instantiateQuickly writes GUIDs from 64 KB of random bytes drawn at once and
owners from their bytes; meshPlanLines.ts finds plan lines without text keys; meshShowsInPlan keeps drawsPlan's
answers for the walk (a group of 33,000 meshes asked every member 33,000 times: 100,000 objects took 640 s to place).
The Rust index (model_index.rs) had the same quadratic and keeps the same answers now (mesh_shows_in_plan_drawn):
op 1092 on one group of 30,000 meshes 91 ms against 1,807, 10,000 27 against 212, 1,000 6 against 8.
Not ported: each record still has to be its own Uint8Array in JavaScript, and allocation and collection are most of
what is left (collection about a quarter); a module would save perhaps 0.2 s of 1.7 for a copy across.
**plainMeshRecords for a whole call (vwx op 925, 2026-12-15): ported and routed in addMeshElements.** edit_stand.rs's
plain_mesh_records makes every part's records of one call in one buffer ({bytes, ends, counts}; flattenParts gives its
flat input), the same bytes as plainMeshRecords (importPlace.check.ts: 624 passed). Routed only in a call of 32 faces or
more (measured in Node: 16 faces a call is the crossover, so a call of a few faces is made as it was). The convexity test
runs without Math.hypot where the ratio is clear of its line -1e-9 (edit_stand.rs convex_fast; 2,000,000 made-up faces
agree with the hypot test, and the fallback to the engine's Math.hypot is kept for ratios within 1e-12 of the line and
for values outside 1e-100..1e100). Node, 200,000 faces, a burst of calls shaped like addMeshElements' (40 parts of 50
faces), warm: TypeScript 165 to 185 ms, op 925 55 to 73 ms (native Rust alone 23 ms). Chromium worker, fresh worker a
trial, module compiled first, median of 3: 200,000 faces TypeScript first 121 ms, warm 114 to 120; op 925 first 58, warm
50 to 51. 438,885 faces (the dosymep write's): TypeScript first 270, warm 259 to 267; op 925 first 122, warm 114 to 122.
Node, dosymep 2025 Revit write (writeBuilding, vwx.wasm loaded, median of 3, alternate runs): 6,683 ms with TypeScript,
6,377 ms routed (-300 ms); the sha is unchanged (187efdd2...) with and without the module, and omar-studio-34's is
unchanged (79319cb4...). The Revit import worker (revitImport.worker.ts) now loads vwx.wasm with its other modules (withWasm on
@rodeo.build/vwx/wasm, 2026-12-15), so op 925 runs in the Chromium Revit import. Measured in headless Chromium (Chrome
for Testing, dev server, one fresh page per run, two imports a page: the first is cold with the compiles, the second warm;
5 interleaved runs each; medians in ms): dosymep 2025 sample, 19.7 MB: shipped 16,600 cold, 16,342 warm; with vwx loaded
in the worker 15,882 cold, 15,458 warm (the page compiling it and handing it over, 15,882, and started at worker start,
15,856, were no faster). The "Drawing the plans" step 2,504 against 2,160. omar-studio-34, 57.6 MB: shipped 10,768 cold,
10,739 warm; with vwx 10,629 cold, 10,448 warm (started at worker start 10,608); "Drawing the plans" 1,005 against 752.
Faster on both samples on the cold import, so routed (loaded with the other modules: the compile is inside the measured
cold import). The seeded dump sha is unchanged with and without the module: dosymep 187efdd2..., omar 79319cb4...,
both imports (dumpVwx, Node). Checks: rvtBuilding, rvtBuildingWasm, buildingWrite, importPlace (336 passed). What is left in the native profile is the vertex hashing (PartVerts::number) and the face
writes, the engine's hypot having gone from the common path.
Node, fresh processes, median of 5 (ms, before → after): 1k faces 34 → 23, 10k 168 → 83, 100k 1,094 → 327, 600k
6,966 → 1,863; 1k objects 150 → 83, 10k 2,031 → 327, 100k (one run before) 690,527 → 2,838; DXF 100k entities
737 → 411 (on 1,000 layers 1,533 → 1,074); PDF 10k 84 → 48. Chromium (Playwright, median of 3): 600k faces 5,406 →
1,240, 10k objects 1,684 → 237, 100k objects 2,233 after, DXF 100k 475 → 264, PDF 10k 53 → 32.

**meshPlanLines in Rust (2026-12-15, mesh_plan_flat.rs, op 1118, routed).** The object index's visit (model.ts) asks each
mesh's plan lines during an import, and the TypeScript spent 53 ms of a 2 s IFC import (Clinic_A, 3,163 meshes, 182,927
faces) in meshPlanLines itself. The module answers the same lines (meshPlanLinesWasm.check.ts: 1,829 comparisons on every
vwx sample mesh, made-up meshes with corners out of range, equal and NaN places, and counts past the data, which
trapped the module before the check's 32-bit fix). The caller packs only the faces the TypeScript reads (3 or more
corners that fit the record) as one u32 array of corners and one of counts, so no record header crosses; the module
places each vertex once. Node, 20,000 vertices and 40,000 faces: TypeScript 24 ms, module 10 ms (2.7 of it packing).
Chromium import flows (wall, medians, route off → on): IFC Clinic_A 2,113 → 2,056 ms (3 and 5 runs); 3DM
60_gramaziokohler pose_estimation 837 → 817 (3 runs each); SKP theater 2017 608 → 532 (3 runs each). The page's
profile: meshPlanLines 53 ms of JavaScript became 8 to 11 ms of packing, the module's time in the wasm category. The
warm-up runs one made-up triangle through op 1118 (warm.ts). Gated at 16 faces (MESH_PLAN_MODULE_MIN_FACES, 2026-12-15): in headless Chromium with vwx warmed as the editor warms it, the module lost warm on small meshes (1 face 2.0 µs against 0.9, 8 faces 4.0 against 3.8) and won from 16 (6.4 against 6.8; 512 faces 125 against 213); first calls were the module's at every size.

**Op 1118 faster (2026-12-15, opt-mesh-plan-fast).** Three things cost time in mesh_plan_flat.rs and are gone: a call to the engine's Math.hypot per face (610,000 host calls on omar; the sharp-fold test now decides on squared dot products and only calls Math.hypot for a borderline pair, the exact unit normals as before), a `%` per corner in the loops, and the side table's key compared through the index array (the key now sits in the table). Rounding is branch-free (js::round's value, same bits). The packing reads each face's corners once, in one pass (meshPlanLines.ts). Bit-identical output: the native bench on the omar dump (219 calls, 610,708 faces) and the module agree byte for byte with the previous module's answers; meshPlanLinesWasm.check.ts 1,829 comparisons, 0 differ; a native test of smooth_pair against the TypeScript's literal decision, 2,000,000 pairs at the crease and far from it, 0 differ. Omar, Node, 5 interleaved fresh processes, medians (base → new): op 1118 58.5 → 34.7 ms, whole open + first object data 478 → 440 ms; bedlam-v2 (7.7 MB, no mesh of 16 faces or more, so op 1118 is not called) 91 → 93 ms; building.window.free 9.9 → 10.3 ms (under 16 faces, so TypeScript both sides). Not yet at the target: the op is 35 ms against 20, the packing about 15 ms against 10 (the per-face property reads of 610,000 records are most of it), and in native terms the corner stage (about 7 ms) and the side table (about 11 ms, one branch per edge that the predictor misses about half the time) are the rest. Next levers: a flat index of the face records kept with the held drawing (no per-face JavaScript at all), and a branch-free side lookup.

**params writeValues on flat input (op 1119, params_flat.rs): probe, not routed (2026-12-16).** The write side is in Rust: each field's class and value offset as two numbers, the fields set as indices with their values, the record in and out; every refusal is to_typescript, so the TypeScript throws its own error. vwxParamsWriteWasm.check.ts compares it with writeValues bit for bit (9,464 comparisons: 1,778 answered by the module, the rest handed to the TypeScript or never asked, which covers names that aren't fields and lone surrogates format won't cross). Routed in Chromium, the Clinic_A import ran 1,841 to 1,896 ms (median 1,878) against 1,744 to 1,876 (median 1,779) with writeValues in TypeScript, so writeValues stays TypeScript; the saved .vwx has the same sha both ways (ecc796006d…), and so does Clinic_Electrical (f04aa77c…). Node, a 280-byte plug-in record with three fields set: the module call 9.1 to 9.6 ms per 4,000 writes against 7.7 to 8.7 in TypeScript: format's call (the input encoded and the answer decoded) is above the write itself at this size. The batch (op 1120, params_batch.rs, called by writeValuesBatch from edit.ts's attachRecords: one call for the whole import's records) is measured and not routed (2026-12-16). Chromium, the write only (performance.now around the call; vwx warmed at start, op 1120 is in warm.ts), five fresh pages each, medians in ms: Clinic_A first import 110.1 with writeValues in TypeScript against 118.3 routed (+7%), second import 106.4 against 125.7 (+18%); Clinic_Electrical first 105.1 against 127.4 (+21%), second 97.4 against 122.5 (+26%). Routed, the Clinic_A second import splits into building the per-job args 18 ms, packing 3 ms, the module call 83 ms and unpacking the answer 22 ms: the call's marshalling of the values is the weak part, and fixing it means a typed-array input on both sides, not done here. The saved .vwx is the same both ways and with the final flag (Clinic_A ecc796006d…, Clinic_Electrical f04aa77c…). WRITE_BATCH_ROUTED is false. What did change: fitsFormat reads each format's kinded fields from its layout (sizeOf once per format, not once per field per call): the Clinic import's median over five runs went from 1,779 to 1,757 ms (1,716 to 1,801), the same bytes.

**params write batch (op 1120), flat input and routing (2026-12-17): routed (WRITE_BATCH_ROUTED = true).** attachRecords gives every record of an import to a WriteBatch as it reads the object (the same order and the same writes as before). Flag off, a job is written by writeValues at once and no flat input is built. Flag on, each job's values go straight into Float64 runs (field, kind, number), each text is UTF-8 encoded once (a join and one TextEncoder call), a text with a lone surrogate or a NUL is left to the TypeScript, the records are copied into one run sized once, and the module's answer is sliced back into the records (a refused job is written by writeValues in its place). Checks: vwxParamsWriteWasm (the module's batch and the TypeScript's batch, job by job, bit for bit), params, ifc, ifcWasm, importPlace (both copies), addObjectGroups, rebuild, vwxEditWasm, tsc, packages.ts and rust.ts check. Chromium, fresh page per run, nine interleaved rounds (base 55dcc8e9, flag off, flag on), medians in ms with minimums in brackets. Clinic_Electrical first call: attach 215.4, 221.7, 213.4 (min 205.6, 205.3, 205.0); whole import 2,163.7, 2,284.5, 2,223.7 (min 2,129.1, 2,152.0, 2,182.6). Clinic_Electrical warm: attach 271.3, 234.2, 228.6; whole 1,950.6, 1,912.8, 1,931.2. Clinic_A first call: attach 187.8, 165.1, 163.1 (min 183.0, 161.0, 155.2); whole 2,000.4, 1,965.7, 2,056.3 (min 1,961.3, 1,943.9, 1,943.6). Clinic_A warm: attach 188.0, 161.9, 161.5; whole 1,732.5, 1,708.6, 1,710.6. Flag on against base: attach −0.9% (Electrical first), −15.7% (Electrical warm), −13.2% (A first), −14.1% (A warm); whole import at most +2.8% (median) on any cell, and −1.0% to −1.3% warm. Flag off is 12 to 16% faster than base on attach, and −1.4% to −1.9% on the warm whole import, but +5.6% (median, +1.1% minimum) on Electrical first, so no branch skips the batch when it is off. Profile of the Electrical first call (flows2.cjs prof, one run each): routing takes writeValues' 49.5 ms of TypeScript out of the profile, attach falls from 268 to 225 ms in that run, and what remains in attach is splicedRecs (65 to 72 ms), rebuild, readDropShadow (41 to 47 ms) and meshPlace's face and plainMeshRecords, which sit outside attachRecords' parameter loop. The next lever for Electrical is there, not in the write. Saved .vwx with the flag on and off: Clinic_A ecc796006d…, Clinic_Electrical f04aa77c81….

**params writeValues in Rust: measured, kept in TypeScript (2026-12-15).** The IFC import spends about 190 ms in
params.ts (writeValues 72 ms, readValues 32, sizeOf 17, checkFieldName 17, encodeFormat's checks). The module's
writeValues (op 164, already checked by vwxDecodeWasm.check.ts) passing the format whole on every call made the IFC
import 3,550 ms against 2,050 (the format encodes and parses 20 fields per record). Interning the format once under an
id (ops 1119 and 1120, a format held by the module) brought the page's CPU to 543 ms against 799 for vwx, but the
wall clock is 2,056 against 2,027 ms over five runs each, so writeValues stays in TypeScript and the interning was
removed. The next cost is createRecordFormat → encodeFormat → checkFieldName, which is quadratic in a format's fields
(each field compared with every other) and runs for every pset of every object: a cache there (not the module) is the
lead.

### vwx: index.ts exports

| Export | Status | Ops naming it | Pure? | Lines reached | Notes |
|---|---|---|---|---|---|
| `arcBounds` | rust, not routed | 219 | yes | 51 |  |
| `clipboardHolds` | rust, not routed | 904 | yes | 93 | sending the text costs more than the scan |
| `companionUnits` | rust, not routed | 1165 | yes | 58 | TypeScript wins every call |
| `deflateChunks` | routed |  | yes | 127 |  |
| `documentScripts` | rust, not routed | 1164 | yes | 238 | TypeScript wins every call, warmed too |
| `drawsPen` | rust, not routed |  | yes | 17 |  |
| `expandClipboard` | routed | 1167, 1168 | yes | 229 | async; the put-back (1168) routed, 1167 not |
| `fieldKind` | rust, not routed | 167 | yes | 44 |  |
| `FileStream` | TypeScript only |  | yes | 133 |  |
| `filletArcs` | rust, not routed | 233 | yes | 48 |  |
| `HeldEntry` | TypeScript only |  | yes | 73 |  |
| `heldTables` | TypeScript only |  | yes | 97 |  |
| `imageBytes` | TypeScript only |  | yes | 140 | async |
| `LENGTH_UNITS` | rust, not routed |  | yes | 54 |  |
| `marionetteNetworks` | routed | 1163 | yes | 569 | with the mirror open: 10 nodes or more once warm with the tree built, else 100 |
| `marionetteNodeAt` | routed | 1161 | yes | 349 | once warm with the mirror's tree built, 25,000 records or more |
| `marionetteNodes` | routed | 1160 | yes | 363 | once warm with the mirror's tree built, 4,000 records or more |
| `marionetteWires` | routed | 1162 | yes | 465 | with the mirror open: 10 nodes or more once warm with the tree built, else 100 |
| `markerPaths` | rust, not routed |  | yes | 91 |  |
| `newFieldsProblem` | rust, not routed | 165 | yes | 50 |  |
| `openVwx` | routed |  | no | 37035 | builds a Session; DOM; JS lib: earcut, polygon-clipping; async |
| `openVwxStream` | routed |  | no | 37469 | builds a Session; DOM; JS lib: earcut, polygon-clipping; async |
| `placedPlanLines` | rust, not routed |  | yes | 14 |  |
| `plainWallSize` | rust, not routed | 1166 | yes | 32 | TypeScript wins every call |
| `planLinesBox` | rust, not routed | 1084 | yes | 17 |  |
| `polylineOutline` | rust, not routed | 230 | yes | 199 |  |
| `roundedRectPoints` | rust, not routed | 222 | yes | 36 |  |
| `setTurnSteps` | rust, not routed |  | yes | 48 |  |
| `textTop` | rust, not routed | 227 | yes | 21 |  |
| `vwx` | routed |  | no | 37035 | builds a Session; DOM; JS lib: earcut, polygon-clipping; async |
| `withContainers` | rust, not routed | 808 | yes | 18 |  |
| `withHeldImages` | TypeScript only |  | yes | 119 | async |

### vwx: the Model's public methods

**The index walks (2026-12-15, opt-vwx-index).** layers, classes, objects, colors and viewport stay TypeScript, and viewportStyles, resources, lineTypes and sheet viewports take their first build from the module (2026-12-15, see their rows; viewportStyles answers every sheet at its first call); warm calls stay in TypeScript. The editor's first redraw calls objects() for every layer (scene.ts index()), so the TypeScript object index is built in every session, and once built every list method answers from its caches in 0.00 to 0.13 ms, which no call into a module can beat. Answering a list from the module on top of that would add the module's index to the TypeScript's. So the lever is the index's first build. Tried on the parked branch opt-vwx-index (c8c097a2, 3d98b183; not merged, so neither op 1094 nor `fromFlat` is here): op 1094 answered the whole index (every layer's objects, unlisted ones too, with records, part classes and runs), and objectIndex.ts `fromFlat` built the same index from it, replaying the adds in whole-build order. vwxIndexFlat.check.ts proved it the same, edits included: 11 drawings, 783 lists, 132 seeded edits from either side. It was kept behind an off flag (model.ts `flatFirstBuild`) and left out of this branch because it does not win. First build, best of 5, made-up drawings, TypeScript against the module path: 2,000 objects 6.2 ms against 5.1; 20,000 50 against 53 (mirror open 1, op 1094 25, decode 18, fromFlat 6); 200,000 685 against 725. What is left is the ObjectInfo values themselves: shape, attrs, byClass, clip, fillMap, markers, shadow, bounds and planLines are trees per object (types.ts), built once in Rust, encoded, and decoded into the same objects the TypeScript build makes. A columnar answer could flatten only the numbers and strings, about 15 to 20% at 20,000 objects at best, with a new answer format to keep exact; parked (2026-12-15). The next lever is making those trees lazy (decoded when first read), which changes ObjectInfo's shape for 483 editor call sites, so it waits for a decision.


Call sites: in the editor (web/src), in vwx's own src, in the other packages (checks left out).

| Method | Lines | Status | Ops naming it | Call sites (editor / vwx / packages) |
|---|---|---|---|---|
| `rebuild` | 122 | routed |  | 2 / 8 / 1 |
| `heldMirror` | 9 | routed |  | 0 / 0 / 0 |
| `heldMirrorInSteps` | 34 | routed | 704, 705 | 1 / 0 / 0 |
| `dropMirror` | 91 | routed |  | 0 / 0 / 0 |
| `info` | 4 | TypeScript only |  | 6 / 0 / 1 |
| `layers` | 40 | rust, not routed | 1102 | 483 / 22 / 28 |
| `classes` | 13 | rust, not routed | 1103 | 153 / 4 / 11 |
| `objects` | 4 | rust, not routed | 1090 | 210 / 9 / 15 |
| `hasObjects` | 39 | TypeScript only (the held exports' gate: reads the layer records, not the object index; 2026-12-14) |  | 0 / 0 / 2 |
| `layerIds` | 3 | TypeScript only, measured 2026-12-15: 0.04 to 0.13 ms first and 0.0001 to 0.0003 ms warm on the samples (1 to 24 layers); the list is strings, which cost more to cross than to build. Keep |  | 0 / 2 / 0 |
| `object` | 4 | TypeScript only |  | 456 / 102 / 32 |
| `color` | 4 | TypeScript only |  | 63 / 7 / 11 |
| `colors` | 4 | rust, not routed | 1105 | 25 / 2 / 1 |
| `fonts` | 5 | TypeScript only, measured 2026-12-15: memoised per drawing, 0.09 to 0.15 ms first and 0.00003 ms warm on the samples; a few strings. Keep |  | 11 / 4 / 2 |
| `lineTypes` | 6 | rust, routed on the first build of a held drawing (op 1104; warm calls stay in TypeScript). Compiled first call: bedlam-v2 0.19 ms against 1.09 in TypeScript, Ladybug 1.07 against 3.88 (2026-12-15). Chromium editor medians: Ladybug sample 0.56 against 0.59 module (1.05, six timer ticks: a tie), bedlam-v2 0.07 against 0.05 (0.71) | 1104 | 36 / 3 / 5 |
| `toBytes` | 5 | routed (held drawings: op 707 writes the file from the module's copy, its 1 MiB blocks compressed as the records stream, with no joined stream made (2026-12-15); otherwise writeContainer op 53 on the joined stream, the Snappy compressor in Rust, 2026-12-15: omar 134 MiB 224 to 195 ms (native 159 to 126), with the same bytes) | | 36 / 1 / 1 |
| `holdsParts` | 4 | rust, routed on a held drawing from 512 records (op 1108, new 2026-12-15: any_held over the held records; below 512 TypeScript, since the module's warm call is slower on the small sample, 0.37 against 0.17 µs; bedlam-v2 warm 0.050 against 0.116 ms, Ladybug 0.26 against 1.25 ms). The held-true branch is not exercised by any sample yet | 1108 (174 is texmap's per-bytes op, a different call) | 3 / 0 / 0 |
| `write` | 5 | TypeScript only |  | 54 / 6 / 3 |
| `patchHeader` | 13 | TypeScript only |  | 1 / 5 / 0 |
| `rec` | 4 | TypeScript only |  | 1 / 9 / 0 |
| `layerRec` | 4 | TypeScript only |  | 0 / 7 / 0 |
| `openSymbol` | 13 | TypeScript only |  | 7 / 0 / 0 |
| `openSymbolRec` | 5 | TypeScript only |  | 0 / 1 / 0 |
| `openAnnotations` | 11 | TypeScript only |  | 13 / 0 / 0 |
| `openAnnotationsRec` | 11 | TypeScript only |  | 0 / 1 / 0 |
| `className` | 4 | TypeScript only, measured 2026-12-15: a name-table lookup, 0 ms per call on the samples; a crossing per call always loses. Keep |  | 0 / 2 / 0 |
| `classIndexByName` | 5 | TypeScript only, measured 2026-12-15: 0.00001 ms per call over 5 to 56 class records; its callers are edit.ts loops (per object, per class), which would move whole with them. Keep |  | 0 / 5 / 0 |
| `layerName` | 36 | TypeScript only, measured 2026-12-15: 0.0002 ms per call on Ladybug (11 layers), 0.00002 on onoken; its callers are per-layer loops in edit.ts and formulaContext, so a per-call crossing always loses. Keep |  | 2 / 12 / 6 |
| `symbolObjects` | 5 | TypeScript only |  | 0 / 0 / 3 |
| `instancePlacement` | 109 | TypeScript only |  | 0 / 0 / 4 |
| `dimensionOf` | 6 | TypeScript only |  | 0 / 0 / 3 |
| `attrsOf` | 234 | rust, not routed | 957 | 0 / 6 / 0 |
| `symbolDefs` | 18 | rust, routed when the drawing has symbols, on the first build (op 1126 for printable-ASCII names, 1127 otherwise; the symbol rows kept per Doc, DocMemo.symbol_rows). Chromium editor medians: Ladybug sample 0.060 ms TypeScript against 0.035 module (0.58); bedlam-v2 1.68 against 0.30 (0.18). vwxHeldReadsRoute.check.ts: 0 differ. | 1126, 1127 | 40 / 1 / 3 |
| `symbolShapes` | 9 | TypeScript only |  | 1 / 3 / 2 |
| `symbolPlan` | 32 | TypeScript only |  | 1 / 0 / 0 |
| `viewports` | 125 | rust, routed for sheet layers on the first build of a held drawing (op 1100; design layers and warm calls in TypeScript). Compiled first call: bedlam-v2 2.73 ms against 3.43 in TypeScript; Ladybug 2.86 against 3.13 (9% faster); small 0.06 against 0.18 (2026-12-15) | 1100 | 12 / 0 / 5 |
| `dlvpShows` | 26 | rust, not routed | 960 | 0 / 1 / 0 |
| `viewportStyles` | 29 | rust, routed on the first build of a held drawing, the sheet asked for only (op 1101; 2026-12-15, every sheet at once cost 1.9 ms against 0.06 for one sheet on Ladybug sample; Chromium editor medians now Ladybug 1.89 TypeScript against 0.06 module (0.03), bedlam-v2 0.235 against 0.010 (0.04); warm calls are the TypeScript's cache, as before). The real method in fresh processes, median of 3, the object index built first; first call / recompute with the caches cleared, TypeScript against the module: Ladybug 19.0 / 9.9 ms against 6.1 / 2.4 to 2.9 compiled (6.7 / 3.1 cold); bedlam-v2 3.4 / 0.68 against 0.74 / 0.21 compiled (1.36 / 0.21 cold); small Entertainment_BeamAngles 0.25 / 0.001 against 0.028 / 0.001 compiled (0.6 cold). The small sample's cold first call is 0.35 ms over the TypeScript (op 1101 compiles on it; the editor's warm-up, warm.ts WARM_OPS, runs it). The module's gain is the TypeScript's own recompute (a walk of each sheet's records), which it no longer does; the earlier 'losing' reading came from a cold TypeScript side. Route check vwxViewportStylesRoute.check.ts (2026-12-15): 13 public samples, 60 layers, 0 differ, 0 handed over (the hand-over path has no sample yet) | 1101 | 2 / 0 / 2 |
| `worksheetContents` | 6 | TypeScript only, measured 2026-12-15: first call 0.35 ms on Ladybug (6 contents). Not ported. |  | 5 / 0 / 0 |
| `databaseIndex` | 6 | TypeScript only |  | 0 / 1 / 0 |
| `formulaContext` | 23 | TypeScript only |  | 0 / 2 / 0 |
| `recalcWorksheetsHeld` | 14 | routed |  | 0 / 1 / 0 |
| `checkWorksheetFormula` | 4 | TypeScript only |  | 1 / 0 / 0 |
| `databaseRowProblem` | 5 | TypeScript only |  | 1 / 0 / 0 |
| `formulaRecords` | 11 | TypeScript only |  | 2 / 0 / 0 |
| `hasLiveWorksheets` | 8 | TypeScript only |  | 3 / 0 / 0 |
| `worksheetLive` | 5 | TypeScript only |  | 2 / 0 / 0 |
| `worksheetRows` | 9 | TypeScript only, measured 2026-12-15: first call 0.86 ms on Ladybug (19 rows). Not ported. |  | 2 / 0 / 0 |
| `worksheetGrid` | 5 | TypeScript only |  | 1 / 0 / 0 |
| `resources` | 5 | rust, routed on the first build of a held drawing (op 1110 for a printable-ASCII name table; for the rest op 1121 lists the resources in record order, and TypeScript sorts them with localeCompare and completes the tiles, withTiles; 2026-12-15). Cold first call, fresh processes, ms TypeScript / routed / compiled: Ladybug 18.7 / 14.6 / 12.4; bedlam-v2 11.3 / 4.5 / 1.8; small 6.1 / 0.97 / 0.09. Warm calls stay as they were. vwxResourcesRoute.check.ts: 0 differ on 13 samples (8 with non-ASCII names). 2026-12-15, later: routed from 1024 records (the 526-record Ladybug 2018 drawing is 0.025 ms TypeScript against 0.05 module, so it stays in TypeScript); the answer names each preview's record (previewAt) instead of copying its bytes (2.5 MB on bedlam-v2), read here with embeddedImage; the kind lookup is a match. Chromium editor medians, warmed, per call with the caches cleared: bedlam-v2 0.78 ms TypeScript against 0.66 module (0.85); Ladybug sample 1.88 against 1.94 (1.03, a tie). Node, fresh process, still has bedlam-v2 at 0.48 ms TypeScript against 0.72 module: the Rust walk is the open part (op 1121 raw 0.48 ms, previews about 0.27 ms of it), not yet fixed. The numbers below this in the row are from before the 2026-12-15 routes. Drawings with another character (Ladybug and the onoken sample: Japanese names) are read in TypeScript at once: the module hands them back after reading every resource, and localeCompare beyond ASCII is not ported (1.6 ms lost on Ladybug before the gate). Real method, fresh processes, median of 3, first call / recompute: bedlam-v2 TypeScript 9.2 / 0.47 against 3.1 / 0.88 compiled (4.0 / 0.94 cold); small 6.4 / 0.002 against 0.06 / 0.010 compiled (0.89 cold); Ladybug 19.5 / 1.6 against 18.2 / 1.7 (the TypeScript path now). Both first calls pay the drawing's record-format table (formatDef) and, in a process with no collator yet, V8's first localeCompare (about 6 ms in Node): with the collator warmed, Ladybug's TypeScript first call is 13.9 against a 1.8 ms recompute. Left: non-ASCII resource names need ICU collation (the Ladybug and onoken names are CJK) | 1110 | 99 / 5 / 14 |
| `textureShaders` | 6 | TypeScript only |  | 1 / 0 / 0 |
| `textureUses` | 28 | rust, routed from 256 records on the first build of a held drawing (op 1124: the texture counts kept per Doc, DocMemo.texture_counts). Chromium editor, warmed, medians of 5 rounds of 20 calls with the read caches cleared: Ladybug sample 3.9 ms TypeScript against 0.20 module (0.05); bedlam-v2 0.50 against 0.025 (0.05). vwxHeldReadsRoute.check.ts: 0 differ. | 1124 | 1 / 1 / 0 |
| `layerVizStyles` | 143 | TypeScript only, measured 2026-12-15: 0.04 / 0.02 ms, with no data visualisation on the samples (not representative). Not ported. |  | 1 / 0 / 0 |
| `hasPluginFormat` | 6 | TypeScript only |  | 28 / 2 / 0 |
| `pluginName` | 38 | rust, not routed | 959 | 0 / 13 / 0 |
| `viewportIds` | 18 | routed | 1106 | 8 / 0 / 3 |
| `wall` | 10 | TypeScript only |  | 32 / 1 / 1 |
| `slab` | 31 | TypeScript only |  | 2 / 0 / 1 |
| `heliodon` | 27 | TypeScript only, measured 2026-12-15: no heliodon object on the two samples (0.008 ms), so not representative. Not ported. |  | 2 / 1 / 0 |
| `viewport` | 23 | rust, not routed | 1107 | 23 / 3 / 3 |
| `objectTextures` | 8 | TypeScript only |  | 10 / 0 / 0 |
| `texturePartChoices` | 9 | TypeScript only |  | 2 / 0 / 0 |
| `texturePartOfFace` | 5 | TypeScript only |  | 4 / 0 / 0 |
| `records` | 5 | TypeScript only |  | 147 / 6 / 3 |
| `pluginNameOf` | 5 | TypeScript only |  | 1 / 1 / 0 |
| `dataVizs` | 4 | TypeScript only, measured 2026-12-15: 0.008 / 0.007 ms. Keep. |  | 1 / 0 / 0 |
| `pluginPath` | 7 | TypeScript only |  | 3 / 2 / 0 |
| `pluginParts` | 5 | TypeScript only |  | 0 / 2 / 0 |
| `heightsOf` | 15 | TypeScript only |  | 6 / 0 / 0 |
| `profileOf` | 10 | TypeScript only |  | 2 / 0 / 0 |
| `symbolRecords` | 6 | TypeScript only, measured 2026-12-15: 0.05 ms (index 0 in the bench, so not representative). Not ported. |  | 2 / 0 / 0 |
| `recordsOf` | 12 | TypeScript only, measured 2026-12-15: 0.05 / 0.03 ms (no record with children picked, so not representative). Not ported. |  | 0 / 2 / 0 |
| `cameras` | 39 | TypeScript only, measured 2026-12-15: first call 7.2 ms on Ladybug (8.6 before the chunk walk), 2.7 bedlam-v2, 2.2 onoken; warm 0.00003 ms; no public sample has a camera. The first call pays the record-format table (formatDef, shared with resources and the plug-in test), not the walk (a bare pass over the records is 3.2 ms; the rest is formatDef). Callers are camera commands (edit.ts 2483 to 2564, floatingPanes). A Rust cameras(id) would build that table too; not ported: small and off the hot path |  | 17 / 5 / 0 |
| `stories` | 23 | rust, routed from 256 records on the first build (op 1125: stories.rs's readStory, layers by elevation, sorted in TypeScript). Chromium editor medians: Ladybug sample 4.4 ms TypeScript against 0.41 module (0.09); bedlam-v2 0.49 against 0.055 (0.11). vwxHeldReadsRoute.check.ts: 0 differ. | 1125 | 16 / 0 / 1 |
| `storyRec` | 4 | TypeScript only |  | 0 / 3 / 0 |
| `recordFormats` | 12 | rust, routed on the first build (op 1123: the plain record formats in record order; the localeCompare sort in TypeScript), 2026-12-15. Cold ms TypeScript / routed / compiled: Ladybug 14.3 / 8.4 / 8.3; bedlam-v2 9.1 / 7.0 / 6.7; small 0.27 / 0.31 / 0.10 (a tie within noise). Warm calls stay on the cached list. vwxResourcesRoute.check.ts: 0 differ. | 1123 | 51 / 0 / 0 |
| `recordFormatFields` | 8 | TypeScript only, measured 2026-12-15: first call 0.30 / 0.36 ms (warm 0.003 / 0.009). Keep. |  | 24 / 0 / 0 |
| `formatDef` | 8 | rust, routed per record format from 256 records (op 1122: the module's table, one format looked up and kept per index; TypeScript builds the whole table only without the module's copy; below 256 records the module's fixed cost per call was 0.015 ms against 0.005 on the small samples), 2026-12-15. Cold ms TypeScript / routed / compiled: Ladybug 4.9 / 0.62 / 0.09; bedlam-v2 1.9 / 0.55 / 0.05; small 0.20 / 0.55 / 0.05 (0.35 ms lost cold on the small file, closed by the warm-up that compiles 1122). vwxResourcesRoute.check.ts: 0 differ. | 1122 | 0 / 15 / 0 |
| `model3dTree` | 4 | TypeScript only |  | 0 / 0 / 1 |
| `lights3d` | 18 | rust, routed from 256 records on the first build (op 1128: dxf_held's plug-in gate, else held_lights::lights_of). Chromium editor medians: Ladybug sample 3.7 ms TypeScript against 3.0 module (0.81); bedlam-v2 0.71 against 0.26 (0.37). The public samples have no plain or device lights: the made-up drawings in vwxHeldReadsRoute.check.ts carry them, 0 differ. | 1128 | 9 / 2 / 3 |

**Held drawing: the export warm-up and save (2026-12-15, opt-held-doc-2).** In headless Chromium on the Ladybug sample (51.4 MB, 147,423 records; gap table in helddoc2/gap.txt, the scratch folder), the export dialogs' warm-up costs 28 ms for PDF (the object index 18 of it, the writer on the first call) and 78 ms for DXF (stop 1 6, the index 18, the 3D walk 51 to 54). Repeat calls take 0.5 ms and 9 ms. The TypeScript glue is under 1 ms of either: the rest is the module's first call of that code (Liftoff code running one long walk, lazy compilation of its functions; with lazy compilation off the walk is 37 ms, with TurboFan only 318). So the warm-up is unchanged in this slice. Save and the recovery copy write the file from the module's own copy of the records instead (op 707, writeHeld, behind Model.toBytes when the mirror is in step with the records): the 51 MB record stream is no longer joined in TypeScript and copied across (52 ms of encoding and 17 ms of copy in the recovery copy). Chromium, File > Save after one edit (Select All, Lock), 5 fresh pages, medians: 140 ms before, 124 ms after (the compression of 51 MB, about 100 ms in the module, is what remains). vwxWriteHeldWasm.check.ts: the held write is byte-equal to writeContainer(joinRecords(recs)) on 14 public drawings and on a blank drawing after an edit.

**Save of a held drawing and of imports (2026-12-15, opt-held-save).** write_held_op (707) no longer joins the records into one Vec: container.rs's `write_container_with` gathers each 1 MiB chunk from the held records into one reused buffer and compresses it as it fills (the same blocks, the same input bytes; op 53 uses the same writer). Same bytes: toBytes sha identical with the module on and off for omar, Ladybug, onoken and bedlam-v2; vwxContainerWasm 3,267 comparisons; op 53 against writeContainerTs at 0, 1, 4, 2^20-1, 2^20, 2^20+1, 2 MiB, 3 MiB+7 and 5 MB, all the same. Warm Node save of omar through 707 (the cap bypassed in a scratch run, see below): 181 to 203 ms before, 182 to 195 after, since compression is the cost; the process's RSS after the write is about 150 MB lower (2.33 GB against 2.46 to 2.52). Chromium, Ladybug File > Save after one edit, 5 runs each: median 106 ms before, 96 after (93 to 119 after; 96 to 129 before). Peak RSS over a whole Node process is dominated by the Revit import (3.4 to 5.7 GB across identical runs), so it is not a save measure.

Imports have no mirror at Save because nothing routed has opened one. revitImport.ts's `revitDrawing` builds the drawing and calls toBytes at once ("Saving the drawing"), and archicadImport.ts does the same. toBytes only uses a mirror that is already open (heldMirror() is called by routed reads). omar's records are 140,386,885 bytes, past MIRROR_MAX_BYTES (128 MiB), so its mirror is refused at any point: its Save is the JS join plus op 53 (300 to 370 ms, the same bytes). The other import routes (IFC, SKP, 3DM, DWG) also save through toBytes; their mirror state at Save was not traced. Opening the mirror at the first Save: under the cap, Ladybug's mirror open takes 18.6 ms and its save 93 ms against 109 to 119 without the mirror, so the first Save breaks even and later ones save about 20 ms: not enough to open it for an import (it would stay in the module's memory for the session), so no lazy open. Omar with the cap bypassed in a scratch run (not the product): one op 704 call of 141 to 164 ms, then 707 at 182 to 195 ms, so the first Save is about break-even and each later one saves 120 to 190 ms, for 140 MB more module memory for the session. Raising MIRROR_MAX_BYTES is the decision: heldModel.ts documents why it stays at 128 MB (the 1 GB limit on the module).

## Remaining TS hot spots (2026-12-15)

Measured in headless Chromium (Google Chrome for Testing 1248) through the real editor, on the public samples, after a warm-up of the same kind of file. Wall is the unprofiled timing; the split is from a CPU profile of the page and its workers (profiler overhead included). Only the drawing's own files were run; the editor's dialogs were answered by the harness, not timed.

| flow | file | wall ms | profiled ms | TS ms | wasm ms | GC ms |
|---|---|---|---|---|---|---|
| open to first redraw | Ladybug-sample_v2018.vwx, 50 MB | 560 | 464 | 267 | 109 | 63 |
| PDF export | same drawing, default options | 369 | 334 | 4 | 45 | 0 |
| DXF export | same drawing | 330 | 432 | 5 | 93 | 0 |
| save after one edit | same drawing (Select All, Lock, Save As) | 98 | 93 | 58 | 105 | 4 |
| import DWG | libredwg-2018-Dynblocks.dwg, 2.2 MB | 630 | 639 | 459 | 92 | 52 |
| import SKP | skpwright_theater-2017.skp, 10.6 MB | 597 | 640 | 330 | 62 | 24 |
| import IFC | Clinic_A_20110906.ifc, 18 MB | 2039 | 2132 | 967 | 365 | 118 |
| import 3DM | pose_estimation_visualization.3dm, 16.8 MB | 821 | 857 | 427 | 265 | 48 |

TS is package TS (web/packages/*/src) plus the editor's TS (web/src). Not counted: node_modules glue (web-ifc in IFC, 472 ms; SKP and 3DM 75 to 101 ms), DOM and canvas work (SKP's previews, 100 ms), and idle time.

Caveats: the largest public VWX is Ladybug (bedlam-floor-plan was not run). The 50 MB open takes under half a second, so most of the file is not decoded at open; the save writes 10.8 MB. The PDF and DXF walls above (369 and 330 ms) were timed before the settle fix: the harness's 200 ms pause in the dialog was inside the window, and the profile's 60 to 120 ms was the rest of the time it could see. Measured again on 2026-12-15 (opt-export-gap-2, no code change, 5 runs each on a fresh page): the same flow reads 122 to 137 ms for PDF and 155 to 196 ms for DXF with Playwright's click, which adds 35 to 90 ms of its own; with an in-page DOM click, 26 to 86 ms. The export itself is 2 to 6 ms (PDF and DXF) from OK to the blob with an in-page click (22 and 42 ms with Playwright's), and 8 to 10 ms to the download, once the module is warm. A first export on a fresh page costs 84 to 233 ms (PDF) and 117 to 253 ms (DXF) when OK comes at once, because the dialog's warm-up (vwx.wasm: the held copy and the object index of this 50 MB drawing, 70 to 112 ms, 88% of it in vwx.wasm) has not finished; with the settle it is hidden. Nothing on the path is TypeScript, a big copy, a compile, a late worker or a redraw on close. The warm-up is the lever left, and it is the held-copy and object-index work's, not the export's. The first-call and warm-up numbers are not in this table.

Top 15 TypeScript hot spots, ranked by self time summed over the flows that reach them:

| # | function | file:line | ms | flows | proposed lever |
|---|---|---|---|---|---|
| 1 | meshPlanLines | vwx/src/meshPlanLines.ts:34 | 99 | 3DM, IFC, SKP | Done: op 1118 (mesh_plan_flat.rs) routed from 16 faces, warmed (see above) |
| 2 | writeValues | vwx/src/params.ts:240 | 40 | IFC | 2026-12-17: ported (op 1119 per record; op 1120 per import via WriteBatch in attachRecords, its input collected as typed arrays with the text as one UTF-8 run); routed (WRITE_BATCH_ROUTED = true), checked: attach 13% faster than base on Clinic_A first call, 14% on Clinic_A warm and 16% on Clinic_Electrical warm, level on Clinic_Electrical first call (213.4 against 215.4 ms); whole import at most 2.8% slower than base on any cell (nine interleaved rounds, see "params write batch (op 1120)") |
| 3 | face | vwx/src/meshPlace.ts:167 | 60 | 3DM, IFC, SKP | Done with row 6: op 925 (plainMeshRecordsCall) makes a call's plain parts, routed from 32 faces, warmed (bc851d33) |
| 4 | attachRecords | vwx/src/edit.ts:6472 | 58 | IFC | port; no Rust counterpart by name; flat answer for the records |
| 5 | get type | vwx/src/records.ts:136 | 56 | six flows | flat type array built once in Rust (held model) and read by index |
| 6 | plainMeshRecords | vwx/src/meshPlace.ts:144 | 53 | 3DM, IFC, SKP | Done: op 925 routed in addMeshElements from 32 faces (Chromium worker, 200,000 faces: 121 ms first in TypeScript, 58 in the module) |
| 7 | visit | vwx/src/model.ts:1797 | 51 | DWG, IFC, open, SKP | rust model_tree.rs and model_index.rs exist; route the traversal |
| 8 | objectIndex (anon) | vwx/src/objectIndex.ts:102 | 50 | DWG, IFC, open | rust model_index.rs; route the index build |
| 9 | lengthen | vwx/src/legacy.ts:376 | 50 | open | Stays TypeScript (2026-12-15): its time is the owned copy each record needs (Rec data owns its bytes, as splitRecords and the stream's carver give them); without the BigInt size write it was noise (Ladybug 2018, 147,423 records, stream 92 to 104 ms either way). Routing readContainerStream's older branch to op 49 (container.rs, which converts them already) and cutting its answer into owned records: 105 against 109 ms first, 90 against 106 warm, and the records held twice at the peak, so not done for a file opened once |
| 10 | splicedRecs | vwx/src/model.ts:1383 | 44 | 4 flows | port; flat splice on a Vec of records (no Rust name match) |
| 11 | previewPngs | src/app/resourcePreview.ts:23 | 44 | SKP | editor TS, canvas toDataURL; batch the previews off the first draw, or render them in a worker |
| 12 | info_ | vwx/src/model.ts:1916 | 41 | five flows | port or cache per object in the held model |
| 13 | params (anon) | vwx/src/params.ts:280 | 9 | IFC | 2026-12-16: the text pool's forEach, one pass already; stays TypeScript (fitsFormat's per-field sizeOf now comes from the format's layout) |
| 14 | uuidString | vwx/src/records.ts:67 | 36 | four flows | Done in TypeScript (2026-12-15): a table of hex pairs, and Rec.guid reads its GUID in place (guidAt: no swapped copy, no toString per byte): 200,000 ids 79 to 14 ms in Node (54 against 121 used as Map keys); Ladybug 2018 open and every layer's objects 216 to 192 ms warm, 228 to 216 first, the same ids. A call into the module per id would cost more than the whole TypeScript |
| 15 | readValues | vwx/src/params.ts:124 | under 1 | IFC | 2026-12-16 profile: not in the top list. The module's read (op 162) returns the field objects, which cost what TypeScript spends making them, so it stays TypeScript |

Also high: codecs byte helpers in web/packages/codecs/src/bytes.ts (scratch, concat, encodeUtf16, u32: 16 to 30 ms each) on the import flows. 2026-12-16: the IFC profile puts them at u32 7.8, scratch 6.1, readUtf16 5.1, setU32 3.1 ms self, almost all called from params' fitsFormat and textOf. The helpers already read and write in range byte by byte (no DataView per call), so their cost is the call count; fitsFormat's sizeOf calls are gone (the layout), its u32 reads are not, and a Rust copy-in of the whole record would cost more than these calls (see the op 1119 paragraph). No change to bytes.ts. A Rust op for each row was only checked by name in vwx/rust/src. Routing was not checked, so "route" means "a Rust file exists", not "it is used".

DWG import (libredwg-2018-Dynblocks.dwg, profiled, 2026-12-15; the profile is the flow only, ms include profiler overhead). Each row is per-item JavaScript work, so it stays TypeScript, and the ms is what a Rust port could free at most:

| row | where | ms | why it stays TypeScript |
|---|---|---|---|
| object index build and drop | vwx/src/objectIndex.ts | 52 | per-item ObjectInfo index; off-limits this slice |
| visit and info_ | vwx/src/model.ts | 43 | one ObjectInfo per record; off-limits |
| splicedRecs | vwx/src/model.ts | 12 | Rec array splice; off-limits |
| guidOf | vwx/src/model.ts | 9 | a GUID string per object; uuid code off-limits |
| groupIn and placeGroups | vwx/src/edit.ts, web/src/app/dxfExtras.ts | 21 | one commit per GROUP; a batched groupEach changes naming and skips the wall-insert path |
| placeDrawing item loop, attrsOf | web/src/app/dxfImport.ts | 17 | per-entity Item and attribute objects |
| scene bounds and geometry | web/src/app/scene.ts | 18 | per-object editor boxes |
| writeGeometry, writeAttrs | vwx/src/encode.ts, attrs.ts | 11 | takes a shape or attribute object per object |
| entitiesOf | packages/dxf/src/dxfFlat.ts | 5 | builds an entity object per flat entry |

Fixed in 6e3bba83: placeLayoutSheets read the classes per viewport (32 ms profiled, now 2 ms). Not kept: a readColorTable memo (9 ms, compare cost the same).

Harness: /private/tmp/claude-501/-Users-cal-Desktop-rodeo--claude-worktrees-modular-export-rust-integration-579093/ea023616-5566-45a1-949e-d3998eb0a47d/scratchpad/flows/flows.cjs (outside the repo). It uses a Vite config outside the repo, because web/node_modules is a symlink into another worktree.

### Open path, 2026-12-15 (opt-open-path): what an open costs and what changed

Node 22, interleaved fresh processes (base = d168188f, new = this branch), medians. omar is the public Revit import saved as
.vwx (23.6 MB, 623,332 records of which 610,738 are mesh faces, 3,651 objects); bedlam-v2 (7.0 MB) and building.window.free
(185 KB) are public samples.

| file | open + first object data, first call (base → new) | warm (base → new) |
|---|---|---|
| omar, module on | 580 → 397 ms | 524 → 355 ms |
| omar, TypeScript only | 705 → 518 ms | 632 → 487 ms |
| bedlam-v2, module on | 90 → 88 ms (open 45 → 40, first data 45 → 47, within noise) | 59 → 54 ms |
| building.window.free, module on | 10 → 10 ms (below the timer's resolution) | 3 → 3 ms |

Stages on omar, warm, module on: the inflate (op 44) is 65 ms and routed; the record carve went from 143 to about 70 ms
(TypeScript: each whole record is now a view of its inflated piece, not a copy into a slab); the Model build is 120 to
140 ms (TypeScript: the identity map is filled on the first rebuild that needs it, and records share the frozen empty
children list); the object index's mesh plan is op 1118 (routed, 55 ms for 219 meshes, plus about 25 ms of TypeScript
packing); the rest of the index is about 100 ms of TypeScript.

The held copy (not on the open path): op 704 takes 70 to 130 ms for omar's 140 MB, the held Doc (op 1106) 30 to 40 ms,
and the Rust index (op 1092) was 275 ms because model_plan.rs's mesh_plan_through used a hash map per face. It now calls
mesh_plan_flat (op 1118): 84 to 94 ms, equal to the TypeScript index on omar, bedlam-v2 and building.window.free (Object.is,
all layers). At open the mirror and Doc together cost more than the TypeScript index (133 to 161 ms), so the first object
data stays in TypeScript; the mirror is only worth it where a warm-up already holds it.

Checks: the open's infos and saved bytes match the base tree and a TypeScript-only open (Object.is, keys in order; the
bytes compare equal), module on and off. vwxObjectIndexWasm, vwxIndexPatchWasm, rebuild, recChange, chunked, held,
heldGates, vwxHeldModelWasm, vwxHeldDocWasm, container, vwxContainerWasm, writeOut, rodeoFile, vwxRodeoFileWasm,
importPlace (both), commitCost, vwxWarmRoute and vwxEditWasm pass; tsc, rust.ts check and packages.ts check pass.

Still TypeScript on open, with the cost each: the carve's 623,000 subarrays and the Rec objects (about 45 ms each of
allocation and GC on omar; GC about 130 ms per open in total), the index's per-object ObjectInfo building, and op 704's copy
of the records into the module (70 to 130 ms). Next lever: a flat record table from the carve (one buffer and offsets),
built in Rust, so the Model and the index read it without a Rec per face.

### Held copy at open, 2026-12-15 (opt-open-held): measured, not routed

Node 22, omar (23.6 MB .vwx, 623,332 records, 3,651 objects), module on, fresh process per cold run. Nothing here is on the
branch's default path: the open stays as 6908efa3 has it.

| step | time (ms) | module memory (wasm buffer) |
|---|---|---|
| open (base, TypeScript carve over op 44's inflate) | 250 to 290 | 201 MB |
| first object data, TypeScript index (layers + objects) | 137 to 183 | |
| held copy by op 704, when a routed read first asks | 70 to 86 | 344 MB after it |
| routed: Doc (op 1106) + index (1092) + objects (1090) | 27 to 38, 83 to 91, 9 to 16 (120 to 140 in all) | |

The held copy made from the open itself (tried, not kept): the inflate (op 44's slices, 1 MB at a time, so the module's
transients stay small) is kept in the module as it runs (op 708 streamPart), and the records are cut from those slices
into one mirror with no copy in (op 709 streamFinish, the records as ranges of the slices, a record across two slices
its own copy). The open then took 300 to 340 ms (+45 ms over base; the 704 it replaces cost 70 to 86 later), the module
held 295 MB after the open and 600 MB after a second drawing (past HOLD_CAP_BYTES, 1 GB, the module renews and the copies
are lost), and the finish's cut took 15 to 25 ms (a search per record; not tuned). With the routed reads that is about
+20 ms on the open path against the TypeScript index, so the first object data stays in TypeScript.

What the numbers say: a held copy of omar's records costs about 45 ms at open and about 144 MB of module memory however
it is made (the fresh pages of the copy and its copy of the bytes), so the routed index (120 to 140 ms, about 20 ms under
the TypeScript index's median of about 150) cannot pay for it on the open. The copy is still worth making in idle time, which the
editor's warm-up does (heldMirrorInSteps), so the cost is off the open. Holding the records and reading them lazily
from the module (the other option) needs the Model to read records from the module, not a Uint8Array and a Rec for each
of 623,000 records: a Model rewrite, not a change to the copy.

Next lever, on both paths: mesh_plan_flat (op 1118, about 55 ms for 219 meshes, 610,000 faces, about 90 ns a face) and the
TypeScript packing of its inputs (about 25 ms). The object index calls it in TypeScript on open and it is inside op 1092,
so making it faster helps the open with or without a held copy.

### IFC import, 2026-12-15 (opt-ifc-parse): profile, what waits, what changed

Clinic_A_20110906.ifc in headless Chromium, fresh page, the flows harness (profile of the page; workers idle). Wall, five fresh runs: 1796, 1808, 1820, 1821, 1843 ms before (median 1820); after parseIfc reads each line once, 1685, 1667, 1658, 1708, 1671 ms (median 1671). The change is TypeScript: a per-parse cache of GetLine in parseIfc (read.ts), passed to curveReader as Measures.line (ifcCurves.ts). web-ifc builds a JavaScript object for each GetLine, and the passes over a file read the same lines again: 155,666 calls for 118,622 lines before, 118,640 after; GetLine was about half of parseIfc's Node time (535 to 565 ms of 1010 to 1150, then 400 to 435 of 880 to 1010). The seeded import dump is unchanged on Clinic_A (sha256 c3a9a9d1...) and Clinic_Electrical (69255aac...), both with the module handed over and without it.

The profile's top TypeScript frames under packages/ifc, packages/vwx and src are mostly not flat work: 80 ms of the top 20 is MeshPart.faces (number[][]), the rest is record and model glue, params.ts (another team) and edit.ts. Nothing flat-in, flat-out has more than about 10 ms of self time; the one candidate (meshPlanLinesTs, meshes under 16 faces) would free at most that. Its 2026-12-15 ceiling is about 10 ms on this import, so no port was made.

| TypeScript frame (page self time) | file:line | ms | status |
|---|---|---|---|
| plainMeshRecords | vwx/src/meshPlace.ts:146 | 46 | waits on flat MeshPart.faces: frees 46 ms (with face, 80) |
| face (inside plainMeshRecords) | vwx/src/meshPlace.ts:169 | 34 | waits on flat MeshPart.faces: frees 34 ms (counted with plainMeshRecords) |
| addParts | ifc/src/read.ts:1156 | 11 | waits on flat MeshPart.faces: frees about 11 ms (its faces arrays) |
| parseIfc's loop around GetLine | ifc/src/read.ts:460 | 14 | output is per-item objects; GetLine reads from web-ifc are the cost (done: cache, see above) |

web-ifc's embind bridge is the largest cost on the page (lib 483 ms: __emval_set_property 80, __emval_decref 47, invokerFn 35, toHandle 31, invokerFunction 29, toValue 28, plus string conversions), and it is web-ifc's own code. The lever left in this package is the count of lines read: 118,622 of Clinic_A's 273,138 STEP lines, most of them property sets (about 70,000). Reading those lines from the STEP text in Rust would remove the GetLine cost for them, but the property sets are objects in the drawing's model, so that is a design item, not a port.

## Flat faces: phase-1 bridge (2026-12-15)

MeshPart.faces is flat now (`xyz` and `starts`, format's flatFaces.ts). The Rust modules still return one array a face, so `flatWasmModel` (format's flatWasm.ts) flattens each wasm-returned model on the TypeScript side: Rust gives faces, TypeScript flattens. This is a phase-1 bridge, to be removed in phase 2, when each crate returns the flat form itself.
