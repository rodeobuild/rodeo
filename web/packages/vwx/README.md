# @rodeo.build/vwx

Reads, edits and writes Vectorworks files: `.vwx` drawings from Vectorworks 2013 to 2027, `.sta` stationery, and MiniCAD 7 `.mcd`. A drawing opens as an `EditSession`: its document (`session.doc`) holds the layers, classes, symbols and resources, every object with its attributes, walls with their openings, worksheets with live formulas, record data, textures and 3D, and the session changes it with undo. It writes the drawing back as `.vwx` in its own year, or for an older one (2023 to 2026).

This is also the drawing model the rest of [Rodeo](https://rodeo.build)'s drawing formats read into and write from: Rodeo keeps every drawing as a Vectorworks document, so the DXF, DWG, PDF and other packages depend on this one for it. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { vwx } from "@rodeo.build/vwx";

if (vwx.detect(bytes)) {
  const session = vwx.read(bytes, { name: "plan.vwx" });
  for (const layer of session.doc.layers()) console.log(layer.name, session.doc.objects(layer.id).length);
  const for2024 = vwx.write(session, { version: "2024" });
}
```

`openVwx(bytes)` and `openVwxStream(source)` (a file read a slice at a time, however large) are the reader's own names. The model's modules can be imported one by one (`@rodeo.build/vwx/types`, `@rodeo.build/vwx/geometry`), as Rodeo's editor does. `import { vwxSpec } from "@rodeo.build/vwx/info"` gives what the format is (its extensions, years and `detect`) without loading the reader.

## Mesh booleans

`@rodeo.build/vwx/csg` adds, subtracts and intersects closed meshes and trims surfaces by them (`unionMeshes`, `subtractMeshes`, `intersectMeshes`, `trimmedMesh`), triangles as flat x, y, z numbers. In TypeScript it takes up to 300,000 triangles at a time. Hand it the package's `csg.wasm`, the same sums in Rust (built from `rust/csg`), and they run 4 to 6 times faster, in a third of the memory, with no limit, giving the same numbers:

```js
import { readFileSync } from "node:fs";
import { subtractMeshes, useCsgWasm } from "@rodeo.build/vwx/csg";

await useCsgWasm(readFileSync(new URL(import.meta.resolve("@rodeo.build/vwx/csg.wasm"))));
const cut = subtractMeshes(wall, [window]); // { triangles, edges }, or null past the limit
```

In a browser, fetch `csg.wasm` from where your bundler puts it and pass its bytes, or a compiled `WebAssembly.Module`. `useCsgWasm(null)` goes back to the TypeScript.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| MiniCAD 7 (.mcd) | `PRONOM 2082, then 0` | partly | — | the 2082 signature and the record stream are read (mcd.ts): each layer at its scale, lines, rectangles, ovals, polygons, texts, symbol definitions placed by their instances; arcs, polylines, rounded-rectangle radii and text sizes are not read |
| VectorWorks 8 (.mcd) |  | — | — |  |
| VectorWorks 9 (.mcd) |  | — | — |  |
| VectorWorks 10 (.mcd) |  | — | — |  |
| VectorWorks 11 (.mcd) |  | — | — |  |
| VectorWorks 12 and 12.5 (.mcd) |  | — | — |  |
| Vectorworks 2008 | `VW13` | — | — | the first .vwx |
| Vectorworks 2009 | `VW14` | — | — |  |
| Vectorworks 2010 | `VW15` | partly | — | 2D only; one file measured |
| Vectorworks 2011 | `VW16` | — | — |  |
| Vectorworks 2012 | `VW17` | — | — |  |
| Vectorworks 2013 | `VW18, format 175` | partly | — | 2D only; one file measured |
| Vectorworks 2014 | `VW19` | untested | — | no file seen; opens if it reads as 2013's or 2016's layout |
| Vectorworks 2015 | `VW20` | untested | — | no file seen |
| Vectorworks 2016 | `VW21, format 186` | partly | — | 2D, extrudes and sweeps |
| Vectorworks 2017 | `VW22, format 191` | partly | — | reads; record data, images, worksheets and textures are left out |
| Vectorworks 2018 | `VW23, format 195` | yes | — | public files Vectorworks exported for 2018 read; three files saved by 2018 (VW23.0.2) read as well, 2026-12-08 |
| Vectorworks 2019 | `VW24, format 199` | yes | — | a public file saved by Vectorworks 2019 reads |
| Vectorworks 2020 | `VW25` | untested | — | no file seen |
| Vectorworks 2021 | `VW26, format 210` | yes | — | a public file saved by Vectorworks 2021 reads |
| Vectorworks 2022 | `VW27, format 214` | yes | — |  |
| Vectorworks 2023 | `VW28, format 217` | yes | partly | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself |
| Vectorworks 2024 | `VW29, format 220` | yes | partly | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself |
| Vectorworks 2025 | `VW30, format 223` | yes | partly | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself |
| Vectorworks 2026 | `VW31, format 228` | yes | partly | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself |
| Vectorworks 2027 | `VW32, format 232` | yes | — |  |
<!-- versions:end -->

What is known of the format, record by record: [FORMAT.md](https://github.com/rodeobuild/rodeo/blob/main/FORMAT.md) and [docs/formats/vwx.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/vwx.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/vwx](https://github.com/rodeobuild/rodeo/tree/main/web/packages/vwx).
