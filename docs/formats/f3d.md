# Fusion (.f3d)

A Fusion design is a ZIP archive. Its members hold the design's modules (Manifest.dat, Properties.dat, the Breps.BlobParts, Design1/BulkStream.dat and MetaStream.dat payloads), the ASM (ACIS-based) B-rep bodies, the timeline of features, sketches, components and appearances. Autodesk publishes no specification. Members are stored, deflated, or zstd-compressed (ZIP method 93); the current files use zstd, and older ones deflate only. A `.f3z` package holds several linked `.f3d` documents with XREF and DERIVED references. Rodeo reads an `.f3d` by handing the file to cadmpeg's `f3d` module (WebAssembly, Apache-2.0, support level L5 in its readme per the survey), which decodes the ASM bodies and writes a STEP file that `readStep` reads.

| | |
|---|---|
| Kind | program |
| Extensions | `.f3d` (`.f3z` packages are not read) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#fusion-f3d) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; cadmpeg's `docs/formats/f3d.md` (CC-BY-4.0, not vendored here) and the survey's readers |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); the loaders are `web/src/app/cadmpegLoaders.ts`; read: `web/packages/mcad/src/read.ts` (`readNative`, `MODULES.f3d`, `WASM.f3d`), `web/packages/step/src/read.ts`; the module `web/vendor/cadmpeg/f3d/` (`cadmpeg.js`, `cadmpeg.d.ts`, `cadmpeg_bg.wasm`, the largest part reader, 48 MB and 11 MB to download, built from cadmpeg 4d75f541); the build `web/scripts/cadmpeg-wasm.sh`; write: none |
| Checks | `web/src/import/native.check.ts` (the reader, plus the corpus of every public Fusion part it finds) |
| References | open-source survey (`mcad-native`, Fusion entry): [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0; `f3d.md`, the payload table), [AlexSabaka/ezf3d](https://github.com/AlexSabaka/ezf3d) (Python, MIT, alpha; the ASM body walk and an edge-to-curve check), [monozukuri-ai/buildf3d](https://github.com/monozukuri-ai/buildf3d) (Rust with Python API, MIT; ZIP member CRC checks, appearances and canvases), [Bake-Ware/fission](https://github.com/Bake-Ware/fission) (Rust; replays a timeline into features; no licence, facts only), [halfn0rmal/fission540](https://github.com/halfn0rmal/fission540) (Python, GPL-3.0; stops at components) |
| Test files | public: the Fusion designs `native.check.ts` runs through the reader (the public corpus; ezf3d's four designs are the author's) |
| Last swept | 2026-12-27: 295 public files through cadmpeg 4d75f541 against the module before (98f2ce90): none refused where 5 were, bodies no longer joined twice, more parts of a design, bodies named, 12.9 s down to 5.7 s for the lot |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Fusion 360 (VERSIONS.md row) | ZIP with a `Manifest.dat` and `Properties.dat` | VERSIONS.md has one row: import 🟡, export ⬜ | 🟡 read through cadmpeg |
| Fusion designs with zstd entries (current) | ZIP entries with method 93 (zstd); `Manifest.dat` holds `{module: schema_version}`; `Properties.dat` holds JSON with `version`, `type` (`assembly-design` or `part-design`) and `subtype` | the current compression; the switch year is not stated in the survey | 🟡 read through cadmpeg; the version of each module is not recorded by Rodeo |
| Fusion designs with deflate-only entries (older) | ZIP members of method 8 (deflate) only (survey, from ezf3d's notes) | the older ZIP members | ⬜ not measured for cadmpeg; the survey's note on InventorLoader (it fails on current files) is unclear about which files predate the switch |
| `.f3z` package | root document identified in the package; XREF and DERIVED reference records | several linked documents in one file | ⬜ not read; `.f3z` is refused by the name check |

## Ledger

Every part of an `.f3d` file, from the outside in. Rodeo never opens the ZIP itself: cadmpeg does, and the lines say what reaches Rodeo. 🟡 is the body read through to triangles; ⬜ is nothing read.

### Archive and manifest

Code: `web/vendor/cadmpeg/f3d/cadmpeg.d.ts`, `web/packages/mcad/src/read.ts`

- [ ] 🟡 **ZIP central directory and members** — all — Rodeo: reads (through cadmpeg) — the members are read by name; stored, deflate (method 8) and zstd (method 93) are decoded
- [ ] 🟡 **CRC of each member** — all — Rodeo: — checked by cadmpeg or not, not recorded; the survey's buildf3d checks every member's CRC (a test pattern for Rodeo)
- [ ] 🟡 **`Manifest.dat` (module name to schema version)** — all — Rodeo: reads (through cadmpeg) — the module list cadmpeg uses to choose its reader; Rodeo keeps none of it
- [ ] 🟡 **`Properties.dat` (JSON: version, design type, subtype)** — all — Rodeo: reads (through cadmpeg) — the design's type tells assembly-design from part-design; Rodeo doesn't keep the type
- [ ] ⬜ **`.f3z` packages (XREF and DERIVED references, the root document)** — all — Rodeo: — refused by the name check; the linked documents are not followed
- [ ] ⬜ **Other members (thumbnails, metadata JSON, preview)** — all — Rodeo: — not read

### Bodies (ASM)

Code: `web/packages/mcad/src/read.ts`, `web/packages/step/src/read.ts`

- [ ] 🟡 **Breps.BlobParts (the ASM bodies)** — all — Rodeo: reads (through cadmpeg) — the bodies, written out as STEP and read by OpenCascade (see step.md); the part is titled "Name (Fusion 360 part)"
- [ ] 🟡 **Design1/BulkStream.dat and MetaStream.dat (the payloads the bodies sit in)** — all — Rodeo: reads (through cadmpeg) — the survey's payload table (cadmpeg's `f3d.md`); the bulk and meta records are read inside cadmpeg
- [ ] 🟡 **Warnings and support level** — all — Rodeo: reads (through cadmpeg) — the warnings come back with the model; the survey gives L5 for `.f3d` in cadmpeg's readme, so Fusion is the best-rated of the readers the survey gives a level for (L1 for NX and Creo, L3 for Inventor's parts)
- [ ] ⬜ **Body appearances (colours, materials)** — all — Rodeo: — not read; buildf3d reads body colours and placements that cadmpeg doesn't expose (survey)
- [ ] ⬜ **Canvases (images behind the design)** — all — Rodeo: — not read; buildf3d reads them
- [ ] ⬜ **Body placement inside the design (transforms of each body)** — all — Rodeo: — not read by Rodeo; buildf3d reads placements

