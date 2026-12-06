# Blender (.blend)

Blender's own scene and data file. It is a custom binary: a 12-byte header (17 bytes from Blender 5.0), then a list of blocks, each a block header and its data, ending at an `ENDB` block. One `DNA1` block holds the struct table (SDNA), which describes every C struct the file uses by name, size and field, so a reader finds a field by name, not by a fixed offset. Blender writes the file uncompressed, or gzip-compressed (older versions) or zstd-compressed (3.0 on). The format is published by Blender's source code (GPL-2.0-or-later), not by a spec.

| | |
|---|---|
| Kind | program |
| Extensions | `.blend`, and its numbered backups (`.blend1`, `.blend2`) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#blender-blend) has the import/export tick for every version |
| Byte notes | none in the repo yet; the header and block layouts are in blender/blender's source (see References) |
| Rodeo code | read: `web/src/import/blend.ts`; write: none |
| Checks | `web/src/import/blend.check.ts`: hand-built files always; with `BLENDER` set, Blender builds fixtures (uncompressed, gzip, zstd) and the files a Blender install ships (app templates saved by 2.80, brush assets saved by 4.3 and 4.4) are read against what that Blender finds in them |
| References | blender/blender (GPL-2.0-or-later; facts only unless ported): `source/blender/blenloader_core/intern/blo_core_blend_header.cc` (header forms), `writefile.cc` (writer, zstd wrap), `source/blender/blenlib/intern/filereader_zstd.cc` (seek table), `filereader_gzip.cc`, test files in the blend_parsing folder of its io_tests (BHead4, BHead4_big_endian, SmallBHead8, LargeBHead8). kaitai-io/kaitai_struct_formats `media/blender_blend.ksy` (CC0-1.0; no compression, no 5.0). lukebitts/blend (MIT; reads 2.72 to 2.80, uncompressed only). Blender archive wiki "Structure DNA" (legacy write-up) |
| Test files | public: Blender's own `blend_parsing` test files (above), the files Blender ships, and public files saved by 2.48 to 2.79, 2.80, 2.82, 2.83, 2.91, 3.2, 4.3 and 5.x (Blender's demo and test files, assimp's test models), read once by hand against Blender 4.4 in the 2026-12-06 version sweep. The check's own fixtures are made by Blender at run time and not committed |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Blender 2.4x | `BLENDER_v24x`; `_` for 4-byte pointers, `-` for 8-byte | the oldest files: scenes kept their objects in per-scene base lists, not collections (VERSIONS note) | ⬜ not read: a public 2.48 file (4-byte pointers) parses its blocks and struct table, then is refused with "its layout has no Scene.master_collection"; no base walk written |
| Blender 2.5 to 2.7x | `BLENDER-v25x` to `v27x` | as 2.4x: base lists, no collections | ⬜ not read: public files from 2.52 to 2.79 parse their blocks and struct table and are refused at the scene, as 2.4x |
| Blender 2.8 to 2.9x | `BLENDER-v28x`, `v29x` | 12-byte header with 8-byte pointers; meshes are MVert, MPoly and MLoop arrays (legacy path); each object keeps its world matrix (`obmat`); gzip when compressed | 🟡 VERSIONS ✅: files saved by 2.80 (Blender's own app templates, in the check), 2.82, 2.83 and 2.91 (gzip-compressed) read with the objects, faces and extents Blender 4.4 finds in them. Child objects come in as parts of their top parent (2.91's 465 objects are 45 parts with the same faces) |
| Blender 3.0 to 3.4 | `BLENDER-v300` to `v304` | zstd when compressed (3.0); meshes still MVert, MPoly and MLoop | 🟡 VERSIONS ✅: a public 3.2 file (zstd) reads with the objects and faces Blender 4.4 finds in it; 3.0, 3.1, 3.3 and 3.4 not tried |
| Blender 3.5 and 3.6 | `BLENDER-v305`, `v306` | the vertex positions become a float3 "position" layer (dated 3.5 in the code); face corner starts become `poly_offset_indices` in place of MPoly.loopstart (dated 3.6); corner vertices come from the `.corner_vert` layer | ❔ no file tried; the attribute paths are the ones 4.3 and 4.4 files read through |
| Blender 4.0 to 4.2 | `BLENDER-v400` to `v402` | the code tries both sets of names for the counts and offsets (`totvert`/`verts_num`, `totpoly`/`faces_num`, `totloop`/`corners_num`, `poly_offset_indices`/`face_offset_indices`); the code does not say which release renamed them | ❔ no file with a mesh tried (the 4.2 files a Blender install ships hold none) |
| Blender 4.3 | `BLENDER-v403` | as 4.0 | 🟡 VERSIONS ✅: two public 4.3 files and the 4.3 brush assets Blender 4.4 ships read with Blender's object and face counts (the brushes in the check) |
| Blender 4.4 | `BLENDER-v404` | as 4.0 | 🟡 VERSIONS ✅: the check's fixtures, saved by Blender 4.4, and its brush assets |
| Blender 4.5 | `BLENDER-v405` (3 digits) | not known | ❔ no file tried |
| Blender 5.x | `BLENDER17-01v0500` (17 bytes: header length `17`, format `01`, `v`, 4-digit version; public files say `v0502` and `v0503`) | the 17-byte header; blocks use 64-bit lengths, a 32-byte block header (LargeBHead8) instead of 16 plus a pointer | ❔ header and blocks read: two public 5.x files list their blocks (each has `OB` and one `ME` block) and come in with no objects and nothing counted as skipped. Blender 4.4 can't open them, so what they should give is unknown (Open questions) |

