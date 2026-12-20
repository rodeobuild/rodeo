# GeoJSON (.geojson, .json)

GeoJSON is a JSON format for geographic features: points, lines and areas with their properties, in longitude and latitude. It has no binary form and no container: a file is one JSON object, or a sequence of them (GeoJSON text sequences and newline-delimited files). It was published in 2008 as the GeoJSON format specification (geojson.org) and is standardised as IETF RFC 7946 (2016), which fixed the coordinate system to WGS 84 and removed the 2008 `crs` member. Both are free to read. Rodeo reads GeoJSON into the GIS import (File > Import, with the shapefile reader's sets: one set of points, lines or polygons per kind, each feature's properties as the attribute table). It writes none. The only other mention in the code is `web/scripts/admin-geo.ts`, a build script that reads two GeoJSON files to make the admin globe's land and country outlines, and is not an import.

| | |
|---|---|
| Kind | geo |
| Extensions | `.geojson` (`.json` is also used, with the same content) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#geojson-geojson) has the RFC 7946 row; the 2008 specification has no row yet |
| Byte notes | none (it is JSON text). The spec is the source: RFC 7946 (IETF) and the 2008 specification at geojson.org |
| Rodeo code | the package `@rodeo.build/geojson` ([web/packages/geojson](../../web/packages/geojson)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). read: `web/packages/geojson/src/read.ts` (`readGeoJson`, `parseGeoJson`), with the parts shared by the KML reader in `web/packages/shapefile/src/geo.ts` (`recordsOf`, `polygonOf`, `fieldsOf`, `shapefileSets`). Reached from File › Import › Shapefile (its picker takes `.geojson`, `.json`, `.kml` and `.kmz` too) and from a dropped or opened `.geojson` (`web/src/app/shapefileImport.ts`, `readGeoFile`). `web/scripts/admin-geo.ts` reads GeoJSON at build time for the admin globe (a script, not an import); the reader is also in Rust (`web/packages/geojson/rust`, built to `geojson.wasm`). Since 2026-12-14 readGeoJson and parseGeoJson read in its flat operation (op 2: `rust/src/flat.rs` on `rust/src/jb.rs`, a byte JSON parser with flat nodes; the answer is each kind's vertices and counts and the attribute table as two typed arrays and one string, made into read.ts's objects by `src/geojsonFlat.ts`) when the text has 600,000 characters or more, or 2,000 once the module is warm (the editor warms it while File › Import › Shapefile's picker is open, and after a .geojson was opened): warm, 1,000 features 1.34 ms against read.ts's 2.89, 100,000 (44 MB) 241 against 409. Ops 0 and 1, the first port (2026-12-09, every set as objects on format's JSON parser), were no faster than read.ts and stay as probes (readGeoJsonWasm, parseGeoJsonWasm) |
| Checks | `web/packages/geojson/src/geojson.check.ts` (hand-written cases; `GEOJSON_SAMPLES` walks the public files, and `GDAL_COUNTS` gives GDAL's counts); `web/packages/geojson/src/geojsonWasm.check.ts` (2026-12-09): `geojson.wasm` against read.ts, the same sets or message to the bit, on 3,778 comparisons (made-up documents, sequences and newline-delimited files of every geometry, properties and CRS, whole, cut and changed, nested 10,000 and 100,000 deep, and the 24 public samples) and a 15.0 MB file of 120,000 features (read.ts 243 ms, geojson.wasm 399 ms); since 2026-12-14 it compares op 2 too, on 3,000 made-up documents, 3,000 hand-written texts (numbers of every form, escapes and lone surrogates, repeated and integer-like keys, refused JSON, records trimmed of Unicode spaces), 200 wide and sparse tables, the samples, the big file (op 2 86 ms against read.ts's 177, first calls) and the deep files (op 2 hands them to read.ts), and the route either side of its gates; geojson.check.ts reads each of its texts through op 2 as well; `web/packages/geojson/src/geojsonRoute.check.ts` (2026-12-14) times every public sample and made-up files either side of both gates in fresh processes (unwarmed, warmed, reused) and fails a routed input that loses |
| References | RFC 7946 (IETF, free); the 2008 specification (geojson.org, free); RFC 8142 (GeoJSON text sequences, free). Open source: `@turf/helpers` and the other Turf modules (MIT) for geometry helpers; `geojson-vt` (ISC) for tiling; GDAL's GeoJSON driver (MIT) for its autotest fixtures, which are the public files below |
| Test files | GDAL autotest `ogr/data/geojson` (23 files, MIT, with the GDAL counts), and Natural Earth `ne_110m_admin_0_countries.geojson` (public domain), 177 countries, in the openvwx-scratch version-samples folder `geojson` (not in the repo). The RFC's examples are in the check |
| Last swept | 2026-12-06 against `e308d46c` |

## Versions

GeoJSON files carry no version number. A 2008-era file usually has a `crs` member at the top, and an RFC 7946 file has none and uses longitude and latitude in WGS 84 only. The two rows below are the published specifications.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| GeoJSON 2008 (geojson.org spec, revision 1.0) | `"crs"` member often present; default CRS `urn:ogc:def:crs:OGC:1.3:CRS84` | the first spec: named or linked `crs` member, any CRS | 🟡 read: the `crs` names CRS84, EPSG:4326 and the metre systems in `geojson.ts` are used; a link is not followed and other names are asked for on import. No VERSIONS.md row yet |
| GeoJSON RFC 7946 (IETF, 2016) | no `crs` member; WGS 84 longitude and latitude | `crs` removed, WGS 84 fixed, antimeridian and winding rules added, foreign members and `id` clarified | 🟡 read: every geometry type, properties, ids, text sequences; the antimeridian is not cut. VERSIONS.md row exists, unticked |

## Ledger

Every part of a GeoJSON file, from the outside in, as RFC 7946 names them.

### Document and top-level object

Code: `web/packages/geojson/src/read.ts` (`readGeoJson`, `documents`)

- [ ] 🟡 **JSON text in UTF-8** — RFC 7946 and 2008 — Rodeo: reads — a byte order mark is skipped; the text comes in already decoded, so the bytes are read as the caller decodes them (UTF-8 by the spec); invalid UTF-8 is not checked
- [x] ✅ **`type` member of the top-level object** — all — Rodeo: reads — `FeatureCollection`, `Feature` and each geometry type are read; `Topology` is refused with a reason; any other type is refused as not GeoJSON
- [ ] 🟡 **`bbox` member** — all — Rodeo: — — optional on any object; read as nothing: the bounds are computed from the features, so a file's own `bbox` is not used
- [ ] 🟡 **`crs` member (2008 only)** — 2008 — Rodeo: reads — the CRS table in the reader: CRS84, EPSG:4326, 4269, 4258 as longitude and latitude; the metre systems 3857, 900913, 3395, 27700, 2154, 3035, 28992, 2056, 2193, 3413, 3031, UTM zones (WGS 84 and ETRS89) and NAD83 UTM as projected metres; anything else (or a link) asked for on import (see the CRS section)
- [x] ✅ **Foreign members** — all — Rodeo: — — any extra member on any object is ignored without failing (checked: a top-level `name`, a feature's `custom`, a geometry's `extra`)

### Feature and FeatureCollection

Code: `web/packages/geojson/src/read.ts` (`readGeoJson`, `featureRecords`)

- [x] ✅ **`FeatureCollection` with `features` array** — all — Rodeo: reads — each feature is read in order; an empty collection gives no sets
- [x] ✅ **`Feature` with `geometry`** — all — Rodeo: reads — a geometry object is read by kind; a `null` geometry (or none) is counted as "no usable geometry" and its attributes are not imported
- [x] ✅ **`Feature` with `properties`** — all — Rodeo: reads — an object becomes the attribute table; `null` properties mean an empty table
- [x] ✅ **`Feature` with `id`** — RFC 7946 — Rodeo: reads — the id is a field named `id`, unless the properties already have one (checked: a string id and a number id)
- [x] ✅ **Property values** — all — Rodeo: reads — per key, a number field when every value is a number (with decimals, and an integer field when all are whole), a logical field when all are booleans, otherwise text; nested objects and arrays are text as JSON; the attribute table's keys are the union in first-seen order

### Geometry objects

Code: `web/packages/geojson/src/read.ts` (`partsOf`, `positions`, `lineOf`); `web/packages/shapefile/src/geo.ts` (`polygonOf`, `recordsOf`)

- [x] ✅ **`Point`** — all — Rodeo: reads — one point in the points set
- [x] ✅ **`MultiPoint`** — all — Rodeo: reads — one feature with its points in the points set (null members left out and counted)
- [x] ✅ **`LineString`** — all — Rodeo: reads — a line of two or more positions; one position is dropped and counted
- [x] ✅ **`MultiLineString`** — all — Rodeo: reads — one feature with its parts in the lines set
- [x] ✅ **`Polygon`** — all — Rodeo: reads — the first ring is the outline and the rest are holes; a ring's closing point is left off, a ring of fewer than three corners is dropped and counted, a ring not closed is closed by the reader and counted
- [x] ✅ **`MultiPolygon`** — all — Rodeo: reads — one feature with its polygons in the polygons set
- [x] ✅ **`GeometryCollection`** — all — Rodeo: reads — members are flattened and split by kind: a collection with a point and a line gives one record in the points set and one in the lines set, each with the feature's properties; nested collections are flattened
- [x] ✅ **Position: longitude, latitude, optional altitude** — all — Rodeo: reads — the first two numbers are longitude (x) and latitude (y); a third (or more) value is counted in the notes and not used in plan; a position that is not two numbers makes its feature count as broken and be left out
- [x] ✅ **Winding order** — RFC 7946 — Rodeo: reads — either winding is accepted: every outline is turned clockwise and every hole anticlockwise, as the shapefile reader makes them, so the import reads both alike (RFC 7946 has the outer ring counter-clockwise, so most files are turned)
- [ ] 🟡 **Antimeridian and poles** — RFC 7946 — Rodeo: reads — read as written: a line or polygon crossing 180 degrees is one part running across the whole map, not cut (RFC 7946 section 3.1.9 says to cut it), and the bounds are the file's own extremes
- [ ] 🟡 **Geometry `bbox`** — all — Rodeo: — — a geometry's own `bbox` is not used; the bounds are computed from the features
- [x] ✅ **Null geometry and empty geometry** — all — Rodeo: reads — a null geometry, or one with no positions left after the rules above, is counted and its feature is left out of the sets

### Coordinate reference system

Code: `web/packages/geojson/src/read.ts` (`crsOf`, `METRE_SYSTEMS`, `GEOGRAPHIC_SYSTEMS`)

- [x] ✅ **WGS 84 longitude and latitude (RFC 7946)** — RFC 7946 — Rodeo: reads — the set's system is WGS 84 geographic when there is no `crs` member, so the import projects it onto a plane about the data's centre (as it does for a .prj's geographic system)
- [ ] 🟡 **Named or linked `crs` (2008)** — 2008 — Rodeo: reads — a `name` in the table above gives its system (EPSG codes, CRS84, UTM zones); a `link` is not followed, and an unknown name gives no system, so the import asks for the units. Projected metre systems are placed by the import's plane (their metres), not reprojected; the others are not reprojected at all

## Open questions

- Reader fixes (2026-12-09, with the Rust port): text that is not JSON is refused with one fixed message ("it isn't GeoJSON: its text isn't JSON") rather than the engine's own JSON.parse wording, which differs between engines; a feature's properties start with no prototype, so a property named `__proto__` is kept. The 24 public samples read the same, but for the one that is not JSON, whose message is now the fixed one.
- The 2008 spec and RFC 7946 disagree on what a 2008 file may hold (any CRS, the `crs` member); files in the wild mix the two. Rodeo reads the systems in the table and asks the units for the rest. Whether a non-WGS 84 geographic file (EPSG:4269, say) should be shifted to WGS 84 is not decided; the datum difference is a few metres.
- GDAL reads more of a broken file than Rodeo does. `gdal-ogr_geojson_14.geojson` (GDAL's robustness test, 27 features): GDAL reads 10 features with a geometry; Rodeo reads 5, because it counts a feature with a broken member (a `coordinates` that is not an array, a polygon with no outer ring) as having no usable geometry and leaves it out. Whether to read more of a partly broken geometry is not decided.
- `gdal-stac_item.json` (GDAL's STAC item, a Feature with a trailing comma inside an array) is refused by Rodeo as not GeoJSON (strict JSON), and GDAL reads it. Whether a reader should accept trailing commas is not decided; strict is what RFC 8259 says.
- Winding is turned for every outline (RFC 7946's counter-clockwise outer rings become the shapefile reader's clockwise). A file that is already wrong is turned the same way, so no note is written for it.
- The antimeridian is not cut (see its line). A country or line that crosses 180 degrees would import as one part spanning the whole map.
- TopoJSON is refused with a reason; it is a different format that GeoJSON tools write from it.

## Next

1. Cut lines and polygons that cross the antimeridian (RFC 7946 section 3.1.9) in the reader, so a world file imports as it is drawn. Moves the `Antimeridian and poles` line from 🟡 to ✅.
2. Decode TopoJSON (`"type":"Topology"`: quantized, delta-encoded arcs and the transform; objects of arcs by index) in the reader, instead of refusing it. Adds a TopoJSON line.
3. Reproject the 2008 projected systems in the table to WGS 84 when the import asks for a geographic plane, or confirm the import's plane is right for a British National Grid file (the check has its numbers). Moves the `Named or linked crs` line from 🟡 to ✅.
4. Decide on trailing commas and other lenient JSON that GDAL reads (`gdal-stac_item.json`), and on reading more of a partly broken geometry (`gdal-ogr_geojson_14.geojson`). Moves the `Feature` and `Position` lines only if the decision changes what is read.
5. Keep the `bbox` member of a file as the drawing's bounds when it has one (RFC 7946 section 5). Moves the `bbox` line from 🟡 to ✅.
6. Run the import in the app on Natural Earth (`ne_110m_admin_0_countries`, 177 polygons) and on a Feature with a projected `crs`, to see the import's message and the layers it makes.
