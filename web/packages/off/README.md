# @rodeo.build/off

Reads OFF polygon meshes, the format of Geomview and of the Princeton and ModelNet shape benchmarks: OFF, COFF, NOFF, STOFF and 4OFF, convex and concave faces, and face colours.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { off } from "@rodeo.build/off";

if (off.detect(bytes)) {
  const model = off.read(bytes, { name: "chair.off", files }); // files: a Map of the pictures picked with it, by baseKey(name)
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { offSpec } from "@rodeo.build/off/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| OFF, COFF, NOFF, STOFF, 4OFF | `OFF header word, with C, N, ST or 4 before it` | yes | — | positions and faces (concave ones too), face colours; normals and texture coordinates are passed over; public test files read |
| n-dimensional OFF | `nOFF header word` | — | — | refused: only three-dimensional OFF is read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/off.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/off.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/off](https://github.com/rodeobuild/rodeo/tree/main/web/packages/off).
