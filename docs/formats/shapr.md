# Shapr3D (.shapr)

Shapr3D's own project file. It is a ZIP package holding a SQLite database called `workspace`; the earliest files are that database with no package round it. The solids are rows of the database: Parasolid binary transmit streams in metres, so once they are found they read as any `.x_b` does ([x_t.md](x_t.md)). The format isn't published; what is known comes from cadmpeg's notes, worked out from files.

| | |
|---|---|
| Kind | program |
| Extensions | `.shapr` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#shapr3d-shapr) has the import/export tick for every version |
| Byte notes | cadmpeg's page on Shapr3D and its list of open items (CC-BY-4.0, in its repository); none in FORMAT.md |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)): `src/info.ts` holds the version row, `src/sniff.ts` how the file is told apart, `src/read.ts` the way through `web/vendor/cadmpeg/shared/` (built by `web/scripts/cadmpeg-wasm.sh`) to STEP; write: none |
| Checks | `web/packages/mcad/src/mcadWasm.check.ts` (the package and the bare database are told apart) |
| References | [cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0), the reader Rodeo runs |
| Test files | none public yet |
| Last swept | 2026-12-27 |

## Versions

The `Settings` table carries `SchemaVersion` (3, 10, 34000 up to 308000 seen by cadmpeg), and newer files a `WorkspaceSchemaVersion` and a `HistoryVersion`.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| earliest | the file is a bare SQLite database | bodies in a `Shapes` table; no history | 🟡 read through cadmpeg; no file from the program tried |
| before history | ZIP; `Shapes`, typed sketch tables | sketches, constraints and construction planes in tables of their own | 🟡 the same |
| history | ZIP; `HistoryVersion` in `Settings` | bodies as partitions and deltas (`BodyRevisionPartitions`, then `BodyRevisionBlocks` and `BodyRevisionDeltas`); a history tree | 🟡 the same |

## Ledger

### Container

Code: `web/packages/mcad/src/sniff.ts`, `web/packages/mcad/rust/src/sniff.rs`

- [ ] 🟡 **ZIP package with a `workspace` member** — most — Rodeo: reads — how Rodeo tells the file apart
- [ ] 🟡 **Bare SQLite database** — earliest — Rodeo: reads — told by its suffix only: a SQLite file on its own could be anyone's
- [ ] ⬜ **`.metadata`** — synced projects — Rodeo: — — JSON with the project's remote id and revision; not needed for the drawing

### Workspace database

Code: `web/vendor/cadmpeg/shared/` (cadmpeg's reader)

- [ ] 🟡 **Bodies** — all — Rodeo: reads (through cadmpeg) — from the first of these that holds any: revision blocks and deltas, partitions, `Shapes`, imported bodies; metres become millimetres
- [ ] 🟡 **Names, folders, hidden bodies** — all — Rodeo: reads (through cadmpeg) — as far as they reach the STEP it writes
- [ ] 🟠 **Materials** — newer — Rodeo: — — `MaterialInstances`, `MaterialDefinitions` and textures; whether a body's colour arrives is untested
- [ ] ⬜ **Sketches and constraints** — all — Rodeo: — — lines, arcs, circles, splines and ellipses in metres on a sketch plane; cadmpeg decodes them, the STEP step drops them
- [ ] ⬜ **Construction planes and axes** — before history — Rodeo: — — not carried
- [ ] ⬜ **History tree** — newer — Rodeo: — — steps as JSON or MessagePack; not carried
- [ ] ⬜ **Drawings** — newer — Rodeo: — — `Drawings` and the `Paperspace…` tables: sheets, views and annotations; not carried

## Open questions

- No `.shapr` file has been opened in Rodeo yet: none is public, and building a database by hand would only test the reader against itself.

## Next

1. Open a real file from each of the three layouts (bodies line, materials line).
2. Bring the sketches in as 2D objects on their plane.
