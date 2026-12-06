# 3D Studio (.3ds)

3D Studio (DOS, 1994, from Yost Group, later Autodesk) wrote this binary chunk format for its mesh and scene files. A `.3ds` is a tree of chunks: each chunk is a 16-bit id, a 32-bit length that counts its own six bytes, and its body, which holds values or further chunks. The main chunk `0x4D4D` holds the version, the editor (objects and materials) and the keyframer (animation). The format has no current public spec; its layout is known from the open libraries (lib3ds, assimp) and from many files. Autodesk's `.max` files (3ds Max) are a different and closed format, refused with advice to export FBX.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.3ds` (`.max` is refused: see `web/src/app/meshImport.ts`) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#3d-studio-3ds) has the import/export tick for mesh version 3 |
| Byte notes | none; the chunk table below is the byte map. Chunk ids, lengths and values are little endian |
| Rodeo code | read: `web/src/import/mesh.ts` (`parse3ds` and its constants), dispatched from `web/src/app/meshImport.ts`; write: `web/src/export/threeds.ts` (`export3ds`) |
| Checks | none. No `*.check.ts` reads or writes 3DS in the repo, and VERSIONS.md gives no outside check for it, so the import and export ticks are not backed by a check here |
| References | [lib3ds](https://github.com/dspinellis/lib3ds) (LGPL-2.1, per the survey: the chunk tree in C); assimp `code/AssetLib/3DS` (`3DSLoader.cpp`, `3DSExporter.cpp`, BSD-3-Clause per the survey); the ImHex 3DS pattern and the 010 Editor 3DS template (in the survey; closed templates derived from one another); the Blender 3DS add-on (GPL, read for its chunk ids only in the survey) |
| Test files | assimp's test models for 3DS (public, listed in [VERSIONS.md](../VERSIONS.md#where-to-find-test-files)); files written by `export3ds` |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. The 3DS file carries a version chunk (`0x0002`) and a mesh version chunk (`0x3D3E`, value 3 in every file Rodeo lists). Rodeo reads neither value.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 3DS mesh version 3 (1994) | mesh version chunk `0x3D3E` holding 3; the main chunk `0x4D4D` at byte 0 | the base here: the editor's objects, materials, master scale and keyframer as the chunks below | 🟡 read (import ✅ in VERSIONS.md: the editor's meshes and materials); written with version 3 (export 🟡: no outside reader has taken the file) |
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
- [ ] 🟠 **Master scale chunk `0x0100` (float32, metres per unit or the file's scale)** — all — Rodeo: — — skipped; the scale is not applied, so the import asks the user for units (metres at first, per meshImport.ts). The writer writes 1.0 with its metres
- [ ] ⬜ **Keyframer `0xB000` and its sub-chunks (scene, frames, object nodes, transform tracks)** — all — Rodeo: — — skipped by length; animation not read, and the objects are taken at their editor positions (the ids are in lib3ds; not checked here)

### Objects: named object and triangle mesh

Code: `web/src/import/mesh.ts` (`parse3ds`, the `OBJECT` and `TRIMESH` walk)

- [ ] 🟡 **Named object `0x4000` (cstring name, then its chunks)** — all — Rodeo: reads — the name, a null-terminated Latin-1 string, names each part; its children are walked for triangle meshes only
- [ ] 🟡 **Triangle mesh `0x4100` (inside a named object)** — all — Rodeo: reads — each one is a mesh; an object holding several is several parts; the mesh's own transform (its local axes, below) is not read
- [ ] ⬜ **Light `0x4600` and camera `0x4700` objects (inside a named object)** — all — Rodeo: — — skipped with no count; their positions, targets and fields not read
- [ ] ⬜ **Local coordinate system `0x4160` (nine axis floats and the origin)** — all — Rodeo: — — skipped; the reader treats the vertices as already in the file's own space (the reader's comment). Whether a 3ds Max object with a moved pivot needs this matrix was not checked
- [ ] 🟡 **Vertices list `0x4110` (u16 count, then count × 3 float32)** — all — Rodeo: reads — the count is capped by the chunk's length; vertices in the file's units and axes
- [ ] 🟡 **Faces description `0x4120` (u16 count, then count × 8 bytes: A, B, C as u16, flags as u16)** — all — Rodeo: reads — corners A, B and C; a face with an index past the vertices, or two equal corners, is a bad face counted in `skipped`
- [ ] ⬜ **Face flags word (u16 at +6 of each face)** — all — Rodeo: — — not read; the edge-visibility bits and the face-wrap bit are as lib3ds gives them (not checked)
- [ ] 🟡 **Face material list `0x4130` (cstring material name, u16 count, u16 face indices)** — all — Rodeo: reads — the faces it names take that material; faces it does not name take no colour; the list sits after the face records inside `0x4120`
- [ ] ⬜ **Mapping coordinates `0x4140` (u16 count, then count × 2 float32)** — all — Rodeo: — — skipped; no texture coordinates come in
- [ ] ⬜ **Smoothing group list `0x4150` (one u32 per face)** — all — Rodeo: — — skipped; shading is not taken from it
- [ ] ⬜ **Other trimesh chunks (texture description and any not named above)** — all — Rodeo: — — skipped by length

### Materials

Code: `web/src/import/mesh.ts` (`parse3ds`, the `MATERIAL` loop, `COLOR_24`, `COLOR_F`)

- [ ] 🟡 **Material block `0xAFFF` (its name and colours)** — all — Rodeo: reads — walked in the editor; its other sub-chunks skipped by length
- [ ] 🟡 **Material name `0xA000` (cstring)** — all — Rodeo: reads — matched by exact string with the face material list's names
- [ ] 🟡 **Diffuse colour `0xA020` with a colour chunk** — all — Rodeo: reads — the first colour chunk in it: `0x0011` (24-bit RGB) or `0x0012` (24-bit, gamma), or `0x0010` (float32 RGB) or `0x0013` (float32, gamma); the gamma variants are read as if linear (not checked). Each channel 0..255 or 0..1
- [ ] ⬜ **Ambient colour `0xA010`** — all — Rodeo: — — not read; the writer writes it
- [ ] ⬜ **Specular `0xA030`, shininess `0xA040` and its strength `0xA041`, shading `0xA100`, self-illumination and falloff** — all — Rodeo: — — skipped by length; no shininess comes in
- [ ] ⬜ **Transparency `0xA050` with its percent chunk `0x0030` (u16) or `0x0031` (float)** — all — Rodeo: — — not read, so opacity is lost; the writer writes it (see Open questions)
- [ ] ⬜ **Texture maps: diffuse map `0xA200` and its siblings (specular, opacity, reflection, bump maps, `0xA2xx`)** — all — Rodeo: — — skipped; the texture's file name, tiling and mapping not read (ids as lib3ds gives them, not checked here)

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

- **Master scale is ignored on import.** A 3DS file from 3D Studio or 3ds Max that says its unit (the master scale chunk) is read as if its units were the dialog's choice. The dialog defaults to metres, z up for 3DS. Whether real files usually set the scale to 1.0 was not checked.
- **Transparency and ambient are written and not read.** `export/threeds.ts` writes transparency and ambient; `import/mesh.ts` reads only the diffuse colour, so a round trip loses the opacity.
- **Local axes.** The reader does not use the `0x4160` matrix. A mesh whose pivot or axes are moved in its file may come in in the wrong place. Not checked against a file from 3ds Max.
- **Light and camera objects** inside an object are skipped with no count, so the import summary does not show them.
- **Face flags.** The edge-visibility bits and the face-wrap bit of each face's flags word are not read; the writer sets all three edges visible (`0x0007`).
- **Version 3 only.** The DOS-era files (3D Studio R4) may differ in chunks Rodeo does not name; none was read.
- **Names are Latin-1.** The reader decodes object and material names as Latin-1; a file with a newer code page would show its names wrong. Not checked.

## Next

1. Read the master scale chunk `0x0100` and apply it to the units the dialog gets, so a 3ds Max file in its own unit comes in at its size without a guess. Moves the master scale line to 🟡.
2. Read the local axes `0x4160` and apply it to each mesh's vertices, after checking a file from 3ds Max with a moved pivot. Moves the local axes line to 🟡.
3. Read the transparency chunk (`0xA050` with `0x0030` or `0x0031`) into each part's `opacity`, so the writer's round trip and files from other programs keep their see-through parts. Moves the transparency line to 🟡.
4. Read the mapping coordinates `0x4140` and the diffuse texture `0xA200` (file name and tiling) into the part's `texture` and `uvs`. Moves the mapping and texture lines to 🟡.
5. Read the smoothing groups `0x4150` into the normals, so faces smooth as the file says.
6. Count light and camera objects in `skipped` (and read the camera as a view, as the Rhino reader does).
7. Add a check: read back `export3ds` output and a hand-built file with a master scale, a material and a face material list. None exists.
