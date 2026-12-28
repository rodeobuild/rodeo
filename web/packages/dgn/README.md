# @rodeo.build/dgn

Reads MicroStation design files, DGN: the V7 file of 1987 (its elements, parsed here) and the V8 family, from the 2004 Edition to CONNECT (an OLE compound file, read through [cadkit-wasm](https://github.com/TNYCL/cadkit), which loads only for a V8 file). Levels, colours, line styles, text, shapes, arcs and ellipses, B-spline curves and surfaces, meshes, shared cells and the saved views. It reads into the same `DxfDrawing` [@rodeo.build/dxf](../dxf) gives for a DXF file, so a program takes either the same way.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { dgn } from "@rodeo.build/dgn";

if (dgn.detect(bytes)) {
  const drawing = await dgn.read(bytes, { name: "plan.dgn" });
  console.log(drawing.entities.length, drawing.meshes.length);
}
```

`import { dgnSpec } from "@rodeo.build/dgn/info"` gives what the format is (its extension, versions and `detect`) without loading the reader. The modules (`@rodeo.build/dgn/read`, `/dgnV8` and the rest) are open for the editor and the checks. A V8 file is not told apart by `detect` (only a V7 file's first element is), so a V8 file is read by its extension or by `isDgnV8`.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| MicroStation V7 |  | partly | — | 2D and 3D linework, shapes and text; GDAL's sample files and built files |
| MicroStation V8 2004 Edition | `revision 5 (Dgn~H byte 280)` | partly | — | read through cadkit-wasm 0.5.8 and the DXF reader: levels, colours, line styles, text and cells in plan; 3D elements flat, level colours not kept; public files at revision 5 from MicroStation 8.1 and Teigha DGN, none checked against MicroStation |
| MicroStation V8 XM Edition | `revision 9` | partly | — | as V8 2004; one public file (MicroStation 8.9.3) |
| MicroStation V8i | `revisions 102 to 104` | partly | — | as V8 2004; five public files (MicroStation 8.11.5 to 8.11.9), sheets sized by their limits |
| MicroStation CONNECT Edition | `revision 202` | partly | — | as V8 2004; four public files (MicroStation 10.17, OpenBridge and OpenRoads 10.12) |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/dgn.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/dgn.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/dgn](https://github.com/rodeobuild/rodeo/tree/main/web/packages/dgn).
