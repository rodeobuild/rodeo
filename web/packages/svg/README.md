# @rodeo.build/svg

Reads and writes SVG, the W3C's Scalable Vector Graphics (`.svg`, and gzipped `.svgz`): the reader gives the shapes, paths, text and pictures of an SVG as a drawing, and the writer makes SVG text from a drawing's layers, in world millimetres.

One of [Rodeo](https://rodeo.build)'s format packages. The reader gives a [DXF](../dxf) drawing (`DxfDrawing`), so an SVG draws the same way a DXF does: each fill becomes a fill of its rings, each outline a polyline or arc in its stroke colour, and each run of text a text shape. Clipping uses the region functions of [@rodeo.build/emf](../emf). The writer takes a [@rodeo.build/vwx](../vwx) document. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { svg } from "@rodeo.build/svg";

if (svg.detect(bytes)) {
  const drawing = svg.read(bytes, { name, files }); // DxfDrawing, with the pictures given in files
  const text = svg.write(doc, { layerIds: ["layer-id"] }); // SVG text of the layers, as bytes
}
```

`import { svgSpec } from "@rodeo.build/svg/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader or the writer.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| SVG 1.1 | `version="1.1"` | partly | partly | shapes, paths, text, use and symbols, style sheets and Inkscape or Illustrator layers; pictures are read when embedded or given beside the file, and the DOCTYPE's internal entities are expanded; a gradient is its middle colour; clips, masks and markers are not drawn |
| SVG 2 |  | partly | — | href is read, and written beside xlink:href; mesh gradients, paint-order and transform-origin are not |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/svg](https://github.com/rodeobuild/rodeo/tree/main/web/packages/svg).
