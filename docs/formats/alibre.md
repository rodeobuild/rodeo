# Alibre Design (.AD_PRT, .AD_ASM, .AD_SMP)

Alibre Design's part (`.AD_PRT`), assembly (`.AD_ASM`) and sheet metal part (`.AD_SMP`). Each is a Microsoft Compound File (OLE/CFB). The solid is kept as ACIS (SAB) data in a `SAB_DATA` stream, with a `STEP_DATA` stream and a `CONSTITUENTS` stream beside it. The format is closed; the stream layout comes from cadmpeg's clean-room notes. Rodeo has no reader of its own: a file is read through cadmpeg's `alibre` module (WebAssembly, Apache-2.0), and the STEP it writes is read by `readStep`.

| | |
|---|---|
| Kind | program |
| Extensions | `.AD_PRT`, `.AD_ASM`, `.AD_SMP` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#alibre-design-ad_prt-ad_smp-ad_asm) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; cadmpeg's `alibre.md` (CC-BY-4.0 docs, Apache-2.0 code), read at the pin 98f2ce90 |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); the loaders are `web/src/app/cadmpegLoaders.ts`; read: `web/packages/mcad/src/read.ts` (`readNative`, `BY_EXTENSION` for `.ad_prt`, `.ad_smp` (part) and `.ad_asm` (assembly), `MODULES.alibre`, `WASM.alibre`), `web/packages/step/src/read.ts`; the module `web/vendor/cadmpeg/alibre/`; the build `web/scripts/cadmpeg-wasm.sh`; write: none. Rust (2026-12-09): the sniff before the format's module loads (`sniff.ts`), the CATIA and Solid Edge probes (`catiaProbe.ts`, `solidEdgeProbe.ts`) and the Solid Edge Parasolid stream scan (`read.ts`'s solidEdgeTransmitStreams) are also in `web/packages/mcad/rust` built to `mcad.wasm`, the TypeScript kept as the fallback and a file the module cannot read handed back; the editor does not hand it over (each is under a millisecond either way) |
| Checks | `web/src/import/native.check.ts` (the title "<name> (Alibre part)", the refusal messages, and the corpus of every public Alibre file it finds). `web/packages/mcad/src/mcadWasm.check.ts` (2026-12-09): 12,430 sniffs, 213 probes and 1,138 transmit scans through mcad.wasm read the same as the TypeScript on the public CAD samples whole, cut in half, cut to 64 bytes and with bytes changed |
| References | [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0; `alibre` codec at 98f2ce90; corpus files CC0-1.0, see the sample SOURCES.tsv). Read-only, facts only: none beyond cadmpeg |
| Test files | public: cadmpeg's `corpus/alibre/` at 98f2ce90 (CC0-1.0), copied to the public version-samples folder `alibre/alibre-28.1.1/` (18 part and sheet metal files, 4 assemblies), with a reference STEP export in `alibre/reference-step/` |
| Last swept | 2026-12-07 against `239e787d` (2026-12-07 sweep: no second Alibre release found) |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Alibre Design 28.1.1 (corpus, 18 parts and sheet metal read at L4) | CFB container with `SAB_DATA` and `STEP_DATA` streams (cadmpeg's notes; not re-checked here) | Not measured beyond 28.1.1 | 🟡 read by cadmpeg, L4; 18 of 18 part and sheet metal files read |
| Alibre assemblies (`.AD_ASM`, 28.1.1: asm_nested, asm_repeat, asm_rotated, asm_two) | Same container; cadmpeg's notes name a `CONSTITUENTS` stream for the parts | Assembly of placed parts | 🟠 refused: "no solid bodies could be read from this Alibre part", a message written for sketches and drawings; cadmpeg reads none of the four to a body |
| Alibre sheet metal (`.AD_SMP`, 28.1.1: smp_box) | Same container | Sheet metal part | 🟡 read by cadmpeg, L4 (1 file: 12 triangles) |
| Other Alibre releases | Not measured | Not known | ⬜ no sample |

## Ledger

Every part of the file, from the outside in. Rodeo never parses the container: cadmpeg does, and the lines say what reaches Rodeo.

### Compound file and streams

Code: `web/packages/mcad/src/read.ts` (`sniffOf`: CFB with a `STEP_DATA` plus `SAB_DATA` or `CONSTITUENTS` stream)

- [ ] 🟡 **OLE/CFB container** — all — Rodeo: reads (through cadmpeg) — Microsoft Compound File; `isCompoundFile` in `web/packages/codecs/src/cfb.ts` is the sniff for the Alibre name check
- [ ] 🟡 **`SAB_DATA` stream (ACIS SAB solid)** — all — Rodeo: reads (through cadmpeg) — the solid body in ACIS binary; cadmpeg writes its faces to STEP (corpus: 18 of 18 part files read at L4)
- [ ] ⬜ **`STEP_DATA` stream** — all — Rodeo: — a STEP copy of the part in the file, named in cadmpeg's stream map; which stream cadmpeg reads when both are present is not measured here
- [ ] ⬜ **`CONSTITUENTS` stream (assembly list)** — assemblies — Rodeo: — the list of parts an assembly holds, per cadmpeg's notes; not read here (4 of 4 corpus assemblies refused)
- [ ] ⬜ **Feature history and parameters** — all — Rodeo: — not read; the body is the result of the features
- [ ] 🟡 **Warnings and support level** — all — Rodeo: reads (through cadmpeg) — the level is L4 (cadmpeg's readme); warnings count 12 to 16 per file on the corpus, as cadmpeg reports them

### Assemblies

- [ ] ⬜ **Placed parts in `.AD_ASM` (transforms, instances)** — assemblies — Rodeo: — not read as placements; the refusal says a file with no body of its own is refused

## Open questions

- The four corpus assemblies are refused with the sketch-or-drawing message. That wording is wrong for an assembly; it should say the assembly's parts are not read.
- Which of `STEP_DATA` or `SAB_DATA` cadmpeg reads when both are present, and whether they agree, is not measured here.
- No Alibre release other than 28.1.1 has been checked.

## Next

1. Add an Alibre assembly refusal message that says the assembly's parts are not read (moves the assembly line).
2. Read an Alibre sheet metal file with more than one flange to confirm the sheet metal path beyond the one box (moves the sheet metal row).
3. Find a second Alibre release and record its marker and stream list (moves the releases row).
