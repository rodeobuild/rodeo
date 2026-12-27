# NX and Creo parts (.prt)

`.prt` is the part extension of two unrelated programs. Siemens NX keeps its part in a SPLMSSTR (Siemens PLM Software Master Storage, zlib-compressed members) or in an OLE2 compound file with `UG_PART` sections, and its solid is an embedded Parasolid B-rep in partition and delta streams. PTC Creo keeps its part as PSB (Pro/ENGINEER Session Binary): an ASCII `#UGC:` header, then either a legacy ASCII `P_OBJECT` (Pro/ENGINEER up to the Wildfire era) or a binary named-section directory (the ND generation, Creo 7 to 13 by the banners). Neither publishes a specification. The two are told apart only by their readers: Rodeo tries NX first and Creo only when NX can't read the file (`native.ts`, `candidatesOf`). Both are read through cadmpeg (WebAssembly, Apache-2.0) into a STEP file that `readStep` reads.

| | |
|---|---|
| Kind | program |
| Extensions | `.prt` (NX or Creo); `.pvz` (Creo View packages) is read through cadmpeg's `pvz` module |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#nx-and-creo-parts-prt) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; cadmpeg's `siemens_nx.md` and `creo_prt.md` (CC-BY-4.0, not vendored here) and the survey's xtopen and nx2parasolid notes |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); the loaders are `web/src/app/cadmpegLoaders.ts`; read: `web/packages/mcad/src/read.ts` (`readNative`, `BY_EXTENSION` for `.prt` with NX then Creo, `MODULES.nx`, `MODULES.creo`, `WASM.nx`, `WASM.creo`), `web/packages/step/src/read.ts`; the modules `web/vendor/cadmpeg/shared/` (NX) and `web/vendor/cadmpeg/creo/`; the build `web/scripts/cadmpeg-wasm.sh`; write: none |
| Checks | `web/src/import/native.check.ts` (NX first, Creo only when NX refuses, the title "Part (Creo part)", and the corpus of every public NX and Creo part it finds) |
| References | open-source survey (`mcad-native`, NX and Creo entries; `kernels-neutral` for the Parasolid streams): [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0; `siemens_nx.md`, `creo_prt.md`; NX 8 and 9 storage variants, Creo 7 to 13 banners; levels L1 for both in its readme), [41Opty41/xtopen](https://github.com/41Opty41/xtopen) (MIT; NX `.prt` through SPLMSSTR and OLE2/CFB), [Hat000/nx2parasolid](https://github.com/Hat000/nx2parasolid) (Python, MIT; copies NX's Parasolid streams to `.x_b` and `.x_t`), [41Opty41/solidcraft-parasolid](https://github.com/41Opty41/solidcraft-parasolid) (Rust WASM; NX containers; licence not stated) |
| Test files | public: the NX and Creo parts `native.check.ts` runs through the reader (the public corpus) |
| Last swept | 2026-12-27: the public NX parts through cadmpeg 4d75f541 against the module before: the NIST part CTC-03 has its 139 faces where it had 175 (36 were shells that aren't the part's), and an NX assembly gives its 36 parts |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md; the Ledger column repeats them and says what Rodeo knows.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| NX, Creo (VERSIONS.md row) | VERSIONS.md row: import 🟡, export ⬜ ("which releases is not measured") | the two programs share the extension | 🟡 read through cadmpeg; releases not measured |
| NX 8 parts | `UG_PART` / `UG_PART` sections stored as clear Parasolid transmit data | the Parasolid sections are not compressed | 🟡 read by cadmpeg (its readme: NX 8 storage variant) |
| NX 9 parts | each section stored as a zlib member; SPLMSSTR members zlib-compressed | the sections are zlib members | 🟡 read by cadmpeg (its readme: NX 9 storage variant) |
| NX product header (any release) | `04`, `05` or `06` then `01`, a text length, `NX ` and the version text, then `00`; in offset-only stores | the header that names the release | ⬜ the version text is not read by Rodeo |
| Creo 7 to 13 (binary ND generation) | banner `#Creo  TM  <release>  <copyright> <build>`; release and build tokens 7.0 (7.0.12.0) to 13 (13.4.2.0) | the named-section directory (ND) of binary parts | 🟡 read by cadmpeg (its readme: L1 for `.prt`); releases not measured |
| Pro/ENGINEER and early Creo (legacy ASCII P_OBJECT) | `#UGC:1` or `#UGC:2` header, `#-END_OF_UGC_HEADER`, `#P_OBJECT <schema>`, `#END_OF_P_OBJECT`, a `#Pro/ENGINEER` banner, `@<name>` field declarations | ASCII objects instead of named binary sections | ⬜ not measured for cadmpeg |

## Ledger

Every part of an NX or Creo part file, from the outside in. Rodeo never parses either container: cadmpeg does, and the lines say what reaches Rodeo. 🟡 is the body read through to triangles; ⬜ is nothing read.

### NX container

Code: `web/packages/mcad/src/read.ts` (`readNative`), `web/vendor/cadmpeg/shared/cadmpeg.d.ts`

- [ ] 🟡 **SPLMSSTR master storage (hierarchical names to streams, zlib members)** — NX 9 and later — Rodeo: reads (through cadmpeg) — the stream names are followed to the Parasolid sections
- [ ] 🟡 **OLE2 compound file with `UG_PART`** — NX 8 and earlier — Rodeo: reads (through cadmpeg) — the sections are read; NX 8 sections are clear transmit data
- [ ] 🟡 **Parasolid partition and delta streams (the NX body)** — all — Rodeo: reads (through cadmpeg) — the body is decoded from them (the patch's comment: the same record decoder reads a `.sldprt`'s partition and delta streams) and written as STEP
- [ ] 🟡 **NX product header (`04`/`05`/`06` 01, text length, `NX `, version text)** — all — Rodeo: reads (through cadmpeg) — a file of an NX release; the version text is not kept by Rodeo
- [ ] ⬜ **EXTREFSTREAM (external references to other parts, assembly links)** — all — Rodeo: — not read; a part that refers to another file gets only its own body
- [ ] ⬜ **Encrypted model data** — all — Rodeo: — the survey's nx2parasolid stops on encrypted model data; cadmpeg's behaviour on it is not measured
- [ ] 🟡 **Warnings and support level** — all — Rodeo: reads (through cadmpeg) — warnings come back with the model; the readme's level for NX is L1 (the survey)

### Creo container

Code: `web/packages/mcad/src/read.ts`, `web/vendor/cadmpeg/creo/cadmpeg.d.ts`

- [ ] 🟡 **`#UGC` ASCII header** — all — Rodeo: reads (through cadmpeg) — the header that opens the part, with its version
- [ ] 🟡 **Binary named-section directory (ND generation, Creo 7 to 13)** — Creo 7 to 13 — Rodeo: reads (through cadmpeg) — the sections of the part; the geometry section holds the solid
- [ ] 🟡 **Banner `#Creo TM <release> <copyright> <build>`** — Creo 7 to 13 — Rodeo: reads (through cadmpeg) — the release and build tokens (7.0 to 13.4) are read for the version; Rodeo doesn't keep them
- [ ] ⬜ **Legacy ASCII `#P_OBJECT` and `@<name>` field declarations (Pro/ENGINEER)** — Pro/ENGINEER to early Creo — Rodeo: — not measured for cadmpeg's Creo reader
- [ ] ⬜ **Creo solid as STEP (Creo's body records)** — Creo 7 to 13 — Rodeo: — cadmpeg writes the STEP; which body records it decodes is not recorded in Rodeo
- [ ] 🟡 **Warnings and support level** — Creo — Rodeo: reads (through cadmpeg) — warnings come back; the readme gives L1 for `.prt` (the survey)

### Feature history, sketches and assemblies

- [ ] ⬜ **Feature history (NX features, Creo feature records and their regeneration)** — all — Rodeo: — not read; the body is the result, and the regeneration order is lost. The survey's regeneration-section notes are in cadmpeg's `creo_prt.md` (not vendored)
- [ ] ⬜ **Sketches and their constraints** — all — Rodeo: — not read
- [ ] ⬜ **Parameters, relations and expressions** — all — Rodeo: — not read
- [ ] ⬜ **Assemblies (NX assembly references; Creo `.asm` files, which are not `.prt`)** — all — Rodeo: — not read; an assembly `.prt` gives no body if it has none of its own (native.ts: "a file that holds only sketches or drawings is refused")
- [ ] ⬜ **Drawings (NX `.prt` sheets; Creo `.drw`)** — all — Rodeo: — not read

### Appearance, properties and other packages

- [ ] ⬜ **Colours and appearances (NX and Creo appearance records)** — all — Rodeo: — not read; parts come in as the STEP cadmpeg writes, coloured where it keeps colour
- [ ] ⬜ **Material and mass properties** — all — Rodeo: — not read
- [ ] 🟡 **Creo View packages (`.pvz`: a ZIP with a `.pvs` member)** — Creo View — Rodeo: reads (through cadmpeg) — read by the `pvz` module (`native.ts` sniff for a `.pvs` member; upstream level L3). No public `.pvz` written by Creo View was found on 2026-12-07. Innerscene's `heart-ring.pvz`, `nist-ftc-06-part.pvz` and `circadian-sky-2x4.pvz` are written by Innerscene (synthetic, not Creo View output). PTC's StudioExamples `QuadcopterDA1.pvz` has no licence and was not downloaded. Unverified against a Creo View-written file
- [ ] ⬜ **NX PMI and annotation** — NX — Rodeo: — not read

## Open questions

- **Which reader.** A `.prt` is tried as NX, then as Creo when NX throws. A Creo file that NX reads without an error (a false positive) would come in as NX. Whether any public Creo file is read by NX is not recorded.
- **Releases.** VERSIONS.md says "which releases is not measured" for NX and Creo; the survey gives NX 8 and 9 and Creo 7 to 13 by their markers. No file of each release has been checked.
- **Creo 10.** The survey notes that Creo 10 files may not open in Creo 8 or 9; cadmpeg's spec gives the same note. Whether Rodeo's Creo reader reads a Creo 10 file is not recorded.
- **The NX container switch.** The survey gives the NX 8 and NX 9 storage variants. An NX file of a release between them, or after 9, is not identified by its marker in Rodeo.
- **Encrypted NX data.** The survey's nx2parasolid stops at encrypted model data. Whether cadmpeg reads any encrypted NX part is not recorded.

## Next

1. Record, for each public NX and Creo part in the corpus, its release (from the NX product header or the Creo banner) and whether it reads, and fill in the release notes. Moves the version rows from 🟡 to ✅ where measured.
2. Test a Creo part that NX refuses (and the reverse) through `readNative` on its own, to confirm the fallback and the message. Moves the fallback line.
3. Read the NX regeneration of a simple part's features (extrude, hole) from its partition stream, as nx2parasolid's self-checks do. Moves the feature-history line.
4. Read the Creo regeneration section (`creo_prt.md`'s notes) for the same. Moves the Creo feature line.
5. Read the NX and Creo appearances, so the parts keep colour. Moves the appearance line.
6. Read EXTREFSTREAM, so an NX part that refers to another file can say which file. Moves the EXTREFSTREAM line.
7. Find a legacy Pro/ENGINEER ASCII `P_OBJECT` file and test whether cadmpeg's Creo reader takes it. Moves the legacy line.
