# @rodeo.build/ply

Reads and writes PLY polygon files, the format of Stanford's scans, 3D scanners, Blender, MeshLab and CloudCompare: ASCII and binary (either byte order), vertex and face colours, texture coordinates with the pictures picked with the file, lines, and point clouds.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { ply } from "@rodeo.build/ply";

if (ply.detect(bytes)) {
  const model = ply.read(bytes, { name: "scan.ply", files }); // files: a Map of the pictures picked with it, by baseKey(name)
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
const file = ply.write(scene, { version: "ascii" }); // Uint8Array: a PLY 1.0 file from a Model3D (binary when no version is given)
```

`import { plySpec } from "@rodeo.build/ply/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| PLY 1.0 text | `format ascii 1.0` | yes | yes |  |
| PLY 1.0 binary | `format binary_little_endian 1.0` | yes | yes |  |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/ply.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/ply.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/ply](https://github.com/rodeobuild/rodeo/tree/main/web/packages/ply).
