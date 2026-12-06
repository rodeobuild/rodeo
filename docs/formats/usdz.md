# USD (.usd, .usda, .usdc, .usdz)

Pixar's Universal Scene Description: a layer of prims (named nodes, each with a type, transforms, attributes, materials and children) that other tools and renderers compose. A layer comes in two forms: text (`.usda`, starts `#usda 1.0`) and binary "crate" (`.usdc`, starts `PXR-USDC`), and a `.usd` file may hold either. A `.usdz` is an uncompressed zip whose first file is the root layer, with the textures and other files beside it, aligned to 64 bytes so they can be mapped. OpenUSD (Pixar, Apache-2.0) is the open reference and is published as source and docs; Apple's AR Quick Look reads `.usdz`.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.usd`, `.usda`, `.usdc`, `.usdz` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#usd-usdz-usd-usda-usdc) has the import/export tick for every version |
| Byte notes | none in the repo yet; the crate layout is in OpenUSD's source (`crateFile.cpp`, not read here) |
| Rodeo code | read: `web/src/import/usd.ts` (text and prims), `web/src/import/usdc.ts` (crate), `web/src/import/zip.ts` (the package); write: `web/src/export/usd.ts` (text and `.usdz`), `web/src/features/usdz/model.ts` (AR export, via three.js) |
| Checks | `web/src/import/usd.check.ts` (reads what Rodeo writes, a hand-written layer, and with `BLENDER` set, Blender's and pxr's files); `web/src/export/usd.check.ts` (the writer, read back) |
| References | PixarAnimationStudios/OpenUSD (Apache-2.0; `crateFile.cpp` for crate versions, `CHANGELOG.md` for crate defaults; the reference for the text grammar and the composition rules). lighttransport/LightUSD (formerly TinyUSDZ; reads and writes USDA, USDC and USDZ; licence NOASSERTION by the API). Kroxilon/usdc-parser (MIT; a 010 Editor template of crate records; stale). usd-wg/assets (Apache-2.0; the USD Working Group's test assets). assimp `code/AssetLib/USD` (BSD-3-Clause). Apple's `usdchecker` and the USDZ packaging notes in the OpenUSD docs |
| Test files | public: usd-wg/assets. Blender's and pxr's own files are made at run time by the check when `BLENDER` is set, and are not committed |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| USD text (usda 1.0) | first line `#usda 1.0` | the text grammar: layer metadata in `( … )`, prims `def`/`over`/`class`, properties with qualifiers, `@asset@` and `<path>` values | ✅ import (VERSIONS; checked on Export USD's text and a hand-written layer); export 🟡, see Writer |
| USD crate 0.4.0 | `PXR-USDC`, then 0.4.0 at bytes 8 to 10 | the oldest crate read (older is refused with its version named); LZ4-compressed sections, Pixar's integer coding; array counts are u32 before 0.7.0 (per the code) | ✅ read: pxr-written 0.4.0 file in the check (commit ee49e5e0, USD 25.02) |
| USD crate 0.5.0 to 0.6.0 | `PXR-USDC`, 0.5.0 and 0.6.0 | compressed integer arrays from 0.5.0; compressed float arrays (`i` and `t` lookup codes) from 0.6.0 (per the code's thresholds) | 🟡 the thresholds come from the code; no pxr-written 0.5.0 or 0.6.0 file is named in the checks |
| USD crate 0.7.0 | `PXR-USDC`, 0.7.0 | array counts become u64 (per the code) | ✅ read: pxr-written 0.7.0 file in the check (commit ee49e5e0; `usd.check.ts`, the `0.7.0` case) |
| USD crate 0.8.0 | `PXR-USDC`, 0.8.0 | payloads carry a layer offset (two f64 after the asset and prim, per the code) | ❔ the payload read follows the code's threshold; no 0.8.0 file named in the checks (the check says 0.8.0 is needed for payloads) |
| USD crate 0.9.0 | `PXR-USDC`, 0.9.0 | none the reader needs beyond 0.8.0, as far as the code shows | ✅ read: pxr-written 0.9.0 file (commit ee49e5e0) |
| USD crate 0.10 to 0.15 | `PXR-USDC`, 0.10 to 0.15 | unknown: no OpenUSD source read for these here; the survey gives 0.15 for 26.08 with the weakest source | 🟡 VERSIONS ticks 0.7 to 0.10 import; the newest pxr crate in the check is what Blender bundles, not a named version (see Open questions) |
| USDZ package | a zip whose first file is the root layer; no version marker | stored (uncompressed) entries, each data run on a 64-byte boundary (the writer pads with an extra field) | ✅ import (VERSIONS); export 🟡 (Blender reads it; Apple's validator not run) |

## Ledger

Every part of the file, from the outside in. Prim and attribute names are the USD names as the files write them.

### Package (.usdz)

Code: `web/src/import/zip.ts` (`unzip`), `web/src/import/usd.ts` (`parseUsd`); `web/src/export/usd.ts` (`usdzPackage`)

- [ ] 🟡 **Zip end record and central directory** — usdz — Rodeo: reads — the end record is searched backwards within 64 KB; the entry count and the directory offset are read, then each entry's method, sizes, name, extra and comment lengths and local header offset. Refused as "the zip archive's directory is damaged" when the signatures do not match
- [ ] 🟡 **Entry data: stored (method 0) and deflated (method 8)** — usdz — Rodeo: reads — stored bytes are taken as they are; deflated ones are inflated through `export/flate.ts` (a zlib header is put in front of the raw deflate). Another method is refused by name
- [ ] ⬜ **Zip64, encryption, data descriptors, CRC-32 of each entry** — usdz — Rodeo: — — not read; the CRC is not checked, and a zip64 archive is read as its 32-bit fields say
- [ ] 🟡 **Root layer: the first file ending `.usd`, `.usda` or `.usdc`** — usdz — Rodeo: reads — the first name in the central directory that matches; its bytes go to the layer reader. A package with no such file is refused
- [ ] 🟡 **Stored packaging with 64-byte aligned data** — usdz, written — Rodeo: writes — `usdzPackage` stores each file, pads the local header's extra field so the data starts on a 64-byte boundary (an extra field of at least 4 bytes, header 0x1986, as Pixar's packager writes it), and writes the central directory with UTF-8 names. Checked by Blender reading the package; not run through Apple's validator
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
- [ ] 🟡 **Dictionaries `{ … }` and time samples** — text — Rodeo: — — the balanced block is passed over and read as null; time samples are not read, so an animated attribute keeps no value
- [ ] 🟡 **Variant sets (`variantSet "name" = { … }`) and prim `variants`** — text — Rodeo: — — a variant set's body is passed over and no variant is applied; prims inside a variant are not in the import (the check's hand-written layer has one left out)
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
- [ ] 🟡 **PATHS** — crate — Rodeo: reads — the path tree from the count, the path indexes, the element tokens and the jumps (all integer-coded): a jump is 0 for a sibling, -1 for a child only, -2 for neither, else both. An element with a negative token is a property (`.name`), else a prim (`/name`). Variant selections and relocation paths are not told apart from prims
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
- [ ] 🟡 **Payloads and references (path, asset, layer offset)** — crate — Rodeo: reads — the asset (or the path), and from 0.8.0 the layer offset's two f64 are read and dropped
- [ ] ⬜ **Dictionaries (type 31) and their nested values** — crate — Rodeo: reads and drops — read to skip; their values are not kept
- [ ] ⬜ **Time samples (type 46)** — crate — Rodeo: — — passed over (null); an animated attribute keeps no value
- [ ] ⬜ **Variant selection maps and other value types outside the list above** — crate — Rodeo: — — read as null by the default case

