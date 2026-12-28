# @rodeo.build/blend

Reads Blender .blend files, from Blender 2.4x to 5.x, plain or compressed (zstd or gzip): meshes with their materials, textures, lights and views, in the file's own units. Blender files are not written.

One of [Rodeo](https://rodeo.build)'s format packages. It reads into the same model as the others, `MeshFile` (for a 3D file: [@rodeo.build/vwx](../vwx)'s mesh file, built on [@rodeo.build/format](../format)'s `MeshModel`): parts (named lists of flat faces, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { blend } from "@rodeo.build/blend";

if (blend.detect(bytes)) {
  const file = blend.read(bytes, { name: "scene.blend" });
  for (const part of file.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { blendSpec } from "@rodeo.build/blend/info"` gives what the format is (its extension, versions and `detect`) without loading the reader. A compressed file is told by its name: `detect` reads the plain header only.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Blender 2.4x | `BLENDER_v24x` | yes | — | a scene's objects are read from its list of bases and their faces from MFace records; a public 2.48 file (4-byte addresses) reads with the objects and faces Blender 4.4 finds in it |
| Blender 2.5 to 2.7x | `BLENDER-v25x to v27x` | yes | — | public files from 2.52, 2.56 (big-endian), 2.62, 2.69, 2.71, 2.76, 2.77, 2.78 and 2.79 read with the objects and faces Blender 4.4 finds in them |
| Blender 2.8 to 2.9x | `BLENDER-v28x, v29x` | yes | — | files saved by 2.80, 2.82, 2.83, 2.91 and 2.93 read with the objects and faces Blender 4.4 finds in them |
| Blender 3.0 to 3.4 | `BLENDER-v300 to v304` | yes | — | zstd-packed from 3.0; public 3.0, 3.2 and 3.3 files read with the objects and faces Blender 4.4 finds in them |
| Blender 3.5 and 3.6 | `BLENDER-v305, v306` | yes | — | meshes keep their positions and corners as attributes from here; public 3.5 and 3.6 files read with Blender 4.4's counts |
| Blender 4.0 to 4.2 | `BLENDER-v400 to v402` | yes | — | public 4.0, 4.1 and 4.2 files read with Blender 4.4's counts and extents |
| Blender 4.3 | `BLENDER-v403` | yes | — | two public files and the brushes Blender 4.4 ships read with the objects and faces Blender finds in them |
| Blender 4.4 | `BLENDER-v404` | yes | — | Blender 4.4 saves the check's own files, and they read with its counts |
| Blender 4.5 | `BLENDER-v405` | yes | — | a public 4.5 file reads with Blender 4.4's counts |
| Blender 5.x | `BLENDER17-01v05xx` | partly | — | the longer header, 64-bit addresses and attribute storage are read; public 5.0 to 5.3 files come in with their meshes, not yet compared with Blender 5 |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/blend.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/blend.md).

## Licence

AGPL-3.0-only (LICENSE), unlike most of Rodeo's format packages, which are MIT OR Apache-2.0: its curve bevels follow Blender's code, which is GPL-2.0-or-later (NOTICES.md). The code is in [web/packages/blend](https://github.com/rodeobuild/rodeo/tree/main/web/packages/blend).
