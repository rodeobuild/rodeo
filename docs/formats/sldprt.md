# SolidWorks part (.sldprt)

A SolidWorks part holds one part's model: its Parasolid B-rep body, a display mesh, the feature tree (sketches, features, their parameters), configurations, custom properties and a preview picture. Dassault Systèmes publishes no specification. The container changed in SolidWorks 2015: up to 2014 the file is an OLE2 compound file (CFB); from 2015 it is a block container of its own, with zlib or deflate members. SolidWorks 1997 to 2010 files use PKWARE implode streams in some places. Rodeo reads a part by handing the whole file to cadmpeg (WebAssembly, Rust, Apache-2.0), which decodes the container and the Parasolid body inside it and writes a STEP file; `readStep` then reads that STEP file as it reads any other. The feature tree is not read.

| | |
|---|---|
| Kind | program |
| Extensions | `.sldprt` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#solidworks-part-sldprt) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; the container and streams are cadmpeg's (`docs/formats/sldprt.md` in the cadmpeg repository, CC-BY-4.0, not vendored here) and the survey's research repository |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); the loaders are `web/src/app/cadmpegLoaders.ts`; read: `web/packages/mcad/src/read.ts` (`readNative`, `MODULES.sldprt`, `WASM.sldprt`), `web/packages/step/src/read.ts` (`readStep` for the STEP cadmpeg writes), worker `web/src/app/nativeImport.worker.ts` (not this page's); the module `web/vendor/cadmpeg/sldprt/` (`cadmpeg.js`, `cadmpeg.d.ts`, `cadmpeg_bg.wasm`); the build `web/scripts/cadmpeg-wasm.sh` and the bridge `web/scripts/cadmpeg-wasm/src/lib.rs`; write: none |
| Checks | `web/src/import/native.check.ts` (the reader and the title, warnings and level, plus the corpus of every public SolidWorks part it finds), `web/src/convert/parasolid.check.ts` (the bodies' faces) |
| References | open-source survey (`mcad-native`, SolidWorks entry): [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0; `sldprt.md` and the OLE2 and block envelopes), [blussyya/sldprt-format-research](https://github.com/blussyya/sldprt-format-research) (CC-BY-SA-4.0, facts only; release codes, History and Biography streams, implode streams of 2000-era files), [blussyya/solidworks-converters](https://github.com/blussyya/solidworks-converters) (JavaScript, Apache-2.0; Parasolid to STEP and STL), [schwitters/openswx](https://github.com/schwitters/openswx) (C++, MIT; container detection, Parasolid streams, exact STEP export), [cehaho/OpenSW](https://github.com/cehaho/OpenSW) (AGPL-3.0; DimXpert PMI and drawing sheets) |
| Test files | public: the SolidWorks parts `native.check.ts` runs through the reader. The version-samples run on cadmpeg 98f2ce90 read all 22 public parts at L4 (2 in `sw-2018-mbd`, 20 in `sw-2021sp5.1`; `LicenseRef-NIST-PD` per their SOURCES.tsv rows). Earlier surveys (e.g. blussyya's 73-part set) need their own licence check before use |
| Last swept | 2026-12-07 against `239e787d` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| SolidWorks 2015 and newer | block envelope: 8-byte header, `u32` file id and `u32` version, big-endian (0x00000004 seen); stream headers `14 00 06 00 08 00` (version 20, flags 6, deflate 8); last save in `_MO_VERSION_<n>/History` | the container changes from OLE2 to block members with zlib or deflate | VERSIONS.md: import 🟡, export ⬜ ("which years is not measured"). Ledger: 🟡 the Parasolid body is read through cadmpeg; the feature tree is not |
| SolidWorks 2014 and earlier (OLE2 compound file) | magic `d0 cf 11 e0 a1 b1 1a e1`; empty storage `_MO_VERSION_<n>` with the release code (44 SW95, 822 98, 1500 2000, 1750 2001, 2200 2003, 3400 2007, 3800 2008, 4100 2009, 4400 2010, 4700 2011, 5000 2012, 6000 2013); a `History` stream lists each save | OLE2 storages and streams; the body is a Parasolid stream in a stream named by the configuration | survey: 1995 to 2014. Ledger: ⬜ not measured for cadmpeg's reader (the survey's 2011 sample is the one decoded by the research repo) |
| SolidWorks 1997 to 2010 with PKWARE implode streams | stream bodies begin `01 06` (DCL implode, dictionary 4, 5 or 6 for 1, 2 or 4 KB); `Config-0-Body` holds a Parasolid transmit file (schema 13006, Parasolid 13) or a Parasolid 9 bare transmit in a stream named `Default` | the streams are imploded, not deflated | survey: three real samples in the research corpus. Ledger: ⬜ whether cadmpeg reads them is not measured |
| SolidWorks assembly (.sldasm) and drawing (.slddrw) | same containers as the part | not parts; no bodies of their own. Rodeo refuses them (`native.ts`, commit db9717a3: "refused with a suggestion to export STEP") | ⬜ not read |

## Ledger

Every part of a SolidWorks part file, from the outside in. Rodeo never parses the container or the streams: cadmpeg does, and the lines say what reaches Rodeo. 🟡 means the Parasolid body is read through to triangles; ⬜ means nothing reads it.

### Container and streams

Code: `web/vendor/cadmpeg/sldprt/cadmpeg.d.ts` (`to_step`), `web/packages/mcad/src/read.ts` (`readNative`)

- [ ] 🟡 **Format detection from the bytes** — all — Rodeo: reads (through cadmpeg) — cadmpeg detects the format from the bytes and never from the name (`to_step`'s `file_name` is for error messages). Rodeo takes `.sldprt` by name and asks the `sldprt` module only
- [ ] 🟡 **OLE2 compound file (up to 2014)** — 2014 and earlier — Rodeo: reads (through cadmpeg) — the magic and the storage tree; a part's body is in the stream the configuration names
- [ ] 🟡 **Block container (2015 and newer): envelope and stream headers** — 2015 and newer — Rodeo: reads (through cadmpeg) — the 8-byte envelope, the file id and version, and the stream headers `14 00 06 00 08 00`; the member a stream is in (deflate, version 20, flags 6) is read
- [ ] 🟡 **zlib and deflate members** — 2015 and newer — Rodeo: reads (through cadmpeg) — inflated before the body is read
- [ ] ⬜ **PKWARE implode streams (`01 06`, dictionaries of 1, 2 or 4 KB)** — 1997 to 2010 — Rodeo: — whether cadmpeg reads the implode streams is not measured here; the survey's research repository decodes three samples
- [ ] ⬜ **`_MO_VERSION_<n>` storage (release code) and `History` stream (every save)** — all — Rodeo: — not read by Rodeo; the release code would tell the year (the survey lists the codes 44 to 19000 and the research repo's mapping)
- [ ] ⬜ **`Biography` stream (the document's edit history)** — all — Rodeo: — not read

### Body (Parasolid)

Code: `web/packages/mcad/src/read.ts` (`readNative`), `web/packages/step/src/read.ts` (`readStep`)

- [ ] 🟡 **Config-0-Body, the part's Parasolid body (transmit file, schema 13006 in the 1997 to 2010 files)** — all — Rodeo: reads (through cadmpeg) — decoded into a STEP file, read by `readStep` as a STEP import: each body becomes a part, coloured where the STEP keeps colour
- [ ] 🟡 **Parasolid body as STEP (cadmpeg's `to_step`)** — all — Rodeo: reads — the STEP file cadmpeg writes is read by OpenCascade (see step.md); the part is titled "Name (SolidWorks part)" (`native.check.ts`)
- [ ] 🟡 **Faces that cadmpeg refuses or leaves out** — all — Rodeo: reads (through cadmpeg) — its warnings come back with the model (`warnings`): decode losses, check findings, export losses; `native.check.ts` checks they reach the caller. Their count per file is not measured
- [ ] 🟡 **Support level (`L<level>`)** — all — Rodeo: reads (through cadmpeg) — the level comes back with the model (`level`); the readme figure is not recorded in Rodeo, and the survey gives no level for SolidWorks
- [ ] ⬜ **Body colours and face colours** — all — Rodeo: — the colours in the file are mostly not carried through to the STEP (commit db9717a3: "colours mostly don't come through, so most parts come in grey")
- [ ] ⬜ **Parasolid partition and delta streams in multi-body parts** — 2015 and newer — Rodeo: — read by cadmpeg's decoder (the patch's comment says the same decoder reads them), not by Rodeo

### Feature tree and sketches

- [ ] ⬜ **Feature history (extrude, cut, fillet, pattern, mirror and their parameters)** — all — Rodeo: — not read; the body is the result of the tree, and the tree's steps are lost
- [ ] ⬜ **Sketches (entities, constraints, dimensions, relations)** — all — Rodeo: — not read
- [ ] ⬜ **Equations, design tables, parameters** — all — Rodeo: — not read
- [ ] ⬜ **Configurations and their suppressed features** — all — Rodeo: — not read; the part comes in at its active configuration as cadmpeg gives it (not checked)
- [ ] ⬜ **Reference geometry (planes, axes, points, coordinate systems)** — all — Rodeo: — not read

### Display, properties and appearance

- [ ] ⬜ **Display mesh (saved triangles of the part)** — 2015 and newer — Rodeo: — not read; the survey's `sldprt-glb` project reads it as an alternative to STEP (facts only)
- [ ] ⬜ **Custom and document properties (material, mass, part number, author)** — all — Rodeo: — not read
- [ ] ⬜ **Appearances, materials and textures (per body and per face)** — all — Rodeo: — not read; a part comes in grey (see Body colours)
- [ ] ⬜ **Preview picture** — all — Rodeo: — not read; the survey's `ExtrabbitCode` is an Inventor metadata reader (not SolidWorks)

### Assembly, drawing and PMI (not from the part file)

- [ ] ⬜ **Assembly references and placements (.sldasm)** — 2015 and newer — Rodeo: — refused with a message to export STEP from the assembly (`native.ts`, commit db9717a3)
- [ ] ⬜ **Drawings (.slddrw) with sheets, views and dimensions** — all — Rodeo: — not read
- [ ] ⬜ **PMI (DimXpert dimensions, tolerances, datums)** — all — Rodeo: — not read; cehaho/OpenSW reads DimXpert PMI (AGPL-3.0, facts only)
- [ ] ⬜ **Configurations of an assembly and its BOM** — all — Rodeo: — not read

### eDrawings packages (not the part's own file)

- [ ] 🟡 **`.eprt`, `.easm` (eDrawings packages: a ZIP with an `eModel` member)** — all — Rodeo: reads `.eprt` (through cadmpeg) — read by the `edrawings` module (`native.ts` sniff for `eModel`; upstream level L2). No public eDrawings file from its own program was found on 2026-12-07. Innerscene's `nist-ftc-10-part.eprt` and `nist-mtc-assembly.easm` (US government work) are written by Innerscene from NIST display meshes: they are synthetic packages, not ground truth from eDrawings. The PTC and oeneye `.eprt` leads have no licence and were not downloaded. Unverified against an eDrawings-written file. The app takes `.eprt` only: an `.easm` is refused by name with the assembly advice (`meshImport.ts`, `ELSEWHERE`)
- [ ] ⬜ **`.edrw` (eDrawings drawings)** — all — Rodeo: — not read; not in the native reader's extension list

## Open questions

- **Implode streams.** The 1997 to 2010 files use PKWARE implode for their streams. Whether cadmpeg's reader opens them is not recorded in Rodeo; the survey's research repository decodes three samples, and no Rodeo check uses one.
- **Years.** VERSIONS.md says "which years is not measured" for 2015 and newer. The survey lists 2015 to 2026 for the block container, and the release codes give the year of each save; the mapping is not checked against a file of each year.
- **Level.** cadmpeg's support level comes back with each part (`native.check.ts` tests a level of 7 on a box, which is a test value); the real levels of SolidWorks files are not recorded in Rodeo or the survey.
- **Colours.** The commit says colours mostly don't come through. Whether the body's faces carry colour inside the Parasolid data that cadmpeg doesn't pass on, or whether the STEP writer drops it, is not checked.
- **Multi-body parts.** A part with more than one body: each body is a part of the STEP file, but cadmpeg's grouping of bodies in a part is not measured.

## Next

1. Test the implode streams (1997 to 2010) through the reader with a public sample, and record the result on the 1997 to 2010 row. Moves that row from ⬜.
2. Record which cadmpeg support level each public SolidWorks part reaches, by year, and fill the "which years" note. Moves the version rows from 🟡 to ✅ where the years are measured.
3. Read the `_MO_VERSION_<n>` release code and the `History` stream for the save year, to put a year on each part's title or card. Moves the release-code and History lines.
4. Read the display mesh (the saved triangles) as a second source of parts for parts whose body doesn't read, as the survey's `sldprt-glb` does. Moves the display-mesh line from ⬜.
5. Find out why most parts come in grey: check the body's face colours in cadmpeg's output and in the STEP. Moves the colour lines.
6. Read custom properties (material, mass, part number) for the drawing's title block. Moves the property line from ⬜.
7. Read the feature tree's base and extrude features as parametric steps, starting with the sketches of the first feature. Moves the feature-history and sketch lines.
