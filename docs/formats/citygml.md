# CityGML (.gml)

CityGML is the OGC standard for 3D city models: buildings, terrain, roads, vegetation, water and bridges, each as a city object with its geometry at several levels of detail, its appearance and its own attributes. It is an application schema of GML (the OGC's XML geometry language), so a file is XML, usually one `CityModel` per file. Versions 1.0 (2008), 2.0 (2012) and 3.0 (2021) are published by the OGC, free to read. CityJSON is a JSON encoding of the same model and is listed here as a related line.

| | |
|---|---|
| Kind | geo |
| Extensions | `.gml` (also `.xml`, `.citygml`). Sniff `.xml` by the root element `CityModel` (possibly with a prefix, as `core:CityModel`): an `.xml` file of another root is another format |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#citygml-gml) has the rows for 1.0, 2.0 and 3.0, and [CityJSON's](../VERSIONS.md#cityjson-json-cityjson-cityjsonl) for 1.0, 1.1 and 2.0 |
| Byte notes | none: the text is read as XML. The schemas and the OGC standard documents are the byte source |
| Rodeo code | `web/packages/citygml/src/read.ts` (`parseCityGml`), on the generic XML reader `web/packages/codecs/src/xml.ts`. Triangulation by `earcut`, the planar polygon cutter already in the project. Imported by File › Import › Import CityGML…, a `.gml` and a dropped or opened `.xml` whose root is `CityModel` (`xmlModelFormat` and `nearOrigin` in `web/src/import/mesh.ts`: a model past 10 km is moved to lie about the origin, the toast saying from where), and converted (`web/src/convert/read.ts`). CityJSON, the JSON encoding of the same model, is read by `web/packages/cityjson/src/read.ts` (`readCityJson`, `parseCityJson`, `isCityJson`), which shares the triangulation and colour helpers with `citygml.ts`; not yet wired into the app (see Next); the packages `@rodeo.build/citygml` ([web/packages/citygml](../../web/packages/citygml)) and `@rodeo.build/cityjson` ([web/packages/cityjson](../../web/packages/cityjson)), each with a `src/info.ts` that holds its version rows and how its files are told apart (`detect`); moving a far model near the origin is the editor's (`nearOrigin`, checked in `web/src/import/nearOrigin.check.ts`); the reader is also in Rust (`web/packages/citygml/rust`, step for step on codecs' XML reader in Rust, built to `citygml.wasm`, 2026-12-09; its helpers are public for the CityJSON reader), which the editor's import and the converter fetch the first time a CityGML file is read |
| Checks | `web/packages/citygml/src/citygml.check.ts`: 59 checks (the two on moving a far model to the origin are in `web/src/import/nearOrigin.check.ts`). A building of ground, roof, a wall with a hole, an xlink'd east wall and an unclassed north wall, in CityGML 1.0, 2.0 and 3.0 (3.0 with GML 3.2 rings) with the same areas and an appearance colour; an OrientableSurface flipped; a TIN relief; an implicit geometry at its reference point; a point and a line; a geographic CRS converted; feet; large coordinates; openings cut out of their walls (a 10 by 3 m wall with a 2 by 1 m window: 28 m2 of wall, 2 m2 of window; a window set 0.1 m in is cut, one out of the plane or sticking out is not); attributes in 2.0 and 3.0 (plain values, generic attributes by name attribute, name child and set, an address); CityJSON and a non-CityModel root refused. With `CITYGML_SAMPLES` it walks every file in a folder and prints one row each. `web/packages/cityjson/src/cityjson.check.ts`: 34 checks on CityJSON documents written in code (1.0, 1.1, 2.0): a cube with a transform and semantic surfaces, attributes in Object Info; the highest LoD only; a hole; an extension object; a geometry instance placed by its matrix and reference point; points and lines; a material colour; degenerate rings; a geographic CRS; a CityJSONSeq; refusals. With `CITYJSON_SAMPLES` it walks every file and prints one row each. The public files were compared with cjio by a script kept outside the repo (see the CityJSON lines); `web/packages/citygml/src/citygmlWasm.check.ts` (2026-12-09): `citygml.wasm` against read.ts, the same model or error to the bit, on the check's 22 buildings, 1,500 made-up files whole, cut and scrambled (4,522 reads), the 15 public samples, and a 109 MB file of 40,000 buildings (read.ts 4.8 s, citygml.wasm 3.4 s) |
| References | OGC CityGML 1.0, 2.0 and 3.0 standards (free). Open source from the survey: citygml4j/citygml4j (Apache-2.0, Java; the only open reader found that covers 3.0 in code), 3dcitydb/importer-exporter (Apache-2.0 from 3.3.0, LGPL-3.0 before; Java; 1.0 and 2.0 into a database), OpenAEC-Foundation/open-bim-suite (LGPL-3.0, Rust; a CityGML 2.0 reader) |
| Test files | Public CityGML samples in the scratch folder `version-samples/citygml` (outside the repo, never committed): 4 of 1.0 (GDAL autotest, the Potsdam LoD1 model), 6 of 2.0 (GDAL, citygml4j LoD2 to LoD4, the OGC urban planning ADE), 5 of 3.0 (citygml4j LoD2 buildings of 100 houses, an invalid building, an ADE set, the OGC urban planning ADE). Public CityJSON files in `version-samples/citygml/cityjson-1.0` (13 files: the specs repo's examples at tag 1.0.3), `cityjson-1.1` (14: cjio's test data), `cityjson-2.0` (4: cjio's test data, the 2.0 simplegeom examples at cityjson.org were unreachable), with one derived CityJSONSeq in `cityjson-2.0/seq` (made by splitting `rotterdam_subset.json`, not a public file). Each row in `SOURCES.tsv` names its URL, licence and note |
| Last swept | 2026-12-07 against `74ead026` |

## Versions

A CityGML file names its version in the namespace of its root: `http://www.opengis.net/citygml/1.0`, `.../2.0` or `.../3.0`. The reader reads that namespace from any `xmlns` attribute of the root; a file with none is read and named `unknown`. Each version uses a different GML version under it (1.0 and 2.0 use GML 3.1.1, 3.0 uses GML 3.2.1; the 3.0 samples use `gml:Ring` with `curveMember`, which the reader reads).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| CityGML 1.0 (OGC, 2008) | `xmlns:core="http://www.opengis.net/citygml/1.0"` | the first standard: Core, Building, Transportation, Vegetation, WaterBody, Relief, CityObjectGroup, LandUse, CityFurniture, Generics, Appearance | 🟡 four files read: 1.0 LoD1 and LoD2 buildings, a road, the Potsdam model of 97 buildings; the surfaces, the relief, the appearance colour; textures not read |
| CityGML 2.0 (OGC, 2012) | `.../citygml/2.0` | adds implicit geometry (prototype and transformation), the georeferenced texture, the generic attribute sets and the ADE (application domain extension) mechanism; the module list is the same | 🟡 six files read: LoD2 with an ADE (an `OtherConstruction` read by its geometry), LoD3 with a `BuildingInstallation` and 35 textures not read, LoD4 with a room and furniture, a compound CRS, a 6697 geographic model converted to metres |
| CityGML 3.0 (OGC, 2021) | `.../citygml/3.0` | a new conceptual model: Bridge and Tunnel merged into a construction model, Dynamizers, Versioning, and the GML 3.2 geometry; the `boundary` property replaces `boundedBy` for the thematic surfaces | 🟡 five files read: 100 LoD2 houses (300 parts), a `MovingConstruction` and an `IndustrialBuilding` ADE object read by its geometry, a 6697 model. The 3.0 conversion rules are not checked here |

CityJSON names its version in the header's `"version"` member (`1.0`, `1.1`, `2.0`). A CityJSONSeq (`.city.jsonl`) is a header line and then one feature a line. The public files show these differences: 1.0 `example.json` has no `transform`, 1.1 and 2.0 files do; 2.0 `appearance` names `default-theme-material`; the metadata CRS is a URL (`https://www.opengis.net/def/crs/EPSG/0/7415`) in 2.0 and a URN (`urn:ogc:def:crs:EPSG::7415`) in 1.0 and 1.1.

| Version | Marker in the file | What the public files show | Ledger |
|---|---|---|---|
| CityJSON 1.0 | `"version": "1.0"` | 13 files from the specs repo's 1.0.3 examples: simple solids, a dummy-values file with a `GeometryInstance`, noise extensions (`+Noise`); some have no transform | 🟡 13 read, counts equal cjio's on all 13 |
| CityJSON 1.1 | `"version": "1.1"` | 14 files from cjio's test data: Den Haag, Delft, Rotterdam, Zurich (210 buildings), materials, a composite solid | 🟡 14 read, counts equal cjio's on all 14 |
| CityJSON 2.0 | `"version": "2.0"` | 4 files from cjio's test data: Delft (570 buildings), Rotterdam, a multi-LoD file, a dummy with a `GeometryInstance` and themes; plus one derived CityJSONSeq | 🟡 4 read, counts equal cjio's on all 4; the seq is derived, not public |

## Ledger

The parts follow the CityGML standard's modules, the GML geometry and the attributes. Element names are from the standards and were checked against the public files named above; where a line says it is from the standard as recalled, no file exercises that part yet.

### Core and city objects

Code: `web/packages/citygml/src/read.ts` (`parseCityGml`, `processObject`, `nameOf`, the top-level loop over `cityObjectMember`)

- [ ] 🟡 **`CityModel` root with `cityObjectMember`** — all — Rodeo: reads — each member of a `cityObjectMember` is an object, whatever its class (an ADE's class is read by its geometry); a `CityObjectGroup` holds no geometry and is not read. The root's version and CRS are read
- [ ] 🟡 **`CityObject` with `boundedBy` envelope** — all — Rodeo: reads — the object's name (`gml:name`, else its id) groups its parts; the envelope of the object is not read (only the file's envelope, for the CRS)
- [ ] 🟠 **`ExternalReference` and `externalObject`** — all — Rodeo: — — located only: an object's links to a thing in another system; not read
- [ ] 🟠 **`address`** — all — Rodeo: — — a postal address on a building, with its own parts; not read
- [x] ✅ **Generic attributes (`gen:` namespace)** — all — Rodeo: reads — into each part's Object Info set `CityGML attributes`: 1.0 and 2.0 `stringAttribute`, `intAttribute`, `doubleAttribute`, `dateAttribute`, `uriAttribute`, `measureAttribute` by their `name` attribute and `gen:value` (int, double and measure as numbers, a measure's `uom` in the name), a 2.0 `genericAttributeSet` as `set.name`; 3.0 `core:genericAttribute` around a `gen:StringAttribute` (or Int, Double, Date, Uri, Measure, Code) with `gen:name` and `gen:value`, and a 3.0 `GenericAttributeSet`. A string attribute stays text even when it looks like a number (`"0042"`). Public: `ogc-upl-v2.gml` and `-v3.gml` (Japanese names), `potsdam-lod1.gml`, `gdal-citygml.gml`, all seen in the app as records
- [ ] 🟡 **Application domain extensions (ADE)** — 2.0 on — Rodeo: reads — an ADE class's geometry is read as its object's (`OtherConstruction`, `MovingConstruction`, `IndustrialBuilding` in the samples); an ADE property on the object (`uro:buildingDetails`, `uro:extendedAttribute`, a 3.0 `adeOfAbstractBuilding`) comes into Object Info by its leaves (`buildingDetails.prefecture`), a leaf with a `uom` as a number, a name met twice with both values joined by `; `. Its code lists are not looked up
- [ ] 🟡 **LOD0 to LOD4 geometry slots** — all — Rodeo: reads — every `lodN` solid, multi-surface, footprint and curve under an object is read by its geometry, whatever the level; the level itself is not kept (a footprint at LOD0 is classed by its normal)

