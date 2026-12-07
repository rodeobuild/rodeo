# Esri Indexed 3D Scene Layer (.slpk)

I3S (Indexed 3D Scene Layer) is the OGC Community Standard for scene layers: a tree of nodes, each with its bounding box and its geometry, the finest level of detail at the leaves. A Scene Layer Package (`.slpk`) is a zip of the layer: `3dSceneLayer.json`, the node pages, and each node's resources (geometry buffers, attributes, statistics, textures), with most JSON and binary resources gzipped inside it. The standard is published (github.com/Esri/i3s-spec) by Esri and OGC; the point cloud profile (2.0 and 2.1) and the mesh profiles (1.6 to 1.10) are separate documents.

| | |
|---|---|
| Kind | geo |
| Extensions | `.slpk` (a zip). The `.slpk` is read by its `3dSceneLayer.json` (or `3dSceneLayer.json.gz`) |
| Versions | I3S 1.6 to 1.10 (mesh and building layers) and 2.0 to 2.1 (point cloud layers); the Versions table below. [docs/VERSIONS.md](../VERSIONS.md) has no I3S row yet |
| Byte notes | none in FORMAT.md. The standard's documents are the byte source: the docs/1.10 and docs/2.0 folders (3DSceneLayer, nodePage, geometryBuffer, geometryDefinition, obb, defaultGeometrySchema, slpk_hashtable) and the format folder's Indexed 3d Scene Layer Format Specification, all in github.com/Esri/i3s-spec |
| Rodeo code | read: `web/src/import/i3s.ts` (`readI3s`), on the zip reader `web/src/import/zip.ts` and the gzip reader `web/src/import/gzip.ts`. Shares `ecefOf` and `enuMatrix` with `web/src/import/tiles3d.ts`. Not wired into the menus or pickers yet: it waits until a public mesh scene layer package reads (the one public sample is a LEPCC point cloud) |
| Checks | `web/src/import/i3s.check.ts`: 14 checks on packages built in code (a local mesh layer in metres, a global mesh layer whose box must stand 30 m up, gzipped resources, an uncompressed point layer, a LEPCC point layer and a compressed mesh that are counted and refused, and two refusals). With `I3S_SAMPLES` set it reads every `.slpk` there |
| References | the I3S standard (github.com/Esri/i3s-spec, licence CC BY-ND 3.0 for the documents). Open source: PDAL's reader `io/SlpkReader.cpp` and `io/I3SReader.cpp` (BSD, PDAL/PDAL), libslpk (melowntech/libslpk, BSD-2-Clause, reads and writes SLPK), safesoftware/slpkg (BSD-2-Clause, an unpacker), visgl/loaders.gl's tiles-3d I3S writer (licence not checked this session). The LEPCC codec is Esri's own (github.com/Esri/lepcc; licence not checked) |
| Test files | One public package: PDAL's `test/data/i3s/SMALL_AUTZEN_LAS_All.slpk` (a 2.0 point cloud, 106 points of the Autzen LAS, LEPCC), in `version-samples/i3s` (outside the repo, never committed) with a `SOURCES.tsv` (BSD, PDAL LICENSE.txt). It is not an Esri sample: no Esri sample `.slpk` was found in the i3s-spec repo or the Esri downloads checked. No public mesh layer is in the scratch folder yet |
| Last swept | 2026-12-07 against `68fd3215` |

## Versions

The layer names its profile and version in `3dSceneLayer.json` (`store.profile`, `store.version`) and its kind in `layerType`. The reader reads `layerType`, the spatial reference and the store's index and geometry schema, and warns on a layer type other than `PointCloud`, `IntegratedMesh` or `3DObject`.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| I3S 1.6 to 1.10 (mesh) | `layerType` `IntegratedMesh` or `3DObject`; `store.version` 1.6 to 1.10; geometry through `geometryDefinitions` and `geometryBuffers` (buffer 0 uncompressed, the rest Draco) | the mesh profile: geometry buffers in a fixed attribute order, Draco as a second buffer, the node page's `mesh` block with `geometry.resource` and `vertexCount` | 🟡 the uncompressed buffer 0 read (positions, triangles of three vertices); no public mesh package checked (⬜) |
| I3S 2.0 (point cloud) | `layerType` `PointCloud`; `store.profile` `PointCloud`; `store.version` 2.0; `defaultGeometrySchema.encoding` `lepcc-xyz` | the point cloud scene layer profile: positions only, LEPCC-compressed (`geometries/0.bin.pccxyz`), attributes as separate LEPCC or gzipped buffers | 🟠 the public 2.0 package is read as far as its node pages; its LEPCC geometry is counted and refused (⬜ the codec) |
| I3S 2.1 (point cloud) | `store.version` 2.1 | the same point cloud profile as 2.0, with a later revision of the point cloud profile (docs/2.1 in github.com/Esri/i3s-spec, read only for its file list) | ⬜ not checked: no 2.1 file |

