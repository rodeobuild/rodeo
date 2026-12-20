# LandXML (.xml)

LandXML is an XML exchange format for civil engineering and surveying data: terrain surfaces as triangulated networks, road and rail alignments with their profiles and cross-sections, survey points, land parcels and the survey observations behind them. It is published by LandXML.org as an XSD schema per version, and used by most civil design and survey programs. Its files are plain XML with no container, and the root element names the version. Nothing in LandXML is closed: the schema is free to read.

| | |
|---|---|
| Kind | geo |
| Extensions | `.xml` (no other extension is conventional). Sniff by the root element: `LandXML`, in any namespace prefix |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#landxml-xml) has the four rows (1.0, 1.1, 1.2, 2.0) |
| Byte notes | none: the text is read as XML. The schema is the byte source: `web/packages/landxml/src/read.ts` reads the 1.2 schema's element names, checked against the XSD copy kept with the samples |
| Rodeo code | the package `@rodeo.build/landxml` ([web/packages/landxml](../../web/packages/landxml)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); read: `web/packages/landxml/src/read.ts` (`parseLandXml`), on the generic XML reader `web/packages/codecs/src/xml.ts`; imported by File › Import › Import LandXML… and a dropped or opened `.xml` whose root is `LandXML` (`xmlModelFormat` and `nearOrigin` in `web/src/import/mesh.ts`, which moves a model past 10 km to lie about the origin and says from where), and converted (`web/src/convert/read.ts`); the reader is also in Rust (`web/packages/landxml/rust`, step for step on codecs' XML reader in Rust, with its spirals integrated by the engine's own Math, built to `landxml.wasm`, 2026-12-09), which the editor's import and the converter fetch the first time a LandXML file is read |
| Checks | `web/packages/landxml/src/landxml.check.ts`: 50 checks on small files written in the check: a TIN in metres and in US survey feet (N E Z order, an invisible face, a breakline, a CgPoint), a line and a curve chained, both curve rotations, a tangent-form curve with the line after it, a clothoid spiral that meets its End, a spiral with no radii drawn as chords, a parcel, a pntRef, large coordinates, a grid with no faces and a grid quad split in two, a profile with a vertical curve (apex lowered to 19), a pipe network, survey and monument text, a 2.0 file with prefixed names, and the refusals. With `LANDXML_SAMPLES` it walks every file in a folder and prints one row each; `web/packages/landxml/src/landxmlWasm.check.ts` (2026-12-09): `landxml.wasm` against read.ts, the same model or error to the bit (the warnings' `toLocaleString` numbers included), on 4,564 made-up files (1,662 read to a model) whole, cut and changed, the 42 public samples, and a 7.9 MB file of 179,000 faces with a 5,000-line alignment and a 2,000-vertex profile (read.ts 430 to 521 ms, landxml.wasm 273 to 301 ms) |
| References | LandXML XSD 1.0, 1.1, 1.2 and 2.0 (LandXML.org, free). Open source from the survey: OpenAEC-Foundation/open-bim-suite (LGPL-3.0, Rust; reads LandXML surfaces into meshes), nathancrews/LandXML2glTF (no licence in the API result), lekks/tin2dem (MIT, TIN to DEM), iskandern/KoTIN (Apache-2.0, a surface viewer), lutraconsulting/qgis-landxml-mesh-plugin (GPL-2.0-only: facts only) |
| Test files | Public LandXML samples in the scratch folder `version-samples/landxml` (outside the repo, never committed): 38 of 1.2, 2 of 1.1, 2 of 2.0, 1 refused (a 99.0 namespace), no 1.0 yet. Each row in `SOURCES.tsv` names its URL, licence and note. The sources are GitHub test folders and samples (FreeCAD, Civil 3D exports by RustedGeom, Lutra's QGIS plugin, lekks/tin2dem, the CNR TatooineMesher template). No public grid surface found (see Open questions) |
| Last swept | 2026-12-07 against `5eeecd9f` |

## Versions

The root element `LandXML` carries a `version` attribute and its `xmlns` names the schema. The reader takes the namespace's version (`LandXML-1.2` and so on) first and the version attribute second; a version outside 1.0, 1.1, 1.2 and 2.0 is refused with its number. A file with no `version` attribute is taken as 1.0 by some readers (the survey's note).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| LandXML 1.0 | `<LandXML version="1.0">` or no `version` | the first published schema: units, surfaces, alignments, parcels, survey points | 🟡 read by the same reader; no 1.0 file found yet, so ❔ |
| LandXML 1.1 | `<LandXML xmlns=".../LandXML-1.1" version="1.1">` | the survey section and the observations come in 1.1 (`Survey`, `ObservationGroup`, `InstrumentSetup`, `CgPoint` with `pntSurv`); the `PlanFeature` and `CgPoint` elements read as in 1.2 | 🟡 two files read (Partridge survey, a small polyline file): surfaces, lines, points and plan features; the survey's fieldbook is named and counted in the warnings |
| LandXML 1.2 | `<LandXML version="1.2">` | the Surface Definition with `Breaklines`, `Boundaries` and `F i="true"` (invisible faces) as the samples write them; `Feature` and `Property` elements; the Survey section's `Monuments` and `Instrument`; the profile (`Profile`, `ProfAlign`, `ProfSurf`) and the pipe network (`PipeNetworks`) | 🟡 37 files read, from small templates to a 3.9 MB terrain: TIN surfaces, breaklines, alignments with lines, curves, tangent-form curves and clothoid spirals, profiles with their vertical curves and ground profiles, parcels, CgPoints, pipe networks; surveys as text in the warnings |
| LandXML 2.0 | `<LandXML xmlns=".../LandXML-2.0" version="2.0">` | the 2.0 sample carries `Material` and `TextureImage` tables (a surface's textures, not read here) and a Boundary `bndType` of `texture` | 🟡 two files read (a 2.6 MB terrain and a subdivision surface, both in feet): surfaces with their boundaries; materials and textures not read |

## Ledger

The structure below follows the LandXML schema from its element names. Each element and attribute was checked against the reader's own output on the public files named above (a count, a bound, a corner number or a skip); where a line says a name is from the schema as recalled, that part has no file that exercises it yet.

### Root, units and coordinate system

Code: `web/packages/landxml/src/read.ts` (`unitsOf`, `coordinateSystemWarning`, `versionOf`)

- [ ] 🟡 **`LandXML` root with `version`, `date`, `time`, `language`, `readOnly`, `sourceApplication`** — all — Rodeo: reads — the version from the namespace or the attribute; a version Rodeo does not read is refused; the other attributes are not read
- [ ] 🟡 **`Units` with `Metric` or `Imperial`** — all — Rodeo: reads — `linearUnit`: meter, millimeter, centimeter, kilometer; foot, international foot, USSurveyFoot, inch. An unknown unit is read as metres with a warning. `areaUnit`, `volumeUnit`, `angularUnit`, `temperatureUnit` and `pressureUnit` are not read
- [ ] 🟡 **`CoordinateSystem`** — all — Rodeo: reads — the name and `epsgCode` are named in the warnings; `datum` and `zone` are not used, and the coordinates are read as the file gives them, with no transform
- [ ] 🟡 **`Application`, `Project`, `Feature` at the root** — 1.1 on — Rodeo: — (text in the import's warnings) — the program and its version, the job name, and each feature's name and code are read as text; nothing is drawn, and the mesh has no record field to hold them (see Open questions)
- [ ] 🟡 **Coordinate order (northing, easting, elevation)** — all — Rodeo: reads — the first number of a point is y (north), the second x (east), the third z, in every Start and End of the samples (the clothoid test on `rusted-spiral.xml` is the main proof); the PI case is below; checked on `lutra-clean.xml` (a northing of 6.4 million and an easting of 148 thousand, a UTM-style grid) and on the Olympus terrain in feet. A PI in `fc-sugar.xml` (FreeCAD) is written first-number-as-x: the reader tests both orders per alignment against the pieces' `staStart` and length, and takes the one the stations fit (`1 alignment(s) read with the PI's first number as x` in the warnings). A coordinate system that swaps the order for points is not detected

### Surfaces

Code: `web/packages/landxml/src/read.ts` (surface loop, `linePointsOf`, `closedLine`)

- [ ] 🟡 **`Surfaces` with `Surface` name and description** — all — Rodeo: reads — the name is the part's name; the description and `SourceData` are not read
- [ ] 🟡 **`SurfaceDefinition` with `surfType="TIN"`** — all — Rodeo: reads — one part for each TIN surface, tagged `Surface`; a surface with no definition is warned and its lines still read
- [x] ✅ **`Pnts` with `P id` points** — all — Rodeo: reads — each `P` is "northing easting elevation" by its id; a face whose id names no point is counted (`face with an unknown point`); checked on `blender-two.xml` (its second face names a point that is not there, counted) and the surfaces of the 1.2 and 2.0 samples
- [x] ✅ **`Faces` with `F` triangles** — all — Rodeo: reads — the three point ids as corners; the `i="true"` invisible flag leaves a face out and counts it (`invisible face`: 8001 of 36093 in `lutra-total.xml`); a face that is not three ids is counted; the `n` neighbour attribute carries nothing to draw and is not read
- [ ] 🟡 **`Breakline` in a TIN** — all — Rodeo: reads — every Breakline's `PntList3D` (or `PntList2D`) becomes a tree line; `brkType` (standard, proximity, non-destructive) is not used; a breakline beside the Definition (as `rg-breaklines.xml` writes it) is read too
- [ ] 🟡 **`Boundary` of a TIN surface** — all — Rodeo: reads — each boundary's point list as a tree line, closed when it returns to its first point; `bndType` (outer, inner, island, void, texture) is not used, so a texture boundary is a line like the rest
- [ ] 🟡 **`SurfaceDefinition` with `surfType="grid"`** — 1.2 (XSD) — Rodeo: reads — the grid's `Faces` give four point ids each (the XSD says so); each quad is two triangles, (1, 2, 3) and (1, 3, 4), in the order the file lists the corners. A face that is not four ids is counted. Checked only on a grid quad written in the check, since no public file with a grid was found (Open questions)
- [ ] ⬜ **`SourceData` on a surface** — all — Rodeo: — — the source file or survey a surface was made from, kept as text

### Alignments

Code: `web/packages/landxml/src/read.ts` (`segmentsOf`, `tangentCurve`, `clothoidPath`, `piOrderOf`, `pathOf`, `elevAt`)

- [ ] 🟡 **`Alignments` with `Alignment` name, `length`, `staStart`, `desc`** — all — Rodeo: reads — the name groups the alignment's shapes and its profile's lines; `staStart` gives the station a profile is drawn from; `length` and `desc` are not used. `StaEquation` elements are not applied (see Open questions)
- [x] ✅ **`CoordGeom` with `Line`** — all — Rodeo: reads — `Start` and `End` (north, east) or a `pntRef` to a CgPoint or a surface point; a line with a Start missing takes the previous segment's End; a line with `dir` and `length` and no End runs on from its start along the azimuth `dir`; a line with no coordinates is counted (`line with no coordinates`). Checked: a two-segment alignment in metres (line E 2000 N 1000 to E 2100), a `pntRef` in a plan feature, a line after a tangent curve (`dir` 0, 50 m, from the curve's End)
- [ ] 🟡 **`CoordGeom` with `Curve`** — all — Rodeo: reads — `Start`, `Center`, `End` and `rot` (cw, ccw) as a counter-clockwise arc with its start angle and sweep, checked for both rotations in metres. A tangent-form curve (`PI` with `radius` and `dirStart`, `dirEnd` or `length`, and no Start, Center or End) is placed from its PI and its tangent length, and its centre on the inside of the turn. Checked: a quarter turn in metres from a PI; the three `fc-sugar.xml` curves' joins match the file's own stations (847.567 and 726.40 ft, the missing `Line` elements). `chord`, `external`, `midOrd`, `tangent` are not used (derived)
- [ ] 🟡 **`CoordGeom` with `Spiral`** — all — Rodeo: reads — a clothoid integrated from its `Start` (heading toward its `PI`), with curvature going linearly from 1 over `radiusStart` to 1 over `radiusEnd` (`rot="cw"` negative) over `length`, sampled every half unit. A spiral whose computed End misses the file's End by more than 5 cm is drawn as its chords (`misses the file's End` in the warnings). Checked on `rusted-spiral.xml`'s first spiral (its clothoid meets the file's End within 4e-5 units), and every spiral of the samples meets its End (16 in `rusted-spiral.xml`, 10 in `rusted-c3ddesign.xml`, 9 in `jp-sample.xml`, 6 in `rg-12d.xml`, 2 in `mac-roadcl.xml`, and the others). `spiType` other than `clothoid` is not handled (none in the samples)
- [ ] 🟡 **`Profile` with `ProfAlign`, `PVI`, `ParaCurve` and `CircCurve`** — all — Rodeo: reads — each alignment's profile drawn as a 3D line along its path, from `staStart`, one sample per metre: a `PVI` or a vertical curve's vertex is a station and an elevation, the grade lines run between the vertices, and a `ParaCurve`'s `length` is centred on its vertex as a parabola through the two grades (its apex lies `A L / 8` off the vertex). A `CircCurve` is drawn as a parabola of the same length (approximate). Checked: `rusted-c3ddesign.xml` `PROF00` gives 7.000 at the first PVI (station 70), 17.000 at the last (station 5155) and 16.641 at the curved PVI 410 (the parabola's offset, A L / 8 = -1.36 from 18). Also on `rusted-profile.xml`, `rusted-circcurve.xml` (31 profile lines, 4 circular vertical curves), `chud-metric.xml`, `edmond-*.xml`, `mac-road.xml`, `rg-12d.xml`, `rusted-spiral.xml`
- [ ] 🟡 **`Profile` with `ProfSurf`** — all — Rodeo: reads — the ground profile's `PntList2D` (station, elevation pairs) drawn as a 3D line along the alignment's path, for stations inside it; a station out of the path is left out. Read in `mac-road.xml`, `jp-sample.xml` and 23 times in `rusted-circcurve.xml`
- [ ] 🟡 **`CrossSects` with `CrossSect`** — all — Rodeo: logged — the count of cross-sections is in the warnings; `sta`, `name` and the offset-elevation points are not read
- [ ] 🟠 **`CrossSectDetail` and `Structs`** — 1.2 on — Rodeo: — — found in the Civil 3D samples (`rusted-c3ddesign.xml` has `DesignCrossSectSurf` and `CrossSectPnt`) and not read; 1.0 and 1.1 are not checked

### Plan features, parcels and points

Code: `web/packages/landxml/src/read.ts` (`PlanFeature`, `Parcel`, `CgPoint` and `PipeNetwork` loops)

- [ ] 🟡 **`PlanFeatures` with `PlanFeature` name and `code`** — all — Rodeo: reads — its lines and arcs as 2D shapes, grouped by its name and tagged with its code; a spiral is drawn as chords here (its clothoid is read on alignments only)
- [ ] 🟡 **`CgPoints` with `CgPoint`** — all — Rodeo: reads — each point as a tree point at its position, tagged with its `code` (`CgPoint` if none); `oID` and `name` are kept for `pntRef` lookups but the name is not carried into the tree, which has no name field for points (a shared-file change, see the report)
- [ ] 🟡 **`Parcels` with `Parcel` and `CoordGeom`** — all — Rodeo: reads — each parcel's boundary as one closed polyline of its corners, curves sampled every five degrees, grouped by its name; `parcelType`, `area` and `state` are not used
- [ ] 🟠 **`Monuments` with `Monument` and `Instrument`** — 1.2 on — Rodeo: logged — a `Monument`'s names are listed in the warnings (up to eight); not drawn. No public sample has a `Monument` element (checked on a built one)
- [ ] 🟡 **`PipeNetworks` with `Structs`, `Struct` and `Pipes`** — all — Rodeo: reads — each structure a tree point at its centre, at its sump elevation (`Structure` class); each pipe a line between its two structures at the inverts the structures give it for that pipe (`Pipe` class). The pipes' diameters, slopes and names, and the structures' names, are not carried (the mesh has no Object Info field; see the report). Checked on `chud-metric.xml` (one pipe between two structures, drawn) and `chud-foot.xml`, and on a built network in the check

### Survey

Code: `web/packages/landxml/src/read.ts` (survey and monument warnings, counted in `skipped`)

- [ ] 🟡 **`Survey` with `SurveyHeader`** — 1.1 on — Rodeo: logged — the survey's name is read into the warnings (`survey fieldbook: …`, `survey from TOPS: …`); its date, method and the person who made it are not read
- [ ] 🟠 **`Survey` with `Instrument`, `Observation` and `RawObservation`** — 1.1 on — Rodeo: logged — the number of raw observations and the instrument names are read into the warnings, and the survey is counted as `survey`: `l2g-partridge.xml` has 2,945 raw observations and 0 instruments, `tos.xml` 3 raw observations. The angles and distances behind the points are not decoded
- [ ] 🟠 **`Survey` with `Covariance` (or GNSS)** — 1.2 on — Rodeo: — — the accuracy the survey reports; not read

## Open questions

- Reader fixes (2026-12-09, with the Rust port; the 42 public samples read the same before and after): the unit table is looked up among its own names, so `linearUnit="constructor"` warns and reads metres; a clothoid or arc is sampled at no more than 10,000,000 points (5,000 km at the 0.5 step), a longer one drawn by chords; a profile's stations stop when the step no longer moves the station; skipped counts go through a Map; long lists are appended by loops, not spread arguments.
- `rusted-c3ddesign.xml`: its 9 `PlanFeature` lines lie about 837 km east and 826 km north of the design, while the alignment and corridor features run from 0, 0 to about 3.2 km: two coordinate systems in one file (the features in a state-plane grid, the design local). Read as given (as it was before 2026-12-07), so a plan view fitted to the whole drawing shows two dots; whether to place the features by the file's `CoordinateSystem` or leave them is open.

- The LandXML 1.0 schema and a 1.0 file: none found yet. The reader accepts a 1.0 namespace or version, and nothing confirms it.
- The PI order: `fc-sugar.xml` (FreeCAD) writes a tangent curve's PI first-number-as-x, against the schema's northing easting. The reader decides per alignment by the stations, so this is proven only for that one file; other files with tangent-form curves and staStations would show whether it is a FreeCAD habit or a convention. The swap check fired on this one file only (no other sample raised that warning); the Starts and Ends of the samples are in the schema's order.
- `fc-sugar.xml` has no `Line` elements between its curves, and none before the first one (its first curve starts at station 50,615 on an alignment whose staStart is 50,000). The joins are reported and not bridged: nothing is invented between two pieces the file does not connect.
- `StaEquation` (a station jump, as in `fc-sugar.xml`'s "Penrose Road" alignments and the Civil 3D profile samples) is not applied: a profile is drawn from its alignment's `staStart` with no equation. A profile on an alignment that has equations is drawn at the wrong place along it, if the equations change the stationing.
- The circular vertical curve (`CircCurve`, with its `radius`) is drawn as a parabola of the same length. The exact circular geometry is not read; the difference is small for flat curves and is not measured.
- No public grid surface was found: GitHub's code search gave only test snippets. The grid check builds a quad from the XSD's four-point faces; the drawn quads are not proven against a surface from a design program.
- The records: a survey header's fields, the monuments, the instruments, the project, application and feature names, the CgPoint names and the pipe diameters and slopes need a place in the mesh (a `records` field and an Object Info field, both shared types). Until then they are read as text into the warnings.
- `CgPoint` names do not reach the tree: the tree's points carry a position and a tag only. `MeshTreeNode.points` in `web/src/import/mesh.ts` would need a `name` to keep them.
- The open-bim-suite and LandXML2glTF readers handle LandXML 2.0 surfaces with materials; this reader does not read `Material` or `TextureImage`, so a 2.0 file's textures come in as plain surfaces.

## Next

1. Find a public LandXML file with a grid surface (a Civil 3D, 12d or OpenRoads surface export), then prove the quad drawing on it (line `SurfaceDefinition` with `surfType="grid"`).
2. Apply `StaEquation` to the stationing of an alignment's profile (line `Profile`), with an alignment from the samples that has one (`fc-sugar.xml` has them, but no profile; `rg-12d.xml` or `edmond-complete.xml` may).
3. Read `CircCurve`'s exact circular vertical geometry from its `radius` instead of the parabola (line `Profile`, with `rusted-circcurve.xml`, which has four).
4. Find a LandXML file with a `Monument` element, then list and place it (line `Monuments`).
5. Find a LandXML 1.0 file, then mark the 1.0 row.
