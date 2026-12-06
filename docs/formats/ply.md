# PLY (.ply)

PLY (polygon file format) was made at Stanford in 1994 for 3D scanners and has become the common exchange form for point clouds and meshes (Blender, MeshLab, CloudCompare, Open3D and the scanners all read it). A file is a header of plain-text lines (`ply`, `format`, `comment`, `obj_info`, `element`, `property`, `end_header`) that declares the elements and their properties, then a body of the same records in ASCII or in binary (little or big endian). Properties are typed scalars or lists of scalars, so a file can add any property it likes. The format holds no units, no up axis and no layers. Its spec is the Stanford description, public and short.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.ply` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#ply-ply) has the import/export tick for the two forms Rodeo writes |
| Byte notes | none; the header grammar and the property types below are the byte map. The header is read as Latin-1 text up to 1 MiB |
| Rodeo code | read: `web/src/import/ply.ts` (`parsePly`), dispatched from `web/src/app/meshImport.ts`; write: `web/src/export/ply.ts` (`exportPly`) |
| Checks | `web/src/import/ply.check.ts` (round trip, a hand-written ASCII file with CRLF, a big-endian binary file with double positions, an extra element, a point cloud, bad faces; with `BLENDER` set, Blender imports the written files and exports its own, which are read back) |
| References | the Stanford PLY description (Greg Turk, 1994, public); the open-source readers in the survey (a compact PLY reader covering all three encodings, and the PLY loaders of VTK, Open3D, trimesh, meshio and three.js, from the open-source survey of 2026-12-05); [assimp](https://github.com/assimp/assimp) `code/AssetLib/Ply` (BSD-3-Clause, per the survey) |
| Test files | assimp's test models for PLY (public, listed in [VERSIONS.md](../VERSIONS.md#where-to-find-test-files)); files written by `exportPly`; the Stanford 3D Scanning Repository models (public) |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each form is told apart and what changed. PLY has one version number, 1.0; the body's encoding is the variant.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| PLY 1.0 ASCII | `format ascii 1.0` | the body as text: one line a record, values separated by white space | ✅ read and written (import ✅ and export ✅ in VERSIONS.md) |
| PLY 1.0 binary little endian | `format binary_little_endian 1.0` | the body as binary records in little-endian byte order; the writer's form | ✅ read and written (default) |
| PLY 1.0 binary big endian | `format binary_big_endian 1.0` | the same binary records, big-endian; the header is the same apart from the format word | 🟡 read (a hand-written file in the check); not written (`exportPly` refuses it); not listed in VERSIONS.md |
| any other version | `format … 2.0` or a version other than 1 | not known to the format's description here | refused ("it is PLY version X; only 1.0 is read") |

## Ledger

Every part of the file, from the outside in. One line per part. Elements the reader does not use are read past by their property types and counted in `skipped`.

### Header

Code: `web/src/import/ply.ts` (`readHeader`)

- [x] ✅ **Magic line `ply`** — all — Rodeo: reads — the file must start with `ply` and a line end (LF or CRLF), else refused ("it isn't a PLY file")
- [x] ✅ **format line (ascii, binary_little_endian, binary_big_endian; version 1.0)** — all — Rodeo: reads — the format word picks the body's encoding; the version number must be 1 (`Number(…) === 1`), else refused; any other word refused ("it has an unknown format")
- [ ] 🟡 **comment and obj_info lines** — all — Rodeo: — — ignored, not kept; a comment holds no geometry (the writer's comment says "Rodeo 3D model, metres, z up", which is not read back as units)
- [ ] 🟡 **element line (name, count)** — all — Rodeo: reads — count is a whole number ≥ 0 (else refused "bad element line"); the elements are kept in file order; `vertex` and the first element with a vertex index list are used, others are read past
- [ ] 🟡 **property line, scalar (type, name)** — all — Rodeo: reads — types `char`, `uchar`, `short`, `ushort`, `int`, `uint`, `float`, `double` and the `int8`…`float64` aliases; an unknown type refused ("it has an unknown property")
- [ ] 🟡 **property line, list (count type, item type, name)** — all — Rodeo: reads — a list length that is negative or not a whole number is refused; the list's items are read with the item type
- [ ] 🟡 **end_header line** — all — Rodeo: reads — the first `end_header` line ending in a newline ends the header; a file whose `end_header` is not followed by a newline is refused ("it has no end_header line"); a header past 1 MiB is not searched
- [ ] ⬜ **obj_info (free-form lines)** — all — Rodeo: — — ignored, as the comment is

### Body: vertex element

Code: `web/src/import/ply.ts` (`readVertices`, `SLOT`)

- [ ] 🟡 **vertex x, y, z (any numeric scalar type)** — all — Rodeo: reads — the three positions in the file's units and axes; float, double, and the integer types (read as their values); a vertex element without all three refused ("it has no x, y and z vertex positions")
- [ ] 🟡 **vertex red, green, blue (or r, g, b), any numeric scalar type** — all — Rodeo: reads — uchar and other integer types divided by 255, float types taken as they are; each clamped to 0..1. Colour needs all three present, and is kept only when the file has faces
- [ ] ⬜ **vertex alpha (alpha, a)** — all — Rodeo: — — not read; no part takes an opacity from it
- [ ] ⬜ **vertex nx, ny, nz (normal)** — all — Rodeo: — — not read; shading is not taken from the file
- [ ] ⬜ **vertex texture coordinates (s, t; u, v; texture_u, texture_v; texcoord lists)** — all — Rodeo: — — not read; no texture comes in
- [ ] 🟠 **other vertex properties (quality, confidence, radius, label, and any others)** — all — Rodeo: — — located by their type and read past; contents not used. Any list-valued vertex property is read past as a list
- [ ] 🟡 **Vertex count (the element's count)** — all — Rodeo: reads — the number of vertices the faces may index; a face index outside it makes the face a bad face
- [ ] 🟡 **Colour grouped into parts** — all — Rodeo: reads — Rodeo's own rule, not the format's: each face's colour is its first corner's; the 16 fullest 4 × 4 × 4 colour cells are parts (named "name 1", "name 2" when more than one), the rest join the nearest mean colour

### Body: face element

Code: `web/src/import/ply.ts` (`readFaces`, `indexOf`, `parsePly`)

- [ ] 🟡 **face element with a `vertex_indices` (or `vertex_index`) list** — all — Rodeo: reads — the first element with such a list; each record's list of indices (any length, triangles and polygons alike); faces with fewer than three corners, a repeated corner, an index out of range or a non-finite position are bad faces, counted in `skipped`
- [ ] 🟠 **other face properties (flags, material_index, texcoord and other lists)** — all — Rodeo: — — located by type and read past; contents not used (a per-face colour in red, green, blue is not read)
- [ ] 🟠 **a second element with an index list** — all — Rodeo: — — not used; read past by its types and counted in `skipped` under its element name
- [ ] ⬜ **edge element (vertex1, vertex2 and other properties)** — all — Rodeo: — — counted in `skipped` by name ("edge"); not read as lines
- [ ] ⬜ **material element, and other elements (tristrips, camera, and the rest)** — all — Rodeo: — — counted in `skipped` by name, contents not read

### Body: encodings

Code: `web/src/import/ply.ts` (`asciiValues`, `binaryValues`)

- [x] ✅ **ASCII body (numbers separated by any white space)** — ascii — Rodeo: reads — every token is read as a number in order; a token that is not a number, or running out of tokens, is refused ("it has a value that isn't a number", "it ends before all its values"); CRLF handled (ply.check.ts)
- [x] ✅ **Binary little endian body** — binary_little_endian — Rodeo: reads — each value by its type's size, in the header's order; running out of bytes refused ("it ends before all its values"); the round trip and the Blender import check it
- [ ] 🟡 **Binary big endian body** — binary_big_endian — Rodeo: reads — the same reader with big-endian byte order; checked only with a hand-written file (double positions, an extra element); no file from another program read
- [ ] 🟡 **Bytes after the last record** — all — Rodeo: — — ignored, not counted

### Writer (export/ply.ts)

Code: `web/src/export/ply.ts` (`exportPly`)

- [x] ✅ **Header: `ply`, `format binary_little_endian 1.0` or `format ascii 1.0`, comment, vertex element (x, y, z float; red, green, blue uchar), face element (`property list uchar int vertex_indices`), end_header** — all — writes — the comment reads "Rodeo 3D model, metres, z up"
- [x] ✅ **Binary vertex records (15 bytes: three float32, three uchar)** — binary_little_endian — writes — positions in metres, z up; colours as bytes from the piece's colour
- [x] ✅ **Binary face records (13 bytes: count 3 as uchar, three int32 indices)** — binary_little_endian — writes — one triangle each; squashed triangles left out; a piece's vertices shared where their positions are the same
- [ ] 🟡 **ASCII records: a line a vertex, a line a face (`3 a b c`)** — ascii — writes — floats as the nearest float32 values, colours as 0..255 bytes; read back by the round trip check
- [ ] ⬜ **Normals, texture coordinates, alpha, per-face colour, edges, big endian** — all — writes — none written (`exportPly` refuses `big-endian` with "Rodeo doesn't write PLY big-endian")

## Open questions

- **Which face element.** The reader takes the first element with a vertex index list. A file with a second face-like element (quads in one, triangles in another) reads only the first. Not seen in a file.
- **Colour parts are Rodeo's invention.** The 16-part colour split is not in the format; a file with per-object colour and a file with per-face colour both come in as colour cells. Whether the cells match what the scanner or Blender meant was not checked.
- **History.** The text and binary forms became a choice on export in ca50a962 (2026-11-29); the reader is unchanged since the first public release (791a4a14).
- **Units and axes.** PLY has none. The import asks (metres, z up at first, per meshImport.ts); the writer says metres, z up in a comment that the reader does not read.
- **Alpha and per-face colour** are ignored. Blender's and MeshLab's exports often carry them, so a coloured file may come in in one colour.
- **Big endian** was checked with one hand-written file. Whether a real big-endian file from a scanner reads the same was not checked.
- **Header limit.** A header longer than 1 MiB is refused as having no `end_header`; not seen in a file.

## Next

1. Read vertex normals (`nx`, `ny`, `nz`) into the part for shading, so a scanned mesh keeps its smoothing. Moves the normal line to 🟡.
2. Read vertex alpha into a part's `opacity`, and per-face red, green and blue as the face colour. Moves the alpha and per-face colour lines to 🟡.
3. Read texture coordinates (`s`/`t`, `u`/`v`, `texture_u`/`texture_v`) into a part's `uvs`, and the texture when the file names one. Moves the texture lines to 🟡.
4. Read the `edge` element as lines in the tree (`MeshLine`), so a wireframe-only file comes in as edges. Moves the edge line to 🟡.
5. Check a big-endian file from a scanner or from Blender's exporter, and move the big-endian line to ✅ or to Open questions with the file's source.
6. Write normals and alpha in the exporter, so Rodeo's PLY files open with their shading in MeshLab and Blender. Moves the writer's normals and alpha lines to 🟡.