### Building

Code: `web/packages/citygml/src/read.ts` (`processObject`, `polygonsUnder`, `leftoverUnder`, `emitPolygon`, `classByNormal`)

- [ ] 🟡 **`Building` and `BuildingPart`** — all — Rodeo: reads — a building's parts are read as objects in its group (a nested `BuildingPart` is in the building's group, its parts tagged by surface kind); 2.0 and 3.0 samples checked: 100 houses in `c4j-lod2-v3.gml`
- [ ] 🟡 **Boundary surfaces: `WallSurface`, `RoofSurface`, `GroundSurface`, `ClosureSurface`, `OuterCeilingSurface`, `OuterFloorSurface`, `InteriorWallSurface`, `FloorSurface`, `CeilingSurface`** — all — Rodeo: reads — one part per object per kind, tagged with the kind; the polygons of a surface, whether inline or by xlink:href, resolved by gml:id; the default colours by kind (roof red-brown, wall light grey, ground dark grey). A polygon in a solid with no surface kind is classed by its normal (up a roof, down a ground, else a wall). Checked in code on a 10 by 8 by 6 house: 80 m2 ground and roof, 164 m2 of walls
- [ ] 🟡 **`Window`, `Door` and openings** — all — Rodeo: reads — each window or door as its own part (tagged `Window` or `Door`). An opening that lies in a wall polygon (its points within a quarter of the face's shorter side off the plane, so a window set into the wall counts; inside its outer ring) is cut out of that polygon as a hole, projected onto the wall, so the wall and the window share no area. Checked: a 10 by 3 m wall with a 2 by 1 m window (wall 28 m2, window 2 m2), a window 0.1 m in (cut), one out of the plane or sticking out (not cut). Public: `c4j-lod4-v2.gml`, 6 of 6 windows and doors cut once each (opened in the app and drawn in 3D); `c4j-lod3-v2.gml`, 14 of 23 cut: its walls are triangles, so a window that spans two triangles is not cut yet (Next)
- [ ] 🟡 **`Room` and interior: `IntBuildingInstallation`, `BuildingFurniture`** — all — Rodeo: reads — a room and its furniture as objects of their own in the building's group (`c4j-lod4-v2.gml`: a room, a furniture); their surfaces tagged by kind
- [ ] 🟡 **`BuildingInstallation` (balconies, chimneys, roof features)** — all — Rodeo: reads — as an object in its building's group (`c4j-lod3-v2.gml`)
- [x] ✅ **`Building` `class`, `function`, `usage`, `yearOfConstruction`, `measuredHeight`** — all — Rodeo: reads — every plain value on a city object (also `roofType`, `storeysAboveGround`, `storeyHeightsAboveGround`, `description`, `creationDate`, `relativeToTerrain`, a 3.0 `con:height` by its leaves) into Object Info, numbers as numbers with the `uom` shortened to its last part (`urn:adv:uom:m` → `m`), and `class`, `function`, `usage`, `roofType` and any value with a `codeSpace` as text (they are codes, not looked up). The xAL `address` and `externalReference` come in by their leaves (`address.PostalCodeNumber`, kept as text). The name, geometry (any `lod…` property or a child holding GML geometry), appearance and nested objects are not attributes; a nested `BuildingPart` or installation has its own set. Checked in code (2.0 and 3.0) and in the app: `c4j-lod3-v2.gml` 7 of 7 meshes with records, `ogc-upl-v3.gml` 3 of 3

### Terrain and relief

Code: `web/packages/citygml/src/read.ts` (the relief is read as a city object, its polygons tagged `ReliefFeature`)

- [ ] 🟡 **`ReliefFeature` with `TINRelief`** — all — Rodeo: reads — the triangles of the `TriangulatedSurface` (`trianglePatches`, `Triangle`) as one part tagged `ReliefFeature`; checked in code on two non-flat triangles (50.25 m2 and 51.23 m2); `breakLines` and `stopLines` are not read
- [ ] ⬜ **`ReliefFeature` with `MassPointRelief`** — all — Rodeo: — — a terrain from scattered points; not read
- [ ] ⬜ **`ReliefFeature` with `RasterRelief`** — all — Rodeo: — — a terrain as an elevation image, referenced by a file; not read
- [ ] ⬜ **`BreaklineRelief`** — all — Rodeo: — — the lines a terrain's triangles follow; not read

### Transportation, vegetation, water, land use

Code: `web/packages/citygml/src/read.ts` (read by class: each object's polygons tagged with its class)

- [ ] 🟡 **Transportation: `TransportationComplex`, `Road`, `Railway`, `Track`, `Square`, `TrafficArea`, `AuxiliaryTrafficArea`** — all — Rodeo: reads — each object's polygons tagged with its class (`Road` in `gdal-citygml.gml`, a 1.0 road); the lanes and traffic areas nest as objects of their own
- [ ] 🟡 **Vegetation: `SolitaryVegetationObject`, `PlantCover`, `VegetationObject`** — all — Rodeo: reads — tagged with the class, coloured green by default; a tree's solid and a plant cover's multi-surface are both read as polygons
- [ ] 🟡 **`WaterBody` with its surfaces and `WaterBoundarySurface`** — all — Rodeo: reads — `WaterSurface` and the other water kinds tagged by kind, coloured blue by default; `WaterBoundarySurface` (the 2.0 name) is not in the kind list, so it is read as a class-tagged part
- [ ] 🟡 **`LandUse`** — all — Rodeo: reads — tagged `LandUse` (its multi-surface geometry); no public file with land use checked yet
- [ ] 🟡 **`CityFurniture`** — all — Rodeo: reads — a point (a tree point tagged `CityFurniture`), a line (a tree line), a solid or a multi-surface (polygons); checked in code
- [ ] 🟠 **`CityObjectGroup`** — all — Rodeo: — — a named group of city objects with its member references; skipped on purpose (the members are read as their own objects)

### Bridges and tunnels

Code: `web/packages/citygml/src/read.ts` (`CITY_CLASSES`)

- [ ] 🟡 **`Bridge`, `BridgePart`, `BridgeInstallation`, `BridgeConstructionElement`, `BridgeRoom`** — 1.0 and 2.0 — Rodeo: reads — as city objects, their surfaces tagged by kind; no public bridge file checked yet
- [ ] 🟡 **`Tunnel`, `TunnelPart`, `TunnelInstallation`, `HollowSpace`** — 1.0 and 2.0 — Rodeo: reads — as city objects, their surfaces tagged by kind; no public tunnel file checked yet

### Geometry (GML)

Code: `web/packages/citygml/src/read.ts` (`ringOf`, `positionsOf`, `polygonsUnder`, `triangulate`)

- [x] ✅ **`gml:Polygon` with `exterior` and `interior` rings** — all — Rodeo: reads — a planar face: its exterior ring, every interior ring as a hole, cut by earcut in the polygon's own plane and wound as its normal says; both `gml:LinearRing` (GML 3.1) and the 3.2 `gml:Ring` with `curveMember`, `segments` and `LineStringSegment` (the 3.0 files). Positions as `posList` or `pos`, with `srsDimension` 2 or 3. The repeated closing point is dropped; a polygon with fewer than three points is counted (`degenerate polygon`)
- [ ] 🟡 **`gml:Solid` with `exterior` `Shell`** — all — Rodeo: reads — every polygon under the solid's exterior and interior (a cavity's shell too) is read as a surface; the shell is not named, and a solid's interior shell is drawn as surfaces
- [ ] 🟡 **`gml:MultiSurface`, `gml:CompositeSurface`, `gml:Shell`, `gml:OrientableSurface`** — all — Rodeo: reads — surfaces under any of them; `OrientableSurface` with `orientation="-"` flips the faces (checked in code)
- [ ] 🟡 **`gml:MultiCurve`, `gml:Point`, `gml:LineString`** — all — Rodeo: reads — a point as a tree point and a line string as a tree line, tagged with the object's class; a curve other than a line string (an arc, a spline) is not read
- [ ] 🟡 **Implicit geometry (`ImplicitGeometry`)** — 2.0 on — Rodeo: reads — an inline template (`relativeGMLGeometry`) placed by `transformationMatrix` (row-major 4x4) at `referencePoint`, its polygons flattened into parts (not instances); a library object (`libraryObject`, not inline) is counted (`implicit geometry from a library object`); in degrees it is counted. Checked in code: a unit square at x 100 to 101
- [ ] 🟡 **`srsName` and `srsDimension`** — all — Rodeo: reads — the first CRS name in the file goes in the warnings; an EPSG code in the range 4000 to 4999 (and 6697, 4979) is geographic, its positions read as latitude then longitude and converted to metres about the first position (an equirectangular approximation, warned); a CRS whose name says `ft` or feet is kept in feet (frame 304.8 mm); other CRSs are read as easting then northing in metres. A 2D envelope is warned

### Related: CityJSON

Code: `web/packages/cityjson/src/read.ts` (`readCityJson`, which returns the `MeshFile` and the counts a check proves; `parseCityJson`; `isCityJson`). The triangulation, colours and building-class helpers are the ones `citygml.ts` exports. Counts were proved against cjio 2.x (its loader and its bounding box) on all 31 public files, by a comparison script kept outside the repo: object types, vertices, bounding box, semantic kinds and polygon counts agree on every file. Where a file has a ring that is degenerate (two distinct corners, or zero area), both sides leave it out.

In the app: File › Import › Import CityJSON…, File › Open and a drop take a `.city.json`, `.cityjson` or `.city.jsonl` by name, and a plain `.json` or `.jsonl` by its head (`jsonModelFormat` in `mesh.ts`: `"type": "CityJSON"` in the first 4 KB, or an opening `"CityObjects"` key, as a file written with sorted keys has: cjio's `delft.json` has its `"type"` 1.1 MB in); the converter's `sniff` takes the same test. Opened in the app (2026-12-07): `torus.json` and `montreal_noise.json` (1.0), `delft_1b.json` and `DH_01_subs.city.json` (1.1), `delft.json` (733 meshes, 36,267 faces), `rotterdam_subset.json` and its CityJSONSeq (2.0), each moved to the origin from its map position; one of Rotterdam's 16 buildings stands 650 m from the rest, as it does in the file.

- [x] ✅ **`transform` (scale and translate of the integer vertices)** — 1.0 (absent in `example.json`), 1.1, 2.0 — Rodeo: reads — each vertex is `v * scale + translate`; the bounding box after it equals cjio's on every file; a file with no transform reads its vertices as they are
- [x] ✅ **`vertices`** — all — Rodeo: reads — the count equals cjio's on every file (in a CityJSONSeq, each feature's own list counts)
- [x] ✅ **Geometry `MultiSurface`, `CompositeSurface`, `Solid`, `CompositeSolid`** — all — Rodeo: reads — surfaces at the depth their nesting gives (1, 2 or 3 levels), each ring with its holes triangulated; polygon counts equal cjio's on every file that holds them (`composite_solid_with_material.json` for the composite solid); the triangles are not compared with an oracle
- [ ] 🟡 **`MultiSolid`** — 1.1 and 2.0 — Rodeo: reads (the same walk as `CompositeSolid`) — no public file with one was found and no check names it
- [ ] 🟡 **`MultiPoint` and `MultiLineString`** — all — Rodeo: reads — a point and a line in the tree, tagged with the object's type — checked in code only (no public file holds either)
- [ ] 🟡 **`GeometryInstance` with `geometry-templates`** — 1.0 (`example.json`), 2.0 (`dummy.json`) — Rodeo: reads — the template's polygons placed by `transformationMatrix` (row-major 4x4) on each template vertex, plus the reference point `vertices[boundaries[0]]`; the polygon counts equal cjio's, but cjio does not place instances, so the placement is the specification's reading, checked in code (a 2 m square from a 1 m template)
- [x] ✅ **Highest LoD of each object** — all — Rodeo: reads — only the object's highest `lod` is read; the lower ones are counted (`lowerLod`); the counts equal cjio's highest-LoD counts on every file
- [x] ✅ **`semantics` (`surfaces` and `values`)** — 1.0, 1.1, 2.0 — Rodeo: reads — each polygon's kind is its semantic surface's `type` (RoofSurface, WallSurface, GroundSurface, WaterSurface, a TIN relief's, an extension's); the semantic counts equal cjio's on every file. A polygon with no semantic is classed by its normal for a building and by its object's type otherwise
- [ ] 🟡 **`CityObjects`, `type`, `parents`** — all — Rodeo: reads — every object is read, a `CityObjectGroup` included; a part's group is its root's name (`parents` followed up); `children` are not used. Object counts by type equal cjio's on every file
- [ ] 🟡 **`attributes`** — all — Rodeo: reads — into each part's Object Info set `CityJSON attributes` (numbers, booleans and text; nested keys dotted), through `extras.ifc.psets` as the glTF reader does. Checked in code; not yet seen in the app
- [ ] 🟡 **`metadata.referenceSystem`** — all — Rodeo: reads — the CRS named in the warnings; a geographic EPSG code (4000 to 4999, 6697, 4979) is converted to metres about the first vertex (checked in code: 0.001 degree of latitude is 111.3 m). Every public file is projected or unnamed, so the geographic path has no public file
- [ ] 🟡 **`appearance` `materials` (`diffuseColor`) by theme** — 1.0, 1.1, 2.0 — Rodeo: reads — a polygon takes its material's diffuse colour through the default theme (`default-theme-material`), else the first theme; checked in code. The public `mt-1.json`, `mt-2.json` and `multisurface_with_material.json` are read, their colours not compared
- [ ] ⬜ **`appearance` `textures` and a geometry's `texture`** — 1.0 on — Rodeo: counted (`textures`), not read — `rotterdam_subset.json` (2.0) has 16 textured geometries with images in cjio's `rotterdam/appearances` folder; the surfaces take their material colour
- [ ] 🟡 **`+` extensions** — 1.0 on — Rodeo: reads — an extension object (`+Noise`, `+Potato`) read by its geometry like any object, its `+` attributes kept in Object Info; `montreal_noise.json` (690 polygons) and `noise_data.json` read, polygon counts equal cjio's
- [ ] 🟡 **CityJSONSeq (`.city.jsonl`)** — 2.0 — Rodeo: reads — a header line (the transform, metadata, templates), then one CityJSONFeature per line with its own vertices; read as one file. No public CityJSONSeq was found; `cityjson-2.0/seq/rotterdam_subset_seq.city.jsonl` is ours, made by splitting `rotterdam_subset.json` into features, and reads with the same objects, surface kinds and bounding box
- [ ] 🟡 **Degenerate rings** — all — Rodeo: skipped and counted (`polygon with no exterior`, `degenerate polygon`) — `example.json` has 21 rings on two distinct corners, `delft.json` 4 zero-area triangles; cjio agrees once both are left out

### Appearance

Code: `web/packages/citygml/src/read.ts` (`colourOf`, the `surfaceDataMember` loop)

- [ ] 🟡 **`Appearance` with `theme` and `surfaceDataMember`** — 2.0 on — Rodeo: reads — every surface data member's X3DMaterial colours its targets (a polygon's or a surface's id), the first colour found for a target wins; the appearance themes are not chosen between (a file with two themes gets the first)
- [ ] 🟡 **`X3DMaterial` (diffuse, emissive, specular, transparency)** — all — Rodeo: reads — `diffuseColor` only (as the part's colour); the other fields and the transparency are not read
- [ ] 🟠 **`ParameterizedTexture` with `ImageTexture` and `TexCoordList`** — all — Rodeo: counted (`texture`) — an image and the (u, v) coordinates that place it on each ring; the image is not read, so the surface takes its diffuse colour
- [ ] 🟠 **`GeoreferencedTexture`** — 2.0 on — Rodeo: counted (`texture`) — an image placed by a world file's coordinates, not by ring coordinates; not read

## Open questions

- Reader fixes (2026-12-09, with the Rust port; the 15 public samples read the same before and after): the colour and generic-attribute tables and the skipped counts have no prototype, so a name from the file such as `constructor` is not found in them; an `srsDimension` that is not a whole number of at least 1 reads as 3 (a `0` already did); the extents and face lists are gathered by loops rather than spread arguments, which overflowed the stack on a ring or part of a few hundred thousand points.
- The element names, module lists and GML versions above are from the standards and the samples. The OGC schemas were not re-read for this page.
- CRS handling: the reader reads projected coordinates as easting then northing, the order the samples use and the one most CityGML producers write. An EPSG code the reader does not know as geographic is read as projected, which would be wrong for a CRS the reader has not listed; geographic codes are 4000 to 4999, 6697 and 4979.
- The equirectangular conversion of a geographic file is an approximation about the first position, good to a few kilometres; a user who needs the true projection should convert the file to a projected system first.
- The `Solid` interior shells (cavities) are drawn as surfaces; no sample shows whether that is wanted.
- Openings do not cut their wall: a window sits over the wall polygon, not in a hole in it. The wall's hole is the file's own interior ring only.
- A 3.0 file's `boundary` property (for the thematic surfaces) is read by the same walk as `boundedBy`, so the 3.0 samples come through; the 3.0 construction module's elements are read only where they are geometry.

- CityJSON geometry instances: the placement (the matrix on each template vertex, then the reference point added) is the specification's reading. cjio does not place instances, so no oracle checks it; the 1.0 `example.json` and the 2.0 `dummy.json` each hold one.
- CityJSON LoD: only the highest `lod` of each object is read. CityGML's reader reads every LoD slot of an object, so a CityGML and a CityJSON of one city with several LoDs differ in their parts. Which one is wanted is open: the highest LoD (CityJSON) or every LoD slot (CityGML).
- CityJSON appearance themes: the default theme's material is used when the file names one (`default-theme-material`), else the first theme; a file whose themes disagree is read by one of them.
- CityJSON attributes go into each part's Object Info set (`extras.ifc.psets`, the set `CityJSON attributes`), and CityGML's into `CityGML attributes` the same way. Code-list values (`function` 1000, `31001_1000`) are kept as codes; looking them up in the code lists the files name by `codeSpace` is open.
- CityJSON ring orientation is taken as the file gives it: the roof rings of the public files face up, and the reader does not flip them.
- CityJSON geographic files: the reader reads a geographic CRS's positions as latitude then longitude, as the CityGML reader does. CityJSON's own axis order for EPSG:4326 is not checked against a file; no public geographic CityJSON was found.
- Opening cuts: a window or door modelled as a box gives its back face as a second copy of its hole and its sides as holes of no area; each hole is taken once and only with an area (a built check: a 0.1 m box window cuts one 2 m² hole). An opening is cut only from one wall polygon (a hole must lie in one polygon). `c4j-lod3-v2.gml` has triangulated walls, so 9 of its 23 windows and doors are not cut.

## Next

1. Cut openings that span several wall polygons: merge the coplanar polygons of one wall before cutting its holes, so the 9 unmatched windows of `c4j-lod3-v2.gml` are cut (line `Window, Door and openings`).
2. Find a public CityJSON with a `MultiSolid`, a `MultiPoint`, a `MultiLineString`, a geographic CRS, and a CityJSONSeq (lines `MultiSolid`, `MultiPoint and MultiLineString`, `metadata.referenceSystem`, `CityJSONSeq`), and compare each with cjio.
3. Read CityJSON textures (line `appearance textures`) with `rotterdam_subset.json` (16 textured geometries), and CityGML's `ParameterizedTexture` image and (u, v) coordinates (line `ParameterizedTexture`) with `c4j-lod3-v2.gml` (35 textures).
4. Read `TINRelief`'s `breakLines` and `stopLines`, `MassPointRelief` and `RasterRelief` (the `ReliefFeature` lines), with a file each.
5. Check a CityGML file with a `BridgePart` and a 2.0 file with a `Tunnel` (lines `Bridge`, `Tunnel`), which no public file here has.
