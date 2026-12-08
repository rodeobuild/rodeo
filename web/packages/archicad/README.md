# @rodeo.build/archicad

Reads Archicad's project files, .pln, .pla and .tpl from Archicad 17 on: stories, walls, slabs, roofs, beams, columns, stairs, railings, openings, meshes, morphs, zones, cameras, drafting and the library parts placed in the building. A library part's GDL script runs through the GDL interpreter in `src/gdl`, which draws the part's doors, windows, objects, stairs and railings as Archicad does. The result is a building model (`ArchicadModel`, the drawing model's building types from [@rodeo.build/vwx](../vwx)), which a program makes a drawing from. Read only: no version is written. No DOM and no Node APIs in the code, so it runs in a browser, a worker, Node, Deno or Bun.

One of [Rodeo](https://rodeo.build)'s format packages. Its code imports [@rodeo.build/vwx](../vwx) for the drawing model, [@rodeo.build/dxf](../dxf) for hatch strokes, and [@rodeo.build/format](../format) for the contract; its earcut and polygon-clipping are npm modules.

## Use

```js
import { archicad } from "@rodeo.build/archicad";

if (archicad.detect(bytes)) {
  const model = await archicad.read(bytes, { name: "project.pln" });
  console.log(model.name, model.drawing.length, model.skipped);
}
```

`archicad.read` gives the building model from the file's bytes; `readArchicadModel(read, size, name, progress)` takes the file by ranges instead, and `paletteOf(session)` picks a drawing's colour for an Archicad pen's. `import { archicadSpec } from "@rodeo.build/archicad/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader. The modules are open (`@rodeo.build/archicad/building`, `/read`, `/gdl/host`…), since the editor imports several of them by name.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Archicad 8 |  | — | — |  |
| Archicad 9 |  | — | — |  |
| Archicad 10 |  | — | — |  |
| Archicad 11 |  | — | — |  |
| Archicad 12 |  | — | — |  |
| Archicad 13 |  | — | — |  |
| Archicad 14 |  | — | — |  |
| Archicad 15 |  | — | — |  |
| Archicad 16 |  | — | — |  |
| Archicad 17 |  | untested | — |  |
| Archicad 18 |  | untested | — |  |
| Archicad 19 |  | untested | — |  |
| Archicad 20 |  | untested | — |  |
| Archicad 21 |  | partly | — | one public file tried: its stories, layers, walls, slabs, columns, objects (33 placed with their library parts, and its 20 stair treads and risers placed as a flight, though not drawn) and two doors come in; its two doors' width and height agree with their own parameters (0.9 and 2.1 m); its four curtain walls come in with their frames, panels and segments (2026-12-08: 92 of the file's 104 frames belong to them, and their boxes lie on the walls' reference lines), drawn as frames and glass; its mesh, roofs and windows are not read yet, its stair is not drawn, and its parameter lists now read with their own layout |
| Archicad 22 |  | untested | — |  |
| Archicad 23 |  | untested | — |  |
| Archicad 24 |  | untested | — |  |
| Archicad 25 |  | yes | — |  |
| Archicad 26 |  | yes | — | two public projects saved by 26 open whole (the walls, slabs, doors and windows, texts, dimensions, lines and polylines of the DEMO project of Packt's Archicad book); they hold no arcs, splines or fills, which are read as 26's lines are |
| Archicad 27 |  | yes | — |  |
| Archicad 28 |  | yes | — | Graphisoft Japan's public 28 sample opens whole: every wall, slab, roof, beam, column, stair, railing and zone |
| Archicad 29 |  | yes | — |  |
| Archicad 30 |  | partly | — | Graphisoft's Austrian and German demo projects read whole under Node (the Austrian one: 256 walls, 93 slabs, 58 roofs, 12 meshes, 45 morphs). Their walls keep no footprint of their own: 73 Austrian walls keep it in a separate object, which is read; the others are drawn from their reference lines. Both close the test browser's page while opening, as the 301 MB Japanese 28 sample does |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/pln.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/pln.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/archicad](https://github.com/rodeobuild/rodeo/tree/main/web/packages/archicad).
