# Plasticity (.plasticity)

Plasticity's own model file, made by Nick Kallen's Plasticity. A small chunked binary (little-endian): a header, a JSON scene, one binary store of buffers, and often a thumbnail. The solids in the store are Parasolid binary transmit streams, so once the scene is walked the bodies read as any `.x_b` does ([x_t.md](x_t.md)). The format isn't published; what is known comes from cadmpeg's notes, worked out from files.

| | |
|---|---|
| Kind | program |
| Extensions | `.plasticity` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#plasticity-plasticity) has the import/export tick for every version |
| Byte notes | cadmpeg's page on Plasticity (CC-BY-4.0, in its repository); none in FORMAT.md |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)): `src/info.ts` holds the version row, `src/sniff.ts` how the file is told apart, `src/read.ts` the way through `web/vendor/cadmpeg/shared/` (built by `web/scripts/cadmpeg-wasm.sh`) to STEP; write: none |
| Checks | `web/packages/mcad/src/mcadWasm.check.ts` (the signature), `web/scripts/cadmpeg-wasm.test.mjs` (a file built by hand around a public Parasolid body, in millimetres and in inches: every face, one solid, the same size) |
| References | [cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0), the reader Rodeo runs |
| Test files | none public yet: only the files the check builds |
| Last swept | 2026-12-27 |

## Versions

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| container 1, scene 2 / 2.0 | `asset.version` in the JSON | the base scene: nodes, items, meshes, groups, materials, construction planes, buffer views; later saves add measurements and `items[].stableId` | 🟡 read through cadmpeg; no file from the program tried |
| scene 2.1 | the same | `asset.generator`, the `THMB` chunk, physical materials, `nodes[].material` | 🟡 the same |
| scene 2.5 | the same | a `document` id and `meta` (revision, parents, dates) | 🟡 the same |
| scene 2.8 | the same | mass units, `nodes[].id`, 2D snapping, material density | 🟡 the same |

## Ledger

### Container and header

Code: `web/packages/mcad/src/sniff.ts`, `web/packages/mcad/rust/src/sniff.rs`

- [ ] 🟡 **Signature** — all — Rodeo: reads — the 10 ASCII bytes `plasticity`; how Rodeo tells the file apart
- [ ] 🟡 **Container version and file length** — all — Rodeo: reads (through cadmpeg) — two u32 after the signature; only version 1 is known
- [ ] 🟡 **Chunks** — all — Rodeo: reads (through cadmpeg) — from 0x12, one after another: u32 length, 4-byte tag, payload. Tags seen: `JSON`, `BIN\0`, `THMB`
- [ ] ⬜ **`THMB` thumbnail** — scene 2.1 on — Rodeo: — — a PNG; the open dialog doesn't show it

### Scene

Code: `web/vendor/cadmpeg/shared/` (cadmpeg's reader)

- [ ] 🟡 **Nodes, groups and items** — all — Rodeo: reads (through cadmpeg) — a node names an item or a group, with a name, a hidden flag and a material; an item points at its body in the buffer views
- [ ] 🟡 **Bodies** — all — Rodeo: reads (through cadmpeg) — each a whole Parasolid binary stream (`PS`, schema base 13006)
- [ ] 🟡 **Units** — all — Rodeo: reads (through cadmpeg) — the scene names its length unit, for its own display: a body's stream is in metres whatever the unit, so a file in inches comes in the same size as one in millimetres (tried on the built file)
- [ ] ⬜ **Display meshes (`lods`, `meshes`)** — all — Rodeo: — — the triangles Plasticity draws; not used, even for a body that fails to read
- [ ] ⬜ **Images, empties, construction planes, viewports, measurements** — all — Rodeo: — — not carried into the drawing

## Open questions

- No file saved by Plasticity itself has been opened in Rodeo, so every line above rests on cadmpeg's notes and on a file built by hand.

## Next

1. Open a real file from each scene version and compare its size and colours with the program (units line, bodies line).
2. Draw the saved display mesh where a body can't be read.
