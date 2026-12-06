# Encapsulated PostScript (.eps)

Encapsulated PostScript: a PostScript program for one page, with Adobe's Document Structuring Conventions (DSC) comments in front so a layout program can place it and read its bounding box without running it. Rodeo only writes EPS: the Export EPSF command draws the chosen layers as one EPSF-3.0 page, with paths, fills, strokes, dashes, clips, text and transparency. It reads no EPS, and Open refuses a .eps file. The format is Adobe's: EPSF 3.0 (1992) on top of PostScript Language Level 2, both in Adobe's free specifications (Encapsulated PostScript File Format Specification, and the PostScript Language Reference, third edition).

| | |
|---|---|
| Kind | page |
| Extensions | `.eps` (Open refuses it; export only) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#encapsulated-postscript-eps) has the EPSF 3.0 row |
| Byte notes | none in FORMAT.md. The spec is Adobe's EPSF specification (version 3.0) and the PostScript Language Reference, both free to read |
| Rodeo code | write: `web/src/export/eps.ts` (`pageEps`, the DSC header and the operator translation, `latin1`); `web/src/convert/write.ts` (the eps case); `web/src/export/pdf.ts` (`layersPage`, the content the PDF writer draws and this translates); `web/src/export/pageOps.ts` (reads those operators back) |
| Checks | `web/src/export/parts.check.ts` (covers the pieces `pageEps` is built from); no file of its own |
| References | Adobe EPSF 3.0 specification and the PostScript Language Reference, third edition (both free). The open-source survey in the scratchpad lists no EPS reader or writer entry; the references are the specs |
| Test files | `docs/learn/files/shapes-export.eps` (Rodeo's own export, for the tutorials). No EPS from another program is in the repo |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

The first line is the marker. Rodeo writes EPSF-3.0 with DSC level 2 (`%%LanguageLevel: 2`). The row is the one in [docs/VERSIONS.md](../VERSIONS.md#encapsulated-postscript-eps).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| EPSF 3.0 (1992) | `%!PS-Adobe-3.0 EPSF-3.0` on line 1 | DSC 3.0 comments, with `%%HiResBoundingBox` and the preview section; Rodeo writes the DSC comments but no preview | 🟡 written (VERSIONS.md ticks export); the preview section is not written; not read |
| PostScript Language Level 2 | `%%LanguageLevel: 2` | `setpagedevice`, `ISOLatin1Encoding`, `makefont`, `findfont` on the fonts; Rodeo uses all of these | 🟡 written at Level 2; no Level 3 operators; never run on a PostScript printer here |

## Ledger

Every part of the file Rodeo writes. The parts are the DSC comments, then the PostScript the page is made of.

### DSC header comments

Code: `web/src/export/eps.ts` (`pageEps`, the header lines)

- [ ] 🟡 **Version line** (`%!PS-Adobe-3.0 EPSF-3.0`) — EPSF 3.0 — Rodeo: writes — line 1 of every file
- [ ] 🟡 **`%%BoundingBox`** — EPSF 3.0 — Rodeo: writes — the page's size in points, rounded up to whole points, from 0 0
- [ ] 🟡 **`%%HiResBoundingBox`** — EPSF 3.0 — Rodeo: writes — the same box to two decimal places
- [ ] 🟡 **`%%Title`, `%%Creator`, `%%CreationDate`** — EPSF 3.0 — Rodeo: writes — the title from the drawing with parentheses and backslashes removed; the creator names Rodeo and the export command; the date is today's
- [ ] 🟡 **`%%DocumentNeededResources`** — DSC 3.0 — Rodeo: writes — lists the Helvetica family (Helvetica, Helvetica-Bold, Helvetica-Oblique, Helvetica-BoldOblique) as fonts the page needs
- [ ] 🟡 **`%%LanguageLevel`, `%%Pages`, `%%EndComments`** — DSC 3.0 — Rodeo: writes — level 2, one page
- [ ] 🟡 **`%%BeginProlog` … `%%EndProlog`** — DSC 3.0 — Rodeo: writes — the procedures `re` (rectangle from a point and sizes) and `latin1` (re-encodes a font to ISO Latin-1), both `bind`
- [ ] 🟡 **`%%Page: 1 1`** — DSC 3.0 — Rodeo: writes — one page, ended by `showpage`
- [ ] ⬜ **Preview section** (`%%BeginPreview` … `%%EndPreview`, or the DOS EPS binary header with TIFF or WMF preview) — EPSF 3.0 — Rodeo: — — not written; a program that needs a screen preview of the file shows none
- [ ] ⬜ **`%%BeginBinary`, `%%BeginData`, binary sections** — DSC 3.0 — Rodeo: — — not written; the file is all text
- [ ] ⬜ **`%%DocumentFonts`, `%%IncludeResource`, `%%BeginFeature`** — DSC 3.0 — Rodeo: — — not written; the fonts are named only in the needed-resources line

### Page setup

Code: `web/src/export/eps.ts` (`pageEps`, the `gsave`/`restore` at the page's ends, the translate for the box)

- [ ] 🟡 **Page content frame** (the page's `gsave`, `restore` pair) — PostScript Level 2 — Rodeo: writes — one save around the page, restored at the end before `end` and `showpage`
- [ ] 🟡 **`showpage` then `%%Trailer` and `%%EOF`** — DSC 3.0 — Rodeo: writes — `showpage` comes before `%%Trailer`; the DSC order asks for the trailer first, so a DSC checker may flag it (noted in Open questions)

### Graphics state

Code: `web/src/export/eps.ts` (the operator switch on the PDF operators, `stack`, `State`, `onWhite`)

- [ ] 🟡 **`gsave` and `grestore`** (PDF `q` and `Q`) — PostScript Level 2 — Rodeo: writes — the state stack, with a restore past the stack ignored
- [ ] 🟡 **Line width** (`setlinewidth`) — PostScript Level 2 — Rodeo: writes — from `w`
- [ ] 🟡 **Dashes** (`setdash`) — PostScript Level 2 — Rodeo: writes — the dash array and phase from `d`; the array is written raw
- [ ] ⬜ **Line cap and join** (`setlinecap`, `setlinejoin`, `setmiterlimit`) — PostScript Level 2 — Rodeo: — — the PDF writer's `J`, `j` and `M` are not translated, so PostScript's defaults apply
- [ ] 🟡 **Colour** (`setrgbcolor`) — PostScript Level 2 — Rodeo: writes — the fill and stroke colours are kept apart and the one a paint needs is set first; alpha is mixed with white (`onWhite`), not written as transparency
- [ ] ⬜ **Transparency** (`setgstate`, `ExtGState`, `setfillconstantalpha`) — PostScript Level 2 — Rodeo: — — not written; transparency is mixed onto white, so an object over a coloured area is shown as if on white
- [ ] ⬜ **Colour spaces other than RGB** (`setcmykcolor`, `setcolorspace`, `setcolor`, `sethsbcolor`, Lab and ICC) — PostScript Level 2 — Rodeo: — — the writer only writes `setrgbcolor`; a CMYK colour is converted to RGB by the PDF writer before this
- [ ] 🟡 **Current transformation** (`concat` for text matrices) — PostScript Level 2 — Rodeo: writes — the text matrix is applied with `concat` around each text run

### Paths

Code: `web/src/export/eps.ts` (the PDF path operators `m`, `l`, `c`, `h`, `re`, and the paint helper `paint`)

- [ ] 🟡 **`moveto`, `lineto`, `curveto`, `closepath`** — PostScript Level 2 — Rodeo: writes — PDF `m`, `l`, `c`, `h`; a PDF `re` uses the `re` procedure in the prolog
- [ ] 🟡 **`stroke`, `fill`, `eofill`** — PostScript Level 2 — Rodeo: writes — PDF `S`, `f`, `f*`; `B` and `B*` are written as a fill then a stroke in a save
- [ ] 🟡 **`clip` and `eoclip`** — PostScript Level 2 — Rodeo: writes — PDF `W` and `W*` set the clip for the next paint, with `newpath` after
- [ ] 🟡 **`newpath` after a path with no paint** (PDF `n`) — PostScript Level 2 — Rodeo: writes — the path is ended with `newpath` when no paint or clip follows
- [ ] ⬜ **`flattenpath`, `setflat`** — PostScript Level 2 — Rodeo: — — not written; the output device flattens curves

### Text

Code: `web/src/export/eps.ts` (the text operators in the switch, `latin1`, `FONTS`, the text render modes)

- [ ] 🟡 **Helvetica family** (`findfont`, `makefont`, `setfont`, the `latin1` re-encode) — PostScript Level 2 — Rodeo: writes — F1 to F4 as Helvetica, Helvetica-Bold, Helvetica-Oblique and Helvetica-BoldOblique, each re-encoded to ISO Latin-1 so accented text prints
- [ ] 🟡 **Text strings** (`show`) — PostScript Level 2 — Rodeo: writes — the PDF writer's Latin-1 strings, with the text's horizontal scale applied in the font matrix (`makefont`)
- [ ] 🟡 **Text render modes** (`charpath`, `stroke`, `fill`) — PostScript Level 2 — Rodeo: writes — mode 0 is filled text (`show`), mode 1 stroked outline text (`false charpath` then `stroke`), mode 2 both
- [ ] ⬜ **Other fonts** (embedded fonts, Type 1 or Type 3 programs, `definefont` of outside fonts) — PostScript Level 2 — Rodeo: — — not written; only the four Helvetica faces are used
- [ ] ⬜ **Character spacing and word spacing** (`ashow`, `widthshow`, `awidthshow`) — PostScript Level 2 — Rodeo: — — not written

### Pictures

Code: `web/src/export/eps.ts` (`imagesLeftOut`, the `Do` case that is left out)

- [ ] ⬜ **Image operators** (`image`, `colorimage`, `imagemask`) — PostScript Level 2 — Rodeo: — — not written; the caller is told how many images were left out
- [ ] ⬜ **Image data encodings** (`ASCII85Decode`, `DCTDecode`, `FlateDecode` filters on picture streams) — PostScript Level 2 — Rodeo: — — not written

## Open questions

- **`showpage` before `%%Trailer`.** The output calls `showpage` and then writes `%%Trailer` and `%%EOF`. The DSC order puts `%%Trailer` before the page's end, so a strict DSC checker may flag the file. Not tested with a checker.
- **No preview.** The file has no DOS or TIFF preview header, so a layout program that shows previews from the file shows a blank box until it runs the PostScript. The effect in the common programs is not checked.
- **Transparency is mixed onto white.** An object under a transparent one is shown as if on white. This matches the PDF writer's EPSF export but is not checked against a printer.
- **Line caps and joins are not written.** The PDF writer's `J` and `j` do not reach the file, so round caps in a drawing come out as butt caps.
- **Never run on a PostScript printer here.** The operators are the Level 2 set, but no output was run through Ghostscript or a printer in this sweep.

## Next

1. Run the output through Ghostscript (or another PostScript interpreter) on a set of outputs in the repo, to confirm it renders and has the same bounding box. Moves the Page content frame and Helvetica lines to ✅ once checked.
2. Write `%%Trailer` before `showpage` in DSC order, so strict DSC checkers accept the file. Moves the `showpage` line from 🟡 to ✅ once a checker has passed it.
3. Translate the PDF writer's `J`, `j` and `M` to `setlinecap`, `setlinejoin` and `setmiterlimit`. Moves the line cap and join line from ⬜ to 🟡.
4. Write a preview section (a TIFF or EPSI preview) so layout programs show the drawing. Moves the preview line from ⬜ to 🟡.
5. Write the images: `colorimage` with the picture's bytes, from the PDF writer's picture data, so pictures are not left out. Moves the image operators line from ⬜ to 🟡.
6. Set transparency with `setfillconstantalpha` where the PostScript interpreter supports it (Level 3), keeping the mix onto white as the fallback. Moves the transparency line from ⬜ to 🟡.
7. Add an EPS check file, in the style of `parts.check.ts`, that compares the output's comments and operators with the lists above. Lets the ✅ lines be ticked.
8. Read the DSC comments back (`%%BoundingBox` and the page count) so Rodeo can place its own EPS files. Moves the reading part to 🟡.
