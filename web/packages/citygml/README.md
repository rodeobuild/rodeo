# @rodeo.build/citygml

Reads CityGML city models, versions 1.0, 2.0 and 3.0: each city object's boundary surfaces become one part per surface kind (a wall, roof or ground), in metres (feet when the CRS says so), coloured by their appearances, with implicit geometry placed, TIN reliefs, points and lines; a model far from the origin keeps its coordinates and names the offset. It also exports the helpers @rodeo.build/cityjson shares with it.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { citygml } from "@rodeo.build/citygml";

if (citygml.detect(bytes)) {
  const model = citygml.read(bytes);
  for (const part of model.parts) console.log(part.name, part.tag, part.starts.length - 1);
}
```

`import { citygmlSpec } from "@rodeo.build/citygml/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| CityGML 1.0 | `citygml/1.0` | partly | — | four public files: buildings LoD1 and LoD2, relief; textures counted |
| CityGML 2.0 | `citygml/2.0` | partly | — | six public files, LoD2 to LoD4 and an ADE; library implicit geometry counted |
| CityGML 3.0 | `citygml/3.0` | partly | — | five public files; classes past buildings unchecked |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/citygml.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/citygml.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/citygml](https://github.com/rodeobuild/rodeo/tree/main/web/packages/citygml).
