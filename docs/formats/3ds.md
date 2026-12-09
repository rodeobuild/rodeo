# 3D Studio (.3ds)

3D Studio (DOS, 1994, from Yost Group, later Autodesk) wrote this binary chunk format for its mesh and scene files. A `.3ds` is a tree of chunks: each chunk is a 16-bit id, a 32-bit length that counts its own six bytes, and its body, which holds values or further chunks. The main chunk `0x4D4D` holds the version, the editor (objects and materials) and the keyframer (animation). The format has no current public spec; its layout is known from the open libraries (lib3ds, assimp, three.js) and from many files. Autodesk's `.max` files (3ds Max) are a different and closed format, refused with advice to export FBX.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.3ds` (`.max` is refused: see `web/src/app/meshImport.ts`) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#3d-studio-3ds) has the import/export tick for mesh version 3 |
| Byte notes | none; the chunk table below is the byte map. Chunk ids, lengths and values are little endian |
| Rodeo code | the package `@rodeo.build/3ds` ([web/packages/3ds](../../web/packages/3ds)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). read: `web/packages/3ds/src/read.ts` (`parse3ds(bytes, files?)`, `parse3dsZip`; `files` are the file's pictures by base name; a zip of the .3ds with its pictures in any folder), with `web/packages/codecs/src/tga.ts` (`readTga`, `pngOf`, `tgaPng`: a TGA picture decoded to a PNG). `mesh.ts` takes both names from `threeds.ts`. Dispatched from `web/src/app/meshImport.ts` and `web/src/convert/read.ts`. Write: `web/packages/3ds/src/write.ts` (`export3ds`); the reader is also in Rust (`web/packages/3ds/rust`, step for step, built to `3ds.wasm`, 2026-12-09), which the editor's import (a .3ds and a zip of one) and the converter fetch the first time a 3DS file is read |
| Checks | `web/packages/3ds/src/threeds.check.ts`: 56 checks on hand-built files. The reader's pictures, master scale, mesh matrix, cameras, percent floats, texture scale and offset, TGA (origins, RLE, 32 and 24 bit, a bad TGA, a cut-short one), the PNG it writes (read back by `decodePng`), and the writer's output read back by the reader (faces, colours, opacity, a 75 000-vertex split). `THREEDS_SAMPLES=<folder>` walks the public files: 16 of 16 read. `tga.ts` was also compared against Pillow on 6 written TGAs (24 and 32 bit, RLE, both origins) and the 2 public TGAs (8-bit colour-mapped and grey): identical pixels; `web/packages/3ds/src/threedsWasm.check.ts` (2026-12-09): `3ds.wasm` against read.ts, the same model or error to the bit, on the check's files, 12,000 made-up files (every chunk the reader knows: the colour kinds with gamma, percents, texture tiling, scale and offset, lights on and off with their spots and attenuation, cameras, master scales) whole, cut and bit-flipped, with and without their pictures, zips of them, the 16 public samples, and a 2.5 MB mesh of 180,000 triangles (read.ts 25 ms, 3ds.wasm 15 ms) |
| References | [lib3ds](https://github.com/dspinellis/lib3ds) (LGPL-2.1: the chunk tree, the camera's `2400 / lens` field of view, the texture map chunks); assimp `code/AssetLib/3DS` (`3DSLoader.cpp`, `3DSHelper.h`, BSD-3-Clause: master scale divided out, `0xA354`–`0xA35C` map chunks); three.js `examples/jsm/loaders/TDSLoader.js` (MIT: master scale multiplied in, map repeat and offset); the ImHex 3DS pattern and the 010 Editor template (in the survey; closed templates derived from one another); the Blender 3DS add-on (GPL, read for its chunk ids only in the survey) |
| Test files | assimp's test models for 3DS (`nonbsd/pyramob.3DS` carries three lights), `rev3/` (test1, fels, RotatingCube), `textured/` (cube with diffuse and specular textures, cubes with alpha, the camera animations, with their pictures) and `nonbsd/` (Granate, cart_wheel, jeep1, mar_rifle, mp5_sil, pyramob); three.js's `threejs/` (portalgun, and the crate TGAs `crate_color8.tga` and `crate_grey8.tga`); all listed in `version-samples/SOURCES.tsv`; files written by `export3ds`. Blender's 3DS test files are Git LFS pointers here, not usable |
| Last swept | 2026-12-08 against `b150c6a6` |

## Versions

How each version is told apart and what changed in its layout. The 3DS file carries a version chunk (`0x0002`) and a mesh version chunk (`0x3D3E`, value 3 in every file Rodeo lists). Rodeo reads neither value.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 3DS mesh version 3 (1994) | mesh version chunk `0x3D3E` holding 3; the main chunk `0x4D4D` at byte 0 | the base here: the editor's objects, materials, master scale, cameras and keyframer as the chunks below | 🟡 read: the 16 public files come in (the 3DS files of assimp's and three.js's sets, with their colours, transparency, pictures, texture coordinates and cameras); written with version 3, and the writer's output is read back by the check (faces, colours, opacity, splitting); its ambient colour and local axes are not read back |
| 3DS DOS R4 and early files | version chunk `0x0002` with its own value | the DOS-era files of 3D Studio R4 (1994 to 1996): the same chunk tree, with fewer chunks in the editor; the survey notes the version value is not separated per release | ⬜ no file seen; Rodeo reads the chunks it knows and skips the rest by length (not checked for these files) |
| 3ds Max 2010 and later (`.max`) | not a `.3ds` file: an OLE container (`DocumentSummaryInformation` names the build) | a different closed format; not read | ⬜ refused with advice ("export the model as FBX from that app") |

## Ledger

Every part of the file, from the outside in. One line per chunk the reader names, and one for each group of chunks it does not. Chunks the reader does not name are skipped by their length without a count.

### Main chunk, version and editor

Code: `web/packages/3ds/src/read.ts` (`parse3ds`, `chunks`, `MAIN`, `EDITOR`)

- [x] ✅ **Main chunk `0x4D4D` (id, length at +2, body from +6)** — all — Rodeo: reads — byte 0 must be `0x4D4D` else refused ("it isn't a 3DS file"); its length bounds the walk, bytes after it are ignored
- [ ] 🟠 **Version chunk `0x0002` (value u32, normally 3)** — all — Rodeo: — — located by its id and skipped by its length; the value is not read
- [ ] 🟡 **Editor chunk `0x3D3D`** — all — Rodeo: reads — its children are walked; a file with no editor chunk gives no parts and no error
- [ ] 🟠 **Mesh version chunk `0x3D3E` (value u32, 3)** — all — Rodeo: — — skipped by its length; the value is not read; the writer writes 3
- [ ] 🟡 **Master scale chunk `0x0100` (float32)** — all — Rodeo: reads — when it is not 1 the import says so in its warnings and does not apply it. Two references disagree on the direction and neither is settled here: assimp divides the vertices by the value (its root node is scaled by 1 over it), three.js multiplies them by it, lib3ds reads it and applies nothing. No public file is scaled: 15 of the 16 carry the chunk and all say 1.0; `mp5_sil.3ds` has none. Blender 4.4 here has no 3DS importer (`bpy.ops.import_scene.autodesk_3ds` is a stub), so Blender cannot settle it either. The writer writes 1.0
- [ ] ⬜ **Keyframer `0xB000` and its sub-chunks (scene, frames, object nodes, transform tracks)** — all — Rodeo: — — skipped by length; animation not read, and the objects are taken at their editor positions (the ids are in lib3ds; not checked here)

### Objects: named object and triangle mesh

Code: `web/packages/3ds/src/read.ts` (`parse3ds`, the `OBJECT` and `TRIMESH` walk)

- [ ] 🟡 **Named object `0x4000` (cstring name, then its chunks)** — all — Rodeo: reads — the name, a null-terminated Latin-1 string, names each part; its children are walked for triangle meshes and cameras
- [ ] 🟡 **Triangle mesh `0x4100` (inside a named object)** — all — Rodeo: reads — each one is a mesh; an object holding several is several parts; the mesh's own transform (its local axes, below) is not read
- [ ] 🟡 **Light `0x4600` object (inside a named object)** — all — Rodeo: reads — into `lights`, named for its object, in the file's units and z up (the 3DS frame, metres by the import's default). Position: the first three floats of the chunk (world). Colour: `0x0010` (floats) or `0x0011` (bytes, 0 to 255; `0x0012` and `0x0013` the gamma forms), white when absent. Brightness: `0x465B` multiplier, a factor (1 when absent; no 0-to-10 rule: a choice for this format, not a rule of it). `0x4620` (light off) switches it off. `0x4610` spotlight: its three floats are the target, then hotspot and falloff in degrees, full angles: the light is a spot aimed from its position to its target, `beam` the hotspot and `spread` the falloff, in radians; without `0x4610` it is a point (3DS has no directional light). A light with no full position is counted in `skipped` (`light`). Not read: the keyframed light tracks (the keyframer's, as the parts' are not), and the ray-shadow and attenuation sub-chunks inside `0x4610` and `0x4600` (`0x4656`, `0x4630`, `0x4641`, `0x4658`, `0x4659`, `0x465A`), which have no Rodeo field. Checked: a built file (a spot at (1, 2, 3) aimed at its target (-z), colour as floats, multiplier 2.5, hotspot 20 and falloff 45; an off light with a 24-bit colour; a light with only a position as a point; a short light counted). Real file: `nonbsd/pyramob.3DS` (assimp, BSD-3-Clause): one spot (`Spot01`, at (40.53, −121.38, −112.71), aimed at its target (−16.36, 38.56, 4.86), its direction (−0.2755, 0.7746, 0.5693) the target's own difference, hotspot 39.6°, falloff 46.6°, multiplier 1.43) and two points (`Omni01`, `Omni02`, multiplier 0.56), all grey 0.706. The spot's direction and cone agree with the target's own arithmetic; Blender 4.4 has no 3DS importer here, so no other program's reading was compared
- [ ] 🟡 **Camera `0x4700` object (inside a named object)** — all — Rodeo: reads — one named view (`MeshFile.views`), named for its object (a second of the same name is `Cam 2`). Position (3 floats), target (3), bank angle (1, degrees; its sign is not checked: every public camera has 0), lens (1). The field of view across is `2400 / lens` degrees, as lib3ds reads the value: a lens of 53.333 is the 45 degrees of a default camera, and all 4 public cameras have 53.333. assimp reads the same float as the field of view in degrees (53.3), so the two disagree. Frame 4:3 and near plane 100 mm are assumptions (the file keeps neither). The view is in metres, as the import first takes the file's units; the import's units answer does not scale it. A camera whose target is its position is counted in `skipped` (`camera`). Only the editor's position is read: the keyframed camera tracks are not
- [ ] 🟡 **Local coordinate system `0x4160` (nine axis floats and the origin)** — all — Rodeo: — — not applied, and the vertices are the world positions. Checked on 4 public files (`test1.3ds`, `fels.3ds`, `cube_with_diffuse_texture.3DS`, `CameraRollAnimWithChildObject.3ds`): each mesh's vertex bounds lie around the matrix origin, so the vertices already carry the placement and applying the matrix would move them twice. A file whose vertices were local would still come in in the wrong place (not seen)
- [ ] 🟡 **Vertices list `0x4110` (u16 count, then count × 3 float32)** — all — Rodeo: reads — the count is capped by the chunk's length; vertices in the file's units and axes; written and read back by the check
- [ ] 🟡 **Faces description `0x4120` (u16 count, then count × 8 bytes: A, B, C as u16, flags as u16)** — all — Rodeo: reads — corners A, B and C; a face with an index past the vertices, or two equal corners, is a bad face counted in `skipped`; written and read back by the check
- [ ] ⬜ **Face flags word (u16 at +6 of each face)** — all — Rodeo: — — not read; the edge-visibility bits and the face-wrap bit are as lib3ds gives them (not checked). The writer writes `0x0007` (all three edges), which the check does not read back
- [ ] 🟡 **Face material list `0x4130` (cstring material name, u16 count, u16 face indices)** — all — Rodeo: reads — the faces it names take that material; faces it does not name take no colour; the list sits after the face records inside `0x4120`; read back by the check
- [ ] 🟡 **Mapping coordinates `0x4140` (u16 count, then count × 2 float32)** — all — Rodeo: reads — one (u, v) per vertex, placed on the faces of a textured material as a part's `uvs`, then scaled and offset by the material's map (the `0xA35x` chunks below). v up from the lower left, as assimp's loader takes it, not checked against a picture; a face whose corners lack coordinates is drawn plain and that is said
- [ ] ⬜ **Smoothing group list `0x4150` (one u32 per face)** — all — Rodeo: — — skipped; shading is not taken from it (Next 3: it waits for a normals field on `MeshPart`)
- [ ] ⬜ **Other trimesh chunks (texture description `0x4170`, face info and any not named above)** — all — Rodeo: — — skipped by length

### Materials

Code: `web/packages/3ds/src/read.ts` (`parse3ds`, the `MATERIAL` loop, `COLOR_24`, `COLOR_F`, `MAT_TEXMAP`)

- [ ] 🟡 **Material block `0xAFFF` (its name and colours)** — all — Rodeo: reads — walked in the editor; its other sub-chunks skipped by length
- [ ] 🟡 **Material name `0xA000` (cstring)** — all — Rodeo: reads — matched by exact string with the face material list's names
- [ ] 🟡 **Diffuse colour `0xA020` with a colour chunk** — all — Rodeo: reads — the first colour chunk in it: `0x0011` (24-bit RGB) or `0x0012` (24-bit, gamma), or `0x0010` (float32 RGB) or `0x0013` (float32, gamma); the gamma variants are read as if linear (not checked). Each channel 0..255 or 0..1
- [ ] ⬜ **Ambient colour `0xA010`** — all — Rodeo: — — not read; the writer writes it (not read back by the check)
- [ ] ⬜ **Specular `0xA030`, shininess `0xA040` and its strength `0xA041`, shading `0xA100`, self-illumination and falloff** — all — Rodeo: — — skipped by length; no shininess comes in
- [ ] 🟡 **Transparency `0xA050` with its percent chunk `0x0030` (u16) or `0x0031` (float)** — all — Rodeo: reads — opacity is 1 minus the percentage, into the part's `opacity`. `0x0030` is in 10 public files (test1, cubes_with_alpha, the cube files, cart_wheel, fels, jeep1, mar_rifle, mp5_sil, pyramob) and in the writer's output; `0x0031` is in no public file seen, and is checked only on a file the check builds (40 % is 0.6 opaque)
- [ ] 🟡 **Diffuse picture `0xA300` in the diffuse map `0xA200`, as a TGA** — all — Rodeo: reads — a TGA is decoded to a PNG (`tga.ts`): types 1, 2 and 3 and their run-length forms 9, 10 and 11; 8-bit indices or grey, 15/16-bit (5-5-5), 24 and 32 bit; rows bottom up or top down by the descriptor's origin bit. Checked against Pillow on 6 written TGAs and the 2 public ones (identical pixels). Not read: the 16-bit pixel's attribute (alpha) bit, which comes in opaque, and an interleaved TGA (refused, said)
- [ ] 🟡 **Diffuse picture as PNG, JPEG, GIF or BMP** — all — Rodeo: reads — a picture that is one of these comes in as it is when `files` holds it; a picture not in `files` is said and the face is drawn plain. Specular, opacity, bump and other maps (`0xA204` and the rest of `0xA2xx`) are skipped by length (`cube_with_specular_texture.3DS` draws plain, as it should)
- [ ] 🟡 **Map tiling `0xA351` (u16 flags)** — all — Rodeo: reads and says — bit 0x2 (mirror) and bit 0x10 (decal) are said as drawn repeating; wrap (0) is as it is. The mirror is not drawn: the mesh has no wrap mode to carry it. Flags in the public files: 0 (`test1`, `cubes_with_alpha`, the cube files, `mar_rifle`, `mp5_sil`)
- [ ] 🟡 **Map scale `0xA354` (U) and `0xA356` (V), map offset `0xA358` (U) and `0xA35A` (V), float32** — all — Rodeo: reads — each face's texture coordinates become u' = u × scale + offset, v' = v × scale + offset (a zero scale reads as 1, as assimp does). Checked on a built file (scale 2 and 3, offset 0.5 and 0.25 give the expected corners). No public file has a scale other than 1 or an offset other than 0 (`mar_rifle`, `mp5_sil`). The U offset's sign is not settled: assimp negates the U offset, three.js does not (Next 4)
- [ ] ⬜ **Map blur `0xA353` (TEXBLUR, float)** — all — Rodeo: — — not read; the earlier note that it was tiling was wrong. Present in `test1`, `cubes_with_alpha` and the cube files
- [ ] ⬜ **Map rotation `0xA35C` (float, degrees)** — all — Rodeo: — — not read; assimp reads it as the negative of the value in radians. In `mar_rifle.3ds` (value -0.0)
- [ ] ⬜ **Map percent `0x0030` inside the diffuse map `0xA200` (the picture's strength)** — all — Rodeo: — — not read; 100 in `test1`, `mar_rifle`, `mp5_sil`
- [ ] ⬜ **Map transforms `0xA360`–`0xA368` (colour fields of a map, the second colour)** — all — Rodeo: — — not read; not seen in the public files

### Keyframer

Code: none; the keyframer is skipped

- [ ] ⬜ **Keyframer `0xB000` (scene, frame range, object node and position, rotation and scale tracks)** — all — Rodeo: — — skipped by length; the animation is not read
- [ ] ⬜ **Node pivot `0xB013` (float32 × 3, inside a node header `0xB010`)** — all — Rodeo: — — not read. 39 pivots in 12 public files, all (0, 0, 0), none non-zero, so what a pivot moves is not checked

### Writer (3ds package, write.ts)

Code: `web/packages/3ds/src/write.ts` (`export3ds`, `Chunk`, `parts`); its output is read back by `threeds.check.ts`

- [ ] 🟡 **Main chunk, version 0x0002 (value 3), editor, mesh version 0x3D3E (3), master scale 0x0100 (1.0)** — all — writes — the master scale says one unit is one metre, which the export's comment says; read back: no scale is reported
- [ ] 🟡 **Materials: name `MATn`, ambient and diffuse 24-bit, transparency percent (`0xA050` with `0x0030`)** — all — writes — one material per distinct colour and opacity; read back: the diffuse colour and the percent (the check's green face at 0.5 opacity); the ambient and the names are not
- [ ] 🟡 **Objects: named object `OBJn` (a base-36 number, cut to 10 characters), triangle mesh with vertices (u16 count, float32 metres z up) and faces** — all — writes — an object over 65 535 vertices or faces is split across several meshes; read back: 75 000 vertices split into 2 parts and all 25 000 faces come back. The object names are numbered and not read back
- [ ] 🟡 **Faces: A, B, C and flags 0x0007 (all three edges drawn); face material list naming the object's material, every face** — all — writes — a triangle with two equal corners is left out; read back: the faces, their corners in metres, and the material list (no bad faces). The flags word is not read back
- [ ] 🟡 **Local axes `0x4160` (identity axes and origin)** — all — writes — written as identity for every mesh; not read back
- [ ] ⬜ **Texture maps, mapping coordinates, smoothing groups, lights, cameras, keyframer** — all — writes — none written
- [ ] ⬜ **Non-ASCII names** — all — writes — any name character over 127 is written as `?`; object names are numbered anyway

- [x] ✅ **material name of each part (`MeshPart.material`)** — all — Rodeo: reads — a part carries the name of the material its faces name, when the file declares that material (a material chunk with that name); faces with no material group, or naming an undeclared one, carry none. This is the name Sweet Home 3D matches a material child against (`Max3DSLoader` names the appearance by the material chunk's name). Checked: `threeds.check.ts` (the box's parts carry Brick and Red; faces with no group, and a face naming an undeclared material, carry none). On the 16 public `.3ds` files: the parts' other fields are unchanged, and 41 of 48 parts carry a name (the rest are in files with no material chunk).

## Open questions

- Reader fix (2026-12-09, with the Rust port): object, material and texture names are read with format's `decodeLatin1`, which gives the same text in Node and browsers (Node's latin1 TextDecoder maps bytes 0x80 to 0x9f to other characters than a browser's windows-1252).
- **Master scale is reported, not applied.** Two references disagree on the direction: assimp divides the vertices by the value, three.js multiplies them by it, lib3ds does not apply it. No public file is scaled, so neither was checked, and the Blender 4.4 here has no 3DS importer (its operator is a stub; an extension install would need Cal's say-so). The import's units dialog is not started from it.
- **Camera frame and roll.** The lens-to-angle reading is the lib3ds one (`2400 / lens`), chosen because the default camera's lens of 53.333 gives its 45 degrees; assimp's reading (the lens as degrees) would make it 53.3. The frame is 4:3 and the near plane 100 mm, both assumed. The bank angle's sign is not checked (all public banks are 0). The view is in metres whatever the import's units answer is: the import should scale a 3DS view by the chosen units (not done here).
- **Map offset sign.** assimp negates the U offset (`mOffsetU = -value`); three.js uses the value as it is. The reader follows three.js. Settle with a file whose picture is offset (none public seen).
- **Ambient is written and not read.** `write.ts` (3ds package) writes the ambient colour; `read.ts` (3ds package) does not read it.
- **Local axes** are not applied, and the public files show that is right for them: the vertices are world positions (see the ledger). A file whose vertices were stored local was not seen.
- **Light intensity and the 3DS frame.** The multiplier is taken as the factor it is, with no 0-to-10 rule, so a multiplier of 1.43 is 1.43 (pyramob's spot). Whether the 3DS multiplier is a factor of the same scale as glTF's or Rhino's was not checked against a rendering. Lights are placed in the file's units and z up, as the parts are (the master scale is not applied to them, as to the parts); the lights of a file that is scaled would be wrong by the same factor as its parts.
- **Light keyframes.** A light's position is its editor position; a light the keyframer moves (`0xB00x` light tracks) is placed where the editor has it. None of the public files was searched for a moving light; pyramob's lights have no track.
- **Texture coordinate origin.** The v coordinate is taken up from the lower left, the same convention as the OBJ reader. assimp hands the file's values on unchanged, which does not settle the picture's orientation; no render was compared. The TGA rows are written top down by the decoder and so match the picture's own rows.
- **Face flags.** The edge-visibility bits and the face-wrap bit of each face's flags word are not read; the writer sets all three edges visible (`0x0007`).
- **Version 3 only.** The DOS-era files (3D Studio R4) may differ in chunks Rodeo does not name; none was read.
- **Names are Latin-1.** The reader decodes object and material names as Latin-1; a file with a newer code page would show its names wrong. Not checked.
- **Two `0xA358` chunks** appear in `mar_rifle.3ds` and `mp5_sil.3ds` (both 0.0); the reader takes the last one. Not checked against a reference.

## Next

1. Master scale: settle multiply or divide from a file that is scaled. No public scaled file was found: 15 of the 16 public files carry the chunk and all say 1.0, and `mp5_sil.3ds` has none. Options: a scaled public file from a source not yet searched, or Blender 4.4 with its 3DS importer (an extension install needs Cal's permission). Moves the master scale line to ✅.
2. Keyframer pivots `0xB013` and the node's own position: a public file with a pivot that is not (0, 0, 0), to see what it moves. Every pivot seen is zero (39 in 12 files).
3. Read the smoothing groups `0x4150` into per-corner normals. Waits for a normals field on `MeshPart` (a shared type; not yet decided).
4. The map's U offset sign (assimp negates it, three.js does not): a picture offset in a public file, rendered either way, settles it. Then the offset line moves to ✅.
5. Map rotation `0xA35C` and the map blur `0xA353`: read them into the picture's transform (the rotation has no place in the mesh's `uvs` yet; say so or keep). Present in `mar_rifle.3ds` and the cube files.
6. Mirror and decal maps: draw them mirrored or decal, which needs a wrap mode on `MeshTexture` (shared type). Until then they are said.
7. Camera roll sign and the frame: a file whose camera is banked, and one with a picture shape, to settle the bank sign and aspect. Units: the view's scale follows the import's units answer (a change in `meshImport.ts`, not this page).
8. TGA: the 16-bit pixel's alpha bit (read opaque now) and interleaved TGAs (refused now), with a public file that uses either.
9. Read the writer's output names and ambient back in the check (names are numbered; the ambient is written and not read).
10. A light's keyframe track (`0xB00x`): pyramob's lights have none, and no other public 3DS file was searched for one. Read a moving light's position per frame, or leave it; moves the light line when a file shows it.
