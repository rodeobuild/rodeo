# @rodeo.build/dwg

Reads AutoCAD DWG, the drawing file of AutoCAD and its clones, from Release 9 to 2018: layers, blocks and their inserts with attributes, xrefs, lines, arcs, splines, polylines, hatches, text, dimensions, viewports, ACIS bodies and the proxy graphics of objects the reader does not know. It reads into the same `DxfDrawing` [@rodeo.build/dxf](../dxf) gives for a DXF file, so a program takes either the same way. The DWG writer that makes AutoCAD 2000 files is in the package too (`exportDwg`, `dwgFromDxf`), but Rodeo does not offer it yet, and the spec names no version it writes.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { dwg } from "@rodeo.build/dwg";

if (dwg.detect(bytes)) {
  const drawing = dwg.read(bytes, { name: "plan.dwg" });
  console.log(drawing.entities.length, drawing.meshes.length);
}
```

`import { dwgSpec } from "@rodeo.build/dwg/info"` gives what the format is (its extension, versions and `detect`) without loading the reader. The modules (`@rodeo.build/dwg/read`, `/write` and the rest) are open for the editor and the checks.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| AutoCAD 1.0 | `MC0.0` | — | — |  |
| AutoCAD 1.2 | `AC1.2` | — | — |  |
| AutoCAD 1.4 | `AC1.40` | partly | — | matches its LibreDWG text dump by type, order and coordinates; layers, header variables and one FFFF record not read |
| AutoCAD 2.0 | `AC1.50` | — | — |  |
| AutoCAD 2.10 | `AC2.10` | partly | — | matches its DXF twins; REPEAT arrays not expanded, and the 130-byte text style's font not checked |
| AutoCAD 2.5 | `AC1002` | partly | — | read as 2.6 is; no public file seen, so only a file built in the check |
| AutoCAD 2.6 | `AC1003` | partly | — | matches its DXF twin; dimensions other than aligned are not read |
| AutoCAD Release 9 | `AC1004` | partly | — | entities.dwg matches its DXF twin in full (its JUMP record is the second polyline's header); text styles read; dimensions read as 2.6's are; views and most header variables not read |
| AutoCAD Release 10 | `AC1006` | partly | — | entities.dwg matches its DXF twin in full (its JUMP record is the second polyline's header); text styles read; dimensions read as 2.6's are; views and most header variables not read |
| AutoCAD Release 11 and 12 | `AC1009` | partly | — | matches its DXF twin object for object; text styles read; dimensions read as 2.6's are; views and most header variables not read |
| AutoCAD Release 13 | `AC1012` | yes | — |  |
| AutoCAD Release 14 | `AC1014` | yes | — |  |
| AutoCAD 2000 to 2002 | `AC1015` | yes | — |  |
| AutoCAD 2004 to 2006 | `AC1018` | yes | — |  |
| AutoCAD 2007 to 2009 | `AC1021` | yes | — |  |
| AutoCAD 2010 to 2012 | `AC1024` | yes | — |  |
| AutoCAD 2013 to 2017 | `AC1027` | yes | — |  |
| AutoCAD 2018 and newer | `AC1032` | yes | — |  |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/dwg.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/dwg.md).

## Licence

AGPL-3.0-only (LICENSE), unlike most of Rodeo's format packages, which are MIT OR Apache-2.0: its reading of R12 and earlier, and some field orders, follow LibreDWG, which is GPL-3.0-or-later (NOTICES.md). The code is in [web/packages/dwg](https://github.com/rodeobuild/rodeo/tree/main/web/packages/dwg).
