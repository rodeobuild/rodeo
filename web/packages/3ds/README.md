# @rodeo.build/3ds

Reads and writes 3D Studio (.3ds) files: meshes with their materials, colours, transparency and pictures, named cameras as views, and the master scale reported (not applied). It writes mesh version 3 from a drawing's 3D, every layer.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { threeds } from "@rodeo.build/3ds";

if (threeds.detect(bytes)) {
  const file = threeds.read(bytes, { name: "model.3ds" });
  for (const part of file.parts) console.log(part.name, part.starts.length - 1, part.color);
}
const out = threeds.write(doc); // a 3DS file of the drawing's 3D (VwxDocument, every layer)
```

`import { threedsSpec } from "@rodeo.build/3ds/info"` gives what the format is (its extension, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| 3DS (mesh version 3) | `M3D version 3` | yes | partly | materials' colours, transparency and pictures (picked or dropped with the file); the master scale is reported, not applied; 9 of 9 public assimp files read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/3ds.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/3ds.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/3ds](https://github.com/rodeobuild/rodeo/tree/main/web/packages/3ds).
