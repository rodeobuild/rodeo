# MilkShape 3D (.ms3d)

MilkShape 3D, by Chumbalum Soft, is a low-poly modeller whose `.ms3d` file is a little-endian binary model: a header, then the vertices, the triangles, the groups (each a list of triangles with a name and a material), the materials, and an animation header with the joints. Versions 3 and 4 share the layouts read here. It is published (the MilkShape 3D file format specification, the ms3dspec.h structs); it has no units and is y up.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.ms3d` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md): version 4 read, version 3 untested; see the Versions table |
| Byte notes | this page, the record layouts in the Ledger below |
| Rodeo code | read: `web/packages/ms3d/src/read.ts` (`readMs3d`), wired as File › Import › Import MilkShape 3D…, File › Open, a drop and the converter (`web/src/app/meshImport.ts`, `web/src/convert/read.ts`); the import asks the unit and whether y is up (metres, y up first); pictures picked or dropped with the file are its textures; write: none; the package `@rodeo.build/ms3d` ([web/packages/ms3d](../../web/packages/ms3d)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); also in Rust (`web/packages/ms3d/rust`, step for step, built to `ms3d.wasm`, 2026-12-09), which the editor and the converter fetch the first time a MilkShape file is read |
| Checks | `web/packages/ms3d/src/ms3d.check.ts`: a version 4 file built in code (3 vertices, a triangle with uvs, a group, a material with red diffuse, 0.25 transparency and a texture); a version 3 file; the version 5, bad magic and cut-off errors; then every `.ms3d` in the samples folder; `web/packages/ms3d/src/ms3dWasm.check.ts` (2026-12-09): `ms3d.wasm` against read.ts, the same model or error to the bit, on the check's files, thousands of made-up version 3 and 4 files whole, cut and changed, the public samples and a 5.7 MB file of 65,000 triangles (read.ts 79 ms, ms3d.wasm 26 ms) |
| References | MilkShape 3D's file format specification (the ms3dspec.h structs, as published with the program). The header was not downloaded in this pass: the struct sizes were worked from the spec as known and confirmed by reading the four samples to their end (below). No code is taken from assimp or another reader |
| Test files | assimp's `test/models/MS3D/` (BSD-3-Clause): `Wuson.ms3d`, `jeep1.ms3d` with `jeep1.jpg` and its readme, `twospheres.ms3d`, `twospheres_withmats.ms3d`. Folder and `SOURCES.tsv` in `version-samples/ms3d`, outside the repo |
| Last swept | 2026-12-07 against `4f79650f` |

## Versions

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 3 | `MS3D000000`, then int32 3 | the same vertex, triangle, group and material records as version 4, read here the same way | 🟡 read; no version 3 sample (the built check only) |
| 4 | `MS3D000000`, then int32 4 | the version every sample uses | ✅ read. Samples: all four files |
| other | any other int32 | not described here | ⬜ refused naming the version |

## Ledger

Every record of the file, in file order. Sizes are the spec's.

### Header and vertices

Code: `web/packages/ms3d/src/read.ts` (`readMs3d`)

- [x] ✅ **Magic and version** — 3, 4 — Rodeo: reads — 10 bytes `MS3D000000`, then int32 (3 or 4)
- [x] ✅ **Vertex count** — 3, 4 — Rodeo: reads — uint16
- [x] ✅ **Vertex: x, y, z** — 3, 4 — Rodeo: reads — three floats, drawn as they are (the points are not turned)
- [ ] 🟠 **Vertex: flags, bone id, reference count** — 3, 4 — Rodeo: — — read past; not used (the bone id is for joints, which are not read)

### Triangles

- [x] ✅ **Triangle count** — 3, 4 — Rodeo: reads — uint16
- [x] ✅ **Triangle: vertex indices** — 3, 4 — Rodeo: reads — three uint16, checked against the vertex count (out of range is refused)
- [x] ✅ **Triangle: s and t** — 3, 4 — Rodeo: reads — one texture coordinate per corner, placed on the part's texture when its material has one. The t origin (lower left, as OpenGL takes it) is assumed and not checked against a picture
- [ ] 🟠 **Triangle: flags, vertex normals, smoothing group, group index** — 3, 4 — Rodeo: — — read past; the normals are not used (the flat shading is the importer's), and the group index is redundant with the group's own list

### Groups

- [x] ✅ **Group count and group** — 3, 4 — Rodeo: reads — one part per group; the group's triangle indices (checked against the triangle count) give its faces
- [x] ✅ **Group name** — 3, 4 — Rodeo: reads — 32 bytes, NUL-terminated, Latin-1, read as windows-1252 (format's `decodeLatin1`, what browsers' `TextDecoder("latin1")` gives; Node's gives C1 controls for 0x80 to 0x9f, so read.ts no longer uses TextDecoder, 2026-12-09); the part takes it (`group N` when empty)
- [x] ✅ **Group material index** — 3, 4 — Rodeo: reads — a signed byte; -1 or out of range is a plain part
- [ ] 🟠 **Group flags** — 3, 4 — Rodeo: — — read past (the selected and hidden bits of the editor)

### Materials

- [x] ✅ **Material count and material** — 3, 4 — Rodeo: reads — 361 bytes each: a 32-byte name, ambient, diffuse, specular and emissive (4 floats each), shininess, transparency, a mode byte, a 128-byte texture path and a 128-byte alpha-map path
- [x] ✅ **Diffuse red, green, blue** — 3, 4 — Rodeo: reads — the part colour
- [x] ✅ **Transparency** — 3, 4 — Rodeo: reads — the part's opacity when it is above 0 and below 1. The field is named transparency in the spec, but in `twospheres_withmats.ms3d` it equals the diffuse alpha (1.0 and 0.84), so it holds the opacity; the sample is the evidence
- [x] ✅ **Texture path** — 3, 4 — Rodeo: reads — found in the picked files by base name (`jeep1.ms3d` names `.\jeep1.jpg`); a PNG, JPEG, WebP, GIF or BMP is placed, a TGA decoded to a PNG (`pictureOf` in `mesh.ts`), and a missing file is a warning
- [ ] 🟠 **Ambient, specular, emissive, shininess, mode** — 3, 4 — Rodeo: — — read past; not used
- [ ] 🟠 **Alpha-map path** — 3, 4 — Rodeo: — — read past; not used

### Animation and joints

- [x] ✅ **Animation header (fps, current time, total frames)** — 3, 4 — Rodeo: skips — 12 bytes, read past (the fps is 24 or 1 in the samples)
- [x] ✅ **Joint count** — 3, 4 — Rodeo: counts — `skipped.joint`; no sample has joints
- [ ] ⬜ **Joint records** — 3, 4 — Rodeo: — — not read; the joints are not drawn and no sample has any

### After the joints

- [ ] ⬜ **Trailing data** — 4 — Rodeo: — — the samples end with bytes the reader does not read: 1780 bytes after the joint count in `twospheres.ms3d` and `twospheres_withmats.ms3d`, 29682 in `Wuson.ms3d`, none in `jeep1.ms3d`. Their meaning (comments, editor data, or the version 4 extensions) is not known

## Handedness

The reader draws MilkShape's points as they are. MilkShape is y up. The samples say which chirality its files share: `Wuson.ms3d` has the same numbers as `Wuson.off` (2078 of 2083 vertices identical, and the rest by rounding), so MilkShape's coordinates here agree with OFF's raw coordinates. `Wuson.X` read raw is a rotation of both, and the DirectX reader's z flip makes it their mirror (see `x.md`). No mirror is applied to MilkShape, and `frame` is left unset (the file has no units): File › Import asks the unit and the up axis (metres, y up first), and the converter takes metres, y up. The samples' sizes vary widely (`Wuson.ms3d` 3 units long, `twospheres.ms3d` 230), so the unit is the user's to give.

## Open questions

- The trailing bytes after the joints (above): 1780 and 29682 bytes unexplained.
- The transparency field's name and meaning: the samples say it is the opacity. A file with transparency between 0 and 1 on a material that is opaque in MilkShape would settle it.
- The t origin of the texture coordinates: assumed lower left, not checked against a picture. `jeep1.jpg` is a photograph of a jeep that could show which way is up.
- Version 3 has no sample.

## Next

1. Work out the trailing data after the joints from `Wuson.ms3d` (29682 bytes), first checking whether it holds the version 4 extensions the spec describes.
2. Check the texture t origin on `jeep1.ms3d` against `jeep1.jpg`.
3. Find a version 3 `.ms3d` and check it reads the same.
