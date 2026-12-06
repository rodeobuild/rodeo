# AutoCAD DXF (.dxf)

AutoCAD's drawing interchange file, published by Autodesk as the DXF Reference (one per release). Most files are ASCII text: a run of group code and value pairs, one line each, where the code says what the value is (10 is an x coordinate, 1 a text string, 0 starts a new record). A binary variant (AutoCAD Binary DXF) exists from Release 10 on and is not read here. Every DXF file is a list of SECTIONs (HEADER, CLASSES, TABLES, BLOCKS, ENTITIES, OBJECTS, and from 2013 ACDSDATA) of records. The format is published, so the reference is the spec; no closed decoder is involved. Rodeo reads any ASCII DXF the same way whatever its $ACADVER, and writes R12 by default or 2000 to 2018 as asked. DWG files are decoded into the same entries by `web/src/import/dwg.ts` and walked by the same code here; the DWG file itself is on [dwg.md](dwg.md).

| | |
|---|---|
| Kind | exchange |
| Extensions | `.dxf` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#autocad-dxf-dxf) has the import/export tick for every version |
| Byte notes | none in FORMAT.md. The spec is Autodesk's DXF Reference (the R2018 copy is linked from the survey, with the older per-release references: R12, R13, R14, 2000, 2004, 2010, 2013). Section, group and entity names here are from the reference and the code, not checked against a file in this sweep |
| Rodeo code | read: `web/src/import/dxf.ts` (the whole reader and the walk; also DWG's walk), `web/src/import/xclip.ts` (clipped inserts), `web/src/app/dxfImport.ts` (File > Import DXF, xref dialog), `web/src/convert/read.ts` (the converter); write: `web/src/export/dxf.ts` (R12 and the writer shared with 2000+), `web/src/export/dxfModern.ts` (2000 to 2018 helpers); versions: `web/src/convert/versions.ts` |
| Checks | `web/src/export/dxf.check.ts` (writes every version, reads it back with `parseDxf`), `web/src/import/xclip.check.ts`, `web/src/import/dwg.check.ts` (the DXF walker's parts, and with `DWG_SAMPLES` each DWG against its DXF twin, and LibreDWG's DXF files from 1.4 to 10 read as each is known to), `web/src/export/parts.check.ts` (pieces join to the same text), `web/src/convert/check.ts` (DXF class layers and round trip), `web/src/import/solids.check.ts` and `web/src/import/acis.check.ts` (the ACIS data of solids). There is no `dxf.check.ts` under `import/` |
| References | ezdxf (MIT, Python; reads and writes ASCII and binary DXF of every version; used here as the audit: `python -m ezdxf audit`); ACadSharp (MIT, C#; DXF reader and writer, the cross-check for DWG too); LibreDWG (GPL-3.0, C; `out_dxf.c` and `out_dxfb.c` write DXF and binary DXF); LibreCAD's libdxfrw (its licence was not in the survey) and netDxf (licence not in the survey); IxMilia dxf-rs (licence not in the survey); Autodesk DXF Reference (free, published by Autodesk); PRONOM (the binary DXF releases as fmt/80 to fmt/85) |
| Test files | public sample files only: LibreDWG's and ACadSharp's test data through `DWG_SAMPLES` (DWG and its DXF twin), and the writer's own output read back by Rodeo. LibreDWG's DXF files of 1.4, 2.10, 2.6, 9 and 10 were read by `dwg.check.ts` in the 2026-12-06 version sweep |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

Marker: `$ACADVER` in the HEADER section (group 1 after group 9 `$ACADVER`), a value such as `AC1015`. Rodeo's reader does not read `$ACADVER` at all: a file of any release reads by the same rules. The version is what the writer chooses. The rows are in [docs/VERSIONS.md](../VERSIONS.md#autocad-dxf-dxf). "Ticked both ways" below means VERSIONS.md has the import and export ticks; the parts of each version on the ledger are still 🟡.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| AutoCAD 1.0 | `MC0.0` | first release of the marker; no sample here. The reader takes any ASCII pairs and never looks at the marker, so it may parse; untested | ⬜ not tried |
| AutoCAD 1.2 | `AC1.2` | pre-R9 ASCII; no sample; same as 1.0 | ⬜ not tried |
| AutoCAD 1.4 | `AC1.40` | LibreDWG's 1.4 file is another text layout altogether (`EXTENTS,1`, then the values separated by commas), not group codes; whether AutoCAD 1.4 wrote it or it is LibreDWG's own dump is not known | ⬜ refused: "not an ASCII DXF file (line 1 should hold a group code)" |
| AutoCAD 2.0 | `AC1.50` | no sample | ❔ not tried |
| AutoCAD 2.10 | `AC2.10` | group codes as R9's; a DOS end-of-file byte (Ctrl-Z) after `0 EOF`; REPEAT and ENDREP around entities make a rectangular array (ENDREP's 70 and 71 are the columns and rows, 40 and 41 the spacing) | 🟡 LibreDWG's file reads with every entity it has, but the REPEAT array comes in as its first item; SHAPE skipped |
| AutoCAD 2.5 | `AC1002` | no sample | ❔ not tried |
| AutoCAD 2.6 | `AC1003` | group codes as R9's; Ctrl-Z after `0 EOF`; 3DLINE (a line with z, before LINE took z) | 🟡 VERSIONS ✅: LibreDWG's two 2.6 files read with every entity count expected; SHAPE and 3DLINE skipped |
| AutoCAD Release 9 | `AC1004` | no version branch in the reader; the same pairs as later releases | 🟡 read; ticked import |
| AutoCAD Release 10 | `AC1006` | no version branch in the reader | 🟡 read; ticked import |
| AutoCAD Release 11 and 12 | `AC1009` | the writer's default. Written without handles, owners or subclass markers (100); every polyline is POLYLINE with VERTEX and SEQEND; no LWPOLYLINE or ELLIPSE (an elliptical arc is a 64-segment polyline); layer and line type names cut to 31 characters with the other characters written as `_`; text past ASCII written as UTF-8 with no escapes, which Release 12 readers show wrongly | 🟡 read; 🟡 written (VERSIONS.md) |
| AutoCAD Release 13 | `AC1012` | files carry a handle (5) on each object and subclass markers (100) in the entities. The reader uses handles only to link objects (block records, the ACIS record of an entity, the arrow blocks of a multileader). No writer | 🟡 read; ticked import |
| AutoCAD Release 14 | `AC1014` | no reader change from R13 | 🟡 read; ticked import |
| AutoCAD 2000 to 2002 | `AC1015` | the first version the writer uses the newer layout for: handles and owners on every object, subclass markers, LWPOLYLINE and ELLIPSE, the CLASSES, TABLES, BLOCKS and OBJECTS sections, `$HANDSEED`, `$DWGCODEPAGE`, layer names to 255 characters, text past ASCII as `\U+XXXX` | ticked both ways; parts 🟡 |
| AutoCAD 2004 to 2006 | `AC1018` | same as 2000 except the marker | ticked both ways; parts 🟡 |
| AutoCAD 2007 to 2009 | `AC1021` | the file is UTF-8 and text is written as it is (no escapes). The reader decides UTF-8 by checking the bytes, not by the marker | ticked both ways; parts 🟡 |
| AutoCAD 2010 to 2012 | `AC1024` | the writer's file is the 2007 file with the new marker. The reader handles the entities that come in around this release (MULTILEADER, MESH, ACAD_TABLE and the newer dimension types); the release each first appears in is not checked here | ticked both ways; parts 🟡 |
| AutoCAD 2013 to 2017 | `AC1027` | from 2013 a solid's, region's or body's ACIS data is not in the entity but in the ACDSDATA section, keyed by handle (read); the writer is the 2007 file with the marker | ticked both ways; parts 🟡 |
| AutoCAD 2018 and newer | `AC1032` | no change in the reader or the writer beyond the marker. The survey lists AC1032 as the marker of 2018 onward | ticked both ways; parts 🟡 |
| Binary DXF (Release 10 on) | sentinel `AutoCAD Binary DXF` at the start, then binary pairs | not the ASCII pairs. Refused: the first line fails the group code check, and the import says the file is not an ASCII DXF | ⬜ refused |
| not in VERSIONS.md: `AC10xx` above 1032 | none seen | the reader ignores the marker, so a later release reads as 2018 would. No sample | 🟡 guessed |

## Ledger

Each line is one part of the file: a record type, a section, a group of fields. "Rodeo: reads" is what the reader takes into the drawing, "writes" what the export puts out, "keeps" what it carries through, "—" nothing.

### File form and text encoding

Code: `web/src/import/dxf.ts` (`readPairs`, `linesOf`, `unicodeEscapes`, `NAME_CODES`), `web/src/app/fileio.ts` (`readDxfText`), `web/src/convert/read.ts` (`dxfPieces`, `isUtf8`), `web/src/export/dxfModern.ts` (`escapesText`, `encodedPrefix`)

- [x] ✅ **ASCII group code and value pairs** — all — Rodeo: reads, writes — a code line (a whole number) then its value line; the breaks may be CR LF, CR or LF, and a piece boundary may fall inside one; a code line that is not a whole number fails with "not an ASCII DXF file"; a last code with no value is dropped. Written as one line each, a newline after the last
- [x] ✅ **Section and record framing** — all — Rodeo: reads, writes — `0 SECTION`, `2` name, `0 ENDSEC`; each record starts at a group 0 whose value is its type; section names are read upper-cased; no SECTION at all fails with "no SECTION found, so this is not a DXF drawing"; `0 EOF` ends the file, and nothing after it is read (AutoCAD 2.6 and 2.10 put DOS's end-of-file byte, Ctrl-Z, after it). Sections not read (CLASSES, THUMBNAILIMAGE) are skipped by name
- [ ] 🟡 **Text encoding of the file** — all — Rodeo: reads — the whole file is taken as UTF-8 when its bytes are valid UTF-8, otherwise as windows-1252, read in 8 MB pieces. `$DWGCODEPAGE` is not read. A file in another ANSI code page (Shift-JIS, GBK, Big5, a Cyrillic page) that is not valid UTF-8 comes in as windows-1252, so its text is wrong; no such sample was checked. Writes: R12 writes UTF-8 for text past ASCII and does not write `$DWGCODEPAGE`
- [ ] 🟡 **`\U+XXXX` escapes (2000 and 2004 files)** — through 2004 — Rodeo: reads, writes — read in names (groups 2, 6, 7, 8 of table entries, blocks, line types, text styles and layers), in TEXT and ATTRIB text (1), and in MTEXT (3 and 1). Only four hex digits are decoded: a five-digit escape (a code point above FFFF) is left as typed. Other text groups are not decoded. Written for each character past 7-bit ASCII and for a backslash (`\U+005C`), in names and text, by 2000 and 2004 only
- [ ] ⬜ **`\M+nXXXX` escapes (MIF, multibyte text in R12 to 2004 files)** — R12 to 2004 — Rodeo: — — `\M+` then a digit for the code page (1 Shift-JIS, 2 Big5, 3 Korean Wansung, 4 Johab, 5 GB 2312) and four hex digits of the double-byte character; written by Asian AutoCADs in names and text. Not decoded: the escape stays as typed (DXF Reference, "Special Characters")
- [ ] 🟡 **UTF-8 text (2007 on)** — 2007 on — Rodeo: reads, writes — read as UTF-8 when the bytes are valid (the same rule as above, not by the marker); written as it is, with no escapes and no code page
- [ ] ⬜ **Binary DXF** — R10 on — Rodeo: — — sentinel `AutoCAD Binary DXF` at the start; the binary group codes and typed values are not decoded, and the import refuses the file as not ASCII. PRONOM lists six binary releases (fmt/80 to fmt/85). The layout is in the reference's binary section (not checked here); ezdxf and LibreDWG both read or write it
- [ ] 🟡 **Pre-R9 ASCII (`AC2.10`, `AC1003`)** — 2.10, 2.6 — Rodeo: reads — the reader takes any ASCII pairs and never checks the marker; LibreDWG's 2.10 and 2.6 files use R9's group codes and read (`dwg.check.ts`). 1.4's file is not in group codes and is refused; 1.0, 1.2, 2.0 and 2.5 have no sample

### HEADER section

Code: `web/src/import/dxf.ts` (`headerNum`, `insUnits`, `MM_PER_INSUNITS`), `web/src/export/dxf.ts` and `web/src/export/dxfModern.ts` (the header written)

- [ ] 🟡 **`$ACADVER` (1)** — all — Rodeo: writes — the marker of the version written (`AC1009`, or `AC1015` to `AC1032` through `MARKERS`); not read, so the reader takes every release the same way
- [ ] 🟡 **`$LTSCALE` (40)** — all — Rodeo: reads — the drawing's line type scale; multiplies every dash (1 when missing, 0 or negative)
- [ ] 🟡 **`$INSUNITS` (70)** — all — Rodeo: reads, writes — read: codes 1 to 17 give millimetres per unit (inch 25.4, foot 304.8, mile 1609344, mm 1, cm 10, m 1000, km 1e6, micro-inch to gigametre, see `MM_PER_INSUNITS`); 0 and an unknown code count as millimetres. Codes 18 to 20 (astronomical unit, light year, parsec, per the reference) are not in the table and fall to millimetres. Written as 4 (millimetres) always, whatever the drawing's units
- [ ] 🟡 **`$EXTMIN`, `$EXTMAX`, `$INSBASE`** — all — Rodeo: writes — the extents of the drawn objects (arcs by their own bounds) and a base point of 0; not read (not needed)
- [ ] 🟡 **`$MEASUREMENT` (70)** — all — Rodeo: writes — 1 (metric); not read
- [ ] 🟡 **`$DWGCODEPAGE` (3)** — 2000 on — Rodeo: writes — `ANSI_1252` always; not read (the file's encoding is found from its bytes, see above)
- [ ] 🟡 **`$HANDSEED` (5)** — 2000 on — Rodeo: writes — the first handle nothing has taken, written last so it is above every handle; not read
- [ ] ⬜ **All other header variables** — all — Rodeo: — — not read. The reference lists many more; the ones a later reader would likely need are `$PDMODE` (how a POINT is shown), `$LUNITS`, `$AUNITS`, the `$DIM…` scale and text variables, `$TEXTSIZE` and `$CLAYER`

### CLASSES section

Code: none (the section is not read; `web/src/export/dxfModern.ts` writes it empty)

- [ ] ⬜ **Class records** — 2000 on — Rodeo: — — each class is `0 CLASS` with its DXF record name (1), C++ class name (2), application name (3), proxy flags (90), instance count (91) and the was-a-proxy and is-an-entity flags (280, 281), per the reference (not checked here). Rodeo writes an empty CLASSES section in 2000 to 2018, so custom objects of another program have no name the file gives them
- [ ] ⬜ **Proxy and custom entity names** — 2000 on — Rodeo: — — an entity whose type is a custom class name (see ENTITIES, "Any other type") is counted as skipped by that name

### TABLES section

Code: `web/src/import/dxf.ts` (`tablesOf`, `leadersNamed`), `web/src/export/dxf.ts` (`LineTypes`, `modernFile`, `openTable`, `tableEntry`)

- [ ] 🟡 **VPORT** — 2000 on — Rodeo: writes — one `*Active` record with fixed values (centre 0, height and width as the writer sets them); not read
- [ ] 🟡 **LTYPE** — all — Rodeo: reads, writes — read: the name (2) by upper-case name, dash (positive), gap (negative) and dot (0) lengths (49); the description (3), total length (40), element count (73), alignment (72) are not read; complex line types (text and shape elements: 46, 74, 75, 340 to 346) are not read, so such a type draws its dashes only. Written: one LTYPE per dash style in use and per layer scale, named `<name> 1-<scale>`, dashes in millimetres (inches times 25.4 times the scale); R12 writes CONTINUOUS only besides these; 2000 on also writes ByBlock and ByLayer
- [ ] 🟡 **LAYER** — all — Rodeo: reads, writes — read: name (2), colour (62, a negative value is a layer that is off, and it is shown only at 0 or more), line type (6), lineweight (370, hundredths of a millimetre, -3 for the default), frozen (70 bit 1) which hides the layer, true colour (420); the colour book (430) is not read. Each layer becomes a class (`dxfImport.ts`). Written: name, frozen for a hidden layer (the only way the writer switches a layer off), colour 7 always, CONTINUOUS
- [ ] 🟡 **STYLE** — all — Rodeo: writes — one `Standard` record (font `txt`, width factor 1, height 0); not read: text heights come from each TEXT entity, and the font, width factor (41), oblique (51) and the style's own font are not used
- [ ] ⬜ **VIEW** — 2000 on — Rodeo: writes — an empty table; not read
- [ ] ⬜ **UCS** — 2000 on — Rodeo: writes — an empty table; not read
- [ ] 🟡 **APPID** — 2000 on — Rodeo: writes — the `ACAD` record only; not read
- [ ] 🟡 **DIMSTYLE** — 2000 on — Rodeo: writes — one `Standard` record with no dimension variables; not read. A DIMENSION is drawn from its own anonymous block, so the style's variables (`DIMTXT`, `DIMASZ` and the rest) are not used on import
- [ ] 🟡 **BLOCK_RECORD** — 2000 on — Rodeo: reads, writes — read: name (2) and handle (5), used only to name the blocks of multileaders (`leadersNamed`); written: `*Model_Space` and `*Paper_Space`, which own the entities

### BLOCKS section

Code: `web/src/import/dxf.ts` (`blocksOf`, `insert`, `dimension`, `readEntries`, `MAX_DEPTH`, `MAX_COPIES`), `web/src/app/dxfImport.ts` (the xref dialog)

- [ ] 🟡 **BLOCK and ENDBLK records** — all — Rodeo: reads — name (2, upper-cased for lookup), base point (10, 20 and z 30), flags (70): bit 4 or 8 makes the block an xref (its path in 1), bit 8 an overlay; the body up to ENDBLK is kept. Other flags are ignored. Written: R12 none; 2000 on, the two empty paper and model blocks
- [ ] 🟡 **Block bodies expanded through inserts** — all — Rodeo: reads — every INSERT, MINSERT array, DIMENSION and ACAD_TABLE places its block's entities in the drawing, in place, as copies; copies are counted (over 10 million stops the read, a damaged or self-inserting file), nesting is 8 levels deep and a deeper insert is counted as skipped. Written: none; the writer flattens everything and never writes INSERT or block contents
- [ ] 🟡 **External references (XREF)** — all — Rodeo: reads — an xref insert is drawn from the file given for it (the app asks for missing ones, `dxfImport.ts`), in its own units scaled to the drawing, with its layers named `XREF|LAYER` and its inserts' layer 0 taking the insert's layer; an overlay is not drawn inside another xref; an xref inside itself is not drawn. The converter (`convert/read.ts`) is given no xref files, so a missing one is named and left out. Written: none
- [ ] 🟡 **Paper space entities (67 = 1)** — all — Rodeo: reads — skipped and counted as "PAPER SPACE"; the layout's viewports and sheet are not drawn
- [ ] 🟡 **Invisible entities (60 = 1)** — all — Rodeo: reads — not drawn. This is how a dynamic block's other visibility states are left out; the dynamic block's own definition (its parameters and actions, in its extension dictionary) is not read

### ENTITIES section: fields every entity has

Code: `web/src/import/dxf.ts` (`readOne`, `styleOf`, `layerOf`, `ocsOf`, `ocs3Of`, `IN_OCS`), `web/src/export/dxf.ts` (`start`, `emit`)

- [ ] 🟡 **Layer (8)** — all — Rodeo: reads, writes — read: the entity's layer; an entity on layer 0 inside a block takes the insert's layer; the name is the layer's own (a DWG or DXF import makes each layer a class). Written: the Rodeo layer's name, or, for a file that came from CAD, its class name (`layersFrom: classes`), so a round trip keeps the AutoCAD layers
- [ ] 🟡 **Colour (62, 420) and by block (0) and by layer (256 or none)** — all — Rodeo: reads — 62 index colour through `aciColor`, 420 true colour, 0 takes the insert's colour, 256 or none the layer's. Written: nothing; the exporter's header says entity colours are not written in any version, and every layer is written as colour 7
- [ ] 🟡 **Index colour table (ACI 1 to 255)** — all — Rodeo: reads — `aciColors` fills 1 to 9 by hand, 10 to 249 by a formula (24 hues 15 degrees apart, five brightnesses, two saturations), 250 to 255 as greys; index 7 is black on paper; its values are not checked against AutoCAD's table. An index-7 3D surface is filled with ACI 9 (`surfaceFill`, from 39823594)
- [ ] 🟡 **Line type (6) and linetype scale (48)** — all — Rodeo: reads, writes — read: BYLAYER takes the layer's, BYBLOCK the insert's, a named type the table's (by upper-case name); the dashes are scaled by `$LTSCALE` and by 48; a continuous or unknown type is solid. Written: the layer's dash LTYPE on LINE, polyline, ARC, CIRCLE and ELLIPSE only (not POINT or TEXT)
- [ ] 🟡 **Lineweight (370)** — all — Rodeo: reads — hundredths of a millimetre; -1 by layer, -2 by block, -3 the default. Written: none
- [ ] ⬜ **Thickness (39)** — all — Rodeo: — — not read; a planar object draws as its plane only, so a thickened line or circle comes in flat
- [ ] 🟡 **Extrusion (210, 220, 230) and the object coordinate system** — all — Rodeo: reads — `ocsOf` and `ocs3Of` apply AutoCAD's arbitrary axis rule to ARC, CIRCLE, LWPOLYLINE, 2D POLYLINE, TEXT, ATTRIB, INSERT, SOLID, TRACE, the three dimension types, ACAD_TABLE and HATCH. POINT, ELLIPSE, SPLINE and MTEXT are read in world coordinates with their extrusion ignored. Written: world coordinates, z 0
- [ ] ⬜ **Other entity fields** — all — Rodeo: — — not read: extended data (1001 and 1000 to 1071 groups), reactors and owners (102, 330), the subclass markers (100, read only as framing), transparency (440), material (347), plot style (390), shadow (284). Rodeo reads the handle (5) only for ACIS, leader and link lookups

### ENTITIES section: each entity type

Code: `web/src/import/dxf.ts` (`readOne`, the `switch` on the type, `default: skip`), `web/src/export/dxf.ts` (`emit`, `polyline`, `arc`, `text`)

- [ ] 🟡 **POINT** — all — Rodeo: reads, writes — read: x and y (10) as a marker (a locus); z (30), the extrusion and `$PDMODE` (the point's shape) are not read. Written: POINT at its position with z 0
- [ ] 🟡 **LINE** — all — Rodeo: reads, writes — read: the ends (10, 11) in plan; their z (30, 31) is ignored, so a 3D line comes in flat; thickness ignored. Written: LINE with its layer and dash type; z 0
- [ ] 🟡 **LWPOLYLINE** — 2000 on for writing; all for reading — Rodeo: reads, writes — read: vertices (10, 20), bulges (42, the arc between vertices), closed (70 bit 1); the vertex count (90) is not checked; the widths (40, 41, 43) and elevation (38) are ignored, so a wide polyline draws as a line. Written 2000 on; R12 writes POLYLINE instead
- [ ] 🟡 **POLYLINE, 2D (flags with none of 8, 16, 64)** — all — Rodeo: reads, writes — read: vertices from VERTEX records (10, bulge 42), closed (70 bit 1); the widths (40, 41) and the curve-fit (2) and spline-fit (4) flags are ignored, so the vertices are joined by straight segments (and their bulges), not the smoothed curve (not checked). Written: POLYLINE with VERTEX and SEQEND in R12 (66 = 1, closed flag), LWPOLYLINE after 2000
- [ ] 🟡 **POLYLINE, 3D (flag 8)** — all — Rodeo: reads — the vertices' x and y; their z is dropped, so a 3D polyline comes in flat. Written: none
- [ ] 🟡 **VERTEX and SEQEND** — all — Rodeo: reads — the vertices that follow a POLYLINE or INSERT (with ATTRIB) up to its SEQEND, read as the polyline's own. Flags: 16 (spline frame control point) skipped, 64 and 128 are mesh vertices (below). Written: in R12 polylines only
- [ ] 🟡 **POLYFACE mesh (POLYLINE flag 64)** — all — Rodeo: reads — position vertices (flags 192: 128 and 64) numbered from 1, face records (flag 128) whose corners (71 to 74) name them; a negative corner is a hidden edge and is read by its number (the hidden edges are not drawn differently); a face naming a missing position is left out. Written: none. Its faces become meshes in the 3D model
- [ ] 🟡 **POLYGON MESH (POLYLINE flag 16)** — all — Rodeo: reads — an M by N grid of vertices (71 and 72, or the smooth surface's density 73 and 74 when that is the one that fits the vertex count); closed in M (flag 1) and N (flag 32); spline frame points (flag 16) skipped. The smooth surface (75) is not computed: the grid of its vertices is the mesh. Written: none
- [ ] 🟡 **SOLID and TRACE** — all — Rodeo: reads — corners 10, 11, 13, 12 in order round the outline in plan; a repeated corner of a triangle is merged; drawn as a filled shape in the entity's colour; thickness ignored. Written: none
- [ ] 🟡 **3DFACE** — all — Rodeo: reads — corners 10 to 13 in 3D, a triangle's repeated corner dropped; invisible-edge flags (70) are ignored, so every edge is part of the mesh. Consecutive 3DFACEs on one layer in one colour make one mesh (`faceRun`). Written: none
- [ ] 🟡 **MESH (subdivision mesh, newer releases)** — newer releases — Rodeo: reads — the base cage only: vertices (10, 20, 30) and the face list (90 and 93) as corner counts and indexes, faces with a missing or out-of-range corner left out. Subdivision level and creases are not applied (the smoothed surface is not drawn). Written: none
- [ ] 🟡 **3DSOLID, REGION, BODY (ACIS)** — all for SAT text; 2013 on for ACDSDATA — Rodeo: reads — the ACIS data: SAT text in group 1 and 3 lines before 2013 (the 0x9F minus code cipher undone when the first character is not a digit), or from ACDSDATA by handle from 2013 on, as SAB binary or SAT. Meshed by `web/src/import/solids.ts` through occt (not in the walk). An entity with no data is counted as skipped. Written: none
- [ ] 🟡 **SPLINE** — all — Rodeo: reads — control points (10) with weights (41) and knots (40) sampled as a B-spline (degree 71, default 3), or fit points (11) with the start and end tangents (12, 13) through AutoCAD's cubic when the degree is 3 and the spline is open. The closed flag (70 bit 1) is used only for fit points: a closed spline from control points is drawn open. Written: none
- [ ] 🟡 **LEADER** — all — Rodeo: reads — its vertices (10) as a polyline when it has two or more. The arrowhead is not drawn, and the annotation is a separate entity (a dimension's block or text), not linked here. Written: none
- [ ] 🟡 **MULTILEADER (newer releases)** — newer releases — Rodeo: reads — leader lines (nested 300, 302, 304 groups) with their last point, dogleg (291 on, length 40, direction 11), line type (170) and per-line visibility (type 0 is invisible), arrowheads (default filled, `_NONE` for none, a named block placed, the block's handle named through BLOCK_RECORD), content MTEXT (304 with its position 12/13 and height 41, attachment 171) or a block (296 = 1, scale 16, turn 46). Not read: the landing settings and the spline leaders' curve (drawn straight). Written: none
- [ ] 🟡 **DIMENSION (linear, aligned, angular, diameter, radius, ordinate)** — all — Rodeo: reads — the anonymous block named in 2 is drawn at the clone point (12, z from 32) with the entity's extrusion; the definition points (10, 13 to 16), text override (1), style and dimension type (70) are not read. A dimension whose block is missing is counted as skipped. Written: none
- [ ] 🟡 **ARC_DIMENSION and LARGE_RADIAL_DIMENSION (newer releases)** — newer releases — Rodeo: reads — as DIMENSION, through their anonymous block. Written: none
- [ ] 🟡 **CIRCLE** — all — Rodeo: reads, writes — read: centre (10), radius (40) as an arc of a full turn; thickness and extrusion (through the OCS rule) as above. Written: CIRCLE with centre and radius; z 0
- [ ] 🟡 **ARC** — all — Rodeo: reads, writes — read: centre, radius (40), start and end angles (50, 51) counter-clockwise in degrees; an arc whose bulge is under 1/10000 of its chord is read as the chord (`FLAT_BULGE`). Written: ARC with the start and end angles normalised, a reversed sweep written the right way round
- [ ] 🟡 **ELLIPSE (2000 on)** — 2000 on for writing; all for reading — Rodeo: reads, writes — read: centre (10), major axis end (11), ratio (40), start and end parameters (41, 42, in radians); a quarter-turned or circular ellipse becomes an arc shape, any other a sampled polyline. The extrusion (210) is ignored. Written 2000 on as ELLIPSE; R12 writes a 64-segment polyline (`ELLIPSE_SEGMENTS`)
- [ ] 🟡 **TEXT** — all — Rodeo: reads, writes — read: the string (1) with `%%c` (diameter sign), `%%d` (degree), `%%p` (plus or minus), `%%%` (percent); `%%u` and `%%o` (underline and overline switches) dropped. Height (40) is the cap height, scaled to the em by 1 / 0.72. Rotation (50), horizontal (72: 0 to 2 left, centre, right; 3 aligned, 4 middle and 5 fit become left and centre) and vertical (73) justification; the alignment point (11) when justified. Style (7), width factor (41), oblique (51), mirror (71) are not read. Written: one TEXT per line of the text, height 0.72 of the size, rotation (50), justification (72: centre 1, right 2) and the alignment point (11) always from 2000 on; text past 255 characters is cut
- [ ] 🟡 **MTEXT** — all — Rodeo: reads — the text is groups 3 (pieces of up to 250 characters) then 1, joined. `\P` and `\X` start a line, `\~` is a space, `\\`, `\{`, `\}` are literal, `\S` makes a fraction written `a/b` (`^` and `#` become `/`), and the value codes `\f \F \H \C \c \A \T \W \Q \p` are dropped up to their `;`. Underline, overline and strike-through switches are dropped. The anchor (10), direction (11, or 50 in radians), height (40) and attachment (71, 1 to 9) are read; width (41), line spacing and colour are not. Written: none (the writer writes TEXT)
- [ ] 🟡 **ATTRIB** — all — Rodeo: reads — the value (1) as TEXT at its own point with its own justification (74 vertical); invisible (70 bit 1) skipped. Read after an INSERT that has attributes (66 = 1), or on its own. The tag (2), field length (73) and prompt are not read. Written: none
- [ ] 🟠 **ATTDEF** — all — Rodeo: — — skipped by design: it is the template of an attribute, and its default value and prompt are not placed
- [ ] 🟡 **INSERT (and MINSERT arrays)** — all — Rodeo: reads — block name (2), insertion point (10), scales (41, 42, 43), rotation (50), columns and rows (70, 71) with spacing (44, 45) for an array; the attributes that follow (66 = 1); the extrusion (through `ocs3Of`); a clipped insert (XCLIP) cut to its boundary (see OBJECTS). Written: none (the walk is flattened)
- [ ] 🟡 **ACAD_TABLE (newer releases)** — newer releases — Rodeo: reads — drawn as an insert of its anonymous block (2), turned by its horizontal direction (11; it has no rotation 50); cell lines and text are whatever that block holds. Written: none
- [ ] 🟡 **HATCH: polyline boundary loops** — all — Rodeo: reads — loops with the polyline flag (92 bit 2): vertices (10, 20) with bulges (42 when 72 is set), closed. Loops are counted by 91 and each by 92 and 93. Written: none
- [ ] 🟡 **HATCH: edge boundary loops** — all — Rodeo: reads — edges by type (72): 1 line, 2 circular arc, 3 elliptical arc (with 11 and the ratio 40), 4 spline (control points with knots, or fit points with tangents). Arc direction (73) and the clockwise mirroring of angles are handled; the edges are joined end to end. An edge type not in this list (or a loop the groups do not fit) fails the whole hatch, which is counted as skipped. Written: none
- [ ] 🟡 **HATCH: solid fill (70 = 1)** — all — Rodeo: reads — a filled area in the entity's colour, its loops even-odd (a hole is a loop inside another). Written: none
- [ ] 🟡 **HATCH: gradient (450 = 1)** — all — Rodeo: reads — the first colour only (421 true colour or 63 index colour, from the first 463 group), drawn as a solid fill. The second colour, the gradient type (452), rotation (460), tint (462) and name (470) are not read. Written: none
- [ ] 🟡 **HATCH: pattern lines (78 families)** — all — Rodeo: reads — per family: angle (53), base point (43, 44), offset (45, 46), dashes (79 count, 49 lengths; a 0 dash is a short dash). Each family's lines are cut to the loops (even-odd) and to their dashes, drawn as one polyline with the gaps hidden. Not read: the pattern scale (41), read and not applied (`opt(41, 1)`); the double flag (52), read and ignored, so a double pattern draws once; the style (75) and pattern type (76); the predefined name (2). Written: none
- [ ] ⬜ **HATCH seed points (98) and source objects (330 in loops)** — all — Rodeo: — — not read
- [ ] ⬜ **IMAGE (raster)** — all — Rodeo: — — skipped and counted as IMAGE. Its picture file, insertion, size and clip boundary, and the IMAGEDEF object in OBJECTS, are not read
- [ ] ⬜ **WIPEOUT** — all — Rodeo: — — skipped and counted
- [ ] ⬜ **VIEWPORT** — all — Rodeo: — — skipped and counted (paper space viewports are skipped by 67 before that)
- [ ] ⬜ **RAY and XLINE (infinite lines)** — all — Rodeo: — — skipped and counted; a drawing has no finite extent for them
- [ ] ⬜ **MLINE (multiline)** — all — Rodeo: — — skipped and counted; its MLINESTYLE in OBJECTS is not read
- [ ] ⬜ **SHAPE** — all — Rodeo: — — skipped and counted; it draws a shape from a shape (SHX) file, which is not read
- [ ] ⬜ **3DLINE** — 2.6 to R10 — Rodeo: — — skipped and counted; a line with z from before LINE carried one (LibreDWG's 2.6, 9 and 10 files have one each)
- [ ] ⬜ **REPEAT and ENDREP** — 2.10 — Rodeo: — — the entities between them are read once, as the array's first item; ENDREP's 70 (columns), 71 (rows), 40 and 41 (spacing) are not read, and both records are counted as skipped (LibreDWG's 2.10 file)
- [ ] ⬜ **OLE2FRAME** — all — Rodeo: — — skipped and counted; its embedded object and picture are not read
- [ ] ⬜ **PDFUNDERLAY, DWFUNDERLAY, DGNUNDERLAY** — newer releases — Rodeo: — — skipped and counted; an underlay refers to a file outside the drawing
- [ ] ⬜ **TOLERANCE (feature control frame)** — all — Rodeo: — — skipped and counted
- [ ] ⬜ **ACAD_PROXY_ENTITY (proxy graphics)** — newer releases — Rodeo: — — skipped and counted by its name; the proxy's drawing (the 310 groups) is not read
- [ ] ⬜ **LIGHT, SUN, CAMERA, SECTION, GEOPOSITIONMARKER, HELIX** — newer releases — Rodeo: — — skipped and counted
- [ ] ⬜ **Surfaces (PLANESURFACE, EXTRUDEDSURFACE, LOFTEDSURFACE, REVOLVEDSURFACE, SWEPTSURFACE, NURBSURFACE)** — 2013 on (ACIS data) — Rodeo: — — skipped and counted. They carry ACIS data as solids do, but `ACIS_TYPES` lists only 3DSOLID, REGION and BODY, so their data is not meshed
- [ ] ⬜ **Any other or custom entity type** — all — Rodeo: — — the `default` branch: counted in `skipped` by its type name, and drawn as nothing
- [x] ✅ **VERTEX, SEQEND, BLOCK and ENDBLK markers** — all — Rodeo: reads — consumed by their owner (a POLYLINE, an INSERT, a block), never drawn as objects of their own

### Writer: what Rodeo never puts in a DXF

Code: `web/src/export/dxf.ts` (`emit`: only `locus`, `line`, `rect`, `polygon`, `polyline`, `arc` and `text` shapes; any other kind is not written)

- [ ] ⬜ **Entities not written in any version** — all — Rodeo: — — HATCH, SOLID, TRACE, 3DFACE, MESH, 3DSOLID, REGION, BODY, SPLINE, MTEXT, DIMENSION, LEADER, MULTILEADER, INSERT and block contents, IMAGE, and fills (no shape kind for them); meshes and solids come out as nothing
- [ ] ⬜ **Colours and weights written** — all — Rodeo: writes nothing — entity colours (62, 420) and lineweights (370) are never written; every layer is colour 7

### OBJECTS section

Code: `web/src/import/dxf.ts` (`objectsByHandle`, `withClips`, `entryHandle`, `xdicOf`), `web/src/import/xclip.ts` (`clipOf`), `web/src/export/dxfModern.ts` and `web/src/export/dxf.ts` (the root and group dictionaries written)

- [ ] 🟡 **DICTIONARY (root, ACAD_GROUP and the extension dictionaries)** — 2000 on — Rodeo: reads, writes — read: entry names (3) to their handles (350, 360), used only to reach the clip chain (`ACAD_FILTER`, then `SPATIAL`); other dictionaries not read. Written: the root dictionary with `ACAD_GROUP`, and the empty group dictionary
- [ ] 🟡 **SPATIAL_FILTER (XCLIP boundary)** — 2000 on — Rodeo: reads — the boundary points (10, 20: two corners make a rectangle), the clip on or off (71; off is left unclipped), the last 24 of the 40 groups as two 3 by 4 transforms (block and frame; the frame's inverse is taken). An inverted clip (its ACAD_XREC_ROUNDTRIP tag names ACAD_INVERTEDCLIP_ROUNDTRIP) is drawn unclipped. The front and back clip distances (the 40 groups before the last 24) are not read. Written: none
- [ ] 🟡 **XRECORD** — 2000 on — Rodeo: reads — only ACAD_XREC_ROUNDTRIP, for the inverted-clip tag; every other XRECORD is not read
- [ ] ⬜ **LAYOUT and PLOTSETTINGS (page setup)** — 2000 on — Rodeo: — — not read; layouts are not drawn, so a sheet's frame and viewports are left out
- [ ] ⬜ **GROUP** — 2000 on — Rodeo: — — not read; members are drawn as they are, the group is ignored
- [ ] ⬜ **IMAGEDEF and IMAGEDEF_REACTOR** — 2000 on — Rodeo: — — not read; see IMAGE above
- [ ] ⬜ **MLINESTYLE and MLEADERSTYLE** — 2000 on — Rodeo: — — not read; MULTILEADER reads its own groups, not its style
- [ ] ⬜ **MATERIAL and VISUALSTYLE** — 2000 on — Rodeo: — — not read; entities draw in their colour
- [ ] ⬜ **SORTENTSTABLE (draw order)** — 2000 on — Rodeo: — — not read; the file's order is the draw order
- [ ] ⬜ **DIMASSOC, FIELD, SCALE, ACAD_TABLESTYLE, DICTIONARYVAR, ACAD_PROXY_OBJECT and other objects** — 2000 on — Rodeo: — — not read

### THUMBNAILIMAGE and ACDSDATA sections

Code: `web/src/import/dxf.ts` (`acdsOf`, `acisOf`, `fromHex`)

- [ ] ⬜ **THUMBNAILIMAGE (preview picture)** — 2000 on — Rodeo: — — not read and not written
- [ ] 🟡 **ACDSDATA, ACDSRECORD ASM_Data (ACIS data of solids)** — 2013 on — Rodeo: reads — each record's handle (320) and its ASM_Data column (2), the hex lines (310) joined into bytes and keyed by that handle, which the solid entity's own handle (5) then finds; the other columns are not read. Written: none

### Extended data and extension dictionaries

Code: `web/src/import/dxf.ts` (`xdicOf`)

- [ ] ⬜ **XDATA (1001 and the groups 1000 to 1071 after it)** — all — Rodeo: — — not read anywhere
- [ ] 🟡 **Extension dictionary (102 `{ACAD_XDICTIONARY`, its 360)** — 2000 on — Rodeo: reads — followed only to ACAD_FILTER for a clipped INSERT; the rest of the dictionary is not read

## Open questions

- **Code pages.** The file is UTF-8 or windows-1252; `$DWGCODEPAGE` is never read. What a Shift-JIS, GBK or Big5 DXF of R12 or 2000 reads as has not been seen. The code gives no way to tell a windows-1252 file from a code page file that happens to be valid UTF-8.
- **`\U+` escapes inside MTEXT.** `addText` decodes `\U+XXXX` before `mtextPlain` reads the MTEXT codes, so an escaped backslash (`\U+005C`) becomes `\` and starts a code: `a\U+005Cb` reads as `a` with the `b` lost. A TEXT is not affected (its codes are only `%%`). Not checked on a file; whether other programs write `\U+005C` in MTEXT is unknown.
- **Hatch pattern scale (41) and double (52).** `hatchOf` reads the scale and drops it (`opt(41, 1)`), and the double flag too. The offsets of the pattern lines (45, 46) are used as they are. Whether AutoCAD's stored offsets already carry the scale is not checked on a file, so a patterned hatch may come in at the wrong spacing.
- **Stale comments in `dxf.ts`.** The comment above `MAX_COPIES` describes 300,000 places and a memory figure that belong to another constant; a comment about "the most dashes one hatch's pattern may be cut into" has no constant after it; and `patternStrokes` says it returns null "when there would be more than `max`", but takes no max. No cap on hatch dashes exists in the code.
- **Extrusion ignored for ELLIPSE, POINT, SPLINE and MTEXT.** `IN_OCS` leaves them out, so a point, spline or text in a plane other than the world's comes in unturned. Whether any DXF in the wild has one that matters is not checked.
- **Closed splines drawn open.** `splineShape` takes the closed flag only for fit points; a control-point spline with the closed bit set is drawn as an open curve. Not checked against a file.
- **3D wireframe comes in flat.** LINE, POINT, 3D POLYLINE and the vertices of other 3D polylines drop their z; only meshes, faces and solids keep it. A DXF made as a 3D wire model therefore arrives as its plan. Not checked on a file, but it follows from the code.
- **Writer and AutoCAD.** The modern writer's OBJECTS section has two dictionaries and no LAYOUT objects, its VPORT, STYLE, APPID and DIMSTYLE records are fixed stubs, and the CLASSES section is empty. The check is ezdxf's audit by hand; whether AutoCAD opens every written file without a repair prompt has not been tested. The R12 writer writes UTF-8 with no code page.
- **Colours on export.** The exporter's header says entity colours are not written in any version. Whether that is a decision (it was never made) or a gap is not recorded in the commit history; the layer colour is 7 for every layer.
- **Text height.** The reader treats a DXF text height as the cap height (divided by 0.72 to the em) and the writer multiplies by 0.72. The 0.72 is from a code comment and a Rodeo convention; it is not checked against AutoCAD's own text height rule.
- **Binary DXF.** Refused as not ASCII. The reference's binary layout is not in the code, and no binary sample was seen; PRONOM and ezdxf confirm it exists in six releases.
- **Shape kinds with no DXF form.** `light` and fills have no `emit` case, so such an object is dropped on export without a message. The exporter returns false for them; the caller does not report the count.

## Next

1. Write entity colours and lineweights, and the layers' colour and weight (ENTITIES colour, lineweight and LAYER lines; "Colours and weights written"). Most visible loss on export to AutoCAD.
2. Read z for LINE, POINT and 3D POLYLINE vertices, and the extrusion of ELLIPSE, POINT, SPLINE and MTEXT (LINE, POINT, POLYLINE 3D, ELLIPSE, SPLINE, MTEXT lines). Makes 3D wire models come in as 3D.
3. Read `$DWGCODEPAGE` and decode ANSI code pages for files that are not UTF-8 (the code page line and the TEXT, MTEXT and LAYER text lines). Unlocks Japanese, Chinese and Cyrillic pre-2007 drawings.
4. Apply the hatch pattern scale (41) and read the double flag (52); check one hatch against AutoCAD's stored offsets (HATCH pattern lines; Open questions).
5. Fix the MTEXT escape order (`addText`: decode `\U+` after the MTEXT codes, or keep `\U+005C`) and read the MTEXT colour and height changes (MTEXT line).
6. Draw closed control-point splines closed and the curve-fit and spline-fit polylines as their curves (SPLINE and POLYLINE 2D lines).
7. Mesh surfaces (PLANESURFACE, EXTRUDEDSURFACE and the rest) with the solids path, since their ACIS data is already read (Surfaces line; add them to `ACIS_TYPES`).
8. Import IMAGE with its IMAGEDEF path and clip boundary, and WIPEOUT as a filled shape (IMAGE, WIPEOUT, IMAGEDEF lines).
9. Read the binary DXF form (its sentinel, then binary group codes and values), from the reference's binary section (the Binary DXF row in Versions and the binary line under file form).
10. Read 2.10's REPEAT arrays (ENDREP's columns, rows and spacing) and draw 3DLINE as a line; moves the REPEAT and 3DLINE lines and the 2.10 row.
