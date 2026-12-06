# CityGML (.gml)

CityGML is the OGC standard for 3D city models: buildings, terrain, roads, vegetation, water and bridges, each as a city object with its geometry at several levels of detail, its appearance and its own attributes. It is an application schema of GML (the OGC's XML geometry language), so a file is XML, usually one `CityModel` per file. Versions 1.0 (2008), 2.0 (2012) and 3.0 (2021) are published by the OGC, free to read. CityJSON is a JSON encoding of the same model and is listed here as a related line.

| | |
|---|---|
| Kind | geo |
| Extensions | `.gml` (also `.xml`, `.citygml`). Sniff `.xml` by the root element `CityModel` (possibly with a prefix, as `core:CityModel`): an `.xml` file of another root is another format |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#citygml-gml) has the rows for 1.0, 2.0 and 3.0 |
| Byte notes | none: the text is read as XML. The schemas and the OGC standard documents are the byte source |
| Rodeo code | `web/src/import/citygml.ts` (`parseCityGml`), on the generic XML reader `web/src/import/xml.ts`. Triangulation by `earcut`, the planar polygon cutter already in the project. Imported by File › Import › Import CityGML…, a `.gml` and a dropped or opened `.xml` whose root is `CityModel` (`xmlModelFormat` and `nearOrigin` in `web/src/import/mesh.ts`: a model past 10 km is moved to lie about the origin, the toast saying from where), and converted (`web/src/convert/read.ts`) |
| Checks | `web/src/import/citygml.check.ts`: 47 checks. A building of ground, roof, a wall with a hole, an xlink'd east wall and an unclassed north wall, in CityGML 1.0, 2.0 and 3.0 (3.0 with GML 3.2 rings) with the same areas and an appearance colour; an OrientableSurface flipped; a TIN relief; an implicit geometry at its reference point; a point and a line; a geographic CRS converted; feet; large coordinates; CityJSON and a non-CityModel root refused. With `CITYGML_SAMPLES` it walks every file in a folder and prints one row each |
| References | OGC CityGML 1.0, 2.0 and 3.0 standards (free). Open source from the survey: citygml4j/citygml4j (Apache-2.0, Java; the only open reader found that covers 3.0 in code), 3dcitydb/importer-exporter (Apache-2.0 from 3.3.0, LGPL-3.0 before; Java; 1.0 and 2.0 into a database), OpenAEC-Foundation/open-bim-suite (LGPL-3.0, Rust; a CityGML 2.0 reader) |
| Test files | Public CityGML samples in the scratch folder `version-samples/citygml` (outside the repo, never committed): 4 of 1.0 (GDAL autotest, the Potsdam LoD1 model), 6 of 2.0 (GDAL, citygml4j LoD2 to LoD4, the OGC urban planning ADE), 5 of 3.0 (citygml4j LoD2 buildings of 100 houses, an invalid building, an ADE set, the OGC urban planning ADE). Each row in `SOURCES.tsv` names its URL, licence and note |
| Last swept | 2026-12-06 against `87928725` |

## Versions

A CityGML file names its version in the namespace of its root: `http://www.opengis.net/citygml/1.0`, `.../2.0` or `.../3.0`. The reader reads that namespace from any `xmlns` attribute of the root; a file with none is read and named `unknown`. Each version uses a different GML version under it (1.0 and 2.0 use GML 3.1.1, 3.0 uses GML 3.2.1; the 3.0 samples use `gml:Ring` with `curveMember`, which the reader reads).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| CityGML 1.0 (OGC, 2008) | `xmlns:core="http://www.opengis.net/citygml/1.0"` | the first standard: Core, Building, Transportation, Vegetation, WaterBody, Relief, CityObjectGroup, LandUse, CityFurniture, Generics, Appearance | 🟡 four files read: 1.0 LoD1 and LoD2 buildings, a road, the Potsdam model of 97 buildings; the surfaces, the relief, the appearance colour; textures not read |
| CityGML 2.0 (OGC, 2012) | `.../citygml/2.0` | adds implicit geometry (prototype and transformation), the georeferenced texture, the generic attribute sets and the ADE (application domain extension) mechanism; the module list is the same | 🟡 six files read: LoD2 with an ADE (an `OtherConstruction` read by its geometry), LoD3 with a `BuildingInstallation` and 35 textures not read, LoD4 with a room and furniture, a compound CRS, a 6697 geographic model converted to metres |
| CityGML 3.0 (OGC, 2021) | `.../citygml/3.0` | a new conceptual model: Bridge and Tunnel merged into a construction model, Dynamizers, Versioning, and the GML 3.2 geometry; the `boundary` property replaces `boundedBy` for the thematic surfaces | 🟡 five files read: 100 LoD2 houses (300 parts), a `MovingConstruction` and an `IndustrialBuilding` ADE object read by its geometry, a 6697 model. The 3.0 conversion rules are not checked here |

## Ledger

The parts follow the CityGML standard's modules, the GML geometry and the attributes. Element names are from the standards and were checked against the public files named above; where a line says it is from the standard as recalled, no file exercises that part yet.

### Core and city objects

Code: `web/src/import/citygml.ts` (`parseCityGml`, `processObject`, `nameOf`, the top-level loop over `cityObjectMember`)

- [ ] 🟡 **`CityModel` root with `cityObjectMember`** — all — Rodeo: reads — each member of a `cityObjectMember` is an object, whatever its class (an ADE's class is read by its geometry); a `CityObjectGroup` holds no geometry and is not read. The root's version and CRS are read
- [ ] 🟡 **`CityObject` with `boundedBy` envelope** — all — Rodeo: reads — the object's name (`gml:name`, else its id) groups its parts; the envelope of the object is not read (only the file's envelope, for the CRS)
- [ ] 🟠 **`ExternalReference` and `externalObject`** — all — Rodeo: — — located only: an object's links to a thing in another system; not read
- [ ] 🟠 **`address`** — all — Rodeo: — — a postal address on a building, with its own parts; not read
- [ ] 🟠 **Generic attributes (`gen:` namespace)** — all — Rodeo: — — `stringAttribute`, `intAttribute`, `doubleAttribute`, `dateAttribute`, `uriAttribute` and the 2.0 `genericAttributeSet`; not read
- [ ] 🟡 **Application domain extensions (ADE)** — 2.0 on — Rodeo: reads — an ADE class's geometry is read as its object's (`OtherConstruction`, `MovingConstruction`, `IndustrialBuilding` in the samples); its own attributes and properties are not
- [ ] 🟡 **LOD0 to LOD4 geometry slots** — all — Rodeo: reads — every `lodN` solid, multi-surface, footprint and curve under an object is read by its geometry, whatever the level; the level itself is not kept (a footprint at LOD0 is classed by its normal)

### Building

Code: `web/src/import/citygml.ts` (`processObject`, `polygonsUnder`, `leftoverUnder`, `emitPolygon`, `classByNormal`)

- [ ] 🟡 **`Building` and `BuildingPart`** — all — Rodeo: reads — a building's parts are read as objects in its group (a nested `BuildingPart` is in the building's group, its parts tagged by surface kind); 2.0 and 3.0 samples checked: 100 houses in `c4j-lod2-v3.gml`
- [ ] 🟡 **Boundary surfaces: `WallSurface`, `RoofSurface`, `GroundSurface`, `ClosureSurface`, `OuterCeilingSurface`, `OuterFloorSurface`, `InteriorWallSurface`, `FloorSurface`, `CeilingSurface`** — all — Rodeo: reads — one part per object per kind, tagged with the kind; the polygons of a surface, whether inline or by xlink:href, resolved by gml:id; the default colours by kind (roof red-brown, wall light grey, ground dark grey). A polygon in a solid with no surface kind is classed by its normal (up a roof, down a ground, else a wall). Checked in code on a 10 by 8 by 6 house: 80 m2 ground and roof, 164 m2 of walls
- [ ] 🟡 **`Window`, `Door` and openings** — all — Rodeo: reads — each window or door as its own part (tagged `Window` or `Door`); the wall polygon is not cut for the opening (a wall with an opening keeps its own outline, and the opening is drawn over it)
- [ ] 🟡 **`Room` and interior: `IntBuildingInstallation`, `BuildingFurniture`** — all — Rodeo: reads — a room and its furniture as objects of their own in the building's group (`c4j-lod4-v2.gml`: a room, a furniture); their surfaces tagged by kind
- [ ] 🟡 **`BuildingInstallation` (balconies, chimneys, roof features)** — all — Rodeo: reads — as an object in its building's group (`c4j-lod3-v2.gml`)
- [ ] ⬜ **`Building` `class`, `function`, `usage`, `yearOfConstruction`, `measuredHeight`** — all — Rodeo: — — the attributes the schema defines on the building; typed values; not read

