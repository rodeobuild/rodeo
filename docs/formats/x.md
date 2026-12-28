# DirectX mesh (.x)

The DirectX .x file is Microsoft's Direct3D mesh and scene format. A file starts with a 16-byte header, `xof ` and the template version (0302 or 0303), the encoding (`txt ` for text, `bin ` for binary, `tzip` or `bzip` for compressed), and the float size (0032 for 32-bit, 0064 for 64-bit). Then come template definitions (the layouts of the data objects) and the data objects themselves: Frame (a node), FrameTransformMatrix, Mesh, MeshMaterialList, Material, TextureFilename, MeshTextureCoords, MeshNormals, and the animation and skinning objects. It is published (Microsoft's DirectX .x file format reference, with the templates and the token codes). Direct3D is left-handed and y up.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.x`, `.X` (the case is not read) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md): 0302 and 0303 read (text and binary), compressed refused; see the Versions table |
| Byte notes | none needed beyond the Ledger; the binary token codes are in the Ledger below |
| Rodeo code | read: `web/packages/directx/src/read.ts` (`readDirectX`), wired as File › Import › Import DirectX…, File › Open, a drop and the converter (`web/src/app/meshImport.ts`, `web/src/convert/read.ts`); the import asks the unit and whether y is up (metres, y up first); pictures picked or dropped with the file are its textures; write: none; the package `@rodeo.build/directx` ([web/packages/directx](../../web/packages/directx)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); also in Rust (`web/packages/directx/rust`, step for step, built to `directx.wasm`, 2026-12-09), which the editor and the converter fetch the first time a .x file is read |
| Checks | `web/packages/directx/src/directx.check.ts`: a text cube (12 triangles, bounds, red faceColor, frame unit); the point (1, 2, 3) comes out (1, 2, -3); a Direct3D-wound cube keeps its outward sense; the same cube in binary; a FrameTransformMatrix translation; the bzip, not-.x and unknown-version errors; then every `.x` in the samples folder; `web/packages/directx/src/directxWasm.check.ts` (2026-12-09): `directx.wasm` against read.ts, the same model or error to the bit, on the check's files, 6,000 made-up text and binary files whole, cut and changed, the public samples, a 7.5 MB text file of 179,877 triangles (read.ts 346 ms, directx.wasm 118 ms) and the same in binary, 3.4 MB (247 ms, 49 ms) |
| References | Microsoft, DirectX .x file format (the header, the token codes and the Mesh, Frame and Material templates). The reference page was not downloaded in this pass: the token codes were checked against the bytes of the binary samples (below), and the templates' member order against the text samples. No code is taken from assimp or another reader |
| Test files | assimp's `test/models/X/` (BSD-3-Clause): `test_cube_text.x`, `test_cube_binary.x`, `test_cube_compressed.x`, `fromtruespace_bin32.x`, `Testwuson.X`, `anim_test.x`, `BCN_Epileptic.X`, `kwxport_test_cubewithvcolors.x`, `malformed_skinweights_oob.x`, and `top.tga` (a texture the kwxport sample names). Folder and `SOURCES.tsv` in `version-samples/x`, outside the repo |
| Last swept | 2026-12-07 against `4f79650f` |

## Versions

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 0302 text | `xof 0302txt 0032` | the first template version | ✅ read; no 0302 text sample (the 0302 binary sample is below) |
| 0302 binary | `xof 0302bin 0032` | the same objects, in binary tokens | ✅ read. Sample: `fromtruespace_bin32.x` |
| 0303 text | `xof 0303txt 0032` | the newer template version | ✅ read. Samples: most of the assimp files |
| 0303 binary | `xof 0303bin 0032` | the same objects, in binary tokens | ✅ read. Samples: `test_cube_binary.x` |
| tzip, bzip | `xof 0303tzip`, `xof 0303bzip` | a compressed body: MSZIP blocks (a 32-bit size of the plain file, then per block a 16-bit inflated size, a 16-bit size taken counting its `CK`, the `CK`, and raw deflate after the 32 KB before). Plain `txt ` for tzip, `bin ` for bzip | 🟡 inflated and read as the plain form (2026-12-28; `directxZip.check.ts`, TypeScript and directx.wasm); `test_cube_compressed.x` (bzip, 12 triangles) reads as the uncompressed cube. Not checked: a bzip body from another writer, and blocks past the 32 KB window in a real file (the check uses two) |
| 0064 (64-bit floats) | the last four header bytes | doubles instead of floats | 🟡 read by the header rule; no sample |

## Ledger

Every object and token of the format, from the outside in.

### Header and tokens

Code: `web/packages/directx/src/read.ts` (`readBinary`, `readText`, `buildTree`)

- [x] ✅ **Header** — 0302, 0303 — Rodeo: reads — 16 bytes: `xof `, the version, the encoding, the float size
- [x] ✅ **Text comments** — text — Rodeo: reads (dropped) — `//` and `#` to the end of a line
- [x] ✅ **Text GUIDs** — text — Rodeo: reads (dropped) — `<xxxxxxxx-...>` after a template name; the samples have them in every template
- [x] ✅ **NAME (1), GUID (5)** — bin — Rodeo: reads — a 4-byte length and the name; GUIDs are 16 bytes and dropped. Both confirmed on `test_cube_binary.x` and `fromtruespace_bin32.x`
- [ ] 🟡 **STRING (2)** — bin — Rodeo: reads — a 4-byte length and the text. No binary sample has a string token, so the layout is unchecked
- [ ] 🟡 **INTEGER (3)** — bin — Rodeo: reads — a 4-byte value. No sample shows it on its own; the lists (6) are confirmed
- [x] ✅ **INTEGER_LIST (6), FLOAT_LIST (7)** — bin — Rodeo: reads — a 4-byte count, then the values. Confirmed on the matrix and the header lists of `fromtruespace_bin32.x` and `test_cube_binary.x`
- [x] ✅ **Punctuation (10 to 20)** — bin — Rodeo: reads — braces, parentheses, brackets, angles, dot, comma and semicolon. The braces, the semicolon and the template token are confirmed in the sample bytes
- [x] ✅ **TEMPLATE (31) and the type words (40 to 52)** — bin — Rodeo: skips — the template token and its body are skipped; WORD (40) is confirmed in the sample bytes
- [ ] 🟡 **Template definitions** — text and bin — Rodeo: skips — each template's braces are matched and its body is not read; the data objects are read by their own layout, so a template that changes a layout is not followed
- [ ] 🟡 **Float size 0064** — all — Rodeo: reads — 8-byte floats in lists. No sample

