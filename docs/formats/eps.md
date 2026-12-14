# Encapsulated PostScript (.eps)

Encapsulated PostScript: a PostScript program for one page, with Adobe's Document Structuring Conventions (DSC) comments in front so a layout program can place it and read its bounding box without running it. Rodeo writes EPS: File > Export > Export EPSF draws the chosen layers as one EPSF-3.0 page, with paths, fills, strokes, dashes, clips, text, pictures and opacity, and an EPSI screen preview in the header comments. Rodeo reads the header of an EPS file (its DSC comments, a DOS binary header and its preview) in `web/packages/eps/src/read.ts`, but it does not run the PostScript, and Open still refuses a .eps file. The format is Adobe's: EPSF 3.0 (1992) on top of PostScript Language Level 2, both in Adobe's free specifications (Encapsulated PostScript File Format Specification, and the PostScript Language Reference, third edition).

| | |
|---|---|
| Kind | page |
| Extensions | `.eps` (Open refuses it; export and the header reader only) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#encapsulated-postscript-eps) has the EPSF 3.0 row |
| Byte notes | none in FORMAT.md. The spec is Adobe's EPSF specification (version 3.0) and the PostScript Language Reference, both free to read |
| Rodeo code | the package `@rodeo.build/eps` ([web/packages/eps](../../web/packages/eps)), whose `src/info.ts` holds the version row and how files are told apart (`detect`). write: `web/packages/eps/src/write.ts` (`pageEps`, the DSC header, the operator translation, the prolog, `colour`, `pictureOps`); `web/packages/eps/src/epsPicture.ts` (`psPicture`: PNG and JPEG to PostScript image data, `ascii85`); `web/packages/eps/src/epsPreview.ts` (`pagePreview`: the page rasterised for the preview, `epsiPreview`); `web/src/convert/write.ts` (the eps case); `web/packages/pdf/src/write.ts` (`layersPage`, the content the PDF writer draws and this translates); `web/packages/pdf/src/pageOps.ts` (reads those operators back). read: `web/packages/eps/src/read.ts` (`readEps`, `epsiGrey`); Rust (`web/packages/eps/rust`, read.ts's `readEps` and `epsiGrey` and epsPicture.ts's `psPicture` and `ascii85` step for step, built to `eps.wasm`, 2026-12-09): `index.ts` and `epsPicture.ts` route through the module once a program hands it over; Export EPSF and the converter fetch it when the page has pictures (a 1200×1000 PNG made ready in 73 ms against 378); in Rust (2026-12-09): `web/packages/eps/rust/src/write.rs` (op 4, `pageEps`: the header, the prolog, the operators) and `preview.rs` (the EPSI preview), with `latin1.rs` (the Latin-1 glyph names), calling `rodeo-pdf`'s page operators; routed through `src/wasm.ts` (21 ms against 28.5 ms on the largest real page), the TypeScript kept as `pageEpsTs`; the editor's Export EPSF and the converter load eps.wasm first The page is made by `layersPage` (the pdf package): vwx.wasm operation 1116 when the drawing is held (Export EPSF's dialog readies it with `warmLayersPage`), else the TypeScript; the file itself is written here as before. Measured in `web/packages/pdf/src/layersPageHeld.check.ts` (2026-12-13, see RUST-COVERAGE.md's `layersPage` row). |
| Checks | `web/src/export/eps.check.ts` (the writer: DSC order, operators against the list, picture data decoded back, PNG and JPEG cases, preview, opacity); `web/src/import/eps.check.ts` (the header reader on Rodeo's file and a DOS-header file built in code; `EPS_SAMPLES=<folder>` walks public files); `web/src/export/parts.check.ts` (the EPS pieces join); `web/packages/eps/src/epsWasm.check.ts` (2026-12-09): `eps.wasm` against read.ts and epsPicture.ts, the same values or error to the bit, on 3,194 inputs (made-up EPS files, EPSI previews, DOS headers with TIFF and WMF sections, PNG and JPEG pictures, each whole, cut and scrambled, and the public samples); `web/packages/eps/src/epsWriteWasm.check.ts` (pageEps from eps.wasm against the TypeScript to the bit, the date sent in: 400 seeded made-up pages (text of every kind, PNG and JPEG pictures, hatches, gradients, see-through fills, every line style) and layersPage of every fifth public Vectorworks sample; `EPS_WRITE_ROUNDS`, `EPS_WRITE_SAMPLES`) `web/packages/pdf/src/layersPageHeld.check.ts`: the page from vwx op 1116 against `layersPage` in TypeScript, and the EPS written from each page byte for byte. |
| References | Adobe EPSF 3.0 specification and the PostScript Language Reference, third edition (both free). The references are the specs |
| Test files | `version-samples/eps/` (15 public files: EPSF 1.2, 2.0 and 3.0, a PostScript 2.0 file with no EPSF marker, Photoshop and Illustrator files with DOS headers; see SOURCES.tsv). Rodeo's own export of the fixture drawing and of three public drawings, rendered with Ghostscript |
| Last swept | 2026-12-08 against `b150c6a6`: interlaced PNGs written (the image operators line, Pictures left out); before that, 2026-12-07 against `fbb72e4c` |

## Versions

The first line is the marker. Rodeo writes EPSF-3.0 with DSC level 2 (`%%LanguageLevel: 2`). The row is the one in [docs/VERSIONS.md](../VERSIONS.md#encapsulated-postscript-eps).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| EPSF 1.2 (1987) | `%!PS-Adobe-2.0 EPSF-1.2` on line 1 | the first Illustrator art files; DSC comments with `%%TemplateBox`, no preview | 🟡 read (header only, public files golfer.eps and tiger.eps) |
| EPSF 2.0 | `%!PS-Adobe-2.0 EPSF-2.0` | gnuplot output; `%%BoundingBox: (atend)` put the box at the end | 🟡 read (header only, four public files) |
| EPSF 3.0 (1992) | `%!PS-Adobe-3.0 EPSF-3.0` on line 1 | DSC 3.0 comments, with `%%HiResBoundingBox` and the preview section | 🟡 written (VERSIONS.md ticks export): the EPSI preview is written, no DOS header; read (header, DOS header, TIFF size) on 8 public files |
| EPSF 3.0 with a DOS binary header | `C5 D0 D3 C6` at byte 0, then the PostScript and a TIFF or WMF section | Photoshop and Illustrator put a 30-byte (Photoshop, TIFF before the PostScript) or 32-byte (Illustrator, TIFF after it) header in front of the file | 🟡 read; not written |
| PostScript 2.0, no EPSF marker | `%!PS-Adobe-2.0` only | a PostScript file that is not EPS; the reader warns it may not place | 🟡 read with a warning |
| PostScript Language Level 2 | `%%LanguageLevel: 2` | `setpagedevice`, `ISOLatin1Encoding`, `makefont`, `findfont`, `image`, `colorimage`, `ASCII85Decode`, `DCTDecode`; Rodeo uses these | 🟡 written at Level 2; the Level 3 constant-alpha operators are guarded and never present in the interpreter tested here |

## Ledger

Every part of the file Rodeo writes or reads. The parts are the DSC comments, the preview, the DOS header, then the PostScript the page is made of.

### DSC header comments

Code: `web/packages/eps/src/write.ts` (`pageEps`, the header lines); `web/packages/eps/src/read.ts` (`readEps`, the comment loop)

- [x] ✅ **Version line** (`%!PS-Adobe-3.0 EPSF-3.0`) — EPSF 3.0 — Rodeo: writes, reads — line 1 of every file; read back by the reader and by Pillow 13 (its EPS reader takes the file)
- [x] ✅ **`%%BoundingBox`** — EPSF 3.0 — Rodeo: writes, reads — the page's size in whole points from 0 0; Ghostscript's `-dEPSCrop` PNG is the same size as the box (fixture 15648 × 8235 box, 15647 × 8235 PNG; Ladybug 1190 × 830 box, 1189 × 829 PNG; kiosk 72 × 69 box, 71 × 69 PNG: the render is cut to the high-resolution box, rounded down)
- [x] ✅ **`%%HiResBoundingBox`** — EPSF 3.0 — Rodeo: writes, reads — the same box to four decimal places, trailing zeros dropped (the ledger's earlier "two places" was wrong)
- [ ] 🟡 **`%%Title`, `%%Creator`, `%%CreationDate`** — EPSF 3.0 — Rodeo: writes, reads — the title from the file name, cut to 200 characters, with parentheses removed and any other non-ASCII character made `?`; the creator names Rodeo and the export command; the date is today's. Not checked against a file another program wrote with a title that needs a comment escape
- [x] ✅ **`%%DocumentNeededResources`** — DSC 3.0 — Rodeo: writes, reads — lists the Helvetica family (Helvetica, Helvetica-Bold, Helvetica-Oblique, Helvetica-BoldOblique) as fonts the page needs; read back as a list
- [x] ✅ **`%%LanguageLevel`, `%%Pages`, `%%EndComments`** — DSC 3.0 — Rodeo: writes, reads — level 2, one page; the reader gives the page count from the header only
- [x] ✅ **`%%BeginProlog` … `%%EndProlog`** — DSC 3.0 — Rodeo: writes — the procedures `re` (rectangle from a point and sizes), `latin1` (re-encodes a font to ISO Latin-1) and, when the page has opacity, `RodeoL3` (the Level 3 test); all `bind` or defined in `RodeoDict`
- [x] ✅ **`%%Page: 1 1`** — DSC 3.0 — Rodeo: writes — one page, ended by `showpage`
- [ ] 🟡 **Preview section** (`%%BeginPreview` … `%%EndPreview`, EPSI, 8-bit grey) — EPSF 3.0 — Rodeo: writes, reads — written in the header comments before `%%EndComments`: `width height 8 lines`, then hex lines of `% ` and 128 digits (under the 255 characters DSC allows), the rows running on across lines. The sample is the page drawn by `epsPreview.ts`: paths filled and stroked, opacity mixed on white, text greeked as bars, pictures as light grey boxes, clips ignored. Read by Pillow 13 (it takes the file) and by the reader (`epsiGrey` gives back the same samples). Fixed 2026-12-09 with the Rust port: every fill and stroke was painted as grey 0 or 1 (near black), the 0 to 1 shade never scaled to the bitmap's 0 to 255, so a preview showed black shapes; the shade is now scaled. Not read by any layout program here
- [ ] 🟠 **DOS binary header, TIFF preview** (`C5 D0 D3 C6`, PostScript offset and length, WMF and TIFF offsets and lengths, checksum) — EPSF 3.0 — Rodeo: reads — read: the four public Photoshop and Illustrator files give their sections (the Photoshop 30-byte header with the TIFF at byte 30 and the PostScript after it; the Illustrator 32-byte header with the PostScript at 32 and the TIFF after it; checksum `FFFF` in all four). Not written: the file's parts are strings and a binary part would change the caller's encoding (`write.ts`)
- [ ] 🟠 **DOS header WMF preview** — EPSF 3.0 — Rodeo: reads (offsets only) — no sample with a WMF section in the public set; the reader gives its section and checks it runs within the file; not decoded
- [ ] ⬜ **`%%BeginBinary`, `%%BeginData`, binary sections** — DSC 3.0 — Rodeo: — — not written; the file is all text. Public Photoshop file `1.eps` has `8BIM` image resources in its comments (not decoded)
- [ ] ⬜ **`%%DocumentFonts`, `%%IncludeResource`, `%%BeginFeature`** — DSC 3.0 — Rodeo: — — not written; the fonts are named only in the needed-resources line
- [ ] 🟠 **`%%BoundingBox: (atend)`** — DSC 2.0/3.0 — Rodeo: reads — the reader takes the box written after `%%Trailer` (gnuplot's `zero_bb_trailer.eps`, box 0 0 460 352), and warns when there is none; not written by Rodeo. The wasm Ghostscript does not take that box: it renders the file at letter size (612 × 792), so the reader and Ghostscript disagree on this file
- [ ] 🟠 **Illustrator's client comments** (`%ADOBeginClientInjection`, `%ADO_DSC_Encoding`, `%AI8_CreatorVersion`, `%%DocumentData: Clean7Bit`) — Adobe — Rodeo: reads — the reader keeps no comment except the DSC ones it names; the public Illustrator 16.0 files carry them (`illuCS6_preview.eps`)
- **No size gate on the held export (2026-12-14).** The Export EPSF page (vwx op 1116) goes to vwx.wasm for any drawing with objects once warmed (was 300 objects or more): the first export after the warm-up is 3 to 40 times faster than the TypeScript's on the public samples of 1 to 137 objects, and warm the module is faster from 7 objects (see RUST-COVERAGE.md). On the 1-object sample it is level warm.

### Page setup

Code: `web/packages/eps/src/write.ts` (`pageEps`, the `save`/`restore` pair at the page's ends, the translate for the box)

- [x] ✅ **Page content frame** (`save` … `restore`) — PostScript Level 2 — Rodeo: writes — one save around the page, restored before `end` and `showpage`; the check file's renders are the page's size
- [ ] 🟡 **`showpage` then `%%Trailer` and `%%EOF`** — DSC 3.0 — Rodeo: writes — `showpage` comes before `%%Trailer`, which is the page then the trailer. The earlier ledger note said the DSC order wants `%%Trailer` first; reading the structure again, the trailer follows the last page, so the order is kept. The DSC text itself was not fetched (the copy found was not reachable), so this stays 🟡 until a DSC checker confirms it
- [ ] 🟡 **PostScript defaults at the page's start** (`0 setlinecap 0 setlinejoin 10 setmiterlimit`) — PostScript Level 2 — Rodeo: writes — set after `save`, so the page does not depend on the state a printer left

### Graphics state

Code: `web/packages/eps/src/write.ts` (the operator switch on the PDF operators, `stack`, `State`, `colour`)

- [x] ✅ **`gsave` and `grestore`** (PDF `q` and `Q`) — PostScript Level 2 — Rodeo: writes — the state stack, with a restore past the stack ignored; render checks show each object's colour and width left as they were
- [ ] 🟡 **Line width** (`setlinewidth`) — PostScript Level 2 — Rodeo: writes — from `w`; the rendered outlines of the fixture drawing and the Ladybug drawing show the widths the PDF writer gave
- [ ] 🟡 **Dashes** (`setdash`) — PostScript Level 2 — Rodeo: writes — the dash array and phase from `d`; the array is written raw and the phase is written as the PDF's last number (0). No dashed line was rendered and checked
- [ ] 🟡 **Line cap and join** (`setlinecap`, `setlinejoin`, `setmiterlimit`) — PostScript Level 2 — Rodeo: writes the defaults only — `J`, `j` and `M` are translated when they appear, but `pdf.ts` never writes them, so every file has PostScript's defaults (butt caps, mitre joins, limit 10), the same as the PDF's. A drawing's round caps would need `pdf.ts` to write `J`, `j` (a diff for the PDF writer's owner)
- [ ] 🟡 **Colour** (`setrgbcolor`) — PostScript Level 2 — Rodeo: writes — the fill and stroke colours are kept apart and the one a paint needs is set first; opacity mixed with white (`onWhite`) unless the interpreter has the Level 3 constant-alpha operator (see Transparency)
- [x] ✅ **Current transformation** (`concat` for the page's `cm` and text matrices) — PostScript Level 2 — Rodeo: writes — the picture and text placements render where the PDF puts them (checked on the picture files and the fixture's text)
- [ ] 🟡 **Transparency** (the constant-alpha operators `.setfillconstantalpha` and `.setstrokeconstantalpha`, guarded by `where`) — PostScript Level 3 — Rodeo: writes — the guard is in the file only when the page has opacity; the wasm Ghostscript build tried (`@jspawn/ghostscript-wasm` 0.0.2) has neither operator (checked with `where` on each name), so the mix onto white is what shows. No interpreter with the operator was found to prove the other branch
- [ ] ⬜ **Colour spaces other than RGB** (`setcmykcolor`, `setcolorspace`, `setcolor`, `sethsbcolor`, Lab and ICC) — PostScript Level 2 — Rodeo: — — the writer only writes `setrgbcolor`; a CMYK colour is converted to RGB by the PDF writer before this

### Paths

Code: `web/packages/eps/src/write.ts` (the PDF path operators `m`, `l`, `c`, `h`, `re`, and the paint helper `paint`)

- [x] ✅ **`moveto`, `lineto`, `curveto`, `closepath`** — PostScript Level 2 — Rodeo: writes — PDF `m`, `l`, `c`, `h`; a PDF `re` uses the `re` procedure in the prolog; the render checks show the fixture's boxes and circle
- [x] ✅ **`stroke`, `fill`, `eofill`** — PostScript Level 2 — Rodeo: writes — PDF `S`, `f`, `f*`; `B` and `B*` are written as a fill then a stroke in a save; rendered on the fixture, the Ladybug drawing and the kiosk drawing
- [ ] 🟡 **`clip` and `eoclip`** — PostScript Level 2 — Rodeo: writes — PDF `W` and `W*` set the clip for the next paint, with `newpath` after. Not rendered with a clip in view: the preview ignores clips (its only approximation)
- [x] ✅ **`newpath` after a path with no paint** (PDF `n`) — PostScript Level 2 — Rodeo: writes — the path is ended with `newpath` when no paint or clip follows
- [ ] ⬜ **`flattenpath`, `setflat`** — PostScript Level 2 — Rodeo: — — not written; the output device flattens curves

### Text

Code: `web/packages/eps/src/write.ts` (the text operators in the switch, `latin1`, `FONTS`, the text render modes)

- [x] ✅ **Helvetica family** (`findfont`, `makefont`, `setfont`, the `latin1` re-encode) — PostScript Level 2 — Rodeo: writes — F1 to F4 as Helvetica, Helvetica-Bold, Helvetica-Oblique and Helvetica-BoldOblique; the word "Rodeo" in the fixture renders in Helvetica
- [ ] 🟡 **Text strings** (`show`) — PostScript Level 2 — Rodeo: writes — the PDF writer's strings, with the text's horizontal scale in the font matrix (`makefont`): Latin-1 and cp1252's extras (euro, dashes, curly quotes) through a Latin-1 copy of each Helvetica face (`RodeoLatin`); Latin Extended, Greek and Cyrillic through a copy of Helvetica with the glyph names the PDF's extra fonts use; arrows and maths signs through a copy of Symbol. CJK text (and the CJK-only symbols, ※ ① ㎡) is left out and counted in the export's notes, since CID fonts aren't written here. Cyrillic glyphs are named in the glyph list's afii series (afii10033 for П), as Adobe's Cyrillic fonts and Ghostscript's Helvetica name them (they have no uni0410 names). Checked in Ghostscript (wasm, 2026-12-07): Latin-1, cp1252, Latvian, Polish, Czech, Greek, Cyrillic, arrows and maths signs draw; real printers not tried
- [ ] 🟡 **Text render modes** (`charpath`, `stroke`, `fill`) — PostScript Level 2 — Rodeo: writes — mode 0 is filled text (`show`), mode 1 stroked outline text (`false charpath` then `stroke`), mode 2 both. Not rendered with a mode other than 0
- [ ] ⬜ **Other fonts** (embedded fonts, Type 1 or Type 3 programs, `definefont` of outside fonts) — PostScript Level 2 — Rodeo: — — not written; only the four Helvetica faces are used
- [ ] ⬜ **Character spacing and word spacing** (`ashow`, `widthshow`, `awidthshow`) — PostScript Level 2 — Rodeo: — — not written

### Pictures

Code: `web/packages/eps/src/write.ts` (`pictureOps`, the `Do` case); `web/packages/eps/src/epsPicture.ts` (`psPicture`, `ascii85`)

- [x] ✅ **Image operators, grey and RGB** (`image`, `colorimage`, with `currentfile /ASCII85Decode filter` as the data) — PostScript Level 2 — Rodeo: writes — a PNG (grey, RGB, palette, grey or RGB with alpha, plain or interlaced) is decoded to 8-bit samples and written as ASCII85, an interlaced one's seven passes put back in place by the row routines the PNG readers share (`web/packages/codecs/src/pngInterlace.ts`); the unit square maps the picture with its row 0 at the top. Proved: the check decodes the data back to the samples (RGB 2 × 2, grey 2 × 2, palette 4 × 1, 16-bit RGB 2 × 1 keeping the high byte; 2026-12-08: an interlaced PNG of every colour type and bit depth at 1 × 1, 3 × 2 and 9 × 7 gives the same samples as its plain twin), and Ghostscript renders the RGB and grey pictures in the right place and colours. A picture drawn twice is written once in the file's data and drawn twice (checked)
- [x] ✅ **JPEG pictures** (`/DCTDecode` filter in the file, grey or RGB) — PostScript Level 2 — Rodeo: writes — the JPEG's own bytes are ASCII85-encoded and read through `/ASCII85Decode filter /DCTDecode filter`; the check decodes them back to the file's bytes, and Ghostscript renders a 4 × 2 JPEG with its colours. Baseline and progressive only; a CMYK JPEG is left out (its Adobe inverted colours need a decode array the writer doesn't set)
- [ ] 🟡 **Pictures left out** — PostScript — Rodeo: — — counted as `imagesLeftOut` and told to the caller (the app's toast, and the convert notes): a CMYK JPEG, a PNG over 16 M samples, a picture of an unknown format, a name the page does not hold
- [ ] 🟡 **Image data encodings** (`ASCII85Decode`, `DCTDecode`) — PostScript Level 2 — Rodeo: writes — ASCII85 for all picture data, DCT for JPEGs. `FlateDecode` is Level 3, so PNG pixels are decoded rather than passed through. The ASCII85 text is about a quarter bigger than the samples
- [ ] ⬜ **Image masks and soft masks** (`imagemask`, `/SMask`) — PostScript — Rodeo: — — a PNG's alpha is mixed onto white in the picture, not kept as a mask; a 1-bit mask (`imagemask`) is not written

### Preview and header reading (packages/eps/src/read.ts)

Code: `web/packages/eps/src/read.ts` (`readEps`, `epsiGrey`, `tiffSize`)

- [ ] 🟡 **Header reader** — EPSF 1.2 to 3.0 — Rodeo: reads (header only, no PostScript run) — the version line, bounding boxes (including `(atend)`), title, creator, creation date, pages, language level, needed fonts, the DOS sections, the TIFF's size and the EPSI size. A file that is not EPS is refused with an Error; a damaged DOS section is found again by its `%!` line, with a warning. Not wired into Open: a diff for the app's Open path, with the box as the placed size
- [ ] 🟠 **Placing an EPS as a picture** — EPSF — Rodeo: — — needs the preview (the TIFF or the EPSI samples are read); not done: it is the app's job, not the reader's

## Open questions

- **Fixed in the reader with the Rust port (2026-12-09).** An EPSI preview whose lines end in CR alone now reads (it gave no preview); a `%%DocumentNeededResources` line with hundreds of thousands of names no longer throws (a spread of them overflowed the stack); a DOS header's TIFF size read as a LONG is now told by the entry's type at +2 (the code tested the value's low half, so a width of 70,000 read as 4,464). The public samples read the same before and after.
- **`showpage` before `%%Trailer`.** The output calls `showpage`, then writes `%%Trailer` and `%%EOF`. The structure of DSC puts the trailer after the last page, so this is the DSC order, and the earlier note that it should come first looks wrong. The DSC text was not fetched in this sweep (the Adobe copy found was unreachable), so a DSC checker has still to confirm it. The EPSF specification also allows `showpage` in an EPS file if the importer neutralises it.
- **No DOS header.** Rodeo writes an EPSI preview, not a DOS header with a TIFF. The writer's output is text (its callers take strings), and a binary part would change `write.ts` (not this file's to change). Programs that read only the DOS header's TIFF show no preview of Rodeo's files. A layout program that reads EPSI here was not tested (Pillow reads the file's box, not the preview).
- **EPSI at 8 bits.** Some readers take only 1-bit EPSI previews. Eight-bit grey was chosen for legibility; 1-bit would be the safer choice for old layout programs.
- **Transparency is mixed onto white.** An object under a transparent one is shown as if on white. The Level 3 operators are guarded but no interpreter here has them.
- **Line caps and joins never differ from PostScript's defaults.** The PDF writer writes no `J`, `j` or `M`, so the translation has nothing to translate yet.
- **`%%BoundingBox` and ink.** Ghostscript's `-sDEVICE=bbox` reports the painted extent, which sits inside the declared box (it printed `-1 0 403 2448` for a box of `0 0 403 2448` on an Illustrator file). The render's size is the declared box, so that is the number that agrees with `%%BoundingBox`.
- **Public EPS with `(atend)` and no trailer box.** None in the public set; the reader warns. Ghostscript's `-dEPSCrop` gave no PNG for `reqd_showpage.eps` (PostScript 2.0, no EPSF marker, box 0 0 553 475): that file is PostScript, not EPS, and a placing program may refuse it.
- **The 8BIM resources and client injections in Photoshop and Illustrator files** are not decoded. They are kept out of the reader's output.

## Next

1. Confirm the DSC order (`%%Trailer` after the last page, `showpage` before it) against the DSC text, or with a DSC checker, and then tick the trailer line.
2. Write a DOS header with a TIFF preview, if the writer may take a binary part: a small change to `write.ts` (the `encodeParts` of a binary piece) and the parts type in `eps.ts`. Moves the DOS line to 🟡 written.
3. Wire `readEps` into Open, so a .eps opens as a placed picture (its box, its preview) rather than being refused. A change to the app code; how it is placed is not decided.
4. Render a clipped drawing and a dashed one with Ghostscript, and a Latin-1 accented text, to tick the clip, dash and text lines.
5. Find a drawing with pictures in a public file (a Rodeo-readable one with raster images) and export it, so the picture path is proved on a real drawing and not only on built PNG and JPEG bytes.
6. Find a Level 3 PostScript interpreter that has `.setfillconstantalpha` (a newer Ghostscript build or another interpreter), and test the guarded branch on it.
7. Ask the PDF writer's owner for `J`, `j` and `M` (line caps and joins from the drawing), so the translation has something to translate.
8. Read the rest of the public Photoshop and Illustrator headers (the `8BIM` resources and the client comments) if a layout program needs them.
