# LAS and LAZ (.las, .laz)

LAS is the ASPRS binary format for lidar and scanned point clouds: a public header, variable-length records (VLRs) for metadata such as the coordinate system, and the point records themselves, each a fixed record of coordinates and attributes in one of eleven point formats. LAZ is LAS with the point data compressed by LASzip, usually in chunks, so a reader can seek. COPC (Cloud Optimized Point Cloud, 2022) is a LAZ file with an octree index, so a viewer can load one level of detail over HTTP range requests. The LAS specification is published by ASPRS (free); LASzip is public. Rodeo reads uncompressed LAS 1.0 to 1.4 points (coordinates, intensity, classification, colour) into a point cloud; LAZ and COPC are refused with a message to convert the file, and nothing is written.

| | |
|---|---|
| Kind | geo |
| Extensions | `.las`, `.laz`; COPC is `.copc.laz` (a LAZ file) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#las-point-cloud-las-laz) has the five LAS rows, 1.0 to 1.4 (still unticked: see the proposed diff in the report) |
| Byte notes | none in FORMAT.md. The ASPRS LAS specification (public, in the ASPRSorg/LAS repository) is the byte source; the offsets below were confirmed by reading 54 public files and matching laspy 2.7.0 on each |
| Rodeo code | read: `web/src/import/las.ts` (`parseLas`, `linearUnit`), cloud shape and conversion `web/src/import/pointcloud.ts` (`PointCloud`, `cloudToMeshFile`); routed by `web/src/app/meshImport.ts` (format `las`: File › Import › Import LAS…, Open and drops of `.las`; the points come in as 3D loci, at most 100,000 evenly through the file, a class per classification, moved near the origin by `nearOrigin`) and `web/src/convert/read.ts` (the converter); write: none |
| Checks | `web/src/import/las.check.ts` (in-code writer for formats 0 to 10 and versions 1.0 to 1.4, refusals, a 600-run fuzz; `LAS_SAMPLES=<folder>` walks public files, subfolders included, and checks each against laspy 2.7.0) |
| References | ASPRS LAS 1.0 to 1.4 specification (ASPRSorg/LAS, free). Open source from the survey: gadomski/las-rs (MIT, Rust; LAS 1.0 to 1.4), laspy/laspy (Python; the reference this check uses; its licence was not checked here), connormanning/copc.js (MIT, TypeScript; reads COPC by HTTP range request), laz-rs/laz-rs (Rust LAZ codec, could build to WASM), hobuinc/laz-perf (C++ and JavaScript LAZ codec; licence not recorded, check), LASzip/LASzip (the reference compressor; licence not recorded, check), LAStools (a custom licence: check before reuse), copcio/copcio.github.io (the COPC 1.0 spec) |
| Test files | `openvwx-scratch/version-samples/las/` (outside the repo): 54 files checked against laspy (1.0: 3, 1.1: 3, 1.2: 29, 1.3: 4, 1.4: 15; 27 from PDAL test data, 9 laspy-generated fixtures, 6 laspy test data, 12 in the version folders), plus `pdal-extra/garbage_nVariableLength.las` (laspy never finishes on it) and 5 LAZ files refused. Each has a row in `openvwx-scratch/version-samples/SOURCES.tsv`. 84 of the 102 LAS and E57 files there have no recorded download URL (see Open questions) |
| Last swept | 2026-12-06 against `4a76beda` |

## Versions

The public header names the version in bytes 24 and 25 (major and minor). The header size (bytes 94 to 95) and the point formats allowed change with the version. Versions outside 1.0 to 1.4 are refused.

| Version | Marker in the file | What the reader meets | Ledger |
|---|---|---|---|
| LAS 1.0 | version 1.0 at bytes 24 and 25 | 3 files (PDAL permutations, one with a `liblas` record); formats 0 and 1 | 🟡 read: points, classification, intensity; VLR coordinate system (GeoTIFF) |
| LAS 1.1 | version 1.1 | 3 files (PDAL permutation, laspy simple1_1); formats 0 and 1 | 🟡 read: same as 1.0 |
| LAS 1.2 | version 1.2 | 29 files, formats 0 to 3 (colour in 2 and 3); the widest set | 🟡 read: points, colour, intensity, classification; extra bytes skipped |
| LAS 1.3 | version 1.3 | 4 files: laspy simple1_3 and vegetation_1_3 (format 1 and 3); laspy-generated formats 4 and 5 (waveform, skipped) | 🟡 read: formats 0 to 3; waveform formats skipped and counted, not checked against a public file |
| LAS 1.4 | version 1.4 | 15 files: formats 0 to 3 from PDAL, 6 to 10 from laspy-generated; a file with an EVLR; a WKT coordinate system | 🟡 read: formats 0 to 3 and 6 to 10; 64-bit count and EVLR list read; waveform (9, 10) skipped |
| COPC 1.0 (2022) | LAZ with a `copc` info VLR at the start and an octree in EVLRs | not a LAS version: a LAZ file with an index | ⬜ refused as LAZ |

