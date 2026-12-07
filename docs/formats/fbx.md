# Autodesk FBX (.fbx)

Autodesk's exchange format for scenes and models, spoken by Blender, 3ds Max, Maya, Revit, SketchUp, Unity and Unreal. A file is a tree of named records, each with typed properties and child records. It comes in two forms: binary (from the header `Kaydara FBX Binary`), where each record's offsets and property arrays are stored as numbers, and ASCII (from `; FBX`), where the same tree is written as text. The Autodesk FBX SDK is the reference and is closed; the layout is documented by open readers (ufbx, Blender's `parse_fbx.py`, three.js's `FBXLoader`).

| | |
|---|---|
| Kind | mesh |
| Extensions | `.fbx` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#autodesk-fbx-fbx) has the import/export tick for every version |
| Byte notes | none in the repo yet; the record layout is described by ufbx and Blender's importer (see References) |
| Rodeo code | read: `web/src/import/fbx.ts` (`fbxRecords` gives the record tree); write: `web/src/export/fbx.ts` |
| Checks | `web/src/import/fbx.check.ts`: built in code (a NURBS unit square, a rational arc and curve, a refused knot vector, a Closed form, a NURBS surface in a file, NURBS curves as tree lines (Open, Periodic and Closed, on a moved Model), a Line on a Model, and an InheritType 0/1/2 chain (inline ASCII), a spot, a directional light, a light switched off and an area light (inline ASCII, lights), and hand-built 7.4 and 7.5 scenes with per-vertex UVs too; a drawing written by Rodeo's own writer; binary files written by hand at 7.4 and 7.5 with zlib arrays, per-corner materials, UVs, a texture and a hidden model; a 6.1 text file); with `FBX_SAMPLES` set to the public folder, every file read with one row each (lights included) and a text-versus-binary pair check, the MotionBuilder lights' kinds, intensities and a spot's aim, the Maya NURBS spheres on their radius, and the 3ds Max blob's ByVertice Direct UVs read per vertex (1792 of 1792, 6.1 binary and ASCII); with `BLENDER` set, Blender's face counts for each binary file it reads and the symbol and write checks. `web/src/export/fbx.check.ts` (each writer version, 7.2 to 7.7, read back with Rodeo's reader, and with `BLENDER` set imported by Blender: the version it reports, each object's triangles and extents, and the symbol model's objects) |
| References | ufbx/ufbx (MIT or the second licence the README gives; reads 3000 to 7700, 604 test files; `ufbx.c` header sizes at lines 8972 and 9398 and the 6100 ASCII case). blender/blender `scripts/addons_core/io_scene_fbx/parse_fbx.py` (GPL-2.0-or-later; facts only; the 7500 note). three.js `examples/jsm/loaders/FBXLoader.js` (MIT; rejects binary below 6400, ASCII below 7000). assimp `code/AssetLib/FBX` (BSD-3-Clause). Tavrin/fbx-rs (Apache-2.0; checked bit-exact against ufbx). Autodesk FBX SDK (closed; not used) |
| Test files | public, in `version-samples/fbx/` (50 files: the 47 below, and three ufbx light files, MotionBuilder's `motionbuilder_lights_7700_ascii.fbx` (7.7 ASCII, nine lights), `maya_camera_light_axes_y_up_7700_binary.fbx` (7.7 binary, a directional light) and `maya_anim_light_7500_binary.fbx` (7.5 binary, a point light), listed in `version-samples/SOURCES.tsv`; the 47 files, one folder per version and form, listed in `SOURCES.tsv`; the Maya NURBS plane, sphere and low sphere and casegen's NURBS refusal (7.5 ASCII), the 3ds Max blob (6.1 binary and ASCII), the Maya inherit and skin files (7.7 ASCII), and this round's eight ufbx files (six 7.5 ASCII: NURBS curves, Maya curve multiplicity, lines, NURBS to line, a 1 MB Maya slime and a node-attribute zoo; two 7.7 ASCII: a transform-type file and a curve form): 6.1 (5), 7.1 (3), 7.2 (3), 7.3 (4), 7.4 (11), 7.5 (14), 7.7 (7). Written by the Autodesk FBX SDK (builds 2007 to 2020, Maya, 3ds Max and the SDK's own samples) and by Blender 2.78 to 4.4. From ufbx's test data (MIT), assimp's test models (BSD-3-Clause), three.js's examples (MIT) and OpenFBX (MIT). The check files write their own files at run time, and Blender writes its default version when asked |
| Last swept | 2026-12-06 against `793d4086` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| FBX 6.1 (6100) | binary: `Kaydara FBX Binary  ` NUL 0x1A NUL, then u32 `6100` at byte 23; ASCII: a `;` comment line with FBX (ufbx special-cases the 6100 ASCII form) | no Geometry records: the mesh's Vertices and polygons sit in its Model; properties in Properties60 as `Property` records; a model's name comes first and it has no id; a list is one property per value (binary) or bare numbers (ASCII); no GlobalSettings in the binaries read; a NurbsSurface Model holds no control points in the public file (its surface is not in the file) | 🟡 import reads 3 public files (`6100_binary` ×2 from the FBX SDK 2008 and 2019 builds, `6100_ascii` from Blender 2.79, 80 faces like its 7.4 binary pair, which matches by shape); units unproven (see Open questions); Blender refuses 6.1, so no Blender check; no export |
| FBX 7.1 (7100) | u32 `7100`; ASCII `; FBX 7.x.0 project file` | same records; 32-bit offsets | ✅ import: 3 public Maya files (FBX SDK 2019.2 and 2020.3, binary and ASCII) read with the same faces as their pair and as Blender's binary count; no export |
| FBX 7.2 (7200) | u32 `7200`; ASCII `; FBX 7.x.0 project file` | same records; 32-bit offsets | ✅ import: ufbx's marvelous quad (FBX SDK 2020.0.1, binary and ASCII) read, 187 faces, with its embedded texture; Blender reads the binary; export ✅: Blender 4.4 imports Rodeo's 7.2 file in `export/fbx.check.ts` (`BLENDER` set) |
| FBX 7.3 (7300) | u32 `7300` | same as 7.2 | ✅ import: assimp's 2013 cube with two UV sets (binary and ASCII) and the marvelous quad (binary); Blender reads the binary; export as 7.2, imported by Blender 4.4 in the check |
| FBX 7.4 (7400) | u32 `7400`; the default export | same as 7.2 | ✅ import: 12 files (Blender 2.78, 2.79, 3.6, 4.1, 4.3, 4.4; FBX SDK 2017 to 2020; three.js, OpenFBX and assimp); export ✅: the default file, imported by Blender in both checks (`BLENDER` set) |
| FBX 7.5 (7500) | u32 `7500` | 64-bit record words: a 24-byte node header and a 25-byte null record (ufbx gives 25 from 7500 and 13 below); the records are otherwise the same | ✅ import: 14 files (FBX SDK 2018.1 ASCII and binary, with an assimp compressed-array box; ufbx's case files); export as 64-bit, imported by Blender 4.4 in the check |
| FBX 7.7 (7700) | u32 `7700`; ASCII `; FBX 7.x.0 project file` | same as 7.5 in the records | ✅ import: ufbx's marvelous quad (FBX SDK 2020.0.1, binary and ASCII), 187 faces; export as 7.5, imported by Blender 4.4 in the check |
| ASCII FBX 7.x (and 6.1) | `; FBX 7.x.0 project file` in the first 512 bytes | the same tree as text: `Name: values { … }`, arrays as `*count` with `a:` lines (7.x) or as bare values (6.1); embedded pictures as base64 in `Content` | ✅ import of 11 public ASCII files from 6.1 to 7.7 (5 of them checked against a binary file of the same model, by shape and face count). Blender 4.4 refuses ASCII, so the pairs are the check; export ⬜ |

## Ledger

Every part of the file, from the outside in. Record names are the FBX names as the files write them.

### Binary container and records

Code: `web/src/import/fbx.ts` (`fbxRecords`, `parseFbx`, `readBinary`, `record`, `prop`, `arrayOf`), `web/src/export/fbx.ts` (`writeRec`, `writeProp`, `layout`, `exportFbx`)

- [x] ✅ **Magic** — binary, all — Rodeo: reads, writes — `Kaydara FBX Binary  ` (20 bytes), NUL, 0x1A, NUL: bytes 0 to 22
- [x] ✅ **Header version** — binary, 6100 to 7700 — Rodeo: reads, writes — u32 at byte 23; sets 32-bit (below 7500) or 64-bit (7500 and on) record words
- [x] ✅ **Top-level records** — binary — Rodeo: reads, writes — from byte 27 to the top-level null record; a file that ends first is refused ("it ends early")
- [x] ✅ **Node header, 32-bit (7.2 to 7.4)** — 7200 to 7400 — Rodeo: reads, writes — end offset, property count and property list length (u32 each), then the name length (u8) and the name; the null record is 13 zero bytes. The reader's null test is end offset 0
- [x] ✅ **Node header, 64-bit (7.5 and 7.7)** — 7500 to 7700 — Rodeo: reads, writes — the same three words as u64 (24 bytes), then the name length and name; the null record is 25 bytes
- [x] ✅ **Node header for 6.1 and 7.1 binaries** — 6100, 7100 — Rodeo: reads — the 32-bit path. Read in 2 public 6.1 binaries (FBX SDK 2008 and 2019) and 3 public 7.1 binaries (FBX SDK 2019.2 and 2020.3), with the same faces as their Blender or pair counts; the 13-byte null record
- [x] ✅ **Record's child list** — all binary — Rodeo: reads, writes — children follow the properties, and a null record ends each list; a record with no properties and no children is followed by a null record unless it is the last of its list (writer)
- [ ] 🟡 **Record bounds** — all binary — Rodeo: reads — a record whose end offset runs past the one that holds it is refused ("a record runs past the one that holds it"); the properties must fill exactly the property list length. Refusals on the public files: none; the two ufbx `casegen_bad_path` files read as empty scenes

### Property values

Code: `web/src/import/fbx.ts` (`prop`, `arrayOf`); `web/src/export/fbx.ts` (`propSize`, `writeProp`)

- [x] ✅ **Y (int16)** — binary — Rodeo: reads — 2 bytes, little endian
- [ ] 🟡 **Z (int8)** — binary — Rodeo: reads — 1 byte signed. Not in the spec this page was made from; read as the code says; no file in the repo carries one
- [x] ✅ **C (bool)** — binary — Rodeo: reads, writes — 1 byte, 0 or 1
- [ ] 🟡 **B (bool)** — binary — Rodeo: reads — 1 byte read as a bool, as C. Not written; no public file carries one
- [x] ✅ **I (int32)** — binary — Rodeo: reads, writes — 4 bytes, little endian
- [x] ✅ **F (float32)** — binary — Rodeo: reads — 4 bytes
- [x] ✅ **D (float64)** — binary — Rodeo: reads, writes — 8 bytes
- [x] ✅ **L (int64)** — binary — Rodeo: reads, writes — 8 bytes; ids and KTime values. Read as a number, or a BigInt when it is too big to be exact
- [x] ✅ **S (string)** — binary — Rodeo: reads, writes — u32 length then UTF-8 bytes, no terminator. Names carry a class after a NUL and 0x01 (`Name\0\1Model`), which the reader strips
- [x] ✅ **R (raw bytes)** — binary — Rodeo: reads, writes — u32 length then bytes; kept as bytes (the FileId is one, and a Video's Content is the embedded picture, read by the texture step)
- [x] ✅ **Array header (count, encoding, byte length)** — binary — Rodeo: reads, writes — u32 count, u32 encoding, u32 byte length, then the data; a data run shorter than the count says is refused ("an array is cut short")
- [x] ✅ **Array d (float64) and i (int32), encoding 0 (raw)** — binary — Rodeo: reads, writes — the writer's arrays: Vertices as d, PolygonVertexIndex and Materials as i. Read into typed arrays. Public 7.1 to 7.7 files carry both (for example the 7.4 box and the 7.2 marvelous quad)
- [ ] 🟡 **Array f (float32) and l (int64), encoding 0** — binary — Rodeo: reads — f is read into the same float array as d, l into a BigInt array. Public files carry both (the 7.1 Maya animation, the 7.4 three.js rotation test), read without error; only in animation curves, so their values are not checked against a geometry. A geometry's f or l array is not in any public file yet
- [x] ✅ **Array encoding 1 (zlib deflate), d, i and c** — binary — Rodeo: reads — inflated by `export/flate.ts` from the zlib stream in place. Public files: Blender 2.79's 7.4 ball (its Vertices and PolygonVertexIndex, same faces and polygon count as Blender), the 7.2, 7.3 and 7.7 marvelous quads, and assimp's 7.5 box with a compressed c array; the check builds zlib `d` and `i` arrays by hand (7.4 and 7.5). The writer never compresses
- [ ] 🟡 **Array b and c (bytes), encoding 0** — binary — Rodeo: reads — kept as bytes. The compressed c array (encoding 1) is read in assimp's 7.5 box; a raw b or c array is in no public file yet
- [ ] 🟠 **Array encoding other than 0 or 1** — binary — Rodeo: — — refused ("an array is in an unknown encoding")

### ASCII text

Code: `web/src/import/fbx.ts` (`tokenize`, `parseAscii`, `numberOf`)

- [ ] 🟡 **Header comment** — ASCII, 6.1 and 7.x — Rodeo: reads — the first 512 bytes must hold a `;` line with `FBX`; the version in it is not read (FBXVersion is, when the file gives it)
- [x] ✅ **Tokens: strings, numbers, bare words and the punctuation marks** — ASCII — Rodeo: reads — `"…"` strings, numbers (a bigint when too big to be exact), words, and `;` comments to the end of the line; commas are dropped, and `*n` before an array is skipped. Read in 11 public ASCII files from 6.1 to 7.7
- [x] ✅ **Record grammar and array lines** — ASCII — Rodeo: reads — `Name: props { children }`; `a:` lines inside a block are joined into one array held by that record (7.x); a 6.1 array is its values on the line, which the list reader joins. A block that is not closed, or a closed one never opened, is refused
- [ ] 🟠 **Array counts as written before the values** — ASCII — Rodeo: — — skipped; the array's length is what its values make
- [x] ✅ **Embedded picture as base64 text (Video Content)** — ASCII — Rodeo: reads — one or more quoted strings, joined and decoded. Read in the 7.2 and 7.7 ASCII quads and the 7.4 ASCII box (one texture each, as their binaries)

### Header, global settings and documents

Code: `web/src/import/fbx.ts` (`meshesOf`, `props70`, the `GlobalSettings` lookup); `web/src/export/fbx.ts` (`exportFbx`, the `top` list)

- [ ] 🟡 **FBXHeaderExtension (FBXHeaderVersion 1003, FBXVersion, CreationTimeStamp, Creator)** — binary — Rodeo: writes — written with the file's version and the UTC time; the reader ignores the block and takes the version from byte 23
- [ ] 🟡 **FileId (16 raw bytes)** — binary — Rodeo: writes — a linear congruential sequence of the write time, so the same drawing at the same time gives the same bytes; the reader ignores it
- [ ] 🟡 **CreationTime, Creator** — binary — Rodeo: writes — the time as text (`YYYY-MM-DD HH:MM:SS:mmm`) and `Rodeo`; the reader ignores both
- [x] ✅ **GlobalSettings: UpAxis, UpAxisSign, FrontAxis, FrontAxisSign, CoordAxis, CoordAxisSign** — binary, ASCII — Rodeo: reads, writes — axes 0 (x), 1 (y), 2 (z) with signs; the reader makes the frame right-handed and turns the faces round when the declared frame is left-handed (checked on a hand-written file with the front axis turned). The writer writes y up (1), front 2, coordinate 0, all signs 1. The 7.1 Maya and 7.4 Blender files checked carry y up, front 2, coordinate 0
- [ ] 🟡 **GlobalSettings: UnitScaleFactor** — binary, ASCII — Rodeo: reads, writes — the reader takes it as centimetres per unit (millimetres per unit = factor × 10; 10 mm when absent); the writer writes 1. The public files read carry 1. No Unity or 3ds Max file in the set shows another value. The 6.1 ball has no GlobalSettings and is a hundredth the size of its 7.4 pair in the file's own numbers, so 6.1's unit is unproven (Open questions)
- [ ] 🟡 **GlobalSettings: OriginalUpAxis, OriginalUnitScaleFactor, TimeMode, TimeSpanStart, TimeSpanStop, CustomFrameRate, AmbientColor** — binary — Rodeo: writes — fixed values (time mode 11, 24 fps, zero span); the reader ignores them
- [ ] ⬜ **GlobalSettings: other properties** — binary, ASCII — Rodeo: — — not read. FBX 6 files have no GlobalSettings in the binaries read (6100 cube, 6100 colon-name file)
- [ ] ⬜ **FBX 6 top-level records: Relations, ObjectData, Version5, Document (Count, RootNode)** — binary, ASCII — Rodeo: — — not read; Relations lists each model with its sub-class (`Model: "Model::Icosphere", "Mesh" {}`) and repeats no connection; ObjectData and Version5 are not used. Public: every 6100 file in `version-samples/fbx/6100_binary` and `6100_ascii`
- [ ] 🟡 **Documents (Count, Document, RootNode 0)** — binary — Rodeo: writes — one document named Scene, root node 0; the reader ignores it
- [ ] ⬜ **References** — binary — Rodeo: writes (empty) — not read
- [ ] 🟡 **Definitions (ObjectType Model, Geometry, Material, GlobalSettings; Count; PropertyTemplate)** — binary — Rodeo: writes — counts and default templates for the object types written; the reader ignores it
- [ ] 🟡 **Takes (Current)** — binary — Rodeo: writes — an empty current take; the reader ignores it

### Objects: models

Code: `web/src/import/fbx.ts` (`meshesOf`, `localOf`, `geometricOf`, `worldOf`, `readModel`, `nameOf`, `hiddenModel`); `web/src/export/fbx.ts` (`modelRec`, `meshModel`, `trsOf`)

- [x] ✅ **Model id, name and sub-class** — binary, ASCII — Rodeo: reads, writes — from FBX 7 the id is the first property (L) and the name second, `Name\0\1Model` or `Model::Name`; from FBX 6 there is no id and the name comes first (`Model::Name`, then the sub-class `Mesh`). The sub-class (`Mesh`, `Null`, `Camera`, `Light`, `LimbNode`, …) is read as a string. The reader takes any model as a group; only Geometry children (or, in FBX 6, a Model's own Vertices) draw
- [ ] 🟡 **Model: Lcl Translation, Lcl Rotation, Lcl Scaling** — binary, ASCII — Rodeo: reads, writes — the local transform, in the file's units and degrees; the writer writes them as the placement of each instance (in centimetres, from millimetres). Read from Properties70 (7.x) and Properties60 (6.1), with the test of the 6.1 text file placing its Cube by its translation
- [ ] 🟡 **Model: RotationActive and RotationOrder** — binary, ASCII — Rodeo: reads — order 0 to 5 (XYZ, XZY, YZX, YXZ, ZXY, ZYX); 6 (spherical) is read as XYZ. The order counts only when RotationActive is set, as Blender reads it
- [ ] 🟡 **Model: RotationPivot, ScalingPivot, RotationOffset, ScalingOffset** — binary, ASCII — Rodeo: reads — the pivot and offset translations of the transform chain
- [ ] 🟡 **Model: PreRotation and PostRotation** — binary, ASCII — Rodeo: reads — PreRotation as XYZ Euler, PostRotation as its inverse
- [ ] 🟡 **Model: GeometricTranslation, GeometricRotation, GeometricScaling** — binary, ASCII — Rodeo: reads — applied to the model's own geometry only, not to the models under it
- [ ] 🟡 **Model: parent (OO connection)** — binary, ASCII — Rodeo: reads — each model's world transform is its parent's times its own; the whole chain up to 64 deep is used, as Blender and Maya write it
- [ ] 🟡 **Model: Visibility (FBX 7) and Hidden (FBX 6)** — binary, ASCII — Rodeo: reads — a model whose Visibility is 0, or whose Hidden record says True, comes in with its parts under the class "Hidden in the file", which is hidden. Only its own flag counts, not its parents'. Checked on a hand-built 7.4 and 7.5 file (one hidden, one not) and a 6.1 text file. Public files: none has a hidden model with geometry, so the public files prove no more than the hand-built ones
- [x] ✅ **Model: InheritType** — binary, ASCII — Rodeo: reads — 1 (Normal) takes the whole parent world; 0 (RrSs) takes the parent's scale and scales the translation by the parent's inherit scale; 2 (Rrs) ignores the parent's scale. Frames follow ufbx's rules (`frameOf` in `fbx.ts`). Checked against ufbx's PRESERVE evaluation on probe copies of two Maya files (mixed and scale-no-inherit) and a hand chain, and in `fbx.check.ts`. Public: `maya_mixed_inherit_mode_7700_ascii` (0, 1 and 2)
- [ ] ⬜ **Model: Show, Shading, Culling, MultiLayer, MultiTake, limits, LookAt and UpVector properties** — binary, ASCII — Rodeo: reads nothing. The writer writes InheritType 1, Visibility 1, Shading true, Culling `CullingOff`, MultiLayer 0, MultiTake 0
- [ ] ⬜ **Model: Color, BBoxMin, BBoxMax (FBX 6 Properties60)** — binary, ASCII — Rodeo: — — not read; a model's display colour, not its part's material
- [ ] 🟡 **NodeAttribute: Light (LightType 0 point, 1 directional, 2 spot; Color, Intensity, InnerAngle and OuterAngle, CastLight)** — binary, ASCII — Rodeo: reads — into `lights`, in the frame its model's parts are in (the model's own transform, no geometric offset). Position: the model's origin. Aim: the model's local −Y, turned by its rotation and not its scale (ufbx's rule for FBX lights, `local_direction`, usually −Y; checked against Blender, below). Colour: `Color`. Brightness: `Intensity` / 100 (a percentage, 100 is 1; no 0-to-10 rule here). A spot's cone: InnerAngle (inside) and OuterAngle (outside), in degrees, full, read as `beam` and `spread`; ufbx's older names HotSpot, ConeAngle and Cone angle are read when those are absent. `CastLight` 0 switches the light off; a light in a hidden model is hidden with it. Counted, not placed: LightType 3 (`area light`) and any other type (`light of unknown type`); a light in a component that a symbol holds (`light in a component`). Not read: DecayType and DecayStart (no Rodeo field), CastShadows, AreaLightShape. Checked: built ASCII file (a spot under a model turned 90 degrees about x, a directional with CastLight 0, an area light counted, the intensity, colour, cone and name read); the MotionBuilder file's nine lights (four points, five spots, with its own intensities); openfbx_b and openfbx_d (Lamp, a point at (407.6, 590.4, −100.5)); maya_anim_light (point, intensity 307 → 3.07); maya_camera_light_axes_y_up (directional, aimed −Z by the model's post rotation of −90 about x). Blender 4.4 round trip (its own FBX export of a spot at (1, 2, 3) m aimed −X with 60° and 0.25 blend, and a sun at 45°): the reader gets the same positions, aims and colour, the spot's spread of 60° and beam of 45° (the blend's inner cone), not in the check. Not checked: a spot's cone in a file that has none (MotionBuilder's: no spread is set, Rodeo's default is taken)
- [ ] ⬜ **NodeAttribute (Camera, Null, LimbNode, Root, …) records** — binary, ASCII — Rodeo: — — not read; a camera has no geometry, so it adds nothing. FBX 6 names a camera's switcher `CameraSwitcher` as a Model subclass, read as a group with no geometry

### Objects: geometry

Code: `web/src/import/fbx.ts` (`meshesOf`, `holdsMesh`, `readModel`, `listOf`, `uvReader`); `web/src/export/fbx.ts` (`geometryRec`, `meshOf`)

- [x] ✅ **Geometry: id, name, class (Mesh)** — binary, ASCII — Rodeo: reads, writes — a Geometry whose class is `Mesh` is read; any other class is skipped; Line, NurbsCurve, NurbsSurface, Nurbs and Patch are counted (see below)
- [x] ✅ **Mesh held by its Model (FBX 6, no Geometry record)** — 6100 — Rodeo: reads — a Model with its own Vertices and PolygonVertexIndex is its own geometry, with its LayerElements in it. Read in the 6.1 binaries (12 and 6 faces; the cube's 12 faces agree with ufbx's own count) and the Blender 2.79 ASCII ball (80 faces, as its 7.4 pair)
- [x] ✅ **GeometryVersion (124)** — binary — Rodeo: writes — the writer's value; the reader ignores it
- [x] ✅ **Vertices (x, y, z per vertex, d or f)** — binary, ASCII — Rodeo: reads, writes — read into a float array of 3 per vertex; a count that is not a multiple of 3 is cut short. The writer shares a vertex by position, in centimetres, y up. In FBX 6 (binary or ASCII) the list is one property per value, and is read the same way
- [x] ✅ **PolygonVertexIndex (i or l)** — binary, ASCII — Rodeo: reads, writes — each polygon's corners; the last corner of a polygon is written as ~index (negative), so a polygon of any size is read whole, not triangulated. A corner index outside the vertex list drops the face ("bad face"). The writer writes triangles only. Public files: 6.1 to 7.7, the same faces as their pairs and as Blender's polygon counts
- [ ] 🟡 **LayerElementMaterial: Materials (index array)** — binary, ASCII — Rodeo: reads, writes — the material index for each polygon; with MappingInformationType `AllSame` every polygon takes index 0. The writer writes `ByPolygon` and `IndexToDirect`. Read per polygon (`ByPolygon`), per corner (`ByPolygonVertex`, checked by a hand-built file and by a mutation that breaks it) and per vertex (`ByVertice`: no ByVertice material in any of the 405 small ufbx ASCII files, the 18 large ones or the 1,143 binaries under 400 KB; not checked, no hand-built file yet)
- [ ] 🟡 **LayerElementMaterial: MappingInformationType and ReferenceInformationType** — binary, ASCII — Rodeo: reads — `AllSame`, `ByPolygon`, `ByPolygonVertex` and `ByVertice` are read as their entries; `Direct` is read as the entry of the polygon (position), not checked. ReferenceInformationType is not read. The public files read to Blender's face counts (7.1 to 7.7 binaries), with ByPolygon mappings among them
- [ ] 🟡 **LayerElementMaterial: Name and Version** — binary — Rodeo: writes — empty name and version 101; the reader ignores them
- [ ] 🟡 **Layer (LayerElement Type, TypedIndex)** — binary — Rodeo: writes — a Layer 0 holding the material element; the reader ignores it
- [ ] ⬜ **LayerElementNormal (Normals, NormalsW, MappingInformationType, ReferenceInformationType)** — binary, ASCII — Rodeo: — — not read; faces are drawn flat from their corners. Public files carry them (the 6.1 binary's ByPolygonVertex Direct normals). A mesh part has no normal field, so reading them needs a shared-file change (see the report)
- [ ] 🟡 **LayerElementUV (UV, UVIndex, UVSet name)** — binary, ASCII — Rodeo: reads — the (u, v) of each polygon corner, through UVIndex (IndexToDirect) or straight (Direct), for `ByPolygonVertex` and `ByVertice`; the layer is the one named by the texture's UVSet, else the first. Used only by a textured part (a material whose diffuse texture is embedded). Checked by a hand-built 7.4 and 7.5 file (corners through UVIndex) and on the textured public quads (7.2, 7.3, 7.7 and the 7.4 ASCII box, read without error). `Direct` and `ByVertice` checked per vertex on the 3ds Max blob (6.1 binary and ASCII, 1792 of 1792 vertices) and by a hand-built 7.4 and 7.5 file. `ByPolygon` and `AllSame` UV layers are not in any public file and are not checked
- [ ] ⬜ **LayerElementColor (Colors, ColorIndex) and LayerElementVertexColor** — binary, ASCII — Rodeo: — — not read; a part takes its material's colour only
- [ ] ⬜ **LayerElementSmoothing, LayerElementBinormal, LayerElementTangent, LayerElementEdgeCrease, LayerElementVisibility** — binary, ASCII — Rodeo: — — not read
- [ ] ⬜ **Edges** — binary, ASCII — Rodeo: — — not read; the polygon list is enough to draw
- [x] ✅ **Line geometry** — binary, ASCII — Rodeo: reads — each Line's Points, with its PointsIndex runs (a negative index ends a run), becomes a tree line placed by its model's transform. Checked against ufbx's polylines on the public line and curve files to about 1e-8; a Line that no model holds is counted "line not read". Public: `ufbx_max_curve_line_7500_ascii`, `ufbx_max_nurbs_to_line_7500_ascii`
- [ ] 🟡 **NURBS surface (NurbsSurface: NurbsSurfaceOrder, Dimensions, Form, KnotVectorU and V, Points, Step)** — binary, ASCII — Rodeo: reads — tessellated by `web/src/import/fbxNurbs.ts` into triangles (one per quad, samples per knot span from Step, capped at 32), read as a mesh with the surface's one material; the triangles lose their per-polygon materials and UVs. Form Open and Periodic in either direction (a periodic direction wraps its control points; its knot vector has n + 2p − 1 knots). Points are x, y, z plain with w apart, so each point counts g × w and the sum is divided by the summed weight (ufbx's evaluation; with it the sphere lies on its radius). A Closed form, a knot vector that does not fit, a zero weight or a surface over 2 million triangles is refused and counted "surface not read". Trim curves are not read. Checked: a bilinear unit square (8 triangles, area 1), a rational arc in a surface (on its radius), a refused knot vector, a Closed form, a surface in an ASCII file; public: the Maya NURBS sphere (Periodic, rational, 2480 triangles, every corner on radius 1 within 0.0005) and low sphere (48 triangles, within 0.05), the Maya plane (192 triangles, Open and Open), and casegen's NURBS with infinite values (refused). Surfaces only come in with a Model that hangs from the file's root or a parent; 6.1's NurbsSurface Model holds no control points in its file
- [x] ✅ **NURBS curve (NurbsCurve: Order, Dimension, Form, KnotVector, Points, Rational)** — binary, ASCII — Rodeo: reads — tessellated by `tessellateNurbsCurve` (Open, Periodic and Closed; each point's w is its weight, so the sum is divided by the summed weight) and placed as a tree line by the model's transform. FBX 6 curves are linked with `Connect` records. Checked against ufbx's evaluation on the public curve files to about 1e-8. Not checked: trim curves, curves inside a surface, and Dimension beyond the public files. Public: the three.js 7.2 ASCII NURBS file (5 curves), ufbx's Maya curve files (7.5 and 7.7, multiplicity and form), the Max rational curve, and casegen's curve
- [ ] ⬜ **Shape (BlendShape, BlendShapeChannel, FullWeights)** — binary, ASCII — Rodeo: — — not read; only the base vertices come in
- [ ] ⬜ **Deformers: Skin, Cluster (Indexes, Weights, Transform, TransformLink), SubDeformer, Pose (BindPose, PoseNode)** — binary, ASCII — Rodeo: — — not read; a skinned mesh comes in as its stored vertices, at rest. Public files carry 11 Deformer and 3 Pose records between them; they are not read

### Objects: materials

Code: `web/src/import/fbx.ts` (`colourOf`, `opacityOf`, `props70`); `web/src/export/fbx.ts` (`materialRec`, `materialOf`)

- [ ] 🟡 **Material DiffuseColor (or Diffuse, older)** — binary, ASCII — Rodeo: reads, writes — three channels in 0 to 1, clamped; the part's colour. FBX 6 keeps it in Properties60 as `Diffuse` (read in the 6.1 text check). The writer writes a Phong material per distinct colour and opacity, with DiffuseColor and ShadingModel `phong`
- [ ] 🟡 **Material Opacity and TransparencyFactor** — binary, ASCII — Rodeo: reads, writes — the reader takes Opacity, or one minus TransparencyFactor when Opacity is not given, into the part's opacity below 1 (checked on hand-built 7.4 and 7.5 files, both forms; the public assimp Phong cube and three.js exampleWindow read transparent). The writer writes Opacity, and TransparencyFactor as 1 minus it. Not checked: a file that gives both with different values
- [ ] ⬜ **Material other properties (Specular, Emissive, Ambient, Shininess, reflection, bump, normal and the rest)** — binary, ASCII — Rodeo: — — not read
- [ ] ⬜ **Material ShadingModel other than phong (lambert, Hair, Unknown)** — binary, ASCII — Rodeo: — — not read beyond the colour. FBX 6 uses `lambert` on its materials (the Blender 2.79 ball), read as its colour

### Objects: textures, video and animation

Code: `web/src/import/fbx.ts` (`meshesOf`, `textureOf`, `pictureBytes`, `pictureType`, `videoOf`, `diffuseOf`); `web/src/export/fbx.ts` (none)

- [ ] 🟡 **Texture (the material's DiffuseColor link, UVSet)** — binary, ASCII — Rodeo: reads — a material's DiffuseColor texture (an OP link) gives its part a texture when the texture's Video holds the picture; its UVSet names the UV layer. FileName, RelativeFilename, Translation, Rotation, Scaling, Wrap, Media, Cropping, ModelUVScaling and ModelUVTranslation are not read. Public files: 18 Texture records between them; 6 files read one textured material each with its picture embedded (the 7.2 quad in both forms, the 7.3 and 7.7 binary quads, the 7.7 ASCII quad, and the 7.4 ASCII box), and the rest name a picture that is not in the folder
- [ ] 🟡 **Video (Content: embedded picture, PNG or JPEG)** — binary, ASCII — Rodeo: reads — the embedded picture (raw bytes in binary, base64 in ASCII), sniffed as PNG or JPEG and handed on as a texture 1 m across. An empty Content (the file's own note of a picture it does not hold) gives none; other types are skipped and counted ("texture image not in PNG or JPEG"). Type, Filename, RelativeFilename, UseMipMap, and the Path and RelPath properties (XRefUrl) are not read. Checked by the hand-built 7.4 and 7.5 files and by the 7.2 and 7.4 ASCII and 7.2 to 7.7 binary public quads. No public file embeds a picture other than PNG
- [ ] ⬜ **AnimationStack, AnimationLayer, AnimationCurveNode, AnimationCurve (keys, times, values)** — binary, ASCII — Rodeo: — — not read; a file's animation comes in at its rest pose. Public files carry 29 AnimationCurve records between them
- [ ] ⬜ **Takes (Take name, FileName, LocalTime, ReferenceTime)** — binary — Rodeo: writes (empty `Current`) — not read

### Connections

Code: `web/src/import/fbx.ts` (`meshesOf`, the `Connections` loop); `web/src/export/fbx.ts` (`connect`)

- [x] ✅ **C "OO" (object to object)** — binary, ASCII — Rodeo: reads, writes — child id then parent id as L values (in FBX 6 they are the names, `Model::Cube`). The reader takes OO links for parents (Model under Model), Geometry or a Model's mesh under Model, Material under Model, and Video under Texture; the writer links each model to its parent (0 is the scene), each geometry to its model, and each material to every model using it
- [ ] 🟡 **C "OP" (object to property)** — binary, ASCII — Rodeo: reads — only a Texture to a Material's DiffuseColor (the first such link). Other properties (NormalMap, Bump, Specular, …) are not read; a texture to an OP property other than DiffuseColor is ignored
- [ ] ⬜ **C "PO" and "PP" (property to object, property to property)** — binary, ASCII — Rodeo: — — not read

### Instances

Code: `web/src/import/fbx.ts` (`sigOf`, `symbolFor`, `instanceOf`, the tree path of `meshesOf`); `web/src/export/fbx.ts` (`place`, `geometriesOf`, `grouper`)

- [ ] 🟡 **Shared Geometry (one Geometry under several Models)** — binary, ASCII — Rodeo: reads, writes — the reader finds models whose geometry, materials, geometric offset and children repeat, and makes one symbol placed by each instance; a repeat inside a repeat is kept as a symbol of its own only when it repeats more often than its holder. The writer makes one Geometry per symbol object, shared by every instance that places it; a mirrored placement is a negative scale and a sheared one is baked. Checked in the round trip (`symbols.fixture.ts`) and by Blender's linked duplicates (`BLENDER` set)
- [ ] 🟡 **Groups as Null models** — binary — Rodeo: writes — objects in a group go under a Null named after it; the reader reads groups as models with their own geometry under them (no group name is kept for a part)

### Units and frame (drawing)

Code: `web/src/import/fbx.ts` (`meshesOf`, the `frame` and `rows`); `web/src/export/fbx.ts` (`meshOf`, `trsOf`)

- [ ] 🟡 **Frame: y up or z up, handedness** — binary, ASCII — Rodeo: reads, writes — the reader's frame has y up unless UpAxis is 2, and its rows turn the file's numbers to right-handed x, y, z; a model-tree file is returned z up. The writer's output is y up in centimetres: (x, y, z) mm become (x, z, −y) / 10
- [ ] 🟡 **Mirrored placements (negative scale) and left-handed frames** — binary, ASCII — Rodeo: reads — a mirrored placement or a left-handed frame turns the face corners round; both together cancel. A hand-written file checks this (the front axis turned)

## Open questions

- **Light brightness is not scaled.** `Intensity` / 100 is the factor, as ufbx takes it, with no 0-to-10 rule (unlike glTF's, DXF's and Rhino's). Blender's exporter writes a 300 W light as Intensity 30000, which reads as a factor of 300. Whether Rodeo should map candela-like values to its brightness scale was not decided.
- **Light aim is ufbx's rule.** A light shines along its model's local −Y, which ufbx sets for every FBX light (its `local_direction`, usually −Y, and the file does not store it). Blender's own FBX export of a spot and a sun reads back at the same aim, so the rule agrees with the program that writes most of these files; no file was found that stores another aim.

Things the code, checks or commits say are unexplained or unproven.

- **Units of a 6.1 file.** A 6.1 file has no GlobalSettings in the binaries read, so the reader takes centimetres per unit (10 mm). The Blender 2.79 6.1 ASCII ball is 2 units across; its 7.4 binary pair, from the same Blender, is 200 units across with UnitScaleFactor 1 and the same 80 faces. Which of them is the real size, and what a 6.1 file's units are, is not proven: no Blender, Maya or 3ds Max 6.1 file has been opened by a program that reads units.
- **Mapping modes.** `ByPolygonVertex` (one index per corner) for materials is read and checked. `ByVertice` UVs with `Direct` references are checked on the 3ds Max blob (6.1, binary and ASCII, per vertex). `ByVertice` materials have no public file in the scan (see the Materials line), so they are read as the first corner's vertex, which is a choice, not something a file shows.
- **NURBS form and weights.** Points are x, y, z plain with w apart; the sphere files prove the surface layout, the Periodic knot count (n + 2p − 1) and the wrap. Curves take Open, Periodic (n + 2p − 1 knots) and Closed (n + p + 1 knots, the first control point repeated, as ufbx's topology has it). Closed surfaces have no public file and are refused. Trim curves and the `Order` of a curve in a surface beyond Open and Periodic are not read.
- **Normals.** LayerElementNormal is not read: a mesh part has no normal field, and the drawing is flat. Public files carry them (the 6.1 binary, the 7.x ones with ByPolygonVertex). Reading them is a shared-file change (see Next).
- **Texture files outside the FBX.** A texture whose picture is not embedded is skipped and counted. Most public files reference a picture by name only. Their pictures are not in the folders, so a textured drawing from them would need the user's files.
- **Z and B property codes.** `Z` (int8) and `B` (bool) are read, but this page's spec does not list them and no public file carries them. They may be stray; the reader handles them as the code says.
- **Unit scale.** `UnitScaleFactor` is read as centimetres per unit. That is FBX's usual default (1 = centimetres). Public 7.x files carry 1 and the pair checks agree with Blender's counts, but no Maya, 3ds Max or Unity file of a non-unit size is in the repo.
- **InheritType.** Read for 0, 1 and 2 as ufbx does (`frameOf` in `fbx.ts`), checked against ufbx on probe copies of two Maya files and a hand chain. Not checked on a 6.1 file.
- **Bind pose of skins.** Stored vertices are read as they are. On the skin files whose mesh node sits at identity, each cluster's Transform is the inverse of its TransformLink (within 1e-14), so the stored vertices are the bind shape and the reader needs no re-posing there. The transformed and instanced skins (`max_transformed_skin_7500`, `maya_dq_weights_7500`, `maya_game_sausage_7500`, and the 7700 transformed and instanced Maya skins) do not satisfy that test, which their mesh node's own transform may explain; the mesh node is not checked.
- **Hidden in the file and parent models.** A hidden model's parts come in hidden, but a child of a hidden model is not hidden (only its own flag counts). Whether the programs that write FBX do the same is not checked.
- **Opacity precedence.** When a material gives both Opacity and TransparencyFactor with different values, the reader takes Opacity. No public file in the repo gives both.
- **Blender refuses 6.1 and ASCII.** Blender 4.4 imports binary FBX from 7.1 on and says so for ASCII and 6.1, so the 6.1 and the ASCII files are checked against each other (their pairs), not against Blender.
- **Pictures other than PNG and JPEG.** Textures in other formats are skipped; no public file embeds one.

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

0. A light's DecayType and DecayStart (the decay of a point or spot light) if Rodeo ever takes a falloff; moves the Light line's "not read" list. Needs a field on `MeshLight`: a shared-type change, diff in the report.
1. Read LayerElementNormal (Normals with their mapping modes) into the mesh so shading comes in. Needs a normal field on MeshPart in the shared mesh model, which is outside this team's files (a diff is in the report); moves the ⬜ LayerElementNormal line.
2. Skin bind pose: stored vertices are already the bind shape where the mesh node is at identity (see Open questions), so nothing changes there. Still open: check the mesh node's world transform on the transformed and instanced skins before deciding whether they need re-posing. Moves the Deformers line only if a file shows stored vertices off bind.
3. A ByVertice material: none of the 47 public files in `version-samples/fbx/` nor the batch5 scan (ASCII and binary) has a material layer with ByVertice. Find one in a remote public set (assimp's FBX test models, or ufbx's files over 400 KB) and check it; moves the Materials line to ✅.
4. Read Texture transforms and wrap (Translation, Rotation, Scaling, Wrap) so a textured part's picture sits where the file puts it; moves the Texture line.
5. Read the Material's other properties that a part can take on import (Specular and Emissive as colours, the rest left out); moves the ⬜ Material property line.
6. Settle the units of a 6.1 file (a Blender 2.79 or 3ds Max 2008 file opened by a program that reads units, or the ufbx source on the unit rule for files with no GlobalSettings); moves the UnitScaleFactor line and the Open question.
7. Trimmed NURBS surfaces (their trim curves cut the surface's triangles) and the Closed surface form, once a public file shows them.
