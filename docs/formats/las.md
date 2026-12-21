# LAS and LAZ (.las, .laz)

LAS is the ASPRS binary format for lidar and scanned point clouds: a public header, variable-length records (VLRs) for metadata such as the coordinate system, and the point records themselves, each a fixed record of coordinates and attributes in one of eleven point formats. LAZ is LAS with the point data compressed by LASzip, in chunks, so a reader can seek. COPC (Cloud Optimized Point Cloud, 2022) is a LAZ file with an octree index, so a viewer can load one level of detail over HTTP range requests. The LAS specification is published by ASPRS (free); LASzip is public. Rodeo reads LAS 1.0 to 1.4 points (coordinates, intensity, classification, colour) into a point cloud. LAZ is decoded with laz-perf (a WebAssembly build of LASzip, Apache-2.0 on npm) into the same LAS points, except LASzip 1.x pointwise files and any file with waveform items, which are refused with a message to convert the file. COPC files read as LAZ, every point. A file comes in as one point-cloud object a classification, every point kept up to 40 million (see Conversion). LAS 1.2 is written (File › Export LAS…, the converter's `las`): a drawing's point clouds, in point format 2 when one has colour, else 0.

| | |
|---|---|
| Kind | geo |
| Extensions | `.las`, `.laz`; COPC is `.copc.laz` (a LAZ file) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#las-point-cloud-las-laz) has the five LAS rows, 1.0 to 1.4 (still unticked for LAZ: see the proposed diff in the report) |
| Byte notes | none in FORMAT.md. The ASPRS LAS specification (public, in the ASPRSorg/LAS repository) is the byte source; the offsets below were confirmed by reading 54 public files and matching laspy 2.7.0 on each. The LASzip record layout (compressor, coder, chunk size, items) was confirmed against the decoder's output on the 16 public LAZ files that decode |
| Rodeo code | the package `@rodeo.build/las` ([web/packages/las](../../web/packages/las)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); read: `web/packages/las/src/read.ts` (`parseLas` for LAS, `readLasFile` for LAS or LAZ), `web/packages/las/src/lasVlr.ts` (classification lookup, text area, extra bytes, math WKT), `web/packages/las/src/laz.ts` (`decompressLaz`, `laszipInfo`, `isLaz`, `lazWasm`: laz-perf, loaded only when a LAZ file is opened), `web/packages/las/src/copc.ts` (`copcInfo`), cloud shape and conversion `web/packages/vwx/src/pointcloud.ts` (`PointCloud`, `cloudToMeshFile`); routed by `web/src/app/meshImport.ts` (format `las`; the `.las,.laz` extension list is already there, but the case still calls `parseLas`, see the diff in the report) and `web/src/convert/read.ts` (the converter, the same) ; the LAZ fixtures `web/packages/las/src/lazFixtures.ts`; write (2026-12-21): `web/packages/las/src/write.ts` (`exportLas`, from a Model3D's `points`, which `modelOf(…, clouds)` in `web/packages/vwx/src/scene3d.ts` fills from the point-cloud objects), TypeScript only; Rust (2026-12-09): `web/packages/las/rust` (crate rodeo-las) reads the LAS header, VLRs and EVLRs, the COPC info and every point format step for step as read.ts does, built to `las.wasm`; `index.ts` routes `parseLas` (and the LAS part of `readLasFile`, a LAZ file after laz-perf decodes it) through it once a program hands it over. The editor keeps the TypeScript: a million points read in about the same time either way; in Rust since 2026-12-18 (parity port): `isLaz` and `laszipOf` (las.wasm operations 1 and 2, `laz.rs`; `lazWasm.check.ts`), routed with no speed gate, not yet timed |
| Checks | `web/packages/las/src/las.check.ts` (in-code writer for formats 0 to 10 and versions 1.0 to 1.4, header fields, VLRs, vertical units, COPC, refusals, a 600-run fuzz; `LAS_SAMPLES=<folder>` walks public files and checks each against laspy 2.7.0). `web/packages/las/src/laz.check.ts` (laspy's LAZ fixtures for formats 3, 6 and 8 decoded byte for byte against their LAS twins; `LAZ_SAMPLES=<folder> LAZ_TWINS=<folder>` decodes each LAZ file and compares it with its LAS twin, point by point). 2026-12-09 Rust: `web/packages/las/src/lasWasm.check.ts` compares the module with read.ts to the bit on the 84 LAS and 29 LAZ public samples, made-up files of every point format and damaged ones (4,117 files). 2026-12-21 write: `web/packages/las/src/lasWrite.check.ts` (written clouds read back with `parseLas`: every position to the millimetre 530 km from the origin, colours, intensity, classes, white for a cloud with no colour next to one with, format 0 without colour, the header's counts and bounds, the refusals) |
| References | ASPRS LAS 1.0 to 1.4 specification (ASPRSorg/LAS, free). Open source from the survey: gadomski/las-rs (MIT, Rust; LAS 1.0 to 1.4), laspy/laspy (Python, BSD-style "laspy License"; the reference these checks use), connormanning/copc.js (MIT, TypeScript; reads COPC by HTTP range request), hobuinc/laz-perf (Apache-2.0 on npm, 0.0.7, the codec used here: a WebAssembly build of the LASzip reader), laz-rs/laz-rs (Rust LAZ codec, the other candidate: no npm package found), LASzip/LASzip (the reference compressor; its licence not checked here, so no code is copied from it), LAStools (a custom licence: not used), copcio/copcio.github.io (the COPC 1.0 specification, in the repository) |
| Test files | `openvwx-scratch/version-samples/las/` (outside the repo): 55 LAS files checked against laspy (the 54 of before, and PDAL's `basefile.las`), plus `pdal-extra/garbage_nVariableLength.las` (laspy never finishes on it). LAZ: 18 public files (laspy test data 4 and 2 COPC, PDAL test data 6, USGS 3DEP 3, laspy `fullwave.laz` 1 with waveform), each with its LAS twin written by laspy 2.7.0 from the same points (`openvwx-scratch/version-samples/las-laz-twins/`); 16 decode and match their twins exactly, 2 are refused (see Open questions). 11 more LAZ files written by laspy 2.7.0 for every point format 0 to 10 (`las/laz-generated/`, not public; 7 decode and match, 4 waveform formats refused). Each has a row in `openvwx-scratch/version-samples/SOURCES.tsv`. The LAS and LAZ rows with no recorded download URL are the laspy-made ones and a few older LAS rows (see Open questions) |
| Last swept | 2026-12-07 against `88f38b19` |

## Versions

The public header names the version in bytes 24 and 25 (major and minor). The header size (bytes 94 to 95) and the point formats allowed change with the version. Versions outside 1.0 to 1.4 are refused.

| Version | Marker in the file | What the reader meets | Ledger |
|---|---|---|---|
| LAS 1.0 | version 1.0 at bytes 24 and 25 | 3 files (PDAL permutations, one with a `liblas` record); formats 0 and 1 | 🟡 read: points, classification, intensity; VLR coordinate system (GeoTIFF); header fields kept |
| LAS 1.1 | version 1.1 | 3 files (PDAL permutation, laspy simple1_1); formats 0 and 1 | 🟡 read: same as 1.0 |
| LAS 1.2 | version 1.2 | 30 files, formats 0 to 3 (colour in 2 and 3); the widest set; most LAZ files (LASzip 2.0 to 3.4) | 🟡 read: points, colour, intensity, classification; extra bytes skipped; LAZ decoded. Written: formats 0 and 2 (see Writing) |
| LAS 1.3 | version 1.3 | 4 files: laspy simple1_3 and vegetation_1_3 (format 1 and 3); laspy-generated formats 4 and 5 (waveform, skipped); LAZ formats 4 and 5 refused | 🟡 read: formats 0 to 3; waveform formats skipped and counted, not decoded from LAZ |
| LAS 1.4 | version 1.4 | 15 files: formats 0 to 3 from PDAL, 6 to 10 from laspy-generated; a file with an EVLR; a WKT coordinate system; LAZ 1.4 files (LASzip 2.2 to 3.4) | 🟡 read: formats 0 to 3 and 6 to 10; 64-bit count and EVLR list read; waveform (9, 10) skipped; LAZ decoded for formats 0 to 3 and 6 to 8 |
| LAZ (compressed LAS 1.0 to 1.4) | bit 7 of byte 104 and a LASzip record (user `laszip encoded`, record 22204) | 18 public files; LASzip 1.2r0 pointwise refused; waveform LAZ refused | 🟡 decoded with laz-perf: formats 0 to 3 and 6 to 8, COPC; refused: LASzip 1.x and waveform items (formats 4, 5, 9, 10) |
| COPC 1.0 (2022) | LAZ with a `copc` info VLR at the start and an octree in EVLRs | a LAZ file with an index; 2 public files (laspy test data) | 🟡 read as LAZ, every point; index read (centre, half size, spacing, node counts) |

## Ledger

The public header is read at fixed offsets. Each line gives the status in the same terms as README.md.

### Public header block

Code: `web/packages/las/src/read.ts` (`parseLas`)

- [x] ✅ **File signature `LASF`** — all — Rodeo: reads — bytes 0 to 3; a file without it is refused. Checked by `las.check.ts`
- [x] ✅ **Version major and minor** — all — Rodeo: reads — bytes 24 and 25; 1.0 to 1.4 read, others refused. Checked on 54 files
- [x] ✅ **Header size** — all — Rodeo: reads — bytes 94 to 95; must be at least the version's minimum (227, 235 or 375) and within the file
- [x] ✅ **Offset to point data** — all — Rodeo: reads — bytes 96 to 99; the points are found from here, not from the end of the VLRs. Checked on every real file
- [x] ✅ **Number of VLRs** — all — Rodeo: reads — bytes 100 to 103; a record past the end stops the list there with a warning
- [x] ✅ **Point data format and record length** — all — Rodeo: reads — byte 104 (format, low 6 bits; bit 7 set means LAZ, decoded by `readLasFile`) and bytes 105 to 106; a record shorter than its format is refused, a longer one has the extra bytes skipped
- [x] ✅ **Legacy point count** — all — Rodeo: reads — bytes 107 to 110
- [x] ✅ **Scale and offset (X, Y, Z, f64 each)** — all — Rodeo: reads — bytes 131 to 178; a zero or non-finite scale is refused
- [x] ✅ **Max and min X, Y, Z (declared bounds)** — all — Rodeo: reads — bytes 179 to 226, in the order max X, min X, max Y, min Y, max Z, min Z. Compared with the points: a warning when one differs by more than a millimetre (`header.declaredBounds`; the warning is in the cloud's warnings). Public files that differ, each agreed with laspy's own header: `1.3/laspy-simple1_3.las` (the declared values are 1000 times the points'), `pdal-extra/4_1.las` (Z off by about 2.4 km of feet), `pdal-extra/spurious.las` (min X 993.8 mm), `pdal-extra/utm15.las` (X 7.5 mm, Y 4.6 mm)
- [x] ✅ **Start of first EVLR, number of EVLRs** — 1.4 — Rodeo: reads — bytes 235 to 246; the extended records are read from the end of the file
- [x] ✅ **Number of point records (u64)** — 1.4 — Rodeo: reads — bytes 247 to 254; used when non-zero, else the legacy count. A file cut short keeps the whole points it holds, with a warning
- [ ] 🟡 **Global encoding** — 1.2 and up — Rodeo: keeps — bytes 6 to 7. Bit 0 (standard GPS time) and bit 4 (WKT coordinate system) are read into `header` and the WKT is found by its record. Bits 1 to 3 (waveform packets internal and external, synthetic return numbers) are not read
- [x] ✅ **Project ID (GUID)** — 1.4 — Rodeo: keeps — bytes 8 to 23 as a GUID text in `header.projectId` (all zero means none); checked on a synthetic file and on a public file (`pdal-extra/utm15.las`, `1.0/PDAL-permutations`)
- [x] ✅ **Source ID, system identifier, generating software, creation day and year** — all — Rodeo: keeps — bytes 4 to 5, 26 to 57, 58 to 89, 90 to 93 into `header` (`sourceId`, `systemId`, `software`, `created`). Of 74 public files, 69 name their software (for example "TerraScan", "PDAL 1.0.0 (9e8465)") and 49 a system or source ID
- [x] ✅ **Number of points by return (legacy 5 × u32; 1.4 15 × u64)** — all — Rodeo: keeps — bytes 111 to 130 (1.0 to 1.3) and 255 to 374 (1.4) into `header.pointsByReturn`; on 56 public files that fill them, the totals match the point count on 53; the other three (`pdal-extra/1.2-with-color-clipped.las` 1065 against 1064, `pdal-extra/garbage_nVariableLength.las` 719 against 718, `pdal-extra/4_1.las` 189082 against 198975) are as the file says
- [ ] 🟠 **Start of waveform data packet record (u64)** — 1.3 and up — Rodeo: — — bytes 227 to 234 in 1.3; not read

### Variable-length records (VLRs and EVLRs)

Code: `web/packages/las/src/read.ts` (`findCrs`, `linearUnit`, `verticalUnit`, `headerFields`), `web/packages/las/src/lasVlr.ts`

- [x] ✅ **VLR header (54 bytes: user ID 16, record ID u16, length u16)** — all — Rodeo: reads — the header before each VLR's data
- [x] ✅ **EVLR header (60 bytes, with a u64 length)** — 1.4 — Rodeo: reads — same as a VLR, at the end of the file
- [ ] 🟡 **GeoKeyDirectory, GeoDoubleParams, GeoAsciiParams (user `LASF_Projection`, records 34735, 34736, 34737)** — all — Rodeo: reads — the EPSG code of the projected or geographic system is the file's crs ("EPSG:26915"); ProjLinearUnitsGeoKey (3076) sets the length unit of x, y and z (7 public files in feet among them, checked); VerticalUnitsGeoKey (4099) sets the unit of z, which is scaled to x and y's unit (`verticalUnit`; checked on a synthetic file, and on `laspy-extra/simple_with_page.copc.laz` where heights are US survey feet); the model type (1024), the datum (2050) and the citation (1026) are kept in `header.geoKeys`, the datum is not used to place the points. Not decoded: the other keys (raster type, prime meridian, ellipsoid, the projection parameters)
- [x] ✅ **OGC WKT coordinate system (user `LASF_Projection`, record 2112)** — 1.4 — Rodeo: reads — the WKT text is the cloud's crs when the file has it; its first length UNIT sets the horizontal unit and its VERT_CS (or VERTCRS) UNIT the vertical one (checked on `pdal-extra/wontcompress3.las`, `utm15.las`, and a synthetic file: horizontal metres, vertical US survey feet)
- [x] ✅ **OGC math transform WKT (user `LASF_Projection`, record 2111)** — 1.4 — Rodeo: keeps — the text in `header.mathWkt`; not decoded (a transform, not used to place points). Checked on a synthetic file
- [x] ✅ **Classification lookup (user `LASF_Spec`, record 0)** — 1.3 and up — Rodeo: keeps — 16-byte entries (code, 15-byte name) into `header.classNames`; the import still names classes from the ASPRS table (`classificationName`). Checked on a synthetic file
- [x] ✅ **Text area description (user `LASF_Spec`, record 3)** — 1.2 and up — Rodeo: keeps — `header.textArea`; checked on `pdal-extra/spec_3.las` ("Text area description")
- [ ] 🟡 **Extra bytes descriptions (user `LASF_Spec`, record 4)** — 1.4 and up — Rodeo: keeps — the 192-byte entries into `header.extraBytes`: name, data type, description, first scale and offset (checked on a synthetic entry and on `laspy-extra/extrabytes.las`, `laz/laspy/extra.laz`). Their values are still skipped (see Point records); the entries' no-data, min, max and the other two scales are not read
- [ ] 🟠 **Waveform packet descriptors (user `LASF_Spec`, records 100 to 354)** — 1.3 and up — Rodeo: — — counted in the warning
- [ ] 🟠 **Any other VLR** — all — Rodeo: — — counted by user and record ID in the warning ("N variable-length records not read")

### Point data record formats

Code: `web/packages/las/src/read.ts` (the record loop; `RGB_AT`, `NIR_AT`, `WAVEFORM`)

Every format's x, y, z, intensity and classification were checked against laspy 2.7.0 on the files listed in Test files (bounds, first point, and the sums of intensity and classification).

- [x] ✅ **X, Y, Z (i32 each, scaled and offset)** — all — Rodeo: reads — the first 12 bytes of every format; checked on all 54 files
- [x] ✅ **Intensity (u16)** — all — Rodeo: reads — bytes 12 to 13; sums match laspy. Kept as 16-bit (`intensity` on the cloud)
- [x] ✅ **Classification** — all — Rodeo: reads — formats 0 to 5: the low 5 bits of byte 15; formats 6 to 10: byte 16 in full. Sums match laspy. Names from the ASPRS table, "Class N" for the rest
- [ ] 🟡 **Return number, number of returns, scan direction, edge of flight line, flags** — all — Rodeo: — — byte 14 and 15 (formats 0 to 5) and the 4-bit fields of 6 to 10; the layout is from the specification and not kept
- [ ] 🟡 **Scan angle, user data, point source ID** — all — Rodeo: — — skipped; the layout is from the specification
- [ ] 🟡 **GPS time (f64)** — formats 1, 3 to 10 — Rodeo: — — skipped; not kept
- [x] ✅ **RGB colour (3 × u16)** — formats 2, 3, 5, 7, 8, 10 — Rodeo: reads — kept as 8 bits per channel. A file whose largest value is 255 or less is taken as 8-bit; otherwise scaled by its own largest value. The largest channel matches laspy on every colour file; the LAZ colour matches the LAS twin byte for byte
- [ ] 🟠 **Near-infrared (u16)** — formats 8, 10 — Rodeo: — — read past, counted in the warning, not kept. Checked for its place on laspy-written files (formats 8 and 10 LAS and LAZ)
- [ ] 🟠 **Waveform packet** — formats 4, 5, 9, 10 — Rodeo: — — skipped and counted. On uncompressed files the record size is checked: `laspy-extra/fullwave.laz` (a laspy test file, format 10, 10750 points) read as the LAS twin gives laspy's count, first and last point and intensity sum; laspy-written formats 4, 5, 9 and 10 read. LAZ with waveform items is refused by laz-perf (see LAZ below)
- [ ] 🟡 **Extra bytes after the standard fields** — all — Rodeo: — — skipped and counted ("N extra bytes per point skipped"); the values are not kept. The extra-bytes descriptions are read (above). LAZ files with extra bytes decode to the same records as their twins (`laz/pdal/las_with_several_extra_byte_bloc.laz`, 697721 points; `laz/laspy/append-bug.laz`)

### LAZ (LASzip compressed point data) and COPC

Code: `web/packages/las/src/laz.ts` (`decompressLaz`, `laszipInfo`, `laszipOf`, `isLaz`), its WebAssembly location passed in by the editor (`lazWasm` in `web/src/app/lazLoader.ts`), `web/packages/las/src/copc.ts` (`copcInfo`). Decoder: laz-perf 0.0.7 (npm, Apache-2.0; `web/package.json`), loaded with a dynamic import only when a LAZ file is opened.

- [x] ✅ **Compressed file is recognised** — LAZ — Rodeo: reads — a point format with bit 7 set, or a `laszip encoded` VLR (record 22204); both are found without decoding
- [ ] 🟡 **LASzip VLR contents** — LAZ — Rodeo: keeps — compressor (2 pointwise chunked, 3 layered chunked read; 1 pointwise refused), coder (0 arithmetic), version, chunk size and the items of each point, in `header.laz`. The items are listed, not interpreted (checked on the three fixtures and the public files, each decoded with its items listed). Chunk size 50000 and variable (4294967295, COPC files) both read. Not read: the options and the special EVLR counts
- [ ] 🟡 **Chunk table** — LAZ — Rodeo: — — found and used inside laz-perf, not by Rodeo's own code. Checked: fixed chunks (50000) and variable chunks (COPC files, 1065 points each) decode to the same points as their LAS twins; the laspy fixtures match byte for byte
- [ ] 🟡 **Arithmetic-coded point items (LASzip 2.x and 3.x, point formats 0 to 3 and 6 to 8)** — LAZ — Rodeo: reads — decoded by laz-perf: the point records of the 16 public LAZ files that decode and of 7 laspy-written formats match their LAS twins (positions and every attribute kept); the first and last 100 points exact on every file. The fixtures match byte for byte. Not decoded: formats 4, 5, 9, 10 (waveform), see below
- [ ] 🟡 **Layered compression of extra bytes and waveform** — LAZ — Rodeo: reads — the extra bytes (`las_with_several_extra_byte_bloc.laz`, `append-bug.laz`, format 8 with 3 extra bytes) decode; the waveform items refuse: laz-perf 0.0.7 stops with "memory access out of bounds" on `laspy-extra/fullwave.laz` (LASzip 3.4r4, format 10), and on laspy-written formats 4, 5, 9 and 10
- [ ] 🟡 **LASzip 1.x pointwise files** — LAZ — Rodeo: refuses — `pdal` `simple-laszip-compressor-version-1.2r0.laz` (LASzip 1.2r0, compressor 1) stops the decoder; refused with the decoder's name for it and the convert message. Only one public file of this kind was found
- [x] ✅ **COPC info VLR (user `copc`, record 1)** — COPC 1.0 — Rodeo: keeps — centre, half size and point spacing into `header.copc`. Checked on `laz/laspy-simple.copc.laz` and `laspy-extra/simple_with_page.copc.laz`: 65 nodes, 1065 points in the nodes (all of the file's points)
- [ ] 🟡 **COPC hierarchy EVLRs (user `copc`, record 1000)** — COPC 1.0 — Rodeo: keeps — node count, page-entry count, the deepest level and the points in the nodes (32-byte entries; a point count of -1 is a page). Not followed: the pages' own EVLR offsets, the root hierarchy offset and the GPS time range of the info record
- [ ] ⬜ **Octree nodes as LAZ chunks** — COPC 1.0 — Rodeo: — — the whole file is decoded at once; node-by-node range reads are not done

### Conversion to the mesh reader

Code: `web/packages/vwx/src/pointcloud.ts` (`cloudToMeshFile`, `classificationName`), the object `web/packages/vwx/src/cloudObject.ts`

- [x] ✅ **Points into a MeshFile, one cloud per classification** — all — Rodeo: reads — since 2026-12-21 each classification is one point cloud (`MeshCloud`: positions, colour, intensity, class) that comes in as one Rodeo Point Cloud object (plug-in object 86 with its points in a `CPDR` record, [rodeo.md](rodeo.md)): drawn in 3D as GL points in their colours, in plan as points, picked and selected as one object. Every point is kept up to `CLOUD_POINTS_MAX` (40,000,000 in a file), past it 1 in n with the warning "kept 1 in N of the M points"; before, a file came in as at most 100,000 3D loci. A cloud without classification goes under "Points"

### Writing

Code: `web/packages/las/src/write.ts` (`exportLas`); called by File › Export LAS… (`web/src/app/app.ts` `exportModel`) and the converter (`web/src/convert/write.ts`, format `las`)

- [ ] 🟡 **Public header (LAS 1.2, 227 bytes, no VLRs)** — 1.2 — Rodeo: writes — signature, version 1.2, system identifier "OTHER", software "Rodeo", the creation day and year (today, UTC), header size and point offset 227, point format and record length, the point count and every point as a first return, scale 0.001 on each axis, the offset the points' smallest x, y and z to the metre below, the bounds. Left zero: source ID, global encoding, project ID. No coordinate system VLR is written (a drawing has none to give), so a reader does not know the projection
- [ ] 🟡 **Point records, formats 0 and 2** — 1.2 — Rodeo: writes — x, y, z as whole millimetres from the offset, intensity (0 where a cloud has none), return 1 of 1, classification (1 "unclassified" where a cloud has none; the low 5 bits), and in format 2 the colour as 16 bits a channel (a byte times 257; white for a cloud with no colour when another has). Scan angle, user data and point source ID are 0. Format 2 when any cloud has colour, else 0. Checked by reading back with `parseLas` (`lasWrite.check.ts`), and in laspy 2.7.0 on a made-up 200,000-point survey 530 km out read, placed, saved, reopened and written again: every point's millimetres, intensity and class the same as the source's, each colour within one step of the source's colour scaled to 8 bits by its largest value (the reader's scaling, see Open questions). Not yet opened in CloudCompare
- [x] ✅ **A survey's coordinates** — 1.2 — Rodeo: writes — a scan far from the origin comes in moved near it (`nearOrigin`, to the whole metre); the move is kept on each point-cloud object (`CPDR` +0x98, [rodeo.md](rodeo.md)) and added back on export, so the written points are at the survey's coordinates. Checked by `lasWrite.check.ts` (20,000 points 530 km out, exact to the millimetre after a save and reopen)
- [ ] ⬜ **Other versions and formats (1.4, formats 6 to 8, GPS time, LAZ)** — 1.0 to 1.4 — Rodeo: — — not written; a cloud keeps no GPS time or returns to write

## Open questions

- A LAZ file with waveform items (formats 4, 5, 9, 10) and a LASzip 1.x pointwise file are refused: laz-perf 0.0.7 cannot decode them. laz-rs (Rust, LASzip 1.x to 3.x, waveform included) would need building to WebAssembly, and no npm package for it was found. Until then these files need converting with LAStools or PDAL.
- Public LAS files with waveform: none found. The laspy and PDAL test-data folders were searched by name (laz and laszip), and the USGS bucket listing shows only point tiles. The waveform check uses laspy's fullwave file (a LAZ with a LAS twin written by laspy) and laspy-written files.
- The declared bounds: four public files disagree with their points by more than a millimetre (see the bounds line). laspy reads the same disagreement, so the warning says what the file says; whether to let the user choose the points' bounds is open.
- Heights in another unit: laspy-simple.copc.laz and simple_with_page.copc.laz name US survey feet for their heights and metres for x and y, so the heights are scaled to metres. laspy's own numbers are unscaled; this follows the specification as written. Checked against the LAS twins only (both sides scaled).
- Truncated files: a file cut short keeps the whole points it holds, with the header count reported. laspy reads the same points. A file whose VLR count runs past its end (`pdal-extra/bad_vlr_count.las`, `pdal-extra/garbage_nVariableLength.las`) keeps the points from the header's offset and skips the rest of the records; laspy reads the first and never finishes the second (it loops over a count of about 1.07 billion).
- A truncated LAZ file: the decoder reads what it can or stops, and the error says the decoder stopped. Tested with half-length copies of the fixtures: each ends in a refusal, none hangs.
- Memory: the LAZ path holds the file in the decoder's memory, the decoded records and the LAS copy at once, on top of the cloud's arrays. Not measured on a large file in the browser yet (the largest checked was 3.2 MB, 697721 points).
- Colour scaling: a file's 16-bit colour is scaled by its own largest value when that is above 255. This follows the common practice of writers that scale to the full 16-bit range, but it is Rodeo's choice; laspy returns the raw values.
- 1.4 EVLRs are counted only for 1.4 (the 1.3 spec's treatment of EVLRs is not confirmed).
- The VLR and record numbers (2111, 2112, the COPC records 1 and 1000, the classification lookup record 0, the extra bytes record 4, the GeoTIFF keys 4099 and 2050) and the header offsets are from the specification as recalled; the reads above agree with laspy on every public file tested, not with the specification text.
- Licence: laz-perf is Apache-2.0 as its npm package says. The LASzip code it was compiled from is not checked here: no code of LASzip or LAStools is copied, only the laz-perf package is used.
- 84 of the 102 LAS and E57 files in `openvwx-scratch/version-samples/` had no recorded download URL. The LAZ rows now have URLs, except the 11 laspy-generated files (which are not public). The LAS rows are unchanged; each needs its source found, or the file replaced, before a result that depends on it is reported.

## Next

1. Decode the waveform LAZ items and the LASzip 1.x pointwise files, with a codec that does (laz-rs built to WebAssembly, licence checked first): lines `Layered compression` and `LASzip 1.x`.
2. Show the header fields (project, system, software, creation, returns, datum, classification names) as Object Info on the point-cloud object (it shows Points, Colour, Point Size and Source so far; needs `pointcloud.ts`, `cloudObject.ts` and `cloudDriver.ts`): lines `Project ID`, `Source ID`, `Number of points by return`, `GeoKeyDirectory`, `Classification lookup`.
3. Read the declared bounds into the cloud's own bounds when the points disagree (open question on the bounds).
4. Keep return number, number of returns and scan angle, and point source ID, per point, for filtering (lines `Return number`, `Scan angle`). Needed before a point cloud can be filtered by return.
5. Open a written LAS in CloudCompare (line `Point records, formats 0 and 2`), and write the coordinate system VLR when a drawing comes from a file that had one.
6. Follow the COPC hierarchy pages and read nodes by byte range (copc.js as the reference), so a large scan loads one level of detail at a time (lines under `COPC`).
7. Measure the memory of a large LAZ file in the browser (open question on memory) and, if it is large, decode the points straight into the cloud's arrays.
8. Find a public LAS 1.3 or 1.4 file with waveform (formats 4, 5, 9, 10) and check those lines against it; the search so far is in Open questions.
