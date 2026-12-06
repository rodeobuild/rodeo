# 3D Studio (.3ds)

3D Studio (DOS, 1994, from Yost Group, later Autodesk) wrote this binary chunk format for its mesh and scene files. A `.3ds` is a tree of chunks: each chunk is a 16-bit id, a 32-bit length that counts its own six bytes, and its body, which holds values or further chunks. The main chunk `0x4D4D` holds the version, the editor (objects and materials) and the keyframer (animation). The format has no current public spec; its layout is known from the open libraries (lib3ds, assimp) and from many files. Autodesk's `.max` files (3ds Max) are a different and closed format, refused with advice to export FBX.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.3ds` (`.max` is refused: see `web/src/app/meshImport.ts`) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#3d-studio-3ds) has the import/export tick for mesh version 3 |
| Byte notes | none; the chunk table below is the byte map. Chunk ids, lengths and values are little endian |
| Rodeo code | read: `web/src/import/mesh.ts` (`parse3ds(bytes, files?)` and its constants; `files` are the file's pictures by base name; `parse3dsZip` for a zip of the .3ds with its pictures, in any folder of the zip), dispatched from `web/src/app/meshImport.ts` (the pictures picked or dropped with the .3ds, or a zip) and `web/src/convert/read.ts`; write: `web/src/export/threeds.ts` (`export3ds`) |
| Checks | `web/src/import/threeds.check.ts` (a hand-built file: a diffuse colour, transparency as a percent, a textured material whose picture is found in `files` (and said when it is not, or when it is a TGA), texture coordinates, the master scale reported not applied, a mesh matrix not applied, a light and a camera counted, a repeated corner, a text that is refused). `THREEDS_SAMPLES=<folder>` walks the public files, reading each one's pictures from the folder: 9 of 9 read, with the pictures of `rev3/test1.3ds` found in `textured/` |
| References | [lib3ds](https://github.com/dspinellis/lib3ds) (LGPL-2.1, per the survey: the chunk tree in C); assimp `code/AssetLib/3DS` (`3DSLoader.cpp`, `3DSExporter.cpp`, BSD-3-Clause per the survey); the ImHex 3DS pattern and the 010 Editor 3DS template (in the survey; closed templates derived from one another); the Blender 3DS add-on (GPL, read for its chunk ids only in the survey) |
| Test files | assimp's test models for 3DS, `rev3/` (test1, fels, RotatingCube) and `textured/` (cube with diffuse and specular textures, cubes with alpha, the camera animations, with their pictures), listed in `version-samples/SOURCES.tsv`; files written by `export3ds` |
| Last swept | 2026-12-06 against `9019bbd1` |

## Versions

How each version is told apart and what changed in its layout. The 3DS file carries a version chunk (`0x0002`) and a mesh version chunk (`0x3D3E`, value 3 in every file Rodeo lists). Rodeo reads neither value.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 3DS mesh version 3 (1994) | mesh version chunk `0x3D3E` holding 3; the main chunk `0x4D4D` at byte 0 | the base here: the editor's objects, materials, master scale and keyframer as the chunks below | 🟡 read: the 9 public version 3 files come in, with their diffuse colours, transparency, textures and texture coordinates; written with version 3 (export 🟡: no outside reader has taken the file, and the writer's own file is not read back by a check yet) |
| 3DS DOS R4 and early files | version chunk `0x0002` with its own value | the DOS-era files of 3D Studio R4 (1994 to 1996): the same chunk tree, with fewer chunks in the editor; the survey notes the version value is not separated per release | ⬜ no file seen; Rodeo reads the chunks it knows and skips the rest by length (not checked for these files) |
| 3ds Max 2010 and later (`.max`) | not a `.3ds` file: an OLE container (`DocumentSummaryInformation` names the build) | a different closed format; not read | ⬜ refused with advice ("export the model as FBX from that app") |

## Ledger

Every part of the file, from the outside in. One line per chunk the reader names, and one for each group of chunks it does not. Chunks the reader does not name are skipped by their length without a count.

### Main chunk, version and editor

Code: `web/src/import/mesh.ts` (`parse3ds`, `chunks`, `MAIN`, `EDITOR`)

- [x] ✅ **Main chunk `0x4D4D` (id, length at +2, body from +6)** — all — Rodeo: reads — byte 0 must be `0x4D4D` else refused ("it isn't a 3DS file"); its length bounds the walk, bytes after it are ignored
- [ ] 🟠 **Version chunk `0x0002` (value u32, normally 3)** — all — Rodeo: — — located by its id and skipped by its length; the value is not read
- [ ] 🟡 **Editor chunk `0x3D3D`** — all — Rodeo: reads — its children are walked; a file with no editor chunk gives no parts and no error
- [ ] 🟠 **Mesh version chunk `0x3D3E` (value u32, 3)** — all — Rodeo: — — skipped by its length; the value is not read; the writer writes 3
- [ ] 🟡 **Master scale chunk `0x0100` (float32, metres per unit or the file's scale)** — all — Rodeo: reads — when it is not 1 the import says so in its warnings and does not apply it (assimp and the spec's direction are not settled; no public file is scaled, all 9 say 1.0). The import asks for units as before (metres at first, per meshImport.ts). The writer writes 1.0
- [ ] ⬜ **Keyframer `0xB000` and its sub-chunks (scene, frames, object nodes, transform tracks)** — all — Rodeo: — — skipped by length; animation not read, and the objects are taken at their editor positions (the ids are in lib3ds; not checked here)

### Objects: named object and triangle mesh

Code: `web/src/import/mesh.ts` (`parse3ds`, the `OBJECT` and `TRIMESH` walk)

- [ ] 🟡 **Named object `0x4000` (cstring name, then its chunks)** — all — Rodeo: reads — the name, a null-terminated Latin-1 string, names each part; its children are walked for triangle meshes only
- [ ] 🟡 **Triangle mesh `0x4100` (inside a named object)** — all — Rodeo: reads — each one is a mesh; an object holding several is several parts; the mesh's own transform (its local axes, below) is not read
- [ ] 🟡 **Light `0x4600` and camera `0x4700` objects (inside a named object)** — all — Rodeo: reads — counted in `skipped` (`light`, `camera`), so the import summary shows them; their positions, targets and fields are not read (Next 2)
- [ ] 🟡 **Local coordinate system `0x4160` (nine axis floats and the origin)** — all — Rodeo: — — not applied, and the vertices are the world positions. Checked on 4 public files (`test1.3ds`, `fels.3ds`, `cube_with_diffuse_texture.3DS`, `CameraRollAnimWithChildObject.3ds`): each mesh's vertex bounds lie around the matrix origin, so the vertices already carry the placement and applying the matrix would move them twice. A file whose vertices were local would still come in in the wrong place (not seen)
- [ ] 🟡 **Vertices list `0x4110` (u16 count, then count × 3 float32)** — all — Rodeo: reads — the count is capped by the chunk's length; vertices in the file's units and axes
- [ ] 🟡 **Faces description `0x4120` (u16 count, then count × 8 bytes: A, B, C as u16, flags as u16)** — all — Rodeo: reads — corners A, B and C; a face with an index past the vertices, or two equal corners, is a bad face counted in `skipped`
- [ ] ⬜ **Face flags word (u16 at +6 of each face)** — all — Rodeo: — — not read; the edge-visibility bits and the face-wrap bit are as lib3ds gives them (not checked)
- [ ] 🟡 **Face material list `0x4130` (cstring material name, u16 count, u16 face indices)** — all — Rodeo: reads — the faces it names take that material; faces it does not name take no colour; the list sits after the face records inside `0x4120`
- [ ] 🟡 **Mapping coordinates `0x4140` (u16 count, then count × 2 float32)** — all — Rodeo: reads — one (u, v) per vertex, placed on the faces of a textured material as a part's `uvs` (v up from the lower left, as assimp's loader takes it, not checked against a picture); a face whose corners lack coordinates is drawn plain and that is said
- [ ] ⬜ **Smoothing group list `0x4150` (one u32 per face)** — all — Rodeo: — — skipped; shading is not taken from it
- [ ] ⬜ **Other trimesh chunks (texture description `0x4170`, face info and any not named above)** — all — Rodeo: — — skipped by length

