# Maya (.ma, .mb)

Autodesk Maya's scene files, in two forms of the same data. `.ma` (Maya ASCII) is text: MEL-style commands (`createNode`, `setAttr`, `connectAttr`) that build the scene node by node, with a header of `requires` and `fileInfo` lines. `.mb` (Maya Binary) is an IFF-style chunk file, a `FOR4` group (32-bit, before 2014) or `FOR8` group (64-bit, 2014 on) with the form type `Maya`. Autodesk documents the ASCII form; the binary form is known from open parsers that reverse-engineered it.

| | |
|---|---|
| Kind | program |
| Extensions | `.ma`, `.mb` (binary caches `.mc` and `.mcx` are not covered) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#maya-ma-mb) has the import/export tick for every version: Maya ASCII and 32-bit binary read in part, 64-bit binary untested (no public file) |
| Byte notes | Autodesk's Maya ASCII overview (2009 to 2011 help) is the published spec of the ASCII form; binary chunk ids come from chadrik's `typeids.dat` (MIT) |
| Rodeo code | the package `@rodeo.build/maya` ([web/packages/maya](../../web/packages/maya)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). `web/packages/maya/src/read.ts` (`parseMaya`, `mayaSceneOf`, `buildMayaModel`), with `mayaAscii.ts`, `mayaBinary.ts`, `mayaScene.ts`, `mayaPrimitives.ts` and `mayaTypeIds.ts` beside it. Wired as the `maya` format in `web/src/app/meshImport.ts` (File › Import › Import Maya…, File › Open, drop) and `web/src/convert/read.ts` (the converter); also in Rust (`web/packages/maya/rust`: the scene, the ASCII and binary parsers, primitives and the model, step for step, built to `maya.wasm`, 2026-12-09), which the editor and the converter fetch the first time a Maya file is read and use in place of read.ts (the same model to the bit). Since 2026-12-09 a negative face, hole or set count in a polyFaces list ends that list (it looped for ever), a linear unit is looked up only among Maya's own, and a node type named like an Object.prototype member (`constructor`) counts from 0. Since 2026-12-14 the scene itself is in Rust too: `mayaSceneOf` reads a Maya ASCII file of 200,000 bytes or more in `maya.wasm` (operation 1: the scene sent flat, every distinct text once with the nodes, attributes and connections as numbers, made into read.ts's scene by `src/mayaFlat.ts`, its `byName` holding the very node objects of `nodes`), with the `unread` tallies (`countUnread`, which the Rust did not keep before) and the `format`. Binary files stay in read.ts at every size (its chunk walk is light: 20,000 nodes 33 ms warm against the module's 37). `buildMayaModel` has operation 2 (a scene sent in flat by `flatOfScene`, refused for a scene not as mayaSceneOf makes one) but stays in read.ts: sending the scene in costs about what read.ts takes to build the model (a 300 × 300 stored mesh: 23 ms to send against 46 to build; 105 ms through the module against 46); Rust since 2026-12-18: `shortName` (`maya.wasm` op 3, `mayaShortNameWasm.check.ts`) |
| Checks | `cd web && npx tsx packages/maya/src/maya.check.ts` (36 checks, all built in the check from hand-written text and bytes). `MAYA_SAMPLES=<folder>` walks the public files and prints name, version, unit, nodes, meshes, parts, triangles, skipped and unread; `web/packages/maya/src/mayaWasm.check.ts` (2026-12-09): `maya.wasm` against read.ts, the same model or error to the bit, on maya.check.ts's files, 3,000 made-up `.ma` texts (prototype-named types and units, negative counts), the 77 public samples, and each cut short or changed (4,319 compared); a plane of 500,000 triangles reads in about 160 ms against about 350 ms. Since 2026-12-14 the same check compares each file's scene (operation 1, made into the scene) and the model operation 2 builds from read.ts's scene, adds 600 made-up binary scenes (every chunk the reader counts as unread: top-level chunks, unknown header chunks, connections with an empty plug, groups inside nodes, chunks before CREA, unknown attribute chunks) whole, cut and changed (6,119 compared), and scenes flatOfScene must refuse; `node --expose-gc --import tsx web/packages/maya/src/mayaRoute.check.ts` times mayaSceneOf's gate in fresh processes on the 77 samples and made-up grids, node scenes, scripts and binary scenes |
| References | [chadrik/maya-scenefile-parser](https://github.com/chadrik/maya-scenefile-parser) (MIT; Python; ASCII and binary; states Maya 8.5 to 2017; `MAYA_BINARY_32` for FOR4 and `MAYA_BINARY_64` for FOR8; last push 2023-06). [westernx/mayatools](https://github.com/westernx/mayatools) (BSD-3-Clause; Python; IFF binary read and write, `VERS` app-version header, FOR4 and FOR8 constants; last push 2016). [yamins81/cgkit](https://github.com/yamins81/cgkit) (licence shown as NOASSERTION; its `polycubescene.mb` is the one 8.0 binary sample; not ported). [leixingyu/mayaAsciiViewer](https://github.com/leixingyu/mayaAsciiViewer) (MIT; splits a `.ma` into top-level blocks). [Shinobubu/MayaAsciiParser](https://github.com/Shinobubu/MayaAsciiParser) (MIT; runs inside Maya; context only). Maya SDK (closed). |
| Test files | 77 files in `openvwx-scratch/version-samples/maya/` (rows in its `SOURCES.tsv`). ASCII headers for 2009, 2012, 2015, 2016, 2017, 2018 (incl. update builds such as 2018ff07), 2019, 2022, 2023, 2024; one 8.0 binary (cgkit); 11 margipose files with no version header |
| Last swept | 2026-12-07 against `9b5abef2` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Maya ASCII 2009, 2012, 2015 to 2019, 2022 to 2024 | First line `//Maya ASCII <version> scene` (update builds show as `2018ff07` and the like). Then `requires maya "<version>";` and `fileInfo` lines | The statements read so far are the same across these years; the walk reads every sample listed in Test files | 🟡 read on those samples |
| Maya ASCII 2010, 2011, 2013, 2014, 2020, 2021, 2025, 2026 | As above | Not checked: no sample | ⬜ no file |
| Maya binary 32-bit, 8.0 | File starts with `FOR4` then the form type `Maya`. A `VERS` header chunk holds the version | 32-bit indices | 🟡 one real file (cgkit `polycubescene.mb`, version 8.0): header, nodes and polycube geometry read |
| Maya binary 32-bit, 2009 to 2013 | Same `FOR4` start | Not checked: no binary sample | ⬜ no file |
| Maya binary 64-bit (2014 onward) | File starts with `FOR8` then `Maya`. Child group sizes are 8 bytes; the header is 16 bytes and the pad 8 | 64-bit indices; files can exceed 2 GB | 🟡 reader built and checked on a synthetic FOR8 written by the check; no real 2014+ file read yet |

## Ledger

Every part of the file, from the outside in. 🟡 means the reader does this and its checks or the walk pass; the rest is not read. Nothing here is ✅: each part is read for the samples above and not for every version.

### ASCII header (`.ma`)

Code: `mayaAscii.ts`, `maya.ts` (`unitMm`).

- [ ] 🟡 **Header line** — ASCII all — Rodeo: `mayaAscii.ts` (`/^Maya ASCII (\d[\w.]*) scene/`) — — `//Maya ASCII <version> scene`; the version string is kept as written (for example `2018ff07`)
- [ ] 🟡 **`requires` lines** — ASCII all — Rodeo: `mayaAscii.ts` — — `requires maya "<version>";` is read; other plug-in requirements are kept as unread statements
- [ ] 🟡 **`fileInfo` lines** — ASCII all — Rodeo: `mayaAscii.ts` — — `fileInfo "product" "Maya <year>";` and other key/value pairs; the 2026 keys are not confirmed
- [ ] 🟡 **`currentUnit`** — ASCII all — Rodeo: `maya.ts` (`unitMm`) — — linear unit to millimetres: mm 1, cm 10 (Maya's default), m 1000, km, in 25.4, ft 304.8, yd 914.4, mi. An unknown or missing unit is taken as centimetres with a warning. Up axis is taken as y-up (Maya's default); no sample records an up axis, so this is unchecked
- [ ] ⬜ **`file -rfr` references** — ASCII all — Rodeo: — — reference file records; not read (refs are not followed)

### ASCII scene commands (`.ma`)

Code: `mayaAscii.ts` (statement splitter and command switch), `maya.ts` (geometry and materials).

- [ ] 🟡 **`createNode`** — ASCII all — Rodeo: `mayaAscii.ts`, `mayaScene.ts` — — node type, `-n` name and `-p` parent; nodes are keyed by path, so the same short name under two parents stays two nodes. Transform, mesh, shading and other types are kept; geometry is read from mesh and primitive types only
- [ ] 🟡 **`setAttr`** — ASCII all — Rodeo: `mayaAscii.ts` — — typed values (`-type`), array size `-s`, and the per-command flag table (`-s` takes an argument for `setAttr` but not for `createNode`). A plug starting with `.` belongs to the current node
- [ ] 🟡 **`connectAttr`** — ASCII all — Rodeo: `maya.ts` (`links`) — — input/output links: shading groups (`dsm`, `ss`, `iog`), input meshes (`i`, `inMesh`, `ip`, `inputPolymesh`, `ig`), and transform matrices. Other links are kept as connections only
- [ ] 🟡 **`parent -add -s` (instances)** — ASCII all — Rodeo: `maya.ts` (`shape.parents`) — — a shape under several transforms is drawn under each one
- [ ] 🟡 **`select -ne` (current node)** — ASCII all — Rodeo: `mayaAscii.ts` — — sets the default node for later `.attr` plugs
- [ ] 🟡 **Mesh data (`vt`, `pt`, `ed`, `fc` `polyFaces`, `mu`)** — ASCII all — Rodeo: `maya.ts` (`storedVertices`, `storedPolygons`) — — positions with tweaks added, edges, and polygons as `f n e…` with a negative edge meaning the reversed edge `-(index+1)`; holes `h` are read. The `mu` UV lines are skipped, not read
- [ ] 🟡 **Primitive and modifier history** — ASCII all — Rodeo: `mayaPrimitives.ts`, `maya.ts` (`geometryOf`) — — `polyCube`, `polyPlane`, `polySphere`, `polyCylinder`, `polyCone`, `polyTorus` evaluated from their attributes with Maya's defaults where unset; `polyTweak` (`tk`) and `transformGeometry` (`txf`) applied; other generators and modifiers are counted in `skipped` by type. Torus defaults (`sa` 8, `sh` 12) and the sphere and cylinder defaults are not verified against Maya
- [ ] 🟡 **Shading networks** — ASCII all — Rodeo: `maya.ts` (`materialOf`) — — lambert, blinn, phong, standardSurface and aiStandardSurface: colour (`c`, `color`, `bc`) and transparency (`tc`) or opacity; a file texture on a colour is named in the warnings and not read. The standard surface's `opacity` is how much passes (1 is solid) and a lambert's `tc` is how much is blocked
- [ ] ⬜ **`addAttr` and dynamic attributes** — ASCII all — Rodeo: — — attributes added to a node after creation are kept unread. Seen in the walk: `addAttr` in the 2024 sample RavEngine_Samples and in the margipose files (rename only)
- [ ] ⬜ **NURBS surfaces and curves** — ASCII all — Rodeo: `maya.ts` (counted) — — counted in `skipped` by type; not tessellated; their attributes are not logged yet (see Next)
- [ ] ⬜ **`sets` and set membership beyond shading** — ASCII all — Rodeo: — — not read; only shading-group membership (`dsm`) is used

### Binary IFF container (`.mb`)

Code: `mayaBinary.ts` (`parseMayaBinary`, reader class), `mayaTypeIds.ts` (node ids from chadrik's `typeids.dat`, MIT).

- [ ] 🟡 **`FOR4` group** — binary before 2014 — Rodeo: `mayaBinary.ts` — — 32-bit sizes, 4-byte pad, form type `Maya`. Read on the 8.0 sample
- [ ] 🟡 **`FOR8` group** — binary 2014 onward — Rodeo: `mayaBinary.ts` — — 64-bit sizes; the header is 16 bytes (size at +8, data at +16) and the pad is 8. Checked on a synthetic FOR8 built by the check; no real 2014+ file yet
- [ ] 🟡 **Form type `Maya`** — binary all — Rodeo: `mayaBinary.ts` (`isMayaBinary`) — — a file that does not open as `Maya` is refused with a message saying so; a truncated group is refused, not read
- [ ] 🟡 **`VERS` header chunk** — binary all — Rodeo: `mayaBinary.ts` (`headerChunk`) — — the application version string, shown as the file's version
- [ ] 🟡 **Header group (`HEAD`: `LUNI`, `TUNI`, `AUNI`, `FINF`, `PLUG`)** — binary all — Rodeo: `mayaBinary.ts` — — linear, time and angle units read to set the unit as the ASCII `currentUnit` does; `FINF` and `PLUG` are read as strings and kept unread
- [ ] 🟡 **Node creation chunks (`CREA`)** — binary all — Rodeo: `mayaBinary.ts` (`nodeGroup`) — — a flag byte, then the node name and parent as null-terminated strings. Node groups are keyed by the four-character MTypeId, mapped to a type name by the 608-line table in `mayaTypeIds.ts`
- [ ] 🟡 **Attribute chunks (typed values)** — binary all — Rodeo: `mayaBinary.ts` (`attribute`) — — `DBLE`, `DBL2`, `DBL3`, `FLT2`, `FLT3`, `STR`, `CMPD` and `FLGS` are read into the same attribute model as the ASCII `setAttr`. Only the primitive attribute values are checked, on the 8.0 sample's polycube
- [ ] 🟡 **Connection chunks (`CONN`, `CWFL`)** — binary all — Rodeo: `mayaBinary.ts` (`connection`) — — each `CWFL` is a flag byte then the source and destination plugs. The flag byte's meaning is unknown. Our reader reads every `CWFL` in a `CONN` group; chadrik's reads only the first (see Open questions)
- [ ] 🟡 **Selection groups (`SLCT`)** — binary all — Rodeo: `mayaBinary.ts` (`selectGroup`) — — sets the default node, as in the ASCII `select -ne`
- [ ] ⬜ **Dictionary and string tables** — binary all — Rodeo: — — shared strings and names; not decoded beyond the null-terminated strings in `CREA` and `CWFL`
- [ ] ⬜ **Binary mesh geometry (`MESH` chunks)** — binary all — Rodeo: — — the reader sees mesh groups; decoding their vertices and faces is not verified: no binary sample with a real `MESH` chunk has been read
- [ ] ⬜ **Cache headers** — binary all — Rodeo: — — geometry caches; caches (`.mc`, `.mcx`) are not covered by this group

## Open questions

- **Smooth mesh preview is not applied (2026-12-28).** A Maya mesh shown with `displaySmoothMesh` 2 opens as its cage. No `.ma` or `.mb` file with it was at hand to confirm the attribute names and level; the subdivision to use is `@rodeo.build/geom/subdivide`.
- Transform composition: the reader builds Maya's documented matrix (for row vectors SP⁻¹·S·SH·SP·ST·RP⁻¹·RA·R·JO·RP·RT·T: rotate axis `.ra`, then the rotation in `.ro` order, then a joint's `.jo`). A first draft had the joint orientation turning before the rotation, no rotate axis and the scale-pivot translation after the rotation (fixed 2026-12-07). Checked against a Maya-written scene with non-zero pivots: Maya2glTF's `CubeScalePivotTest2.ma` (pivots at the cube's corner, scale 1, 2, 3) places the cube at 0 to 1, 0 to 2, 0 to 3, as the formula gives by hand. Not yet checked on a scene with both a pivot and a rotation, a non-default `.ro`, a `.ra` or a joint chain against Maya's own world positions.
- The up axis is taken as y-up (Maya's default). No sample records one; a file with `upAxis` set to z is not read differently yet.
- The `CWFL` flag byte is unexplained. chadrik's binary parser reads only the first `CWFL` of each `CONN` group; this reader reads all of them. Which is right is not checked.
- The 2026 ASCII header string and the 2016-plus binary chunk tags are not confirmed by any sample read.
- No binary sample for 2009 to 2013 or 2016 to 2017, and no real FOR8 (2014 on) file has been read; the FOR8 path is checked only on a synthetic file.
- Years 2010, 2011, 2013, 2014, 2020, 2021 and 2025 have no ASCII sample in the folder.
- The `mu` (UV) lines are skipped; UVs are not carried into the mesh.
- The licence of maya-usd (Apache-2.0) and the cgkit licence (NOASSERTION) are not confirmed on the source repositories' LICENSE files; no code from either is ported.
- Binary caches (`.mc`, `.mcx`) are outside this group.
- Reading speed by content (2026-12-14, mayaRoute.check.ts): read.ts is quickest on long quoted scripts (a 100 KB file of panel-layout scripts reads in under 3 ms on a first call), so a size gate alone puts the module's first call (about 2.5 ms of compiling) behind it until about 150 to 200 KB; mesh data and many small nodes are 1.5 to 2.5 times faster in the module from 50 KB warm. Whether real 2014+ binary files hold enough attribute chunks for the module to matter is open: no real FOR8 file has been read (Next 3).
- Binary in Rust (2026-12-14, the binary path is already flat: op 1 sends a binary scene the same way as an ASCII one, and the gate only keeps .mb out of the route). A 4.87 MB FOR8 scene of 20,000 transforms reads in 28.3 ms warm in TypeScript, 28.3 in the module with the flat scene made into objects (22.8 for op 1 alone), and 39.3 against 50.3 on a first call. What the module pays for is the scene itself: about a dozen owned Strings a node (its path, parents, by-path and by-name keys, each attribute's key and values), which read.ts's objects pay too. Sizing the tables up front saved 0.4 ms and was not kept. Binary stays TypeScript until the scene's texts are interned in Rust (an index into one text table, not an owned String), which changes the ASCII path too.
- ASCII numbers in Rust take a plain-decimal fast path (2026-12-14, maya/rust/src/ascii.rs `plain_number`): a word that is an optional minus, digits and an optional dot with digits is parsed by Rust's correctly rounded parse, the same value as Number; anything else (exponents, `+5`, `.5`, `NaN`, non-ASCII spaces) still goes through js::to_number. The native ASCII parse of a 300×300 grid fell from 64.7 to 45.0 ms, the whole read from 98.7 to 73.1. mayaWasm.check.ts: 6,119 files, all to the bit.

## Next

1. Verify rotation about a pivot, a non-default `.ro`, `.ra` and a joint chain's `.jo` against world positions Maya reports (an exported FBX or glTF of the same scene would do), on a 2015 to 2024 sample.
2. Evaluate the commonest modelling-history nodes that leave shapes empty on the public files (`deleteComponent`, `polySplitRing`, `polyExtrudeFace`, `polySubdFace`, `polyCloseBorder`, `polyDelEdge`), or read the shape's cached output where Maya keeps one.
3. Find a real FOR8 (2014 to 2026) `.mb` and a binary file with a real `MESH` chunk; check the FOR8 reader and the `MESH` decoding on them.
4. Find samples for 2010, 2011, 2013, 2014, 2020, 2021, 2025 (ASCII) and the 2009 to 2013 and 2016 to 2017 binary versions.
5. Confirm the torus, sphere and cylinder defaults against Autodesk's polyTorus, polySphere and polyCylinder help pages.
6. Settle the `CWFL` flag byte and the first-`CWFL`-only question against a file with several connections in one `CONN` group.
7. Log NURBS surface and curve attributes on the walk's samples before tessellating them.
8. Carry UVs from `mu` into the mesh, if a viewer use needs them.
