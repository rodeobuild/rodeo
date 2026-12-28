# @rodeo.build/vox

Reads MagicaVoxel .vox models, versions 150 and 200, as meshes: each model's voxels with their palette colours, placed by the scene graph, with hidden objects and layers left out.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { vox } from "@rodeo.build/vox";

if (vox.detect(bytes)) {
  const model = vox.read(bytes, { name: "castle.vox", files }); // files: a Map of the pictures picked with it, by baseKey(name)
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { voxSpec } from "@rodeo.build/vox/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| MagicaVoxel 0.98 to 0.99.6 | `VOX then int32 150` | yes | — | models with their palette colours, placed by the scene graph when there is one; hidden objects and layers left out; materials other than diffuse drawn as their colours; public models read |
| MagicaVoxel 0.99.7 on | `VOX then int32 200` | yes | — | as 150; a public 200 file reads |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/vox.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/vox.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/vox](https://github.com/rodeobuild/rodeo/tree/main/web/packages/vox).
