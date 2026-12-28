# @rodeo.build/gltf

Reads and writes glTF 2.0, as .glb or .gltf (its buffers and images inside it, as data URIs, or given beside it): the scene's meshes placed by their nodes into a tree of parts and symbols, with their materials, textures, vertex colours, lines and points, lights and cameras, meshopt-compressed buffers (EXT_meshopt_compression) and quantised attributes. A node's and a material's extras come in as properties.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format): parts (named lists of flat faces in the file's own units and axes, each with its colour, opacity, texture and the tag it is on), the textures they show, and what was left out. A program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { gltf } from "@rodeo.build/gltf";

if (gltf.detect(bytes)) {
  const model = gltf.read(bytes, { files }); // files: the .bin and pictures a .gltf names, by baseKey(name)
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`readGltf` also unpacks Draco geometry and KTX2 pictures (`KHR_texture_basisu`). For KTX2, give it Basis Universal's transcoder, which this package does not carry (three.js ships it in `examples/jsm/libs/basis`):

```js
const basis = async () => ({ script: await readFile("basis_transcoder.js"), wasm: await readFile("basis_transcoder.wasm") });
const model = await readGltf(bytes, files, undefined, basis);
```

`import { gltfSpec } from "@rodeo.build/gltf/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| glTF 1.0 | `"version": "1.0"` | yes | — | brought up to 2.0 as it opens: meshes, colours, pictures and cameras; its shaders and animations are left out |
| glTF 2.0 | `"version": "2.0"` | yes | partly |  |
<!-- versions:end -->

The writer takes the drawing (a `VwxDocument` from [@rodeo.build/vwx](../vwx)) and writes the layers asked for as a binary glTF (.glb): a node per layer, a mesh per object with its face normals, a material per colour and opacity (the colour as linear light, blended when see-through), in metres and y up. Textures and edges are not written. `gltf.write(doc)` writes every layer; `exportGlb(doc, layerIds)` the ones named. It has no dependencies, and writes the same file three.js's GLTFExporter wrote for the same scene, which Rodeo used before (`src/glbThree.check.ts` compares them byte for byte).

What is known of the format part by part, and what is still unknown: [docs/formats/glb.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/glb.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/gltf](https://github.com/rodeobuild/rodeo/tree/main/web/packages/gltf).
