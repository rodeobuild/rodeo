# @rodeo.build/scad

Opens [OpenSCAD](https://openscad.org) scripts (`.scad`) as meshes. It has its own interpreter of the language (no OpenSCAD needed, no `eval`), after SketchCraft's (see [NOTICES.md](NOTICES.md)).

One of [Rodeo](https://rodeo.build)'s format packages: it reads into `MeshModel` from [@rodeo.build/format](../format), one part for each top-level object (named by the module it calls, coloured by `color()`), in millimetres, z up. Plain ECMAScript with no DOM and no Node APIs.

## Use

The solid booleans are handed in: any union, difference and intersection of triangle soups (nine numbers a triangle, anticlockwise from outside). Rodeo's are in [@rodeo.build/vwx/csg](../vwx).

```js
import { parseScad } from "@rodeo.build/scad";
import { intersectMeshes, subtractMeshes, unionMeshes } from "@rodeo.build/vwx/csg";

const model = parseScad(source, {
  union: (meshes) => unionMeshes(meshes)?.triangles ?? null,
  subtract: (from, cuts) => subtractMeshes(from, cuts)?.triangles ?? null,
  intersect: (meshes) => intersectMeshes(meshes)?.triangles ?? null,
});
```

A syntax error, a failed `assert` or a script that does more than 20 million steps throws, with the line. What can't be done from one file or isn't supported is left out and counted in `model.skipped`; `echo` output is in `model.warnings`.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| OpenSCAD 2021.01 language | `none: a text script, known by its name` | yes | — | run by the package's own interpreter into one solid per top-level object; text(), import(), surface(), include and use are left out and counted; minkowski only of convex shapes |
<!-- versions:end -->

What is covered part by part: [docs/formats/scad.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/scad.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/scad](https://github.com/rodeobuild/rodeo/tree/main/web/packages/scad).
