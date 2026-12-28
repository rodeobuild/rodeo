# @rodeo.build/3mf

Reads and writes 3MF, the 3D Manufacturing Format of the 3MF Consortium that slicers and printers use: objects and components placed by the build items, vertex, triangle and base-material colours, textures, and beam lattices (as struts). It writes core 1.x in millimetres, with base-material colours and materials-extension textures, from a `Model3D`.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { threemf } from "@rodeo.build/3mf";

if (threemf.detect(bytes)) {
  const model = threemf.read(bytes);
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
const out = threemf.write(scene); // a 3MF package from a Model3D
```

`import { threemfSpec } from "@rodeo.build/3mf/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| 3MF core 1.x |  | yes | yes | colours, base materials, textures and beam lattices (as struts with sphere or half-sphere caps); sliced objects are drawn from their meshes; all 23 3MF Consortium samples read. Written as core 1.x in millimetres with base-material colours and materials-extension textures; all 23 samples written back read in lib3mf (the consortium's reader) with the same triangles |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/3mf.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/3mf.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/3mf](https://github.com/rodeobuild/rodeo/tree/main/web/packages/3mf).
