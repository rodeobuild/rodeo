# IronCAD (.ics)

IronCAD's design file (`.ics`). A file is a Microsoft Compound File (OLE/CFB) with a model in its streams: `Brep Data`, `Shape Data` and `Document Data`. The format is closed. Rodeo has no reader of its own: a file is read through cadmpeg's `ironcad` module (WebAssembly, Apache-2.0), and the STEP it writes is read by `readStep`.

| | |
|---|---|
| Kind | program |
| Extensions | `.ics` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#ironcad-ics) has the import/export tick for every version |
| Byte notes | none in FORMAT.md; cadmpeg's `ironcad.md` (CC-BY-4.0 docs, Apache-2.0 code), read at the pin 98f2ce90 |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); the loaders are `web/src/app/cadmpegLoaders.ts`; read: `web/packages/mcad/src/read.ts` (`readNative`, `BY_EXTENSION` for `.ics`, `MODULES.ironcad`, `WASM.ironcad`, `APPS` "IronCAD"), `web/packages/step/src/read.ts`; sniff `sniffOf` (CFB with `Brep Data`, `Shape Data` and `Document Data` streams); the module `web/vendor/cadmpeg/ironcad/`; write: none. Rust (2026-12-09): the sniff before the format's module loads (`sniff.ts`), the CATIA and Solid Edge probes (`catiaProbe.ts`, `solidEdgeProbe.ts`) and the Solid Edge Parasolid stream scan (`read.ts`'s solidEdgeTransmitStreams) are also in `web/packages/mcad/rust` built to `mcad.wasm`, the TypeScript kept as the fallback and a file the module cannot read handed back; the editor does not hand it over (each is under a millisecond either way) |
| Checks | `web/src/import/native.check.ts` (the sniff, the title "<name> (IronCAD part)" and "(IronCAD assembly)" by kind, and the corpus of every public IronCAD file it finds). `web/packages/mcad/src/mcadWasm.check.ts` (2026-12-09): 12,430 sniffs, 213 probes and 1,138 transmit scans through mcad.wasm read the same as the TypeScript on the public CAD samples whole, cut in half, cut to 64 bytes and with bytes changed |
| References | [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0; `ironcad` codec at 98f2ce90; corpus files CC0-1.0, per the sample SOURCES.tsv) |
| Test files | public: cadmpeg's `corpus/ironcad/` at 98f2ce90 (CC0-1.0), copied to the public version-samples folder `ironcad/ironcad-2025-pu1-sp2/` (11 files, 8 parts and 3 assemblies) and `ironcad/reference-step/` |
| Last swept | 2026-12-07 against `239e787d` (no second IronCAD release found) |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| IronCAD 2025 PU1 SP2 (corpus, 11 files read at L3) | CFB with `Brep Data`, `Shape Data`, `Document Data` streams; Parasolid and ACIS variants (`Block_Parasolid_*`, `Block_ACIS_*`) | Not measured beyond 2025 PU1 SP2 | 🟡 read by cadmpeg, L3; 11 of 11 read |
| IronCAD assemblies (`Assembly_*.ics`, 3 files) | Same container; assemblies hold placed parts | Parts placed by transform | 🟡 read by cadmpeg, L3; 2 or 3 parts each (moved, nested, nested_moved) |
| Other IronCAD releases | Not measured | Not known | ⬜ no sample |

## Ledger

Every part of the file, from the outside in. Rodeo never parses the container: cadmpeg does, and the lines say what reaches Rodeo.

### Compound file and streams

Code: `web/packages/mcad/src/read.ts` (`sniffOf`)

- [ ] 🟡 **OLE/CFB container** — all — Rodeo: reads (through cadmpeg) — Microsoft Compound File; the sniff reads its stream names
- [ ] 🟡 **`Brep Data` stream (Parasolid or ACIS solid)** — all — Rodeo: reads (through cadmpeg) — the solid body; both the Parasolid and ACIS variants are in the corpus (1 part each read at L3)
- [ ] ⬜ **`Shape Data` stream** — all — Rodeo: — the shape records beside the body; named in the sniff, role not checked here
- [ ] 🟡 **`Document Data` stream** — all — Rodeo: reads (through cadmpeg) — the document's parts (the assembly files read 2 or 3 parts each)
- [ ] ⬜ **Feature history and parameters** — all — Rodeo: — not read; the body is the result
- [ ] 🟡 **Warnings and support level** — all — Rodeo: reads (through cadmpeg) — L3 (cadmpeg's readme); 17 to 33 warnings per file on the corpus, as cadmpeg reports them

### Assemblies

- [ ] 🟡 **Nested and moved assembly files** — assemblies — Rodeo: reads (through cadmpeg) — nested (`Assembly_nested`) and moved (`Assembly_moved`, `Assembly_nested_moved`) files read with 2 or 3 parts; whether the placements are applied in the STEP is not checked here

## Open questions

- No IronCAD release other than 2025 PU1 SP2 has been checked.
- Whether the ACIS and Parasolid variants of a block give the same faces is not measured here (both read at 12 triangles).

## Next

1. Find an older IronCAD release and record its stream names (moves the releases row).
2. Compare the STEP cadmpeg writes for a moved assembly with the reference STEP in `ironcad/reference-step/` (moves the placement line from 🟡 to ✅ if they agree).
