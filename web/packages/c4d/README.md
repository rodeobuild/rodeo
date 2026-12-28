# @rodeo.build/c4d

Reads Cinema 4D scenes (.c4d): polygon objects, and the cubes, spheres, cylinders, cones, tori and planes built from their settings, with the colours of their materials. Parts come out in centimetres, y up, as the drawing's import expects. A file it cannot walk, or that holds neither polygons nor primitives, is refused naming its release.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { c4d } from "@rodeo.build/c4d";

if (c4d.detect(bytes)) {
  const file = c4d.read(bytes, { name: "scene.c4d" });
  for (const part of file.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { c4dSpec } from "@rodeo.build/c4d/info"` gives what the format is (its extension, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Cinema 4D R12 | `QC4DC4D6, release 12xxx, level byte 01` | partly | — | public SDK scenes: polygon objects, and cubes, spheres, cylinders, cones, tori and planes built from their settings |
| Cinema 4D R13 to R19 | `release 13xxx to 19xxx, level byte 02` | partly | — | as R12; some R13 and R14 scenes hold array types not decoded yet and are refused naming their release |
| Cinema 4D R20 to R26 and S22 to S26 | `release 20xxx to 26xxx` | partly | — | as R12; one R23 scene is refused on an array type not decoded yet |
| Cinema 4D 2023 to 2026 | `release year × 1000 + build (2026201)` | partly | — | a public 2026 scene's polygon objects read (1,536 triangles); 2025 primitives read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/c4d.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/c4d.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/c4d](https://github.com/rodeobuild/rodeo/tree/main/web/packages/c4d).
