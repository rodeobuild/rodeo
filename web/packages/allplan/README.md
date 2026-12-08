# @rodeo.build/allplan

Reads Allplan drawing files (.ndw, the German "Teilbild"): the 3D bodies of one drawing with their names and element types (walls, slabs, columns, beams, foundations, stairs), macros such as furniture, windows, doors and railings placed as symbols, 2D lines, arcs and texts. It gives a `MeshFile` tree in millimetres, z up, so drawings of one project line up. The colour table of a project's `animation.cfg` is read on request.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format) (a drawing gives the `MeshFile` of [@rodeo.build/vwx](../vwx)). Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { allplan } from "@rodeo.build/allplan";

if (allplan.detect(bytes)) {
  const file = allplan.read(bytes);
  console.log(file.tree?.top.parts.length);
}
```

`import { allplanSpec } from "@rodeo.build/allplan/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

Read only: Allplan drawing files are not written.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Allplan drawing file, format 2 | `52 02 02 00` | untested | — | 3D bodies, macros and 2D lines; read as the Open BIM Suite's specification describes, checked only on files built from it |
| Allplan 2027 | `52 02 03 00` | partly | — | 3D bodies, macros, 2D lines, arcs and texts; hatchings, colours and layouts are left out; checked on Allplan's public 2027 template project (all 448 drawings read, 52 with something to draw) |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/ndw.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/ndw.md).

## Licence

AGPL-3.0-only, as Rodeo. The reader is a TypeScript port of the Allplan reader of the OpenAEC Foundation's Open BIM Suite (LGPL-3.0-or-later); its notice is in [web/public/licences/open-bim-suite.txt](https://github.com/rodeobuild/rodeo/blob/main/web/public/licences/open-bim-suite.txt). The code is in [web/packages/allplan](https://github.com/rodeobuild/rodeo/tree/main/web/packages/allplan).