### Timeline and features

- [ ] ⬜ **Timeline (feature recipes: extrude, revolve, fillet, pattern, combine, their parameters and order)** — all — Rodeo: — not read. The survey's fission replays the timeline of one sample design (147 features, 133 replayed) as parametric features (no licence, facts only)
- [ ] ⬜ **Feature parameters and dependencies** — all — Rodeo: — not read
- [ ] ⬜ **Sketches (entities, constraints, dimensions)** — all — Rodeo: — not read; ezf3d's roadmap includes the feature graph
- [ ] ⬜ **Components and joints (the assembly-design type)** — all — Rodeo: — not read; an assembly-design file gives its bodies only as cadmpeg reads them

### Appearances and documents

- [ ] ⬜ **Appearances and materials (library, per body)** — all — Rodeo: — not read
- [ ] ⬜ **Document properties (title, number, author)** — all — Rodeo: — not read

## Open questions

- **A leftover box.** In one public design (its name says it separates shells) the module before gave a box beside the mesh body and the one of 2026-12-27 doesn't. The mesh itself is read by neither.

- **Older designs.** The survey gives the zstd files as current and the DEFLATE-only files as older, but its note on InventorLoader (it fails on current files because they predate the zstd switch) reads both ways. Which of the two cadmpeg reads, and what the switch year is, are not recorded in Rodeo.
- **Level.** The survey gives L5 in cadmpeg's readme. What L5 covers (bodies only, or features too) is not stated in the survey.
- **Assembly-design files.** A design whose type is assembly-design gives its bodies, but the joints and component placements are not read by Rodeo. Whether cadmpeg keeps the placements is not measured.
- **Spline surfaces.** ezf3d lists spline surfaces as roadmap items; whether cadmpeg tessellates them into the STEP is not checked here.
- **Edge check.** ezf3d checks every edge endpoint against its curve (2.2e-07 cm worst miss); Rodeo has no such check for `.f3d` bodies.

## Next

1. Read the timeline's recipes for extrude and revolve (fission's replay is a reference) into parametric features, starting with one design that has ten features. Moves the timeline and feature-parameter lines from ⬜.
2. Read the sketches of the first feature. Moves the sketch line.
3. Read body colours and appearances (buildf3d's reads), so parts keep their colour. Moves the appearance and colour lines.
4. Read the body placements (transforms) for assembly-design files. Moves the placement line.
5. Check every member's CRC in `native.check.ts`'s Fusion corpus, using the buildf3d approach. Moves the CRC line from 🟡 to ✅.
6. Read `.f3z` packages: find the root document and follow its XREF records. Moves the package row and the `.f3z` line.
