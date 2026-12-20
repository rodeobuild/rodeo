# gbXML (.gbxml, .xml)

gbXML is the Green Building XML energy model: an XML exchange file written by Revit, Archicad, OpenStudio and most building energy programs. A file holds a campus of buildings, their spaces and zones, the surfaces and openings that enclose each space, the constructions, layers, materials and window types they use, the location, and the schedules and systems the energy analysis runs on. The schemas are published per version as XSD by the Green Building XML group; the repository carries no licence file, so the XSDs are read for names only and not bundled.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.gbxml`, and `.xml` whose root element is `gbXML` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#gbxml-gbxml) has one row per version found in the samples (see Versions below) |
| Byte notes | none: it is XML, so the XSD of each version is the byte source. Element and value names here are checked against sample files, not yet against the XSDs |
| Rodeo code | the package `@rodeo.build/gbxml` ([web/packages/gbxml](../../web/packages/gbxml)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); read: `web/packages/gbxml/src/read.ts` (`parseGbXml`, `decodeGbXml`); routed by `web/src/app/meshImport.ts` (format `gbxml`, File › Import › Import gbXML…, moved near the origin by `nearOrigin`), `web/src/import/mesh.ts` (`xmlModelFormat` knows a `.xml` by its `gbXML` root, UTF-16 too), `web/src/app/app.ts` (drops of `.xml` and `.gbxml`) and `web/src/convert/read.ts` (the converter); write: none; the reader is also in Rust (`web/packages/gbxml/rust`, `decodeGbXml` and `parseGbXml` step for step, built to `gbxml.wasm`, 2026-12-09), which the editor's import and the converter fetch the first time a gbXML file is read |
| Checks | `web/packages/gbxml/src/gbxml.check.ts` (in-code model; `GBXML_SAMPLES=<folder>` walks public files and prints one row per file); `web/packages/gbxml/src/gbxmlWasm.check.ts` (2026-12-09): `gbxml.wasm` against read.ts, the same text, model or error to the bit, on 4,926 made-up files whole, cut and changed, the 53 public samples and a 13.4 MB file of 15,000 surfaces (read.ts 0.8 s, gbxml.wasm 0.47 s) |
| References | GreenBuildingXML/gbXML_Schemas (XSDs 5.10 to 8.01; no licence file). stevenkfirth/xgbxml (MIT; test files). KeithSloan/OpenStudioWorkBench (GPL-2.0; sample exports). ladybug-tools/spider-gbxml-tools (MIT). NREL/OpenStudio (test models; licence NOASSERTION) |
| Test files | `openvwx-scratch/version-samples/gbxml/` (outside the repo): 45 files in `pre-0.37` (5), `0.37` (33), `6.01` (4) and `7.03` (3). Each has a row in `openvwx-scratch/version-samples/SOURCES.tsv` with its licence. Plus the GreenBuildingXML sample set's 8 files not already there (`gbxml/greenbuildingxml/`, all 0.37, three of them UTF-16 from Revit; the repository states no licence, so they are used for local checks only and never committed): all 8 read through the converter, 91 to 2,906 objects each (2026-12-06). Two 0.37 files opened in the dev server (ChapelHillOffice, UTF-16, 2,679 meshes; Single Family Residential, 312 meshes) |
| Last swept | 2026-12-06 against `4a2034d4` |

## Versions

The root `gbXML` element carries a `version` attribute in the 0.37, 6.01 and 7.03 files. The pre-0.37 files have none. Versions with no sample file here are listed with ⬜.

| Version | Marker in the file | What the reader meets | Ledger |
|---|---|---|---|
| pre-0.37 | no `version` attribute on `gbXML`; spaces hold `ShellGeometry` › `AnalyticalShell` › `ShellSurface` and `ShellOpening` (104 `AnalyticalShell`, 1,186 `ShellSurface`, 1,439 `ShellOpening`, all in 3 files) | 5 files (ZNETH, OfficeBuilding, ConferenceCenter, ExerciseFacility, a KeithSloan CutDown export). Surfaces come from the shells, not from `Surface` elements | 🟡 read: shells as the fallback; openings in shells counted, not drawn |
| 0.37 | `version="0.37"` | 33 files (OpenStudio, xgbxml, KeithSloan). `Surface` under `Campus`, with `RectangularGeometry` or `PlanarGeometry`; `Opening` with `openingType`; `Construction` with `LayerId`; `Material`; `WindowType` | 🟡 read: surfaces, openings, constructions, window types |
| 5.10, 5.11, 5.12 | not in any file found | schema only | ⬜ no sample |
| 6.00, 7.02, 7.04, 8.01 | not in any file found | schema only | ⬜ no sample |
| 6.01 | `version="6.01"` | 4 files (OpenStudio). The element names read are the same as 0.37's | 🟡 read: same as 0.37 |
| 7.03 | `version="7.03"` | 3 files (OpenStudio). The element names read are the same as 0.37's | 🟡 read: same as 0.37 |

Across all 45 files the root carries a `lengthUnit` in 44 of them: Feet 30, Meters 12, Yards 1, Inches 1. The one file with Yards (TestCubeAlternateUnits) is contradicted by its own coordinates (see Open questions). Any difference between versions beyond these is not established from the files; the XSD comparison is in Next.

## Ledger

Counts are occurrences of the start tag across the 45 sample files (the file count in brackets).

### Root and units

Code: `web/packages/gbxml/src/read.ts` (`parseGbXml`, `MM_PER_UNIT`, `decodeGbXml`)

- [x] ✅ **Text encoding: UTF-8, UTF-8 with byte order mark, UTF-16 either byte order** — all — Rodeo: reads. `decodeGbXml` picks the encoding from the byte order mark or the `<` NUL pattern (Revit writes UTF-16). Checked by `gbxml.check.ts`: both byte orders decode to the same model
- [ ] 🟡 **`gbXML` root with `lengthUnit`** — 44 of 45 files — Rodeo: reads. Values seen: Feet (30 files), Meters (12), Yards (1), Inches (1). Kilometers, Centimeters, Millimeters and Miles are in the table but no sample. A missing or unknown unit is read as metres with a warning. The frame is `{ mm, yUp: false }`
- [ ] 🟠 **`areaUnit`, `volumeUnit`, `temperatureUnit`, `useSIUnitsForResults`** — all — Rodeo: not read. Areas are computed from the geometry
- [ ] 🟡 **Root name `gbXML`, with a namespace prefix if any** — all — Rodeo: reads. The prefix is stripped; any other root is refused with "it isn't a gbXML file". `xmlns` is not read
- [ ] 🟠 **`DocumentHistory`** — 26 occurrences, 26 files — Rodeo: counted in the warnings only; ProgramInfo and dates are not shown

### Campus, location and building

Code: `web/packages/gbxml/src/read.ts`

- [ ] 🟡 **`Campus` with `id` and `Name`** — all — Rodeo: reads. The campus name is the model's title. `Surface` elements may sit under `Campus` or the root; both are read
- [ ] 🟡 **`Location` (`Name`, `ZipcodeOrPostalCode`, `Latitude`, `Longitude`, `Elevation`)** — all — Rodeo: warnings only. The model is not placed on the map
- [ ] 🟡 **`Building` with `buildingType` and `Area`** — all — Rodeo: warnings only. Values seen: Office (13), MultiFamily (10), SingleFamily (5), Unknown (5), Retail (2), SchoolOrUniversity (2), Library (1). `Building` `Space` references are not followed
- [ ] 🟠 **`BuildingStorey` (`Level`, `PlanarGeometry`)** — 74 occurrences, 28 files — Rodeo: not read. Floors are not used for grouping
- [ ] 🟠 **`SpaceBoundary`** — 18,980 occurrences, 28 files — Rodeo: not read. One polygon per surface as seen from a space, so they repeat the surfaces. A cross-check candidate

### Space and zone

Code: `web/packages/gbxml/src/read.ts`

- [ ] 🟡 **`Space` with `id`, `Name`** — 1,043 occurrences, 40 files — Rodeo: reads `id` and `Name`. A surface's group is the name of its first `AdjacentSpaceId`'s space, else its id, else "Building" (or "Shading" for `Shade`). `zoneIdRef` and `buildingStoreyIdRef` are not read
- [ ] 🟡 **`Space` `Area` and `Volume`** — all — Rodeo: not read into parts. The check compares Area with the floor of the shell (median ratio 1.000 in most files; outliers in Open questions)
- [ ] 🟡 **`Space` `ShellGeometry` › `ClosedShell` › `PolyLoop`** — 0.37 and later — Rodeo: reads, only when a file has no `Surface` elements. Each polygon becomes a part tagged `ShellSurface`, grouped by its space
- [ ] 🟡 **Pre-0.37 `ShellSurface` (`surfaceType`) with `PolyLoop`** — 1,186 occurrences, 3 files — Rodeo: reads, as the shell fallback, tagged by `surfaceType`. `ShellOpening` (1,439 occurrences, 3 files) is counted, not drawn, when there is no `Surface`
- [ ] 🟠 **`Zone`** — 624 occurrences, 27 files — Rodeo: counted in the warnings only. No sample zone carries a `zoneType` attribute; `zoneIdRef` on spaces is not followed
- [ ] 🟠 **`Schedule`, `DaySchedule`, `WeekSchedule`, `YearSchedule`** — `Schedule` 118 occurrences, 22 files — Rodeo: counted in the warnings only; values not read
- [ ] 🟠 **`AirLoop`, `HydronicLoop`, `LightingSystem`** — AirLoop 69 (9 files), HydronicLoop 31 (10), LightingSystem 4 (2) — Rodeo: counted in the warnings only
- [ ] 🟠 **`Results`** — 2,864 occurrences, 9 files — Rodeo: counted in the warnings only; energy results the program wrote, not read

### Surface

Code: `web/packages/gbxml/src/read.ts` (`surfaces`, `triangulate`, `normalOf`, `frameOf`, `cornersOf`)

- [x] ✅ **`PlanarGeometry` › `PolyLoop` › `CartesianPoint` › `Coordinate`** — 40,973 occurrences, 36 files — Rodeo: reads each surface's outline. Repeated closing or repeated points are cleaned; a point without three numbers drops the polygon. Triangulated in its own plane by earcut, wound by its Newell normal
- [x] ✅ **`Surface` with `id`, `surfaceType`, `constructionIdRef`, `Name`** — 16,691 occurrences, 32 files — Rodeo: reads. One part per surface, named by `Name` (or the `Name` attribute, or the id), tagged by `surfaceType`, with a `gbXML Surface` property set (id, surfaceType, space, construction, tilt, azimuth, area in mm²)
- [ ] 🟡 **`surfaceType` values** — seen: ExteriorWall (5,065 occurrences), InteriorWall (4,986), InteriorFloor (1,976), Shade (1,753), Roof (1,001), Air (780), SlabOnGrade (676), RaisedFloor (308), Ceiling (67), UndergroundWall (45), UndergroundSlab (30), UndergroundCeiling (2). Any value is read as a class. Pre-0.37 shells use their own values (not yet tabulated)
- [ ] 🟡 **`AdjacentSpaceId` (`spaceIdRef`, `surfaceType`)** — Rodeo: reads the first only, to name the group. A shared wall is one surface, so it draws once
- [ ] 🟡 **`RectangularGeometry` (`Azimuth`, `Tilt`, `CartesianPoint`, `Width`, `Height`)** — 21,210 occurrences, 30 files — Rodeo: reads, as the outline only when a surface has no polygon. The azimuth and tilt give the outward normal: 11,683 of 11,788 planar polygons with tilt and azimuth agree with it. A flat rectangle (tilt 0 or 180) is not drawn, because its direction across is not given. The corner is read as lower left, but some exporters write the centre (see Open questions)
- [ ] 🟡 **`constructionIdRef`** — Rodeo: reads; links the surface to its `Construction` for the property sets below
- [ ] ⬜ **`exposedToSun`** — 0 occurrences in the samples — Rodeo: the surface property set has an optional entry for it; not checked against any file

### Opening

Code: `web/packages/gbxml/src/read.ts` (openings in surfaces)

- [x] ✅ **`Opening` `PlanarGeometry` › `PolyLoop`** — 4,724 openings, 28 files — Rodeo: reads. Each opening is its own part, tagged by `openingType`, with a `gbXML Opening` set; unless its type is `Air`, it is also a hole in its surface. Holes are moved onto the surface's plane; a hole whose centre is outside the surface is dropped and counted
- [ ] 🟡 **`Opening` `RectangularGeometry`** — Rodeo: reads only when there is no polygon. The corner is in the surface's own axes, from its lower-left corner (checked in TwoStoryOffice only)
- [ ] 🟡 **`openingType` values** — FixedWindow (3,512), NonSlidingDoor (552), OperableWindow (503), Air (100), OperableSkylight (4). 53 of 4,724 openings have no `openingType`; they are read as `Opening`. Any value is read as a class
- [ ] 🟡 **`Air` openings** — 100 occurrences — Rodeo: a part, cuts nothing. In ChapelHill they lie over whole ceilings; cutting them would leave no face
- [ ] 🟡 **Opening covering its whole surface** — Rodeo: the surface is drawn whole and the opening is a part on top of it, and a note counts them ("surface(s) filled by their openings"); they are not counted as left out. In ChapelHill, 769 openings cover their whole surface (curtain-wall style). Whether to draw only the opening there is open
- [x] ✅ **`windowTypeIdRef` on an opening** — Rodeo: reads; links the opening to its `WindowType` for the `gbXML Window Type` set
- [ ] 🟠 **`Opening` `ShadeControl`, `Setback`, `NaturalVentOccDep`, `NaturalVentHiTemp`, `NaturalVentLoTemp`, `Reflectance`, `GlazeConductivity`, `Emittance`** — Rodeo: not read; not checked against the XSD

### Construction, layer and material

Code: `web/packages/gbxml/src/read.ts` (`constructionSets`)

- [x] ✅ **`Construction` with `id`, `Name`, `LayerId` (`layerIdRef`)** — 188 occurrences, 23 files — Rodeo: reads. The `gbXML Construction` set has Name, id, Layers (material names in order joined " / "), Layer count, total Thickness in mm, and U-value when the file has one. A `Name` attribute is read as well as a `Name` element
- [x] ✅ **`Layer` with `id` and `MaterialId` (`materialIdRef`)** — Rodeo: reads. Each layer gives a `gbXML Layer n` set: Material, Thickness in mm, Conductivity, Density, SpecificHeat, R-value
- [ ] 🟡 **`Material` (`Name`, `Thickness`, `Conductivity`, `Density`, `SpecificHeat`, `R-value`)** — 280 occurrences, 23 files — Rodeo: reads. Thickness is converted to mm. The others are kept as the numbers the file gives, in the file's own units (Density and SpecificHeat are not converted)
- [ ] 🟠 **`Material` `Roughness`, `Absorptance`, `Reflectance`, `Permeance`, `Porosity`, `ImageTexture`, `Fire`, `Cost`, `IndoorAirQuality`, `CADMaterialId`** — Rodeo: not read
- [ ] 🟠 **`Construction` `Roughness`, `Absorptance`, `Reflectance`, `Emittance`, `Transmittance`, `Albedo`, `FireFace`, `LoadCalcInputParameters`** — Rodeo: not read

### Window type

Code: `web/packages/gbxml/src/read.ts` (openings, `windowTypeIdRef`)

- [ ] 🟡 **`WindowType` (`Name`, `U-value`, `SolarHeatGainCoeff`, `Transmittance`)** — 80 occurrences, 21 files — Rodeo: reads, on the openings that use it, in the `gbXML Window Type` set. `SolarHeatGainCoeff` is the element's name in the files
- [ ] 🟡 **`WindowType` `Glaze`** — 46 occurrences, 6 files — Rodeo: counts the glazing layers in the set; the glaze's own fields are not read
- [ ] ⬜ **`WindowType` `Frame`** — 12 occurrences, 1 file — Rodeo: not read
- [ ] ⬜ **`WindowType` `Gap`, `Blind`, `ShadingCoeff`, `Reflectance`, `Emittance`, `Cost`** — Rodeo: not read

- [ ] 🟡 **Space `PlanarGeometry` (floor outline)** — all — Rodeo: reads, only when the file has no Surface and the space no shell: the outline is a flat part tagged `SpaceFloor` in the space's group (checked in `gbxml.check.ts`; `kc_Sample_gbxml_files_PointListTest.xml`, KeithSloan, now reads its one space). Where surfaces exist it is not drawn, since the surfaces already hold the floor

## Open questions

- Reader fixes (2026-12-09, with the Rust port; the 53 public samples read the same before and after): a `lengthUnit` that names one of Object's own properties (`constructor`, `toString`) was looked up as a function and made every length NaN; it now reads as metres with the unknown unit's warning. The surface-kind counts are kept in an object with no prototype, so a `surfaceType` of `__proto__` counts like any other.
- **`RectangularGeometry` corner.** The reader takes the CartesianPoint as the lower-left corner. Five files (ChapelHillOffice and simpleBox_vasari in 0.37; Building_Central_Conceptual_Model, 11_Jay_St and A00 in 7.03) match their rectangles to their planar polygons only if the point is the centre. Other files checked (TestCube, TwoStoryOffice, TropicBird, ZNETH, gbXMLStandard, ARCH, Revit 2017) match with the lower-left corner. The schema documentation has not been read for this, and the rule matters only where a surface has no polygon.
- **Flat rectangles.** A rectangle with tilt 0 or 180 is not drawn when it has no polygon, because its direction across is not given by the azimuth.
- **TestCubeAlternateUnits.** `lengthUnit="Yards"`, but its coordinates and `Area` values are the same numbers as its metre twin TestCube. The reader follows `lengthUnit`, so the model is 0.9144 times the size its Area values say (a floor-to-Area ratio of 0.836). The file contradicts itself.
- **Space Area cross-check.** The check takes the lowest horizontal shell polygon per space. The median ratio is 1.000 in most files, but outliers run from 0.004 (ChapelHill) to about 25,000 in a few spaces. Split shells, partial shells and unit mismatches are not yet separated.
- **Openings over whole surfaces.** ChapelHill's openings include 769 that cover their whole surface. The reader draws the surface whole and the opening on top. Whether a viewer should hide the duplicate is not decided.
- **No 5.x, 6.00, 7.02, 7.04 or 8.01 sample.** The GreenBuildingXML sample set (not downloaded; licence not settled) is the likely source. Asked of Cal before downloading.
- **Element names against the XSDs.** Names were checked against sample files, not against the XSD of each version. The 6.01 and 7.03 XSDs have not been read.
- **Numbered element names.** Some exporters write `PlanarGeometry004`, `ShellGeometry002`, `RectangularGeometry002` and `CADOjectId` (a typo). The reader strips trailing digits. Whether any real element name ends in a digit is not known.

## Next

1. Read the 6.01 and 7.03 XSDs and check every element, attribute and value name in this ledger (the `surfaceType` and `openingType` lists above) against them.
2. Settle the `RectangularGeometry` corner rule from the schema documentation of CartesianPoint for each version, and set the reader's rule per version or per exporter.
3. Find files of 5.10 to 5.12, 6.00, 7.02, 7.04 and 8.01 (energy programs' own test suites: EnergyPlus, IES, DesignBuilder exports) and add their rows. The GreenBuildingXML sample set is all 0.37.
4. Read `WindowType` `Frame` and `Glaze` fields so a window's frame and glass can show.
5. Use `SpaceBoundary` (18,980 occurrences) to check each surface's triangles against its space's boundary and report any surface whose area differs.
6. Use `Location` latitude and longitude to place the model, once the importer can place a model on the map.
