# @rodeo.build/ac3d

Reads AC3D .ac models (AC3Db), the format of Inivis AC3D and FlightGear: objects placed by their tree, surfaces with their materials' colours and transparency, and textures picked with the file.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { ac3d } from "@rodeo.build/ac3d";

if (ac3d.detect(bytes)) {
  const model = ac3d.read(bytes, { name: "plane.ac", files }); // files: a Map of the pictures picked with it, by baseKey(name)
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { ac3dSpec } from "@rodeo.build/ac3d/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| AC3D (AC3Db) | `AC3Db` | yes | — | objects with their placing, surfaces with their materials' colours and transparency, and textures beside the file; lines and lights are counted; UTF-8 and UTF-16 files too; assimp's public test files read |
| AC3D (AC3Dc and later) | `AC3Dc, AC3Dd …` | — | — | refused naming the version; no public file to test on |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/ac.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/ac.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/ac3d](https://github.com/rodeobuild/rodeo/tree/main/web/packages/ac3d).
