# @rodeo.build/obj

Reads Wavefront OBJ: faces, lines and points with their materials (.mtl), colours (per vertex too), textures and texture coordinates, and free-form curves and surfaces (B-spline, Bezier and their rational forms, trimmed), from the text or from a zip of the .obj with its .mtl and pictures.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { obj } from "@rodeo.build/obj";

const model = obj.read(bytes, { name: "chair.obj", files }); // files: a Map of the .mtl and pictures picked with it, by baseKey(name)
for (const part of model.parts) console.log(part.name, part.faces.length, part.color);
```

`import { objSpec } from "@rodeo.build/obj/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| OBJ |  | yes | — | the format has one version; materials, colours, textures, lines, points and free-form curves and surfaces are read, from the text or a zip of it with its .mtl and pictures |
<!-- versions:end -->

This package reads; Rodeo writes the format from its own drawing, and that writer is not in the package yet.

What is known of the format part by part, and what is still unknown: [docs/formats/obj.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/obj.md).

## Licence

AGPL-3.0-only, as Rodeo. The code is in [web/packages/obj](https://github.com/rodeobuild/rodeo/tree/main/web/packages/obj).
