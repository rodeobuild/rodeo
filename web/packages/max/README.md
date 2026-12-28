# @rodeo.build/max

Reads 3ds Max scenes (.max, an OLE compound file): editable meshes and poly objects placed by their position, rotation and scale controllers, the primitives and spline shapes the reader decodes, and the material colours. Its release comes from the file's document summary. What the reader leaves out (modifiers, bevels, physical materials, lights and cameras) is counted, not guessed.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { max } from "@rodeo.build/max";

if (max.detect(bytes)) {
  const file = max.read(bytes, { name: "scene.max" });
  for (const part of file.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { maxSpec } from "@rodeo.build/max/info"` gives what the format is (its extension, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| 3ds Max 9 | `3ds max Version: 9.0 in the document summary` | partly | — | one public file read: its Line splines as polylines through their knots, placed by their nodes; Plane primitives, Bevel and Extrude left out and counted |
| 3ds Max 2012 | `3ds Max Version: 14.00` | partly | — | one public file read: a Text spline's outline; its Bevel left out and counted |
| 3ds Max 2013 to 2021 | `Version 15.00 to 23.00` | untested | — | no public file of these years tried |
| 3ds Max 2022 | `3ds Max Version: 24.00` | partly | — | one public file read: 43 Editable Poly objects placed by their Position/Rotation/Scale controllers, matching the author's render; Physical materials, modifiers, lights and cameras left out |
| 3ds Max 2023 and newer | `Version 25.00 and up` | untested | — | no public file tried |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/max.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/max.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). `max.wasm` carries the WHATWG Encoding Standard's GBK table under its BSD 3-Clause notice (NOTICES.md). The code is in [web/packages/max](https://github.com/rodeobuild/rodeo/tree/main/web/packages/max).
