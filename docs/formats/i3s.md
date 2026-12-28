# Esri Indexed 3D Scene Layer (.slpk)

I3S (Indexed 3D Scene Layer) is the OGC Community Standard for scene layers: a tree of nodes, each with its bounding box and its geometry, the finest level of detail at the leaves. A Scene Layer Package (`.slpk`) is a zip of the layer: `3dSceneLayer.json`, the node pages or each node's index document, and each node's resources (geometry buffers, attributes, statistics, textures), with most JSON and binary resources gzipped inside it. The standard is published (github.com/Esri/i3s-spec) by Esri and OGC; the point cloud profile (2.0 and 2.1) and the mesh profiles (1.6 to 1.10) are separate documents.

| | |
|---|---|
| Kind | geo |
| Extensions | `.slpk` (a zip). The `.slpk` is read by its `3dSceneLayer.json` (or `3dSceneLayer.json.gz`) |
| Versions | I3S 1.5 to 1.10 (mesh and building layers) and 2.0 to 2.1 (point cloud layers); the Versions table below. [docs/VERSIONS.md](../VERSIONS.md) has the 1.6, 1.7, 1.8, 1.9+ and 2.0 rows |
| Byte notes | none in FORMAT.md. The standard's documents are the byte source: the docs/1.10 and docs/2.0 folders (3DSceneLayer, nodePage, geometryBuffer, geometryDefinition, obb, defaultGeometrySchema, slpk_hashtable) and the format folder's Indexed 3d Scene Layer Format Specification, all in github.com/Esri/i3s-spec |
| Rodeo code | the package `@rodeo.build/i3s` ([web/packages/i3s](../../web/packages/i3s)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); read: `web/packages/i3s/src/read.ts` (`readI3s`), on the zip reader `web/packages/codecs/src/unzip.ts` and the gzip reader `web/packages/codecs/src/gzip.ts`. Shares `ecefOf` and `enuMatrix` with `.build/3dtiles`. Wired as File › Import › Import Scene Layer Package…, File › Open, a drop and the converter (`web/src/app/meshImport.ts`, `web/src/convert/read.ts`), each through `nearOrigin` so a projected layer far from 0 is moved to the origin and the toast says from where; Rust (2026-12-09): `web/packages/i3s/rust` (crate rodeo-i3s) reads the package step for step as read.ts does, built to `i3s.wasm`; `index.ts` routes `readI3s` through it once a program hands it over. The editor does not fetch it: a 200,000-triangle mesh reads in 81 ms against 89, which does not pay for the fetch |
| Checks | `web/packages/i3s/src/i3s.check.ts`: 14 checks on packages built in code (a projected mesh layer in metres, a geographic mesh layer whose offsets are degrees and metres, gzipped resources, an uncompressed point layer, a LEPCC point layer and a compressed mesh that are counted and refused, and two refusals). All 14 pass. With `I3S_SAMPLES` set it reads every `.slpk` there; `web/packages/i3s/src/i3sWasm.check.ts` compares the module with read.ts on the package's own builders, made-up packages (whole, cut short and with bytes changed) and the public samples, to the bit |
| References | the I3S standard (github.com/Esri/i3s-spec, licence CC BY-ND 3.0 for the documents). Open source: PDAL's reader `io/SlpkReader.cpp` and `io/I3SReader.cpp` (BSD, PDAL/PDAL), libslpk (melowntech/libslpk, BSD-2-Clause, reads and writes SLPK), safesoftware/slpkg (BSD-2-Clause, an unpacker), visgl/loaders.gl's tiles-3d I3S writer (licence not checked this session). The LEPCC codec is Esri's own (github.com/Esri/lepcc, Apache-2.0 by its repository; not ported yet) |
| Test files | Four public packages in `version-samples/i3s` (outside the repo, never committed), each with a row in `SOURCES.tsv`: the bridge `arcgis/249a0fdf16a646889bfcaae0dc335cac.dat` (3DObject 1.7, EPSG 3301), the integrated mesh `arcgis/6119a7e359a24aa5abae5b4dea30f102.dat` (IntegratedMesh 1.6, EPSG 4326), the building `arcgis/18c01c6409f5478b9570a55fcd71cfd5.dat` (3DObject 1.8, Web Mercator 3857), and PDAL's `SMALL_AUTZEN_LAS_All.slpk` (a 2.0 point cloud, LEPCC, BSD). The ArcGIS items are public and were checked by item info (owner, access, licenseInfo) |
| Last swept | 2026-12-07 against `7660e14b` |