### Scene and prims

Code: `web/src/import/usd.ts` (`sceneOf`, `walk`, `localTransform`, `opMatrix`, `primitiveFaces`, `SKIPPED_TYPES`), `web/src/import/usdc.ts` (the prim and attribute fields)

- [ ] 🟡 **Xform: xformOpOrder with translate, scale, orient, transform, rotateX/Y/Z and rotateXYZ** — text, crate — Rodeo: reads — ops multiply in the order listed; a `!invert!` prefix inverts an op; `!resetXformStack!` drops the parents' transforms. Quaternions are w, x, y, z; rotateXYZ turns x, then y, then z
- [ ] 🟡 **Xform: other rotate orders (rotateXZY, rotateYXZ, rotateYZX, rotateZXY, rotateZYX)** — text, crate — Rodeo: — — not recognised; the op is dropped and the transform is wrong
- [ ] 🟡 **Xform: single-value scale and the matrix transform** — text, crate — Rodeo: reads — one number scales uniformly; a 16-number transform is taken as the column-major matrix the code describes (the transpose of the row-vector form USD writes)
- [ ] 🟡 **Mesh: points, faceVertexCounts, faceVertexIndices** — text, crate — Rodeo: reads — each face takes its corners from the index list; a face with fewer than 3 corners or a non-finite point is dropped. Faces come in whole, n-gons included
- [ ] 🟡 **Mesh: orientation `leftHanded`** — text, crate — Rodeo: reads — the corners of such a mesh are reversed so its faces face out
- [ ] 🟡 **Mesh: primvars:displayColor (constant)** — text, crate — Rodeo: reads — the first colour, used when no material colour is bound. Per-face colour arrays are not read
- [ ] ⬜ **Mesh: normals, primvars:normals, primvars:st and other primvars, subdivisionScheme, holeIndices, doubleSided, extent, displayOpacity** — text, crate — Rodeo: — — not read; faces are drawn flat, no holes are cut, and no subdivision is run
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
- [ ] ⬜ **Camera, lights (DistantLight, DomeLight, SphereLight, RectLight, DiskLight, CylinderLight, GeometryLight), Material-less shaders** — text, crate — Rodeo: — — not in the skip list, so ignored without a count
- [ ] 🟡 **Xform, Scope and other grouping prims** — text, crate — Rodeo: reads — walked through: their transform applies to their children; the children of the default prim are grouped by name (the layer's prims); a Scope has no effect of its own
- [ ] 🟡 **References to a prim in the same layer (`references`, `payload`)** — text, crate — Rodeo: reads — the referenced prim's children and attributes come in, with the referencing prim's own attributes over them; a reference to another file is counted "reference to another file" and not followed; layer offsets are not applied
- [ ] 🟡 **Prim `active`, visibility (`invisible`), purpose (`guide`, `proxy`)** — text, crate — Rodeo: reads — an inactive, invisible, guide or proxy prim, and everything under it, is left out
- [ ] 🟡 **Instancing (`instanceable`, `kind`)** — text, crate — Rodeo: reads (as metadata) — not acted on: an instanceable prim is walked like any other, from the layer's own children
- [ ] 🟡 **Material binding (`material:binding`, inherited down the tree)** — text, crate — Rodeo: reads — the nearest binding up the tree wins; a child's own binding overrides it
- [ ] 🟡 **Material: UsdPreviewSurface via `outputs:surface.connect` or a child with `info:id` UsdPreviewSurface** — text, crate — Rodeo: reads — its diffuseColor input (constant) gives the part's colour; with a texture connected, the texture's `inputs:fallback` gives it, else none
- [ ] ⬜ **UsdPreviewSurface other inputs (opacity, roughness, metallic, normal, emissiveColor, occlusion, specular and the rest)** — text, crate — Rodeo: — — not read; opacity and metallic are not applied
- [ ] ⬜ **UsdUVTexture (file, sourceColorSpace, wrapS, wrapT, scale, bias) and UsdPrimvarReader** — text, crate — Rodeo: — — not read; no image comes in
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
- [ ] ⬜ **Geometry extras: normals per vertex, subdivision, instancing, time samples, variants, cameras and lights** — text, usdz — Rodeo: — — not written

## Open questions

Things the code, checks or commits say are unexplained or unproven.

- **Crate versions in VERSIONS.** [docs/VERSIONS.md](../VERSIONS.md#usd-usdz-usd-usda-usdc) says the binary form is "crate 0.7 to 0.10". The reader accepts 0.4.0 and on (`usdc.ts` head, commit ee49e5e0), and the check names 0.4.0, 0.7.0 and "its newest" (the `pxr` inside Blender). The survey's dcc-other entry gives 0.9.0 as the default for new files and marks 0.10 to 0.15 unconfirmed. The ticked row should name what was read (0.4.0, 0.7.0, 0.9.0) and leave 0.8.0 and 0.10 and up open.
- **Spec-type numbers.** The SPECS kinds are 1 (attribute), 6 (prim), 7 (pseudo root) and 8 (relationship), as the code has them. The check's pxr-written crates read back correctly, which bears them out for the files tried, but they were not cross-read against OpenUSD's `crateFile.cpp` here.
- **Version thresholds.** The code changes behaviour at crate versions 0.5.0 (compressed integers), 0.6.0 (compressed floats), 0.7.0 (u64 counts) and 0.8.0 (payload layer offsets). These are as the code has them; they are not cross-checked against OpenUSD's changelog in the repo.
- **Vector arrays.** Arrays of vectors, quaternions and matrices are read uncompressed. If OpenUSD writes them compressed in some crate version, they would be read wrong; no check file has one.
- **Text `#usda` version.** The version digits are not read, so a future `#usda 1.1` is accepted and read with this grammar.
- **Rotate orders.** Only XYZ (triple) and single-axis rotate ops are handled. Other orders are silently dropped, which turns a transform wrong without a count.
- **Sphere tessellation.** Spheres, cylinders and cones are made with 24 sides. USD defines the primitive's shape exactly; the approximation is the code's and is not counted.
- **USDZ alignment and validity.** The 64-byte alignment is written and checked by Blender reading the package. Apple's validator (or `usdchecker`) has not been run, though VERSIONS names `usdchecker` as the check.
- **Export ✅ for usda and usdz.** VERSIONS ticks `usdz` export as 🟡 and text usda export as ⬜, but the writer produces text (`.usda`, `.usd` holding text) with the same code. The text output is read back by Rodeo's own reader and by Blender only when `BLENDER` is set.
- **AR export.** `features/usdz/model.ts` builds the scene for three.js's `USDZExporter`; the package's bytes are three.js's, not Rodeo's, so its validity is not Rodeo's claim.

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. Read `normals` and `primvars:st` on import (with their interpolation), so shading and texture coordinates come in; moves the Mesh normals and primvars lines, and the UsdUVTexture line once the image is read.
2. Read UsdUVTexture images from the `.usdz` package (the files it asset-references) and bind them to the part; moves the UsdUVTexture and the `file` part of the Material lines.
3. Read UsdPreviewSurface `opacity`, `roughness` and `metallic` on import (for transparency and the colour model); moves the other-inputs line.
4. Take the default time (or the first sample) of attributes that have time samples, so animated values come in at one pose; moves the time-samples lines in text and crate.
5. Apply the variant selection each prim names (the layer's default variant), so prims inside a variant set come in; moves the variant-set lines in text and crate.
6. Make BasisCurves and Points into geometry (lines, or small markers as the curve and point readers do); moves the three 🟠 curve and point lines.
7. Read PointInstancer prototypes and their instance transforms as symbols, reusing the tree the FBX and Rhino readers use; moves the PointInstancer line and the instanceable line.
8. Add the other rotate orders (`rotateXZY`, `rotateYXZ`, `rotateYZX`, `rotateZXY`, `rotateZYX`) to `opMatrix`, with a check; moves the rotate-orders line.
9. Check each crate version named in the Versions table (0.5.0, 0.6.0, 0.8.0, 0.10 to 0.15) against a file written by a pxr of that version, and fix the VERSIONS row to name what was read; moves the crate Versions rows and the lists and payload lines.
10. Run `usdchecker` or Apple's validator on a `.usdz` from the writer and record the result; moves the USDZ packaging and AR export lines.
