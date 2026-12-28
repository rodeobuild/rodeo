# @rodeo.build/vrml

Reads VRML 1.0, VRML97 and X3D (as XML and in the classic text encoding), gzipped or not: each shape placed through the transforms above it, with its colour, texture, lines and points; PROTO bodies are expanded, and textures and Inline files are read when they are given with the scene.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { vrml } from "@rodeo.build/vrml";

if (vrml.detect(bytes)) {
  const model = vrml.read(bytes, { name: "scene.wrl", files }); // files: a Map of the textures and Inline files picked with it, by baseKey(name)
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { vrmlSpec } from "@rodeo.build/vrml/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| VRML 1.0 | `#VRML V1.0` | partly | — | 12 of 13 public scenes draw (faces, lines or points); an Inline reads the file picked with it; text left out |
| VRML 97 (2.0) | `#VRML V2.0` | partly | — | 3 of 3 public scenes; PROTO bodies expanded; textures and Inline files read when picked with the scene; ROUTEs left out |
| X3D 3.x | `version="3.x"` | partly | — | 19 of 23 public files draw, XML and classic (3 have no geometry); X3D binary refused |
| X3D 4.0 | `version="4.0"` | partly | — | 3 public solids read once their lower-case tags are capitalised (refused as written); no 4.0-only node seen |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/wrl.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/wrl.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/vrml](https://github.com/rodeobuild/rodeo/tree/main/web/packages/vrml).
