# @rodeo.build/pdf

Reads and writes PDF. The reader finds a file's pages and draws each into vector paths, text and pictures: colours and line widths, dashes, clips, gradients, optional layers, annotations' appearances, fonts through their CMaps and encodings, encrypted files, and pictures as JPEG, PNG, JPEG 2000, JBIG2 or CCITT fax. The writer makes PDF 1.4 to 1.7 from a drawing, one page per layer or saved view, with its layers as optional content groups from 1.5 on. Its own fonts are the standard ones, with Japanese, Chinese and Korean left to the viewer; for Thai, Hebrew, Arabic, Devanagari, Georgian, Armenian and emoji, give it a `ScriptFonts` (`@rodeo.build/pdf/pdfScripts`: HarfBuzz from harfbuzzjs and a TrueType or WOFF font per script) and `exportPdfAllScripts`, and it embeds what the drawing uses.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun. A reader that needs a file it doesn't carry (the predefined CMaps of Japanese, Chinese and Korean fonts) takes it from a source the program sets (`setCMapSource`); with none, such a font reads as absent.

## Use

```js
import { pdf } from "@rodeo.build/pdf";

if (pdf.detect(bytes)) {
  const file = await pdf.read(bytes);
  const page = await file.page(0); // paths, texts and pictures of the first page, in points
}
const out = pdf.write(drawing, { version: "1.7" }); // a PDF from a VwxDocument
```

`import { pdfSpec } from "@rodeo.build/pdf/info"` gives what the format is (its extension, versions and `detect`) without loading the reader. The modules can be imported one by one (`@rodeo.build/pdf/read`, `@rodeo.build/pdf/write`), as Rodeo's editor does.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| PDF 1.3 (Acrobat 4) | `%PDF-1.3` | untested | — | the one public sample is a fragment with no root object, rightly refused; writing it would drop opacity |
| PDF 1.4 (Acrobat 5) | `%PDF-1.4` | yes | yes | a page over 200 inches is scaled to fit |
| PDF 1.5 (Acrobat 6) | `%PDF-1.5` | yes | yes | a page over 200 inches is scaled to fit |
| PDF 1.6 (Acrobat 7) | `%PDF-1.6` | yes | yes |  |
| PDF/A-1b | `pdfaid:part 1` | untested | — |  |
| PDF 1.7 (ISO 32000-1) | `%PDF-1.7` | yes | yes |  |
| PDF/X-4 | `GTS_PDFXVersion` | untested | — |  |
| PDF/A-2b | `pdfaid:part 2` | untested | — |  |
| PDF 2.0 (ISO 32000-2) | `%PDF-2.0` | yes | — |  |
<!-- versions:end -->

What is known of the format part by part, and what is still unknown: [docs/formats/pdf.md](https://github.com/rodeobuild/rodeo/blob/main/docs/formats/pdf.md).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/pdf](https://github.com/rodeobuild/rodeo/tree/main/web/packages/pdf).
