# ESRI Shapefile (.shp, .shx, .dbf, .prj)

The shapefile is a set of files that GIS programs have shared since 1998: `.shp` holds the geometry (points, lines or polygons, with their heights and measures where the type has them), `.shx` an index of its records, `.dbf` a dBase III table with one row per shape, and `.prj` the coordinate system as well-known text. Optional `.cpg` names the text encoding of the `.dbf`, and `.dbt` or `.fpt` hold its memo fields. The format is ESRI's Shapefile Technical Description (1998), free to read; the Visual FoxPro table types come from Microsoft's Visual FoxPro table format notes. Rodeo reads a shapefile set (File > Import > Import Shapefile…, from the files picked or a zip of them) and writes one (File > Export > Export Shapefile…, which zips the set and writes no `.prj` from the drawing yet).

| | |
|---|---|
| Kind | geo |
| Extensions | `.shp`, `.shx`, `.dbf`, `.prj`, `.cpg`, `.dbt`, `.fpt` (the set is read from any of them; the `.shx` is checked against the `.shp`, and the memo files supply the M, G, P and binary memo fields). The writer writes `.shp`, `.shx`, `.dbf` and `.cpg` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#esri-shapefile-shp) has one version row |
| Byte notes | none in FORMAT.md. The spec is ESRI's Shapefile Technical Description (July 1998), free to read; dBase III is the table layout it names |
| Rodeo code | the package `@rodeo.build/shapefile` ([web/packages/shapefile](../../web/packages/shapefile)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). read: `web/packages/shapefile/src/read.ts` (`parseShp`, `readRecord`, `patchFaces`, `checkIndex`, `parseDbf`, `memoText`, `parsePrj`, `readShapefiles`); `web/src/app/shapefileImport.ts` (the import command and its zip). write: `web/packages/shapefile/src/write.ts` (`shapefileSet`, `shapeType`, `dbfTable`, `dbfNames`, `projectionFile`); `web/src/app/shapefileExport.ts` (the export command, `featureOf`, the zip); the readers are also in Rust (`web/packages/shapefile/rust`: `readShapefiles`, `parseShp`, `parseDbf` with its code pages and memos, `parsePrj` and `checkIndex` step for step, and geo.ts's helpers the GeoJSON and KML crates share, built to `shapefile.wasm`, 2026-12-09), which the editor's GIS import fetches the first time shapefiles are read; the module sends features in a flat form (`src/compact.ts` expands them) and the sets are sorted by name in TypeScript (`localeCompare`, the engine's collation); the writer too, probe-only (2026-12-09, write.rs: shapefileSet and dbfTable as ops 5 and 6; 200,000 polygons take 959 ms in the module against 650 in TypeScript once gathered, so shapefileSet stays TypeScript; column names cross NFKD-normalised, as the engine does it) |
| Checks | `web/packages/shapefile/src/shapefile.check.ts`: round trips through the writer, hand-built Z, M, MultiPatch, null, damaged and index records, Visual FoxPro fields, memo files, the language byte, `.prj` files. `SHP_SAMPLES=<folder>` also walks a folder of public sets, one row per set, with the Z range and the coordinate system; `web/packages/shapefile/src/shapefileWasm.check.ts` (2026-12-09): `shapefile.wasm` against read.ts, the same sets, tables or messages to the bit, on 6,346 comparisons (made-up .shp, .shx, .dbf, .cpg, .prj and memo files of every shape type and field kind, whole, cut and changed, and the public samples) and a 13.6 MB set of 100,000 polygons (read.ts 269 ms, shapefile.wasm 132 ms); the windows-1250 and Mac Roman tables are compared with TextDecoder on all 128 high bytes; `web/packages/shapefile/src/shapefileWriteWasm.check.ts` (2026-12-09) compares the .shp, .shx, .dbf and .cpg bytes with the TypeScript's to the bit on 400 made-up sets and the public sets read back |
| References | ESRI Shapefile Technical Description (1998, free); dBase III file layout; Visual FoxPro table layout (Microsoft, free to read); the open-source survey lists OSGeo/shapelib (C reference, reads and writes, MIT-style licence), georust/shapefile (Rust, archived 2019), OpenAEC open-bim-suite (LGPL-3.0) and OSGeo/gdal. pyshp (MIT, Python) was the second reader used in the 2026-12-07 sweep |
| Test files | public sets only, in `version-samples/shp/` (42 sets: GDAL autotest data under MIT/X, the US Census 2022 county extract and Natural Earth 110m populated places, both public domain). Rows in `version-samples/shp/SOURCES.tsv`. Rodeo's own writer output is read back by pyshp, not kept as a fixture |
| Last swept | 2026-12-07 against `fe2c6a29` |

## Versions

The `.shp` file code (9994, big-endian, at byte 0) and the version field (1000, little-endian, at byte 28) are the markers. The format has one version, so the table has one row. The row is in [docs/VERSIONS.md](../VERSIONS.md#esri-shapefile-shp).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Shapefile (ESRI, 1998) | `.shp` file code 9994 at 0 (big-endian); version 1000 at 28 (little-endian) | the one version; the Z and M shape types (11 to 31) were added alongside the 2D types in the same spec | 🟡 read (Z and M read; MultiPatch read as faces, not placed in plan); 🟡 written (2D and Z types; M written as NoData; VERSIONS.md ticks export as 🟡) |

## Ledger

Every part of the set. `.shp` record types first, then the index, the table, the projection file, and the optional files.

### Main file header (`.shp`)

Code: `web/packages/shapefile/src/read.ts` (`parseShp`, the length check and the file code); `web/packages/shapefile/src/write.ts` (`header`)

- [ ] 🟡 **File code** (9994 at 0, big-endian) — 1998 — Rodeo: reads, writes — read and checked: a file without it is refused with "this isn't a shapefile"; the writer puts it in both `.shp` and `.shx`
- [ ] 🟡 **Unused bytes 4 to 23** — 1998 — Rodeo: reads, writes — not read; the writer writes zeros
- [ ] 🟡 **File length** (at 24, in 16-bit words, big-endian) — 1998 — Rodeo: writes — written from the contents; not read (the reader goes by the records' own lengths, and stops at the header's length when it is smaller than the file)
- [ ] 🟡 **Version** (1000 at 28, little-endian) — 1998 — Rodeo: writes — written as 1000; not checked on read
- [ ] 🟡 **Shape type** (at 32, little-endian) — 1998 — Rodeo: writes — the type written for the set (below); the reader reads each record's own type instead, so a header that disagrees with its records (GDAL's `mixed_shape_type_non_conformant`) is read by the records
- [ ] 🟡 **Bounding box** (xmin, ymin, xmax, ymax at 36 to 68) — 1998 — Rodeo: writes — the 2D box, from the features; the reader ignores the box
- [ ] 🟡 **Z range** (68 to 84) and **M range** (84 to 100) in the written header — 1998 — Rodeo: writes — the Z range is the heights' minimum and maximum for a Z set (zero otherwise); the M range is written as zero, since the M values are NoData; the reader ignores both ranges

### Record headers and shapes

Code: `web/packages/shapefile/src/read.ts` (`parseShp`, `readRecord`, the `switch` on type); `web/packages/shapefile/src/write.ts` (`shapefileSet`, `shapeType`)

- [ ] 🟡 **Record header** (record number and content length in 16-bit words, both big-endian) — 1998 — Rodeo: reads, writes — the reader goes by each record's length and stops at a record too short to hold its header or one that runs past the end of the file; a record whose parts or points run past its own length is skipped and counted as damaged, keeping its feature slot so the table rows stay in step (public: GDAL `buggymultiline`, `buggymultipoly`, `buggypoint`); the writer numbers records from 1
- [ ] 🟡 **Null shape** (type 0) — 1998 — Rodeo: reads, writes — read as an empty feature; written for a null feature in the set. Checked with a null record built in the check; no public file with a null record was found in the sweep
- [x] ✅ **Point** (type 1, `X`, `Y`) — 1998 — Rodeo: reads, writes — read and written. Public: `gjpoint`, `can_caps`, `departs`, `prjwithutf8bom`, `pointnan` (a NaN point is counted as having nothing to draw), Natural Earth's 243 populated places (all read, count and bounds agree with pyshp)
- [x] ✅ **PointZ** (type 11, X, Y, Z, M) — 1998 — Rodeo: reads, writes — the Z read as the point's height; the M read as a number field when constant; written with its heights and NoData M. Public: `pointz_without_m`, `pointzm_with_all_nodata_m`, `pointzm_with_one_valid_m`, `testpointzm` (Z ranges agree with pyshp); Rodeo's written PointZ read back by pyshp
- [x] ✅ **PointM** (type 21, X, Y, M) — 1998 — Rodeo: reads — the M read as a number field when the set has one (public: `testpointm`, `pointzm_with_one_valid_m`: NoData M gives no value); not written
- [x] ✅ **MultiPoint** (type 8, box, count, points) — 1998 — Rodeo: reads, writes — read as point features; written when a feature has several points
- [x] ✅ **MultiPointZ** (type 18, with Z and M after the points) — 1998 — Rodeo: reads, writes — the Z read per vertex, the M as a field when constant; written with heights (written output read back by pyshp). Public: `multipointz_without_m` (its record ends after Z: read, no M), `multipointz_non_constant_z` is a PolygonZ set, see below
- [ ] 🟡 **MultiPointM** (type 28) — 1998 — Rodeo: reads — the M per vertex read as the feature's M when constant; not written; no public MultiPointM set was found in the sweep (checked with a record built in the check)
- [x] ✅ **PolyLine** (type 3, box, parts, points) — 1998 — Rodeo: reads, writes — read as lines of two or more points, each part its own run; written for line features. Public: `gjline`, `mixed_shape_type_non_conformant` (lines and a point record read as they come)
- [ ] 🟡 **PolyLineZ** (type 13) — 1998 — Rodeo: reads, writes — the Z read per vertex, across parts; written as PolyLineZ with heights and NoData M (validated by pyshp). No public PolyLineZ set was found in the sweep (GDAL's autotest has none), so the reading is checked with records built in the check only
- [x] ✅ **PolyLineM** (type 23) — 1998 — Rodeo: reads — the M read as the feature's M when constant; an M that changes along a shape is dropped and counted; a record with no M block reads without M. Public: `arcm_with_m` (varying M dropped), `arcm_without_m` (no M block)
- [x] ✅ **Polygon** (type 5, box, parts, points) — 1998 — Rodeo: reads, writes — read with its rings sorted into outlines and the holes inside them (`ringsToPolygons`); written for polygon features, outlines clockwise and holes anticlockwise, rings closed. Public: `cb_2022_us_county_20m_extract` (Census counties, the app draws them), `testpoly`, `gjpoly`, `slightly_overlapping_polygons`, `multipolygon_as_invalid_polygon`, `CoHI_GCS12`, `Stacks`
- [x] ✅ **PolygonZ** (type 15) — 1998 — Rodeo: reads, writes — the Z read per corner, the M as a field when constant; written as PolygonZ with its heights and holes (validated by pyshp). Public: `multipointz_non_constant_z` (its file name says multipoint, but its record type is 15: seven parts, 51 points, heights 44.9 to 56.1, agreeing with pyshp)
- [x] ✅ **PolygonM** (type 25) — 1998 — Rodeo: reads — the M read as the feature's M when constant, dropped and counted when it changes along a shape. Public: `polygonm_with_m` (varying M dropped), `polygonm_without_m` (no M block)
- [ ] 🟡 **MultiPatch** (type 31, with part types for triangle strips, fans, rings and so on) — 1998 — Rodeo: reads — read as triangles in `Shapefile.patches` (strips alternate their winding, fans turn about their first corner, outer rings take their inner rings as holes and are triangulated by earcut in their own plane; a triangle with two equal corners is left out). Placed as one mesh per feature (`app/shapefileImport.ts`, `addMeshes`, its heights in the unit of its x and y), with its record; since 2026-12-07. Checked: GDAL `multipatch.shp` reads as 28 triangles, which matches the count from its part sizes (fan 4, strip 6, outer ring with two holes 18). Dropped in the app: one mesh, its record attached. The converter does not place MultiPatch
- [ ] 🟡 **Z and M values in the record** (the Z range and array and the M range and array after the points) — 1998 — Rodeo: reads, writes — the heights read per vertex and kept on the vertex (`Pt3.z`); a constant M kept as a number field of the table; the app does not place heights yet, so a 3D point or line set comes in flat in plan
- [x] ✅ **Empty or degenerate shapes** (a record with no parts or points, a part of fewer than two points, a ring of fewer than three corners) — 1998 — Rodeo: reads — counted and not drawn, and the reading goes on (`empty`, `shortParts`, `damaged` in the reader's result, with notes on the import). Public: `emptymultiline`, `emptymultipoint`, `emptymultipoly`, `pointnan`, `extentnan`, `buggymultipoly2`

### Index file (`.shx`)

Code: `web/packages/shapefile/src/read.ts` (`checkIndex`); `web/packages/shapefile/src/write.ts` (`shapefileSet`, the `shx` buffer)

- [ ] 🟡 **Index header** (same as the `.shp` header, length of 100 + 8 bytes per record) — 1998 — Rodeo: writes, reads — written; read only for the check (its count against the `.shp`)
- [ ] 🟡 **Index records** (offset and content length, both in 16-bit words, big-endian) — 1998 — Rodeo: writes, reads — written per record; read and checked against each `.shp` record's offset and length. A disagreement is a note on the import (a damaged set), not a failure. Public: `buggypoint` (index length 18 against 20 bytes in the `.shp`), `nonconformant_shx_ticket5608` (index length 88 against 80)
- [ ] 🟡 **Reading the `.shx`** — 1998 — Rodeo: reads for checking — the import reads the `.shp` records in order, so the index is checked but not used to find records; a file whose index is damaged still imports, with the note

### Attribute table (`.dbf`)

Code: `web/packages/shapefile/src/read.ts` (`parseDbf`, `readAs`, `memoText`, the field `switch`); `web/packages/shapefile/src/write.ts` (`dbfTable`, `dbfNames`)

- [ ] 🟡 **dBase header** (version byte, last-update date, record count, header size, record size) — dBase III — Rodeo: reads, writes — the reader takes the record count, header size and version byte (kept in `DbfRead.version`); the writer writes version 3 with today's date; the reader ignores the update date
- [ ] 🟡 **Field descriptors** (32 bytes each: name in 11 bytes, type at 11, length at 16, decimals at 17; terminated by 0x0D) — dBase III — Rodeo: reads, writes — read until the terminator; written with names of 10 letters, uppercase, unique. Public: `multipatch.dbf` has no terminator (the reader stops at the header's size); pyshp refuses it
- [ ] 🟡 **Field type C (text)** — dBase III — Rodeo: reads, writes — read as text trimmed of trailing spaces and NULs, in the encoding the `.cpg` names, else the language byte's code page, else UTF-8 or Windows-1252 value by value; written as UTF-8 text up to 254 bytes
- [ ] 🟡 **Field type N (number) and F (float)** — dBase III — Rodeo: reads, writes — read as numbers; written as N with the decimals used by the values. Public: Census counties (12 fields), Natural Earth (31 fields) read with their values
- [ ] 🟡 **Field type L (logical)** — dBase III — Rodeo: reads, writes — read as true for Y or T, false for N or F, else empty; written as T or F
- [ ] 🟡 **Field type D (date)** — dBase III — Rodeo: reads — read as YYYY-MM-DD, empty for a zero date; not written.
- [ ] 🟡 **Field types M (memo), G (general), P (picture) and B (binary memo)** — dBase III, dBase IV, Visual FoxPro — Rodeo: reads — the memo's text read from the `.dbt` or `.fpt` beside the `.dbf`: a block number of ten ASCII digits (dBase) or four bytes (Visual FoxPro); a `.fpt` block's type 1 is text, a picture (type 0) reads as empty; a `.dbt` block is 512 bytes and ends at 0x1A (dBase III), and a dBase IV block (table version 0x8B) takes its size from the header and its length from its own header. Checked with memo files built in the check (a `.fpt` and a `.dbt`); no public memo file was found in the sweep, and the dBase IV layout is not checked against a real file. A memo with no file beside the `.dbf` reads as empty, and is counted in the import's note. Not written
- [ ] 🟡 **Field type B of eight bytes** (Visual FoxPro double) — Visual FoxPro — Rodeo: reads — read as a number; a B of another length is a memo as above. Checked with bytes built in the check; no public Visual FoxPro table was found
- [ ] 🟡 **Field types I and + (Visual FoxPro integer and autoincrement)** — Visual FoxPro — Rodeo: reads — four bytes, little-endian, read as integers (their field reads as N with no decimals). Checked with bytes built in the check; no public Visual FoxPro table was found
- [ ] 🟡 **Field type O (Visual FoxPro double)** — Visual FoxPro — Rodeo: reads — eight bytes, little-endian, read as a number. Checked with bytes built in the check
- [ ] 🟡 **Field type T (Visual FoxPro datetime)** — Visual FoxPro — Rodeo: reads — a Julian day number and milliseconds since midnight, both little-endian; read as text "YYYY-MM-DD HH:MM:SS" (the time as stored, no time zone), empty for zero. Checked on 2460000 plus one hour: 2023-02-24 01:00:00
- [ ] ⬜ **Field type Y (Visual FoxPro currency)** — Visual FoxPro — Rodeo: — — eight bytes, a 64-bit integer in ten-thousandths; not read, so it comes in as text of its bytes
- [ ] 🟡 **Deleted-row flag** (the first byte of each record, 0x2A for a deleted row) — dBase III — Rodeo: reads — deleted rows are kept in the table, as GIS programs keep them in step with the shapes; not written (the writer writes no deleted rows)
- [ ] 🟡 **Language driver byte** (byte 29) — dBase III, Visual FoxPro — Rodeo: reads — 0x03, 0x57 and 0x58 read as Windows-1252, 0xC8 as Windows-1250, 0x04 as Mac Roman, each used when the `.cpg` is missing; other bytes leave the text to the UTF-8 or Windows-1252 guess. The DOS code pages (437, 850, 852 and so on) have no decoder here and are not read
- [ ] 🟡 **End-of-file byte** (0x1A) — dBase III — Rodeo: writes — written at the end; the reader stops at the record count
- [ ] ⬜ **Index and tag companion files** (`.cdx`, `.mdx`, `.idx`) — dBase III, Visual FoxPro — Rodeo: — — not read

### Coordinate system (`.prj`)

Code: `web/packages/shapefile/src/read.ts` (`parsePrj`, `readShapefiles`); `web/packages/shapefile/src/write.ts` (`projectionFile`)

- [x] ✅ **Name and geographic or projected kind** (well-known text, `GEOGCS`, `GEOGCRS`, `PROJCS`, `PROJCRS`) — ESRI WKT and OGC WKT 2 — Rodeo: reads — the name (underscores as spaces) and whether it is geographic. Public: `cb_2022_us_county_20m_extract` (GCS North American 1983), `CoHI_GCS12`, `Stacks` (a Texas State Plane system), `ne_110m_populated_places_simple` (WGS 84), `prjwithutf8bom` (a byte order mark before the text is skipped)
- [x] ✅ **Units** (`UNIT` or `LENGTHUNIT` with a factor) — ESRI WKT and OGC WKT 2 — Rodeo: reads — metres per unit taken from the last unit; geographic systems are in degrees
- [ ] 🟡 **Datum, ellipsoid, authority code** — ESRI WKT and OGC WKT 2 — Rodeo: reads — the datum's and ellipsoid's names (underscores as spaces) and the EPSG code of the outermost authority, where the text gives one (WKT 2's `ID["EPSG",…]` too; a WKT 2 system's EPSG is 27700, not its base's 4277). Not read: the projection's parameters (central meridian, false easting and northing, scale factor)
- [ ] 🟡 **Writing a `.prj`** — ESRI WKT and OGC WKT 2 — Rodeo: writes (as a function only) — `projectionFile(epsg)` gives the OGC WKT for WGS 84 / UTM (32601 to 32660 north, 32701 to 32760 south) and WGS 84 / Pseudo-Mercator (3857), each with its authority code, and null for any other code. The drawing's georeference (app/georef.ts) names one of these two, or local Transverse Mercator (no EPSG, so no `.prj`). Export Shapefile writes it (since 2026-12-07) when the drawing is georeferenced in UTM or Pseudo-Mercator and the units chosen are that system's (a fourth units option, coordinates as eastings and northings through `eastNorth`); in metres, feet or millimetres from the internal origin none is written. Checked: each written `.prj` reads back by `parsePrj` with its EPSG code and name

### Companion and other files

- [ ] 🟡 **`.cpg`** (code page name, read as text) — ESRI — Rodeo: reads, writes — read to choose the `.dbf` text encoding; written as UTF-8 by the export
- [ ] 🟡 **`.dbt` and `.fpt`** (memo files) — dBase III, dBase IV, Visual FoxPro — Rodeo: reads — read for the memo fields (see the table's field types); not written
- [ ] ⬜ **`.qix` (quadtree index), `.sbn` and `.sbx` (spatial indexes)** — ESRI — Rodeo: — — not read or written; they are ignored on import and not made on export. Public: GDAL's `emptyshapefilewithsbn` and `gjpoint` carry `.sbn` and `.sbx`
- [ ] ⬜ **`.shp.xml` and `.xml` metadata** — ESRI — Rodeo: — — not read or written
- [ ] ⬜ **`.ain`, `.aih`, `.ixs`, `.mxs` and `.atx` (ArcGIS attribute indexes)** — ESRI — Rodeo: — — not read or written

## Open questions

- Found with the Rust port (2026-12-09): the writer took ranges with Math.min(...list) and Math.max(...list), which throw a RangeError past about 100,000 values (a big set's heights); they are loops now, with the same values.- Reader fixes (2026-12-09, with the Rust port; the public samples read the same before and after): a .dbf header that claims more fields than the file holds ends where the file does; a record size of 0 ends the table rather than reading the same nothing for every row; a memo file too short for the header it is read by gives no memo text.
- **Heights are read but not placed.** The reader keeps each vertex's Z, so a point or line set with heights is read, but the import places everything flat in plan (`web/src/app/shapefileImport.ts` `world()` takes only x and y). Placing them needs the app's placing code (a diff in the report).
- **MultiPatch in the converter.** The app places MultiPatch features as meshes (2026-12-07); the converter's shapefile path does not, so a MultiPatch set converts to nothing.
- **The georeferenced export is not checked in a GIS.** The `.prj` and the eastings and northings come from the drawing's georeference (`eastNorth`); the written set was not opened in QGIS or read by GDAL against the georeference's own point. The browser export dialog was not run with a georeference set (no harness step sets one).
- **`ogrinfo` cannot run on this Mac.** GDAL is installed (`/opt/homebrew/bin/ogrinfo`), but it stops at start: the Homebrew `libheif` wants `libx265.215.dylib`, which the installed `x265` 4.2 no longer provides. The 2026-12-07 sweep used pyshp (MIT) as the second reader: it agrees with the reader on 32 of the 35 public sets it could open (records and bounds), and the three that differ are deliberate drops (a short ring of `buggymultipoly2`, parts of fewer than two points in `emptymultiline` and `emptymultipoly`). Reinstalling `libheif` or `x265` would give the GDAL counts back.
- **Some public samples are not there yet.** No public file with a PolyLineZ, MultiPointM, memo (`.dbt` or `.fpt`), dBase IV table or Visual FoxPro `I`, `O`, `+`, `T` or `B` field was found. Those lines are checked with bytes built in the check only.
- **The M values are a field only when constant.** A shape whose M changes along it has no M (the reader counts it). Whether an M that changes should come in as one field per vertex is not decided.
- **Field names are cut to 10 letters.** Two columns with the same first 10 letters get numbered names, which the user may not expect.
- **dBase IV memo blocks are not checked against a real file.** The block size and length rules come from the dBase IV layout as remembered, not from a sample.

## Next

1. Find public samples for the lines still unchecked against a real file: a PolyLineZ, a MultiPointM, a `.dbt` memo file (dBase III or IV), and a Visual FoxPro table with `I`, `O`, `+`, `T` and `B` fields and an `.fpt`. Moves the M, B, G, I, O, +, T and PolyLineZ lines from 🟡 to ✅ once checked.
2. Place the heights from the reader in the import, so 3D point and line sets come in with their heights: waits on a decision (3D loci and 3D polygons, which lose a polygon's fill, or an elevation per object). The core's `add3DLoci` and `add3DPolygons` would do it. Moves the Z and M values line from 🟡 to ✅.
3. Open a georeferenced export in QGIS (or read it with GDAL) and check a corner's easting and northing against the georeference's point.
4. Read the projection's parameters (central meridian, false easting and northing, scale factor) from the `.prj`, and the Visual FoxPro currency field (`Y`). Moves the datum line and the `Y` line on.
5. Write heights from drawings into the Z record types on export (a diff in `featureOf`: each point's height from its object's elevation). The writer is ready and validated by pyshp.
6. Check the Z and MultiPatch output with GDAL once `ogrinfo` runs again (see Open questions).
