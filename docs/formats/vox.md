# MagicaVoxel (.vox)

MagicaVoxel, by Ephtracy, is a voxel editor. A `.vox` file is a RIFF-style tree of chunks: `VOX ` and an int32 version, then `MAIN`, whose children hold each model (a SIZE chunk, then an XYZI chunk of its voxels, one byte per x, y, z and colour index), the palette (RGBA), and, from version 200, the scene graph (nTRN transforms, nGRP groups, nSHP shapes) and the material and layer chunks. It is published (`MagicaVoxel-file-format-vox.txt`, dated 10/18/2016, and its extension notes, both in ephtracy/voxel-model under MIT). It is z up and right-handed, one voxel is one unit.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.vox` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md): 150 and 200 read |
| Byte notes | this page, the chunk layouts in the Ledger below; the spec and its extension notes are in `version-samples/vox` |
| Rodeo code | read: `web/packages/vox/src/read.ts` (`readVox`; the `merge` flag is for the checks), wired as File › Import › Import MagicaVoxel…, File › Open, a drop and the converter (`web/src/app/meshImport.ts`, `web/src/convert/read.ts`); the import asks the unit of one voxel (metres first) with z up; write: none; the package `@rodeo.build/vox` ([web/packages/vox](../../web/packages/vox)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); also in Rust (`web/packages/vox/rust`, step for step, built to `vox.wasm`, 2026-12-09), which the editor and the converter fetch the first time a MagicaVoxel file is read: it gives each plane's merged rectangles and `modelOf` (`index.ts`; op 2 in Rust, `rust/src/model.rs`, checked on 3,438 raw models in `voxWasm.check.ts`, 200,000 rectangles 4.2 ms against 12.0 in TypeScript, 2026-12-18) makes their two triangles in read.ts's order, so the model is read.ts's to the bit (14 million triangles as numbers would not pass across) |
| Checks | `web/packages/vox/src/vox.check.ts`: a 2x2x2 block (24 unit quads, 48 triangles, with merging off; 12 triangles merged), a two-colour block, a palette entry (colour index 5 is RGBA entry 4), a version 200 scene graph that moves a model by its translation, a hidden node and a hidden layer left out with a metal material named in the warnings, and the errors; then every `.vox` under the samples folder; `web/packages/vox/src/voxWasm.check.ts` (2026-12-09): `vox.wasm` against read.ts, the same model or error to the bit, on the check's files, 2,000 made-up files whole, cut and changed, the public samples and a 256³ model of 1.8 million voxels (14.4 million triangles: read.ts 19 s, vox.wasm 8 to 9 s) |
| References | MagicaVoxel-file-format-vox.txt and MagicaVoxel-file-format-vox-extension.txt (ephtracy/voxel-model, MIT). The spec's default palette is copied from its text into `vox.ts`, 256 entries. No code is taken from another reader |
| Test files | ephtracy/voxel-model samples (MIT): `vox/anim/deer.vox`, `vox/anim/horse.vox`, `vox/character/chr_cat.vox`, `vox/procedure/menger.vox`, `vox/procedure/ff1.vox`, `vox/procedure/maze2D.vox`, `vox/scan/teapot.vox`, `vox/monument/monu9.vox`, all version 150; opengametools' demo files (jpaver/opengametools `demo/vox`, from MagicaVoxel 0.99.3): `chr_knight.vox`, `doom.vox`, `test_groups.vox`, `test_multiple_model_scene.vox` (version 150 with scene graphs) and `test_meta_chunk.vox` (version 200). The spec and extension notes and the licence are copied too. Folder and `SOURCES.tsv` in `version-samples/vox`, outside the repo |
| Last swept | 2026-12-07 against `4f79650f` |

## Versions

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 150 | `VOX ` then int32 150 | models: PACK (animation frames), SIZE and XYZI pairs, an optional RGBA palette and the MATT chunks; files from MagicaVoxel 0.99 on also carry the scene graph (nTRN, nGRP, nSHP), MATL, LAYR, rOBJ and IMAP under version 150 | ✅ read. Samples: the eight ephtracy files and four opengametools files with scene graphs |
| 200 | `VOX ` then int32 200 | the same chunks; adds rCAM and NOTE, and META (not in the extension notes) | ✅ read. Sample: `test_meta_chunk.vox` (one 40-voxel cube, with a META chunk) |
| other | any other int32 | not described here | ⬜ refused naming the version |

## Ledger

Every chunk of the file, from the outside in.

### Container

Code: `web/packages/vox/src/read.ts` (`readVox`, the chunk walk)

- [x] ✅ **File magic and version** — 150, 200 — Rodeo: reads — `VOX ` and an int32; the chunk tree starts at byte 8
- [x] ✅ **Chunk header** — 150, 200 — Rodeo: reads — id (4 bytes), int32 content length N, int32 children length M, then N bytes of content and M bytes of child chunks; a chunk that runs past the file is refused
- [x] ✅ **MAIN** — 150, 200 — Rodeo: reads — its children are the chunks above; a file without MAIN is refused

### Models

- [x] ✅ **SIZE** — 150, 200 — Rodeo: reads — x, y, z as int32, the model's size
- [x] ✅ **XYZI** — 150, 200 — Rodeo: reads — the voxel count, then x, y, z and colour index, one byte each. Each voxel is a filled cell of its model. A count larger than the chunk holds reads only the voxels that are there (2026-12-09; before, a corrupt count read past the chunk and could run out of memory)
- [ ] 🟡 **PACK (animation frames)** — 150 — Rodeo: reads — the frame count only. Without a scene graph only the first model is placed (the rest are counted as `animation frame`). The 0.98.2 animation files are not in the samples
- [x] ✅ **Model order** — 150, 200 — Rodeo: reads — a model's id is its place in the file's SIZE and XYZI order; a shape node names models by that id, and a bad id is refused

### Palette

- [x] ✅ **RGBA** — 150, 200 — Rodeo: reads — 256 entries of r, g, b, a; colour index i uses entry i - 1 (the spec's palette[i + 1] = entry i), and the alpha byte is not used
- [x] ✅ **Default palette** — 150, 200 — Rodeo: reads (as the table in `vox.ts`) — used when the file has no RGBA chunk. Index 1 is white, from the spec's 0xAABBGGRR values
- [ ] 🟡 **IMAP (palette index map)** — 150 (0.99 on), 200 — Rodeo: passes over — taken as the palette editor's display order, so the voxels' colour indices still name RGBA entries directly; `test_multiple_model_scene.vox` has one. Not checked against a MagicaVoxel picture

### Scene graph (version 200)

Code: `web/packages/vox/src/read.ts` (`walk`, `rotation`, `mulRot`)

- [x] ✅ **nTRN: node id, attributes, child, reserved, layer, frames** — 200 — Rodeo: reads — the child id, and frame 0's `_r` (the packed rotation byte, decoded as the spec gives) and `_t` (the translation, three ints). Node 0 is the root
- [x] ✅ **nTRN `_hidden` and layer** — 150 (0.99 on), 200 — Rodeo: reads — a node with `_hidden` 1, or on a layer whose LAYR has `_hidden` 1, is left out with everything under it and counted as `hidden object` (built check)
- [ ] 🟡 **nTRN: further frames, `_f`, `_name`** — 200 — Rodeo: — — only frame 0 is used (no animation is drawn); node names are not used for the parts
- [x] ✅ **nGRP: node id, attributes, children** — 200 — Rodeo: reads — each child is placed with its parent's transform
- [x] ✅ **nSHP: node id, attributes, models (model id and attributes)** — 200 — Rodeo: reads — each listed model is placed with the accumulated transform. The model's `_f` (frame) is not read
- [x] ✅ **Rotation byte** — 200 — Rodeo: reads — bits 0 to 1 and 2 to 3 are the non-zero columns of rows 0 and 1, row 2 takes the remaining column, bits 4 to 6 are the signs; the matrix is row-major, world = R * v (checked for the permutation rule by the built check only)
- [ ] 🟡 **Model centre** — 150, 200 — Rodeo: uses — a placed model turns about its centre at size / 2 rounded down on each axis. The spec does not give the centre; this is the usual convention and is not checked against a picture. The opengametools scenes come out standing on z 0, which agrees
- [x] ✅ **No scene graph** — 150 — Rodeo: reads — each model stands on z 0 about its middle across (its centre raised by size z / 2), as MagicaVoxel shows an old file

### Other chunks

- [ ] 🟠 **MATT (version 150 material)** — 150 — Rodeo: reads the type — int32 id, int32 type (0 diffuse, 1 metal, 2 glass, 3 emit), then weight and property bits not read; a type other than diffuse is named in the warnings as drawn in its plain colour (deer and horse have 255 MATT chunks each, all diffuse)
- [ ] 🟠 **MATL (materials)** — 150 (0.99 on), 200 — Rodeo: reads `_type` — a type other than `_diffuse` (`_metal`, `_glass`, `_emit`, `_blend`, `_media`) is named in the warnings; roughness, index of refraction, emission and the rest are not used
- [x] ✅ **LAYR (layers)** — 150 (0.99 on), 200 — Rodeo: reads — int32 id, attributes (`_hidden` read; `_name` and `_color` not used), int32 reserved
- [ ] 🟠 **rOBJ (render settings), rCAM (camera), NOTE (palette names)** — 150 (0.99 on), 200 — Rodeo: passes over — the editor's own settings, not part of the model, so they are not counted either
- [ ] ⬜ **META** — 200 — Rodeo: counts — `skipped["META chunk"]`; seen in `test_meta_chunk.vox`, not in the extension notes. Its contents are not looked at yet

### Faces

Code: `web/packages/vox/src/read.ts` (the face pass and `planes`)

- [x] ✅ **Hidden faces** — 150, 200 — Rodeo: reads — a face is emitted only between a filled cell and an empty one, across all placed models together, so faces inside a block and between two filled cells are never drawn
- [x] ✅ **Greedy merging** — 150, 200 — Rodeo: reads — coplanar faces of one colour merge into rectangles; `merge` off gives unit quads (the check's 24 quads)
- [x] ✅ **Parts** — 150, 200 — Rodeo: reads — one part per colour index, named `<file name> colour N`, with its palette colour

## Handedness

MagicaVoxel is z up and right-handed, and one voxel is one unit, so the points are placed as they are; `frame` is z up with a voxel a metre, which the converter uses, and File › Import asks the unit (z up first). The rotation bytes are applied as the spec's row-major matrix (world = R * v); the check covers a translation only.

## Open questions

- The model centre rule (size / 2 rounded down) is not in the spec. Use a version 200 file with a rotated model, drawn in MagicaVoxel, to settle it.
- IMAP is taken as the palette editor's order and not applied; check a file that reorders its palette against MagicaVoxel's picture.
- What the META chunk holds (seen once, in a version 200 file).
- The 0.98.2 PACK animation has no sample; only the first frame is placed.

## Next

1. Find a `.vox` with a rotated frame and check the centre rule and the rotation bytes against MagicaVoxel's own picture.
2. Decode META.
3. Name parts after their nodes' `_name`.
