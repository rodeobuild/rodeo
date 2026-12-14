# Allplan (.ndw)

Allplan is Nemetschek's architecture and engineering CAD. An `.ndw` file is one drawing file (the German *Teilbild*, a part of a project): a binary stream of element records, the 3D bodies of its walls, slabs and other elements, the macros (furniture, windows, doors, railings) placed in it, and its 2D lines. A project is several drawing files, and the project folder holds the colours and the layouts. Allplan's format is not published by Nemetschek. The only open reader is the Open BIM Suite's (OpenAEC Foundation, LGPL-3.0-or-later), written from a clean-room specification ("Allplan-tekenbestand (.ndw) v0.3"); Rodeo's reader is a TypeScript port of it, and the `§` numbers in the code are that specification's. Rodeo reads `.ndw` only; it writes none.

| | |
|---|---|
| Kind | program |
| Extensions | `.ndw` (read only) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#allplan-ndw) has the import/export tick for each layout (format 2 and Allplan 2027) |
| Byte notes | none in this repo beyond the code's comments and `web/packages/allplan/src/read.ts`'s header. The specification the § numbers come from is OpenAEC's, not public in this repo |
| Rodeo code | the package `@rodeo.build/allplan` ([web/packages/allplan](../../web/packages/allplan)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); read: `web/packages/allplan/src/read.ts` (`readAllplan`, `allplanModel`, `parseAllplan`); fixtures in `web/src/import/allplan.fixture.ts`; wired through `web/src/app/meshImport.ts`; the project folder's colour table: `web/packages/allplan/src/allplanColours.ts` (`readColourTable`, wired: `animation.cfg` picked or dropped with the drawing); the reader is also in Rust (`web/packages/allplan/rust`, `parseAllplan`, `readAllplan` and `readColourTable` step for step, built to `allplan.wasm`, 2026-12-09), which the editor's import and the converter fetch the first time an Allplan drawing is read; `allplanModel`, `categoryOf` and `elementType` have their Rust twins too (ops 3, 4, 5 in `rust/src/lib.rs`, the drawing object read back in `rust/src/input.rs`, the model in `rust/src/model.rs`): probe-only, not routed, because the module is slower on every input measured (2026-12-12: `allplanModel` on 30,000 bodies as objects 132 ms in the module against 5 ms in TypeScript, the module having to take the drawing object in; `categoryOf` 65 ms per call against 0.02 µs, as the whole drawing is taken in each call; `elementType` 2.7 µs against 0.014 µs). Measured again 2026-12-14 with the same verdict: `allplanModel` 75 ms in the module against 3.5 ms in TypeScript on 30,000 bodies, and flattening only its faces into a Float64Array (the cheapest crossing) takes 3.7 ms, more than the whole TypeScript model (1.9 ms); `categoryOf` 46,480 µs per call against 0.02 µs; `elementType` 0.82 µs against 0.010 µs. They stay TypeScript, recorded in web/packages/RUST-COVERAGE.md |
| Checks | `web/src/import/allplan.check.ts` (builds both layouts in memory, with damage, macros, lines, arcs and texts; with `ALLPLAN_SAMPLES` set to the template's project folder it reads all 448 files and counts them); `web/packages/allplan/src/allplanColours.check.ts` (builds `animation.cfg` files in memory; with `ALLPLAN_SAMPLES` it reads the project folder's `animation.cfg`, 256 colours); `web/packages/allplan/src/allplanWasm.check.ts` (2026-12-09): `allplan.wasm` against the TypeScript, the same model, drawing, colour table or error to the bit, on 9,813 comparisons (made-up drawings in the spec and 2027 layouts with top-level macro copies, whole and damaged, colour tables, the public samples) and a 12.7 MB drawing of 30,000 prisms (TypeScript 0.30 s, allplan.wasm 0.26 s); `web/packages/allplan/src/allplanModelWasm.check.ts` (2026-12-12): ops 3 to 5 against read.ts to the bit, 70,167 comparisons with no difference: made-up drawings whole and damaged (1,578 cases handed to the TypeScript, counted apart), every (group, subtype) byte pair and 4,000 odd arguments to `elementType`, the 448 template drawings read with their colour tables, and the 30,000-body drawing |
| References | [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite), `crates/suite-domain/src/loaders/allplan.rs` at 027ffb93 (LGPL-3.0-or-later; the port's source, the only open .ndw reader found); the open-3d-viewer pull requests #39, #47, #62 and #65 that carried the specification's versions 0.1 to 0.5; Allplan's PythonParts SDK and examples (vendor, no file layout); `arch-bim-a.json` in the open-source survey |
| Test files | Allplan's public 2027 template project (448 drawing files, the project folder's `animation.cfg` and its surface files), held locally in `version-samples/allplan/ibd-2027/` and never copied into the repo; the sweep of 2026-12-06 ran on all 448; the check's own in-memory files |
| Last swept | 2026-12-07 against `7ec07479` |