## Versions

The layer names its profile and version in `3dSceneLayer.json` (`store.profile`, `store.version`) and its kind in `layerType`. The reader reads `layerType`, the spatial reference and vertex CRS, and the store's index and geometry schema, and warns on a layer type other than `PointCloud`, `IntegratedMesh` or `3DObject`. Mesh layers are told apart by their geometry: the `geometryDefinitions` of 1.7 and later, or the layer's `defaultGeometrySchema` where a package has none (the 1.6 integrated mesh).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| I3S 1.5 | `store.version` 1.5, `3DObject` | not checked (no 1.5 file read this session) | ⬜ |
| I3S 1.6 (mesh) | `store.version` 1.6, `IntegratedMesh`, `store.vertexCRS` EPSG 4326; nodes as `nodes/<id>/3dNodeIndexDocument.json.gz` with no node pages; geometry through `geometryData` href and the default schema (no `geometryDefinitions`) | per-node index documents with `mbs` (lon, lat, height, radius) and no `obb`; the geometry header is `vertexCount` and `featureCount` | 🟡 read on the public integrated mesh (64 leaves, triangles, textures not applied) |
| I3S 1.7 (mesh) | `store.version` 1.7, `3DObject`, `store.profile` meshpyramids, `nodes/root/3dNodeIndexDocument.json.gz` beside `nodepages/N.json.gz`; `geometryDefinitions` with buffer 0 uncompressed and buffer 1 Draco | the node pages are kept; the uncompressed buffer 0 carries positions, normals, uv and colour per vertex in a fixed order | 🟡 read on the public bridge (36 leaves in the pages, 115 read, 1,041,800 triangles) |
| I3S 1.8 (mesh) | `store.version` 1.8, `3DObject`, Web Mercator 3857; some definitions hold only a Draco file (its first four bytes are `DRAC`) | a definition can have a Draco file alone; the buffer's own header gives the vertex count when a node has none | 🟡 read on the public building (all 4 leaves) |
| I3S 1.9 and 1.10 (mesh) | `store.version` 1.9 or 1.10 | not checked (no file) | ⬜ |
| I3S 2.0 (point cloud) | `layerType` `PointCloud`; `store.profile` `PointCloud`; `store.version` 2.0; `defaultGeometrySchema.encoding` `lepcc-xyz` | the point cloud scene layer profile: positions only, LEPCC-compressed (`geometries/0.bin.pccxyz`), attributes as separate LEPCC or gzipped buffers | 🟠 the public 2.0 package is read as far as its node pages; its LEPCC geometry is counted and refused (⬜ the codec) |
| I3S 2.1 (point cloud) | `store.version` 2.1 | the same point cloud profile as 2.0, with a later revision of the point cloud profile (docs/2.1 in github.com/Esri/i3s-spec, read only for its file list) | ⬜ not checked: no 2.1 file |

## Ledger

The parts follow the standard's file layout: the zip, the layer document, the node pages or index documents, the geometry buffers and the attribute and statistics resources. Code: `web/packages/i3s/src/read.ts` (`readI3s`).

### Package

- [x] ✅ **The zip container (stored and deflated entries)** — all — Rodeo: reads — `unzip` in `web/packages/codecs/src/unzip.ts`, the same reader the Excel and shapefile importers use; read on all four public packages
- [x] ✅ **Gzipped resources (`.gz`, and a file read by its gzip magic)** — all — Rodeo: reads — `3dSceneLayer.json.gz`, `nodepages/N.json.gz`, the per-node `3dNodeIndexDocument.json.gz` and the geometry buffers are inflated (`resourceOf`); a `.gz` is looked for when the name without it is missing
- [ ] ⬜ **`metadata.json` and `@specialIndexFileHASH128@`** — all — Rodeo: — — not read: the package's node count and its hash index are not needed to walk the tree
- [ ] ⬜ **Texture and material resources (`textures/`, `materials`, `.jpg`, `.png`, `.dds`)** — all — Rodeo: — — not read. The integrated mesh and the bridge reference textures on every leaf; the leaves are read without them (the warning says how many)
- [ ] ⬜ **`statistics/` and `attributes/` resources** — all — Rodeo: — — not read; the bridge carries an attribute resource on each node (`attributes/f_<k>/0.bin.gz`) that is not used

