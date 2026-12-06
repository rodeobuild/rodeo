# MicroStation (.dgn)

MicroStation's design file, from Bentley Systems. A `.dgn` holds the drawing as a stream of elements: lines, shapes, text, cells, and so on, each with a level and a symbology. V7 (from 1987, Intergraph's ISFF) is a flat stream of 16-bit words with no container. V8 (from 2001) is an OLE/CFB compound file with zlib-compressed streams. V7 is public: Intergraph released the ISFF element layouts for third-party use. Rodeo reads V7 (`web/src/import/dgn.ts`, `parseDgn`) and refuses V8 with a message.

| | |
|---|---|
| Kind | program |
| Extensions | `.dgn`, `.cel`, `.dgnlib`, `.i.dgn` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#microstation-dgn) has the import/export tick for every version |
| Byte notes | the V7 element header and layouts are in the "V7 container and element stream" part below, from the ISFF spec (public, Intergraph) and checked against GDAL's DGN driver (MIT/X) and DGNLib (MIT/X) |
| Rodeo code | `web/src/import/dgn.ts` (`parseDgn`, `inspectDgn`), a reader returning a `DxfDrawing` so the DXF import path draws it: File › Open, a drop and File › Import › Import DGN… go through `web/src/app/dxfImport.ts`, and the converter through `web/src/convert/read.ts` (`cad`) |
| Checks | `web/src/import/dgn.check.ts`: built V7 files (no files needed) for TCB units, colour table (default and own), line, shape, arc (2D and 3D, plan and tilted), ellipse (2D and 3D), text (2D and 3D, turned, lower-left anchor), complex chain, cell (2D, and 3D with a zero matrix), extent after a cell, deleted, point string, attribute delta, units, truncation, V8 and no-TCB refusals. Walks real files with `DGN_SAMPLES=<folder>` (recursive; `version-samples/dgn/V7` holds the DGNLib samples), and compares with GDAL's counts when `DGN_GDAL_COUNTS=<json>` is set. GDAL's `ogrinfo` is not usable on the check Mac (a missing libx265), so no GDAL counts were compared this round |
| References | [ISFF, Intergraph Standard File Formats](https://raw.githubusercontent.com/omni360/dgnlib/master/doc/isff.txt) (the public element spec, as shipped in omni360/dgnlib `doc/isff.txt`; facts only, no text copied). [OSGeo/gdal](https://github.com/OSGeo/gdal), `ogr/ogrsf_frmts/dgn` (MIT/X): `dgnread.cpp`, `dgnhelp.cpp` (V7 element layouts, VAX integers and doubles, default colour table, cell transform). [omni360/dgnlib](https://github.com/omni360/dgnlib) (MIT/X, Frank Warmerdam's DGNLib): `dgnlib.h` (the `DGNJ_*` justification codes), `dgnwrite.cpp` and `dgnwritetest.c` (the writer's quaternion and text conventions, used to read the samples). [OpenAEC-Foundation/microstation-dll](https://github.com/OpenAEC-Foundation/microstation-dll): licence reported as NOASSERTION (no clear licence), so its code and notes were not used. [cadkit-dgn](https://crates.io/crates/cadkit-dgn) (MIT OR Apache-2.0, clean-room): its `native/v7.rs` agrees on the cell matrix scale and the text and arc fields; not yet used as a reader. Bentley's own MDL and .NET API need MicroStation installed |
| Test files | V7: GDAL's `seed_2d.dgn`, `seed_3d.dgn`, `smalltest.dgn`, `knot_oob.dgn`; DGNLib's `dgnlib/tag.dgn` (1097 elements), `dgnlib/out.dgn` (3D, cell, arcs, texts at 30 and 90 degrees), `dgnlib/e4.dgn` (= `seed.dgn`), `dgnlib/x.dgn`, all in `version-samples/dgn/V7/`. V8: GDAL's `test_dgnv8.dgn` in `version-samples/dgn/V8/`. The ISFF text is `version-samples/dgn/spec/isff.txt`. See SOURCES.tsv. No MicroStation-written V7 file is here: the DGNLib samples come from DGNLib's own writer |
| Last swept | 2026-12-06 against `9fe9844c` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| MicroStation V7 (1987) | No file header: the first element is the TCB (type 9). Each element header is four bytes (level, type, deleted and complex bits, words to follow). The seeds start with a TCB of 1536 bytes | First version: a flat stream of 16-bit words; 3D files set a bit in the TCB (byte 1214, bit 0x40) | 🟡 read (2D and 3D: GDAL seeds and smalltest, DGNLib tag, out, e4, x) |
| MicroStation V8, 2004 Edition (revision 5) | OLE/CFB container; format revision 5 (microstation-dll's table, not verified) | Container becomes OLE/CFB with zlib-compressed streams; models and a richer element set | 🟠 refused with a message; streams listed |
| MicroStation V8i (revision 103 or 104) | Format revision 103 or 104, written in the file. The release year is not in the file | Same container; the revision number, not the year, is what tells V8i files apart | ⬜ nothing read |
| MicroStation CONNECT and 2023+ (revision 202) | Format revision 202 (microstation-dll). Higher revisions are read the same way and reported | Same container | ⬜ nothing read |
| `.cel` cell library | V7: the `.cel` extension is kept and cells convert on attach. V8: a DGN file with one model per cell | Same as the DGN revision of the file | 🟡 the V7 reader takes a `.cel` as a V7 stream (not tested on a real `.cel`) |
| `.dgnlib` design library | OLE/CFB (V8 family) per the survey; not verified | Named library of levels, text styles and line styles | ⬜ nothing read |
| `.i.dgn` iModel | OLE/CFB DGN, always read-only. Not verified | A read-only DGN form of the iModel | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in.

### V7 container and element stream

Code: `web/src/import/dgn.ts`. Layouts: ISFF, with GDAL and DGNLib agreeing.

- [ ] 🟡 **ISFF element stream** — V7 — Rodeo: reads — a flat stream of elements, each the header then 16-bit little-endian words; the stream ends at a `FFFF` word or the end of the file, and a last element cut short is dropped. ISFF "Element header"; GDAL `DGNLoadRawElement`. Checked on seed_2d, seed_3d, smalltest and the DGNLib samples (element counts by type agree with a separate scan)
- [ ] 🟡 **Element header and symbology** — V7 — Rodeo: reads — byte 0: level (low 6 bits), complex flag (0x80); byte 1: type (low 7 bits), deleted flag (0x80); bytes 2–3: words after the four header bytes. Properties at 32 (bit 0x0800 is "attributes present"), symbology word at 34 (style in the low 3 bits of byte 34, weight in its top 5 bits, colour in byte 35): ISFF "Element symbology". Unknown: the weight-to-width rule is the planner's (0.15 mm a step), not ISFF's
- [ ] 🟡 **Line** — V7 — Rodeo: reads — type 3, two points from byte 36 (2D 8 bytes each, 3D 12). Checked on smalltest, DGNLib out and tag, and a built file
- [ ] 🟡 **Line string, shape** — V7 — Rodeo: reads — type 4 line string, 6 shape (closed). Count at byte 36, points from 38. A closed 3D shape whose corners differ in height goes to meshes. Checked on smalltest (the shape), DGNLib out (complex parts) and built files
- [ ] 🟡 **Curve (11) and B-spline pole (21)** — V7 — Rodeo: reads (as polyline) — drawn as open polylines through their points, not as splines. No public sample has type 11, and ISFF says B-spline poles sit in the same layout as a line string
- [ ] ⬜ **B-spline curve, surface and knot records (24–28)** — V7 — Rodeo: — — counted as skipped by name only. ISFF documents them (curve header 27, knot and weight 26 and 28, surface header 24 and boundary 25); no public sample has them, so nothing is read
- [ ] 🟡 **Ellipse and arc, 2D** — V7 — Rodeo: reads — type 15 ellipse (primary and secondary radii as VAX doubles at 36 and 44, rotation at 52 in 1/360000 degree, centre at 56). Type 16 arc (start at 36, sweep at 40 with the sign in byte 41's top bit, radii at 44 and 52, rotation at 60, centre at 64). Plain arcs become arc entities with radiusY when elliptical; rotated or cell-placed ones are stroked. Checked on smalltest, DGNLib out and built files
- [ ] 🟡 **Ellipse and arc, 3D** — V7 — Rodeo: reads — 3D ellipse: radii at 36 and 44, quaternion at 52, centre (three doubles) at 68. 3D arc: start 36, sweep 40, radii 44 and 52, quaternion 60, centre 76. The quaternion's four VAX integers are w, x, y, z over 2^31 (ISFF "Rotation angle (2D) and quaternion (3D)"; DGNLib's `DGNRotationToQuaternion`). An element turned only about z is a plan curve, and any tilt is stroked and carried into plan with z dropped, as lines are. Checked on DGNLib out.dgn (an elliptical 3D arc of 270 degrees and a 3D ellipse, both identity quaternion) and built files (identity, a 30 degree turn, a tilt about x). The tilted case has no public sample
- [ ] 🟡 **Text node header (7)** — V7 — Rodeo: — — draws nothing; its texts are type 17 elements. Node layout (ISFF "Text Node Header"): totwords at 36, strings at 38, justification at 45, length and height multipliers at 50 and 54, origin at 62 (3D: quaternion 58, origin 74). Not decoded further
- [ ] 🟡 **Text (17)** — V7 — Rodeo: reads (text) — font at 36, justification at 37, length multiplier at 38, height at 42, rotation at 46 (2D angle, 3D quaternion at 46 to 61), origin at 50 (2D) or 62 (3D, three int32), string count at 58 (2D) or 74 (3D), string at 60 or 76. Double-byte strings (FF FD) are skipped and counted. The text is drawn from its stored origin, which ISFF says is always the lower-left corner: the justification is not used to move it (see Open questions). A 3D text turned only about z gets that turn; a tilted one is set flat. Height is GDAL's conversion (raw × scale × 6 ÷ 1000); a negative length multiplier is mirrored text, drawn as its absolute size. Checked on DGNLib tag.dgn (410 texts) and out.dgn (3D texts at 0, 30 and 90 degrees)
- [ ] 🟡 **Justification codes** — V7 — Rodeo: — (drawn from the lower-left; the code is not used) — the ISFF list and DGNLib's `DGNJ_*` agree: 0 left-top, 1 left-centre, 2 left-bottom, 3–5 left margin (text nodes only), 6–8 centre, 9–11 right margin (text nodes only), 12–14 right. Code = group × 3 + row, group = left, left margin, centre, right margin, right; row = top, centre, bottom. DGNLib's sample texts use 6 (centre-top) and their stored origins are the user's point, not the lower-left: see Open questions
- [ ] 🟡 **Point string (22)** — V7 — Rodeo: reads (as points) — count at 36 (one or more vertices, ISFF allows from one), integer points from 38 (2D or 3D). Orientations (doubles, after the points) are not read. Checked on e4.dgn (one-point strings) and built files
- [ ] 🟡 **Cell header and cell use** — V7 — Rodeo: reads (components placed) — type 2: totlength at 36, name (Radix 50) at 38 and 40, class 42, levels 44–51 (see Open questions), range low at 52 and high at 60 (2D) or 64 (3D), 2D matrix at 68 to 84 (3D: 76 to 112), origin at 84 (3D: 112). Matrix entries are whole numbers with the lower bit worth 10000 ÷ 2^31 (ISFF), so the reader divides by 214748.3648; GDAL's `xscale` and cadkit use the same scale. Components follow the header and end 38 + 2 × totlength bytes after the header's start (ISFF: the words after word 19 plus the components; out.dgn's last part ends exactly there). A singular matrix (DGNLib's writer leaves a 3D cell's matrix at zero) is taken as the identity. Name is not kept
- [ ] 🟡 **Complex chain and complex shape headers (12, 14)** — V7 — Rodeo: reads — types 12 and 14 draw nothing; their parts follow (numelems at 38) and are drawn one by one, not joined as one feature as GDAL does. Their totlength at 36 counts the parts the same way as a cell's. Checked on DGNLib out.dgn (complex shape with two parts)
- [ ] ⬜ **Shared cell definition and instance (34, 35)** — V7 — Rodeo: counts as skipped — no public V7 sample has them, and ISFF's text here does not give their layout ("accessed with MDL built-in functions")
- [ ] 🟠 **Dimension (33)** — V7 — Rodeo: counts as skipped — DGNLib's tag.dgn has two; ISFF's text here does not list the layout. Not read
- [ ] 🟠 **Cone (23) and 3D surface and solid headers (18, 19)** — V7 — Rodeo: counts as skipped — ISFF documents the cone and the headers (DGNLib's writer puts the cone's quaternion at 38); DGNLib's e4.dgn has two type 19 headers. Nothing read
- [ ] 🟠 **Raster header and data (87, 88)** — V7 — Rodeo: — — in ISFF's list; no sample; not read
- [ ] 🟠 **Intergraph plant application elements (61, 62, 63)** — V7 — Rodeo: counts as skipped — DGNLib's e4.dgn has eight type 63 and two each of 61 and 62, with ASCII names such as `PDEQP:dat/zi_eqpms.lib`, `Cat. 1 Equipment` and `Dumb Category 1`: Intergraph Plant Design data, not in ISFF's list. Not read
- [ ] 🟠 **Tags (37) and application elements (66)** — V7 — Rodeo: ignores — tags and application elements are non-graphic and draw nothing. DGNLib's tag.dgn has 158 tags; 66 is in ISFF's list as application data
- [ ] 🟡 **Attribute delta (A9 51)** — V7 — Rodeo: reads — a line or polyline with attribute A9 51 carries int16 offsets, in 1/32767 UOR, per point (GDAL's delta compression); applied. Checked with a built line
- [ ] 🟡 **Colour table (type 5, level 1)** — V7 — Rodeo: reads — type 5 at level 1: ISFF's `screen_flag` short at 36, then 256 RGB triples from 38: entry 0 is the background, entries 1 to 255 are element colours 0 to 254, and the reader takes element colour 255 from entry 0 (GDAL's order, which DGNLib's e4.dgn bears out: entry 0 black, element colour 0 white). The last one in the file wins. Without one the default table is used (GDAL's abyDefaultPCT, MIT/X). Checked on DGNLib e4.dgn (own table) and built tables
- [ ] 🟡 **Master units and global origin (TCB)** — V7 — Rodeo: reads — type 9: dimension (byte 1214, 0x40 = 3D), subunits per master (VAX at 1112), UORs per subunit (VAX at 1116), master and sub unit names (bytes 1120 and 1122, NUL-padded), global origin as VAX doubles at 1240, 1248, 1256 in UORs. Points are UOR × (1 ÷ UORs per master) − origin. mm per master from the name: km, m, cm, mm, yd, ft, in, mi; any other name (smalltest's "mu") counts as 1 mm and is reported as unknown. Checked on the seeds and DGNLib samples (m/mm, ft/tf, and a file with 80 UOR per sub-unit)
- [ ] ⬜ **Group data: named views (type 5, level 3) and reference attachments (type 5, level 9)** — V7 — Rodeo: — — ISFF documents both (the named view's view definitions, the attachment's level flags and transform); not read. DGNLib's tag.dgn has type 5 at levels 2, 3 and 11 with text such as "HPT_DD_IGDS:FONTLIB." that are not yet decoded
- [ ] ⬜ **Level names** — V7 — Rodeo: — — ISFF's V7 text has no level-name record (the words "level name" do not occur), and none of the samples carries names. Layers stay "Level N". Named levels, if MicroStation writes them in V7, are not in the public spec here
- [ ] 🟠 **TCB view records and level masks** — V7 — Rodeo: — — the TCB's eight views sit at bytes 46 + 118 × view: flags (2 bytes), the 64-bit active-level array (4 shorts, at +2), origin, delta, transform, conversion and active z (ISFF "Viewinfo"). Not applied: the bit order of the level array is not stated in ISFF, and the samples' masks do not settle it (tag.dgn view 0 is `01 00 08 00 e0 01 00 80`, which reads as levels 0, 27, 37, 38, 39, 40, 63 least-significant bit first and as other levels most-significant first). So `hiddenLayers` is empty
- [ ] 🟠 **Level symbology (type 10)** — V7 — Rodeo: — — ISFF: the range is zero, and each level symbology word has the same format as an element's symbology word (colour, weight, style). The index of each level in the element is not stated in the part of the ISFF text read. The seeds carry seven symbology words at the end of the element (seed_2d: colours 3, 6, 2, 7, 10, 10, 10), which may be the levels in use. Not applied
- [ ] 🟠 **Deleted elements** — V7 — Rodeo: skips — elements with the deleted bit are not drawn and not counted (GDAL does the same). Checked on DGNLib tag.dgn (197 deleted elements)

### V8 container and streams

Code: none for the element data; `web/src/import/cfb.ts` lists the streams.

- [ ] 🟠 **OLE/CFB container** — V8 2004 onward — Rodeo: refuses — MS-CFB container; `parseDgn` lists the stream names through `cfb.ts` and refuses with a message that says the file is V8, that Rodeo can't read it yet, and to save it as DWG or V7 DGN. Streams seen in GDAL's test_dgnv8.dgn (Teigha DGN): `Dgn~H`, `Dgn~S`, `Dgn~Mf`, `Dgn-Md/#000000/Dgn~Mh`, `Dgn-Md/#000000/Dgn^CA/^AH`, `Dgn-Md/#000000/Dgn^GA/^AH`, `Dgn-Md/#000000/Dgn^GA/$1`, `Dgn-Md/#000000/Dgn^G/$1`. Their contents are not read
- [ ] ⬜ **File header and format revision** — V8 2004 (rev 5), V8i (rev 103, 104), CONNECT (rev 202) — Rodeo: — — revision number in the header is the version key; not read. The public spec here is V7 only; cadkit-dgn (MIT OR Apache-2.0) is the one clear-licence reader with V8 code, not yet read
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

- Justification and origin: ISFF says a text's stored origin is its lower-left corner, so the reader draws every text from there and ignores the justification. DGNLib's writer does the opposite for its own sample texts: it stores the user's point (2000, 3000 for a centre-top text in `dgnwritetest.c`), so those samples draw from their point, not their centre. Which one MicroStation writes needs a MicroStation-written justified text to settle.
- Text height in DGNLib's sample: the writer stores 200 units as 2666666667 in a long, which wraps to a negative number, so the sample's texts read as 122 m instead of 200 m. A real MicroStation file would not have this; the reader takes the absolute value.
- Cell levels: `out.dgn`'s cell has levels word 768 (bits 8 and 9 least-significant first), but its parts are on levels 9 and 10. Either the bit is level − 1, or DGNLib's writer does not set the field. The reader does not use the field.
- Cell extent and matrix scale are settled (see the cell line). The matrix of a 3D cell in DGNLib's out.dgn is zero; the reader takes it as the identity. Whether MicroStation does the same is not known.
- 3D quaternion sense: DGNLib's writer stores a counter-clockwise turn of θ about z as cos(θ/2) and −sin(θ/2), and the reader applies the stored quaternion's transpose so that a 30 degree text turns 30 degrees counter-clockwise. The ISFF text gives the quaternion's layout but not the turn's sense, and nothing read here is from MicroStation, so it is the writer's convention, not a verified one.
- The primary axis of a 3D ellipse or arc is taken as the element's local x, and the secondary as local y, before the quaternion. ISFF says the quaternion orients the primary axis; no public sample tests the local axes under a tilt.
- The weight-to-width rule (0.15 mm a step) is the planner's, not MicroStation's.
- Line style patterns: dash lengths in master units are approximate, not MicroStation's.
- The "mu" master name in smalltest: whether it is micrometre (µ, the ASCII form) is not confirmed, so it counts as 1 mm for now.
- Revisions 103 and 104 both read as "V8i"; what differs is not stated.
- Revision numbers above 202 are unknown.
- Whether V7 and V8 are told apart by signature alone: the compound-file signature is used.

## Next

1. Find a MicroStation-written V7 file (not DGNLib's) with a justified text, a rotated or scaled cell, a 3D arc or ellipse under a tilt, and a level mask that hides some levels. Settle the justification anchor, the cell level bits, the tilt's local axes and the mask's bit order on it.
2. Decode the level symbology (type 10): the index of each level word, and the seeds' seven words, against the element levels they colour. Then apply the view mask and the symbology to `hiddenLayers` and the colours.
3. Read the named view (type 5, level 3) and the reference attachment (type 5, level 9) from ISFF's layouts, for the view masks and attachment names; keep level names as ⬜ until a file carries them.
4. Dimensions (33): the layout is not in the ISFF text here. Find the full ISFF section or a MicroStation dimension sample; tag.dgn has two to test on.
5. Shared cells (34, 35) and 3D surface and solid headers (18, 19), with cones (23): no public sample has shared cells; find one before reading them.
6. V8 header facts only: the revision and units from `Dgn~H`, read from cadkit-dgn's V8 code (MIT OR Apache-2.0) as the second reader, on test_dgnv8.dgn. The microstation-dll notes stay unused.
