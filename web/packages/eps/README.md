# @rodeo.build/eps

Writes Encapsulated PostScript (EPS 3.0) from a page of vector paths, text and pictures, with its screen preview, and reads an EPS file's header, its DSC comments and its preview. The PostScript inside a file is not interpreted: the reader says what the file is and shows its preview, it draws no page from it.

One of [Rodeo](https://rodeo.build)'s format packages. The writer takes a page (`DrawnPage` from [@rodeo.build/pdf](../pdf)) and gives the file's bytes, with the title the file names itself by. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { eps, readEps } from "@rodeo.build/eps";

const bytes = eps.write(drawnPage, { title: "Plan" }); // EPS 3.0
const info = readEps(bytes); // EpsInfo: bounding box, title, fonts, the preview
```

`import { epsSpec } from "@rodeo.build/eps/info"` gives what the format is (its extension, versions and `detect`) without loading the writer.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| EPSF 3.0 | `%!PS-Adobe-3.0 EPSF-3.0` | — | partly |  |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/eps](https://github.com/rodeobuild/rodeo/tree/main/web/packages/eps).