### Layer document

Code: `web/packages/i3s/src/read.ts` (`readI3s`, the `layer` fields)

- [x] ✅ **`layerType`** — all — Rodeo: reads — `PointCloud` reads the point path; `IntegratedMesh` and `3DObject` read the mesh path; anything else is read as a mesh with a warning
- [x] ✅ **`spatialReference.wkid` and `latestWkid`, with `store.vertexCRS` (the vertex CRS: EPSG 4326 for a geographic layer)** — all — Rodeo: reads — 3301 (bridge), 3857 (building), 4326 (integrated mesh) all read; a geographic vertex CRS switches the offsets to degrees and metres (see Coordinates)
- [ ] 🟡 **`store.index.nodesPerPage`** — all — Rodeo: reads — node i is entry `i % nodesPerPage` of page `floor(i / nodesPerPage)`; the bridge's 64 per page is read. The layers with per-node index documents have no pages and are walked from `nodes/root`
- [ ] 🟡 **`geometryDefinitions[].geometryBuffers[0]` (uncompressed buffer, `offset`, `position` as Float32 x3)** — 1.7 to 1.10 — Rodeo: reads — on the bridge and the building, from the resource's `geometries/0.bin` whichever definition names it
- [ ] 🟡 **`store.defaultGeometrySchema` (mesh: `header`, `ordering`, `vertexAttributes`)** — 1.6 to 1.10 — Rodeo: reads — the header's size is the offset of the position block (8 bytes: vertex and feature counts); the integrated mesh has no `geometryDefinitions` and reads through it. `ordering` position first is assumed for `PerAttributeArray`, and the position block is at the header's end on every mesh read
- [ ] 🟡 **`geometryDefinitions[].topology` and `geometryBuffers[1]` (Draco)** — 1.7 to 1.10 — Rodeo: reads — the triangle topology is assumed (three vertices a triangle); buffer 1 is read where buffer 0 is missing
- [ ] 🟡 **`store.defaultGeometrySchema` (points: `encoding`, `vertexAttributes.position`)** — 2.0 — Rodeo: reads — `encoding` `none` reads Float64 positions (synthetic); `lepcc-xyz` is counted and refused. The public package's schema read: `lepcc-xyz`, position Float64 x3, topology `PerAttributeArray`
- [ ] ⬜ **`store.index.boundingVolumeType` (obb or mbs), `lodSelectionMetricType`, `attributeStorageInfo`, `fields`, `capabilities`** — all — Rodeo: — — not used

### Node pages, index documents and the tree

Code: `web/packages/i3s/src/read.ts` (`nodeAt`, `childKeysOf`, the leaf walk)

