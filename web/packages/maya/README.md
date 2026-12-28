# @rodeo.build/maya

Reads Autodesk Maya scenes in both forms: Maya ASCII (.ma) and Maya Binary (.mb, 32-bit FOR4 and 64-bit FOR8 groups). Polygon meshes and the primitives (polyCube, polySphere, polyCylinder, polyCone, polyPlane, polyTorus) come out with their transforms, pivots, instances and shading-group colours. Other modelling history, NURBS, deformers and textures are left out and counted.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { maya } from "@rodeo.build/maya";

if (maya.detect(bytes)) {
  const file = maya.read(bytes, { name: "scene.mb" });
  for (const part of file.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { mayaSpec } from "@rodeo.build/maya/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Maya ASCII (.ma) | `//Maya ASCII <year> scene` | partly | — | public files from Maya 2009, 2012, 2015 to 2019 and 2022 to 2024 read: meshes kept as data, polyCube, polySphere, polyCylinder, polyCone, polyPlane and polyTorus with their tweaks, transforms with pivots, rotate order and instances, shading-group colours; meshes made by other modelling history, NURBS, deformers and textures left out and counted |
| Maya binary, 32-bit (FOR4, to 2013) | `FOR4 group of form Maya` | partly | — | one public Maya 8.0 file read (a polyCube): the same scene model as .ma |
| Maya binary, 64-bit (FOR8, 2014 on) | `FOR8 group of form Maya` | untested | — | read on a file the check builds; no public 2014 or later binary file found |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/mb.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/mb.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/maya](https://github.com/rodeobuild/rodeo/tree/main/web/packages/maya).
