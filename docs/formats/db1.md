# Tekla Structures (.db1)

Trimble's Tekla Structures model. A `.db1` is the model database: the steel and concrete members, plates, bolts, welds, materials, attributes and joints of a building, held in Tekla's Xsteel database format. The file starts with the ASCII text `Xsteel`, a kind byte, the internal format version and (in 8.95) a UUID, and it may be wrapped in gzip. Its tables are delimited by `66 C0 CE DB` and end with a footer. The format is closed; the one open reader is an early-alpha C++ SDK (AGPL-3.0) that decodes six internal format versions. Rodeo reads 8.95 models: their steel members come in as 3D bodies. Other internal formats are refused by name, and the importer says to export IFC from Tekla Structures and import that.

| | |
|---|---|
| Kind | program |
| Extensions | `.db1` (model), `.db2` (numbering), `.db6` (analysis, unconfirmed), `.tsc` (exported shape), `.tsep` (extension package) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#tekla-structures-db1) has the import/export tick for every version. Tekla also saves IFC, which Rodeo reads |
| Byte notes | the header, the delimiter and the footer are below; the table and record layout is in the Ledger |
| Rodeo code | the package `@rodeo.build/tekla` ([web/packages/tekla](../../web/packages/tekla)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`): `web/packages/tekla/src/read.ts` (readTekla: 8.95 members), `tekla-container.ts` (header, tables, records), `tekla-profile.ts` (section strings to outlines), `tekla-sections.ts` (standard section tables, keyed by Tekla names: FreeCAD BIM profiles for the European I sections, vivid-orange/Taxonomy for the American W, HP, C and L shapes; licences in `web/public/licences/`), `tekla-schema.ts` (generated 8.95 table and field list, from the SDK). Wired as the `tekla` mesh format in `web/src/app/meshImport.ts` and `web/src/convert/read.ts` (File › Import › Import Tekla…, File › Open, drop, the converter); the reader is also in Rust (`web/packages/tekla/rust`, `readTekla`, `readTeklaContainer` and `teklaSection` step for step, built to `tekla.wasm`, 2026-12-09), which the editor's import and the converter fetch the first time a .db1 file is read |
| Checks | `web/packages/tekla/src/tekla.check.ts`: profile parser, sweep bounding boxes, synthetic container walk, 7.82 refusal; `TEKLA_SAMPLES=<folder>` walks the models and writes OBJ files; `web/packages/tekla/src/teklaWasm.check.ts` (2026-12-09): `tekla.wasm` against the TypeScript, the same model, container, section or error to the bit, on 13,364 comparisons (made-up containers and 8.95 databases whole, cut short and with bytes changed, profile strings, the public samples) and a 30,000-member model (2.22 MB: TypeScript 609 ms, tekla.wasm 366 ms) |
| References | [SchoolerN1/tekla-db1-sdk](https://github.com/SchoolerN1/tekla-db1-sdk) (AGPL-3.0; C++20; early alpha 0.1.0; `src/container.cpp` header, table and delimiter rules; `src/generated/schemas.cpp` exact schemas for 8.74, 8.95, 9.08, 9.21, 9.52 and 9.66; the SDK's support matrix; its `codegen/` generator). Tekla Structures Open API (.NET, needs Tekla running; the examples repo is BSD-3-Clause, the API closed). [TrimbleSolutionsCorporation/HeadlessTeklaStructuresExample](https://github.com/TrimbleSolutionsCorporation/HeadlessTeklaStructuresExample) (needs a Tekla install). [razorcx/ifc-export](https://github.com/razorcx/ifc-export) (no licence; shows Tekla's own IFC export through its API, stale 2018) |
| Test files | four public models, in `version-samples/tekla/` (see Test files below) |
| Last swept | 2026-12-07 against `be6cad30` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Internal format 7.82 (Tekla Structures 19.0, from install paths in two samples) | ASCII `Xsteel` (bytes 0 to 5), kind byte `0x81`, a space, `7.82`, then `01 00 00 00` straight away: no UUID. Then `BC C0 CE DB`, the header's own delimiter | Table count is 228 (8.95: 326). The container walks (plain footers, 66 C0 CE DB delimiters). Its schema is not in tekla-db1-sdk | 🟡 framing walks on two samples; schema ⬜ |
| Internal format 8.95 (Tekla Structures 2020 SP3, from one model's XML) | `Xsteel`, kind byte `0x85`, a space, `8.95`, a space, then a 36-character hyphenated UUID; `01 00 00 00` and `BC C0 CE DB` follow | The SDK's exact schema (326 tables, positional). Parts read here | 🟡 members read on two samples |
| Internal format 8.74, 9.08, 9.21, 9.52, 9.66 | Same header, internal format `8.74` (and so on) | Exact schemas in tekla-db1-sdk. Not read here: no public sample yet | ⬜ nothing read |
| Other internal formats | Same header with another internal format string | Unknown; tekla-db1-sdk fails on them explicitly | ⬜ nothing read |
| Tekla Structures release (model folder) | Not in the `.db1`. `TeklaStructuresModel.xml` in the model folder names the model and the Tekla version it was last saved with | Only one XML had a Version element (2020 SP3, with internal 8.95). The 7.82 samples' XML has empty Name and Version; their install paths say 19.0 | 🟡 read by hand, not by Rodeo |

## Ledger

Every part of the file, from the outside in. The 8.95 part table, its attribute rows, the string table and the coordinate-system rows are read; everything else is ⬜ or 🟠.

### Header and container

Code: `tekla-container.ts` (`readTeklaContainer`).

- [x] ✅ **Magic `Xsteel`** — all — Rodeo: reads — ASCII at bytes 0 to 5 in every sample
- [ ] 🟡 **Kind byte** — 7.82, 8.95 — Rodeo: checked to be 0x80 to 0x8F — observed 0x81 (7.82) and 0x85 (8.95); what the value means is not known (a flag or a Tekla product code)
- [ ] 🟡 **Internal format string and UUID** — 8.95 (UUID), 7.82 (none) — Rodeo: reads — the dotted version, then a space and a UUID when one follows; with no space the header has no UUID. The meaning of `01 00 00 00` after the header is not known
- [x] ✅ **gzip wrapper** — all — Rodeo: reads — every sample is a gzip member; inflated with `gzip.ts`
- [x] ✅ **Table end delimiter** `66 C0 CE DB` — all — Rodeo: reads — counts 326 in an 8.95 model and 228 in 7.82; each table section ends with it. The header's own `BC C0 CE DB` is not a table end (the SDK searches only for the 66 form, and the walk agrees)
- [x] ✅ **Footer `4F 61 BC 00`** — all — Rodeo: reads — the last table ends `00 4F 61 BC 00`
- [ ] 🟡 **Table footers (plain, keyed, connected)** — all — Rodeo: reads (the SDK's three footer forms, tried in turn) — which form each table uses is not tallied; the sample walks only needed the plain form to parse all 326 tables of 8.95
- [ ] 🟡 **Table header and records** — all — Rodeo: reads — the tuple size, the field count, one descriptor per field; each record is a marker byte, the tuple, then 8 trailer bytes. Marker bit `0x08` set means an invisible (deleted) row. The trailer's meaning is not known
- [ ] 🟡 **Global section before the first table** — all — Rodeo: skipped — the bytes before the first `66 C0 CE DB` (the header and one section the SDK also drops) are not decoded

### Model objects and geometry

Code: `read.ts` (`readTekla`), `tekla-profile.ts`.

- [ ] 🟡 **Parts (the `part` table, 8.95 ordinal 274, tuple 64)** — 8.95 — Rodeo: reads — id, part attribute id, PositioningAttrId (offsets), GeometryTreeRootId (contour plates), coordinate-system attribute id, origin (csys_x, csys_y, csys_z) and csys_length. p1 and p2 are not used
- [ ] 🟡 **Straight members (beams, columns, braces)** — 8.95 — Rodeo: reads — swept from the origin along xdir (from coordsys_attr) for csys_length, with ydir across; z is xdir × ydir. Checked on the Renato model: HP piles run 6000 mm up from z 0 and W beams sit at z 2874 and 5874. Start offsets (StartOffsetX, Y, Z in the `positioning` table, row chosen by PositioningAttrId) move the start; EndOffsetX lengthens or shortens the member along X. EndOffsetY and Z, PositionOnPlane, PositionAtDepth and Rotation are read but not applied (all Rotation values in the sample are 0; the plane and depth enum order is not confirmed). The offset convention is ours, not the SDK's (its straight_extrusion ignores offsets): unverified against a Tekla drawing
- [ ] ⬜ **Polyline geometry (curved beams and polybeams)** — 8.95 — Rodeo: — — persisted zero-radius polyline paths and legacy arcs (tekla-db1-sdk `curved_beam_geometry`, `geometry_tree_node`); not decoded
- [ ] ⬜ **Arc geometry** — 8.95 — Rodeo: — — circular-arc members (tekla-db1-sdk legacy arcs); not decoded
- [ ] 🟡 **Flat plates (`PL`, `PLT`, `FL`, `BL`)** — 8.95 — Rodeo: reads — thickness × width as a box, from the name (source `name`, exact). No flat plate in the samples' part list was checked against a drawing
- [ ] 🟡 **Contour plates (`CH…`, polygon table)** — 8.95 — Rodeo: reads — part → `GeometryTreeRootId` → `geometry_tree_node` (Type 1 = contour, GeometryId) → `old_partpolygon_898` (x1..x10, y1..y10, terminated by types = 2147483647). The outline is the stored order when it traces the polygon, else the convex hull (a bow-tie corner set in the sample). Thickness is the leading number of the CH name, extruded along the plate's normal (csys X × Y). Chamfers (types with dx) are not applied. 54 of 66 read; 12 counted as `unread contour plate` (CH6000 is taken as implausible, over 1000 mm). Not checked against a drawing
- [ ] 🟡 **Profile strings (section names)** — 8.95 — Rodeo: reads — the attribute's `prof` or `Geometry` text, then the string chain at `ParameterStringId` (the `string` table's `next_id` links). Seen: `HP310X79`, `W250X73`, `C100X40X17X2`, `L102X102X9.5`, `PD50*5`
- [ ] 🟡 **Standard section outlines** — 8.95 — Rodeo: reads — from tables in `tekla-sections.ts`: European I (HEA, HEB, HEM, IPE, UB, UC: FreeCAD BIM profiles, LGPL-2.1), American W and HP (Taxonomy, MIT, matched by depth within 12 mm and by mass to the kg/m: Tekla W250X73 = AISC W10x49, HP310X79 = HP12x53), American channels and angles (L by legs within 2.5 mm and thickness within 0.6 mm; L102X102X9.5 = L4X4X3/8, 101.6 mm). Tubes, bars and plates come from the name's numbers (exact). Only the shapes with no table (the cold-formed lipped `C100X40X17X2`, UPN without a table, and IPN) are drawn by rule with stated proportions and named in the import's warnings (members per profile). In the Renato model, 6 members are approximate (all C100X40X17X2); the rest are exact
- [ ] ⬜ **Rebar encodings** — all — Rodeo: — — 67 rebar rows counted as `reinforcement`; not decoded
- [ ] ⬜ **Concrete parts** — 8.95 — Rodeo: — — parts whose material is `CONCRETO_ARMADO` are counted as `concrete part` (13 in the Renato model), not drawn
- [ ] ⬜ **Bolts** — 8.95 — Rodeo: — — the `bolt` table's visible rows are counted (66 in the Renato model), not drawn
- [ ] ⬜ **Welds** — 8.95 — Rodeo: — — the `welding` table's visible rows are counted (266), not drawn

### Attributes, materials and relations

Code: none beyond the part attribute rows.

- [ ] 🟡 **Part attribute rows** (`old_part_attr_911` and its older siblings, first populated table wins) — 8.95 — Rodeo: reads — profile, material (`mat`), class (`ryhma`, Tekla's class number: 1 and 2 columns, 3 beams, 99 plates and angles, 7 footings in the sample), name (`ben`). Other fields (assembly position, flags, pour phase) are not read
- [ ] 🟡 **Materials** — 8.95 — Rodeo: reads (the material text only) — `A36`, `A572-GR.50`, `FE510D`, `CONCRETO_ARMADO`
- [ ] ⬜ **User-defined attributes (UDA)** — 8.95 — Rodeo: — — `numattr`, `strattr` and their attribute tables; not read
- [ ] ⬜ **Relationships between objects** — 8.95 — Rodeo: — — `relation`, `connected_to`, `part_of`; not read
- [ ] ⬜ **Joints** — 8.95 — Rodeo: — — `joint`; not read
- [ ] ⬜ **Macros (components)** — 8.95 — Rodeo: — — `macro`; not read
- [ ] ⬜ **Numbering (`.db2`)** — `.db2` — Rodeo: — — numbering database, a separate file; not read
- [ ] 🟠 **Coordinate systems** — 8.95 — Rodeo: reads — `coordsys_attr` (xdir, ydir), joined by `csys_attr_id`. The `coordsys` table (origin, length per coordinate system) is not used

### Catalogs

Code: none.

- [ ] ⬜ **`xslib.db1` component catalog** — model-local catalogs — Rodeo: — — each sample folder holds one (1.9 to 11 MB); tekla-db1-sdk reads it through its component-catalog path. Not read here
- [ ] ⬜ **LIS profile catalog** — model-local catalogs — Rodeo: — — section profile catalog; not read. The standard tables would come from here or from Tekla's own install
- [ ] 🟡 **Profile names and dimensions used by the model** — 8.95 — Rodeo: reads names; dimensions only by the rule in the Model objects section

### Other Tekla files

Code: none.

- [ ] 🟡 **`TeklaStructuresModel.xml`** — 2020 onward (samples) — Rodeo: — — model folder file with the model's Name and Version (2020 SP3 in the 8.95 sample); the 7.82 samples' copies have empty Name and Version
- [ ] 🟠 **`.db2` numbering** — `.db2` — Rodeo: — — 32 to 574 bytes in the samples; not decoded
- [ ] ⬜ **`.db6` analysis database** — unconfirmed — Rodeo: — — a 2026 Chinese-language support page names it; its own support pages disagree; not verified
- [ ] ⬜ **`.tsc` exported shape file** — all — Rodeo: — — exported shape; tekla-db1-sdk lists it as a format it reads, not documented here
- [ ] ⬜ **`.tsep` extension package** — all — Rodeo: — — Tekla Warehouse package; only Tekla's file-type reference names it; no spec or reader
- [ ] ⬜ **Xsteel's own formats** — Xsteel (separate Tekla product) — Rodeo: — — not checked
- [ ] ⬜ **`db1_bimst` working copies** — Tekla working files — Rodeo: — — named in other projects' notes (`*.db1_bimst`); not seen in the samples

## Test files

Four public models, kept in `version-samples/tekla/` with a `SOURCES.tsv` row for each. None has a licence in its repository, so they are used locally for tests and are not copied into the repository.

| Model | Source | Internal format | Result |
|---|---|---|---|
| `renatogcruz-estrutura-metalica/Modelo_estruturas_metalicas_BIM.db1` | github.com/renatogcruz/BIM-Modeling (Tekla 2020 SP3) | 8.95 | Round 1: 98 members, 9368 triangles. Round 2: 152 members, 10016 triangles (54 contour plates added), bounding box 8475 × 3475 × 7025 mm from (-238, -238, 0). 146 members exact, 6 approximate (C100X40X17X2). Skipped: 66 bolts, 266 welds, 67 rebar, 13 concrete, 12 contour plates not read |
| `renatogcruz-projero/Projero_metalico.db1` | same repo (Tekla 2020 SP3) | 8.95 | no members: the part table is empty; 20 other objects. Read to check the table walk only |
| `psdbim-excel-1246a/EXCEL-1246A-BLDG-B.db1` | github.com/PSDBIM/EXCEL-1246A-BLDG-B (install paths 19.0) | 7.82 | refused with the version and the IFC instruction. Its framing walks (228 tables; a 64-byte table holds 278 rows) |
| `mohsen-moh/MOHSEN.db1` | github.com/mohsen-azimi/publications (install paths 19.0) | 7.82 | refused as above. 6 rows in its 64-byte table |


## Open questions

- No public spec exists for the `.db1` header or table layout by Tekla release. The six exact internal formats are known only through tekla-db1-sdk's generated schemas.
- The 7.82 schema is not in tekla-db1-sdk. Its framing walks, and one 64-byte table has 278 rows in the EXCEL sample (possibly the parts; not verified). Two public 7.82 samples are the only ones found.
- The mapping from internal format to Tekla release is only partly known: 8.95 to 2020 SP3 (one XML), 7.82 to 19.0 (install paths in two samples).
- What the kind byte (0x80 to 0x8F) means is not stated (0x81 in 7.82, 0x85 in 8.95).
- What `01 00 00 00` after the header, and the 8 trailer bytes after each record, mean is not known.
- Whether `.db6` is a real Tekla extension is unconfirmed; the sources disagree.
- Start and end offsets are applied by our convention (start moves in X, Y, Z; end moves in X). The SDK does not apply them, so this is unverified against a Tekla drawing. Plane, depth and rotation are not applied; the plane and depth enum values are not confirmed.
- The section tables are open-licence proxies, not Tekla's own tables. Tekla's metric names (W250X73, HP310X79) are matched to the AISC shapes by depth and mass, which is a judgement; Tekla's own profile catalogue (LIS, or the install's files) would confirm them. No table has C100X40X17X2 (a Tekla cold-formed lipped channel); it stays approximate.
- The contour plates' outline and thickness are not checked against a drawing. The 12 unread ones and the bow-tie outline need a Tekla drawing to settle. Chamfers (types with dx) are ignored.
- A polygon record holds at most 10 corners (x1..x10). Its `no` field may number the records of a longer outline, but every polygon id in the 2020 sample has one record (14 records, 14 ids) and 54 plates share them, so how an outline of more than 10 corners is stored is not seen yet.
- Class colours are not read. Tekla's help documents only class 2 as red in text; the full default table is an image on help.trimble.com and no text source was found, so no colours are assigned.
- Which profiles and rebar encodings tekla-db1-sdk leaves unsupported is not listed in its survey; the SDK's support matrix names contour alternates and some rebar layouts.

## Next

1. Check the Renato model's members against its IFC export (Tekla writes one) for offsets, positions and the contour plates' outlines.
2. Read the 12 contour plates not yet read (their polygons and the CH6000 thickness) and the chamfer types.
3. Replace C100X40X17X2 with a table (a Tekla cold-formed profile list, if a licence allows it), and confirm the W and HP matches against Tekla's own profile catalogue.
4. Read the 7.82 part table (the 64-byte table with 278 rows in the EXCEL sample) and check it against the names and attributes, to decide whether 7.82 needs its own schema.
5. Decode the joints and bolt rows (`bolt`, 66 rows) to draw the plain bolt groups.
6. Tie the 8.95 header's kind byte and the table footers to the SDK's codegen manifests, to learn the other formats' schemas (9.66 first).
