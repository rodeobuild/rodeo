# 3ds Max (.max)

Autodesk's 3ds Max scene file. A `.max` holds the scene: objects, modifiers, materials, cameras, lights, render setup and the plug-in data that objects carry. It is an OLE/CFB compound file with named streams; the scene itself is a tree of chunks inside those streams, and some files are compressed. Rodeo reads the container, the release that saved it, the class table, the nodes placed by their Position/Rotation/Scale controllers at time 0, the Editable Mesh and Editable Poly geometry of objects, Line splines as polylines, and a Standard material's diffuse colour. Everything else (Teapot and extended primitives, lights, cameras, other materials, modifiers other than the base object, Look At and CAT controllers) is counted in the import's `skipped`, and the rest is listed in its warnings. It opens through File › Import › Import 3ds Max…, File › Open, drop and the converter.

| | |
|---|---|
| Kind | program |
| Extensions | `.max` (also the 3DS-era `.3ds`, `.prj`, `.mli`, `.mat` are listed under 3D Studio, not here) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#3ds-max-max) has the import/export tick for every version |
| Byte notes | the stream and chunk notes are in BlenderMax's researcher docs (see References); what Rodeo reads is in the Ledger below |
| Rodeo code | `web/src/import/max.ts` (the reader, `readMax`, `scanMax`, `maxRelease`), `web/src/import/maxChunks.ts` (chunk framing, the 0x8B1F stream envelope, UTF-16 helpers), `web/src/import/maxControllers.ts` (Position/Rotation/Scale, Position XYZ, Euler XYZ, Bezier/TCB and list controllers at time 0). Wired as the `max` mesh format in `web/src/app/meshImport.ts` and `web/src/convert/read.ts` |
| Checks | `web/src/import/max.check.ts` (built bytes: a CFB written in the check, the class table, a Scene with nodes, an Editable Mesh with a 64-bit size form, an Editable Poly, a derived wrapper with a modifier, a bad face index, a parent cycle, truncated chunks, refusals; `MAX_SAMPLES=<folder>` walks a folder and prints one row per file) |
| References | [Tzeentchnet/BlenderMax](https://github.com/Tzeentchnet/BlenderMax) (GPL-3.0; its docs' file-structure.md and scene-data.md: CFB streams, the class-directory layout, chunk framing, node and mesh chunk ids, class ids; read for facts only, no code copied). [nrgsille76/io_scene_max](https://github.com/nrgsille76/io_scene_max) (GPL-2.0; `source/import_max.py`: the class record, the node name chunk and the 0x8B1F stream root, cross-checked against BlenderMax). [tsweeper/3dsmax-file-inspector](https://github.com/tsweeper/3dsmax-file-inspector) (no licence read; reads the version summary fields through the closed DSOFile library). [akarcode/3dsMaxMetadata](https://github.com/akarcode/3dsMaxMetadata) (GPL-3.0; the FlashPix thumbnail group). [dspinellis/lib3ds](https://github.com/dspinellis/lib3ds) (LGPL-2.1; the 3DS chunk tree, relevant to the older `.max` outer chunks). Autodesk 3ds Max SDK (closed). |
| Test files | three public files: `9.0/Logo3D.max` (3ds Max 9.0, [wuye9036/SalviaRenderer](https://github.com/wuye9036/SalviaRenderer), GPL-2.0-or-later), `2012/Text3D.max` (3ds Max 14.00, same repository) and `2022/BatakHouse.max` (3ds Max 24.00, [OpenGameArt Batak house](https://opengameart.org/content/batak-style-house-textured-3dsmax), CC0). Rows in `version-samples/max/SOURCES.tsv`. No file from 2008 to 2011 or from 2013 to 2021 has been read; only the 2022 file has Editable Poly geometry |
| Last swept | 2026-12-07 against `38d2f8a3` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 3ds Max 9.0 (`Logo3D.max`) | Summary text `3ds max Version: 9.0` (DocumentSummaryInformation); build `M100`. Class table: `ClassDirectory3`, 77 classes, 15 nodes; localised class names in English | No Editable Mesh or Editable Poly in this file (its geometry is splines and Plane objects); the chunk walk is complete | 🟡 container, classes, nodes and chunk framing read; no mesh object in any public file of this version |
| 3ds Max 14.00 (2012, `Text3D.max`) | Summary text `3ds Max ` then `: 14.00` (two strings), build 14.0.0.121. Year by the formula (major + 1998 = 2012, inferred) | Class names localised (Chinese) and the class table has 56 classes, so classes are matched by id, not name; `FileAssetMetaData2` stream present but empty | 🟡 container, classes, nodes and derived wrappers read; no Editable Mesh or Poly in this file |
| 3ds Max 24.00 (2022, `BatakHouse.max`) | Summary text `3ds Max Version: 24.00` as ASCII (not UTF-16 as in 9.0 and 14.00); 90 classes, 58 nodes | Editable Poly with 0x011A variable polygon records (the 0x0118 record of 9.0 is not used); point field 0x0100 is a constant 0x02000301 here, so points are read by ordinal | 🟡 Editable Poly read: 43 objects, every 0x011A record ends exactly at its chunk's end; point and triangle totals do not match the file's own summary (see Open questions) |
| 3ds Max 2008 to 2025 (other years) | Same summary fields; `FileAssetMetaData2`/`3` (2010 on: asset GUID to path table) | Not sampled: no public file of these years has been read | ⬜ nothing read |
| Compressed `.max` (up to 2023) | Stream starts with the bytes 1F 8B (BlenderMax: root value `0x8B1F`) | Whole-stream compression; no compressed public file was found | 🟠 the envelope is detected and gunzipped; nothing proves it on a real file |
| `ClassDirectory`, `ClassDirectory2`, `ClassDirectory3` | Stream names. The reader probes ClassDirectory3, then 2, then 1, and refuses a file with none | Only `ClassDirectory3` has been seen (in both files); no file with ClassDirectory or ClassDirectory2 was found | 🟡 ClassDirectory3 read; the other two not seen |

## Ledger

Every part of the file, from the outside in. The status marks say how far Rodeo understands each part; `Rodeo:` says what it does with it.

### Container and file properties

Code: `web/src/import/cfb.ts` (the container), `max.ts` (`maxRelease`).

- [x] ✅ **OLE/CFB container** — all — Rodeo: reads — MS-CFB read by `cfb.ts`; both public files and the check's own writer (512-byte sectors, mini-stream cutoff 0) read to every stream. The CFB header's version is not a 3ds Max release (BlenderMax's warning); Rodeo does not use it
- [ ] 🟡 **SummaryInformation** — all — Rodeo: — — the property set is listed by name; its fields are not read
- [ ] 🟡 **DocumentSummaryInformation heading pairs** — 9.0 and 14.00 — Rodeo: reads — `3ds max Version` is found as UTF-16 text (`9.0`, `14.00`) and the year is 9.0 → none, 14.00 → 2012 by the major-number formula (inferred, from BlenderMax's ledger and not checked against a release list). Tested on two files only; the summary is searched as text, not parsed as a property set, so a file that stores the version differently is refused as unknown
- [ ] ⬜ **FlashPix group (thumbnail)** — all — Rodeo: — — the file's thumbnail image, as akarcode/3dsMaxMetadata reads it
- [ ] 🟠 **Stream envelope and compression wrapper** — to 2023 — Rodeo: reads — a stream that starts 1F 8B is gunzipped (`maxChunks.ts` `unwrapStream`, via Rodeo's gzip reader). The check covers only the refusal of damaged data; no compressed public file has been read, so the wrapper's exact form (BlenderMax's root value and its long word) is unverified

### Named streams

Code: `max.ts` (`readMax`, `readClassTable`, `scanMax`).

- [ ] 🟡 **Scene** — all — Rodeo: reads — the scene's chunks are walked completely (both files, 0 errors) and its top container's children are the scene list; nodes, classes and object references are read from it. Objects of most classes are counted, not decoded
- [ ] 🟡 **ClassDirectory3** — 9.0, 14.00 — Rodeo: reads — each class is a 0x2040 container with 0x2060 (DLL index, 64-bit class id, superclass id) and 0x2042 (name). 77 and 56 classes read; names are as the file gives them (localised)
- [ ] ⬜ **ClassDirectory2** and **ClassDirectory** — legacy — Rodeo: — — probed in the same order by the reader, but no public file with either was found
- [ ] 🟠 **DllDirectory** — all — Rodeo: — — its 0x2038 entries are the plug-in DLLs a class's DLL index counts; the 0x21C0 version header is seen (value 10 in both files); the names are not read
- [ ] ⬜ **Config** — all — Rodeo: — — the scene configuration (BlenderMax reads a root 0x20B0 with frame rate and timing). Units are not read: inches are assumed and warned
- [ ] ⬜ **ClassData** and **VideoPostQueue** — all — Rodeo: — — present in both files (ClassData 397 to 781 bytes; VideoPostQueue 52 bytes); not decoded
- [ ] ⬜ **FileAssetMetaData2 and FileAssetMetaData3** — 2010 onward — Rodeo: — — asset GUID to path table (GUID, then two or three UTF-16 strings, each a uint32 count, the characters and a NUL). Present but empty in `2012/Text3D.max`
- [ ] ⬜ **Other named streams** — all — Rodeo: — — `ScriptedCustAttribDefs` and `SaveConfigData` (in the 2012 file) are not read

### Chunk tree (inside streams)

Code: `maxChunks.ts` (`readChunks`).

- [x] ✅ **Chunk framing** — all — Rodeo: reads — 2-byte type, signed 4-byte size counting the header (the sign bit marks a container), size 0 followed by a signed 8-byte size, the next sibling at offset + size. A size that runs past its container is refused with a message. Proved by the check's 64-bit container and its truncated chunk, and by walking every chunk of both public files
- [ ] 🟡 **Chunk type ids** — all — Rodeo: reads — the chunk types the reader acts on are listed in `max.ts` (0x0960, 0x0962, 0x096A/B/C, 0x2034, 0x2035, 0x2040, 0x2042, 0x2060, 0x08FE, 0x0914, 0x0912, 0x0100, 0x0110, 0x0118, 0x0130, 0x2032, 0x2033). Census over the two files (chunk ids seen, counts): `0x000e` 1622 in the 9.0 file and 1316 in the 14.00 file (the scene container, 0x200E), `0x2700` 753 (9.0), `0x204b` 223 (14.00), `0x0003`, `0x2045`, `0x2047` and `0x2034`/`0x2035` references throughout. Chunk types not listed in any open source are kept as chunks, not decoded
- [ ] 🟡 **Node controllers (0x2005 Position/Rotation/Scale; Position XYZ, Euler XYZ, Bezier Scale, lists, wires)** — 9.0, 24.00 — Rodeo: reads at time 0 — the first key's value where a key chunk is present (0x2513–0x2528, 0x2516/0x2525), else the static 0x2501/0x2503/0x2504/0x2505. Unevaluated classes (Look At, CATParentTrans, Bezier/TCB animated tracks beyond their first key) are counted in `skipped` as `controller <name>`. Proved on a synthetic PRS in the check and by Batak's placement
- [ ] 🟡 **Object chunks (nodes, transforms, names)** — 9.0, 14.00 — Rodeo: reads — node parent (0x0960, a scene index), name (0x0962, UTF-16LE), stored translation (0x096A), rotation quaternion (0x096B) and scale (0x096C) and the keyed references: slot 0 (transform controller), slot 1 (object). 15 nodes in the 9.0 file and 1 in the 14.00 file. The node's second word (flag 0x40 for a group head) and hidden flag are not read
- [ ] 🟡 **Plug-in class ids and parameter blocks** — 9.0, 14.00 — Rodeo: reads ids — every scene object's class is matched by id, not by name (names are localised). Parameter blocks are not read: primitives (Plane, Text, Line, Bevel and the like) are counted in `skipped`
- [ ] 🟡 **Editable mesh (0x08FE: 0x0914 positions, 0x0912 faces)** — all — Rodeo: reads (written from BlenderMax's docs, 20-byte face records, 12-byte positions) — UNPROVED on real files: neither public file has an Editable Mesh. Proved only on bytes built by the check (4 vertices, 2 faces, a 64-bit size form, a bad face index)
- [ ] 🟡 **Editable poly (0x08FE: 0x0100 points, 0x011A polygons, 0x010A triangles; 0x0118/0x0110 as a fallback)** — 9.0, 24.00 — Rodeo: reads (polygons fan-triangulated) — 🟡 on `BatakHouse.max` (2022): 43 Editable Poly objects, each 0x011A record set (uint32 polygon count, then per polygon: uint32 vertex count, indices, uint16 flags, extra words by flag bit 0x20) ends exactly at its chunk's end. Its totals still differ from the file: the reader gets 9,982 unique points (the summary says 10,870), 8,831 polygons (summary 9,544) and 17,662 fan triangles against 18,542 in the 0x010A records (20 of 43 objects have more 0x010A triangles than their fan). Which of these the file means is not settled. Smoothing masks are not read
- [ ] 🟡 **Modifiers (stack)** — all — Rodeo: reads the stack's base object only — a derived wrapper (fixed chunk types 0x2032 and 0x2033, BlenderMax) lists its modifiers top-down then the base; the base object is read, and each modifier is counted in `skipped` as `modifier <class>`. Modifiers are not applied (Edit Poly, UVW Map, Skin and so on)
- [ ] 🟡 **Standard and Physical material colour** — all (Standard: class id 2; Physical: 0xDEADC0013D6B1CEC; superclass 0xC00) — Rodeo: reads — a node's material is its keyed slot 3. A Standard's second positional ref holds the colours, whose first ref is the parameter block; property 0x01 (diffuse) is its three floats in the last 12 bytes. A Physical's first positional ref is the parameter block; property 0x02 (base colour) is three floats before a trailing alpha, the last 16 bytes (BlenderMax's `get_standard_material`, `get_physical_material`, `get_rgb`). Applied to the node's part as `color`. Physical proved on `BatakHouse.max` (the textured plants and rock come in grey, their base colour under the bitmap); Standard proved only on bytes built by the check. Legacy-layout Standard (ref 0 is class 8) is counted and not read; Multi/Sub-Object (class 0x200) sub-materials and per-face material ids are not read, so those parts come in uncoloured. Blinn (class 0x38) and bitmap paths (0x1230, 0x5010) are not read
- [ ] 🟡 **Splines (BezierShape: 0x2900 count, 0x290A knots, 0x290D closed; Max 3's split 0x2908/0x290C)** — 9.0, 14.00 — Rodeo: reads — every spline container of a shape is read (a Text's letters and holes, not only the first). A 0x290A knot record is 52 bytes: knot type, line type (1 = the segment after it is straight), an aux float, the point, the in and out vectors as absolute points, a trailing word; Max 3 splits it into 0x2908 (12 bytes) and 0x290C (36 bytes, checked only by built bytes). Each span is a cubic Bezier through the out and in vectors, flattened to 12 steps, or a line when straight. Each spline is a 2D polyline in plan placed by its node's matrix. Proved on Logo3D (5 lines) and Text3D (curves of an S). Extrude, Bevel and other modifiers over a spline are not applied (counted)
- [ ] 🟡 **Text shape glyphs** — 14.00 — Rodeo: reads — a Text object keeps its string as a root 0x1010 (uint32 byte count, the bytes, a NUL; GBK in a Chinese install) and one 0x1030 container per different character: 0x1000 the character code (uint32), 0x1010 the advance (float), 0x1020 the glyph's splines in font units. The font name is a root 0x1000 (count, then GBK bytes). Glyphs are laid out along the string by their advances, and a new line goes down 1.25 × the tallest glyph. Text3D reads as SALVIA (five glyphs, the A twice). The size, kerning and leading parameters are not found (they are in the parameter block 0x2150 or its references), so the text is in font units at scale 1
- [ ] 🟡 **Standard primitives (Box 0x10, Sphere 0x11, Cylinder 0x12, Torus 0x20, Tube 0x7B21, Cone 0xA86C23DD, Plane 0x77566F65081F1DFC; superclass 0x10)** — all — Rodeo: builds — a primitive keeps only its parameters, in the block its first positional ref points at (ParamBlock or ParamBlock2). Records are read by parameter id: 0x000A (15 bytes) and 0x000E (19 bytes) records start with the id as a uint16 and end in the 4-byte value; 0x0002 containers hold 0x0003 (the index) and 0x0100 (float) or 0x0101 (int); an old packed block is in order (BlenderMax's `get_primitive_parameters`). Ids: Box 0 length (y), 1 width (x), 2 height; Sphere 0 radius, 1 segments, 5 base to pivot; Cylinder 0 radius, 1 height, 4 sides; Cone 0 and 1 radii, 2 height, 5 sides; Tube 0 and 1 radii, 2 height, 5 sides; Torus 0 and 1 radii, 4 segments, 5 sides; Plane 0 length, 1 width. Placement is 3ds Max's: Box, Cylinder, Cone and Tube stand on the pivot, Sphere and Torus are centred, Plane lies flat; a negative height builds downward. Logo3D's two Planes (ParamBlock2, 180 × 180 and 1,145 × 4,868) build. Hemisphere, slice, chop, twist and smoothing parameters are not applied; Teapot, GeoSphere, Pyramid, Capsule and the extended primitives are counted
- [ ] ⬜ **Cameras and lights** — all — Rodeo: — — counted in `skipped` by class name when an object is one (none of the lights or cameras of the samples is placed by a node that the reader draws)
- [ ] ⬜ **XRef objects** — all — Rodeo: — — references to other files; BlenderMax handles some
- [ ] ⬜ **Render setup and environment** — all — Rodeo: — — render settings, background, exposure; not read
- [ ] ⬜ **Layers and groups** — all — Rodeo: — — layer (0x1DBA1DF07E9858FE) and group membership; not read
- [ ] 🟠 **Animation keys past time 0 and parameter controllers** — all — Rodeo: — — transform controllers are evaluated at their first key only (see Node controllers above); later keys, ease curves and parameter controllers (Logo3D's 15 Bezier Float controllers) are not read. Look At (Logo3D, 3; Batak, 1) and CATParentTrans (Batak, 1) are counted in `skipped`
- [ ] ⬜ **Procedural and Biped/Character Studio data** — all — Rodeo: — — plug-in-specific chunks; no open reader

### Legacy 3DS chunks (outer `.3ds` layer)

Code: none (the `.3ds` reader is `web/src/import/threeds.ts`, not this one).

- [ ] ⬜ **3DS main chunk and mesh version chunk** — 3D Studio DOS, early 3ds Max — Rodeo: — — mesh version chunk holds 3 (as `VERSIONS.md` names it); chunk tree per lib3ds (LGPL-2.1)
- [ ] ⬜ **3D Studio project and library files (`.prj`, `.mli`, `.mat`)** — DOS era — Rodeo: — — listed under 3D Studio in the survey; no open reader found

## Open questions

- Placement: settled from BlenderMax. The stored 0x096A/B/C is the object offset (pivot), applied to the mesh vertices (`object_offset`, `build_object`). A node's own placement is its key-0 Position/Rotation/Scale controller (class 0x2005) at time 0, evaluated in `maxControllers.ts`; world = parent world × controller, vertices = world × pivot × v. Splines skip the pivot (BlenderMax's `create_shape_object`). Checked 2026-12-07 in the browser against the author's render on OpenGameArt: the house stands on its posts with the stairs, roof, palm, rock and plants where the render has them.
- Colour: Batak's parts with a Physical material take its base colour; the rest have Multi/Sub-Object materials or none and come in uncoloured. The node's wire colour (shown in the viewport when a node has no material) is not found yet; reading it would give every node some colour.
- Hidden node flags: not read by BlenderMax or io_scene_max; not implemented.
- Batak House (2022) Editable Poly: the reader's totals and the file's summary differ (points 9,982 against 10,870, polygons 8,831 against 9,544, fan triangles 17,662 against 0x010A's 18,542). Not known whether 0x010A is a display triangulation with extra triangles, or whether the summary counts other things (Objects 46 against 43 polygon objects).
- Logo3D's four instances of one 48-knot line (scene objects 461, 473, 484 and 495 reference one line) are placed by their controllers. In plan its lines stand on edge (the splines lie in a vertical plane), which fits a logo extruded towards the camera.

- No public `.max` with an Editable Mesh has been found, so that reader is proved only on bytes the check builds. Its chunk ids are BlenderMax's; a real file may disagree. (Editable Poly is proved on Batak.)
- Units: `Config` is not decoded, so inches are assumed (3ds Max's default). The frame is z up.
- Which release each `ClassDirectory` variant belongs to is not known: only `ClassDirectory3` has been seen, in both files.
- The compression envelope (`0x8B1F`, the long word and whether the deflate data starts at the stream's start or after a header) is tentative in BlenderMax; no compressed file has been read.
- Localised class names: `Text3D.max` is in Chinese, so class names differ by installation. The reader matches by id only.
- A scene's object can use a chunk type past the class table (`0x8242` in `Logo3D.max`, two objects; `0x2032` as a derived wrapper in both files, which the reader handles by its fixed type). What the unmatched `0x8242` objects are is not known; they are counted in `skipped`.
- The Scene's vertex totals (Logo3D: 22,746 vertices, 45,406 faces, from its summary) do not match any mesh chunk in the file; where they come from is not known.

## Next

1. Find a public `.max` with an Editable Mesh, from 2008 to 2021, with a licence that allows a test file (CC0, CC-BY or a GPL-compatible licence). The H-uru/moul-assets files were found on GitHub but are CC BY-NC-SA (non-commercial), so they were not downloaded. OpenGameArt's `crane_and_birdbox.zip` (Crane and Birdbox, 3ds Max) has no Editable Mesh or Poly as the reader sees it, so it is not kept. The Editable Mesh reader stays 🟡 and unproved until one is read.
2. Find the Text object's size, kerning and leading in its parameter block, so text comes in at its real size.
3. Decode the `Config` root (0x20B0): the system unit scale, so the frame's millimetres per unit are read rather than assumed.
4. Read the bitmap paths (0x1230 inline, 0x5010 for legacy bitmaps) and the asset table (`FileAssetMetaData2`/`3`) into `warnings`, so missing textures are named.
5. Prove the Standard diffuse colour on a real mesh node; read Multi/Sub-Object sub-materials by face material id (Editable Poly's per-face material ids), and Blinn's diffuse, when a public file has them on a mesh.
6. Apply the Extrude modifier (class 0xA0, superclass 0x810: its ParamBlock's 0x0002 records, id 0 the amount as a float, ids 2 and 3 cap start and end) to the spline under it, and Bevel's levels (class 0x7F9E00001017: ids 8 to 11 look like the start outline and level heights, not settled), so Logo3D's logo comes in solid.
6a. Settle Batak's Editable Poly totals against its summary (points, polygons, 0x010A triangles).
7. Find a file from 2010 to 2011 and one from 2013 on, to check the year formula and the `FileAssetMetaData` version, and any `ClassDirectory2` or `ClassDirectory` variant.
8. Read the node's wire colour so parts with no readable material still differ.
9. Apply Extrude and Bevel modifiers to their splines (Logo3D, Text3D) once their parameter blocks are decoded.