## Versions

Allplan's drawing file has two layouts Rodeo tells apart by the header. Releases between them are not mapped: no public spec or file marker says which release wrote which layout.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Allplan drawing file, format 2 (the specification's layout) | `52 02 02 00` (the u16 at 2 is 2); page 0x7FF8 (32,760 bytes) | the baseline: 40-byte record headers, element stream from page 2 to the end, name in page 1 | 🟡 read as the specification describes; checked on files built from it and on no real file in the sweep |
| Allplan 2027 | `52 02 03 00` (the u16 at 2 is 3); page 0xFFF8 (65,528 bytes) | pages twice as big; a 16-byte id after the 40-byte record header (56 bytes in all, everything past it 16 bytes on); the n8 of a record stored low byte first; a page table after the last page names the name page and the element pages; the other pages hold the ids and times of the records (80-byte header, 26-byte entries); a copy of each macro's bodies written at the top level | 🟡 all 448 public template files read with their names and no unreadable 3D or line record; 52 open as models (110 lines, 10 arcs and 51 texts drawn); the 2 bodies in them fill their stored boxes |
| Allplan layout (.npl) | u16 at 2 is 0 | not a drawing file; refused with "it's an Allplan layout (.npl)" | ⬜ not read; the layouts are not in the drawing file (survey: no public layout format) |
| Any other header | u16 at 2 is neither 2 nor 3, or bytes 10 and 11 aren't 08 08 | refused: "its header isn't one Rodeo knows" | — |

## Ledger

Every part of the file, from the outside in. Offsets are from the start of a record (the record header) or of a page, as the code reads them. `H` is the record header length, 40 in format 2 and 56 in Allplan 2027.

### File header and pages

Code: `web/packages/allplan/src/read.ts` (`readAllplan`, `SPEC`, `ALLPLAN_2027`)