### Terrain and relief

Code: `web/src/import/citygml.ts` (the relief is read as a city object, its polygons tagged `ReliefFeature`)

- [ ] 🟡 **`ReliefFeature` with `TINRelief`** — all — Rodeo: reads — the triangles of the `TriangulatedSurface` (`trianglePatches`, `Triangle`) as one part tagged `ReliefFeature`; checked in code on two non-flat triangles (50.25 m2 and 51.23 m2); `breakLines` and `stopLines` are not read
- [ ] ⬜ **`ReliefFeature` with `MassPointRelief`** — all — Rodeo: — — a terrain from scattered points; not read
- [ ] ⬜ **`ReliefFeature` with `RasterRelief`** — all — Rodeo: — — a terrain as an elevation image, referenced by a file; not read
- [ ] ⬜ **`BreaklineRelief`** — all — Rodeo: — — the lines a terrain's triangles follow; not read

### Transportation, vegetation, water, land use

Code: `web/src/import/citygml.ts` (read by class: each object's polygons tagged with its class)

- [ ] 🟡 **Transportation: `TransportationComplex`, `Road`, `Railway`, `Track`, `Square`, `TrafficArea`, `AuxiliaryTrafficArea`** — all — Rodeo: reads — each object's polygons tagged with its class (`Road` in `gdal-citygml.gml`, a 1.0 road); the lanes and traffic areas nest as objects of their own
- [ ] 🟡 **Vegetation: `SolitaryVegetationObject`, `PlantCover`, `VegetationObject`** — all — Rodeo: reads — tagged with the class, coloured green by default; a tree's solid and a plant cover's multi-surface are both read as polygons
- [ ] 🟡 **`WaterBody` with its surfaces and `WaterBoundarySurface`** — all — Rodeo: reads — `WaterSurface` and the other water kinds tagged by kind, coloured blue by default; `WaterBoundarySurface` (the 2.0 name) is not in the kind list, so it is read as a class-tagged part
- [ ] 🟡 **`LandUse`** — all — Rodeo: reads — tagged `LandUse` (its multi-surface geometry); no public file with land use checked yet
- [ ] 🟡 **`CityFurniture`** — all — Rodeo: reads — a point (a tree point tagged `CityFurniture`), a line (a tree line), a solid or a multi-surface (polygons); checked in code
- [ ] 🟠 **`CityObjectGroup`** — all — Rodeo: — — a named group of city objects with its member references; skipped on purpose (the members are read as their own objects)

### Bridges and tunnels

Code: `web/src/import/citygml.ts` (`CITY_CLASSES`)

- [ ] 🟡 **`Bridge`, `BridgePart`, `BridgeInstallation`, `BridgeConstructionElement`, `BridgeRoom`** — 1.0 and 2.0 — Rodeo: reads — as city objects, their surfaces tagged by kind; no public bridge file checked yet
- [ ] 🟡 **`Tunnel`, `TunnelPart`, `TunnelInstallation`, `HollowSpace`** — 1.0 and 2.0 — Rodeo: reads — as city objects, their surfaces tagged by kind; no public tunnel file checked yet

### Geometry (GML)

Code: `web/src/import/citygml.ts` (`ringOf`, `positionsOf`, `polygonsUnder`, `triangulate`)

- [x] ✅ **`gml:Polygon` with `exterior` and `interior` rings** — all — Rodeo: reads — a planar face: its exterior ring, every interior ring as a hole, cut by earcut in the polygon's own plane and wound as its normal says; both `gml:LinearRing` (GML 3.1) and the 3.2 `gml:Ring` with `curveMember`, `segments` and `LineStringSegment` (the 3.0 files). Positions as `posList` or `pos`, with `srsDimension` 2 or 3. The repeated closing point is dropped; a polygon with fewer than three points is counted (`degenerate polygon`)
- [ ] 🟡 **`gml:Solid` with `exterior` `Shell`** — all — Rodeo: reads — every polygon under the solid's exterior and interior (a cavity's shell too) is read as a surface; the shell is not named, and a solid's interior shell is drawn as surfaces
- [ ] 🟡 **`gml:MultiSurface`, `gml:CompositeSurface`, `gml:Shell`, `gml:OrientableSurface`** — all — Rodeo: reads — surfaces under any of them; `OrientableSurface` with `orientation="-"` flips the faces (checked in code)
- [ ] 🟡 **`gml:MultiCurve`, `gml:Point`, `gml:LineString`** — all — Rodeo: reads — a point as a tree point and a line string as a tree line, tagged with the object's class; a curve other than a line string (an arc, a spline) is not read
- [ ] 🟡 **Implicit geometry (`ImplicitGeometry`)** — 2.0 on — Rodeo: reads — an inline template (`relativeGMLGeometry`) placed by `transformationMatrix` (row-major 4x4) at `referencePoint`, its polygons flattened into parts (not instances); a library object (`libraryObject`, not inline) is counted (`implicit geometry from a library object`); in degrees it is counted. Checked in code: a unit square at x 100 to 101
- [ ] 🟡 **`srsName` and `srsDimension`** — all — Rodeo: reads — the first CRS name in the file goes in the warnings; an EPSG code in the range 4000 to 4999 (and 6697, 4979) is geographic, its positions read as latitude then longitude and converted to metres about the first position (an equirectangular approximation, warned); a CRS whose name says `ft` or feet is kept in feet (frame 304.8 mm); other CRSs are read as easting then northing in metres. A 2D envelope is warned