## Ledger

The parts follow the standard's file layout: the zip, the layer document, the node pages, the geometry buffers and the attribute and statistics resources. Code: `web/src/import/i3s.ts` (`readI3s`).

### Package

- [x] ✅ **The zip container (stored and deflated entries)** — all — Rodeo: reads — `unzip` in `web/src/import/zip.ts`, the same reader the Excel and shapefile importers use; read on the public package, which lists 22 entries
- [x] ✅ **Gzipped resources (`.gz`, and a file read by its gzip magic)** — all — Rodeo: reads — `3dSceneLayer.json.gz` and `nodepages/0.json.gz` in the public package are inflated (`resourceOf`); a `.gz` is looked for when the name without it is missing
- [ ] ⬜ **`metadata.json` and `@specialIndexFileHASH128@`** — all — Rodeo: — — not read: the package's node count and its hash index are not needed to walk the tree
- [ ] ⬜ **Texture and material resources (`textures/`, `materials`, `.jpg`, `.png`, `.dds`)** — all — Rodeo: — — not read
- [ ] ⬜ **`statistics/` and `attributes/` resources** — all — Rodeo: — — not read; the public package carries a statistics file for each attribute key (1, 2, 8, 16, 32, 128, 256, 512, 1024)

### Layer document

Code: `web/src/import/i3s.ts` (`readI3s`, the `layer` fields)

- [x] ✅ **`layerType`** — all — Rodeo: reads — `PointCloud` reads the point path; `IntegratedMesh` and `3DObject` read the mesh path; anything else is read as a mesh with a warning
- [x] ✅ **`spatialReference.wkid` and `latestWkid` (global 4326 or 4490, else local)** — all — Rodeo: reads — read on the public package (4326, global) and the synthetic packages (local 32618, global 4326)
- [ ] 🟡 **`store.index.nodesPerPage`** — all — Rodeo: reads — node i is entry `i % nodesPerPage` of page `floor(i / nodesPerPage)`; the public package's 64 is read; a second page is not read by any file checked
- [ ] 🟡 **`geometryDefinitions[].geometryBuffers[0]` (uncompressed buffer, `offset`, `position` as Float32 x3)** — 1.6 to 1.10 — Rodeo: reads — on synthetic packages only; `compressedAttributes` on buffer 0 is counted as a compressed leaf
- [ ] 🟠 **`geometryDefinitions[].topology` and `geometryBuffers[1]` (Draco)** — 1.6 to 1.10 — Rodeo: — — the triangle topology is assumed (three vertices a triangle); buffer 1 is not read
- [ ] 🟡 **`store.defaultGeometrySchema` (points: `encoding`, `vertexAttributes.position`)** — 2.0 — Rodeo: reads — `encoding` `none` reads Float64 positions (synthetic); `lepcc-xyz` is counted and refused. The public package's schema read: `lepcc-xyz`, position Float64 x3, topology `PerAttributeArray`
- [ ] ⬜ **`store.index.boundingVolumeType` (obb or mbs), `lodSelectionMetricType`, `attributeStorageInfo`, `fields`, `capabilities`** — all — Rodeo: — — not used

### Node pages and the tree

Code: `web/src/import/i3s.ts` (`nodeAt`, the leaf walk)

- [x] ✅ **Node page entries (`nodes` in `nodepages/N.json`)** — all — Rodeo: reads — the public package's page 0 (one node, `resourceId`, `obb`, `vertexCount`) is read
- [x] ✅ **Children: `children` lists and `firstChild` with `childCount`** — all — Rodeo: reads — the walk from node 0 takes the children of every node; a node with none is a leaf, the finest level
- [ ] 🟡 **`obb.center` (lon, lat in degrees and height for a global layer; CRS coordinates for a local layer)** — all — Rodeo: reads — the node's origin; on the public package (one node at lon -123.069, lat 44.056) the centre is read, the geometry is not
- [ ] 🟠 **`obb.halfSize` and `obb.quaternion`** — all — Rodeo: — — located only; not used (the offsets are not rotated, see Open questions)
- [ ] ⬜ **`mbs` (minimum bounding sphere) and the `lodThreshold` of each node** — all — Rodeo: — — not used
- [ ] 🟡 **`mesh.geometry` (`definition`, `resource`, `vertexCount`, `featureCount`)** — 1.6 to 1.10 — Rodeo: reads — `vertexCount` and the resource path; `featureCount` and `mesh.material`, `mesh.attribute` are not used
- [ ] ⬜ **`sharedResource`, `featureData`, `textureData`, `attributeData` resource references** — all — Rodeo: — — not read

