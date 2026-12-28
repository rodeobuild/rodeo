# @rodeo.build/houdini

Reads the geometry files SideFX's Houdini writes from version 13 on, as JSON text (.geo) or binary JSON (.bgeo), gzipped or not: points, run and Poly polygons, primitive groups, material names and Cd colours; open polygons come in as 3D lines. Volumes and packed primitives are counted. The classic PGEOMETRY and Bgeo formats are refused with what to do.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { houdini } from "@rodeo.build/houdini";

if (houdini.detect(bytes)) {
  const model = houdini.read(bytes, { name: "rock.bgeo" });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { houdiniSpec } from "@rodeo.build/houdini/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Houdini 12 and older | `PGEOMETRY or Bgeo` | — | — | the classic form: refused, save from Houdini 13 or later |
| Houdini 13.0 | `fileversion 13.0.x` | partly | — | public text and binary pairs: points, run and Poly polygons, primitive groups, material names and Cd colours; open polygons as 3D polylines; volumes and packed primitives counted |
| Houdini 14.0 | `fileversion 14.0.x` | partly | — | as 13.0 |
| Houdini 15.0 | `fileversion 15.0.x` | partly | — | as 13.0 |
| Houdini 15.5 | `fileversion 15.5.x` | partly | — | as 13.0 |
| Houdini 16.0 | `fileversion 16.0.x` | partly | — | Polygon_run, short token names and paged points in binary |
| Houdini 16.5 | `fileversion 16.5.x` | partly | — | as 16.0 |
| Houdini 17.5 and 18.0 | `fileversion 17.5.x, 18.0.x` | partly | — | public text files; no binary file to test |
| Houdini 19.0 and 19.5 | `fileversion 19.x` | partly | — | public text files; no binary file to test |
| Houdini 20 to 21 | `fileversion 20.x, 21.x` | untested | — | no public file with a licence found |
| Houdini 22.0 | `fileversion 22.0.x` | partly | — | public text files; dictionary and string-array attributes are not read |
| Blosc-compressed (.bgeo.sc) | `.sc` | — | — | refused: save as .bgeo or .bgeo.gz |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/houdini.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/houdini.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/houdini](https://github.com/rodeobuild/rodeo/tree/main/web/packages/houdini).
