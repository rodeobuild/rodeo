# U3D and PRC (3D in PDF)

U3D (Universal 3D) and PRC are the two 3D stream formats a PDF can carry, so a model can be turned and inspected inside the page. U3D is an Ecma standard (ECMA-363, free): a binary file of blocks with a compressed mesh (CLOD, continuous level of detail), lines, points, shaders and textures. PRC is ISO 14739-1 (paid): a binary, bit-packed format for B-rep solids, tessellations and product manufacturing information (PMI), which CAD programs export into PDFs. Both sit inside a PDF's 3D annotation (its `/3DD` stream, `/Subtype /U3D` or `/PRC`), see [pdf.md](pdf.md).

Rodeo's reader is in `web/packages/u3d/src/read.ts` (with `u3dBits.ts` for the bit level). It reads U3D base meshes, progressive mesh continuations (the detail beyond the base, geometry only), the units factor, and the 3D streams of a PDF (`parsePdf3d`). The progressive reader is `u3dProgressive.ts`. PRC has no reader yet (`prc.ts` is a stub that counts the stream as skipped; a PDF whose only 3D model is PRC is refused naming it). In the app it is **File › Import › Import 3D PDF or U3D…** (a PDF or a `.u3d`), and a `.u3d` also opens and drops; a PDF opened or dropped stays its 2D pages. The converter reads `.u3d`.

| | |
|---|---|
| Kind | page |
| Extensions | `.u3d` (a file on its own, rare); `.prc` (a file on its own, rare). Inside a PDF they are streams, not files |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#3d-pdf-u3d-prc) has one row each: U3D (ECMA-363) and PRC (ISO 14739) |
| Byte notes | ECMA-363 4th edition (free, June 2007) is read for the blocks, the CLOD base mesh, the arithmetic decoder (clause 10), the node, material and shader blocks. PRC: the ISO 14739-1 text is paid and was not read; the 2008 working draft SC2N570 (archived copy of the PRC WD, 526 pages, on the Wayback Machine) was read for the file layout, data types and tessellation (7.8.1 to 7.8.5). Its 7.8.9 (compressed tessellation) and section 12 (Huffman) were not decoded |
| Rodeo code | the package `@rodeo.build/u3d` ([web/packages/u3d](../../web/packages/u3d)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). `web/packages/u3d/src/read.ts`, `u3dBits.ts`, `prc.ts` (stub), `u3d.check.ts`. The PDF side is `pdf3dStreams` and `parsePdf3d`; `pdf.ts` itself is not changed; the reader is also in Rust (`web/packages/u3d/rust`, step for step: the block walk, the arithmetic decoder, CLOD base meshes and progressive continuations, PDF 3D streams and PRC, built to `u3d.wasm`, 2026-12-09), which the editor's import and the converter fetch the first time a U3D file or a PDF's 3D model is read |
| Checks | `web/packages/u3d/src/u3d.check.ts`: a hand-built uncompressed file (placed by a translation, coloured by its material), a FlateDecode PDF, an uncompressed PDF, a PDF with no 3D model, and a non-U3D file; `U3D_SAMPLES=<folder>` walks a folder; `web/packages/u3d/src/u3dWasm.check.ts` (2026-12-09): `u3d.wasm` against read.ts, the same model or error to the bit, on the check's built files, 3,000 made-up files and built ones cut and flipped with PDFs around them, PDFs with compressed, uncompressed and PRC streams and none, the 4 public samples, and an 11.0 MB grid of 500 by 500 cells (read.ts 2.1 s, u3d.wasm 390 ms) |
| References | ECMA-363 4th edition. ralovich/u3d (MIT, Rust; ported for the block walk, the arithmetic decoder and the CLOD base mesh; its licence text is `web/public/licences/u3d-ralovich.txt`). PRC: SC2N570 working draft (2008) via the Wayback Machine link on the PRC Wikipedia page; the Adobe PRC 8137 spec (archived) was not fetched |
| Test files | `version-samples/u3d/` with `SOURCES.tsv`: two ralovich/u3d testdata files (MIT), one with a base layer (127 parts) and two with none; asymptote's `examples/animations/dice.u3d` (a generated example). No PRC file yet (see Open questions) |
| Last swept | 2026-12-07 against `80f04b82` |

