# @rodeo.build/stl

Reads and writes STL, the triangle file of 3D printing and most CAD and scanning tools, binary or ASCII: a part per ASCII solid, the binary file's facets in parts by colour (VisCAM and SolidView face colours, the Materialise COLOR= header). Damaged and NaN facets are counted, and a stored normal against the winding is noted.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { stl } from "@rodeo.build/stl";

if (stl.detect(bytes)) {
  const model = stl.read(bytes, { name: "bracket" });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { stlSpec } from "@rodeo.build/stl/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| STL text | `solid` | yes | yes | several solids in one file; 8 of 8 public assimp files read |
| STL binary |  | yes | yes | VisCAM and SolidView face colours and the Materialise COLOR= header are read; damaged and NaN facets are counted |
<!-- versions:end -->

The writer takes the drawing (a `VwxDocument` from [@rodeo.build/vwx](../vwx)): `stl.write(doc)` gives the binary file, and `stl.write(doc, { version: "ascii" })` the text, with every layer's 3D model in millimetres, z up. `exportStlBinary`, `exportStlAscii` and `exportStlAsciiParts` take the meshes that `stlMeshes` picks from the drawing.

What is known of the format part by part, and what is still unknown: [docs/formats/stl.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/stl.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/stl](https://github.com/rodeobuild/rodeo/tree/main/web/packages/stl).
