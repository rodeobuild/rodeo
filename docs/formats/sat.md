# ACIS (.sat, .sab)

ACIS is the B-rep solid kernel of Spatial (a Dassault Systèmes company). Its save files come in two forms: SAT, a text form, and SAB, a binary form whose first 15 bytes are `ACIS BinaryFile`. Both hold the same records: a header (the ACIS version, record and entity counts, flags), then one record per entity (body, lump, shell, face, loop, coedge, edge, vertex, point, and the surface and curve kinds), each a name and its values, in which pointers name other records by their index. The version is one number: 400 to 700 for the ACIS 4.0 to 7.0 era, 2000 to 3100 for Spatial's numbered SAT, and 20800 and up for Autodesk's ShapeManager (VERSIONS.md). The Spatial SAT specification for 7.0 is a copy, not an official page; newer SAT is not public. Autodesk's ShapeManager (ASM) uses a variant with `ASM BinaryFile4` and `ASM BinaryFile8` signatures, and it sits inside Inventor, Fusion and AutoCAD solids. Rodeo reads ACIS data where the drawing formats hold it: the 3DSOLID, REGION and BODY entities of DWG and DXF files. A `.sat` or `.sab` file opens on its own (File › Open, File › Import › Import ACIS…, a drop, and the converter) through `web/packages/acis/src/satFile.ts` (`parseSat`: each body a part, grouped by colour, meshed by OpenCascade); faces the reader can't mesh are counted in the import's note by their surface's kind ("4 spline ref faces").

