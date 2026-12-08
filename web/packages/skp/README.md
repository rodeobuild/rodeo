# @rodeo.build/skp

Reads and writes SketchUp's .skp files through [openskp](https://www.npmjs.com/package/openskp), an MIT reader and writer worked out from the files themselves (no SketchUp SDK) and plain JavaScript, with no WebAssembly. Read: components as symbols, groups, materials and textures, tags, saved views, dimensions, texts, section planes and the file's location, from SketchUp 2021's zip container and the MFC archives before it. Write: a drawing's model as SketchUp 2013 to 2020 (the default, 2017) or 2025, in inches and z up.

One of [Rodeo](https://rodeo.build)'s format packages. Its reader gives a `MeshFile` (the drawing model's mesh tree, from [@rodeo.build/vwx](../vwx), with the location when the file has one), and its writer takes a drawing (`VwxDocument`) and the layers to write. No DOM and no Node APIs in the code, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { skp } from "@rodeo.build/skp";

if (skp.detect(bytes)) {
  const file = skp.read(bytes);
  console.log(file.parts.length, file.location);
}
const out = skp.write({ doc, layerIds, flat }, { version: "2025" }); // a .skp from a drawing
```

`skp.read` gives the mesh tree and `skp.write` the file's bytes; `exportSkp` also returns the counts of what was written or left out (textures, texts). `import { skpSpec } from "@rodeo.build/skp/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| SketchUp 3 | `{3.0.x}` | partly | — | openskp's own test file reads; a box SketchUp saved in it comes in empty |
| SketchUp 4 | `{4.0.x}` | partly | — | openskp's own test file reads; a box SketchUp saved in it comes in empty |
| SketchUp 5 | `{5.0.x}` | partly | — | openskp's own test file reads; a box SketchUp saved in it comes in empty |
| SketchUp 6 | `{6.0.x}` | yes | — |  |
| SketchUp 7 | `{7.0.x}` | yes | — |  |
| SketchUp 8 | `{8.0.x}` | yes | — |  |
| SketchUp 2013 | `{13.0.x}` | yes | — |  |
| SketchUp 2014 | `{14.0.x}` | yes | — |  |
| SketchUp 2015 | `{15.0.x}` | yes | — |  |
| SketchUp 2016 | `{16.0.x}` | yes | — |  |
| SketchUp 2017 | `{17.0.x}` | yes | partly | written unless another version is asked for: the format of SketchUp 2013 to 2020, which SketchUp 2017 and newer open; checked with Rodeo's reader, not yet in SketchUp |
| SketchUp 2018 | `{18.0.x}` | yes | — |  |
| SketchUp 2019 | `{19.0.x}` | yes | — |  |
| SketchUp 2020 | `{20.0.x}` | yes | — |  |
| SketchUp 2021 | `{21.x.x}, model revision 8 to 11` | yes | — | a zip container from this version on; SketchUp's own test files (github.com/SketchUp/testup-2) read |
| SketchUp 2022 | `{22.x.x}, model revision 13` | partly | — | one public file read (SketchUp's testup-2 skp-vff-soft-block.skp, {22.0.0}); not compared with SketchUp |
| SketchUp 2023 | `{23.x.x}` | partly | — | one public file read (openskp's openskptestcube_1_2023.skp, {23.1.315}); not compared with SketchUp |
| SketchUp 2024 | `{24.x.x}, model revision 14` | yes | — |  |
| SketchUp 2025 | `{25.x.x}, model revision 17` | yes | yes | written as {25.0.571}, revision 17, the revision SketchUp 2026 saves too: skpwright reads back every record and the same faces and edges as Rodeo's reader; not yet opened in SketchUp, and whether SketchUp 2021 to 2024 open it is untested |
| SketchUp 2026 | `{26.x.x}, model revision 17` | yes | — |  |
| SketchUp 2027 | `{27.x.x}, model revision 18` | yes | — |  |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/skp.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/skp.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/skp](https://github.com/rodeobuild/rodeo/tree/main/web/packages/skp).