## Ledger

Every part of the file, from the outside in. Within each area, the struct or block named is the one the reader looks up by name.

### Container and header

Code: `web/src/import/blend.ts` (`unpack`, `gunzip`, `readHeader`, `pointerSize`, `endian`, `readBlocks`)

- [x] ✅ **Magic** — all — Rodeo: reads — `BLENDER` in bytes 0 to 6; anything else is refused as not a Blender file
- [ ] 🟡 **Pointer size** — all — Rodeo: reads — byte 7 (legacy) or byte 9 (5.x): `-` is 8-byte pointers, `_` is 4-byte; any other byte refused. 4-byte files are not checked
- [ ] 🟡 **Endianness** — all — Rodeo: reads — byte 8 (legacy) or 12 (5.x): `v` little endian, `V` big endian; the code reads both, only little-endian files were checked
- [ ] 🟡 **Version digits** — 2.4x to 4.x: bytes 9 to 11 (`404` for 4.4); 5.x: bytes 13 to 16 (`0500`) — Rodeo: — — not read by any code; the struct table decides the layout instead, so an unknown version is read as its DNA says
- [ ] 🟡 **5.x header** — 5.0 on — Rodeo: reads — `BLENDER17-01v0500`: header length `17` (bytes 7 to 8), pointer byte at 9, format version `01` at 10 to 11 (other values refused), endianness at 12; the blocks then start at 17. Two public 5.x files (`v0502`, `v0503`) read through it to their blocks
- [ ] 🟡 **Compression: gzip** — 2.x to 4.x when compressed — Rodeo: reads — the file starts `1f 8b`; the gzip header is skipped (FEXTRA, FNAME, FCOMMENT, FHCRC) and the deflate data is inflated by `export/flate.ts`. Hand-built gzip file checked; Blender's gzip fixture with `BLENDER` set; public files saved by 2.82 to 2.91 (which gzip when compressing) read
- [ ] 🟡 **Compression: zstd** — 3.0 on when compressed — Rodeo: reads — the file starts `28 b5 2f fd`; the whole file is decompressed by `fzstd`; a damaged stream is refused. Blender writes a seekable zstd stream (1 MB frames, seek table at the end, per the survey); whether `fzstd` reads every frame and skips the seek table is not shown here (see Open questions)
- [ ] 🟡 **Uncompressed** — all — Rodeo: reads — the file as it is; checked with Blender-saved files only when `BLENDER` is set
- [ ] 🟠 **Header padding and file end** — all — Rodeo: reads — the reader stops at the `ENDB` block; bytes after it are not read, and a file that ends before `ENDB` is refused as "it ends early"

