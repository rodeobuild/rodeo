# Autodesk FBX (.fbx)

Autodesk's exchange format for scenes and models, spoken by Blender, 3ds Max, Maya, Revit, SketchUp, Unity and Unreal. A file is a tree of named records, each with typed properties and child records. It comes in two forms: binary (from the header `Kaydara FBX Binary`), where each record's offsets and property arrays are stored as numbers, and ASCII (from `; FBX`), where the same tree is written as text. The Autodesk FBX SDK is the reference and is closed; the layout is documented by open readers (ufbx, Blender's `parse_fbx.py`, three.js's `FBXLoader`).

| | |
|---|---|
| Kind | mesh |
| Extensions | `.fbx` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#autodesk-fbx-fbx) has the import/export tick for every version |
| Byte notes | none in the repo yet; the record layout is described by ufbx and Blender's importer (see References) |
| Rodeo code | read: `web/src/import/fbx.ts`; write: `web/src/export/fbx.ts` |
| Checks | `web/src/import/fbx.check.ts` (reads what the writer makes; Blender with `BLENDER` set); `web/src/export/fbx.check.ts` (each writer version, read back with Rodeo's reader) |
| References | ufbx/ufbx (MIT or the second licence the README gives; reads 3000 to 7700, 604 test files; `ufbx.c` header sizes at lines 8972 and 9398 and the 6100 ASCII case). blender/blender `scripts/addons_core/io_scene_fbx/parse_fbx.py` (GPL-2.0-or-later; facts only; the 7500 note). three.js `examples/jsm/loaders/FBXLoader.js` (MIT; rejects binary below 6400, ASCII below 7000). assimp `code/AssetLib/FBX` (BSD-3-Clause). Tavrin/fbx-rs (Apache-2.0; checked bit-exact against ufbx). Autodesk FBX SDK (closed; not used) |
| Test files | public: assimp's test models; ufbx's 604 FBX test files (per its README); Blender's own. The check files write their own files at run time, and Blender writes its default version when asked |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| FBX 6.1 (6100) | binary: `Kaydara FBX Binary  ` NUL 0x1A NUL, then u32 `6100` at byte 23; ASCII: a `;` comment line with FBX (ufbx special-cases the 6100 ASCII form) | an older layout of the same records, with 32-bit offsets and a 13-byte null record (ufbx) | ⬜ the 32-bit path would read it; no 6.1 file tried |
| FBX 7.1 (7100) | u32 `7100`; ASCII `; FBX 7.x.0 project file` | same records; 32-bit offsets | 🟡 VERSIONS ticks import from a run over public samples (commit ca50a962), but no 7.1 file is in the repo's checks |
| FBX 7.2 (7200) | u32 `7200`; ASCII `; FBX 7.x.0 project file` | same records; 32-bit offsets | ✅ import (VERSIONS, public samples); export ✅ for the Rodeo reader, not checked by Blender (see Open questions) |
| FBX 7.3 (7300) | u32 `7300` | same as 7.2 | ✅ import (VERSIONS); export as 7.2 |
| FBX 7.4 (7400) | u32 `7400`; the default export | same as 7.2 | ✅ import and export; the default file, imported by Blender in the check (`BLENDER` set) |
| FBX 7.5 (7500) | u32 `7500` | 64-bit record words: a 24-byte node header and a 25-byte null record (ufbx gives 25 from 7500 and 13 below); the records are otherwise the same | ✅ import (VERSIONS); export as 64-bit, read back by Rodeo's reader only |
| FBX 7.7 (7700) | u32 `7700`; ASCII `; FBX 7.x.0 project file` | same as 7.5 in the records | ✅ import (VERSIONS); export as 7.5, read back by Rodeo's reader only |
| ASCII FBX 7.x | `; FBX 7.x.0 project file` in the first 512 bytes | the same tree as text: `Name: values { … }`, arrays as `*count` with `a:` lines | 🟡 VERSIONS ticks import; the reader's text path is checked on hand-written files, not on a file Blender or another program wrote |

## Ledger

Every part of the file, from the outside in. Record names are the FBX names as the files write them.

### Binary container and records

Code: `web/src/import/fbx.ts` (`parseFbx`, `readBinary`, `record`, `prop`, `arrayOf`), `web/src/export/fbx.ts` (`writeRec`, `writeProp`, `layout`, `exportFbx`)

- [x] ✅ **Magic** — binary, all — Rodeo: reads, writes — `Kaydara FBX Binary  ` (20 bytes), NUL, 0x1A, NUL: bytes 0 to 22
- [x] ✅ **Header version** — binary, 6100 to 7700 — Rodeo: reads, writes — u32 at byte 23; sets 32-bit (below 7500) or 64-bit (7500 and on) record words
- [x] ✅ **Top-level records** — binary — Rodeo: reads, writes — from byte 27 to the top-level null record; a file that ends first is refused ("it ends early")
- [x] ✅ **Node header, 32-bit (7.2 to 7.4)** — 7200 to 7400 — Rodeo: reads, writes — end offset, property count and property list length (u32 each), then the name length (u8) and the name; the null record is 13 zero bytes. The reader's null test is end offset 0
- [x] ✅ **Node header, 64-bit (7.5 and 7.7)** — 7500 to 7700 — Rodeo: reads, writes — the same three words as u64 (24 bytes), then the name length and name; the null record is 25 bytes
- [ ] 🟡 **Node header for 6.1 and 7.1 binaries** — 6100, 7100 — Rodeo: reads — the 32-bit path the code takes; no 6.1 or 7.1 file in the checks. ufbx gives the same 13-byte null record for these versions
- [x] ✅ **Record's child list** — all binary — Rodeo: reads, writes — children follow the properties, and a null record ends each list; a record with no properties and no children is followed by a null record unless it is the last of its list (writer)
- [ ] 🟡 **Record bounds** — all binary — Rodeo: reads — a record whose end offset runs past the one that holds it is refused ("a record runs past the one that holds it"); the properties must fill exactly the property list length

### Property values

Code: `web/src/import/fbx.ts` (`prop`, `arrayOf`); `web/src/export/fbx.ts` (`propSize`, `writeProp`)

- [x] ✅ **Y (int16)** — binary — Rodeo: reads — 2 bytes, little endian
- [ ] 🟡 **Z (int8)** — binary — Rodeo: reads — 1 byte signed. Not in the spec this page was made from; read as the code says; no file in the repo carries one
- [x] ✅ **C (bool)** — binary — Rodeo: reads, writes — 1 byte, 0 or 1
- [ ] 🟡 **B (bool)** — binary — Rodeo: reads — 1 byte read as a bool, as C. Not written; no file in the repo carries one
- [x] ✅ **I (int32)** — binary — Rodeo: reads, writes — 4 bytes, little endian
- [x] ✅ **F (float32)** — binary — Rodeo: reads — 4 bytes
- [x] ✅ **D (float64)** — binary — Rodeo: reads, writes — 8 bytes
- [x] ✅ **L (int64)** — binary — Rodeo: reads, writes — 8 bytes; ids and KTime values. Read as a number, or a BigInt when it is too big to be exact
- [x] ✅ **S (string)** — binary — Rodeo: reads, writes — u32 length then UTF-8 bytes, no terminator. Names carry a class after a NUL and 0x01 (`Name\0\1Model`), which the reader strips
- [x] ✅ **R (raw bytes)** — binary — Rodeo: reads, writes — u32 length then bytes; kept as bytes (the FileId is one)
- [x] ✅ **Array header (count, encoding, byte length)** — binary — Rodeo: reads, writes — u32 count, u32 encoding, u32 byte length, then the data; a data run shorter than the count says is refused ("an array is cut short")
- [x] ✅ **Array d (float64) and i (int32), encoding 0 (raw)** — binary — Rodeo: reads, writes — the writer's arrays: Vertices as d, PolygonVertexIndex and Materials as i. Read into typed arrays
- [ ] 🟡 **Array f (float32) and l (int64), encoding 0** — binary — Rodeo: reads — f is read into the same float array as d, l into a BigInt array. No check file carries an f or l array
- [ ] 🟡 **Array b and c (bytes), encoding 0** — binary — Rodeo: reads — kept as bytes; no check file carries one
- [ ] 🟡 **Array encoding 1 (zlib deflate)** — binary — Rodeo: reads — inflated by `export/flate.ts` from the zlib stream in place; the writer never compresses, and no check reads a compressed array
- [ ] 🟠 **Array encoding other than 0 or 1** — binary — Rodeo: — — refused ("an array is in an unknown encoding")

### ASCII text

Code: `web/src/import/fbx.ts` (`tokenize`, `parseAscii`, `numberOf`)

- [ ] 🟡 **Header comment** — ASCII, 7.x — Rodeo: reads — the first 512 bytes must hold a `;` line with `FBX`; the version in it is not read
- [ ] 🟡 **Tokens: strings, numbers, bare words and the punctuation marks** — ASCII — Rodeo: reads — `"…"` strings, numbers (a bigint when too big to be exact), words, and `;` comments to the end of the line; commas are dropped, and `*n` before an array is skipped
- [ ] 🟡 **Record grammar and array lines** — ASCII — Rodeo: reads — `Name: props { children }`; `a:` lines inside a block are joined into one array held by that record; a block that is not closed, or a closed one never opened, is refused
- [ ] 🟠 **Array counts as written before the values** — ASCII — Rodeo: — — skipped; the array's length is what its values make

### Header, global settings and documents

Code: `web/src/import/fbx.ts` (`meshesOf`, `props70`, the `GlobalSettings` lookup); `web/src/export/fbx.ts` (`exportFbx`, the `top` list)

- [ ] 🟡 **FBXHeaderExtension (FBXHeaderVersion 1003, FBXVersion, CreationTimeStamp, Creator)** — binary — Rodeo: writes — written with the file's version and the UTC time; the reader ignores the block and takes the version from byte 23
- [ ] 🟡 **FileId (16 raw bytes)** — binary — Rodeo: writes — a linear congruential sequence of the write time, so the same drawing at the same time gives the same bytes; the reader ignores it
- [ ] 🟡 **CreationTime, Creator** — binary — Rodeo: writes — the time as text (`YYYY-MM-DD HH:MM:SS:mmm`) and `Rodeo`; the reader ignores both
- [x] ✅ **GlobalSettings: UpAxis, UpAxisSign, FrontAxis, FrontAxisSign, CoordAxis, CoordAxisSign** — binary, ASCII — Rodeo: reads, writes — axes 0 (x), 1 (y), 2 (z) with signs; the reader makes the frame right-handed and turns the faces round when the declared frame is left-handed (checked on a hand-written file with the front axis turned). The writer writes y up (1), front 2, coordinate 0, all signs 1
- [ ] 🟡 **GlobalSettings: UnitScaleFactor** — binary, ASCII — Rodeo: reads, writes — the reader takes it as centimetres per unit (millimetres per unit = factor × 10; 10 mm when absent); the writer writes 1. No Maya or 3ds Max file in the repo shows another value
- [ ] 🟡 **GlobalSettings: OriginalUpAxis, OriginalUnitScaleFactor, TimeMode, TimeSpanStart, TimeSpanStop, CustomFrameRate, AmbientColor** — binary — Rodeo: writes — fixed values (time mode 11, 24 fps, zero span); the reader ignores them
- [ ] ⬜ **GlobalSettings: other properties** — binary, ASCII — Rodeo: — — not read
- [ ] 🟡 **Documents (Count, Document, RootNode 0)** — binary — Rodeo: writes — one document named Scene, root node 0; the reader ignores it
- [ ] ⬜ **References** — binary — Rodeo: writes (empty) — not read
- [ ] 🟡 **Definitions (ObjectType Model, Geometry, Material, GlobalSettings; Count; PropertyTemplate)** — binary — Rodeo: writes — counts and default templates for the object types written; the reader ignores it
- [ ] 🟡 **Takes (Current)** — binary — Rodeo: writes — an empty current take; the reader ignores it

### Objects: models

Code: `web/src/import/fbx.ts` (`meshesOf`, `localOf`, `geometricOf`, `worldOf`, `readModel`); `web/src/export/fbx.ts` (`modelRec`, `meshModel`, `trsOf`)

- [x] ✅ **Model id, name and sub-class** — binary, ASCII — Rodeo: reads, writes — id is the first property (L); name the second, `Name\0\1Model` or `Model::Name`; the sub-class (`Mesh`, `Null`, `Camera`, `Light`, `LimbNode`, …) is read as a string. The reader takes any model as a group; only Geometry children draw
- [ ] 🟡 **Model: Lcl Translation, Lcl Rotation, Lcl Scaling** — binary, ASCII — Rodeo: reads, writes — the local transform, in the file's units and degrees; the writer writes them as the placement of each instance (in centimetres, from millimetres)
- [ ] 🟡 **Model: RotationActive and RotationOrder** — binary, ASCII — Rodeo: reads — order 0 to 5 (XYZ, XZY, YZX, YXZ, ZXY, ZYX); 6 (spherical) is read as XYZ. The order counts only when RotationActive is set, as Blender reads it
- [ ] 🟡 **Model: RotationPivot, ScalingPivot, RotationOffset, ScalingOffset** — binary, ASCII — Rodeo: reads — the pivot and offset translations of the transform chain
- [ ] 🟡 **Model: PreRotation and PostRotation** — binary, ASCII — Rodeo: reads — PreRotation as XYZ Euler, PostRotation as its inverse
- [ ] 🟡 **Model: GeometricTranslation, GeometricRotation, GeometricScaling** — binary, ASCII — Rodeo: reads — applied to the model's own geometry only, not to the models under it
- [ ] 🟡 **Model: parent (OO connection)** — binary, ASCII — Rodeo: reads — each model's world transform is its parent's times its own; the whole chain up to 64 deep is used, as Blender and Maya write it
- [ ] ⬜ **Model: InheritType, Visibility, Show, Shading, Culling, MultiLayer, MultiTake, limits, LookAt and UpVector properties** — binary, ASCII — Rodeo: reads nothing; hidden models come in and every model inherits its parent's whole transform (InheritType not honoured). The writer writes InheritType 1, Visibility 1, Shading true, Culling `CullingOff`, MultiLayer 0, MultiTake 0
- [ ] ⬜ **NodeAttribute (Camera, Light, Null, LimbNode, Root, …) records** — binary, ASCII — Rodeo: — — not read; a camera or light has no geometry, so it adds nothing

### Objects: geometry

Code: `web/src/import/fbx.ts` (`meshesOf`, the `readModel` loop, `listOf`); `web/src/export/fbx.ts` (`geometryRec`, `meshOf`)

- [x] ✅ **Geometry: id, name, class (Mesh)** — binary, ASCII — Rodeo: reads, writes — a Geometry whose class is `Mesh` is read; any other class is skipped; Line, NurbsCurve, NurbsSurface, Nurbs and Patch are counted (see below)
- [x] ✅ **GeometryVersion (124)** — binary — Rodeo: writes — the writer's value; the reader ignores it
- [x] ✅ **Vertices (x, y, z per vertex, d or f)** — binary, ASCII — Rodeo: reads, writes — read into a float array of 3 per vertex; a count that is not a multiple of 3 is cut short. The writer shares a vertex by position, in centimetres, y up
- [x] ✅ **PolygonVertexIndex (i or l)** — binary, ASCII — Rodeo: reads, writes — each polygon's corners; the last corner of a polygon is written as ~index (negative), so a polygon of any size is read whole, not triangulated. A corner index outside the vertex list drops the face ("bad face"). The writer writes triangles only
- [ ] 🟡 **LayerElementMaterial: Materials (index array)** — binary, ASCII — Rodeo: reads, writes — the material index for each polygon; with MappingInformationType `AllSame` every polygon takes index 0. The writer writes `ByPolygon` and `IndexToDirect`
- [ ] 🟡 **LayerElementMaterial: MappingInformationType and ReferenceInformationType** — binary, ASCII — Rodeo: reads — any mapping other than `AllSame` is read as one index per polygon. `ByPolygonVertex` (one index per corner) and `Direct` references are not told apart, so a file that uses them gets the wrong index (see Open questions). ReferenceInformationType is not read
- [ ] 🟡 **LayerElementMaterial: Name and Version** — binary — Rodeo: writes — empty name and version 101; the reader ignores them
- [ ] 🟡 **Layer (LayerElement Type, TypedIndex)** — binary — Rodeo: writes — a Layer 0 holding the material element; the reader ignores it
- [ ] ⬜ **LayerElementNormal (Normals, NormalsW, MappingInformationType, ReferenceInformationType)** — binary, ASCII — Rodeo: — — not read; faces are drawn flat from their corners
- [ ] ⬜ **LayerElementUV (UV, UVIndex, UVSet name)** — binary, ASCII — Rodeo: — — not read; no texture coordinates
- [ ] ⬜ **LayerElementColor (Colors, ColorIndex) and LayerElementVertexColor** — binary, ASCII — Rodeo: — — not read; a part takes its material's colour only
- [ ] ⬜ **LayerElementSmoothing, LayerElementBinormal, LayerElementTangent, LayerElementEdgeCrease** — binary, ASCII — Rodeo: — — not read
- [ ] ⬜ **Edges** — binary, ASCII — Rodeo: — — not read; the polygon list is enough to draw
- [ ] 🟠 **Line geometry** — binary, ASCII — Rodeo: reads (kind only) — counted "line"; the points are not read
- [ ] 🟠 **NURBS curves and surfaces, patches (NurbsCurve, NurbsSurface, Nurbs, Patch)** — binary, ASCII — Rodeo: reads (kind only) — counted "curve or surface"; control points, knots, degrees and the `Order` are not read
- [ ] ⬜ **Shape (BlendShape, BlendShapeChannel, FullWeights)** — binary, ASCII — Rodeo: — — not read; only the base vertices come in
- [ ] ⬜ **Deformers: Skin, Cluster (Indexes, Weights, Transform, TransformLink), SubDeformer, Pose (BindPose, PoseNode)** — binary, ASCII — Rodeo: — — not read; a skinned mesh comes in as its stored vertices, at rest

### Objects: materials

Code: `web/src/import/fbx.ts` (`colourOf`, `props70`); `web/src/export/fbx.ts` (`materialRec`, `materialOf`)

- [ ] 🟡 **Material DiffuseColor (or Diffuse, older)** — binary, ASCII — Rodeo: reads, writes — three channels in 0 to 1, clamped; the part's colour. The writer writes a Phong material per distinct colour and opacity, with DiffuseColor and ShadingModel `phong`
- [ ] 🟡 **Material Opacity and TransparencyFactor** — binary — Rodeo: writes — Opacity is the opacity; TransparencyFactor is 1 minus it. The reader reads neither
- [ ] ⬜ **Material other properties (Specular, Emissive, Ambient, Shininess, reflection, bump, normal and the rest)** — binary, ASCII — Rodeo: — — not read
- [ ] ⬜ **Material ShadingModel other than phong (lambert, Hair, Unknown)** — binary, ASCII — Rodeo: — — not read beyond the colour

### Objects: textures, video and animation

Code: none (the reader does not look at them)

- [ ] ⬜ **Texture (FileName, RelativeFilename, UVSet, Translation, Rotation, Scaling, Wrap)** — binary, ASCII — Rodeo: — — not read
- [ ] ⬜ **Video (Type, Filename, RelativeFilename, Content: embedded media)** — binary, ASCII — Rodeo: — — not read; embedded images are not kept
- [ ] ⬜ **AnimationStack, AnimationLayer, AnimationCurveNode, AnimationCurve (keys, times, values)** — binary, ASCII — Rodeo: — — not read; a file's animation comes in at its rest pose
- [ ] ⬜ **Takes (Take name, FileName, LocalTime, ReferenceTime)** — binary — Rodeo: writes (empty `Current`) — not read

### Connections

Code: `web/src/import/fbx.ts` (`meshesOf`, the `Connections` loop); `web/src/export/fbx.ts` (`connect`)

- [x] ✅ **C "OO" (object to object)** — binary, ASCII — Rodeo: reads, writes — child id then parent id as L values. The reader takes OO links for parents (Model under Model), Geometry under Model and Material under Model; the writer links each model to its parent (0 is the scene), each geometry to its model, and each material to every model using it
- [ ] ⬜ **C "OP" (object to property, e.g. a texture to DiffuseColor)** — binary, ASCII — Rodeo: — — not read
- [ ] ⬜ **C "PO" and "PP" (property to object, property to property)** — binary, ASCII — Rodeo: — — not read

### Instances

Code: `web/src/import/fbx.ts` (`sigOf`, `symbolFor`, `instanceOf`, the tree path of `meshesOf`); `web/src/export/fbx.ts` (`place`, `geometriesOf`, `grouper`)

- [ ] 🟡 **Shared Geometry (one Geometry under several Models)** — binary, ASCII — Rodeo: reads, writes — the reader finds models whose geometry, materials, geometric offset and children repeat, and makes one symbol placed by each instance; a repeat inside a repeat is kept as a symbol of its own only when it repeats more often than its holder. The writer makes one Geometry per symbol object, shared by every instance that places it; a mirrored placement is a negative scale and a sheared one is baked. Checked in the round trip (`symbols.fixture.ts`)
- [ ] 🟡 **Groups as Null models** — binary — Rodeo: writes — objects in a group go under a Null named after it; the reader reads groups as models with their own geometry under them (no group name is kept for a part)

### Units and frame (drawing)

Code: `web/src/import/fbx.ts` (`meshesOf`, the `frame` and `rows`); `web/src/export/fbx.ts` (`meshOf`, `trsOf`)

- [ ] 🟡 **Frame: y up or z up, handedness** — binary, ASCII — Rodeo: reads, writes — the reader's frame has y up unless UpAxis is 2, and its rows turn the file's numbers to right-handed x, y, z; a model-tree file is returned z up. The writer's output is y up in centimetres: (x, y, z) mm become (x, z, −y) / 10
- [ ] 🟡 **Mirrored placements (negative scale) and left-handed frames** — binary, ASCII — Rodeo: reads — a mirrored placement or a left-handed frame turns the face corners round; both together cancel. A hand-written file checks this (the front axis turned)

## Open questions

Things the code, checks or commits say are unexplained or unproven.

- **Export ticks ahead of the checks.** [docs/VERSIONS.md](../VERSIONS.md#autodesk-fbx-fbx) ticks export ✅ for 7.2, 7.3, 7.5 and 7.7 with the note that "a reader that is not Rodeo's own accepted the file". `web/src/export/fbx.check.ts` reads every version back with Rodeo's own reader only. The Blender check in `web/src/import/fbx.check.ts` imports the default 7.4 file. Only 7.4 has an outside reader in the repo.
- **Import ticks without a file in the repo.** The import ticks for 7.1 to 7.7 are described in commit ca50a962 as a run over public sample files; those files and the run are not in the repo, and no check reads a 7.1, 7.2, 7.3 or 7.5 file that another program wrote: the export check reads Rodeo's own 7.2 to 7.7 writes back with Rodeo's reader. 7.1 has no check at all.
- **Mapping modes.** The reader takes any `MappingInformationType` other than `AllSame` as one index per polygon. The FBX layout also allows `ByPolygonVertex` (one index per corner) and `Direct` references; those would be read wrong. Which programs write them, and whether Blender's own files use them for materials, is not checked here.
- **Compressed arrays.** The zlib path (encoding 1) is written in the code and was never run against a file. Blender and ufbx read and write compressed arrays; the repo has no check that does.
- **Z and B property codes.** `Z` (int8) and `B` (bool) are read, but this page's spec does not list them and no repo file carries them. They may be stray; the reader handles them as the code says.
- **Unit scale.** `UnitScaleFactor` is read as centimetres per unit. That is FBX's usual default (1 = centimetres), but no Maya, 3ds Max or Unity file in the repo confirms the reader against them.
- **Hidden models and InheritType.** Visibility and InheritType are not read, so a hidden model comes in and an inherit-scale chain is computed as if each model inherited its parent's whole transform. A file that uses `InheritType` other than 1 would place parts wrongly; no such file is in the repo.
- **ASCII form.** The text path is checked on hand-written files only. ufbx's own note says the 6.1 ASCII form is a special case; the tokenizer has no version branch.
- **Blender's FBX 6.1 and 7.1 files.** Blender's `parse_fbx.py` branches on versions below 7500 (survey); no 6.1 or 7.1 file was read here, so the 32-bit path for those is untested.

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. Read one binary FBX from Blender for each writer version (7.2, 7.3, 7.5, 7.7; Blender writes its own, at the version chosen) and feed it to `fbx.check.ts`; moves the export ticks and the Import 7.x lines to ✅ on evidence in the repo.
2. Read the layer element normals and UVs (LayerElementNormal, LayerElementUV) with their mapping modes, so shading and texture coordinates come in; moves the two ⬜ layer element lines and the textures they feed.
3. Fix the material index read for `ByPolygonVertex` and `Direct` references, and add a check for both; moves the MappingInformationType and Materials lines.
4. Read Texture and Video records and the OP connection from a texture to DiffuseColor, so embedded images come in; moves the Texture, Video and OP lines.
5. Read the zlib array path (encoding 1) against a Blender-written file with compressed arrays; moves the compressed-array line to ✅.
6. Turn NURBS curves and surfaces into polygons (tessellate, as the STEP and IGES readers do), starting with NurbsSurface; moves the 🟠 NURBS line (the largest share of skipped geometry in CAD-origin FBX files).
7. Read Blender's and Maya's 6.1 and 7.1 binaries, from public samples, and tick or fix the two Versions rows; moves the 6100 and 7100 header lines.
8. Honour Visibility and InheritType on the models, so a hidden part stays hidden and a non-default inherit comes in as the file places it; moves the Model Visibility and InheritType line.
9. Read the skin and cluster deformers' rest pose (BindPose), so a skinned mesh comes in in its bind pose, not its stored pose; moves the Deformers line.
10. Read the Material Opacity and TransparencyFactor on import (not just on export), so transparent parts come in transparent; moves the Opacity line.
