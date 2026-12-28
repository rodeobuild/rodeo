# @rodeo.build/collada

Reads and writes Collada, the Khronos interchange format for 3D scenes (.dae, and .zae, a zip of one), and Google Earth's .kmz models: meshes with their materials, colours, transparency, pictures, groups and instances. It writes Collada 1.4.1 or 1.5.0 from a drawing's 3D, every layer.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { collada } from "@rodeo.build/collada";

if (collada.detect(bytes)) {
  const file = collada.read(bytes, { name: "model.dae", files: pictures });
  for (const part of file.parts) console.log(part.name, part.starts.length - 1, part.color);
}
const out = collada.write(doc, { version: "1.5.0" }); // a Collada package of the drawing's 3D (VwxDocument, every layer)
```

`import { colladaSpec } from "@rodeo.build/collada/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Collada 1.4.0 | `version="1.4.0"` | partly | — | assimp's three 1.4.0 files read with their own triangle counts; two of them write decimal commas, read as points |
| Collada 1.4.1 | `version="1.4.1"` | yes | partly | SketchUp and Blender read it; names with spaces or symbols break this schema's rule for names |
| Collada 1.5.0 | `version="1.5.0"` | partly | yes | Rodeo's own 1.5.0 files read back; the outside files tried held no scene |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/dae.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/dae.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/collada](https://github.com/rodeobuild/rodeo/tree/main/web/packages/collada).