- [x] ✅ **Node page entries (`nodes` in `nodepages/N.json`)** — 1.7 to 1.10 — Rodeo: reads — the bridge's pages (one page of 64 nodes; 36 leaves read on page 0) are walked
- [x] ✅ **Per-node index documents (`nodes/<id>/3dNodeIndexDocument.json.gz`, `children` as `{id, href}`, `geometryData` href)** — 1.6 — Rodeo: reads — the integrated mesh has no pages: the walk starts at `nodes/root` and follows each child's id (64 leaves read)
- [x] ✅ **Children: `children` lists and `firstChild` with `childCount`** — all — Rodeo: reads — the walk from the root takes the children of every node; a node with none is a leaf, the finest level
- [ ] 🟡 **`obb.center` or `mbs` (the node's centre: lon, lat and height for a geographic layer; CRS coordinates for a projected one)** — all — Rodeo: reads — the `obb` centre is used where present, else the first three values of `mbs`; the bridge uses `obb`, the integrated mesh uses `mbs`
- [ ] 🟠 **`obb.halfSize` and `obb.quaternion`** — all — Rodeo: — — located only; not used (the offsets are not rotated, see Open questions)
- [ ] ⬜ **`mbs` radius and the `lodThreshold` or `lodSelection` of each node** — all — Rodeo: — — not used; every leaf is read whatever its level
- [ ] 🟡 **`mesh.geometry` (`definition`, `resource`, `vertexCount`, `featureCount`)** — 1.7 to 1.10 — Rodeo: reads — the resource path and `definition`; `vertexCount` comes from the node, or from the buffer's header when the node has none (the building's 1.8 leaves). `featureCount` and `mesh.material`, `mesh.attribute` are not used
- [ ] ⬜ **`sharedResource`, `featureData`, `textureData`, `attributeData` resource references** — all — Rodeo: — — not read (the textures are counted, not applied)

### Geometry

Code: `web/packages/i3s/src/read.ts` (the point and mesh leaves)

