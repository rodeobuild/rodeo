# @rodeo.build/jt

Reads Siemens JT (.jt) files, versions 8 to 10: the scene graph with its transforms, names and colours, and the tri-strip shapes, plain or packed (bitlength, Huffman and arithmetic codecs, LZMA segments). B-rep, PMI and line sets are left out and counted.

One of [Rodeo](https://rodeo.build)'s format packages. It reads into the same model as every other one, `MeshModel` from [@rodeo.build/format](../format) (for the 3D readers, a `MeshFile` of parts, with the file's tree of groups and what was left out), so a program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { jt } from "@rodeo.build/jt";

if (jt.detect(bytes)) {
  const model = jt.read(bytes, { name });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { jtSpec } from "@rodeo.build/jt/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| JT 8 | `Version 8.0 / 8.1 in the 80-byte header` | partly | — | three public 8.0 and 8.1 files read: the scene graph with its transforms, names, colours and units, and tri-strip shapes plain or packed (bitlength, Huffman, arithmetic); B-rep, PMI and line sets left out |
| JT 9 | `Version 9.5 in the 80-byte header` | partly | — | the scene graph reads and the tri-strip shapes of the topologically compressed rep decode to positions and faces: example_block matches the 8.1 block (12 triangles, same box); the plate's parts are closed with the 8.0 boxes; normals, colours and texture coordinates are not read. JT 9 files are not exported |
| JT 10 | `Version 10.x in the 80-byte header` | partly | — | segments in XZ (LZMA2) read, the scene graph reads, and the tri-strip shapes of the topologically compressed rep decode to positions and faces: the public example block gives the 8.1 block's 12 triangles and box; normals, colours and texture coordinates are not read; a segment of an unknown type is skipped. JT 10 files are not exported |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/jt.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/jt.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/jt](https://github.com/rodeobuild/rodeo/tree/main/web/packages/jt).
