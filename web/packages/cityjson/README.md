# @rodeo.build/cityjson

Reads CityJSON, the JSON encoding of the CityGML city model, versions 1.0, 1.1 and 2.0, and CityJSONSeq (a header line, then one feature a line): each city object's highest level of detail as parts by surface kind, in metres, with textures. `readCityJson` also gives the counts of what the file holds.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { cityjson } from "@rodeo.build/cityjson";

if (cityjson.detect(bytes)) {
  const model = cityjson.read(bytes);
  for (const part of model.parts) console.log(part.name, part.tag, part.starts.length - 1);
}
```

`import { cityjsonSpec } from "@rodeo.build/cityjson/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| CityJSON 1.0 | `"version": "1.0"` | partly | — | 13 public files; each object's highest LoD, textures counted |
| CityJSON 1.1 | `"version": "1.1"` | partly | — | 14 public files, counts equal cjio's; textures counted |
| CityJSON 2.0 | `"version": "2.0"` | partly | — | 4 public files and a CityJSONSeq; textures counted |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/citygml.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/citygml.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/cityjson](https://github.com/rodeobuild/rodeo/tree/main/web/packages/cityjson).
