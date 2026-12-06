# Blender (.blend)

Blender's own scene and data file. It is a custom binary: a 12-byte header (17 bytes from Blender 5.0), then a list of blocks, each a block header and its data, ending at an `ENDB` block. One `DNA1` block holds the struct table (SDNA), which describes every C struct the file uses by name, size and field, so a reader finds a field by name, not by a fixed offset. Blender writes the file uncompressed, or gzip-compressed (older versions) or zstd-compressed (3.0 on). The format is published by Blender's source code (GPL-2.0-or-later), not by a spec.

| | |
|---|---|
| Kind | program |
| Extensions | `.blend`, and its numbered backups (`.blend1`, `.blend2`) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#blender-blend) has the import/export tick for every version |
| Byte notes | none in the repo yet; the header and block layouts are in blender/blender's source (see References) |
| Rodeo code | read: `web/src/import/blend.ts`; write: none |
| Checks | `web/src/import/blend.check.ts`: hand-built files always; with `BLENDER` set, Blender 4.4 builds fixtures (uncompressed, gzip, zstd; a 1,020,100-face mesh in 71 zstd frames; a keyed cube; a textured cube with a packed PNG, a see-through material and an unpacked picture; Bezier, poly and NURBS curves) and the files a Blender install ships are read against what that Blender finds in them. With `BLEND_SAMPLES` set, every public file is read and compared with Blender 4.4: objects, faces, bounds, parts, pictures, see-through shares, curve points, and each mesh's UV sums (the 5.x files are printed, not compared) |
| References | blender/blender (GPL-2.0-or-later; facts only unless ported): `source/blender/blenloader_core/intern/blo_core_blend_header.cc` (header forms), `writefile.cc` (writer, zstd wrap), `source/blender/blenlib/intern/filereader_zstd.cc` (seek table), `filereader_gzip.cc`, test files in the blend_parsing folder of its io_tests (BHead4, BHead4_big_endian, SmallBHead8, LargeBHead8). kaitai-io/kaitai_struct_formats `media/blender_blend.ksy` (CC0-1.0; no compression, no 5.0). lukebitts/blend (MIT; reads 2.72 to 2.80, uncompressed only). Blender archive wiki "Structure DNA" (legacy write-up) |
| Test files | public, in `version-samples/blend/<version>/` (rows in SOURCES.tsv): Blender 2.48 to 2.83 demo and test files (2.56 big-endian `auto_composite`, 2.82 gzip `greasepencil-bike`), Poly Haven CC0 models for 2.93 to 5.02, and two 5.x files from Blender's test set (`00_extras`, `custom_lighting_nodes-demo`). `BLEND_SAMPLES` walks them; `BLENDER` compares the 4.x and older ones with Blender 4.4. The check's own fixtures are made by Blender at run time and not committed |
| Last swept | 2026-12-06 against `acc27e6f` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Blender 2.4x | `BLENDER_v24x`; `_` for 4-byte pointers, `-` for 8-byte | the oldest files: scenes kept their objects in per-scene base lists, not collections (VERSIONS note); meshes keep MFace records, not polygons | 🟡 VERSIONS ✅ for 2.48 (4-byte pointers, `BLENDER_v248`): read through the base list and MFace records; faces and extents match Blender 4.4. Other 2.4x files not tried |
| Blender 2.5 to 2.7x | `BLENDER-v25x` to `v27x` | as 2.4x: base lists, no collections; a 2.62 file has no polygon count, only MFace records | 🟡 VERSIONS ✅: public 2.52, 2.56 (big-endian), 2.62, 2.69, 2.71, 2.76, 2.77 and 2.79 files read with the faces and extents Blender 4.4 finds. Groups are not compared before 2.80 (no collections there). 2.53 to 2.55, 2.57 to 2.61 and 2.63 to 2.68 not tried |
| Blender 2.8 to 2.9x | `BLENDER-v28x`, `v29x` | 12-byte header with 8-byte pointers; meshes are MVert, MPoly and MLoop arrays (legacy path); each object keeps its world matrix (`obmat`); gzip when compressed | 🟡 VERSIONS ✅: files saved by 2.80 (Blender's own app templates, in the check), 2.82 (3 files, one gzip), 2.83, 2.91 (2 files, gzip-compressed) and 2.93 (6 Poly Haven files) read with the objects, faces and extents Blender 4.4 finds in them. Child objects come in as parts of their top parent (2.91's 465 objects are 45 parts with the same faces). 2.82 stored matrices differ from Blender's world matrix by up to 1e-3 units (tolerance 2e-3) |
| Blender 3.0 to 3.4 | `BLENDER-v300` to `v304` | zstd when compressed (3.0); meshes still MVert, MPoly and MLoop | 🟡 VERSIONS ✅: public 3.0 (Poly Haven), 3.2 (2 files, one a 4.4-saved zstd check fixture) and 3.3 files read with the objects and faces Blender 4.4 finds in them. 3.1 and 3.4: no public file found yet |
| Blender 3.5 and 3.6 | `BLENDER-v305`, `v306` | the vertex positions become a float3 "position" layer (dated 3.5 in the code); face corner starts become `poly_offset_indices` in place of MPoly.loopstart (dated 3.6); corner vertices come from the `.corner_vert` layer | 🟡 VERSIONS ✅: public 3.5 (2 files) and 3.6 (1 file) read with the faces and extents Blender 4.4 finds in them |
| Blender 4.0 to 4.2 | `BLENDER-v400` to `v402` | the code tries both sets of names for the counts and offsets (`totvert`/`verts_num`, `totpoly`/`faces_num`, `totloop`/`corners_num`, `poly_offset_indices`/`face_offset_indices`); the code does not say which release renamed them. A 4.0 or 4.1 file gets an `Auto Smooth` geometry nodes modifier added on load (not stored) | 🟡 VERSIONS ✅: public 4.0 (2 files), 4.1 (2 files) and 4.2 (1 file) read with Blender 4.4's objects, faces and extents; the 4.0 and 4.1 truth ignores the `Auto Smooth` modifier Blender adds on load |
| Blender 4.3 | `BLENDER-v403` | as 4.0 | 🟡 VERSIONS ✅: two public 4.3 files and the 4.3 brush assets Blender 4.4 ships read with Blender's object and face counts (the brushes in the check) |
| Blender 4.4 | `BLENDER-v404` | as 4.0 | 🟡 VERSIONS ✅: the check's fixtures, saved by Blender 4.4, and its brush assets |
| Blender 4.5 | `BLENDER-v405` (3 digits) | not known | 🟡 VERSIONS ✅: one public 4.5 file (Poly Haven `industrial_coffee_table_1k`) reads with the faces and extents Blender 4.4 finds in it. Blender 4.4 can open 4.5 files, so the check compares them |
| Blender 5.x | `BLENDER17-01v0500` (17 bytes: header length `17`, format `01`, `v`, 4-digit version; public files say `v0500`, `v0501`, `v0502` and `v0503`) | the 17-byte header; blocks use 64-bit lengths, a 32-byte block header (LargeBHead8) instead of 16 plus a pointer; mesh positions and corners are in `attribute_storage` arrays, and old addresses can repeat | 🟡 read, not compared: public 5.00 (1 file), 5.01 (2), 5.02 (2) and 5.03 (1) files read through to their parts (Poly Haven and Blender test files; e.g. hamburger_buns_1k 3 parts, 5616 faces). Blender 4.4 can't open them, and no Blender 5 is installed, so the counts are not checked against Blender (Open questions) |

