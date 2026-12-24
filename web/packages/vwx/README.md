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
| Vectorworks 2008 | `VW13, format 146` | partly | partly | reads: 2D only, from the 2010 layout with a 628-byte layer; symbol definitions and plug-in objects are left out; 11 public files read; writes: 2010's layout with 2008's 628-byte layers, every line solid (2008's dash table isn't understood) (write2008.ts); the eleven public 2008 saves read, write back and open again with the same layers, classes and objects; not yet opened in Vectorworks |
| Vectorworks 2009 | `VW14` | — | — |  |
| Vectorworks 2010 | `VW15, format 153` | partly | partly | reads: 2D only; one file measured; writes: 2013's narrow layout with 2010's shorter attribute block, layers and classes (write2010.ts), the inverse of the 2010 reader; checked on made-up 2010 records and the rosetta drawings, as no public 2010 file has been found; not yet opened in Vectorworks |
| Vectorworks 2011 | `VW16` | — | — |  |
| Vectorworks 2012 | `VW17` | — | — |  |
| Vectorworks 2013 | `VW18, format 175` | partly | partly | reads: 2D only; one file measured; writes: as 2016 in 2013's narrow layout; not yet opened in Vectorworks |
| Vectorworks 2014 | `VW19` | untested | — | no file seen; opens if it reads as 2013's or 2016's layout |
| Vectorworks 2015 | `VW20` | untested | — | no file seen |
| Vectorworks 2016 | `VW21, format 186` | partly | partly | reads: 2D, extrudes and sweeps; writes: 2D, extrudes and sweeps in 2016's layout (write2016.ts); walls, dimensions, roofs and plug-in objects written as groups of their lines and shapes; line types, viewports, 3D bodies, images and worksheets left out; not yet opened in Vectorworks |
| Vectorworks 2017 | `VW22, format 191` | partly | partly | reads: record data, images, worksheets and textures are left out; writes: 2018+ bodies without the material slot, 8-bit names (write2017.ts): 40,628 of 41,855 records match Vectorworks' own 2017 export of the same drawing byte for byte; 176 of 187 rosetta drawings open again with every object (roof faces, images and worksheets don't); not yet opened in Vectorworks |
| Vectorworks 2018 | `VW23, format 195` | yes | partly | as 2019, with line types in a dash table; checked on three files saved by 2018 and against Vectorworks' own 2018 export of one drawing; not yet opened in Vectorworks |
| Vectorworks 2019 | `VW24, format 199` | yes | partly | the 2021 layout written uncompressed with 2019's record headers (write2018.ts); every record of six public 2018 and 2019 saves comes back byte for byte, and all 187 rosetta drawings open again with their objects; styles and their components left out, as Vectorworks' own 2018 export leaves them; not yet opened in Vectorworks |
| Vectorworks 2020 | `VW25, format 203` | yes | — | a public file saved by Vectorworks 2020 reads, converted to 2021's records as it opens; not written: its settings block is 4 bytes shorter than 2021's and where is not measured |
| Vectorworks 2021 | `VW26, format 210` | yes | partly | stepped down from 2022: symbol definitions and plug-in objects by rules checked against Vectorworks' own export of one drawing, the default wall style; slab and roof styles, view settings, walls and materials keep the 2022 layout (the export says so); not yet opened in Vectorworks |
| Vectorworks 2022 | `VW27, format 214` | yes | partly | stepped down from 2023 by rules checked against Vectorworks' own 2022 saves: components and the default wall, slab and roof styles; other styles, symbol definitions, plug-in objects, materials and walls keep the 2023 layout (the export says so); not yet opened in Vectorworks |
| Vectorworks 2023 | `VW28, format 217` | yes | partly | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself |
| Vectorworks 2024 | `VW29, format 220` | yes | partly | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself |
| Vectorworks 2025 | `VW30, format 223` | yes | partly | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; not yet opened in Vectorworks itself |
| Vectorworks 2026 | `VW31, format 228` | yes | partly | matches Vectorworks' own save for this year record for record, but for walls, which keep the newer layout (the export says so); materials take the older layout by a rule checked on one material; a Vectorworks 2026 user reported on 2026-12-18 that drawings saved by Vectorworks 2027 and exported for 2026 open there (what they held is not known); not opened in Vectorworks by Rodeo's own checks |
| Vectorworks 2027 | `VW32, format 232` | yes | — |  |
<!-- versions:end -->

What is known of the format, record by record: [FORMAT.md](https://github.com/rodeobuild/rodeo/blob/main/FORMAT.md) and [docs/formats/vwx.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/vwx.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/vwx](https://github.com/rodeobuild/rodeo/tree/main/web/packages/vwx).
