# @rodeo.build/step

Reads STEP (AP203, AP214 and AP242), IGES and OpenCascade BREP files, and writes STEP (AP203, AP214 or AP242) and IGES 5.3 from triangles. The shapes are meshed by [OpenCascade](../brep) (occt-import-js), which the program loads and passes in, so the package itself loads no WebAssembly.

One of [Rodeo](https://rodeo.build)'s format packages. The readers give `MeshFile` (from [@rodeo.build/vwx](../vwx)): the file's tree of parts, in millimetres, z up, each part's faces split by colour and named after its shape, with the layers as classes and the saved views and PMI the file holds. The writers take a `Model3D` (from [@rodeo.build/format](../format)): objects, their pieces and layers. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { step, iges, brep } from "@rodeo.build/step";
import { loadOcct } from "@rodeo.build/brep";

const load = () => loadOcct(wasmUrl); // OpenCascade, a fresh instance for each batch of a big file
const file = await step.read(bytes, { load, progress: (text) => console.log(text) });
const out = step.write(model, { version: "ap214", title: "Kitchen" }); // Uint8Array of the STEP text
```

`import { stepSpec, igesSpec, brepSpec } from "@rodeo.build/step/info"` gives what each format is (its extensions, versions and `detect`) without loading the readers. The readers and writers are also exported under their own names (`readStep`, `readIges`, `readBrep`, `exportStep`, `exportIges`), and every module is importable by name (`@rodeo.build/step/read`, `@rodeo.build/step/write`).

A STEP file over 12 MB is read in batches of its solids, each by a fresh OpenCascade, as OpenCascade's memory is capped and kept.

## Versions

<!-- versions:start -->
Made from the package's specs (src/info.ts) by `npx tsx scripts/packages.ts write`.

**OpenCascade BREP** (`brep`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| CASCADE Topology V1 | `CASCADE Topology V1, (c) Matra-Datavision` | yes | — | OpenCascade's public sample shapes and FreeCAD's parts: faces meshed by OpenCascade, taken as millimetres; a shape with no faces is refused |
| CASCADE Topology V2 | `CASCADE Topology V2` | untested | — | the same reader (adds triangulation normals); no public file written by OpenCascade found |
| CASCADE Topology V3 | `CASCADE Topology V3` | yes | — | public test shapes (a box, a cone, a torus) read |
| BinTools binary BREP | `Open CASCADE Topology V1 (binary)` | — | — | refused: write it as text BREP or export STEP |

**IGES** (`iges`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| IGES 4.0 | `version flag 6` | partly | — | two public files (in metres and in inches) read at their own size; a CSG-only file is refused; not compared with another reader |
| IGES 5.1 | `version flag 9` | partly | — | three public files read: two by OpenCascade, a wireframe one by Rodeo's own reader; not compared with another reader |
| IGES 5.2 | `version flag 10` | partly | — | one public file Rhino wrote reads at its own size (its header's miscounted string made OpenCascade take inches); not compared with another reader |
| IGES 5.3 | `version flag 11` | yes | partly | Inventor 2019's 10 mm cube reads; the files written are read back by OpenCascade only |

**STEP** (`step`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| AP203 (configuration controlled design) | `CONFIG_CONTROL_DESIGN` | yes | yes | the CAx-IF's AS1 assembly in AP203 edition 2 reads; written as edition 1, which has no colours or layers, so they are left out |
| AP214 (automotive design) | `AUTOMOTIVE_DESIGN` | yes | yes | the CAx-IF's AS1 assembly and an Inventor assembly read |
| AP242 edition 1 (managed model-based 3D engineering) | `AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF` | partly | yes | Rodeo's own AP242 files read back; the one outside file tried held no shapes |
<!-- versions:end -->

What is known of each format part by part, and what is still unknown: [docs/formats/step.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/step.md), [iges.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/iges.md) and [brep.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/brep.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/step](https://github.com/rodeobuild/rodeo/tree/main/web/packages/step).
