# @rodeo.build/acis

Reads ACIS solids, the SAT text and SAB binary forms of Spatial's solid modelling kernel (and the ShapeManager solids AutoCAD keeps in its DWG and DXF files). Each body's faces, edges and surfaces are read into the neutral B-rep of [@rodeo.build/brep](../brep), meshed through OpenCascade, and placed as parts of a `MeshFile`: one part per colour, in the file's own units.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

OpenCascade is not loaded by this package: the program passes in a loader for it (occt-import-js, as [@rodeo.build/brep](../brep) describes).

```js
import { sat } from "@rodeo.build/acis";

if (sat.detect(bytes) || name.endsWith(".sat")) {
  const model = await sat.read(bytes, { name, occt: () => loadOcct() });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { satSpec } from "@rodeo.build/acis/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

The modules are also importable one by one, as `@rodeo.build/acis/read` (the ACIS reader, `parseAcis`, `parseAcisReport`), `@rodeo.build/acis/solids` (`meshSolids`, for a drawing's solids); the B-reps are meshed through OpenCascade by `@rodeo.build/brep` (`meshBreps`).

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| ACIS 1.6 to 7.0 | `106 to 700` | partly | — | 106 (Release 13 and 14) and 400 (AutoCAD 2000) read from public DWG and DXF files, 105 to 700 from public .sat files (Inventor, ConceptFORGE); spline faces with an approximation read; a .sat or .sab file opens on its own, each body meshed by OpenCascade |
| ACIS R8 and newer (Spatial) | `800 and up` | partly | — | numbered SAT 2000 to 3100 read from public files (adapy, ANSYS, NIST); 800 to 1999 untried; tolerant edges and vertices not read |
| Autodesk ShapeManager (AutoCAD 2004 and newer) | `20800 to 22300` | partly | — | every number AutoCAD writes, from 2004's 20800 to 2018's 22300, read from public DWG and DXF files; a .sat or .sab file opens on its own, each body meshed by OpenCascade |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/sat.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/sat.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/acis](https://github.com/rodeobuild/rodeo/tree/main/web/packages/acis).
