# @rodeo.build/gbxml

Reads gbXML, the Green Building XML energy model that Revit, Archicad, Vectorworks and OpenStudio write: each surface and opening as a part, grouped by its space, with its constructions, layers and window types as property sets.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, here the `MeshFile` the 3D readers give: parts (named lists of flat faces in the file's own length unit, z up), and what was left out. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { gbxml } from "@rodeo.build/gbxml";

if (gbxml.detect(bytes)) {
  const model = gbxml.read(bytes, { name: "building.xml" });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1);
}
```

`import { gbxmlSpec } from "@rodeo.build/gbxml/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader. `detect` tells a gbXML file by its root element, also in UTF-16.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| gbXML before 0.37 |  | partly | — | spaces' shell surfaces and openings; 5 public files read |
| gbXML 0.37 | `version="0.37"` | partly | — | surfaces, openings, constructions and window types; 33 public files read |
| gbXML 5.10 to 5.12 | `version="5.1x"` | untested | — | no file found |
| gbXML 6.00 and 6.01 | `version="6.01"` | partly | — | 6.01: 4 public files read; no 6.00 file found |
| gbXML 7.02 to 7.04 | `version="7.03"` | partly | — | 7.03: 3 public files read; no 7.02 or 7.04 file found |
| gbXML 8.01 | `version="8.01"` | untested | — | no file found |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/gbxml.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/gbxml.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/gbxml](https://github.com/rodeobuild/rodeo/tree/main/web/packages/gbxml).
