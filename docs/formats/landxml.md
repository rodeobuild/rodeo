# LandXML (.xml)

LandXML is an XML exchange format for civil engineering and surveying data: terrain surfaces as triangulated networks, road and rail alignments with their profiles and cross-sections, survey points, land parcels and the survey observations behind them. It is published by LandXML.org as an XSD schema per version, and used by most civil design and survey programs. Its files are plain XML with no container, and the root element names the version. Nothing in LandXML is closed: the schema is free to read.

| | |
|---|---|
| Kind | geo |
| Extensions | `.xml` (no other extension is conventional) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#landxml-xml) has the four rows (1.0, 1.1, 1.2, 2.0) |
| Byte notes | none yet. The schema is the byte source: the XSD for each version at landxml.org |
| Rodeo code | none yet. Rodeo's generic XML reader `web/src/import/xml.ts` is a tree reader for Collada and is not a LandXML reader |
| Checks | none yet |
| References | LandXML XSD 1.0, 1.1, 1.2 and 2.0 (LandXML.org, free). Open source from the survey: OpenAEC-Foundation/open-bim-suite (LGPL-3.0, Rust; reads LandXML surfaces into meshes), nathancrews/LandXML2glTF (no licence in the API result), lekks/tin2dem (MIT, TIN to DEM), iskandern/KoTIN (Apache-2.0, a surface viewer), lutraconsulting/qgis-landxml-mesh-plugin (GPL-2.0-only: facts only) |
| Test files | none checked yet. The survey lists no LandXML sample set; use a file from a public survey or a program's documented example |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

