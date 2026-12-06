# ACIS (.sat, .sab)

ACIS is the B-rep solid kernel of Spatial (a Dassault Systèmes company). Its save files come in two forms: SAT, a text form, and SAB, a binary form whose first 15 bytes are `ACIS BinaryFile`. Both hold the same records: a header (the ACIS version, record and entity counts, flags), then one record per entity (body, lump, shell, face, loop, coedge, edge, vertex, point, and the surface and curve kinds), each a name and its values, in which pointers name other records by their index. The version is one number: 400 to 700 for the ACIS 4.0 to 7.0 era, and 20800 and up from R8 on (VERSIONS.md). The Spatial SAT specification for 7.0 is a copy, not an official page; newer SAT is not public. Autodesk's ShapeManager (ASM) uses a variant with `ASM BinaryFile4` and `ASM BinaryFile8` signatures, and it sits inside Inventor, Fusion and AutoCAD solids. Rodeo reads ACIS data where the drawing formats hold it: the 3DSOLID, REGION and BODY entities of DWG and DXF files. A `.sat` or `.sab` file on its own isn't opened yet.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.sat`, `.sab`; the survey also lists `.asat`, `.asab`, `.smb`, `.smbh` (not checked) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#acis-sat-sab) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; the field order is from ezdxf's notes on the Spatial SAT and SAB layouts (cited in `acis.ts`) |
| Rodeo code | read: `web/src/import/acis.ts` (SAT and SAB into the neutral model), `web/src/import/brep.ts` (the model), `web/src/import/solids.ts` (a DWG or DXF's solids meshed once per block), `web/src/import/brepStep.ts` (the model written as STEP for OpenCascade to mesh); write: none (ACIS is not written) |
| Checks | `web/src/import/acis.check.ts` (boxes and cylinders hand-written by `acis.fixture.ts` at versions 400 and 700, topology and geometry, the DWG samples when `DWG_SAMPLES` is set), `web/src/import/solids.check.ts`, `web/src/import/brepStep.check.ts` |
| References | open-source survey (`kernels-neutral`, ACIS entry; `mcad-native` for ASM): [mozman/ezdxf](https://github.com/mozman/ezdxf) (Python, MIT; SAT field order from version 700), [jmplonka/InventorLoader](https://github.com/jmplonka/InventorLoader) (Python, GPL-2.0, facts only; SAB tags and ASM version gates), [monozukuri-ai/inventor-kit](https://github.com/monozukuri-ai/inventor-kit) (ASM SAB versions 22000 to 23200 in Inventor parts; licence unclear, facts only), the SAT 7.0 spec (a copy, not official) |
| Test files | public: the DWG and DXF sample files of acadsharp and LibreDWG that `acis.check.ts` reads through `DWG_SAMPLES` (131 bodies in the 2026-12-06 run, every one read and meshed: versions 106, 400, 20800, 21200, 21500, 21800 and 22300); `acis.fixture.ts` writes the rest |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows. Rows past VERSIONS.md's three are the versions the code and commit b1afdb58 name.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| ACIS 1.6 to 7.0 (SAT and SAB, versions 106 to 700) | first header number 106 to 700; SAB `ACIS BinaryFile` | from 500 edges carry their start and end parameters (`PARAMS_FROM`); from 700 each record has an id and a pattern pointer after its attribute pointer (`ID_FROM`) | VERSIONS.md: import 🟡, export ⬜. Ledger: 🟡 106 (Release 13 and 14) and 400 (AutoCAD 2000) read from the public DWG and DXF samples; 500 to 700 only as the check's fixtures (400 and 700); a `.sat` file alone not opened |
| ACIS R8 and newer, Spatial's (800 and up) | first header number above 700 from Spatial's own ACIS | not measured: no file Spatial's ACIS saved is in the samples. The numbers AutoCAD writes from 2004 on come with an Autodesk ShapeManager product string, so they have their own row | VERSIONS.md: import ❔ (untested), export ⬜ |
| Autodesk ShapeManager (20800 to 22300) | first header number 20800 (AutoCAD 2004 format), 21200 (2007), 21500 (2010), 21800 (2013), 22300 (2018); the product string names ASM | the same records with the version's extra fields. The reader's `optionalInt` skips the vertex reference count written from about 21000 on | VERSIONS.md: import 🟡, export ⬜. Ledger: 🟡 every number read from the public samples (20800 to 21500 as SAT and SAB, 21800 and 22300 as SAB only) |
| Version 106 (R13 and R14 DWG) | first header number 106 | logicals written as 0 and 1, not as tags; a shell has no wire pointer | 🟡 read: nine version-106 bodies in the public R13 and R14 samples (`acis.check.ts`); the shell reader in `acis.ts` handles the missing wire |
| ASM BinaryFile4 and BinaryFile8 (Autodesk ShapeManager) | `ASM BinaryFile4` or `ASM BinaryFile8` after 15 bytes | ASM's own records and header on top of SAB; the same tags | 🟡 the DWG 2018 blob in `acis.ts`'s comment is read by the SAB reader (signature accepted). BinaryFile8 not checked; Inventor and Fusion solids are read by cadmpeg, not here |
| Newest SAT numbering (21800 and up) | first header number 21800 | the survey's parser library gives 21800 for ACIS 21 and later, but AutoCAD writes 21800 in its 2013-format files with an ASM product string, so 21800 is ShapeManager's (row above) | 🟡 read: 21800 and 22300 bodies in the 2013 and 2018 samples |

## Ledger

Every part of an ACIS file, from the outside in. Each record's fields are read in the order `acis.ts` reads them; a field the reader skips is listed as skipped. A record of a kind the reader doesn't know is read as `unknown` and its faces are left out of the mesh.

### Container and header

Code: `web/src/import/acis.ts` (`tokenizeSat`, `tokenizeSab`, `parseAcisReport`, `isBinary`)

- [ ] 🟡 **SAT header line** — 106 to 700 and 20800 to 22300 — Rodeo: reads — four numbers: version, record count, entity count, flags. Only the version is used (the 500 and 700 gates); the counts are not checked against the records
- [ ] 🟠 **SAT application lines and resolution line** — SAT — Rodeo: skipped — records start at the first line that opens with a letter, so the product, date and resolution lines are passed over, not read
- [ ] 🟡 **SAT records: name, values, `#`** — SAT — Rodeo: reads — each record is a name then values then `#`; values are `$n` pointers (`$-1` is none), numbers, `I` and `-I` for infinite bounds, `@n` strings (n characters after a space), keywords and braces for a subtype's block
- [ ] 🟡 **SAT keyword flags** — SAT — Rodeo: reads — `reversed`, `reverse_v`, `double`, `out`, `T`, `yes` read as true; `forward`, `forward_v`, `single`, `in`, `F`, `no` as false
- [ ] 🟡 **SAB signature (15 bytes)** — SAB — Rodeo: reads — `ACIS BinaryFile` and `ASM BinaryFile` are both accepted; any other start is taken for SAT text
- [ ] 🟡 **SAB header: four int32s** — SAB — Rodeo: reads — version (used), record count (zero in the files seen, ignored), entity count, flags
- [ ] 🟠 **SAB header: three tagged strings (product, ACIS version, date)** — SAB — Rodeo: skipped — read to step past them; their text is not kept
- [ ] 🟠 **SAB header: three tagged doubles (scale in mm per unit, two resolutions)** — SAB — Rodeo: skipped — read and dropped; the scale is not applied (the model's own units are used)
- [ ] 🟡 **Record name parts (tags 0x0E and 0x0D, closed by 0x11)** — SAB — Rodeo: reads — a name is made of parts joined by `-` (the last part has 0x0D)
- [ ] 🟡 **SAB value tags 0x04, 0x06, 0x07, 0x08, 0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x12, 0x13, 0x14, 0x15, 0x17** — SAB — Rodeo: reads — int32, double, short string, string with 2- or 4-byte length, logical true and false, pointer, name, open and close brace, long string (uint32 length), vector of three doubles, int32, double. An unknown tag (0x16, 0x18 and above) fails the body (`unknown SAB tag`)
- [ ] 🟡 **END records** — both — Rodeo: reads — `End-of-ACIS-data`, `End-of-ASM-data` and `Begin-of-ACIS-History-data` stop the records; history after them is dropped
- [ ] ⬜ **ACIS history and its records (after `Begin-of-ACIS-History-data`)** — both — Rodeo: — the history stream (the feature history of an ACIS-based program) is not read
- [ ] 🟡 **Tokenizer stop** — both — Rodeo: reads — where tokenizing stops early, the records before are kept and the stop reason is reported (`stopped`)

### Body, lumps, shells and transforms

Code: `web/src/import/acis.ts` (`class Reader`: `body`, `lump`, `shell`, `subshell`, `transform`)

- [ ] 🟡 **body** — all — Rodeo: reads — lump (first), wire (not used), transform (placed in the model's frame; none means identity)
- [ ] 🟡 **transform** — all — Rodeo: reads — nine matrix values row by row, three translation values, and the scale `cbrt(|det m|)`; points, vectors and normals are carried by it, and radii are multiplied by the scale
- [ ] 🟡 **lump** — all — Rodeo: reads — next lump and first shell; the lump's other pointers are not used
- [ ] 🟡 **shell** — all — Rodeo: reads — next shell, subshell, first face, and the wire when the record has one (`left() > 1`: absent in the version 106 files of R13 and R14); the lump pointer is not used
- [ ] 🟡 **subshell** — all — Rodeo: reads — the faces it holds are found by the pointers the subshell record makes to faces and to nested subshells; its own layout is not confirmed (`acis.ts`: "its layout is not confirmed")
- [ ] ⬜ **wire and wire edges (the body's wire, wire coedges)** — all — Rodeo: — the body's wire pointer is ignored: a body that is only wire has no faces, and is not read

### Faces, loops, coedges, edges, vertices and points

Code: `web/src/import/acis.ts` (`face`, `loop`, `coedge`, `edgeOf`, `pointOf`)

- [ ] 🟡 **face** — all — Rodeo: reads — next face, loop, surface pointer, sense (reversed), double-sided flag and its containment flag (read and discarded). The face's normal is the surface's times -1 when its sense is reversed; `reverse_v` doesn't turn the face (the one corpus file that has it, see Open questions)
- [ ] 🟡 **loop** — all — Rodeo: reads — next loop, first coedge; the face pointer is not used. The coedge ring must close (a guard stops an open ring)
- [ ] 🟡 **coedge** — all — Rodeo: reads — next, edge, sense (reversed), and the loop's ring; previous and partner are read and not used; SAB's counter (`optionalInt`) skipped; the pcurve is not read
- [ ] 🟡 **edge** — all — Rodeo: reads — start vertex, start parameter (from version 500), end vertex, end parameter, curve pointer, sense. A reversed edge's parameters are negated in the file, so they are negated back. An edge with no curve (a cone's apex) has no curve
- [ ] 🟡 **vertex** — all — Rodeo: reads — the point pointer; the edge pointer and the reference count (`optionalInt`, from about version 21000) are passed over
- [ ] 🟡 **point** — all — Rodeo: reads — the vector x, y, z, placed by the body's transform
- [ ] ⬜ **pcurve (2D curves on a face)** — all — Rodeo: — the coedge's pcurve pointer is skipped
- [ ] 🟠 **attribute pointer (every record's first pointer after its id and pattern)** — all — Rodeo: skipped — "attribute, not used"; attributes (names, colours, PMI tags on records) are not read
- [ ] 🟠 **id and pattern pointers (from version 700)** — 700 and up — Rodeo: skipped — read to keep the record in step; their values are not used

### Curves

Code: `web/src/import/acis.ts` (`curveOf`)

- [ ] 🟡 **straight-curve (line)** — all — Rodeo: reads — origin and direction, placed by the transform (a line in the model)
- [ ] 🟡 **ellipse-curve (circle and ellipse)** — all — Rodeo: reads — centre, normal, major axis vector, and the ratio of minor to major; a circle is the ratio 1
- [ ] ⬜ **intcurve (intersection curves, their approximations and surface data)** — all — Rodeo: — read as `unknown`; an edge on one has no curve in the model and the solid's faces are left out where the curve is needed
- [ ] ⬜ **spline curves (`bs3_curve` and `curve` subtypes, NURBS)** — all — Rodeo: — read as `unknown` (`curveOf` returns unknown for any other name)
- [ ] ⬜ **helix, exact curves (`exactcur`), and other subtypes** — all — Rodeo: — read as `unknown`

### Surfaces

Code: `web/src/import/acis.ts` (`readSurface`), `web/src/import/brepStep.ts` (`surfaceOf`)

- [ ] 🟡 **plane-surface** — all — Rodeo: reads — root point, normal, u direction; reverse_v read and discarded
- [ ] 🟡 **cone-surface (cone, cylinder, elliptical cone and cylinder)** — all — Rodeo: reads — origin, axis, major vector, ratio, the u interval (`I I` in every file seen), the u parameter's scale, sine and cosine of the half-angle; the cone's apex is where sine and cosine are zero. A cylinder has sine 0. Elliptical forms have a ratio other than 1, written to STEP only as a cylinder swept along an ellipse
- [ ] 🟡 **sphere-surface** — all — Rodeo: reads — centre, radius (a negative radius turns the normal in), u direction and pole; reverse_v discarded
- [ ] 🟡 **torus-surface** — all — Rodeo: reads — centre, axis, major and minor radii (a negative minor radius turns the normal in), u direction; reverse_v discarded
- [ ] ⬜ **spline-surface (`spline` subtype, NURBS, lofts and blends)** — all — Rodeo: — read as `unknown`; a face on one is left out of the mesh and counted as skipped (commit b1afdb58: "faces on spline surfaces (lofts, blends) ... are left out")
- [ ] ⬜ **other surface subtypes (offset, sweep, sum, ruled, revolve, exact surfaces `exactsur`, ASM-only surfaces)** — all — Rodeo: — read as `unknown` (`subtypeName`); left out of the mesh
- [ ] ⬜ **Elliptical cones in a solid** — all — Rodeo: — read as cones, but `brepStep.ts` returns no STEP surface for a non-circular cone with a sine (not a cylinder); those faces are left out and counted

### Solids inside DWG and DXF drawings

Code: `web/src/import/solids.ts`, `web/src/import/brepStep.ts`

- [ ] 🟡 **3DSOLID, REGION and BODY ACIS data (SAT text, SAB binary)** — DWG and DXF — Rodeo: reads — the data comes from `dxf.ts` and `dwg.ts` (the walk gathers it with its insert's transform); SAT text is deciphered there (`0x9F-c` cipher undone), SAB comes from `AcDb:AcDsPrototype_1b` (DWG R2013+) and `ACDSDATA` (DXF R2013+)
- [ ] 🟡 **Each solid meshed once per block** — DWG and DXF — Rodeo: reads — `solids.ts` meshes a block's solid once for all its inserts and places each mesh by its insert's transform; a mirroring insert turns its triangles round
- [ ] 🟡 **Solid to STEP to triangles** — all — Rodeo: reads — `brepStep.ts` writes one STEP file per solid (the closed shells as MANIFOLD_SOLID_BREP, a void as BREP_WITH_VOIDS, open shells as SHELL_BASED_SURFACE_MODEL) and OpenCascade meshes it; checked by `brepStep.check.ts` on boxes, cylinders, cones, spheres, tori, a patch and an elliptical cylinder
- [ ] 🟡 **Faces with no loops (a whole sphere or torus)** — all — Rodeo: reads — meshed by Rodeo as a parametric grid (96 by 48) rather than written to STEP; a plane or cone with no loops is not meshed
- [ ] 🟠 **Solids that don't mesh** — DWG and DXF — Rodeo: counted — a solid whose data doesn't read or mesh is counted in `skipped` by its type; the drawing keeps going

### Writing

- [ ] ⬜ **ACIS output (SAT or SAB)** — all — Rodeo: — not written. The STEP writer in `brepStep.ts` is for OpenCascade's mesher, not a user file

## Open questions

- **Above 22300.** AutoCAD writes 22300 in its 2018-format files, the newest format, and no sample has a higher number. Whether a later AutoCAD writes a higher ASM number inside a 2018-format file, and what it adds, is not seen.
- **Subshell layout.** `acis.ts` says the subshell's layout is not confirmed and finds its faces by pointers. A file whose subshell holds faces Rodeo doesn't reach would lose them without a message.
- **reverse_v.** Commit notes say reverse_v doesn't turn a face over, based on one corpus file (TS1's planes); "No other corpus file has reverse_v". Whether it changes the outward normal in other files is not known.
- **The u interval of cones.** Every cone-surface file seen has `I I` for its u interval. A file with finite bounds would be read the same way, unchecked.
- **Unknown SAB tags.** Tags 0x16 and 0x18 and above are not in the tokenizer, so a file with them fails the whole body. Whether these tags are used by any version in the survey is not checked.
- **ASM variants.** Inventor and Fusion solids are ASM (`ASM BinaryFile4` or `8`). The signature is accepted here, but ASM's own records (its exact surfaces, its extra attributes) are read by cadmpeg in the `.ipt` and `.f3d` readers, and whether the DWG ASM blob reads all its records is not checked.
- **Scale.** The SAB header's scale (mm per unit) is read and dropped. A file in another unit is meshed in its own numbers.

## Next

1. Read the `spline` surface and curve subtypes into the model (`nurbs` kinds already exist in `brep.ts`, and `brepStep.ts` writes them), so spline faces (lofts, blends) come in. Moves the spline-surface and spline-curve lines from ⬜ to 🟡.
2. Read intcurve and its approximation to a curve the model can hold, so edges on intersection curves are meshed. Moves the intcurve line.
3. Find the subshell layout from a file that has one (the DWG samples), and replace the pointer search with the real record. Moves the subshell line to ✅ or 🟡 with the gap named.
4. Read the `ASM` records that Inventor and Fusion solids use (through a DWG ASM blob that has them), so the reader covers ASM as well as ACIS. Moves the ASM lines.
5. Support SAB tags 0x16 and 0x18 and above, after finding them in a version above 22300 or saying none exists in the samples. Moves the tags line.
6. Read the header's scale and apply it, so a file in another unit comes in at its size. Moves the header double line.
7. Read attributes that carry colour (and the names of faces) into the model, starting with the attribute records the pointer skips. Moves the attribute line from 🟠.
8. Write the elliptical cone as a STEP surface (B-spline or SURFACE_OF_REVOLUTION), so those faces are meshed. Moves the elliptical-cone line.
