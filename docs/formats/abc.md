# Alembic (.abc)

Alembic is the interchange format for animated scenes, written by Maya, Houdini, Blender, 3ds Max, Cinema 4D and most animation tools. It was made at Sony Pictures Imageworks and Industrial Light & Magic and is published: the library is open source under BSD-3-Clause, with its own source and test files. A file is a container (the Ogawa stream layout, from Alembic 1.5 on) holding a tree of objects, each with typed properties (a polygon mesh's points and faces, a transform's operations). Alembic 1.0 to 1.1 wrote an older HDF5 layout, which Rodeo does not read.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.abc` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#alembic): HDF5 (refused) and Ogawa (read in part) |
| Byte notes | this page: the container and schema layouts in the ledger, checked against the bytes of the public samples below |
| Rodeo code | read: `web/packages/alembic/src/read.ts` (`readAbc`, and `readAbcInfo` for the archive's versions and schemas), as **File › Import › Import Alembic…**, File › Open, a drop and the converter; write: none; the package `@rodeo.build/alembic` ([web/packages/alembic](../../web/packages/alembic)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); also in Rust (`web/packages/alembic/rust`, step for step, built to `alembic.wasm`, 2026-12-09), which the editor and the converter fetch the first time an Alembic file is read and use in place of read.ts (the same model to the bit; the TypeScript reads when the module is missing or traps) |
| Checks | `web/packages/alembic/src/alembic.check.ts`: a synthetic Ogawa writer builds a cube under rotate-then-translate, a nested scale, inherits off, a matrix op and a mirror; hidden and visible meshes; Points, FaceSet and material counts; an animated mesh; a SubD smoothed; a 500,000-triangle grid timed; HDF5, unfinished and non-Alembic refusals; then every public sample; `web/packages/alembic/src/alembicWasm.check.ts` (2026-12-09): `alembic.wasm` against read.ts, the same `readAbc` and `readAbcInfo` result or error to the bit, on the check's archives, 2,500 made-up archives whole, cut and scrambled, the 24 public samples, and a 1,000,000-quad archive (read.ts 0.8 to 1.0 s, alembic.wasm 0.5 s) |
| References | Alembic, BSD-3-Clause (Lucasfilm Ltd. and Sony Pictures Imageworks Inc.; licence text in `web/public/licences/alembic.txt`): `lib/Alembic/Ogawa/IStreams.cpp`, `IGroup.cpp`, `IData.cpp`; `lib/Alembic/AbcCoreOgawa/ArImpl.cpp`, `OrData.cpp`, `CprData.cpp`, `ReadUtil.cpp`, `Foundation.h`, `AprImpl.cpp`, `SprImpl.cpp`; `lib/Alembic/AbcGeom/XformOp.cpp`, `XformSample.cpp`, `IXform.cpp`, `IPolyMesh.cpp`, `ISubD.cpp`. Followed for the byte layout and the op and matrix rules; the code is written again in TypeScript, with the sources named in the header of `abc.ts` |
| Test files | public samples only, listed with their source and licence in `SOURCES.tsv` in the samples folder (not in the repo): Alembic's own test files (`lib/Alembic/AbcCoreOgawa/Tests/`, BSD-3-Clause), Unity's Alembic package test data (Unity Companion License, used locally only, not committed), and ofxAlembic's example files (MIT) |
| Last swept | 2026-12-07 against `68fd3215` |

## Versions

How each layout is told apart and what changed. The marker is the first bytes of the file.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| HDF5 (Alembic 1.0 to 1.1) | `\x89HDF\r\n\x1a\n` | the whole container is HDF5 groups and datasets, not Ogawa | ⬜ not decoded; refused with the re-export advice (`ofx/example-read-sample.abc` and `ofx-big/alembic_test.abc` from ofxAlembic are this layout) |
| Ogawa, file version 1 (Alembic 1.5 on) | `Ogawa`, `0xFF`, `0x00 0x01` | the stream layout Rodeo reads. Library versions seen in the archives: 10501 (1.5.1), 10504 (1.5.4), 10705 (1.7.5), 10712 (1.7.12), 10803 (1.8.3), 10809 (1.8.9), 10811 (1.8.11) | 🟡 read: meshes, Xforms, visibility, at the first sample; see the ledger |
| Ogawa, any other version | `Ogawa`, `0xFF`, bytes 6-7 not `0x00 0x01` (`badver.abc` has `0xF1 0x01`) | not a layout Alembic reads | refused |
| Archive file version | int32 in root child 0 | 0 in every file seen; Alembic's own `ALEMBIC_OGAWA_FILE_VERSION` is 0 | ✅ must be 0 |

Schema versions seen: `AbcGeom_Xform_v3` (every Xform), `AbcGeom_PolyMesh_v1`, `AbcGeom_SubD_v1`, `AbcGeom_Points_v1`, `AbcGeom_Curve_v2`, `AbcGeom_Camera_v1`, `AbcGeom_FaceSet_v1`, `AbcMaterial_Material_v1`. Xform v1 and v2 are accepted by the same reader but no sample has one.

## Ledger

Every part of the file, from the outside in. Frame 0 is the only frame read: Alembic keeps every sample, and Rodeo takes the first one of each property.

### Container

Code: `web/packages/alembic/src/read.ts` (`Ogawa`, `readArchive`)

- [x] ✅ **Magic "Ogawa"** — Ogawa 1.5 on — Rodeo: reads — bytes 0 to 4; anything else is "neither the Ogawa header nor the HDF5 one"
- [x] ✅ **Frozen byte** — Ogawa 1.5 on — Rodeo: reads — byte 5, `0xFF` when the file was closed; any other value is refused as not closed cleanly
- [x] ✅ **Ogawa version** — Ogawa 1.5 on — Rodeo: reads — bytes 6 and 7, read as `(b6 << 8) | b7` (IStreams.cpp), so `0x00 0x01` is 1; other values refused (`badver.abc`: `0xF101`)
- [x] ✅ **Root group pointer** — Ogawa 1.5 on — Rodeo: reads — u64 little-endian at byte 8
- [x] ✅ **Group** — Ogawa 1.5 on — Rodeo: reads — u64 child count, then one u64 pointer per child; a count the file cannot hold is read as empty, as IGroup.cpp does
- [x] ✅ **Child pointer** — Ogawa 1.5 on — Rodeo: reads — top bit set means a data block and the low 63 bits its position; a pointer of 0 is the empty group
- [x] ✅ **Data block** — Ogawa 1.5 on — Rodeo: reads — u64 size, then the bytes; read in place (a view of the file), never copied

### Archive entries

Code: `web/packages/alembic/src/read.ts` (`readArchive`), following ArImpl.cpp

- [x] ✅ **Root child 0: archive file version** — Ogawa 1.5 on — Rodeo: reads — int32, must be 0
- [x] ✅ **Root child 1: library version** — Ogawa 1.5 on — Rodeo: reads, into `info.libraryVersion` — int32 at least 9999; the seen values are listed under Versions (1.8.11 is 10811)
- [x] ✅ **Root child 2: top object** — Ogawa 1.5 on — Rodeo: reads — the group of the archive's root object (named ABC, path `/`); its children are the top-level objects
- [ ] 🟡 **Root child 3: archive metadata** — Ogawa 1.5 on — Rodeo: reads into `info.archiveMeta` — a string of `key=value` pairs separated by `;`. Seen keys: `_ai_AlembicVersion`, `_ai_Application` (Maya 2023 AbcExport, Houdini 18.5 and 19.5, 3ds Max 2022, Cinema4D, XGen Spline Abc Writer), `_ai_DateWritten`. Nothing in it gives the units
- [ ] 🟡 **Root child 4: time samplings** — Ogawa 1.5 on — Rodeo: counts only — each entry is a u32 max sample, an f64 time per cycle, a u32 count and that many f64 times. The times are not read: only the first sample of each property is used
- [x] ✅ **Root child 5: indexed metadata** — Ogawa 1.5 on — Rodeo: reads — a list of strings, each a byte of length and its text; index 0 is the empty string, and object and property headers name entries by index (`0xFF` means the string is inline)

### Objects

Code: `web/packages/alembic/src/read.ts` (`objectHeaders`, `visit`), following OrData.cpp and ReadUtil.cpp

- [x] ✅ **Object group layout** — Ogawa 1.5 on — Rodeo: reads — child 0 is the object's properties (a compound), children 1 to n are its child objects, the last child is the headers
- [x] ✅ **Object header** — Ogawa 1.5 on — Rodeo: reads — u32 name length, the name, a u8 metadata index (`0xFF` then a u32 length and an inline string); the metadata's `schema=` gives the object's schema
- [ ] 🟡 **Hashes at the end of each header block** — Ogawa 1.5 on — Rodeo: skips — the last 32 bytes of the headers block are the properties hash and the children hash (OrData.cpp). Read past, not checked, so a damaged file is not caught by its digests
- [x] ✅ **Visibility** (`visible`, a scalar int8 in an object's properties) — Ogawa 1.5 on — Rodeo: reads at the first sample — 0 hides the object and its children, 1 shows it, -1 inherits the parent's state. A hidden mesh is left out and counted as `hidden mesh`. Animated visibility is read at frame 0 only (`unity-visibility/mesh_static_visibilityAnim_15_24fps.abc` has 15 samples, and is visible at frame 0)

### Property headers

Code: `web/packages/alembic/src/read.ts` (`propHeaders`), following ReadUtil.cpp `ReadPropertyHeaders`. The header of each property is one u32 bit field, then its fields in order.

- [x] ✅ **Property type, bits 0–1** — Ogawa 1.5 on — Rodeo: reads — 0 compound, 1 scalar, 2 array (3 is read as an array, as Alembic does)
- [x] ✅ **Size hint, bits 2–3** — Ogawa 1.5 on — Rodeo: reads — how many bytes the counts and name lengths take: 0 is one byte, 1 two, 2 four; 3 is refused
- [x] ✅ **POD type, bits 4–7** — Ogawa 1.5 on — Rodeo: reads — 0 bool, 1 to 8 integers, 9 float16, 10 float32, 11 float64; 12 and 13 are strings (not read); 14 and 15 refused
- [ ] 🟡 **Time sampling index, bit 8** — Ogawa 1.5 on — Rodeo: reads the index — not used: only sample 0 is read
- [ ] 🟡 **First and last changed sample, bit 9** — Ogawa 1.5 on — Rodeo: reads — with bit 11 (constant) it sets which stored slot sample 0 uses; it is always slot 0 (`verifyIndex` in Foundation.h)
- [ ] 🟠 **Homogeneous flag, bit 10** — Ogawa 1.5 on — Rodeo: — located, not used
- [x] ✅ **Extent, bits 12–19** — Ogawa 1.5 on — Rodeo: reads — components per element (3 for a point, 2 for a uv, 16 for a matrix)
- [x] ✅ **Metadata index, bits 20–27** — Ogawa 1.5 on — Rodeo: reads — index into the indexed metadata, `0xFF` for an inline string
- [ ] ⬜ **Bits 28–31** — Ogawa 1.5 on — Rodeo: — not read by Alembic's own reader either, and nothing was checked against a writer that sets them
- [x] ✅ **Name, and inline metadata** — Ogawa 1.5 on — Rodeo: reads — the name is read in the hint's width; a missing name is refused

### Samples

Code: `web/packages/alembic/src/read.ts` (`scalarBytes`, `arrayValues`), following SprImpl.cpp, AprImpl.cpp and ReadUtil.cpp `ReadDimensions`

- [x] ✅ **Scalar sample** — Ogawa 1.5 on — Rodeo: reads — a 16-byte key, then the bytes (extent × POD size); the key is skipped
- [x] ✅ **Array sample** — Ogawa 1.5 on — Rodeo: reads — a 16-byte key, then the data; the dims (u64 per rank) give the point count, or the data's size does when there are no dims (`ReadDimensions`)
- [ ] 🟡 **Sample key digest** — Ogawa 1.5 on — Rodeo: skips — 16 bytes at the start of every sample. Alembic uses it to share identical samples (ArraySampleKey); not checked, and the hash type (MD5 in Alembic's own writer) is not verified here
- [ ] 🟡 **Samples after the first** — Ogawa 1.5 on — Rodeo: — not read, on purpose. A mesh or Xform with more than one sample is named in `warnings`

### AbcGeom_Xform_v3

Code: `web/packages/alembic/src/read.ts` (`xformOf`, `localMatrix`, `opMatrix`), following XformOp.cpp, XformSample.cpp and IXform.cpp

- [x] ✅ **`.xform` compound** — v3 — Rodeo: reads — holds `.ops`, `.vals` and `.inherits`; an Xform without it is the identity
- [x] ✅ **`.ops` (uint8 codes)** — v3 — Rodeo: reads — each code is `type << 4 | hint`: 0 scale, 1 translate, 2 rotate (an axis and an angle in degrees), 3 matrix (16 values, row-major, translation in the last row), 4, 5 and 6 rotate about X, Y and Z (one angle). Codes seen: 0, 16, 48, 64, 80, 96. A type above 6 is warned and the rest of the transform is left out
- [x] ✅ **`.vals` (f64 channels)** — v3 — Rodeo: reads — the channels of every op in order: scale 3, translate 3, rotate 4, matrix 16, rotate X/Y/Z 1 each. Ops compose in list order, the first being outermost, as XformSample.cpp multiplies them: `p × scale × rotate × translate` for a list of scale, rotate, translate
- [x] ✅ **`.inherits`** — v3 — Rodeo: reads — a bool; false stops the parent's transform applying to this object and its children
- [ ] 🟡 **Op hints (low nibble of each code)** — v3 — Rodeo: ignores — the rotate-orientation hint and Maya's shear-matrix hint are not applied
- [ ] 🟡 **Rotation sense** — v3 — Rodeo: uses Imath's right-handed axis-angle matrix — checked against a synthetic quarter turn in `abc.check.ts`, not against a public file that rotates (the samples' rotations are all zero)
- [ ] ⬜ **`isNotConstantIdentity`** — v3 — Rodeo: — a bool beside `.xform` in some Xforms (`cubes_coloured`, `rgba_grid`); not read. Its meaning is not known
- [ ] ⬜ **Xform v1 and v2** — Rodeo: — the reader accepts the schema name, but no sample has one, so the layout is unchecked

### AbcGeom_PolyMesh_v1

Code: `web/packages/alembic/src/read.ts` (`meshOf`), following IPolyMesh.cpp

- [x] ✅ **`.geom` compound** — v1 — Rodeo: reads — holds the points and faces; a mesh without it is warned
- [x] ✅ **`P` (points)** — v1 — Rodeo: reads — an array of extent 3 (float32 in every sample; other PODs converted)
- [x] ✅ **`.faceIndices`** — v1 — Rodeo: reads — int32 corner indices, read in any integer type
- [x] ✅ **`.faceCounts`** — v1 — Rodeo: reads — int32 corners per face. Each face is fan-triangulated, keeping the order; a face of fewer than 3 corners, or with a bad index, is left out and warned
- [x] ✅ **Winding** — v1 — Rodeo: reverses each face, so faces point outward in a right-handed frame. The public Maya and Houdini cubes list their corners clockwise seen from outside (their signed volume reads -1 in file order); after the reversal all their faces point out (volume +1). A mirrored placement (negative determinant) flips back, so the faces stay outward
- [ ] ⬜ **`uv`** (compound, extent-2 float32 array with its indices) — v1 — Rodeo: — not read; seen in the samples, so texture coordinates are a next step
- [ ] ⬜ **`N` (normals)** — v1 — Rodeo: — not read; Rodeo shades its own normals
- [ ] ⬜ **`.selfBnds`** (box, six f64) — v1 — Rodeo: — not read
- [ ] ⬜ **`.arbGeomParams`** — v1 — Rodeo: — not opened. `cubes_coloured` is the sample that probably carries per-face or per-point colours here
- [ ] ⬜ **`.userProperties`, `.faceset`, `.material`** — v1 — Rodeo: — not opened

### AbcGeom_SubD_v1

Code: `web/packages/alembic/src/read.ts` (`meshOf`)

- [x] ✅ **Cage points and faces** — v1 — Rodeo: reads the same as PolyMesh (`P`, `.faceIndices`, `.faceCounts`)
- [ ] 🟡 **Subdivision (`.scheme`, `.creaseIndices`, `.creaseLengths`, `.creaseSharpnesses`, `.cornerIndices`, `.cornerSharpnesses`, `.interpolateBoundary`)** — v1 — Rodeo: reads — a SubD is an explicit subdivision surface, so a `catmull-clark` one (or one naming no scheme) is subdivided two levels (the schema names none), with its creases (10 is sharp for good), sharp corners and boundary rule (2, edge only, rounds the border's corners). Another scheme, or a mesh past 300,000 smoothed faces in the file, stays its cage, counted "smooth mesh kept as its cage". Checked: `alembic.check.ts` and the two public `unity` SubD samples (192 cage triangles to 3,072)
- [ ] ⬜ **Holes (`.holes`), `.faceVaryingInterpolateBoundary`** — v1 — Rodeo: — not read

### Other schemas (counted in `skipped`)

Code: `web/packages/alembic/src/read.ts` (`kindOf`, `skipLabel`)

- [ ] 🟠 **AbcGeom_Points_v1** — v1 — Rodeo: counts as `point` — the points' positions and widths are not read (`ofx/example-write-sample.abc`)
- [ ] 🟠 **AbcGeom_Curve_v2** (curves; the schema name says Curve, not Curves) — v2 — Rodeo: counts as `curve` — not read (`unity/singleCurve.abc`, `ofx/example-read-sample_ogawa.abc`)
- [ ] 🟠 **AbcGeom_Camera_v1** — v1 — Rodeo: counts as `camera` — not read (`ofx/example-write-sample.abc`)
- [ ] 🟠 **AbcGeom_FaceSet_v1** — v1 — Rodeo: counts as `face set` — not read; its faces are not assigned to the mesh (`unity/twoTriangles_facesetOrder_1f_24fps.abc`)
- [ ] 🟠 **AbcMaterial_Material_v1** — v1 — Rodeo: counts as `material` — not read (`alembic-repo/bad_strings_ogawa.abc`)
- [ ] ⬜ **AbcGeom_NuPatch, AbcGeom_Light** — v1 and up — Rodeo: counts under the schema's name if met (not seen in any sample)
- [ ] ⬜ **Any other schema** — Rodeo: counts under its own schema name in `skipped`; its contents are not read

### Refusals

Code: `web/packages/alembic/src/read.ts` (`readArchive`)

- [ ] ⬜ **HDF5 layout (Alembic 1.0 to 1.1)** — HDF5 — Rodeo: refuses — detected by the `\x89HDF` magic; the message names the HDF5 layout and says to re-export as Ogawa. Not decoded: its groups, datasets and attributes are not known
- [x] ✅ **Refusals with messages** — all — Rodeo: — a file that is not Alembic, an unfinished or a non-Ogawa header, a bad archive root, and a data block or header that runs past the file end are each refused with a message naming the fault

### Units and axes

- [ ] ⬜ **Units** — Ogawa 1.5 on — Rodeo: — the archive keeps no unit. `frame` is left unset so the import asks. The public samples do not settle it: a Houdini cube is 1 unit across, a 3ds Max liquid is in the hundreds, and the Alembic 1.8.9 box is 100 units across, so the scale depends on the writer's settings
- [ ] 🟡 **Up axis** — Alembic — Rodeo: — the format says right-handed with Y up, and the points are kept as the file has them, with no turn. No public sample was checked for its up axis, so the claim rests on the format's own statement

## Open questions

Things seen in files that nobody has explained yet, with where they were seen.

- `unity/cube_visibility_enabled.abc` has `visible` 0 at its only sample, so the cube is hidden at frame 0 and left out (`hidden mesh`), and the file reads as zero parts. Not decided: whether a hidden mesh is left out or brought in and marked hidden.
- `ofx/example-read-sample_ogawa.abc`: the Cinema 4D cloner and emitter shapes have 91 and 89 point samples, but no points (the cloner) or no faces (the emitter) at frame 0. Reading a later frame would give them faces.
- `unity/cubes_coloured.abc` and `unity/cubes_normals.abc`: per-face or per-point colour and normal parameters sit in `.arbGeomParams` and `N`; not opened. Which scope and PODs they use is not checked.
- `isNotConstantIdentity` (bool, beside `.xform`) in `unity/cubes_coloured.abc` and `unity/rgba_grid.abc`: its meaning is not confirmed.
- The 16-byte sample key: the hash type is assumed to be MD5 (as Alembic's own writer uses) and is not checked.
- Property header bits 28–31: never checked against a writer that sets them.
- Rotation sense: the axis-angle matrix uses Imath's convention. No public file in the samples rotates, so only the synthetic quarter turn checks it.
- Xform v1 and v2 layouts: no sample. The reader accepts the schema name anyway.
- HDF5 layout (Alembic 1.0 to 1.1): two public files (`ofx/example-read-sample.abc`, `ofx-big/alembic_test.abc`) are refused. Nothing is decoded, so a decoder would be a separate job.
- Units: no sample states them. A Houdini cube, a Maya cube and the Alembic 1.8.9 box all look unit-free.

## Next

1. Read the first `uv` and `N` samples of a PolyMesh (`unity/cubes_normals.abc`, `unity/deformingSubdTest.abc`) into the part's UVs, moving the `uv` line to 🟡.
2. Read `.arbGeomParams` colours from `unity/cubes_coloured.abc`, to give each part its colour, moving that line to 🟡.
3. Pick a frame: map a chosen time to a stored sample through the time samplings (the slot mapping in `verifyIndex` is already there), so a later frame can be drawn. Needs the time-sampling line read.
4. Decide how to treat `visible` at frame 0 (see the open question on `cube_visibility_enabled.abc`).
5. Check the Xform rotation sense on a public file that rotates, then mark the rotation line ✅.
