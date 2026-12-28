# @rodeo.build/navisworks

Reads Autodesk Navisworks cache files, .nwc and .nwd: the model tree with its names and groups, the triangles of each element with their colours, and the property tabs. A .nwf federation holds no geometry of its own, so it is refused, naming the models it lists.

One of [Rodeo](https://rodeo.build)'s format packages. It reads into the same model as every other one, `MeshModel` from [@rodeo.build/format](../format) (for the 3D readers, a `MeshFile` of parts, with the file's tree of groups and what was left out), so a program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { navisworks } from "@rodeo.build/navisworks";

if (navisworks.detect(bytes)) {
  const model = navisworks.read(bytes, { name });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { navisworksSpec } from "@rodeo.build/navisworks/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Navisworks | `#LcUStream header, navisworks 448 (lichunk-008)` | partly | — | NWC and NWD geometry (triangle strips), the model tree as groups and names, colours and property tabs as records; Revit-made files in feet, others taken as metres; polylines, points, text and parametric records left out and counted; a .nwf is refused with the models it names. Two public Revit NWC files (842,079 and 2,437,670 triangles) read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/nwd.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/nwd.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/navisworks](https://github.com/rodeobuild/rodeo/tree/main/web/packages/navisworks).
