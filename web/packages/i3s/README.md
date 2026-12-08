# @rodeo.build/i3s

Reads Esri I3S scene layer packages (.slpk, a zip of a layer's store): the layer's nodes and their geometry, read from the uncompressed buffers and placed in a local east-north-up frame. It builds on the 3D Tiles reader's placement helpers, [@rodeo.build/3dtiles](../3dtiles).

One of [Rodeo](https://rodeo.build)'s format packages. It reads into a mesh (`MeshFile` from [@rodeo.build/vwx](../vwx)). Plain ECMAScript with no DOM and no Node APIs.

## Use

```js
import { i3s } from "@rodeo.build/i3s";

if (i3s.detect(bytes)) {
  const mesh = i3s.read(bytes, { name });
}
```

`import { i3sSpec } from "@rodeo.build/i3s/info"` gives what the format is (its extension, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| I3S 1.6 | `store.version 1.6, per-node index documents` | partly | — | a public integrated mesh (WGS 84) reads as triangles in a local east-north-up frame; textures are not applied |
| I3S 1.7 | `store.version 1.7, node pages and geometryDefinitions` | partly | — | a public 3D object layer (1,041,800 triangles) reads from its uncompressed buffers; Draco buffers and textures are not read |
| I3S 1.8 | `store.version 1.8` | partly | — | a public Web Mercator layer reads, scaled to true metres; leaves stored only as Draco are counted and left out |
| I3S 1.9 and 1.10 | `store.version 1.9 or 1.10` | untested | — | no public file read yet |
| I3S 2.0 point cloud | `layerType PointCloud, lepcc-xyz` | — | — | LEPCC-compressed points are not decoded: refused |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/i3s](https://github.com/rodeobuild/rodeo/tree/main/web/packages/i3s).
