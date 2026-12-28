# @rodeo.build/usd

Reads and writes USD, Pixar's Universal Scene Description: a text layer (.usda), a binary one (.usdc, its "crate"), and a .usdz package, a zip of a layer and the images it names. It reads all four, and writes a .usdz package of a drawing's 3D.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshFile` (for a 3D file: [@rodeo.build/vwx](../vwx)'s mesh file, built on [@rodeo.build/format](../format)'s `MeshModel`): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { usd } from "@rodeo.build/usd";

if (usd.detect(bytes)) {
  const file = usd.read(bytes, { name: "scene.usdz" });
  for (const part of file.parts) console.log(part.name, part.starts.length - 1, part.color);
}
const out = usd.write(doc, { title: "Site" }); // a .usdz package of the drawing's 3D (VwxDocument, every layer)
```

`import { usdSpec } from "@rodeo.build/usd/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| USD text (usda 1.0) | `#usda 1.0` | yes | — |  |
| USD binary (crate 0.4 to 0.16) | `PXR-USDC` | yes | — | USD 25.02 and 26.11 write a file in each crate version from 0.4.0 to 0.16.0, and each reads |
| USDZ package |  | yes | partly |  |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/usdz.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/usdz.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/usd](https://github.com/rodeobuild/rodeo/tree/main/web/packages/usd).
