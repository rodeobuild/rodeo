# SketchUp (.skp)

SketchUp's model file, made by Trimble. A `.skp` holds the model's geometry (vertices, edges, faces, loops), its components and groups with their placements, materials and textures, tags (SketchUp's layers, called tags here), guide lines and points, section planes, dimensions and text, and in the newer files scenes, styles and attribute dictionaries. Trimble does not publish the byte layout. Two containers share one UTF-16 header: a classic MFC `CArchive` object stream (SketchUp 3 to 2020) and a ZIP of tagged records, `model.dat` (SketchUp 2021 on). Rodeo has no byte decoder of its own: it reads and writes both through [openskp](https://github.com/iamahsanmehmood/openskp) (MIT, pinned at 1.8.0 in `web/package.json`).

The openskp facts below come from its package at 1.8.0: its README, its typings (`dist/index.d.ts`) and its bundled reader and writer (`dist/index.js`). Field names are openskp's; tag numbers are the hex IDs openskp's VFF reader matches.

Rodeo decodes SketchUp through openskp, so a part openskp decodes counts as decoded here (🟡 until every byte is checked against files), and `Rodeo:` says whether Rodeo's import or export uses it; `Rodeo: —` on a 🟡 line means openskp has it and Rodeo ignores it, an easy win. ⬜ means openskp does not decode the part, or drops it from the model it returns.

No line is ✅. A ✅ needs every byte checked against files, which this pass did not do.

| | |
|---|---|
| Kind | program |
| Extensions | `.skp`. Not read: `.skb` (backup copies), `.skm` (material), `.skc` (component), `.style`, `.layout` (LayOut), `.rbz` (extension package) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#sketchup-skp) has the import/export tick for every version |
| Byte notes | none in FORMAT.md. The byte layout is in openskp's BINARY_FORMAT document and skpwright's SKP_FORMAT document; the openskp facts below are from its code |
| Rodeo code | read: `web/src/import/skp.ts` (over openskp's parseSkp); write: `web/src/export/skp.ts` (openskp's create and createVff); format list: `web/src/convert/formats.ts` (id `skp`) |
| Checks | `web/src/import/skp.check.ts` (SKP_DIR reads every .skp under a folder, subfolders too), `web/src/export/skp.check.ts` (runs every case for SKP_VERSION 2017 and 2025; SKP_OUT keeps the files). Both pass with no variables set; the SKP_DIR run read 69 of 72 testup-2 and version-samples files on 2026-12-06 |
| References | openskp (MIT; npm `openskp`, the pinned reader and writer); skpwright, [hew3d/skpwright](https://github.com/hew3d/skpwright) (GPL-3.0: a byte-level spec, a Kaitai grammar and per-release corpus; facts only, no code); TeamCraft, [WARR-eV/TeamCraft](https://github.com/WARR-eV/TeamCraft) (MPL-2.0: the 2021+ tag map and instance transform, facts only); ConstructCraft, [francisreboucas/constructcraft](https://github.com/francisreboucas/constructcraft) (crate MIT, repo GPL-3.0: a Rust port of openskp); cad-preview, [cinderblock/cad-preview](https://github.com/cinderblock/cad-preview) (MIT: thumbnail scan); file(1) and polyfile magic (BSD-2 and Apache-2.0: the UTF-16 signature); the closed SketchUp C API (no reader use) |
| Test files | SketchUp's own testup-2 files (github.com/SketchUp/testup-2; 2021 {21.0.0}, {21.0.339}, {21.1.0}, {21.1.332}, 2022 {22.0.0}); openskp's 2023 fixture openskptestcube_1_2023.skp ({23.1.315}); openskp's fixtures named in the survey (nesting_2013.skp, classic_scenes_2018.skp, gondola_v20.skp, arcs_2021, scene_hidden_entities_2024.skp, text_labels_2027.skp); skpwright's corpus per release. The openskp fixtures named _2021 are {25.0.575} files, not 2021 ones. A private sample's files are never named here |
| Last swept | 2026-12-06 against `df971186`; openskp decoding read from its 1.8.0 package in the adoring-sammet worktree |

## Versions

Markers: the header is an MFC UTF-16 string, `FF FE FF`, a count byte `0E` (14, the length of "SketchUp Model"), then the text, at offset 0. The second UTF-16 string holds the braced version `{x.y.z}`, where x is the SketchUp release. Import and export ticks are copied from docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 3 | `{3.x.x}` | first version in the classic object stream. openskp: no faceFrontColor or faceBackColor (null). Import: openskp's own test file reads, but a box SketchUp saved in it comes in empty (VERSIONS: 🟡). Export ⬜ | 🟡 import read, partly; export ⬜ |
| 4 | `{4.x.x}` | same stream as 3. No instance or group names stored. Entity records carry an attributes preamble | 🟡 import read, partly; export ⬜ |
| 5 | `{5.x.x}` | same stream. Instance names read from here. A wild `{5.0.262}` file (openskp issue #284) failed openskp's TypeScript reader; not retested here | 🟡 import read, partly; export ⬜ |
| 6 | `{6.x.x}` | same stream; CTexture is version 6 and CCamera 5 in the class map | ✅ import (VERSIONS); export ⬜ |
| 7 | `{7.x.x}` | same stream; CShadowInfo is version 7 | ✅ import; export ⬜ |
| 8 | `{8.x.x}` | same stream. Numbering goes 8 then 2013; no 9 to 12 releases | ✅ import; export ⬜ |
| 2013 | `{13.x.x}` | the header moves: model GUID at 0x34, not 0x38 (2013 to 2016 share this shape) | ✅ import; export ⬜ |
| 2014 | `{14.x.x}` | same as 2013; instance GUIDs read from version 14 | ✅ import; export ⬜ |
| 2015 | `{15.x.x}` | same as 2013 | ✅ import; export ⬜ |
| 2016 | `{16.x.x}` | same as 2013 | ✅ import; export ⬜ |
| 2017 | `{17.x.x}`; Rodeo writes `{17.0.1}` | the header's model GUID at 0x38; a saved empty path string at 0x48; the stream at 0x4C. The persistent-ID preamble starts at version 17. Rodeo's default export: openskp's classic writer, from its blank v17 document (6,068 bytes) | ✅ import; 🟡 export (checked with Rodeo's reader only) |
| 2018 | `{18.x.x}` | the scene list may be compact (schema 12) | ✅ import; export ⬜ |
| 2019 | `{19.x.x}` | a line-style list from this version on | ✅ import; export ⬜ |
| 2020 | `{20.x.x}` | last classic stream (`gondola_v20.skp` is `{20.1.235}`) | ✅ import; export ⬜ |
| 2021 | `{21.x.x}` | the container becomes a ZIP with model.dat as its last entry, under the same UTF-16 header; meta/meta.dat holds the model revision (8) and units | ✅ import (SketchUp's testup-2 files); export ⬜ |
| 2022 | `{22.x.x}` | the zip layout with model revision 13 (skpwright) | 🟡 import read (one file, testup-2 `skp-vff-soft-block.skp` {22.0.0}); no skpwright file; export ⬜ |
| 2023 | `{23.x.x}` | the zip layout; one file found (openskp's `openskptestcube_1_2023.skp`, {23.1.315}) | 🟡 import read (one file); export ⬜ |
| 2024 | `{24.x.x}` | model revision 14 | ✅ import; export ⬜ |
| 2025 | `{25.x.x}`; Rodeo writes `{25.0.571}` | model revision 17 (the revision 2026 also saves). Rodeo's export uses openskp's createVff writer, from its SketchUp 2025 blank template; soft and smooth flags are set per edge through the writer's editor | ✅ import; ✅ export (VERSIONS), though no file has been opened in SketchUp itself |
| 2026 | `{26.x.x}` (`{26.2.0}` in the web app) | model revision 17. skpwright's section 16 calls it "the 2026 container"; the difference from 2025 is not read here | ✅ import; export ⬜ |
| 2027 | `{27.x.x}` (`{27.0.267}`) | model revision 18, the highest SketchUp 2027 opens (revisions 19 and up are refused) | ✅ import; export ⬜ |

## Ledger

Code: `web/src/import/skp.ts` (the readModel call, the refusal and the import of every entity below), `web/src/export/skp.ts` (the writer calls), `web/src/convert/formats.ts` (the format entry).

### File header and version map

- [ ] 🟡 **MFC UTF-16 string header: FF FE FF, count, text** — all — Rodeo: reads (through openskp) — text "SketchUp Model"; count 255 takes a u16 length, 65535 a u32 length. openskp refuses a file without it; Rodeo turns the "bad header" or "magic" message into "it isn't a SketchUp file" by matching that text
- [ ] 🟡 **Braced version string `{x.y.z}`** — all — Rodeo: — — the second UTF-16 string; openskp takes the major number from the first 96 bytes with NULs stripped. Rodeo's import doesn't branch on it; its check reads it for labels
- [ ] 🟡 **Classic document prefix: model GUID, note string, CVersionMap declaration** — 3–2020 — Rodeo: — — after the version string: 16 bytes, the model GUID little-endian (uuid); a UTF-16 note string at +16; then the class declaration of CVersionMap. openskp reads all three in extractClassicDefaults
- [ ] 🟡 **Classic prefix defaults: units, start camera, Layer0 colour and visibility, fonts, style settings** — 3–2020 — Rodeo: — — openskp reads them when it opens a classic file (extractClassicDefaults) so a written copy keeps the file's own defaults. Model.units is null for classic files; the start camera reaches model.camera
- [ ] 🟡 **Classic class map (CVersionMap)** — 3–2020 — Rodeo: — — openskp's writer emits a list of about 60 class names with schema numbers (CArcCurve 3, CEdge 2, CFace 3, CLoop 1, CLayer 2, CMaterial 12, CComponentDefinition 10, CComponentInstance 5, CText 9, CTexture 6, CSketchUpModel 26 and so on), closed by "End-Of-Version-Map". The reader finds each class declaration by name and schema range (findClassDecl) rather than through the list
- [ ] 🟡 **Classic object references (MFC CArchive grammar)** — 3–2020 — Rodeo: — — u16 0 is null; u16 65535 declares a new class: u16 schema, u16 name length (at most 40), UTF-8 name, then the object; u16 with bit 0x8000 is a new object of the class in slot (tag and 0x7FFF); 65535 then u32 with bit 31 is a new class slot; any other u16 is a back-reference to an object slot. Slots are counted in allocation order
- [ ] 🟡 **Entity preamble: attributes reference and persistent ID** — 3–2020 — Rodeo: — — from version 4 on every entity starts with a CAttributeContainer reference; from version 17 (hasPid) it also has a mask byte and the entity's persistent ID bytes. openskp keeps both on Edge.persistentId, Face.persistentId and the like; Rodeo doesn't use them
- [ ] 🟡 **Drawbase: material, hidden, soft, smooth, layer** — 3–2020 — Rodeo: reads (through openskp's Edge, Face and Instance fields) — 5 bytes before version 4, 7 at version 4, 8 from 5: material u16, hidden at byte 2, soft at byte 5, smooth at byte 6, then the layer as a CLayer object or a u16 slot (0 is Layer0). Rodeo uses hidden, soft and smooth (through isDrawableEdge) and the layer names
- [ ] 🟡 **VFF ZIP container** — 2021–2027 — Rodeo: reads, writes (through openskp) — entries: model.dat (must be last on write), meta/meta.dat, meta/model_thumbnail.png, meta/preview_thumbnail.png, materials/FOLDER/material.xml with its image, styles/FOLDER/style.xml. openskp checks an integrity word computed from each entry's CRC32 (odd entries offset by 42) and writes it on export
- [ ] 🟡 **VFF model.dat TLV records (u16 tag, u32 length, payload)** — 2021 on — Rodeo: reads, writes (through openskp) — openskp's container set (CONTAINER_TAGS) holds 41 tags whose children it walks, among them the entity wrappers 7C15, 6419, C409, B80B, AC0D, 8C3C, 9013, 5C44, 6942 and 6C42; the other container tags are walked without their contents named here. Its header resolver handles 32-bit length wrap (TLV_WRAP)
- [ ] 🟡 **Meta: model units** — 2021 on — Rodeo: — — meta/meta.dat holds a wrapper 0x0064 whose child 0x006D is the units string as UTF-8 (for example "Millimeter"); openskp's readMetaUnits returns it as model.units. Rodeo ignores it and reads every coordinate as inches (see the next line)
- [ ] 🟡 **Units assumed as inches** — all — Rodeo: reads, writes — import frame is mm 25.4, z up, "as SketchUp keeps every model"; export writes inches. The units string from meta.dat isn't read. SketchUp keeps coordinates in inches whatever the display units, so the string shouldn't move geometry; four 2025 files say Millimeter (openskp Untitled.skp, SU_File.skp, testup-2 `DefinitionList_import_files_circle.skp`, `Face_SKEXT-3298.skp`) and read with extents of hundreds of inches, which is consistent but not proof. Not seen in SketchUp
- [ ] ⬜ **Model revision in meta/meta.dat** — 2021 on — Rodeo: — — revision 8 (2021), 13 (2022), 14 (2024), 17 (2025 and 2026), 18 (2027) per skpwright's support matrix; openskp does not expose or check the revision; Rodeo's export writes revision 17 for 2025
- [ ] ⬜ **Classic header fields: model GUID at 0x34 (2013 to 2016) or 0x38 (2017 on), saved empty path string at 0x48, stream at 0x4C** — 2013–2017 — Rodeo: — — the header offsets from openskp's notes (survey) and the prefix reader; Rodeo never reads them, and openskp's model does not carry the path

### Classic container (3 to 2020)

Code: none of its own. Rodeo gets the model from openskp's parseSkp (`web/src/import/skp.ts`, line 59).

- [ ] 🟡 **Classic walk: material and layer anchors, then the root entity list** — 3–2020 — Rodeo: reads (count) — openskp finds the first CMaterial or CLayer record (CMATERIAL and CLAYER patterns), reads the material count, and walks the root entities through the class readers (READERS). It counts root records it can't read in unreadRootEntities; Rodeo counts them as "root entity it couldn't read" in the skipped list, so a model that lost geometry says so (skpwright's v3 to v5 box files each show four unread records)
- [ ] ⬜ **Classic records with no reader** — 3–2020 — Rodeo: — — CPolyline3d, CDefinitionList, CDimensionRadial, CShadowInfo, CRelationshipMap, CSketchCS and the other classes in the class map that openskp's READERS table lacks; openskp skips them. Only the names are known here

### Geometry

Code: `web/src/import/skp.ts` (`geometryOf`, `chains`, `cut`, `placed`), `web/src/export/skp.ts` (`writeNode`, `meshFace`, `joined`, `healed`, `outline`, `simplify`, `writeChains`, `chainsOf`)

- [ ] 🟡 **CVertex: x, y, z** — 3–2020 (classic: 3 f64 after the preamble) — Rodeo: reads, writes — read: x, y, z by vertex id, in inches; export welds corners at 1e-5 mm (`WELD` 1e5 steps a mm). Attributes and persistent ID on a vertex are unused
- [ ] 🟡 **VFF vertex C409 (C509: 24-byte payload, three f64)** — 2021 on — Rodeo: reads (through openskp's vertices map) — the entity ID comes from the entity's own ID container; the C509 payload is x, y, z
- [ ] 🟡 **CEdge: two ends, curve reference, drawbase** — 3–2020 — Rodeo: reads, writes — openskp reads the two CVertex references and a curve reference (which must be a CCurve or CArcCurve), and exposes Edge.curveId. Rodeo uses the ends and isDrawableEdge (soft, smooth and hidden edges are left out as SketchUp doesn't show them). Export sets soft and smooth on edges between faces less than 20° apart, through the 2017 writer's drawbase hook or the 2025 writer's addEdge flags (6, plus 8 soft and 16 smooth)
- [ ] 🟡 **VFF edge B80B: ends (B90B, BA0B as varints), flags (D007 > D307), layer (D207), curve ID (BB0B)** — 2021 on — Rodeo: reads, writes — read: the two ends and, through openskp's Edge, hidden, soft and smooth; the layer and curve ID are openskp's and unused by Rodeo
- [ ] 🟡 **CEdgeUse (sense byte, parent loop)** — 3–2020 — Rodeo: reads — openskp reads the CEdge reference, a sense byte, and the parent loop pointer, which must be the current loop (else it raises a parse error); Rodeo reads orientation (1 runs from v1, else from v2)
- [ ] 🟡 **VFF coedge A00F in loop 9411 (0F A1 edge ID, 0F A2 orientation)** — 2021 on — Rodeo: reads — orientation 0 becomes +1 and any other value -1 in openskp's Face.loops; Rodeo's rule (1 from v1, else from v2) follows from it
- [ ] 🟡 **CLoop (uses until a zero tag)** — 3–2020 — Rodeo: reads — openskp reads CEdgeUse objects until a u16 0, in the file's order; Rodeo assumes the outer loop comes first
- [ ] 🟡 **CFace: plane (4 f64), loops, back material u16, drawbase (front material, layer)** — 3–2020 — Rodeo: reads, writes — read: front material, else back material ("a face turned the wrong way is often painted on its back"), else the instance's paint; a hidden face is skipped and counted; a face with no usable loop is skipped as "bad face". Export: untextured faces get a back material too, textured faces get their UV pins. The plane is read by openskp and Rodeo takes Face.normal instead
- [ ] 🟡 **VFF face AC0D (normal AD0D, loops AE0D, front material D107, layer D207, UV DC05, flags D307, attribute dictionary DD05)** — 2021 on — Rodeo: reads, writes — the same use as the classic face; openskp's extra fields (layer, attribute dictionary) are unused by Rodeo. Rodeo doesn't read the face's own layer; the import comment says so
- [ ] 🟡 **Face hidden flag and face layer** — 3–2020 and 2021 on — Rodeo: reads (hidden, layer) — Face.hidden drives the count of hidden faces. Face.layer (the face's own tag, not Layer0) is read, so a face on a tag of its own comes in on it and round-trips; a face on Layer0 takes its object's tag
- [ ] 🟡 **Face UV mapping: uvTransform and uvTransformBack (classic CFaceTextureCoords; VFF DC05 blocks 1027, 1127, 1227, 1327, 1527)** — 3–2020 and 2021 on — Rodeo: reads, writes — openskp gives a 9-number row-major matrix per side (classic front 0..8, back 12..20) plus pins. Rodeo passes the front or back matrix to computeFaceUv; export writes three pins per face (`pins`, measured in SketchUp's frame by openskp 1.8)
- [ ] 🟡 **Projected texture flags (uvProjected, uvProjectedBack; classic FTC flag value 2)** — 3–2020 and 2021 on — Rodeo: — — openskp reads whether a face's texture is projected (Add Location terrain drape) and its UVs run in the projection plane. Rodeo's projected-texture rule (plane at tile size) ignores the flag
- [ ] 🟡 **Projected texture on no mapping (plane at the tile size)** — all — Rodeo: reads, writes — read: the face's plane at the material's tile size (1 inch when the width is unknown); export: the image projected along the face's main axis at the tile size, or 1000 mm when the image size is not known (`DEFAULT_IMAGE_MM`)
- [ ] 🟡 **CCurve (classic: a flag byte and a count; VFF curve ID 384A)** — 3–2020 and 2021 on — Rodeo: — — openskp reads the curve record and, through Edge.curveId, groups the straight edges of one curve. Rodeo reads the straight edges one by one, so a curved edge comes in as straight segments, except a loose curve that is an arc (next line)
- [ ] 🟡 **CArcCurve and arc curves (classic 14 f64 after a 5-byte skip; VFF 2C4C with 384A ID and 2D4C 128-byte payload)** — 3–2020 and 2021 on — Rodeo: reads (loose arcs lying flat on the ground), writes (2D arcs and circles as true arcs) — openskp decodes center, normal, xAxis, yAxis, start and end angles, radius and isFullCircle into Definition.arcs. Rodeo reads an arc whose shown edges are all loose and on its circle as an arc where it lies flat at z zero (centre, radius, start and sweep in degrees); an arc in a face's edge, tilted, elevated or in a symbol comes in as its straight edges. The export writes each 2D circle or arc of the design layers as addArc (a whole turn too), with as many edges as the straight edges it replaces (so the edges hold to ARC_TOL); 3D arcs still come as straight edges
- [ ] 🟡 **Loose edges as 3D polylines** — all — Rodeo: reads, writes — read: loose drawable edges joined end to end into runs (`chains`), a loop back to its start, cut at 60,000 points (a 16-bit count). Export: addPolyline, closed for a ring. openskp has no polyline record of its own; CPolyline3d has no reader (see the classic line above)

### Components, groups and images

Code: `web/src/import/skp.ts` (`fill`, `symbolOf`, `takesPaint`, `levelsOf`), `web/src/export/skp.ts` (`writeSkp`, `define`, `write`, `instanceOptions`)

- [ ] 🟡 **Classic CComponentDefinition: layers, entity list, relationships, GUID, name, thumbnail, behaviour, is-group flag** — 3–2020 — Rodeo: reads (symbols, faces, edges, vertices, instances, guides) — openskp reads the layer list, the entity list (readEntityList), the relationship list, the 16-byte GUID, the name, and the tail with the behaviour byte and the is-group flag (1 for groups). Rodeo uses name, is-group and the entities; GUID is unused
- [ ] 🟡 **VFF definition 7C15: GUID (7D15), name (7E15, UTF-8), kind (8315: 1 group, 2 image)** — 2021 on — Rodeo: reads — isGroup and isImage come from the kind; openskp's guid and name are read by Rodeo for the name only
- [ ] 🟡 **Component behaviour: faces camera and shadows face sun (classic CComponentBehavior; VFF 581B with 5D1B and 5E1B)** — 3–2020 and 2021 on — Rodeo: — — openskp reads both bits into Definition.alwaysFacesCamera and shadowsFaceSun. Rodeo ignores them, so a camera-facing component is drawn as a fixed object
- [ ] 🟡 **Instance placement: matrix (12 row-major values, 13th a scale, or 16 column-major), layer, paint, hidden, name** — all — Rodeo: reads, writes — read: refIdx, matrix, name (dropped when it repeats the component's), layer as the tag, materialId as the paint, hidden (faces counted). Export: addInstance with the 3x3 matrix, translation, name and tag. openskp's Instance.properties (dynamic attributes, classic) and layer resolution are unused
- [ ] 🟡 **Classic CComponentInstance and CGroup** — 3–2020 — Rodeo: reads — readInstance: drawbase, definition reference, 13 f64, name (from version 5), GUID (16 bytes from version 14); CGroup is the same with is_group. Rodeo uses the transform, name, drawbase and definition; GUID unused
- [ ] 🟡 **VFF instance 6419 (guid 6819, definition index 6719, name 6519, material 6619, D007 drawbase)** — 2021 on — Rodeo: reads, writes — the instance ID fields openskp reads; Rodeo uses the definition index, name, material and drawbase
- [ ] 🟡 **Instance GUID (classic from version 14; VFF 6819)** — 2014 on — Rodeo: — — openskp reads it into Instance.guid; Rodeo doesn't use it
- [ ] 🟡 **Groups (VFF definition kind 1; classic CGroup)** — all — Rodeo: reads, writes — read: a group becomes a group of its contents placed, named and tagged; export: a definition with isGroup for each group inside an object or symbol, and addGroup for each top-level object (its name, else its type name such as "Extrude" or "3d polygon") and for each design layer's 2D linework ("<layer> 2D")
- [ ] 🟡 **Image: classic CImage (drawbase, definition, 12 f64 transform, one f64, path, 16-byte GUID); VFF definition kind 2 placed in 9013 > 401F** — 3–2020 and 2021 on — Rodeo: reads — read: an isImage definition becomes a group holding its textured face, lifted 1 mm along the normal (`IMAGE_LIFT`). openskp's image transform, path and GUID are unused. Export writes no image record; the textured faces stand in

### Materials and textures

Code: `web/src/import/skp.ts` (`textureOf`, `partFor`), `web/src/export/skp.ts` (the materials loop, `lookKey`, `imageKind`)

- [ ] 🟡 **Classic CMaterial: name, texture flag, colour (RGBA) and opacity, use-opacity, texture block** — 3–2020 — Rodeo: reads, writes — read: colour r, g, b (÷255), transparency as opacity below 1, name; export: addMaterial with "#rrggbb" or the name with an opacity percentage, numbered on repeats (`namer`)
- [ ] 🟡 **VFF material (materials/FOLDER/material.xml with colour, transparency, texture size, colorized, colorize type)** — 2021 on — Rodeo: reads, writes — openskp's Material carries the same fields; Rodeo uses colour, transparency, texture and the colorize fields
- [ ] 🟡 **Colorize: colorized and colorizeType (1 tint, other values shift)** — all — Rodeo: reads — the texture's colour is kept with the colorize type. Export writes a texture material with no colorize setting
- [ ] 🟡 **Texture image: filename, width, height, data (PNG or JPEG), avgColor** — all — Rodeo: reads, writes — read: the image bytes, sniffed as PNG or JPEG, and width as the applied size (1 inch when unknown); the texture's height and avgColor are unused. Other image formats are counted as "texture image not in PNG or JPEG" and their faces keep the material colour. Export: PNG and JPEG only (`imageKind`), applied size from the texture's size in mm (or 1000 mm), height from the pixel aspect; others counted as texturesLeftOut
- [ ] 🟡 **Classic CTexture (version 6) and CDib (subtype, length, data)** — 3–2020 — Rodeo: — — openskp reads the texture's DIB and width and height; Rodeo gets the same texture through Material.texture
- [ ] 🟡 **Style-level colours: faceFrontColor, faceBackColor (classic from SketchUp 4; VFF from the rendering options), colorByTag (the "Color by Tag" style setting)** — 4 on — Rodeo: reads (front colour; the back colour and colorByTag unused) — openskp reads what SketchUp shows for unpainted faces and whether tags colour the model. Rodeo gives an unpainted face the file's front colour (openskp's writer gives 242 grey), where the file gives one; the back colour is not read
- [ ] ⬜ **Texture formats other than PNG and JPEG** — all — Rodeo: — — openskp's Texture.data is whatever the file holds; no other format is seen in files here

### Tags (layers) and tag folders

Code: `web/src/import/skp.ts` (`hiddenTags`, `guideTag`, `UNTAGGED`), `web/src/export/skp.ts` (`tagOf`, `tagName`)

- [ ] 🟡 **Classic CLayer: name, colour, hidden byte, line style, texture block** — 3–2020 — Rodeo: reads, writes — read: name and hidden (a hidden tag's objects come in as a hidden class; its name is listed in hiddenTags). openskp also reads Layer.color and Layer.lineStyle, which Rodeo doesn't use. Layer0 is untagged. Export: addLayer(name, {hidden}) for each class with objects; None is no tag
- [ ] 🟡 **VFF layer 8C3C (name 8D3C, id DC05, hidden 8E3C, material block 8F3C, style 913C)** — 2021 on — Rodeo: reads, writes — read: name and hidden as above. Rodeo doesn't use the colour or line style
- [ ] 🟡 **Tag folders (VFF folder name CC32 inside C832 inside 8F3C)** — 2021 on — Rodeo: — — openskp maps each folder name to its layer (layerFolderToName) inside the reader, but SkpModel.layers has no folder field, so the folder never reaches Rodeo. The folder tree is not in the output
- [ ] 🟡 **Layer colour (Layer.color) and line style (Layer.lineStyle; VFF 0802 line-style list, 7640 entries)** — 3–2020 and 2021 on — Rodeo: — — openskp reads both; Rodeo ignores them, so SketchUp's tag colours and dash styles don't come in

### Scenes, cameras and styles

Code: `web/src/import/skp.ts` (`count("scene", model.pages.length)`)

- [ ] 🟡 **Scenes (VFF list 28000, scene 28001, selected 28002, page record 29000, capture flags 29001, camera head 28500; classic page list, readPageList)** — 3–2020 and 2021 on — Rodeo: reads (as named views; a scene without an eye is counted "scene without a view") — openskp decodes each scene's name, eye, target, up, fov, parallel, orthoHeight, hidden layers and entities, selected, and captureFlags with named use bits. Rodeo makes each scene with an eye and target a named view (skpViews.ts, in millimetres, z up; the field of view is taken as the angle across the window, and the window as 4 by 3, neither given by the file); hidden layers and the capture flags are not read
- [ ] 🟡 **Model camera: classic document prefix camera, VFF 34BC inside FA01** — 3–2020 and 2021 on — Rodeo: reads (a named view "Model view") — openskp exposes model.camera (eye, target, up, fov, parallel, orthoHeight). Rodeo makes it a named view. Classic CCamera records inside entities skip their bytes (137 raw plus a string)
- [ ] 🟡 **Styles (VFF styles/FOLDER/style.xml with sty:item entries; classic CSkpStyle; CRenderingOptions version 36)** — 3–2020 and 2021 on — Rodeo: — — openskp decodes Style (name, description, front and back colour, items, folder, active, modified) and the rendering options. Rodeo's export writes its own edge flags and no style
- [ ] ⬜ **Geolocation and shadow settings (classic CShadowInfo version 7: shadow time, daylight savings, city, country, longitude, latitude, time-zone offset, north angle and direction, light and dark percentages, use-sun)** — 3–2020 — Rodeo: — — openskp reads them (extractClassicDefaults) and writes them back as defaults, but parseSkp's SkpModel does not expose them. VFF's shadow longitude and latitude (decimal tags 26005 and 26006) are written as defaults; no VFF reader for them was found

### Dimensions, text, sections and guides

Code: `web/src/import/skp.ts` (`fill`, `count`), `web/src/export/skp.ts` (the 2D loci loop, `textsLeftOut`)

- [ ] 🟡 **Linear dimensions (classic CDimensionLinear version 6; VFF text 22001, connection 22004, normal 5BCF, plane X 5BD0)** — 3–2020 and 2021 on — Rodeo: — (counted) — openskp gives a, b, offset, planeX, normal, offsetVector, text, layer and paint, on root.dimensions and Definition.dimensions (model.dimensions keeps the 2021 world-space copy). Rodeo counts the definitions' dimensions as "dimension" and skips them; the model-level list is not counted, so nothing counts twice. Export writes none
- [ ] ⬜ **Radial dimensions (classic CDimensionRadial version 2)** — 3–2020 — Rodeo: — — in openskp's class map with no reader; skipped
- [ ] 🟡 **Text (classic CText version 9 with CSkFont; VFF text 22001 and connection 22004)** — 3–2020 and 2021 on — Rodeo: reads (text, anchor point, pushpin leader and colour, as 2D text) — openskp decodes TextEntity: text, point, labelPoint, leader, screenPosition, leaderType, arrowType, displayLeader, materialId. Rodeo puts the text at its label (the anchor plus a pushpin leader), draws the leader as a line from the anchor, and sets it 12 points on paper (the file's size is not in openskp's typings). Texts lie flat in plan, so their elevation is dropped; a view-based leader (leaderType 1) or a screen text (leaderType 0) is placed at its anchor, its leader not drawn; a text inside a component is counted "text" and left out (a symbol holds no 2D objects); hidden ones are counted "hidden text"
- [ ] 🟡 **Fonts (classic CSkFont; VFF font records)** — 3–2020 and 2021 on — Rodeo: — — openskp reads font name, point size and flags for texts and dimensions; but its public TextEntity has no font, so a text's own size is not read (12 points is used). Dimension fonts are on the dimension line, unused
- [ ] 🟡 **Section planes (classic CSectionPlane; VFF 5C44 with plane 5D44, name 5E44, symbol 5F44, flags D307, layer D207)** — 3–2020 and 2021 on — Rodeo: — (counted) — openskp gives plane (4 numbers), name, label, hidden and layer. Rodeo counts them as "section plane" and skips them; export writes none
- [ ] 🟡 **Construction lines (classic CConstructionLine; VFF 6942 with body 6A42: point, direction, start and end distances, flags D307, layer D207)** — 3–2020 and 2021 on — Rodeo: reads — read: a line with both ends comes in on its own tag, else on Guides (guideTag); an endless guide (a distance of 1e20 or more) is counted as "endless guide line"; a hidden one is counted as "hidden guide". Export writes no guide line
- [ ] 🟡 **Construction points (classic CConstructionPoint; VFF 6C42 with position 6D42, flags D307, layer D207)** — 3–2020 and 2021 on — Rodeo: reads, writes — read: a point on its own tag, else Guides; hidden points counted. Export: addConstructionPoint for 3D loci (on their class's tag) and 2D loci (at their layer's elevation, on their class's tag), so they come back on their tag as openskp's writer's GuideOptions.layer takes it

### Attributes and identities

- [ ] 🟡 **Attribute dictionaries (classic CAttributeContainer and CAttributeNamed; VFF attribute block DD05 and typed values)** — 3–2020 and 2021 on — Rodeo: — — openskp reads named dictionaries on the model, each definition, entity, layer, material and style, with typed values (typedAttributeDictionaries). Rodeo doesn't read them, and export writes none
- [ ] 🟡 **Dynamic component properties (classic dynamic_attributes dictionary on an instance; Instance.properties)** — 3–2020 — Rodeo: — — openskp reads the classic dynamic attributes into Instance.properties; the VFF reader leaves them to scene baking. Rodeo ignores them
- [ ] 🟡 **Persistent IDs and instance GUIDs** — 3–2020 (pid from 17) and 2021 on — Rodeo: — — Edge.persistentId, Face.persistentId, Instance.guid and Definition.guid are in openskp's model. Rodeo doesn't use them

### Thumbnail, preview and document options

- [ ] 🟡 **Thumbnail (VFF meta/model_thumbnail.png preferred over meta/preview_thumbnail.png; classic CThumbnail with a CDib)** — all — Rodeo: — — openskp's extractThumbnail returns the PNG or DIB with its size and the source name. The preview has SketchUp's axis lines drawn in; the model thumbnail doesn't. Rodeo doesn't use either
- [ ] 🟡 **Units string (VFF meta/meta.dat, wrapper 0x0064 with child 0x006D, UTF-8 such as "Millimeter")** — 2021 on — Rodeo: — — openskp returns it as model.units. Classic files have no such record and give null. Rodeo assumes inches (see Units above)
- [ ] 🟡 **Document options: faceFrontColor, faceBackColor, colorByTag, unreadRootEntities** — all — Rodeo: reads (faceFrontColor for unpainted faces; unreadRootEntities as a count) — openskp reports the model's front and back face colours, the Color by Tag setting, and how many classic root entities it could not read. Rodeo reads the front colour and the unread count; the back colour and colorByTag are not used
- [ ] ⬜ **CRelationship (two entity references, classic) and CRelationshipMap** — 3–2020 — Rodeo: — — openskp reads each relationship into its own object and then drops them; SkpModel has no field for them

## Open questions

- **A SketchUp 2021 Live Component file is refused.** SketchUp's own test file `LiveComponent.skp` (testup-2, `tests/SketchUp Ruby API/misc test files`, header `{21.0.0}`, MIT) fails in openskp 1.8.0's classic-format path with "implausible definition count": after the definition list's `CLayer` anchor the next u32 is past a million, and neither of openskp's SketchUp 2020 filler retries finds the list. A Live Component (2021 on) likely adds a block there that the parser does not expect. The fix belongs in openskp (report it upstream with the public file); 29 of the 33 other testup-2 files read. Found 2026-12-06 by the public-file hunt.
- **openskp's source was not in this worktree on the first pass.** The 1.8.0 package in the adoring-sammet worktree was read for this version of the page. Its typings and code are the authority here; the other worktrees' copies should be the same 1.8.0 package, but that was not compared.
- **Units.** The importer assumes inches, as SketchUp stores them. meta.dat's units string is read by openskp as model.units and isn't used. Classic files give null. Whether any file gives a wrong scale is untested.
- **Versions not opened in SketchUp.** The 2017 export is classic and openskp-written; SketchUp 2013 to 2016 and 2018 to 2020 are untested (VERSIONS ticks them ⬜ for export). The 2025 export has never been opened in SketchUp (commit `0553779b`); whether SketchUp 2021 to 2024 open it is untested.
- **2022 and 2023.** One file each now reads (testup-2 {22.0.0}; openskp's {23.1.315} fixture). Neither has been checked in SketchUp, and skpwright has no file for them.
- **Wild SketchUp 5.** openskp's TypeScript reader failed a real `{5.0.262}` file (issue #284, survey). Rodeo's import of that file is not known.
- **The 2026 container.** skpwright's section 16 describes "the 2026 container" with model revision 17. Whether it differs from the 2025 zip layout beyond the marker is not read here.
- **Things openskp reads but the model drops, or doesn't read.** Radial dimensions, CDefinitionList and CPolyline3d have no reader; CShadowInfo data, relationships and tag folders are decoded and dropped before the model. Whether a file holds a tag folder tree or a radial dimension is untested.
- **Outer loop first.** Rodeo treats the first loop as the outer one (`cut` and the export's `outline`). openskp's order is taken as the file's.
- **Instance matrix, 13th value.** openskp's classic instance has 13 values; Rodeo reads a non-zero 13th as an overall scale (`affine`), zero or non-finite as 1. The zero case is a guess.
- **Elevated and tilted arcs stay lines.** The tree's 2D objects lie flat in plan, so an arc comes in as an arc only on the ground (z zero, flat). A true 3D arc needs an arc in the 3D tree, which Rodeo's tree does not have.
- **Text size is a guess.** openskp's TextEntity has no font, so every text is 12 points on paper. The file's own size is in CSkFont, which openskp reads but does not expose; an upstream change would fix it.
- **Texts in components are left out.** A symbol's 2D objects are not placed by an instance, so a text in a component is counted "text". Needs symbol shapes in meshImport.
- **Camera field of view.** Taken as the angle up the window's height, which is how SketchUp measures it unless a camera's aspect ratio is fixed (its Ruby API's `Camera#fov_is_height?`, SketchUp 2015 on; where a scene keeps that flag or its aspect ratio is not found). The window is taken as 4 by 3, which the file as openskp reads it doesn't give. Not checked against SketchUp's own view.
- **Written arcs close to a millionth of an inch.** openskp's writer's arc ends are not welded to its start, so an arc read back is an open run of points. The check allows the float difference.

## Next

1. Elevated and tilted arcs as true 3D arcs: needs an arc kind in the 3D tree (moves the CArcCurve line; the tree has no arc today).
2. Dimensions: map linear dimensions (`Definition.dimensions` and `root.dimensions`: a, b, offset, text) to a dimension kind in the tree, which Rodeo doesn't have yet (moves the linear dimensions line from `Rodeo: —`).
3. Section planes as Rodeo markers (moves the section plane line from `Rodeo: —` to `Rodeo: reads`); needs a tree kind for them.
4. Texts inside components: meshImport needs symbol-level 2D objects placed by the instance (moves the text line's "left out" case).
5. Text size from the file: openskp would need to expose CSkFont's point size on TextEntity (moves the fonts line).
6. Check the scene camera's field of view and window shape in SketchUp 2024 or 2027 (moves the scenes and model camera lines from 🟡 to ✅ only when checked).
