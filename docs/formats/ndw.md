# Allplan (.ndw)

Allplan is Nemetschek's architecture and engineering CAD. An `.ndw` file is one drawing file (the German *Teilbild*, a part of a project): a binary stream of element records, the 3D bodies of its walls, slabs and other elements, the macros (furniture, windows, doors, railings) placed in it, and its 2D lines. A project is several drawing files, and the project folder holds the colours and the layouts. Allplan's format is not published by Nemetschek. The only open reader is the Open BIM Suite's (OpenAEC Foundation, LGPL-3.0-or-later), written from a clean-room specification ("Allplan-tekenbestand (.ndw) v0.3"); Rodeo's reader is a TypeScript port of it, and the `§` numbers in the code are that specification's. Rodeo reads `.ndw` only; it writes none.

| | |
|---|---|
| Kind | program |
| Extensions | `.ndw` (read only) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#allplan-ndw) has the import/export tick for each layout (format 2 and Allplan 2027) |
| Byte notes | none in this repo beyond the code's comments and `web/src/import/allplan.ts`'s header. The specification the § numbers come from is OpenAEC's, not public in this repo |
| Rodeo code | read: `web/src/import/allplan.ts` (`readAllplan`, `allplanModel`, `parseAllplan`); fixtures in `web/src/import/allplan.fixture.ts`; wired through `web/src/app/meshImport.ts` |
| Checks | `web/src/import/allplan.check.ts` (builds both layouts in memory, with damage, macros and lines; reads real files when `ALLPLAN_SAMPLES` names a folder) |
| References | [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite), `crates/suite-domain/src/loaders/allplan.rs` at 027ffb93 (LGPL-3.0-or-later; the port's source, the only open .ndw reader found); the open-3d-viewer pull requests #39, #47, #62 and #65 that carried the specification's versions 0.1 to 0.5; Allplan's PythonParts SDK and examples (vendor, no file layout); `arch-bim-a.json` in the open-source survey |
| Test files | Allplan's public 2027 template project, `Allplan_IBD_Basic_Planungsdaten_2027.zip` (448 drawing files, from autoupdate.allplan.com); the check's own in-memory files |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

Allplan's drawing file has two layouts Rodeo tells apart by the header. Releases between them are not mapped: no public spec or file marker says which release wrote which layout.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Allplan drawing file, format 2 (the specification's layout) | `52 02 02 00` (the u16 at 2 is 2); page 0x7FF8 (32,760 bytes) | the baseline: 40-byte record headers, element stream from page 2 to the end, name in page 1 | 🟡 read as the specification describes; checked on files built from it and on no real file in the sweep |
| Allplan 2027 | `52 02 03 00` (the u16 at 2 is 3); page 0xFFF8 (65,528 bytes) | pages twice as big; a 16-byte id after the 40-byte record header (56 bytes in all, everything past it 16 bytes on); the n8 of a record stored low byte first; a page table after the last page names the name page and the element pages; a copy of each macro's bodies written at the top level | 🟡 all 448 public template files read with their names and no unreadable record; 31 open as models; the bodies fill their stored boxes |
| Allplan layout (.npl) | u16 at 2 is 0 | not a drawing file; refused with "it's an Allplan layout (.npl)" | ⬜ not read; the layouts are not in the drawing file (survey: no public layout format) |
| Any other header | u16 at 2 is neither 2 nor 3, or bytes 10 and 11 aren't 08 08 | refused: "its header isn't one Rodeo knows" | — |

## Ledger

Every part of the file, from the outside in. Offsets are from the start of a record (the record header) or of a page, as the code reads them. `H` is the record header length, 40 in format 2 and 56 in Allplan 2027.

### File header and pages

Code: `web/src/import/allplan.ts` (`readAllplan`, `SPEC`, `ALLPLAN_2027`)

