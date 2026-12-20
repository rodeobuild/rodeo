# AVEVA RVM plant model (.rvm, with its .att)

AVEVA's plant model: PDMS, E3D and AVEVA Review write a `.rvm` as a binary tree of groups, each holding primitives (boxes, pyramids, tori, dishes, snouts, cylinders, spheres, lines and facet groups) with a matrix and a bounding box, each primitive's shape given by a few numbers. A companion `.att` is text: for each group, its attributes (`NEW name`, `KEY := value` lines, `END`). The layout is closed, but cdyk/rvmparser (MIT) documents it in source, and Equinor's Huldra platform model (public, under its own open-data licence) is the reference set. A `.rev` (AVEVA Review's own file) is not read here.

| | |
|---|---|
| Kind | mesh |
| Extensions | `.rvm` (read); `.att` (read beside an `.rvm` of the same name, picked or dropped with it, not on its own); `.rev` (not read, see the Open questions) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#aveva-rvm) has the import tick for every version (the rows are read from the file's HEAD version and MODL) |
| Byte notes | this page: the chunk tables in the ledger, checked against the public Huldra files below |
| Rodeo code | the package `@rodeo.build/rvm` ([web/packages/rvm](../../web/packages/rvm)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). read: `web/packages/rvm/src/read.ts` (`readRvm(bytes, name, att?)`), with `parseRvmAtt` for the `.att` text; opened by File › Open, File › Import › Import AVEVA RVM…, a drop and the converter (`app/meshImport.ts`, `convert/read.ts`), the `.att` taken when it is picked or dropped with its `.rvm`, each group's attributes put on its own parts as the `AVEVA attributes` set in Object Info (checked in the browser with WD1-PSUP.RVM and a two-line .att naming one of its groups); write: none; also in Rust (`web/packages/rvm/rust`, step for step, built to `rvm.wasm`, 2026-12-09), which the editor and the converter fetch the first time an RVM file is read: readRvm and parseRvmAtt go through it |
| Checks | `web/packages/rvm/src/rvm.check.ts`: builds RVM bytes in code, one primitive of each kind under a rigid matrix (bounds, area, volume and outward faces, against exact formulas), a facet group with a hole and a concave polygon, groups, names, material colours, transparency, the `.att`, and the refusals; with `RVM_SAMPLES` set to a folder, every `.rvm` there (with its `.att`) prints a row; `web/packages/rvm/src/rvmWasm.check.ts` (2026-12-09): `rvm.wasm` against read.ts, the same model, attributes or error to the bit, on the check's files, 3,000 made-up models whole, cut and changed, 800 made-up .att texts, one with a `__proto__` attribute, the public samples (the biggest, 24.7 MB: read.ts 387 ms, rvm.wasm 280 ms) and an 11.5 MB file of 100,000 primitives (read.ts 5.4 s, rvm.wasm 2.6 s; most of the module's time is handing 7 million triangles across) |
| References | cdyk/rvmparser, MIT (`src/ParserRVM.cpp` for the chunks, `src/TriangulationFactory.cpp` for each primitive's shape and parameters, `src/ParserAtt.cpp` for the attribute text, `src/Colorizer.cpp` for the colour table): read for the layouts and formulas, no code copied; Equinor's Huldra licence (`huldra/equinor-open-data-licence-huldra.pdf` in the samples) |
| Test files | public, under `version-samples/rvm/` (see its `SOURCES.tsv`): Equinor's Huldra `WD1-PSUP.RVM` (equinor/rvmsharp, MIT repo) and `HE-STRU.RVM` (vegarringdal/rvm_parser_glb; the Huldra licence); Aspose.3D's `att-test.rvm` (a text RVM, refused) and `att-test.att` (MIT) |
| Last swept | 2026-12-07 against `b0cff1c6`. In the browser: WD1-PSUP.RVM opens as 2,185 meshes, 74,688 faces and 129 3D polygons, HE-STRU.RVM as 7,036 meshes, 542,325 faces and 3,706 3D polygons (about 20 s), the platform whole and in its material colour; the text att-test.rvm is refused saying it is a text RVM |

## Versions

How each form is told apart and what changed. HEAD's version is the u32 after its chunk header; the Huldra files are all version 2.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| HEAD 2, MODL 1, CNTB and CNTE 2, PRIM 1 | `HEAD` with version 2 | HEAD has an encoding string after its user (`Unicode UTF-8`); groups have no transparency bytes; primitives have version 1 | ✅ read: `WD1-PSUP.RVM` (4,084 groups, 2,757 primitives) and `HE-STRU.RVM` (15,759 groups, 13,078 primitives) walk to their `END:` with every offset as stated |
| HEAD 1 | `HEAD` with version 1 | no encoding string (its names are read as UTF-8 all the same) | 🟡 read by rvmparser's layout; no public file of this version found |
| CNTB 3 and up | CNTB version 3 or more | four bytes after the material: a transparency (0 to 100), a byte rvmparser saw as 2, then zeros | 🟡 read by rvmparser's rule (transparency to opacity); no public file of this version found |
| Text RVM | `HEAD` then text lines (`1`, `Aspose.3D 19.1.2`, `CNTB`, `PRIM`, `END:` ...) | a text writer's form of the same tree, not AVEVA's binary layout | ⬜ refused by name (`att-test.rvm`) |
| `.att` text | `CADC_Attributes_File v1.0` on its first line | the attribute groups; a header group `Header Information` | ✅ read: the header line skipped, `NEW`/`END`, `KEY := value`, `&end&` separators (`att-test.att`) |

## Ledger

Code: `web/packages/rvm/src/read.ts`

### Chunks and the file

- [x] ✅ **Chunk id** — all — Rodeo: reads — four letters, each stored after three zero bytes; a non-zero byte refuses the file as not an RVM
- [x] ✅ **Chunk offset** — all — Rodeo: reads, checks — the offset of the next chunk; the body must end exactly there or the file is refused with both offsets. Holds for every chunk of both Huldra files
- [ ] 🟠 **Chunk value word** — all — Rodeo: — — the second word after the offset is 1 in every chunk of the two Huldra files (HEAD, MODL, CNTB, CNTE, PRIM, END:); its meaning is not known
- [x] ✅ **HEAD: version, info, note, date, user** — 1, 2 — Rodeo: reads, not kept — info `AVEVA Everything3D Design Mk2.1.0.25…`, note `Level 1 to 6`, date, and user (`f_pdmsbatch@WS3208` in both Huldra files)
- [x] ✅ **HEAD encoding** — 2 and up — Rodeo: reads — `Unicode UTF-8` in both files; the names are decoded as UTF-8
- [x] ✅ **MODL: version, project, name** — 1 — Rodeo: reads, not kept — project `HDA`, name `/HDA` in both Huldra files
- [x] ✅ **END:** — all — Rodeo: reads — its version word, then the reader stops (the zero padding after it, in the Huldra files, is ignored); a file with no END: is read with a warning
- [ ] 🟡 **COLR (colour table entry)** — all seen by rvmparser — Rodeo: reads, not applied — colour kind, colour index and RGB; no public sample has one; a warning says how many were read

### Groups

- [x] ✅ **CNTB name** — 2 — Rodeo: reads, tree group name, .att match — `/HE-STRU`, `/WD1-PSUP` and their nested names
- [ ] 🟡 **CNTB reference point (three floats)** — 2 — Rodeo: — (read, skipped) — rvmparser multiplies these by 0.001 and calls them a reference point the transforms are not relative to; the primitives' matrices in the samples already carry the placement, so the reader does not use them
- [ ] 🟡 **CNTB material → colour** — 2 — Rodeo: reads — material 0 or an unknown number takes the parent's colour (warned once); the names and RGB values are rvmparser's table; WD1-PSUP's material 13 (Grey), HE-STRU's 251 (SandyBrown); AVEVA's own table not checked
- [ ] 🟡 **CNTB transparency (version 3 and up)** — 3 and up — Rodeo: reads, applies as part opacity, inherited by children — read by rvmparser's rule; no public file, so the bytes after it are not checked
- [x] ✅ **CNTE** — all — Rodeo: reads — its version word and its offset, checked
- [ ] 🟠 **CNTE outside any group** — seen by rvmparser on an AVEVA Marine HullDesign file — Rodeo: skips, warns — not in any public sample here

### Primitives

- [x] ✅ **PRIM version and kind** — PRIM 1 — Rodeo: reads — version 1 in every sample; kinds 1 to 11 are the layout, anything else refuses the file (as rvmparser does); kinds seen: 1, 2, 3, 4, 6, 8, 10, 11 in the samples
- [x] ✅ **Matrix (3 by 4, twelve floats)** — all — Rodeo: reads, applies to every vertex and to lines — the first three floats are the x axis's image, then y, z and the origin. Every primitive of both Huldra files scales by 0.001, so their world is metres (`frame.mm` 1000; the platform spans about 33 by 18 by 24 metres); a file whose first primitive scales by 1 is read as millimetres. The faces' bounds equal the union of each primitive's own bounding box transformed by its matrix, on both files
- [ ] 🟡 **Bounding box (six floats)** — all — Rodeo: — — read and not used; the transformed boxes agree with the faces (above), so a later culling pass could use them
- [x] ✅ **Box (kind 2)** — 3 numbers (lengths) — Rodeo: reads — `WD1-PSUP.RVM` 936, `HE-STRU.RVM` 37; area, volume and bounds checked; a zero-area box is counted as skipped
- [x] ✅ **Pyramid (kind 1)** — 7 numbers (bottom x, y, top x, y, offset x, y, height) — Rodeo: reads — `WD1-PSUP.RVM` 472; the frustum's area checked exactly; offsets checked only in the synthetic file
- [x] ✅ **Rectangular torus (kind 3)** — 4 numbers (inner, outer, height, angle) — Rodeo: reads — `WD1-PSUP.RVM` 262; swept area within 0.05% of the exact value; a full turn has no caps and is closed
- [x] ✅ **Circular torus (kind 4)** — 3 numbers (offset, radius, angle) — Rodeo: reads — `HE-STRU.RVM` 29; half-turn area (with caps) and full-turn area and volume checked
- [ ] 🟡 **Elliptical dish (kind 5)** — 2 numbers (base radius, height) — Rodeo: reads — no public sample has one; area checked against the exact half ellipsoid within 1% (synthetic)
- [ ] 🟡 **Spherical dish (kind 6)** — 2 numbers (base radius, height) — Rodeo: reads — `HE-STRU.RVM` 16 (base and height both 38); area checked against the exact spherical cap within 1% (synthetic); the rim is left open, as rvmparser leaves it
- [ ] 🟡 **Snout (kind 7)** — 9 numbers (two radii, height, offsets, two shears at each end) — Rodeo: reads — area and volume checked with no offset or shear (synthetic); the shears and offsets are unchecked on real geometry
- [x] ✅ **Cylinder (kind 8)** — 2 numbers (radius, height) — Rodeo: reads — `HE-STRU.RVM` 281, `WD1-PSUP.RVM` 624 (pipes up to 19 mm radius and 1,368 mm long); area and volume checked
- [ ] 🟡 **Sphere (kind 9)** — 1 number (diameter) — Rodeo: reads — area and volume checked (synthetic); no public sample has one
- [x] ✅ **Line (kind 10)** — 2 numbers (a, b along the local x axis) — Rodeo: reads, as tree lines from (a, 0, 0) to (b, 0, 0) through the matrix — `WD1-PSUP.RVM` 129, `HE-STRU.RVM` 3,706; no faces; the endpoints checked (synthetic)
- [ ] 🟡 **Facet group (kind 11)** — polygon count; each polygon's contour count; each contour's vertex count, then (x, y, z) and a normal per vertex — Rodeo: reads; polygons triangulated (a fan, or earcut with holes), turned to the polygon's own winding; the normals are read and not used — `WD1-PSUP.RVM` 3,209 polygons (18 with holes), `HE-STRU.RVM` 156,592 (3,371 with holes). Each polygon's triangles agree with its area (outer contour minus holes) to 0.1% except nine, all four-sided and probably self-crossing, which differ by up to 7.6%; the total over the file agrees to 1e-8 relative
- [ ] 🟡 **OBST and INSU (kinds 1 to 11 with a transparency byte)** — all kinds — Rodeo: reads (transparency as part opacity; 100 or more is counted as fully transparent and left out) — read by rvmparser's rule; no public sample has one
- [ ] 🟠 **Primitive kinds 0 and 12 and up** — — Rodeo: refuses the file — the layout has no size for them, so the reader cannot go on

### Attribute file (.att)

- [x] ✅ **Header line** — all — Rodeo: skips the first line (`CADC_Attributes_File v1.0 , start: NEW , end: END , name_end: := , sep: &end&`)
- [x] ✅ **NEW … END groups** — all — Rodeo: reads; a repeated name's attributes merge; `NEW Header Information` is not attached to any group
- [x] ✅ **KEY := value, several per line after `&end&`** — all — Rodeo: reads, trims, strips one pair of single quotes, keeps colons in a key (`:MATERIAL:`)
- [ ] 🟡 **Group name → RVM group** — all — Rodeo: attaches each group's attributes as `attributes` on the tree group of the same name; a warning counts .att groups matching none. Checked on synthetic files only: no public binary RVM with its .att was found under a licence (the `happyrust/gen-model` test pair `C-IY-1R330-B` has no licence)

### Text RVM

- [ ] ⬜ **Text RVM (Aspose.3D's writer)** — `att-test.rvm` — Rodeo: refuses by name — a `HEAD` then numbers and names one per line, `CNTB`, `PRIM`, `END:`; not AVEVA's binary layout, not read

## Open questions

- **Units.** The file was expected to be in millimetres. The primitives' numbers are millimetres, but the matrices of both Huldra files scale by 0.001, so the world is metres (the platform spans about 33 by 18 by 24 metres). The reader keeps the world as the matrix gives it and sets the frame to 1000 millimetres a unit. A file whose matrices scale by 1 is read as millimetres. Whether other exporters write the same 0.001 scale is not known.
- **The colour table.** Material numbers 1 to 64 and 206 to 255 map to names and RGB values as rvmparser's Colorizer gives them. Whether those values are AVEVA's standard table, or a table rvmparser reconstructed, is not known. Both Huldra files use one material each.
- **COLR.** Colour table entries are read and not applied. What they override (their colour kind and index) is not known.
- **HEAD version 1 and CNTB version 3.** Read by rvmparser's rules and not seen in any file. The four bytes after a version 3 group's material are read as transparency, a second byte of 2 and zeros, following rvmparser's own comment; the meaning of that 2 is unknown.
- **The value word.** Every chunk's second word after its offset is 1. Nothing says what it is.
- **Facet group quads.** Nine of 156,592 polygons in `HE-STRU.RVM` are four-sided and (most likely) self-crossing; their triangles cover up to 7.6% more or less than the polygon's own area. The reader triangulates them as the fan or earcut gives, not rvmparser's least-folding diagonal.
- **`.rev`.** AVEVA Review's file is not read: no layout is known here and no public sample was found.
- **Attribute matching on real files.** The .att groups are matched to RVM groups by name, as rvmparser does, but no public binary RVM with its .att has been read.
- **Dish ring count (a reader fix, 2026-12-09).** An elliptical dish, and a sphere, is made of floor(height over radius x segments x arc / 2 pi) rings, which read.ts left unbounded: a corrupt height ran the reader out of memory. Both readers now cap it at 720 rings (MAX_SAMPLES, the most samples a ring takes) and treat a non-finite count as zero. A sphere has at most 360 rings (one over about 30 m across), so no sphere changes, and a dish only past twice as tall as wide at the largest sizes; the public samples reach 5 rings. Whether a real dish ever needs more than 720 is not known. A ring with no points (a corrupt radius gives one) now makes no triangles in both readers: before, read.ts read `undefined` points from it and the Rust panicked on a remainder by zero.
- **A `__proto__` attribute (a reader fix).** read.ts dropped an .att key named `__proto__` silently (a plain assignment to it does nothing); both readers now keep it as an own key. Whether AVEVA writes such a key is not known.

## Next

1. Find a licensed public RVM with a version 3 group, an OBST or INSU, a snout, a sphere or an elliptical dish, and with its `.att`. The `happyrust/gen-model` test folder (`test_data/rvm/`: a dozen RVMs, and `C-IY-1R330-B.att` beside `C-IY-1R330-B.rvm`) has them, but it has no licence; ask the authors before taking it.
2. Compare the colour table with an AVEVA-made picture of a Huldra model (the material colours of an AVEVA export) before calling 🟡 colours ✅.
3. Read the Aspose text form (the `att-test.rvm` layout) or leave it refused and say so in the error.
4. Decide what `.rev` is and whether it is worth a page.