### Materials

Code: `web/src/import/mesh.ts` (`parse3ds`, the `MATERIAL` loop, `COLOR_24`, `COLOR_F`)

- [ ] 🟡 **Material block `0xAFFF` (its name and colours)** — all — Rodeo: reads — walked in the editor; its other sub-chunks skipped by length
- [ ] 🟡 **Material name `0xA000` (cstring)** — all — Rodeo: reads — matched by exact string with the face material list's names
- [ ] 🟡 **Diffuse colour `0xA020` with a colour chunk** — all — Rodeo: reads — the first colour chunk in it: `0x0011` (24-bit RGB) or `0x0012` (24-bit, gamma), or `0x0010` (float32 RGB) or `0x0013` (float32, gamma); the gamma variants are read as if linear (not checked). Each channel 0..255 or 0..1
- [ ] ⬜ **Ambient colour `0xA010`** — all — Rodeo: — — not read; the writer writes it
- [ ] ⬜ **Specular `0xA030`, shininess `0xA040` and its strength `0xA041`, shading `0xA100`, self-illumination and falloff** — all — Rodeo: — — skipped by length; no shininess comes in
- [ ] 🟡 **Transparency `0xA050` with its percent chunk `0x0030` (u16) or `0x0031` (float)** — all — Rodeo: reads — opacity is 1 minus the percentage, into the part's `opacity`. `0x0030` is in 5 public files (test1, cubes_with_alpha, the cube files) and in the writer's output; `0x0031` is not in any file seen
- [ ] 🟡 **Texture maps: diffuse map `0xA200` with its file name `0xA300`** — all — Rodeo: reads — the diffuse picture is a material's texture when `files` holds it: a PNG, JPEG, GIF or BMP comes in; a TGA (common in 3DS) is said and drawn plain. Its tiling and offset (`0xA351`, `0xA353`, `0xA354`…) are not read. Specular, opacity, bump and other maps (`0xA204` and the rest of `0xA2xx`) are skipped by length (`cube_with_specular_texture.3DS` draws plain, as it should)

