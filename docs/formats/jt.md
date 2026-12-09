# JT (.jt)

Siemens' JT, the 3D visualisation and product-data exchange format, and the basis of ISO 14306. A JT file holds tessellated geometry (shape level-of-detail segments), the product structure (a logical scene graph, LSG), optional exact B-rep (XT B-Rep segments) and PMI (product and manufacturing information). It is a custom binary: a header with the version as ASCII text, a table of contents (TOC) of segments, then the data segments, compressed with zlib (JT 8 and 9) or zlib or LZMA (JT 10).

| | |
|---|---|
| Kind | exchange |
| Extensions | `.jt` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#jt-jt) has the import/export tick for every version: JT 8 read in part; JT 9 and 10 read their scene graph but draw nothing until the topologically compressed shapes are decoded |
| Byte notes | the header, TOC, segment headers and element headers are in this page's Versions and Ledger lines; the reference is Siemens' JT v10 file format reference rev B |
| Rodeo code | the package `@rodeo.build/jt` ([web/packages/jt](../../web/packages/jt)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). `web/packages/jt/src/read.ts` (reader: header, TOC, segments, elements, LSG, tri-strip shapes for JT 8), `web/packages/jt/src/jtTopoMesh.ts` (JT 9 topologically compressed rep: CDP2 framing, topology decoder, vertex records; checks in `jtTopoMesh.check.ts`), `web/packages/jt/src/jtCodecs.ts` (CDP codecs: NULL, BITLENGTH, JT 8 Huffman and arithmetic; the predictors), `web/packages/jt/src/lzma.ts` (LZMA, LZMA2 and the XZ container, from Pavlov's public-domain LzmaDec.c; no XZ check or index reading). Wired as the `jt` format in `web/src/app/meshImport.ts` (File › Import › Import JT…, File › Open, drop) and `web/src/convert/read.ts` (the converter). A shape in a zlib or XZ segment is read from its decoded payload (the first draft skipped every shape in a compressed segment; fixed 2026-12-07). The skipped kinds are worded as nouns the import message counts ("44 shapes with a topologically compressed mesh (JT 9.5 and newer)"). Browser: san2 (850 parts, 1,543,195 triangles, a server rack cart with its drives and wheels, opens in 12.6 s), opening_protection_plate1 8.0 and example_block 8.1 draw; CoffeeMaker 9.5 says nothing could be imported and why; Rust (`web/packages/jt/rust`, read.ts's parseJt, jtTopoMesh.ts, jtCodecs.ts and lzma.ts step for step, built to `jt.wasm`, 2026-12-09): `index.ts` routes `parseJt` through the module once a program hands it over, and the editor's import and the converter fetch it the first time a JT file is read (the largest public sample in 97 ms against 122); a file the module refuses is handed back to read.ts, which refuses it in its own words; `readJtFile` stays in the TypeScript (its graph of Maps and byte views doesn't cross) |
| Checks | `cd web && npx tsx packages/jt/src/jt.check.ts` (built-in: header, TOC, a segment, a hand-built tri-strip, BITLENGTH against hand-worked values, NULL and Huffman codecs on hand-built bytes, predictors, units). `JT_SAMPLES=<folder> npx tsx packages/jt/src/jt.check.ts` walks public files, one row per file. `cd web && npx tsx packages/jt/src/lzma.check.ts` (LZMA ALONE and RAW streams made by Python's lzma module, XZ with LZMA2 and CRC64 as JT 10 uses, LZMA2 stored chunks, refusals); `web/packages/jt/src/jtWasm.check.ts` (2026-12-09): `jt.wasm` against read.ts, the same model to the bit or a refusal read.ts makes too, on the public samples and 40 mutants of each (cut short, bytes changed in the header, the table of contents and the data), the largest sample timed |
| References | Siemens, [JT v10 file format reference rev B](https://www.plm.automation.siemens.com/en_us/Images/JT-v10-file-format-reference-rev-B_tcm1023-233786.pdf) (published; read for the CDP bit order and BITLENGTH prefix, section 13.2.2). ISO 14306:2012 (JT 9.5), ISO 14306:2017 (JT 10.5), ISO 14306-3:2025: all paid, not read. [svr2kos2/JTReader](https://github.com/svr2kos2) (MIT, C#, JT 8 to 9.5; ported as facts for the element, node, attribute and codec layouts; licence in `web/public/licences/jtreader-svr2kos2.txt`). [ian-wigley/JT-Reader](https://github.com/ian-wigley/JT-Reader) (MIT, C#, JT 8.1; read, not ported). OCCT JT Assistant and oce-jt (GPL, facts only, not used). bitbybit3d/dxjt_toolkit (closed DLL; a source of samples and its version list only) |
| Test files | 7 public files in `version-samples/jt/`: JT 8.0 (2), 8.1 (1), 9.5 (3), 10.3 (1). `SOURCES.tsv` has each file's raw GitHub URL (bitbybit3d/dxjt_toolkit, `samples/`) and its git blob hash, matched to the local bytes. Licence: the repository's LICENSE covers the closed binary and says "All rights not explicitly granted above are reserved"; the samples are kept out of the repo and used for testing only |
| Last swept | 2026-12-07 against `d6c3102c` (round 4, uncommitted: JT 10 topologically compressed shapes in `jtTopoMesh.ts`, `jt.ts` wiring, the JT 10 hand checks, this page) |

## Versions

How each version is told apart and what the reader sees in the public files. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What the reader sees | Ledger |
|---|---|---|---|
| JT 8.0 (san2, opening_protection_plate1) | ASCII `Version 8.0`; byte order U8 at 80 (0 = little-endian); TOC offset U32 at 85; LSG segment id at 89 | Header, TOC, all segments and elements read; LSG zlib; quantised shape LODs with BITLENGTH, Huffman and arithmetic CDPs (san2: the 94 shapes that were skipped now read) | 🟡 header, TOC, LSG and all three JT 8 CDP codecs read; Huffman and arithmetic are checked on hand-built data and on san2 only |
| JT 8.1 (example_block) | ASCII `Version 8.1`, same layout | Header, TOC, LSG and one unquantised tri-strip read: 12 triangles | 🟡 geometry read for this file only |
| JT 9.5 (CoffeeMaker, example_block, opening_protection_plate1) | ASCII `Version 9.5`; same header offsets as 8; shape LODs carry a topologically compressed rep (I16 versions, U64 bindings, CDP2 packets with an I32 value count and codec byte) | Header, TOC, LSG (zlib), groups, instances, parts, names read. Tri-strip LODs decode through `readTopoMesh9`: example_block gives 12 triangles and the 8.1 box; the plate gives 3 parts with the 8.0 boxes, 800 triangles, closed and manifold (the 8.0 twin's 1012 include seam duplicates); CoffeeMaker gives 44 shapes, 64 part placements, 72,991 triangles, nothing skipped | 🟡 shapes read for positions and faces; normals, colours and texture coordinates not read |
| JT 10.3 (example_block) | ASCII `Version 10.3`; TOC offset U64 at 85 and LSG id at 93; 32-byte TOC entries; header 109 bytes; shape LOD: U8 versions, a header block (length, type GUID, base type, object id) after the U64 bindings | Header and TOC read. Five segments (types 1, 3, 4 twice, 17) are XZ containers (magic `fd 37 7a 58 5a 00`, CRC64 check, one block with filter 0x21 = LZMA2): all five decode, the LSG to 6039 bytes. The tri-strip shape is topologically compressed (CDP3 framing, move-to-front, Decode3 bit lengths, the ReadMk3 table): `readTopoMesh(…, 10)` gives example_block's 12 triangles and box 0..100 × 0..80 × 0..60, the 8.1 and 9.5 box. Only the type 31 segment is skipped and counted | 🟡 LSG, segments and the one tri-strip shape read (positions and faces); normals, colours and texture coordinates not read; type 31 unknown |
| JT Version 2 (ISO 14306-3:2025) | not seen | no file | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Marks: ✅ understood and handled; 🟡 partly; ⬜ not read.

### File header and table of contents

Code: `readHeader`, `readJtFile` in `jt.ts`.

- [ ] 🟡 **Version string** — 8.0, 8.1, 9.5, 10.3 — Rodeo: `readHeader` — checks: header (check 1) — `Version M.n`, versions 8 to 10 only; other versions refused by name.
- [x] ✅ **Byte order** — 8, 9, 10 — Rodeo: `readHeader` — checks: header — byte 80 = 0 (little-endian); big-endian refused by name. Seen as 0 in all 7 public files.
- [ ] 🟡 **Table of contents offset** — 8.x and 9.5 U32 at 85; 10.3 U64 at 85 — Rodeo: `readHeader` — checks: header, public walk — read on all 7 public files.
- [ ] 🟡 **TOC entries** — 28-byte entries (8, 9), 32-byte (10) — Rodeo: `readJtFile` — checks: TOC (check 1), public walk — id, offset, length, attribute word; segment type is the top byte of the attribute word. Verified on all 7 files.
- [ ] 🟡 **Segment ids (GUIDs)** — all — Rodeo: `readJtFile` — the TOC id must equal the segment's own id; checked on all 7 files, mismatch refused.

### Segment headers

Code: `readJtFile`.

- [x] ✅ **Segment header (id, type, length)** — 8, 9, 10 — Rodeo: `readJtFile` — checks: segment (check 1) — 24 bytes; type and length must agree with the TOC entry, else refused.
- [ ] 🟡 **Compression block (flag, length, algorithm byte)** — types 1, 2, 3, 4, 17, 18, 20, 24, 30 — Rodeo: `readJtFile` — flag 2 with algorithm 2 is zlib, read; flag 3 with algorithm 3 is LZMA, counted in `skipped`; algorithm 1 is raw. zlib seen on 8.x and 9.5 segments; LZMA seen on 10.3 (5 segments).
- [x] ✅ **zlib segment data** — 8.0, 8.1, 9.5 — Rodeo: `inflate` from `web/packages/codecs/src/flate.ts` (synchronous, Node and the browser; takes a whole zlib stream) — checks: walk over 6 public files.
- [x] ✅ **LZMA segment data (XZ with LZMA2)** — 10.3 (5 segments, 7921 bytes) — Rodeo: `decodeXz` and `decodeLzma2` in `lzma.ts`, `readJtFile` — checks: lzma.check (XZ, CRC64 flag, LZMA2 stored and LZMA chunks, refusals); all 5 segments of 10.3 decode. A segment that fails to decode is counted in `skipped` with its reason. Not checked: multi-chunk LZMA2 streams (over 64 KB packed), which the public files do not contain.
- [ ] 🟠 **Segment type 31** — 10.3 (one segment, compression not identified) — Rodeo: not walked, counted as unknown — seen in example_block_jt10.3.jt; the type is not named in the reference we read.

JT 10 compresses segments with XZ, not with the 13-byte `.lzma` header or raw LZMA that was expected. The compression block is flag 3 with algorithm 3; its data begins with the XZ stream header, then a block header whose filter is LZMA2 (chunks of stored or LZMA data, with reset flags). `lzma.ts` reads it (`decodeXz`).

Segment types seen on the public files (count of segments): type 1 (LSG, one per file), 3 (meta), 4 (element list: nodes, attributes, property atoms), 6 (shape LOD, JT 9.5 and 8.x unquantised), 7, 8, 9, 10 (shape LODs in 8.x), 17 (XT B-Rep, 9.5 and 10.3), 31 (10.3, unknown).

### Elements

Code: `walkElements`, `readPropertyTable`, `censusJt`.

- [x] ✅ **Element header (length, id, base type)** — 8, 9, 10 — Rodeo: `walkElements` — checks: walk over 6 files — length excludes its own four bytes; an end-of-elements marker is length 16; JT 8 has no element id in the header, JT 9 and up has it.
- [x] ✅ **End-of-elements marker** — 8, 9, 10 — Rodeo: `walkElements` — the LSG has two (graph, then property atoms), read on 8.x and 9.5.
- [ ] 🟡 **Object type ids (GUIDs)** — all — Rodeo: `TYPE_NAMES` in `jt.ts` — the names that appear on the public files, with counts from `censusJt`: Partition Node, Group Node, Instance Node, Part Node, Range LOD Node, Meta Data Node, Material Attribute, Geometric Transform Attribute, Tri-Strip Set Shape Node, Tri-Strip Set Shape LOD, Late Loaded Property Atom, String Property Atom, Floating Point Property Atom, Integer Property Atom, Date Property Atom, Property Proxy Meta Data, PMI Manager Meta Data, XT B-Rep. Other ids are counted as `unnamed <id>`.

### Logical scene graph (LSG)

Code: `readNode`, `walk`, `parseJt` in `jt.ts`.

- [ ] 🟡 **Partition node (root)** — 8.0, 8.1, 9.5 — Rodeo: `readNode` — the root of the walk; its file name is kept as the model's name — checks: walk over 6 files.
- [ ] 🟡 **Group node, instance node and part node** — 8.0, 8.1, 9.5 — Rodeo: `readNode`, `walk` — children of groups and instances placed by their transforms; a part's name comes from its property table; LOD nodes descend into their first (most detailed) child only. san2 gives 117 parts, CoffeeMaker 0 (shapes skipped).
- [ ] 🟡 **Range LOD node** — 8.0, 8.1, 9.5 — Rodeo: `readNode` — first child only (highest detail).
- [ ] 🟡 **Meta data node** — all — Rodeo: `readNode` — treated like a part for its children (a bug found and fixed in this round; the part was not reached before).
- [ ] 🟡 **Geometric transform attribute (4×4)** — 8.x and 9.5 — Rodeo: `readTransform` — mask U16 with bit (15 − i) for element i; F64 or F32 by the remaining size; row-vector convention; world = local · parent (spec 6.1.2.10). Verified by placement of san2 parts (the caution label and daughter board sit where the file's bounding boxes put them).
- [ ] 🟡 **Material attribute (diffuse colour)** — 8.x and 9.5 — Rodeo: `readDiffuse` — the diffuse RGBA of a part; ambient is read past. Seen on 8.0 and 8.1 parts.
- [ ] 🟡 **Property tables (node id to key and value atoms)** — 8.x and 9.5 — Rodeo: `readPropertyTable`, `readAtom` — keys read by their name (JT_PROP_NAME gives part names); string and floating-point atoms read; date and integer atoms seen but not read into `extras`.
- [x] ✅ **Units (JT_PROP_MEASUREMENT_UNITS)** — 8.0 (san2), 9.5 (CoffeeMaker) name inches; the others name nothing (taken as millimetres with a warning) — Rodeo: `jtUnitFactorMm` and `parseJt` — checks: units (jt.check) pin millimetres, metres, centimetres, inches, feet, mils and refuse an unknown name; `frame.mm` set from the file.
- [ ] ⬜ **Late-loaded property atom links** — 8.x, 9.5 — Rodeo: followed by segment id and type to read the shape; the other links are not followed.

### Shape level of detail (shape LOD) segments

Code: `readTriStripJt8`, `readQuant`, `readList`, `dequantize`, `parseJt`.

- [ ] 🟡 **Tri-strip set shape LOD, JT 8, unquantised vertices** — 8.0, 8.1 — Rodeo: `readTriStripJt8` (bits per vertex 0: raw floats, lossless zlib or raw) — checks: check 2 (hand-built four-vertex strip gives two triangles with alternating winding); 8.1 example_block gives 12 triangles; opening_protection_plate1_jt8.0 gives 1012 triangles over 3 parts.
- [ ] 🟡 **Tri-strip set shape LOD, JT 8, quantised vertices (BITLENGTH, Huffman and arithmetic CDP)** — 8.0 (san2) — Rodeo: `readTriStripJt8`, `readQuant`, `dequantize`, `readCdp` — dequantised value = code · (max − min) / (2^bits − 1) + min (spec 13.2.1). san2 now reads all shapes: 850 parts, 1,543,195 triangles, nothing skipped (was 117 parts and 2338 triangles with 94 shapes skipped). Checked: every Huffman and arithmetic CDP gives exactly its stated value count, and the strip indices fall inside their vertex count; the geometry is not compared with a reference renderer, and the dequantisation is checked by hand arithmetic only. The normal, texture and colour arrays of a quantised shape are read past and not kept.
- [ ] 🟡 **Huffman CDP (codec 2), JT 8 probability tables** — 8.0 (san2, 88 shapes) — Rodeo: `readProbabilityTables`, `buildHuffmanTree`, `huffmanSymbols` in `jtCodecs.ts` — checks: a hand-built one-table Huffman CDP gives 11, 12, 11 (built-in); san2 reads its 88 shapes. Limits: a CDP with more than one probability table is refused, because the spec rev B has no Huffman codec and the order of several tables is not settled from the facts (svr2kos2 and the layout are the only source). Heap tie-breaking copied from svr2kos2 (MIT) so the tree shape matches.
- [ ] 🟡 **Arithmetic CDP (codec 3), JT 8 probability contexts** — 8.0 (san2, 6 shapes) — Rodeo: `arithmeticSymbols` in `jtCodecs.ts` (16-bit range coder with cumulative counts, per svr2kos2's ArithmeticDecoder) — checks: san2's 6 shapes read with exact value counts and in-range indices; no hand-worked value test yet (the coder's state is long to work by hand). The spec rev B has the JT 10 form (ArithmeticCodec2, Annex B.3) and not this JT 8 form.
- [ ] 🟡 **Tri-strip set shape LOD, JT 9.5 (topologically compressed rep)** — 9.5 (CoffeeMaker 44 shapes, example_block 1, opening_protection_plate1 2) — Rodeo: `readTopoMesh9`, `readTopoRep9`, `decodeTopology` in `jtTopoMesh.ts`. Layout: I16 base version, I16 vertex version, U64 bindings, I16 version, U32 vertex-records id, I16 version, then the rep (8 degree streams, valences, groups, flags, 8 mask streams, the 30-bit and 4-bit mask parts, high-degree mask words, split streams, U32 hash), then the vertex records (U64 bindings, 4 quantiser bytes, topological vertex count, attribute count, coordinate array ReadV9). The decoder works on the dual of the mesh: a valence is a triangle's corner count and a degree is a vertex's valence, so the output ring is a dual vertex's faces (svr2kos2's DualVFMeshWrapper does the same swap). Checks: `jtTopoMesh.check.ts` (22 hand-worked checks: BITLENGTH fixed and variable, CDP2 NULL, chopper and BITLENGTH framing, quantiser, one-triangle topology); public files: example_block 9.5 = 8.1 (12 triangles, box 0..100, 0..80, 0..60, same area 37600 and volume 480000); opening_protection_plate1 9.5 = 8.0 boxes, area and volume of part A, 800 triangles over 3 parts (172, 314, 314) against the 8.0 twin's 1012 (222, 395, 395); the 9.5 parts are closed and manifold with the 8.0 vertex counts (84, 159) while the 8.0 strips have boundary and non-manifold edges; CoffeeMaker: 44 shapes read, nothing skipped. Limits: the 9.5 vertex coordinates use the 2^n − 1 scale of 13.2.1 (svr2kos2 uses 2^n with a half-step offset: the boxes agree at two decimals); the composite hash is read but not checked; the high-degree and 4-bit mask parts are read by their names, not hand-checked; the vertex groups are not used to drop faces.
- [ ] ⬜ **Tri-strip set shape LOD, JT 9.5 normals, colours and texture coordinates** — 9.5 — Rodeo: the arrays are read past or stopped at (the coordinates are the last array read); the Deering normal codec is not written.
- [ ] 🟡 **Tri-strip set shape LOD, JT 10 (topologically compressed)** — 10.3 (example_block, 1 shape) — Rodeo: `readTopoMesh(data, 10)` in `jtTopoMesh.ts`: U8 versions, the header block after the U64 bindings, rep without the 4-bit mask stream, coordinates by ReadV10 (raw 32-bit patterns when unquantised, else codes dequantised as on 9.5). Codecs: CDP3 framing (`readCdp(s, 10)`: codec 0, 1, 3, 4, 5; codec 2 refused), move-to-front (`moveToFront`, window 16), BITLENGTH by Decode3 (`decodeBitlength3`, nibble-coded widths and mean), arithmetic with the ReadMk3 table (16-bit count, 6-bit occurrence bits, 7-bit value bits, 32-bit minimum, a one-bit escape per entry, out-of-band values only when the table has them). Checks: `jtTopoMesh.check.ts` hand-worked values for Decode3 (fixed and variable), move-to-front, and a CDP3 move-to-front packet; the arithmetic path is not hand-checked, only proved on 10.3 (`readCdp` arithmetic branch, shared with JT 8's `arithmeticSymbols`). Proof: example_block 10.3 = 9.5 = 8.1 (12 triangles, box 0..100 × 0..80 × 0..60).
- [ ] ⬜ **Polyline set, point set, primitive set shape LODs** — all — Rodeo: not read, not counted (the reader only meets tri-strip LODs in the public files).
- [ ] 🟠 **Shape LOD types 6 to 16 (generic shape and LOD 0 to 9)** — 8.x, 9.5 — Rodeo: uncompressed segments carry their elements; only tri-strip LODs are read. Type 7 and 8 segments in 8.0 are shape LODs of other kinds (not identified in this round).

### B-rep segments

- [ ] ⬜ **XT B-Rep segment (type 17)** — 9.5 (2 in opening_protection_plate1, 1 in example_block); 10.3 (1, LZMA); none in CoffeeMaker — Rodeo: not decoded, counted as an element. Open: whether its bytes are a Parasolid transmit stream (header text `**PART`/`**ASSEMBLY` form); for a later session to hand to cadmpeg-xt. Not checked this round.
- [ ] ⬜ **JT B-rep segment (topology and geometry)** — not in the public files — not read.

### PMI (product and manufacturing information)

- [ ] ⬜ **PMI Manager Meta Data** — 8.0 (1 in opening_protection_plate1, 55 in san2), 8.1 (1), 9.5 (1 in example_block, 2 in opening_protection_plate1) — Rodeo: seen by name in the census, not read.

### Meta data and compression

- [ ] 🟡 **Property proxy meta data** — 8.0, 8.1, 9.5 (up to 52 per file) — Rodeo: seen by name, not read.
- [ ] ⬜ **Date property atom, integer property atom** — seen in CoffeeMaker and san2 — Rodeo: not read into `extras`.

## Open questions

- **Fixed in the reader with the Rust port (2026-12-09).** Caps where a damaged file asked for unbounded work: a zero-width BITLENGTH run gives at most 2^24 values, a BITLENGTH2 run that reads no bits throws, CDP packets nest at most 32 deep, a dual mesh holds at most 2^27 slots (2^24 a record), a topology field is at most 32 bits, an LZMA output's preallocation is at most 16 MB (it still grows), a probability table can't declare more entries than its segment has bits, Huffman and arithmetic codetexts can't give more values than they declare, an arithmetic coder can't run 256 bits past its codetext's end; a unit named after an Object method (`constructor`) is not a unit. The 7 public samples read the same before and after.
- Segment type 31 in JT 10.3 is not named in any reference read so far; it is counted as unknown and not walked.
- JT 10 segments are XZ with LZMA2 (verified on 10.3). The spec rev B does not name the XZ container; the form was read from the file bytes (magic, CRC64 flag, LZMA2 filter id 0x21).
- Units: san2 and CoffeeMaker name inches (25.4 mm each); a check of the converted sizes against a drawing of known size is still to do.
- `frame.yUp` is set to false (Z up) and not verified against a file that states its up axis.
- The dequantisation formula (spec 13.2.1) is checked by its own arithmetic in check 2 and by the san2 geometry placing in the caution label and daughter board; the file's bounding boxes were not compared numerically.
- JT 9.5 tessellation: the plate's 9.5 parts are closed and manifold with the 8.0 vertex counts but have fewer triangles (800 against 1012), so the 8.0 twin's count is not a target for the 9.5 decode. Part A's area and volume match the twin exactly; part B's differ by 0.1% in area, which the 8.0 seams may explain and was not run down.
- JT 9 face attribute masks: the 30 low bits, the next 30 and the last 4 are assumed to form the 64-bit mask of degree-9 to 64 faces; svr2kos2's expression for the last part is not used because it overlaps bits. No file has the mask bits set, so this is unproved.
- Dequantisation (spec 13.2.1 against svr2kos2's CODEC.Dequantize): the reader uses code · (max − min) / (2^bits − 1) + min. On the quantised blocks the decoded extremes are exactly the stated values (example_block 9.5 and 10.3: x 0..100, y 0..80, z 0..60, to every printed digit, and the 8.1 block stores exactly these integers). svr2kos2's form, (code − 0.5) · (max − min) / 2^bits + min, puts the code-0 vertex half a step below the minimum (for 16 bits and range 100, about 0.0008 units), so the spec form is the one these files agree with. The plate's extremes (−15, 15, −40, 40, 0, 15 and the −6.95 and 7 values) agree with the same form.

## Next

1. Normals, colours and texture coordinates of the topologically compressed rep (JT 9 and 10: the Deering normal codec and the colour and texture arrays). Not read: positions and faces only.
2. JT 10 files beyond example_block: none found. The `dxjt_toolkit` samples folder has seven files (all in SOURCES.tsv), and its v0.5 and v0.6 viewer archives carry no JT samples. Any new JT 10 file needs a SOURCES row and the walk.
3. Find more public JT 9.x and 10.x files (JT2Go samples, OCCT JT test data, repositories with a licence): the search of GitHub repositories in round 4 found none.
5. Segment type 31 in JT 10.3: identify it from the reference and walk it.
6. XT B-Rep segment (type 17): check whether its bytes are a Parasolid transmit stream, for cadmpeg-xt.
7. Multi-table Huffman CDP: settle the table order from a file that has one, or drop the refusal if no file has it.
