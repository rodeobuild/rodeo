# @rodeo.build/ms3d

Reads MilkShape 3D .ms3d models: groups with their materials' colours, transparency and textures (picked with the file).

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { ms3d } from "@rodeo.build/ms3d";

if (ms3d.detect(bytes)) {
  const model = ms3d.read(bytes, { name: "knight.ms3d", files }); // files: a Map of the pictures picked with it, by baseKey(name)
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { ms3dSpec } from "@rodeo.build/ms3d/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| MilkShape 3D version 3 | `MS3D000000, version 3` | untested | — | read by the version 4 layout; no public file to test on |
| MilkShape 3D version 4 | `MS3D000000, version 4` | yes | — | groups with their materials' colours, transparency and textures beside the file; joints and animation are counted; public test models read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/ms3d.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/ms3d.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/ms3d](https://github.com/rodeobuild/rodeo/tree/main/web/packages/ms3d).