## Ledger

The public header is read at fixed offsets. Each line gives the status in the same terms as README.md.

### Public header block

Code: `web/src/import/las.ts` (`parseLas`)

- [x] ✅ **File signature `LASF`** — all — Rodeo: reads — bytes 0 to 3; a file without it is refused. Checked by `las.check.ts`
- [x] ✅ **Version major and minor** — all — Rodeo: reads — bytes 24 and 25; 1.0 to 1.4 read, others refused. Checked on 54 files
- [x] ✅ **Header size** — all — Rodeo: reads — bytes 94 to 95; must be at least the version's minimum (227, 235 or 375) and within the file
- [x] ✅ **Offset to point data** — all — Rodeo: reads — bytes 96 to 99; the points are found from here, not from the end of the VLRs. Checked on every real file
- [x] ✅ **Number of VLRs** — all — Rodeo: reads — bytes 100 to 103; a record past the end stops the list there with a warning
- [x] ✅ **Point data format and record length** — all — Rodeo: reads — byte 104 (format, low 6 bits; bit 7 set means LAZ and is refused) and bytes 105 to 106; a record shorter than its format is refused, a longer one has the extra bytes skipped
- [x] ✅ **Legacy point count** — all — Rodeo: reads — bytes 107 to 110
- [x] ✅ **Scale and offset (X, Y, Z, f64 each)** — all — Rodeo: reads — bytes 131 to 178; a zero or non-finite scale is refused
- [ ] 🟡 **Max and min X, Y, Z** — all — Rodeo: — — bytes 179 to 226; the bounds the file declares. Not read; the cloud's own bounds are computed from the points, and the declared ones are not compared (open question)
- [x] ✅ **Start of first EVLR, number of EVLRs** — 1.4 — Rodeo: reads — bytes 235 to 246; the extended records are read from the end of the file
- [x] ✅ **Number of point records (u64)** — 1.4 — Rodeo: reads — bytes 247 to 254; used when non-zero, else the legacy count. A file cut short keeps the whole points it holds, with a warning
- [ ] 🟡 **Global encoding** — 1.2 and up — Rodeo: — — bytes 6 to 7. Not read as flags: the WKT coordinate system is found by its record, not by bit 4; GPS time type (bit 0) is not used
- [ ] 🟠 **Project ID (GUID)** — 1.4 — Rodeo: — — bytes 8 to 23; not read
- [ ] 🟠 **Source ID, system identifier, generating software, creation day and year** — all — Rodeo: — — bytes 4 to 5, 26 to 57, 58 to 89, 90 to 93; not read
- [ ] 🟠 **Number of points by return (legacy 5 × u32; 1.4 15 × u64)** — all — Rodeo: — — bytes 111 to 130 and 255 to 374; not read
- [ ] 🟠 **Start of waveform data packet record (u64)** — 1.3 and up — Rodeo: — — bytes 227 to 234 in 1.3; not read

### Variable-length records (VLRs and EVLRs)

Code: `web/src/import/las.ts` (`findCrs`, the records list)