### Keyframer

Code: none; the keyframer is skipped

- [ ] ⬜ **Keyframer `0xB000` (scene, frame range, object node and position, rotation and scale tracks)** — all — Rodeo: — — skipped by length; the animation is not read

### Writer (export/threeds.ts)

Code: `web/src/export/threeds.ts` (`export3ds`, `Chunk`, `parts`)

- [ ] 🟡 **Main chunk, version 0x0002 (value 3), editor, mesh version 0x3D3E (3), master scale 0x0100 (1.0)** — all — writes — the master scale says one unit is one metre, which the export's comment says
- [ ] 🟡 **Materials: name `MATn`, ambient and diffuse 24-bit, transparency percent (`0xA050` with `0x0030`)** — all — writes — one material per distinct colour and opacity
- [ ] 🟡 **Objects: named object `OBJn` (a base-36 number, cut to 10 characters), triangle mesh with vertices (u16 count, float32 metres z up) and faces** — all — writes — an object over 65 535 vertices or faces is split across several meshes
- [ ] 🟡 **Faces: A, B, C and flags 0x0007 (all three edges drawn); face material list naming the object's material, every face** — all — writes — a triangle with two equal corners is left out
- [ ] 🟡 **Local axes `0x4160` (identity axes and origin)** — all — writes — written as identity for every mesh
- [ ] ⬜ **Texture maps, mapping coordinates, smoothing groups, lights, cameras, keyframer** — all — writes — none written
- [ ] ⬜ **Non-ASCII names** — all — writes — any name character over 127 is written as `?`; object names are numbered anyway

## Open questions

- **Master scale is reported, not applied.** The chunk is read and a value other than 1 is said in the import's warnings; the import's units dialog is not started from it (the frame is for files that say their unit, and 3DS does not). Assimp divides by the value at the root node, the spec's text reads as a multiplier, and the two disagree on which way a file's units go. No public file is scaled, so neither was checked. All 9 public files say 1.0.
- **Ambient is written and not read.** `export/threeds.ts` writes the ambient colour; `import/mesh.ts` does not read it. Transparency is read now (see the ledger).
- **Local axes** are not applied, and the public files show that is right for them: the vertices are world positions (see the ledger). A file whose vertices were stored local was not seen.
- **Light and camera objects** are counted in `skipped`; the camera is not read as a view (Next 2).
- **Texture coordinate origin.** The v coordinate is taken up from the lower left, the same convention as the OBJ reader. assimp hands the file's values on unchanged, which does not settle the picture's orientation; no render was compared.
- **TGA pictures** are the usual 3DS picture and are not decoded (no TGA decoder in the browser path); a material with one is drawn plain and said.
- **Face flags.** The edge-visibility bits and the face-wrap bit of each face's flags word are not read; the writer sets all three edges visible (`0x0007`).
- **Version 3 only.** The DOS-era files (3D Studio R4) may differ in chunks Rodeo does not name; none was read.
- **Names are Latin-1.** The reader decodes object and material names as Latin-1; a file with a newer code page would show its names wrong. Not checked.

## Next

1. Find a public 3DS with a master scale other than 1.0 (a 3ds Max or lib3ds test file), and settle the direction (multiply or divide) from it. Then apply it, or keep the report. Moves the master scale line to ✅.
2. Read the camera as a view, as the Rhino reader does (its position, target and lens), so a camera in the file is kept. Moves the camera line to 🟡.
3. Read the smoothing groups `0x4150` into per-corner normals. Needs a normals field on `MeshPart` (shared type, not in the reader's files yet).
4. Read `export3ds` output back: build a small document, write it, and read it with `parse3ds` in the check (the hand-built file is there now). Moves the writer line from 🟡 to ✅ once read back.
5. Decode the TGA pictures (the usual 3DS picture), or say which browser-openable form the picture must be in. Moves the diffuse map line to ✅ for TGA files.
6. Read the tiling and offset of the diffuse map (`0xA351`, `0xA353`, `0xA354`) into `uvs`, so a tiled picture comes in tiled.
7. Check a file with `0x0031` percent transparency (float) and one with a keyframer whose pivots move the mesh, if one is found, so those lines move from 🟡.
