# Vectorworks objects (.vwx)

The drawable and attached parts of a Vectorworks drawing: each object's record body (lines, polygons, text, groups, symbols, walls, slabs, meshes, solids, viewports), the data records and parametric plug-in objects hung on them, and the fills, textures, worksheets and scripts kept beside them. The container, record stream, name table, layers, classes and resources are on [vwx.md](vwx.md). Solids are kept as Parasolid bodies, decoded by [x_t.md](x_t.md) when the edges don't make the faces. Byte offsets below are from the start of a record (the 0x50-byte header is included) unless a line says "body".

| | |
|---|---|
| Kind | program |
| Extensions | `.vwx` |
| File and versions | [vwx.md](vwx.md) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#vectorworks-vwx-mcd) has the import/export tick for every version |
| Byte notes | [FORMAT.md](../../FORMAT.md) §4 (object types, text, attributes, coordinates) and §7 (viewports, 3D, plug-ins, worksheets, records, data visualisations, Spaces, Marionette, scripts); this page is their object half |
| Rodeo code | read: `web/src/core/model.ts`, `model3d.ts`, `geometry.ts`, `params.ts`, `texmap.ts`, `texcoords.ts`, `worksheet.ts`, `worksheetDb.ts`, `worksheetItems.ts`, `worksheetLive.ts`, `dataviz.ts`, `marionette.ts`, `docScripts.ts`, `wallBreaks.ts`, `wallInserts.ts`, `wallProfile.ts`, `wallCutPlan.ts`, `wallCut3d.ts`, `markers.ts`, `lightingDevice.ts`, `viewObjects.ts`, `layerView.ts`, `objectIndex.ts`, `parasolid.ts`, `csg.ts`, `faces3d.ts`, `web/src/features/landmark/`, `web/src/features/theatre/`; write: `web/src/core/encode.ts`, `edit.ts`, `worksheetNew.ts`, `viewObjects.ts`, `web/src/app/createRoof.ts`; year conversion: `web/src/core/yearExport.ts` |
| Checks | `web/src/core/vwxMeasure.check.ts` (sweep angles, mesh words; `ROSETTA_DIR` walks the corpus), `web/src/core/vwxHatch.check.ts` (hatch lines and the pattern table; `ROSETTA_DIR` checks them against the DWG export of resource.hatch.placed), `web/src/core/dimension63.check.ts` (dimension points against the DWG exports; `ROSETTA_DIR`), `web/src/core/simpleStair.check.ts`, `column2.check.ts` (stair and column solids against the STL exports; `ROSETTA_DIR` reads the saves), `web/src/core/wallBreaks.check.ts`, `wallInserts.check.ts`, `wallCut3d.check.ts`, `wallCutPlan.check.ts`, `wallProfile.check.ts`, `wallHole.check.ts`, `texmap.check.ts`, `texcoords.check.ts`, `textureShaders.check.ts`, `textureEdit.check.ts`, `texturePartOfFace.check.ts`, `dataviz.check.ts`, `marionette.check.ts`, `docScripts.check.ts`, `lightingDevice.check.ts`, `worksheetDb.check.ts`, `worksheetItems.check.ts`, `worksheetLive.check.ts`, `worksheetNew.check.ts`, `oval.check.ts`, `parasolid.check.ts`, `viewportCopy.check.ts`, `builtins3d.check.ts`, `builtinViewObjects.check.ts`, `symbolModel3dOpen.check.ts`, `objectIndex.check.ts`, `yearExport.check.ts`, `legacyShapes.check.ts`, `legacyEarly.check.ts`, `legacyLate.check.ts`, `legacyMid.check.ts`, `web/src/features/landmark/landmark.check.ts` |
| References | [vectorworks-dll docs/FORMAT.md](https://github.com/OpenAEC-Foundation/vectorworks-dll/blob/main/docs/FORMAT.md) (clean-room notes, licence not checked here); [vwx-export docs/format](https://github.com/lkraider/vwx-export/tree/main/docs/format); Vectorworks' public SDK header `RenderOptionsValues.h` and scripting reference (github.com/VectorworksDeveloper/SDKExamples, github.com/Vectorworks/developer-scripting), for texture part and selector numbers; cadmpeg-xt in `web/vendor/` for Parasolid bodies; GDTF (DIN SPEC 15800) and Lightwright for lighting devices, outside references only |
| Test files | public: [lkraider/vwx-rosetta](https://github.com/lkraider/vwx-rosetta) (2027 drawings saved by 2022 to 2026 for comparison), and the 2023 to 2026 Vectorworks demo drawings named in FORMAT.md. A private sample is never named here |
| Last swept | 2026-12-07 against `f87cc8d5` |

## Versions

Object layouts that are known to change between years. The import/export ticks are in docs/VERSIONS.md. Export of an older layout is written only for 2023 to 2026 (`VWX_EXPORT_YEARS` in `yearExport.ts`).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 2013 | `VW18`, format 175 | Narrow records: u32 sizes and pointers; drawn objects have no u32 material slot (record +0x88 absent, everything after it 4 bytes earlier); text has no 16-byte point sizes; groups and plug-ins 12 bytes shorter before their 3D box (`legacyShapes.ts`, `legacyDoc.ts`) | 🟡 2D objects converted from one 2013 file (8,602 records); no plug-in, body or 3D seen |
| 2014 to 2015 | `VW19`, `VW20` (no format number seen) | Read as 2016's layout (commit `c2689997`, 2026-11-20); no file of either year seen | ❔ unknown: no file seen |
| 2016 | `VW21`, format 186 | Pointers u64; containers (layers, groups, plug-ins, symbol definitions, lists 54 and 57) 8 bytes longer; classes 76 bytes (`legacyMid.ts`) | 🟡 three files, 422 records; 2D, extrudes and sweeps |
| 2017 | `VW22`, format 191 | 0x48-byte header to the GUID; bodies converted to the 2021 layout record for record (`legacyLate.ts`, one 2022 export of a 2017 save) | 🟡 reads; worksheets, record data, images and textures are left out |
| 2018 and 2019 | `VW23`, format 195; `VW24`, format 199 | Uncompressed u64 records; drawn objects have no u32 material slot (the 2021 layout has it); text is UTF-16 throughout with its point sizes in a different place; 3D polygons have their corner count before the 3D box; hatches have their line count and ground colour the other way round (`legacyEarly.ts`) | 🟡 objects converted and read; plug-ins and walls of these years not seen |
| 2020 | `VW25`, no format number seen | unknown: no file seen | ❔ unknown |
| 2021 | `VW26`, format 210 | The base layout the 2017 and 2018 converters are checked against (`legacyLate.ts`) | 🟡 reads |
| 2022 | `VW27`, format 214 | Wall break blocks: cap 409, half and peak 401, symbol 413 + 84 a component, wall component record 82 + 284 (`wallBreaks.ts`) | 🟡 walls read by the 2022 block sizes; one 2022 house reported |
| 2023 | `VW28`, format 217 | Wall break caps 607 bytes (603 + 4, u32 at +20 0), one-component symbol 699 (694 + 4 + u32 1), half and peak not seen; component record 82 + 294 a component; wall, slab and roof style settings (102, 107, 127) change; plug-in and symbol parameter fields carry a u32 B (`yearExport.ts`); 2026-12-07: the corpus's caps are 603 + 4 with the u32 at +20 0, where FORMAT.md's 602 + 4 + 1 has it 1: the same 607 bytes, so in a 2023 cap that u32 does not count bytes (open; table below) | 🟡 reads; the four 2023 wall cases walk under the 2023 table; export (export 🟡) |
| 2024 | `VW29`, format 220 | Wall breaks 607, 599, 611 + 88; viewport list 4 bytes further on (+0x33c); plug-in and symbol B becomes a u64 and a fourth flag byte sits in front of their fields (+0x128); Space format grows to 376 fields, eleven of them change type | 🟡 reads; export 🟡 |
| 2025 | `VW30`, format 223 | Viewport list 18 bytes further on (+0x34e); layer entries grow 18 bytes before their elevation; Space format 377 fields; materials (19) lose a u16 before a text (`UNDETERMINED` in `yearExport.ts`) | 🟡 reads; export 🟡 |
| 2026 | `VW31`, format 228 | Wall break component blocks 84 + 296; viewport list 6 bytes further on (+0x354); plug-in and symbol fields as u64 B, u8 C, u8 A and f64 D; seven flag bytes on plug-ins; new dataviz keyword 0x0348 | 🟡 reads; export 🟡 |
| 2027 | `VW32`, format 232 | Plug-in and symbol fields reordered (A and D first); wall style settings 4 bytes longer at +0x28; wall breaks: caps 611 (607 + 4), one-component symbol 731 (699 + 4 + u32 28, the block's own name), half 603 (599 + 4, one seen), component record 84 + 296 a component (table below) | 🟡 reads; the seven 2027 wall cases walk under the 2027 table; export not offered |

Wall break sizes measured in the public corpus (2026-12-07, `vwx-rosetta`; the walls are in the 2023 saves and the 2027 sources, and the 2022, 2024, 2025 and 2026 saves hold no wall):

| Year | Walls (file: walls) | Type-69 child, bytes | Cap block | Symbol, one component | Half and peak | Solver (`solveBreakSizes`, per file and pooled by year) |
|---|---|---|---|---|---|---|
| 2023 | `curtain_wall.straight` (1, no type-69), `wall.straight` (1), `wall.with_door_window` (1, two symbols), `resource.wall_style.named` (1, two components) | 376 (one component), 670 (two); 82 + 294 a component | 607 = 603 + 4, u32 at +20 0, in all 4 caps (every wall) | 699 = 694 + 4 + u32 1, both symbols of `with_door_window`; no two-component symbol in the corpus | none seen | null in every file (one type-69 length each, so no stride); null pooled (no three-break wall has a symbol, so the per-component size can't fit) |
| 2027 | `curtain_wall.straight` (1, none), `wall.curved` (1), `wall.joined_l_t` (3: an L and a T), `wall.straight` (1), `wall.with_door_window` (1, two symbols), `wall.with_door_window_plugins` (1, two symbols), `resource.wall_style.named` (1, two components) | 380 (one), 676 (two); 84 + 296 a component | 611 = 607 + 4, u32 0, in every cap | 731 = 699 + 4 + u32 28: the block holds its own name, "Wall Closure-1" (UTF-16, 28 bytes), so 699 is the base; no two-component symbol | half 603 = 599 + 4, u32 0: one, in `joined_l_t` wall 112 at 1750 of its line; no peak seen | null in every file (one length each); null pooled (only three-break wall is the half one) |
| 2022, 2024, 2025, 2026 | none: no wall in the four saves of each year (`annotation.viewport.sheet` only) | not measured | not measured | not measured | not measured | the 2022 to 2026 figures in the Versions table and the break-size line are not checked by any file |

The pooled type-69 lengths give the stride by hand: 2023's 376 and 670 are 82 + 294 a component, 2027's 380 and 676 are 84 + 296 (the 2026 row's 84 + 296 holds for 2027 too). Every break of the 11 wall files walks exactly under these: 10 breaks in 2023 and 23 in 2027 (33 in all, with the 2023 cap, symbol and 2027 half in the walk). The year table in `wallBreaks.ts` (`YEAR_BREAK_SIZES`) holds the 2023 and 2027 rows, with symbols for one component only; the fallback (`fallbackBreakSizes`) is used only when `solveBreakSizes` gives nothing and every wall of the drawing walks under it.


## Ledger

Each line is one object type, record, sub-record or plug-in kind the code or FORMAT.md names. `Rodeo:` is what the code reads or writes. "Object type" lines give the record number first.

### Object types (FORMAT.md §4 table)

Code: `web/src/core/geometry.ts`, `web/src/core/model3d.ts`, `web/src/core/encode.ts`

- [x] ✅ **0 terminator** — all — Rodeo: reads, writes — no body; ends each child list and each record list (record stream rules on [vwx.md](vwx.md))
- [ ] 🟡 **2 line** — all — Rodeo: reads, writes — +0x68 `y1 x1 y2 x2` f64 (confirmed); record tail after +0x78 not checked; markers are type 125 children
- [ ] 🟡 **3 rectangle** — all — Rodeo: reads, writes — +0x68 bbox (turned bounds), +0x88 u32 material, +0x8c origin (y, x), +0x9c/+0xa4 x axis (sin, cos), +0xac width, +0xb4 height; door and window plug-ins leave some frames stale (sized ×90), so a frame that doesn't span the bbox is ignored, except in an extrude's profile
- [ ] 🟡 **4 oval** — code only — Rodeo: reads (3D profile) — the layout is a rectangle's with an ellipse inside its frame (`model3d.ts` `ovalRing`, checked by `oval.check.ts`); not in the FORMAT.md table, plan drawing not described there
- [ ] 🟡 **5 polygon** — all — Rodeo: reads, writes — +0x68 bbox (not always the vertices', so Rodeo takes bounds from the vertices); +0x8d u8 closed; +0x8e u16 n; +0x90 n × (y, x) f64; record ends after the vertices
- [ ] 🟡 **6 arc / circle** — all — Rodeo: reads, writes — +0x68 bbox; start point +0x90, end point +0xa0, centre (y, x) +0xb0; QuickDraw start° +0xc0 and sweep° +0xc8 (circles confirmed); ellipses use the same record with the bbox as the whole ellipse (likely, not checked in Vectorworks)
- [ ] 🟡 **9 3D locus** — 2023 on — Rodeo: reads, writes — 0x7e bytes; header and attribute block constant in the demos, then (x, y, z) f64 at +0x66, the order by analogy (zeros in every demo locus)
- [ ] 🟡 **10 text** — all — Rodeo: reads, writes — see Text record below
- [ ] 🟡 **11 group** — all — Rodeo: reads, writes — +0x68 plan box (±DBL_MAX when it has no plan drawing); +0x9c 3D box `x1 y1 z1 x0 y0 z0` (±DBL_MAX when none); aux records, children, terminator; tagged plug-in groups are under Plug-in groups below
- [ ] 🟡 **13 rounded rectangle** — all — Rodeo: reads, writes — a rectangle's frame, then f64 corner diameters at +0xbc (height) and +0xc4 (width); turned ones are written with the frame and each diameter scaled with its side (unconfirmed in Vectorworks)
- [ ] 🟡 **14 image** — all — Rodeo: reads, writes — bbox +0x68; origin (x, y) +0xd4/+0xdc; width and height +0xec/+0xf4; pixel size u32 +0x128/+0x12c, depth +0x130; QuickTime image description +0x13a (0x56 bytes, or 0x85e with an 8-bit colour table); PNG or JPEG from +0x190; Vectorworks' stored crop object is not read (PARITY: Edit Crop)
- [ ] 🟡 **15 symbol instance** — all — Rodeo: reads, writes — +0x68 bbox (cache); u16 definition name index +0x8e; 4×3 f64 matrix at +0x96 (3×3 row vectors, translation at +0xde/+0xe6/+0xee); x/y/z scale +0x100; likely (no turned instance in the samples)
- [ ] 🟡 **16 symbol definition** — all — Rodeo: reads, writes — named by the header name index; +0x68 bbox = union of its objects' boxes (22 of 23 in the sample); seven aux children (types 11, 119, 76 in varying order), then objects, then a terminator; bytes past +0xcc look like stale heap data; lives in the symbol library (54) or a folder (92)
- [ ] 🟡 **17 2D locus** — all — Rodeo: reads, writes — 0x78 bytes; header and attribute block constant, then (y, x) at +0x68 laid out as a line's first point; header flags 0x40, by-class 0 (confirmed)
- [ ] 🟡 **18 worksheet** — all — Rodeo: reads, writes — see Worksheets below
- [ ] 🟡 **21 polyline** — all — Rodeo: reads, writes — vertices 36 bytes: (y, x) f64, u32 kind word (kind = word >> 8 & 0xff: 0 corner, 1 bezier, 2 cubic, 3 fillet arc, 4 through-point), f64 radius, f64; bit 0x80 of the word is the edge flag; cubic handle rules and fillet rules in FORMAT §4
- [ ] 🟡 **24 extrude** — all — Rodeo: reads, writes — owner matrix (3 rows at +0xcc, offset +0x114) for its frame; profile is its first drawable child; body (114) optional; a bodiless one is swept from its 3D box's low z to high z; scale and turn rules in the 3D section
- [ ] 🟡 **25 3D polygon** — 2018 on — Rodeo: reads, writes — +0x68 plan box; +0x8d u8 closed; +0x9c 3D box; +0xd0 u16 n; +0xd2 n × (x, y, z) f64 in the holding frame (2018 and 2019 put the corner count before the 3D box, `legacyEarly.ts`)
- [ ] 🟡 **29 design-layer viewport layer entry** — 2023 on — Rodeo: reads — 246 bytes; +0x68 box of the layer's content (±DBL_MAX when empty, not always right); +0x8c 4×3 matrix (identity in all 60 entries); +0xec u32 layer name index; +0xf0 flags (0x80 fProject2D, 0x40 fPlanarObjs); see Design-layer viewports
- [ ] ⬜ **33 document header / preferences** — all — Rodeo: — — exists in the header-level records; not decoded as an object (FORMAT §8 lists the header u32s at 0x58 and 0x5c and the settings block; see [vwx.md](vwx.md))
- [ ] 🟡 **40 mesh** — 2023 on — Rodeo: reads, writes — +0x68 plan box; +0x9c 3D bbox; +0xd0 u32 vertex count; +0xd4 vertices of 28 bytes: (x, y, z) f64 and a u32 at +24 (`00 01 00 00` in 138 of 197 meshes, `01 01 00 00` in 55 in the earlier demo count). Public meshes, 2026-12-06 (9 in the rosetta corpus): the word is `00 01 00 00` on most vertices, but in the three meshes that have another word (`site_model.points` twice, `landscape.hardscape.single`) the first run of vertices (3, 4 and 3 of 6, 7 and 24) carries one shared word that looks like a pointer (`b8 41 88 6f`, `78 2f 88 6f`, `80 55 89 6d`); in the 6-vertex site mesh and the hardscape the first three vertices are the first face's corners 1, 2, 3. The run is not yet tied to faces, and the meaning is not known. The u64 at +0x8c has high dword 5 and the u64 at +0x94 high dword 0x6000 in all 9: run-time heap-like addresses, not read. Faces (41) follow the aux records (`vwxMeasure.ts`)
- [ ] 🟡 **41 mesh face** — 2023 on — Rodeo: reads, writes — +0xcc u16 corner count (3 to 10); +0xce u32 vertex numbers from 1; plan and 3D boxes left empty in 40,419 of 42,191 faces (1 at +0x8d); attributes and next mark as the mesh's; convex, drawn as a fan
- [ ] 🟡 **42 multiple-extrude record** — 2023 on — Rodeo: reads, writes — 306-byte type-42 records with no bounds, held by a multiple extrude (38) and its profiles; they keep their corners when the object is raised or scaled; skipped as drawable children
- [ ] 🟡 **47 record format** — all — Rodeo: reads, writes — see Record formats and records below
- [ ] 🟡 **48 record** — all — Rodeo: reads, writes — see Record formats and records below
- [ ] 🟡 **54 symbol library / 92 folder** — likely — Rodeo: reads — lists symbol definitions and folders (`model.ts`); the folder's own fields are not described
- [ ] 🟡 **56 worksheet image** — 2023 on — Rodeo: reads — see Worksheets below
- [ ] 🟡 **60 / 61 / 124 worksheet database block, its order, its objects** — 2023 on — Rodeo: reads, writes — see Worksheets below
- [ ] 🟡 **63 dimension** — all — Rodeo: reads, writes — always 848 bytes (the points, offset and direction read by offset in `core/edit.ts`, `DIM_A` to `DIM_DIR`; `dimension63.check.ts` reads them and the two sizes itself and checks the measured points of all 10 dimension records of 9 cases against the DWG's defining points, 2026-12-06, and a linear one's offset; the measurement and the text are not checked, since Rodeo's DWG reader keeps neither); +0x68 box; measured points (y, x) at +0x9e and +0xa6 / +0xae and +0xb6; offset f64 +0xbe; direction (y, x) +0xc6/+0xce; sizes +0xe6 and +0x10e; aux 76 (121 bytes with an id) and text group; see Dimensions below
- [ ] 🟡 **66 hatch definition** — all — Rodeo: reads, writes — flags +0x51 bit 0 (lengths in paper sizes, else world sizes); colour u16 +0x54 (the hatch's ground); line count u16 +0x56; then 60-byte lines, each: base, period and offset as (y, x) f64 pairs, dash fraction f64, u16 colour at +56, u8 pen weight in mils at +58, pad at +59; children are 119 previews; flags other than bit 0 unknown; see Hatches and tiles below. 2026-12-07 (`resources.ts` `readHatch`, checked by `vwxHatch.check.ts`): against the DWG export of `resource.hatch.placed` (two HATCH entities, four strokes, mm), each line's angle is its period vector's (56.31° and 112.62°, exact), its family's strokes lie one perpendicular spacing apart (the offset across the line: 0.624 in = 15.85 mm, measured 15.85; 0.510 in = 12.95 mm), and a stroke begins at base + offset (12.7, 15.875 mm). Dash fraction (1 and 0.4), colour and weight are not checked: the export's strokes are clipped and solid. Read as inches (the flag is clear, so world sizes, and the DWG agrees with inches × 25.4)
- [ ] 🟡 **68 wall** — all — Rodeo: reads, writes — see Walls below
- [ ] 🟡 **69 wall and slab component** — 2023 on — Rodeo: reads, writes — aux child of walls, styles, roof faces and slabs; +0x50 u16 count, then blocks (0x126 bytes; 296 from 2026, with a u16 number after the name); name, class index +0x90, material +0x94, edge offsets f64 +0x98/+0xa0, fills +0xf4/+0xf8; see Walls below
- [ ] 🟡 **71 slab (and roof face)** — 2023 on — Rodeo: reads, writes — 309 bytes; +0x9c three plan points (y, x); +0xcc f64 thickness; +0xd4 and +0xf8 f64 heights; +0x104 u32 slab style name index (type 102); see Slabs and roofs below
- [ ] 🟡 **76 aux data** — all — Rodeo: reads (by tag) — a 4-character tag at +0x50 names it, stored as the tags in each section; the tags Rodeo reads are listed where they apply; `FSBT` (text in a format record) and the `TMFH` list are read as text or formats
- [ ] 🟡 **80 document palette** — all — Rodeo: reads — the classic 256-entry palette, RGB16 × 3 per entry from +0x50 (likely); the document colour table is an aux record, see Attributes below
- [ ] 🟡 **86 plug-in object (parametric)** — all — Rodeo: reads, writes — +0x68 bbox (often not the drawing's); +0xf0 4×3 matrix (translation at +0x138/+0x140); children are the cached 2D drawing and 3D parts in the plug-in's own coordinates; its parameters are a type-48 record; see Plug-in kinds below
- [ ] 🟡 **81 light object** — all — Rodeo: reads, writes — 396 bytes: position (x, y, z) f64 +0x8c; on byte +0xa4; colour (r, g, b) f64 +0xa6; brightness f64 +0xbe; lumens? f64 +0xcc; kelvin f64 +0xd4; kind u16 +0xe2 (0 directional, 1 point, 2 spot); direction +0xe4 (directional) or +0xfe (spot); spot spread +0x116 and beam +0x11e radians; see Lights below
- [ ] 🟡 **84 solid addition** — 2023 on — Rodeo: reads, writes — owner matrix as an extrude's; combine code at +0x17d (1 add, 3 take the later operands from the first, 26 none); 8, 9, 16, 17 and 19 not identified; operands in its own frame; bodies in the parent's coordinates; drawn by CSG without a body
- [ ] 🟡 **96 line type** — all — Rodeo: reads, writes — n dash/gap entries +0x61 (u8), 11 f64 slots +0x62 in paper inches; +0x58 f64 (−1 in every sample) and +0x60 unknown; +0xba 168 bytes, 0 in four of seven; see Line types below
- [ ] 🟡 **97 texture (RenderWorks)** — all — Rodeo: reads, writes — +0x5a f64 image size in inches; image via children 48 → 93 → 119; the 48's format names the shader; see Textures below
- [ ] 🟡 **101 drop shadow** — all — Rodeo: reads, writes — always 112 bytes; +0x50 u8 on; +0x54 f64 blur and +0x5c f64 offset (paper inches, which is which only likely); +0x64 f64 angle°; +0x6c u16 colour index; +0x6e u8 opacity %; defaults 0.1, 0.05, 135°, black, 75 %. 2026-12-07: `option.drop_shadow` (2027) sets two shadows, one with 2.5 and 1.5, 315°, colour index 1236, 60 %, and one with 0.05 and 0.03, 30°, colour 1237, 85 %; the angle, colour and opacity bytes read as set, so those are confirmed; which of the two f64s is the blur stays open (their values differ in each record, so the case does not settle it without its script)
- [ ] 🟡 **108 tile fill** — all — Rodeo: reads — repeat vectors (y, x) f64 at +0x5a and +0x6a; motif in type-11 child groups in mm; a weight-0 pen frames the repeat cell and doesn't print (confirmed); mapping through type 121 (likely)
- [ ] 🟡 **109 text style** — all — Rodeo: reads, writes — always 110 bytes; font (list place) +0x52, size f64 +0x58 in inches, vertical alignment +0x62, horizontal +0x63; unknown +0x56, +0x57, +0x60, +0x61, +0x64; two 119 previews
- [ ] 🟡 **113 generic solid** — 2023 on — Rodeo: reads (via its Parasolid body) — its NURBS child (111) isn't read; the solid is drawn from the body in 114 (see [x_t.md](x_t.md)); operands and combine code not identified
- [ ] ⬜ **111 NURBS child of a generic solid** — 2023 on — Rodeo: — — named in `model3d.ts` only; layout not described in any file seen
- [ ] 🟡 **114 3D body (extrude, sweep, solid, wall and slab cache)** — all — Rodeo: reads, writes — section count u16 +0x5a; section offsets u32 from +0x60; section 0 points (x, y, z), 13 curves, 14 straight edges, 19 Parasolid XT (read where the edges don't make the faces, meshed by cadmpeg); faces rebuilt from edges (see 3D bodies)
- [ ] 🟡 **119 preview image** — all — Rodeo: reads, writes — u32 width +0x7c, height +0x80; QuickTime description from +0x94 (its size, codec at +0x98 (`png ` or `jpeg`), 72 dpi, image length u32 +0xc0, Pascal name at +0xc6, depth u16 +0xe6, −1 at +0xe8); 8-bit images carry a 0x808-byte colour table (121 of 4,103 in four files); pad byte when the length is odd
- [ ] 🟡 **120 gradient fill** — all — Rodeo: reads, writes — u16 stop count +0x52; 24-byte stops from +0x54: f64 position, f64 midpoint, u16 R, G, B, u16 opacity (0 to 100); child type 121 (confirmed)
- [ ] 🟡 **121 fill mapping (child of a filled object)** — all — Rodeo: reads — 136 bytes; three points (y, x) at +0x50, +0x60, +0x70; gradient shape u16 +0x86 (1 linear, 2 radial); for tiles and hatches the second and third points are the pattern's axes; the length of the axes sets a tile's size but not a hatch's (likely)
- [ ] 🟡 **122 viewport (on a sheet)** — all — Rodeo: reads, writes — see Viewports below
- [ ] 🟡 **125 line markers (child of a line, polygon, arc or polyline)** — all — Rodeo: reads, writes — always 100 bytes; start marker at +0x50, end marker at +0x5a, each 10 bytes: style u8 (0 arrow, 2 dot, 3 slash), u8 unknown at +1, u16 size in 1/16384 inch at +2, angle° u8 at +4, unknown u8 at +5 and +6, drawn u8 at +7 (1 = drawn), width u16 at +8; +1, +5, +6 not known. 2026-12-07 census of all 66,996 markers in the corpus: +1 is 0 in 66,874 (1 in 120, 128 in 2); +5 is 0 in 40,321, 2 in 26,518, 34 in 37 and 1 in 120; +6 is 0 in 40,439 and 2 in 26,557. The undrawn defaults split: 26,482 have +5 = +6 = 2 and 40,256 have both 0, so +5 and +6 are not the drawn flag. `option.markers` (2027) has two marker records (four markers): the first has start style 1, size 0x0800, angle 15, and end style 2, size 0x0c00, angle 1; the second has style 1 at both ends, size 0x0800, angle 15; all have +1, +5 and +6 zero; the case's settings are not recorded, so no byte is tied to a setting yet
- [ ] 🟡 **127 wall style** — all — Rodeo: reads — named by its header name index; children are components (69), aux records (76) and a preview (119); walls naming one style share one thickness (37 of 37 in the 2023 demos)
- [ ] 🟠 **19 material resource** — all — Rodeo: reads (by name only) — named by the u32 at +0x88 of drawables; 2025 drops a u16 before a text (`yearExport.ts`); its own fill is an i16 at +0x52 in 18 of 2023's materials
- [ ] 🟠 **102 slab style** — all — Rodeo: — — named by a slab's +0x104; style settings converted between years (`yearExport.ts`), not read as a resource
- [ ] 🟠 **107 slab plug-in style** — all — Rodeo: — — the style of slab plug-ins (the 2023 demo's), located only
- [ ] 🟠 **62 worksheet record (child of a worksheet)** — 2023 on — Rodeo: keeps — 82 bytes in most (two zero bytes after its header); longer ones not decoded
- [ ] 🟠 **112 worksheet print setup** — 2024 on — Rodeo: keeps — 166 bytes in 2024 to 2026 files; longer ones hold a printer's name and driver data
- [ ] 🟡 **79 pattern table (root record; 288-byte body = 36 × 8 bytes)** — all — Rodeo: keeps — 36 eight-row bitmaps, one byte a row, high bit leftmost (read in `vwxHatch.check.ts`); the same table in all 342 public saves and sources (2026-12-07). Rows 0 to 35 include diagonals (index 0 `10010000 00100001 …`), dots, checks and vertical stripes (index 8 is `11110000` in all eight rows). Rodeo's own pattern 35 (`attrs.ts`, read off a 2026 sheet: `10001000 00000101 00000010 00000101 10001000 01010000 00100000 01010000`) is not one of the 36 rows under any rotation, reflection, inversion or cyclic shift (`vwxHatch.check.ts`), so either a fill pattern number does not index this table the way the page assumes or the sheet's bitmap was misread. No public file settles it: the corpus has no PDF, the DWG export of a hatch has line hatches only, and the fill patterns used by the corpus's objects are 1 (38,180 times), 2, 3 and 6 (12, 4 and 2 times)
- [ ] 🟡 **26, 27, 28, 70, 88, 123 (constant defaults, 2023 on)** — keeps — identical bodies in every record of every public file, 2022 to 2027 (2026-12-07 sweep: one distinct body each, 348 or 342 records): 70 (52-byte body; child of a roof style 107 in 344 records and of a plug-in 86 in 4): f64 1.1458 at +0, f64 300 at +8 and +0x28; the roof style's body holds neither value (no f64 1.1458 or 300 in the 146 scanned: all 140 in the 2023 saves and six in the 2027 roof and slab cases), so it is not copied from it. 26 (164 bytes; child of 70): f64 150 at +0x18, the rest zero. 27 (18 bytes; child of 70): u16 1 at +0, f64 2 at +2, f64 25 at +10. 28 (34 bytes; child of 70): u16 1 at +0, f64 1.1458 at +2. 88 (12 bytes; top level, one per file): u16 15 at +0, the rest zero. 123 (no body; top level, one per file). The sizes are the same in 2022 to 2027. No case in the corpus moves any of them, so what they hold is not tied to a setting; their meaning (likely the roof style's default component and its defaults) is not known
  - 2026-12-07 census (`rosetta` corpus): 26, 27, 28, 70, 88 and 123 are in every file; 44 is a child of a layer (401 records in 342 files), 77 a child of 78 (353), 78 a child of the class list (342)
- [ ] 🟡 **65 hatch list (root record, 156 bytes, one per file; the parent of hatch definitions 66)** — 2022 on — Rodeo: keeps — the same shape as 78 below: body zero to +0x17, an empty ±DBL_MAX box at +0x18 to +0x37 and two run-time pointers at +0x3c and +0x44 (u64 values that differ per file, not read). Its child 66 is in the nine files that hold a hatch definition (`resource.hatch.placed` 2023 and 2027, `resource.hatch.two_layer` 2022 to 2027, `option.hatch.class_fill` 2027); empty in the other 333 of 342 (2026-12-07 census)
- [ ] 🟠 **44 (38-byte body; child of a layer 31; 401 records in 342 files)** — 2023 on — Rodeo: keeps — body +0x1c (record +0x6c) is 1 on the first layer of the stacking list in 102 files and 0 on every other 44 (in the other 240 files no 44 is flagged); the one exception is `annotation.sheet.multiple` (2023), flagged on layer 0 and on one other. The parent layer's visibility (+0xd8) is 0 on all 401, so the flag is not visibility, and lock is not located. It is most likely the active layer, which no field here confirms. Body +0x18 is a run-time-looking byte (0 in 372 records; 0x7d, 0x41, 0x39 and 0x55 in plug-in cases, 0x09 to 0x10 in annotation cases)
- [ ] 🟠 **77 and 78 (children of the class list and of 78)** — 2023 on — Rodeo: keeps — 78 (76-byte body; one per file; child of the class list 57): zero to +0x17, the empty ±DBL_MAX box at +0x18 to +0x37 (top −M, left +M, bottom +M, right −M), zeros, then two run-time pointers at +0x3c and +0x44, the same shape as the hatch list (65). 77 (164-byte body; child of 78; 353 records, six variants): f64 1.0 in fixed places, and the variants differ in a few f64s at +0x45 to +0x57 and +0xa0 (2 to 4 records a file); meaning not known
- ⬜ **43 child of a script palette** — 2023 to 2025 — Rodeo: — — about 1.3 KB of binary under a type 49 record (FORMAT §7.7); not text
- [ ] ⬜ **83** — 2023 on — Rodeo: — — listed with the 3D types (`model3d.ts` SHOWS_3D); no record layout in the notes

### Text record (type 10)

Code: `web/src/core/geometry.ts`, `web/src/core/encode.ts`, `web/src/core/legacyDoc.ts`

- [ ] 🟡 **Text bbox and origin** — all — Rodeo: reads, writes — bbox +0x68 (width along the baseline, height lines × 1.14 × size); origin (y, x) +0xa8 placed by the alignment bytes; 288 of 320 sample texts reproduce their bbox exactly, the rest carry stale bounds (confirmed for the fields; the stored bbox is not always derived from them)
- [ ] 🟡 **Baseline direction** — all — Rodeo: reads — f64 (sin, cos) at +0xb8/+0xc0; 138 of 320 sample texts are turned (confirmed)
- [ ] 🟡 **Alignment** — all — Rodeo: reads, writes — vertical u8 +0xe8 (1 top, 3 centre, 5 bottom; 2 and 4 inferred, not observed); horizontal u8 +0xe9 (1 left, 2 centre, 3 right)
- [ ] 🟡 **Character count and line table** — all — Rodeo: reads, writes — character count u16 +0xf6; laid-out line count u16 +0x100; (lines − 1) u16 character indexes at +0x108; several copies of n at +0xea, +0x102, +0x104 that Rodeo updates only when they equal the old n
- [ ] 🟡 **Point sizes** — all — Rodeo: reads, writes — two f64 at +0x108 + 2·(lines − 1), size ÷ (0.3528 mm × layer scale), scaled with the size (ratio confirmed)
- [ ] 🟡 **Font, style and size** — all — Rodeo: reads, writes — u16 font (its place in the font list, type 74) at +0x118 + 2·(lines − 1); u16 style bits at +0x11a (1 bold, 2 italic, 4 underline; 3 and 4 only on a few texts); f64 size in world units at +0x11e; i32 text style name index at +0x126 (type 109; 0 none, −2 likely the class's)
- [ ] 🟡 **Style runs (10-byte entries)** — all — Rodeo: keeps — f64 and u16 entries from +0x132, often stale bytes; only one font for the whole text is read and written
- [ ] 🟡 **Per-character advances and characters** — all — Rodeo: reads, writes — n f64 advances (world units) then n UTF-16LE characters at the end; newlines are `\r`; a new or edited text's advances are estimated from an Arial-like width table calibrated on the record it replaces, with East Asian wide characters (hangul, kana, ideographs, full-width forms) a full em and halfwidth forms half (2026-12-07; they were 0.56 before, so a Japanese line's bounds fell short of its text)
- [ ] 🟡 **Font list (type 74, a root record)** — all — Rodeo: reads, writes — u16 count +0x50, then 518-byte entries from +0x52: u16 0, u16 id, UTF-16 name zero-ended and padded to +0x202, u16, u8 1; ids differ between files for the same font; no text names a font by its id; a new font is appended

### Common attribute block (drawables)

Code: `web/src/core/attrs.ts`, `web/src/core/geometry.ts`, `web/src/core/encode.ts`

- [ ] 🟡 **Line style** — all — Rodeo: reads, writes — i32 +0x50: 0 none, 2 solid, −n the line type whose name index is n (confirmed)
- [ ] 🟡 **Line weight** — all — Rodeo: reads, writes — u16 +0x54 in mils (10 = 0.254 mm; 0 on most text) (likely)
- [ ] 🟡 **Fill colours** — all — Rodeo: reads, writes — u16 foreground +0x56, background +0x58 (indexes into the document colour table; likely)
- [ ] 🟡 **Pen colours** — all — Rodeo: reads, writes — u16 foreground +0x5a, background +0x5c (coloured dashed lines vary here; likely). 2026-12-07 (`option.pen_fill_colour`, 2027): the two objects that differ from the default read +0x56, +0x58, +0x5a, +0x5c as 1237, 1238, 1236, 256 and 257, 1240, 1239, 256, which the page's reading gives as fill fore, fill back, pen fore and pen back; the colour table's slots 1236 to 1241 carry no names, so the colours are checked by index only
- [ ] 🟡 **Opacities** — all — Rodeo: reads, writes — u8 fill +0x5e and pen +0x5f, 0 to 100 (likely). 2026-12-07 (`option.opacity`, 2027): the object at fill background 1237 holds 40 at +0x5e and 80 at +0x5f, the other two objects 100 and 100, so the bytes are the opacities, but which of the two is the fill is the page's reading, not checked against the script
- [ ] 🟡 **Fill pattern** — all — Rodeo: reads, writes — i16 +0x64: 0 none, 1 solid, 2 and up an 8×8 bitmap from the application's own table (pattern 35 read off a 2026 sheet; 2 draws like 1), −n the hatch, tile or gradient whose name index is n (confirmed)
- [ ] 🟡 **Material** — all — Rodeo: reads, writes — u32 +0x88 name index of a material (19), 0 none; on rectangles, arcs, polygons, polylines, extrudes, 3D polygons, solids and plug-ins (types 3, 5, 6, 21, 24, 25, 84, 86, 113); walls have none, their components do
- [ ] 🟡 **Document colour table** — all — Rodeo: reads — a root aux record tagged `TDMD` with subtag `NDCD` (u16 5): section 1 colours in use (1350), sections 2 to 5 float32 C, M, Y, K for 1,376 slots, section 6 unknown (1 = document colour?), 7 and 8 name offset and length, 9 pool size, 10 UTF-16 names; index 256 white and 257 black (confirmed); section 6 not known
- [x] ✅ **Coordinate conventions** — all — Rodeo: reads, writes — points stored (y, x); bounding boxes (top, left, bottom, right) with y up; arc angles QuickDraw (0 at 12 o'clock, clockwise); document units; free space holds stale heap bytes, which Rodeo doesn't read (confirmed)

### Viewports and sheets (122, 56, 76 tags)

Code: `web/src/core/geometry.ts`, `web/src/core/model.ts`, `web/src/core/viewportCopy.check.ts`, `web/src/core/layerView.ts`

- [ ] 🟡 **Viewport crop box** — all — Rodeo: reads, writes — f64 × 4 at +0x68 (top, left, bottom, right, mm on the sheet)
- [ ] 🟡 **Viewport plan rotation** — all — Rodeo: reads, writes — 3×3 f64 design-to-view matrix at +0x8c (row vectors; translation in the last row; likely, two turned viewports in the demos)
- [ ] 🟡 **Viewport shift** — all — Rodeo: reads, writes — f64 × 2 at +0xd4: a view point p lands on the sheet at (p + shift) / scale (confirmed, every demo year)
- [ ] 🟡 **Viewport view matrix** — 2023 on — Rodeo: reads — 3×3 f64 at +0x238 (identity for plan views; +0x23e in 2026; confirmed on 1,179 viewports)
- [ ] 🟡 **Viewport scale** — all — Rodeo: reads, writes — f64 at +0x2cc (48 for 1:48); moves to +0x2de in 2025 and +0x2e4 in 2026 (confirmed)
- [ ] 🟡 **Viewport layer and class list** — all — Rodeo: reads, writes — list at +0x338 (2023 on: +0x33c 2024, +0x34e 2025, +0x354 2026): u16 0, u16 layers, u16 classes, then 8-byte entries (u16 name index, i16 0, i16 visibility 0 visible / −1 hidden / 2 grayed, u16 flags); the list ends the record (confirmed)
- [ ] 🟡 **Annotation group (`onna`, with `mnna`)** — all — Rodeo: reads, writes — sheet × scale with no shift; fits its box only so (2023 and all years)
- [ ] 🟡 **Crop group (`porc`)** — all — Rodeo: reads, writes — a rectangle, rounded rectangle or polygon bounding the drawing; never printed; the drawing is cropped to its outline (42 polygons, 13 rounded rectangles and one polyline in 2023)
- [ ] 🟡 **Cached drawing (`hccb`, `hcsc`, `ncsp`)** — all — Rodeo: reads, writes — the section or elevation's lines and hatches in view coordinates, through the shift
- [ ] 🟡 **Cached render (`hcac`)** — all — Rodeo: reads — an image (14) the size of the crop, stored after the cached lines; empty when not rendered (150 dpi in the 2023 demo); published sheets paint it first
- [ ] 🟠 **Section line group (`ntcs`)** — all — Rodeo: — — found in viewports; not settled
- [ ] 🟡 **Detail callout group (`lted`)** — all — Rodeo: keeps — the detail callout a detail viewport was made from; not printed
- [ ] 🟡 **Viewport data visualisations (`cSCV` in a TDMD)** — 2023 on — Rodeo: reads — key 2 holds the GUIDs (16 bytes each) of the visualisations the viewport applies, in order; see Data visualisations below
- [ ] 🟡 **Sheet image of a worksheet (56)** — 2023 on — Rodeo: reads, writes — see Worksheets below

### Design-layer viewports (plug-in 86 `NNA_DesignLayerViewport`)

Code: `web/src/core/model.ts`, `web/src/core/model3d.ts`, `web/src/core/viewportCopy.check.ts`

- [ ] 🟡 **Design-layer viewport parameters** — 2023 on — Rodeo: reads — fLockPosition, fHasCrop, fProject2D, fSource, fDescription, fPlanarObjs, fCropVisible, fDetailLevel (and fPhase and four fLowDetail fields from 2026); none of the 8 samples sets fHasCrop; crop not stored in the samples
- [ ] 🟡 **TVLD record (layers and classes it shows)** — 2023 on — Rodeo: reads — +0x56 u16 1 when it shows another file, +0x58 reference number n, +0x5a and +0x5c counts, `pvld` at +0x5e, an 8-byte entry per layer then per class; the last byte of a layer entry varies (not known)
- [ ] 🟡 **Shown file copies (`NNA#n_` layers and classes)** — 2023 on — Rodeo: reads — another file's layers become top-level layers named `NNA#n_` and the layer's name, kind 3 and hidden, at the other file's coordinates; the prefix's n is the TVLD reference number
- [ ] 🟡 **TDMD dictionaries under a design-layer viewport** — 2023 on — Rodeo: reads — `0SHC`, `ASOB`, `ldom`, `ccDT`, `SCDT`, `pvld`; `ttwr` texture on the viewport

### 3D bodies, extrudes, sweeps, solids (24, 34, 38, 84, 114)

Code: `web/src/core/model3d.ts`, `web/src/core/csg.ts`, `web/src/core/faces3d.ts`, `web/src/core/parasolid.ts`, `web/src/core/encode.ts`

- [ ] 🟡 **Body sections (114)** — all — Rodeo: reads — section 0 points (x, y, z) f64; 13 curves (6-byte entries: point count u16, first point u32); 14 straight edges (two points each); faces rebuilt by grouping edges into planes, tracing loops and nesting holes (for extrudes and sweeps, the rebuilt faces agree with the body's bounds and surface area in the demos, FORMAT §7)
- [ ] 🟡 **Body section 19 (Parasolid XT)** — 2023 on — Rodeo: reads (on demand) — binary XT transmit file, read only where edges don't make all faces, meshed by cadmpeg in the browser worker; see [x_t.md](x_t.md)
- [ ] 🟡 **Owner matrix** — 2023 on — Rodeo: reads, writes — 3 rows at +0xcc (images of the x, y and z axes) and offset +0x114, on 24, 34, 38 and 84; their 3D box at +0x9c and plan box at +0x68 are in that frame (plan box = eight corners through the matrix in 4,664 of 4,779 extrudes)
- [ ] 🟡 **Extrude (24) without a body** — 2023 on — Rodeo: reads, writes — swept from the profile (first drawable child) between the 3D box's low and high z; open polygons extrude closed; 3,381 of 4,779 extrudes in the 2023 demo have no body
- [ ] 🟡 **Sweep (34)** — 2023 on — Rodeo: reads, writes — extrude header plus 32 bytes (356 bytes in every public sweep): f64 **pitch at +0x140** and f64 **start angle at +0x150** (corrected 2026-12-06: the line used to give them the other way round). `spatial.sweep.asym` is recorded as `vs.BeginSweep(12.5, 287.5, 7.5, 4.25)`, titled "Sweep of 287.5 degrees with pitch 4.25", and its 2027 source and 2023 save hold 4.25 at +0x140 and 12.5 at +0x150. The case's title and argument order (start, arc, segment, pitch) say so, and Vectorworks' own STEP export of the case settles it: the 3D sweep Rodeo draws from these fields (`sweepGeometry` in `model3d.ts`: θ from own +z toward +x, from the start angle through the arc, the profile lifted along the axis by the pitch each turn) puts its caps where the STEP has them, and `vwxMeasure.check.ts` checks it with `ROSETTA_DIR`. Before 2026-12-06 a sweep with a start angle or pitch was not drawn in 3D, and the turn ran from own −z, which drew a part sweep that is not 180 or 360 degrees mirrored (a new sweep's box in `edit.ts`'s `standSweep` turned the same way and is changed with it); `solid.sweep.circle` (0, 360, 7.5, 0) agrees. Segment angle f64 at +0x148 (7.5 there; 3.6, 5, 6, 7.5, 10 and 18 elsewhere), arc f64 at +0x158 (287.5, 360, 180 or 90), u32 +0x160 (0xffffffff when bodiless); axis through the 2D locus beside it, or the profile's left edge. Type-34 records under plug-in objects (86), groups (11) and solid additions (84) in `plugin.combined` files hold other values (an arc of 3,330) and are not read as sweeps here (`vwxMeasure.ts`, `vwxMeasure.check.ts`)
- [ ] 🟡 **Multiple extrude (38)** — 2023 on — Rodeo: reads, writes — type-42 records and profiles (two rectangles or polygons, the first at the low z, the last at the high z); lofted through its profiles when it has no body (every bodied one in the demos matches its body's bounds and area)
- [ ] 🟡 **Solid addition (84) combine code** — 2023 on — Rodeo: reads, writes — +0x17d: 1 adds the operands, 3 takes the later ones from the first, 26 none (generic solids); a two-operand 1 spans both operands' bounds in 23 of 2023's; 8, 9, 16, 17 and 19 not identified
- [ ] 🟡 **Solid drawn without a body** — 2023 on — Rodeo: reads — additions as their operands; subtractions by BSP cut of the first with the rest (`csg.ts`, at most 300,000 triangles, past that the first is left uncut); matches the body's box for 57 of 58 additions in 2023
- [ ] 🟡 **Scaled and turned 3D parts** — all — Rodeo: writes — turns and mirrors go through the matrix; scale is refused for a sweep lying down or with an uneven scale; scaling an extrude keeps its height and plane rules (see `model3d.ts`)
- [ ] 🟡 **Mesh (40) and mesh face (41)** — 2023 on — Rodeo: reads, writes — see Object types above; drawn face by face with each face's own colour and texture
- [ ] 🟡 **Roof faces and slabs in 3D** — 2023 on — Rodeo: reads — a roof face's body and each component slab carry a TDMD `dcep` aux record with key 0 an i32 index; bodies with the same index are one layer; see Slabs and roofs

### Walls (68, 69, 127, breaks, openings)

Code: `web/src/core/wallBreaks.ts`, `web/src/core/wallInserts.ts`, `web/src/core/wallCutPlan.ts`, `web/src/core/wallCut3d.ts`, `web/src/core/wallProfile.ts`, `web/src/core/model3d.ts`, `web/src/core/edit.ts`

- [ ] 🟡 **Wall plan box and ends (68)** — 2023 on — Rodeo: reads, writes — +0x68 plan box (±DBL_MAX in the 2026 demo's walls); +0x9e the ends of its control line (y, x) f64 each; plan drawing (polygons, lines, polylines, loci) and 3D (group 11 of bodies, solid additions) are children; the geometry is likely right but not all bytes are known
- [ ] 🟡 **Wall thickness and heights (68)** — 2023 on — Rodeo: reads, writes — f64 thickness +0xbf; top and bottom pairs of z (+0xc7 / +0xcf, and two more pairs at +0xd7 / +0xdf and +0xe7 / +0xef), z in the model with the layer elevation in them; the first pair is the wall's own (likely)
- [ ] 🟡 **Wall style name index (68)** — 2023 on — Rodeo: reads — u32 +0xf7, a wall style (127)
- [ ] 🟠 **Wall record, 2027 against its 2023 save (68)** — swept 2026-12-06 — measured, no rule written — the same wall in the 2027 source and the 2023 save (`building.wall.straight`, `building.curtain_wall.straight`, `resource.wall_style.named`) differs by 79 bytes (2,182 against 2,103 bytes of body; the wall with a door and window by 143). The differences, in the straight wall's offsets: +0x3c to +0x47 (two stamps, differ in every save); a 5-byte run `01 01 00 00 00` at +0xb4 that 2023 lacks; a `u32 28 + "Wall Closure-1"` UTF-16 name with a u16 before it at +0xc0 (34 bytes) and a second copy at +0x376 (32 bytes), both absent in 2023; two `00 00 00 01` u32s at +0x3d5 and +0x638; four flag bytes at +0x541, +0x5f6, +0x7a4 and +0x859 that are 01 in 2027 and 00 in 2023. The curtain wall has the same kinds of difference at other offsets. The 2024, 2025 and 2026 layouts of walls are not in the corpus, so which of these changes each step makes is not known (`yearExport.ts` leaves walls as they are)
- [ ] 🟡 **Wall break list (68, end of the record)** — 2022 on — Rodeo: reads, writes — u16 count and blocks running to the end; each block: f64 off along the line +0, u16 flags, u8 kind at +10 (1 symbol, 2 half, 3 peak, 4 cap), u32 at +12 and +16, u32 length at +20 (1 in 2022 and 2023, a UTF-16 name later); first block a cap at −1, last a cap past 1e90
  - 2026-12-07, measured over the corpus (33 breaks walked under the year tables, 10 in 2023 and 23 in 2027): byte +11 is 0 in every break. The u32s at +12 and +16 are 0 in every break except at the L and T joins of `building.wall.joined_l_t` (2027, a source with no DWG): the joined walls' end caps with flags 0 carry +12 of 13, 14 and 15 and +16 of 1, and the T's half on wall 112 (kind 2, flags 0, off 1750) carries 16 and 2. Those numbers are the join ids the 116 records are named by (see Wall join records). The 2027 symbol blocks hold their u32 at +20 as the length of a name (28: "Wall Closure-1" in UTF-16) that follows it, and the 2023 ones hold 1 with no name. The 2023 and 2027 cases otherwise walk exactly, with the caps and symbols given above.
- [ ] 🟡 **Break block sizes by year** — 2022 on — Rodeo: reads — 2023 and 2027 measured in the corpus (table above): 2023 caps 603 + 4, one-component symbol 694 + 4 + u32, component record 82 + 294; 2027 caps 607 + 4, one-component symbol 699 + 4 + u32 (the block's name), half 599 + 4, component record 84 + 296. 2022, 2024, 2025 and 2026 keep their older figures (caps 409, 607, 607, 607; half and peak 401, 599, 599, 599; symbols 413 + 84, 611 + 88 a component; components 82 + 284, 82 + 294, 82 + 294, 84 + 296), which no file checks. Solved from the drawing's walls; where they can't settle them, the year's table (`fallbackBreakSizes`) is taken only if every wall of the drawing walks under it. Not measured: a symbol of two or more components, and a peak in any year.
  - 2026-12-06, 2023 save of `building.wall.with_door_window`: the cap at −1 starts at record +0x3c9 and the next block at +0x628, so a cap is 607 bytes with its u32 at +20 equal to 0. With the u32 at +20 0 the base is 603 (607 = 603 + 4). The drawings FORMAT.md was measured on hold 1 there with the same 607 bytes (602 + 4 + 1), so a 2023 cap is 607 bytes whatever that u32 holds: it does not count bytes in a cap, and what it is there is open. The year table (cap 603 + 4 + the u32) would refuse a 2023 drawing whose caps hold 1, which leaves its breaks as they are. The symbol after it is 699 bytes with one component and its u32 at +20 equal to 1 (694 + 4 + 1).
  - 2026-12-07, fixed: the drawing's own walls settle nothing when they share one type-69 length, so `solveBreakSizes` gave null and no list was read (`wallBreaks.ts`). `breakSizes()` now takes the year's table (`YEAR_BREAK_SIZES`, by the file's header format) when every wall of the drawing walks exactly under it, and a symbol is sized for one component only. The 2023 `building.wall.straight` and `building.wall.with_door_window` read their lists (2 and 4 breaks). A door set into the 2023 `with_door_window` wall adds its break: 4 to 5 breaks, the new one names the door's ref, and the file reopens walking (`wallInserts.check.ts` with `ROSETTA_DIR`; `shots/batch29-walls/with_door_window.v2023.plus_door.vwx` opened in the browser harness). A door set into the bare 2023 `wall.straight` adds no break: it has no symbol block to copy and `symbolBlockFromHead` is still null, so its list stays at 2 caps.
- [ ] 🟡 **Symbol break tail** — 2023 on — Rodeo: reads, writes — last 20 bytes: f64 the insert's matrix z, u32 `ref` (the insert's +0x1a name index), 8 zeros; flags 0x04 plug-in, 0x20 symbol, 0x40 mirrored, 0x80 y axis to the wall's right, 0x200/0x400 when off the centre line; 0x2021 on wall end caps
- [ ] 🟡 **Copy of the wall's own attributes in a break** — 2023 on — Rodeo: keeps — 565 bytes and 88 per component in 2023, not equal to the record's head; a new break copies a symbol break of the same wall (or another with as many components)
- [ ] 🟡 **Half, peak and cap breaks** — 2022 on — Rodeo: keeps — kept byte for byte (walls meeting the side, peaks, ends)
- [ ] 🟡 **Openings in the plan drawing** — 2022 on — Rodeo: reads, writes — the strip between the jambs is taken out of every polygon and line and a line added across each new end; closing removes lines within the opening and 60 mm either side and joins pieces across it (`wallCutPlan.ts`)
- [ ] 🟡 **Openings in the 3D solids** — 2022 on — Rodeo: reads, writes — the component solid near the opening is cut (70 mm either side, 70 mm above the head and below the sill, or 25 and 5 mm where a slope starts that close); the rest of its triangles stay as they are; a piece that doesn't cut cleanly is kept as a mesh in its solid addition (`wallCut3d.ts`)
- [ ] 🟡 **Opening size and hole** — 2022 on — Rodeo: reads — the hole is read from the wall's plan gap (widest within the wraps' reach) and its free height at mid gap; a round window's hole is square once moved
- [ ] 🟡 **Walls mitred, teed and butted** — 2023 on — Rodeo: reads, writes — mitred corners (two walls' ends within 1 mm, both cut straight) follow each other when one moves; tees run to the met wall's face; butted ends keep their cut; how Vectorworks records the joins is not known, so none is written
- [ ] 🟡 **New straight wall (copy of a template)** — 2023 on — Rodeo: writes — a copy of a straight wall with square ends on a design layer, stretched along its line; untested in Vectorworks
- [ ] 🟡 **Wall components (69) inside a wall** — 2023 on — Rodeo: reads, writes — see the 69 line in Object types
- [ ] 🟡 **Wall's group of bodies** — 2023 on — Rodeo: reads — per component one solid plus zero-thickness quads; the group is kept only for walls without component solids (the two would fight for the same pixels)
- [ ] 🟡 **Wall profile (a plain imported wall)** — all — Rodeo: writes — `wallProfile.ts`: a 256-byte wall record with a filled polygon and a group of 12 straight edges, no Parasolid section; unconfirmed in Vectorworks
- [ ] 🟡 **Wall style (127)** — 2023 on — Rodeo: reads — named by its header index; components, aux and preview as children; settings change by year (see Versions)
- [ ] 🟠 **Wall aux TDMD texture parts (`ttwr`)** — 2023 on — Rodeo: keeps — numbers near the line in about a quarter of 2023's walls; not explained
- [ ] 🟡 **Wall join records (68's aux 110 and 116; 124 none)** — 2027 (`building.wall.joined_l_t`, a source with no DWG) — Rodeo: — — the only joined case in the corpus: an L (wall 112's end and wall 201's start) and a T (wall 279's end on wall 112 at off 1750). The walls' names (+0x1a) are 9 (wall 112, `wall-a` in the name table), 11 (201, `wall-b`) and 12 (279, `wall-c`). A 116 (244-byte body, u32 2 at +0, then a common attribute block) is named by a join-side id, 13 to 16, which is not in the name table: wall 112 holds 13 (its end) and 16 (the T's side), 201 holds 14 and 279 holds 15, and each id is the u32 at +12 of that side's break. A 110 (120 bytes): u16 at +0 is 1 at an end and 2 at a side; u16 at +2 is a join id (14 or 15); u32 at +4 is the partner wall's name (9, 11 or 12); u32 at +8 is 1 (2 on 279). Wall 112's two 110s name 11 and 12 and carry 14 and 15, the ids of their partners' sides; wall 201's and 279's name 9 and carry their own sides' ids (14 and 15), so which side the +2 id is for is not settled. No 124 sits under a wall in any corpus file; the 124s there sit under other records. No DWG of the case, so no outline is compared. Rodeo reads none of 110 and 116.

### Slabs and roofs (71, 102, 107, 69, dcep)

Code: `web/src/core/model.ts`, `web/src/core/model3d.ts`, `web/src/core/edit.ts`, `web/src/app/createRoof.ts`

- [ ] 🟡 **Slab plan points and thickness (71)** — 2023 on — Rodeo: reads, writes — three plan points (y, x) at +0x9c (eave line ends and a point up the slope on a roof face); thickness f64 +0xcc; heights f64 +0xd4 and +0xf8 (confirmed in the 2023 flat pieces to within the 3D)
- [ ] 🟡 **Slab style (71)** — 2023 on — Rodeo: reads — u32 name index +0x104 of a type-102 style; 0 inside plug-ins
- [ ] 🟡 **Roof layer index (`dcep`)** — 2023 on — Rodeo: reads — key 0 i32 index on a body and its component slab; index 0 is the outermost layer in a reported 2022 house; the component's `ttwr` (key 3) is that layer's texture (likely)
- [ ] 🟡 **Slab placement from a Slab plug-in** — 2023 on — Rodeo: writes — a rectangle outline with parts only of polylines, polygons, groups, slab pieces and bare solids; stretched to the rectangle drawn (`edit.ts`; untested in Vectorworks)
- [ ] 🟡 **Roof creation** — 2023 on — Rodeo: writes — `web/src/app/createRoof.ts` makes roof faces (slabs with a roof style) from a pitch and eave lines; untested in Vectorworks

### Plug-in groups kept but not drawn (tags stored backwards)

Code: `web/src/core/model.ts`, `web/src/core/model3d.ts`, `web/src/core/geometry.ts`, `web/src/core/wallCut3d.ts`

- [ ] 🟡 **`gorp` profile group** — all — Rodeo: keeps — what a plug-in is rebuilt from (a plant's symbol at 0, a door's handle symbol, a frame's mullion plug-ins); left out of 3D and plan
- [ ] 🟡 **`gtap` path group** — all — Rodeo: reads — a path plug-in's path, 2D, in its frame (a hardscape's, landscape area's or massing model's outline, a plant or hedgerow run, a curb's line); read as the object's path (`pluginPath`)
- [ ] 🟡 **TDMD `htap` draped path** — all — Rodeo: keeps — a hardscape's or landscape area's boundary draped on the terrain, as a 3D polygon; 4 of a private sample's hardscapes have points left at 0
- [ ] 🟡 **`gles` selection group** — all — Rodeo: keeps — a copy of what a plug-in shows, or a box round it, which Vectorworks doesn't draw; left out of plan and 3D where the plug-in shows something else
- [ ] 🟡 **`gchw` wall hole component group** — all — Rodeo: keeps — the solids Vectorworks cuts a wall with where a door or window sits (extrudes deeper than the wall); not drawn
- [ ] 🟡 **`ggcw` wall hole box** — all — Rodeo: keeps — one solid box the size of the frame's outer size; not drawn (likely, from a reported file)
- [ ] 🟡 **Site model terrain (`DTM6`: `pNIT`, `eNIT`, `tNIT`)** — 2023 on — Rodeo: reads — `pNIT` version u32 +0x54 then points (32-byte (x, y, z, pad) or 40-byte with a second z); `eNIT` one f64 per point; `tNIT` 51-byte triangles (3 × i64 points, 3 × i64 neighbours, 3 flag bytes); drawn as a TIN only for the site model; the other terrain-holders are built from their parts
- [ ] 🟡 **Heliodon, camera and light placement** — all — Rodeo: writes — copies of an existing plug-in or light, moved and turned through the matrix (untested in Vectorworks)

### Lights, cameras and Heliodons (81 and plug-ins)

Code: `web/src/core/sun.ts`, `web/src/core/viewObjects.ts`, `web/src/core/lightingDevice.ts`, `web/src/core/model.ts`, `web/src/core/edit.ts`

- [ ] 🟡 **Light object (81)** — all — Rodeo: reads, writes — see the 81 line in Object types; on byte, kind, colour, brightness, spread and beam written in place; lumens and kelvin kept as they were; whether Vectorworks lights by colour or temperature is not known (likely)
- [ ] 🟡 **Renderworks camera (plug-in `RenderWorks Camera`)** — all — Rodeo: reads, writes — parameters `__Point3DCameraX/Y/Z` (eye), `__Point3DLookToX/Y/Z`, `ViewAngle`, `AspectCustom`, `Projection`, `Name`, `CameraZPos`, `LookToZPos`, `LineLength`, `ControlPoint01`/`02`; `__LookToXPos/YPos` and `Tilt` unexplained (likely, two demo cameras)
- [ ] 🟡 **Heliodon (plug-in `Heliodon`)** — 2023 on — Rodeo: reads, writes — `__Latitude` with `__NorthSouth`, `__Longitude` with `__EastWest`, `StdMeridian` (a time-zone text list Rodeo doesn't have), `DaylightSavings`, `UseSolarTime`, `Month`, `Day`, `Time`; writes `SolarAltitude`, `SolarAzimuth`, `Sunrise`, `Sunset` and `__C4D*`; its directional lights are aimed from the sun (likely; agrees with the demos to 0.01°)
- [ ] 🟡 **Heliodon plan label** — 2023 on — Rodeo: writes — the `N` compass text's first and last lines (`Time`, `Day. Month`); the city line and the rest are left as they are
- [ ] 🟡 **Lighting device (plug-ins `Lighting Device`, `Light Instrument`, `Lighting Instrument`)** — all — Rodeo: reads, writes — `Light On`, `RGBColor`, `Brightness`, `Field Angle`, `Beam Angle`, `Pan`, `Tilt`; the stand-in light object in the file is off and aimed nowhere, so Rodeo reads the parameters (`lightingDevice.ts`)
- [ ] 🟡 **Rodeo Instrument (plug-in `Rodeo Instrument`)** — all — Rodeo: reads, writes — Rodeo's own theatre instrument: type, position, unit, channel, universe, address, colour, gobo, purpose, wattage, weight, beam, field, lumens, height, focus X/Y/Z, symbol and legend (`features/theatre/fixture.ts`, `instrument.ts`); a focused one lights the 3D view and renders (`registerPluginLight`)

### Landmark objects (Vectorworks Landmark plug-ins)

Code: `web/src/features/landmark/`

- [ ] 🟡 **Existing Tree (`Existing Tree`)** — 2023 on — Rodeo: reads, writes — parameters shown in Object Info by group; a change to a drawn parameter (`draws`: height, canopy, root zones and the like) redraws it Rodeo's way (`tree.ts`, canopy swept from meridians); drawn without its selection group (`gles`)
- [ ] 🟡 **Plant (`Plant`)** — 2023 on — Rodeo: reads, writes — the plant's symbol at 0 in its `gorp`, the instance on the terrain, a `gles` copy; a change to spread or height redraws it (`plant.ts`); the Plant Record parameters are read
- [ ] 🟡 **Rodeo Plant (`Rodeo Plant`)** — all — Rodeo: reads, writes — Rodeo's own plant plug-in (plant ID, latin and common name, spread, height, size, plant style), drawn by Rodeo (`rodeoPlant.ts`)
- [ ] 🟡 **Laubwerk Plant (`Laubwerk Plant`)** — 2023 on — Rodeo: reads — a mesh-textured plant (UV map `TeMe`, mapping 5); drawn with its textures; parameters shown, not redrawn
- [ ] 🟡 **Hedgerow (`Hedgerow`)** — 2023 on — Rodeo: reads — a path plug-in (`gtap`); parameters shown as Vectorworks drew them
- [ ] 🟡 **Hardscape (`Hardscape`)** — 2023 on — Rodeo: reads, writes — outline from `gtap`; slab meshes and extrudes as parts; `htap` draped boundary; drawn from its parts (its own `pNIT` is not its shape)
- [ ] 🟡 **Landscape Area (`Landscape Area`)** — 2023 on — Rodeo: reads, writes — outline from `gtap`; drawn from its parts
- [ ] 🟡 **Massing Model (`Massing Model`)** — 2023 on — Rodeo: reads — path plug-in; roof and footprint parameters shown; its 3D is the parts it holds

### Plug-in kinds for walls, openings, rooms and annotations

Code: `web/src/core/wallInserts.ts`, `web/src/app/doorWindowDraw.ts`, `web/src/app/schedules.ts`, `web/src/app/space/fieldTable.ts`, `web/src/core/edit.ts`, `web/src/core/simpleStair.ts`, `web/src/core/column2.ts`

- [ ] 🟡 **Door (plug-in `Door`)** — 2023 on — Rodeo: reads, writes — set in a wall as a plug-in object directly below it; cut opening in the plan and 3D; parameters `DoorWidth`, `DoorHeight`, `OnSched`, `DoorMaterial`; hinge markers are lines and polygons on the leaf's plane, which no record places, so Top/Plan draws them edge on (FORMAT §4)
- [ ] 🟡 **Window (plug-in `Window`)** — 2023 on — Rodeo: reads, writes — as a door; sill height is in its parameters, not its matrix; `Window Area`, `Window Area Num`, `Window Area Ratio` read for schedules
- [ ] 🟡 **Symbol set in a wall (symbol instance 15)** — 2023 on — Rodeo: reads, writes — the same opening rules as a door; its break's `ref` is the instance's +0x1a
- [ ] 🟡 **Space (plug-in `Space`)** — 2023 on — Rodeo: reads, writes — see Space objects
- [ ] 🟠 **Data Tag (plug-in `Data Tag`)** — 2023 on — Rodeo: keeps — room names and numbers drawn as tags, their text in their own groups; not read as a tag, not inserted by the Plug-in tool
- [ ] 🟠 **Section line and interior elevation (`Section Line2`, `Interior Elevation2`)** — 2023 on — Rodeo: keeps — named as plug-ins the Plug-in tool doesn't place; their `ntcs` and `vlei` groups are read for viewports
- [ ] 🟠 **Site Modifiers and Site model opacity container** — 2023 on — Rodeo: keeps — named in `edit.ts` as not placed by the Plug-in tool; read through their parts
- [ ] 🟡 **Marionette node (`MarionetteNode`, `MarionetteObject2D`)** — 2023 on — Rodeo: reads — see Marionette below
- [ ] 🟡 **Simple Stair (plug-in `Simple Stair`, straight)** — 2023 on — Rodeo: reads — drawn today from its cached 3D children (bounds and area match the 2023 save's STL export, 124 triangles each); its parameters now read by name into a flight (`simpleStair.ts`): `Width`, `Flr Flr Height`, `Tread`, `Max Riser`, `Config`, and the riser count in `NumTreads` ("16_" is 16 risers, the top one the upper floor, so 15 steps); the solid they make has the export's volume, bounds, area and triangle count (`simpleStair.check.ts`). Not read: stringers, rails, nosing, thickness, and the curved, landing and winder configurations (no solid made). Winding: most of the cached faces are wound inward (110 of 124 triangles against the STL, volume -1.764e9 mm3 against +5.292e9), so the drawn stair's volume is wrong, not its shape
- [ ] 🟡 **Column2 (plug-in `Column2`, rectangular)** — 2023 on — Rodeo: reads — drawn today from three cached blocks (base, shaft, capital; the bounds match the STL export, 36 triangles); its parameters read by name (`column2.ts`): `OA Height`, `Shaft Width` and `Shaft Depth`, `Use Base` with `Base Width/Depth/Height`, `Use Capital` with `Capital Width/Depth/Height`; the solid they make matches the export's volume, bounds, area and count (`column2.check.ts`). Structural member (`Use Component` "Architectural Only") and plates are not in the solid. Winding: half the faces of each cached block are wound inward (6, 6 and 2 of 12), and the shaft's and the capital's volume is off (2.54e8 against 6.375e8 and 6.96e8 against 7.2e7 for the cap), so the drawn column is wrong in volume and in its faces' sides
- [ ] 🟠 **Stair and column objects drawn by Rodeo's own tools** — all — Rodeo: — — `app/tools/circulation.ts` and `app/toolbar.ts` make a Rodeo 'Simple Stair' and 'Column' from Rodeo's own records, not Vectorworks' plug-in objects; the Vectorworks plug-ins above are read where a file holds them (PARITY: Stair and Column tools that make a plug-in object)
- [ ] 🟠 **Other Vectorworks plug-ins** — all — Rodeo: keeps — any plug-in name not listed here keeps its parameters and children unread (cabinets, framing members, break lines, title blocks)

### Dimensions and hatches, fills and line types on objects

Code: `web/src/core/markers.ts`, `web/src/core/shadow.ts`, `web/src/core/geometry.ts`, `web/src/core/encode.ts`, `web/src/core/texcoords.ts`

- [ ] 🟡 **Linear dimension (63)** — 2023 on — Rodeo: reads, writes — points, offset and direction at +0x9e to +0xcf (2026-12-06: the linear case's points are the DWG's DIMENSION points 14 and 13, and its offset 6.5 is the DWG's point 10 y less point 14 y; the sizes at +0xe6 and +0x10e are 79.375 and 246.9 there, against the 76.2 and 135.47 of the Dover Dam demos); five lines drawn from the gap g, overshoot o and run-on e (76.2, 152.4 and 76.2 mm in most demos); value box centred 231 mm from the top in most; new ones copied from a plain dimension (written unconfirmed in Vectorworks)
- [ ] 🟡 **Dimension aux (76, 121 bytes with an id)** — 2023 on — Rodeo: keeps — the id is kept; not used for anything. 2026-12-06: no nested 63 in the rosetta corpus (none of the 18 dimension records in the 2023 saves and none of the 19 in the 2027 sources; no 2024 to 2026 dimension case). The 2027 sources add a second aux of 151 bytes tagged `IhPO` (the tag of the tagged Space records), which the 2023 saves do not have; its fields are not read
- [ ] 🟡 **Angular and radial dimensions (63)** — all — Rodeo: reads (drawn from its own lines and text; the fields checked by `dimension63.check.ts`) — the same 848-byte record as a linear one, told apart by the points it stores (DWG kinds 23 to 26): angular, the two measured points on the two lines (+0x9e to +0xb6) and +0xbe the arc's radius (25 in the case, sign lost); radial, the point on the circle and the far end of the leader (the radial case's two records, radius and diameter, have the same layout). Checked against the DWG DIMENSION points. Radial +0xbe is 5 in both records and is not explained
- [ ] ⬜ **Ordinate dimensions** — all — Rodeo: — — not in any rosetta case; PARITY lists them as not done
- [ ] 🟡 **Line markers (125)** — all — Rodeo: reads, writes — see Object types; arrows, dots and slashes drawn at the ends of lines, arcs, polygons and polylines; sizes in paper units; plug-in children's markers only for the geometry in their cached drawing
- [ ] 🟡 **Drop shadow (101)** — all — Rodeo: reads, writes — see Object types; a plug-in, symbol or group casts from its whole drawing as one shape; 46 of 378 are set in 2023 (a title and 45 trees)
- [ ] 🟡 **Hatch fill on an object** — all — Rodeo: reads — a fill pattern −n names the hatch (66) whose name index is n; a hatched object draws in the hatch's colours, not its own fill colours; hatch lines written as changed (unchanged ones kept)
- [ ] 🟡 **Gradient fill on an object** — all — Rodeo: reads, writes — fill pattern −n names a gradient (120); its mapping child 121 gives the first, second and third points (likely)
- [ ] 🟡 **Tile fill on an object** — all — Rodeo: reads — fill pattern −n names a tile (108); the motif is drawn in its type-11 children in mm; the axes of the mapping child (121) set one repeat cell (likely)
- [ ] ⬜ **Image fill** — all — Rodeo: — — no demo file uses an image fill (PARITY); how an object names its image is not known
- [ ] ⬜ **Viewport class overrides of fill and pen** — all — Rodeo: — — not done (PARITY)

### Hatches and tiles as resources

Code: `web/src/core/geometry.ts`, `web/src/core/encode.ts`, `web/src/core/model.ts`

- [ ] 🟡 **Hatch definition lines (66)** — all — Rodeo: reads, writes — see Object types; 29 in the 2023 demo, and unused ones in a private sample
- [ ] 🟡 **Hatch flags other than bit 0** — all — Rodeo: — — gypsum sets 0x80, world-sized library hatches 0x08; meaning unknown
- [ ] 🟡 **Hatch axis length** — all — Rodeo: — — what a hatch's axis length means is not known; the length doesn't set a hatch's size, a tile's it does (FORMAT §4)
- [ ] 🟡 **Tile mapping when the repeats aren't axis aligned** — all — Rodeo: — — the demos have one tile; how a tile places a cell when its repeats are not axis aligned is not known

### Textures and texture mapping (97, 93, 48, TDMD `ttwr`, TDMD `TeMe`)

Code: `web/src/core/texmap.ts`, `web/src/core/texcoords.ts`, `web/src/core/textureShaders.ts`, `web/src/core/textureEdit.ts`, `web/src/core/model3d.ts`

- [ ] 🟡 **Texture resource (97)** — all — Rodeo: reads, writes — +0x5a f64 image size in inches; image through children 48 → 93 → 119; a texture named by its name index; lives in the class list (57) or a folder (92)
- [ ] 🟡 **Texture shader records (48 under a texture)** — all — Rodeo: reads, writes — Family, Prototype, Version in fields 0, 1 and 2 (found by position, since names are localised); families 1 Color, 2 Reflectivity, 3 Transparency, 4 Bump, 8 preview and shadow options; the 48's format name picks the shader ("Maxon Image Color", "Maxon Image Mask Transparency")
- [ ] 🟡 **Texture per object (TDMD `ttwr`, key 1)** — all — Rodeo: reads, writes — the part's id: 3 whole object, 4 top, 5 bottom, 6 sides of an extrude or sweep, 7 to 13 walls, 14 to 25 slabs and roofs, 26 and 27 curtain wall, 100 and up a plug-in's own parts
- [ ] 🟡 **Texture layer (key 2)** — all — Rodeo: reads — 0 the base texture in all 227,583 parts of the corpus; decal layers not seen (how a decal is stored is not known)
- [ ] 🟡 **Texture name (key 3)** — all — Rodeo: reads, writes — the texture's name index; 0 none, −1 the class's (the class record's +0x9e); −3, −4, −5 on six parts, not known
- [ ] 🟡 **Flags (key 4, byte)** — all — Rodeo: reads, writes — bit 0 mapping set, 1 flipped, 2 repeats across, 3 repeats up, 4 aligned to the longest edge, 5 world Z, 6 auto-align to each face, 7 measured from the world origin (new in 2022, the bit a reading of the one left)
- [ ] 🟡 **Mapping kind (key 5)** — all — Rodeo: reads, writes — 0 plane, 1 sphere, 2 cylinder, 3 algorithmic (perimeter on an extrude or sweep, roof on a roof), 4 shader (in no file seen), 5 imported UV, 6 default by object type (image props), 7 surface UV
- [ ] 🟡 **Offset, scale, rotation and radius (key 6)** — all — Rodeo: reads, writes — 6 f64: offset across and up (mm), the scale (twice, equal in every part), rotation (radians), a radius (sphere or cylinder; on other mappings a size set when the mapping was made, or 0)
- [ ] 🟡 **Axes and origin (key 7)** — all — Rodeo: reads, writes — 12 f64: three axis rows and an offset, the object's space to the texture's (likely; set from the object's box on a default mapping, and stale after reshaping)
- [ ] 🟡 **Key 8 and the second key group (9 to 15, 17 to 23)** — all — Rodeo: keeps — 20 plug-in objects of the 2023 demo hold `0, 3000` and more groups under keys 9 to 15 (17 to 23); what they are is not known; kept as they are
- [ ] 🟡 **UV map (TDMD `TeMe`, stored `eMeT`)** — 2023 on — Rodeo: reads, writes — key 1 a normal per vertex (3 f64), key 2 (u, v) per vertex (fractions of the image, v up), key 3 two i32 per face (front and back texture parts), key 4 one i32 (1, 2 or 3), key 5 one f64 (50 or 70), key 6 three f64 (the vertex count and two unknowns), key 7 twelve f64 (an unturned frame)
- [ ] 🟡 **Plane mapping on a 3D polygon** — all — Rodeo: reads — laid in the polygon's own frame (origin the first vertex, x along the first edge, y against the normal, z up its face; confirmed on every image prop panel of a private sample)
- [ ] 🟡 **Surface UV on a level face** — all — Rodeo: reads — runs from the far side of the object's box (measured on eight panels of one drawing)
- [ ] 🟡 **Texture part on a wall component or a slab** — all — Rodeo: reads — parts 14 and up in a wall are its components in order; walls, slabs and their component solids hold all their parts
- [ ] 🟡 **Texture part of a mesh's face** — all — Rodeo: reads — parts from 4 up are the mesh's materials; each face names its part in the `TeMe` key 3
- [ ] 🟠 **Texture part of a roof layer (`dcep` index)** — 2023 on — Rodeo: reads — see Slabs and roofs; only the component with the same index gives the texture (likely)
- [ ] 🟡 **Texture edits (Object Info, Render tab)** — all — Rodeo: writes — edits a part's values in place; adds or removes an extrude's, sweep's or multiple extrude's top, bottom or sides part by rebuilding the dictionary only when that rebuilds byte for byte
- [ ] ⬜ **Decal and shader texture kind 4** — all — Rodeo: — — no drawing seen holds a decal; mapping kind 4 (shader) is in no file seen

### Renderworks and style data (119 previews, 97 shaders, 47 and 48 records)

- [ ] 🟡 **Record formats used by texture shaders** — 2023 on — Rodeo: reads, writes — a format in a type-76 list tagged `TMFH`, about 20 per demo file; field names differ between files (localised), types and value offsets are the same; compared by kind, field types and offsets when bringing a texture in

### Worksheets (18), worksheet images (56) and database blocks (60, 61, 124)

Code: `web/src/core/worksheet.ts`, `web/src/core/worksheetDb.ts`, `web/src/core/worksheetItems.ts`, `web/src/core/worksheetLive.ts`, `web/src/core/worksheetNew.ts`, `web/src/core/formula/`

- [ ] 🟡 **Worksheet counts and table (18)** — 2023 on — Rodeo: reads, writes — u16 columns and rows at +0xc0 (block +0x8c); 8-byte table entries from +0x22a (block +0x98): u32 flags, u32 offset; one per column, then per row its header and one per cell (offset 0 empty), then the record end
- [ ] 🟡 **Column (table entry)** — 2023 on — Rodeo: reads, writes — u16 1, u16 width (points), u16 left
- [ ] 🟡 **Row (table entry)** — 2023 on — Rodeo: reads, writes — u16 kind (2 plain, 3 database subrow, 4 database), u16 height (points), u16 top, u16; a database row adds its block's name index, subrow count
- [ ] 🟡 **Cell format** — 2023 on — Rodeo: reads, writes — +0x02 alignment (0 general, 1 left, 2 right, 3 centre); +0x06 u16 font size; +0x08 u16 style (1 bold, 2 italic); +0x0a u8 number format (0 general, 5 dimension, 11 area); +0x0b u8 accuracy; +0x0d u8 wrap; +0x11 u8 merged; cell borders (four 10-byte entries at +0x24 to +0x42 in images) and text colour not decoded
- [ ] 🟡 **Worksheet cell value (+0x6a)** — 2023 on — Rodeo: reads, writes — u8 kind (0 text, 1 formula, 2 number), u8 uninitialised, u32 length, 34 bytes of cached result, then the text, number or formula tokens; number cells hold an 80-bit extended float
- [ ] 🟡 **Cached result** — 2023 on — Rodeo: reads, writes — u8 kind (0 f64 at +2, 7 i32 at +2, 5 text); a formula cell holds no text (kind 5 gives an f64)
- [ ] 🟡 **Formula tokens** — 2023 on — Rodeo: reads, writes — u16 postfix tokens ending 0x0690: numbers 0x065a (80-bit float), whole numbers 0x0295, text 0x065b / 0x0695 / 0x0696, bare words 0x029b, TRUE 0x0291, record and field names 0x029c to 0x029f, another worksheet's cell 0x0299, brackets, IN 0x0641, = and <> 0x0647 / 0x0646, AND, OR, × 0x0654, IF 0x0682; functions DATABASE 0x029a, COUNT 0x02c7, AREA 0x02e8, VOLUME 0x02f3, LENGTH 0x02ee, CONCAT 0x00f3 (named from the documentation and use)
- [ ] ⬜ **Formula tokens not seen in any file** — 2023 on — Rodeo: writes as a value — + − ÷ ^ < > ≤ ≥, FALSE, a cell reference (A1), a range, SUM and the maths functions, and the criteria keywords for type, class, symbol and name (0x0308 R, 0x0305 L, 0x0328 PON are named; 0x031d, 0x0345, 0x0346, 0x0348, 0x034d, 0x0350 not named)
- [ ] 🟡 **Database row header and block (60)** — 2023 on — Rodeo: reads, writes — block header +0x50 to +0x97; subrows with a 12-byte header (u16 3, u16 height, u16 top, u16, u32 0xffffffff when it stands for several objects) and a cell per column; all 53 database rows rebuild byte for byte
- [ ] 🟡 **Display order (61)** — 2023 on — Rodeo: reads, writes — u32 count + 1, then u16 1-based subrow numbers sorted by the sort column (natural, case-insensitive)
- [ ] 🟡 **Objects of a block (124)** — 2023 on — Rodeo: reads, writes — u16 n, then n × (u16 7, u16 subrow, u32 name index), grouped by subrow; an object's name index is at its +0x1a
- [ ] 🟡 **Database column totals and summaries** — 2023 on — Rodeo: reads, writes — flags 0x8 summarise, 0x10 sorted with precedence in the high word, 0x40 sum; 0x4 on nearly every header cell (meaning unknown); a number column's header caches its total (every case); a text column's cached count fits 18 of 22
- [ ] 🟡 **Worksheet image (56)** — 2023 on — Rodeo: reads, writes — 192 bytes; object attributes +0x50; bounds (top, left, bottom, right, mm) +0x68; name index +0x8c; grid frame +0x90 (taller than the bounds in 2026); scale f64 +0xb0 (a point is 25.4/72 mm × scale); cell borders and text colour not decoded
- [ ] 🟡 **Worksheet flags and selection** — 2023 on — Rodeo: keeps — +0x8c bit 0x20 when a worksheet image shows it; +0xa8 to +0xb8 active cell and selection triples; +0xba zoom
- [ ] 🟠 **Worksheet database block children not in a row (30 of 83 blocks)** — 2023 on — Rodeo: keeps — left behind by edited rows; nothing draws them
- [ ] 🟠 **Block cells of kind 4** — 2026 — Rodeo: keeps — six cells of kind 4 in the 2026 demo's database blocks are not decoded

### Record formats (47) and records (48), plug-in parameters

Code: `web/src/core/params.ts`, `web/src/core/recChange.ts`, `web/src/core/records.ts`, `web/src/app/space/fieldTable.ts`

- [ ] 🟡 **Record format header and field table (47)** — all — Rodeo: reads, writes — u16 field count +0x50; u16 +0x58 (1 for a plug-in's parameters, 0 for data); u16 flags +0x5a (bit 0 on most plug-in formats, not all); 136 bytes per field from +0x60: u16 type, u16 value offset, u16, u16 number format, then the name (UTF-16 zero-ended)
- [ ] 🟡 **Record values (48)** — all — Rodeo: reads, writes — u16 format name index +0x50, u16 field count +0x54, n bytes of field flags, then the values; integer types (1, 16, 23 to 27, 29, 30) i32; boolean (2) and colour (28) u16; numbers (3), dimensions (7, 10, 11), angle (20), area (21), volume (22) f64 plus 2 spare bytes, dimensions in mm; text (4, 14), choice (8, 9), class (18), layer (19) a u32 length and a u32 offset into a UTF-16 pool
- [ ] 🟡 **Record formats of plug-in parameters** — 2023 on — Rodeo: reads, writes — every plug-in object in the four demo years has one parameter record at most, and every record of the four years reads (3,247 in 2023, 7,954 in 2026); numbers written in place, the pool rebuilt for text
- [ ] 🟡 **Data record formats (not plug-ins)** — all — Rodeo: reads, writes — formats in the class list or the `TMFH` list; a new one copies a format with only its defaults under it; editing rewrites every record of it (all 47 rebuild byte for byte)
- [ ] 🟡 **Records on data (Space Data, Piping Run, Shapefile attributes, Rodeo formats)** — all — Rodeo: reads, writes — attached to an object as a type-48 aux child, before its first record without a next mark, ahead of a drop shadow; detaching clears the object's +0x10 when no aux is left
- [ ] 🟠 **Formats' tagged aux (`FSBT` text, type 119 children)** — all — Rodeo: keeps — a format's tagged type-76 child (`FSBT`, UTF-16 text after a byte-order mark) and its 119 children are not copied

### Data visualisations (76 `rOSC`, `cSCV`)

Code: `web/src/core/dataviz.ts`, `web/src/core/model.ts`

- [ ] 🟡 **Visualisation tree (`rOSC`)** — 2023 on — Rodeo: reads — one aux record at the document level; nodes u16 kind, u32 length, fields, child nodes; kind-1 visualisations with fields 0 GUID, 1 name, 2 what the values are (`""`, `C`, `OSTYLE`, `MATERIAL`), 14 criteria
- [ ] 🟡 **Values (kind-0 children)** — 2023 on — Rodeo: reads — field 1 enabled byte, 3 value, 7 fill (0 none, 1 solid, 2 pattern, 3 hatch, 7 unchanged), 8 and 9 fill colours "r,g,b", 14 pattern index, 16 pen (0 none, 1 solid, 3 line type, 4 unchanged), 17 pen colour, 27 hatch name, 28 line type name, 33 texture name; fields 34 to 45 not read
- [ ] 🟡 **Criteria** — 2023 on — Rodeo: reads — postfix u16 tokens: a field test (0x328 plug-in type, 0x305 layer, 0x306 class, 0x332 story, 0x327 object type), an operator (0x65b, 0x2a3 for classes), a name index and name; 0x647 ends a test, 0x648 ORs; object type 0x1fd is the slab (71)
- [ ] 🟡 **By a record field** — 2025 on — Rodeo: reads — `by` names a data record format; its field 3 is the field; `Space_Finish` and `FinishKey`, `Countertop 2D Edge` and `Edge Type`; fields 13, 15 and 16 not settled
- [ ] 🟡 **Visualisations applied in a viewport** — 2023 on — Rodeo: reads — `cSCV` TDMD key 2 lists the GUIDs (16 bytes each); an object takes the first whose criteria it meets with an enabled value for it; a plug-in is tested before what it holds
- [ ] ⬜ **Criteria scope tokens and object type codes other than 0x1fd** — 2023 on — Rodeo: — — the criteria's scope tokens (0x0296, 0x0302, 0x0319, 0x031d, 0x032b) and the other object type codes are not known

### Space objects (plug-in `Space`)

Code: `web/src/app/space/fieldTable.ts`, `web/src/core/model.ts`, `web/src/app/space/` (the Space tool and its finishes)

- [ ] 🟡 **Space parameters** — 2023 on — Rodeo: reads, writes — 369 fields in 2023, 376 in 2024, 377 in 2025 and 2026 (`fieldTable.ts` lists all with types and 2026 defaults); name from `11_NameDisplay` (or `11_Space Name Cust`), number, occupancy from `11_OccupantDisplay`, areas and volumes (mm² and mm³ from 2024), `Extrusion Height`, `Floor2Floor Height`, `NetElevBottomBoundNum` and `NetElevTopBoundNum` (2024 on), finishes, `Auto-Boundary`, `Show Poly`, `Boundary2DClass`, `Show 3D Detail`, `Boundary3DClass`
- [ ] 🟡 **Space path and boundary (`gtap`, `ghps`, aux polylines 21)** — 2023 on — Rodeo: reads, writes — the path is the net boundary in 19 of 28 (2023) and 26 of 28 (2026); two open polylines (gross first, net second) whose areas match `Gross Area` and `Area`
- [ ] 🟡 **Space drawing groups (`GSps`, `D2ps`, `D3ps`, `FRps`)** — 2023 on — Rodeo: writes — the plan polygon in `Boundary2DClass`, a prism between the floor elevation and the height in `Boundary3DClass`, the finish lines (2025 on, with `Space_Finish` records); replaced when the boundary changes
- [ ] 🟡 **Tagged Space records (`psew`, `OrWC`, `nbSO`, `frWC`, `IhPO`)** — 2023 on — Rodeo: keeps — none read; none holds another object's id
- [ ] 🟡 **Space label (`Space Label` format)** — 2023 on — Rodeo: writes — openvwx's own: a data record on the Space with a `Fields` text; untested in Vectorworks
- [ ] 🟠 **Space gross and net boundary difference** — 2023 on — Rodeo: — — on one or two Spaces the stored area is 0.2 % to 1.8 % less than the net polyline's; no subtraction parameter holds the difference
- [ ] ⬜ **Data Tag labels of Spaces** — 2023 on — Rodeo: keeps — no Space holds text; the names on plans are Data Tag plug-ins, and nothing ties a tag to a Space

### Marionette networks (plug-in `MarionetteNode`, `MarionetteObject2D`)

Code: `web/src/core/marionette.ts`, `web/src/core/marionette.check.ts`

- [ ] 🟡 **Node and wrapper** — 2023 on — Rodeo: reads — a plug-in object whose type-48 child has the format `MarionetteNode` (127 in the 2023 demo) or `MarionetteObject2D` (62, wrappers); 189 plug-in objects in that demo
- [ ] 🟡 **Node parameters** — 2023 on — Rodeo: reads — `NodeType`, `NodeName`, `NodeWidth`, `NodeDef_DataPorts` and `NodeDef_OIPControls` (JSON with a `data` list), `ParametricWrapper`; port counts equal `NumPortsIn` and `NumPortsOut` in 189 of 189
- [ ] 🟡 **Script (`CSPM` aux 76)** — 2023 on — Rodeo: reads — UTF-16LE text from +0x56 to a final 0; 134 records in the demo, 40 distinct texts; read only when needed; not run
- [ ] 🟡 **Ports (arcs in the node's drawing)** — 2023 on — Rodeo: reads — type-6 arcs at (y +0xb0, x +0xb8); inputs at x 0, outputs at x `NodeWidth`; arc count equals port count in 189 of 189; port order likely
- [ ] 🟡 **Wires (open polylines in the source node's drawing)** — 2023 on — Rodeo: reads — type 21, open, first vertex on an output arc, last on an input arc; each drawn twice, read once per (output, input) pair; 153 wires in the demo; no link record
- [ ] 🟡 **Networks (nodes in one layer, group or symbol definition)** — 2023 on — Rodeo: reads — the demo has two networks (36 and 91 nodes), both inside wrapper groups in symbol definitions; an input with two wires is not known
- [ ] ⬜ **Marionette `FNIP` record and the typed-control codes** — 2023 on — Rodeo: keeps — `FNIP` (39 fields, 77 unexplained bytes) not read; type codes 1, 2, 3, 4, 8, 11, 16, 17 of the controls unknown; the Python module the scripts import is not run

### Scripts kept in the drawing (palette 51, script 49)

Code: `web/src/core/docScripts.ts`

- [ ] 🟡 **Script palette (51, in the class list)** — 2023 on — Rodeo: reads — name index +0x1a; owner +0x26 (class list); body 0x80 bytes with no text; children are its scripts; read only in this layout (older files' palettes do not parse here)
- [ ] 🟡 **Script (49)** — 2023 on — Rodeo: reads — name index +0x1a; owner +0x26 (the palette's child list); aux-list pointer +0x10; u64 length +0x50 (text length + 1); flag byte +0x58 (0x5f in the one sample, meaning not known); 8-bit text from +0x59, LF line ends, read as UTF-8
- [ ] 🟡 **Script aux records (type 59 × 5, type 76 `TDMD`)** — 2023 on — Rodeo: keeps — 162 bytes, body zero (layout confirmed, meaning unknown); TDMD 124 bytes
- [ ] 🟡 **Language of a script** — 2023 on — Rodeo: reads — a Python script has `import vs` near its top; the flag byte's meaning is a guess; no Vectorscript sample known
- [ ] ⬜ **Saving a script or palette into the .vwx** — 2023 on — Rodeo: — — writing scripts or palettes into the file is not done (PARITY)

### Hatch, tile and gradient previews (119 children of 66, 108, 109, 120; line type previews)

- [ ] 🟡 **Preview images as children** — all — Rodeo: reads, writes — 256 and 64 px PNGs of a hatch, a tile, a gradient or a text style, drawn anew by Rodeo when the resource changes (`encode.ts`); a line type's are 256 square and 128 by 32 (FORMAT §4, type 119)

### Symbol definition aux records

- [ ] 🟠 **Symbol definition aux records (7)** — 2023 on — Rodeo: keeps — insertion options or thumbnails, not known; new definitions copy them from an existing one

### Parasolid bodies (see x_t.md)

Code: `web/src/core/parasolid.ts`, `web/src/app/parasolid.worker.ts`, `web/vendor/cadmpeg-xt/`

- [ ] 🟡 **Bodies waiting for Parasolid faces** — 2023 on — Rodeo: reads — the bodies whose edges don't make all their faces are kept, and the faces that come back are keyed by each body's record data; a generation changes when faces arrive
- [ ] 🟡 **Free-form surfaces** — 2023 on — Rodeo: reads (edges only) — free-form surfaces show only their edges; their Parasolid faces are meshed by cadmpeg when the worker runs
- [ ] ⬜ **Site model NURBS drape (113)** — 2023 on — Rodeo: — — the site model's drape and generic solids' NURBS child (111) are not read

## Open questions

Things the code or the notes say are not explained yet. Each is also a line above where it applies.

- Stair and column winding (answered 2026-12-06): the cached 3D faces came in partly inward because `extrudeGeometry` (`model3d.ts`) took earcut's winding for both caps and the profile's own direction for the sides, and a 3D body's faces found from its edges (`bodyGeometry`) carry no side. Extrude rings are now turned (outline anticlockwise, holes clockwise) and the caps wound down and up, and body faces from edges go through `outward` (csg.ts); the stair's signed volume is now the STL export's 5.292e9 mm³ and the column's blocks 637.5e6, 72e6 and 90e6 mm³.
- Line markers (125): what bytes +1, +5 and +6 hold (a thickness or "by line weight" setting?), what the type-125 children of plug-in objects do, and markers by class (classes carry the same 20 bytes, none in the samples uses it).
- Why the 2023 detail sheet prints the cut concrete of its first and third wall sections solid grey while the second prints the cached hatch: the three viewports cache the same pieces with the same attributes and apply no visualisation that names concrete.
- Design-layer viewports: what a type-29 entry's matrix does (identity in all 60), how a crop is stored (none in the samples), and what the varying last byte of a `TVLD` layer entry means.
- Where a 2D object of a 3D model keeps its plane: the hinge markers are in the leaf's plane, but no record places that plane.
- Drop shadow: which of the two f64s is the blur (equal in every shadow drawn).
- Wall: byte +11 of a break is 0 in all 33 breaks walked (2026-12-07). The u32s at +12 and +16 are the join ids (13 to 16) and flags at the joined L and T and 0 elsewhere; which id a 110 holds (its partner's side on wall 112, its own on 201 and 279) is not settled. The wall's `TDMD` numbers near the line in about a quarter of 2023 walls are open. The 2023 cap is 607 bytes with its u32 at +20 0 (the corpus) or 1 (the drawings FORMAT.md was measured on), so that u32 does not count a cap's bytes in 2023; what it holds there is open.
- Mesh: the 4 bytes after each vertex (`00 01 00 00` against a shared pointer-like word on the first vertices of three meshes), and the two u64s that look like addresses (2026-12-06: run-time heap-like values in all 9 public meshes).
- Texture: the keys 8 to 23 groups on the 2023 demo's plug-ins, and parts −3, −4 and −5.
- Text: the baseline-alignment values 2 and 4 are inferred, not observed; the font list's u16 and last u8 per entry; whether the 10-byte run entries after the size carry style runs.
- Heliodon: `StdMeridian`'s time-zone list (not in Rodeo); the `__C4D` hours and minutes that differ between two demos.
- Space: the 0.2 to 1.8 % area difference on one or two Spaces, and what the steps in a kept-to-walls boundary follow.
- Marionette: what the `FNIP` record holds and what the typed-control codes mean.
- Dimension: which of the two dimension-style sizes at +0xe6 and +0x10e is which, and the 4 bytes after the dimension's own fields.

## Next

Status, 2026-12-07 (batch 29, walls): item 1 (the size sweep) is the table above: no file gives sizes by itself, and the years pool to 2023 and 2027 only; item 2 (the year table as the fallback in `wallBreaks.ts`) is proven on the eleven wall files (`wallBreaks.check.ts` with `ROSETTA_DIR`) and by a door into the 2023 `with_door_window` wall (`wallInserts.check.ts`); item 3 (2027 sizes) is in the table; item 4 (110, 116, 124) is the join line; item 5 (+11, +12, +16) is the break list line. The old lead 1 (single-wall drawings read no list) is done.

New leads from this round, best first:

1. A two-component symbol and a peak, in any year: no file in the corpus has either. A two-component symbol gives the per-component size, so the year table could cover walls of two; a peak settles the third kind. Moves the 2023 and 2027 break lines to ✅ if a file shows them.
2. The walls of the 2022, 2024, 2025 and 2026 layouts: the four saves of each year hold no wall. A save of a drawing with one wall (and one with a door) in each year would measure its caps and symbols, and would let the table cover each year.
3. Which id a 110 holds (its partner's side or its own, see the join line): a second joined case with a DWG would settle it, and the 110's u32 at +8 (1 or 2) and the 116's body.
4. What a 2023 cap's u32 at +20 is: 0 in the corpus and 1 in the drawings FORMAT.md was measured on, the cap 607 bytes either way. Settling it lets the year table take caps holding 1.
5. Which active-layer field the 44 flag matches (the first layer's 44 in 102 files): a save with the active layer moved would settle it.
6. Markers' +1, +5 and +6 and the drop shadow's blur: a drawing with each setting changed once (the option.* cases name no setting in the corpus, so the scripts would have to come with them).
7. The 79 pattern table against a drawn pattern fill: the index that pattern 35 names is not one of these rows.

Done 2026-12-06: item 4 (the sweep's start and pitch, swapped in this page before) and the located part of item 10 (the types are located; see the ⬜/🟠 line above). The rest, best first.

The most useful work left on the objects, best first. Each names the lines it would move.

1. Line markers and drop shadow bytes (125 bytes +1, +5, +6; 101 blur against offset): a private drawing with each setting changed once would settle both, and they are common on every drawn object. Moves 125 and 101 to ✅.
2. Common attribute block: check colours and opacities (+0x54 to +0x5f) on a file with a changed fill and pen; moves the attribute-block lines to ✅.
3. Walls: the join's 110 pairing (which side its +2 id is) and the peak and two-component symbol sizes, all unseen in the corpus. Moves the join line to ✅ and the break size line to ✅ for 2023 and 2027.
6. Mesh vertex words: what the first run of vertices with a pointer-like word means (is it the first face's corners, a saved selection, or stale memory), and what `00 01 00 00` says. Found in 3 of 9 public meshes; a drawing with a mesh whose faces are drawn one at a time would show it. Moves 40.
7. Worksheet cell borders, text colour and font (the image's +0x24 to +0x42 entries): moves 56 and the cell format line.
8. Viewport `ntcs` section line group and the crop object of a design-layer viewport: moves the viewport section line and design-layer crop lines.
9. Dimension: the second dimension-style size, the nested 63 in 2024 and later, and angular, radial and ordinate dimensions (none is native yet): moves 63.
10. Remaining unidentified types (26, 27, 28, 44, 70, 77, 78, 88, 123): located in the public corpus (2026-12-06), not decoded. Start with 70 (the roof style's default component: its 1.1458 and 300 against the roof style's own fields) and 44 (the +0x1c flag against a layer's visibility or lock). 39 is in no public file. Moves the line to 🟡 or ✅ when a field is named.

Status, 2026-12-06 (vwx-objects round 5): item 1 (dimensions): the 63 points, offset and sizes are checked against the DWG exports (`dimension63.check.ts`; 9 cases, 10 records; the measurement and text are not, the DWG reader drops them); the angular and radial dimensions are 63 records too, and the rosetta corpus has no nested 63 (the 2027 sources add an `IhPO` aux). Item 2 (worksheet cells): not done, the corpus has no PDF export of any case (only the DWG and the vwx saves), and no case sets a border or a text colour. Item 3 (viewports): not done, for the same reason (no PDF; the DWG viewport content was not compared). Item 4 (unidentified types): census done (see the 🟠 line above), no field decoded except that 44's +0x1c (+0x6c in a record) is not the layer's kind, visibility, scale or projection. Item 5 (walls): byte +11 and the u32s measured on ten wall records (see the break list line); the join ends are the only nonzero values. Items 1 and 2 of the Next list (line markers, drop shadow, attribute colours): no rosetta case has a line marker (125), a drop shadow (101) or a changed colour: the option.* and planar.* cases (10 with a 2023 save) hold none, so they stay open. Dimension markers (125 children of the dimension lines) exist in the dimension cases and are a lead for the marker bytes.

Status, 2026-12-06 (batch 7): item 3 has the wall's 2027 against 2023 measurement above, but the break list bytes and the record's unexplained bytes are not worked out.

Status, 2026-12-06 (batch 10, stairs and columns): item 5 read (the Simple Stair and Column2 parameters by name, and their solids against the STL exports, see the plug-in lines above); both are already drawn from their cached children, now wound outward (see Open questions). Stair and column are no longer in the list.

Status, 2026-12-06 (batch 9): item 4 done (the sweep's pitch and start were swapped in this page; the public `spatial.sweep.asym` settles it, see the sweep line); item 6 measured (the words and addresses, not yet read); item 10 located (the types are in the public corpus). Walls: the 2022 to 2026 rosetta saves hold no wall, so no year step can be measured (see vwx.md, export walls).