- [ ] 🟡 **File header (12 bytes)** — 2, 3 — Rodeo: reads — bytes 0–1 `52 02`; u16 at 2 is the layout (2 or 3; 0 is a layout file, refused); u16 at 4 is the page size (0x7FF8 or 0xFFF8, else refused); u16 at 8 counts units (pages are that count over 2 in format 2, over 4 in 2027); bytes 10–11 are `08 08`. Bytes 3, 5–7 and 9 are not read
- [ ] 🟡 **Pages** — 2, 3 — Rodeo: reads — page n starts at 12 + n × page size. Format 2: the element stream is pages 2 to the last, read as one stream. 2027: the stream is the pages the table names, in order
- [ ] 🟡 **Page table after the last page (2027)** — 3 — Rodeo: reads — u16 at 0 is the name page (kept only when it is a page of the file); u16 at 2, 4, … up to 15 entries are element pages, read until one is 0 or out of range. Its other bytes (u16s and i32s from byte 32) are not read; the id and time pages it names are the line above
- [ ] 🟡 **Ids and time pages (2027)** — 3 — Rodeo: skips — the pages the table doesn't name (one per file in the sweep, holding no element). Its header is 80 bytes: u32 at 0 is 6, u32 at 4 is 80 (where the entries start), u32 at 12 is 24, all 448 files; u32 at 8 counts entries (equal to the file's records in 199 files only). Entries are 26 bytes: the record's 16-byte id, its time as a Windows FILETIME (8 bytes, 2015 to 2024 across the sweep), then 2 zero bytes. Read in the sweep, not yet by the reader. In 334 files every non-zero entry matches a record's id; in the other 114 the pages hold more entries than the file has records (14,802 unmatched in all), not explained
- [ ] 🟡 **Drawing name** — 2, 3 — Rodeo: reads — 70 UTF-16LE units at the name page + 4 (page 1 in format 2; the table's page in 2027); cut at trailing spaces and NUL, and becomes the drawing's title. Its bytes after the name are not read
- [ ] 🟠 **Padding** — 2, 3 — Rodeo: skips — four zero bytes at a point of the 8-byte grid; skipped 8 bytes at a time, and the resync looks ahead through runs of it
- [ ] 🟠 **Attribute blocks (byte 6 is `BE`, byte 7 is 00)** — 2, 3 — Rodeo: skips — 8 bytes plus 8 × ceil(2 × byte 2 / 8) bytes; contents not read

### Record headers

Code: `web/packages/allplan/src/read.ts` (`recordLen`, `stepOf`, `recordStep`, `strictHeader`)

- [ ] 🟡 **Record header, format 2 (40 bytes)** — 2 — Rodeo: reads — byte 0's low three bits 0; byte 4 is the class; byte 7's high nibble is `5` (the mark, §3); u16 at 12 and u32 at 24 are the key that links an element to its bodies (§8; a key of 0 links nothing); u16 at 14 counts 16-byte blocks after the header; bytes 17–19 hold n8, a 24-bit count of 8-byte blocks with byte 17 the high byte; u32 at 28 is the macro number of a definition or placement. Length is 40 + 16 × u16(14) + 8 × n8. Other bytes are not read: 1–3, 5, 6 (except in the strict check), 8–11, 13, 16, 20–21 (read by the body line only), 22–23, 25–27, 29–39
- [ ] 🟡 **Record header, Allplan 2027 (56 bytes)** — 3 — Rodeo: reads — as format 2 with the 16-byte id after byte 39 (so everything past it is 16 bytes on), byte 7's high nibble `6`, and n8 stored low byte first (bytes 17, 18, 19 low to high)
- [ ] 🟡 **Record id (2027, bytes 40–55)** — 3 — Rodeo: skips — the 16-byte id is matched to its entry in the id and time pages by the sweep (line above); the reader doesn't read those pages, so records aren't linked by their id in code yet. Records whose id is all zero have no entry
- [ ] 🟠 **Containers (classes 0x62, 0x64, 0x65)** — 2, 3 — Rodeo: skips — the reader steps over the header alone and reads the records inside; 0x62 is passed the same way; contents otherwise not read
- [ ] 🟠 **Other classes the reader knows by length (0x46, 0x56, 0x83, 0x85–0x87, 0x89, 0x8A, 0x8D–0x8F, 0xA6, 0xC7, 0xE4, 0xED)** — 2, 3 — Rodeo: skips — located and stepped over by their header's length (the strict resync list in the code); contents, names and roles unknown. Sweep counts in the 2027 template: 0x46 282 records, 0x85 74 (one of 45 kB), 0x8A 2, 0xA6 328 (some hold names, the rest not). Class 0x85's records hold the names of other drawing files of the project and of storeys
- [ ] 🟠 **Class 0x02 (two points, 2027)** — 2, 3 — Rodeo: skips — 32 records in 8 files of the template, 88 bytes, two points at H and H + 16 in the same layout as a line (one sample: (−10000, 33000) to (−10000, −4000)); not read as lines, since their header isn't checked against the 0x82 header yet
- [ ] ⬜ **Classes not named in the reader (0x00, 0x05, 0x7A, 0x30, 0xB0, 0xFA; 2027)** — 3 — Rodeo: — — stepped over by their header's length; contents unknown. 0xB0: 120 records in 24 files, 440 or 696 bytes, the longer ones naming drawing files of the project; 0x30: 14 records in 7 files, 440 or 696 bytes, a rectangle of points and a path; 0xFA: 60 records in 24 files, 144 bytes, eight f64 values; 0x05: 7 records, 312 bytes; 0x7A: 7 records, 144 bytes; 0x00: 19 records in 3 files, 184 or 56 bytes. Hatchings and dimensions are likely among them, not yet identified

### 3D bodies (class 0xC6)

Code: `web/packages/allplan/src/read.ts` (`decodeBodyInner`, `prismFaces`, `explicitFaces`, `faceOut`)

- [ ] 🟡 **Body header (after the record header)** — 2, 3 — Rodeo: reads — byte 0 is `1E`, byte 2 is `03`, byte 3 is the kind (0 or 1 a prism, 4 an explicit boundary), byte 1 is 0 or 12 (the count of matrix doubles that follow, at +24); bytes 20–21 of the record header are the colour number (see its line). Anything else is "unreadable"
- [ ] 🟡 **Placement matrix (12 f64 at +24, when byte 1 is 12)** — 2, 3 — Rodeo: reads — column-major 3×3 then translation; applied to every vertex. Without it the identity
- [ ] 🟡 **Form (u16 after the matrix)** — 2, 3 — Rodeo: reads — `0x0301` a prism (kind 0 needs it with a negative count), `0x0201` an open surface (§9.3), `0x0701` a clip or view volume (skipped and counted, not a building part, §5.5). Other forms: kind 0 is unreadable; kind 1 is read as a prism whatever its form
- [ ] 🟡 **Prism body (kind 0 or 1)** — 2, 3 — Rodeo: reads — i32 at +4 is the vertex count with its sign (|v| vertices: the bottom ring then the top ring); a negative count adds the side faces; vertices are 3 f64 each from +32 (kind 0 from +24); bottom and top faces always. Only the faces are used
- [ ] 🟡 **Explicit boundary body (kind 4)** — 2, 3 — Rodeo: reads — u32 at +8 edges, +12 faces, +16 loop entries; vertices 1-based from +32 with slot 0 unused; topology after the box: edges as i32 pairs (1-based), face sizes as f64, loop entries as signed f64 edge references. Faces with holes are triangulated with earcut; a face whose loop is open is left out; a body with no faces is "no faces"
- [ ] 🟡 **Open surface (form 0x0201)** — 2, 3 — Rodeo: reads — explicit faces, with 1-based indices (kind 0 too), drawn as given and not turned round
- [ ] 🟡 **Orientation** — 2, 3 — Rodeo: — (derived) — one orientation per body: the signed volume of the outer loops' fans, taken about the middle of the box; a negative volume turns every face round. Open surfaces are not turned
- [ ] 🟡 **Stored box (6 f64 after the vertices)** — 2, 3 — Rodeo: — — read into the body; the drawing is not built from it. The sweep found the bodies filling their boxes on the 2027 files, but the check doesn't compare them
- [ ] 🟡 **Auxiliary flag (bit 0 of record byte 1)** — 2, 3 — Rodeo: reads — openings and rooms; their bodies come in on the Auxiliary bodies class, hidden. Not tested across the 448 template files: they hold 2 bodies in all (both in one macro, neither linked to an element record), so the flag can't be checked against element types on them
- [ ] 🟡 **Link to element (key: u32 at 24, u16 at 12)** — 2, 3 — Rodeo: reads — the body's element record (class 0xEF or 0x6F with the same key), found before or after the body; sets its name and category
- [ ] 🟡 **Colour number (u16 at 20 of the record header)** — 2, 3 — Rodeo: reads — kept on the body as `colorNumber`; `parseAllplan(bytes, colours?)` and `allplanModel(drawing, colours?)` take the project folder's colour table (`readColourTable`, §10.3) and give a body the table's colour for its number; colour 0 always keeps the category colour (its table entry is white, and no file shows what 0 means). Proof on the 448 template files: 2 bodies in all carry a colour number (both macro bodies of one macro, colour 7, which the table makes blue (0,0,255)); no top-level body has one. The wiring in `meshImport.ts` (passing `animation.cfg` from the siblings) is not applied: see the report
- [ ] 🟠 **Form values in kind 0 other than 0x0301 and 0x0201** — 2, 3 — Rodeo: skips — counted as unreadable bodies; what they are is not known (the code says its other forms aren't known yet)
- [ ] 🟠 **Body bytes 4–19 and 24-plus outside the vertices, box and topology** — 2, 3 — Rodeo: skips — not read; likely flags and the sizes of the body's own parts, unknown

### Element records (classes 0xEF and 0x6F)

Code: `web/packages/allplan/src/read.ts` (`decodeElement`, `ELEMENT_TYPES`, `elementType`)

- [ ] 🟡 **Element name (UTF-16, 36 units at q+32, with `||||` at q+8)** — 2, 3 — Rodeo: reads — q is the header plus 16 × u16(14); cut at the first NUL, trailing spaces and a trailing backslash (a catalogue name) removed; the body takes it as its name
- [ ] 🟡 **Element quantities (5 f64 at q+104)** — 2, 3 — Rodeo: reads — height, thickness, length (m), area (m²), volume (m³) in the order the code's comment gives (§8.4); kept on the element, not shown
- [ ] 🟡 **Element type code (byte q+280 is `81` or `41`; group at q+282, subtype at q+283)** — 2, 3 — Rodeo: reads — looked up in the type table below; a code not in it is category Other
- [ ] 🟡 **Element type table (22 codes)** — 2, 3 — Rodeo: reads — 0x0101 Wall (Walls), 0x0103 Column, 0x0104 Slab, 0x0106 Beam, 0x0107 Foundation (Foundations), 0x010A Chimney, 0x010E Pier (Walls), 0x013E Finish, 0x0147 Stair part (Stairs), 0x0901 Profile wall, 0x093D Room, 0x095F Terrain element, 0x5916 Door opening, 0x5917 Window opening, 0x5918 Niche, 0x5919 Wall opening, 0x591B Beam recess, 0x5923 Slab opening, 0x5924 Slab recess, 0x592A Door element, 0x592B Window element, 0x592D Recess element (categories Other unless shown). Labels and categories are the Rodeo port's table, from the specification's §8.3; only the codes met in the public files are confirmed
- [ ] 🟠 **Other element bytes (q+0 to q+31 except the mark, q+36 to q+103, q+112 to q+279, the rest)** — 2, 3 — Rodeo: — — not read; the element's further data (its parameters, its layers, its material keys) is unknown

### Macros (definitions 0x5A and placements 0xEB)

Code: `web/packages/allplan/src/read.ts` (`decodeMacro`, `decodePlacement`, `allplanModel`)

- [ ] 🟡 **Macro definition: number and name (u32 at 28; UTF-16, 32 units at H+32 with `||||` at H+8)** — 2, 3 — Rodeo: reads — the first definition per number is read, when a placement needs it
- [ ] 🟡 **Macro bodies in representations of kind 1 (class 0x50 with byte H+41 = 1)** — 2, 3 — Rodeo: reads — the search starts with the first 0x50 record within 4,096 bytes past the header; each representation's 0xC6 bodies from H+176 are read as bodies; a macro with no body is "without 3D"
- [ ] 🟠 **Representations of other kinds (byte H+41 other than 1)** — 2, 3 — Rodeo: skips — not read; what they hold is unknown
- [ ] 🟡 **Placement: macro number (u32 at 28) and name (UTF-16, 32 units at q+16, with `||||` at q+8)** — 2, 3 — Rodeo: reads — q is the header plus 16 × u16(14); names the instance
- [ ] 🟡 **Placement matrix (12 f64 in the last 104 bytes of the record)** — 2, 3 — Rodeo: reads — column-major 3×3 then the translation, applied to the macro's bodies; a placement that doesn't fit is "unreadable"
- [ ] 🟡 **Placement outcome** — 2, 3 — Rodeo: — — each placement is drawn as an instance of its macro's symbol; left out and counted when "without 3D", "unknown macro", "unreadable" or "over the triangle limit" (4,000,000 triangles in all); a macro's bodies are read once however often it is placed
- [ ] 🟠 **Placement bytes between the header and the matrix** — 2, 3 — Rodeo: skips — not read; scale, mirror or other flags unknown. The template's 9 placement records (in 9 files, 496 bytes, 5 blocks of 16 and 45 of 8) hold the matrix in their last 104 bytes; the bytes before it are f64 groups that repeat column values, not yet understood; only one placement of the 9 is placed (8 are 'without 3D'), so the flags can't be checked against placed bodies
- [ ] 🟡 **Top-level copies of a placed macro's bodies (2027)** — 3 — Rodeo: — — a body with no key whose bytes equal a placed macro's body is left out, since the placement draws it (counted as macro copies)

### 2D lines and polylines (classes 0x82 and 0x84)

Code: `web/packages/allplan/src/read.ts` (`decodeLine`, `lineShape`)

- [ ] 🟡 **Line (class 0x82, exactly 2 points)** — 2, 3 — Rodeo: reads — 2 f64 pairs at H + 16 i; points finite and within 1e7 mm; key at the header; a line whose key is a 3D body's is that element's plan and is left out (counted)
- [ ] 🟡 **Polyline (class 0x84, n points)** — 2, 3 — Rodeo: reads — n is u16 at 14; n points at H + 16 i; closed when it has four or more points and ends where it starts; a one-point record is no line and isn't counted
- [ ] 🟠 **Bytes of a line or polyline record other than its points and key** — 2, 3 — Rodeo: — — not read; pen, line type, layer and width are not identified in the code
- [ ] 🟡 **Arc (class 0x88, 2027: one 16-byte block, 40 bytes of numbers)** — 2, 3 — Rodeo: reads — centre at H and H + 8, start angle (radians) at H + 16, radius at H + 24 and again at H + 32 (an elliptical one is refused). 44 records in 15 files of the template (2026-12-07 sweep); all start on a quarter turn (0, π/2, π, 3π/2), radii 25 or 50. Drawn as a quarter turn from the start angle, counter-clockwise: still assumed. Proof attempted 2026-12-07: no arc's start, its counter-clockwise end or its clockwise end coincides with any line point or text anchor in its file (0 of 44 either way), so the direction is not settled. The two f32 values at H + 40 (2.0 and 3.8e-5) are the same in all 44 records, so they are a class constant, not a sweep. Byte 1 takes the values 8, 16, 24 and 64 (counts 4, 18, 14, 8), not matched to the start angle. Read on the 448 files: 10 drawn; the rest left out as linked to a 3D element record by key, or unreadable
- [ ] 🟡 **Text (class 0x8c, 2027: seven points, then the characters)** — 3 — Rodeo: reads — 107 records in 47 files of the template, all read (2026-12-07): 63 drawn, 44 left out as linked to a 3D element record (as its lines are), none unreadable (42 were before). Points at H, 16 bytes each: the frame's four corners (the first four), a closing point, the anchor (the sixth), a zero point. Then the text's height and its characters' width, f64 at H + 144 and H + 152 (the record's bytes 200 and 208), in tenths of a millimetre on paper: 35/35, 30/30, 25/20, 25/25, 50/41.67 and 35/28 in the template, Allplan's 3.5, 3.0, 2.5 and 5.0 mm heights. A u16 at H + 166 is a measure, not a character (it was read as one before, so texts began with a stray letter: `[Ansicht von Norden`): close to the text's width over 4/3 of the character width (exactly 6320 / 40 = 158 and 1253.3 / 26.67 = 47; within 1.5% on the others checked). The string is UTF-16 from H + 168 to its NUL; a record with no string there falls back to the first printable run after the points (none in the template). The frame is 5/3 of the text's height at the drawing's scale (583.33 for 3.5 mm at 1:100, in 49 of the first 51 texts; the other two fit 1:150 and 1:200), with the baseline 0.22 of the way up; Rodeo draws the text 3/5 of the frame high. The anchor is the frame's left edge (7) or its middle across (56), and its baseline (38) or its middle up (18): drawn left or centred, on its baseline or centred. Not read: the u16 at H + 164 (0xe25f, 0x041f, 0x013f…), the bytes `64 a0` before it, and a copy of the measure's low byte at H + 134. Format 2's text layout is not checked on a real file (the template is all 2027)
- [ ] ⬜ **Hatchings** — 2, 3 — Rodeo: — — the class is not named in the code; not read
- [ ] ⬜ **Dimensions** — 2, 3 — Rodeo: — — not read
- [ ] ⬜ **Pens, line types and layers** — 2, 3 — Rodeo: — — none in the drawing file that the reader names; the project folder is not read

### Not in the drawing file, or not read

- [ ] 🟡 **Colours and surfaces (project folder: colour table, animation.cfg, §10.3)** — — Rodeo: reads (the colour table) — picked or dropped with the drawing (`meshImport.ts` finds `animation.cfg` among the files given with it, any case), the animation.cfg colour table is parsed by `allplanColours.ts` (both entry gaps, first entry per number, truncation-safe) and read from the template's real file: 256 colours, numbers 0 to 255, all read. The surface files (`.surf`, §10.1–10.2: a TIFF preview whose palette middle gives the colour; tag 65019 names a texture) are not read: the template has 316 of them, but no body of its drawing files uses one, so they can't be tested there. Bodies still take a fixed colour per category in the model Checked in the browser: tb000003.ndw dropped with the template's animation.cfg draws its macro's two bodies (colour 7) in the table's blue (2026-12-07).
- [ ] 🟠 **Project folder (`.prj`)** — — Rodeo: — — not read; the survey names it as the colour source. The template's project folder (a `.tprj`, beside its drawing files) holds the `animation.cfg` and the surface files in its `NetFiles` folders; the folder layout is seen, not checked against the reference reader's rules (§10.1)
- [ ] ⬜ **Layouts (`.npl`)** — — Rodeo: — — refused with a message; not read
- [ ] ⬜ **Element quantities as Object Info** — 2, 3 — Rodeo: — — the quantities are read onto the element and not shown

## Open questions

- Model in Rust (2026-12-14, `allplanModel`, op 3): it stays TypeScript. The model's faces are `number[][]` (MeshPart), so a module answer builds 240,000 JavaScript arrays for 30,000 bodies, and TypeScript hands the same arrays back by reference (2 ms warm against the module's 75). Details and the floor in web/packages/RUST-COVERAGE.md.

