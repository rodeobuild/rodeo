# PDF (.pdf)

Adobe's Portable Document Format, published as ISO 32000-1 (PDF 1.7) and ISO 32000-2 (PDF 2.0), with Adobe's PDF Reference free to read. A file is a header line, a run of numbered objects (numbers, names, strings, arrays, dictionaries and streams), a cross-reference table or stream that says where each object is, and a trailer that names the catalogue. A page's drawing is a stream of postfix operators (`m l c re f S Tj Do` and so on). Rodeo reads one page at a time: its line work and fills as vector paths (with their dashes, caps and joins, and cut to a rectangular clip), its text (through each font's ToUnicode map or its encoding, and the Core 14 widths for a standard font with no `/Widths`) and its pictures placed at their boxes, with no fonts' outlines. It also draws the page's annotations from their normal appearances, leaves out the optional content groups the default configuration hides, and names each group a path, text or picture is drawn in. It writes its own PDF, one page per layer, as 1.4, 1.5, 1.6 (the default) or 1.7, using the standard Helvetica font without embedding and no compression on the content streams.

| | |
|---|---|
| Kind | page |
| Extensions | `.pdf` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#pdf-pdf) has the import/export tick for every version |
| Byte notes | none in FORMAT.md. The spec is ISO 32000-1 and -2 (paid ISO copies); Adobe's PDF Reference 1.7 is the free equivalent for 1.7 |
| Rodeo code | read: `web/src/import/pdf.ts` (the lexer, object scan, filters, fonts, pictures, clipping, layers, annotations and the page drawing), `web/src/import/pdfStandard.ts` (Core 14 widths and the built-in encodings, generated), `web/src/import/pdfFont.ts` (embedded TrueType, Type 1 and CFF programs: cmap, hmtx, built-in encodings), `web/src/import/pdfGlyphs.ts` (the Adobe Glyph List and ZapfDingbats' names, generated), `web/src/import/pdfIcc.ts` (ICC matrix/TRC and gray profiles to sRGB; CMYK lut8 and lut16 A2B1 or A2B0 tables), `web/src/import/pdfCMap.ts` (predefined CMaps from `web/public/cmaps/`: code space, CID ranges, the Japan1 characters), `web/src/app/pdfImport.ts` (File > Import PDF…: places the page, composites a JPEG's soft mask, cuts a JPEG a clip crosses), `web/src/convert/read.ts` (the converter's PDF page); write: `web/src/export/pdf.ts` (the writer), `web/src/export/pdfImage.ts` (image XObjects from PNG and JPEG), `web/src/export/flate.ts` (deflate for images that have transparency), `web/src/export/pageOps.ts` (reads the writer's operators back for EPS and EMF) |
| Checks | `web/src/import/pdf.check.ts` (115 cases built in code: pictures, UserUnit, optional content, clipping (paths, PNG and JPEG pictures, text runs), dashes, caps and joins, standard and embedded fonts (TrueType cmap and hmtx, Type 1 and CFF encodings, the glyph list, ZapfDingbats), encodings, shadings of types 1 to 7 and functions 0, 2, 3 and 4, tiling and shading patterns, ICC profiles (matrix/TRC and CMYK lut8 A2B0 tables, synthetic; a lut16 table against the same lut8 samples), predefined CMaps (code space and CID ranges read as keys, a CID's width and Japan1 character, a Unicode CMap text, a missing CMap file, the radical preference), an incremental update that deletes an object, Lab, annotations; with `PDF_SAMPLES=<folder>` one row per file, and the CMaps from `web/public/cmaps/`), `web/src/export/pdfVersion.check.ts` (writes 1.4 to 1.7, reads each back with `openPdf`, checks headers, `/UserUnit` and the note; its big-page line still expects the old half size, see the report), `web/src/convert/check.ts` (writes the fixture as PDF and reads it back) |
| References | ISO 32000-1 (PDF 1.7) and ISO 32000-2 (PDF 2.0); Adobe's PDF Reference 1.7 (free); pdf.js (Apache-2.0, a reader); pdfium (BSD-3-Clause, Chromium's reader, named in VERSIONS.md as the drawing check); Poppler (GPL-2.0, named in the import commit as the reference drawing); qpdf (Apache-2.0, `qpdf --check`); MuPDF (AGPL-3.0). The open-source survey in the scratchpad has no PDF entry; the licences here are from the projects and not re-checked in this sweep |
| Test files | public third-party files in `version-samples/pdf/` (pdf.js test corpus, Apache-2.0; SOURCES.tsv has the URL of each): one each for 1.3 to 2.0 (`1.3/redhat_1_3.pdf` a fragment, refused), plus `1.7/perf_structure_optional_content.pdf` (three layers, OCGs in the default configuration), `1.7/perf_paths_clips.pdf`, `1.4/axial_shading_pattern_matrix.pdf`, `1.5/ShowText-ShadingPattern.pdf`, `1.7/bug1671312_ArialNarrow.pdf`, `1.7/perf_shadings_colorspaces.pdf`, `1.7/shading_extend.pdf`, `1.7/text_layer_symbols.pdf`, `1.1/clippath.pdf`, and two pdfium shading files, `1.7/pdfium_shade_1_7.pdf` (types 1 to 7, one Lab shading) and `1.7/pdfium_shade_tensor_1_7.pdf` (types 6 and 7 in DeviceCMYK). The pdfium files come from its `.in` templates, expanded by a script, so they are not byte-identical to pdfium's output (licence BSD-3-Clause). Rodeo's own exports in `docs/learn/files/*.pdf`. Batch 11 added seven more pdf.js files (1.3 `ArabicCIDTrueType.pdf`; 1.4 `90ms_rksj_h_sample.pdf`, `SimFang-variant.pdf`, `bug886717.pdf`; 1.5 `cidfont_cmap_overflow.pdf`, `cmykjpeg.pdf`; 1.6 `issue16176.pdf`) with rows in `version-samples/pdf/SOURCES.tsv` (that file did not exist before; the earlier files have no rows yet). `1.3/redhat_1_3.pdf` is the same bytes as pdf.js's `REDHAT-1531897-0.pdf`, so no whole copy exists there either. Each check builds its PDFs in code |
| Last swept | 2026-12-06 against `5c31c514` |

## Versions

The header is `%PDF-1.x` (or `%PDF-2.0`) in the first 1024 bytes. Rodeo's reader does not read the version number: it looks for `%PDF` and then reads every file the same way, so a version changes what the writer does, not what the reader accepts. The rows are the ones in [docs/VERSIONS.md](../VERSIONS.md#pdf-pdf).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| PDF 1.3 (Acrobat 4) | `%PDF-1.3` | the base of this ledger: no object streams, no cross-reference streams, no transparency. The one file tried, `redhat_1_3.pdf` (pdf.js, 871 bytes), is a fragment: its three object headers hold no page tree and no catalogue (its `/Root 8 0 R` object isn't in the file), so it is refused with "no page catalogue", which is right; writing it would drop opacity, so the writer doesn't | 🟡 reader: a 1.3 file with its whole body (none tried yet) is unverified; writer ⬜ |
| PDF 1.4 (Acrobat 5) | `%PDF-1.4` | transparency: the ExtGState `/CA` and `/ca` opacities, which the writer uses for half-transparent fills and drop shadows | 🟡 read and written; for a page within 200 inches the writer's 1.4 file differs from its 1.5, 1.6 and 1.7 files only in the header |
| PDF 1.5 (Acrobat 6) | `%PDF-1.5` | object streams and cross-reference streams. The writer still writes a classic table, and only the header differs from 1.4 (pdfVersion.check.ts); the reader reads object streams, and cross-reference streams only as a fallback for the trailer | 🟡 read and written |
| PDF 1.6 (Acrobat 7) | `%PDF-1.6` | `/UserUnit`, a page's size in user units. The writer uses it for a page over 200 inches (its default version, so the default file); the reader multiplies the page and its matrix by it | 🟡 the writer's default; the reader applies `/UserUnit` (checked on built files; no public file with it yet) |
| PDF/A-1b | `pdfaid:part 1` in the XMP metadata | a PDF 1.4 profile for archiving: all fonts embedded, no transparency, XMP metadata. The writer doesn't write XMP or embed fonts | ⬜ no file tried; writer ⬜ |
| PDF 1.7 (ISO 32000-1) | `%PDF-1.7` | ISO 32000-1 itself. Same layout as 1.6 in the writer (only the header changes, checked); the reader needs nothing new | 🟡 read and written |
| PDF/X-4 | `GTS_PDFXVersion` in the Info or OutputIntents | a print profile on 1.6: output intent with an ICC profile, Trim and Bleed boxes. The reader ignores the boxes and the intent | ⬜ no file tried; writer ⬜ |
| PDF/A-2b | `pdfaid:part 2` in the XMP metadata | a PDF 1.7 profile, allows object streams and JPEG 2000 pictures (which the reader counts and leaves out) | ⬜ no file tried; writer ⬜ |
| PDF 2.0 (ISO 32000-2) | `%PDF-2.0` | AES-256 encryption (revision 6), which Rodeo refuses with the rest of encrypted files; other 2.0 additions are not read | 🟡 read (VERSIONS.md ticks it; no 2.0 file is in the repo); writer ⬜ |

