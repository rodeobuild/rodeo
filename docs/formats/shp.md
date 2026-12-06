# ESRI Shapefile (.shp, .shx, .dbf, .prj)

The shapefile is a set of files that GIS programs have shared since 1998: `.shp` holds the geometry (points, lines or polygons), `.shx` an index of its records, `.dbf` a dBase III table with one row per shape, and `.prj` the coordinate system as well-known text. Optional `.cpg` names the text encoding of the `.dbf`. The format is ESRI's Shapefile Technical Description (1998), free to read. Rodeo reads a shapefile set (File > Import > Import Shapefile…, from the files picked or a zip of them) and writes one (File > Export > Export Shapefile…, which zips the set and writes no `.prj`).

| | |
|---|---|
| Kind | geo |
| Extensions | `.shp`, `.shx`, `.dbf`, `.prj`, `.cpg` (the set is read from any of them; the `.shx` is written but not read) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#esri-shapefile-shp) has one version row |
| Byte notes | none in FORMAT.md. The spec is ESRI's Shapefile Technical Description (July 1998), free to read; dBase III is the table layout it names |
| Rodeo code | read: `web/src/import/shapefile.ts` (`parseShp`, `parseDbf`, `parsePrj`, `readShapefiles`, `ringsToPolygons`, `decoderFor`); `web/src/app/shapefileImport.ts` (the import command and its zip). write: `web/src/export/shapefile.ts` (`shapefileSet`, `shapeType`, `dbfTable`, `dbfNames`, the header); `web/src/app/shapefileExport.ts` (the export command, `featureOf`, the zip) |
| Checks | none of its own: no `shapefile.check.ts` exists. Round trips are not in `web/src/convert/check.ts` |
| References | ESRI Shapefile Technical Description (1998, free); dBase III file layout; the open-source survey lists OSGeo/shapelib (C reference, reads and writes, MIT-style licence), georust/shapefile (Rust, archived 2019), OpenAEC open-bim-suite (LGPL-3.0) and OSGeo/gdal |
| Test files | none in the repo. Rodeo's own exports are not kept as fixtures; no shapefile from GIS software is in the repo |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

