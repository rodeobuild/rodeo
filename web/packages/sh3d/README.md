# @rodeo.build/sh3d

Reads Sweet Home 3D homes (.sh3d): walls with the doors and windows cut through them, rooms with their floors and ceilings, levels at their heights, and the furniture, doors, windows and lights with their models, which are OBJ, 3DS or Collada files in the home's zip.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { sh3d } from "@rodeo.build/sh3d";

if (sh3d.detect(bytes)) {
  const home = sh3d.read(bytes, { name: "home.sh3d" });
  for (const part of home.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { sh3dSpec } from "@rodeo.build/sh3d/info"` gives what the format is (its extension, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Sweet Home 3D before 5.3 | `no Home.xml entry (only the serialized Home)` | — | — | refused: open it in a current Sweet Home 3D, save it, then import that |
| Sweet Home 3D 5.3 to 6.x | `<home version='5300'> in Home.xml` | partly | — | six public example homes: walls, rooms with their floors and ceilings, levels, and furniture, doors, windows and lights with their models; dimensions, labels and polylines are counted |
| Sweet Home 3D 7.x | `<home version='7400'> in Home.xml` | partly | — | six public gallery homes: as 5.3, plus pieces' pitch, roll and colours; baseboards are counted |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/sh3d.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/sh3d.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/sh3d](https://github.com/rodeobuild/rodeo/tree/main/web/packages/sh3d).