- [x] ✅ **Mesh geometry, uncompressed: positions (Float32 x3) as triangles of three consecutive vertices** — 1.6 to 1.10 — Rodeo: reads — read on the bridge (115 leaves, 1,041,800 triangles), the integrated mesh (64 leaves, 679,345 triangles) and the building (1 leaf, 76 triangles). Every leaf read has its positions in the position block at the header's end. Ticked for what is read; normals, uvs and colours are the 🟠 line below
- [ ] 🟠 **Mesh normal, uv0, uv1, color, uvRegion, featureId and faceRange** — 1.6 to 1.10 — Rodeo: — — the buffer's fixed order puts them after the positions (the building's buffer has normal Float32 x3, uv0 Float32 x2, colour UInt8 x4 per vertex); they are not read yet, so textures and feature colours are not carried
- [x] ✅ **Draco-compressed mesh (`compressedAttributes` in a buffer, or a file that starts `DRAC`)** — 1.7 to 1.10 — Rodeo: reads — with Google's decoder (the glTF package's `draco.ts`), its positions scaled by the `i3s-scale_x` and `i3s-scale_y` noted on them. loaders.gl's public New York layer (WGS 84, 31 nodes, 26,907 triangles) reads the same from its Draco files alone as from its plain ones. A node whose data does not decode is counted as `Draco-compressed node`
- [ ] ⬜ **LEPCC point geometry (`encoding` `lepcc-xyz`, `geometries/0.bin.pccxyz`)** — 2.0 — Rodeo: — — counted as `LEPCC-compressed node` and refused. The public PDAL package is refused with that reason, so no point cloud is read from it yet. The codec (Esri's LEPCC, with its quantization and bit stuffing) is the way to read it. Not ported this round
- [ ] 🟡 **Uncompressed point geometry (`encoding` `none`, Float64 x3 per point)** — 2.0 (not in the 2.0 profile, which requires `lepcc-xyz`) — Rodeo: reads — read as tree points on a built package; no public file uses it
- [ ] ⬜ **Point attributes: ELEVATION (embedded), INTENSITY (`lepcc-intensity`), CLASS_CODE, FLAGS, RETURNS (`attributes/<key>.bin.gz`)** — 2.0 — Rodeo: — — not read

### Coordinates

Code: `web/packages/i3s/src/read.ts` (`readI3s`: `L`, `centreOf`, `at`)

- [x] ✅ **Geographic layer (vertexCRS EPSG 4326): x and y are degrees of longitude and latitude, z is metres of height, from the node's centre; the frame is east-north-up at the root node's centre** — 1.6 — Rodeo: reads — read on the integrated mesh. Proof: its local footprint is 75.6 m by 70.5 m, against 76 m by 71 m from `store.extent` (degrees, converted at its latitude); a degree offset would have come out at 0.0004 m. Its vertical range is -5.5 to 6.3 m, in metres
- [ ] 🟡 **Projected layer: the centre and the offsets are in the layer's CRS, in its units** — all — Rodeo: reads — the bridge (EPSG 3301, metres) reads to its `store.extent` (383515.42..738915.49 by 6381807.09..6605707.24, within 0.0002 m); the building (Web Mercator 3857) is scaled across by the cosine of the root centre's latitude (0.9239) about that centre, so it reads 171 m by 259 m in true metres (see Coordinates)

## Open questions

- Fixed 2026-12-09 with the Rust port: point positions are read as the type the layer names (Float32 was read as Float64 at a 4-byte step, giving wrong points; another type is skipped as "<type>-typed point positions"), a huge `childCount` names only the children on the node pages the package holds, a value type named `constructor` or `toString` is unknown rather than an Object.prototype member, and the skipped record has no prototype. The five public samples read as before.
- **Offsets: degrees or ECEF metres?** Resolved for the geographic layers checked: the vertex CRS is 4326, so x and y are degrees and z is metres from the node's centre (the integrated mesh's footprint matches its extent). The standard's obb note (docs/1.10/obb.cmn.md) talks of ECEF for global layers; no file read yet uses an ECEF centre, so an ECEF-metre layer is not read. The synthetic test in `i3s.check.ts` uses the degree convention.
- **Does the quaternion rotate the vertex offsets?** The standard says the OBB's orientation is the quaternion, and positions are "relative to the OBB centre". The reader does not rotate the offsets. The bridge's leaves are turned about z (yaw), so their z is unaffected either way.
- **Do the boxes bound the leaves?** Not on the bridge. For the 18 leaves that are only yawed, the leaf's z span differs from its box's `2 × halfSize z` by a median of 8.9 m, and 11 of the 18 span more than their box. So a box is not a tight vertical measure there, or the box and the positions use different frames. The building's leaf matches exactly (z span 21.39 m against 2 × 10.70 m half size; box and positions agree). Until a second exact case is seen, the bridge's stand-up is shown by its extent and not by its boxes.
- **Bridge heights.** The bridge's z runs from -1.1 m to 181.9 m in EVRF 2007 heights (`heightModelInfo`, `vertCRS` EVRF_2007). The range is kept as stored; it is not checked against terrain.
- **Web Mercator units.** The 3857 building's coordinates are Web Mercator metres, which stretch by 1 / cos(latitude) (about 1.08 at its latitude of about 22.5 degrees). The reader scales x and y about the root centre by the cosine there (one factor for the whole layer), so the building reads 171 m by 259 m. A layer spanning many degrees of latitude would need the factor per vertex; no such public layer is at hand.
- **Are local layer offsets in metres?** Assumed (the CRS units), and right for the EPSG 3301 bridge (metres). A layer in feet would come out wrong; no such file seen.
- **Geometry file names.** A resource's files are its definition's buffers in order: `geometries/0.bin` (or `.bin.gz`) is the uncompressed one and `1.bin` the Draco one, whichever definition it is (on the public 1.8 building, definitions 0 and 1 both). Until 2026-12-28 the reader took the definition's number for the file's, so nodes of a second definition were counted as Draco and left out. In index-document mode the file is `nodes/<id>/geometries/0.bin` (href from `geometryData`).
- **Which I3S profile a Building layer is.** Building layers (1.7 and later) are `3DObject` layers with features; read as meshes, their features are dropped. The building read here is one of these.

## Next

1. Port the LEPCC decoder (Esri's LEPCC, `github.com/Esri/lepcc`, Apache-2.0 per its repository; save the licence to web/public/licences/lepcc.txt first) so the public 2.0 package and every `lepcc-xyz` geometry is read (moves the LEPCC and the 2.0 lines). Not started.
2. Read the buffer's normal, uv0 and colour fields and the texture resources, so textured meshes and feature colours come in (moves the 🟠 buffer line).
3. Find a second exact stand-up case (a building leaf whose z span matches its box) on the bridge or another 1.7 package, to settle the box-versus-positions question.
4. A layer's textures (`textureSetDefinitions`), so a building comes in with its pictures.
5. Read the point attributes (INTENSITY, CLASS_CODE, ELEVATION) into the cloud's Object Info, once a point object shows them.
