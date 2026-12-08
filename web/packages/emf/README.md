# @rodeo.build/emf

Reads and writes Windows enhanced metafiles (EMF, with its EMF+ records), and reads 16-bit Windows metafiles (WMF): the paths, text, clips, bitmaps and pictures each draws, as the page it makes, and writes an EMF of a page. Pictures are PNG and JPEG; a metafile's text keeps its face, bold and italic.

One of [Rodeo](https://rodeo.build)'s format packages. The readers give a PDF reader's page (`PdfPage` from [@rodeo.build/pdf](../pdf)), so a program places an EMF or WMF the way it places a PDF page. The writer takes a page of the same kind (`DrawnPage`). Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

## Use

```js
import { emf, wmf } from "@rodeo.build/emf";

if (emf.detect(bytes)) {
  const page = emf.read(bytes); // EmfPage: paths, texts, pictures, width and height
  const file = emf.write(drawnPage, { title: "Plan" }); // an EMF of a DrawnPage
}
```

`import { emfSpec, wmfSpec } from "@rodeo.build/emf/info"` gives what the formats are (their extensions, versions and `detect`) without loading the readers.

## Versions

<!-- versions:start -->
Made from the package's specs (src/info.ts) by `npx tsx scripts/packages.ts write`.

**Windows metafile** (`emf`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| EMF |  | yes | partly |  |
| EMF+ |  | partly | — | an EMF+ only file plays its EMF+ records: fills, lines, paths, curves, text, PNG and JPEG pictures, clips and saved states; a dual file draws its GDI records, or its EMF+ ones when the GDI records draw nothing; gradient brushes are drawn in their mean colour, and an embedded metafile and custom line caps are left out; 86 public files read |

**Windows metafile (16-bit)** (`wmf`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| WMF |  | partly | — | 26 of 27 public files read through the EMF player (placeable and bare headers); the 27th is not a WMF |
<!-- versions:end -->

Windows 16-bit metafiles (WMF) are read by `wmf.read` and have no writer. The `wmf` spec's one row is: WMF, partly read (26 of 27 public files read through the EMF player, placeable and bare headers; the 27th is not a WMF).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/emf](https://github.com/rodeobuild/rodeo/tree/main/web/packages/emf).
