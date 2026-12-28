# @rodeo.build/rvm

Reads AVEVA RVM (.rvm) plant models from PDMS, E3D and Review: the groups, boxes, pyramids, tori, cylinders, dishes, facet groups and lines, with the .att attribute file beside a model when the program passes it in.

One of [Rodeo](https://rodeo.build)'s format packages. It reads into the same model as every other one, `MeshModel` from [@rodeo.build/format](../format) (for the 3D readers, a `MeshFile` of parts, with the file's tree of groups and what was left out), so a program takes any of them the same way. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { rvm } from "@rodeo.build/rvm";

if (rvm.detect(bytes)) {
  const model = rvm.read(bytes, { name });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
```

`import { rvmSpec } from "@rodeo.build/rvm/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| RVM 1 | `HEAD version 1` | untested | — | read by the version 2 layout; no public file |
| RVM 2 (PDMS, E3D, Review) | `HEAD version 2` | partly | — | Equinor's two public Huldra files: groups, boxes, pyramids, tori, cylinders, dishes, facet groups (holes too) and lines; a .att beside it gives attributes; colours from rvmparser's material table, not checked against AVEVA's |
| CNTB version 3 and up | `CNTB version 3` | untested | — | a group's transparency byte; no public file |
| Text RVM (Aspose.3D writer) | `HEAD then text lines` | — | — | refused, saying it is a text RVM |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/rvm.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/rvm.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/rvm](https://github.com/rodeobuild/rodeo/tree/main/web/packages/rvm).
