# @rodeo.build/fcstd

Reads FreeCAD documents (.FCStd): the objects FreeCAD shows, each a part named by its Label, coloured by its ShapeColor (per face by its DiffuseColor, and FreeCAD 1.0's appearances), see-through by its Transparency, and placed under the containers that list it (App::Part, DocumentObjectGroup, Arch BuildingPart and Floor) as groups. The shapes are meshed through [OpenCascade](../brep) (occt-import-js), which the program loads and passes in, so the package itself loads no WebAssembly.

One of [Rodeo](https://rodeo.build)'s format packages. The reader gives `MeshFile` (from [@rodeo.build/vwx](../vwx)): the document's tree of parts, in millimetres, z up. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { fcstd } from "@rodeo.build/fcstd";
import { loadOcct } from "@rodeo.build/brep";

const load = () => loadOcct(wasmUrl); // OpenCascade, a fresh instance for each batch of shapes
const file = await fcstd.read(bytes, { name: "Bracket.FCStd", load });
```

`import { fcstdSpec } from "@rodeo.build/fcstd/info"` gives what the format is (its extension, versions and `detect`) without loading the reader. A document this reader can't take (no Document.xml, a schema other than 2 to 4, no shown shape) throws with the reason.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| FreeCAD 0.19 to 1.1 |  | partly | — | read by Rodeo's own reader (@rodeo.build/fcstd) as FreeCAD shows it: visible objects, their labels, colours, transparency and groups; FreeCAD 1.0's appearances; assemblies posed by their links; schema 4 on FreeCAD's own examples from 0.19 to 1.1. Links to other files, sketches and drawing pages are not drawn |
<!-- versions:end -->

This package reads; FreeCAD documents are not written.

What is known of the format part by part, and what is still unknown: [docs/formats/fcstd.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/fcstd.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/fcstd](https://github.com/rodeobuild/rodeo/tree/main/web/packages/fcstd).
