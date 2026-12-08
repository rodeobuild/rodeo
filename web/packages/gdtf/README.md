# @rodeo.build/gdtf

Reads GDTF (General Device Type Format), the zip a lighting fixture is described in: its `description.xml` with the fixture's modes, DMX channels, geometry, beams, power and weight, and the 3D look from the 3DS and glTF models it names. It also has the writer an MVR export uses (one GDTF per instrument type), which is not a format of its own: no version is written on its own.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { gdtf, parseGdtf } from "@rodeo.build/gdtf";

if (gdtf.detect(bytes)) {
  const fixture = parseGdtf(bytes); // modes, geometry, beams; fixture.mesh is the 3D look
  console.log(fixture.modes.length, fixture.mesh.parts.length);
}
```

`import { gdtfSpec } from "@rodeo.build/gdtf/info"` gives what the format is (its extension, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| GDTF 1.0 | `DataVersion="1.0"` | partly | — | the fixture's 3D look from its 3DS and glTF models, scaled to the sizes the description gives; 3 public files read, one stored with bzip2 is refused |
| GDTF 1.1 | `DataVersion="1.1"` | partly | — | the 3D look, modes, footprints, beams, power and weight; 8 public files read |
| GDTF 1.2 | `DataVersion="1.2"` | partly | — | as 1.1; 2 public files read. Not saved on its own; written only inside an MVR export, one generic file per instrument type (one mode, a primitive body, beam, power and weight), valid against gdtf.xsd and read by pygdtf |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/gdtf.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/gdtf.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/gdtf](https://github.com/rodeobuild/rodeo/tree/main/web/packages/gdtf).
