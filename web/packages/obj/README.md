# @rodeo.build/obj

Reads and writes Wavefront OBJ: faces, lines and points with their materials (.mtl), colours (per vertex too), textures and texture coordinates, and free-form curves and surfaces (B-spline, Bezier and their rational forms, trimmed), from the text or from a zip of the .obj with its .mtl and pictures.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { obj } from "@rodeo.build/obj";

const model = obj.read(bytes, { name: "chair.obj", files }); // files: a Map of the .mtl and pictures picked with it, by baseKey(name)
for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
```

`import { objSpec } from "@rodeo.build/obj/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| OBJ |  | yes | partly | the format has one version; a textured drawing exports as a zip of the .obj, its .mtl and pictures, which Blender and Rodeo read back with the textures |
<!-- versions:end -->

The writer takes the drawing (a `VwxDocument` from [@rodeo.build/vwx](../vwx)): `exportObj` and `exportObjParts` give the text (the parts join to it), `exportObjFile` gives the text, or when a mesh is textured a zip of the .obj with its .mtl and pictures, and `obj.write(doc)` gives the same bytes for every layer.

What is known of the format part by part, and what is still unknown: [docs/formats/obj.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/obj.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/obj](https://github.com/rodeobuild/rodeo/tree/main/web/packages/obj).