### Related: CityJSON

Code: `web/src/import/citygml.ts` (refused at the top of `parseCityGml`)

- [ ] ⬜ **CityJSON 1.0 and 1.1 (`"version": "1.0"` or `"1.1"` at the top)** — 2019–2021 — Rodeo: refused with a message — the JSON encoding of the 2.0 model, with `CityObjects`, `vertices` and a transform; the survey's cjio upgrades 1.x files to 2.0
- [ ] ⬜ **CityJSON 2.0 (`"version": "2.0"`)** — 2023 on — Rodeo: refused with a message — the later JSON encoding; cjio reads it, and the cityjson/specs repository (CC0) holds the schemas
- [ ] ⬜ **CityJSON extensions and appearance** — 2.0 on — Rodeo: — — the extensions and appearance parts of the specs; not read

### Appearance

Code: `web/src/import/citygml.ts` (`colourOf`, the `surfaceDataMember` loop)

- [ ] 🟡 **`Appearance` with `theme` and `surfaceDataMember`** — 2.0 on — Rodeo: reads — every surface data member's X3DMaterial colours its targets (a polygon's or a surface's id), the first colour found for a target wins; the appearance themes are not chosen between (a file with two themes gets the first)
- [ ] 🟡 **`X3DMaterial` (diffuse, emissive, specular, transparency)** — all — Rodeo: reads — `diffuseColor` only (as the part's colour); the other fields and the transparency are not read
- [ ] 🟠 **`ParameterizedTexture` with `ImageTexture` and `TexCoordList`** — all — Rodeo: counted (`texture`) — an image and the (u, v) coordinates that place it on each ring; the image is not read, so the surface takes its diffuse colour
- [ ] 🟠 **`GeoreferencedTexture`** — 2.0 on — Rodeo: counted (`texture`) — an image placed by a world file's coordinates, not by ring coordinates; not read

## Open questions

- The element names, module lists and GML versions above are from the standards and the samples. The OGC schemas were not re-read for this page.
- CRS handling: the reader reads projected coordinates as easting then northing, the order the samples use and the one most CityGML producers write. An EPSG code the reader does not know as geographic is read as projected, which would be wrong for a CRS the reader has not listed; geographic codes are 4000 to 4999, 6697 and 4979.
- The equirectangular conversion of a geographic file is an approximation about the first position, good to a few kilometres; a user who needs the true projection should convert the file to a projected system first.
- The `Solid` interior shells (cavities) are drawn as surfaces; no sample shows whether that is wanted.
- Openings do not cut their wall: a window sits over the wall polygon, not in a hole in it. The wall's hole is the file's own interior ring only.
- A 3.0 file's `boundary` property (for the thematic surfaces) is read by the same walk as `boundedBy`, so the 3.0 samples come through; the 3.0 construction module's elements are read only where they are geometry.

## Next

1. Cut each opening out of its wall polygon (a hole in the wall) so a window and its wall share no area (lines `Window, Door and openings`, `Boundary surfaces`), with the file `c4j-lod3-v2.gml`.
2. Read `TINRelief`'s `breakLines` and `stopLines` as lines (line `ReliefFeature with TINRelief`), and `MassPointRelief` and `RasterRelief` (the two relief lines), with a file each.
3. Read the building's attributes (`class`, `function`, `usage`, `measuredHeight`) and the generic attributes (lines `Building class`, `Generic attributes`) as records, as the IFC import does.
4. Read `ParameterizedTexture`'s image and its (u, v) coordinates into the part's texture (line `ParameterizedTexture`), with `c4j-lod3-v2.gml` (35 textures).
5. Read `GeoreferencedTexture` (line `GeoreferencedTexture`), and the CityJSON 2.0 encoding (lines `CityJSON`), the nice-to-have the survey names.
6. Check a 1.0 file with a `BridgePart` and a 2.0 file with a `Tunnel` (lines `Bridge`, `Tunnel`), which no public file here has.
