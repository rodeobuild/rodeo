# Inventor part (.ipt)

An Inventor part holds one part's model: its ASM (ACIS-based, Autodesk ShapeManager) B-rep in SAB form, its feature history and sketches, its parameters and its appearance. Autodesk publishes no specification. The file is an OLE2 compound file (CFB) with an `RSeStorage` tree: `RSeDb` (the database header and its schema number), `RSeSegInfo` and `RSeDbRevisionInfo`, and pairs of metadata and bulk streams named `M<token>` and `B<token>`. Rodeo reads an `.ipt` by handing the file to cadmpeg's `inventor` module (WebAssembly, Apache-2.0), which decodes the RSe database and the ASM body and writes a STEP file that `readStep` reads. Inventor assemblies (`.iam`) are refused, with a message to export STEP.

| | |
|---|---|
| Kind | program |
| Extensions | `.ipt` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#inventor-part-ipt) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; the RSe layouts are cadmpeg's (cadmpeg's `inventor.md`, CC-BY-4.0, not vendored here) and the survey's monozukuri-ai/inventor-kit notes |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); the loaders are `web/src/app/cadmpegLoaders.ts`; read: `web/packages/mcad/src/read.ts` (`readNative`, `MODULES.inventor`, `WASM.inventor`), `web/packages/step/src/read.ts` (`readStep`); the module `web/vendor/cadmpeg/inventor/` (`cadmpeg.js`, `cadmpeg.d.ts`, `cadmpeg_bg.wasm`); the build `web/scripts/cadmpeg-wasm.sh`; write: none |
| Checks | `web/src/import/native.check.ts` (the reader, title, warnings and level, plus the corpus of every public Inventor part it finds) |
| References | open-source survey (`mcad-native`, Inventor entry): [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0; `inventor.md`, RSe schema 31, segment majors 15 to 31), [monozukuri-ai/inventor-kit](https://github.com/monozukuri-ai/inventor-kit) (Rust with Python API; the ordered feature tree and `.iam` placements; licence reported as Other, facts only), [jmplonka/InventorLoader](https://github.com/jmplonka/InventorLoader) (Python, GPL-2.0, facts only; the RSe stream names and ACIS SAT and SAB), [TWiesendanger/ExtrabbitCode.Inventor.MetaReader](https://github.com/TWiesendanger/ExtrabbitCode.Inventor.MetaReader) (C#, MIT; title, part number and author for the file-info panel) |
| Test files | public: the Inventor parts `native.check.ts` runs through the reader (public corpus; the survey names the solidcraft Inventor import tests, licence per repo) |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Inventor (VERSIONS.md row) | `RSeStorage` in the OLE2 file | VERSIONS.md has one row for all Inventor parts: import 🟡, export ⬜ ("which years is not measured") | 🟡 read through cadmpeg; the years are not measured |
| RSe database schema 31 | `RSeDb` header: 16-byte identifier, `u32` schema 31, 8-byte creation-version tuple, 8-byte save-version tuple (revision, minor, major, five state bytes); metadata stream begins `RSe Meta Stream Version 8` | the current registry grammar; earlier schemas not in the survey | 🟡 read by cadmpeg (the survey's current schema) |
| Segment majors 15 to 31 (ACIS kernel SAB 22000 to 23200) | segment major in the RSe segment header; kernel bytes begin `ASM BinaryFile4` or `ASM BinaryFile8` | majors 15 to 22 use a 17-byte footer, 23 and up an 18-byte footer (cadmpeg's rule) | 🟡 read by cadmpeg; per-major coverage not measured here |
| Inventor 2026 saves | the reserved `u32` in the occurrence table is 0 before 2026 and 0 or 1 from 2026 (assemblies) | the occurrence table's reserved field | ⬜ only for `.iam`, which Rodeo refuses |

## Ledger

Every part of an Inventor part file, from the outside in. Rodeo never parses the RSe database or the ASM body: cadmpeg does, and the lines say what reaches Rodeo. 🟡 is the body read through to triangles; ⬜ is nothing read.

### Container and RSe database

Code: `web/vendor/cadmpeg/inventor/cadmpeg.d.ts`, `web/packages/mcad/src/read.ts`

- [ ] 🟡 **OLE2 compound file and `RSeStorage`** — all — Rodeo: reads (through cadmpeg) — the storage tree the part is held in; cadmpeg detects the format from the bytes
- [ ] 🟡 **`RSeDb` header (identifier, schema 31, creation and save version tuples)** — schema 31 — Rodeo: reads (through cadmpeg) — the save version and schema decide which segment layout applies; Rodeo keeps none of the values
- [ ] 🟡 **`RSeSegInfo` and segment headers (majors, footers)** — majors 15 to 31 — Rodeo: reads (through cadmpeg) — the 17-byte footer (majors 15 to 22) and the 18-byte footer (23 and up); the survey's cadmpeg rule
- [ ] 🟡 **`RSeDbRevisionInfo`** — all — Rodeo: reads (through cadmpeg) — the revision the part was saved at; not kept
- [ ] 🟡 **`M<token>` metadata and `B<token>` bulk stream pairs** — all — Rodeo: reads (through cadmpeg) — the bulk stream holds the ASM body; the pair's metadata gives its size and kind
- [ ] ⬜ **`RSe Meta Stream Version 8` (the metadata stream's records)** — all — Rodeo: — the metadata stream is not read by Rodeo; the survey's TWiesendanger reader gives title, part number and author from the container
- [ ] ⬜ **Preview and thumbnail streams** — all — Rodeo: — not read

### Body (ASM, SAB form)

Code: `web/packages/mcad/src/read.ts`, `web/packages/step/src/read.ts`

- [ ] 🟡 **ASM kernel bytes (`ASM BinaryFile4` or `ASM BinaryFile8`, SAB)** — kernel SAB 22000 to 23200 — Rodeo: reads (through cadmpeg) — cadmpeg reads the body and writes it as STEP; the ACIS SAB reader in `web/packages/acis/src/read.ts` is a different reader (for DWG and DXF solids) and is not used for `.ipt`
- [ ] 🟡 **ASM body as STEP (cadmpeg's `to_step`)** — all — Rodeo: reads — the STEP is read by OpenCascade (see step.md); the part is titled "Name (Inventor part)"
- [ ] 🟡 **Warnings and support level** — all — Rodeo: reads (through cadmpeg) — cadmpeg's warnings and level come back with the model; the survey gives the `.ipt` level as L3 (for `.ipt` and `.iam`, cadmpeg's readme)
- [ ] ⬜ **Body colours and appearances** — all — Rodeo: — not read; the part comes in as its geometry, coloured only where the STEP keeps colour
- [ ] ⬜ **Multi-body parts** — all — Rodeo: — the bodies of one part are read as the STEP cadmpeg writes them (not checked per part)

### Feature history and sketches

- [ ] ⬜ **Feature history (features, their order, parameters, suppression)** — all — Rodeo: — not read. The survey's inventor-kit gives the ordered feature tree (`--history`) and is a reference
- [ ] ⬜ **Sketches (entities, constraints, dimensions)** — all — Rodeo: — not read
- [ ] ⬜ **Parameters (user and model parameters, equations)** — all — Rodeo: — not read
- [ ] ⬜ **Work features (planes, axes, points)** — all — Rodeo: — not read
- [ ] ⬜ **Derived parts and iFeatures** — all — Rodeo: — not read

### Assembly and drawing (not from the part file)

- [ ] ⬜ **`.iam` assemblies (UFRx schema 12 and 15; occurrences, placements, constraints)** — schema 12 and 15 — Rodeo: — refused: "export STEP" (`native.ts`). The survey's cadmpeg row gives the `.iam` at L3; inventor-kit reads the placements
- [ ] ⬜ **`.idw` drawings (sheets, views)** — all — Rodeo: — not read
- [ ] ⬜ **`.ipn` presentations (exploded views, animations)** — all — Rodeo: — not read; the survey gives no format notes

### PMI and properties

- [ ] ⬜ **Properties (title, part number, author, material, custom)** — all — Rodeo: — not read (TWiesendanger's reader gives them, MIT)
- [ ] ⬜ **PMI and annotations** — all — Rodeo: — not read

## Open questions

- **Years.** VERSIONS.md says "which years is not measured". The survey gives the schema and majors, not the Inventor years they belong to (the `.iam` occurrence table changes in 2026).
- **Level.** The survey gives L3 for `.ipt` and `.iam` in cadmpeg's readme. How much of a part cadmpeg reads at L3 (the body, the feature tree, the sketches) is not recorded in Rodeo.
- **Footers.** The 17-byte and 18-byte segment footers depend on the segment major (cadmpeg's rule). Which majors the public corpus holds is not recorded.
- **ASM tags.** The ASM body uses the SAB tags of ACIS with extra ASM records. Rodeo's `acis.ts` accepts the `ASM BinaryFile` signature, but it reads `.ipt` through cadmpeg, so whether its record set matches is not checked here (see sat.md).
- **Interpretation of the body.** The body comes out through STEP as the planar, curved and spline faces cadmpeg gives. Whether cadmpeg refuses any ASM surface kinds is not recorded.

## Next

1. Record the Inventor years and their RSe schemas and majors from the public corpus, and fill the years note. Moves the version rows from 🟡 to ✅ where measured.
2. Read the ordered feature tree from `RSeDb` (the inventor-kit feature list is a reference), starting with extrude and revolve. Moves the feature-history line from ⬜.
3. Read the sketches of the first feature into entities with their constraints. Moves the sketch line.
4. Read the metadata stream's title, part number and author (as TWiesendanger's reader does) into the file-info panel. Moves the properties line from ⬜.
5. Read the `.iam` placements (inventor-kit's IAM reader) so the refused assembly can come in as groups. Moves the `.iam` line.
6. Read the appearance of each body from the metadata (colours on faces), since parts come in grey. Moves the appearance line.