## Ledger

Every part of the file, from the outside in. Within each area, the struct or block named is the one the reader looks up by name.

### Container and header

Code: `web/src/import/blend.ts` (`unpack`, `gunzip`, `readHeader`, `pointerSize`, `endian`, `readBlocks`)

- [x] ✅ **Magic** — all — Rodeo: reads — `BLENDER` in bytes 0 to 6; anything else is refused as not a Blender file
- [ ] 🟡 **Pointer size** — all — Rodeo: reads — byte 7 (legacy) or byte 9 (5.x): `-` is 8-byte pointers, `_` is 4-byte; any other byte refused. 4-byte files are not checked
- [ ] 🟡 **Endianness** — all — Rodeo: reads — byte 8 (legacy) or 12 (5.x): `v` little endian, `V` big endian; the code reads both, only little-endian files were checked
- [ ] 🟡 **Version digits** — 2.4x to 4.x: bytes 9 to 11 (`404` for 4.4); 5.x: bytes 13 to 16 (`0500`) — Rodeo: — — not read by any code; the struct table decides the layout instead, so an unknown version is read as its DNA says
- [ ] 🟡 **5.x header** — 5.0 on — Rodeo: reads — `BLENDER17-01v0500`: header length `17` (bytes 7 to 8), pointer byte at 9, format version `01` at 10 to 11 (other values refused), endianness at 12; the blocks then start at 17. Public 5.00 to 5.03 files read through it to their blocks and parts
- [ ] 🟡 **Compression: gzip** — 2.x to 4.x when compressed — Rodeo: reads — the file starts `1f 8b`; the gzip header is skipped (FEXTRA, FNAME, FCOMMENT, FHCRC) and the deflate data is inflated by `export/flate.ts`. Hand-built gzip file checked; Blender's gzip fixture with `BLENDER` set (run 2026-12-06: all checks passed); public files saved by 2.82 to 2.91 (which gzip when compressing) read
- [ ] 🟡 **Compression: zstd** — 3.0 on when compressed — Rodeo: reads — the file starts `28 b5 2f fd`; the whole file is decompressed by `fzstd`; a damaged stream is refused. Blender 4.4's zstd file of a 1,020,100-face mesh (the check's `big_z` fixture) is 71 zstd frames and one skippable seek-table frame at its end (counted with a frame walker, 2026-12-06); the reader decodes all of them and the mesh matches Blender's counts. Other frame counts are not recorded
- [ ] 🟡 **Uncompressed** — all — Rodeo: reads — the file as it is; checked with Blender-saved files only when `BLENDER` is set
- [ ] 🟠 **Header padding and file end** — all — Rodeo: reads — the reader stops at the `ENDB` block; bytes after it are not read, and a file that ends before `ENDB` is refused as "it ends early"

