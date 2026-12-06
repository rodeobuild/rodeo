# U3D and PRC (3D in PDF)

U3D (Universal 3D) and PRC are the two 3D stream formats a PDF can carry, so a model can be turned and inspected inside the page. U3D is an Ecma standard (ECMA-363, free): a binary file of blocks with a compressed mesh (CLOD, continuous level of detail), lines, points, shaders and textures. PRC is ISO 14739-1 (paid): a binary, bit-packed format for B-rep solids, tessellations and product manufacturing information (PMI), which CAD programs export into PDFs. Both sit inside a PDF's 3D annotation, see [pdf.md](pdf.md). Rodeo does not read either: the PDF reader leaves 3D annotations alone.

| | |
|---|---|
| Kind | page |
| Extensions | `.u3d` (a file on its own, rare); `.prc` (a file on its own, rare). Inside a PDF they are streams, not files |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#3d-pdf-u3d-prc) has one row each: U3D (ECMA-363) and PRC (ISO 14739) |
| Byte notes | none yet. ECMA-363 (free from Ecma) and ISO 14739-1 (paid) are the byte sources; the survey could not read the ISO text |
| Rodeo code | none yet. [pdf.md](pdf.md) has the line for 3D annotations, not read |
| Checks | none yet |
| References | ECMA-363 4th edition, June 2007 (free). ISO 14739-1:2014 (paid). Open source from the survey: ralovich/u3d (MIT, Rust; a U3D reader with a status list; its C API is unfinished), dns-0/igz_pdf3d and alexcool-project/mesh2u3d (U3D writers; no licence: facts only), XenonofArcticus/libPRC (licence NOASSERTION; PRC writer, old), vectorgraphics/asymptote (GPL-3.0; a PRC writer: facts only, nothing copied), moethu/SharpPRC (LGPL-3.0; a small PRC writer) |
| Test files | none checked yet. The 3D PDF Consortium's interoperability repository (3D-PDF-Consortium/3DPDF-IF-Epic-1, MIT per the survey) may hold samples; its contents were not read |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

U3D files start with the `U3D` magic and a version field; PRC files start with the `PRC` magic and a version number (the survey gives 10001 for ISO 14739-1:2014, not read from the standard here). The PDF side marks the stream with its subtype.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| U3D, ECMA-363 (VERSIONS.md: 2005) | `U3D` magic in the file header; the survey gives the 4th edition as June 2007 | the standard's editions; the survey lists the 4th edition, and no later one exists; VERSIONS.md's year (2005) differs from the 4th edition's date | ⬜ not read |
| PRC, ISO 14739-1 (2014) | `PRC` magic and a version number (10001 in the survey) | the first edition; a second edition was in draft in the survey's notes; the changes are not read here | ⬜ not read |

## Ledger

Layouts are from the two standards as recalled. Block and section names are the ones the standards use; their numeric codes, field widths and bit counts must be read from the standards before a decoder is built.

### PDF 3D stream and annotation

Code: none yet

- [ ] ⬜ **3D annotation (`/Subtype /3D`) on a page** — PDF 1.6 on — Rodeo: — — the annotation that shows the model; not read (see [pdf.md](pdf.md), the 3D annotations line)
- [ ] ⬜ **3D stream (`/Subtype /U3D` or `/Subtype /PRC`)** — PDF 1.6 on — Rodeo: — — the stream holding the model; the subtype says which format it is inside
- [ ] ⬜ **3D view dictionaries (`/3DV`, `/3DA` activation, the views' camera and background)** — PDF 1.6 on — Rodeo: — — the views a file offers and when the model loads; not read
- [ ] ⬜ **PDF 2.0 3D streams** — PDF 2.0 on — Rodeo: — — ISO 32000-2 keeps 3D annotations; whether it still lists U3D is in dispute (see Open questions)

### U3D file header and blocks

Code: none yet

- [ ] ⬜ **File header (`U3D` magic, format version, profile identifier, declaration block size, file size)** — ECMA-363 — Rodeo: — — the first bytes of a U3D file; the field order and widths are from memory
- [ ] ⬜ **Block header (block type, data size, metadata size)** — ECMA-363 — Rodeo: — — each block starts with its type and its two sizes; the block's data follows, then metadata
- [ ] ⬜ **Declaration blocks** — ECMA-363 — Rodeo: — — resource declarations: the CLOD mesh, line set, point set, texture, light, view, shading and modifier declarations, each with its own block type
- [ ] ⬜ **Continuation blocks** — ECMA-363 — Rodeo: — — the data for a declaration, split across blocks (mesh resolution updates, texture images)
- [ ] ⬜ **Node blocks (group, model, light, view)** — ECMA-363 — Rodeo: — — the scene graph: each node's name, parent and transform, and the model node that places a mesh

### U3D geometry

Code: none yet

- [ ] ⬜ **CLOD mesh declaration** — ECMA-363 — Rodeo: — — the mesh's bounds, its material and its resolution data (the base mesh's counts and its vertex attributes)
- [ ] ⬜ **CLOD mesh base layer (positions, normals, diffuse colour, texture coordinates)** — ECMA-363 — Rodeo: — — the coarsest mesh: quantized positions and the face list (triangle indexes), decoded with the bit-encoding below
- [ ] ⬜ **CLOD resolution updates (progressive vertex splits)** — ECMA-363 — Rodeo: — — the records that add vertices and faces to raise the level of detail; not read
- [ ] ⬜ **Line set declaration and continuation** — ECMA-363 — Rodeo: — — polylines with their own material; not read
- [ ] ⬜ **Point set declaration and continuation** — ECMA-363 — Rodeo: — — points with their positions and colours; not read