### Geometry

Code: `web/src/import/i3s.ts` (the point and mesh leaves)

- [ ] 🟡 **Mesh geometry buffer 0: positions (Float32 x3) relative to the node's OBB centre** — 1.6 to 1.10 — Rodeo: reads — `nodes/<resource>/geometries/<definition>.bin` (or `.bin.gz`), triangles of three consecutive vertices; positions are the centre plus the offset (metres in a local layer, ECEF metres in a global one, see Open questions)
- [ ] 🟠 **Mesh normal, uv0, uv1, color, uvRegion, featureId and faceRange** — 1.6 to 1.10 — Rodeo: — — the buffer's fixed order puts them after the positions; they are not read yet, so textures and features are not carried
- [ ] ⬜ **Draco-compressed mesh (`compressedAttributes` in a buffer)** — 1.7 to 1.10 — Rodeo: — — counted as `compressed leaf (Draco or other compressed attributes)` and refused. No decoder is added
- [ ] ⬜ **LEPCC point geometry (`encoding` `lepcc-xyz`, `geometries/0.bin.pccxyz`)** — 2.0 — Rodeo: — — counted as `compressed leaf (lepcc-xyz)` and refused. The public PDAL package is refused with that reason, so no point cloud is read from it yet. The codec (Esri's LEPCC, with its quantization and bit stuffing) is the way to read it
- [ ] 🟡 **Uncompressed point geometry (`encoding` `none`, Float64 x3 per point)** — 2.0 (not in the 2.0 profile, which requires `lepcc-xyz`) — Rodeo: reads — read as tree points on a built package; no public file uses it
- [ ] ⬜ **Point attributes: ELEVATION (embedded), INTENSITY (`lepcc-intensity`), CLASS_CODE, FLAGS, RETURNS (`attributes/<key>.bin.gz`)** — 2.0 — Rodeo: — — not read

### Coordinates

Code: `web/src/import/i3s.ts` (`readI3s`: `L`, `origin`, `at`)

- [x] ✅ **Global layer (wkid 4326 or 4490): the centre is lon, lat, height; the frame is east-north-up at the root node's centre** — all — Rodeo: reads — the centre's ECEF point and the ECEF offsets give local metres, z up; a built box stands 30 m up. The frame is the root node's centre, as `frame` in the warnings says. Not checked against a real global mesh
- [ ] 🟡 **Local layer: the centre and the offsets are in the layer's CRS, in metres** — all — Rodeo: reads — the coordinates are returned as they are (the import moves a far model to the origin, as it does for the XML readers, through `nearOrigin`); the CRS's units are taken as metres

## Open questions

- **Are global-layer offsets ECEF metres or degrees?** The brief said degrees for x and y. The standard's docs/1.10/obb.cmn.md says the OBB is built in ECEF, the centre is lon, lat in degrees and height in metres, and the half size is in metres. So the reader treats the offsets as ECEF metres from the node's centre, not as degrees. A real global mesh or point layer would settle it; the public PDAL package cannot (its geometry is LEPCC).
- **Does the quaternion rotate the vertex offsets?** The standard says the OBB's orientation is the quaternion, and positions are "relative to the OBB centre". The reader does not rotate the offsets. A mesh whose offsets are in the OBB frame would come out turned.
- **Are local layer offsets in metres?** Assumed (the CRS units). A layer in feet would come out wrong; no public example seen.
- **Geometry file names.** The reader looks for `geometries/<definition>.bin` (or `.bin.gz`) in mesh layers and `geometries/0.bin` in point layers. The public point package is `geometries/0.bin.pccxyz`, which the 2.0 profile gives by encoding; mesh files in 1.6 to 1.10 are assumed to be `.bin`.
- **Which I3S profile a Building layer is.** Building layers (1.7 and later) are `3DObject` layers with features; read as meshes, their features are dropped.

## Next

1. Port the LEPCC decoder (Esri's LEPCC, `github.com/Esri/lepcc`; check its licence first) so the public 2.0 package and every point layer's `lepcc-xyz` geometry is read (moves the LEPCC and the attribute lines).
2. Find a public I3S 1.6 to 1.10 mesh package (Esri's sample downloads, or a file from a public project, with its licence checked) and check the mesh path, the offset rules and the global frame on it (moves the mesh and global lines to ✅).
3. Read the buffer's normal and uv0 fields and the texture resources, so textured meshes come in (moves the 🟠 buffer line).
4. Read the Draco mesh buffer once a Draco decoder is decided (the Draco lines).
5. Read the point attributes (INTENSITY, CLASS_CODE, ELEVATION) into the cloud's Object Info, once a point object shows them.