### Blocks (BHead)

Code: `web/src/import/blend.ts` (`readBlocks`, `blockAt`, `raw`)

- [ ] 🟡 **Block header, legacy (16 bytes plus a pointer)** — 2.4x to 4.x (public files from 2.48 on parse through it; 2.48's with 4-byte pointers) — Rodeo: reads — code (4 bytes, `BHead` code such as `OB`, `SC`, `ME`, `DATA`, `GLOB`, `DNA1`), length (i32 at +4), old address (pointer at +8), SDNA index (i32 at +8 plus pointer; not read), count (i32 at +12 plus pointer; kept, not used); data at +16 plus pointer
- [ ] 🟡 **Block header, 5.x (LargeBHead8)** — 5.0 on — Rodeo: reads — code (4 bytes), old address (u64 at +8, kept as BigInt), length (i64 at +16), count (i64 at +24; kept, not used), data at +32. Public 5.00 to 5.03 files walk to their ENDB through it, and their meshes read (Versions)
- [x] ✅ **End block `ENDB`** — all — Rodeo: reads — the code only; its header bytes are not read. Ends the block list
- [ ] 🟡 **Block data by old address** — all — Rodeo: reads — every block with a non-zero address is kept; a pointer resolves to the block whose address range holds it (binary search), so a `DATA` array is found from the pointer that names it, not by its code. Blocks with zero length are skipped. Where several blocks share one old address (13 in hamburger_buns_1k, 5.00), an array lookup takes the block whose size matches the wanted count, and a plain lookup the longest one (`structAt`, `exact`)
- [ ] 🟠 **Block codes other than those named here** (`ID`/`LI` library, `WM`, `SN` screens, `BR` brushes, `TX` text, `WS` workspaces and the rest) — all — Rodeo: keeps (by length, never read) — located and skipped by their length

### DNA1 struct table (SDNA)

Code: `web/src/import/blend.ts` (`readSdna`, `struct`, `field`, `num`, `ptr`, `str`, `sub`)

- [ ] 🟡 **SDNA header and names (`SDNA`, `NAME`)** — all — Rodeo: reads — name strings, NUL-terminated, each name may hold `*` (pointer), `()` (function pointer) or `[n][m]` (array sizes); aligned to 4 bytes after each list
- [ ] 🟡 **Types (`TYPE`) and their lengths (`TLEN`)** — all — Rodeo: reads — type names and one u16 length per type; the length is the struct's size in bytes
- [ ] 🟡 **Structs (`STRC`)** — all — Rodeo: reads — per struct: type index and field count (u16 each), then per field a type index and a name index (u16 each). Field offsets are the running sum of the field sizes (pointer size for `*` names, length times the array count for `[n]`); no padding is added between fields
- [ ] 🟡 **Struct lookup by name** — all — Rodeo: reads — a struct the reader needs and the file lacks is refused ("its layout has no X struct"); a field it needs and the file lacks is refused the same way, with the alternative names tried first
- [ ] ⬜ **Other field types** (any scalar type outside the list the reader decodes) — all — Rodeo: — — the reader decodes `float`, `double`, `char`, `uchar`, `short`, `ushort`, `int`, `uint`, `int64_t` and `uint64_t`, and walks struct-valued fields in place; a field of any other type that the reader is asked for is refused

### Scene and collections

Code: `web/src/import/blend.ts` (`sceneRef`, `objects`, `mmPerUnit`, `read`)

- [ ] 🟡 **FileGlobal.curscene (`GLOB` block)** — all — Rodeo: reads — the scene that was current when the file was saved; if it does not resolve, the first `SC` block's scene
- [ ] 🟡 **Scene.unit.scale_length** — all — Rodeo: reads — millimetres per Blender unit is 1000 times the scale (1 when the scale is zero or negative); sets the drawing's millimetres. Other unit fields (system, length unit, mass, time) are not read
- [ ] 🟡 **Scene.master_collection and Collection tree** — 2.8 on — Rodeo: reads — `gobject` (CollectionObject.ob) lists the objects; `children` (CollectionChild.collection) walks the child collections, up to depth 64, each visited once. An object in two or more collections is grouped by the collection that holds it; objects in the scene collection get no group
- [ ] 🟡 **Object list without a scene** — all — Rodeo: reads — with no scene to walk, every mesh object whose user count is above zero is read, as one group-less list (a fallback, not checked on a file)
- [ ] ⬜ **Collection flags and colour tags, instance offset, hide flags** — 2.8 on — Rodeo: — — not read; hidden collections come in like the rest
- [ ] ⬜ **Scene render settings, world, camera, view layers, frame range, tool settings** — all — Rodeo: — — not read

### Objects

Code: `web/src/import/blend.ts` (`object`, `objects`, `slots`)

- [x] ✅ **ID name** — all — Rodeo: reads — the `ID.name` text up to its first zero byte, minus the two-letter type code (`OB`, `ME`); used as the part name
- [ ] 🟡 **Object.type** — all — Rodeo: reads — 0 (empty) and 1 (mesh) are read; the code's own table counts 2, 3, 4, 5 and 27 as curve or surface, 26 and 30 as grease pencil, 28 as point cloud and 29 as volume. Other types are passed over without a count
- [ ] 🟡 **Object.data (mesh pointer)** — all — Rodeo: reads — a type-1 object with a `Mesh` at its data pointer is read; with no mesh there, it is skipped
- [ ] 🟡 **Object.obmat (world matrix, 16 floats, column by column)** — 2.8 to 3.x — Rodeo: reads — when the file keeps the matrix it is used as the object's world transform; the field name `object_to_world` is also accepted. Public 2.82 to 3.2 files place their objects where Blender 4.4 does (extents per object); the stored matrix in 2.82 drifts from Blender's recomputed one by up to 1e-3 units
- [ ] 🟡 **Location, delta location, size, delta scale** — all — Rodeo: reads — the local matrix is the rotation, then size times delta scale on each axis, then location plus delta location
- [ ] 🟡 **Rotation: rotmode, rot/drot (Euler), quat/dquat, rotAxis/rotAngle, drotAxis/drotAngle** — all — Rodeo: reads — rotmode 1 to 6 are the six Euler orders (XYZ, XZY, YXZ, YZX, ZXY, ZYX, each turning in its order), 0 is a quaternion (zero taken as no turn), -1 is axis and angle. Delta rotations are applied after the object's own
- [ ] 🟡 **Parent and parentinv (object parent)** — all — Rodeo: reads — the world matrix is parent's world times `parentinv` times the local matrix, up to 64 parents deep. Only parent type 0 (object) is followed; bone, vertex and other parent types are ignored, so the object is placed by its own transform
- [ ] 🟡 **Modifiers (list head) and constraints (list head)** — all — Rodeo: reads — only to count: an object with any modifier or constraint is read as its base mesh and counted as "unapplied modifier" or "unapplied constraint"; the modifiers are not run
- [ ] 🟡 **Object material slots: totcol, mat, matbits** — all — Rodeo: reads — a slot takes its material from the object when its `matbits` byte is set, else from the mesh; each face takes its slot from its material index, clamped to the slot count
- [ ] 🟡 **Linked objects (ID.lib)** — all — Rodeo: reads — an object whose `lib` pointer is set, or that is only a pointer in a collection (no block here), is not read; counted "linked object". The library file is never opened
- [ ] 🟡 **Collection instances (empty with instance collection)** — all — Rodeo: reads — an empty whose `transflag` has the duplicate-collection bit and which has an instance collection: counted "collection instance", not drawn
- [ ] 🟡 **Curve objects (type 2): Bezier and poly splines** — all — Rodeo: reads — each spline evaluated to the points Blender draws (a Bezier segment at its `resolu`, a straight segment with two vector handles at its ends as one point; a cyclic spline closes), in the object's world space, as `tree.top.lines`. Counted once per object: a NURBS spline, or a solid (a bevel depth, an extrusion or a bevel object: a curve drawn as a tube, not its centre line). Checked on the 2.82 and 2.56 public files and the check's fixture (open, cyclic and poly splines, a solid, a NURBS curve) against Blender's evaluated points: count and bounds
- [ ] 🟠 **Surface, text and metaball objects (types 3, 4, 5, 27)** — all — Rodeo: reads (type only) — counted "curve or surface"; their control points, bevel and text are not read
- [ ] ⬜ **NURBS splines in a curve object** — 2.x on — Rodeo: — — counted "curve or surface"; the knots and weights are not evaluated (Next)
- [ ] 🟠 **Grease pencil objects (types 26, 30)** — 2.8 on — Rodeo: reads (type only) — counted "grease pencil"; strokes not read
- [ ] 🟠 **Point cloud (28) and volume (29) objects** — 3.x and 4.x — Rodeo: reads (type only) — counted "point cloud" and "volume"; contents not read
- [ ] ⬜ **Lights, cameras, speakers, light probes, lattices, armatures, force fields and other object types** — all — Rodeo: — — ignored without a count, as the header comment says for lights, cameras, empties and armatures
- [ ] ⬜ **Object visibility (hide flags, hide_viewport, hide_render)** — all — Rodeo: — — not read; hidden objects come in
- [ ] ⬜ **Animation data (AnimData, actions, F-curves), drivers** — all — Rodeo: — — not read; the object's values at save time are used
- [ ] ⬜ **ID properties (IDProperty tree, custom properties)** — all — Rodeo: — — not read

### Mesh data

Code: `web/src/import/blend.ts` (`meshData`, `layer`, `ints`, `object`)

- [ ] 🟡 **Mesh vertex count (totvert, verts_num)** — all — Rodeo: reads — the number of vertices the positions and corners index
- [ ] 🟡 **Positions: "position" layer (float32 x, y, z per vertex)** — 3.5 on (per the code) — Rodeo: reads — found in the vertex layers by name, or in 5.x's `attribute_storage` (a `storage_type` 0 array of the mesh's vertex count). The float3 layer is read as float32 in the file's byte order; a short layer is refused as damaged
- [ ] 🟡 **Positions: MVert.co (legacy)** — 2.8 to 3.4 (per the code's dating) — Rodeo: reads — each MVert's `co` (three floats) when there is no position layer; read on public files from 2.80 to 3.2
- [ ] 🟡 **Face count (totpoly, faces_num)** — all — Rodeo: reads — number of faces
- [ ] 🟡 **Face corner starts: `poly_offset_indices` or `face_offset_indices` (faces + 1 int32)** — 3.6 on (per the code) — Rodeo: reads — the first corner of each face and one past the last; a face with fewer than 3 corners is skipped
- [ ] 🟡 **Face corner starts: MPoly.loopstart (legacy)** — 2.8 to 3.5 (per the code) — Rodeo: reads — each MPoly's `loopstart`, with the total corner count as the last entry
- [ ] 🟡 **Corner vertex: `.corner_vert` layer (int32 per corner)** — 3.6 on (per the code) — Rodeo: reads — the vertex each corner is at; a corner whose vertex is outside the mesh drops its face
- [ ] 🟡 **Corner vertex: MLoop.v (legacy)** — 2.8 to 3.5 (per the code) — Rodeo: reads — each MLoop's `v`
- [ ] 🟡 **Face material index: `material_index` layer (int32 per face); MPoly.mat_nr (legacy)** — all — Rodeo: reads — a face's slot; no layer means every face is slot 0
- [ ] 🟡 **Triangles, n-gons and polygon corners** — all — Rodeo: reads — every face comes in whole, as its corner list, grouped into one part per material slot (named after the object)
- [ ] ⬜ **Edges (`.edge_verts` and the legacy MEdge)** — all — Rodeo: — — not read; faces are drawn from their corners
- [ ] 🟡 **UV maps (`UVMap`, the first map by name)** — all — Rodeo: reads — per corner (u, v): a float2 layer (8 bytes a corner, 3.5 on), or an MLoopUV (12 bytes: its uv, then a flag; before 3.5). The layer is taken by its size (8 or 12 bytes a corner); another size is counted "UV map of an unknown size". Used for a textured part's `uvs`. Checked: the sums of every mesh's UVMap match Blender's on all public files (2.79 to 4.5, both layouts), and the first values of 2.93, 3.05 and 4.05 match Blender's loop by loop. Not read: a 2.5x layer named `UVTex`, and Blender 5.0's attribute-storage UV layer (its layout is not checked: no Blender 5 here)
- [ ] ⬜ **Colour attributes (byte4 per corner or vertex) and the legacy MCol layers** — all — Rodeo: — — not read; a part's colour comes from its material only
- [ ] ⬜ **Custom split normals and sharp flags (`sharp_face`, `sharp_edge`, `custom normal` layers)** — all — Rodeo: — — not read; faces are drawn flat from their corners
- [ ] ⬜ **Other attributes (selection and hide flags, seams, crease, bevel weights, generic attributes)** — all — Rodeo: — — not read
- [ ] 🟡 **Shape keys (Key, KeyBlock) at their current values** — 2.8 on (checked 2.93 to 4.5) — Rodeo: reads — a relative key set (Key.type 1, Blender's default) comes in as the reference key's positions plus each key's value (`curval`) times its offset from the key it is relative to (`relative`). Checked on the 3.06 `rusted_wheel_rim_02` (two keys) against Blender's evaluated bounds, and on the check's fixture (a basis and two keys at 0.5 and 1.0). Counted and not applied: an absolute key set (Key.type 0; "absolute shape key set"), and a key with a vertex group ("shape key with a vertex group"), whose weights are not read
- [ ] ⬜ **Vertex groups and deform weights (MDeformVert, dvert layer), skin data** — all — Rodeo: — — not read
- [ ] ⬜ **Geometry nodes (NodesModifier, node groups) and other modifiers** — 2.92 on — Rodeo: — — not run; the object comes in as its base mesh, counted "unapplied modifier". Stored in 5.01 `portable_cassette_player_1k` (3 objects) and 5.02 `side_table_tall_01_1k`, and `00_extras` (1 object). A 4.0 and 4.1 file gets an `Auto Smooth` modifier on load that is not stored (not counted)
- [ ] ⬜ **Mesh attribute storage (`attribute_storage`, 5.x) beyond position, corner and material** — 5.0 on — Rodeo: — — the `dna_attributes` list is walked by name; `select_*`, `edge_verts`, `uv_seam`, `UVMap` and the rest are listed in files (`hamburger_buns_1k`, 12 attributes) and not read. `storage_type` 1 (single value) is passed over

### Materials and colours

Code: `web/src/import/blend.ts` (`colour`, `materialColour`, `toSrgb`)

- [ ] 🟡 **Material node tree: Principled BSDF Base Color** — 2.8 on — Rodeo: reads — the first `ShaderNodeBsdfPrincipled` node's input with identifier "Base Color" and its RGBA default value; linear values converted to sRGB (the transfer curve, clamped to 0 to 1). When it is linked to an Image Texture node, that node's image is the part's picture (see Image blocks below); a link from any other node is not followed, and the default value is used. Checked on the public files and the check's fixtures
- [ ] 🟡 **Material viewport colour (Material.r, g, b)** — all — Rodeo: reads — the fallback when there is no Principled base colour; converted from linear to sRGB the same way
- [ ] 🟡 **Material slot to part** — all — Rodeo: reads — each slot's material gives one part's colour; a material with no colour gives a part with none
- [ ] 🟡 **Principled Alpha (not linked)** — 2.8 on — Rodeo: reads — the Alpha input's default value, taken as the part's see-through share when it is below 1 (`opacity`). The material's blend mode is not read: a 2.8 to 4.1 file set to Opaque with an alpha under 1 would come in see-through. No public file has an alpha under 1, so this is checked on the check's fixture (alpha 0.4 comes in as 0.4)
- [ ] ⬜ **Principled Roughness and Metallic, other Principled inputs and other shader nodes (normal, emission, mix and mapping nodes)** — 2.8 on — Rodeo: — — not read; a part has no field for a finish, so roughness and metallic are not counted either. Public files with a linked Roughness (`carrot_cake`, `rusted_wheel_rim_02`) are the test
- [ ] 🟡 **Image blocks and packed files (Image, PackedFile)** — all — Rodeo: reads — the image linked to the Base Color's Image Texture node (its `id` pointer), with its `packedfile` bytes (PackedFile `data`, `size`) when packed, as PNG or JPEG (found by the first bytes). The part takes it as its `texture`, sized as one metre across (the Collada convention: a Blender UV map says nothing about the model's width). An image not packed (saved beside the file, as most public samples are) is not in the file: counted "texture image not saved in the file", and the part is coloured by its Base Color default. A packed image of another type is counted "texture image not in PNG or JPEG". Checked: a packed PNG in the check's fixture (bytes match Blender's, sha1), and an unpacked one. No public file packs its textures; the Blender 4.4 rewrite in Open questions is the one case where the file's link and Blender's differ
- [ ] ⬜ **Textures (Tex) and texture slots in legacy materials** — all — Rodeo: — — not read; legacy `Tex` blocks (before 2.8's node trees) are not followed, and their images are not read

### Transforms and placement

Code: `web/src/import/blend.ts` (`world`, `local`, `mul`, `quatMat`, `axisAngleMat`, `eulerMat`)

- [ ] 🟡 **World matrix placement of each mesh** — all — Rodeo: reads — each mesh's vertices are carried by its world matrix into the drawing's millimetres, z up (Blender's own up axis, no conversion)
- [ ] ⬜ **Constraints (Track To, Child Of, Copy Transforms and the rest)** — 2.8 on — Rodeo: — — not run; counted "unapplied constraint"
- [ ] ⬜ **Delta parent types (bone, vertex, vertex-triangle parents) and parent inverse of those** — all — Rodeo: — — ignored; the object is placed by its own transform

### Not read (by Blender block kind)

Code: none (each is passed over by its block length)

- [ ] ⬜ **Camera (`CA`) and Light (`LA`) data** — all — Rodeo: — — not read; not drawn
- [ ] ⬜ **Text (`FO`/`CU`), Metaball (`MB`), Grease pencil and point cloud data blocks; NURBS and solid curve data** — all — Rodeo: — — not read; counted only by their object (Bezier and poly curve data is read, see Objects)
- [ ] ⬜ **Armature (`AR`) and pose (`Object.pose`), bones, bone collections** — 2.8 on — Rodeo: — — not read
- [ ] ⬜ **Node trees other than a material's Principled node (geometry nodes, compositor, texture trees)** — all — Rodeo: — — not read
- [ ] ⬜ **Library (`LI`) blocks and linked-data overrides** — all — Rodeo: — — not read; the linked file is never opened
- [ ] ⬜ **Workspaces, screens, window managers, brushes, palettes, text blocks, world, freestyle settings** — all — Rodeo: — — not read; they carry nothing a drawing takes

## Open questions

Things the code, checks or commits say are unexplained or unproven.

- **Blender 5.x counts.** The header and the 32-byte block header come from the source (survey). Public 5.00 to 5.03 files now read to their meshes (`hamburger_buns_1k` 3 parts, 5616 faces; `stick_grenade_1k` 2 parts; `portable_cassette_player_1k` 4 parts, with 3 unapplied modifiers). Their bounds are plausible for the models, but no Blender 5 is installed and Blender 4.4 can't open them, so the counts are unproven against Blender.
- **Duplicate old addresses in 5.x.** `hamburger_buns_1k` has 13 addresses shared by two or more blocks (e.g. three 24-byte `Attribute` arrays at one address). The reader takes the block whose size field matches the mesh's count; this is the reader's rule, not one taken from Blender's source. Its first version picked a 22524-byte block for a 1946-vertex mesh, which is the failure it fixed.
- **Modifiers added on load.** Blender 4.4 adds an `Auto Smooth` geometry nodes modifier to 4.0 and 4.1 meshes when it opens them (`brass_candleholders_1k`: 3 objects, none stored). The check excludes it from the truth for files before 4.1; the reader never sees it. Which release stored it or dropped it is not recorded here.
- **zstd frames.** Blender 4.4's zstd writer makes 1 MB frames with a seek table at the end. The 1,020,100-face fixture is 71 frames and one skippable seek-table frame (counted by a frame walker, 2026-12-06); the reader decodes the whole file, and the check's `big_z` row matches Blender's counts. Files with other frame counts are not recorded.
- **gzip and uncompressed checks.** The gzip, zstd and uncompressed fixtures are generated by Blender only when `BLENDER` is set. The 2026-12-06 run passed them all; the compressed lines stay 🟡 because only Blender 4.4 files are checked.
- **Struct offsets without padding.** Field offsets are summed from the DNA sizes with no alignment padding. This holds for the files read (4.4), but it is not argued from Blender's `makesdna` rules here.
- **Mesh names by release.** The code tries `totvert`/`verts_num`, `totpoly`/`faces_num`, `totloop`/`corners_num`, `poly_offset_indices`/`face_offset_indices` and the `position` layer, and says the dates 3.5 and 3.6 in comments. Which release made each change is not in the code; the survey does not give it either.
- **Object matrix by release.** `obmat` is used where present and the matrix is worked out otherwise. Public 2.82 to 3.2 files place their objects where Blender 4.4 does, which bears out the `obmat` path; which release dropped `obmat` from the file is not recorded. Public 2.82 stored matrices differ from Blender's by up to 1e-3 units, so the check's tolerance is 2e-3.
- **Blender 4.4 rewrites some materials on load.** `carrot_cake_1k` (3.02) has its Base Color linked from an Image Texture node in the file; Blender 4.4 adds a `Mix.003` node on load (versioning), and Base Color comes from that. The name is not in the file (checked by searching the decompressed bytes), so the reader follows the file, and the check does not compare this file's left-out count (`VERSIONED_NODES`).
- **Blend mode of a material.** A see-through share is taken from the Alpha input in every file. The material's blend mode is not read, so a legacy Opaque material with an alpha under 1 would come in see-through; no public file tests this.
- **NURBS curves.** Blender's NURBS evaluation (knots, weights, endpoint flags) is not written; a NURBS spline is counted and not drawn.
- **Shape key sets.** Absolute key sets (Key.type 0) and keys with a vertex group are not applied and are counted. Which Blender release set the type values is not recorded; they are read from the files (1 for relative, 0 for absolute).
- **Unapplied modifiers in the sample files.** Three 5.01 and one 5.02 file store geometry nodes modifiers; they come in as base meshes and are counted, not run (see Modifiers). How many of these are Smooth-by-Angle or other Blender-added ones is not recorded.
- **Big-endian files.** The reader takes `V` as big endian. A public 2.56 big-endian file (`auto_composite`, `BLENDER_V256`) reads with its faces and bounds matching Blender 4.4; its groups differ only because 2.56 has no collections, and the check now compares groups from 2.80 on.
- **2.4x and 2.5x to 2.7x.** Scenes kept their objects in base lists before 2.80 (VERSIONS note). The reader now walks the scene's base list (`Scene.base`, each `Base.object`) when there is no master collection, and reads MFace records for meshes with no polygons. The survey's 8-byte block headers for 2.5x are not what those files have; the public files read with the legacy header.
- **4-byte pointers.** The 2.48 file with 4-byte pointers reads to its objects and matches Blender 4.4 on faces and extents (`BlenderDefault_248.blend`). Other 4-byte-pointer files (2.5x and 2.6x with `_`) are not tried.

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. Compare the public 5.x files with Blender 5. Blender 4.4 cannot open them and no Blender 5 is installed. Needs a Blender 5 binary: downloading one is a file download, so it needs Cal's yes. Until then the 5.x rows stay 🟡, and the 5.x UV attribute-storage layout is unchecked.
2. Find public files for 3.1 and 3.4 (not found), and for 2.53 to 2.61 and 2.63 to 2.68 if any ship; moves the remaining empty Versions rows.
3. Read NURBS splines (knots, weights, endpoint flags) and draw them as Blender does; moves the NURBS line.
4. Read a Principled roughness and metallic for the part (a field for a finish in MeshPart), and the material's blend mode, so an Opaque legacy material is not see-through; moves the Principled and blend lines.
5. Read shape-key vertex groups (the weight of each vertex in the group) and absolute key sets; moves the two counted kinds in the shape-key line.
6. Find a public .blend that packs its textures (the Blender test set, or a Poly Haven file re-saved with its images packed), so a real packed picture is checked, not only the fixture; moves the Image blocks line to ✅.
7. Read Blender 5.0's attribute-storage UV layer against a Blender 5 file (after Next 1); the legacy and float2 layouts are checked.
8. Read Text and Metaball data through their evaluated geometry, the remaining 🟠 count of type-3, 4, 5 and 27 objects.
9. Record which Blender release renamed each mesh field (the four name pairs in the Mesh lines), from the Blender source, so the dates in the Versions table stop being the code's comments.
10. Decide whether the geometry nodes modifiers stored in the 5.x samples (`portable_cassette_player_1k`, `side_table_tall_01_1k`) should be run or left counted, and say which Blender-added modifiers (Smooth by Angle, Auto Smooth) appear in stored files.
