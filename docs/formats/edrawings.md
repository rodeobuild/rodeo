# eDrawings (.eprt, .easm, .edrw)

Dassault Systèmes' eDrawings packages, which SolidWorks, Inventor, Creo and others export for viewing. An `.eprt` (part) and `.easm` (assembly) is a ZIP package whose `eModel` member holds the model as the program wrote it, in a form of its own, and whose other members hold the views and pictures. A `.edrw` drawing is also a package. The format is closed.

| | |
|---|---|
| Kind | program |
| Extensions | `.eprt`, `.easm`, `.edrw` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md) has the import tick for eDrawings (any version, untested) |
| Byte notes | none yet: the package is read by cadmpeg's `edrawings` module, and the notes in cadmpeg's own sources are not copied here |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); the loaders are `web/src/app/cadmpegLoaders.ts`; read: `web/packages/mcad/src/read.ts` (`readNative`, `BY_EXTENSION` for `.eprt` (part) and `.easm` (assembly), `MODULES.edrawings`, `WASM.edrawings`); sniff `sniffOf` in `web/packages/mcad/src/sniff.ts`: a ZIP with an `eModel` member. The module `web/vendor/cadmpeg/edrawings/`; `web/packages/step/src/read.ts` reads the STEP it writes |
| Checks | `web/src/import/native.check.ts` (the sniff and the title "<name> (eDrawings part)", against a stand-in; the corpus of any eDrawings file it is given) |
| References | [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0; Rust; the `edrawings` module) |
| Test files | none yet: no public `.eprt` has been tried |
| Last swept | 2026-12-08 against this tree (no public file tried) |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| any | a ZIP with an `eModel` member | Not known per version | 🟠 read through cadmpeg, untried |

## Ledger

Every part of the package, from the outside in. One line per part:
`- [ ] <status> **<part>** — <versions> — Rodeo: <reads, writes, keeps or —> — <what is known; what is unknown, with offsets>`

### Package

Code: `web/packages/mcad/src/read.ts`, `web/packages/mcad/src/sniff.ts`

- [ ] 🟠 **`eModel` member (the model)** — any — Rodeo: reads (through cadmpeg) — the sniff finds the member; the model is read by the module at its upstream level, no public part has been run through it
- [ ] ⬜ **Assemblies (`.easm`)** — any — Rodeo: reads (through cadmpeg), refused when the module reads no solid — no public assembly tried
- [ ] ⬜ **Drawings (`.edrw`)** — any — Rodeo: — not read; a drawing package is refused by its kind

## Open questions

- Which eDrawings releases write `.eprt` files, and whether the `eModel` member's layout changes between them: not known, no public file tried.

## Next

1. Find a public `.eprt` (a vendor sample, or one exported from a public model) and run it through the reader, moving the part lines above.
