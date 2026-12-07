# USD (.usd, .usda, .usdc, .usdz)

Pixar's Universal Scene Description: a layer of prims (named nodes, each with a type, transforms, attributes, materials and children) that other tools and renderers compose. A layer comes in two forms: text (`.usda`, starts `#usda 1.0`) and binary "crate" (`.usdc`, starts `PXR-USDC`), and a `.usd` file may hold either. A `.usdz` is an uncompressed zip whose first file is the root layer, with the textures and other files beside it, aligned to 64 bytes so they can be mapped. OpenUSD (Pixar, Apache-2.0) is the open reference and is published as source and docs; Apple's AR Quick Look reads `.usdz`.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.usd`, `.usda`, `.usdc`, `.usdz` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#usd-usdz-usd-usda-usdc) has the import/export tick for every version |
| Byte notes | none in the repo yet; the crate layout is in OpenUSD's source (`crateFile.cpp`, not read here) |
| Rodeo code | read: `web/src/import/usd.ts` (text and prims), `web/src/import/usdc.ts` (crate), `web/src/import/zip.ts` (the package); write: `web/src/export/usd.ts` (text and `.usdz`), `web/src/features/usdz/model.ts` (AR export, via three.js) |
| Checks | `web/src/import/usd.check.ts` (lights: a layer built in code with a DistantLight and a SphereLight under a turned and a scaled Xform, a ShapingAPI spot, brightness rules, a cone-less disk and a dome counted, an invisible light left out, exact values, and with `USD_PXR_PYTHON` the same lights from a crate pxr writes; with `USD_SAMPLES`, a row per file with its light count; reads what Rodeo writes, a hand-written layer, the six rotate orders against pxr's transforms, a package's PNG with its coordinates, opacity and fallback colour, built in code; with `BLENDER` set, Blender's and pxr's files: pxr writes the scene in every crate version from 0.4.0 to 0.12.0, and each must say the version asked for and read; with `USD_SAMPLES` set to a folder, a row for each .usd, .usda, .usdc or .usdz in it, a .usdz that does not start `PK` (an HTML page) skipped and said so; built in code, the UsdTransform2d on a texture's coordinates with clamp and mirror (exact values), a texel scale counted as not applied, a time sample read at its first value or at the default, a selected variant, a reference into a package file; with `USD_PXR_PYTHON` set to a python whose pxr writes crate 0.13.0 to 0.16.0 (the venv's pxr 26.11), every value kind, variant and time sample in 0.4.0 to 0.16.0, and a pxr-packed .usdz whose binary layer references a binary neighbour); `web/src/export/usd.check.ts` (the writer, read back) |
| References | PixarAnimationStudios/OpenUSD (Apache-2.0; `crateFile.cpp` for crate versions, `CHANGELOG.md` for crate defaults; the reference for the text grammar and the composition rules). lighttransport/LightUSD (formerly TinyUSDZ; reads and writes USDA, USDC and USDZ; licence NOASSERTION by the API). Kroxilon/usdc-parser (MIT; a 010 Editor template of crate records; stale). usd-wg/assets (Apache-2.0; the USD Working Group's test assets). assimp `code/AssetLib/USD` (BSD-3-Clause). Apple's `usdchecker` and the USDZ packaging notes in the OpenUSD docs |
| Test files | public, OpenUSD dev branch (Apache-2.0, `pxr/usdImaging` and `pxr/usd/usdLux` test layers, in `usda-1.0/openusd_*`): lightMoving.usda (SphereLight, time-sampled translate, exposure 4), mxSpotLights.usda (three DiskLights with ShapingAPI cones, Z up), domeLightYup.usda and root.usda (DomeLight; root.usda's teapot and torch layers are not in the folder), testUsdviewSceneLights and testUsdviewLights test layers. Derived, not downloaded: `usdc-lights-derived/` holds McUsd, lightMoving and mxSpotLights written as crates by pxr 26.11 (`Stage.Export`), so the crate light path is proven only on those, and only by pxr's own writer. Lights checked against pxr's own transforms (`ComputeLocalToWorldTransform`): McUsd's Sun and mxSpotLights' three disks agree. public: usd-wg/assets (CarbonFrameBike.usdz, a package of a text layer with jpg and png textures, stored entries, 331 parts; OpenChessSet chess_set.usda, whose references to its own folder are not in the download); usd-wg ElephantWithMonochord.usdc (crate 0.8.0); OpenUSD's basisCurves, bookshelf and primvar_interpolation examples; McUsd.usda. `usdz-apple/` holds three HTML pages saved as .usdz (they start `<!DO`, not `PK`): skipped. Crates 0.13.0 to 0.16.0, bare and in a package, were written by pxr 26.11 (usd-core, PyPI) in the scratch folder: not public. Blender's and pxr's own files are made at run time by the check when `BLENDER` or `USD_PXR_PYTHON` is set, and are not committed |
| Last swept | 2026-12-06 against `793d4086` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| USD text (usda 1.0) | first line `#usda 1.0` | the text grammar: layer metadata in `( … )`, prims `def`/`over`/`class`, properties with qualifiers, `@asset@` and `<path>` values | ✅ import (VERSIONS; checked on Export USD's text and a hand-written layer); export 🟡, see Writer |
| USD crate 0.4.0 | `PXR-USDC`, then 0.4.0 at bytes 8 to 10 | the oldest crate read (older is refused with its version named); LZ4-compressed sections, Pixar's integer coding; array counts are u32 before 0.7.0 (per the code) | ✅ read: pxr-written 0.4.0 file in the check (USD 25.02) |
| USD crate 0.5.0 to 0.6.0 | `PXR-USDC`, 0.5.0 and 0.6.0 | compressed integer arrays from 0.5.0; compressed float arrays (`i` and `t` lookup codes) from 0.6.0 (per the code's thresholds) | ✅ read: pxr-written 0.5.0 and 0.6.0 files in the check |
| USD crate 0.7.0 | `PXR-USDC`, 0.7.0 | array counts become u64 (per the code) | ✅ read: pxr-written 0.7.0 file in the check |
| USD crate 0.8.0 | `PXR-USDC`, 0.8.0 | payloads carry a layer offset (two f64 after the asset and prim, per the code); pxr won't write a payload in an older crate and writes 0.8.0 instead of the version asked for | ✅ read: pxr-written 0.8.0 file with a payload in the check |
| USD crate 0.9.0 | `PXR-USDC`, 0.9.0 | none the reader needs beyond 0.8.0, as far as the code shows; USD 25.02's default | ✅ read: pxr-written 0.9.0 file (the default) in the check |
| USD crate 0.10 to 0.12 | `PXR-USDC`, 0.10.0, 0.11.0 and 0.12.0 | unknown: no OpenUSD source read for these here; nothing the reader needs changes in the files tried | ✅ read: pxr-written 0.10.0, 0.11.0 and 0.12.0 files with a payload in the check (0.12.0 is the newest USD 25.02 writes) |
| USD crate 0.13 to 0.16 | `PXR-USDC`, 0.13.0 to 0.16.0 (bytes 8 to 10: 0d00, 0e00, 0f00, 1000) | unknown: no OpenUSD source read for these here; nothing the reader failed on in the files tried | 🟡 read: pxr 26.11 crates in 0.13.0 to 0.16.0, bare and in a .usdz, with every value kind the check writes (as 0.4.0 to 0.12.0 are), variants, time samples (first value, no default) and a reference into a package. No public crate of these versions yet: all are pxr's, made at run time |
| USDZ package | a zip whose first file is the root layer; no version marker | stored (uncompressed) entries, each data run on a 64-byte boundary (the writer pads with an extra field) | ✅ import (VERSIONS); export 🟡 (Blender reads it; OpenUSD's package validator reads it with no errors, but does not test alignment, see Open questions) |

## Ledger

Every part of the file, from the outside in. Prim and attribute names are the USD names as the files write them.

### Package (.usdz)

Code: `web/src/import/zip.ts` (`unzip`), `web/src/import/usd.ts` (`parseUsd`); `web/src/export/usd.ts` (`usdzPackage`)

- [ ] 🟡 **Zip end record and central directory** — usdz — Rodeo: reads — the end record is searched backwards within 64 KB; the entry count and the directory offset are read, then each entry's method, sizes, name, extra and comment lengths and local header offset. Refused as "the zip archive's directory is damaged" when the signatures do not match
- [ ] 🟡 **Entry data: stored (method 0) and deflated (method 8)** — usdz — Rodeo: reads — stored bytes are taken as they are; deflated ones are inflated through `export/flate.ts` (a zlib header is put in front of the raw deflate). Another method is refused by name
- [ ] ⬜ **Zip64, encryption, data descriptors, CRC-32 of each entry** — usdz — Rodeo: — — not read; the CRC is not checked, and a zip64 archive is read as its 32-bit fields say
- [ ] 🟡 **Root layer: the first file ending `.usd`, `.usda` or `.usdc`** — usdz — Rodeo: reads — the first name in the central directory that matches; its bytes go to the layer reader. A package with no such file is refused
- [ ] 🟡 **Stored packaging with 64-byte aligned data** — usdz, written — Rodeo: writes — `usdzPackage` stores each file, pads the local header's extra field so the data starts on a 64-byte boundary (an extra field of at least 4 bytes, header 0x1986, as Pixar's packager writes it), and writes the central directory with UTF-8 names. Checked by Blender reading the package. OpenUSD's `UsdzPackageValidator` (pxr 26.11) reports no errors on Rodeo's package, but also none on a stored zip whose data is not aligned, so it is no proof of the alignment
- [ ] 🟡 **AR export (File › Export USDZ, AR)** — usdz, written — Rodeo: writes — the scene is built in metres, y up, by `features/usdz/model.ts`, and written by three.js's `USDZExporter` (outside the repo). Textures are capped at 1024 px by that call. Not checked in the repo

### Layer metadata

Code: `web/src/import/usd.ts` (`metadata`, `sceneOf`, `parseUsda`); `web/src/import/usdc.ts` (the pseudo-root fields)

- [ ] 🟡 **defaultPrim** — text, crate — Rodeo: reads — names the root prim the walk starts from; without it, every root prim is walked
- [ ] 🟡 **metersPerUnit** — text, crate — Rodeo: reads — metres per unit of the file's coordinates; 0.01 (centimetres, as USD defines it) when absent or not positive
- [ ] 🟡 **upAxis** — text, crate — Rodeo: reads — `Z` or `Y`; Y when absent. The importer applies it
- [ ] 🟡 **doc** — text — Rodeo: reads — kept as the layer's documentation string; not shown
- [ ] ⬜ **Other layer metadata (startTimeCode, endTimeCode, timeCodesPerSecond, customLayerData, comment, sublayers, relocates, documentation)** — text, crate — Rodeo: — — read into the metadata map where the grammar allows, never used
- [ ] 🟡 **Layer list operations in metadata (prepend, append, add, delete, reorder)** — text — Rodeo: reads — the list the operation names is kept as its value; the composition of the edits is not applied

### Text layer (.usda)

Code: `web/src/import/usd.ts` (`tokenize`, `Parser`, `prim`, `property`, `value`)

- [ ] 🟡 **Header `#usda <version>`** — text — Rodeo: reads — the first line must start `#usda`; the version digits after it are not read, so any `#usda` header is accepted
- [ ] 🟡 **Prims: specifier, type, name, metadata `( … )`, body `{ … }`** — text — Rodeo: reads — `def`, `over` and `class` are kept; the import walks `def` prims only. A prim's type name is taken from the word after the specifier, if there is one
- [ ] 🟡 **Properties: qualifiers (custom, uniform, varying, config, prepend, append, add, delete), type with `[]`, name, `=` value, `( … )` metadata** — text — Rodeo: reads — the value is kept under the attribute's name; `interpolation` metadata is kept as `name#interpolation`. The type is not checked, so a value is read as written
- [ ] 🟡 **Relationships (`rel name = <…>`)** — text — Rodeo: reads — the target path (one, or a list)
- [ ] 🟡 **Connections (`name.connect = <…>`)** — text — Rodeo: reads — stored under the name with `.connect`, as written (the dot is part of the name)
- [ ] 🟡 **Values: numbers (incl. exponents, `inf`, `nan`), strings `"…"`, `'…'`, triple-quoted, with `\n` and `\t` escapes, tokens, `true`/`false`/`None`, `@asset@` and `@@@asset@@@`, `<path>`, and tuples `( … )` and lists `[ … ]`** — text — Rodeo: reads — as JavaScript values; a nested list or tuple is kept as nested arrays. Escapes other than `\n` and `\t` yield the character after the backslash
- [ ] 🟡 **Time samples (`name.timeSamples = { time: value, … }`)** — text — Rodeo: reads — the value at the earliest time, unless the attribute has a default (the default wins; the bike's time-sampled attributes all have one). Only that value is kept: the samples are not played back
- [ ] ⬜ **Dictionaries `{ … }`** — text — Rodeo: — — the balanced block is passed over and read as null
- [ ] 🟡 **Variant sets (`variantSet "name" = { … }`) and the prim's `variants = { … }` selection** — text — Rodeo: reads — the variant a prim selects comes in under the prim's own opinions (its attributes first; its children are added, a child it has keeps its own); a set with no selection applies nothing. Nested sets are applied only where the prim's selection names them; a material bound inside a variant is not found by path
- [ ] 🟡 **Reorder statements (`reorder nameChildren = [ … ]`)** — text — Rodeo: — — parsed and dropped; the children come in the order the file gives them
- [ ] ⬜ **inherits, specializes, relocates, payload list edits on prims** — text — Rodeo: — — parsed as properties and not applied; a class is not inherited from

### Crate container (.usdc)

Code: `web/src/import/usdc.ts` (`readCrate`, `lz4`, `decompress`, `decodeInts`, `half`)

- [x] ✅ **Magic `PXR-USDC`** — crate — Rodeo: reads — bytes 0 to 7; the file is refused as "older than this reads" when its version is below 0.4.0, and as cut short when a read runs past the end
- [x] ✅ **Version bytes (major, minor, patch)** — crate — Rodeo: reads — bytes 8 to 10; the version number is major × 10000 plus minor × 100 plus patch
- [x] ✅ **Table of contents offset** — crate — Rodeo: reads — u64 at byte 16 names where the section table is
- [x] ✅ **Section table** — crate — Rodeo: reads — a count (u64), then for each section a 16-byte name (NUL padded), a start (u64) and a size (u64); the size is read and not used
- [x] ✅ **LZ4 block decompression** — crate — Rodeo: reads — literal and match tokens, length extensions and 16-bit offsets, as LZ4 blocks; a match whose offset is zero or past the output is refused as damaged
- [x] ✅ **Chunked compression (Pixar's "fast" form)** — crate — Rodeo: reads — a chunk count byte: 0 means one LZ4 block follows, else each chunk is an i32 size then an LZ4 block
- [x] ✅ **Integer coding (common delta, 2-bit codes, 8/16/32-bit deltas, 64-bit form)** — crate — Rodeo: reads — the common value and the 2-bit code of each value, then the deltas, each value the running sum; 64-bit arithmetic for the wide form

### Crate sections

Code: `web/src/import/usdc.ts` (`readCrate`, the `seek` calls)

- [x] ✅ **TOKENS** — crate — Rodeo: reads — a count, the uncompressed size and the compressed run, decompressed to NUL-separated UTF-8 names; the first count names are kept
- [x] ✅ **STRINGS** — crate — Rodeo: reads — a count and u32 token indexes; a string value is the token its index names
- [x] ✅ **FIELDS** — crate — Rodeo: reads — a count, the field names as integer-coded token indexes, and the value reps (8 bytes each) decompressed; each field is a name and a rep
- [x] ✅ **FIELDSETS** — crate — Rodeo: reads — a count and the integer-coded field indexes; each spec's run of fields runs up to a negative entry
- [ ] 🟡 **PATHS** — crate — Rodeo: reads — the path tree from the count, the path indexes, the element tokens and the jumps (all integer-coded): a jump is 0 for a sibling, -1 for a child only, -2 for neither, else both. An element with a negative token is a property (`.name`), else a prim (`/name`). A variant node (`{set=variant}`) is told apart: its contents are read as that variant's. Relocation paths are not told apart from prims
- [ ] 🟡 **SPECS** — crate — Rodeo: reads — a count and the path index, field set index and kind of each spec (all integer-coded). Kinds read: 1 attribute, 6 prim, 7 pseudo root, 8 relationship; any other kind's spec is ignored. The numbers are the code's (see Open questions)
- [ ] ⬜ **Sections not listed above** (any others the TOC names) — crate — Rodeo: — — not read

### Crate values

Code: `web/src/import/usdc.ts` (`unpack`, `array`, `scalar`, `payloadOf`, `dictionary`, `listOp`)

- [x] ✅ **Value rep (64 bits: array, inlined, compressed flags; type; 48-bit payload)** — crate — Rodeo: reads — the top bits are flags, bits 16 to 23 the type, the low 48 bits the payload or the inlined value
- [ ] 🟡 **Scalar types: bool, uchar, int, uint, int64, uint64, half, float, double, string, token, asset** — crate — Rodeo: reads — read inline or from the payload; a half is read as IEEE half
- [ ] 🟡 **Matrices (2, 3 and 4 by double), quaternions (d, f, half) and vectors (2, 3, 4 by d, f, half, int)** — crate — Rodeo: reads — read in the crate's component order (quaternions as w, x, y, z); inlined vectors take signed bytes, inlined diagonal matrices their diagonal
- [ ] 🟡 **Lists: token, string, path, reference and payload list operations (explicit, added, prepended, appended; deleted and ordered left out)** — crate — Rodeo: reads — the added and explicit items are kept in order; the deleted and ordered lists are read and dropped
- [ ] 🟡 **Arrays of bool, uchar, int, uint, int64, uint64, half, float, double, string, token, vectors and matrices** — crate — Rodeo: reads — integer arrays compressed from 0.5.0, float arrays compressed (`i` integers or `t` lookup and integers) from 0.6.0, all others read uncompressed. Compressed vector arrays are not read as compressed
- [ ] 🟡 **Asset (type 12) and token-as-asset values** — crate — Rodeo: reads — as an `asset` value
- [ ] 🟡 **Payloads and references (path, asset, layer offset)** — crate — Rodeo: reads — the asset and the prim together, from the list or the single payload, and from 0.8.0 the layer offset's two f64 are read and dropped. A reference into a package file is read from that file (checked with a pxr-packed .usdz whose binary layer references its neighbour)
- [ ] ⬜ **Dictionaries (type 31) and their nested values** — crate — Rodeo: reads and drops — read to skip; their values are not kept
- [ ] 🟡 **Time samples (type 46)** — crate — Rodeo: reads — the payload's offset to the times (a double array's rep), then the offset to the values (a count, then one rep each); the value at the earliest time is kept, unless the attribute has a default. The whole sample list is not kept. Checked on pxr's crates 0.4.0 to 0.16.0 and on the bike's (default-bearing) attributes
- [ ] 🟡 **Variant selection map (type 45)** — crate — Rodeo: reads — a count, then each set's name and the variant it selects (string indexes), applied as the text's are (checked on pxr's crates 0.4.0 to 0.16.0)
- [ ] ⬜ **Other value types outside the list above** — crate — Rodeo: — — read as null by the default case

### Scene and prims

Code: `web/src/import/usd.ts` (`sceneOf`, `walk`, `localTransform`, `opMatrix`, `primitiveFaces`, `SKIPPED_TYPES`), `web/src/import/usdc.ts` (the prim and attribute fields)

- [ ] 🟡 **Xform: xformOpOrder with translate, scale, orient, transform, rotateX/Y/Z and rotateXYZ** — text, crate — Rodeo: reads — ops multiply in the order listed; a `!invert!` prefix inverts an op; `!resetXformStack!` drops the parents' transforms. Quaternions are w, x, y, z; rotateXYZ turns x, then y, then z
- [x] ✅ **Xform: the six rotate orders (rotateXYZ, rotateXZY, rotateYXZ, rotateYZX, rotateZXY, rotateZYX)** — text, crate — Rodeo: reads — the three axes turned in the order the name gives, each by its own component of the value. Checked against the point positions pxr (USD 25.02 in Blender 4.4, and the same numbers in the check) gives for (30, 40, 50) degrees in each order
- [ ] 🟡 **Xform: single-value scale and the matrix transform** — text, crate — Rodeo: reads — one number scales uniformly; a 16-number transform is taken as the column-major matrix the code describes (the transpose of the row-vector form USD writes)
- [ ] 🟡 **Mesh: points, faceVertexCounts, faceVertexIndices** — text, crate — Rodeo: reads — each face takes its corners from the index list; a face with fewer than 3 corners or a non-finite point is dropped. Faces come in whole, n-gons included
- [ ] 🟡 **Mesh: orientation `leftHanded`** — text, crate — Rodeo: reads — the corners of such a mesh are reversed so its faces face out
- [ ] 🟡 **Mesh: primvars:displayColor (constant)** — text, crate — Rodeo: reads — the first colour, used when no material colour is bound. Per-face colour arrays are not read
- [ ] 🟡 **Mesh: primvars:st (texture coordinates)** — text, crate — Rodeo: reads — per corner, for faceVarying, vertex, uniform or constant interpolation (the file's `#interpolation`; from the array's length when it has none), through `:indices` when present; used only by a face with a texture. Checked on CarbonFrameBike.usdz: 330 meshes carry it (vertex interpolation, no indices), 26 parts textured, no non-finite coordinate
- [ ] ⬜ **Mesh: primvars:normals and normals** — text, crate — Rodeo: — — not read: every bike mesh carries `primvars:normals`. A part has no normals field, so the faces are drawn flat; the field would need a change in import/mesh.ts
- [ ] ⬜ **Mesh: other primvars, subdivisionScheme, holeIndices, doubleSided, extent, displayOpacity** — text, crate — Rodeo: — — not read; no holes are cut and no subdivision is run. The bike's 331 meshes carry `subdivisionScheme` and `doubleSided`
- [ ] 🟡 **GeomSubset (familyName materialBind, indices, material:binding)** — text, crate — Rodeo: reads — each subset's faces come in as a part of their own, bound to their subset's material; a face is in at most one subset
- [ ] 🟡 **Cube (size)** — text, crate — Rodeo: reads — six quads, default size 2
- [ ] 🟡 **Sphere (radius, axis)** — text, crate — Rodeo: reads — made as 12 rows of 24 sides, an approximation with the code's own tessellation, not USD's sphere; default radius 1
- [ ] 🟡 **Cylinder (radius, height, axis)** — text, crate — Rodeo: reads — 24 sides with two caps; default radius 1, height 2
- [ ] 🟡 **Cone (radius, height, axis)** — text, crate — Rodeo: reads — 24 sides with a base and a tip; default radius 1, height 2
- [ ] 🟡 **axis (X, Y or Z) on Sphere, Cylinder and Cone** — text, crate — Rodeo: reads — default Z; the round shape is set along that axis
- [ ] 🟠 **BasisCurves and NurbsCurves** — text, crate — Rodeo: reads (type only) — counted "curve"; points and widths not read
- [ ] 🟠 **Points (point cloud)** — text, crate — Rodeo: reads (type only) — counted "point cloud"; widths and colours not read
- [ ] 🟠 **PointInstancer** — text, crate — Rodeo: reads (type only) — counted "instancer"; prototypes and instance transforms not read
- [ ] 🟠 **NurbsPatch** — text, crate — Rodeo: reads (type only) — counted "surface"
- [ ] 🟠 **Capsule and Plane** — text, crate — Rodeo: reads (type only) — counted "capsule" and "plane"; not made into polygons
- [ ] 🟡 **Lights (UsdLux): DistantLight, SphereLight, ShapingAPI spots; DomeLight, RectLight, DiskLight, CylinderLight, GeometryLight** — text, crate — Rodeo: `lights` — read: a DistantLight is directional (its -z, turned by its transforms, not scaled); a SphereLight is a point at its place; a sphere, disk, rect or cylinder light with a ShapingAPI cone is a spot at its centre (spread = twice the half angle, beam = spread × (1 − softness)); brightness = `inputs:intensity` × 2^`inputs:exposure`, taken as the factor when 10 or less (else 1; 0 is off); colour = `inputs:color`. Counted, not placed: a DomeLight (ambient), a disk, rect or cylinder light with no cone (area light), a colour temperature the light enables (its colour read, not the temperature). Not read: `inputs:diffuse` and `inputs:specular` multipliers, `inputs:normalize`, IES files, the `lightList` relationship, RectLight and CylinderLight shapes. Crate: the same attribute reader; checked on pxr-derived crates only (see Test files). Material-less shaders are still not in the skip list and are ignored without a count
- [ ] 🟡 **Xform, Scope and other grouping prims** — text, crate — Rodeo: reads — walked through: their transform applies to their children; the children of the default prim are grouped by name (the layer's prims); a Scope has no effect of its own
- [ ] 🟡 **References and payloads (`references`, `payload`)** — text, crate — Rodeo: reads — the referenced prim's children and attributes come in, with the referencing prim's own attributes over them; a prim of another file in the package is read from that file (its default prim when no prim is named); a file the package does not hold is counted "reference to another file" and not followed; layer offsets are not applied. Variants apply to the prim before its reference
- [ ] 🟡 **Prim `active`, visibility (`invisible`), purpose (`guide`, `proxy`)** — text, crate — Rodeo: reads — an inactive, invisible, guide or proxy prim, and everything under it, is left out
- [ ] 🟡 **Instancing (`instanceable`, `kind`)** — text, crate — Rodeo: reads (as metadata) — not acted on: an instanceable prim is walked like any other, from the layer's own children
- [ ] 🟡 **Material binding (`material:binding`, inherited down the tree)** — text, crate — Rodeo: reads — the nearest binding up the tree wins; a child's own binding overrides it
- [ ] 🟡 **Material: UsdPreviewSurface via `outputs:surface.connect` or a child with `info:id` UsdPreviewSurface** — text, crate — Rodeo: reads — its diffuseColor input (constant) gives the part's colour; with a texture connected, the texture's `inputs:fallback` gives it when there is no constant, and its PNG or JPEG image comes in as the part's texture (see UsdUVTexture); an image of another type, or one not in the file, is counted as left out
- [ ] 🟡 **UsdPreviewSurface opacity** — text, crate — Rodeo: reads — a constant `inputs:opacity` below 1 is the part's opacity; a connected one is counted as "opacity texture" and not read. Checked on pxr's crates and a hand-written layer; the bike has none
- [ ] ⬜ **UsdPreviewSurface other inputs (roughness, metallic, normal, emissiveColor, occlusion, specular and the rest)** — text, crate — Rodeo: — — not read: roughness (28 nodes in the bike), metallic (19) and normal (8) have no field in a part, so no shading comes in; a normal map is not read
- [ ] 🟡 **UsdUVTexture (file)** — text, crate — Rodeo: reads — `inputs:file` as a PNG or JPEG in the package beside the layer, bound to a part whose diffuse colour it is (one image per part, a texture one metre across, in the file's units). Checked on CarbonFrameBike.usdz: 26 parts, 3 images, 64,950 corners with coordinates
- [ ] ⬜ **Skeletons and skinning (SkelRoot, Skeleton, SkelAnimation, skel:skeleton, primvars:skel attributes, bindTransforms, restTransforms)** — text, crate — Rodeo: — — not read; the meshes under a SkelRoot come in at the points the file stores, with no skinning. CarbonFrameBike.usdz has 4 SkelRoot, 4 Skeleton and 1 SkelAnimation
- [ ] 🟡 **UsdTransform2d on a UsdUVTexture's coordinates (`inputs:st`): `inputs:in`, `scale`, `rotation`, `translation`** — text, crate — Rodeo: reads — each step gives in × scale × rotate + translation (rotation in degrees, counter-clockwise: this reads the schema's doc, not a sign checked against a renderer), the nearest to the texture applied last; `wrapS` and `wrapT` apply per corner (clamp holds, mirror folds, repeat is left to the renderer, which repeats). Checked on a hand layer (scale 2 and 4, a translation, clamp and mirror, exact values). CarbonFrameBike.usdz: its three diffuse transforms have no scale, and the scaled ones (10, 4, 15, 6 × 10) are on normal maps, so no diffuse coordinate there changes
- [ ] ⬜ **UsdUVTexture `inputs:scale` and `inputs:bias` (the texel's colour), `sourceColorSpace`** — text, crate — Rodeo: counts — a non-default scale or bias is counted "texture colour scale or bias" and not applied: the schema applies `value * scale + bias` to the texel, not to the coordinates. CarbonFrameBike.usdz: 2 parts bind a diffuse with scale 0.445. `sourceColorSpace` (raw on 8 nodes) is not read
- [ ] ⬜ **UsdPrimvarReader** — text, crate — Rodeo: — — the reader's `inputs:varname` (9 nodes) and `inputs:frame:stPrimvarName` (8 nodes) are not checked: the mesh's `primvars:st` is used, whatever the reader names
- [ ] ⬜ **Non-preview material networks (MaterialX, OmniSurface, other shader ids)** — text, crate — Rodeo: — — not read

### Writer (text and .usdz)

Code: `web/src/export/usd.ts` (`usdScene`, `meshPrim`, `materialPrim`, `addTriangles`, `objectAttrs`, `usdzPackage`); `web/src/app/usdExport.ts` (the dialog and the file names)

- [ ] 🟡 **Layer header: `#usda 1.0`, defaultPrim `Model`, `doc`, metersPerUnit 1, upAxis Y** — text, usdz — Rodeo: writes — the model is in metres, y up (the drawing's millimetres, z up, become x, z, −y over 1000)
- [ ] 🟡 **Model Xform (kind `assembly`), Materials Scope** — text, usdz — Rodeo: writes — one Xform per layer, or one per material by texture; the materials in a Scope named `Materials`
- [ ] 🟡 **Mesh: points, faceVertexCounts (3), faceVertexIndices, normals (faceVarying), primvars:st (textured faceVarying), extent, doubleSided 1, subdivisionScheme none, material:binding** — text, usdz — Rodeo: writes — triangles only, corners shared by position within a mesh, normals per face turned y up
- [ ] 🟡 **Material: UsdPreviewSurface (diffuseColor, opacity, roughness 0.8)** — text, usdz — Rodeo: writes — the object's colour and opacity; a textured one connects diffuseColor to a UsdUVTexture (asset file, sRGB, wrapS and wrapT clamp or repeat) read through a UsdPrimvarReader_float2 named `st`
- [ ] ⬜ **UsdPreviewSurface metallic, specular, emissive, normal and occlusion inputs** — text, usdz — Rodeo: — — not written
- [ ] 🟡 **`vw:` custom attributes (name, type, uuid, class, layer; records as typed customs when asked)** — text, usdz — Rodeo: writes — names are made unique and identifiers cleaned; the importer does not read them
- [ ] 🟡 **Textures as image files beside the scene (PNG and JPEG)** — text, usdz — Rodeo: writes — each texture's image as a file the material asset-references; another image type is left out and its faces take the object's colour
- [ ] ⬜ **Binary `.usdc` writing** — — — Rodeo: — — not written; VERSIONS lists it as ⬜ for export
- [ ] ⬜ **Geometry extras: normals per vertex, subdivision, instancing, time samples, variants and cameras** — text, usdz — Rodeo: — — not written

## Open questions

Things the code, checks or commits say are unexplained or unproven.

- **Spec-type numbers.** The SPECS kinds are 1 (attribute), 6 (prim), 7 (pseudo root) and 8 (relationship), as the code has them. The check's pxr-written crates read back correctly, which bears them out for the files tried, but they were not cross-read against OpenUSD's `crateFile.cpp` here.
- **Version thresholds.** The code changes behaviour at crate versions 0.5.0 (compressed integers), 0.6.0 (compressed floats), 0.7.0 (u64 counts) and 0.8.0 (payload layer offsets). pxr-written files in each version from 0.4.0 to 0.12.0 read, which bears them out for what those files hold; they are not cross-checked against OpenUSD's changelog in the repo.
- **Vector arrays.** Arrays of vectors, quaternions and matrices are read uncompressed. If OpenUSD writes them compressed in some crate version, they would be read wrong; no check file has one.
- **Text `#usda` version.** The version digits are not read, so a future `#usda 1.1` is accepted and read with this grammar.
- **Rotate orders.** Only XYZ (triple) and single-axis rotate ops are handled. Other orders are silently dropped, which turns a transform wrong without a count.
- **Sphere tessellation.** Spheres, cylinders and cones are made with 24 sides. USD defines the primitive's shape exactly; the approximation is the code's and is not counted.
- **USDZ alignment and validity.** The 64-byte alignment is written and checked by Blender reading the package. Apple's validator (or `usdchecker`) has not been run, though VERSIONS names `usdchecker` as the check.
- **Export ✅ for usda and usdz.** VERSIONS ticks `usdz` export as 🟡 and text usda export as ⬜, but the writer produces text (`.usda`, `.usd` holding text) with the same code. The text output is read back by Rodeo's own reader and by Blender only when `BLENDER` is set.
- **AR export.** `features/usdz/model.ts` builds the scene for three.js's `USDZExporter`; the package's bytes are three.js's, not Rodeo's, so its validity is not Rodeo's claim.

- **Coordinates outside 0 to 1.** CarbonFrameBike.usdz has 54 texture coordinates outside the unit square, with wrap `repeat` on every node. Repeat is passed as written: the 3D viewer sets repeat wrapping on its textures (`view3d.ts`). `clamp` and `mirror` are applied per corner, which is exact only for faces inside the unit square; a face crossing the edge of a clamped image is approximate until `MeshTexture` carries a wrap mode (diff in the report).
- **UV transforms, colour spaces and texel remap.** The bike's three diffuse nodes have no UV transform, and the scaled UV transforms (10, 4, 15, 6 × 10) sit on normal maps, which are not read; so no diffuse coordinate of the bike changes. A diffuse image is taken as it is (no sRGB conversion); its `inputs:scale` of 0.445 (2 parts) is counted and not applied, as applying it needs the pixels or a field on `MeshTexture` (diff in the report).
- **primvars:st interpolation when unnamed.** With no `#interpolation`, the reader infers it from the array's length (corners, points, faces, or one). USD's own default for a primvar is not checked against OpenUSD here.
- **Texture size.** USD has no physical size for an image; a texture is taken one metre across, as glTF's is.
- **The package validator and alignment.** OpenUSD's `UsdzPackageValidator` (usdUtilsValidators, pxr 26.11, run on each prim) reports no errors on Rodeo's package, on pxr's CarbonFrameBike and crate packages, and on a stored zip whose data is not 64-byte aligned (the control). So it does not test alignment; only Blender's reading does.
- **Crate 0.13 to 0.16 value kinds.** Resolved for the pxr 26.11 crates in the check: every value kind the check writes reads back, as in 0.4.0 to 0.12.0, with variants, time samples and a reference into a package. No public file of these versions is on the list yet.
- **Skeletal and time-sampled values.** The bike's skinned meshes and its SkelAnimation are read as static meshes at the points the file stores. Its 186 time samples all sit beside a `default`, so the bike reads its defaults; a time-sampled attribute with no default reads its earliest sample (checked on pxr's crates and on text), and the samples are not played back.
- **UsdTransform2d rotation sign.** The schema doc (pxr's `shaderDefs.usda`) says `in * scale * rotate + translation` and "counter-clockwise"; the glslfx that would confirm the sign is empty in the install. The reader uses the row-vector matrix for a counter-clockwise turn. No public file in the list rotates a texture, so the sign is unproven against a renderer.
- **Default time of a time-sampled attribute.** The reader keeps the attribute's `default` when it has one, else the value at the earliest sample. That is the brief's rule, not OpenUSD's composed value at its default time, which for a samples-only attribute holds no value.
- **Variant selection without a selection.** A variant set with no selection applies nothing. USD keeps no default variant in a layer, so no layer default is applied.
- **Texel scale and bias.** The schema applies `inputs:scale` and `inputs:bias` to the texel (`value * scale + bias`), not to the coordinates; the first version of the Next list said coordinates, and the coordinates were not changed by them.
- **Light brightness.** The factor rule (intensity × 2^exposure, 1 unless 10 or less) is the planner's, not a rule of the format. A file with intensity 20 comes in at 1, as the glTF reader does with large values; the light's real power is not kept.
- **Spot cone softness.** The beam as spread × (1 − softness) is this reader's reading of ShapingAPI's softness (0 hard edge). No renderer was run here to confirm the falloff matches; the spread (twice the half angle) is the one the schema states.
- **Area lights placed as spots or points.** A SphereLight is a point at its centre; a DiskLight, RectLight or CylinderLight is a spot at its centre only when it has a cone, else counted. The area's size and shape are dropped.
- **Light that is invisible.** A light under an invisible prim is left out without a count, as the parts under one are.
- **Materials bound inside a variant.** The material lookup is by path over the layer's own prims, so a binding that names a material inside a variant does not find it (the part comes in with its colour unset, not counted).

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. Read `primvars:normals` (and `normals`) into the part, with their interpolation, so shading comes in; moves the Mesh normals line. Waits for the planner's decision on a normals field in `import/mesh.ts` (the bike has them on all 331 meshes; not started).
2. Give `MeshTexture` a wrap mode and a colour scale and bias (diff in the report), so the renderer applies clamp, mirror and the texel remap itself rather than per corner or not at all; moves the UsdTransform2d wrap caveat and the texel scale line. Needs the planner to apply the diff.
3. Read UsdPreviewSurface roughness and metallic (28 and 19 nodes in the bike) and the normal map (8): needs fields on MeshPart in `import/mesh.ts` (diff in the report); moves the other-inputs line. Waits with item 1.
4. Index the contents of each variant by path, so a material bound inside a variant is found (see Open questions); moves the variant-set line and the material binding line.
5. Apply the nested variant sets of a variant from their own selections, not only the prim's own list; moves the variant-set line.
6. Make BasisCurves and Points into geometry (lines, or small markers as the curve and point readers do): moves the three 🟠 curve and point lines. basisCurves.usda (10 curves) is the public file; the part type has no line form, so this needs a shape type (diff in the report).
7. Read PointInstancer prototypes and their instance transforms as symbols, reusing the tree the FBX and Rhino readers use (`MeshFile.tree`); moves the PointInstancer line and the instanceable line. chess_set.usda has 2 PointInstancers (counted as instancers, the same before and after this sweep).
8. Skin the meshes under a SkelRoot from the bind transforms and joint weights (the bike has 4 SkelRoot); moves the skeletons line.
9. Find a public crate of 0.13 to 0.16 (none is on the list: the pxr files are generated at run time) and read it; moves the 0.13 to 0.16 Versions row to ✅.
10. Prove the 64-byte alignment of a .usdz with a check on its bytes (not with OpenUSD's validator, which passes an unaligned control): moves the Stored packaging line. This is the writer's file, so it belongs to the export team.
11. Read a light's `inputs:diffuse` and `inputs:specular` multipliers and `inputs:normalize`, and the colour temperature when enabled (now counted); moves the lights line. Needs a public file with those set (none on the list yet).
12. Keep the whole sample list of a time-sampled attribute (not only the earliest value), so an animated xform can be played: moves the two time-samples lines to ✅ once a player uses it.
