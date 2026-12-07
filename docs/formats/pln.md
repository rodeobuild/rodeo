# Archicad (.pln, .pla, .tpl)

Graphisoft's building-design program. A `.pln` is a project, a `.pla` a project archive (it also packs the project's library parts), and a `.tpl` a template. Since Archicad 17 the file is a "random object file": the 8-byte signature `ROF FDB `, a 32-byte header, then allocations (`BL` blocks sized in 16-byte units) and QuickLZ-compressed groups that expand into more of them, back to back to the end. Each allocation holds one object of Archicad's object database (a class GUID, a 23-byte header, the class data). Nothing is published by Graphisoft about the layout; every class layout here was measured on Graphisoft's sample projects and on files saved by the program. Rodeo reads the model from those objects, not from an IFC export. It does not write `.pln` files; Archicad's own route to Rodeo's model is IFC, which Rodeo reads and writes separately.

| | |
|---|---|
| Kind | program |
| Extensions | `.pln`, `.pla`, `.tpl` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#archicad-pln-pla-tpl) has the import/export tick for every version |
| Byte notes | the layout comments at the top of each file in `web/src/import/archicad/` and of `web/src/import/pln.ts`; no FORMAT.md section yet |
| Rodeo code | read: `web/src/import/pln.ts` (container, preview, meta, Project Info), `web/src/import/archicad/` (objects, attributes, construction, structure, drafting, libparts, geometry, building model), `web/src/app/archicadImport.ts` and `plnImport.ts` (the drawing); write: none |
| Checks | `web/src/import/pln.check.ts`, `web/src/import/archicad/*.check.ts`, `web/src/app/archicadImport.check.ts`, `web/src/app/plnImport.check.ts` |
| References | [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) (Archicad 24 to 29 loader, spec v0.9), [IOExtend/PlaIO](https://github.com/IOExtend/PlaIO) (container only), [helenkwok/pla-open](https://github.com/helenkwok/pla-open) (container, stories, walls, openings). Licences not checked in the open-source survey (`arch-bim-a`). Graphisoft's Archicad API devkit is for add-ons and says nothing of the file. |
| Test files | Graphisoft's public sample projects: Hillside House, Water Educational Center, Vacation Home, Villa Patio, Gino 16 (Archicad 25), the Austrian and German Archicad 30 demo projects, and a Graphisoft Japan Archicad 28 sample. Every other sample named in the code is a private sample. |
| Last swept | 2026-12-07 against `239e787d`; Archicad 30 measured (its marker, the walls' footprints moved to their own objects, the page's import cost); Archicad 28, the pre-17 header and surface textures updated before it; earlier: Word line spacing and styles read, symbol line types decoded; junction objects read (`junctions.ts`) |

## Versions

The row for each version is the one in [docs/VERSIONS.md](../VERSIONS.md#archicad-pln-pla-tpl). Markers are the bytes the code reads to tell versions apart. Archicad 25, 27, 28 and 29 share one object database (the class GUIDs are the same from 24 to 29, per the survey); what differs is the base-class version chain that precedes each class's data.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 8 to 16 | No `ROF FDB ` signature. Projects, archives and templates start `WW` (Windows) or `mm` (Mac), a u16, then the version times 1000 as a little-endian u32 (6500 for 6.5, 11000 for 11, 12001 for 12, in Graphisoft's own example files); failing that, the version named as text in the first 64 KB (`olderArchicadVersion` in `web/src/app/archicadImport.ts`). The rest of the layout is unknown. | Not read. The file is refused and the message names the version it was saved with (11, 12 and 6.5 checked in fileKinds.check.ts and archicadImport.check.ts). | ⬜ refused, no reader (the version header is read) |
| 17 | `ROF FDB ` signature, then the 32-byte header | First version with the ROF container. The container is read (preview, meta, Project Info); the element layouts are not (only 25, 27 and 29 are decoded). | 🟡 container and the three objects only |
| 18 to 24 | Same container as 17 (the survey: "records differ") | Element records differ from 25 and are not decoded. Project Info and meta read; the model is not. No file of these versions is in the tests. | ❔ container only, no file seen |
| 25 | Base-class chain `07 00 04 00 82 00` before `03 00 00 01` (drafting); `04 00` then `82 00` in the element chain; attribute block `0x82` | The first decoded version. Element data starts after the header with no 16-byte prefix. A beam's anchor sits at block+97. Some beams and columns have no 3D cache (a 0x72-byte block). Column ID block 200 bytes. Walls store a zero 3D box (see Wall). | 🟡 model read, Hillside House and Villa Patio checked |
| 26 | Not named in the code. Its one known difference: `VBElem::Opening` (shafts, pipe and duct holes, facade slots) exists from 26 on. | Openings cut walls and slabs. | ❔ VERSIONS untested: no file saved by 26 seen. Graphisoft's public samples are saved by 25, 27, 28, 29 and 30 (each file's plan meta says which) |
| 27 | Base-class chain `09 00 82 00` before `03 00 00 01`; attribute block `0x82` | No 16-byte-plus-m block before the class data (29 has it). Camera name sits 16 bytes before 29's; view cone a byte after. Wall gable list is read in the wall body. | 🟡 model read, samples checked |
| 28 | As 27 (`09 00 82 00`) but one base class's version is 3 (the fifth from last of the class versions after the repeated class GUID; 2 in every 25 and 27 element). Elements on other bases (2D drafting, rectangular segment shapes, which keep a 3 there in every version) have no block, so the rule needs the 09 too (`chainLayout` in objects.ts tells 25, 27, 28 and 29 apart) | That class opens the data of every element built on it with a block: a u32 length m, then m bytes (98, all zero, in every element seen), before the element's header; 29 keeps the same block after its 16 bytes. 28's walls have no second gable list, as 29's. Many of the sample's cached wall footprints and boxes are stale (copies moved or trimmed without being redrawn). | 🟡 model read: Graphisoft Japan's 28 sample reads walls 1281/1281, slabs 374/374 and every roof, mesh, morph, beam, column, stair, railing and zone, with no records unread (commit `53e72cae`, on main since 2026-12-06) |
| 29 | Base-class chain `09 00 83 00`; attribute block `0x83` | Element data begins with 16 bytes, a u32 m and m bytes (roofs keep 8 bytes more than walls). Attribute and element headers gain fields. Cameras and the "Air Space" fill (0% solid in 29, a vectorial fill with no lines in 25) differ. | 🟡 model read, samples checked |
| 30 | Not the header, the base-class chains or the attribute block: those are 29's in both public 30 files (every class's base versions match Villa Patio 29's; six classes carry a base-class GUID that differs in each of the three files, so it is a per-file key). The file's plan meta says it: `savedWith` 30 and `startedIn` 28 in both (29's says 29, `readPln`). What differs is the walls' caches: a wall's own footprint is an empty polygon (no vertices, bounds at ±1e34) in all 256 Austrian and all 356 German walls (Villa Patio 29: 386 of 387 filled), and no German wall keeps a 3D box. The Austrian footprints that exist sit in an object of class 0d9d7c5f… (Walls), 73 of 256; the two Austrian walls with a box are complex-profile walls, whose box is the profile's extent | 🟡 both 30 files read whole under Node: Austrian walls 256/256, slabs 93/93, roofs 58/58, meshes 12/12, morphs 45/45 (248 straight walls come in as walls, the rest as bodies); German walls 356/356, slabs 499/499, roofs 30/30, meshes 13/13, morphs 173/173. The 73 footprints lie on their walls' faces; the 2 boxes agree with their profiles. The other 183 Austrian walls and all German walls have no stored footprint to check. Opening the Austrian project closes the test browser's page on the big samples (see Open questions) |

## Ledger

Each line gives what Rodeo knows of one part of the file. `Code:` names the file that reads it.

### Container, header and objects

Code: `web/src/import/pln.ts`, `web/src/import/archicad/objects.ts`

- [x] ✅ **ROF signature** — 17+ — Rodeo: reads — `ROF FDB ` in bytes 0 to 7, checked in full (`isRof`); a file without it is refused, and older files get the message in `archicadImport.ts`
- [ ] 🟡 **File header** — 17+ — Rodeo: skips — 32 bytes (0x00 to 0x1f; the first allocation starts at 0x20). The layoutVersion and formatVersion fields (raw hex, per the survey's PlaIO reader) are not decoded
- [ ] 🟡 **Allocation header ("BL" block)** — 17+ — Rodeo: reads — size in 16-byte units (u32 at +2), class tag (u16 at +6), form byte (+9: 0xBn plain with a u32 length, 0xAn stored with a u16 length, or u32 when n ≥ 7), stored-mode byte (+10: 0x84 as is, 0x85 zero mask, 0x86 QuickLZ), payload at +27 (plain), or +8 bytes more in mask and QuickLZ forms. Bytes +0 to +1, +7 to +8 and the rest of the header's GUID and length fields are not decoded
- [ ] 🟡 **QuickLZ level 1 chunks (stored mode 0x86)** — 17+ — Rodeo: reads — header of 3 bytes (short) or 9 (long), packed bit, level from flags; level 1 only (other levels throw "isn't read"); a match is a hash of three bytes, the table kept as the compressor kept it
- [ ] 🟡 **Zero-byte mask (stored mode 0x85)** — 17+ — Rodeo: reads — expanded by `zeroMask`; the expanded size is the u32 after the stored length
- [ ] 🟡 **Compressed group** — 17+ — Rodeo: reads — 16-byte magic `79 a8 a9 96 45 b4 4a f3 98 38 33 c3 3a 06 1b 06` at its start; the expanded size is read from the group; it holds allocations back to back; opened only when an object isn't found outside groups
- [ ] 🟠 **Free space and system blocks (tags 0xF000 and up)** — 17+ — Rodeo: skips — database's own blocks (free space, directories) are walked past in 16-byte steps; their contents are not read
- [ ] 🟡 **Object header (23 bytes after the class GUID)** — 17+ — Rodeo: skips — `02 00 00`, a u32 sequence number, four zero bytes, a u32 stamp, four zero bytes, a u32; the class data (OBJECT_DATA) is taken from after it. The sequence number and stamp are not used
- [ ] 🟡 **Class GUID at the payload's start** — 17+ — Rodeo: reads — 16 bytes, the same in every version; the key objects are gathered by
- [ ] 🟡 **Tail of the object's class data** — 17+ — Rodeo: — — the last u32 of the object (length of its first section) and the links section (u32 length, u16 1, entries of tag, link-type GUID and targets: 11/01 owned links, 12/02 back-links to an owner) are read by the construction and structure decoders; the rest of the links section is not
- [ ] ⬜ **Undecoded classes** — 17+ — Rodeo: counts — objects of classes no decoder names are gathered and counted as "records that couldn't be read" when a decoder fails on one (`problems`); their contents are not read

### Project preview, plan meta and Project Info

Code: `web/src/import/pln.ts` (`readPln`). No code in the app calls `readPln`; only `pln.check.ts` does, so none of these reaches the drawing.

- [ ] 🟡 **ProjectPreviewAndCreditData (class 988b37d8…)** — 17+ — Rodeo: reads (readPln) — the preview PNG (PNG signature, length from the chunks) with its width and height
- [ ] 🟠 **Credit picture after the preview** — 17+ — Rodeo: skips — a second PNG in the same object; not read
- [ ] 🟡 **PlanMetaInformation (class ba0d826f…)** — 17+ — Rodeo: reads (readPln) — Archicad version the plan was last saved with and started in (`version`), and their times (`time`)
- [ ] 🟡 **PIF::ProjectInfo (class ea2d06e2…)** — 17+ — Rodeo: reads (readPln) — the filled-in Project Info fields as labelled pairs, in Archicad's order, custom fields after; empty fields handled by the `empty` flag. Which Project Info field types exist beyond text is not checked. Archicad 30: the object is there (Austrian 9964 bytes, German 7436, Villa Patio 29 10932) and its values are German text, but the pairs are not in 29's label-then-key order, so `readPln` finds no fields in either 30 file (`pln.check.ts`: "0 Project Info fields"); not decoded, and only the check reads it

### Stories and the project's databases

Code: `web/src/import/archicad/attributes.ts`, `web/src/import/archicad/drafting.ts`

- [ ] 🟡 **EDB::Floor (story)** — 25 27 28 29 — Rodeo: reads — name at OBJECT_DATA+8, i16 story index (negative below the ground story), u8 show on sections, then u16 and u32 (not used); the element list it holds is not used
- [ ] 🟡 **EDB::FloorGeometry (level)** — 25 27 28 29 — Rodeo: reads — f64 level in metres above project zero at OBJECT_DATA+8, last field the Floor's GUID
- [ ] 🟡 **EDB::FloorStructure (story list)** — 25 27 28 29 — Rodeo: reads — the database's floors (u32 count and GUIDs) and the database; one more floor than the stories, whose level is the top of the top story (dropped; gives the top story its height)
- [ ] 🟡 **EDB::FloorIndirection (top-linked story)** — 25 27 28 29 — Rodeo: reads — the story a wall, column or stair is linked to at its top (link 47cc487b…, or 2dbcbe5e… for columns) and its own link to the Floor (805bf9ba…)
- [ ] 🟡 **Project navigator** — 25 27 28 29 — Rodeo: reads — story count and order from EDB::Floor, FloorStructure and the database classes below; the layout order in the navigator is not read
- [ ] 🟡 **Database classes (floor plan, section, elevation, interior elevation, detail, worksheet, layout, master layout, 3D document, hotlinked module, IES common drawing)** — 25 27 28 29 — Rodeo: reads — each object's owning database is found by its class (`DATABASE_CLASSES`); drafting inside a section, elevation, detail or worksheet goes to a hidden design layer. Master layouts (dd231e04…), 3D documents (c2bb4499…) and IES common drawings (623bfe0d…) are recognised but their contents are not drawn
- [ ] 🟡 **Hotlinked module database** — 25 27 28 29 — Rodeo: reads — a module's own copy of its elements is not placed; the module's placed copies are, with their own stories; one sample has twelve modules
- [ ] 🟡 **Interior elevation database (a577a69b…)** — 27 — Rodeo: reads — section-like database with its own sight cache; unnamed in the files read, seen only in an Archicad 27 file

### Attributes (layers, pens, materials, fills and the rest)

Code: `web/src/import/archicad/attributes.ts`

- [ ] 🟡 **ADB::AttributeSet and ADB::AttributeContainer** — 25 27 28 29 — Rodeo: reads — one set per database; a container per kind with a 4-letter tag stored reversed ("2YAL" for layers), the current attribute's GUID, its members (01 and a reference type with a u32 count; 11 one GUID; 12 none) and its set. The set's last reference tells the project's database from a module's (`MAIN_DATABASE`)
- [ ] 🟡 **VBAttr::Layer** — 25 27 28 29 — Rodeo: reads — name, index, intersection group (u32 at OBJECT_DATA's own data); flags 1 hidden, 2 locked, 0x10 forced to wireframe. Other flag bits not decoded. When no layer holding walls, slabs, openings or objects is shown (one Graphisoft sample keeps 47 of its 48 layers off), those layers start shown and the import says so (45177b9e, 0450cb1f)
- [ ] 🟡 **VBAttr::LayerComb (layer combinations)** — 25 27 28 29 — Rodeo: reads — per layer: hidden, locked, wireframe (u8 each) and an intersection group (i32). Unnamed combinations with index 0 are view snapshots and are skipped
- [ ] 🟡 **VBAttr::PenTable (pens and pen sets)** — 25 27 28 29 — Rodeo: reads — 255 pens of u16 4, u32, name ("Pen1"…), index, 12 bytes (not decoded), f64 weight in mm on paper, u16 red, green, blue (0..65535), 4 bytes, description. Pen tables of a view's settings (VBD::PenSet) are not returned
- [ ] 🟡 **VBAttr::Material (surface)** — 25 27 28 29 — Rodeo: reads — colour (u16 x3), ambient, diffuse, specular, transparency, shine, transparency attenuation, specular and emission colours, texture name, texture flags (kept raw), texture width, height and rotation; the name finds the picture in the embedded library and the width and height size it in 3D (96193a05), the flags and rotation are not used. The rendering engine's parameters after them are not read; the second copy of the hatches in the profile is separate
- [ ] 🟡 **VBAttr::BuildingMaterial** — 25 27 28 29 — Rodeo: reads — ID, intersection priority (u32), cut fill and cut background pen (i16, -1 none), surface, fill orientation, thermal conductivity, density, heat capacity, embodied energy and carbon (f64). The u8 values and the two strings after each group are not decoded
- [ ] 🟡 **VBAttr::CompWall (composite)** — 25 27 28 29 — Rodeo: reads — total thickness (f64), skin count, 48 skin slots (building material, frame pen, kind 1 core, 5 finish, 6 other, thickness), 49 skin lines (line type reference and pen). Flags 4 walls, 8 slabs, 0x10 roofs, 0x20 shells
- [ ] 🟡 **VBAttr::Profile (complex profile)** — 25 27 28 29 — Rodeo: reads — its hatch records (fill pen, background pen, fill, building material, polygon with arcs and contour ends). Its vector image's second copy of the hatches is not read
- [ ] 🟡 **VBAttr::Fill, vectorial** — 25 27 28 29 — Rodeo: reads — bitmap pattern (8 bytes), x and y spacing, angle, symbol layout (4 f64), kind 0, hatch lines (spacing, angle, offset, origin, dash and gap lengths). Flags 1 scaled with the model, 2 cut, 4 drafting, 8 cover. Drafting fills draw their hatch lines (e553bbcc): the fill's spacing and angle, sized on paper at the plan scale or with the model, then the drawn fill's origin and matrix, cut to the outline by the DXF importer's pattern clipper
- [ ] 🟡 **VBAttr::Fill, solid** — 25 27 28 29 — Rodeo: reads — kind 2 with its percent (f64); "Air Space" is a 0% solid fill in 29
- [ ] 🟡 **VBAttr::Fill, gradients (kinds 4 linear, 5 radial)** — 25 27 28 29 — Rodeo: reads — drawn as gradients from the fill's pen colour to its background pen's (or to clear when it has none), laid from the drawn fill's origin along its own axes, or across the outline when laid from the project's origin (3858ffa0). Nothing after the kind is read, so whether a gradient keeps parameters of its own there is not known
- [ ] 🟡 **VBAttr::Fill, image (kind 6)** — 25 27 28 29 — Rodeo: reads — the image's name; the picture is the library file of that name less its extension (packed or embedded library), drawn as its average colour over its opaque pixels (0b415836). The image's size, tiling and other fields are not read; a picture the browser can't open (TIFF) keeps the background colour
- [ ] 🟡 **VBAttr::Fill, symbol (kind 1)** — 25 27 28 29 — Rodeo: reads — the cell axes (two f64 points before the kind), then u16, u32 dot, line, arc and filled-shape counts, the dots (f64 x, y), lines (two points) and arcs (start point, centre, f64 angle), as Archicad's API_SymbolHatchDef; then a u32 byte length and the filled shapes: u32 point, contour and arc counts, u32 0, an unused point (16 bytes), the points (each contour closed), a leading u32 0 and the contour ends, the arcs (u32 from and to points, 1-based, f64 angle). The 89 bytes after the shapes are the same in every sample and not read. Drawn repeated along the cell lattice like a hatch and cut to the outline even-odd, filled shapes in the fill's pen (685d5536, 21afd6c5, 81949346)
- [ ] 🟡 **VBAttr::LineType** — 25 27 28 29 — Rodeo: reads — solid and dashed line types (dashes and dots as groups with kind 2 and 3); definition scale, period, height; fixed or model-scaled (lengths in mm for fixed). The 100 bytes after the kind are not decoded
- [ ] 🟡 **Symbol line types (kind 3)** — 25 27 28 29 — Rodeo: reads — the groups of a symbol line type (u32 id, u16 item kind, u16 count, f64 values): kind 3 runs (start, length), 9 straight pieces (four values each), 11 circles (centre, radius), 12 arcs (centre, radius, start and end angles); the period and height are the symbol's spacing and size. Kinds 1, 2, 4, 6, 7 and 8 and above are counted, not read. The bytes after the groups are 0xff padding in most (checked on gino16_ac25: 28 symbol line types, 42 line types in all, all decode) or another table (a UTF-16 name in "Plastica a bolle", not read). Not drawn yet: the import doesn't use line types (the drawing is solid)
- [ ] 🟡 **VBAttr::RoomCat (zone category)** — 25 27 28 29 — Rodeo: reads — code, stamp file name, stamp name, colour (u16 x3); stamp parameters not read
- [ ] 🟡 **GeoLoc::GeoLocation** — 25 27 28 29 — Rodeo: reads — sun-study date (u16 year, month, day, hour), longitude, latitude, altitude (f64), time zone (i16 minutes), project north (f64, degrees; default 90). Found by its date, as its start moves between versions. Working units (AM::UnitSettingsObject) and the survey point are not read
- [ ] ⬜ **Renovation status** — — — Rodeo: — — named in a comment on a view's element records in `web/src/import/archicad/geometry.ts`; no class read
- [ ] ⬜ **MEP systems** — — — Rodeo: — — no class named in the code or in the survey
- [ ] ⬜ **Element properties and classifications** — — — Rodeo: — — not read from the .pln (see Properties below)

### Walls and their shapes

Code: `web/src/import/archicad/construction.ts`, `web/src/import/archicad/building.ts`

- [ ] 🟡 **Wall (class 8245654f…)** — 25 27 28 29 — Rodeo: reads — ID, reference line (begin and end x, y), thickness at +0x4d and at its end (+0x55, trapezoids), arc angle (+0x75), top offset, height (+0x99), bottom offset (+0xa1); a top linked to a story keeps its top there; profile type (u16 at +0xb8: 0 straight, 1 slanted, 2 double slanted) and slant angles (+0xba, +0xc2); building material (i32 at +0xd7), structure (u16 at +0xe1: 1 basic, 2 composite, 3 complex profile), composite (i32 at +0xe5); reference-line location and offset; the footprint polygon. Surfaces (+0x38, +0x3e, +0x44): which side is which is not confirmed. Its 3D box is zero in 25 and 27
- [ ] 🟡 **Straight upright wall** — 25 27 28 29 — Rodeo: reads — a wall on its centreline with its composite's skins as components (building.ts)
- [ ] 🟡 **Curved, slanted and trapezoid walls** — 25 27 28 29 — Rodeo: reads — their plan outline standing from foot to top as a 3D body (building.ts); slanted walls lean as Archicad leans them
- [ ] 🟡 **Polygonal walls** — 25 27 28 29 — Rodeo: reads — a nonzero byte at E+0xcc adds a block (corner count and a Polygon2D outline) that moves the later fields; the outline comes in as 3D. The rest of that block is not decoded
- [ ] 🟠 **Gable records** — 25 27 28 29 — Rodeo: skips — 22-byte records (06 00, a GUID, u32) in 25 and 27 and at +0xe9 in the element body; located, not used. 28 and 29 walls have no second gable list
- [ ] 🟡 **Complex-profile wall (link 32763ee6…)** — 25 27 28 29 — Rodeo: reads — the profile's geometry comes from the linked object (98652b46…, a vector image) and runs along the wall; the profile's attribute index is not stored inline
- [ ] 🟡 **Wall footprint polygon** — 25 27 28 29 — Rodeo: reads — the plan outline (some are stale copies; many 25 files store none, so the reference line, thickness and offsets are used). A straight wall's cached outline is used only when every point lies within its thickness and reference offset (and 5 cm) of the reference line, between its ends (`footprintOnWall`, building.ts); otherwise the wall is drawn from its reference line, since the 28 sample keeps outlines a bay away from walls Archicad moved. The 77-byte tail after the footprint (a u32, the 3D box in 29, six i32 and a byte) is not decoded in full
- [ ] 🟡 **Wall footprint object (class 0d9d7c5f…)** — 29 30 — Rodeo: reads (`construction.ts`, `wallFootprints`) — when a wall's own footprint is empty, the first polygon of the object tied to it (a tag 12 link of type 67e6e5e6… to the wall) is its footprint. 73 Austrian walls have one (Archicad 30; Wan_inn_050 and its like, each polygon's bounds the reference line ± the thickness, all 73 on their faces); the German file has none. Villa Patio 29 has 412 such objects naming 163 walls beside the walls' inline footprints (the two checked agree with them). Each object's first section holds two polygons, 247 bytes each; the second is not read (Austrian Wan_inn_050: y 13.32 to 16.36 where the first runs 13.40 to 16.63, so a trimmed or joint outline, not known). Tag 1 (Austrian) or tag 11 (Villa Patio 29) links to a 918a8d05… element (one or three targets, not read). Test: `construction.check.ts` (`stored footprints on the faces`)
- [ ] 🟡 **Element header (every construction class)** — 25 27 28 29 — Rodeo: reads — flags byte, layer (i32), story (i16 plus u16), serial (u32), element ID (UTF-16 with a u32 count); 25 has ten more bytes. In 28 and 29 a block (u32 m, m bytes) comes before it, after 16 bytes of 29's own; the m bytes are 98 zeros in every 28 element seen and are not decoded. The home story is the element's link to its EDB::Floor (0312b679…)

### Slabs, roofs, meshes, morphs and shells

Code: `web/src/import/archicad/construction.ts`, `web/src/import/archicad/bodies.ts`

- [ ] 🟡 **Slab (class Ceil, 75125c94…)** — 25 27 28 29 — Rodeo: reads — level (f64), reference plane (0 top, 3 bottom), offset, thickness, two surfaces (top and bottom, order not confirmed), building material, structure (u16 1 basic, 2 composite), composite; outline polygon; the 3D box. Heights from the home story
- [ ] 🟠 **Slab texture projection record** — 25 27 28 29 — Rodeo: skips — a type (u32) and type-dependent data
- [ ] 🟡 **Slab edge records (per outline edge)** — 25 27 28 29 — Rodeo: reads — edge id, trim type (u16), edge angle (f64), an overridden surface; the trim types are not named
- [ ] 🟠 **Slab default edge record** — 25 27 28 29 — Rodeo: skips — the side surface record with no id; its bytes are not decoded
- [ ] 🟡 **Roof (class Roof, 21764c9d…), single plane** — 25 27 28 29 — Rodeo: reads — thickness (f64), two surfaces, building material, structure, composite (from attributes after the surfaces), pivot line midpoint and direction (2x2 rotation), level at the pivot line (f64, at o+131), slope in degrees (o+140), pivot line end and begin (o+148, o+164), the side it rises on (i16 at o+180: -1 the left of begin→end, 1 the right; b630665b), a u16, and the outline polygon at o+184 with edge records. The underside is level + d·tan(slope), d measured towards the side it rises on; the top is a thickness / cos(slope) above it. Checked against the drawings in sections: 125 of the 127 roofs the 11 Graphisoft samples draw agree, the other two within 5 cm
- [ ] ⬜ **Multi-plane roofs** — — — Rodeo: — — pivot polygons and per-edge slopes; no sample has one, so their class and layout are unknown
- [ ] 🟡 **Mesh (class 46ee2f8f…, terrain and roof meshes)** — 25 27 28 29 — Rodeo: reads — level (f64), surfaces (top, sides), skirt (f64 at +0x37), outline polygon, level points (x, y, z and id), ridge ends, outline heights above the level.
- [ ] ⬜ **Mesh triangulation cache** — 25 27 28 29 — Rodeo: — — each mesh owns one (MeshTriangulationCache); not read
- [ ] 🟠 **Mesh texture record** — 25 27 28 29 — Rodeo: skips — located after the outline heights; not decoded
- [ ] 🟡 **Morph (VBElem::FreeShape, class 7b3c36e6…)** — 25 27 28 29 — Rodeo: reads — a byte, two u16, placement as a 3x4 matrix (rows x', y', z' from the body's (x, y, z, 1)), z above the home story; a morph made only of edges comes in as its edges
- [ ] 🟡 **Body (VBElem::BodyData, class ad8c58f1…, link 6bfa7fd5…)** — 25 27 28 29 — Rodeo: reads — the faces of a morph's or a roof's body (building.ts uses them as bodies); its internal fields are read as the reader needs
- [ ] 🟡 **Revolved shell (class 6620e48d…, its name not stored in any sample)** — 25 27 28 29 — Rodeo: reads — placement point, 3x4 matrix, profile polyline with arcs (x along the axis, y out from it), slant, revolution angle (pi/2, 2pi or pi/2 for a plain one), segments a circle is drawn in. Checked against the domes of one sample, whose 23 shells match Archicad's own sections
- [ ] ⬜ **Extruded and ruled shells** — 25 27 28 29 — Rodeo: counts — left out, counted in the import summary; a slanted or distorted revolution is also not read. No public sample of the named folders has a shell class: a class census of the 12 public files of the named folders (Gino 16, M2V, Hillside 27 and 29, Villa Patio 27 and 29, the other AC29 samples, the two AC30 demos, Japan AC28 and the Japanese structural project) finds 6620e48d… in none, and no class whose object reads as a shell with a placement matrix. Shells in the one sample that has them are not in the public set, so no extruded or ruled shell can be decoded from public evidence yet
- [ ] 🟠 **Wall profile object (class 98652b46…)** — 25 27 28 29 — Rodeo: skips — the complex profile's own copy of its vector image, reached by link 32763ee6…; not decoded beyond the wall's use

### Connections and junctions

Code: `web/src/import/archicad/construction.ts` (its comment), `web/src/import/archicad/structure.ts`

- [ ] 🟡 **Wall-slab, wall-beam, column-wall, beam-slab, slab-column, beam-beam and beam-column junctions** — 25 27 28 29 30 — Rodeo: reads (`archicad/junctions.ts`) — the class and the two elements each links (by the class of the object it names: wall ff774432… WallSlab, 6e03b09e… WallBeam, 5fc45972… BeamSlab, 831738d5… SlabColumn, f5dae0a9… ColumnWall, 6131ee92… BeamBeam, 0500f6f7… BeamColumn), its JunctionSet, and its links and tail as stored. Not built into the model. Every record of the 6 public files it was run on reads (Gino 16, Villa Patio 27 and 29, Hillside 29, the Austrian and German Archicad 30 demo projects' AC30 file, and Japan AC28), and every element it names is in the file. Unknown: which element cuts which, the priority, the joint's place, the first-section byte 7 (0 to 3 in WallBeam records), and the bytes after a junction's links (a WallBeam's: c0 f0 2e f6 b9 e1 d8 0c d6)
- [ ] 🟡 **JunctionSet (class 73646b94…, one per file; two in the Japanese AC28 sample)** — 25 27 28 29 30 — Rodeo: reads its GUID only (the owner each junction names through link 1e3613fe…; 28008 bytes in Villa Patio 27, not read). Its own contents are not read
- [ ] 🟡 **NWall (class 4926126852…) and NWallGroup (class d4fb6733…, named only by the NWall's link ed57b590…)** — 25 27 28 29 30 — Rodeo: reads — an NWall's walls (its tag 02 link 06027a0e…, two to six walls at one point) and its group (the NWallGroup, by ed57b590…). Not built. Unknown: the joint's position along each wall, and the link 98b661df… (named nWalls in the class table, one target or two) and the NWallGroup's own fields
- [ ] ⬜ **Junction-like classes not read** — 25 27 29 — Rodeo: — — bae7ba61… (one per wall, one link to a wall, 387 in Villa Patio 27), 0d9d7c5f… (474 in Villa Patio 27: a tag 11 link to 918a8d05… and a tag 12 link to a wall), d7f2ff8f… (14 in Villa Patio 27, a beam segment and 918a8d05…), a061f193… and 8976f0d8… (wall-only, 17 to 26 objects); not identified
- [ ] ⬜ **Curtain wall junctions and accessories (cwJunction 71414c83…, cwAccessory e535c29b…)** — 25 27 28 29 — Rodeo: — — not built; a junction or accessory is left out (building.ts)

### Openings

Code: `web/src/import/archicad/construction.ts`, `web/src/import/archicad/building.ts`

- [ ] 🟡 **VBElem::Opening (class 79aa4667…)** — 26 27 29 — Rodeo: reads — its host (5fb3f549… link), frame in the host's own coordinates (a wall: x along its line from the begin, z up from its foot; a slab: x, y from its lowest-numbered corner), anchor (1 middle, 2 top middle), and a rectangle, circle or own outline. Cut through walls and slabs; across a slab's edge it notches the slab; one that cuts a slab in two leaves two slabs. Opening in curved, slanted, profiled or body walls is not cut
- [ ] 🟠 **Opening in an element other than a wall or slab** — 26 27 29 — Rodeo: skips — counted as not cut
- [ ] 🟡 **Openings past their wall's ends** — 26 27 29 30 — Rodeo: reads — cut in the straight wall on the same story whose line it stands on, where a wall was split after it was placed; cut in nothing when no wall stands there (counted). Austrian 30: 7 of 137 hosted openings (in AW_Däm_005 and _006, wall pieces 0.25 m long, shorter than the openings) lie past their piece's ends; `libparts.check.ts` leaves wall pieces shorter than their opening out of the along-the-wall test and counts them (130 of 130 inside)

### Beams, columns and their segments

Code: `web/src/import/archicad/structure.ts`

- [ ] 🟡 **Beam (class 85d2c2a5…)** — 25 27 28 29 — Rodeo: reads — a byte, level (reference line height above the story), reference line begin and end (x, y), arc angle (0 straight), attributes and pens, slant angle (+0x61; 0 level, positive rising to the end), anchor (i32, 0 to 8, section point on the reference line). The 3D cache is used when present (four points: reference line at its level and moved to the section's centre); a beam with no cache (25) takes its section from its segment
- [ ] 🟡 **Beam segment (c67babcb…)** — 25 27 28 29 — Rodeo: reads — building material (i32 at +0x22; a complex profile's segment keeps a stale value), two pen overrides, surface indices along the faces (+0x36, i32, 0 = none)
- [ ] 🟡 **Rectangular section shape (551919c4…)** — 25 27 28 29 — Rodeo: reads — width and height (f64); in 29, 12 more bytes first; the contour cache's bounding box when present
- [ ] 🟡 **Circular section shape (3929c1d6…, class name not stored in any sample)** — 25 27 28 29 — Rodeo: reads — width and height as a circle's diameter (equal in every sample)
- [ ] 🟡 **Profiled section shape (40ae2588…) and assembly segment profile (d72bcdf4…)** — 25 27 28 29 — Rodeo: reads — the attribute index of the project's profile at byte 49 of the profile's first section; the segment's own copy of the profile's vector image is kept there, read with the attribute's hatch reader. Beams and columns take the profile as the element keeps it (stretched where the profile stretches)
- [ ] 🟡 **Column (class 85ebe813…)** — 25 27 28 29 — Rodeo: reads — top offset (from the top-linked story), height (used when not top-linked), bottom offset, slant direction angle, origin, slant angle (+0x4f; pi/2 upright), axis rotation (+0x57); 200-byte ID block
- [ ] 🟡 **Leaning columns** — 25 27 28 29 — Rodeo: reads — come in leaning from their slant (commit 39d05d98)
- [ ] 🟡 **Column segment (ab821a7a…)** — 25 27 28 29 — Rodeo: reads — as a beam segment; link 21864427… from the column
- [ ] 🟡 **Curved beams** — 25 27 28 29 — Rodeo: reads — follow their arc (angle at the beam's header)
- [ ] 🟡 **Beam or column whose header keeps a GUID list before its ID** — 25 27 28 29 — Rodeo: reads — the list (01 00, count of 2, each after 06 00; 56 bytes) is skipped and the ID found by its next printable string within 256 bytes (every beam of one sample, 200 of 200, reads)

### Curtain walls

Code: `web/src/import/archicad/structure.ts`, `web/src/import/archicad/building.ts`, `web/src/import/archicad/bodies.ts`

- [ ] 🟡 **Curtain wall (class 17c853c6…)** — 25 27 28 29 — Rodeo: reads — header; owns its placed segments, frames and panels; default templates (7484b6fb…, e53f3a20…, 27130ae6…, db35bf66…) are used for templates only
- [ ] 🟡 **CWSegment (42a7e656…)** — 25 27 28 29 — Rodeo: reads — reference line begin and end as 3D points, z story-relative (14 bytes before the points)
- [ ] 🟡 **CWFrame (bd19ff35…)** — 25 27 28 29 — Rodeo: reads — section (two halves of the width, depth from and to; f64), kind (u32: 3 a frame body, 0 an axis line alone), box (minX, minY, maxX, maxY, minZ, maxZ) in absolute z
- [ ] 🟡 **CWPanel (3d2db167…)** — 25 27 28 29 — Rodeo: reads — the frames that bound it (06 00 and GUID); its outline is rebuilt from where those frames' axes meet. Its look is a library part (see Doors and objects)
- [ ] 🟡 **Panels that don't close their frames** — 25 27 28 29 — Rodeo: reads — drawn as the flat rectangle their frames span where they lie in one plane within 5 cm
- [ ] 🟠 **Curtain wall default frames, panels and accessories as templates** — 25 27 28 29 — Rodeo: skips — used only as templates; placed copies are read

### Stairs

Code: `web/src/import/archicad/structure.ts`, `web/src/import/archicad/stairParts.ts`, `web/src/import/archicad/componentGlobals.ts`

- [ ] 🟡 **Stair (class 157f0ffa…)** — 25 27 28 29 — Rodeo: reads — header; placement point and a 3x3 matrix turning about z; owns its treads, risers, structures, library-part Symbs and scheme; its top link (74c103da…)
- [ ] 🟡 **StairSchemeGeometry (class 9c2b8087… in the table; the code's comment names 3f141750…, which is the link type)** — 25 27 28 29 — Rodeo: reads — step lines (records 03 00 3d 00: box, count 2, 24 bytes of ends x1, y1, x2, y2 in the stair's plan coordinates, up the stair), and tread outlines (records 00 01 1f 00: box, vertex count, closed vertices), used for each tread's shape
- [ ] 🟡 **Walking-line stair (polyline records 03 00 3d 00)** — 25 27 28 29 — Rodeo: reads — outline (the one of most area), a flight line and a walking line; step lines laid through each place its parts stand, square to the walking line (older U-shaped stairs, and stairs laid out by their walking line)
- [ ] 🟡 **Stair with no scheme (hotlinked module)** — 25 27 28 29 — Rodeo: reads — its own flight's two sides and walking line give the step lines; the going from where its placed treads and risers stand (30 such stairs in one sample, in a hotlinked module)
- [ ] 🟡 **Tread (VBElem::Tread, af5e42b0…)** — 25 27 28 29 — Rodeo: reads — its step line, its outline (tapering and winders included), its scripts run against the Tread script's globals (componentGlobals.ts)
- [ ] 🟡 **Riser (VBElem::Riser, 81aed3bf…)** — 25 27 28 29 — Rodeo: reads — stands on its step line under the tread above (top at the origin, RISER_HEIGHT down)
- [ ] 🟡 **Stair structure / stringers (9db37a31…)** — 25 27 28 29 — Rodeo: reads — stringers drawn plainly as their section (ac_stairStructureWidth, ac_stairStructureThickness) under their path (STAIR_STRUCTURE_GEOMETRY); the scripts of Archicad's own stair parts are not in the project, so they are drawn from this
- [ ] 🟡 **Stair beam supports (63437f9f…)** — 25 27 28 29 — Rodeo: reads — beams under a flight or landing; owners of the beam Symbs
- [ ] ⬜ **Beam under a landing** — 25 27 28 29 — Rodeo: — — Archicad gives its script the landing's structure outline, which isn't read from the file
- [ ] 🟡 **Stair library-part Symbs (382c5061…, d1d25093…)** — 25 27 28 29 — Rodeo: reads — the Symbs whose owner is the stair; their scripts run where the library is packed in the project (gdl host)

### Railings

Code: `web/src/import/archicad/structure.ts`, `web/src/import/archicad/railingGlobals.ts`, `web/src/import/archicad/railingParts.ts`

- [ ] 🟡 **Railing (class 1ae65a4c…)** — 25 27 28 29 — Rodeo: reads — header; placement (origin x, y, z and a 3x3 matrix, then a copy); owns its nodes, segments and their patterns
- [ ] 🟡 **Railing node (b0fb595d… first, 00b2cffa… the rest)** — 25 27 28 29 — Rodeo: reads — owns a vertex; the first node is Archicad's hidden lead-in, not a point on the path
- [ ] 🟡 **Static railing vertex (14178fd9…)** — 25 27 28 29 — Rodeo: reads — x, y (plan) and z
- [ ] 🟡 **Attached railing vertex (2ef99de3…)** — 25 27 28 29 — Rodeo: reads — a point fixed to a slab's edge is placed on that outline corner (host link and outline vertex, u32 in its first section); a point between two fixed points (0fd48ea8…) is placed from them (commit a851abc5)
- [ ] 🟠 **Attached vertex fixed to a wall or stair** — 25 27 28 29 — Rodeo: skips — stores no point; the rails and panels of its two segments are left out, its posts without a position of their own too
- [ ] 🟡 **Railing segment (9995f529…)** — 25 27 28 29 — Rodeo: reads — height (f64 five bytes after its ID "RAILING SEGMENT - 001") per segment; the sample heights run 0.9 to 3.2 m
- [ ] 🟡 **Rail (VBElem::Rail, f9501618…) and Toprail / Handrail (9756eb59…, 9e6a1837…)** — 25 27 28 29 — Rodeo: reads — path (railingGlobals' RAIL_POLYLINE_GEOMETRY, plan and z) and profile (ac_railWidth x ac_railHeight, round for iProfile 2); each rail and handrail its own height; profiled rails take their real section
- [ ] ⬜ **Rail arcs (non-zero projection angle)** — 25 27 28 29 — Rodeo: — — the arc's angle is in the path row (POLY3D_PROJANGLE) but the arcs are not decoded
- [ ] 🟡 **Railing post (1fe1c6a6…)** — 25 27 28 29 — Rodeo: reads — section (ac_postWidth x ac_postThickness, round for iProfile 2) from the floor to the rail height, at its Symb (a baluster along its segment) or the segment's start node; cut square
- [ ] 🟡 **Baluster (9a13a3f4…), baluster set (04e7aa52…) and inner post (9933f312…)** — 25 27 28 29 — Rodeo: reads — as parts of their segment; the baluster set's own geometry is not decoded beyond its patterns
- [ ] 🟡 **Railing panel (62125bbd…)** — 25 27 28 29 — Rodeo: reads — a sheet ac_panelThickness thick between its segment's two nodes, from PANEL_BOTTOM to the rail height; a segment's panels without a place of their own split its length evenly. The guessed panel bottom is a constant
- [ ] ⬜ **Panel outlines and railing connections (toprail connection ed10259d…, handrail connection d4c915ef…)** — 25 27 28 29 — Rodeo: — — a panel's outline is not decoded, so panels get no script globals; connections are not drawn
- [ ] 🟡 **Rail end, rail-end and handrail-end caps (ID "TOPRAIL END - 001", "HANDRAIL END - 001"), railing finish (353fe43a…)** — 25 27 28 29 — Rodeo: reads — a finish (cap) is linked by its rail end, so takes that end's node and rail and is drawn as a 5 mm cap on the end
- [ ] 🟠 **Railing pattern (1d37e110…)** — 25 27 28 29 — Rodeo: skips — owns posts, panels, balusters and rails as children; the pattern's own fields are not decoded

### Doors, windows, skylights, objects and lamps

Code: `web/src/import/archicad/libparts.ts`, `web/src/import/archicad/gdlParts.ts`, `web/src/import/archicad/pard.ts`

- [ ] 🟡 **Door (8976f0d8…) and Window ("Wind", a061f193…)** — 25 27 28 29 — Rodeo: reads — the opening block: width, height, mirror, side flags, its stored height (f64 at +0x37, a sill or a head as +0x68 says), reveal depth offset (+0x3f), jamb depths (+0x47 to +0x5f), reveal flag (+0x67), what +0x37 measures (u16 at +0x68: 0 the sill above the wall's base, 2 the sill above the opening's own story, 3 the head above the wall's base; 1,122 of 1,141 openings in the 11 Graphisoft samples' sections and elevations agree, the rest in drawings older than the model; 768ab0cf), reveal depth (+0x6a). The opening's own story (its EDB::Floor link) can differ from its wall's, and it stands above that story (3ae89036); a position on the host wall (+0x0f f64 distance from its begin) and its anchor (+0x0c, i8). The reveal and jamb field names are inferred from Archicad's API window record, not confirmed
- [ ] 🟡 **Skylight (VBElem::Skylight, 6ef0a954…)** — 25 27 28 29 — Rodeo: reads — the opening fields (width, height, flags, ID); the anchor point and azimuth and elevation angles (f64s, after 98 bytes); two local coordinates and a few other values not decoded. Host is its roof
- [ ] 🟡 **Symb (object, c3ceefdb…)** — 25 27 28 29 — Rodeo: reads — mirrored (+0x21, checked against the object's 2D box), x (+0x26), y (+0x2e), rotation (+0x36), z above the story (+0x3e), parameters A and B (+0x46, +0x4e), ID (+0x77). +0x22 (set on every lamp) is not decoded. Symbs whose owner is a wall, curtain wall, stair or railing are marked by their owner (OWNER_LINKS) and used by the owner's decoder
- [ ] 🟡 **Light (lamp, 558b2a34…)** — 25 27 28 29 — Rodeo: reads — switch, colour (red, green, blue, 0 to 1) and intensity come from the GDL parameters gs_light_switch, gs_color_red/green/blue and gs_light_intensity
- [ ] 🟡 **VBElem::LibPartReference (3da3fc2b…)** — 25 27 28 29 — Rodeo: reads — main and revision GUIDs (Windows GUID form), file name, name, the subtype's main and revision GUIDs (the parent in its ancestry), the library's name, and references to the three GDL parameter lists. A placed part's file is found in the catalogue by its main GUID among the files of the same name (539dd175)
- [ ] 🟡 **VBElem::PersistentLibPartID (be1d4f9e…)** — 25 27 28 29 — Rodeo: reads — main and revision GUIDs, file name, name
- [ ] 🟡 **GDL parameter lists (UserGDLParamList 7d22db11…, CurrentGDLParamList cde72b80…, ProgramGDLParamList 14321661…)** — 25 27 28 29 — Rodeo: reads — 72-byte records (u16 type, u8 array, u8 flags, dimensions, value at +0x10, name 32 bytes ASCII, data offset, data length, extra length); strings are NUL-ended UTF-16 in the data area. The Current list holds the values in effect; Program is a subset Archicad sets
- [ ] 🟠 **GDL parameter type codes not in PARAM_TYPES** — 25 27 28 29 — Rodeo: skips — listed as "unknown"; the code names the others

### Packed library (.pla, and the library parts a .pln carries)

Code: `web/src/import/archicad/libparts.ts`, `web/src/import/archicad/pard.ts`, `web/src/import/gdl/host.ts` (see [gsm.md](gsm.md) for the library part format and GDL)

- [ ] 🟡 **LM::EmbeddedLibItem (embedded library tree, 93a4ef56…)** — 25 27 28 29 — Rodeo: reads — folders and files of the project's embedded library, levels from the root (02 01, u32, name, a folder flag, time and size for files)
- [ ] 🟡 **DatabaseLibraryContainerLibPartContent (2cf8aa6f…)** — 25 27 28 29 — Rodeo: reads — file name, MIME type (model/vnd.gs-gdl for library parts), tag, time stamps, size and the file itself; read only when asked (large)
- [ ] 🟡 **DatabaseLibraryContainerSymbolHeader (5db0c05c…) and LibPartHeader (3f36a8a2…)** — 25 27 28 29 — Rodeo: reads — the file name of each library part (GDL files) and of the others (images, text, lists); each header links its content and folder
- [ ] 🟡 **DatabaseLibraryContainerFolder (447de985…)** — 25 27 28 29 — Rodeo: reads — `01 00 01 00 03 00 00`, the folder's name (UTF-16), then folder links: what it holds (tag 01, a list, or 11 for one thing) and, except at a root, the folder it is in (tag 12). A file's folders, walked up to the first `.lcf` container, name the packed library it belongs to; a project can pack a migration library beside the current one with its own copies of the same macros, and a part's macros come from its own library first (dfc7bb93). The rest of the record is not read
- [ ] 🟡 **Library part file (.gsm, "WW" or "mm" header)** — 25 27 28 29 — Rodeo: reads — its sections' names, offsets and lengths; the script sections (1DSC master, 2DSC, 3DSC, PRSC parameters, UISC, VLSC values, FMSC and BMSC migration) as UTF-8 text; the 3D script runs in the GDL host. See [gsm.md](gsm.md)
- [ ] 🟡 **PARD (parameter defaults, pard.ts)** — 25 27 28 29 — Rodeo: reads — record count at +0x41, 72-byte records from +0x51 (type code, array flag, flags, dimensions, value at +0x10 as f64 or i32 in the low half, name at +0x18); the host starts each part's variables from it
- [ ] 🟡 **ANCS (ancestry)** — 25 27 28 29 — Rodeo: reads — pairs of main and revision GUIDs, root first (u32 count at +0x14)
- [ ] 🟡 **Textures, images and other library files** — 25 27 28 29 — Rodeo: reads — the embedded library's non-GDL files are listed beside the packed library's, their type from their first bytes or name; image fills' pictures are decoded by the browser and averaged (0b415836). A surface's texture picture, when the project's library holds it, becomes an image texture, one per surface, sized by the surface's texture width and height and laid on each face from the plane it faces most; walls and floors take it on the whole object (96193a05). Pictures in a library the project only links to, and the texture flags and rotation, are not used
- [ ] ⬜ **Other library containers (.tpl master library, .pmk, .mod, .lcf)** — — — Rodeo: — — no file of these kinds seen; the survey has no reader

### Drafting: lines, arcs, text, dimensions

Code: `web/src/import/archicad/drafting.ts`

- [ ] 🟡 **Common drafting header** — 25 27 28 29 — Rodeo: reads — drawing order (u8), layer (i32), story (i16; meaningful for floor-plan elements only), sequence number (u32 at +0x11 in 27 and 29, +0x1b in 25)
- [ ] 🟡 **VBElem::Line (737dfebd…)** — 25 27 28 29 — Rodeo: reads — begin and end (x, y)
- [ ] 🟡 **VBElem::Arc (2b7b49f3…)** — 25 27 28 29 — Rodeo: reads — centre, radius, main axis angle, minor/major ratio, begin and end angles, reflected (clockwise), whole (full circle or ellipse)
- [ ] 🟡 **PolyLine (228bdcb0…)** — 25 27 28 29 — Rodeo: reads — box and polygon (points, arcs with turning angles, contour ends; the first contour is the outline, others holes)
- [ ] 🟡 **Spline (a620311e…)** — 25 27 28 29 — Rodeo: reads — points and their length-before, length-after and direction triples; trailing vertex IDs checked for length, not read
- [ ] 🟡 **Hatch (346130666…, a fill)** — 25 27 28 29 — Rodeo: reads — its ID string, orientation kind, origin, 2x2 matrix, inner radius, the polygon's box and outline; pen, line type, shown flag, fill index, foreground and background pens from the fields before the link list
- [ ] 🟡 **Word (text, ae7ec0e6…)** — 25 27 28 29 — Rodeo: reads — text (paragraphs split by \r), runs (from, count, style bits, size in paper mm, pen), justification (0 left, 1 centre, -1 right, 20 full), location (x, y, width, height), angle
- [ ] 🟡 **Word: line spacing** — 25 27 28 29 30 — Rodeo: reads — the paragraph's f64 at its +36 (after 24 zero bytes; `TextParagraph.spacing`). Values seen: -1 (Hillside 183 of 316 paragraphs, gino16 164 of 291), -1.27 (125, 119; f32 1.27 kept as f64) and -1.272727… (-14/11; 8 in each file). Austrian 30 adds -0.9 (164 paragraphs), -1.07 (20), -1.25 (7) and -0.75 (6). Which text kinds take which value is not checked, and the meaning of the negative sign and the magnitudes is not known (see Open questions)
- [ ] ⬜ **Word: anchor (which of the nine points the position is)** — 25 27 28 29 — Rodeo: — — not found. The record's location block (x, y, width, height) is read as the box, but no byte takes nine values in the two samples: 121 texts in gino16_ac25 (Archicad 25) and 164 in Hillside (27) vary only in the bytes listed under Open questions. Justification (0, 1, -1, 20) is read per paragraph and is not the anchor
- [ ] 🟡 **Word: style** — 25 27 28 29 — Rodeo: reads — per run, the u32 style word (kept raw as `TextRun.style`), size, pen and font name. The two samples have only 0 (gino 248 runs, Hillside 142) and 0x2000 (77 and 206); no bold, italic or underline bit is set in them, so those bits are not decoded (the italic in "Antique Olive** Nord Italic" is in the font's name, not the style word). Two f64 of 1.0 after the angle (c+14 and c+22) are constant in both samples and not read
- [ ] 🟠 **Word: angle and length bytes** — 25 27 28 29 — Rodeo: reads (angle at c+6, the length at c+2) — the 48 bytes after the location block (gino) and 76 (Hillside 27) are not decoded beyond the varying ones listed in Open questions
- [ ] 🟠 **Note (dimension and area text) (class 53345f7c…)** — 25 27 28 29 — Rodeo: skips — linked to its dimension (983 Note objects in gino16_ac25, 17 of them through a hatch's area-text link) or to a fill (12 in Hillside). Each one opens with the class's own chain, then a list of font names (one run per name: "AntiqueOlive 12 Antique Olive** Light 02008", "Arial") with the run's numbers, and no clear text string was found in the bytes: a dimension's value is probably computed from its geometry and not stored. Not decoded; the note's text is not located
- [ ] 🟠 **Label (0cb50116…) and its words and elements** — 25 27 28 29 — Rodeo: reads its text link only (every label links a Word: 46 of 46 in gino16_ac25, 121 of 121 in Hillside, 91 of those also with an element link). Label geometry is not decoded: the leader line, its arrow and the label's text box. Each label's record opens with the class chain and a run of "DROW" (WORD reversed) tags, then the link list (kind 895ffd1c… to a Word, dcd23af7… to the labelled element)
- [ ] 🟡 **Hotspot (27ffacda…)** — 25 27 28 29 — Rodeo: reads — point (x, y, z), pen (u32 at +0x18)
- [ ] 🟡 **VBElem::Dim (e5385d96…), DimElem (cbee9357…), DimElemDerivedData (631df7a4…)** — 25 27 28 29 — Rodeo: reads — dimension line point and direction; each DimElem's point (0, 0 when associated with an element, which is linked); the projected point on the dimension line (D+0x10, D+0x1c in 29). The dimension's text is a Note (see above)
- [ ] 🟡 **LevDim (fa780869…) and LevDimDerivedData (c6cad7b8…)** — 25 27 28 29 — Rodeo: reads — position (x, y) and the shown level (D, or D+0xc in 29)
- [ ] 🟡 **Room (zone, 2e33d03a…)** — 25 27 28 29 30 — Rodeo: reads — name and number strings (at D+99, D+89 or D+211), base and height (f64), polygon (95 bytes after the number); the stamp is a Symb. A height of 0 is an outdoor area (terrace, paving, car park, cycle parking, balcony): it keeps its floor and base. 7 of Austrian 30's 86 zones and 5 of Hillside 29's 26 are such (`drafting.check.ts` now counts them as having a height)
- [ ] 🟡 **Camera (eaa31afb…)** — 27 29 — Rodeo: reads — name (27: 16 bytes before 29's; 29: D+37), eye and target (x, y, z), view cone in degrees (81 bytes after the name in 29); each becomes a saved view
- [ ] 🟡 **Group (d94bc14a…)** — 25 27 28 29 — Rodeo: reads — members as a multi-link and the parent group

### Views, sections and the stored drawings

Code: `web/src/import/archicad/geometry.ts`, `web/src/import/archicad/drafting.ts`, `web/src/import/archicad/modelViewOptions.ts`, `web/src/import/archicad/building.ts` (section markers)

- [ ] 🟡 **Element drawing per view (VirtSy, class 15b15de3…)** — 25 27 28 29 — Rodeo: reads (geometry.ts) — the hidden-line drawing of each element in each section, elevation, interior elevation or 3D document: lines, arcs, polylines, fills and 3D hotspots in the view's plane, with the scale and record counts; checked by geometry.check.ts. **Not used by the import** (`read.ts` doesn't call `readGeometry`); doors, windows, objects and stairs have Archicad's own 2D only in those views
- [ ] 🟠 **Text records of a view drawing** — 25 27 28 29 — Rodeo: skips — present but not decoded (geometry.ts)
- [ ] ⬜ **Drawings placed on layouts (DLM::StoredIDFData, DLM::RuntimeIDFData)** — 25 27 28 29 — Rodeo: — — zlib-compressed, each with a table of the elements in it; not grouped by element; not read
- [ ] ⬜ **View settings (VBD::ViewSetting, view pen sets)** — 25 27 28 29 — Rodeo: — — referred to by the pen tables; not read
- [ ] 🟡 **Model View Options combination (c684523b…)** — 25 27 28 29 — Rodeo: reads — one object per saved combination (7 to 31 in the 11 Graphisoft samples), a block per library-global part: u16 3, u16 1, u32 n, the part's name (n UTF-16 characters), its 16-byte GUID, 16 zero bytes, u16 1, u16 1, u32 the list's byte length, then a GDL parameter list. The blocks are found by scanning for that pattern; bytes between them are not decoded. Its values stand in for the library-global parts' defaults (4b03f7a1)
- [ ] 🟡 **Current view settings (9b51d3a2…)** — 25 27 28 29 — Rodeo: reads — exactly one per project; names the Model View Options combination in use by its GUID. Its other fields are not decoded, and saved views that use another combination are not followed
- [ ] 🟡 **Section and elevation markers on the plan** — 25 27 28 29 — Rodeo: reads — library parts owned by a section segment: a section's first marker (not mirrored) at its start, one at each break, its last (mirrored) at its end; an elevation's one marker. Their scripts are built into Archicad, so Rodeo draws them plainly: the section line through them and a bubble (AC_MarkerSize, AC_MarkerPen) with AC_MarkerText_1 (4e22de80). Story markers belong to the views and are counted, not drawn

### Viewpoints, layouts and the project navigator

Code: `web/src/import/archicad/building.ts`, `web/src/import/archicad/drafting.ts`

- [ ] 🟡 **Cameras as saved views** — 27 29 — Rodeo: reads — each camera becomes a perspective through its eye and target, as wide as its view cone; repeated names are numbered
- [ ] 🟡 **Layouts (sheet layers)** — 25 27 28 29 — Rodeo: reads — the layout database's elements go on a sheet layer per layout; placed drawings are not
- [ ] 🟠 **Master layouts** — 25 27 28 29 — Rodeo: skips — recognised, not drawn

### Properties, classifications and IFC data

Code: `web/src/import/pln.ts`

- [ ] ⬜ **Element properties and classifications** — 25 27 28 29 — Rodeo: — — not read from the .pln
- [ ] ⬜ **IFC data** — — — Rodeo: — — a .pln holds no IFC export; Archicad's IFC export is read by `web/src/import/ifc.ts`, which is a separate reader
- [ ] 🟡 **Project Info** — 17+ — Rodeo: reads (readPln only) — see the preview section above

### Hotlinked modules and previews

- [ ] 🟡 **Hotlinked module's stories and attributes** — 25 27 28 29 — Rodeo: reads — one set and one story structure per module source kept in the file (`attributes.ts`); its placed copies are read, its own copy isn't placed
- [ ] 🟡 **Preview** — 17+ — Rodeo: reads (readPln only) — see the preview section above

## Open questions

- **Archicad 26.** VERSIONS.md had 26 at ✅ with no file behind it; it is ❔ now. No public file saved by 26 has been found (Graphisoft's samples are saved by 25, 27, 28, 29 and 30), and its marker bytes are not known; the only 26 fact is that openings exist from 26.
- **Archicad 30 walls with no footprint.** 183 of the Austrian 256 walls and all 356 German walls have no footprint anywhere (neither in the wall nor in a 0d9d7c5f object), so they are drawn from their reference lines, as the 25 files without footprints are. Whether Archicad 30 writes a footprint for them elsewhere (another class, or in its 3D body) is not found: the byte search for a footprint corner found only the 0d9d7c5f objects.
- **Big samples close the test browser's page.** `open-check.cjs` on Graphisoft's Austrian Archicad 30 (150 MB), German Archicad 30 (245 MB) and Japanese Archicad 28 sample (301 MB) each ends with "Target page, context or browser has been closed" and no toast or object count, so it is not specific to 30 (the Villa Patio and Hillside 29 files, 467 and 650 MB, stop earlier, on the harness's own "string longer than" limit). Under Node the Austrian read is cheap: 3.2 s and a peak of 793 MB resident (Villa Patio 29: 40 s and 3.49 GB; German 30: 5.7 s and 853 MB), so the reader's memory is not the cause. Not looked into further.
- **StairSchemeGeometry GUID.** The comment on the stair names the class as `3f141750…`, but the class table has `9c2b8087…` as `stairScheme` and `3f141750…` as the link type `stairScheme`. Which is the class and which the link?
- **Word line spacing.** The paragraph f64 is -1 in most paragraphs and -1.27 (or -14/11) in others, in both samples; in the layout title block the Arial texts take -1.27 and the model's AntiqueOlive texts -1, but the GINO title (Arial 18) takes -1 too, so the value is not a font property. Its meaning (a multiple of the font's leading? a fixed spacing in some unit?) is not checked: the multi-line boxes' heights don't fit one simple rule (a two-line wall label is 6.286 high, 2 pitches of 3.143 for a 2 mm text, though its paragraphs hold 1 and 2 line ends).
- **Word anchor.** Bytes that vary across the Word records of gino16_ac25 (121 texts, Archicad 25): the header's c+2 (length) and c+6 (angle); in the 48 bytes after the location block, offsets +4 (00 or 01), +7 (00, 01, 02), +11 (01 or 03), +15 (00, 01, 02), +27 (00 or 1e), +33 (01, 33, 36, 41), +35 (ff, 02, 5b, 7e), +36 (00 or ff) and +37..+44 (the f64 0.8 in 46 texts). In Hillside (Archicad 27, 164 texts, 76 bytes after the location block): +4, +7, +15, +46, +47, +49 and +50. No byte takes nine values, so the anchor is either stored elsewhere (the header's c+30 and c+31 take 00 or 01, and 0x04 or 0x0b in gino) or as a value this sample set never uses. The preview PNG is a 3D render in both files, so the positions can't be checked against it.
- **Two sample checks that fail before this sweep too.** `drafting.check.ts` over the public samples: in gino16_ac25 (Archicad 25) 909 of 966 dimension points lie on their dimension line (the other 57 are off it: the projection or the point read is wrong for them); in the Archicad 29 Hillside House 21 of 26 zones have a height and a Floor. Both fail the same with the code at `b2fe9eca`, so neither comes from the text or line type reading.
- **Symbol fill's 89 bytes.** Still the same in every sample and not read. The reader stops at the shapes' end.
- **Symbol line item kinds 1, 2, 4, 6, 7, 8+.** Kind 7 takes three values per item (a point and a length, in the Doppia linea, Quadrati and Verde line types, so likely a horizontal run), kind 6 three values (possibly a point and a bulge), kind 1 and 2 single values (a position along the period), and kind 4 four (segments). None is checked against a drawing.
- **Symbol line type tails.** After the groups: 0xff padding (most), a UTF-16 string ("Plastica a bolle") and other tables (Schizzo tratteggio, Linea di colmo fronte) whose meaning isn't known.
- **Wall and slab surfaces.** Which of the three wall surfaces is the reference side, the opposite side or the edges is not confirmed (construction.ts); the same for slab top and bottom, and mesh top and sides.
- **Wall 3D box.** Zero in 25 and 27; in 29 it is set. In Archicad 30 no straight wall keeps one (none of the German 356, none of the Austrian 256 but two). The two Austrian ones (AW_Bruestg_001 and _002) are complex-profile walls whose box runs from 0.64 m below their foot (the profile's own lowest point) to their top; `construction.check.ts` now accepts that. The footprint object (0d9d7c5f…) holds no box, and the search for a 30 box went no further than that object. Does 25 or 27 keep the wall's 3D extent anywhere else?
- **Beams and columns without a 3D cache.** Some 25 beams and columns have a 0x72-byte block with no cache; what the block holds is not known.
- **Door and window reveals.** The jamb and reveal field names are inferred from Archicad's API window record; no sample confirms each one.
- **Light +0x22.** Set on every lamp; meaning not known.
- **Multi-plane roofs.** Class and layout unknown; no sample has one.
- **Renovation status and MEP systems.** Neither class is named in the code or the survey.
- **Archicad 17 to 24.** Container read; element layouts not measured; no file tried.
- **Shell class name.** Not stored in any sample, so the revolved shell's class (6620e48d…) is known only by its GUID. Its sample is not in the public set, and no public file the census reached has a shell class.
- **Class-name records.** A class name is stored as `mm`, a u32 length and the name, with the class's own GUID 44 bytes before the `mm` (the record's second copy of the GUID sits 44 bytes before too). The names are link types and classes ("VBElem::ShellBase", "JCTN::JunctionSet", "Wall-WallSlab"), but the GUIDs in the table do not match the payload's class keys of the objects they name (a junction's class key, e.g. ff774432…, is not in the table), nor do the table's link GUIDs match the link types of the objects (the floor link 0312b679… is in neither). What the table's GUIDs identify is not known.
- **Junction tails.** The WallSlab tails hold f64 levels 2.45 and 2.75 (checked on Villa Patio 29's WallSlab records), and the WallBeam tail holds bytes c0 f0 2e f6 b9 e1 d8 0c d6; none is identified against a joint. The first section's byte 7 (0 to 3) differs between WallBeam records (3 in 81 of 187 in Villa Patio 27).
- **Unknown bytes in attributes.** Building material's u8 values and two strings, the 100 bytes of a line type, the pen table's 12 and 4 bytes.
- **geometry.ts is not wired in.** The element drawings per view are decoded and checked but the import doesn't use them. Whether the import should, and how the 2D from them would be placed, is not decided.

## Next

1. Wire the per-view element drawings (`geometry.ts`) into the import, so doors, windows, objects and stairs show their 2D in sections and elevations. Moves the VirtSy and view-drawing lines from 🟡 to ✅ where they draw.
2. Junction fields: which element cuts which, the priority and the joint's place. Start from the first-section byte 7 (0 to 3 in WallBeam records; compare with the cut geometry in a section), the two f64 levels 2.45 and 2.75 in WallSlab records, and the bytes after the links. Then wire `readJunctions` into the read once something builds from it (in `archicad/read.ts`: the junction classes into `ARCHICAD_CLASSES`, `junctions` on `ArchicadRead`); it is not wired now, because nothing draws from it and Gino 16 alone has over 11,000 junction records to gather on every import. Moves the junction lines from 🟡 to ✅.
3. Extruded and ruled shells. Blocked on a public sample: find one that has a shell (the class census above is the test) and decode it the way the revolved shell is read. Moves the shell line from ⬜ to 🟡.
4. Renovation status and MEP systems: find their classes in a sample file and read the attribute lines. Moves two ⬜ attribute lines.
5. Symbol line types: draw them (the line's runs and each period's symbol) once the import uses line types; decode the kinds not yet read (7, 6, 1, 2, 4) against a drawing, and the tail table (the 0xff padding or the UTF-16 name). The 89 bytes after a symbol fill's shapes are still not read.
6. Text: the nine-point anchor (not found yet: look for it in a Word record with a different text origin, e.g. a 3D document's or a hotlinked module's texts, or with a text that the sample shows against a known place), the bold/italic/underline bits (a sample with styled text), the meaning of the line spacing values, the Note's text, and the Label's leader line and arrow. Moves the ⬜ and 🟠 drafting lines.
7. Curtain wall junctions and accessories, and the rail arcs. Moves the curtain wall and railing ⬜ lines.
8. Archicad 17 to 24 element layouts, with a sample of each. Moves the ❔ rows of VERSIONS.md.
9. Mesh triangulation cache and texture records, the gable records, and the 77-byte wall tail. Moves the mesh and wall 🟠 and 🟡 lines.
10. The Project Info and preview readers are used by no app code, so either wire them into the file's summary or remove the claim that they're read for the user.
11. Archicad 30: find the footprints of the 183 Austrian walls that have no 0d9d7c5f object (and the German walls' all), and what the second polygon of a 0d9d7c5f object is (a joint's outline?). Then the 30 Project Info pair order (`pln.check.ts` shows 0 fields), and why the big samples (the Austrian and German 30, the Japanese 28) close the browser page on open, when the reader needs 0.8 GB under Node (look at the page and the harness, not the reader).
