# PLY (.ply)

PLY (polygon file format) was made at Stanford in 1994 for 3D scanners and has become the common exchange form for point clouds and meshes (Blender, MeshLab, CloudCompare, Open3D and the scanners all read it). A file is a header of plain-text lines (`ply`, `format`, `comment`, `obj_info`, `element`, `property`, `end_header`) that declares the elements and their properties, then a body of the same records in ASCII or in binary (little or big endian). Properties are typed scalars or lists of scalars, so a file can add any property it likes. The format holds no units, no up axis and no layers. Its spec is the Stanford description, public and short.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.ply` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#ply-ply) has the import/export tick for the two forms Rodeo writes |
| Byte notes | none; the header grammar and the property types below are the byte map. The header is read as Latin-1 text up to 1 MiB |
| Rodeo code | read: `web/packages/ply/src/read.ts` (`parsePly`), dispatched from `web/src/app/meshImport.ts`; write: `web/packages/ply/src/write.ts` (`exportPly`); the package `@rodeo.build/ply` ([web/packages/ply](../../web/packages/ply)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); also in Rust (`web/packages/ply/rust`, step for step, built to `ply.wasm`, 2026-12-09), which the editor and the converter fetch the first time a PLY file is read; the writer too (2026-12-09, write.rs: op 1 takes each piece's Float32Array, op 2 since 2026-12-14 the model flat (`plyFlat`: every piece's floats in one Float32Array, or a list of each one's where pieces average 4,096 numbers or more, and a Float64Array of each piece's float count and colour bytes), the same bytes; exportPly routes op 2 behind `moduleWritesPly` (2026-12-14): binary from 20,000 numbers on a module nothing has warmed and from 90 once warm or hot (op 1's binary was routed at every size, and lost a tiny model's first call, 1.3 ms against 0.2); the text from 20,000 numbers unwarmed and 27 (three triangles) warm or hot, in pieces of any size (was 100,000, 20,000 warm and 8 triangles a piece, then 30,000, 180 and 4 triangles a piece until rodeo-format's push_num printed numbers faster than V8, 2026-12-14). The module warms when File › Export opens and while Export PLY asks (`web/src/app/formatWarm.ts`). write.rs since: one corner table for every piece (open addressing, stamped per piece) instead of a HashMap made per piece, vertices kept as float32 and faces as u32, integers written by their own digits, the file written straight into the module's answer, and the loops in blocks of 768 triangles so V8's optimised code takes over within one first call. Pieces of one or two triangles go to the module as text too since push_num prints a float32's shortest text about nine times faster than V8 (2026-12-14)), which the editor's export, the agents' export and the converter hand over (a NaN coordinate is written as the canonical quiet NaN, 7fc00000, in both) |
| Checks | 2026-12-28 three tolerant readings (a magic line with trailing blanks, x and y alone at z 0, a vertex list its lines do not hold read as empty, and the vertex list not taken for a face list): `web/packages/ply/src/plyTolerant.check.ts`, TypeScript and ply.wasm; 2026-12-27 intensity kept on a point cloud with no colours: `web/packages/ply/src/plyIntensity.check.ts` (a float 0 to 1 by 65535, a byte by 255, a value past its type's full one or under 0 to the cloud's own range, a coloured cloud with none; ply.wasm and the TypeScript give the same cloud); `web/packages/ply/src/ply.check.ts` (round trip, a hand-written ASCII file with CRLF, a big-endian binary file with double positions, an extra element, a point cloud, bad faces; with `BLENDER` set, Blender imports the written files and exports its own, which are read back); `web/packages/ply/src/plyWasm.check.ts` (2026-12-09): `ply.wasm` against read.ts, the same model or error to the bit, on the check's files, thousands of made-up ASCII and binary files whole, cut and changed, the public samples, a binary PLY of 40,000 faces (read.ts 61 ms, ply.wasm 20 ms), an ASCII one (57 ms, 29 ms) and a cloud of 250,000 points (42 ms, 34 ms); `web/packages/ply/src/plyWriteWasm.check.ts` (2026-12-09) compares exportPly's bytes with the TypeScript to the bit, every version, on seeded made-up models, the public samples read back and a million-triangle grid (3,027 comparisons); `web/packages/ply/src/plyExportRoute.check.ts` (2026-12-14): the ASCII gate, fresh-process first calls and warm batches, 13 made-up models either side of the gate, the routed text equal to the TypeScript's, a routed input that loses warm or first call fails; rewritten 2026-12-14 later: both forms, 23 made-up models each of 1 to 333,334 triangles in pieces of 1 triangle to one piece, each first call the median of three fresh plain-node processes in four states (unwarmed, compiled, reused, warmed), no tolerance: 46 pass; `plyWriteWasm.check.ts` compares op 2 with op 1 and exportPly on every made-up model, sample and the million-triangle grid, and hands back flat models that do not add up |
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

Code: `web/packages/ply/src/read.ts` (`readHeader`)

- [x] ✅ **Magic line `ply`** — all — Rodeo: reads — the file must start with `ply` and a line end (LF or CRLF), else refused ("it isn't a PLY file")
- [x] ✅ **format line (ascii, binary_little_endian, binary_big_endian; version 1.0)** — all — Rodeo: reads — the format word picks the body's encoding; the version number must be 1 (`Number(…) === 1`), else refused; any other word refused ("it has an unknown format")
- [ ] 🟡 **comment and obj_info lines** — all — Rodeo: — — ignored, not kept, except `comment TextureFile <name>` (MeshLab's), the picture the texture coordinates map; the writer's comment says "Rodeo 3D model, metres, z up", which is not read back as units
- [ ] 🟡 **element line (name, count)** — all — Rodeo: reads — count is a whole number ≥ 0 (else refused "bad element line"); the elements are kept in file order; `vertex` and the first element with a vertex index list are used, others are read past
- [ ] 🟡 **property line, scalar (type, name)** — all — Rodeo: reads — types `char`, `uchar`, `short`, `ushort`, `int`, `uint`, `float`, `double` and the `int8`…`float64` aliases; an unknown type refused ("it has an unknown property")
- [ ] 🟡 **property line, list (count type, item type, name)** — all — Rodeo: reads — a list length that is negative or not a whole number is refused; the list's items are read with the item type
- [ ] 🟡 **end_header line** — all — Rodeo: reads — the first `end_header` line ending in a newline ends the header; a file whose `end_header` is not followed by a newline is refused ("it has no end_header line"); a header past 1 MiB is not searched
- [ ] ⬜ **obj_info (free-form lines)** — all — Rodeo: — — ignored, as the comment is

### Body: vertex element

Code: `web/packages/ply/src/read.ts` (`readVertices`, `SLOT`)

- [ ] 🟡 **vertex x, y, z (any numeric scalar type)** — all — Rodeo: reads — the three positions in the file's units and axes; float, double, and the integer types (read as their values); a vertex element without all three refused ("it has no x, y and z vertex positions")
- [ ] 🟡 **vertex red, green, blue (or r, g, b), any numeric scalar type** — all — Rodeo: reads — uchar and other integer types divided by 255, float types taken as they are; each clamped to 0..1. Colour needs all three present, and is kept only when the file has faces
- [ ] 🟡 **vertex alpha (alpha, a)** — all — Rodeo: reads — divided by its type's full value (255 for uchar, 1 for float) and clamped; a face takes its first corner's, and a colour part's opacity is its faces' mean alpha when under 1 (`byColour`); a file with alpha and no colour comes in grey at that opacity. Checked on built files only
- [ ] 🟠 **vertex nx, ny, nz (normal)** — all — Rodeo: — — read past: a MeshPart has no normals (`web/src/import/mesh.ts`), so Rodeo shades by its own face normals; taking them needs a normals field on MeshPart and in the 3D builder
- [ ] 🟡 **vertex texture coordinates (s, t; u, v; texture_u, texture_v; texture_s, texture_t)** — all — Rodeo: reads — a corner's u and v, as fractions of the picture up from its lower left (OpenGL's way, as MeshLab writes); used when the picture a `comment TextureFile` names comes with the file (picked or dropped beside it), else the faces come in untextured and the message says which picture to pick. Checked on built files only
- [ ] 🟠 **other vertex properties (quality, confidence, radius, label, and any others)** — all — Rodeo: — — located by their type and read past; contents not used. Any list-valued vertex property is read past as a list
- [ ] 🟡 **Vertex count (the element's count)** — all — Rodeo: reads — the number of vertices the faces may index; a face index outside it makes the face a bad face
- [ ] 🟡 **A file of vertices and no faces or edges (a point cloud)** — all — Rodeo: reads — since 2026-12-21 one point cloud (tree `clouds`, tag "Points") with the vertices' colours, which comes in as one point-cloud object ([rodeo.md](rodeo.md)); every vertex kept up to 40,000,000 (`CLOUD_POINTS_MAX`), past it 1 in n and the message says so. Before, at most 100,000 3D loci without colour. Checked on built files, among them a 250,001-point binary cloud now kept whole; the Rust reader (`ply.wasm`) the same (`plyWasm.check.ts`)
- [ ] 🟡 **Colour grouped into parts** — all — Rodeo: reads — Rodeo's own rule, not the format's: each face's colour is its first corner's; the 16 fullest 4 × 4 × 4 colour cells are parts (named "name 1", "name 2" when more than one), the rest join the nearest mean colour

### Body: face element

Code: `web/packages/ply/src/read.ts` (`readFaces`, `indexOf`, `parsePly`)

- [ ] 🟡 **face element with a `vertex_indices` (or `vertex_index`) list** — all — Rodeo: reads — the first element with such a list; each record's list of indices (any length, triangles and polygons alike); faces with fewer than three corners, a repeated corner, an index out of range or a non-finite position are bad faces, counted in `skipped`
- [ ] 🟡 **face red, green, blue, alpha and the `texcoord` list** — all — Rodeo: reads — a face's own colour wins over its first corner's (all three channels needed), its alpha likewise; a `texcoord` (or `texture_coordinates`) list of u, v a corner wins over the vertices' u and v. Checked on built files only
- [ ] 🟠 **other face properties (flags, material_index, quality and other lists)** — all — Rodeo: — — located by type and read past; contents not used
- [ ] 🟠 **a second element with an index list** — all — Rodeo: — — not used; read past by its types and counted in `skipped` under its element name
- [ ] 🟡 **edge element (vertex1, vertex2 and other properties)** — all — Rodeo: reads — each edge is a line (`MeshLine`) in the tree's top; an edge with an end that is not a vertex, or both ends the same, is counted as "bad edge"; an edge's red, green and blue are read past. Checked on built files only
- [ ] ⬜ **material element, and other elements (tristrips, camera, and the rest)** — all — Rodeo: — — counted in `skipped` by name, contents not read

### Body: encodings

Code: `web/packages/ply/src/read.ts` (`asciiValues`, `binaryValues`)

- [x] ✅ **ASCII body (numbers separated by any white space)** — ascii — Rodeo: reads — every token is read as a number in order; a token that is not a number, or running out of tokens, is refused ("it has a value that isn't a number", "it ends before all its values"); CRLF handled (ply.check.ts)
- [x] ✅ **Binary little endian body** — binary_little_endian — Rodeo: reads — each value by its type's size, in the header's order; running out of bytes refused ("it ends before all its values"); the round trip and the Blender import check it
- [ ] 🟡 **Binary big endian body** — binary_big_endian — Rodeo: reads — the same reader with big-endian byte order; checked only with a hand-written file (double positions, an extra element); no file from another program read
- [ ] 🟡 **Bytes after the last record** — all — Rodeo: — — ignored, not counted

### Writer (web/packages/ply/src/write.ts)

Code: `web/packages/ply/src/write.ts` (`exportPly`)

- [x] ✅ **Header: `ply`, `format binary_little_endian 1.0` or `format ascii 1.0`, comment, vertex element (x, y, z float; red, green, blue uchar), face element (`property list uchar int vertex_indices`), end_header** — all — writes — the comment reads "Rodeo 3D model, metres, z up"
- [x] ✅ **Binary vertex records (15 bytes: three float32, three uchar)** — binary_little_endian — writes — positions in metres, z up; colours as bytes from the piece's colour
- [x] ✅ **Binary face records (13 bytes: count 3 as uchar, three int32 indices)** — binary_little_endian — writes — one triangle each; squashed triangles left out; a piece's vertices shared where their positions are the same
- [ ] 🟡 **ASCII records: a line a vertex, a line a face (`3 a b c`)** — ascii — writes — floats as the nearest float32 values, colours as 0..255 bytes; read back by the round trip check
- [ ] 🟡 **A drawing's point clouds as vertices** — binary_little_endian, ascii — writes — since 2026-12-21 each point-cloud object's points follow the meshes' vertices, which no face uses, in metres and in their colours (white for a cloud without); a model with points goes to `ply.wasm` operation 4 (`web/packages/ply/rust/src/write.rs`, one block of 131,072 points a call: binary blocks go straight into the file, allocated once; ASCII blocks are joined) from 10,000 points for a model of clouds alone, else TypeScript (a model with meshes is always TypeScript). At 10,000,000 points, binary peak 391 MB module against 390 MB TypeScript (53 ms against 131); ASCII 1,342 MB against 1,538 MB (1.2 s against 4.4 s). The check: `web/packages/ply/src/plyWriteWasm.check.ts` (240 seeded models with clouds, binary and ASCII, NaN and infinite positions, 0 differ; a million-point cloud, same bytes). Checked by `ply.check.ts` (header counts, positions from each cloud's origin, colours) and by the converter: a 200,000-point LAS to PLY and back to LAS
- [ ] ⬜ **Normals, texture coordinates, alpha, per-face colour, edges, big endian** — all — writes — none written (`exportPly` refuses `big-endian` with "Rodeo doesn't write PLY big-endian")

## Open questions

- Blender 2.77's vertex element declares `property list uchar uint vertex_indices` (issue #4866) and its lines hold no list: read as empty lists, with a warning, so the 24 vertices of `PLY/issue623.ply` come in as a point cloud with no faces (assimp reads the same 24 vertices and no faces). A list the lines do hold is read as a list. Not decided: whether a file with a vertex list on some lines and not others is read per line (it is read per line now, by the same rule).
- PDAL's `ply/sized_dims.ply` has x, y, and no z: read at z 0 with a warning (assimp reads it the same way, z 0). Its int8, uint16, int32 and float64 properties read by their types.
- PDAL's `ply/simple_text.ply` starts "ply " with a blank before the line end; read as the magic (assimp too). Other header words with trailing blanks are read as before.

- Reader fixes (2026-12-09, with the Rust port): the header is read with format's `decodeLatin1`; the vertex arrays are made no longer than the file (a vertex takes at least a byte), so a made-up count is refused where the values run out instead of being allocated first; an element with no properties is not looped over however many items it counts; and the skipped kinds, named by the file's elements, are counted in a Map, so an element named `__proto__` is a kind of its own.
- **Which face element.** The reader takes the first element with a vertex index list. A file with a second face-like element (quads in one, triangles in another) reads only the first. Not seen in a file.
- **Colour parts are Rodeo's invention.** The 16-part colour split is not in the format; a file with per-object colour and a file with per-face colour both come in as colour cells. Whether the cells match what the scanner or Blender meant was not checked.
- **History.** The text and binary forms became a choice on export in ca50a962 (2026-11-29); the reader is unchanged since the first public release (791a4a14).
- **Units and axes.** PLY has none. The import asks (metres, z up at first, per meshImport.ts); the writer says metres, z up in a comment that the reader does not read.
- **Alpha and per-face colour** are read (a part's opacity, a face's own colour), checked on built files; no public file with them has been tried yet.
- **Big endian** was checked with one hand-written file. Whether a real big-endian file from a scanner reads the same was not checked.
- **A small scan in 3D.** Open3D's public `fragment.ply` (196,133 points, metres, a PCL export with normals, curvature and a camera element) comes in as 98,067 points (1 in 2) and its plan view is right, but the 3D view opened zoomed onto a single point (25,120%); the E57 bunny fits. Whether 3D fit counts points, or a point's marker is sized for bigger models, is not checked.
- **Header limit.** A header longer than 1 MiB is refused as having no `end_header`; not seen in a file.

## Next

1. Check a big-endian file from a scanner (the Stanford repository's) or from Blender's exporter, and move the big-endian line to ✅ or to Open questions with the file's source.
2. Check alpha, per-face colour, texture coordinates and edges against public files (MeshLab's textured exports, CloudCompare's coloured clouds), so those lines can move from built files to real ones.
3. Write normals and alpha in the exporter, so Rodeo's PLY files open with their shading in MeshLab and Blender. Moves the writer's normals and alpha lines to 🟡.
4. Write a cloud's intensity back as a `scalar_intensity` property, as CloudCompare writes it. Reading is done 2026-12-27 (`intensity`, `scalar_Intensity` or `reflectance` on a vertex-only file with no colours comes in as the cloud's 0 to 65535 intensity, as E57 keeps it; no public PLY with intensity was found locally, so the check is made up).
5. Read vertex normals once MeshPart has a normals field (core work), so a scanned mesh keeps its smoothing.
6. Route the text of pieces of one or two triangles: they lose only on printing floats (push_num in the format crate, Ryu with 128-bit products as library calls on wasm32, about 70% of the module's time there); a faster printer there would win them, and speed every package's numbers.
