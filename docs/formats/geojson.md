# GeoJSON (.geojson)

GeoJSON is a JSON format for geographic features: points, lines and areas with their properties, in longitude and latitude. It has no binary form and no container: a file is one JSON object. It was published in 2008 as the GeoJSON format specification (geojson.org) and is standardised as IETF RFC 7946 (2016), which fixed the coordinate system to WGS 84 and removed the 2008 `crs` member. Both are free to read. Rodeo has no GeoJSON reader or writer; the only mention in the code is `web/scripts/admin-geo.ts`, a build script that reads two GeoJSON files to make the admin globe's land and country outlines, and is not an import.

| | |
|---|---|
| Kind | geo |
| Extensions | `.geojson` (`.json` is also used, with the same content) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#geojson-geojson) has the RFC 7946 row; the 2008 specification has no row yet |
| Byte notes | none yet. The spec is the source: RFC 7946 (IETF) and the 2008 specification at geojson.org |
| Rodeo code | none yet. `web/scripts/admin-geo.ts` reads GeoJSON at build time for the admin globe (a script, not an import) |
| Checks | none yet |
| References | RFC 7946 (IETF, free); the 2008 specification (geojson.org, free). Open source: `@turf/helpers` and the other Turf modules (MIT) for geometry helpers; `geojson-vt` (ISC) for tiling; the survey has no GeoJSON row, so these come from the projects themselves, not from a survey read |
| Test files | none checked yet. Use public data (natural earth, the RFC's own examples) rather than any private sample |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

GeoJSON files carry no version number. A 2008-era file usually has a `crs` member at the top, and an RFC 7946 file has none and uses longitude and latitude in WGS 84 only. The two rows below are the published specifications.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| GeoJSON 2008 (geojson.org spec, revision 1.0) | `"crs"` member often present; default CRS `urn:ogc:def:crs:OGC:1.3:CRS84` | the first spec: named or linked `crs` member, any CRS | ⬜ not read. No VERSIONS.md row yet |
| GeoJSON RFC 7946 (IETF, 2016) | no `crs` member; WGS 84 longitude and latitude | `crs` removed, WGS 84 fixed, antimeridian and winding rules added, foreign members and `id` clarified | ⬜ not read. VERSIONS.md row exists, unticked |

## Ledger

Every part of a GeoJSON file, from the outside in, as RFC 7946 names them. Nothing is read yet.

### Document and top-level object

Code: none yet

- [ ] ⬜ **JSON text in UTF-8** — RFC 7946 and 2008 — Rodeo: — — the text is UTF-8 (RFC 7946, section 8.1); a byte order mark and invalid UTF-8 are not checked
- [ ] ⬜ **`type` member of the top-level object** — all — Rodeo: — — one of `FeatureCollection`, `Feature` or a geometry type (`Point`, `MultiPoint`, `LineString`, `MultiLineString`, `Polygon`, `MultiPolygon`, `GeometryCollection`)
- [ ] ⬜ **`bbox` member** — all — Rodeo: — — optional array of 2n numbers (`[west, south, east, north]`, or with min and max altitude as 6); on any object
- [ ] ⬜ **`crs` member (2008 only)** — 2008 — Rodeo: — — a named or linked CRS object, default `urn:ogc:def:crs:OGC:1.3:CRS84`; removed by RFC 7946, which requires WGS 84 longitude and latitude
- [ ] ⬜ **Foreign members** — all — Rodeo: — — any extra member on any object is allowed; a reader must keep or ignore it without failing

### Feature and FeatureCollection

Code: none yet

- [ ] ⬜ **`FeatureCollection` with `features` array** — all — Rodeo: — — an array of Feature objects; may be empty
- [ ] ⬜ **`Feature` with `geometry`** — all — Rodeo: — — a geometry object, or `null` for a feature with no place
- [ ] ⬜ **`Feature` with `properties`** — all — Rodeo: — — an object of any JSON values, or `null`; the member itself is required
- [ ] ⬜ **`Feature` with `id`** — RFC 7946 — Rodeo: — — optional string or number, unique within the collection when present (RFC 7946, section 3.2)
- [ ] ⬜ **Property values** — all — Rodeo: — — strings, numbers, booleans, nulls, nested objects and arrays, as the JSON gives them; no schema

### Geometry objects

Code: none yet

- [ ] ⬜ **`Point`** — all — Rodeo: — — one position in `coordinates`
- [ ] ⬜ **`MultiPoint`** — all — Rodeo: — — array of positions
- [ ] ⬜ **`LineString`** — all — Rodeo: — — array of two or more positions
- [ ] ⬜ **`MultiLineString`** — all — Rodeo: — — array of line coordinate arrays
- [ ] ⬜ **`Polygon`** — all — Rodeo: — — array of linear rings: the first is the exterior, the rest holes; each ring is closed (first position equals last) and has four or more positions (RFC 7946, section 3.1.6)
- [ ] ⬜ **`MultiPolygon`** — all — Rodeo: — — array of polygon coordinate arrays
- [ ] ⬜ **`GeometryCollection`** — all — Rodeo: — — `geometries` array of geometry objects, each with its own type
- [ ] ⬜ **Position: longitude, latitude, optional altitude** — all — Rodeo: — — an array of two or more numbers; the first is longitude (x), the second latitude (y), and a third is altitude in metres (RFC 7946, section 3.1.1); extra elements should not be added
- [ ] ⬜ **Winding order** — RFC 7946 — Rodeo: — — exterior rings counter-clockwise and holes clockwise (the right-hand rule, RFC 7946 section 3.1.6); a reader should accept either and may fix it
- [ ] ⬜ **Antimeridian and poles** — RFC 7946 — Rodeo: — — lines and polygons crossing 180 degrees are cut at the antimeridian in RFC 7946 (section 3.1.9), so a reader may get a multi-part geometry where the file has one line across the map
- [ ] ⬜ **Geometry `bbox`** — all — Rodeo: — — the same `bbox` member on a geometry object, computed or given

### Coordinate reference system

Code: none yet

- [ ] ⬜ **WGS 84 longitude and latitude (RFC 7946)** — RFC 7946 — Rodeo: — — the only CRS RFC 7946 allows; positions are degrees
- [ ] ⬜ **Named or linked `crs` (2008)** — 2008 — Rodeo: — — a `name` such as `urn:ogc:def:crs:EPSG::27700` or a `link` to a CRS definition; the reader would need to reproject with a projection library

## Open questions

- The 2008 spec and RFC 7946 disagree on what a 2008 file may hold (any CRS, the `crs` member); files in the wild mix the two. Which rule Rodeo would follow for a file with a non-WGS 84 `crs` is not decided.
- Winding and antimeridian cuts are "should" rules in RFC 7946, so some files will not follow them. Whether a reader should repair them is not decided.
- No GeoJSON sample file has been checked against this page. The lines above are from the specifications, not from files.

## Next

1. Read a FeatureCollection of Point, LineString and Polygon features into plain shapes with their properties kept, without reprojection (lines `Feature with geometry`, `Point` to `Polygon`, `Feature with properties`).
2. Parse `MultiPoint`, `MultiLineString`, `MultiPolygon` and `GeometryCollection` (lines of the geometry section), then the `bbox` and foreign members kept as they are.
3. Decide the 2008 `crs` rule and the reprojection path, then read `crs` (line `Named or linked crs`), with a test file that carries an EPSG code.
4. Check winding and the antimeridian when an import brings polygons into a site model (lines `Winding order`, `Antimeridian and poles`).
5. Write a checker that runs RFC 7946's closed-ring and position-count rules against a file (the rules are in the lines above).
