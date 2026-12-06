# IGES (.igs, .iges)

IGES, the Initial Graphics Exchange Specification, is the older neutral format for curves, surfaces and B-rep solids, a US standard (ANSI/US PRO, maintained by NIST per the survey; IGES 5.3, 1996, is the last version). A file is 80-column fixed-format ASCII in five sections: Start (comments), Global (units, tolerances, the writer), Directory Entry (two lines per entity: its type, its parameter pointer, its status, its level and colour), Parameter Data (the entities' values, comma-separated, ending with a semicolon), and Terminate (the count of lines in each section). Rodeo reads IGES through OpenCascade, as it reads STEP: the whole file goes to occt-import-js, which gives triangles. Rodeo writes IGES 5.3 itself for the 3D model, as Vectorworks does: solids as B-rep objects, the rest as trimmed surfaces.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.igs`, `.iges` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#iges-igs-iges) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; the sections and entities below are from `export/iges.ts` and the IGES 5.3 specification (published, cited by ixmilia/iges) |
| Rodeo code | read: `web/src/import/step.ts` (`readIges`), `web/src/import/occt.ts`; write: `web/src/export/iges.ts` |
| Checks | `web/src/export/iges.check.ts` (writer, sections, directory pointers, entities), `web/src/import/step.check.ts` (IGES two-object model read back, and Inventor 2019's 10 mm cube, an IGES 5.3 file occt-import-js ships in its package), `web/src/import/igesRead.check.ts` (Rodeo's own reader of the writer's entities, with its units and the solids read back; `IGES_SAMPLES` prints each public file's version, unit, entity census and OpenCascade's unit factor) |
| References | open-source survey (`kernels-neutral`, IGES entry): [cbernardo/libIGES](https://github.com/cbernardo/libIGES) (C++, IGES 5.3 reader and writer, LGPL-2.1, including form 15 of entity 406), [pyvista/pyiges](https://github.com/pyvista/pyiges) (Python reader, MIT), [ixmilia/iges](https://github.com/ixmilia/iges) (C#, MIT, with a sample-file index), [fougue/mayo](https://github.com/fougue/mayo) (BSD-2-Clause, IGES 5.3 through OCCT), OCCT TKDEIGES (LGPL-2.1); the IGES 5.3 specification from uspro.org (published) |
| Test files | public: the sample files indexed by ixmilia/iges (wiz-worx IGES classes 1 and 2); the two-object model the checks write themselves; Inventor 2019's `Cube 10x10.igs` (5.3) from occt-import-js's test files, read by `step.check.ts`; pythonocc-core's `testfile.igs` (Rhino, 5.2) and `example_45_faces.iges` (OpenCascade 6.9, 5.3), read once by hand in the 2026-12-06 version sweep; the IGES 5.1 and 5.2 files found in the 2026-12-06 sweep: `iges/IGES-5.1/VM228-1.iges` (ansys/pymapdl, MIT, 59,373 bytes, version 9), `iges/IGES-5.1/tube_2.iges` (MOPT-UFSC/OpenPulse, GPL-3.0, 22,356 bytes, version 9, wireframe only; the same bytes are also at two other paths in that repo), `iges/IGES-5.2/cube.iges` (tytrusty/Shape-Matching-Element-Method, no licence stated, 8,181 bytes, version 10), `iges/IGES-5.2/cylinder.iges` (same repo, 12,312 bytes, version 10). No IGES 4.0 file was found in about 160 GitHub candidates (ixmilia/iges, pythonocc-core, pymapdl, OpenPulse, Shape-Matching-Element-Method) |
| Last swept | 2026-12-06 against `83a48810` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| IGES 4.0 | Global section version flag 6 | unknown: no file found in about 160 GitHub candidates | VERSIONS.md: import ❔ (untested), export ⬜. Ledger: ⬜ no file found |
| IGES 5.1 | Global section version flag 9 | unknown: no layout change found yet | VERSIONS.md: import ❔ (untested), export ⬜. Ledger: 🟠 two public files: `IGES-5.1/VM228-1.iges` (flag 6 with an empty unit name; census 322x50 126x32 102x8 142x4 128x2 144x2; OpenCascade reads it, its factor is not exact, see Open questions) and `IGES-5.1/tube_2.iges` (wireframe 110x31 124x8 100x8 116x7; OpenCascade refuses it with "no shapes could be read") |
| IGES 5.2 | Global section version flag 10 | unknown | VERSIONS.md: import 🟡, export ⬜. Ledger: 🟠 three public files read: `IGES-5.2/cube.iges` (406x7 128x6 314x2, unit flag 6 "M"; OpenCascade reads it at 1000 times its numbers, which is the metre); `IGES-5.2/cylinder.iges` (126x4 128x3 141x2 143x2 314x1 406x4, flag 2 MM; OpenCascade's factor 0.99, not exact because it has curves); and Rhino-2022's `testfile.igs` (flag 2 MM; read at 25.4, see Open questions). The Rhino file also reads to one flat part of 124 triangles, by hand |
| IGES 5.3 | Global section version flag 11 | the last version; form 15 of entity 406 (Name property) is the one the writer uses, which libIGES supports too (survey). Other 5.2 to 5.3 changes not checked here | VERSIONS.md: import ✅, export 🟡 (`5.3`, the default). Ledger: 🟡 written by `export/iges.ts`; read by OpenCascade, not checked per entity: Inventor 2019's cube in `step.check.ts`, OpenCascade 6.9's 45 faces by hand |

## Ledger

Every part of an IGES file, from the outside in. "Read" means Rodeo parses the part itself: it doesn't. Every import goes to OpenCascade, so the import lines are 🟠 (Rodeo passes the bytes on; contents OpenCascade's) unless a check shows a result. Writer lines are 🟡 where `iges.check.ts` reads the output back and the reading matches.

### Sections

Code: `web/src/export/iges.ts` (`start`, `global`, directory, parameter and Terminate lines), `web/src/import/step.ts` (`readIges`)

- [ ] 🟠 **Whole-file read** — all — Rodeo: reads (hands on) — `readIges` gives the whole file to OpenCascade; no batching. A file far past 25 MB can come in with shapes missing (the guide)
- [ ] 🟡 **Start section (S)** — all — Rodeo: writes — one line of comment text, printable ASCII (non-ASCII becomes `?`), at most 72 characters, `S` and a sequence number in columns 73 to 80
- [ ] 🟡 **Global section (G), parameters 1 to 25 as written** — all — Rodeo: writes — 1 `1H,` field delimiter, 2 `1H;` record delimiter, 3 file title (Hollerith), 4 file name, 5 system ID `Rodeo`, 6 preprocessor `Rodeo IGES 5.3`, 7 integer bits 32, 8 single magnitude 38, 9 single significance 6, 10 double magnitude 308, 11 double significance 15, 12 product receiver (title), 13 model scale 1.0, 14 unit flag 2 (millimetres), 15 unit name `2HMM`, 16 maximum line weight gradations 1, 17 maximum width 1.0, 18 time stamp, 19 minimum resolution 1.0E-4, 20 maximum coordinate (the model's largest extent), 21 author and 22 organisation (empty), 23 version 11, 24 drafting standard 0, 25 time of modification. Read: none by Rodeo (OpenCascade reads the unit flag)
- [ ] 🟠 **Global section fields Rodeo doesn't write** — all — Rodeo: — a file's own global values (its tolerance, drafting standard) are read by OpenCascade only. Units (parameters 14 and 15): OpenCascade applies a factor from the unit flag and name. Checked: a flag 1 file named IN is read at 25.4 mm a unit (`igesRead.check.ts`), `cube.iges` (flag 6, "M") at 1000. Not followed: Rhino-2022's `testfile.igs` (flag 2, "MM") is read at 25.4, and changing its flag or name did not change the factor; VM228-1 (flag 6, empty name) gives about 708. Open, see Open questions
- [ ] 🟡 **Directory Entry section (D), two lines per entity** — all — Rodeo: writes — line 1: type, parameter pointer (first parameter line), structure 0, line font 0, level (the layer's number), view 0, transform 0, label display 0, status number (`00000000` independent for solids and surfaces, `00010000` dependent for their curves and boundaries, `00000200` for definitions, `00010500` for a curve in a surface's parameter space); line 2: type, line weight 0, colour pointer, parameter line count, form, then the entity's name and sequence numbers. The directory pointers are checked against the parameter lines in `iges.check.ts`
- [ ] 🟡 **Parameter Data section (P), 64 columns and a back pointer** — all — Rodeo: writes — each entity's type then its parameters, comma-separated, ended by a semicolon, wrapped to 64 columns and numbered with the directory's pointer in columns 65 to 72. The first parameter is the type number (checked twice, once in the directory)
- [ ] 🟡 **Terminate section (T)** — all — Rodeo: writes — counts of S, G, D and P lines in columns 1 to 32 (checked by `iges.check.ts`)
- [ ] 🟡 **Hollerith strings (nH...)** — all — Rodeo: writes — `holl` truncates at 60 characters and turns non-printable characters into `?`
- [ ] ⬜ **Compressed and binary IGES forms** — all — Rodeo: — not written or read; some tools' compressed forms are not standard IGES

### Entities written (export)

Code: `web/src/export/iges.ts` (`polyline`, `patch`, `add` calls). The writer's solids use the shell-model entities (502 to 514, 186); its open bodies the trimmed-surface entities (142, 144, 128).

Read back by Rodeo's own reader (`web/src/import/igesRead.ts`, checked by `igesRead.check.ts`, no OpenCascade): the writer's 110, 126, 128, 142, 144, 186, 502, 504, 508, 510, 514, 314 and 406 form 15. The check reads each of them back from the writer's output and compares the solids' corners, names, colours and levels. It does not check the fields the writer never sets.

- [ ] 🟡 **110 Line** — all — Rodeo: writes — the edges of a solid's B-rep (start and end points), placed in a level as the face's object Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **126 Rational B-spline curve (as degree-1 polylines)** — all — Rodeo: writes — each face's outline, and each edge polyline: degree 1, knots 0 to k, weights 1.0, the closed flag set when the ends meet, the normal the face's normal. Only polylines, not curved splines Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **128 Rational B-spline surface (as a flat patch)** — all — Rodeo: writes — each face's bounding box as a planar patch: K1 and K2 1, M1 and M2 1 (degree 1 each way), PROP1 to PROP5 `0 0 1 0 0` (polynomial, open, not periodic); corners in model space; the patch's normal is the face's front Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **142 Curve on a parametric surface** — all — Rodeo: writes — each trimmed face's outline twice: in the patch's parameter space (status 00010500) and in model space; preference 2 (model space) Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **144 Trimmed surface** — all — Rodeo: writes — the patch, one outer boundary (the 142), N1 1, N2 0 (no holes); the meaning of N1 is not checked against the spec here. Named with a 406 form 15 when the object has a name, coloured with its 314 Read back by its own reader (`igesRead.ts`); N1 is read as the writer sets it, its meaning is still unverified.
- [ ] 🟡 **186 Manifold solid B-rep object** — all — Rodeo: writes — one closed body: shell pointer, orientation flag 1, no void shells (form 0); named (406 form 15) and coloured Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **502 Vertex list** — all — Rodeo: writes — form 1; count, then each vertex's x, y, z Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **504 Edge list** — all — Rodeo: writes — form 1; for each edge its curve (110), its start and end vertices, with their indices in the 502 Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **508 Loop** — all — Rodeo: writes — form 1; the loop's edges, each as an edge index in the 504 and a direction flag (1 when the loop runs the edge's start to end) Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **510 Face** — all — Rodeo: writes — form 1; surface (128 patch), outward orientation flags 1 and 1, the outer loop (508); a face whose colour differs from its body's takes its own 314 colour Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **514 Shell** — all — Rodeo: writes — form 1; face pointers each with orientation flag 1 Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **314 Colour definition** — all — Rodeo: writes — RGB as percentages, name as a Hollerith string (the colour's hex text); a colour is written once Read back by its own reader (`igesRead.ts`).
- [ ] 🟡 **406 Property, form 15 (Name)** — all — Rodeo: writes — the object's name on the 186 or 144 that is its body (the directory's property pointer) Read back by its own reader for form 15 (`igesRead.ts`); other forms are not read.
- [ ] ⬜ **Other 406 forms (drawing, units, level, view, name for a level...)** — all — Rodeo: — not written; levels are numbered, not named

### Entities Rodeo doesn't write (import, and what the IGES 5.3 spec lists)

Import of all of these goes to OpenCascade. The 🟠 lines say OpenCascade may read the type; Rodeo doesn't check which ones it reads.

- [ ] 🟠 **100 Circular arc** — all — Rodeo: reads (through OpenCascade) — not written; OpenCascade reads it, not checked per type
- [ ] ⬜ **102 Composite curve** — all — Rodeo: — listed in the spec; not written; not checked as read Seen in public files: VM228-1.iges (8) and example_45_faces.iges (90); OpenCascade reads them, not checked.
- [ ] ⬜ **104 Conic arc** — all — Rodeo: — listed in the spec; not written; not checked as read
- [ ] ⬜ **106 Copious data (linear and polyline forms, 11, 12, 63)** — all — Rodeo: — listed in the spec; not written; not checked as read
- [ ] ⬜ **108 Plane (analytic)** — all — Rodeo: — listed in the spec; not written (the writer uses 128 patches)
- [ ] 🟠 **112 Parametric spline curve** — all — Rodeo: reads (through OpenCascade) — not written; OpenCascade reads it, not checked
- [ ] ⬜ **114 Parametric spline surface** — all — Rodeo: — not written; not checked as read
- [ ] ⬜ **116 Point** — all — Rodeo: — not written; not checked as read Seen in tube_2.iges (7).
- [ ] ⬜ **118 Ruled surface** — all — Rodeo: — not written; not checked as read
- [ ] ⬜ **120 Surface of revolution** — all — Rodeo: — not written; not checked as read
- [ ] ⬜ **122 Tabulated cylinder** — all — Rodeo: — not written; not checked as read
- [ ] ⬜ **124 Transformation matrix** — all — Rodeo: — not written (the writer's directory transform pointer is 0); placement by the directory entry's transform not handled by Rodeo's writer Seen in tube_2.iges (8), a file OpenCascade refuses.
- [ ] ⬜ **130 Offset curve, 140 Offset surface** — all — Rodeo: — not written; not checked as read
- [ ] ⬜ **141 Boundary** — all — Rodeo: — listed in the brief and the spec; not written (the writer uses 142 with its own outline) Seen in cylinder.iges (2).
- [ ] ⬜ **143 Bounded surface** — all — Rodeo: — not written; not checked as read Seen in cylinder.iges (2).
- [ ] ⬜ **190 Plane surface, 192 Right circular cylinder, 194 Right circular cone, 196 Spherical surface, 198 Toroidal surface** — all — Rodeo: — the analytic surfaces; not written (curved surfaces are flat-faceted on export)
- [ ] ⬜ **202 Angular dimension, 206 Diameter dimension, 210 General label, 212 General note, 214 Leader, 216 Linear dimension, 218 Ordinate dimension** — all — Rodeo: — annotation; not written; not read by Rodeo (OpenCascade gives shapes, not annotation)
- [ ] ⬜ **302 Associativity definition, 304 Line font definition, 306 MACRO, 310 Text display template, 312 Text font definition, 316 Font definition** — all — Rodeo: — definitions; not written or read
- [ ] ⬜ **308 Subfigure definition, 408 Singular subfigure instance** — all — Rodeo: — the writer doesn't make subfigures (a repeated block is written out in full); not read
- [ ] ⬜ **402 Group** — all — Rodeo: — not written (levels replace groups in the writer); not read
- [ ] ⬜ **404 Drawing, 410 View, 412 Rectangular array, 414 Circular array** — all — Rodeo: — drawing and view entities; not written or read
- [ ] ⬜ **406 forms other than 15** — all — Rodeo: — 1 (drawing), 2 (units), 5 (level name), 8 (sheet) and the rest not written or read. Not verified: the spec is not reachable here and libIGES only supports form 15. cube.iges (7) and cylinder.iges (4) hold 406 entities whose forms are not checked
- [ ] 🟠 **502, 504, 508, 510, 514 read on import** — all — Rodeo: reads (through OpenCascade) — the writer's own B-rep objects; OpenCascade's reading of them is what the round-trip check depends on Rodeo's own reader reads them back from its writer's output (`igesRead.check.ts`).
- [ ] ⬜ **516 Vertex, 518 Edge, 520 Loop, 522 Face, 528 Shell (the older B-rep forms 502 to 514 superseded)** — all — Rodeo: — not written or read; listed in the spec
- [ ] ⬜ **Solids with voids (186 forms other than 0, void shells)** — all — Rodeo: — not written; not checked as read

## Open questions

- **Trimmed surface field N1.** The writer sets 144's N1 to 1 and N2 to 0. The spec's meaning of N1 is not checked here (libIGES reads it, its source is LGPL reference only), and no other program has opened the file yet.
- **Directory status numbers.** `iges.ts` names its status constants (`00000000`, `00010000`, `00000200`, `00010500`) by role; the status-number fields (blank status, subordinate, entity use, hierarchy) are not checked digit by digit against the spec.
- **Import of 4.0, 5.1 and 5.2.** 4.0: no file found in about 160 GitHub candidates. 5.1: VM228-1.iges is read by OpenCascade and tube_2.iges is refused (wireframe only, no surface or solid). 5.2: cube.iges and cylinder.iges are read, Rhino's testfile.igs too; nothing is compared against a second reader. Nothing in the code is written for any of them; OpenCascade reads them as it reads 5.3.
- **Units that don't follow the flag.** OpenCascade gives a factor from the unit flag and name: a flag 1 file named IN reads at 25.4 mm a unit, and cube.iges (flag 6, "M") at 1000. Two files don't match what the flag says: Rhino-2022's testfile.igs (flag 2, "MM") reads at 25.4, and changing its flag or name left the result the same; VM228-1 (flag 6, empty name) gives about 708 on approximate geometry. Not explained. Rodeo takes the factor OpenCascade gives, so an IGES file whose unit is read wrong comes in at the wrong size.
- **Import tick.** VERSIONS.md gives IGES 5.3 import ✅; the ledger keeps the import lines at 🟠 because Rodeo doesn't check which entity types OpenCascade reads.
- **Levels.** Layers become levels numbered in order, with no name; the export guide says so. Whether a numbered level is enough for a CAD program to show the layer is untested.
- **Colours on import.** OpenCascade gives face colours from 314 references; how it maps a colour given on a directory entry rather than on the entity is not checked. Its colours are in linear light, as for STEP, and `readIges` encodes them back to sRGB (`step.ts`); this was checked by hand on a grey and a brown file, not in a committed check.
- **Hollerith names longer than 60 characters** are truncated by `holl` in the writer, with no note in the file.

## Next

1. Units that don't follow the flag: find out why OpenCascade reads Rhino-2022's testfile.igs (flag 2, MM) at 25.4 and VM228-1 at about 708. Moves the Global units line from 🟠.
2. Write circular arcs (100) and the analytic surfaces (190, 192, 194, 196, 198) for curved faces, instead of flat facets. Moves the writer's curve gap and the 190 to 198 lines.
3. Find an IGES 4.0 file (none in about 160 candidates) and compare the 5.1 and 5.2 files' counts with a second reader. Moves the three older version rows.
4. Read 406 forms 1, 2, 5 and 8 (drawing, units, level names, sheet), once the spec's form layouts are reachable, so levels keep their names on import. Moves the 406 forms line.
5. Write subfigures (308, 408) for repeated blocks, instead of writing each copy out in full. Moves the 308 and 408 lines.
6. Read annotations (2xx: dimensions, notes, leaders) as text if they come with a file, starting with 212 and 214. Moves the annotation lines.
7. Group entities (402) on import, so a file's assemblies come in as groups. Moves the 402 line.