The root element `LandXML` carries a `version` attribute and its `xmlns` names the schema. A file with no `version` attribute is taken as 1.0 by some readers (the survey's note). The survey lists 1.2 and 2.0 as the versions most readers handle.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| LandXML 1.0 | `<LandXML version="1.0">` or no `version` | the first published schema: units, surfaces, alignments, parcels, survey points | ⬜ not read |
| LandXML 1.1 | `<LandXML version="1.1">` | the change list from 1.0 is not read from the schemas yet (unknown here); the survey names 1.1 among versions some readers handle | ⬜ not read |
| LandXML 1.2 | `<LandXML version="1.2">` | the version most readers handle; the Survey section and the Feature and property elements are the parts this page lists for it; the full list of changes from 1.1 is unknown here | ⬜ not read |
| LandXML 2.0 | `<LandXML version="2.0">` | the later schema; no year in VERSIONS.md; the survey lists it among the versions covered by open readers | ⬜ not read |

## Ledger

The structure below follows the LandXML schema from its element names, as the public schema lists them. The element names and their nesting are from the schema as recalled, not re-read from the XSD: check each against the XSD for the version before writing a reader.

### Root, units and coordinate system

Code: none yet

- [ ] ⬜ **`LandXML` root with `version`, `date`, `time`, `language`, `readOnly`, `sourceApplication`** — all — Rodeo: — — the attributes name the version and the program that wrote the file
- [ ] ⬜ **`Units` with `Metric` or `Imperial`** — all — Rodeo: — — `linearUnit` (metre, US survey foot, international foot and others), `areaUnit`, `volumeUnit`, `angularUnit` (decimal degrees, grads, degrees-minutes-seconds), `temperatureUnit`, `pressureUnit`; the units scale every coordinate
- [ ] ⬜ **`CoordinateSystem`** — all — Rodeo: — — `name`, `epsgCode`, `datum`, the horizontal and vertical datum, and `zone` in the schema; a file may give none
- [ ] ⬜ **`Application`, `Project`, `Feature` at the root** — 1.1 on — Rodeo: — — the program, the job name and the free-form feature list (code, name, properties) a file puts beside its data
- [ ] ⬜ **Coordinate order (northing, easting, elevation)** — all — Rodeo: — — LandXML gives a point's `P` and `CgPoint` text as north, east, elevation unless the coordinate system says otherwise; reading it as x, y, z swaps the axes

### Surfaces

Code: none yet

- [ ] ⬜ **`Surfaces` with `Surface` name and description** — all — Rodeo: — — one surface per terrain or design model, named by the file
- [ ] ⬜ **`SurfaceDefinition` with `surfType="TIN"`** — all — Rodeo: — — a triangulated irregular network: the surface's triangles
- [ ] ⬜ **`Pnts` with `P id` points** — all — Rodeo: — — each `P` holds three numbers (north, east, elevation) as text, identified by `id`
- [ ] ⬜ **`Faces` with `F` triangles** — all — Rodeo: — — each `F` holds three point ids (the triangle's corners), as text; face winding decides the surface's up side
- [ ] ⬜ **`Breakline` in a TIN** — all — Rodeo: — — lines the triangulation must follow (`standard`, `proximity`, `non-destructive` types)
- [ ] ⬜ **`Boundary` of a TIN surface** — all — Rodeo: — — outline polygons with `type` (outer, inner, island, void)
- [ ] ⬜ **`SurfaceDefinition` with `surfType="grid"`** — all — Rodeo: — — a regular grid of elevations, not a TIN; the schema's grid element
- [ ] ⬜ **`SourceData` on a surface** — all — Rodeo: — — the source file or survey a surface was made from, kept as text

### Alignments

Code: none yet

- [ ] ⬜ **`Alignments` with `Alignment` name, `length`, `staStart`, `desc`** — all — Rodeo: — — a road or rail centre line with its station at the start (`staStart`) and length
- [ ] ⬜ **`CoordGeom` with `Line`** — all — Rodeo: — — `Start` and `End` points (north, east), a straight segment
- [ ] ⬜ **`CoordGeom` with `Curve`** — all — Rodeo: — — `Start`, `Center`, `End` points, `radius`, `length`, `rot` (clockwise or counter-clockwise), `chord`; a circular arc
- [ ] ⬜ **`CoordGeom` with `Spiral`** — all — Rodeo: — — `spiralType` (clothoid, cubic and others), `length`, `radiusStart`, `radiusEnd`, `rot`, with `Start`, `PI` (point of intersection) and `End`; a transition curve
- [ ] ⬜ **`Profile` with `ProfAlign` and `PVI`** — all — Rodeo: — — the vertical alignment: points of vertical intersection (station and elevation) and vertical curves between them, with `VerticalCurve` (parabolic or circular)
- [ ] ⬜ **`Profile` with `ProfSurf`** — all — Rodeo: — — the ground profile along the alignment, as a name and its points
- [ ] ⬜ **`CrossSects` with `CrossSect`** — all — Rodeo: — — cross-sections at stations: each with `sta` and offset-elevation points, and `SurfaceName` of the surface it is cut from
- [ ] ⬜ **`CrossSectDetail` and `Structs`** — 1.2 on — Rodeo: — — cross-section detail and structure elements as the schema names them; whether 1.0 and 1.1 have them is not checked

### Plan features, parcels and points

Code: none yet

- [ ] ⬜ **`PlanFeatures` with `PlanFeature` name and `code`** — all — Rodeo: — — a plan feature (a kerb, a fence, a building outline) with its `CoordGeom` lines and curves
- [ ] ⬜ **`CgPoints` with `CgPoint`** — all — Rodeo: — — named survey points: `name`, `oID`, `code`, and the point's north, east, elevation as text
- [ ] ⬜ **`Parcels` with `Parcel` and `CoordGeom`** — all — Rodeo: — — land parcels: `name`, `parcelType`, `area`, `state`, with the parcel boundary as lines and curves
- [ ] ⬜ **`Monuments` with `Monument` and `Instrument`** — 1.2 on — Rodeo: — — survey monuments and instruments (the Survey section's parts); not checked here

### Survey

Code: none yet

- [ ] ⬜ **`Survey` with `SurveyHeader`** — 1.2 on — Rodeo: — — the survey's name, date, method and the person who made it (the schema's header element)
- [ ] ⬜ **`Survey` with `Instrument` and `Observation`** — 1.2 on — Rodeo: — — the instrument setups and the angle, distance and direction observations taken with them; the raw measurements behind the points
- [ ] ⬜ **`Survey` with `Covariance` (or GNSS)** — 1.2 on — Rodeo: — — the accuracy the survey reports; not checked here

## Open questions

- The element names and nesting above are from the schema as recalled, not from the XSD. Each must be checked against the XSD of the version the file names before a reader trusts it.
- The coordinate order in `P` and `CgPoint` (north, east, elevation) is the common one, but a file's coordinate system can change it. Which rule a reader should apply when the file says nothing is not decided.
- 1.0 and 1.1 readers are not in the survey beyond open-bim-suite, so the differences between 1.0, 1.1, 1.2 and 2.0 are not confirmed by any file here.
- The survey lists 2.0 with no year. VERSIONS.md has 2.0 with no year either. The year and the change list are unknown.

## Next

1. Read a `TIN` surface (`Pnts` and `Faces`) into a mesh with its units applied, and the north-east axis rule (lines `Units`, `Pnts with P id`, `Faces with F triangles`, `Coordinate order`). The survey's open-bim-suite reads this into meshes; study it, do not copy its LGPL code without its terms.
2. Read `CgPoints` into survey points (lines `CgPoints`, `Coordinate order`), the smallest useful part.
3. Read `Alignments` `CoordGeom` with `Line` and `Curve` into plan geometry (lines `Line`, `Curve`), then `Spiral`.
4. Read the `Profile` `PVI` and `ProfSurf` into an elevation profile for each alignment (the `Profile` lines).
5. Read `CrossSects`, then `Parcels` and `PlanFeatures`.
6. Read the `Survey` section (lines `Survey`), the last and least common part.