- The Auxiliary flag (record byte 1, bit 0) decides which bodies come in hidden, while the element type table gives door, window, niche and recess codes the category Other. Whether the two always agree is not checked on the 448 files.
- Kind 1 bodies are read as prisms whatever their form. The code's prism faces add side faces only for a negative count, so a kind 1 prism with a positive count has no sides. Whether such bodies exist is not known.
- Kind 0 bodies need form `0x0301` with a negative count. The other forms are unknown and counted as unreadable.
- The element record's quantity order (height, thickness, length, area, volume) comes from the port's comment, not from a check against Allplan's display.
- Format 2 (the specification's layout) has no real file in the sweep. Its ticks rest on fixtures the port's author built from the specification.
- Which releases write format 2 and which write Allplan 2027 is not known; no release mapping is public.
- The 2027 page table's other entries (ids and times) are not decoded, so records can't be linked by their id.
- Macro representation kinds other than 1 are unknown, and a macro whose bodies sit in one of them comes in "without 3D".
- Hatchings and dimensions: their classes are not found in the 448 template files. The candidates are the unnamed classes above (0xB0, 0xFA, 0x30), unchecked
- Arcs: the sweep is a quarter turn in every record, and the direction counter-clockwise is assumed. The two f32 values after the radius are the same in all 44 records (a class constant), and no arc endpoint meets any line or text, so the direction is still open. Byte 1's flags (8, 16, 24, 64) are not explained.
- Texts: the u16 at H + 164 before the measure (0xe25f, 0x041f, 0x013f in the template) and the `64 a0` before it are not understood, nor why the measure is exact on some texts and 1 to 1.5% short of the frame's width on others (rounding of a width in other units?). Whether format 2 keeps the same text layout is not checked.
- Id and time pages: 114 of the 448 files hold more entries than records, in all 14,802 entries with no matching record id; whether they are records no longer in the file, records in pages the table doesn't name, or something else is not known. The u32 at 8 of the page header counts something that is not always the record count.
- Class 0x02 (two-point records): is it a line of another kind, a drawing's construction line, or an old form of 0x82? Its header wasn't compared with 0x82's.
- The auxiliary flag cannot be checked on the template (two bodies in all); a file with openings and rooms as bodies is needed.
- Placement bytes before the matrix are not read, so scale and mirror flags beyond the matrix are not known.

## Next

1. Arcs: no arc's end point meets a line or text in its file (0 of 44), so the sweep and its direction are still open. Next: a drawing where an arc's leaf or dimension line is known, or the 16 bytes of byte 1's flags against a drawn door swing (the arcs line).
2. Texts: read the u16 at H + 164 and settle the measure at H + 166 against a text whose width is known (a drawing with its PDF plot), and check the text layout on a format-2 file. The height, width, string and anchor are read and drawn since 2026-12-07 (the texts line).
3. Hatchings and dimensions: find their classes among the unnamed ones (0xB0, 0xFA, 0x30, 0x00, 0x05, 0x7A) by the bytes they hold, starting with the 0xB0 records of 24 files (the unnamed-classes line).
4. Id and time pages: read them in code so records are linked by their id (the record id and the id-pages lines), and explain the 114 files whose pages hold more entries than records.
5. Read the `.surf` surface files when a body names one (the surfaces line), and settle what colour number 0 means (it keeps the category colour now). Needs a file with more bodies that use colour numbers; the template has two.
6. Read the 0xEB placement bytes before the matrix: the 9 template placements, and the f64 groups that repeat column values (the placement bytes line).
7. Auxiliary flag: needs a file with openings and rooms as bodies, to test the flag against element types (the auxiliary flag line).
8. Class 0x02 (32 two-point records in 8 files): compare its header with 0x82's and decide whether it is a line (the class 0x02 line).
9. Read the element record's further bytes (parameters, layers, material keys) to show quantities and names in Object Info (the element bytes line and the quantities line).
10. Read macro representations of kinds other than 1, so macros with those bodies don't come in "without 3D" (the representation lines).
11. Obtain a format 2 drawing file from an Allplan release other than 2027, to tick format 2 on a real file (the format 2 row and the header line).
12. Read the stored box against the vertices on every body of the 448 files and make it part of the check (the stored box line). The template has two bodies, so this needs other files.
13. Identify the pen and line-type bytes of a 2D line record, so lines come in with their weights (the line bytes line).