### U3D materials, shaders and textures

Code: none yet

- [ ] ⬜ **Material resource (ambient, diffuse, specular, emissive, reflectivity, opacity)** — ECMA-363 — Rodeo: — — the colours and shine a mesh's material gives; each entry is a float
- [ ] ⬜ **Shading and shader declarations (lit texture shader, shading modifier)** — ECMA-363 — Rodeo: — — which material and texture layers a shader combines; not read
- [ ] ⬜ **Texture declaration and image continuation** — ECMA-363 — Rodeo: — — an image in a PNG or JPEG form inside the block, with its size and format; not read
- [ ] ⬜ **Modifier chains (`Modifier` blocks: `Light`, `View`, `Shading`)** — ECMA-363 — Rodeo: — — a chain that changes a node in the scene; not read

### U3D bit encoding

Code: none yet

- [ ] ⬜ **Quantized floats (bits per value, a range per attribute)** — ECMA-363 — Rodeo: — — positions and normals are stored as integers scaled between a stated minimum and maximum; the bit counts are in the block data
- [ ] ⬜ **Compressed integers (prediction and variable bit count)** — ECMA-363 — Rodeo: — — integers coded in as few bits as the value needs; the prediction rule is in the standard
- [ ] ⬜ **Bit order and the 32-bit word layout** — ECMA-363 — Rodeo: — — from memory, values are read least significant bit first from little-endian words; the standard names the exact order, and it is not checked here

### PRC file structure

Code: none yet

- [ ] ⬜ **File header (`PRC` magic, version, number of file structures, identifiers)** — ISO 14739-1 — Rodeo: — — the start of a PRC stream; the version number is the survey's 10001; the fields and widths are not read
- [ ] ⬜ **File structure table (sections with their offsets and lengths)** — ISO 14739-1 — Rodeo: — — the table that finds each section of the stream; not read
- [ ] ⬜ **Global data (the file's own UUIDs, units, the tree's root)** — ISO 14739-1 — Rodeo: — — the file's identity and units; not read
- [ ] ⬜ **Model file data: product occurrences and parts** — ISO 14739-1 — Rodeo: — — the assembly tree: each occurrence with its transform and the part it places; not read
- [ ] ⬜ **Compressed bit stream (variable-length integers, quantized floats, bit-packed records)** — ISO 14739-1 — Rodeo: — — every section is bit-packed; the field codes are in the standard, not read

### PRC geometry

Code: none yet

- [ ] ⬜ **B-rep: topology (bodies, shells, faces, loops, coedges, edges, vertices)** — ISO 14739-1 — Rodeo: — — the solid's boundary structure; not read
- [ ] ⬜ **B-rep: surfaces and curves (plane, cylinder, cone, sphere, torus, NURBS, extrusion, revolution, offset)** — ISO 14739-1 — Rodeo: — — the geometry of each face and edge; not read
- [ ] ⬜ **Tessellation (coordinates, normals, triangulated faces, wire edges, texture coordinates)** — ISO 14739-1 — Rodeo: — — a triangle mesh of the B-rep for drawing; this is the part a 3D PDF viewer draws; not read
- [ ] ⬜ **Graphics attributes (colours, line weights, materials, transparency)** — ISO 14739-1 — Rodeo: — — the look of each part; not read
- [ ] ⬜ **PMI (product manufacturing information: dimensions, tolerances, notes, markup)** — ISO 14739-1 — Rodeo: — — text and dimension annotations a model carries; not read
- [ ] ⬜ **Views and lights** — ISO 14739-1 — Rodeo: — — the stored views and the lights a file defines; not read

## Open questions

- ISO 32000-2 (PDF 2.0): whether U3D is still a valid 3D stream subtype there. The survey says PDF 2.0 does not use U3D, and PRC is used in its place; the section that defines 3D annotations was not checked. pdf.md has the 3D annotation line at 1.6 on without a PDF 2.0 note.
- The U3D version year in VERSIONS.md (2005) differs from the survey's 4th edition date (June 2007). Which edition Rodeo means to read is not decided.
- The PRC version number 10001 comes from the survey and was not read from ISO 14739-1.
- Neither standard's text was read; every field width and block code above is from memory. The survey's ralovich/u3d reader lists its own partial coverage, which is the only check available without the text.

## Next

1. Read a PDF's 3D annotation and its stream's subtype and length (ties to the 3D annotation line in pdf.md), with no decoding, to count how many 3D streams a file holds.
2. U3D file header and block headers (lines `File header`, `Block header`), so the blocks are walked, each with its type and size.
3. U3D CLOD base mesh with the bit encoding (lines `CLOD mesh base layer`, `Quantized floats`, `Compressed integers`), which draws the mesh.
4. U3D material and texture (lines `Material resource`, `Texture declaration`), so the surface takes its colour.
5. PRC file header and file structure table (lines `File structure table`, `Compressed bit stream`).
6. PRC tessellation (line `Tessellation`), since it is the drawable part; B-rep geometry after that.
