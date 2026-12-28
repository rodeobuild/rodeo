# @rodeo.build/dxf

Reads and writes AutoCAD DXF, the drawing interchange file of every AutoCAD release from 1.0 to 2018 (ASCII and binary): layers, blocks and their inserts with attributes, xrefs, clipped inserts, lines, arcs, splines, polylines with bulges, hatches with their patterns and gradients, text in its own fonts (including JOHAB and other code pages), dimensions, pictures and OLE pictures, thick and 3D solids, lights, paper layouts and the proxy graphics of DWG objects. The writer makes ASCII DXF from a Rodeo drawing in Release 12, 2000, 2004, 2007, 2010, 2013 or 2018, as the versions table says.

One of [Rodeo](https://rodeo.build)'s format packages. It reads into `DxfDrawing`, the file's own objects in its own units, and writes from a Vectorworks-style document (`VwxDocument` from [@rodeo.build/vwx](../vwx)). Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { dxf } from "@rodeo.build/dxf";

if (dxf.detect(bytes)) {
  const drawing = dxf.read(bytes, { name: "plan.dxf" });
  console.log(drawing.entities.length, drawing.meshes.length);
}
const text = dxf.write(doc, { version: "2018" }); // the DXF bytes of a VwxDocument
```

`import { dxfSpec } from "@rodeo.build/dxf/info"` gives what the format is (its extension, versions and `detect`) without loading the reader. The modules (`@rodeo.build/dxf/read`, `/write`, `/dwgProxy` and the rest) are open for the editor and the other readers that share their code.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| AutoCAD 1.0 | `MC0.0` | — | — |  |
| AutoCAD 1.2 | `AC1.2` | — | — |  |
| AutoCAD 1.4 | `AC1.40` | — | — | the one file tried isn't in group codes, the layout every later DXF has |
| AutoCAD 2.0 | `AC1.50` | untested | — | no file seen |
| AutoCAD 2.10 | `AC2.10` | partly | — | its REPEAT arrays come in as their first item |
| AutoCAD 2.5 | `AC1002` | untested | — | no file seen |
| AutoCAD 2.6 | `AC1003` | yes | — |  |
| AutoCAD Release 9 | `AC1004` | yes | — |  |
| AutoCAD Release 10 | `AC1006` | yes | — |  |
| AutoCAD Release 11 and 12 | `AC1009` | yes | partly | text beyond ASCII is written as UTF-8, which Release 12 readers show wrongly |
| AutoCAD Release 13 | `AC1012` | yes | — |  |
| AutoCAD Release 14 | `AC1014` | yes | — |  |
| AutoCAD 2000 to 2002 | `AC1015` | yes | yes |  |
| AutoCAD 2004 to 2006 | `AC1018` | yes | yes |  |
| AutoCAD 2007 to 2009 | `AC1021` | yes | yes |  |
| AutoCAD 2010 to 2012 | `AC1024` | yes | yes |  |
| AutoCAD 2013 to 2017 | `AC1027` | yes | yes |  |
| AutoCAD 2018 and newer | `AC1032` | yes | yes |  |
| Binary DXF (Release 10 on) | `AutoCAD Binary DXF` | yes | — | read as its ASCII twin reads; Rodeo writes ASCII |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/dxf.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/dxf.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/dxf](https://github.com/rodeobuild/rodeo/tree/main/web/packages/dxf).
