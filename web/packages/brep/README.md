# @rodeo.build/brep

A neutral boundary-representation model for CAD solids: bodies of shells of faces, each face a surface with loops of oriented edges, and each edge a curve between two vertices (`BrepBody`, `BrepFace`, `BrepSurface`, `BrepCurve`). The readers of [Rodeo](https://rodeo.build)'s format packages that meet solids (ACIS, STEP, IGES, Rhino, the native CAD files) fill it, and its writers take it.

It also loads OpenCascade, through [occt-import-js](https://github.com/kovacsv/occt-import-js) (OpenCascade compiled to WebAssembly, LGPL-2.1), which meshes STEP, IGES and BREP files into triangles:

```js
import { loadOcct } from "@rodeo.build/brep";

const occt = await loadOcct(); // in a browser: loadOcct(urlOfTheWasm)
const result = occt.ReadStepFile(bytes, null);
for (const mesh of result.meshes) console.log(mesh.name, mesh.index.array.length / 3, "triangles");
```

Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun; the WebAssembly is found beside occt-import-js's script under Node, and a browser passes the URL its bundler gives the `.wasm`.

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Its dependency occt-import-js, and the OpenCascade it is built from, are LGPL-2.1. The code is in [web/packages/brep](https://github.com/rodeobuild/rodeo/tree/main/web/packages/brep).