- [ ] 🟡 **File header (12 bytes)** — 2, 3 — Rodeo: reads — bytes 0–1 `52 02`; u16 at 2 is the layout (2 or 3; 0 is a layout file, refused); u16 at 4 is the page size (0x7FF8 or 0xFFF8, else refused); u16 at 8 counts units (pages are that count over 2 in format 2, over 4 in 2027); bytes 10–11 are `08 08`. Bytes 3, 5–7 and 9 are not read
- [ ] 🟡 **Pages** — 2, 3 — Rodeo: reads — page n starts at 12 + n × page size. Format 2: the element stream is pages 2 to the last, read as one stream. 2027: the stream is the pages the table names, in order
- [ ] 🟡 **Page table after the last page (2027)** — 3 — Rodeo: reads — u16 at 0 is the name page (kept only when it is a page of the file); u16 at 2, 4, … up to 15 entries are element pages, read until one is 0 or out of range. Entries for the other pages (the ids and times of the records, per the code's comment) are not read
- [ ] 🟠 **Ids and time pages (2027)** — 3 — Rodeo: skips — the pages the table doesn't name are left out of the stream; their contents (record ids, times) are not decoded
- [ ] 🟡 **Drawing name** — 2, 3 — Rodeo: reads — 70 UTF-16LE units at the name page + 4 (page 1 in format 2; the table's page in 2027); cut at trailing spaces and NUL, and becomes the drawing's title. Its bytes after the name are not read
- [ ] 🟠 **Padding** — 2, 3 — Rodeo: skips — four zero bytes at a point of the 8-byte grid; skipped 8 bytes at a time, and the resync looks ahead through runs of it
- [ ] 🟠 **Attribute blocks (byte 6 is `BE`, byte 7 is 00)** — 2, 3 — Rodeo: skips — 8 bytes plus 8 × ceil(2 × byte 2 / 8) bytes; contents not read

### Record headers

Code: `web/src/import/allplan.ts` (`recordLen`, `stepOf`, `recordStep`, `strictHeader`)

- [ ] 🟡 **Record header, format 2 (40 bytes)** — 2 — Rodeo: reads — byte 0's low three bits 0; byte 4 is the class; byte 7's high nibble is `5` (the mark, §3); u16 at 12 and u32 at 24 are the key that links an element to its bodies (§8; a key of 0 links nothing); u16 at 14 counts 16-byte blocks after the header; bytes 17–19 hold n8, a 24-bit count of 8-byte blocks with byte 17 the high byte; u32 at 28 is the macro number of a definition or placement. Length is 40 + 16 × u16(14) + 8 × n8. Other bytes are not read: 1–3, 5, 6 (except in the strict check), 8–11, 13, 16, 20–21 (read by the body line only), 22–23, 25–27, 29–39
- [ ] 🟡 **Record header, Allplan 2027 (56 bytes)** — 3 — Rodeo: reads — as format 2 with the 16-byte id after byte 39 (so everything past it is 16 bytes on), byte 7's high nibble `6`, and n8 stored low byte first (bytes 17, 18, 19 low to high)
- [ ] 🟠 **Record id (2027, bytes 40–55)** — 3 — Rodeo: skips — the 16-byte id after the header is not read; the code names it an id and records are not linked by it
- [ ] 🟠 **Containers (classes 0x62, 0x64, 0x65)** — 2, 3 — Rodeo: skips — the reader steps over the header alone and reads the records inside; 0x62 is passed the same way; contents otherwise not read
- [ ] 🟠 **Other classes the reader knows by length (0x02, 0x46, 0x56, 0x83, 0x85–0x8F, 0xA6, 0xC7, 0xE4, 0xED)** — 2, 3 — Rodeo: skips — located and stepped over by their header's length (the strict resync list in the code); contents, names and roles unknown

### 3D bodies (class 0xC6)

Code: `web/src/import/allplan.ts` (`decodeBodyInner`, `prismFaces`, `explicitFaces`, `faceOut`)

- [ ] 🟡 **Body header (after the record header)** — 2, 3 — Rodeo: reads — byte 0 is `1E`, byte 2 is `03`, byte 3 is the kind (0 or 1 a prism, 4 an explicit boundary), byte 1 is 0 or 12 (the count of matrix doubles that follow, at +24); bytes 20–21 of the record header are the colour number (see its line). Anything else is "unreadable"
- [ ] 🟡 **Placement matrix (12 f64 at +24, when byte 1 is 12)** — 2, 3 — Rodeo: reads — column-major 3×3 then translation; applied to every vertex. Without it the identity
- [ ] 🟡 **Form (u16 after the matrix)** — 2, 3 — Rodeo: reads — `0x0301` a prism (kind 0 needs it with a negative count), `0x0201` an open surface (§9.3), `0x0701` a clip or view volume (skipped and counted, not a building part, §5.5). Other forms: kind 0 is unreadable; kind 1 is read as a prism whatever its form
- [ ] 🟡 **Prism body (kind 0 or 1)** — 2, 3 — Rodeo: reads — i32 at +4 is the vertex count with its sign (|v| vertices: the bottom ring then the top ring); a negative count adds the side faces; vertices are 3 f64 each from +32 (kind 0 from +24); bottom and top faces always. Only the faces are used
- [ ] 🟡 **Explicit boundary body (kind 4)** — 2, 3 — Rodeo: reads — u32 at +8 edges, +12 faces, +16 loop entries; vertices 1-based from +32 with slot 0 unused; topology after the box: edges as i32 pairs (1-based), face sizes as f64, loop entries as signed f64 edge references. Faces with holes are triangulated with earcut; a face whose loop is open is left out; a body with no faces is "no faces"
- [ ] 🟡 **Open surface (form 0x0201)** — 2, 3 — Rodeo: reads — explicit faces, with 1-based indices (kind 0 too), drawn as given and not turned round
- [ ] 🟡 **Orientation** — 2, 3 — Rodeo: — (derived) — one orientation per body: the signed volume of the outer loops' fans, taken about the middle of the box; a negative volume turns every face round. Open surfaces are not turned
- [ ] 🟡 **Stored box (6 f64 after the vertices)** — 2, 3 — Rodeo: — — read into the body; the drawing is not built from it. The sweep found the bodies filling their boxes on the 2027 files, but the check doesn't compare them
- [ ] 🟡 **Auxiliary flag (bit 0 of record byte 1)** — 2, 3 — Rodeo: reads — openings and rooms; their bodies come in on the Auxiliary bodies class, hidden
- [ ] 🟡 **Link to element (key: u32 at 24, u16 at 12)** — 2, 3 — Rodeo: reads — the body's element record (class 0xEF or 0x6F with the same key), found before or after the body; sets its name and category
- [ ] 🟡 **Colour number (u16 at 20 of the record header)** — 2, 3 — Rodeo: reads — kept on the body as `colorNumber`; not used: the model colours each category with a fixed colour, since the drawing file holds no colour table (the project folder's animation.cfg names the colours, §10.3)
- [ ] 🟠 **Form values in kind 0 other than 0x0301 and 0x0201** — 2, 3 — Rodeo: skips — counted as unreadable bodies; what they are is not known (the code says its other forms aren't known yet)
- [ ] 🟠 **Body bytes 4–19 and 24-plus outside the vertices, box and topology** — 2, 3 — Rodeo: skips — not read; likely flags and the sizes of the body's own parts, unknown

### Element records (classes 0xEF and 0x6F)

Code: `web/src/import/allplan.ts` (`decodeElement`, `ELEMENT_TYPES`, `elementType`)

- [ ] 🟡 **Element name (UTF-16, 36 units at q+32, with `||||` at q+8)** — 2, 3 — Rodeo: reads — q is the header plus 16 × u16(14); cut at the first NUL, trailing spaces and a trailing backslash (a catalogue name) removed; the body takes it as its name
- [ ] 🟡 **Element quantities (5 f64 at q+104)** — 2, 3 — Rodeo: reads — height, thickness, length (m), area (m²), volume (m³) in the order the code's comment gives (§8.4); kept on the element, not shown
- [ ] 🟡 **Element type code (byte q+280 is `81` or `41`; group at q+282, subtype at q+283)** — 2, 3 — Rodeo: reads — looked up in the type table below; a code not in it is category Other
- [ ] 🟡 **Element type table (22 codes)** — 2, 3 — Rodeo: reads — 0x0101 Wall (Walls), 0x0103 Column, 0x0104 Slab, 0x0106 Beam, 0x0107 Foundation (Foundations), 0x010A Chimney, 0x010E Pier (Walls), 0x013E Finish, 0x0147 Stair part (Stairs), 0x0901 Profile wall, 0x093D Room, 0x095F Terrain element, 0x5916 Door opening, 0x5917 Window opening, 0x5918 Niche, 0x5919 Wall opening, 0x591B Beam recess, 0x5923 Slab opening, 0x5924 Slab recess, 0x592A Door element, 0x592B Window element, 0x592D Recess element (categories Other unless shown). Labels and categories are the Rodeo port's table, from the specification's §8.3; only the codes met in the public files are confirmed
- [ ] 🟠 **Other element bytes (q+0 to q+31 except the mark, q+36 to q+103, q+112 to q+279, the rest)** — 2, 3 — Rodeo: — — not read; the element's further data (its parameters, its layers, its material keys) is unknown

### Macros (definitions 0x5A and placements 0xEB)

Code: `web/src/import/allplan.ts` (`decodeMacro`, `decodePlacement`, `allplanModel`)

- [ ] 🟡 **Macro definition: number and name (u32 at 28; UTF-16, 32 units at H+32 with `||||` at H+8)** — 2, 3 — Rodeo: reads — the first definition per number is read, when a placement needs it
- [ ] 🟡 **Macro bodies in representations of kind 1 (class 0x50 with byte H+41 = 1)** — 2, 3 — Rodeo: reads — the search starts with the first 0x50 record within 4,096 bytes past the header; each representation's 0xC6 bodies from H+176 are read as bodies; a macro with no body is "without 3D"
- [ ] 🟠 **Representations of other kinds (byte H+41 other than 1)** — 2, 3 — Rodeo: skips — not read; what they hold is unknown
- [ ] 🟡 **Placement: macro number (u32 at 28) and name (UTF-16, 32 units at q+16, with `||||` at q+8)** — 2, 3 — Rodeo: reads — q is the header plus 16 × u16(14); names the instance
- [ ] 🟡 **Placement matrix (12 f64 in the last 104 bytes of the record)** — 2, 3 — Rodeo: reads — column-major 3×3 then the translation, applied to the macro's bodies; a placement that doesn't fit is "unreadable"
- [ ] 🟡 **Placement outcome** — 2, 3 — Rodeo: — — each placement is drawn as an instance of its macro's symbol; left out and counted when "without 3D", "unknown macro", "unreadable" or "over the triangle limit" (4,000,000 triangles in all); a macro's bodies are read once however often it is placed
- [ ] 🟠 **Placement bytes between the header and the matrix** — 2, 3 — Rodeo: skips — not read; scale, mirror or other flags unknown
- [ ] 🟡 **Top-level copies of a placed macro's bodies (2027)** — 3 — Rodeo: — — a body with no key whose bytes equal a placed macro's body is left out, since the placement draws it (counted as macro copies)

### 2D lines and polylines (classes 0x82 and 0x84)

Code: `web/src/import/allplan.ts` (`decodeLine`, `lineShape`)

- [ ] 🟡 **Line (class 0x82, exactly 2 points)** — 2, 3 — Rodeo: reads — 2 f64 pairs at H + 16 i; points finite and within 1e7 mm; key at the header; a line whose key is a 3D body's is that element's plan and is left out (counted)
- [ ] 🟡 **Polyline (class 0x84, n points)** — 2, 3 — Rodeo: reads — n is u16 at 14; n points at H + 16 i; closed when it has four or more points and ends where it starts; a one-point record is no line and isn't counted
- [ ] 🟠 **Bytes of a line or polyline record other than its points and key** — 2, 3 — Rodeo: — — not read; pen, line type, layer and width are not identified in the code
- [ ] ⬜ **Arcs and circles** — 2, 3 — Rodeo: — — the class is not named in the code; the survey says arcs aren't read
- [ ] ⬜ **Texts** — 2, 3 — Rodeo: — — the class is not named in the code; the survey says texts aren't read
- [ ] ⬜ **Hatchings** — 2, 3 — Rodeo: — — the class is not named in the code; not read
- [ ] ⬜ **Dimensions** — 2, 3 — Rodeo: — — not read
- [ ] ⬜ **Pens, line types and layers** — 2, 3 — Rodeo: — — none in the drawing file that the reader names; the project folder is not read

### Not in the drawing file, or not read

- [ ] ⬜ **Colours and surfaces (project folder: colour table, animation.cfg, §10.3)** — — Rodeo: — — not read; bodies take a fixed colour per category
- [ ] ⬜ **Project folder (`.prj`)** — — Rodeo: — — not read; the survey names it as the colour source
- [ ] ⬜ **Layouts (`.npl`)** — — Rodeo: — — refused with a message; not read
- [ ] ⬜ **Element quantities as Object Info** — 2, 3 — Rodeo: — — the quantities are read onto the element and not shown

## Open questions

- The Auxiliary flag (record byte 1, bit 0) decides which bodies come in hidden, while the element type table gives door, window, niche and recess codes the category Other. Whether the two always agree is not checked on the 448 files.
- Kind 1 bodies are read as prisms whatever their form. The code's prism faces add side faces only for a negative count, so a kind 1 prism with a positive count has no sides. Whether such bodies exist is not known.
- Kind 0 bodies need form `0x0301` with a negative count. The other forms are unknown and counted as unreadable.
- The element record's quantity order (height, thickness, length, area, volume) comes from the port's comment, not from a check against Allplan's display.
- Format 2 (the specification's layout) has no real file in the sweep. Its ticks rest on fixtures the port's author built from the specification.
- Which releases write format 2 and which write Allplan 2027 is not known; no release mapping is public.
- The 2027 page table's other entries (ids and times) are not decoded, so records can't be linked by their id.
- Macro representation kinds other than 1 are unknown, and a macro whose bodies sit in one of them comes in "without 3D".
- The class numbers for arcs, texts, hatchings and dimensions are not in the code. The survey and the code say they are not read; the classes haven't been found in a file.
- Placement bytes before the matrix are not read, so scale and mirror flags beyond the matrix are not known.

## Next

1. Find the class numbers of arcs, texts and hatchings in the 2027 public template files (starting from the 2D lines in the same files) and record them as ⬜ lines with their byte layouts (the arcs, texts and hatchings lines).
2. Read the colour table from the project folder (its animation.cfg, §10.3) and map each body's colour number to a colour (the colour number line and the project folder line).
3. Decode the 2027 table's id and time pages, so records can be linked by their 16-byte id (the record id line and the page table's other entries).
4. Read the placement bytes before the matrix on the 448 public files, and check scale and mirror flags against the placed bodies (the placement bytes line).
5. Check the auxiliary flag against the element type on every body of the 448 files, and log any disagreement (the auxiliary flag line and the first open question).
6. Read the element record's further bytes (parameters, layers, material keys) to show quantities and names in Object Info (the element bytes line and the quantities line).
7. Read macro representations of kinds other than 1, so macros with those bodies don't come in "without 3D" (the representation lines).
8. Obtain a format 2 drawing file from an Allplan release other than 2027, to tick format 2 on a real file (the format 2 row and the header line).
9. Read the stored box against the vertices on every body of the 448 files and make it part of the check (the stored box line).
10. Identify the pen and line-type bytes of a 2D line record, so lines come in with their weights (the line bytes line).
