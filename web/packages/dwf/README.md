# @rodeo.build/dwf

Reads Autodesk DWF and DWFx sheets: a DWF 6 file (its header, then a ZIP package whose W2D streams hold each 2D sheet's linework, text, fills and colours) and a DWFx file (an Open Packaging ZIP whose pages are XPS FixedPages). Each sheet becomes a layout of the drawing. It reads into the same `DxfDrawing` [@rodeo.build/dxf](../dxf) gives for a DXF file, so a program takes either the same way. The 3D sections are counted, not read.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { dwf } from "@rodeo.build/dwf";

if (dwf.detect(bytes)) {
  const drawing = dwf.read(bytes, { name: "sheets.dwf" });
  console.log(drawing.entities.length, drawing.meshes.length);
}
```

`import { dwfSpec } from "@rodeo.build/dwf/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader. `detect` tells a DWF 6 file by its header; a DWFx file is a ZIP like any other, so it is told apart by its extension. The modules (`@rodeo.build/dwf/read`, `/dwfW2d` and the rest) are open for the editor and the checks.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| DWF 6 | `(DWF V06.00) then a ZIP package` | partly | — | each 2D sheet (ePlot section, W2D stream) as a sheet layer: lines, polylines, circles, ellipses, fills, text, colours and layers; 6.00 and 6.20 files read; 3D sections (W3D, HSF), compressed W2D blocks and indexed colour maps not read; DWF 5.5 and older (text DWF) refused by version |
| DWFx | `OPC ZIP with XPS FixedPages` | partly | — | each sheet's XPS paths, glyphs and canvases as a sheet layer; embedded fonts drawn in the default font, image brushes and gradients left out; a 3D-only DWFx refused |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/dwf.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/dwf.md).

## Licence

AGPL-3.0-only (LICENSE), unlike most of Rodeo's format packages, which are MIT OR Apache-2.0: it follows the reading of dwf-viewer, which is AGPL-3.0 (NOTICES.md). The code is in [web/packages/dwf](https://github.com/rodeobuild/rodeo/tree/main/web/packages/dwf).
