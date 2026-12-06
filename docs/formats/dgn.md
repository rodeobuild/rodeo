# MicroStation (.dgn)

MicroStation's design file, from Bentley Systems. A `.dgn` holds the drawing as a stream of elements: lines, shapes, text, cells, and so on, each with a level and a symbology. V7 (from 1987, Intergraph's ISFF) is a flat stream of 16-bit words with no container. V8 (from 2001) is an OLE/CFB compound file with zlib-compressed streams. The format is closed; the V7 layout is public in old Intergraph material and in open readers. Rodeo reads V7 (`web/src/import/dgn.ts`, `parseDgn`) and refuses V8 with a message.

| | |
|---|---|
| Kind | program |
| Extensions | `.dgn`, `.cel`, `.dgnlib`, `.i.dgn` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#microstation-dgn) has the import/export tick for every version |
| Byte notes | the V7 element header and layouts are in the "V7 container and element stream" part below (from GDAL's DGN driver, MIT/X) |
| Rodeo code | `web/src/import/dgn.ts` (`parseDgn`, `inspectDgn`), a reader returning a `DxfDrawing` so the DXF import path draws it. Not yet routed: `.dgn` is still refused by name in `web/src/convert/read.ts` `refuse` until the planner adds it to the DXF path |
| Checks | `web/src/import/dgn.check.ts` (built V7 files: TCB units, colour table, line, shape, arc, ellipse, text, complex chain, cell, deleted, point string, 3D, attribute delta, units, truncation, V8 and no-TCB refusals). Walks real files with `DGN_SAMPLES=<folder>`, and compares with GDAL's counts when `DGN_GDAL_COUNTS=<json>` is set |
| References | [OSGeo/gdal](https://github.com/OSGeo/gdal), `ogr/ogrsf_frmts/dgn` (MIT/X): `dgnread.cpp`, `dgnhelp.cpp` (V7 element layouts, VAX integers and doubles, default colour table, cell transform), `ogrdgnlayer.cpp`. [omni360/dgnlib-1.1](https://github.com/omni360/dgnlib-1.1) (MIT; the same V7 library, stale 2014; not re-read this session). [OpenAEC-Foundation/microstation-dll](https://github.com/OpenAEC-Foundation/microstation-dll): licence reported as NOASSERTION (no clear licence), so its code was not used; its V8 notes are the only other lead. [dgreen52/dgn-v7-toolchain](https://github.com/dgreen52/dgn-v7-toolchain) has no DGN files. Bentley's own MDL and .NET API need MicroStation installed |
| Test files | GDAL's `seed_2d.dgn`, `seed_3d.dgn`, `smalltest.dgn`, `knot_oob.dgn` (V7) and `test_dgnv8.dgn` (V8, Teigha), in `version-samples/dgn/`; see SOURCES.tsv. No public V7 file with cells, arcs of 3D, or a colour table of its own has been found yet |
| Last swept | 2026-12-06 against `e308d46c` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| MicroStation V7 (1987) | No file header: the first element is the TCB (type 9). Each element header is four bytes (level, type, deleted and complex bits, words to follow). The seeds start with a TCB of 1536 bytes | First version: a flat stream of 16-bit words; 3D files set a bit in the TCB (byte 1214, bit 0x40) | 🟡 read (2D and 3D, GDAL seed and smalltest files) |
| MicroStation V8, 2004 Edition (revision 5) | OLE/CFB container; format revision 5 (microstation-dll's table, not verified) | Container becomes OLE/CFB with zlib-compressed streams; models and a richer element set | 🟠 refused with a message; streams listed |
| MicroStation V8i (revision 103 or 104) | Format revision 103 or 104, written in the file. The release year is not in the file | Same container; the revision number, not the year, is what tells V8i files apart | ⬜ nothing read |
| MicroStation CONNECT and 2023+ (revision 202) | Format revision 202 (microstation-dll). Higher revisions are read the same way and reported | Same container | ⬜ nothing read |
| `.cel` cell library | V7: the `.cel` extension is kept and cells convert on attach. V8: a DGN file with one model per cell | Same as the DGN revision of the file | 🟡 the V7 reader takes a `.cel` as a V7 stream (not tested on a real `.cel`) |
| `.dgnlib` design library | OLE/CFB (V8 family) per the survey; not verified | Named library of levels, text styles and line styles | ⬜ nothing read |
| `.i.dgn` iModel | OLE/CFB DGN, always read-only. Not verified | A read-only DGN form of the iModel | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in.

### V7 container and element stream

Code: `web/src/import/dgn.ts`.

- [ ] 🟡 **ISFF element stream** — V7 — Rodeo: reads — a flat stream of elements, each the header then 16-bit little-endian words; the stream ends at a `FFFF` word or the end of the file, and a last element cut short is dropped. GDAL (`DGNLoadRawElement`). Checked on seed_2d, seed_3d, smalltest
- [ ] 🟡 **Element header** — V7 — Rodeo: reads — byte 0: level (low 6 bits), complex flag (0x80); byte 1: type (low 7 bits), deleted flag (0x80); bytes 2–3: words after the four header bytes. Symbology: bytes 28–35 (graphic group, attribute index at 30, properties at 32, style and weight at 34, colour at 35). Unknown: the complex flag's exact meaning is taken from GDAL, not checked on a complex file
- [ ] 🟡 **Line** — V7 — Rodeo: reads — type 3, two points from byte 36 (2D 8 bytes each, 3D 12). Checked on smalltest (matches GDAL's coordinates) and a built file
- [ ] 🟡 **Line string, shape and curve** — V7 — Rodeo: reads — type 4 line string, 6 shape (closed), 11 curve drawn as a polyline through its points (not a spline). Count at byte 36, points from 38. A closed 3D shape whose corners differ in height goes to meshes. Checked on smalltest (the shape) and built files
- [ ] 🟡 **Curve and B-spline pole** — V7 — Rodeo: reads (as polyline) — type 21 poles drawn as an open polyline; knots and weights (types 26, 28) and the B-spline curve header (27) are counted as skipped. The pole count's layout is the same as a line string's
- [ ] 🟡 **Ellipse and arc** — V7 — Rodeo: reads — type 15 ellipse (primary and secondary radii as VAX doubles at 36 and 44, rotation at 52 in 1/360000 degree, centre at 56). Type 16 arc (start at 36, sweep at 40 with the sign in byte 41's top bit, radii at 44 and 52, rotation at 60, centre at 64). Plain arcs become arc entities with radiusY when elliptical; rotated or cell-placed ones are stroked. 3D ones are counted as skipped: the 3D orientation (a quaternion) is not read
- [ ] 🟡 **Text node and text** — V7 — Rodeo: reads (text) — type 17 text: font at 36, justification at 37, height at 42, rotation at 46, origin at 50, string count at 58 and string at 60 (3D: origin 62, count 74, string 76). Type 7 text node draws nothing itself; its texts are type 17 elements. Justification is mapped by assumption (see Open questions). Double-byte strings (FF FD) are skipped and counted. Height uses GDAL's conversion (raw × scale × 6 / 1000), not checked against MicroStation
- [ ] 🟡 **Point string** — V7 — Rodeo: reads (as points) — type 22, assumed to share the line string's layout (count at 36, points at 38); no public file has one, GDAL does not read it
- [ ] 🟡 **Cell header and cell use** — V7 — Rodeo: reads (components placed) — type 2: total words at 36 (the cell runs from its header for that many words), 2D matrix at 68 to 80 and origin at 84 and 88 (3D: matrix at 76 to 108, origin 112 to 120). Matrix entries are taken as value ÷ 214748.3648 (GDAL's xscale uses the same divisor; its trans array divides by 2^31, which GDAL does not use for scale). Components are drawn through the frame, nested cells stack. Name (Radix-50 at 38 and 40) is not kept. Unverified: the cell extent rule (totlength counts from the header) and the matrix divisor; no public V7 file with a cell has been found
- [ ] 🟡 **Complex chain and complex shape headers** — V7 — Rodeo: reads — types 12 and 14 draw nothing; their parts follow (numelems at 38) and are drawn one by one, not joined as one feature as GDAL does
- [ ] ⬜ **Group data and linkages** — V7 — Rodeo: — — type 5 at levels other than 1 (GDAL's named view, reference file levels) and linkages inside element attributes are not read
- [ ] 🟡 **Attribute delta (A9 51)** — V7 — Rodeo: reads — a line or polyline with attribute A9 51 carries int16 offsets, in 1/32767 UOR, per point (GDAL's delta compression); applied. Checked with a built line
- [ ] 🟡 **Colour table** — V7 — Rodeo: reads — type 5 at level 1: entries 0 to 254 at byte 41 (3 bytes each), entry 255 at byte 38; the last one in the file wins. Without one the default table is used (GDAL's abyDefaultPCT, MIT/X). Checked on a built table; no public V7 file with its own table found yet (smalltest's type 5 is at level 2, not level 1)
- [ ] 🟡 **Master units and global origin (TCB)** — V7 — Rodeo: reads — type 9: dimension (byte 1214, 0x40 = 3D), subunits per master (VAX at 1112), UORs per subunit (VAX at 1116), master and sub unit names (bytes 1120 and 1122, NUL-padded), global origin as VAX doubles at 1240, 1248, 1256 in UORs. Points are UOR × (1 ÷ UORs per master) − origin. mm per master from the name: km, m, cm, mm, yd, ft, in, mi; any other name (smalltest's "mu") counts as 1 mm and is reported as unknown
- [ ] ⬜ **Level table and level names** — V7 — Rodeo: — — layers are "Level N". Seeds carry type 66 application elements at level 25 with binary bytes and no names; smalltest has a type 66 at level 23 with "Cable / Tele" text (not clearly a level name). Not decoded
- [ ] 🟡 **Level symbology and view level masks** — V7 — Rodeo: — — type 10 (level symbology) and the eight TCB views' level masks (bytes 46 to 45+8×118) are not read, so hidden levels are not applied (`hiddenLayers` is empty)
- [ ] 🟠 **Dimension, shared cell, tag and other types** — V7 — Rodeo: — — types 33 (dimension), 34 and 35 (shared cell definition and instance), 18 and 19 (3D surface and solid headers), 23 (cone), 24 to 28 (B-spline surface, boundary, knots, curve header, weights) are counted by name in `skipped`. Tags (37) and application elements (66) are ignored. smalltest has none of 33 to 35
- [ ] 🟠 **Deleted elements** — V7 — Rodeo: skips — elements with the deleted bit are not drawn and not counted (GDAL does the same)

### V8 container and streams

Code: none for the element data; `web/src/import/cfb.ts` lists the streams.

- [ ] 🟠 **OLE/CFB container** — V8 2004 onward — Rodeo: refuses — MS-CFB container; `parseDgn` lists the stream names through `cfb.ts` and refuses with a message that says the file is V8, that Rodeo can't read it yet, and to save it as DWG or V7 DGN. Streams seen in GDAL's test_dgnv8.dgn (Teigha DGN): `Dgn~H`, `Dgn~S`, `Dgn~Mf`, `Dgn-Md/#000000/Dgn~Mh`, `Dgn-Md/#000000/Dgn^CA/^AH`, `Dgn-Md/#000000/Dgn^GA/^AH`, `Dgn-Md/#000000/Dgn^GA/$1`, `Dgn-Md/#000000/Dgn^G/$1`. Their contents are not read
- [ ] ⬜ **File header and format revision** — V8 2004 (rev 5), V8i (rev 103, 104), CONNECT (rev 202) — Rodeo: — — revision number in the header is the version key; not read
- [ ] ⬜ **Model table** — V8 — Rodeo: — — models (sheet, 2D, 3D) and their settings; layout not read
- [ ] ⬜ **V8 element header and typed bodies** — V8 — Rodeo: — — not read
- [ ] ⬜ **Levels, level symbology and filters** — V8 — Rodeo: — — not read
- [ ] ⬜ **Colour table and named line styles** — V8 — Rodeo: — — not read
- [ ] ⬜ **Text styles, text nodes and fonts** — V8 — Rodeo: — — not read
- [ ] ⬜ **Cells and shared cells** — V8 — Rodeo: — — not read
- [ ] ⬜ **Parasolid solids (smart solids)** — V8 2004 onward — Rodeo: — — counted by microstation-dll but not read; `web/src/core/parasolid.ts` is Rodeo's Parasolid code
- [ ] ⬜ **XAttributes and user data** — V8 — Rodeo: — — not read
- [ ] ⬜ **Reference attachments (xrefs)** — V8 — Rodeo: — — not read
- [ ] ⬜ **Cell libraries (.cel), design libraries (.dgnlib), iModel (.i.dgn)** — V8 family — Rodeo: — — not read

## Open questions

- Justification codes (text, byte 37): the reader maps 0 to 8 as columns left, centre, right and rows bottom, middle, top, which is an assumption. Needs a text sample with each justification.
- Text height: GDAL's raw × scale × 6 / 1000 is used. Whether that is MicroStation's character height needs a file with known text sizes.
- Line weights: weight w gives (w + 1) × 0.15 mm. This is the planner's rule; MicroStation's print widths are not read.
- Line style patterns: dash lengths in master units are approximate, not MicroStation's.
- The "mu" master name in smalltest: whether it is micrometre (µ, the ASCII form) is not confirmed, so it counts as 1 mm for now.
- Cell extent: whether the cell header's totlength counts from the header start (as the reader assumes) or from the first component. No V7 file with a cell is public yet.
- Cell matrix divisor (214748.3648 = 2^31 ÷ 10000) is taken from GDAL's xscale formula; GDAL's trans array divides by 2^31 instead. Needs a rotated or scaled cell to settle.
- 3D ellipse and arc orientation (the quaternion at 52 to 72 or 60 to 72): not read.
- The 3D cell matrix (bytes 76 to 108) and origin (112 to 120): read like the 2D one, unverified.
- Level names: none found in the seeds or smalltest.
- Whether V7 and V8 are told apart by signature alone: the compound-file signature is used.
- Revisions 103 and 104 both read as "V8i"; what differs is not stated.
- Revision numbers above 202 are unknown.

## Next

1. Find a public V7 DGN with cells, text with each justification, and a 3D file with arcs (the seeds do not have them). Settle the cell extent rule, the justification codes and the 3D arc orientation.
2. Route `.dgn` through the DXF import path (planner: add a `.dgn` case in the import dispatch that calls `parseDgn`, and remove the refusal in `web/src/convert/read.ts`).
3. Read the TCB view level masks and type 10 level symbology, so hidden levels are honoured (`hiddenLayers`).
4. Read the type 5 group data at other levels and the named level records, to get level names if a file carries them.
5. Map the V8 `Dgn~` streams through `web/src/import/cfb.ts` (read `Dgn~H` for the revision) once a V8 file with a revision number is in hand; the licence of microstation-dll must be cleared before its V8 notes are used.
6. Dimension (33), shared cell (34, 35), 3D surface and solid headers (18, 19) for V7: no open reader found yet; start from a sample with each.
