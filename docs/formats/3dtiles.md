# OGC 3D Tiles (.b3dm, .i3dm, .pnts, .cmpt, tileset.json)

3D Tiles is the OGC Community Standard for streaming large 3D models: a `tileset.json` is a tree of tiles, each tile points at its content, and a content is a tile file or a glTF. The tile formats are `.b3dm` (batched glTF), `.i3dm` (one glTF placed many times), `.pnts` (points), `.cmpt` (several tiles in one), and binary glTF (`.glb`, 1.1's content). Models are usually earth-centred (ECEF, metres) and y-up inside their glTF. Published by OGC and Cesium (specs in github.com/CesiumGS/3d-tiles).

| | |
|---|---|
| Kind | mesh |
| Extensions | `.b3dm`, `.i3dm`, `.pnts`, `.cmpt`, `.json` (a tileset, read by its `root`), `.glb` (1.1 content). A `.json` is read as a tileset only when it has `asset` and `root` |
| Versions | 3D Tiles 1.0 and 1.1; the Versions table below and [docs/VERSIONS.md](../VERSIONS.md#3d-tiles) |
| Byte notes | none in FORMAT.md. The tile byte layouts are in the standard: `specification/TileFormats/` (Batched3DModel, Instanced3DModel, PointCloud, Composite, FeatureTable, BatchTable) and `specification/README.adoc` (the y-up to z-up turn, `core-y-up-to-z-up`), of CesiumGS/3d-tiles |
| Rodeo code | the package `@rodeo.build/3dtiles` ([web/packages/3dtiles](../../web/packages/3dtiles)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); read: `web/packages/3dtiles/src/read.ts` (`readTiles3d`), with glTF content by `parseGltf` in `web/packages/gltf/src/read.ts`, points by the shape of `web/packages/vwx/src/pointcloud.ts` (`cloudToMeshFile`). In the app: **File › Import › Import 3D Tiles…** takes a tile, a `tileset.json` with its tiles picked beside it, or a zip of the tileset's folder (`readTiles3dZip`, paths kept so same-named tiles in different folders are told apart); a tile also opens and drops, and the converter reads tiles; Rust (2026-12-09): `web/packages/3dtiles/rust` (crate rodeo-3dtiles) reads tilesets, their folders and zips, b3dm, i3dm, pnts and cmpt step for step as read.ts does, on glTF's crate, built to `3dtiles.wasm`; `index.ts` routes `readTiles3d` and `readTiles3dZip` through it, and the editor's import and the converter fetch it the first time a 3D Tiles file is read (a 996,872-triangle b3dm in 373 ms against 619) |
| Checks | `web/packages/3dtiles/src/tiles3d.check.ts`: 27 checks on tiles built in code (a b3dm, an i3dm with three instances, orientation and scale, quantized positions, a pnts, a cmpt, a tileset with transforms, REPLACE and ADD, a nested tileset, a missing tile, an ECEF tileset that must stand up, and two refusals). With `TILES3D_SAMPLES` set it reads every public tileset and prints parts, faces, points, bounds in metres and skipped; `web/packages/3dtiles/src/3dtilesWasm.check.ts` compares the module with read.ts on the package's own tiles, 1,500 made-up tiles and 500 made-up tilesets and their zips (whole, cut short and with bytes changed), the 63 public samples and a big b3dm and pnts, timed, and the routing; a JSON syntax error or an engine TypeError on a damaged file is handed to the TypeScript, whose message is the engine's |
| References | the 3D Tiles 1.0 and 1.1 specs (OGC Community Standard, github.com/CesiumGS/3d-tiles). Open source: CesiumJS (Apache-2.0, the reference reader), loaders.gl's tiles-3d module (visgl/loaders.gl; licence not checked this session) |
| Test files | Public Cesium samples (github.com/CesiumGS/3d-tiles-samples, folder `1.0` and `1.1`), in the scratch folder `version-samples/3dtiles` (outside the repo, never committed) with a `SOURCES.tsv`: 1.0 DiscreteLOD (3 b3dm), RequestVolume (1 b3dm building, 4 city b3dm, 1 pnts, a nested city tileset), TreeBillboards (2 i3dm); 1.1 BoundingBoxTests (6 glb), MetadataGranularities (20 glb), MultipleContents (2 glb, one of points). The sample repo has no LICENSE file; Apache-2.0 is assumed, not verified. No public `.cmpt` file was found |
| Last swept | 2026-12-07 against `68fd3215` |

## Versions

A tileset names its version in `asset.version`. A tile file names its version in its header (`version`, 1 for all three tile formats in the public files). The reader reads both and warns on another version.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| 3D Tiles 1.0 | `"asset": {"version": "1.0"}`; b3dm, i3dm, pnts, cmpt tiles with the 28, 32, 28 and 16-byte headers | the first standard: tile formats, feature and batch tables, the glTF y-up to z-up turn, ECEF `region` and `box` bounds | 🟡 the 1.0 samples read: DiscreteLOD (b3dm, REPLACE), RequestVolume (b3dm, pnts, a nested city tileset, ADD at the root), TreeBillboards (i3dm with EAST_NORTH_UP) |
| 3D Tiles 1.1 | `"asset": {"version": "1.1"}`; tile content is glTF or glb directly, with `contents` (several per tile) and `3DTILES_implicit_tiling` | glTF content with no tile format around it, `contents`, implicit tiling, structural metadata; b3dm, i3dm, pnts and cmpt are deprecated in favour of glTF (their migration guide is in the spec) | 🟡 the 1.1 samples read: BoundingBoxTests (6 one-box tilesets, each glb), MetadataGranularities (20 glb, ADD, `contents`), MultipleContents (a glb of triangles and one of points). Implicit tiling not walked (⬜) |

## Ledger

Every structure of the tile formats and the tileset, from the outside in. Public sample names are in the Checks and Test files rows above.

### Tile headers

Code: `web/packages/3dtiles/src/read.ts` (`readB3dm`, `readI3dm`, `readPnts`, `readCmpt`, `readContent`)

- [x] ✅ **b3dm header (28 bytes)** — 1.0 — Rodeo: reads — magic, version, byteLength and the four section lengths; read from the public b3dm files (dragon, building, city)
- [ ] ⬜ **b3dm legacy headers (20 and 24 bytes)** — pre-1.0 — Rodeo: — — not read. The 1.0 spec in the repo does not describe them (a search found no mention); no public legacy file was looked for
- [x] ✅ **i3dm header (32 bytes, `gltfFormat`)** — 1.0 — Rodeo: reads — all eight fields; the public TreeBillboards files are format 1 (embedded glb)
- [x] ✅ **pnts header (28 bytes)** — 1.0 — Rodeo: reads — read from the public points.pnts (125,000 points)
- [x] ✅ **cmpt header (16 bytes) and the 8-byte alignment of its tiles** — 1.0 — Rodeo: reads — each inner tile starts on an 8-byte boundary (a bug in the first draft, found by a check); the check file's cmpt is built in code, no public cmpt file exists
- [ ] 🟠 **Batch table JSON and binary** — 1.0 — Rodeo: — — its length is read and the bytes skipped; BATCH_LENGTH and the per-feature properties are not read (the city and billboards samples carry one)
- [ ] ⬜ **Batch table binary indices, padding rules and `BATCH_ID` semantics** — 1.0 — Rodeo: — — not read

### Feature tables

Code: `web/packages/3dtiles/src/read.ts` (`column`, `readB3dm`, `readI3dm`, `readPnts`)

- [x] ✅ **RTC_CENTER** — 1.0 — Rodeo: reads — added to the glTF vertices before the tile transform (city b3dm, public); points and instances too
- [x] ✅ **POSITION (float32 vec3) for pnts and i3dm** — 1.0 — Rodeo: reads — from the public points.pnts and TreeBillboards i3dm
- [ ] 🟡 **POSITION_QUANTIZED with QUANTIZED_VOLUME_OFFSET and SCALE (pnts and i3dm)** — 1.0 — Rodeo: reads — `v / 65535 * scale + offset` as the spec gives it; checked on a built i3dm only, no public file uses it
- [ ] 🟡 **NORMAL_UP and NORMAL_RIGHT, and their oct-encoded NORMAL_UP_OCT32P and NORMAL_RIGHT_OCT32P** — 1.0 — Rodeo: reads — the instance basis is (right, up, right × up); the oct decode is the standard's (unit vector from [0, 65535] mapped to [-1, 1]) but no public file was checked against Cesium's decoder
- [x] ✅ **EAST_NORTH_UP** — 1.0 — Rodeo: reads — the instances stand on the ellipsoid there (TreeBillboards, 50 trees, 17 m tall)
- [ ] 🟡 **SCALE and SCALE_NON_UNIFORM** — 1.0 — Rodeo: reads — applied before the orientation; checked on a built i3dm (12 by 8 by 60 m)
- [ ] 🟡 **gltfFormat 0 (the glTF as a URI)** — 1.0 — Rodeo: reads — looked up among the files beside the tileset; no public file uses it
- [ ] ⬜ **BATCH_ID (pnts and i3dm)** — 1.0 — Rodeo: — — not read
- [ ] ⬜ **pnts colours: RGBA, RGB, RGB565, CONSTANT_RGBA** — 1.0 — Rodeo: — — not read: no point object shows colour yet (LAS colours are not drawn either)
- [ ] 🟠 **pnts NORMAL and NORMAL_OCT16P** — 1.0 — Rodeo: — — located only; not read
- [ ] ⬜ **Feature table JSON padding and the `POSITION` default type rules** — 1.0 — Rodeo: — — the padding is skipped by length; the defaults follow the samples

### Content

Code: `web/packages/3dtiles/src/read.ts` (`readB3dm`, `readI3dm`, `readContent`, `addGltf`, `turnOf`)

- [x] ✅ **Embedded binary glTF (b3dm, i3dm, glb content)** — 1.0 and 1.1 — Rodeo: reads — read by `parseGltf`: meshes, node transforms, materials' colours, textures (as `MeshTexture`), lines and points (their tree)
- [x] ✅ **glTF y-up to z-up turn** — 1.0 and 1.1 — Rodeo: reads — (x, y, z) goes to (x, -z, y) before the tile transform, as the spec's core-y-up-to-z-up gives it. Checked on the public BoundingBoxTests: each box lands at the bounds its file name gives (`0_2_0-1_4_1` is x 0 to 1, y 2 to 4, z 0 to 1), so z is up
- [ ] 🟡 **asset.gltfUpAxis "Z"** — 1.1 — Rodeo: reads — no turn is applied; no public file uses it
- [x] ✅ **KHR_draco_mesh_compression (Draco glTF)** — 1.0 and 1.1 — Rodeo: reads — a tileset or tile with Draco glTF is read again with the decoder started (`readTiles3dFile`; the glTF package's `draco.ts`); checked on a made-up b3dm, no public Draco tileset read yet
- [ ] 🟡 **Textures and UVs inside tile glTF** — 1.0 and 1.1 — Rodeo: reads — through `parseGltf`, carried as `MeshTexture`; not checked on a tile
- [ ] ⬜ **glTF extensions 3DTILES_metadata, EXT_structural_metadata, EXT_mesh_features, CESIUM_primitive_outline** — 1.1 — Rodeo: — — not read; the samples under the repo's `glTF/` folder are named for them; not fetched
- [ ] 🟠 **Instance `EXT_mesh_gpu_instancing` inside a glTF** — 1.1 — Rodeo: — — parseGltf reads it as far as it does; not checked on a tile

### Tileset

Code: `web/packages/3dtiles/src/read.ts` (`leavesOf`, `frameOf`, `finish`)

- [x] ✅ **Tree walk with `children`** — 1.0 and 1.1 — Rodeo: reads — every child read through the tree; checked on the DiscreteLOD (3 levels), RequestVolume and MetadataGranularities (20 glb) samples
- [x] ✅ **`transform` down the tree (column-major, parent times child)** — 1.0 and 1.1 — Rodeo: reads — checked on a built tileset (child moved 10 m along x) and on the public samples (the building's z axis is the ENU up at Philadelphia to four decimal places)
- [x] ✅ **`refine` REPLACE (finest leaves only) and ADD (every level kept)** — 1.0 and 1.1 — Rodeo: reads — REPLACE on DiscreteLOD (only dragon_high is read), ADD at the RequestVolume root (building, points and the city all read)
- [x] ✅ **`content` (1.0) and `contents` (1.1, several per tile)** — 1.0 and 1.1 — Rodeo: reads — MultipleContents reads both of its glb contents
- [x] ✅ **External tileset as content (`.json`)** — 1.0 and 1.1 — Rodeo: reads — walked with its root's transform after the content tile's (RequestVolume/city); checked on a built nested tileset; one already being walked (found again inside itself) is skipped with a warning
- [ ] 🟡 **Missing tile files** — 1.0 and 1.1 — Rodeo: reads — counted as `skipped.tile` with a warning (the reader stops with an error only when nothing at all could be read); checked on a built tileset and on MetadataGranularities before its files were fetched
- [ ] 🟠 **`boundingVolume` (box, region, sphere)** — 1.0 and 1.1 — Rodeo: reads — used only for the earth-centred frame's centre (`region` or the root's box or sphere centre); culling and levels of detail are not done, so every tile is read
- [ ] ⬜ **`viewerRequestVolume`, `geometricError` and levels of detail** — 1.0 and 1.1 — Rodeo: — — not used: every leaf is read, which is the finest level
- [ ] ⬜ **Implicit tiling (`3DTILES_implicit_tiling`, subtrees)** — 1.1 — Rodeo: — — not walked: counted as `skipped["implicit tile"]` with a warning. The public SparseImplicitOctree and SparseImplicitQuadtree samples (1.1) are not fetched yet
- [ ] ⬜ **Metadata: `schema`, `groups`, `metadata`, `3DTILES_metadata`, `3DTILES_multiple_contents`** — 1.1 — Rodeo: — — not read
- [ ] 🟡 **`asset.version` check** — 1.0 and 1.1 — Rodeo: reads — a version other than 1.0 or 1.1 is warned about, and the tileset is read as 1.0 or 1.1

### Coordinates

Code: `web/packages/3dtiles/src/read.ts` (`frameOf`, `enuMatrix`, `enuAxes`, `finish`)

- [x] ✅ **Earth-centred frame (ECEF)** — 1.0 and 1.1 — Rodeo: reads — chosen when the root has a `region`, or its centre is more than 1,000 km from the origin (the samples' ECEF translations are about 4.7 million m). The model is moved to east, north, up at the centre (WGS 84), so buildings stand up in local metres with z up and no `moved` offset is set
- [x] ✅ **Local frame** — 1.0 and 1.1 — Rodeo: reads — a tileset with small local numbers is kept as it is (BoundingBoxTests)
- [ ] 🟡 **Lone tile with RTC_CENTER far from the origin** — 1.0 — Rodeo: reads — treated as earth-centred and moved to its RTC_CENTER; no public lone tile checked
- [ ] 🟡 **Instance EAST_NORTH_UP in a tileset that is not earth-centred** — 1.0 — Rodeo: — the EAST_NORTH_UP option is ignored there, the default turn is used; a warning is not given

### Points

Code: `web/packages/3dtiles/src/read.ts` (`readPnts`), shape from `web/packages/vwx/src/pointcloud.ts`

- [x] ✅ **Points as one point cloud (`top.clouds`)** — 1.0, 1.1 — Rodeo: reads — since 2026-12-21 every pnts tile's points, and every glTF tile's point primitives (3D Tiles 1.1), placed by their tiles and merged into one cloud tagged `Points`, which comes in as one point-cloud object ([rodeo.md](rodeo.md)), coloured from RGBA, RGB, RGB565 or CONSTANT_RGBA (white for a tile with none when another has colours); every point kept up to 40,000,000, past it 1 in n with a warning. points.pnts gives its 125,000 points whole (before: 62,500, at most 100,000 a tile, as loci). Checked by `tiles3d.check.ts` (RGB565, RGBA, constant colour, a tile without) and `3dtilesWasm.check.ts`

## Open questions

- A tileset can be found again inside itself: a content `sub/tileset.json` that is not among the files finds the root `tileset.json` by its name. read.ts walked it again to the depth limit, many times over with more than one such content (a 476-byte damaged zip ran for over 40 minutes and was stopped); since 2026-12-09 a tileset already being walked is skipped with the warning "… is a tileset within itself" (the public samples read as before).
- **Legacy b3dm headers.** The 20- and 24-byte layouts said to come before 1.0 are not in the 1.0 spec in the repo (a search finds no 20 or 24 byte header). Nothing is read from them.
- **Instance orientation with the glTF turn.** The reader takes an instance's basis as the columns (right, up, right × up) applied to the glTF's own axes, so with no orientation the basis is the y-up turn itself, and with EAST_NORTH_UP the instance's up is ENU up. That follows the spec's text ("x maps to right, y to up") and the samples' ENU alignment, but no public file with NORMAL_UP or NORMAL_RIGHT was available to confirm it.
- **Which reference point the earth-centred model is moved to.** The reader uses a `region`'s centre, else the root bounding volume's centre transformed by the root's transform. A tileset whose root has no bounding volume uses the middle of its content's box.
- **Local frame with large numbers.** A local tileset whose root centre is beyond 1,000 km from the origin is read as earth-centred. A local projected model (UTM) would be read that way wrongly; no public example seen.
- **The sample licence.** The samples repo has no LICENSE file; Apache-2.0 is assumed, not verified.
- **No `.cmpt` in the public samples.** The composite reader is checked on tiles built in code only.

- **`enuMatrix` stays TypeScript (2026-12-14).** It is called once per tileset (read.ts line 613); readTiles3d, which calls it, is routed to op 0 and runs geo.rs's `enu_matrix` inside. A probe op would cost a crossing for one 4x4 matrix.

## Next

1. Walk implicit tiling (`3DTILES_implicit_tiling`): fetch the 1.1 SparseImplicitOctree and SparseImplicitQuadtree samples, then read subtrees, availability and the content URI template (moves the ⬜ implicit tiling line).
2. Find a public i3dm with NORMAL_UP and NORMAL_RIGHT (or the oct form) and a public `.cmpt`, and check the instance orientation and the composite against them (moves the orientation and cmpt lines to ✅).
3. Read the pnts colours (RGBA, RGB, RGB565, CONSTANT_RGBA) once Rodeo has a point object that shows them (moves the colour lines).
4. Read the batch table (BATCH_LENGTH and the per-feature properties) into the parts' Object Info (moves the batch table line).
5. Read a public tileset whose tiles are Draco-compressed (only a made-up b3dm has been).
