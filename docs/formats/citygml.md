# CityGML (.gml)

CityGML is the OGC standard for 3D city models: buildings, terrain, roads, vegetation, water and bridges, each as a city object with its geometry at several levels of detail, its appearance and its own attributes. It is an application schema of GML (the OGC's XML geometry language), so a file is XML, usually one `CityModel` per file. Versions 1.0 (2008), 2.0 (2012) and 3.0 (2021) are published by the OGC, free to read. CityJSON is a JSON encoding of the same model and is listed here as a related line. Rodeo has no CityGML reader or writer.

| | |
|---|---|
| Kind | geo |
| Extensions | `.gml` (also `.xml`, `.citygml`) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#citygml-gml) has the rows for 1.0, 2.0 and 3.0 |
| Byte notes | none yet. The schemas and the OGC standard documents are the byte source |
| Rodeo code | none yet. The generic XML reader `web/src/import/xml.ts` is the only XML input Rodeo has |
| Checks | none yet |
| References | OGC CityGML 1.0, 2.0 and 3.0 standards (free). Open source from the survey: citygml4j/citygml4j (Apache-2.0, Java; the only open reader found that covers 3.0 in code), 3dcitydb/importer-exporter (Apache-2.0 from 3.3.0, LGPL-3.0 before; Java; 1.0 and 2.0 into a database), OpenAEC-Foundation/open-bim-suite (LGPL-3.0, Rust; a CityGML 2.0 reader) |
| Test files | none checked yet. The 3D City Database and citygml4j publish sample models; check their licences before use |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

A CityGML file names its version in the namespace of its root: `http://www.opengis.net/citygml/1.0`, `.../2.0` or `.../3.0`. Each version uses a different GML version under it (1.0 and 2.0 use GML 3.1.1, 3.0 uses GML 3.2.1, from memory; check the schemas).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| CityGML 1.0 (OGC, 2008) | `xmlns:core="http://www.opengis.net/citygml/1.0"` | the first standard: Core, Building, Bridge, Tunnel, Transportation, Vegetation, WaterBody, Relief, CityObjectGroup, LandUse, CityFurniture, Generics, Appearance | ⬜ not read |
| CityGML 2.0 (OGC, 2012) | `.../citygml/2.0` | adds implicit geometry (prototype and transformation), the georeferenced texture, the generic attribute sets and the ADE (application domain extension) mechanism; the module list is the same | ⬜ not read |
| CityGML 3.0 (OGC, 2021) | `.../citygml/3.0` | a new conceptual model: Bridge and Tunnel merged into a construction model, Dynamizers, Versioning, and the GML 3.2 geometry; a 2.0 file is not read as 3.0 directly, and the standard's conversion rules are not checked here | ⬜ not read |

## Ledger

The parts follow the CityGML standard's modules, the GML geometry and the attributes. Element names are from the standards as recalled and are not re-read from the schemas here.

### Core and city objects

Code: none yet

- [ ] ⬜ **`CityModel` root with `cityObjectMember`** — all — Rodeo: — — the model's root; each city object sits in a `cityObjectMember` (1.0 and 2.0), and 3.0 keeps the same idea
- [ ] ⬜ **`CityObject` with `boundedBy` envelope** — all — Rodeo: — — the object's bounding envelope and its generic attributes; a `CityObject` is never drawn on its own
- [ ] ⬜ **`ExternalReference` and `externalObject`** — all — Rodeo: — — links from a city object to a thing in another system, by an information system's name and URI
- [ ] ⬜ **`address`** — all — Rodeo: — — a postal address on a building, with its own parts; not read
- [ ] ⬜ **Generic attributes (`gen:` namespace)** — all — Rodeo: — — `stringAttribute`, `intAttribute`, `doubleAttribute`, `dateAttribute`, `uriAttribute`, and the 2.0 `genericAttributeSet` that groups them; each has a `name` and a typed `value`
- [ ] ⬜ **Application domain extensions (ADE)** — 2.0 on — Rodeo: — — a file may add its own schema for extra objects and attributes; no ADE is handled
- [ ] ⬜ **LOD0 to LOD4 geometry slots** — all — Rodeo: — — the levels of detail a city object carries: `lod0Solid` to `lod4Solid`, `lod0MultiSurface` to `lod4MultiSurface`, and the 3.0 level tags for each module

### Building

Code: none yet

- [ ] ⬜ **`Building` and `BuildingPart`** — all — Rodeo: — — the building, and its parts (storeys and wings) with their own geometry and attributes
- [ ] ⬜ **Boundary surfaces: `WallSurface`, `RoofSurface`, `GroundSurface`, `OuterCeilingSurface`, `OuterFloorSurface`, `ClosureSurface`** — all — Rodeo: — — the surfaces a building's solid is made of; a surface's class says what it is
- [ ] ⬜ **`Window`, `Door` and openings** — all — Rodeo: — — openings in a wall (LOD3 and up) with their own geometry
- [ ] ⬜ **`Room` and interior: `IntBuildingInstallation`, `BuildingFurniture`** — all — Rodeo: — — the LOD4 interior of a building
- [ ] ⬜ **`BuildingInstallation` (balconies, chimneys, roof features)** — all — Rodeo: — — parts attached to a building, with their own surfaces
- [ ] ⬜ **`Building` `class`, `function`, `usage`, `yearOfConstruction`, `measuredHeight`** — all — Rodeo: — — attributes the schema defines on the building; typed values

### Terrain and relief

Code: none yet

- [ ] ⬜ **`ReliefFeature` with `TINRelief`** — all — Rodeo: — — a triangulated terrain: the triangles' geometry and their breaklines
- [ ] ⬜ **`ReliefFeature` with `MassPointRelief`** — all — Rodeo: — — a terrain from scattered points
- [ ] ⬜ **`ReliefFeature` with `RasterRelief`** — all — Rodeo: — — a terrain as an elevation image, referenced by a file
- [ ] ⬜ **`BreaklineRelief`** — all — Rodeo: — — the lines a terrain's triangles follow

### Transportation, vegetation, water, land use

Code: none yet

- [ ] ⬜ **Transportation: `TransportationComplex`, `Road`, `Railway`, `Track`, `Square`, `TrafficArea`, `AuxiliaryTrafficArea`** — all — Rodeo: — — roads and their parts (lanes and the traffic areas on them), with their surfaces
- [ ] ⬜ **Vegetation: `SolitaryVegetationObject`, `PlantCover`, `VegetationObject`** — all — Rodeo: — — a single tree or a plant cover, by its geometry (a solid for a tree, a multi-surface for a plant cover)
- [ ] ⬜ **`WaterBody` with its surfaces and `WaterBoundarySurface`** — all — Rodeo: — — a river, lake or sea and its bed and surface
- [ ] ⬜ **`LandUse`** — all — Rodeo: — — areas by use, with a multi-surface geometry at LOD0 and up
- [ ] ⬜ **`CityFurniture`** — all — Rodeo: — — street lamps, bins, signs and the like: a point, a solid or a multi-surface
- [ ] ⬜ **`CityObjectGroup`** — all — Rodeo: — — a named group of city objects, with its member references

### Bridges and tunnels

Code: none yet

- [ ] ⬜ **`Bridge`, `BridgePart`, `BridgeInstallation`, `BridgeConstructionElement`, `BridgeRoom`** — 1.0 and 2.0 — Rodeo: — — the bridge model as the 1.0 and 2.0 modules name it; 3.0 folds it into its construction model
- [ ] ⬜ **`Tunnel`, `TunnelPart`, `TunnelInstallation`, `HollowSpace`** — 1.0 and 2.0 — Rodeo: — — the tunnel model and its empty space (`HollowSpace`) for the inside of a tunnel

### Geometry (GML)

Code: none yet

- [ ] ⬜ **`gml:Polygon` with `exterior` and `interior` `LinearRing`** — all — Rodeo: — — a planar face: an outer ring and any holes, each as a `posList` (with `srsDimension`)
- [ ] ⬜ **`gml:Solid` with `exterior` `Shell`** — all — Rodeo: — — a closed solid as a shell of faces
- [ ] ⬜ **`gml:MultiSurface`, `gml:CompositeSurface`, `gml:Shell`, `gml:OrientableSurface`** — all — Rodeo: — — surface collections, with the orientation flag of `OrientableSurface` (a reversed face)
- [ ] ⬜ **`gml:MultiCurve`, `gml:Point`** — all — Rodeo: — — lines and points for city objects at LOD0 and for points (furniture, trees)
- [ ] ⬜ **Implicit geometry (`ImplicitGeometry`)** — 2.0 on — Rodeo: — — a prototype geometry placed by a transformation matrix and a reference point, shared by many objects
- [ ] ⬜ **`srsName` and `srsDimension`** — all — Rodeo: — — the coordinate reference system of the positions and their count per point (2 or 3)

### Related: CityJSON

Code: none yet

- [ ] ⬜ **CityJSON 1.0 and 1.1 (`"version": "1.0"` or `"1.1"` at the top)** — 2019–2021 — Rodeo: — — the JSON encoding of the 2.0 model, with `CityObjects`, `vertices` and a transform; the survey's cjio upgrades 1.x files to 2.0
- [ ] ⬜ **CityJSON 2.0 (`"version": "2.0"`)** — 2023 on — Rodeo: — — the later JSON encoding; cjio reads it, and the cityjson/specs repository (CC0) holds the schemas
- [ ] ⬜ **CityJSON extensions and appearance** — 2.0 on — Rodeo: — — the extensions and appearance parts of the specs, not checked against any reader

### Appearance

Code: none yet

- [ ] ⬜ **`Appearance` with `theme` and `surfaceDataMember`** — 2.0 on — Rodeo: — — the appearance themes a model carries (for example, `RGB` and `infrared`); each theme holds its own surface appearances
- [ ] ⬜ **`X3DMaterial` (diffuse, emissive, specular, transparency)** — all — Rodeo: — — a surface's colour and shininess, from the X3D material model
- [ ] ⬜ **`ParameterizedTexture` with `ImageTexture` and `TexCoordList`** — all — Rodeo: — — an image and the (u, v) coordinates that place it on each ring
- [ ] ⬜ **`GeoreferencedTexture`** — 2.0 on — Rodeo: — — an image placed by a world file's coordinates, not by ring coordinates

## Open questions

- The element names, module lists and GML versions above are from the standards as recalled. The OGC documents and schemas were not re-read for this page.
- The survey says CityGML 3.0 has one open reader (citygml4j) and no TypeScript or Rust reader. How much of 3.0 that reader covers is not checked.
- Which of the LOD0 to LOD4 slots a 1.0 file uses differs by producer; no file was checked.
- The survey's open-bim-suite reader handles 2.0 with its version handling not checked in source.

## Next

1. Read a CityGML 2.0 file's `CityModel` and its `cityObjectMember`s, with the city object's class and its `boundedBy` envelope kept, with no geometry (lines `CityModel root`, `CityObject`, `Generic attributes`). This tells us how many buildings a file has before geometry is read.
2. Read the LOD2 building geometry (`Building` boundary surfaces, `gml:Solid`, `gml:MultiSurface`, `posList`) into parts with the file's `srsName` and units (lines `Boundary surfaces`, `gml:Polygon`, `gml:Solid`, `srsName`).
3. Read `ParameterizedTexture` and `X3DMaterial` (lines `Appearance`) so the faces take their colour.
4. Read `TINRelief` (line `ReliefFeature with TINRelief`) as terrain for the site model, the closest CityGML part to Rodeo's site context work.
5. Add `ImplicitGeometry` (2.0), then `GeoreferencedTexture`.
6. Start 3.0 only after 2.0 works, and only with citygml4j's model as the list of classes to check against.
