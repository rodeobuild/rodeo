# CityJSON (.city.json, .cityjson, .city.jsonl)

CityJSON is the JSON encoding of the CityGML city model, published by the CityJSON community (cityjson.org) and maintained as an open specification. A file holds a header (`"type": "CityJSON"`, `"version"`, the vertex `transform`, the metadata and the appearance) and a `CityObjects` map of city objects, each with its geometry at one or more levels of detail. Vertices are stored as integers and placed by the transform. CityJSONSeq (`.city.jsonl`) is one header line and then one CityJSONFeature a line, each with its own vertices. Both are published and free to read.

| | |
|---|---|
| Kind | geo |
| Extensions | `.city.json`, `.cityjson`, `.city.jsonl`. A plain `.json` or `.jsonl` is CityJSON when its head holds `"type": "CityJSON"` (or an opening `"CityObjects"` key) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#cityjson-json-cityjson-cityjsonl) has the import/export tick for 1.0, 1.1 and 2.0 and CityJSONSeq |
| Byte notes | none: the text is read as JSON with JavaScript's rules (`JSON.parse`), and the CityJSON specification is the byte source |
| Rodeo code | the package `@rodeo.build/cityjson` ([web/packages/cityjson](../../web/packages/cityjson)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). The reader is `web/packages/cityjson/src/read.ts` (`readCityJson`, `parseCityJson`, `isCityJson`), in TypeScript. The same reader in Rust is `web/packages/cityjson/rust` (crate `rodeo-cityjson`, built to `web/packages/cityjson/cityjson.wasm`, 2026-12-09; operation 0 is `parseCityJson`, operation 1 is `readCityJson`, operation 2 (2026-12-12) `parseCityJson` with each part's faces as one list of numbers, 9 a triangle, made rows by `parseCityJsonWasm` in `src/index.ts`). The editor and the converter read CityJSON in TypeScript: `src/index.ts` sends a text of 500,000 to 3,500,000 characters to the module (operation 2; `ROUTE_MIN_CHARS`, `ROUTE_MAX_CHARS`, line `Performance`), and the editor's import and the converter load it (`withWasm`, 2026-12-12); shorter and longer texts, and readCityJson, are read in TypeScript, so it serves Rust programs and the check. The triangulation and colour helpers are shared with the CityGML reader (`rodeo-citygml`, `web/packages/citygml/rust`) |
| Checks | `web/packages/cityjson/src/cityjson.check.ts`: 34 checks on CityJSON documents written in code (1.0, 1.1, 2.0). `web/packages/cityjson/src/cityjsonWasm.check.ts` (2026-12-09): the Rust module against `read.ts` to the bit, in both operations: its JSON parser against `JSON.parse` on 43 edge cases and 4,000 made-up texts, each with two changed copies (numbers, every escape, surrogates, repeated, integer-like and `__proto__` keys, refused texts); 6,000 made-up CityJSON and CityJSONSeq files whole, cut and damaged (`CITYJSON_WASM_FILES`); 20 made-up documents for the parts no public file holds (every geometry kind, semantics on each, templates, a geographic CRS, CityJSONSeq features, appearance and textures); the 32 public samples (`CITYJSON_SAMPLES`); a made-up 27.6 MB file of 40,000 buildings (`CITYJSON_BIG`: JSON.parse 0.13 to 0.32 s, read.ts 0.9 s, cityjson.wasm 1.6 to 1.8 s); and the routing with the module unloaded. Every operation 0 reading is also read by operation 2 with its rows made in index.ts and compared. 42,199 comparisons agree. `web/packages/cityjson/src/cityjsonRoute.check.ts` (2026-12-12) times read.ts against operation 2 + rows on the public samples and made-up files of 1,000 to 40,000 buildings, warm and on a fresh instance's first call, and fails if a routed text is slower. A text holding an unpaired surrogate cannot be passed to WebAssembly: the slot refuses it and the TypeScript reads it |
| References | CityJSON specification 1.0, 1.1 and 2.0 (cityjson.org, free). cjio (MIT, Python), the reference loader and validator used to prove the counts in the CityGML page's CityJSON section |
| Test files | Public CityJSON files in the scratch folder `version-samples/citygml` (outside the repo, never committed): `cityjson-1.0` (13), `cityjson-1.1` (14), `cityjson-2.0` (4), and one derived CityJSONSeq in `cityjson-2.0/seq`, made by splitting `rotterdam_subset.json` (not a public file). Each row in `SOURCES.tsv` names its URL, licence and note |
| Last swept | 2026-12-09 against `9a031e5e` |

## Versions

A CityJSON file names its version in the header's `"version"` member. The reader reads a non-string value as `unknown`.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| CityJSON 1.0 | `"version": "1.0"` | the first layout: optional `transform`, geometry templates for instances, extensions named with `+` | 🟡 13 public files read, counts equal cjio's on all 13 |
| CityJSON 1.1 | `"version": "1.1"` | the `transform` is in the files from the start; materials and composite solids in the samples | 🟡 14 public files read, counts equal cjio's on all 14 |
| CityJSON 2.0 | `"version": "2.0"` | appearance themes (`default-theme-material`), the metadata CRS as a URL, CityJSONSeq | 🟡 4 public files read, counts equal cjio's on all 4; the seq is derived, not public |

## Ledger

One line per part, from the file outward. The statuses match the CityGML page's CityJSON section, which holds the counts and the samples.

### Header and vertices

Code: `web/packages/cityjson/src/read.ts`

- [x] ✅ **`transform` (scale and translate of the integer vertices)** — 1.0 (absent in `example.json`), 1.1, 2.0 — Rodeo: reads — each vertex is `v * scale + translate`; the transform must be exactly three numbers per member, else it is not used. The bounding box equals cjio's on every file
- [x] ✅ **`vertices`** — all — Rodeo: reads — the count equals cjio's on every file (in a CityJSONSeq, each feature's own list counts)
- [ ] 🟡 **`metadata.referenceSystem`** — all — Rodeo: reads — the CRS is named in the warnings; a geographic EPSG code (4000 to 4999, 6697, 4979) is converted to metres about the first vertex (checked in code). Every public file is projected or unnamed, so the geographic path has no public file

