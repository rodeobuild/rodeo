# <Format name> (.ext, .ext)

<One short paragraph: whose format it is, what a file holds, and how it is built (custom binary, OLE/CFB, ZIP of XML, text, SQLite…). Say whether the format is published or closed.>

| | |
|---|---|
| Kind | program · exchange · mesh · page · geo · library |
| Extensions | `.ext`, `.ext` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#anchor) has the import/export tick for every version |
| Byte notes | where the byte-level notes live (`FORMAT.md` § n, a spec URL), or "none yet" |
| Rodeo code | the package `@rodeo.build/<name>` ([web/packages/<name>](../../web/packages/<name>)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`): read `web/packages/<name>/src/read.ts`, write `write.ts` |
| Checks | `web/packages/<name>/src/<name>.check.ts` |
| References | specs and open-source projects worth reading, with their licence |
| Test files | public sample files only (never a private sample's name) |
| Last swept | 2026-12-06 against `abcd1234` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 2018 | `AC1032` | … | 🟡 entities read; dynamic blocks not decoded |

## Ledger

Every part of the file, from the outside in. One line per part:
`- [ ] <status> **<part>** — <versions> — Rodeo: <reads, writes, keeps or —> — <what is known; what is unknown, with offsets>`

### Container and header

Code: `web/packages/<name>/src/read.ts`

- [x] ✅ **Magic and version string** — all — Rodeo: reads — 6 ASCII bytes at 0x00
- [ ] 🟡 **Header variables** — R2004+ — Rodeo: reads — units, extents and $INSUNITS read; 212 of ~280 variables skipped by size
- [ ] 🟠 **Thumbnail section** — R2004+ — Rodeo: keeps — length known, a BMP/PNG inside, not read
- [ ] ⬜ **Summary info** — R2004+ — Rodeo: — — title/author/keywords; documented by the ODA spec

### <Next area: sections, records, entities, objects, resources…>

## Open questions

Things seen in files that nobody has explained yet, with where they were seen (a public sample, or "a private sample").

- …

## Next

The most useful work left on this format, best first. Each names the ledger lines it would move.

1. …
