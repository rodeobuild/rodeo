# @rodeo.build/rhino

Reads and writes Rhino's .3dm files, the openNURBS archive McNeel's Rhino saves: the objects as parts (breps and SubDs meshed, extrusions, meshes, point clouds), 2D curves, text, dimensions and hatches; blocks as symbols; layers as classes with their colours; the saved views, layouts and named views; and textures. It writes Rhino 2 to 8 from a drawing's model, or writes a drawing back over the Rhino file it was opened from, so what was not changed stays as Rhino saved it. The bytes are read and written by rhino3dm, McNeel's openNURBS compiled to WebAssembly: the program loads rhino3dm and passes it in.

One of [Rodeo](https://rodeo.build)'s format packages. Its reader gives a `MeshModel`-shaped result, `RhinoMeshFile`, from [@rodeo.build/format](../format), and it reads the drawing model of [@rodeo.build/vwx](../vwx) as its writer's input. No DOM and no Node APIs in the code, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import rhinoModule from "rhino3dm";
import { rhino } from "@rodeo.build/rhino";

const rhino3dm = await rhinoModule(); // rhino3dm, loaded by the program
if (rhino.detect(bytes)) {
  const model = await rhino.read(bytes, { rhino: rhino3dm, name: "model.3dm" });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
const out = rhino.write(scene, { rhino: rhino3dm, version: "8" }); // a .3dm from a Model3D
```

`rhino.read` takes `rhino` as the loaded module or a function that loads it, and `mesher` (a loader for OpenCascade, for breps a file keeps no render mesh for). `rhino.write` takes `rhino` (loaded), and optionally the flat objects, layer names and the file to write back over. `import { rhinoSpec } from "@rodeo.build/rhino/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Rhino 1 | `archive 1` | yes | — | openNURBS no longer writes it |
| Rhino 2 | `archive 2` | yes | yes | extruded solids go as meshes |
| Rhino 3 | `archive 3` | yes | yes | extruded solids go as meshes; 3 files checked (a light bulb, a head, a patch: breps with no render mesh, meshed by OpenCascade), each extent matching its surfaces to the sampling grid |
| Rhino 4 | `archive 4` | yes | yes | extruded solids go as meshes |
| Rhino 5 | `archive 50` | yes | yes | 3 files checked (a disk brake, a teapot, a clip: breps and meshes, the clip in inches), triangles and extents matching what Rodeo drew from the render meshes or OpenCascade's meshing of breps with none; no archive 5 file found |
| Rhino 6 | `archive 60` | yes | yes |  |
| Rhino 7 | `archive 70` | yes | yes | 3 files checked (a Rhino logo of breps, a mesh, a brep and extrusion file), triangles and extents matching the render meshes (OpenCascade meshed one brep face with none) |
| Rhino 8 | `archive 80` | yes | yes |  |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/3dm.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/3dm.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. Its dependency rhino3dm is MIT. The code is in [web/packages/rhino](https://github.com/rodeobuild/rodeo/tree/main/web/packages/rhino).