### City objects

- [x] ✅ **Highest LoD of each object** — all — Rodeo: reads — only the object's highest `lod` is read; the lower ones are counted (`lowerLod`). The counts equal cjio's highest-LoD counts on every file
- [x] ✅ **Geometry `MultiSurface`, `CompositeSurface`, `Solid`, `CompositeSolid`** — all — Rodeo: reads — surfaces at the depth their nesting gives (1, 2 or 3 levels), each ring with its holes triangulated. Polygon counts equal cjio's on every file that holds them. The triangles are not compared with an oracle
- [ ] 🟡 **`MultiSolid`** — 1.1 and 2.0 — Rodeo: reads (the same walk as `CompositeSolid`). No public file with one was found and no check names it
- [ ] 🟡 **`MultiPoint` and `MultiLineString`** — all — Rodeo: reads a point and a line into the tree, tagged with the object's type. Checked in code only; no public file holds either
- [ ] 🟡 **`GeometryInstance` with `geometry-templates`** — 1.0 (`example.json`), 2.0 (`dummy.json`) — Rodeo: reads — the template's polygons placed by `transformationMatrix` (row-major 4x4) on each template vertex, plus the reference point `vertices[boundaries[0]]`. Polygon counts equal cjio's, but cjio does not place instances, so the placement is the specification's reading, checked in code
- [ ] 🟡 **`CityObjects`, `type`, `parents`** — all — Rodeo: reads — every object is read, a `CityObjectGroup` included; a part's group is its root's name (`parents` followed up). Object counts by type equal cjio's on every file
- [ ] 🟡 **`attributes`** — all — Rodeo: reads — into each part's Object Info set `CityJSON attributes` (numbers, booleans and text; nested keys dotted). Checked in code; not yet seen in the app
- [x] ✅ **`semantics` (`surfaces` and `values`)** — 1.0, 1.1, 2.0 — Rodeo: reads — each polygon's kind is its semantic surface's `type`; the semantic counts equal cjio's on every file. A polygon with no semantic is classed by its normal for a building and by its object's type otherwise
- [ ] 🟡 **Degenerate rings** — all — Rodeo: skipped and counted (`polygon with no exterior`, `degenerate polygon`). `example.json` has 21 rings on two distinct corners, `delft.json` 4 zero-area triangles; cjio agrees once both are left out

### Appearance

- [ ] 🟡 **`appearance` `materials` (`diffuseColor`) by theme** — 1.0, 1.1, 2.0 — Rodeo: reads — a polygon takes its material's diffuse colour through the default theme (`default-theme-material`), else the first theme. Checked in code; the public `mt-1.json`, `mt-2.json` and `multisurface_with_material.json` are read, their colours not compared
- [ ] ⬜ **`appearance` `textures` and a geometry's `texture`** — 1.0 on — Rodeo: counted (`textures`), not read. `rotterdam_subset.json` (2.0) has 16 textured geometries; the surfaces take their material colour

### Extensions and sequences

- [ ] 🟡 **`+` extensions** — 1.0 on — Rodeo: reads — an extension object (`+Noise`, `+Potato`) is read by its geometry like any object, its `+` attributes kept in Object Info. `montreal_noise.json` (690 polygons) and `noise_data.json` read, polygon counts equal cjio's
- [ ] 🟡 **CityJSONSeq (`.city.jsonl`)** — 2.0 — Rodeo: reads — a header line (the transform, metadata, templates), then one CityJSONFeature per line with its own vertices; read as one file. No public CityJSONSeq was found; `cityjson-2.0/seq/rotterdam_subset_seq.city.jsonl` is derived, and reads with the same objects, surface kinds and bounding box

## Open questions