## Versions

U3D files start with the `U3D\0` magic in the file header block, then a major and minor version (both 0 in every sample) and a profile identifier. PRC files start with the `PRC` magic, then the minimal-read version and the authoring version (the draft's 8137 is the version the draft describes; ISO 14739-1 gives 10001).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| U3D, ECMA-363 (VERSIONS.md: 2005) | `U3D\0` header block; major 0, minor 0 in every sample read | the standard's editions; the 4th edition (June 2007) is the one read. VERSIONS.md's year (2005) differs | 🟡 read (dice, OD30 from ralovich testdata) |
| U3D profile 0 (compressed) | profile identifier 0 in dice and the ralovich samples | values are arithmetic coded in the compressed-mode blocks | 🟡 decoded (dice, OD30 draw as shaped; no reference render yet) |
| U3D profile 4 (no compression) | profile identifier bit 0x4 | every compressed value is raw; the checks build such a file | 🟡 decoded (hand-built check file) |
| U3D profile units bit (0x8) | units scaling factor f64 in the header | the file's units in metres per unit | 🟡 read: frame mm = factor × 1000, up axis z (the spec prefers z up); no sample has the bit, so only the hand-built check tests it |
| PRC, ISO 14739-1 | `PRC` magic, minimal-read and authoring versions | the first edition (10001); the 2008 draft (8137) differs in places | 🟡 layout read in the draft, not coded |

## Ledger

Layouts are from ECMA-363 4th edition (read) and, for PRC, the 2008 working draft SC2N570 (read; not the final ISO text).

### PDF 3D stream and annotation

Code: `pdf3dStreams`, `parsePdf3d` in `u3d.ts`

- [ ] 🟡 **3D annotation (`/Subtype /3D`) on a page** — PDF 1.6 on — Rodeo: reads — the streams are found by their subtype, not by walking the annotation's `/3DD` reference; an annotation pointing at no stream is not counted
- [x] ✅ **3D stream (`/Subtype /U3D` or `/PRC`)** — PDF 1.6 on — Rodeo: reads — the stream is found by its dictionary, its `/Length` (direct, else searched for `endstream`), and its FlateDecode filter undone with `web/packages/codecs/src/flate.ts`; another filter is left out
- [ ] ⬜ **3D view dictionaries (`/3DV`, `/3DA` activation, the views' camera and background)** — PDF 1.6 on — Rodeo: — — the views a file offers and when the model loads; not read
- [ ] ⬜ **PDF 2.0 3D streams** — PDF 2.0 on — Rodeo: — — ISO 32000-2 keeps 3D annotations; whether it still lists U3D is in dispute (see Open questions)
- [ ] ⬜ **Encrypted PDFs with a 3D stream** — PDF 1.6 on — Rodeo: — — the streams are read as stored; an encrypted file's 3D stream is not decrypted here (pdfCrypt.ts holds the decryption the PDF reader uses)

### U3D file header and blocks

Code: `blockAt`, `readBlock`, `parseU3d` in `u3d.ts`

- [ ] 🟡 **File header (`U3D\0` magic, major and minor version, profile identifier, declaration size, file size, character encoding)** — ECMA-363 — Rodeo: reads — the magic, the profile's no-compression bit and the header's block are read; the declaration size, file size and character encoding are read past, not used; the units bit's f64 is read (see the units row above)
- [x] ✅ **Block header (block type, data size, metadata size; data and metadata padded to 4 bytes)** — ECMA-363 — Rodeo: reads — walked for every block, nested blocks included
- [ ] 🟡 **Declaration blocks** — ECMA-363 — Rodeo: reads — the CLOD mesh declaration, the shading modifier, the lit texture shader and the material are read; the texture, light, view and motion declarations are skipped and counted
- [ ] 🟠 **Continuation blocks (texture images, line set and point set continuations)** — ECMA-363 — Rodeo: — — counted as skipped (`texture`, `line set`)
- [ ] 🟡 **Node blocks (group and model node: name, parents, transform, model resource name, visibility)** — ECMA-363 — Rodeo: reads — the group and model nodes, with every parent's transform; nodes sit inside the chains (the node chain's first modifier), and the parent's name is looked up; a model's visibility is read and not used; light and view nodes are skipped and counted
- [ ] 🟡 **Modifier chains (name, kind, attributes, bounds, count, nested blocks)** — ECMA-363 — Rodeo: reads — the chain's name and kind are not both kept: chains are keyed by name, which works for the samples (a resource chain and a node chain can share a name); the chain's bounds are read past
- [ ] ⬜ **New object type and extension blocks (0xFFFFFF16 and its extension ID)** — ECMA-363 — Rodeo: — — skipped, not read; the RHAdobeMeshResource extension is not decoded
- [ ] ⬜ **File reference and priority update blocks** — ECMA-363 — Rodeo: — — not needed for one file; skipped

### U3D geometry

Code: `readDecl`, `readBase`, `partsOf` in `u3d.ts`

- [x] ✅ **CLOD mesh declaration (name, mesh attributes, counts, shadings, resolution, quantisation, bones)** — ECMA-363 — Rodeo: reads — the counts and the shadings are used; the resolution and quantisation factors are read past; a mesh with bones is refused and counted
- [ ] 🟡 **CLOD mesh base layer (base positions, face list: shading ID and per-corner position indices)** — ECMA-363 — Rodeo: reads — base positions (float32, not quantised, as the spec says) and faces are used, one part per material; the base layer's normals, diffuse, specular and texture coordinates are read past (not drawn); a mesh with no base layer (minimum resolution 0) is counted, see progressive below
- [ ] 🟡 **CLOD progressive mesh continuation (resolution updates: vertex splits, quantised deltas, face records)** — ECMA-363 §9.6.1.3 — Rodeo: reads — geometry only: split index, the always-present colour counts (each must be 0), new faces with shading, orientation and third position (local or global), stay-or-move with the five predictions, the new position as a quantised delta from its split, and the new normals' bit counts (values not kept). Box (`box.u3d`) decodes to 8 positions and 12 faces with no warnings, and its stream is used to its flush (34 bits left, the zero U32 and padding). `pdf3d.stream-11.u3d` fails at update 5 (a stay-or-move value that is not 0 or 1), so it still comes in empty; the mesh is rolled back, not half-grown. dice and OD30 have no progressive blocks (minimum = maximum resolution on every mesh), so their counts do not change. Colour and texture-coordinate updates are refused
- [ ] ⬜ **Line set declaration and continuation** — ECMA-363 — Rodeo: — — counted as `line set`
- [ ] ⬜ **Point set declaration and continuation** — ECMA-363 — Rodeo: — — not read
- [x] ✅ **Node transforms (16 float32 per parent; column order, translation in elements 12 to 14)** — ECMA-363 — Rodeo: reads — the dice sample's model transforms are translations in 12 to 14, which fixes the order (the other reading places them in 3, 7 and 11 and gives a 4 unit smaller dice); the first parent is followed

### U3D materials, shaders and textures

Code: `readMaterial`, `readLit`, `readShading`, `materialFor` in `u3d.ts`

- [ ] 🟡 **Material resource (ambient, diffuse, specular, emissive, reflectivity, opacity)** — ECMA-363 §9.8.4 — Rodeo: reads — the diffuse colour and the opacity are used; ambient, specular, emissive and reflectivity are read past
- [ ] 🟡 **Shading modifier and lit texture shader** — ECMA-363 §9.7.5, §9.8.3 — Rodeo: reads — a shading's material is its first shader's lit shader's material; the other shader lists and the blend, alpha and channel fields are read past
- [ ] ⬜ **Texture declaration and image continuation** — ECMA-363 — Rodeo: — — counted as `texture`; no image is drawn
- [ ] ⬜ **Modifier chains for CLOD and shading modifiers' extra data (`ModifierCLOD` body)** — ECMA-363 — Rodeo: — — the CLOD modifier block is ignored; its body is not read

### U3D bit encoding

Code: `u3dBits.ts` (`U3dBits`, `U3dDecoder`); the base layer's faces are its only user

- [x] ✅ **Bit order (least significant bit first in each byte)** — ECMA-363 clause 10 — Rodeo: reads — checked on dice and OD30 (a wrong order gives noise, not a shape)
- [ ] 🟡 **Compressed integers (arithmetic decoder, static and dynamic histograms, escape values)** — ECMA-363 §10.4 — Rodeo: reads — the decoder is ralovich/u3d's, with its escape bug fixed (an escape's U32 is low U16 plus high U16 shifted by 16 bits; ralovich shifts by 8); the dynamic context used is the shading one; the other dynamic contexts belong to progressive records, not read
- [ ] 🟡 **Quantised floats (the progressive records' bit counts and ranges)** — ECMA-363 §5.3.3 InverseQuant — Rodeo: reads — `RV = P + (1 − 2S)·QPD·IQF` for positions with the declaration's position factor; normal and colour factors are not used
- [ ] ⬜ **Oct-encoded and crease-angle normals** — ECMA-363 — Rodeo: — — normals are read and not used, so this is not needed to draw

### PRC file structure

Code: `prc.ts` (stub; counts the stream as skipped, throws for bytes without the `PRC` magic)

- [ ] 🟡 **File header (`PRC` magic, minimal-read version, authoring version, file structure ID, application ID, file structure count, file structure descriptions, model file start and end offsets, uncompressed files)** — ISO 14739-1 (WD SC2N570 §6.1) — Rodeo: — — read in the draft; the header is uncompressed (little-endian 4-byte integers); not coded
- [ ] 🟡 **File structure descriptions and section offsets (header, globals, tree, tessellation, geometry, extra geometry)** — ISO 14739-1 (WD §6.1.2) — Rodeo: — — the offsets let each section be read alone, so the tessellation section can be read without the tree; not coded
- [ ] 🟡 **FileStructureHeader and Schema (version-changed entity types, skipped by token)** — ISO 14739-1 (WD §6.2.2, §6.3) — Rodeo: — — read in the draft; a schema lists the new fields of an entity type; not coded
- [ ] 🟡 **Compressed sections (flate, then a bit stream, MSB first, zero-padded at the end)** — ISO 14739-1 (WD §5.8, §10.1) — Rodeo: — — each section after the header is flate-compressed (`web/packages/codecs/src/flate.ts` inflates it); the bit stream's bits go most significant first (WD §11.3)
- [ ] ⬜ **Model file data (PRC_TYPE_ASM_ModelFile, product occurrences, part definitions, transforms)** — ISO 14739-1 (WD §7.3.3, §7.3.10, §7.3.11) — Rodeo: — — not read; the assembly placement would come from here

### PRC bit-stream types

Code: none yet (the algorithms are in the draft's §11)

- [ ] 🟡 **UncompressedUnsignedInteger (4 bytes, little-endian)** — ISO 14739-1 (WD §10.2.4) — Rodeo: — — read in the draft
- [ ] 🟡 **UnsignedInteger (flag bit, then 8 bits, repeated; the value's bytes least significant first)** — ISO 14739-1 (WD §11.10) — Rodeo: — — read in the draft; the reader is its inverse
- [ ] 🟡 **Integer (same chunks with a sign test)** — ISO 14739-1 (WD §11.11) — Rodeo: — — read in the draft
- [ ] 🟡 **IntegerWithVariableBitNumber and UnsignedIntegerWithVariableBitNumber (sign bit, then the bits most significant first)** — ISO 14739-1 (WD §11.12, §11.13) — Rodeo: — — read in the draft
- [ ] 🟡 **Double (the frequent-value table and the exponent code)** — ISO 14739-1 (WD §11.17, §11.18) — Rodeo: — — read in the draft's table form, but the table (sCodageOfFrequentDoubleOrExponent) was not transcribed; needed for uncompressed tessellation coordinates
- [ ] 🟡 **CharacterArray and ShortArray (flag, then Huffman or raw)** — ISO 14739-1 (WD §11.6, §11.7, §12.2) — Rodeo: — — read in the draft; the Huffman decoding (§12.2 and §12.3) is not yet written down here
- [ ] 🟡 **CompressedIntegerArray and CompressedIndiceArray (bit counts per entry, then the entries)** — ISO 14739-1 (WD §11.8, §11.9) — Rodeo: — — read in the draft
- [ ] 🟡 **String (a boolean, then a count and UTF-8 characters)** — ISO 14739-1 (WD §10.3.7, §11.4) — Rodeo: — — read in the draft

### PRC geometry

Code: none yet

- [ ] 🟡 **Tessellation, PRC_TYPE_TESS_3D (coordinates, normals, triangulated index array, wire indices, face tessellation data)** — ISO 14739-1 (WD §7.8.4, §7.8.5) — Rodeo: — — read in the draft: coordinates and normals are arrays of doubles, the triangulated indices are triples (each triangle is six indices: normal and point pairs, unless the normals are recalculated), faces follow in order; the uncompressed form is the drawable one for a first reader
- [ ] ⬜ **Tessellation, PRC_TYPE_TESS_Face and PRC_TYPE_TESS_3D_Wire (per-face used-entity flags, wires)** — ISO 14739-1 (WD §7.8.6, §7.8.7) — Rodeo: — — the face table is in the draft (§7.8.6 at its line 5150) and not transcribed
- [ ] ⬜ **Compressed tessellation, PRC_TYPE_TESS_3D_Compressed (quantised, traversed mesh, normal construction, texture and attribute structures)** — ISO 14739-1 (WD §7.8.9, §12) — Rodeo: — — the most common form in CAD exports; not read
- [ ] ⬜ **B-rep: topology (bodies, shells, faces, loops, coedges, edges, vertices)** — ISO 14739-1 — Rodeo: — — not read; a B-rep-only file comes in empty
- [ ] ⬜ **B-rep: surfaces and curves (plane, cylinder, cone, sphere, torus, NURBS, extrusion, revolution, offset)** — ISO 14739-1 — Rodeo: — — not read
- [ ] ⬜ **Graphics attributes (colours, line weights, materials, transparency)** — ISO 14739-1 (WD §7.5) — Rodeo: — — not read; parts come in uncoloured
- [ ] ⬜ **PMI (product manufacturing information: dimensions, tolerances, notes, markup)** — ISO 14739-1 (WD §7.7) — Rodeo: — — not read
- [ ] ⬜ **Views and lights** — ISO 14739-1 (WD §7.5.15 to §7.5.20, §7.5.20 camera) — Rodeo: — — not read

## Open questions

- Reader fixes (2026-12-09, with the Rust port; the 4 public samples read the same before and after): a symbol that would start past its block's last bit is refused ("the U3D block ends early"), since the decoder's position counts only bits it consumed and a valid stream never gets there, so a corrupt count cannot keep decoding zeros for minutes; modifier chains nested more than 8 deep are refused (the specification nests none); a face whose position is not in its mesh is refused with a message rather than a crash; a node's world transform walks its parents in a loop, not by recursion; a PDF's streams are found with format's `decodeLatin1`.
- No public PRC file with tessellation is in hand (2026-12-07 attempt: the SolidWorks NIST FTC assembly 3D PDF link failed mid-download (curl rc 56, the forum's error page); data.nist.gov's PDR returned 502; asymptote's own PRC output has an empty 11-byte tessellation section, so it cannot test tessellation). NIST's two model zips (NIST-FTC-CTC-PMI-CAD-models.zip and NIST-HTC-PMI-v2.zip, listed by their central directories without downloading) hold only the 2D definition PDFs, no 3D stream. The NIST and SolidWorks 3D PDF links were not downloadable here (the SolidWorks forum returned an HTML error page, and the NIST D2MI zip has no 3D PDFs). The 3D PDF Consortium's repository has only STEP files. Asymptote 3.16 (`asy -f prc`, from Homebrew) writes PRC files of its own making: their header and section layout were checked (below), but its surfaces go into the geometry section as B-rep, and the tessellation section is 11 bytes, so they cannot test tessellation. Confirmed on two such files: the header is `PRC`, u32 minimal-read 8137, u32 authoring 8137, a 16-byte structure ID, a 16-byte application ID (zero), u32 structure count, then per structure a 16-byte ID, a reserved u32 (0), a u32 section count (6) and six u32 section offsets (header, globals, tree, tessellation, geometry, extra geometry); then the model file's start and end offsets and a u32 count of uncompressed files. Sections after the header start with a zlib header (78 9c).
- ISO 32000-2 (PDF 2.0): whether U3D is still a valid 3D stream subtype there. The survey says PDF 2.0 does not use U3D, and PRC is used in its place; the section that defines 3D annotations was not checked.
- The U3D version year in VERSIONS.md (2005) differs from ECMA-363's 4th edition date (June 2007). Which edition Rodeo means to read is not decided.
- The base layer's positions are float32 in the file (the spec says the base mesh is not quantised); only one file with a base layer was checked against a shape, so the base decoding is confirmed by shape, not by a reference render.
- The U3D up axis: the spec prefers z up but does not require it; the reader sets `frame.yUp` false on that preference alone. Confirm with a file that says otherwise.
- Progressive pdf3d failure (update 5): stay-or-move predictions for faces that share a third position with a new face are ambiguous when two new faces share the same third (degenerate early meshes); the spec text is silent on which new face a face is matched to, and on whether 'before' in the winding is cyclic (cyclic matches box; linear breaks box). The spec does not define the counts 'Faces Using Split Position', 'Move Face Count' and 'Neighborhood Position Count'; they are read as derived from the mesh (the neighbourhood is the faces around the new position). The local third list includes earlier new faces of the same update (needed for box and pdf3d to reach update 4).
- U3D chain keys: chains are keyed by name, not by name and kind. The samples do not clash, but a file where a resource chain and a node chain share a name with another meaning would be read wrong.
- PRC 2008 draft vs ISO 14739-1:2014: the draft (SC2N570) is the only text read. Field widths and Double encoding in the final text may differ; the checks must use a real file.

## Next

1. A PRC file with tessellation (a CAD export: SolidWorks, Creo, Inventor, or NIST's PMI 3D PDFs). Then `prc.ts`: the header and section offsets (confirmed above), the bit-stream types (WD §11.10 to §11.13), the Double table (WD §11.17 and §11.18: the 2,077-row table is machine-readable in the draft text, rows `{VT_x, bits, value, DOUBLEWITHTWODWORDINTREE(upper, lower)}`), and the uncompressed `PRC_TYPE_TESS_3D` (WD §7.8.5), which draws.
2. PRC compressed tessellation (WD §7.8.9 and §12, lines `Mesh Traversal` through `BinaryTextureData`) and `PRC_TYPE_TESS_Face` (WD §7.8.6), so the tessellations most CAD exports write draw.
3. PRC tree (`PRC_TYPE_ASM_FileStructureTree`, WD §7.3.6, and the product occurrence transforms in §7.3.10), so the parts are placed as they are in the assembly.
4. U3D progressive: finish pdf3d.stream-11 (update 5 stay-or-move). Candidate causes are listed in Open questions. Its 3,464 positions and 6,940 faces are the oracle; the stream must end at the flush.
6. The Huffman decoding for PRC character and short arrays (WD §12.2, §12.3), needed by the compressed tessellation.
