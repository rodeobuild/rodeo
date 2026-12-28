# @rodeo.build/u3d

Reads U3D (ECMA-363) files and the 3D models inside PDFs (their U3D streams), with the base meshes and progressive detail, the materials' colours and the nodes that place them. PRC streams are found and counted; PRC itself is not read yet.

One of [Rodeo](https://rodeo.build)'s format packages. It reads into the same model as every other one, `MeshModel` from [@rodeo.build/format](../format) (for the 3D readers, a `MeshFile` of parts, with the file's tree of groups and what was left out), so a program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { u3d } from "@rodeo.build/u3d";

if (u3d.detect(bytes)) {
  const model = u3d.read(bytes, { name });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { u3dSpec } from "@rodeo.build/u3d/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| U3D (ECMA-363) | `U3D\0 header block, version 0.0` | partly | — | base meshes and progressive detail with their materials' colours, placed by their nodes, from a .u3d or a PDF's 3D streams; three public files read whole, a fourth (progressive) stops partway and is left out; lines, points, textures, views and lights are counted |
| PRC (ISO 14739) | `PRC magic` | — | — | the stream is found in a PDF and refused naming it (no public PRC with tessellation has been found to test on) |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/u3d.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/u3d.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/u3d](https://github.com/rodeobuild/rodeo/tree/main/web/packages/u3d).
