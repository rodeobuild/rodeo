# Rust coverage of the packages' public functions

Which public functions of the format packages run in Rust, which have Rust that the TypeScript doesn't call, and which
run only in TypeScript, export by export, as of 2026-12-12. vwx and archicad are left out: their ports are tracked slice
by slice in their own ledgers ([docs/formats/vwx.md](../../docs/formats/vwx.md),
[docs/formats/archicad.md](../../docs/formats/archicad.md)). [RUST.md](RUST.md) has the porting rules.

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

383 exports in 67 packages: 247 routed, 68 with Rust that isn't routed, 68 TypeScript only.

**Nothing pure and TypeScript-only is left whose port would speed up the editor.** The TypeScript-only exports are of
four kinds:

- **Engine work.** These aren't pure: rhino's `export3dm` and `parse3dm` run through rhino3dm, ifc's `parseIfc` through
  web-ifc, the step, iges, brep, acis and fcstd meshing through OpenCascade, mcad through cadmpeg and OpenCascade, skp
  through openskp, dgn V8 through cadkit, rvt's model through rvt-rs, and las's LAZ through laz-perf. The packages' own
  steps around those engines are already routed where it pays: rhino 0–3, 42, 48; ifc 30, 31; step 0, 1, 55; rvt 2–4,
  45; mcad 0, 3.
- **Fallback-only readers.** These run only when no module is in use, because the routed parser does the same work:
  fbx `fbxRecords`, maya `mayaSceneOf` and `buildMayaModel`, allplan `allplanModel`, jt `readJtFile` and
  `readTriStripJt8`, and sh3d `yUpModel`.
- **Light loops that would lose to the copy in.** These do less work than the copy into the module would cost:
  worksheet `formattedRows` (one pass over the cells before op 12), collada `colladaModelOf` (the model op 4 writes
  from), and the adapters over a routed result, vox `modelOf` and ply `plyFromWasm`.
- **Tiny helpers and sniffs.** These are the header checks, lookups and constants. One of them, rvt's `isRevitBytes`,
  scans an OLE file byte by byte for "BasicFileInfo", but only in the headless converter's sniff of a file whose name
  names no format (`src/convert/read.ts`), so it never runs on the editor's open.

**Kept in TypeScript on measurement** (the Rust is checked to the bit and kept for Rust programs and the checks):

