# Tekla Structures (.db1)

Trimble's Tekla Structures model. A `.db1` is the model database: the steel and concrete members, plates, bolts, welds, materials, attributes and joints of a building, held in Tekla's Xsteel database format. The file starts with the ASCII text `Xsteel`, a kind byte, the internal format version and a UUID, and it may be wrapped in gzip. Its tables then run to an end delimiter and a footer. The format is closed; the one open reader is an early-alpha C++ SDK (AGPL-3.0) that decodes six internal format versions. Rodeo has no reader for Tekla; Tekla projects reach Rodeo as IFC, which Rodeo reads.

| | |
|---|---|
| Kind | program |
| Extensions | `.db1` (model), `.db2` (numbering), `.db6` (analysis, unconfirmed), `.tsc` (exported shape), `.tsep` (extension package) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#tekla-structures-db1) has the import/export tick for every version. Tekla also saves IFC, which Rodeo reads |
| Byte notes | none yet; the header and table markers are in tekla-db1-sdk's `src/container.cpp` (see References) |
| Rodeo code | none yet. `.db1` is refused by name (`web/src/convert/read.ts` `refuse`). The IFC route is `web/src/import/ifc.ts` |
| Checks | none |
| References | [SchoolerN1/tekla-db1-sdk](https://github.com/SchoolerN1/tekla-db1-sdk) (AGPL-3.0; C++20; early alpha 0.1.0; `src/container.cpp` header parse, `support-matrix.md` (in tekla-db1-sdk's docs) for the six exact schemas, `codegen/README.md` for generated schemas; pushed 2026-09-11). Tekla Structures Open API (.NET, needs Tekla running; the examples repo is BSD-3-Clause, the API closed). [TrimbleSolutionsCorporation/HeadlessTeklaStructuresExample](https://github.com/TrimbleSolutionsCorporation/HeadlessTeklaStructuresExample) (needs a Tekla install). [razorcx/ifc-export](https://github.com/razorcx/ifc-export) (no licence; shows Tekla's own IFC export through its API, stale 2018). |
| Test files | none yet |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Xsteel internal format 8.74 | ASCII `Xsteel` (bytes 0 to 5), kind byte 0x80 to 0x8F at byte 6, a space at byte 7, then `8.74` and a space, then a 36-character hyphenated UUID | Exact schema in tekla-db1-sdk | ⬜ nothing read |
| Xsteel internal format 8.95 | Same header, internal format `8.95` | Exact schema in tekla-db1-sdk | ⬜ nothing read |
| Xsteel internal format 9.08 | Same header, internal format `9.08` | Exact schema in tekla-db1-sdk | ⬜ nothing read |
| Xsteel internal format 9.21 | Same header, internal format `9.21` | Exact schema in tekla-db1-sdk | ⬜ nothing read |
| Xsteel internal format 9.52 | Same header, internal format `9.52` | Exact schema in tekla-db1-sdk | ⬜ nothing read |
| Xsteel internal format 9.66 | Same header, internal format `9.66` | Exact schema in tekla-db1-sdk | ⬜ nothing read |
| Other internal formats | Same header with another internal format string | Unknown: tekla-db1-sdk fails on them explicitly | ⬜ nothing read |
| Tekla Structures release (model folder) | Not in the `.db1`. `TeklaStructuresModel.xml` in the model folder names the model and the Tekla version it was last saved with | Maps the internal format to a Tekla release is not published; the survey could not map the six internal formats to release years | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo, so every line is ⬜. tekla-db1-sdk's decoded items are the only ones with a known layout in open code.

### Header and container

Code: none yet.

- [ ] ⬜ **Magic `Xsteel`** — all — Rodeo: — — ASCII at bytes 0 to 5
- [ ] ⬜ **Kind byte** — all — Rodeo: — — byte 6, in 0x80 to 0x8F; meaning not stated in sources read
- [ ] ⬜ **Internal format string and UUID** — all — Rodeo: — — byte 7 is a space; a dotted version (for example `8.74`) ending in a space; then a 36-character hyphenated UUID. tekla-db1-sdk's `parse_header`
- [ ] ⬜ **gzip wrapper** — all — Rodeo: — — optional; magic `1F 8B` at the start means the file is gzip-compressed
- [ ] ⬜ **Table end delimiter** — all — Rodeo: — — `66 C0 CE DB` ends each table
- [ ] ⬜ **Footer** — all — Rodeo: — — `4F 61 BC 00`
- [ ] ⬜ **Table directory and table records** — all — Rodeo: — — table layout per internal format; exact schemas exist only for the six listed in the SDK's support matrix

### Model objects and geometry

Code: none yet.

- [ ] ⬜ **Model objects (parts, assemblies, bolts, welds)** — 6 exact formats — Rodeo: — — the model's object table; tekla-db1-sdk reads these
- [ ] ⬜ **Straight members (beams, columns)** — 6 exact formats — Rodeo: — — geometry: straight member with its profile and end points; tekla-db1-sdk reads these
- [ ] ⬜ **Polyline geometry** — 6 exact formats — Rodeo: — — polyline outlines; tekla-db1-sdk reads these
- [ ] ⬜ **Arc geometry** — 6 exact formats — Rodeo: — — arc segments; tekla-db1-sdk reads these
- [ ] ⬜ **Plates** — 6 exact formats — Rodeo: — — plate outlines and thickness; tekla-db1-sdk reads these
- [ ] ⬜ **Shapes (profiles)** — 6 exact formats — Rodeo: — — profile geometry; tekla-db1-sdk reads these, some profiles unsupported (its own status)
- [ ] ⬜ **Rebar encodings** — all — Rodeo: — — rebar geometry; some rebar encodings are unsupported (tekla-db1-sdk)
- [ ] ⬜ **Concrete parts and other geometry** — all — Rodeo: — — not named in the SDK's read list; not decoded

### Attributes, materials and relations

Code: none yet.

- [ ] ⬜ **User-defined attributes (UDA)** — 6 exact formats — Rodeo: — — user attribute values per object; tekla-db1-sdk reads these
- [ ] ⬜ **Materials** — 6 exact formats — Rodeo: — — material grades and names; tekla-db1-sdk reads these
- [ ] ⬜ **Relationships between objects** — 6 exact formats — Rodeo: — — links between parts and their connections; tekla-db1-sdk reads these
- [ ] ⬜ **Joints** — 6 exact formats — Rodeo: — — connection objects; tekla-db1-sdk reads these
- [ ] ⬜ **Macros (components)** — 6 exact formats — Rodeo: — — parametric macro instances; tekla-db1-sdk reads these
- [ ] ⬜ **Numbering (`.db2`)** — `.db2` — Rodeo: — — numbering database, a separate file; not read

### Catalogs

Code: none yet.

- [ ] ⬜ **`xslib.db1` component catalog** — model-local catalogs — Rodeo: — — component definitions the model uses; tekla-db1-sdk reads these, and the way sections resolve from model-local catalogs is shown in its code
- [ ] ⬜ **LIS profile catalog** — model-local catalogs — Rodeo: — — section profile catalog; tekla-db1-sdk reads these
- [ ] ⬜ **Profile names and dimensions used by the model** — all — Rodeo: — — the section names a member refers to and their dimensions; resolved through the catalogs above, which tekla-db1-sdk reads

### Other Tekla files

Code: none yet.

- [ ] ⬜ **`TeklaStructuresModel.xml`** — 2021 onward (docs) — Rodeo: — — model folder file that names the model and the version last saved with; XML, not inside the `.db1`
- [ ] ⬜ **`.db6` analysis database** — unconfirmed — Rodeo: — — a 2026 Chinese-language support page names it; its own support pages disagree; not verified
- [ ] ⬜ **`.tsc` exported shape file** — all — Rodeo: — — exported shape; tekla-db1-sdk lists it as a format it reads, not documented here
- [ ] ⬜ **`.tsep` extension package** — all — Rodeo: — — Tekla Warehouse package; only Tekla's file-type reference names it; no spec or reader
- [ ] ⬜ **Xsteel's own formats** — Xsteel (separate Tekla product) — Rodeo: — — not checked

## Open questions

- No public spec exists for the `.db1` header or table layout by Tekla release. The six exact internal formats are known only through tekla-db1-sdk's generated schemas.
- The mapping from internal format versions to Tekla Structures releases is not published by any source read.
- What the kind byte (0x80 to 0x8F) means is not stated.
- Whether `.db6` is a real Tekla extension is unconfirmed; the sources disagree.
- Some profiles and rebar encodings are unsupported in tekla-db1-sdk, and its status says full visual parity is not reached. Which ones is not listed in the survey.
- How the gzip wrapper and the table end delimiter relate to the table count is not stated.

## Next

1. Read tekla-db1-sdk's `src/container.cpp` (AGPL-3.0, so Rodeo can read it but porting needs the licence decision) for `parse_header`, the gzip check and the table delimiters; that fills the header and table lines.
2. Use its generated schemas (`codegen/README.md`) for one exact internal format (the newest, 9.66, first) to decode the model-object table into Rodeo's model.
3. Decode straight members and their profiles (the geometry lines) first, since they are most of a steel model and sections resolve through the catalogs.
4. Read the `xslib.db1` component catalog and the LIS profile catalog, so a member's section name becomes a real profile.
5. Use the IFC route Rodeo already reads (`web/src/import/ifc.ts`) as the reference for the same model: a Tekla IFC export of one sample is the check for the decoded geometry.
6. Map the internal format string to Tekla releases from `TeklaStructuresModel.xml` on sample models, to fill the Versions table.
