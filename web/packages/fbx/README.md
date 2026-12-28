# @rodeo.build/fbx

Reads and writes Autodesk FBX, the exchange format Blender, 3ds Max, Maya, Revit, SketchUp, Unity and Unreal all speak, binary or ASCII: meshes with their materials, colours, textures, lights, and NURBS curves and surfaces, read. It writes binary FBX 7.2 to 7.7 (7.4 by default) from a drawing's 3D.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshFile` (for a 3D file: [@rodeo.build/vwx](../vwx)'s mesh file, built on [@rodeo.build/format](../format)'s `MeshModel`): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { fbx } from "@rodeo.build/fbx";

if (fbx.detect(bytes)) {
  const file = fbx.read(bytes, { name: "model.fbx" });
  for (const part of file.parts) console.log(part.name, part.starts.length - 1, part.color);
}
const out = fbx.write(doc, { version: "7.4" }); // a binary FBX of the drawing's 3D (VwxDocument, every layer)
```

`import { fbxSpec } from "@rodeo.build/fbx/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

The reader and writer modules open by their names too (`@rodeo.build/fbx/read`, `@rodeo.build/fbx/write`, `@rodeo.build/fbx/fbxNurbs`, `@rodeo.build/fbx/fbxTexture`).

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| FBX 5.8 and older (to 2008) | `3000 to 5800` | yes | — | meshes, their models' places, material colours and lights; no pictures; taken as centimetres, as they name no units |
| FBX 6.1 (2006 to 2010) | `6100` | yes | — | the mesh sits in its Model; units and axes as the file gives them |
| FBX 7.1 (2011) | `7100` | yes | — |  |
| FBX 7.2 (2012) | `7200` | yes | yes | Blender 4.4 imports Rodeo's file with each object where it should be |
| FBX 7.3 (2013) | `7300` | yes | yes | as 7.2 |
| FBX 7.4 (2014 and 2015) | `7400` | yes | yes | as 7.2 |
| FBX 7.5 (2016 to 2019) | `7500` | yes | yes | 64-bit record offsets from this version on; Blender 4.4 imports Rodeo's file |
| FBX 7.7 (2020) | `7700` | yes | yes | as 7.2 |
| ASCII FBX 7.x | `; FBX 7.x` | yes | — |  |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/fbx.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/fbx.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/fbx](https://github.com/rodeobuild/rodeo/tree/main/web/packages/fbx).