| Export | Op | Measured |
|---|---|---|
| pdf `exportPdf` | 202, 210 | the writer 4.1 ms against 0.43 on a 100,000-object page; the drawing no faster than the TypeScript after 61.5 MB of copy-in |
| svg `exportSvg`, `exportSvgParts` | 30 | 21.9 ms against 3.1 on the largest public sample; faster only on 100,000 made-up hatched objects (6.1 s against 8.3) |
| ifc `exportIfc`, `exportIfcParts` | 100 | 402 ms against 48 on the largest public Vectorworks sample (358 of them the copy-in) |
| gltf `exportGlb` | 5 | slower on a large drawing |
| step `exportStep` | 50 | 897 ms against 818 on the largest public sample |
| step `exportIges` | 51 | 1.9 s against 1.5 on 96,000 triangles |
| cityjson `parseCityJson`, `readCityJson` | 0, 1 | 1.7 s against 0.9 on a made-up 27.6 MB file (the module's JSON reader against V8's `JSON.parse`) |
| kml `kmlDocument` | 4 | 1.9 s against 1.3 on 300,000 triangles |
| rvt `readRevit` | 41 | 5.3 ms against 1.1 on a 30 MB sample (the bytes' copy) |
| dxf `parseDxf` with xrefs, `dxfSource` | 0, 60 | the module's second reading and the copy of every entity the xrefs draw |
| ply ASCII `exportPly` | 1 | no faster |
| worksheet CSV, TSV, DIF and SYLK | 2–11 | the text stays in TypeScript by design; only workbooks go to op 0 and 1 |

**Smaller loose ends found on the way:**

- dgn's `call` doc comment (rust/src/lib.rs) still says ops 0 and 1 "are not ported yet". They are, and the match calls
  `read::parse_dgn` and `read::inspect_dgn`.
- shapefile exports `dbfTableWasm` and `shapefileSetWasm`, probe wrappers for ops 6 and 5 that nothing outside the
  check calls.
- format's `triangulate`, `decodeLatin1` and `treeTop` have Rust in format's crate, but format builds no module of its own;
  each package that uses them links them into its own crate.
- citygml's `triangulate` (earcut per ring) has Rust in read.rs but no op. Its one caller outside citygml is cityjson's
  TypeScript reader, which stays TypeScript (above).
- The shapefile geometry helpers `fieldsOf`, `recordsOf`, `polygonOf` and `shapefileSets` have Rust functions in
  geo.rs with no op. They are used by the GeoJSON and KML imports.
- dwg's `dwgAcisObjects`, `dwgAttdefs` and `dwgMlineStyles` have probes 27–29 but no route. They are check-only
  readers, so the editor never calls them.

To redo it: list each package's index.ts exports, follow each one's same-package calls to a `wasm.call` / `wasm.strict`, look up
an unrouted function's name in `rust/src`, and read the comment beside an unrouted op for its measurement.

## The table

| Package | Export | Status | Ops | Pure? | Notes |
|---|---|---|---|---|---|
| 3ds | `export3ds` | routed | 2 (export3dsWasm) | no (takes VwxDocument) | Writer chunks in Rust. The TS builds the per-mesh keys, colours and triangle lists first. |
| 3ds | `parse3ds` | routed | 0 | yes | Whole reader in Rust. |
| 3ds | `parse3dsZip` | routed | 1 | yes | Zip of a 3DS with its pictures, whole read. |
| 3ds | `threeds` | routed | 0, 1 (read); 2 (write) | no (write takes VwxDocument) | FormatLib. Reader is pure; writer goes through export3ds. |
| 3dtiles | `enuMatrix` | rust, not routed | none (geo.rs enu_matrix, rlib only) | yes | 4x4 placement helper; no op. |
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
| allplan | `allplanModel` | TypeScript only | - | Yes | Drawing to MeshFile; fallback only. |
| allplan | `categoryOf` | TypeScript only | - | Yes | Per-body lookup; model.rs has a twin with no op. |
| allplan | `elementType` | TypeScript only | - | Yes | Table lookup; model.rs has element_type with no op. |
| allplan | `allplan (const)` | routed | 0 | Yes |  |
| allplan | `parseAllplan` | routed | 0 | Yes | earcut (JS). |
| allplan | `readAllplan` | routed | 2 | Yes |  |
| allplan | `readColourTable` | routed | 1 | Yes | Small. |
| amf | `amf` | routed | 0 | yes | FormatLib, read only. |
| amf | `parseAmf` | routed | 0 | yes | Whole reader. |
| bcf | `bcfRows` | TypeScript only | none | yes | Builds the issues worksheet, per topic and per comment. Small. |
| bcf | `bcfView` | TypeScript only | none | yes | One camera to one named view; constant work. |
| bcf | `bcfViews` | TypeScript only | none | yes | Per topic, camera to view naming. Small. |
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
| c4d | `c4dPolygonObjects` | rust, not routed | none (private polygon_objects in rust/src/read.rs, used inside op 0) | yes | Per-object walk over the whole tree in TS. Its work runs in Rust only inside readC4d. |
| c4d | `c4d` | routed | 0 (readC4d) | yes | FormatLib, read only. |
| c4d | `c4dHeader` | routed | 1 | yes | Header only. |
| c4d | `readC4d` | routed | 0 | yes | Whole reader. |
| citygml | `COLOUR` | TypeScript only | none | yes | Lookup table; no work. |
| citygml | `newell` | TypeScript only | none (read.rs newell has no op) | yes | Newell normal of one ring. Tiny. |
| citygml | `triangulate` | TypeScript only | none (read.rs triangulate has no op) | yes (earcut) | Earcut per polygon ring. Used per surface by @rodeo.build/cityjson, which has no Rust path. See Worth porting. |
| citygml | `citygml` | routed | op 0 | yes | FormatLib read; the bytes are decoded to text in TS first. |
| citygml | `parseCityGml` | routed | op 0 (always) | yes | Whole reader in Rust (read.rs, tree.rs). |
| cityjson | `cityjson` | rust, not routed | 0/1 via the two above | yes | FormatLib read uses parseCityJson. |
| cityjson | `parseCityJson` | rust, not routed | 0 (cityjson.wasm) | yes (earcut reached via citygml) | index.ts calls parseCityJsonTs directly; only the check uses wasm.strict. |
| cityjson | `readCityJson` | rust, not routed | 1 | yes | Same; op 1 returns mesh and stats. |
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
| codecs | `decodeEntities` | rust, not routed | 601 | yes | TS wins on sparse entities (check comment). |
| codecs | `dibBitsOffset` | rust, not routed | 1103 | yes | Header read only; the copy into the module costs more. |
| codecs | `encodeParts` | rust, not routed | 1301 | yes | Module copies every line in; 7 to 25 times slower (comment). |
| codecs | `imageMime` | rust, not routed | 800 | yes | Header sniff; copy cost dominates. |
| codecs | `joinParts` | rust, not routed | 1300 | yes | Module slower (comment). |
| codecs | `maskAlpha` | rust, not routed | 1102 (two fixed predicates only) | yes | Exported form takes a JS callback, which cannot cross; TS only for that form. Per-pixel pass. |
| codecs | `parseXml` | rust, not routed | 600 | yes | TS is O(1) for the slice; module copies the input (check comment). |
| codecs | `readCompoundFile` | rust, not routed | 501 | yes | TS returns lazy thunks; module reads eagerly (comment). |
| codecs | `unzip` | rust, not routed | 300 | yes | Lazy thunks in TS; module reads every entry (comment). |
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
| codecs | `inflate` | routed | 100 | yes | Gate: 96 bytes or more. |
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
| collada | `colladaModelOf` | TypeScript only | none | yes | Builds the model (textures, pieces) from the document; op 4 only writes the XML. |
| collada | `collada` | routed | 0 to 3 (read), 4 (write) | yes | FormatLib read and write both go to Rust. |
| collada | `decodeCollada` | routed | 0, always | yes |  |
| collada | `exportCollada` | routed | 4, always | yes | Model built in TS, XML text in Rust. |
| collada | `exportColladaParts` | routed | 4, always | yes | Falls back to TS on NO_WASM. |
| collada | `parseCollada` | routed only without a pictures callback | 1 | yes | With a callback it stays TS; the callback cannot cross. JSON's route note is incomplete. |
| collada | `parseColladaFiles` | routed | 1, always | yes | Files passed as a Map. |
| collada | `parseKmz` | routed | 2, always | yes |  |
| collada | `parseZae` | routed | 3, always | yes |  |
| dgn | `loadCadkit` | TypeScript only | none | no (loads cadkit-wasm) | Loader for the V8 path. |
| dgn | `readDgnV8` | TypeScript only | none routed | no (cadkit-wasm reads the file) | Rust has V8 header and mesh decoders (ops 40-44, 55-59, probe-only) but not cadkit's read. |
| dgn | `dgn` | routed (V7 only) | 0 (via parseDgn); V8 is not routed | no (async; V8 branch uses cadkit-wasm) | V7 files take the module. V8 files go to cadkit-wasm in TS. |
| dgn | `inspectDgn` | routed | 1 | yes | Whole V7 read in Rust. |
| dgn | `parseDgn` | routed | 0 | yes (earcut, polygon-clipping are plain JS) | Whole V7 read. Refuses V8 files. |
| directx | `directx` | routed | 0 (read) | yes |  |
| directx | `readDirectX` | routed | 0, always | yes (earcut) |  |
| dwf | `dwfDrawing` | rust, not routed | op 0 does the same conversion inside | yes | TS helper used by parseDwfTs. Op 2 (parsePathData) is also unrouted. |
| dwf | `dwf` | routed | 0 (read) | yes |  |
| dwf | `parseDwf` | routed | 0, always | yes | Both modes; withHidden applied after the module. |
| dwf | `readDwf` | routed | 1, always | yes |  |
| dwg | `isDwg` | TypeScript only | none | yes | Two-byte signature check. Tiny. |
| dwg | `Bits` | rust, not routed | 19 (probe, bits.rs) | yes | Bit-stream class used per object. Rust has the same bit reader. |
| dwg | `crcFailuresOf` | rust, not routed | 15 (probe) | yes | Whole-file CRC scan. Only strictCrc inside op 1 uses the Rust CRC. |
| dwg | `dwgAcisObjects` | rust, not routed | 27 (probe) | yes | Full object read of the file (readDwg) in TS, just to collect ACIS records. |
| dwg | `dwgAttdefs` | rust, not routed | 28 (probe) | yes | Full object read in TS, for ATTDEF records only. |
| dwg | `dwgHeaderOf` | rust, not routed | 11 (probe, header) | yes | Header variables and end bit. Small input. |
| dwg | `dwgMlineStyles` | rust, not routed | 29 (probe) | yes | Full object read in TS, for MLINESTYLE records. |
| dwg | `dwgSource` | rust, not routed | 25 (probe) | yes | Xref source of a file, a full read in TS. |
| dwg | `fileInfoOf` | rust, not routed | none (private file_info_of in rust/src/info.rs, used inside op 1) | yes | Summary, preview and app info. Small input. |
| dwg | `headerVariablesOf` | rust, not routed | 12 (probe) | yes | Header variables from a section. |
| dwg | `dwg` | routed | 1 (parseDwg) | yes | FormatLib read, through parseDwg. |
| dwg | `dwgFromDxf` | routed | 2 | yes (GUIDs from Web Crypto getRandomValues, Date.now) | DXF text to DWG bytes, always when the module is in use. |
| dwg | `exportDwg` | routed (partial) | 2 (via dwgFromDxf) | no (takes VwxDocument) | exportDxf builds the DXF text in TS, the largest step. Only the DXF-to-DWG step is routed. |
| dwg | `parseDwg` | routed (gated) | 1 | yes | Whole read. With xref files it routes only when they total at most 0.5 of the drawing's bytes (XREF_SHARE); otherwise parseDwgTs. Pre-R13 files go through old*.rs. |
| dxf | `acadVersions` | TypeScript only | none | yes | Version name table. |
| dxf | `dxfCodePage` | TypeScript only | none (code_page_label is internal) | yes | Regex over the first 64 KB of the header. |
| dxf | `dxfTextDecoder` | TypeScript only | none | yes | Returns a TextDecoder, or Johab's own stream. |
| dxf | `isBinaryDxf` | TypeScript only | none (is_binary is internal) | yes | 22-byte sentinel compare. |
| dxf | `dxfSource` | rust, not routed | op 60 (dxfSource whole) | yes | Source for xref reads. TS keeps the file for xref reads (rememberXrefFile). |
| dxf | `dxf` | routed | op 0 (read, when no xref files); op 149 (write, gated) | yes (polygon-clipping) | Read is routed only when no xrefs are passed. Write is routed only through exportDxfParts. |
| dxf | `dxfHeaderVariables` | routed | op 1, for text or bytes | yes | Pieces of text (an Iterable) stay in TS. |
| dxf | `dxfMlineStyles` | routed | op 6, for text or bytes | yes | Pieces of text (an Iterable) stay in TS. |
| dxf | `exportDxf` | routed (gated) | op 149 when the 3D mesh has at least 100 floats per object; otherwise TS | yes | gatherDxf always runs in TS; op 149 writes from its result. |
| dxf | `exportDxfParts` | routed (gated) | op 149, same gate | yes | Same as exportDxf. |
| dxf | `parseDxf` | routed (partly) | op 0 only when no xref files and the input is text or bytes | yes | With xrefs it stays in TS, since the module is measured slower there. |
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
| fbx | `fbxRecords` | TypeScript only | - | Yes | Whole-file FBX record tree; only the TS fallback (meshesOf) calls it. Public export. |
| fbx | `exportFbx` | routed | 1 | Yes | Scene gathered in TS; op 1 writes the bytes. |
| fbx | `fbx (const)` | routed | 0, 1 | Yes |  |
| fbx | `parseFbx` | routed | 0 | Yes | TS fallback when no module. |
| fcstd | `fcstd` | routed (document part only) | 0 (via documentOf) | no (async; OCCT loader passed in as load) | Document XML and views routed. Meshing through OCCT stays in TS. |
| fcstd | `readFcstd` | routed (document part only) | 0 (via documentOf) | no (async; OCCT loader) | Same split. |
| format | `treeLines` | TypeScript only | none | yes | Count walk over tree nodes; cheap. |
| format | `unfoldTree` | TypeScript only | none | yes | Per-part walk over the whole tree, multiplying matrices. |
| format | `versionRow` | TypeScript only | none | yes | Builds one row object; trivial. |
| format | `decodeLatin1` | rust, not routed (rlib only) | none (text.rs decode_latin1) | yes | format has no .wasm build, so no op; 4,096-char chunks. |
| format | `treeTop` | rust, not routed (rlib only) | none (tree.rs tree_top) | yes | Rust takes plain values; no op. |
| format | `triangulate` | rust, not routed (rlib only) | none (geometry.rs triangulate, earcut port) | yes (earcut is a plain JS library) | Per polygon: fan when convex, earcut otherwise. The Rust exists, needs an op and a build. |
| gbxml | `decodeGbXml` | routed | 0 | Yes |  |
| gbxml | `gbxml (const)` | routed | 0, 1 | Yes | earcut (JS). |
| gbxml | `parseGbXml` | routed | 1 | Yes |  |
| gdtf | `unescapeXml` | TypeScript only | - | Yes | Per text run and attribute in the TS XML parse; fallback only. |
| gdtf | `gdtfDate` | rust, not routed | 4 | Yes | Tiny. |
| gdtf | `gdtfFileName` | rust, not routed | 5 (via plainName) | Yes | Tiny. |
| gdtf | `plainName` | rust, not routed | 5 | Yes | Tiny. |
| gdtf | `gdtf (const)` | routed | 0 | Yes |  |
| gdtf | `gdtfFile` | routed (gated) | 3 | Yes | Zip date and time from the clock in TS. |
| gdtf | `gdtfXml` | routed (gated) | 2 | Yes | Plan built in TS; gated on inUse. |
| gdtf | `parseGdtf` | routed | 0 | Yes |  |
| gdtf | `parseXml` | routed | 1 | Yes |  |
| geojson | `geojson (const)` | routed | 0 | Yes |  |
| geojson | `parseGeoJson` | routed | 1 | Yes |  |
| geojson | `readGeoJson` | routed | 0 | Yes |  |
| gltf | `exportGlb` | rust, not routed | op 5 (writeGlb) | yes | TS writes the file; the module's own comment says it is slower. |
| gltf | `decodeExponential` | routed | op 2 | yes | Index wrapper. |
| gltf | `decodeMeshopt` | routed | op 1 | yes | Index wrapper. read.ts calls meshopt.ts directly. |
| gltf | `decodeOctahedral` | routed | op 3 | yes | Index wrapper. |
| gltf | `decodeQuaternion` | routed | op 4 | yes | Index wrapper. |
| gltf | `gltf` | routed (read); TS write | op 0 | yes | Write is exportGlb (not routed). |
| gltf | `parseGltf` | routed | op 0 (always) | yes | Whole reader in Rust. |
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
| ifc | `exportIfc` | rust, not routed | 100 (write_ifc) | Yes | Whole writer in TS. |
| ifc | `exportIfcParts` | rust, not routed | 100 | Yes | Same writer, in pieces. |
| ifc | `ifcGuid` | rust, not routed | 47 | Yes | TS builds the GUID from random bytes; op 47 unrouted. |
| ifc | `asIfcSpf` | routed (gated) | 30, 31 | Yes (async) | IFC-XML/JSON to SPF via ifcText.ts when ifc.wasm is in use; the sniff is in TS. |
| ifc | `ifc (const)` | routed (partial) | 30, 31 | No | Read via parseAnyIfc; write in TS. |
| ifc | `parseAnyIfc` | routed (partial) | 30, 31 | No | Async. Conversion routed, then web-ifc does the geometry. |
| jt | `censusJt` | TypeScript only | none | yes | Summary over the JtFile graph. No caller outside jt. |
| jt | `jtUnitFactorMm` | TypeScript only | none | yes | Lookup. |
| jt | `readJtFile` | TypeScript only | none (Rust walks the file inside op 0 but does not return the graph) | yes (codecs inflate, TS lzma) | Full-file element walk and inflate. Used only by parseJt's TS fallback and jt's tools. See Worth porting. |
| jt | `readTriStripJt8` | TypeScript only | none (tri-strip decoding is inside read.rs) | yes | Per-shape tri-strip decode for JT 8. |
| jt | `jt` | routed | op 0 | yes | FormatLib read. |
| jt | `parseJt` | routed | op 0 (always) | yes | Whole reader in Rust. Ops 2 and 3 (xz, lzma) exist; nothing in TS calls them. |
| kml | `kmlDocument` | rust, not routed | 4 (via kmlDocumentWasm) | Yes | Stays TS; op 4 measured slower. |
| kml | `kmlDocumentWasm` | rust, not routed | 4 | Yes | Probe; no TS caller outside the module check. |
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
| max | `readClassTable` | TypeScript only | none (read_class_table in read.rs has no op) | yes | Walks the class directory. Small. |
| max | `max` | routed | op 0 | yes | FormatLib read. |
| max | `maxRelease` | routed | op 2 | yes | Release from the summary stream. |
| max | `readMax` | routed | op 0 | yes (earcut in TS fallback) | Whole reader in Rust. |
| max | `scanMax` | routed | op 1 | yes | Scan of the streams. |
| maya | `buildMayaModel` | TypeScript only | - | Yes | Scene to MeshFile; fallback only. |
| maya | `mayaSceneOf` | TypeScript only | - | Yes | Whole .ma or .mb parse to a scene; fallback only. |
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
| obj | `objFiles` | routed | op 3 when the module is in use | yes | Names, colours and pictures resolved in TS; lines in Rust. |
| obj | `parseObj` | routed | op 0 (always) | yes (earcut, polygon-clipping in TS fallback) | Whole reader in Rust. |
| obj | `parseObjZip` | routed | op 2 | yes | Zip with its .mtl and pictures. |
| obj | `readObj` | routed | op 1 | yes | Same input; gives { file, materials }. |
| off | `off` | routed | 0 | yes | FormatLib, read only. |
| off | `readOff` | routed | 0 | yes | The files argument is ignored. |
| pdf | `exportPdf` | rust, not routed | writer 202 (write.rs write_pdf), drawing 210 (write_draw.rs) | yes (polygon-clipping, plain JS) | Drawing and writePdfTs both TS. JSON third=[] misses polygon-clipping. |
| pdf | `openPdf` | routed (module holds files up to 256 MiB; needs-CMap pages go to TS) | 161 (open), 162 (page); inner decoders 0 to 2, 3 to 14, 18 to 19, 20 to 23 | yes (async) | Summary and pages come from the module; fallback to openPdfTs. |
| pdf | `pdf` | routed (read) / rust, not routed (write) | 161, 162 | yes (async read) | FormatLib. |
| plan | `chiefPlanRefusal` | routed | 1 | Yes |  |
| plan | `chiefPlanSave` | routed | 0 | Yes |  |
| plan | `plan (const)` | none (spec only) | - | Yes | No reader or writer. |
| ply | `exportPly` | routed (binary) | op 1 for binary, when the module is in use | yes | ASCII is written in TS. Rust op 1 also writes ASCII, not routed (write.ts: not faster). |
| ply | `parsePly` | routed | op 0 (always) | yes | Whole reader in Rust. |
| ply | `ply` | routed | ops 0, 1 | yes | FormatLib. |
| ply | `plyFromWasm` | routed (adapter) | none; post-step on op 0's point run | yes | Per-point loop in TS that builds {at, tag} for every point. |
| rhino | `export3dm` | rust, not routed | 43-46 (prism, flat) not called by write.ts | No | Writes through rhino3dm (passed in). earcut and polygon-clipping are JS. |
| rhino | `parse3dm` | routed (partial) | 0, 1, 2, 3, 42, 48 | No | rhino3dm walks the file; Rust covers pages, properties, linetypes, mappings, subd, hatch. |
| rhino | `read3dm` | routed (partial) | 0, 1, 2, 3, 42, 48 | No | Generator; same path as parse3dm. |
| rhino | `read3dmAll` | routed (partial) | 0, 1, 2, 3, 42, 48 | No | Async; same path. |
| rhino | `rhino (const)` | routed (partial) | 0, 1, 2, 3, 42, 48 | No | Read is the parse path; write is export3dm. |
| rvm | `parseRvmAtt` | routed | 1, always | yes |  |
| rvm | `readRvm` | routed | 0, always | yes (earcut) |  |
| rvm | `rvm` | routed | 0 (read) | yes |  |
| rvt | `isRevitBytes` | TypeScript only | - | Yes | Format detect. Returns false at once unless the bytes start with the OLE signature; then scans from byte 512 for "BasicFileInfo" (per-byte JS loop). |
| rvt | `readDetailWith` | TypeScript only | - | No | Drives rvt-rs, second build. |
| rvt | `readerTrapped` | TypeScript only | - | Yes | Tests the error type only. |
| rvt | `readPlainWith` | TypeScript only | - | No | Drives rvt-rs. |
| rvt | `readWith` | TypeScript only | - | No | Drives rvt-rs (third-party WebAssembly). |
| rvt | `readRevit` | rust, not routed | 41 | Yes | TS reads the OLE streams; rvt.ts notes op 41 measured slower (5.3 ms vs 1.1 ms). |
| rvt | `readRevitBuilding` | routed (partial) | 2, 3, 4, 45 | No | rvt-rs reads the model. Op 45 via revitBuilding's ifcOpenings; op 4 via levelsOfPartitions; 2, 3 via grids. Op 21 is not reached on this path. |
| rvt | `revitBuilding` | routed (partial) | 45 | No | The optional ifc callback runs rvt-rs; cutVoids and earcut in TS. |
| rvt | `rvt (const)` | routed (partial) | 2, 3, 4, 45 | No | As readRevitBuilding. |
| sh3d | `yUpModel` | TypeScript only | - | Yes | Per-vertex rotation of every face of an imported 3DS/Collada/KMZ model; called only on the TS read path (read.ts:831-847). |
| sh3d | `readSh3d` | routed (gated) | 0 | Yes | Gated on sh3d.wasm. |
| sh3d | `sh3d (const)` | routed (gated) | 0 | Yes | Read as readSh3d. |
| sh3d | `sh3dCuts` | routed (gated) | 1 | Yes | Gated on sh3d.wasm. |
| shapefile | `expandSets` | TypeScript only | none (decodes routed output of op 0) | yes | Per-feature and per-vertex expansion of the flat form. Its cost is part of the routed path. |
| shapefile | `expandShpRead` | TypeScript only | none (decodes routed output of op 1) | yes | Same, for the .shp read. |
| shapefile | `projectionFile` | TypeScript only | none | yes | EPSG to .prj text lookup. Tiny. |
| shapefile | `dbfTable` | rust, not routed | 6 (probe, dbf_op) | yes | TS is used on purpose (the check times both, TS is faster on long tables). |
| shapefile | `dbfTableWasm` | rust, not routed | 6 (probe) | yes | Probe wrapper. Not called by the product. |
| shapefile | `fieldsOf` | rust, not routed | none (fields_of in rust/src/geo.rs, no op) | yes | Per-record scan of all records for GeoJSON and KML import. |
| shapefile | `polygonOf` | rust, not routed | none (polygon_of in rust/src/geo.rs, no op) | yes | Per-ring work for GeoJSON and KML import. |
| shapefile | `recordsOf` | rust, not routed | none (records_of in rust/src/geo.rs, no op) | yes | Per-feature. |
| shapefile | `shapefileFiles` | rust, not routed | 5 (via shapefileSet, TS) | yes | Builds the zip's files. The set build runs in TS. |
| shapefile | `shapefileSet` | rust, not routed | 5 (probe, set_op) | yes | TS is faster on a long set (check times both). |
| shapefile | `shapefileSets` | rust, not routed | none (shapefile_sets in rust/src/geo.rs, no op) | yes | Per-feature bounds and grouping for GeoJSON and KML import. |
| shapefile | `shapefileSetWasm` | rust, not routed | 5 (probe) | yes | Probe wrapper. Not called by the product. |
| shapefile | `Tally` | rust, not routed | none (Tally in rust/src/geo.rs, no op) | yes | Counter class, small. |
| shapefile | `checkIndex` | routed | 4 | yes | .shx against records. |
| shapefile | `parseDbf` | routed | 2 | yes | Attribute table, whole read. |
| shapefile | `parsePrj` | routed | 3 | yes | WKT to coordinate system. |
| shapefile | `parseShp` | routed | 1 | yes | Geometry per record. |
| shapefile | `readShapefiles` | routed | 0 | yes | Set read, whole .shp, .shx, .dbf, .prj read. Names sorted in TS. |
| shapefile | `shp` | routed (read) | 0 | yes (write takes a Shapefile object, plain) | FormatLib. Read routed, write is shapefileFiles in TS. |
| skp | `exportSkp` | TypeScript only | none | no (openskp) | No writer op in skp.rs. |
| skp | `parseSkp` | routed for the location only | 0 | no (openskp, a third-party WebAssembly engine) | The geometry comes from openskp; only readSkpLocation is routed. |
| skp | `readSkpLocation` | routed | 0, always | yes | Bytes in; location and shadow settings. |
| skp | `skp` | routed (location) | 0 | no (openskp) | FormatLib read is parseSkp. |
| step | `brep` | TypeScript only | none; OCC reads it | no: OCC via `load` | async. |
| step | `readBrep` | TypeScript only (text side) | none. No op; header check in TS; OCC meshes | no: OCC via `load` | async. |
| step | `schemaNote` | TypeScript only | none (the same note is made inside op 0's body.rs) | yes | Header scan of the first 64 KB. |
| step | `stepTextBytes` | TypeScript only | none (step_text_bytes inside op 0's body.rs) | yes | Gunzip or unzip of the whole file, only when it is zipped or gzipped. |
| step | `exportIges` | rust, not routed | op 51 | yes | igesWrite.ts keeps the TS: the module was slower (1.9 s against 1.5 s, 96k triangles). |
| step | `exportStep` | rust, not routed | op 50 | yes | write.ts keeps the TS: the module was slower on the largest sample (897 ms against 818). |
| step | `iges` | routed (read); write not routed | read: ops 55 (and OCC). write: op 51, not routed | read: no (OCC). write: yes |  |
| step | `readIges` | routed (text side); meshing in OCC | op 55 (one reading of the text) | no: OCC via `load` | async. readShapes calls batchTextOf only for STEP, so op 1 is not used here. |
| step | `readStep` | routed (text side); meshing in OCC | op 0 (body split); op 1 per STEP batch (batchTextOf) | no: OCC meshes via the `load` option | async. The mesh is most of the work and stays in OCC. |
| step | `step` | routed (read); write not routed | read: ops 0, 1 (and OCC). write: op 50, not routed | read: no (OCC). write: yes |  |
| stl | `stlTriangleCount` | TypeScript only | none | yes | Full pass over every triangle, normal and degenerate check. |
| stl | `exportStlAscii` | routed | 2, always | yes | Joins op 2's parts. |
| stl | `exportStlAsciiParts` | routed | 2, always | yes |  |
| stl | `exportStlBinary` | routed | 1, always | yes |  |
| stl | `parseStl` | routed except an exact-size binary, which stays TS | 0 | yes | Gate: binary whose facet count fits its length. |
| stl | `stl` | routed | 0 (read), 1 and 2 (write) | yes |  |
| svg | `exportSvg` | rust, not routed | 30 (probe-only) | Yes | Takes a plain VwxDocument; write.ts never calls wasm. Rust writer is slower per its own comment. |
| svg | `exportSvgParts` | rust, not routed | 30 | Yes | Same writer, in pieces. |
| svg | `gradientPaint` | rust, not routed | none exposed (inside 30) | Yes | Small per-paint helper. |
| svg | `parseSvg` | routed | 0 | Yes | Whole reader in Rust when the module loads, else TS. |
| svg | `parseSvgFile` | routed | 0 | Yes | Gunzip done in the module. |
| svg | `parseSvgReport` | routed | 1 | Yes | Drawing plus notes. |
| svg | `svg (const)` | routed (read); rust not routed (write) | 0, 1 | Yes | Writer as exportSvg. |
| tekla | `readTekla` | routed | 0 | yes | Whole .db1 read. |
| tekla | `readTeklaContainer` | routed | 1 | yes | Container header and tables. |
| tekla | `tekla` | routed | 0 | yes | FormatLib, read only. |
| tekla | `teklaSection` | routed | 2 | yes | Profile string to section. |
| u3d | `pdf3dStreams` | rust, not routed (rlib only) | none (read.rs pdf3d_streams) | yes | Helper; no op. |
| u3d | `parsePdf3d` | routed | 1, always | yes |  |
| u3d | `parseU3d` | routed | 0, always | yes |  |
| u3d | `u3d` | routed | 0 (read) | yes |  |
| usd | `parseUsd` | routed | op 0 (always) | yes | Whole reader in Rust. |
| usd | `parseUsda` | routed | op 1; TS when an asset callback is given | yes | Asset-backed layers stay in TS. |
| usd | `usd` | routed | ops 0, 1 (read); 2, 3 (write) | yes | FormatLib. |
| usd | `usdScene` | routed | op 2 when the module is in use | yes | usdPlan and textures are built in TS; the text comes from op 2. |
| usd | `usdzPackage` | routed | op 3 when the module is in use | yes | Zip of files in Rust. |
| vox | `modelOf` | routed (adapter) | none; post-step on op 0 or 1 | yes | Per-rectangle loop in TS that makes two triangles per rectangle. |
| vox | `readVox` | routed | op 0 (merge default); op 1 (merge false) | yes |  |
| vox | `vox` | routed | op 0 | yes | FormatLib read. |
| vrml | `parseVrml` | routed | 0, always | yes | Module traps on deep nesting; TS takes over. |
| vrml | `vrml` | routed | 0 (read) | yes |  |
| vwplugin | `readVwPlugin` | routed | op 0 (always) | yes | Whole reader in Rust. |
| vwplugin | `vwplugin` | routed | op 0 | yes | FormatLib read. |
| worksheet | `formattedRows` | TypeScript only | none | yes | Per-cell pass over the whole grid to build cells and merges for the xlsx writer. |
| worksheet | `cellOf` | rust, not routed | 7 | yes | Single cell parse. Text stays in TS by design. |
| worksheet | `csvSeparator` | rust, not routed | 3 | yes | Text stays in TS by design. |
| worksheet | `decodeText` | rust, not routed | 4 | yes | Text stays in TS by design. |
| worksheet | `delimitedText` | rust, not routed | 8 (write.rs) | yes | Writer. TS is used. |
| worksheet | `difText` | rust, not routed | 9 (write.rs) | yes | Writer. TS is used. |
| worksheet | `isPlainNumber` | rust, not routed | none (is_plain_number in rust/src/read.rs, no op) | yes | Small predicate. |
| worksheet | `parseDelimited` | rust, not routed | 2 | yes | Text stays in TS by design. |
| worksheet | `parseDif` | rust, not routed | 5 | yes | Text stays in TS by design. |
| worksheet | `parseSylk` | rust, not routed | 6 (read_sylk_value returns rows and widths, no rows-only op) | yes | Text stays in TS by design. |
| worksheet | `readSylk` | rust, not routed | 6 | yes | Text stays in TS by design. |
| worksheet | `sylkText` | rust, not routed | 10 (write.rs) | yes | Writer. TS is used. |
| worksheet | `windows1252` | rust, not routed | 11 (write.rs) | yes | Writer helper. TS is used. |
| worksheet | `readWorksheetFile` | routed (workbooks only) | 0 | yes | Only xlsx, xlsm and zip-signature bytes go to the module. CSV, TSV, DIF and SYLK stay in TS. |
| worksheet | `readXlsx` | routed | 1 | yes | Whole workbook read. |
| worksheet | `xlsxWorkbook` | routed (gated) | 12 (via xlsxWorkbookWasm) | yes | Module when handed over, else xlsxWorkbookTs. |
| worksheet | `xlsxWorkbookTs` | routed (as fallback) | none (its work is op 12 via xlsxWorkbookWasm) | yes | The reference and fallback for xlsxWorkbook. |
| worksheet | `xlsxWorkbookWasm` | routed | 12 | yes | Op 12, returns undefined when no module. |
