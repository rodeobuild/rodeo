# LandXML (.xml)

LandXML is an XML exchange format for civil engineering and surveying data: terrain surfaces as triangulated networks, road and rail alignments with their profiles and cross-sections, survey points, land parcels and the survey observations behind them. It is published by LandXML.org as an XSD schema per version, and used by most civil design and survey programs. Its files are plain XML with no container, and the root element names the version. Nothing in LandXML is closed: the schema is free to read.

| | |
|---|---|
| Kind | geo |
| Extensions | `.xml` (no other extension is conventional). Sniff by the root element: `LandXML`, in any namespace prefix |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#landxml-xml) has the four rows (1.0, 1.1, 1.2, 2.0) |
| Byte notes | none: the text is read as XML. The schema is the byte source: `web/src/import/landxml.ts` reads the 1.2 schema's element names, checked against the XSD copy kept with the samples |
| Rodeo code | `web/src/import/landxml.ts` (`parseLandXml`), on the generic XML reader `web/src/import/xml.ts`; imported by File › Import › Import LandXML… and a dropped or opened `.xml` whose root is `LandXML` (`xmlModelFormat` and `nearOrigin` in `web/src/import/mesh.ts`, which moves a model past 10 km to lie about the origin and says from where), and converted (`web/src/convert/read.ts`) |
| Checks | `web/src/import/landxml.check.ts`: 33 checks on small files written in the check (a TIN in metres and in US survey feet, N E Z order, an invisible face, a breakline, a CgPoint, a line and a curve chained, both curve rotations, a spiral, a parcel, a pntRef, large coordinates, a grid surface, a 2.0 file with prefixed names, the refusals). With `LANDXML_SAMPLES` it walks every file in a folder and prints one row each |
| References | LandXML XSD 1.0, 1.1, 1.2 and 2.0 (LandXML.org, free). Open source from the survey: OpenAEC-Foundation/open-bim-suite (LGPL-3.0, Rust; reads LandXML surfaces into meshes), nathancrews/LandXML2glTF (no licence in the API result), lekks/tin2dem (MIT, TIN to DEM), iskandern/KoTIN (Apache-2.0, a surface viewer), lutraconsulting/qgis-landxml-mesh-plugin (GPL-2.0-only: facts only) |
| Test files | Public LandXML samples in the scratch folder `version-samples/landxml` (outside the repo, never committed): 38 of 1.2, 2 of 1.1, 2 of 2.0, 1 refused (a 99.0 namespace), no 1.0 yet. Each row in `SOURCES.tsv` names its URL, licence and note. The sources are GitHub test folders and samples (FreeCAD, Civil 3D exports by RustedGeom, Lutra's QGIS plugin, lekks/tin2dem, the CNR TatooineMesher template) |
| Last swept | 2026-12-06 against `87928725` |

## Versions

The root element `LandXML` carries a `version` attribute and its `xmlns` names the schema. The reader takes the namespace's version (`LandXML-1.2` and so on) first and the version attribute second; a version outside 1.0, 1.1, 1.2 and 2.0 is refused with its number. A file with no `version` attribute is taken as 1.0 by some readers (the survey's note).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| LandXML 1.0 | `<LandXML version="1.0">` or no `version` | the first published schema: units, surfaces, alignments, parcels, survey points | 🟡 read by the same reader; no 1.0 file found yet, so ❔ |
| LandXML 1.1 | `<LandXML xmlns=".../LandXML-1.1" version="1.1">` | the survey section and the observations come in 1.1 (`Survey`, `ObservationGroup`, `InstrumentSetup`, `CgPoint` with `pntSurv`); the `PlanFeature` and `CgPoint` elements read as in 1.2 | 🟡 two files read (Partridge survey, a small polyline file): surfaces, lines, points and plan features; the survey is counted |
| LandXML 1.2 | `<LandXML version="1.2">` | the Surface Definition with `Breaklines`, `Boundaries` and `F i="true"` (invisible faces) as the samples write them; `Feature` and `Property` elements; the Survey section's `Monuments` and `Instrument` | 🟡 37 files read, from small templates to a 3.9 MB terrain: TIN surfaces, breaklines, alignments with lines and curves, parcels, CgPoints; spirals drawn as chords; tangent-only curves counted |
| LandXML 2.0 | `<LandXML xmlns=".../LandXML-2.0" version="2.0">` | the 2.0 sample carries `Material` and `TextureImage` tables (a surface's textures, not read here) and a Boundary `bndType` of `texture` | 🟡 two files read (a 2.6 MB terrain and a subdivision surface, both in feet): surfaces with their boundaries; materials and textures not read |

## Ledger

The structure below follows the LandXML schema from its element names. Each element and attribute was checked against the reader's own output on the public files named above (a count, a bound, a corner number or a skip); where a line says a name is from the schema as recalled, that part has no file that exercises it yet.

### Root, units and coordinate system

Code: `web/src/import/landxml.ts` (`unitsOf`, `coordinateSystemWarning`, `versionOf`)

- [ ] 🟡 **`LandXML` root with `version`, `date`, `time`, `language`, `readOnly`, `sourceApplication`** — all — Rodeo: reads — the version from the namespace or the attribute; a version Rodeo does not read is refused; the other attributes are not read
- [ ] 🟡 **`Units` with `Metric` or `Imperial`** — all — Rodeo: reads — `linearUnit`: meter, millimeter, centimeter, kilometer; foot, international foot, USSurveyFoot, inch. An unknown unit is read as metres with a warning. `areaUnit`, `volumeUnit`, `angularUnit`, `temperatureUnit` and `pressureUnit` are not read
- [ ] 🟡 **`CoordinateSystem`** — all — Rodeo: reads — the name and `epsgCode` are named in the warnings; `datum` and `zone` are not used, and the coordinates are read as the file gives them, with no transform
- [ ] ⬜ **`Application`, `Project`, `Feature` at the root** — 1.1 on — Rodeo: — — the program, the job name and the free-form feature list (code, name, properties) a file puts beside its data
- [ ] 🟡 **Coordinate order (northing, easting, elevation)** — all — Rodeo: reads — the first number of a point is y (north), the second x (east), the third z; checked on `lutra-clean.xml`, whose points read as a northing of 6.4 million and an easting of 148 thousand (a UTM-style grid), and on the Olympus terrain in feet. A file whose coordinate system changes the order is not handled

### Surfaces

Code: `web/src/import/landxml.ts` (surface loop, `linePointsOf`, `closedLine`)

- [ ] 🟡 **`Surfaces` with `Surface` name and description** — all — Rodeo: reads — the name is the part's name; the description and `SourceData` are not read
- [ ] 🟡 **`SurfaceDefinition` with `surfType="TIN"`** — all — Rodeo: reads — one part for each TIN surface, tagged `Surface`; a surface with no definition is warned and its lines still read
- [x] ✅ **`Pnts` with `P id` points** — all — Rodeo: reads — each `P` is "northing easting elevation" by its id; a face whose id names no point is counted (`face with an unknown point`); checked on `blender-two.xml` (its second face names a point that is not there, counted) and the surfaces of the 1.2 and 2.0 samples
- [x] ✅ **`Faces` with `F` triangles** — all — Rodeo: reads — the three point ids as corners; the `i="true"` invisible flag leaves a face out and counts it (`invisible face`: 8001 of 36093 in `lutra-total.xml`); a face that is not three ids is counted; the `n` neighbour attribute carries nothing to draw and is not read
- [ ] 🟡 **`Breakline` in a TIN** — all — Rodeo: reads — every Breakline's `PntList3D` (or `PntList2D`) becomes a tree line; `brkType` (standard, proximity, non-destructive) is not used; a breakline beside the Definition (as `rg-breaklines.xml` writes it) is read too
- [ ] 🟡 **`Boundary` of a TIN surface** — all — Rodeo: reads — each boundary's point list as a tree line, closed when it returns to its first point; `bndType` (outer, inner, island, void, texture) is not used, so a texture boundary is a line like the rest
- [ ] ⬜ **`SurfaceDefinition` with `surfType="grid"`** — all — Rodeo: — — counted as `grid surface` and not drawn: the regular grid of elevations, not a TIN
- [ ] ⬜ **`SourceData` on a surface** — all — Rodeo: — — the source file or survey a surface was made from, kept as text

### Alignments

Code: `web/src/import/landxml.ts` (`segmentsOf`, `arcOf`, `drawSegments`)

- [ ] 🟡 **`Alignments` with `Alignment` name, `length`, `staStart`, `desc`** — all — Rodeo: reads — the name groups the alignment's shapes; `length`, `staStart` (the station at the start) and `desc` are not used, so stationing is not drawn
- [x] ✅ **`CoordGeom` with `Line`** — all — Rodeo: reads — `Start` and `End` (north, east) or a `pntRef` to a CgPoint or a surface point; a line with a Start missing takes the previous segment's End; a line with no coordinates is counted (`line with no coordinates`). Checked: a two-segment alignment in metres (line E 2000 N 1000 to E 2100), a `pntRef` in a plan feature
- [ ] 🟡 **`CoordGeom` with `Curve`** — all — Rodeo: reads — `Start`, `Center`, `End` and `rot` (cw, ccw) as a counter-clockwise arc with its start angle and sweep, checked for both rotations in metres; a curve with no Start, Center or End (the tangent form, `PI` with `radius` and `dirStart`, as FreeCAD writes `SugarGroveRd.xml`) is counted (`curve with no Start, Center or End`: 5 in that file), not drawn; `radius` and `chord` are not used
- [ ] 🟡 **`CoordGeom` with `Spiral`** — all — Rodeo: reads — drawn as the straight polyline through `Start`, `PI` and `End` (the transition's curvature is not drawn, and the warnings say so); `spiralType`, `radiusStart`, `radiusEnd` and `length` are not used. Checked on `rusted-spiral.xml` (Civil 3D's `C3DSpiralDoubleRadius.xml`)
- [ ] 🟡 **`Profile` with `ProfAlign` and `PVI`** — all — Rodeo: logged — the count of vertical alignments and their PVIs is in the warnings; no profile is drawn
- [ ] ⬜ **`Profile` with `ProfSurf`** — all — Rodeo: — — the ground profile along the alignment, as a name and its points
- [ ] 🟡 **`CrossSects` with `CrossSect`** — all — Rodeo: logged — the count of cross-sections is in the warnings; `sta`, `name` and the offset-elevation points are not read
- [ ] 🟠 **`CrossSectDetail` and `Structs`** — 1.2 on — Rodeo: — — found in the Civil 3D samples (`rusted-c3ddesign.xml` has `DesignCrossSectSurf` and `CrossSectPnt`) and not read; 1.0 and 1.1 are not checked

### Plan features, parcels and points

Code: `web/src/import/landxml.ts` (`PlanFeature`, `Parcel` and `CgPoint` loops)

- [ ] 🟡 **`PlanFeatures` with `PlanFeature` name and `code`** — all — Rodeo: reads — its lines and arcs as 2D shapes, grouped by its name and tagged with its code; a spiral is drawn as chords, as for an alignment
- [ ] 🟡 **`CgPoints` with `CgPoint`** — all — Rodeo: reads — each point as a tree point at its position, tagged with its `code` (`CgPoint` if none); `oID` and `name` are kept for `pntRef` lookups but the name is not carried into the tree, which has no name field for points (a shared-file change, see the report)
- [ ] 🟡 **`Parcels` with `Parcel` and `CoordGeom`** — all — Rodeo: reads — each parcel's boundary as one closed polyline of its corners, curves sampled every five degrees, grouped by its name; `parcelType`, `area` and `state` are not used
- [ ] 🟠 **`Monuments` with `Monument` and `Instrument`** — 1.2 on — Rodeo: — — counted with the survey and not read
- [ ] 🟡 **`PipeNetworks`** — all — Rodeo: counted — each network is counted as `pipe network`; its structures and pipes are not drawn (the planned improvement is lines between structures)

### Survey

Code: none (counted)

- [ ] 🟠 **`Survey` with `SurveyHeader`** — 1.1 on — Rodeo: counted — the survey's name, date, method and the person who made it are not read
- [ ] 🟠 **`Survey` with `Instrument`, `Observation` and `RawObservation`** — 1.1 on — Rodeo: counted — the instrument setups and the angle, distance and direction observations behind the points; counted as `survey` (`Survey` elements, one per section): 1 in `l2g-partridge.xml` with 2,945 raw observations
- [ ] 🟠 **`Survey` with `Covariance` (or GNSS)** — 1.2 on — Rodeo: counted — the accuracy the survey reports; not read

## Open questions

- The LandXML 1.0 schema and a 1.0 file: none found yet. The reader accepts a 1.0 namespace or version, and nothing confirms it.
- The coordinate order rule: every file read so far has the northing first, and no file says otherwise. A coordinate system that swaps the order (some national grids state it) is not detected.
- The tangent-only curve (`PI`, `radius`, `dirStart`, `dirEnd`, as in FreeCAD's `SugarGroveRd.xml`) needs the chain of tangents to place its start; not done, so five curves in that file are not drawn. A `Line` with a `direction` and `length` and no coordinates is the same case.
- `CgPoint` names do not reach the tree: the tree's points carry a position and a tag only. `MeshTreeNode.points` in `web/src/import/mesh.ts` would need a `name` to keep them.
- The open-bim-suite and LandXML2glTF readers handle LandXML 2.0 surfaces with materials; this reader does not read `Material` or `TextureImage`, so a 2.0 file's textures come in as plain surfaces.

## Next

1. Read the tangent-form curves and lines (`PI`, `radius`, `dirStart`, `length`) by chaining from the previous element's End, with the file `fc-sugar.xml` (lines `Curve`, `Line`).
2. Read the spiral's transition curve (clothoid) from `radiusStart`, `radiusEnd`, `length` and its Start, PI and End, instead of the chords (line `Spiral`).
3. Read `ProfAlign` and `ProfSurf` into an elevation profile for each alignment (lines `Profile`, `CrossSects`), with the file `rusted-c3ddesign.xml` (it has `ProfAlign` PVIs and a `ProfSurf`).
4. Count and name the grid surfaces' elevations (line `grid`), and `PipeNetworks` as lines between structures (line `PipeNetworks`).
5. Read the `Survey` section's `Monument` and `Instrument` (lines `Monuments`, `Survey`), with the file `l2g-partridge.xml`.
6. Find a LandXML 1.0 file, then mark the 1.0 row.