| | |
|---|---|
| Kind | exchange |
| Extensions | `.sat`, `.sab`; the survey also lists `.asat`, `.asab`, `.smb`, `.smbh` (not checked) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#acis-sat-sab) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; the field order is from ezdxf's notes on the Spatial SAT and SAB layouts (cited in `web/packages/acis/src/read.ts`) |
| Rodeo code | the package `@rodeo.build/acis` ([web/packages/acis](../../web/packages/acis)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); read: `web/packages/acis/src/read.ts` (SAT and SAB into the neutral model), `web/packages/brep/src/brep.ts` (the model; `BrepFace.colour` and `BrepBody.colour` are the optional colour fields added for this work), `web/packages/acis/src/solids.ts` (a DWG or DXF's solids meshed once per data, those that several inserts place made symbols), `web/src/import/dxfSolidSymbols.ts` (the symbols placed as instances, in the editor and the converter), `web/packages/brep/src/brepStep.ts` (the model written as STEP for OpenCascade to mesh), `web/packages/acis/src/satFile.ts` (a file on its own: its bodies as a tree of parts, grouped by colour, in the file's units with the header's scale as the frame); write: none (ACIS is not written); Rust (2026-12-09): `web/packages/acis/rust` (crate rodeo-acis) tokenizes SAT and SAB and reads bodies, lumps, shells, faces, loops, coedges, edges, curves and surfaces with their splines step for step as read.ts does, built to `acis.wasm`; `src/route.ts` routes `parseAcisReport` and `parseAcis` through it once a program hands it over (satFile.ts and solids.ts take the routed ones); `tokenizeAcis` stays TypeScript. The editor keeps the TypeScript (the largest public sample in 5.5 ms against 6.7) |
| Checks | `web/src/import/satFile.check.ts`: a box and a bounded spline plate in ACIS 7.0 built in the check (the plate has a header scale of 1000 and an rgb colour; the frame, the colour and the file's units are checked), bytes that aren't ACIS refused; `SAT_SAMPLES` gives one row per public file (bodies, parts, triangles, skipped), and each must give triangles. `web/packages/acis/src/acis.check.ts`: hand-written boxes, cylinders and a numbered spline plate with an rgb colour and a lock line, built in the check (no variables needed); the scale tests; `SAT_SAMPLES` walks the 14 public SAT files in `version-samples/sat/` (each body's topology and geometry, unread bodies listed not failed); `DWG_SAMPLES` walks the DWG and DXF samples. Also `web/packages/acis/src/solids.check.ts`, `web/packages/brep/src/brepStep.check.ts`. 2026-12-09 Rust: `web/packages/acis/src/acisWasm.check.ts` compares the module with read.ts to the bit on the public SAT samples and made-up SAT and SAB bodies whole and damaged at six scales (8,858 reports at 200 rounds) |
| References | open-source survey (`kernels-neutral`, ACIS entry; `mcad-native` for ASM): [mozman/ezdxf](https://github.com/mozman/ezdxf) (Python, MIT; SAT field order from version 700), [jmplonka/InventorLoader](https://github.com/jmplonka/InventorLoader) (Python, GPL-2.0, facts only; SAB tags and ASM version gates), [monozukuri-ai/inventor-kit](https://github.com/monozukuri-ai/inventor-kit) (ASM SAB versions 22000 to 23200 in Inventor parts; licence unclear, facts only), the SAT 7.0 spec (a copy, not official) |
| Test files | public SAT files, 14 in `version-samples/sat/`; run 2026-12-07 with `satFile.check.ts`: all 14 give triangles (105: 12, 106: 500, 2000: 262, 2400: 580, 2600: 383 and 241, 2800: 248, 3100: 302, ConceptFORGE 700: 4990, 2066, 2650, 1166 (each counting its procedural faces as skipped), Dice: 11245, tbc: 250 across three parts); `acis.check.ts` with `DWG_SAMPLES` and `SAT_SAMPLES` passes (326 ok). Earlier run: public SAT files, 14 in `version-samples/sat/` (versions 105, 106, 700, 2000, 2400, 2600, 2800, 3100; licences and URLs in `version-samples/SOURCES.tsv`): run 2026-12-07 against `e29b252d`, 43 ok, 0 FAIL, 14 files read: 15 bodies read, 1 body unread (the tolerant-topology body of `tbc_SolidFile.sat`). Public DWG and DXF samples (`DWG_SAMPLES`, versions 106, 400, 20800 to 22300): the 2026-12-06 run read every body; that sample folder is not on disk now, so it was not re-run on 2026-12-07 |
| Last swept | 2026-12-07 against `ccac2afa`; non-rational and SAB spline surfaces (`Surface.dxf` and `Surface.dwg`) |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows. The header number is not the release of the product that wrote the file: the numbered SAT files below name products from ACIS 26.0.1 to 33.0.1 under their 2000 to 3100 headers.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| ACIS 1.6 to 7.0 (SAT and SAB, versions 106 to 700) | first header number 106 to 700; SAB `ACIS BinaryFile` | from 500 edges carry their start and end parameters (`PARAMS_FROM`); from 700 each record has an id and a pattern pointer after its attribute pointer (`ID_FROM`) | VERSIONS.md: import 🟡, export ⬜. Ledger: 🟡 106 (Release 13 and 14) and 400 (AutoCAD 2000) read from the public DWG and DXF samples; 700 read from the public SAT files (ConceptFORGE, Dice, tbc) and the check's fixtures; a `.sat` or `.sab` file opens on its own (2026-12-07: ConceptFORGE's big pulley, Dice and adapy's curved plate checked in the app). Version 106 cones, spheres and tori have no trailing `reverse_v` flag (`nist_screw11.sat`), read as optional |
| Numbered SAT, Spatial (2000 to 3100) | first header number 2000, 2400, 2600 or 3100; every record starts with `-n` and `$n` names record n; a `T @n <string>` lock line sits before the records | from 2000 (in the 2000 to 9999 range) each record with a pattern pointer has one more integer before it (the reader's `f.int()` in `Reader.open`); the ASM numbers do not | 🟡 read: 2000 (`adapy_3_plates_ellipse.sat`, product ACIS 33.0.1), 2400 (`adapy_curved_plate.sat`, ACIS 26.0.1), 2600 (two files, ACIS 31.0), 3100 (`adapy_hullskin_face_0.sat`, ACIS 31.0). Spline faces, exact curves and intcurve edges read (see Surfaces and Curves) |
| Spatial SAT, unnumbered (2800) | first header number 2800; records unnumbered, a `T @52` lock line | the same as the numbered form except no `-n` prefixes and no `$n` names | 🟡 read: `ansys_implant_rod.sat` (Spatial 12, ACIS 28.0), with an rgb colour on the body |
| Header numbers 800 to 1999 | first header number in that range | not measured: no public file with a number there is in the samples | VERSIONS.md: import ❔ (untested), export ⬜ |
| Autodesk ShapeManager (20800 to 22300) | first header number 20800 (AutoCAD 2004 format), 21200 (2007), 21500 (2010), 21800 (2013), 22300 (2018); the product string names ASM | the same records with the version's extra fields. The reader's `optionalInt` skips the vertex reference count written from about 21000 on | VERSIONS.md: import 🟡, export ⬜. Ledger: 🟡 every number read from the public samples (20800 to 21500 as SAT and SAB, 21800 and 22300 as SAB only) |
| Version 106 (R13 and R14 DWG) | first header number 106 | logicals written as 0 and 1, not as tags; a shell has no wire pointer | 🟡 read: nine version-106 bodies in the public R13 and R14 samples (`acis.check.ts`); the shell reader in `acis.ts` handles the missing wire |
| ASM BinaryFile4 and BinaryFile8 (Autodesk ShapeManager) | `ASM BinaryFile4` or `ASM BinaryFile8` after 15 bytes | ASM's own records and header on top of SAB; the same tags | 🟡 the DWG 2018 blob in `acis.ts`'s comment is read by the SAB reader (signature accepted). BinaryFile8 not checked; Inventor and Fusion solids are read by cadmpeg, not here |
| Newest SAT numbering (21800 and up) | first header number 21800 | the survey's parser library gives 21800 for ACIS 21 and later, but AutoCAD writes 21800 in its 2013-format files with an ASM product string, so 21800 is ShapeManager's (row above) | 🟡 read: 21800 and 22300 bodies in the 2013 and 2018 samples |

## Ledger

Every part of an ACIS file, from the outside in. Each record's fields are read in the order `acis.ts` reads them; a field the reader skips is listed as skipped. A record of a kind the reader doesn't know is read as `unknown` and its faces are left out of the mesh.

### Container and header

Code: `web/packages/acis/src/read.ts` (`tokenizeSat`, `tokenizeSab`, `parseAcisReport`, `isBinary`)

- [ ] 🟡 **SAT header line** — 106 to 700, 2000 to 3100 and 20800 to 22300 — Rodeo: reads — four numbers: version, record count, entity count, flags. Only the version is used (the 500, 700 and numbered gates); the counts are not checked against the records
- [ ] 🟠 **SAT application lines and resolution line** — SAT — Rodeo: partly read — records start at the first line that opens with a letter or, in a numbered file, with `-n`; the product, date and resolution lines are passed over (the product string is read only by the check's summary, not kept in the model)
- [ ] 🟡 **SAT records: name, values, `#`** — SAT — Rodeo: reads — each record is a name then values then `#`; values are `$n` pointers (`$-1` is none), numbers, `I` and `-I` for infinite bounds, `@n` strings (n characters after a space), keywords and braces for a subtype's block
- [ ] 🟡 **SAT numbered records (`-n` prefix)** — numbered SAT (2000 to 3100) — Rodeo: reads — each record is given its own number and a `$n` pointer names it; the result is a sparse list by number (`indexed: true`). A line of numbers alone is not a record (the record needs a name after `-n`)
- [ ] 🟡 **SAT lock line (`T @n <string>`)** — 2000 and up — Rodeo: skipped — a `T @n` line before the records is passed over; it is not a record (it was read as one before, which dropped the first body)
- [ ] 🟡 **SAT keyword flags** — SAT — Rodeo: reads — `reversed`, `reverse_v`, `double`, `out`, `T`, `yes` read as true; `forward`, `forward_v`, `single`, `in`, `F`, `no` as false
- [ ] 🟡 **SAB signature (15 bytes)** — SAB — Rodeo: reads — `ACIS BinaryFile` and `ASM BinaryFile` are both accepted; any other start is taken for SAT text
- [ ] 🟡 **SAB header: four int32s** — SAB — Rodeo: reads — version (used), record count (zero in the files seen, ignored), entity count, flags
- [ ] 🟠 **SAB header: three tagged strings (product, ACIS version, date)** — SAB — Rodeo: skipped — read to step past them; their text is not kept
- [ ] 🟡 **SAB header: three tagged doubles (scale in mm per unit, two resolutions)** — SAB — Rodeo: reads — the first is the scale in mm per unit (`mmPerUnit`); the other two are read and dropped. The scale is applied only when a caller passes `mmPerUnit` to `parseAcisReport` (see Scale); by default the file's own units are kept
- [ ] 🟡 **SAT header scale (line 3, first number)** — SAT — Rodeo: reads — the same mm-per-unit value as SAB's header double, from line 3. Applied only when the caller passes `mmPerUnit`. AutoCAD writes 25.4 on inch drawings, so a default apply would scale them 25.4 times too big
- [ ] 🟡 **Record name parts (tags 0x0E and 0x0D, closed by 0x11)** — SAB — Rodeo: reads — a name is made of parts joined by `-` (the last part has 0x0D)
- [ ] 🟡 **SAB value tags 0x04, 0x06, 0x07, 0x08, 0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x12, 0x13, 0x14, 0x15, 0x17** — SAB — Rodeo: reads — int32, double, short string, string with 2- or 4-byte length, logical true and false, pointer, name, open and close brace, long string (uint32 length), vector of three doubles, int32, double. An unknown tag (0x16, 0x18 and above) fails the body (`unknown SAB tag`); none of the SAB files seen use them
- [ ] 🟡 **END records** — both — Rodeo: reads — `End-of-ACIS-data`, `End-of-ASM-data` and `Begin-of-ACIS-History-data` stop the records; history after them is dropped
- [ ] ⬜ **ACIS history and its records (after `Begin-of-ACIS-History-data`)** — both — Rodeo: — the history stream (the feature history of an ACIS-based program) is not read
- [ ] 🟡 **Tokenizer stop** — both — Rodeo: reads — where tokenizing stops early, the records before are kept and the stop reason is reported (`stopped`)

### Body, lumps, shells and transforms

Code: `web/packages/acis/src/read.ts` (`class Reader`: `body`, `lump`, `shell`, `subshell`, `transform`)

- [ ] 🟡 **body** — all — Rodeo: reads — lump (first), wire (not used), transform (placed in the model's frame; none means identity); in the numbered form an extra integer is read before the lump (`optionalInt`); the attribute pointer gives the body colour (see Attributes)
- [ ] 🟡 **transform** — all — Rodeo: reads — nine matrix values row by row, three translation values, and the scale `cbrt(|det m|)`; points, vectors and normals are carried by it, and radii are multiplied by the scale
- [ ] 🟡 **lump** — all — Rodeo: reads — next lump and first shell; the lump's other pointers are not used
- [ ] 🟡 **shell** — all — Rodeo: reads — next shell, subshell, first face, and the wire when the record has one (`left() > 1`: absent in the version 106 files of R13 and R14); the lump pointer is not used
- [ ] 🟡 **subshell** — all — Rodeo: reads — the faces it holds are found by the pointers the subshell record makes to faces and to nested subshells; its own layout is not confirmed (`acis.ts`: "its layout is not confirmed"). No public SAT file in `version-samples/sat/` has a subshell, so this is not tested on a real file
- [ ] ⬜ **wire and wire edges (the body's wire, wire coedges)** — all — Rodeo: — the body's wire pointer is ignored: a body that is only wire has no faces, and is not read
- [ ] 🟡 **tolerant topology (`tcoedge-coedge`, `tedge-edge`, `tvertex-vertex`)** — Revit and ASM, from 700 (`tbc_SolidFile.sat`: 14 tcoedge-coedge, 7 tedge-edge, 7 tvertex-vertex) — Rodeo: reads — each is read as its plain counterpart (the first values are the same; the tolerance at the end is not used), so `tbc_SolidFile.sat`'s three bodies all read. Some of its edges have an end up to 200 units off their curve in the file itself (lines and nurbs alike, plain edges too); the check counts those as unchecked, not passed

### Faces, loops, coedges, edges, vertices and points

Code: `web/packages/acis/src/read.ts` (`face`, `loop`, `coedge`, `edgeOf`, `pointOf`)

- [ ] 🟡 **face** — all — Rodeo: reads — next face, loop, surface pointer, sense (reversed), double-sided flag and its containment flag (read and discarded); the attribute pointer gives the face colour. The face's normal is the surface's times -1 when its sense is reversed, and a spline surface's own sense is XOR'd with it; `reverse_v` doesn't turn the face (the one corpus file that has it, see Open questions)
- [ ] 🟡 **loop** — all — Rodeo: reads — next loop, first coedge; the face pointer is not used. The coedge ring must close (a guard stops an open ring)
- [ ] 🟡 **coedge** — all — Rodeo: reads — next, edge, sense (reversed), and the loop's ring; previous and partner are read and not used; SAB's counter (`optionalInt`) skipped; the pcurve is not read
- [ ] 🟡 **edge** — all — Rodeo: reads — start vertex, start parameter (from version 500), end vertex, end parameter, curve pointer, sense. A reversed edge's parameters are negated in the file, so they are negated back. An edge with no curve (a cone's apex) has no curve. An edge's endpoints are checked to 1e-4 of the body size when the curve is a nurbs approximation
- [ ] 🟡 **vertex** — all — Rodeo: reads — the point pointer; the edge pointer and the reference count (`optionalInt`, from about version 21000) are passed over. The count changes from one save to the next: the R2018 DWG solids of `example_2018` (saved 2019) hold 2 where their DXF twin (saved 2018) holds 0 or 1, which is the whole of the difference between the two payloads after their headers (dwg.md)
- [ ] 🟡 **point** — all — Rodeo: reads — the vector x, y, z, placed by the body's transform
- [ ] ⬜ **pcurve (2D curves on a face)** — all — Rodeo: — the coedge's pcurve pointer is skipped
- [ ] 🟠 **attribute pointer (every record's first pointer after its id and pattern)** — all — Rodeo: partly read — the pointer is followed for colours only (see Attributes); other attributes (names, PMI tags on records) are not read
- [ ] 🟠 **id and pattern pointers (from version 700)** — 700 and up — Rodeo: skipped — read to keep the record in step; their values are not used

### Attributes

Code: `web/packages/acis/src/read.ts` (`colourOf`, the attribute chain)

- [ ] 🟡 **rgb_color-st-attrib (colour of a body or a face)** — 700 and up, SAT and SAB — Rodeo: reads — the three values at the end of the record (0 to 1) become the colour on the face or body (`BrepFace.colour`, `BrepBody.colour`). The next-attribute pointer is values[2] from version 700 and values[1] before. Seen on `inventorloader_dice.sat` (0/1/0), `ansys_implant_rod.sat` (0.502 grey), `nist_k3_blank.sat` (0/1/0)
- [ ] ⬜ **color-adesk-attrib (AutoCAD colour index)** — AutoCAD ShapeManager — Rodeo: — not read; ATMOS-DC22S.dwg carries an index of 252 that would map to a colour through the drawing's palette, not done
- [ ] ⬜ **string_attrib-name_attrib-gen-attrib (names such as `HKS_PART_NAME`)** — 2400 and up (`adapy_*.sat`) — Rodeo: — not read; the part and face names are kept in the file only

### Curves

Code: `web/packages/acis/src/read.ts` (`curveOf`, `curveApproximation`, `readCurveApproximation`)

- [ ] 🟡 **straight-curve (line)** — all — Rodeo: reads — origin and direction, placed by the transform (a line in the model)
- [ ] 🟡 **ellipse-curve (circle and ellipse)** — all — Rodeo: reads — centre, normal, major axis vector, and the ratio of minor to major; a circle is the ratio 1
- [ ] 🟡 **intcurve with an approximation (`exactcur` or `bs3_curve` block)** — numbered and ASM files (`conceptforge_*.sat`, `adapy_*.sat`) — Rodeo: reads — the approximation's knots (value and multiplicity pairs, with the count, degree and full vector) and control points, placed by the transform, as a nurbs curve. Used when the sense is not reversed; an intcurve with a reversed sense stays unknown
- [ ] 🟡 **intcurve with a closed or periodic approximation** — SAB and SAT — Rodeo: reads — read as an open one is when its knots are clamped at both ends (the SAB form is enum 2, after `int_int_cur`, a number 22300 and the level 0). One with unclamped knots stays `unknown`. Checked: `acis.check.ts` (a cylinder's circle as a closed rational B-spline); a private DWG's 30 placements of one solid mesh with it
- [ ] ⬜ **intcurve with no approximation** — all — Rodeo: — read as `unknown`; an edge on one has no curve in the model and the faces needing it are left out and counted
- [ ] ⬜ **intcurve surface data (the `surface` part of an intcurve, its two surface references)** — all — Rodeo: — the approximation is taken; the surface references are not used
- [ ] ⬜ **spline curves as their own edges (`bs3_curve` and `curve` subtypes, NURBS)** — all — Rodeo: — not read as their own records; the approximation inside an intcurve is read (above). No public file in the corpus has a standalone spline curve edge
- [ ] ⬜ **helix, and curve subtypes other than the above** — all — Rodeo: — read as `unknown` (`curveOf` returns unknown for any other name)

### Surfaces

Code: `web/packages/acis/src/read.ts` (`readSurface`, `readSurfaceApproximation`), `web/packages/brep/src/brepStep.ts` (`surfaceOf`)

- [ ] 🟡 **plane-surface** — all — Rodeo: reads — root point, normal, u direction; reverse_v read and discarded
- [ ] 🟡 **cone-surface (cone, cylinder, elliptical cone and cylinder)** — all — Rodeo: reads — origin, axis, major vector, ratio, the u interval (`I I` in every file seen), the u parameter's scale, sine and cosine of the half-angle; the cone's apex is where sine and cosine are zero. A cylinder has sine 0. Elliptical forms have a ratio other than 1, written to STEP only as a cylinder swept along an ellipse. Version 106 has no trailing `reverse_v`, read as optional
- [ ] 🟡 **sphere-surface** — all — Rodeo: reads — centre, radius (a negative radius turns the normal in), u direction and pole; reverse_v discarded (optional in version 106)
- [ ] 🟡 **torus-surface** — all — Rodeo: reads — centre, axis, major and minor radii (a negative minor radius turns the normal in), u direction; reverse_v discarded (optional in version 106)
- [ ] 🟡 **spline-surface and exactsur with an approximation (`spline` subtype, NURBS)** — numbered and ASM files (`adapy_*.sat`, `conceptforge_*.sat`) — Rodeo: reads — the approximating B-spline (knot vectors and u-fastest control points, reordered to the model's order) becomes a nurbs surface, so the face is meshed. Measured earlier this session on five files (scratch run, not repeated here): 0 triangles before, 241 to 580 after. A reversed sense flips the face's normal. ConceptFORGE meshes changed (intended: the faces are now meshed). A non-rational approximation (`nubs`) is written with no word after its degrees and no weights (`exactsur full nubs 3 3 open open none none 4 4`, the loft of LibreDWG's `Surface.dxf`, ASM 20800), where a rational one has `both`; read since 2026-12-07 (before, `open` was taken for that word and the face was unknown). SAB writes the approximation level and the forms as whole numbers, not words: the DWG twin `Surface.dwg` has `exactsur 0 nubs 3 3 0 0 0 0` where its DXF twin has `exactsur full nubs 3 3 open open none none`, so 0 is read as `full`, `open` and `none` (`wordOrEnum`); the other numbers (closed, periodic, a singularity) are not settled and leave the face unknown. The two twins' five surfaces read to the same model, every number equal (2026-12-07). A rational SAB approximation (`nurbs`) is in no public file, so what SAB writes for `both` is not known
- [ ] ⬜ **other procedural spline surfaces with no approximation (`ref`, `rbblnsur`, `sweepsur`, `sumsur`, `skinsur`)** — numbered and ASM files — Rodeo: — read as `unknown`; a face on one is counted as skipped, not meshed (in the 14 public files: ConceptFORGE has rbblnsur and sweepsur, tbc has sumsur and skinsur)
- [ ] ⬜ **other surface subtypes (offset, ruled, revolve, ASM-only surfaces)** — all — Rodeo: — read as `unknown` (`subtypeName`); left out of the mesh
- [ ] ⬜ **Elliptical cones in a solid** — all — Rodeo: — read as cones, but `brepStep.ts` returns no STEP surface for a non-circular cone with a sine (not a cylinder); those faces are left out and counted

### Solids inside DWG and DXF drawings

Code: `web/packages/acis/src/solids.ts`, `web/packages/brep/src/brepStep.ts`

- [ ] 🟡 **3DSOLID, REGION and BODY ACIS data (SAT text, SAB binary)** — DWG and DXF — Rodeo: reads — the data comes from `dxf.ts` and `dwg.ts` (the walk gathers it with its insert's transform); SAT text is deciphered there (`0x9F-c` cipher undone), SAB comes from `AcDb:AcDsPrototype_1b` (DWG R2013+) and `ACDSDATA` (DXF R2013+)
- [ ] 🟡 **Each solid meshed once, a block's solid a symbol** — DWG and DXF — Rodeo: reads — `solids.ts` (`alikeSets`) sorts the solids into sets of the same data, type, layer and look, the data told apart by its bytes (dxf.wasm and dwg.wasm give each insert its own copy; read.ts shares one), and meshes each set's data once. A set that more than one insert places is a symbol (`DxfDrawing.solidSymbols`: its triangles once, in the data's frame, with each insert's transform), which the editor and the converter make as one symbol definition with an instance for each insert (`web/src/import/dxfSolidSymbols.ts`), named after its type ("3D Solid", "Region", "Body", "Surface"). A set placed once is a mesh moved by its transform; a mirroring insert turns its triangles round (an instance's, in the 3D walk). The meshed solids hold at most 2 million triangles (`MAX_SOLID_TRIANGLES`, each solid counted once) and take at most 4 million in 3D (`MAX_DRAWN_SOLID_TRIANGLES`, a symbol's over its instances as the 3D view thins a part placed very many times: `repeatTriangles` in web/packages/vwx/src/repeat.ts); a set past either is counted as skipped, once for each insert. Checked by `solids.check.ts` and `web/src/import/dxfSolidSymbols.check.ts` on both read routes. Measured 2026-12-21 on made-up DXFs: one block's 9,200-triangle solid in a MINSERT of 40 by 30 came in as 108 meshes (the other 1,092 copies skipped, 1.7 GB peak in Node) and now as one symbol with 1,200 instances (0.8 GB; in the editor 4 million triangles drawn, Chromium 3.4 GB against 4.0 before); different solids peak at 1.6 GB a million triangles held, 3.0 GB at 2 million. Body and face colours are read (see Attributes) but the DWG meshes do not use them yet
- [ ] ⬜ **A solid symbol's name from its block** — DWG and DXF — Rodeo: — a symbol is named after the solid's type, not after the block it comes from: neither walk carries the block's name with a solid. Nested blocks are flattened by the walk, so a solid two inserts deep is one symbol placed by the composed transforms
- [ ] 🟡 **Triangle budgets** — all — Rodeo: reads — a drawing's meshed solids hold at most 2,000,000 triangles (each solid once) and 4,000,000 drawn (every placement). Over either, the solids with the most triangles are simplified until all fit (48 triangles at the fewest); only what can't be made that small is counted as skipped. A private DWG of 18,684 placements of 307 solids (55 million triangles whole) comes in entire. Checked: `dxfSolidSymbols.check.ts`
- [ ] 🟡 **Solid to STEP to triangles** — all — Rodeo: reads — `brepStep.ts` writes one STEP file per solid (the closed shells as MANIFOLD_SOLID_BREP, a void as BREP_WITH_VOIDS, open shells as SHELL_BASED_SURFACE_MODEL) and OpenCascade meshes it; checked by `brepStep.check.ts` on boxes, cylinders, cones, spheres, tori, a patch and an elliptical cylinder
- [ ] 🟡 **Faces with no loops (a whole sphere or torus)** — all — Rodeo: reads — meshed by Rodeo as a parametric grid (96 by 48) rather than written to STEP; a plane or cone with no loops is not meshed
- [ ] 🟠 **Solids that don't mesh** — DWG and DXF — Rodeo: counted — a solid whose data doesn't read or mesh is counted in `skipped` by its type; the drawing keeps going

### Scale

Code: `web/packages/acis/src/read.ts` (`parseAcisReport`, `scaled`)

- [ ] 🟡 **Header scale, applied when asked** — all — Rodeo: reads, applies on request — `parseAcisReport(data, { mmPerUnit })` multiplies the file's coordinates by file scale / requested scale. Without `mmPerUnit` the file's units are kept (scale 1). The DWG and DXF callers do not pass it yet: AutoCAD writes 25.4 on inch drawings, and the drawing's own units are the right reference there

### Writing

- [ ] ⬜ **ACIS output (SAT or SAB)** — all — Rodeo: — not written. The STEP writer in `brepStep.ts` is for OpenCascade's mesher, not a user file

## Open questions

- 🟠 Chains of lumps, shells, faces or loops that come back to one already read, a SAT string longer than the text, and a B-spline whose control points could not fit its record are refused now (2026-12-09); before, the first ran without end and the last expanded its knots first.
- **Above 22300.** AutoCAD writes 22300 in its 2018-format files, the newest format, and no sample has a higher number. Whether a later AutoCAD writes a higher ASM number inside a 2018-format file, and what it adds, is not seen.
- **Subshell layout.** `acis.ts` says the subshell's layout is not confirmed and finds its faces by pointers. No public SAT file has a subshell, so a file whose subshell holds faces Rodeo doesn't reach would lose them without a message.
- **tbc_SolidFile.sat edges.** Some edges (lines and B-spline approximations, plain and tolerant) have an end up to 200 units off their curve in that Revit file. The check counts them as unchecked; whether the file is inconsistent or Rodeo's reading of its tolerant records is wrong is not settled.
- **reverse_v.** Commit notes say reverse_v doesn't turn a face over, based on one corpus file (TS1's planes); "No other corpus file has reverse_v". Whether it changes the outward normal in other files is not known.
- **The u interval of cones.** Every cone-surface file seen has `I I` for its u interval. A file with finite bounds would be read the same way, unchecked.
- **Intcurves with a reversed sense.** Not read yet. How many faces in real files lose their edges this way is not counted.
- **Colour index.** `color-adesk-attrib` gives an AutoCAD colour index (252 in ATMOS-DC22S.dwg); mapping it through the drawing's palette is not done.
- **Unknown SAB tags.** Tags 0x16 and 0x18 and above are not in the tokenizer, so a file with them fails the whole body. None of the SAB files seen uses them, and no public SAB with them was found.
- **ASM variants.** Inventor and Fusion solids are ASM (`ASM BinaryFile4` or `8`). The signature is accepted here, but ASM's own records (its exact surfaces, its extra attributes) are read by cadmpeg in the `.ipt` and `.f3d` readers, and whether the DWG ASM blob reads all its records is not checked.
- **A solid's bytes copied for each insert.** dxf.wasm and dwg.wasm give each insert of a block its own copy of the solid's data (`walk.rs` clones the bytes), so a MINSERT array of 1,200 holds 1,200 copies until `meshSolids` groups them by their bytes; the TypeScript walk shares one array. Seen 2026-12-21 with a probe on both routes. Sharing the bytes in the Rust walk would save the copies.
- **Solids past the 3D budget are left out whole.** A set that would take the drawn total past 4 million triangles is skipped for each insert (a made-up DXF of 60 blocks, each a different 920-triangle solid in a MINSERT of 10 by 10, keeps 43 and skips 17), since the import cannot draw a part simpler than the 3D view's per-part budget does. A drawing-wide budget in the 3D walk would let every repeated solid show, simpler.
- **Scale in DWG and DXF.** The drawing's units already set the size; applying the header scale there would be wrong for inch drawings (25.4). Left off until a case shows the header is needed.

## Next

1. Read the procedural spline surfaces with no approximation (`rbblnsur`, `sweepsur`, `sumsur`, `skinsur`, `ref`), found in ConceptFORGE and tbc, so their faces are meshed. Moves the procedural line from ⬜ to 🟡.
2. Settle the tbc_SolidFile.sat edges that sit up to 200 units off their curves (open question above), and count them as checked or as the file's fault.
3. Find the subshell layout from a file that has one, and replace the pointer search with the real record. Moves the subshell line to ✅ or 🟡 with the gap named.
4. Read the intcurves with a reversed sense, and count the faces that still lose their edges. Moves the intcurve lines.
5. Map `color-adesk-attrib` (AutoCAD colour index) through the drawing's palette. Moves its line from ⬜.
6. Read the ASM records that Inventor and Fusion solids use (through a DWG ASM blob that has them), so the reader covers ASM as well as ACIS. Moves the ASM lines.
7. Support SAB tags 0x16 and 0x18 and above, after finding them in a version above 22300 or saying none exists in the samples. Moves the tags line.
8. Write the elliptical cone as a STEP surface (B-spline or SURFACE_OF_REVOLUTION), so those faces are meshed. Moves the elliptical-cone line.
9. Name a solid symbol after its block: both walks would carry the block's name with each solid. Share a solid's bytes across inserts in the Rust walk while there (Open questions). Moves the symbol-name line.
10. A budget over the whole drawing in model3d's repeat thinning, so solids past `MAX_DRAWN_SOLID_TRIANGLES` are drawn simpler rather than left out (Open questions). Moves the once-per-block line toward ✅.
