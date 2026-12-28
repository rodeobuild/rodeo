# @rodeo.build/hpgl

Reads HP-GL and HP-GL/2 plot files, the plotter language of Hewlett-Packard (a `.plt`, `.hpgl`, `.hpg` or `.hgl` file, and the HP-GL/2 part of a PCL file): pen moves, PE encoded polylines, circles, arcs, labels and fills. Each pen becomes a layer, its width and colour from the pen's settings. It reads into the same `DxfDrawing` [@rodeo.build/dxf](../dxf) gives for a DXF file, in plotter units (1/40 mm), so a program takes either the same way. There is no writer.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { hpgl } from "@rodeo.build/hpgl";

if (hpgl.detect(bytes)) {
  const drawing = hpgl.read(bytes, { name: "plot.plt" });
  console.log(drawing.entities.length, drawing.meshes.length);
}
```

`import { hpglSpec } from "@rodeo.build/hpgl/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader. `detect` tells a file by a leading `IN;` or a PCL escape; other plot files are told apart by their extension. The modules (`@rodeo.build/hpgl/read`) are open for the editor and the checks.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| HP-GL | `IN;` | partly | — | pen moves, PE encoded polylines, circles, arcs, labels and fills (solid), each pen a class; 23 public files read |
| HP-GL/2 | `ESC%-1B or BP` | partly | — | the HP-GL/2 part of a PCL file too; pen widths and colours; hatch fills are drawn solid; 11 public files read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/hpgl.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/hpgl.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/hpgl](https://github.com/rodeobuild/rodeo/tree/main/web/packages/hpgl).
