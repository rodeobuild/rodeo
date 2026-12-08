# Creo View (.pvz)

PTC's Creo View package. A `.pvz` is a ZIP archive whose `.pvs` member is the structure of the model, with its geometry and views in other members. Creo View writes it for viewing; the format is closed.

| | |
|---|---|
| Kind | program |
| Extensions | `.pvz` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md) has the import tick for Creo View (any version, untested) |
| Byte notes | none yet: the package is read by cadmpeg's `pvz` module, and the notes in cadmpeg's own sources are not copied here |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); the loaders are `web/src/app/cadmpegLoaders.ts`; read: `web/packages/mcad/src/read.ts` (`readNative`, `BY_EXTENSION` for `.pvz`, `MODULES.pvz`, `WASM.pvz`); sniff `sniffOf` in `web/packages/mcad/src/sniff.ts`: a ZIP with a `.pvs` member. The module `web/vendor/cadmpeg/pvz/`; `web/packages/step/src/read.ts` reads the STEP it writes |
| Checks | `web/src/import/native.check.ts` (the sniff and the title, against a stand-in; the corpus of any Creo View file it is given) |
| References | [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0; Rust; the `pvz` module) |
| Test files | none yet: no public `.pvz` has been tried |
| Last swept | 2026-12-08 against this tree (no public file tried) |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| any | a ZIP with a `.pvs` member | Not known per version | 🟠 read through cadmpeg, untried |

## Ledger

Every part of the package, from the outside in. One line per part:
`- [ ] <status> **<part>** — <versions> — Rodeo: <reads, writes, keeps or —> — <what is known; what is unknown, with offsets>`

### Package

Code: `web/packages/mcad/src/read.ts`, `web/packages/mcad/src/sniff.ts`

- [ ] 🟠 **`.pvs` member (the structure and geometry)** — any — Rodeo: reads (through cadmpeg) — the sniff finds the member; no public file has been run through the module
- [ ] ⬜ **Views, pictures and animation in the other members** — any — Rodeo: — not read

## Open questions

- Which Creo View releases write `.pvz` files, and what the members other than `.pvs` hold: not known, no public file tried.

## Next

1. Find a public `.pvz` and run it through the reader, moving the part lines above.
