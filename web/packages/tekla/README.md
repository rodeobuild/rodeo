# @rodeo.build/tekla

Reads Tekla Structures model databases (.db1) of internal format 8.95: the steel members (beams, columns, braces, angles, channels, tubes, bars and flat plates) swept from their frames with their standard sections, in millimetres, z up. Bolts, welds, rebar, concrete parts and contour objects are counted, not drawn. Other internal formats are refused, naming the format the file says it is.

One of [Rodeo](https://rodeo.build)'s format packages. Every one reads into the same model, `MeshModel` from [@rodeo.build/format](../format) (a 3D reader gives its `MeshFile` from [@rodeo.build/vwx](../vwx)). Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun. The database container is read with [@rodeo.build/codecs](../codecs) (gzip).

## Use

```js
import { tekla } from "@rodeo.build/tekla";

if (tekla.detect(bytes)) {
  const file = tekla.read(bytes, { name: "model.db1" });
  console.log(file.tree?.top.parts.length);
}
```

`import { teklaSpec } from "@rodeo.build/tekla/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader.

Read only: Tekla databases are not written.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Tekla Structures 19 | `internal format 7.82 in the database header` | — | — | two public models: the container and its tables walk, but no 7.82 schema is known, so the model is refused naming its format (Tekla also saves IFC, which is read) |
| Tekla Structures 2020 | `internal format 8.95 in the database header` | partly | — | one public steel model of 152 parts: beams, columns, braces, angles, channels and tubes swept from their frames with exact standard sections and their start and end offsets, and contour plates at their thickness; concrete, bolts, welds and reinforcement are counted; sections with no table (cold-formed channels) are close, not exact |
| Other Tekla releases | `other internal formats` | untested | — | refused naming their internal format until a public model of that release is read |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/db1.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/db1.md).

## Licence

AGPL-3.0-only, as Rodeo. The container framing and the schema follow tekla-db1-sdk (SchoolerN1, AGPL-3.0); its notice is in [web/public/licences/tekla-db1-sdk.txt](https://github.com/rodeobuild/rodeo/blob/main/web/public/licences/tekla-db1-sdk.txt). The code is in [web/packages/tekla](https://github.com/rodeobuild/rodeo/tree/main/web/packages/tekla).
