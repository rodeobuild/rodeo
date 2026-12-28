# @rodeo.build/landxml

Reads LandXML, the survey and road-design exchange format (XML, versions 1.0 to 2.0): TIN surfaces as meshes, alignments with their design profiles, parcels, plan features, survey points and lines.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` or, here, the `MeshFile` the 3D readers give: parts (named lists of flat faces in the file's own units and axes), lines and points, the shapes of alignments and parcels in millimetres, and what was left out. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { landxml } from "@rodeo.build/landxml";

if (landxml.detect(bytes)) {
  const model = landxml.read(bytes, { name: "survey.xml" });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1);
}
```

`import { landxmlSpec } from "@rodeo.build/landxml/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader. A LandXML file is named `.landxml` or `.xml`; `detect` tells one by its LandXML root element.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| LandXML 1.0 | `version="1.0"` | untested | — | read as 1.2 is; no 1.0 file found to try |
| LandXML 1.1 | `version="1.1"` | partly | — | two public files: surfaces, alignments, parcels; spirals as chords, profiles counted |
| LandXML 1.2 | `version="1.2"` | partly | — | 37 public files: TIN surfaces, points, alignments, parcels, plan features; surveys and cross-sections counted |
| LandXML 2.0 | `version="2.0"` | partly | — | two public files; surface textures not read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/landxml.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/landxml.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/landxml](https://github.com/rodeobuild/rodeo/tree/main/web/packages/landxml).
