# gbXML (.gbxml, .xml)

gbXML is the XML exchange format for building energy models: a campus of buildings, their spaces and zones, the surfaces that enclose each space with their constructions, openings, materials and window types, and the location and schedules the energy analysis needs. It was set up by the Green Building XML (gbXML) group, is published as XSD schemas per version, and is read and written by most building energy and BIM programs. The schema is free to download; the repository holding it carries no licence file, so the XSDs need asking about before being bundled.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.gbxml` (also `.xml`) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#gbxml-gbxml) has one row, `gbXML`, with no version split; the versions below come from the survey's schema list and the rest is open |
| Byte notes | none yet. The XSD schemas are the byte source |
| Rodeo code | none yet |
| Checks | none yet |
| References | GreenBuildingXML/gbXML_Schemas (XSD for 5.10, 5.11, 5.12, 6.00, 6.01, 7.02, 7.03, 7.04 and 8.01; no licence stated). Open source from the survey: gbxml/gbXMLReadWrite (C#, a writer for 5.11; no licence in the API result), ladybug-tools/spider-gbxml-tools (MIT, Python reader), ladybug-tools/spider (a Three.js viewer that reads gbXML; licence not checked), NatLabRockies/gbxml-to-openstudio (no licence in the API result), weilixu/gbEplus (no licence) |
| Test files | GreenBuildingXML/Sample_gbXML_Files: sample files from many vendors. The repository has no licence file, so ask before any file is used |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

The root `gbXML` element carries a `version` attribute and the XSD file names the schema version. The survey found the schema files below in GreenBuildingXML/gbXML_Schemas. The brief for this sweep gave a range of 0.37 to 7.03 and the survey's files stop at 5.10 and run to 8.01; the two do not agree, so the list below is the one that a file was checked against and the early versions are open (see Open questions).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 5.10 | `version` on `gbXML`; schema file `GreenBuildingXML_Ver5.10.xsd` | the first schema in the survey's list; the changes from older (0.x) schemas are not read here | ⬜ not read |
| 5.11 | `GreenBuildingXML_Ver5.11.xsd` | the schema gbXMLReadWrite writes against | ⬜ not read |
| 5.12 | `GreenBuildingXML_Ver5.12.xsd` | change list not read here | ⬜ not read |
| 6.00 | `GreenBuildingXML_Ver6.00.xsd` | change list not read here | ⬜ not read |
| 6.01 | `GreenBuildingXML_Ver6.01.xsd` | change list not read here | ⬜ not read |
| 7.02 | `GreenBuildingXML_Ver7.02.xsd` | change list not read here | ⬜ not read |
| 7.03 | `GreenBuildingXML_Ver7.03.xsd` | change list not read here; the brief's upper bound for the range | ⬜ not read |
| 7.04 | `GreenBuildingXML_Ver7.04.xsd` | change list not read here | ⬜ not read |
| 8.01 | `GreenBuildingXML_Ver8.01.xsd`; the schema repository's README calls it the current version | change list not read here | ⬜ not read |

## Ledger

The structure follows the gbXML schema's element names as recalled from the public XSD; each name must be checked against the XSD of the version a file names before a reader trusts it.

### Root and units

Code: none yet

- [ ] ⬜ **`gbXML` root with `version` and unit attributes** — all — Rodeo: — — `lengthUnit`, `areaUnit`, `volumeUnit`, `temperatureUnit` and `useSIUnitsForResults` set the units the model's numbers are in; the defaults differ by version and are not checked
- [ ] ⬜ **`DocumentHistory`** — all — Rodeo: — — the program that wrote the file, its version and when; kept as text
- [ ] ⬜ **Namespace `xmlns` on the root** — all — Rodeo: — — the default namespace names the gbXML schema; the version is also in the file name of the schema

### Campus, location and building

Code: none yet

- [ ] ⬜ **`Campus` with `id`** — all — Rodeo: — — the top element; holds the buildings and their surfaces
- [ ] ⬜ **`Location`** — all — Rodeo: — — `ZipcodeOrPostalCode`, `CityName`, `StateProvince`, `Country`, `Latitude`, `Longitude`, `Elevation`; the site's place for the energy analysis (weather file lookup)
- [ ] ⬜ **`Building` with `id`, `buildingType`, `Area`, `Volume`** — all — Rodeo: — — one building, with its type (office, school and others) and its totals
- [ ] ⬜ **`Building` with `Space` references (`spaceIdRef`)** — all — Rodeo: — — the building's spaces by id, not their geometry

### Space and zone

Code: none yet

- [ ] ⬜ **`Space` with `id`, `Name`, `zoneIdRef`, `Area`, `Volume`** — all — Rodeo: — — a room or volume; its zone is the group of spaces it belongs to for the energy analysis
- [ ] ⬜ **`Space` `ShellGeometry` with `ClosedShell`** — all — Rodeo: — — the space's enclosing shell: a closed set of polygons, one per surface
- [ ] ⬜ **`ClosedShell` and `PolyLoop` with `CartesianPoint`** — all — Rodeo: — — each polygon is a loop of points, each point `Coordinate` x, y, z in the model's length unit
- [ ] ⬜ **`Zone` with `id`, `Name`, `zoneType`** — all — Rodeo: — — the group of spaces that share one thermal control; `zoneType` names its kind; the zone links back to spaces by `zoneIdRef`
- [ ] ⬜ **`Schedule` (occupancy, lighting, equipment, HVAC)** — all — Rodeo: — — the hourly or daily patterns of use; the schedule's element names and their values are not read here

### Surface

Code: none yet

- [ ] ⬜ **`Surface` with `id`, `surfaceType`, `Name`** — all — Rodeo: — — one enclosing surface of a space; `surfaceType` gives its kind (the list below)
- [ ] ⬜ **`surfaceType` values** — all — Rodeo: — — `ExteriorWall`, `InteriorWall`, `Roof`, `Ceiling`, `InteriorFloor`, `ExposedFloor`, `SlabOnGrade`, `UndergroundSlab`, `UndergroundWall`, `RaisedFloor`, `Shade` and `Air` (from memory of the schema; check the XSD for each version)
- [ ] ⬜ **`AdjacentSpaceId`** — all — Rodeo: — — the space on the other side of an interior surface, by id; this makes a shared wall one surface seen from two spaces
- [ ] ⬜ **`PlanarGeometry` with `PolyLoop`** — all — Rodeo: — — the surface's outline as a polygon loop of points
- [ ] ⬜ **`RectangularGeometry` (`Azimuth`, `CartesianPoint`, `Height`, `Width`, `Tilt`)** — all — Rodeo: — — a rectangular surface given by its corner, width, height, tilt and azimuth instead of a polygon
- [ ] ⬜ **`constructionIdRef` on a surface** — all — Rodeo: — — the surface's construction (line below), by id

### Opening

Code: none yet

- [ ] ⬜ **`Opening` with `id`, `openingType`, `Name`** — all — Rodeo: — — a window, door or skylight in a `Surface`; `openingType` is one of `FixedWindow`, `OperableWindow`, `NonSlidingDoor`, `SlidingDoor`, `Skylight` and the other types the XSD lists (from memory)
- [ ] ⬜ **`Opening` `RectangularGeometry` or `PlanarGeometry`** — all — Rodeo: — — the opening's place in its surface's plane
- [ ] ⬜ **`windowTypeIdRef` on an opening** — all — Rodeo: — — the window type (the `WindowType` line below) by id

### Construction, layer and material

Code: none yet

- [ ] ⬜ **`Construction` with `id`, `Name`, `layerIdRef`** — all — Rodeo: — — a wall, roof or floor build-up: the ordered layers (`layerIdRef` lists them)
- [ ] ⬜ **`Layer` with `id`, `materialIdRefs`** — all — Rodeo: — — one layer, with the materials it is made of, by id
- [ ] ⬜ **`Material` with `id`, `Name`, `Thickness`, `Conductivity`, `Density`, `SpecificHeat`, `Roughness`** — all — Rodeo: — — the layer's material and its thermal properties (the element names are from memory; check the XSD)
- [ ] ⬜ **`Material` `Color` and `Transmittance`** — all — Rodeo: — — the colour and see-through share of a material, where the file gives them

### Window type

Code: none yet

- [ ] ⬜ **`WindowType` with `id`, `Name`, `Glazing` and `Frame`** — all — Rodeo: — — a window's glazing and frame, with its own layers and material ids
- [ ] ⬜ **`Glazing` layers and `Frame` (`FrameConductance`, `FrameProperties`)** — all — Rodeo: — — the glass and frame properties the analysis uses; not read

## Open questions

- The brief's gbXML range is 0.37 to 7.03; the survey's schema files are 5.10 to 8.01 and none earlier. Which versions files in the wild use, and what the 0.x schemas look like, are not confirmed by any file here.
- VERSIONS.md has one `gbXML` row with no version split. Whether Rodeo should add one row per schema version, and which versions it means to read first, is not decided.
- The element names above are from memory of the schema, not from a read of the XSD; `surfaceType` and `openingType` values in particular differ by version.
- The sample repository has no licence file. Whether any file from it can be used for a test is not decided.

## Next

1. Read the campus, building and space tree with their ids and names, and no geometry (lines `Campus`, `Building`, `Space`), to list spaces and zones.
2. Read the `ShellGeometry` of each space, the `ClosedShell` and `PolyLoop` points, into the model's units (lines `ClosedShell and PolyLoop`, `Root and units`), so a file's rooms draw.
3. Read `Surface` with `surfaceType`, `AdjacentSpaceId` and its planar or rectangular geometry (lines `Surface`, `surfaceType values`, `AdjacentSpaceId`).
4. Read `Opening` and its `windowTypeIdRef` (line `Opening`), then the `Construction`, `Layer` and `Material` chain (lines `Construction`, `Layer`, `Material`).
5. Read `Location` for the site's latitude and longitude (line `Location`), so the model is placed on the map.
6. Pick the schema version to target first (5.11 has a writer in the survey), and check every name above against its XSD before implementing.
