# JT (.jt)

Siemens' JT, the 3D visualisation and product-data exchange format, and the basis of ISO 14306. A JT file holds tessellated geometry (shape level-of-detail segments), the product structure (a logical scene graph), optional exact B-rep (XT B-Rep segments) and PMI (product and manufacturing information, the annotations on a model). It is a custom binary: a file header with the version as ASCII text, a table of contents of segments, then the data segments, compressed with zlib or LZMA in JT 10. The format is published: Siemens' JT v10 file format reference (rev B) is public, and ISO 14306 is paid. Rodeo has no JT reader or writer, and a `.jt` is refused by the converter, which has no reader for it.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.jt` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#jt-jt) has the import/export tick for every version |
| Byte notes | none yet; the header and table of contents are in Siemens' JT reference documents (see References) |
| Rodeo code | none yet. `.jt` is not in any extension table: the converter refuses it by name (`web/src/convert/read.ts` `refuse`) |
| Checks | none |
| References | Siemens, [JT v10 file format reference rev B](https://www.plm.automation.siemens.com/en_us/Images/JT-v10-file-format-reference-rev-B_tcm1023-233786.pdf) (published). JT-V10.5 Format Description, JT-v8.1 and JT-v95 references (cited by dxjt_toolkit; not opened). ISO 14306:2012 (JT 9.5), ISO 14306:2017 (JT 10.5 Rev-A), ISO 14306-3:2025 (Version 2), all paid. [ian-wigley/JT-Reader](https://github.com/ian-wigley/JT-Reader) (MIT; C#; JT 8.1, partial). [bitbybit3d/dxjt_toolkit](https://github.com/bitbybit3d/dxjt_toolkit) (closed prebuilt DLL, no source; reads JT 8.0 to 10.5, writes 8.1; its version list is a fact source). [cbsghost/oce-jt](https://github.com/cbsghost/oce-jt) (GPL-2.0; OCCT's JT reader fork, facts only). [Open-Cascade-SAS/JT-Assistant](https://github.com/Open-Cascade-SAS/JT-Assistant) (GPL-2.0; OCCT's own JT reader, facts only). Siemens JT Open toolkit (closed). |
| Test files | none yet |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| JT 8.0 and 8.1 (about 2006 to 2010) | ASCII `Version 8.x` at the start of the file. Header layout in the JT 8.1 reference; not verified here | First layout in the survey; dxjt_toolkit writes 8.1 | ⬜ nothing read |
| JT 9.5 (about 2010 to 2015) | ASCII `Version 9.5`. Per the JT 9.5 reference cited by dxjt_toolkit; not checked | ISO 14306:2012 is based on JT 9.5 | ⬜ nothing read |
| JT 10.0 and 10.5 (about 2015 to 2026) | ASCII `Version 10.x`. JT 10 uses Move-to-Front decoding (dxjt_toolkit fixed it on 2023-06-15); 10.5 is the basis of ISO 14306:2017 | Segments compressed with zlib or LZMA; Move-to-Front vertex decoding | ⬜ nothing read |
| JT Version 2 (ISO 14306-3:2025) | Not checked | Unknown; no open reader found | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo, so every line is ⬜.

### File header and table of contents

Code: none yet.

- [ ] ⬜ **Version string** — all — Rodeo: — — ASCII `Version 8.x`, `9.5` or `10.x` at the start of the file (survey); exact field offsets are in Siemens' reference, not read here
- [ ] ⬜ **Byte order and header fields** — all — Rodeo: — — byte-order flag and fixed header fields after the version string; not verified here
- [ ] ⬜ **Table of contents (TOC) offset** — all — Rodeo: — — the header points at the TOC; its offset field not verified here
- [ ] ⬜ **TOC entries (segment id, offset, length, attributes)** — all — Rodeo: — — each entry names one segment, its position and length, and its type attributes; layout in the Siemens reference
- [ ] ⬜ **Segment ids (GUIDs)** — all — Rodeo: — — each segment type has a fixed GUID; the list of known ids is in the Siemens reference, not copied here

### Logical scene graph (LSG)

Code: none yet.

- [ ] ⬜ **LSG segment (product structure)** — all — Rodeo: — — the assembly tree of nodes: groups, parts, instances, with transforms and material and metadata references; not decoded
- [ ] ⬜ **Group and part nodes** — all — Rodeo: — — node types of the LSG; not decoded
- [ ] ⬜ **Instance and transform nodes** — all — Rodeo: — — instanced references and their placement matrices; not decoded
- [ ] ⬜ **Property tables (material, colour, texture references)** — all — Rodeo: — — property atoms attached to LSG nodes; not decoded

### Shape level-of-detail (shape LOD) segments

Code: none yet.

- [ ] ⬜ **Vertex shape (vertex data, normals, colours)** — all — Rodeo: — — vertex arrays of a shape; compressed in JT 10 (Move-to-Front decoding noted by dxjt_toolkit)
- [ ] ⬜ **Tri-strip set shape** — all — Rodeo: — — triangle strips of a shape's tessellation; the main visual geometry
- [ ] ⬜ **Polyline set shape** — all — Rodeo: — — polylines for edges and lines; not decoded
- [ ] ⬜ **Point set shape** — all — Rodeo: — — point clouds in the model; not decoded
- [ ] ⬜ **Per-vertex compression (quantisation and Move-to-Front)** — JT 10 — Rodeo: — — quantised values and Move-to-Front coding of vertex data; the fix in 2023 is noted by dxjt_toolkit, not the method

### B-rep segments

Code: none yet.

- [ ] ⬜ **XT B-Rep segment** — version not checked — Rodeo: — — exact B-rep carried as Parasolid XT data in the JT file; Rodeo's cadmpeg-xt already reads XT transmit files (for Vectorworks), so this is the closest route
- [ ] ⬜ **JT B-Rep segment (topology and geometry)** — version not checked — Rodeo: — — JT's own B-rep (faces, loops, edges, surfaces); not decoded
- [ ] ⬜ **B-rep attributes (per face and edge)** — JT — Rodeo: — — attributes attached to B-rep faces and edges; not decoded

### PMI (product and manufacturing information)

Code: none yet.

- [ ] ⬜ **PMI segment (annotations)** — version not checked — Rodeo: — — dimensions, tolerances, notes and datums attached to the model; not decoded
- [ ] ⬜ **PMI views and saved views** — JT — Rodeo: — — saved views and their settings for PMI; not decoded
- [ ] ⬜ **PMI semantic data** — JT — Rodeo: — — machine-readable PMI, as opposed to text; not decoded

### Meta data and compression

Code: none yet.

- [ ] ⬜ **Meta data segment (properties)** — all — Rodeo: — — key-value and property sets per node or part (names, part numbers, custom properties); not decoded
- [ ] ⬜ **Zlib compressed segments** — JT 9.5 and up — Rodeo: — — segment data compressed with zlib; not decoded
- [ ] ⬜ **LZMA compressed segments** — JT 10 — Rodeo: — — segment data compressed with LZMA (lzma linked statically in dxjt_toolkit since 2026); not decoded

## Open questions

- The byte layout of the header, the TOC entries and the segment headers is in Siemens' PDFs, which were located but not opened in the survey. Every byte-level line above is therefore unverified.
- JT 9.5 and 10.x sub-versions below 10.5 have no reader that was found to be tested. JT Version 2 (ISO 14306-3:2025) has no reader.
- The Move-to-Front decoder in JT 10 was fixed in dxjt_toolkit in 2023; the method itself is not described in any source read.
- Which segment kinds exist in JT 8.1 and in JT 9.5 but not in 10.x is not mapped.
- No open JT writer exists for 9.x or 10.x; dxjt_toolkit writes 8.1 only and is closed.

## Next

1. Read Siemens' JT v10 file format reference rev B (published) for the header, the TOC and the segment headers, and fill the first header and TOC lines from it, the only route to bytes without a clean-room reader.
2. Read ian-wigley/JT-Reader (MIT) for the JT 8.1 header and segment layout, and check it against a JT 8.1 sample; that gives the first working header parse for the oldest version.
3. Use the OCCT JT reader (JT-Assistant, GPL-2.0, facts only) and the oce-jt fork to see how a tri-strip set and an LSG node are decoded, and write Rodeo's own reader from the Siemens spec.
4. Decode the tri-strip set shape for JT 9.5 and 10.x first: it is the visual geometry most JT files are made of, and it unlocks the shape LOD lines.
5. Use cadmpeg-xt (already in `web/vendor/cadmpeg-xt`) to read the XT B-Rep segment, since it reads Parasolid XT transmit data; check that the segment's bytes are the same form before reusing it.
6. Decode the LSG (product structure) so a JT import keeps its assembly tree and instance placements.