- Reader fixes (2026-12-09, with the Rust port; the 32 public samples read the same before and after): the counts by object type, surface kind, semantic kind and skipped kind have no prototype until they are copied out, so a key from the file such as `constructor` counts as itself; a coordinate that is not a number reads as NaN; a `transform` member that is not exactly three numbers is not used; a version, class, type or semantic type that is not a string is handled rather than thrown on; a `geometry` or `CityObjects` member that is not an object reads as empty; maxima and pushes are loops, not spread arguments that overflow the stack on a huge list; a text, or a CityJSONSeq line, that is not JSON is refused with Rodeo's own message rather than the engine's JSON.parse error, which differs between browsers.
- CityJSON LoD: only the highest `lod` of each object is read. CityGML's reader reads every LoD slot, so a CityGML and a CityJSON of one city with several LoDs differ in their parts. Which is wanted is open: the highest LoD (CityJSON) or every LoD slot (CityGML).
- Appearance themes: the default theme's material is used when the file names one, else the first theme. A file whose themes disagree is read by one of them.
- Attributes: code-list values (`function` 1000, `31001_1000`) are kept as codes. Looking them up in the code lists named by `codeSpace` is open.
- Ring orientation is taken as the file gives it: the roof rings of the public files face up, and the reader does not flip them.
- Geographic files: the reader reads a geographic CRS's positions as latitude then longitude, as the CityGML reader does. CityJSON's own axis order for EPSG:4326 is not checked against a file; no public geographic CityJSON was found.
- Performance: the Rust reader is slower than the TypeScript one on the 27.6 MB, 40,000-building file (about 1.6 s against 0.9 s, measured 2026-12-09). Native profiling puts most of the time in allocation: the per-polygon triangulation, and the output tree of about 120,000 parts with a number list per face. So the module is not routed: the editor reads CityJSON in TypeScript until the Rust is faster. Profiled with a named build (2026-12-12) and made faster in the crate: its maps use a fast hasher, a surface kind's text and colour are made once per kind, the bucket key is one reused buffer, and ASCII text is widened byte by byte. Op 0 now takes about 950 ms against the TypeScript's 710 to 760 (op 99, the parse and write-back alone, 405). Of that, the crate's read is about 645 ms: the JSON parse 135 (V8's JSON.parse takes 120 to 126), emit 222 (earcut 78 of it), the parts' values 64, freeing the parsed and built trees 80. The rest, about 270, is the crossing: the 27.6 MB text in, and the answer out (61 MB encoded: 120,000 parts, each with a number list per face and its extras). The answer's shape is many small objects (`faces: number[][]`), so the crossing alone is more than any margin the crate could reach, and the reader stays TypeScript. A route would need a flat answer (each part's faces as one number list) that the editor's mesh import takes as it is. Tried 2026-12-12: operation 2 sends each part's faces as one Float64Array (decoded into one buffer, `oneBuffer`) and index.ts makes the rows with format's triangleRows (5 to 8 ms on the big file), and the parts' attributes are moved into the answer, not copied twice (citygml's `part_value_as`, `tree_top_as`). Still no margin (cityjsonRoute.check.ts): warm, 1.0 to 1.13 times read.ts on made-up files of 0.6 to 4 MB, 0.96 to 0.98 at 5 to 10 MB, 0.81 to 0.85 at 27.6 MB (822 against 701 ms); the public samples level but delft (1.46, its many-ringed polygons' triangulation). Its first numbers for a fresh instance's first call (1,206 against 735 on the big file) were the check's own doing: read.ts's answer was still held while the module was timed, so the module's call paid for collecting it. Timed from a collected heap (`node --expose-gc`), with the module instantiated from one compiled module as the editor's slot renews it, the module wins on the first call and warm from 0.6 to 3.5 MB (zurich_subset_lod2 8.0 against 11.3 ms first, 7.1 against 10.2 warm; delft 47.0 against 72.4 and 39.8 against 59.9; made-up files 1.06 to 1.11 warm, 1.15 to 1.42 first), is level from 4 to 10 MB, and slower at 27.6 MB on the first call (788.8 against 741.3; level warm), its JSON tree's allocations growing with the text. Under 0.5 MB both read in about a millisecond and some smallest samples are a hair slower in the module. So parseCityJson routes 500,000 to 3,500,000 characters (2026-12-12).

## Next

1. The Rust reader is routed only from 0.5 to 3.5 MB (line `Performance`): past that the crate's JSON tree is the cost. A JSON reader that keeps no tree for `vertices` and `boundaries` (numbers read straight into flat arrays), or a module that keeps its grown memory between imports, would be the next try; raise `ROUTE_MAX_CHARS` only where cityjsonRoute.check.ts shows a margin on the first call.
2. Find a public CityJSON with a `MultiSolid`, a `MultiPoint`, a `MultiLineString`, a geographic CRS and a CityJSONSeq, and compare each with cjio (lines `MultiSolid`, `MultiPoint and MultiLineString`, `metadata.referenceSystem`, `CityJSONSeq`).
3. Read CityJSON textures with `rotterdam_subset.json` (16 textured geometries) (line `appearance textures`).
