# @rodeo.build/3dtiles

Reads OGC 3D Tiles, the Open Geospatial Consortium's format for streaming 3D models and point clouds: a `tileset.json` with its tiles (b3dm, i3dm, pnts and cmpt), each placed by its transform, with glTF content read by [@rodeo.build/gltf](../gltf). It also reads a zip of a tileset's folder.

One of [Rodeo](https://rodeo.build)'s format packages. It reads into a mesh of parts (`MeshFile` from [@rodeo.build/vwx](../vwx), the editor's 3D model). Plain ECMAScript with no DOM and no Node APIs.

## Use

```js
import { tiles3d } from "@rodeo.build/3dtiles";

if (tiles3d.detect(bytes)) {
  const mesh = tiles3d.read(bytes, { name, files }); // files: the tileset's other files, keyed by name
}
```

`import { tiles3dSpec } from "@rodeo.build/3dtiles/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader. `detect` tells a tile by its four-letter magic; a `tileset.json` is read by name.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| 3D Tiles 1.0 | `b3dm, i3dm, pnts and cmpt tiles (version 1) under a tileset.json with asset.version 1.0` | partly | — | Cesium's public sample tilesets: batched models, instanced models (one copy per instance), point clouds and composites, placed by each tile's transform and turned from earth-centred to east-north-up; Draco-compressed glTF is decoded; batch tables and point colours are not read |
| 3D Tiles 1.1 | `glTF (.glb) content under a tileset.json with asset.version 1.1` | partly | — | Cesium's public 1.1 samples: glTF content and multiple contents read; implicit tiling and metadata are not |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/3dtiles](https://github.com/rodeobuild/rodeo/tree/main/web/packages/3dtiles).
