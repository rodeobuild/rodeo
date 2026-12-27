# @rodeo.build/mvr

Reads MVR (My Virtual Rig), the scene file lighting software trades: a zip of `GeneralSceneDescription.xml` with the GDTF fixture files and the 3DS and glTF meshes the scene names. It gives the rig layer by layer, each object with its place in the scene, its fixture data (GDTF, mode, unit, DMX addresses, colour) and its triangles in millimetres, z up. Read only.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { mvr, readMvr } from "@rodeo.build/mvr";

if (mvr.detect(bytes)) {
  const scene = readMvr(bytes);
  for (const layer of scene.layers) {
    for (const o of layer.objects) console.log(layer.name, o.kind, o.name, o.placement.origin);
  }
  const model = mvr.read(bytes); // the whole rig as one MeshFile, parts grouped by layer
}
```

`import { mvrSpec } from "@rodeo.build/mvr/info"` gives what the format is without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| MVR 1.4 | `verMajor="1" verMinor="4"` | partly | — | two public files, 80 instruments: hanging point, unit, type, address, layer, and from the GDTF files inside each instrument's mode footprint, power, weight and beam |
| MVR 1.5 | `verMajor="1" verMinor="5"` | partly | — | the rig's layers, fixtures, trusses, supports, scene objects and groups, with their placements, the GDTF files inside, and each scene object's 3DS or glTF mesh; two public files with 73 instruments and 100 meshes read |
| MVR 1.6 | `verMajor="1" verMinor="6"` | untested | — | no 1.6 file tried; read the way 1.5 is |
<!-- versions:end -->

## The placement

A Matrix is three groups and an origin, u, v, w, o. The groups are the images of the local X, Y and Z axes, so a local point q is at `o + q.x·u + q.y·v + q.z·w`. The public files settle that reading: with it a truss's ends meet and fixtures sit on their trusses (58 of 76 within 300 mm in py_capture_demo_show.mvr); the transpose does not.

## Licence

MIT OR Apache-2.0, as the other format packages. See [LICENSE-MIT](LICENSE-MIT) and [LICENSE-APACHE](LICENSE-APACHE).
