# Third-party notices

@rodeo.build/pdf is licensed under MIT OR Apache-2.0 (LICENSE-MIT, LICENSE-APACHE). Parts of it follow the work of other projects:

## Fonts and shaping for other scripts

The package holds no font and no shaper: a program hands `ScriptFonts` (src/pdfScripts.ts) HarfBuzz (harfbuzzjs, MIT) and the font files, and it puts subsets of those fonts into the PDFs it writes. Rodeo uses Google's Noto fonts, which are under the SIL Open Font License 1.1; that licence lets a font be embedded in a document. The right-to-left order comes from bidi-js (MIT), a dependency. The TrueType subsetter (src/pdfEmbed.ts) was written for Rodeo from the OpenType and WOFF specifications.

## pdf.js

`src/pdfGlyphs.ts` is generated from pdf.js's src/core/glyphlist.js and its CFF standard strings, and `src/pdfStandard.ts` carries its encoding vectors, re-encoded as compact strings; `src/pdfFax.ts` and `src/pdfJbig2.ts` were written in Rodeo and compared with its src/core/ccitt.js and src/core/jbig2.js for the rules and tables (https://github.com/mozilla/pdf.js). pdf.js is licensed under the Apache License, Version 2.0 (the text is in LICENSE-APACHE).

```text
Copyright 2012 Mozilla Foundation
```

## The Adobe Glyph List

The glyph names in `src/pdfGlyphs.ts` and `src/pdfTextData.ts` are the Adobe Glyph List's (https://github.com/adobe-type-tools/agl-aglfn).

```text
Copyright 2002-2019 Adobe (http://www.adobe.com/).

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

Redistributions of source code must retain the above copyright notice,
this list of conditions and the following disclaimer.

Redistributions in binary form must reproduce the above copyright
notice, this list of conditions and the following disclaimer in the
documentation and/or other materials provided with the distribution.

Neither the name of Adobe nor the names of its contributors may be
used to endorse or promote products derived from this software without
specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Adobe Core 14 font metrics

The Helvetica advance widths in `src/pdfTextData.ts` and the standard fonts' widths in `src/pdfStandard.ts` are those of Adobe's Core 14 AFM files, as Adobe distributes them freely; the numbers are kept as Adobe gives them.