### Blocks (BHead)

Code: `web/src/import/blend.ts` (`readBlocks`, `blockAt`, `raw`)

- [ ] 🟡 **Block header, legacy (16 bytes plus a pointer)** — 2.4x to 4.x (public files from 2.48 on parse through it; 2.48's with 4-byte pointers) — Rodeo: reads — code (4 bytes, `BHead` code such as `OB`, `SC`, `ME`, `DATA`, `GLOB`, `DNA1`), length (i32 at +4), old address (pointer at +8), SDNA index (i32 at +8 plus pointer; not read), count (i32 at +12 plus pointer; kept, not used); data at +16 plus pointer
- [ ] 🟡 **Block header, 5.x (LargeBHead8)** — 5.0 on — Rodeo: reads — code (4 bytes), old address (u64 at +8), length (i64 at +16), count (i64 at +24; kept, not used), data at +32. field positions from the code; two public 5.x files walk to their ENDB through it, so the lengths at +16 hold, while what the blocks hold gives no objects (Versions)
- [x] ✅ **End block `ENDB`** — all — Rodeo: reads — the code only; its header bytes are not read. Ends the block list
- [ ] 🟡 **Block data by old address** — all — Rodeo: reads — every block with a non-zero address is kept; a pointer resolves to the block whose address range holds it (binary search), so a `DATA` array is found from the pointer that names it, not by its code. Blocks with zero length are skipped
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
- [ ] 🟡 **Object.obmat (world matrix, 16 floats, column by column)** — 2.8 to 3.x — Rodeo: reads — when the file keeps the matrix it is used as the object's world transform; the field name `object_to_world` is also accepted. Public 2.82 to 3.2 files place their objects where Blender 4.4 does (extents per object)
- [ ] 🟡 **Location, delta location, size, delta scale** — all — Rodeo: reads — the local matrix is the rotation, then size times delta scale on each axis, then location plus delta location
- [ ] 🟡 **Rotation: rotmode, rot/drot (Euler), quat/dquat, rotAxis/rotAngle, drotAxis/drotAngle** — all — Rodeo: reads — rotmode 1 to 6 are the six Euler orders (XYZ, XZY, YXZ, YZX, ZXY, ZYX, each turning in its order), 0 is a quaternion (zero taken as no turn), -1 is axis and angle. Delta rotations are applied after the object's own
- [ ] 🟡 **Parent and parentinv (object parent)** — all — Rodeo: reads — the world matrix is parent's world times `parentinv` times the local matrix, up to 64 parents deep. Only parent type 0 (object) is followed; bone, vertex and other parent types are ignored, so the object is placed by its own transform
- [ ] 🟡 **Modifiers (list head) and constraints (list head)** — all — Rodeo: reads — only to count: an object with any modifier or constraint is read as its base mesh and counted as "unapplied modifier" or "unapplied constraint"; the modifiers are not run
- [ ] 🟡 **Object material slots: totcol, mat, matbits** — all — Rodeo: reads — a slot takes its material from the object when its `matbits` byte is set, else from the mesh; each face takes its slot from its material index, clamped to the slot count
- [ ] 🟡 **Linked objects (ID.lib)** — all — Rodeo: reads — an object whose `lib` pointer is set, or that is only a pointer in a collection (no block here), is not read; counted "linked object". The library file is never opened
- [ ] 🟡 **Collection instances (empty with instance collection)** — all — Rodeo: reads — an empty whose `transflag` has the duplicate-collection bit and which has an instance collection: counted "collection instance", not drawn
- [ ] 🟠 **Curve, surface, text and metaball objects (types 2, 3, 4, 5, 27)** — all — Rodeo: reads (type only) — located and counted "curve or surface"; their control points, bevel and text are not read
- [ ] 🟠 **Grease pencil objects (types 26, 30)** — 2.8 on — Rodeo: reads (type only) — counted "grease pencil"; strokes not read
- [ ] 🟠 **Point cloud (28) and volume (29) objects** — 3.x and 4.x — Rodeo: reads (type only) — counted "point cloud" and "volume"; contents not read
- [ ] ⬜ **Lights, cameras, speakers, light probes, lattices, armatures, force fields and other object types** — all — Rodeo: — — ignored without a count, as the header comment says for lights, cameras, empties and armatures
- [ ] ⬜ **Object visibility (hide flags, hide_viewport, hide_render)** — all — Rodeo: — — not read; hidden objects come in
- [ ] ⬜ **Animation data (AnimData, actions, F-curves), drivers** — all — Rodeo: — — not read; the object's values at save time are used
- [ ] ⬜ **ID properties (IDProperty tree, custom properties)** — all — Rodeo: — — not read

### Mesh data

Code: `web/src/import/blend.ts` (`meshData`, `layer`, `ints`, `object`)

- [ ] 🟡 **Mesh vertex count (totvert, verts_num)** — all — Rodeo: reads — the number of vertices the positions and corners index
- [ ] 🟡 **Positions: "position" layer (float32 x, y, z per vertex)** — 3.5 on (per the code) — Rodeo: reads — found in the vertex layers by name. The float3 layer is read as float32 in the file's byte order; a short layer is refused as damaged
- [ ] 🟡 **Positions: MVert.co (legacy)** — 2.8 to 3.4 (per the code's dating) — Rodeo: reads — each MVert's `co` (three floats) when there is no position layer; read on public files from 2.80 to 3.2
- [ ] 🟡 **Face count (totpoly, faces_num)** — all — Rodeo: reads — number of faces
- [ ] 🟡 **Face corner starts: `poly_offset_indices` or `face_offset_indices` (faces + 1 int32)** — 3.6 on (per the code) — Rodeo: reads — the first corner of each face and one past the last; a face with fewer than 3 corners is skipped
- [ ] 🟡 **Face corner starts: MPoly.loopstart (legacy)** — 2.8 to 3.5 (per the code) — Rodeo: reads — each MPoly's `loopstart`, with the total corner count as the last entry
- [ ] 🟡 **Corner vertex: `.corner_vert` layer (int32 per corner)** — 3.6 on (per the code) — Rodeo: reads — the vertex each corner is at; a corner whose vertex is outside the mesh drops its face
- [ ] 🟡 **Corner vertex: MLoop.v (legacy)** — 2.8 to 3.5 (per the code) — Rodeo: reads — each MLoop's `v`
- [ ] 🟡 **Face material index: `material_index` layer (int32 per face); MPoly.mat_nr (legacy)** — all — Rodeo: reads — a face's slot; no layer means every face is slot 0
- [ ] 🟡 **Triangles, n-gons and polygon corners** — all — Rodeo: reads — every face comes in whole, as its corner list, grouped into one part per material slot (named after the object)
- [ ] ⬜ **Edges (`.edge_verts` and the legacy MEdge)** — all — Rodeo: — — not read; faces are drawn from their corners
- [ ] ⬜ **UV maps (float2 per corner, `UVMap` and `.uv` layers)** — all — Rodeo: — — not read; no texture coordinates come in
- [ ] ⬜ **Colour attributes (byte4 per corner or vertex) and the legacy MCol layers** — all — Rodeo: — — not read; a part's colour comes from its material only
- [ ] ⬜ **Custom split normals and sharp flags (`sharp_face`, `sharp_edge`, `custom normal` layers)** — all — Rodeo: — — not read; faces are drawn flat from their corners
- [ ] ⬜ **Other attributes (selection and hide flags, seams, crease, bevel weights, generic attributes)** — all — Rodeo: — — not read
- [ ] ⬜ **Shape keys (Key, KeyBlock) and their offsets** — all — Rodeo: — — not read; only the base mesh comes in
- [ ] ⬜ **Vertex groups and deform weights (MDeformVert, dvert layer), skin data** — all — Rodeo: — — not read
- [ ] ⬜ **Geometry nodes (NodesModifier, node groups) and other modifiers** — 2.92 on — Rodeo: — — not run; the object comes in as its base mesh, counted "unapplied modifier"

### Materials and colours

Code: `web/src/import/blend.ts` (`colour`, `materialColour`, `toSrgb`)

- [ ] 🟡 **Material node tree: Principled BSDF Base Color** — 2.8 on — Rodeo: reads — the first `ShaderNodeBsdfPrincipled` node's input with identifier "Base Color" and its RGBA default value; linear values converted to sRGB (the transfer curve, clamped to 0 to 1). A texture linked to that input is not followed; its default value is used
- [ ] 🟡 **Material viewport colour (Material.r, g, b)** — all — Rodeo: reads — the fallback when there is no Principled base colour; converted from linear to sRGB the same way
- [ ] 🟡 **Material slot to part** — all — Rodeo: reads — each slot's material gives one part's colour; a material with no colour gives a part with none
- [ ] ⬜ **Other Principled inputs and other shader nodes (metallic, roughness, alpha, emission, normal, mix and mapping nodes)** — 2.8 on — Rodeo: — — not read
- [ ] ⬜ **Image blocks and packed files (Image, PackedFile)** — all — Rodeo: — — not read; texture images are not in the file's data that Rodeo keeps
- [ ] ⬜ **Textures (Tex) and texture slots in legacy materials** — all — Rodeo: — — not read

### Transforms and placement

Code: `web/src/import/blend.ts` (`world`, `local`, `mul`, `quatMat`, `axisAngleMat`, `eulerMat`)

- [ ] 🟡 **World matrix placement of each mesh** — all — Rodeo: reads — each mesh's vertices are carried by its world matrix into the drawing's millimetres, z up (Blender's own up axis, no conversion)
- [ ] ⬜ **Constraints (Track To, Child Of, Copy Transforms and the rest)** — 2.8 on — Rodeo: — — not run; counted "unapplied constraint"
- [ ] ⬜ **Delta parent types (bone, vertex, vertex-triangle parents) and parent inverse of those** — all — Rodeo: — — ignored; the object is placed by its own transform

### Not read (by Blender block kind)

Code: none (each is passed over by its block length)

- [ ] ⬜ **Camera (`CA`) and Light (`LA`) data** — all — Rodeo: — — not read; not drawn
- [ ] ⬜ **Curve (`CU`), Text (`FO`/`CU`), Metaball (`MB`), Grease pencil and point cloud data blocks** — all — Rodeo: — — not read; counted only by their object
- [ ] ⬜ **Armature (`AR`) and pose (`Object.pose`), bones, bone collections** — 2.8 on — Rodeo: — — not read
- [ ] ⬜ **Node trees other than a material's Principled node (geometry nodes, compositor, texture trees)** — all — Rodeo: — — not read
- [ ] ⬜ **Library (`LI`) blocks and linked-data overrides** — all — Rodeo: — — not read; the linked file is never opened
- [ ] ⬜ **Workspaces, screens, window managers, brushes, palettes, text blocks, world, freestyle settings** — all — Rodeo: — — not read; they carry nothing a drawing takes

## Open questions

Things the code, checks or commits say are unexplained or unproven.

- **Blender 5.x.** The header and the 32-byte block header come from the source (survey). Two public 5.x files (`v0502`, `v0503`) walk through it to ENDB and each has `OB` blocks and one `ME` block, yet the scene walk gives no objects and counts nothing skipped. Either their objects aren't in the scene's collections as 4.x keeps them, or a struct the walk follows was renamed in 5.x. Blender 4.4 can't open them; a Blender 5 would show which.
- **zstd seek table.** Blender's zstd writer makes 1 MB frames with a seek table at the end (survey: `filereader_zstd.cc`). `fzstd` is asked to decompress the whole file. Whether it reads every frame and skips the seek table is not shown in the repo; `blend.check.ts` would show it when `BLENDER` is set, and no recorded run is in the repo.
- **gzip and uncompressed checks.** The gzip, zstd and uncompressed fixtures are generated by Blender only when `BLENDER` is set. No run record is in the repo, so every compressed line stays 🟡.
- **Struct offsets without padding.** Field offsets are summed from the DNA sizes with no alignment padding. This holds for the files read (4.4), but it is not argued from Blender's `makesdna` rules here.
- **Mesh names by release.** The code tries `totvert`/`verts_num`, `totpoly`/`faces_num`, `totloop`/`corners_num`, `poly_offset_indices`/`face_offset_indices` and the `position` layer, and says the dates 3.5 and 3.6 in comments. Which release made each change is not in the code; the survey does not give it either.
- **Object matrix by release.** `obmat` is used where present and the matrix is worked out otherwise. Public 2.82 to 3.2 files place their objects where Blender 4.4 does, which bears out the `obmat` path; which release dropped `obmat` from the file is not recorded.
- **Big-endian files.** The reader takes `V` as big endian, but no big-endian file was read (BHead4_big_endian in Blender's tests is the public one).
- **2.4x and 2.5x to 2.7x.** Scenes kept their objects in base lists before 2.80 (VERSIONS note). Public files from 2.48 to 2.79 parse their blocks and struct table and are refused at the scene ("its layout has no Scene.master_collection"), so the base-list walk is all that is missing; the survey's 8-byte block headers for 2.5x are not what those files have.
- **4-byte pointers past the header.** 2.48's 4-byte-pointer file parses to the scene; no 4-byte-pointer file with a mesh has been read to the end.

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. Find why the two public 5.x files come in empty (the scene walk in 5.x), with a Blender 5 to compare; moves the 5.x Versions row and the LargeBHead8 line.
2. Read a Blender 3.5 or 3.6, a 4.0 to 4.2 and a 4.5 file with a mesh each (any Blender saves its own version), and add them to `blend.check.ts`'s shipped list or a public-file run; moves those Versions rows.
3. Run `blend.check.ts` with `BLENDER` set on 4.4 and record it, so the gzip, zstd, uncompressed and big-mesh lines can move to ✅; confirm `fzstd` reads Blender's seek-table zstd (zstd and compression lines).
4. Add the base-list object walk for 2.4x and 2.5x to 2.7x files and the 8-byte block header; moves the 2.4x and 2.5x rows and the BHead lines.
5. Read UV maps and the texture images (Image, PackedFile) so a textured part can carry its image; moves the UV, Image and texture lines (the largest ⬜ group after mesh attributes).
6. Read edges and the custom normals and sharp flags, so triangles and faces match Blender's own shading; moves the edge and normal lines.
7. Read Curve, Text and Metaball data through their evaluated curves (the 🟠 counts), starting with plain curves; moves the curve, text and metaball object lines.
8. Read shape keys and the object's current shape (KeyBlock data at the current value), so a posed or shaped mesh comes in as it looks; moves the shape-key line.
9. Read the Principled inputs beyond Base Color (alpha, roughness, metallic) for the material colour and opacity; moves the Principled and other-shader lines.
10. Record which Blender release renamed each mesh field (the four name pairs in the Mesh lines), from the Blender source, so the dates in the Versions table stop being the code's comments.