The `.shp` file code (9994, big-endian, at byte 0) and the version field (1000, little-endian, at byte 28) are the markers. The format has one version, so the table has one row. The row is in [docs/VERSIONS.md](../VERSIONS.md#esri-shapefile-shp).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Shapefile (ESRI, 1998) | `.shp` file code 9994 at 0 (big-endian); version 1000 at 28 (little-endian) | the one version; the Z and M shape types (11 to 31) were added alongside the 2D types in the same spec | 🟡 read (VERSIONS.md ticks import; Z and M values are dropped, and MultiPatch is counted, not read); 🟡 written (2D types only; VERSIONS.md ticks export as 🟡) |

## Ledger

Every part of the set. `.shp` record types first, then the index, the table, the projection file, and the optional files.

### Main file header (`.shp`)

Code: `web/src/import/shapefile.ts` (`parseShp`, the length check and the file code); `web/src/export/shapefile.ts` (`header`)

- [ ] 🟡 **File code** (9994 at 0, big-endian) — 1998 — Rodeo: reads, writes — read and checked: a file without it is refused with "this isn't a shapefile"; the writer puts it in both `.shp` and `.shx`
- [ ] 🟡 **Unused bytes 4 to 23** — 1998 — Rodeo: reads, writes — not read; the writer writes zeros
- [ ] 🟡 **File length** (at 24, in 16-bit words, big-endian) — 1998 — Rodeo: writes — written from the contents; not read (the reader goes by the bytes it has)
- [ ] 🟡 **Version** (1000 at 28, little-endian) — 1998 — Rodeo: writes — written as 1000; not checked on read
- [ ] 🟡 **Shape type** (at 32, little-endian) — 1998 — Rodeo: writes — the type written for the set (below); the reader reads each record's own type instead
- [ ] 🟡 **Bounding box** (xmin, ymin, xmax, ymax at 36 to 68, and Z and M ranges 68 to 100) — 1998 — Rodeo: writes — the 2D box, from the features; the Z and M ranges are written as zeros; the reader ignores the box
- [ ] ⬜ **Z and M ranges in the written header** (values that are not zero) — 1998 — Rodeo: — — written as zeros; the file carries no Z or M values

### Record headers and shapes

Code: `web/src/import/shapefile.ts` (`parseShp`, the `switch` on type); `web/src/export/shapefile.ts` (`shapefileSet`, `shapeType`)

- [ ] 🟡 **Record header** (record number and content length in 16-bit words, both big-endian) — 1998 — Rodeo: reads, writes — the reader goes by each record's length and stops at a record too short to hold its header or one that runs past the end of the file; the writer numbers records from 1
- [ ] 🟡 **Null shape** (type 0) — 1998 — Rodeo: reads, writes — read as an empty feature; written for a null feature in the set
- [ ] 🟡 **Point** (type 1, `X`, `Y`) — 1998 — Rodeo: reads, writes — read; written when every feature in the set is a single point
- [ ] 🟡 **PointZ** (type 11) and **PointM** (type 21) — 1998 — Rodeo: reads — read as 2D points, Z and M ignored; not written
- [ ] 🟡 **MultiPoint** (type 8, box, count, points) — 1998 — Rodeo: reads, writes — read as point features; written when a feature has several points
- [ ] 🟡 **MultiPointZ** (type 18) and **MultiPointM** (type 28) — 1998 — Rodeo: reads — read as 2D multipoints, Z and M ignored; not written
- [ ] 🟡 **PolyLine** (type 3, box, parts, points) — 1998 — Rodeo: reads, writes — read as lines of two or more points, each part its own run; written for line features
- [ ] 🟡 **PolyLineZ** (type 13) and **PolyLineM** (type 23) — 1998 — Rodeo: reads — read as 2D lines; Z and M ignored; not written
- [ ] 🟡 **Polygon** (type 5, box, parts, points) — 1998 — Rodeo: reads, writes — read with its rings sorted into outlines and the holes inside them (`ringsToPolygons`); written for polygon features, outlines clockwise and holes anticlockwise, rings closed
- [ ] 🟡 **PolygonZ** (type 15) and **PolygonM** (type 25) — 1998 — Rodeo: reads — read as 2D polygons; Z and M ignored; not written
- [ ] ⬜ **MultiPatch** (type 31, with part types for triangle strips, fans, rings and so on) — 1998 — Rodeo: — — counted as skipped and read as a null feature; the part types are not read
- [ ] ⬜ **Z and M values in the record** (the Z range and array and the M range and array after the points) — 1998 — Rodeo: — — not read; the record's length is used to skip them
- [ ] ⬜ **Empty or degenerate shapes** (a record with no parts or points) — 1998 — Rodeo: — — a line or polygon with fewer than two points is dropped from the feature, not written as empty

### Index file (`.shx`)

Code: `web/src/export/shapefile.ts` (`shapefileSet`, the `shx` buffer)

- [ ] 🟡 **Index header** (same as the `.shp` header, length of 100 + 8 bytes per record) — 1998 — Rodeo: writes — written; not read
- [ ] 🟡 **Index records** (offset and content length, both in 16-bit words, big-endian) — 1998 — Rodeo: writes — written per record; not read
- [ ] ⬜ **Reading the `.shx`** — 1998 — Rodeo: — — not read: the import goes through the `.shp` records in order, so a damaged index is not noticed

### Attribute table (`.dbf`)

Code: `web/src/import/shapefile.ts` (`parseDbf`, `decoderFor`, the field `switch`); `web/src/export/shapefile.ts` (`dbfTable`, `dbfNames`)

- [ ] 🟡 **dBase header** (version byte, last-update date, record count, header size, record size) — dBase III — Rodeo: reads, writes — the reader takes the record count and header size; the writer writes version 3 with today's date; the reader ignores the update date
- [ ] 🟡 **Field descriptors** (32 bytes each: name in 11 bytes, type at 11, length at 16, decimals at 17; terminated by 0x0D) — dBase III — Rodeo: reads, writes — read until the terminator; written with names of 10 letters, uppercase, unique
- [ ] 🟡 **Field type C (text)** — dBase III — Rodeo: reads, writes — read as text trimmed of trailing spaces and NULs, in the encoding the `.cpg` names or else UTF-8 or Windows-1252 value by value; written as UTF-8 text up to 254 bytes
- [ ] 🟡 **Field type N (number) and F (float)** — dBase III — Rodeo: reads, writes — read as numbers; written as N with the decimals used by the values
- [ ] 🟡 **Field type L (logical)** — dBase III — Rodeo: reads, writes — read as true for Y or T, false for N or F, else empty; written as T or F
- [ ] 🟡 **Field type D (date)** — dBase III — Rodeo: reads — read as YYYY-MM-DD, empty for a zero date; not written
- [ ] 🟡 **Field types M (memo), B (binary) and G (general)** — dBase III, Visual FoxPro (B and G) — Rodeo: reads — read as empty, since the memo file (`.dbt`) is not read; not written
- [ ] 🟡 **Deleted-row flag** (the first byte of each record, 0x2A for a deleted row) — dBase III — Rodeo: reads — deleted rows are kept in the table, as GIS programs keep them in step with the shapes; not written (the writer writes no deleted rows)
- [ ] ⬜ **Field types I, O, + (Visual FoxPro integer, double, autoincrement) and T (datetime)** — Visual FoxPro — Rodeo: — — not read; they come in as text of their bytes
- [ ] 🟡 **End-of-file byte** (0x1A) — dBase III — Rodeo: writes — written at the end; the reader stops at the record count
- [ ] ⬜ **Index and memo companion files** (`.dbt`, `.cdx`, `.mdx`) — dBase III — Rodeo: — — not read

### Coordinate system (`.prj`)

Code: `web/src/import/shapefile.ts` (`parsePrj`, `readShapefiles`)

- [ ] 🟡 **Name and geographic or projected kind** (well-known text, `GEOGCS`, `GEOGCRS`, `PROJCS`, `PROJCRS`) — ESRI WKT — Rodeo: reads — the name (underscores as spaces) and whether it is geographic; the units come from the last unit in the text
- [ ] 🟡 **Units** (`UNIT` or `LENGTHUNIT` with a factor) — ESRI WKT — Rodeo: reads — metres per unit taken from the last unit; geographic systems are in degrees
- [ ] ⬜ **Datum, ellipsoid, projection parameters and the authority code** — ESRI WKT — Rodeo: — — not read; the name is the only identity kept
- [ ] ⬜ **Writing a `.prj`** — ESRI WKT — Rodeo: — — not written: Rodeo keeps no coordinate system, so the export writes none

### Companion and other files

- [ ] 🟡 **`.cpg`** (code page name, read as text) — ESRI — Rodeo: reads, writes — read to choose the `.dbf` text encoding; written as UTF-8 by the export
- [ ] ⬜ **`.qix` (quadtree index), `.sbn` and `.sbx` (spatial indexes)** — ESRI — Rodeo: — — not read or written; they are ignored on import and not made on export
- [ ] ⬜ **`.shp.xml` and `.xml` metadata** — ESRI — Rodeo: — — not read or written
- [ ] ⬜ **`.ain`, `.aih`, `.ixs`, `.mxs` and `.atx` (ArcGIS attribute indexes)** — ESRI — Rodeo: — — not read or written

## Open questions

- **Z and M are dropped.** The reader reads the 2D part of Z and M shapes and drops the rest without a count. A file of 3D points comes in flat. How common this is in real files is not measured.
- **MultiPatch is counted, not read.** The import reports the count of skipped features. Those features are placed as nothing, so a 3D model in a shapefile does not arrive.
- **`.shx` is not used on import.** The records are read in order from the `.shp`, so the index is not checked against them. A file whose index disagrees with its records is not noticed.
- **The writer writes no `.prj`.** Output from Rodeo opens in a GIS program without a coordinate system, so the user must set it there. The export dialog says so.
- **No check file exists.** Nothing in the repo tests the reader or writer on a fixture or a round trip, so the ✅ status of the reader's parts rests on reading the code.
- **Field names are cut to 10 letters.** Two columns with the same first 10 letters get numbered names, which the user may not expect.

## Next

1. Add a `shapefile.check.ts` that round-trips a set from `shapefileSet` through `parseShp` and `parseDbf`, and reads a fixture from a public GIS source. Lets the reader's ✅ lines be checked and ticked.
2. Read the Z and M values of Z and M shapes and keep them as the drawing's height, so 3D point and line shapefiles come in with their heights. Moves the Z and M lines from 🟡 to ✅ once checked.
3. Read the `.shx` index and check the record offsets against it, so a damaged set is reported. Moves the reading line from ⬜ to 🟡.
4. Read MultiPatch (type 31) as triangle strips and fans, so 3D surfaces come in as faces. Moves the MultiPatch line from ⬜ to 🟡.
5. Write a `.prj` from the drawing's coordinate system when one is set (the georeference on the drawing), instead of none. Moves the writing a `.prj` line from ⬜ to 🟡.
6. Read the `.dbt` memo file for M fields, so memos come in as text. Moves the M line from 🟡 to ✅ once checked.
7. Read the Visual FoxPro integer, double and datetime field types (I, O, T) as numbers and dates. Moves the field types line from ⬜ to 🟡.
8. Write Z and M ranges and values for drawings with heights, so 3D shapefiles can be exported. Moves the Z and M header and record lines from ⬜ to 🟡.
