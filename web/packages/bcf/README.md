# @rodeo.build/bcf

Reads BIM Collaboration Format files (.bcf, .bcfzip), buildingSMART's issue exchange: each topic with its title, status, comments, viewpoints, cameras, selections, colours, clipping planes, lines and snapshot. It returns the issues as data; `bcfViews` and `bcfRows` make them into named camera views and worksheet rows for a drawing.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { bcf, readBcf } from "@rodeo.build/bcf";

if (bcf.detect(bytes)) {
  const file = bcf.read(bytes, { name: "issues.bcfzip" }); // a BcfFile: the topics as data
  for (const topic of file.topics) console.log(topic.title, topic.status);
}
```

`import { bcfSpec } from "@rodeo.build/bcf/info"` gives what the format is (its extensions, versions and `detect`) without loading the reader. `detect` tells a BCF zip by the markup or version file it names.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| BCF 1.0 |  | untested | — | no 1.0 file found |
| BCF 2.0 | `VersionId="2.0"` | partly | — | 33 public files: topics, comments and cameras as saved views and a worksheet; components' selection, visibility and colours counted |
| BCF 2.1 | `VersionId="2.1"` | partly | partly | 20 public files, as 2.0; written from the model with topics, comments, viewpoints, cameras, components and snapshots (the models' and documents' own files are not written) |
| BCF 3.0 | `VersionId="3.0"` | partly | partly | 19 public files, as 2.0, with the aspect ratio; a perspective view matches its snapshot on the test model; written as 2.1 is, with comments and viewpoints inside the Topic |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/bcf.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/bcf.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/bcf](https://github.com/rodeobuild/rodeo/tree/main/web/packages/bcf).
