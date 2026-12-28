# @rodeo.build/alembic

Reads Alembic archives in the Ogawa layout (Alembic 1.5 on), the scene cache Maya, Houdini, Blender and Cinema 4D write: one part per polygon mesh or subdivision cage, placed by the transforms above it, at the first frame. Points, curves, cameras, face sets and materials are counted; the older HDF5 layout is refused with what to do. `readAbcInfo` also gives what the archive holds.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { alembic } from "@rodeo.build/alembic";

if (alembic.detect(bytes)) {
  const model = alembic.read(bytes, { name: "shot.abc" });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1);
}
```

`import { alembicSpec } from "@rodeo.build/alembic/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Alembic 1.0 to 1.1 (HDF5) | `\x89HDF magic` | — | — | refused: re-export with any Alembic 1.5 or later exporter (Ogawa), then import that |
| Alembic 1.5 on (Ogawa) | `Ogawa magic` | partly | — | public test archives: polygon meshes and subdivision cages placed by their transforms, at the first frame; points, curves, cameras, face sets and materials are counted; UVs, normals and colours are not read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/abc.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/abc.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/alembic](https://github.com/rodeobuild/rodeo/tree/main/web/packages/alembic).