- [x] ✅ **VLR header (54 bytes: user ID 16, record ID u16, length u16)** — all — Rodeo: reads — the header before each VLR's data
- [x] ✅ **EVLR header (60 bytes, with a u64 length)** — 1.4 — Rodeo: reads — same as a VLR, at the end of the file
- [ ] 🟡 **GeoKeyDirectory, GeoDoubleParams, GeoAsciiParams (user `LASF_Projection`, records 34735, 34736, 34737)** — all — Rodeo: reads — the EPSG code of the projected or geographic system is found and shown as the file's crs ("EPSG:26915"), and ProjLinearUnitsGeoKey (3076: metre, foot, US survey foot, kilometre) sets the length unit of x, y and z (`linearUnit`; checked in `las.check.ts`; 7 public files in feet, among them `autzen.las` EPSG:2994 and `4_1.las` EPSG:2903); the vertical unit key (4099) and the datum keys are not decoded. A WKT record's first length UNIT sets the unit the same way (its GEOGCS degrees are passed over). Before 2026-12-06 every file was read as metres, so the 11 public files in feet came in 3.28 times too big
- [x] ✅ **OGC WKT coordinate system (user `LASF_Projection`, record 2112)** — 1.4 — Rodeo: reads — the WKT text is the cloud's crs when the file has it (checked on `pdal-extra/wontcompress3.las`, `utm15.las`)
- [ ] 🟠 **OGC math transform WKT (user `LASF_Projection`, record 2111)** — 1.4 — Rodeo: — — counted in the "not read" warning; not decoded
- [ ] 🟠 **Classification lookup (user `LASF_Spec`, record 0)** — 1.3 and up — Rodeo: — — names of codes 0 to 255; Rodeo uses the ASPRS names for the LAS 1.4 table instead. Counted in the warning
- [ ] 🟠 **Text area description (user `LASF_Spec`, record 3)** — 1.2 and up — Rodeo: — — counted in the warning
- [ ] 🟠 **Extra bytes descriptions (user `LASF_Spec`, record 4)** — 1.4 and up — Rodeo: — — names, types and scales of the extra per-point bytes; the bytes are skipped (see Point records)
- [ ] 🟠 **Waveform packet descriptors (user `LASF_Spec`, records 100 to 354)** — 1.3 and up — Rodeo: — — counted in the warning
- [ ] 🟠 **Any other VLR** — all — Rodeo: — — counted by user and record ID in the warning ("N variable-length records not read")

### Point data record formats

Code: `web/src/import/las.ts` (the record loop; `RGB_AT`, `NIR_AT`, `WAVEFORM`)

Every format's x, y, z, intensity and classification were checked against laspy 2.7.0 on the files listed in Test files (bounds, first point, and the sums of intensity and classification).

- [x] ✅ **X, Y, Z (i32 each, scaled and offset)** — all — Rodeo: reads — the first 12 bytes of every format; checked on all 54 files
- [x] ✅ **Intensity (u16)** — all — Rodeo: reads — bytes 12 to 13; sums match laspy. Kept as 16-bit (`intensity` on the cloud)
- [x] ✅ **Classification** — all — Rodeo: reads — formats 0 to 5: the low 5 bits of byte 15; formats 6 to 10: byte 16 in full. Sums match laspy. Names from the ASPRS table, "Class N" for the rest
- [ ] 🟡 **Return number, number of returns, scan direction, edge of flight line, flags** — all — Rodeo: — — byte 14 and 15 (formats 0 to 5) and the 4-bit fields of 6 to 10; the layout is from the specification and not kept
- [ ] 🟡 **Scan angle, user data, point source ID** — all — Rodeo: — — skipped; the layout is from the specification
- [ ] 🟡 **GPS time (f64)** — formats 1, 3 to 10 — Rodeo: — — skipped; not kept
- [x] ✅ **RGB colour (3 × u16)** — formats 2, 3, 5, 7, 8, 10 — Rodeo: reads — kept as 8 bits per channel. A file whose largest value is 255 or less is taken as 8-bit; otherwise scaled by its own largest value. The largest channel matches laspy on every colour file
- [ ] 🟠 **Near-infrared (u16)** — formats 8, 10 — Rodeo: — — read past, counted in the warning, not kept
- [ ] 🟠 **Waveform packet** — formats 4, 5, 9, 10 — Rodeo: — — skipped and counted. Checked only against laspy-generated files: no public LAS file with waveform was found
- [ ] 🟡 **Extra bytes after the standard fields** — all — Rodeo: — — skipped and counted ("N extra bytes per point skipped"); the extra-bytes descriptions are not read

### LAZ (LASzip compressed point data) and COPC

Code: `web/src/import/las.ts` (refusal only)