## Ledger

Every part of the file, from the outside in. Status marks are in [README.md](README.md).

### Header, objects and the file's structure

Code: `web/src/import/pdf.ts` (`Lexer`, `scanObjects`, `Reader.open`, `Reader.get`, `parseAt`)

- [ ] 🟡 **Header line** — all — Rodeo: reads — `%PDF` must appear in the first 1024 bytes or the file is refused; the version digits are not read
- [x] ✅ **Binary comment after the header** — all — Rodeo: — — a `%` comment line (the writer's four high bytes) is skipped by the lexer; comments carry nothing
- [ ] 🟡 **Indirect objects** — all — Rodeo: reads — found by scanning for `n g obj` (object number up to 10 digits, preceded by whitespace, a delimiter or a letter, as `endobj4 0 obj` in some writers' output), so a damaged or missing xref doesn't matter; the last definition of a number wins, as an incremental update's would; `endobj` is not checked
- [ ] 🟡 **Object streams** (`/Type /ObjStm`, `/N`, `/First`) — 1.5 on — Rodeo: reads — the index pairs are read and the packed objects served; a plain definition of the same number beats a packed one whatever the update order; a stream that won't decode loses its objects
- [ ] 🟡 **Cross-reference table** (`xref`, `0000000000 65535 f`) — all — Rodeo: reads (free entries) — the `/Prev` chain is followed from the last `startxref`; a free entry deletes its object when it is in the newest section that mentions the object and the object was defined before that section (a later definition brings it back), so an object an incremental update deleted no longer resolves to its older copy (checked on an update built in the check). Objects are still found by scanning, not by the table's offsets; a damaged chain stops where it breaks
- [ ] 🟡 **Cross-reference stream** (`/Type /XRef`, `/W`, `/Index`, `/Prev`) — 1.5 on — Rodeo: reads (free entries) — read as a section of the `/Prev` chain: `/W` and `/Index` give its type-0 (free) entries, which delete objects as a table's do; also the fallback trailer (the last XRef stream with `/Root`). Its type-1 and type-2 offsets are not used. Not yet checked on a public file with a free entry
- [ ] 🟡 **Trailer** (`/Root`, `/Encrypt`, `/Info`, `/ID`, `/Prev`) — all — Rodeo: reads — the last `trailer` dictionary's `/Root` and `/Encrypt`; `/Prev` is followed for the free entries of older sections; `/Info` and `/ID` are not read
- [ ] 🟠 **Linearization** (first-page dictionary, hint streams) — 1.2 on — Rodeo: — — found by the scan like any object; the first-page table and hint streams are not used, so a linearized file reads as an ordinary one
- [ ] 🟠 **Encryption dictionary** (`/Encrypt` in the trailer) — all — Rodeo: — — detected and the file refused with "this PDF is encrypted"; nothing decrypted
- [ ] ⬜ **Standard security handler** (ISO 32000 §7.6: `/Filter /Standard`, `/V`, `/R`, `/O`, `/U`, RC4 and AESV2/AESV3, user and owner passwords) — all — Rodeo: — — not started; 2.0 adds AES-256 (R6)
- [ ] ⬜ **Public-key security handler** (`/Adobe.PubSec`) — all — Rodeo: — — not started

### Syntax: basic objects

Code: `web/src/import/pdf.ts` (`Lexer.token`, `Lexer.object`, `Lexer.literal`, `Lexer.hex`, `Lexer.name`)

- [ ] 🟡 **Numbers, booleans, null** — all — Rodeo: reads — integers and reals through `parseFloat` (a second dot is dropped); a token that isn't a number becomes an operator; no exponent forms (none are in the spec)
- [ ] 🟡 **Names** (`/Name`, `#xx` escapes) — all — Rodeo: reads — escapes decoded to bytes as Latin-1 characters; names are compared as text
- [ ] 🟡 **Literal strings** (`( … )`, nested parentheses, `\n \r \t \b \f \( \) \\`, octal, line continuation) — all — Rodeo: reads — every escape the spec lists is handled; a bare CR at a line end is taken as a continuation
- [ ] 🟡 **Hexadecimal strings** (`<…>`, odd digit count padded with 0) — all — Rodeo: reads
- [ ] 🟡 **Arrays and dictionaries** (`[ ]`, `<< >>`, keys that aren't names are skipped) — all — Rodeo: reads — a dictionary with an odd entry (a value with no key) keeps the entries before it
- [ ] 🟡 **Indirect references** (`n g R`) — all — Rodeo: reads — followed on every `get`, cached per object; a reference to a missing object gives null

### Filters

Code: `web/src/import/pdf.ts` (`inflate`, `lzw`, `asciiHex`, `ascii85`, `runLength`, `unpredict`, `Reader.undo`); `web/src/export/flate.ts` (`deflate`, `inflate`, used by the writer)

- [ ] 🟡 **FlateDecode** (`Fl`; zlib, or raw deflate when the header is not zlib's) — 1.2 on — Rodeo: reads (both) — the browser's `DecompressionStream`; a damaged stream keeps what decoded before the damage
- [ ] 🟡 **LZWDecode** (`LZW`, `/EarlyChange`) — 1.2 on — Rodeo: reads — 9 to 12-bit codes, clear and end codes; not checked against a file in the repo
- [ ] 🟡 **ASCIIHexDecode** (`AHx`) — 1.2 on — Rodeo: reads
- [ ] 🟡 **ASCII85Decode** (`A85`, `z` shortcut, `~>` end, optional `<~`) — 1.2 on — Rodeo: reads
- [ ] 🟡 **RunLengthDecode** (`RL`) — 1.2 on — Rodeo: reads
- [ ] 🟡 **DCTDecode** (`DCT`, JPEG) — 1.2 on — Rodeo: reads (as a picture only) — a JPEG must be the last filter; its bytes go out as they are; only 8-bit gray and RGB JPEGs are read as pictures, and CMYK JPEGs are counted and left out
- [ ] 🟡 **Predictors** (`/Predictor` 2 TIFF, 10 to 15 PNG, `/Colors`, `/BitsPerComponent`, `/Columns`) — 1.2 on — Rodeo: reads — PNG row filters 0 to 4 read; the TIFF predictor only at 8 bits, and at other depths the data is returned unpredicted without a message
- [ ] 🟠 **JPXDecode** (JPEG 2000) — 1.5 on — Rodeo: — — a picture in it is counted as "pictures in other formats" and left out; the codestream is not read
- [ ] 🟠 **CCITTFaxDecode** (G3, G4 fax) — 1.1 on — Rodeo: — — counted and left out
- [ ] 🟠 **JBIG2Decode** (`/JBIG2Globals`) — 1.4 on — Rodeo: — — counted and left out
- [ ] ⬜ **Crypt filter** (`/Crypt`, `/Identity`) — 1.5 on — Rodeo: — — not started (none is read, so none is reached)

### Page tree and page boxes

Code: `web/src/import/pdf.ts` (`listPages`, `pageBox`, `openPdf`)

- [ ] 🟡 **Page tree** (`/Type /Pages`, `/Kids`, `/Type /Page`) — all — Rodeo: reads — leaves in order, cycles skipped, at most 10,000 pages; `/Count` is not read
- [ ] 🟡 **Inherited entries** (`/Resources`, `/MediaBox`, `/CropBox`, `/Rotate` from the parents) — all — Rodeo: reads
- [ ] 🟡 **MediaBox** — all — Rodeo: reads — the page's base box; 612 by 792 points when absent or with fewer than four numbers
- [ ] 🟡 **CropBox** — all — Rodeo: reads — intersected with the MediaBox; the page is the box, or the MediaBox when the intersection is empty
- [ ] 🟡 **Rotate** (multiples of 90, inherited) — all — Rodeo: reads — the page is turned so it is read as it shows
- [ ] ⬜ **BleedBox, TrimBox, ArtBox** — all — Rodeo: — — not read (print boxes; PDF/X files carry them)
- [ ] 🟡 **UserUnit** (`/UserUnit`, 1.6 on) — 1.6 on — Rodeo: reads — the page's size and its matrix are multiplied by it, so the writer's large pages read back at full size; checked on built files only, no public file with `/UserUnit` yet (pdfVersion.check.ts still expects the old half size)
- [ ] ⬜ **Group and transparency** (`/Group`, `/Trans`) — 1.4 on — Rodeo: — — not read; no knockout or isolation is applied
- [ ] ⬜ **Page-level entries Annots, Metadata, PieceInfo, Tabs, StructParents** — all — Rodeo: — — not read

### Graphics state and path operators

Code: `web/src/import/pdf.ts` (`Painter.draw`, the `switch` on the operator)

- [ ] 🟡 **Graphics state stack** (`q`, `Q`) — all — Rodeo: reads — the whole state is copied; an unbalanced `Q` is ignored
- [ ] 🟡 **Current transformation matrix** (`cm`) — all — Rodeo: reads — composed in order; the page's own base matrix (crop box, rotation) is the first one
- [ ] 🟡 **Path construction** (`m`, `l`, `c`, `v`, `y`, `h`, `re`) — all — Rodeo: reads — curves are flattened into 2 to 32 straight pieces; `re` is four lines and a close; `h` restarts the path at its start
- [ ] 🟡 **Path painting** (`S`, `s`, `f`, `F`, `f*`, `B`, `B*`, `b`, `b*`, `n`) — all — Rodeo: reads — stroked and filled as the page paints them; `n` paints nothing; a filled path's holes are found by nesting, and a path with more than 200 subpaths (`MAX_NESTED_SUBPATHS`) isn't searched for holes
- [ ] 🟡 **Line width** (`w`, and `/LW` in an ExtGState) — all — Rodeo: reads — the width is scaled by the matrix; 0 is the thinnest line, and the app gives every imported line at least 2 mils
- [ ] 🟡 **Clipping** (`W`, `W*`, the clip that `n`, `f` or `S` applies) — all — Rodeo: reads — a clip that is one axis-aligned rectangle cuts the paths (a line or a filled outline), the pictures (a PNG is cut to its visible columns and rows; a JPEG a clip crosses keeps its bytes and the reader names the pixels that show, `PdfPicture.cut`, which `pdfImport.ts` cuts on a canvas and places at the kept box; checked in the browser on a built file) and the text (a run whose box, start to end along the baseline and one em up, misses the clip is dropped); a clip that isn't a rectangle is not applied and the page notes it. Text is not cut through its glyphs
- [ ] 🟡 **Dash pattern** (`d`, `/D` in an ExtGState) — all — Rodeo: reads — read as a line type in points (a dash positive, a gap negative, a dot 0, as the DXF reader gives them); an odd array repeats; the dash phase is not kept. The import doc (docs/guide/import-export.md) still says dashes come in solid
- [ ] 🟡 **Line cap and join, miter limit** (`J`, `j`, `M`, `/LC`, `/LJ`, `/ML`) — all — Rodeo: reads — kept on each path (cap 0 butt, 1 round, 2 square; join 0 mitre, 1 round, 2 bevel; mitre limit); pdfImport.ts does not apply them to the imported line yet
- [ ] ⬜ **Rendering intent, flatness, stroke adjust** (`ri`, `i`, `/SA` in ExtGState) — 1.1 on — Rodeo: — — ignored
- [ ] 🟡 **ExtGState** (`gs`, the named dictionary in `/Resources /ExtGState`) — 1.2 on — Rodeo: reads — `/LW`, `/LC`, `/LJ`, `/ML` and `/D` are read; `/CA` and `/ca` (opacity), `/BM` (blend mode), `/SMask`, `/Font` and the rest are ignored, so a see-through object comes in opaque
- [ ] 🟡 **Marked content and property lists** (`BMC`, `BDC`, `EMC`, `MP`, `DP`, `/OC`, `/Artifact`) — all — Rodeo: reads — `BDC /OC` and `BMC` open a marked entry that `EMC` closes; a hidden `/OC` hides what is inside; `MP`, `DP` and `/Artifact` are ignored; see Optional content below
- [ ] ⬜ **Compatibility sections** (`BX`, `EX`) — 1.1 on — Rodeo: — — ignored (unknown operators draw nothing)

### Colour and colour spaces

Code: `web/src/import/pdf.ts` (`colorSpace`, `DEVICE_GRAY`, `DEVICE_RGB`, `DEVICE_CMYK`, `PATTERN`, `Painter.draw`)

- [ ] 🟡 **DeviceGray, DeviceRGB** (`g`, `G`, `rg`, `RG`; `G`, `RGB` abbreviations) — all — Rodeo: reads — values clamped to 0 to 1
- [ ] 🟡 **DeviceCMYK** (`k`, `K`, `/CMYK`) — 1.1 on — Rodeo: reads — converted by the plain formula (1 − c) (1 − k), unless the space is an ICCBased N 4 profile whose table is read (see ICCBased); a print-shop CMYK will look lighter or different than a colour-managed viewer shows it
- [ ] 🟡 **CalGray, CalRGB** — 1.1 on — Rodeo: reads — read as device gray and RGB; the white point, gamma and matrix are not used
- [ ] 🟡 **ICCBased** (`N`) — 1.3 on — Rodeo: reads — `pdfIcc.ts` reads an `N` 3 matrix/TRC profile (rXYZ, gXYZ, bXYZ and the three TRCs, curve or parametric) and an `N` 1 gray TRC profile, and converts the colours (and a picture's pixels) to sRGB through D50; a CMYK (`N` 4) profile whose A2B1 table (relative colorimetric, the default rendering intent of a PDF; A2B0 when there is none) is a lut8 (`mft1`) or a lut16 (`mft2`, checked against the lut8 table of the same samples, not yet against a public lut16 profile) converts the inks through its grid, Lab to sRGB through D50 (the five test inks within 5 levels of poppler: see Open questions); mAB and Lab profiles take their `/Alternate` space, else the device space its `N` names. Checked on profiles built in the check; no public file with a non-sRGB matrix profile has been read
- [ ] 🟡 **Indexed** (`/Indexed base hival lookup`) — 1.1 on — Rodeo: reads — the lookup's entries in its base space; index above `hival` clamps
- [ ] 🟡 **Separation, DeviceN** (spot inks, tint transforms) — 1.2 on — Rodeo: reads — the tint transform is not run: a full tint prints black and a tint of t prints gray at 1 − t (the alternate colour is never used)
- [ ] 🟡 **Lab** — 1.1 on — Rodeo: reads — converted to sRGB from L*a*b* (`/Range` honoured, the white point scales the result onto D65, so a file's white is white: von Kries, not Bradford); checked on L 100 (white) and a* 60 (red) only, no Lab file from another program yet
- [ ] 🟡 **Pattern** (`/Pattern`, `scn`, `SCN` with a pattern name) — 1.2 on — Rodeo: reads — a pattern fill is painted as its pattern's one colour (a tiling cell's average, a shading pattern's shading colour; see Shading and patterns); mid-grey only when neither has a colour to read
- [ ] ⬜ **Colour space in the writer's own content** — the writer uses DeviceRGB for every colour it writes, so no other space is written (see Writer)

### Text objects, text state and fonts

Code: `web/src/import/pdf.ts` (`loadFont`, `readCMap`, `glyphChar`, `winAnsi`, the text operators, `Painter.draw`'s `text`)

- [ ] 🟡 **Text object and matrices** (`BT`, `ET`, `Td`, `TD`, `Tm`, `T*`) — all — Rodeo: reads — the text matrix and line matrix are kept; `TL` sets the leading for `T*`, `'` and `"`
- [ ] 🟡 **Text state** (`Tc`, `Tw`, `Tz`, `Ts`, `TL`, `Tf`) — all — Rodeo: reads — char spacing, word spacing (on single-byte code 32 only), horizontal scale, rise, leading, font and size; `Tf` loads the font
- [ ] 🟡 **Text rendering mode** (`Tr`) — all — Rodeo: reads — 3 and 7 (invisible, as in OCR layers) draw nothing; 1 and 5 take the stroke colour; 0, 2, 4 and 6 take the fill colour; no text clip is kept
- [ ] 🟡 **Showing text** (`Tj`, `TJ`, `'`, `"`) — all — Rodeo: reads — a `TJ` kern below −250 thousandths of an em reads as a space; runs on one baseline with the same size, angle and colour are joined into one string, with a space put between them where the gap is more than a fifth of the size
- [ ] 🟡 **Simple fonts** (`/Subtype /Type1`, `/MMType1`, `/TrueType`) — all — Rodeo: reads — one byte a code; the text is the ToUnicode entry, else the glyph name of the code's encoding (the named `/Encoding` or `/BaseEncoding`, else Symbol's or ZapfDingbats' own, else StandardEncoding for Type 1 and WinAnsi for TrueType) with `/Differences` on top; a glyph name goes to text through the Adobe Glyph List (`pdfGlyphs.ts`, and `uniXXXX`/`uXXXX[XX]` names), ZapfDingbats' `a1` to `a191` included (zapfdingbats_1_6.pdf: 17 runs before, 161 now); with no encoding named, an embedded Type 1 or CFF program's own encoding is the base, and a symbolic TrueType is read through its own Unicode cmap
- [ ] 🟡 **Widths** (`/FirstChar`, `/Widths`, `/MissingWidth` in the FontDescriptor) — all — Rodeo: reads — a font with no `/Widths` whose BaseFont is one of the Core 14 faces (Arial and Times New Roman names included) takes that face's AFM widths by glyph name; a TrueType with no `/Widths` takes its embedded program's hmtx advances; any other font advances by the average of its widths (500 when none)
- [ ] 🟡 **ToUnicode CMap** (`beginbfchar`, `beginbfrange`, array destinations, UTF-16BE) — all — Rodeo: reads — the text takes it before anything else; a glyph name with no entry in the Adobe Glyph List and no `uniXXXX` form gives no text
- [ ] 🟡 **Type0 (composite) fonts** (`/Subtype /Type0`, `DescendantFonts`, `W` and `DW` widths, two-byte codes) — all — Rodeo: reads — the widths come from the first descendant's `W` and `DW`; the text is the ToUnicode entry only, so a composite font with no ToUnicode shows nothing (counted as "unreadable text" when there were characters)
- [ ] 🟠 **Type3 fonts** (`/FontMatrix`, `/CharProcs`, `/Resources`) — 1.2 on — Rodeo: reads — the width is scaled from `FontMatrix`; the glyph procedures are not run, so a Type3 glyph draws nothing and its text comes from the encoding alone
- [ ] 🟡 **Embedded font programs** (`/FontFile` Type 1, `/FontFile2` TrueType, `/FontFile3` Type1C, CIDFontType0C and OpenType) — all — Rodeo: reads (text and widths, no outlines) — `pdfFont.ts`: a TrueType's cmap gives the text of a symbolic font and of a CIDFontType2 with no ToUnicode (through its CIDToGIDMap, or Identity), and its hmtx the widths of a font with no `/Widths` or `/W`; a Type 1 or CFF program's built-in encoding names the codes of a font with no encoding of its own. A CID-keyed CFF with no ToUnicode still comes in blank (its CIDs have no names), and glyph outlines are never read, so a glyph with no character draws nothing. Checked: truetype_without_cmap_1_7.pdf, embedded_font_1_7.pdf, bug1671312_ArialNarrow.pdf; complex_ttf_font_1_3.pdf still has 59 unreadable runs (see Open questions)
- [ ] 🟡 **Font encodings by name** (`MacRomanEncoding`, `StandardEncoding`, `MacExpertEncoding`, the built-in encodings of Symbol and ZapfDingbats, `/BaseEncoding`) — 1.1 on — Rodeo: reads — the five tables are in `pdfStandard.ts` (from pdf.js's encodings); MacExpert is read as Standard; a name-only glyph gets its character from the WinAnsi table or the glyph list; Symbol's Greek names get Greek letters; no Unicode for the rest of Symbol or ZapfDingbats
- [ ] 🟡 **CMaps** (`/Encoding` as a CMap name: `Identity-H`, `Identity-V` and embedded CMap streams, vertical writing) — 1.2 on — Rodeo: reads (predefined only) — `pdfCMap.ts`: `90ms-RKSJ-H`, `UniJIS-UTF16-H`, `UniJIS-UCS2-H` and `UniJIS-UTF32-H` (Adobe's cmap-resources, BSD-3-Clause, with its LICENSE.md, 0.6 MB in all) are fetched from `web/public/cmaps/` the first time a font names one; the code space gives each code's CID, which takes its width (`/W` is keyed by CID) and its Japan1 character. Checked on 90ms_rksj_h_sample.pdf (日本語テスト, non-embedded) and issue16176.pdf. Other names, `Identity-V`, embedded CMap streams and vertical writing are not read: the two-byte codes are assumed as before and vertical text comes out as horizontal
- [ ] ⬜ **CIDToGIDMap and CID-keyed font data** (`/CIDToGIDMap`, `/CIDSystemInfo`) — 1.3 on — Rodeo: — — the code reads a `/CIDToGIDMap` stream for a glyph's advance and name, and `/CIDSystemInfo`'s Ordering `Japan1` gives a CID's character (through the Japan1 table of the Unicode CMaps); no public file with a CIDToGIDMap stream has been read, and the Japan1 table covers only the CIDs a Unicode CMap names
- [ ] 🟡 **Base 14 font metrics** (the AFM widths of Helvetica, Times, Courier and the symbol faces, used when a font has no `/Widths`) — all — Rodeo: reads — all 14 faces' widths in `pdfStandard.ts` (Courier is 600 throughout; the Oblique faces take their upright widths); matched by BaseFont name, not by the font's own program; checked on a font with and without a name match, not against a real sheet

### XObjects: forms and images

Code: `web/src/import/pdf.ts` (`Painter.draw`'s `Do`, `Painter.picture`, `Painter.gray`, `imageSpace`, `pngOf`, `zlib`); `web/src/app/pdfImport.ts` (`pictureShapes`, the JPEG alpha composite)

- [ ] 🟡 **Form XObjects** (`Do` with `/Subtype /Form`, `/Matrix`, `/Resources`) — 1.1 on — Rodeo: reads — followed to 12 levels of nesting; the form's `/BBox` is not used as a clip
- [ ] 🟡 **Image XObjects, placed** (`Do`, `/Width`, `/Height`, `/BitsPerComponent`, `/ColorSpace`) — 1.1 on — Rodeo: reads — placed where the unit square lies under the matrix, when its edges run along the page's axes; the box is the picture's whole box
- [ ] 🟡 **Pictures as PNG or JPEG** (8-bit RGB, gray at 1, 2, 4 and 8 bits, indexed at 1 to 8 bits, 8-bit gray and RGB JPEGs) — 1.1 on — Rodeo: reads — raw samples written as an RGBA PNG (gray and palette expanded to RGB); a JPEG goes in as its own bytes; 16-bit samples, CMYK and a `/Decode` array that isn't the default are counted and left out
- [ ] 🟡 **Soft mask** (`/SMask`, 8-bit gray image) — 1.4 on — Rodeo: reads — gray is the alpha of the picture; a JPEG's alpha comes back as a plane and `pdfImport.ts` composites it into a PNG; a mask of a different size is stretched over the picture
- [ ] 🟡 **Mirrored pictures** (matrix `a < 0` or `d < 0`) — all — Rodeo: reads — the rows and columns are turned to match; a mirrored JPEG is left out and counted as "flipped pictures"
- [ ] 🟠 **Turned pictures** (matrix `b` or `c` not zero) — all — Rodeo: — — counted as "turned pictures" and left out
- [ ] 🟠 **Stencil masks** (`/ImageMask true`, `/Mask` as an image or a colour key) — all — Rodeo: — — counted as "pictures in other formats" and left out
- [ ] 🟠 **Pictures in other colour spaces** (CMYK raw samples and CMYK JPEGs, Lab, Separation, DeviceN, ICC with N other than 1 or 3, indexed above 8 bits, 16-bit samples, non-default `/Decode` arrays) — all — Rodeo: — — counted as "pictures in other formats" and left out
- [ ] 🟠 **Inline images** (`BI … ID … EI`) — all — Rodeo: — — found by scanning for `EI`; counted as "inline pictures" and not decoded
- [ ] 🟠 **Pictures over 268 million pixels** (16,384 by 16,384) — all — Rodeo: — — counted as "pictures too large" and not read (the limit is what a browser canvas holds)
- [ ] ⬜ **Image interpolation and rendering intent** (`/Interpolate`, `/Intent`, `/Alternates`, `/OPI`) — 1.1 on — Rodeo: — — ignored

### Shading and patterns

Code: `web/src/import/pdf.ts` (`Painter.draw`'s `sh`, the `PATTERN` colour space)

- [ ] 🟡 **sh operator** (a shading painted over the clip) — 1.3 on — Rodeo: reads — any shading whose colour can be read (see the next line) is painted as that one colour over the clip rectangle; with no rectangular clip, or a shading with no colour to read, it is counted as "shadings" and not drawn (the page notes how many gradients were flat). perf_shadings_colorspaces.pdf is drawn now (968 shapes, each its middle colour, none counted), and the A0 axial shape's centre matches poppler to one level (129,48,141 against 129,48,142). axial_shading_many_inputs_1_7.pdf (16) is still counted: see Open questions
- [ ] 🟡 **Shading dictionaries** (types 1 to 7: function-based, axial, radial, free-form and lattice mesh, Coons and tensor patches) and their functions (types 0, 2, 3, 4) — 1.3 on — Rodeo: reads, as one colour — type 1 at the middle of its domain, types 2 and 3 at the middle of theirs, types 4 to 7 at the average of their vertex or patch-corner colours (a function's output at each vertex's parameter when there is one); functions 0 (sampled, one or two inputs, interpolated), 2, 3 (stitching) and 4 (the PostScript calculator, run on a small stack machine). No gradient is drawn as a gradient. Mesh vertex byte alignment is from the spec, checked on one type 6 public file. Against poppler: type 2 at its middle matches to one level; types 4 to 7 are an average over the mesh and are not compared at a point (a poppler gradient has no single point to match), and the type 5 lattice reads its vertices in rows of `/VerticesPerRow` with no flag byte (the coordinates, then one colour a vertex)
- [ ] 🟡 **Tiling patterns** (`/PatternType 1`, the pattern cell and its step) — 1.2 on — Rodeo: reads, as one colour — the cell's filled paths, each weighted by its box's area (a stroke weighs 1), averaged into the fill's colour; the cell and its step are not drawn as a repeat
- [ ] 🟡 **Shading patterns** (`/PatternType 2`) — 1.3 on — Rodeo: reads, as one colour — the pattern's shading colour (as `sh` reads it) fills the path; its `/Matrix` is not needed for one colour

### Optional content, annotations and interactive parts

Code: none; these are not read.

- [ ] 🟡 **Optional content** (`/OCProperties`, `/OCG`, `/OCMD`, `BDC /OC`, the default configuration's `/D /OFF` and `/ON`) — 1.5 on — Rodeo: reads — the groups the default configuration hides (`/BaseState /OFF` with `/ON`, else `/OFF`) are not drawn, including the paths, text and pictures in them and XObjects with `/OC`; a group's `/Name` is the `layer` of what it draws (`PdfPage.layers` lists them). OCMD policies `AnyOn`, `AllOn`, `AnyOff`, `AllOff` are read; `/VE` expressions are not (an OCMD with one is read by its groups). Checked on pdf.js's `perf_structure_optional_content.pdf` (three of six groups off by default, the three on are drawn). `/Order` and usage are not read
- [ ] 🟡 **Annotations** (`/Annots`: widgets, links, markup, stamps, text notes) — 1.1 on — Rodeo: reads — each annotation's normal appearance (`/AP /N`, or the state `/AS` picks) is drawn as a form, its box under `/Matrix` fitted to `/Rect`; hidden ones (`/F` bit 2) are skipped. No `/AS` default, no widget values, no `/MK` or appearance regeneration; checked on a built stamp only; the public `annotation_line_1_5.pdf` was read but its annotation's appearance was not checked by hand
- [ ] ⬜ **Interactive forms** (`/AcroForm`, field values and their appearances) — 1.2 on — Rodeo: — — not read
- [ ] ⬜ **3D annotations** (`/Subtype /3D`, U3D and PRC streams) — 1.6 on — Rodeo: — — not read; see [u3d.md](u3d.md) for the stream formats
- [ ] ⬜ **Document catalogue entries** (`/Outlines`, `/Names`, `/Dests`, `/PageLabels`, `/OpenAction`, `/Metadata`, `/StructTreeRoot`, `/MarkInfo`) — 1.1 on — Rodeo: — — not read
- [ ] ⬜ **Document information** (`/Info`: Title, Author, Subject, Keywords, CreationDate, Producer) — all — Rodeo: — — not read; the file's name is the drawing's name
- [ ] ⬜ **Embedded files and associated files** (`/EmbeddedFiles`, `/AF`) — 1.4 and 2.0 — Rodeo: — — not read

### Writer: header, objects and file layout

Code: `web/src/export/pdf.ts` (`exportPdf`, `writePdf`, `PDF_VERSIONS`, `PDF_DEFAULT`, `hasUserUnit`)

- [x] ✅ **Header and binary comment** — 1.4 to 1.7 — Rodeo: writes — `%PDF-1.x` then `%` and four bytes 0xE2 0xE3 0xCF 0xD3 (the binary marker); checked by pdfVersion.check.ts for each version
- [ ] 🟡 **Object numbering** — 1.4 to 1.7 — Rodeo: writes — 1 catalogue, 2 page tree, 3 Helvetica, then page and content pairs (4 and up), image objects and their soft masks, the three bold and oblique fonts, then the Info dictionary; every object is written as a numbered `obj` block
- [ ] 🟡 **Classic cross-reference table and trailer** — 1.4 to 1.7 — Rodeo: writes — `xref` with one `0000000000 65535 f` free entry and a 20-byte entry per object; trailer with `/Size`, `/Root` and `/Info`, `startxref` and `%%EOF`; no object streams, cross-reference streams, `/ID` or linearization
- [ ] 🟡 **Catalogue and page tree** (`/Type /Catalog`, `/Type /Pages`, `/Kids`, `/Count`) — 1.4 to 1.7 — Rodeo: writes — no `/Names`, `/Outlines` or `/OpenAction`
- [ ] 🟡 **Page object** (`/MediaBox`, `/Resources`, `/Contents`, `/UserUnit`, `/Parent`) — 1.4 to 1.7 — Rodeo: writes — no `/CropBox`, `/Rotate`, `/Group` or `/Annots`; a page over 14,400 points (200 inches) is scaled to fit in 1.4 and 1.5 (the note says so) and kept with `/UserUnit` from 1.6 on
- [ ] 🟡 **Info dictionary** (`/Producer (Rodeo)`, `/Title` from the drawing's name) — 1.4 to 1.7 — Rodeo: writes — no dates, author, subject or keywords
- [ ] ⬜ **Object streams, cross-reference streams, linearized files, encryption, incremental updates** — 1.5 to 2.0 — Rodeo: — — not written
- [ ] ⬜ **Metadata (XMP), output intents, ICC profiles, PDF/A, PDF/X markings** — all — Rodeo: — — not written

### Writer: content streams

Code: `web/src/export/pdf.ts` (`drawItem`, `pathOps`, `arcOps`, `clipOps`, `textOps`, `shadowOps`, `markerOps`, `pdfString`, `num`)

- [ ] 🟡 **Path construction** (`m`, `l`, `c` for arcs and circles, `h`, and `re` in the clip boxes) — 1.4 to 1.7 — Rodeo: writes — arcs as cubic Béziers of at most 90° each; coordinates to three decimals
- [ ] 🟡 **Path painting** (`S`, `f`, `f*`, `B`, `n`) — 1.4 to 1.7 — Rodeo: writes — a closed solid-filled shape is filled, outlined or both; holes fill with `f*` even-odd, outline stroked on its own
- [ ] 🟡 **Clipping** (`re W n`, then the crop outline's `m l h W n`) — 1.4 to 1.7 — Rodeo: writes — viewport boxes and saved-view crops; nonzero clip only
- [ ] 🟡 **Line width, line colour, fill colour** (`w`, `RG`, `rg`) — 1.4 to 1.7 — Rodeo: writes — DeviceRGB only; the pen's width in points, never scaled by the layer
- [ ] 🟡 **Dash pattern** (`[…] 0 d`) — 1.4 to 1.7 — Rodeo: writes — lengths in points from the line type's paper inches; an odd list is repeated
- [ ] 🟡 **Transparency** (`gs` with an ExtGState `<< /Type /ExtGState /CA x /ca y >>`, one per distinct pair) — 1.4 to 1.7 — Rodeo: writes — the grayed class at 30%, half-transparent fills, and the drop shadows
- [ ] 🟡 **Drop shadows** (`2 Tr`, `1 j`, `1 J`, copies of the outlines at increasing width) — 1.4 to 1.7 — Rodeo: writes — no blur: a stack of six alpha copies that imitates one
- [ ] 🟡 **Text** (`BT`, `Tf`, `Tm`, `Tj`, `Tz`, `Tr`, `ET`; the four Helvetica faces F1 to F4) — 1.4 to 1.7 — Rodeo: writes — Helvetica, Helvetica-Bold, -Oblique and -BoldOblique, not embedded, WinAnsiEncoding; line widths from the Helvetica AFM; a narrow font at 82% horizontal scale; underlines as filled bars; characters outside 0x20 to 0x7E and 0xA0 to 0xFF become `?`, tabs become spaces, other controls are dropped
- [ ] 🟡 **Images** (`Do` with `cm`) — 1.4 to 1.7 — Rodeo: writes — see Writer: images below; an image Rodeo can't write is left out with nothing said (PDF has no count, unlike EPS and EMF)
- [ ] ⬜ **Shadings, patterns, optional content, marked content, Type 3 fonts, annotations, form XObjects** — 1.4 to 1.7 — Rodeo: — — not written
- [ ] ⬜ **Colour spaces other than DeviceRGB** (CMYK, Gray, ICC, Indexed, Separation, DeviceN) — 1.4 to 1.7 — Rodeo: — — not written; the file's colours are RGB as the screen shows them

### Writer: images and their resources

Code: `web/src/export/pdfImage.ts` (`pdfImage`, `jpegImage`, `pngImage`, `readPng`, `unfilter`, `filterRows`, `paeth`, `sample`); `web/src/export/flate.ts` (`deflate`)

- [ ] 🟡 **JPEG pictures** (`/Filter /DCTDecode`, bytes as they are) — 1.4 to 1.7 — Rodeo: writes — gray, RGB or CMYK by component count; an Adobe CMYK JPEG gets `/Decode [1 0 1 0 1 0 1 0]`; a JPEG that isn't 8-bit or has another component count is left out
- [ ] 🟡 **PNG without transparency** (the PNG's own compressed rows, `/FlateDecode` with `/Predictor 15`) — 1.4 to 1.7 — Rodeo: writes — grayscale, RGB and palette (`/Indexed /DeviceRGB`); bit depths 1, 2, 4, 8 and 16; the rows are copied, not recompressed
- [ ] 🟡 **PNG with transparency** (colour types 4 and 6, or a palette with alpha) — 1.4 to 1.7 — Rodeo: writes — decoded, written as 8-bit colours with predictor 15, the alpha as a separate gray `/SMask`; an alpha that is opaque everywhere is left out
- [ ] 🟠 **Interlaced PNGs** — 1.4 to 1.7 — Rodeo: — — left out (`readPng` takes the interlace flag and gives null)
- [ ] 🟡 **Image size limit** (20,000 pixels a side) — 1.4 to 1.7 — Rodeo: writes — a larger picture is left out
- [ ] ⬜ **Image masks, colour-key masks, Decode arrays, JPEG 2000, CCITT, JBIG2 and inline images** — 1.4 to 1.7 — Rodeo: — — not written

### Writer: versions and page size

Code: `web/src/export/pdf.ts` (`exportPdf`, `hasUserUnit`, `MAX_PAGE_PT`, `writePdf`'s `unit`)

- [ ] 🟡 **Version choice** (1.4, 1.5, 1.6, 1.7; default 1.6) — 1.4 to 1.7 — Rodeo: writes — the same content for every version; 1.4 and 1.5 can't hold a page over 14,400 points, so they are scaled and the note says so; the check reads each back
- [ ] ⬜ **PDF 1.3, PDF 2.0, PDF/A, PDF/X writers** — 1.3 and 2.0 and the profiles — Rodeo: — — not written (VERSIONS.md ⬜ for each)

## Open questions

Things seen in the code, the commits or the checks that nobody has explained yet.

- **Lab is converted with a von Kries scaling onto D65, not a Bradford adaptation.** A file whose white point is far from D50 or D65 may come in a shade off. No Lab file from another program has been read yet.
- **`/UserUnit` is now applied on import**, which changes what pdfVersion.check.ts expects for the writer's big pages (its line for the big page still expects the half size and fails; the writer team should update it). No public file with `/UserUnit` from another program has been read yet.
- **The picture limit disagrees with the commit that added pictures.** Commit 73e8d43a says pictures "over 40 million pixels" are left out; the code's `MAX_PICTURE_PIXELS` is 16,384 by 16,384 (268 million), which pdf.check.ts also checks. The code is the later word.
- **VERSIONS.md ticks PDF import for 1.4 to 2.0, but the repo holds no PDF from another program.** The checks build their PDFs in code and `docs/learn/files/*.pdf` are Rodeo's own exports. Where the import ticks came from (which outside files) is not recorded.
- **Deleted objects and the xref offsets.** Free entries of the newest section that mentions an object now delete it (checked on a built update). A public file with an xref-stream update and free entries is zapfdingbats_1_6.pdf (1.6, `/Prev` 17281): its update section (obj 38, `Index [24 35 61 1]`) frees object 61, which the file has no body for, and its first section frees 0. Rodeo reads all 161 texts of its page; poppler reports 'Invalid XRef entry' for objects 59 and 60 and repairs. issue16176.pdf (1.6) has an update too (obj 31, `Prev 8904`, types 1 and 2 only, no free entry). So the xref-stream case is read, but a free entry that deletes a real object in a public file is still not seen. The reader still finds objects by scanning the file, not by the xref offsets, so a file whose xref offsets are wrong reads the same as before. Whether a real writer depends on this is not known.
- **The text of an embedded font is from its cmap or its names only.** A font with no ToUnicode and no usable cmap or encoding still comes in blank (a CID-keyed CFF is the common case); an outline is never read.
- **The TIFF predictor at other depths silently returns the data unpredicted** (`unpredict`, `predictor === 2` with `bpc !== 8`). A file that uses it would show garbage pictures with no count.
- **Clipping is applied to rectangles only, and text is kept or dropped whole by its start or end point.** A clip that is a shape is noted and not applied. Dash phase is not kept. pdfImport.ts puts each layer on a class and each dash pattern on a line type (`PDF dash <pattern>`, scaled to the drawing); it does not apply caps, joins or the mitre limit (Rodeo's lines have no field for them), and does not crop a JPEG a clip crosses (see Next).
- **Non-embedded fonts without `/Widths` that aren't a Core 14 name advance by an average.** Core 14 names (Arial, Times New Roman and Courier included, by name only) take the AFM widths now. How far a real sheet moves is not measured.
- **Writer drops pictures without a count.** `drawItem` writes nothing for an image pdfImage.ts can't write, and PDF has no "left out" note, while EPS and EMF say how many. Whether a user sees the picture missing is not reported.
- **CMYK profile conversion against poppler.** The five test PDFs (cyan, magenta, yellow, black, a mix) through `cmyk_bug886717.icc` (lut8, grid 11, Lab PCS) now give, for poppler and Rodeo: cyan (114,166,189) and (118,168,190); magenta (219,80,142) and (219,85,144); yellow (255,237,0) both; black (43,42,41) both; mix (197,171,146) and (198,172,148). The 16-level black gap was the table: Rodeo read A2B0 (perceptual), and poppler's black is lcms's relative colorimetric, A2B1, which is now read (the PDF default intent). LittleCMS itself, run on the profile with relative colorimetric and with or without black point compensation, gives poppler's black exactly, so compensation is not the cause. The remaining 4 to 5 levels on cyan and magenta are the interpolation (lcms tetrahedral in 4 inks; Rodeo multilinear). CMYK pictures are still left out, so the table does not reach images.
- **Noncharacters in ToUnicode** (U+FFFE, U+FFFF, U+FDD0 to U+FDEF) are dropped from text, so a run of only those reads as unreadable. Decided here: they are not characters, and a placeholder would put a symbol the file never meant in the drawing.
- **redhat_1_3.pdf (1.3) is a fragment**: its three object headers hold no page tree, so the refusal is correct (the file is 871 bytes). No whole 1.3 file has been read yet.

- **complex_ttf_font_1_3.pdf (59 runs unreadable): the bytes hold no text.** Its two fonts (Identity-H, CIDFontType2, Mac OS X 10.6 Quartz subsets) carry `glyf`, `hmtx`, `loca` and `head` but no `cmap`, no `post` and no ToUnicode, so the codes are glyph numbers with no character behind them, and Rodeo's blank runs are right (counted as unreadable). Poppler's `pdftotext` prints guessed characters for these runs, so it is not a reference for them. Not fixable from the bytes.
- **Predefined CMaps not carried.** The CMaps shipped are the four Japan1 ones above. A font that names another predefined CMap (GB, CNS, Korea, the vertical or EUC forms) still takes its codes as two bytes and its widths by the code, as before. Fixed for the four: widths are by the CID the CMap gives.
- **Japan1 characters with no ToUnicode** (issue16176.pdf, a CID-keyed CFF with Identity-H, and 90ms_rksj_h_sample.pdf, non-embedded) read through the Japan1 table: the inverse of UniJIS-UCS2-H and UniJIS-UTF32-H, with a compatibility ideograph or radical (U+2F00 block, U+F900 block, U+FE30 block) taken last. issue16176's one run reads U+20BB7 (the only Unicode the Japan1 CID has in these maps). A Japan1 CID no Unicode CMap names has no character and stays blank. Adobe-Japan1-UCS2 itself is not in the repo; the table is derived from the Unicode CMaps, which are its source.
- **axial_shading_many_inputs_1_7.pdf (16 shadings, no colour).** Its one shading function is sampled with 18 inputs and 1 output, for an RGB shading, which needs three outputs; an axial shading's function takes one input. Rodeo reads no colour (the output count) and poppler refuses the function ("more than 16 inputs") and paints the page white, so the two agree. The file is damaged; not a reader fault. perf_shadings_colorspaces.pdf is no longer counted (see the sh operator line).

## Next

1. Caps, joins and mitre limits: apply them once Rodeo's lines have a field for them (the page already notes them).
2. Types 5, 6 and 7 against a second reader: the mesh types are an average, so they need a mean over the area poppler paints, not a point. `pdfium_shade_tensor_1_7.pdf` (types 6 and 7 in DeviceCMYK) and `pdfium_shade_1_7.pdf` (type 5 in Lab) are the files; poppler's `pdftoppm` is installed.
3. Cross-reference stream update with a free entry that deletes a real object: `zapfdingbats_1_6.pdf` has one whose object has no body, read fine; a public file where the free entry removes a body the scan would otherwise find is not known.
4. CMYK: lut16 (`mft2`) and mAB tables against a public lut16 or mAB profile (none found: the only public CMYK profile here is lut8); CMYK pictures through the profile (counted and left out now; 16 levels against poppler).
5. CMaps beyond Japan1: the Adobe-GB1, CNS1, Korea1 and Identity-V forms, and embedded CMap streams. Each Japan1 set is 0.2 MB; a Chinese or Korean set is about the same size per family.
6. CIDToGIDMap: a public file with a `/CIDToGIDMap` stream (none in the corpus has one).
7. redhat_1_3.pdf: the page tree is rebuilt from the page objects a scan finds (scanPages, as pdf.js does), but the only copy found (pdf.js's `REDHAT-1531897-0.pdf`, the same bytes) is a fragment with no page objects, so it is still refused.
