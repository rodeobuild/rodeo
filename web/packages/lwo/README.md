# @rodeo.build/lwo

Reads LightWave 3D objects (.lwo): LWOB, LWO2 and LWO3 layers, faces (concave ones too), surfaces' colours and transparency, and UV-mapped pictures picked with the file.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { lwo } from "@rodeo.build/lwo";

if (lwo.detect(bytes)) {
  const model = lwo.read(bytes, { name: "robot.lwo", files }); // files: a Map of the pictures picked with it, by baseKey(name)
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { lwoSpec } from "@rodeo.build/lwo/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| LightWave 5.6 and earlier | `FORM … LWOB` | partly | — | public test objects: points, faces and surfaces' colours; detail polygons and textures are not read |
| LightWave 6 to 2015 | `FORM … LWO2` | partly | — | public test objects: layers, faces (concave ones too), surfaces' colours and transparency, and UV-mapped pictures beside the file; subdivision patches come in as their cage; projected pictures, vertex colours and normals are not read |
| LightWave 2015 on | `FORM … LWO3` | untested | — | read by the LWO2 rules with a warning; no public file to test on |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/lwo.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/lwo.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/lwo](https://github.com/rodeobuild/rodeo/tree/main/web/packages/lwo).
