# @rodeo.build/directx

Reads DirectX .x meshes, text and binary (0302 and 0303): frames with their matrices, meshes, material colours and textures picked with the file.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { directx } from "@rodeo.build/directx";

if (directx.detect(bytes)) {
  const model = directx.read(bytes, { name: "tiger.x", files }); // files: a Map of the pictures picked with it, by baseKey(name)
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { directxSpec } from "@rodeo.build/directx/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| DirectX .x 0302 | `xof 0302txt / bin` | partly | — | text and binary: frames with their matrices, meshes, material colours and textures beside the file; animation and skinning are counted; compressed files (tzip, bzip) are refused |
| DirectX .x 0303 | `xof 0303txt / bin` | partly | — | as 0302; assimp's public test files read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/x.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/x.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/directx](https://github.com/rodeobuild/rodeo/tree/main/web/packages/directx).