### Frames

Code: `web/packages/directx/src/read.ts` (`walk`)

- [x] ✅ **Frame** — 0302, 0303 — Rodeo: reads — nested frames, each with its name (used as its meshes' label when they have none)
- [ ] 🟡 **FrameTransformMatrix (16 numbers)** — 0302, 0303 — Rodeo: reads — row-major, row vectors: a point p becomes p * M, the translation in the last row; a frame's world matrix is its local matrix times its parent's. Checked with a built translation only; the sample frames are not checked against a picture
- [x] ✅ **Top-level Mesh** — 0302, 0303 — Rodeo: reads — drawn with the identity matrix

### Meshes

Code: `web/packages/directx/src/read.ts` (`emitMesh`)

- [x] ✅ **Mesh: nVertices and vertices** — 0302, 0303 — Rodeo: reads — x, y, z per vertex, transformed by the frame, then z negated (see Handedness)
- [x] ✅ **Mesh: nFaces and faces** — 0302, 0303 — Rodeo: reads — a count and the indices per face; faces with more than three corners are triangulated (convex fan, concave earcut); faces with zero area are dropped; the vertex, face and texture-coordinate counts stop where the numbers run out (2026-12-09: a made-up count of 4 billion used to loop over undefined for minutes, now gives "the .x file has no mesh to draw" at once), and a face whose count runs past the data keeps what there is and ends the list
- [ ] 🟠 **MeshNormals** — 0302, 0303 — Rodeo: — — found, not decoded: the normals are not used, so the shading is flat
- [ ] 🟡 **MeshTextureCoords (u, v per vertex)** — 0302, 0303 — Rodeo: reads — v is written as 1 - v, so the uv is up from the lower left. The image origin is not checked against a picture
- [x] ✅ **MeshMaterialList: nMaterials, nFaceIndexes, indexes** — 0302, 0303 — Rodeo: reads — one part per material index; a single index applies to all faces
- [x] ✅ **Material reference `{ name }`** — 0302, 0303 — Rodeo: reads — resolved against the Material objects of the file (defined anywhere in it)
- [x] ✅ **Material: faceColor (r, g, b, a)** — 0302, 0303 — Rodeo: reads — the part colour, and its opacity when a is below 1
- [ ] 🟠 **Material: power, specularColor, emissiveColor** — 0302, 0303 — Rodeo: — — read past; not used
- [x] ✅ **TextureFilename** — 0302, 0303 — Rodeo: reads — the file name, found in the picked files by base name; a PNG, JPEG, WebP, GIF or BMP is placed, a TGA is decoded to a PNG (`pictureOf` in `mesh.ts`, through `tga.ts`), and anything else is a warning. Checked: the kwxport cube with `top.tga` beside it takes it as a 5 KB PNG (`bottom.tga` and `updown.tga` are not in assimp's folder and are warned); directx.check builds a TGA texture
- [ ] 🟠 **MeshFace (other template)** — 0302, 0303 — Rodeo: — — not in any sample; not read

### Animation, skinning and other data

- [x] ✅ **AnimationSet, Animation, SkinWeights** — 0302, 0303 — Rodeo: skips — counted in `skipped` by type (`animation set`, `animation`, `skin weights`); not drawn
- [ ] 🟠 **XSkinMeshHeader, VertexDuplicationIndices, AnimTicksPerSecond** — 0302, 0303 — Rodeo: — — found in the samples, not used
- [ ] 🟡 **Compressed body (tzip, bzip)** — 0303 — Rodeo: reads — inflates the MSZIP blocks (`unMszip` in directx/src/read.ts, `un_mszip` in the Rust) and reads the plain form; a block that does not inflate to its size is refused with that reason

## Handedness

Direct3D is left-handed, so each world point is written with z negated, and each triangle's corners are reversed (so the faces still point outward). The result is right-handed and still y up, with `frame` `{ mm: 1000, yUp: true }`, the same as the LightWave reader (`lwo.ts`). The .x format has no unit, so metres are assumed.

The check is in `directx.check.ts`: the point (1, 2, 3) comes out (1, 2, -3). The sample set does not settle which way is right. `Wuson.X` (`Testwuson.X`) read raw is a rotation of `Wuson.off` and `Wuson.ms3d` (the same numbers, with no mirror), and the converted file is their mirror image: every converted vertex matches `Wuson.off` under the mapping (x, -z, -y), a determinant of -1. So the raw DirectX file and the OFF and MilkShape files share one chirality on this sample, and the z flip makes them differ. The reader follows the Direct3D rule, kept on review (2026-12-07): exporters that convert to Direct3D's axes (kwxport for 3ds Max, Blender's .x exporter) write left-handed y up, so the flip gives back the model as it was drawn. `Wuson.X` looks to have been written without that conversion (its raw numbers are the right-handed OFF model turned), so it comes in mirrored; that is a fault of the sample, not the rule. See Open questions.

Winding: in the assimp test cubes (`test_cube_text.x`, `test_cube_binary.x`, `malformed_skinweights_oob.x`) the faces point inward under the Direct3D rule (a negative signed volume), while `Testwuson.X`, `BCN_Epileptic.X`, `anim_test.x` and `fromtruespace_bin32.x` point outward. The reader keeps each file's own winding sense through the flip, so these cubes come out inward too.

## Open questions

- Chirality (above). The samples cannot prove the z flip: the raw `Wuson.X` agrees with the OFF, MilkShape and AC3D files, and the converted one is their mirror. The flip is kept on the Direct3D rule; a .x made by a converting exporter with a known orientation (a model with a labelled left side, or a picture to compare against) would confirm it.
- Winding of the assimp test cubes is inward under the Direct3D rule. Only `test_cube_*.x` and `malformed_skinweights_oob.x` do this; `kwxport_test_cubewithvcolors.x` has positive volume.
- Binary STRING and INTEGER tokens are not checked against a sample (no binary sample has them).
- The 64-bit float size (0064) has no sample.
- The texture v origin is taken as 1 - v; no picture checks it.

## Next

1. Get a .x exported by a Direct3D tool (3ds Max, Blender's exporter, or the DirectX SDK samples) with a known left side, and settle the chirality with it.
2. Read MeshNormals for smooth shading (`Testwuson.X`, `BCN_Epileptic.X`).
3. Find a binary .x with strings (a TextureFilename) and check the STRING token layout.
