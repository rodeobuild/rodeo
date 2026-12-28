# @rodeo.build/amf

Reads AMF files, the Additive Manufacturing File Format of ISO/ASTM 52915, plain or zipped: objects, volumes, vertex, volume and material colours, and constellations placing objects.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { amf } from "@rodeo.build/amf";

if (amf.detect(bytes)) {
  const model = amf.read(bytes, { name: "bracket.amf", files }); // files: a Map of the pictures picked with it, by baseKey(name)
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { amfSpec } from "@rodeo.build/amf/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| AMF 1.1 | `<amf` | partly | — | 11 assimp files and Slic3r's read, zipped or plain; textures and curved triangles left out |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/amf.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/amf.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/amf](https://github.com/rodeobuild/rodeo/tree/main/web/packages/amf).
