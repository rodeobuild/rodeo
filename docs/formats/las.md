# LAS and LAZ (.las, .laz)

LAS is the ASPRS binary format for lidar and scanned point clouds: a public header, variable-length records (VLRs) for metadata such as the coordinate system, and the point records themselves, each a fixed record of coordinates and attributes in one of eleven point formats. LAZ is LAS with the point data compressed by LASzip, usually in chunks, so a reader can seek. COPC (Cloud Optimized Point Cloud, 2022) is a LAZ file with an octree index, so a viewer can load one level of detail over HTTP range requests. The LAS specification is published by ASPRS (free); LASzip is public. Rodeo has no LAS, LAZ or COPC reader or writer.

| | |
|---|---|
| Kind | geo |
| Extensions | `.las`, `.laz`; COPC is `.copc.laz` (a LAZ file) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#las-point-cloud-las-laz) has the five LAS rows, 1.0 to 1.4 |
| Byte notes | none yet. The ASPRS LAS specification (public, in the ASPRSorg/LAS repository) is the byte source; the LASzip layout is public; COPC 1.0 is at copc.io |
| Rodeo code | none yet |
| Checks | none yet |
| References | ASPRS LAS 1.0 to 1.4 specification (ASPRSorg/LAS, free). Open source from the survey: gadomski/las-rs (MIT, Rust; LAS 1.0 to 1.4, the header and point-format model), laspy/laspy (Python; licence not recorded in the survey, check), connormanning/copc.js (MIT, TypeScript; reads COPC by HTTP range request, the most useful for a browser), laz-rs/laz-rs (Rust LAZ codec, could build to WASM), hobuinc/laz-perf (C++ and JavaScript LAZ codec; licence not recorded, check), LASzip/LASzip (the reference compressor; licence not recorded, check), LAStools (a custom licence: check before reuse), OpenAEC-Foundation/open-bim-suite (LGPL-3.0; the las crate's model in a viewer), copcio/copcio.github.io (the COPC 1.0 spec) |
| Test files | none checked yet. The survey found no open LAS 1.4 extra-bytes or waveform test file; hobuinc/copc-validator (TypeScript) can check COPC files |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

The public header names the version in bytes 24 and 25 (major and minor). Point formats and header size change with the version.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| LAS 1.0 (2003) | `LASF`, version 1.0 at bytes 24 and 25 | the first: a 227-byte public header, point formats 0 and 1 | ⬜ not read. VERSIONS.md row exists, unticked |
| LAS 1.1 (2005) | version 1.1 | minor changes to the specification; the header size stays 227 bytes (from memory; check the spec's change list) | ⬜ not read |
| LAS 1.2 (2008) | version 1.2 | point formats 2 and 3 added (RGB colour); the header stays 227 bytes | ⬜ not read |
| LAS 1.3 (2010) | version 1.3 | the header grows to 235 bytes (the start of the waveform data packet record); point formats 4 and 5 added (waveform) | ⬜ not read |
| LAS 1.4 (2011) | version 1.4 | the header grows to 375 bytes; extended VLRs (EVLRs) at the end of the file; 64-bit point counts; point formats 6 to 10 with a 4-bit return count and 8-bit classification; WKT is the coordinate system record | ⬜ not read |
| COPC 1.0 (2022) | LAZ with a `copc` info VLR at the start and an octree in EVLRs | not a LAS version: a LAZ file with an index | ⬜ not read (see the COPC lines) |

## Ledger

The offsets below are from the ASPRS specification as recalled. Each is to be confirmed in the specification's table before a reader depends on it.

### Public header block

Code: none yet

- [ ] ⬜ **File signature `LASF`** — all — Rodeo: — — bytes 0 to 3, the ASCII `LASF`
- [ ] ⬜ **File source ID (u16)** — all — Rodeo: — — bytes 4 to 5; a flight line or project number, 0 when unused
- [ ] ⬜ **Global encoding (u16)** — all — Rodeo: — — bytes 6 to 7; bit 0 GPS time type (1.2 and up), bit 1 waveform data internal, bit 2 waveform external, bit 3 synthetic return numbers, bit 4 WKT coordinate system (1.4)
- [ ] ⬜ **Project ID (GUID: u32, u16, u16, 8 bytes)** — 1.4 — Rodeo: — — bytes 8 to 23; zero in 1.0 to 1.3
- [ ] ⬜ **Version major and minor (u8 each)** — all — Rodeo: — — bytes 24 and 25; the version marker
- [ ] ⬜ **System identifier (32 bytes)** — all — Rodeo: — — bytes 26 to 57; the scanner or process that made the file
- [ ] ⬜ **Generating software (32 bytes)** — all — Rodeo: — — bytes 58 to 89
- [ ] ⬜ **File creation day and year (u16 each)** — all — Rodeo: — — bytes 90 to 93
- [ ] ⬜ **Header size (u16)** — all — Rodeo: — — bytes 94 to 95: 227 (1.0 to 1.2), 235 (1.3), 375 (1.4)
- [ ] ⬜ **Offset to point data (u32)** — all — Rodeo: — — bytes 96 to 99; where the point records start
- [ ] ⬜ **Number of VLRs (u32)** — all — Rodeo: — — bytes 100 to 103
- [ ] ⬜ **Point data record format (u8) and record length (u16)** — all — Rodeo: — — bytes 104 and 105 to 106; the format sets the record's fields (the point formats below)
- [ ] ⬜ **Number of point records (u32, legacy)** — all — Rodeo: — — bytes 107 to 110; in 1.4 zero when the count is over 2^32 (then the u64 count below holds it)
- [ ] ⬜ **Number of points by return (5 × u32, legacy)** — all — Rodeo: — — bytes 111 to 130; 1.4 has the u64 version below
- [ ] ⬜ **Scale factors X, Y, Z (f64 each)** — all — Rodeo: — — bytes 131 to 154; a stored integer times its scale plus its offset gives the coordinate
- [ ] ⬜ **Offsets X, Y, Z (f64 each)** — all — Rodeo: — — bytes 155 to 178
- [ ] ⬜ **Max and min X, Y, Z (f64 each)** — all — Rodeo: — — bytes 179 to 226; the bounds the writer declared
- [ ] ⬜ **Start of waveform data packet record (u64)** — 1.3 on — Rodeo: — — bytes 227 to 234 in 1.3; 0 when there is none
- [ ] ⬜ **Start of first EVLR, number of EVLRs (u64, u32)** — 1.4 — Rodeo: — — bytes 235 to 246
- [ ] ⬜ **Number of point records (u64) and points by return (15 × u64)** — 1.4 — Rodeo: — — bytes 247 to 374; the 64-bit counts that replace the legacy ones

### Variable-length records (VLRs and EVLRs)

Code: none yet

- [ ] ⬜ **VLR header (54 bytes: reserved, user ID, record ID, record length, description)** — all — Rodeo: — — the header before each VLR's data; the user ID (16 bytes) and record ID (u16) identify it
- [ ] ⬜ **EVLR header (60 bytes, with a u64 record length)** — 1.4 — Rodeo: — — the same as a VLR, with a 64-bit length, at the end of the file
- [ ] ⬜ **GeoKeyDirectory, GeoDoubleParams, GeoAsciiParams (user `LASF_Projection`, record IDs 34735, 34736, 34737)** — all — Rodeo: — — the GeoTIFF keys for the coordinate system, carried over from GeoTIFF
- [ ] ⬜ **OGC WKT coordinate system (user `LASF_Projection`, record 2112)** — 1.4 — Rodeo: — — the coordinate system as WKT text; required in 1.4 when the WKT bit is set (record number from memory)
- [ ] ⬜ **OGC math transform WKT (user `LASF_Projection`, record 2111)** — 1.4 — Rodeo: — — the transform between coordinate systems, as WKT (from memory)
- [ ] ⬜ **Classification lookup (user `LASF_Spec`, record 0)** — 1.3 on — Rodeo: — — the names of the classification codes 0 to 255
- [ ] ⬜ **Text area description (user `LASF_Spec`, record 3)** — 1.2 on — Rodeo: — — a text block about the file
- [ ] ⬜ **Extra bytes descriptions (user `LASF_Spec`, record 4)** — 1.4 on — Rodeo: — — the names, types and scales of the extra per-point bytes after the standard fields
- [ ] ⬜ **Waveform packet descriptors (user `LASF_Spec`, records 100 to 354)** — 1.3 on — Rodeo: — — one descriptor per waveform packet kind: bits per sample, compression, sample count and the scale of the waveform
- [ ] ⬜ **Any other VLR (user ID and record ID unknown to the reader)** — all — Rodeo: — — kept by identity when a file has them, not read

### Point data record formats

Code: none yet

- [ ] ⬜ **Format 0 (20 bytes): X, Y, Z (i32), intensity (u16), return bits, classification, scan angle rank (i8), user data, point source ID** — all — Rodeo: — — the core record; bit fields at byte 14 (return number 0 to 2, number of returns 3 to 5, scan direction 6, edge of flight line 7) and byte 15 (classification 0 to 4, synthetic 5, key-point 6, withheld 7)
- [ ] ⬜ **Format 1 (28 bytes): format 0 plus GPS time (f64)** — all — Rodeo: — — adds the GPS time after the core record
- [ ] ⬜ **Format 2 (26 bytes): format 0 plus RGB (3 × u16)** — 1.2 on — Rodeo: — — colour per point
- [ ] ⬜ **Format 3 (34 bytes): format 1 plus RGB** — 1.2 on — Rodeo: — — GPS time and colour per point
- [ ] ⬜ **Format 4 (57 bytes): format 1 plus the waveform packet** — 1.3 on — Rodeo: — — the waveform packet descriptor index (u8), byte offset to the waveform (u64), packet size (u32), return point location (f32) and the x, y, z direction (f32 each)
- [ ] ⬜ **Format 5 (63 bytes): format 3 plus the waveform packet** — 1.3 on — Rodeo: — — colour, GPS time and the waveform
- [ ] ⬜ **Format 6 (30 bytes): 1.4 core record** — 1.4 — Rodeo: — — return number 4 bits and number of returns 4 bits at byte 14; classification flags 4 bits, scanner channel 2 bits, scan direction and edge bits at byte 15; classification (u8) at 16; scan angle (i16, scaled by 0.006) at 18; point source ID at 20; GPS time at 22
- [ ] ⬜ **Format 7 (36 bytes): format 6 plus RGB** — 1.4 — Rodeo: — — colour per point
- [ ] ⬜ **Format 8 (38 bytes): format 7 plus NIR (u16)** — 1.4 — Rodeo: — — near-infrared value per point
- [ ] ⬜ **Format 9 (59 bytes): format 6 plus the waveform packet** — 1.4 — Rodeo: — — waveform per point
- [ ] ⬜ **Format 10 (67 bytes): format 8 plus the waveform packet** — 1.4 — Rodeo: — — colour, NIR and waveform
- [ ] ⬜ **Extra bytes after the standard fields** — 1.4 — Rodeo: — — bytes beyond the format's size, described by the extra-bytes VLR; not read

### LAZ (LASzip compressed point data)

Code: none yet

- [ ] ⬜ **LASzip VLR (user `laszip encoded`, record 22204)** — LAZ — Rodeo: — — compressor (pointwise or chunked), coder (arithmetic), the item list with each item's version, and the chunk size; from memory
- [ ] ⬜ **Chunk table** — LAZ — Rodeo: — — the offsets and point counts of each compressed chunk, at the end of the point data; the layout is in the LASzip documentation, not read here
- [ ] ⬜ **Arithmetic-coded point items (point 10, GPS time, RGB, NIR, wave packet, bytes)** — LAZ — Rodeo: — — each record's fields coded against the last record's values; the item versions say which coder
- [ ] ⬜ **Layered compression of extra bytes and waveform** — LAZ — Rodeo: — — the extra fields and waveform packets compressed as their own items

### COPC (cloud optimised LAZ)

Code: none yet

- [ ] ⬜ **COPC info VLR (user `copc`, record 1)** — COPC 1.0 — Rodeo: — — the octree's centre, half size, spacing, root hierarchy offset and the point counts; the record number is from memory
- [ ] ⬜ **COPC hierarchy EVLRs (user `copc`, record 1000)** — COPC 1.0 — Rodeo: — — the octree's nodes: each node's level, position, byte offset and size; read by range request
- [ ] ⬜ **Octree nodes as LAZ chunks** — COPC 1.0 — Rodeo: — — each node is a LAZ chunk of points at one level of detail

## Open questions

- The offsets and record IDs above are from the ASPRS and COPC specifications as recalled; none was checked against a file in the repo, which has none.
- The survey found no open LAS 1.4 extra-bytes or waveform file. Whether the waveform layouts (formats 4, 5, 9, 10) can be checked against any file is open.
- The record numbers for the WKT VLRs (2111, 2112) and the COPC records (1, 1000) are from memory and need a check against the specifications.
- Licence status of LASzip, laz-perf and laspy is not in the survey; each must be checked before code is copied. LAStools has a custom licence.

## Next

1. Read the public header (lines `File signature`, `Point data record format`, `Scale factors`, `Offsets`, `Max and min`) for LAS 1.0 to 1.2 with the 227-byte header, and count the points (`Number of point records`).
2. Read formats 0 to 3 (lines `Format 0` to `Format 3`), the uncompressed point records, into x, y, z and classification, with the scale and offset applied.
3. Read the VLRs for the coordinate system (lines `GeoKeyDirectory`, `OGC WKT coordinate system`), so the cloud's place on the map is known (the site-model placement work).
4. Read the LAS 1.4 header and formats 6 to 8 (lines `Format 6` to `Format 8`, `Number of point records (u64)`), as the newer scanner files use them.
5. Read LAZ through a codec (lines under `LAZ`), by the licence-checked route; laz-rs or laz-perf are the candidates.
6. Read COPC by range requests (lines under `COPC`), so a large scan opens one level of detail at a time, with copc.js (MIT) as the reference.
7. Formats 4, 5, 9 and 10 (the waveform packets) last, since no file in the survey checks them.