- [x] ✅ **Compressed file refused** — LAZ — Rodeo: refuses — a point format with bit 7 set, or a `laszip encoded` VLR (record 22204). The message says to convert with las2las or PDAL. Checked on 5 public LAZ files and one synthetic file
- [ ] ⬜ **LASzip VLR contents** — LAZ — Rodeo: — — compressor (pointwise or chunked), coder (arithmetic), the item list and versions, the chunk size
- [ ] ⬜ **Chunk table** — LAZ — Rodeo: — — offsets and point counts of each compressed chunk, at the end of the point data
- [ ] ⬜ **Arithmetic-coded point items** — LAZ — Rodeo: — — each record coded against the previous record
- [ ] ⬜ **Layered compression of extra bytes and waveform** — LAZ — Rodeo: — — not read
- [ ] ⬜ **COPC info VLR (user `copc`, record 1)** — COPC 1.0 — Rodeo: — — the octree's centre, half size, spacing and root offset; record number from memory
- [ ] ⬜ **COPC hierarchy EVLRs (user `copc`, record 1000)** — COPC 1.0 — Rodeo: — — each node's level, position, offset and size; for range requests
- [ ] ⬜ **Octree nodes as LAZ chunks** — COPC 1.0 — Rodeo: — — each node is a LAZ chunk at one level of detail

### Conversion to the mesh reader

Code: `web/src/import/pointcloud.ts` (`cloudToMeshFile`, `classificationName`)

- [x] ✅ **Points into a MeshFile, one tag per classification** — all — Rodeo: reads — at most 100,000 points, by an even stride, with a warning "kept 1 in N of the M points"; a cloud without classification goes under "Points". Colour and intensity stay on the cloud: no point object draws them yet

## Open questions

- Declared bounds (bytes 179 to 226) are not compared with the points. A file whose bounds disagree with its points is read as the points say; whether to warn is open.
- Truncated files: a file cut short keeps the whole points it holds, with the header count reported. laspy reads the same points. A file whose VLR count runs past its end (`pdal-extra/bad_vlr_count.las`, `pdal-extra/garbage_nVariableLength.las`) keeps the points from the header's offset and skips the rest of the records; laspy reads the first and never finishes the second (it loops over a count of about 1.07 billion).
- Colour scaling: a file's 16-bit colour is scaled by its own largest value when that is above 255. This follows the common practice of writers that scale to the full 16-bit range, but it is Rodeo's choice; laspy returns the raw values.
- 1.4 EVLRs are counted only for 1.4 (the 1.3 spec's treatment of EVLRs is not confirmed).
- The waveform formats (4, 5, 9, 10) are checked only against laspy-generated files. No public LAS file with waveform was found.
- 84 of the 102 LAS and E57 files in `openvwx-scratch/version-samples/` have no recorded download URL: their `SOURCES.tsv` rows say so. Each needs its source found, or the file replaced, before a result that depends on it is reported.
- The VLR and record numbers (2111, 2112, the COPC records 1 and 1000, the classification lookup record 0) and the header offsets are from the specification as recalled, and the reads above agree with laspy on every public file tested, not with the specification text.
- Licence status of LASzip, laz-perf and LAStools is not settled; each must be checked before any code is copied.

## Next

1. Read the declared bounds (bytes 179 to 226) and compare them with the points, warning when they differ by more than a millimetre (lines `Max and min X, Y, Z`, the open question on bounds).
2. Keep return number, number of returns and scan angle, and point source ID, per point, for filtering (lines `Return number`, `Scan angle`). Needed before a point cloud can be filtered by return.
3. Read the rest of the GeoTIFF key directory (the vertical unit key 4099 and the datum), so a file whose heights are in another unit than x and y comes in right (line `GeoKeyDirectory`). Needed before a scan can be placed on the site model.
4. Decode LAZ through a licence-checked codec (laz-rs or laz-perf), with the chunk table (lines under `LAZ`). Blocked until the licence is settled.
5. Read COPC by range requests with copc.js as the reference (lines under `COPC`), so a large scan loads one level of detail at a time.
6. Find a public LAS file with waveform (formats 4, 5, 9, 10) and check those lines against it.
7. Record the exact URLs of the PDAL, laspy, pye57 and libE57Format files in `SOURCES.tsv` (their rows now name the repository each came from, by its file name; the cry-inc ones have URLs).
8. Colour and intensity on the points: Rodeo's 3D loci have no colour, so a coloured scan comes in plain. A point object with colour (or a mesh of small quads per point) would show it.
