# Windows metafile (.emf, .wmf)

Windows' picture files, both made of drawing records: the Enhanced Metafile (EMF, 1993) is a list of 32-bit GDI records (pens, brushes, paths, text, bitmaps) with a header that gives the picture's frame and the device it was made for; the older Windows Metafile (WMF, 1990) is the same idea with 16-bit records and a 22-byte "placeable" header in front. Both are specified by Microsoft in the Open Specifications ([MS-EMF], [MS-WMF]), free to read. EMF+ (2001, [MS-EMFPLUS]) is a second record set, GDI+'s, carried inside EMF comment records beside the GDI fallback records. Rodeo reads EMF and WMF: the Import Metafile command and the converter place their line work, fills and text. WMF goes through the same player as EMF, with its own reader (`readWmf`). EMF+ records are decoded for a file that carries only EMF+ (see the EMF+ line); a dual file draws its GDI records. It writes EMF with the Export Metafile command, and no WMF or EMF+.

| | |
|---|---|
| Kind | page |
| Extensions | `.emf` and `.wmf` (the Import Metafile command takes both; the converter's `metafile` case reads `.wmf` once the planner applies the diff in the team report) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#windows-metafile-emf) has the import/export tick for every version |
| Byte notes | none in FORMAT.md. The spec is [MS-EMF] (and [MS-WMF], [MS-EMFPLUS]) from Microsoft's Open Specifications |
| Rodeo code | read: `web/src/import/emf.ts` (`readEmf`, the header and the record player), `web/src/import/wmf.ts` (`readWmf`, the 16-bit records, played by the same `Player`), `web/src/import/emfPlus.ts` (`PlusPlayer`, `plusOnlyFile`), `web/src/app/emfImport.ts` (the Import Metafile command, takes .wmf through `readWmf`), `web/src/convert/read.ts` (the converter's `metafile`); write: `web/src/export/emf.ts` (`pageEmf`, the records), `web/src/export/pageOps.ts` (reads the PDF writer's operators back), `web/src/export/pdf.ts` (`layersPage`, the page it draws), `web/src/convert/write.ts` (the `emf` case) |
| Checks | `web/src/import/emf.check.ts`: 63 built checks (records built in the check: pictures and masks, EMF+ only and dual files, EMF+ DrawString, DrawImagePoints, gradient fills and clips, clip and hatch geometry, text flags). With `EMF_SAMPLES=<folder>` it walks a folder and prints frame, paths, texts (bold and italic), pictures, skipped records and notes; `EMF_PNG_OUT=<folder>` writes the pictures as PNG. `web/src/import/wmf.check.ts`: 23 built checks (placeable and bare headers, text, the viewport rule, refusal, truncation); with `WMF_SAMPLES=<folder>` it walks the folder, one row per file. `web/src/export/emf.check.ts`: 17 built checks: the writer's dashes read back by the reader, pictures (box, rows, see-through pixel), a JPEG's four quadrants against PIL's output, a turned picture read back as skipped, a progressive JPEG left out and counted. `web/src/convert/check.ts` writes the fixture as EMF and reads it back with `readEmf` (in its round-trip list) |
| References | [MS-EMF], [MS-EMFPLUS] and [MS-WMF] (Microsoft Open Specifications, free); Wine's GDI metafile code (LGPL-2.1-or-later); libEMF (LGPL-2.1, a C reader and writer); LibreOffice's EMF import (MPL-2.0 and LGPL). The open-source survey in the scratchpad has no EMF or WMF entry; the licences are from the projects and not re-checked in this sweep |
| Test files | `docs/learn/files/shapes-export.emf` (Rodeo's own export, made for its tutorials and read back by Rodeo); 86 public EMF files in `version-samples/emf/` (libemf2svg test resources GPL-2.0, Apache-2.0 POI test files, pyemf LGPL-2.1 and LibreOffice MPL-2.0 test documents; 20 LibreOffice EMF and EMF+ files added this round), each with a row in `version-samples/SOURCES.tsv`. All 86 read without a throw (walk 2026-12-07: 86 files, no failure; two still count "EMF+ drawing", see the EMF+ line). 27 public WMF files in `version-samples/wmf/` (LibreOffice emfio test data MPL-2.0, Apache POI test-data Apache-2.0): 26 read, and `poi-bug69924.wmf` (not a WMF) is refused with a message |
| Last swept | 2026-12-07 against `28e0a060` |

## Versions

The marker is in the first record: EMF's header record (type 1) with the signature ` EMF` (0x464D4520) at offset 40 and the version 0x00010000 at offset 44. WMF has no such header: it starts with the placeable key 0x9AC6CDD7 (a 22-byte header) or a bare header of 16-bit records, and EMF+ is found inside EMF comment records. The rows are the ones in [docs/VERSIONS.md](../VERSIONS.md#windows-metafile-emf).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| WMF (Windows 3.0 and later) | placeable key `D7 CD C6 9A` at 0, or a bare 16-bit header | the 16-bit record format: each record a count of words, a function number and parameters, with no handles beyond the object table. Read by `readWmf` through the EMF player: pictures and text included | 🟡 read (26 public files read, `poi-bug69924.wmf` refused as not a WMF); not written |
| EMF (1993) | ` EMF` at offset 40 of the header record; version 0x00010000 at 44 | 32-bit records, a header with the frame and the reference device, the path brackets and the world transform. The only EMF version there is | 🟡 read (VERSIONS.md ticks import; 67 public files from four programs now read without a throw, and the bold, italic and text counts match an independent parse of LOGFONTW) and written in the same layout |
| EMF+ (2001) | `EMF+` identifier (0x2B464D45) at offset 12 of an EMR_COMMENT record | GDI+ records (objects, paths, text, images, transforms, clips) carried in comments beside the GDI fallback | 🟡 decoded for a file with only EMF+ (its first EMF+ header has the dual bit off): paths, rectangles, ellipses, lines and fills with dashes and joins; DrawString (colour or brush, string format alignment); DrawImage and DrawImagePoints of PNG and JPEG; DrawCurve, DrawClosedCurve and FillClosedCurve; gradient brushes as their mean colour; clips with Save and Restore. Two public files still count "EMF+ drawing"; a dual file draws its GDI records; not written |

## Ledger

Every part of the file, from the outside in. Record numbers are the `iType` values of [MS-EMF] 2.1.1.

### Header record and the reference device

Code: `web/src/import/emf.ts` (`readEmf`, the `Player` constructor, `toMm`, `pt`); `web/src/export/emf.ts` (`pageEmf`'s header)

- [ ] 🟡 **Header type and signature** (EMR_HEADER, type 1 at 0; ` EMF` at 40) — EMF — Rodeo: reads, writes — a file that doesn't start with type 1 and the signature is refused with "it isn't an enhanced metafile (EMF)"; the version 0x10000 at 44 is written and not checked on read
- [ ] 🟡 **Bounds** (`rclBounds`, 8 to 24, device pixels) — EMF — Rodeo: reads, writes — read only when the frame is empty, then taken as pixels times the device's millimetres per pixel; the writer sets it to the page's extent in 0.01 mm
- [ ] 🟡 **Frame** (`rclFrame`, 24 to 40, 0.01 mm) — EMF — Rodeo: reads, writes — the page's size and origin; a frame with zero or negative extent is replaced by the bounds
- [ ] 🟡 **Reference device** (`szlDevice` 72 to 80 in pixels; `szlMillimeters` 80 to 88; `szlMicrometers` 100 to 108 when the header is 108 bytes or more) — EMF — Rodeo: reads, writes — the device's pixels to millimetres, which sets how logical units become page units; the micrometre size is used when given; the writer uses 100 pixels a millimetre
- [ ] ⬜ **Pixel format and OpenGL flag** (`cbPixelFormat` 88, `offPixelFormat` 92, `bOpenGL` 96) — EMF — Rodeo: — — not read; the writer writes zeros
- [ ] 🟡 **Counts and handles** (`nBytes` 48, `nRecords` 52, `nHandles` 56) — EMF — Rodeo: writes — the writer fills in the first two and writes 4 handles (the three object slots and slot 0); the reader ignores all three and goes by each record's own size
- [ ] 🟡 **Description** (`nDescription`, `offDescription`, `Rodeo\0title\0\0` in UTF-16LE) — EMF — Rodeo: writes — the writer names the program and the drawing; not read
- [ ] 🟡 **End of file record** (EMR_EOF, type 14, with `nPalEntries`, `offPalEntries`, `nSizeLast`) — EMF — Rodeo: reads, writes — the player stops here; the writer writes it as 20 bytes with no palette
- [ ] ⬜ **Palette entries** (`nPalEntries` above 0, the `LOGPALETTE` they point to) — EMF — Rodeo: — — not read; the writer writes none, and the player doesn't use palette indices

### Mapping modes and transforms

Code: `web/src/import/emf.ts` (`setMapMode`, `scales`, `toMm`, `setWindowOrg`, `setWindowExt`, `setViewportOrg`, `setViewportExt`, `scaleExt`, `setWorld`); `web/src/export/emf.ts` (`SETMAPMODE` written with MM_TEXT)

- [ ] 🟡 **SETMAPMODE (17)** — EMF — Rodeo: reads, writes — MM_TEXT (1) is a page unit per logical unit; the fixed modes 2 to 6 (LOMETRIC, HIMETRIC, LOENGLISH, HIENGLISH, TWIPS) use their millimetres per unit with y up; MM_ISOTROPIC (7) and MM_ANISOTROPIC (8) use the window and viewport; the writer uses MM_TEXT only
- [ ] 🟡 **SETWINDOWORGEX (10), SETWINDOWEXTEX (9), SETVIEWPORTORGEX (12), SETVIEWPORTEXTEX (11)** — EMF — Rodeo: reads — the extents change only in the isotropic modes, as GDI has them; the isotropic scale takes the smaller of the two axes
- [ ] 🟡 **SCALEWINDOWEXTEX (32), SCALEVIEWPORTEXTEX (31)** — EMF — Rodeo: reads — extent times a fraction; a zero denominator is ignored
- [ ] 🟡 **SETWORLDTRANSFORM (35), MODIFYWORLDTRANSFORM (36)** — EMF — Rodeo: reads — six 32-bit floats; modes 1 (identity), 2 (before the current), 3 (after the current) and 4 (set) as GDI has them
- [ ] 🟡 **SETARCDIRECTION (57)** — EMF — Rodeo: reads — clockwise or counter-clockwise, used by ARC, ARCTO, CHORD, PIE and ANGLEARC
- [ ] 🟡 **SAVEDC (33), RESTOREDC (34)** — EMF — Rodeo: reads, writes — the device context (pen, brush, font, text colour and alignment, mapping, window, viewport, world transform, arc direction) saved and restored, with a negative restore count going back that many saves; the writer saves and restores around every `q` and `Q`, and a restore past the saved stack is ignored
- [ ] 🟡 **Clipping records** (SELECTCLIPRGN 43, INTERSECTCLIPRECT 30, EXCLUDECLIPRECT 29, OFFSETCLIPRGN 26, EXTSELECTCLIPRGN 75 with RGN_AND 1, OR 2, XOR 3, DIFF 4 and COPY 5) — EMF — Rodeo: reads — `emfClip.ts` keeps the clip as a polygon region (polygon-clipping, as the wall cuts use). Fills are cut to it as polygons, strokes to the pieces of their lines inside it, and pictures are cropped to it; a picture under a clip that is not a rectangle is drawn with its whole rectangle, and text under a clip is drawn whole (its glyphs are not cut). RGNDATA rectangles are read as a union
- [ ] 🟡 **SELECTCLIPPATH (67)** — EMF — Rodeo: reads, writes — the bracket's figures become the clip region, combined by the mode given (even-odd area of the figures); the writer makes its clips with it at RGN_AND (1) after the path it names
- [ ] 🟡 **SETPOLYFILLMODE (19)** — EMF — Rodeo: writes; reads (ignored) — the writer sets ALTERNATE (even-odd, for `f*`) or WINDING per fill; the reader ignores the mode and finds holes by nesting, as Import PDF does (a clip path uses the even-odd area of its figures)
- [ ] 🟡 **SETBKMODE (18)** — EMF — Rodeo: writes, reads — the writer sets TRANSPARENT so text has no background box; the reader honours it for text and hatch backgrounds
- [ ] 🟡 **SETMITERLIMIT (58), SETBKMODE and SETBKCOLOR (25)** — EMF — Rodeo: reads — the miter limit (default 10) is used for joins; SETBKMODE TRANSPARENT (1) or OPAQUE (2) and SETBKCOLOR are read for text and hatch backgrounds (default white, opaque)
- [ ] ⬜ **Other state records** (SETROP2 20, SETSTRETCHBLTMODE 21, SETICMMODE 98, SETTEXTCHAREXTRA 33 range, SETTEXTJUSTIFICATION 120, SETLAYOUT 115, SETCOLORADJUSTMENT 23) — EMF — Rodeo: — — not read; the default branch ignores them without a count

### Text colour and alignment

Code: `web/src/import/emf.ts` (`setTextColor`, `setTextAlign`, the alignment constants); `web/src/export/emf.ts` (`SETTEXTALIGN` 24, `SETTEXTCOLOR`)

- [ ] 🟡 **SETTEXTCOLOR (24)** — EMF — Rodeo: reads, writes — a COLORREF (red in the low byte); the text takes it
- [ ] 🟡 **SETTEXTALIGN (22)** — EMF — Rodeo: reads, writes — horizontal left, centre and right (TA_LEFT 0, TA_CENTER 6, TA_RIGHT 2), vertical baseline, bottom and top (TA_BASELINE 24, TA_BOTTOM 8, TA_TOP 0), and TA_UPDATECP (1), which starts the text at the current position; the writer uses 24 (baseline, left)

### Pens, brushes and fonts

Code: `web/src/import/emf.ts` (`CREATEPEN`, `EXTCREATEPEN`, `CREATEBRUSHINDIRECT`, `EXTCREATEFONTINDIRECTW`, `select`, `delete`, `STOCK_OBJECTS`); `web/src/export/emf.ts` (`paint`, `text`, the `EXTCREATEPEN`, `CREATEBRUSHINDIRECT`, `EXTCREATEFONTINDIRECTW`, `SELECTOBJECT` and `DELETEOBJECT` records)

- [ ] 🟡 **CREATEPEN (38)** — EMF — Rodeo: reads — style (PS_NULL draws no line), width (0 is the cosmetic thinnest line) and COLORREF; the writer doesn't use it
- [ ] 🟡 **EXTCREATEPEN (95)** — EMF — Rodeo: reads, writes — style (geometric or cosmetic), width, brush style and colour read; the dash entries (PS_DASH, PS_DOT, PS_DASHDOT, PS_DASHDOTDOT and PS_USERSTYLE), the cap (flat, round, square) and the join (round, bevel, miter) are read and applied to the line; patterned pens are counted as "patterned lines" and not drawn. Dashes on geometric pens use the device pixel values as logical units (an approximation); the writer's dash entries are read back in `web/src/export/emf.check.ts` (6 on and 3 off come back as 6.01 and 3.00 pt)
- [ ] 🟡 **CREATEBRUSHINDIRECT (39)** — EMF — Rodeo: reads, writes — solid (BS_SOLID, colour), null (BS_NULL) and hatch (HS_HORIZONTAL, VERTICAL, FDIAGONAL, BDIAGONAL, CROSS, DIAGCROSS) styles, drawn as lines over the fill at a fixed spacing (the hatch lines are capped at 4000 per family); pattern brushes are counted as "hatched or patterned fills" and drawn with no fill; the writer writes solid brushes
- [ ] 🟠 **CREATEMONOBRUSH (93), CREATEDIBPATTERNBRUSHPT (94)** — EMF — Rodeo: — — counted as "hatched or patterned fills" and drawn with no fill; the brush's bitmap is not read
- [ ] 🟡 **EXTCREATEFONTINDIRECTW (82)** — EMF — Rodeo: reads, writes — height (negative is an em, positive a cell, read as 1.15 em to the cell), escapement (tenths of a degree), weight (bold at 600 and above, at record offset 28), italic (offset 32) and the face name (offset 40, UTF-16) are read into the text's flags. Import Metafile gives each placed text its face (added to the drawing's font list when missing), bold and italic (`web/src/app/pdfImport.ts`, `textFaces`; checked in the app on lo-image1.emf and libemf2svg's EA test file 011, 2026-12-06); the writer writes bold (weight 700), italic, the face Arial or Arial Narrow and the Helvetica advances
- [ ] 🟡 **SELECTOBJECT (37), DELETEOBJECT (40)** — EMF — Rodeo: reads, writes — objects by handle; the stock objects 0 to 8, 18 and 19 are read (white, light gray, gray, dark gray and black brushes; null, white and black pens); the stock fonts 10 to 13 (OEM fixed, ANSI fixed, ANSI variable, system) are read as Helvetica or Courier-width fonts (tested on lo-stockobject and pyemf-test-stockobject); the writer selects its own pens and brushes, the null pen and brush, and the system font
- [ ] 🟡 **Object table** — EMF — Rodeo: reads — objects by handle, deleted when deleted; a handle that doesn't exist is ignored; the writer uses three slots (pen 1, brush 2, font 3)

### Paths and lines

Code: `web/src/import/emf.ts` (`Figures`, `Player.moveTo`, `lineTo`, `poly`, `polyPoly`, `polyDraw`, `ellipse`, `rectangle`, `roundRect`, `arc`, `angleArc`, `beginPath`, `usePath`, `closeFigure`, `abortPath`); `web/src/export/emf.ts` (`writePath`, `paint`, the path records)

- [ ] 🟡 **MOVETOEX (27), LINETO (54)** — EMF — Rodeo: reads, writes — the current position moves; a line starts at it
- [ ] 🟡 **POLYLINE (4), POLYLINETO (6), POLYLINE16 (87), POLYLINETO16 (89)** — EMF — Rodeo: reads — 32-bit and 16-bit points; the `TO` forms start at the current position
- [ ] 🟡 **POLYGON (3), POLYGON16 (86)** — EMF — Rodeo: reads — a closed figure, filled with the brush and stroked with the pen
- [ ] 🟡 **POLYBEZIER (2), POLYBEZIERTO (5), POLYBEZIER16 (85), POLYBEZIERTO16 (88)** — EMF — Rodeo: reads, writes — each curve flattened into 12 straight pieces; the writer writes POLYBEZIERTO for each PDF curve (with bounds set to the page)
- [ ] 🟡 **POLYPOLYLINE (7), POLYPOLYGON (8), POLYPOLYLINE16 (90), POLYPOLYGON16 (91)** — EMF — Rodeo: reads — each run its own figure, a polygon set filled as one shape
- [ ] 🟡 **POLYDRAW (56), POLYDRAW16 (92)** — EMF — Rodeo: reads — point types (move 6, line 2, Bézier 4 for three points, close bit 1) with the current position carried on
- [ ] 🟡 **RECTANGLE (43), ELLIPSE (42), ROUNDRECT (44)** — EMF — Rodeo: reads — a rectangle as a closed figure; an ellipse in 64 straight steps; a round rectangle from its corner radii; the writer doesn't use them (a PDF `re` is written as MOVETO, three LINETOs and CLOSEFIGURE)
- [ ] 🟡 **ARC (45), CHORD (46), PIE (47), ARCTO (55)** — EMF — Rodeo: reads — the ellipse in its box from the ray through the start point to the ray through the end, in the arc direction; CHORD closes, PIE closes through the centre, ARCTO starts at the current position
- [ ] 🟡 **ANGLEARC (41)** — EMF — Rodeo: reads — centre, radius and a start and sweep in degrees, sweep counter-clockwise on the page
- [ ] 🟡 **BEGINPATH (59), ENDPATH (60), CLOSEFIGURE (61), ABORTPATH (68)** — EMF — Rodeo: reads, writes — a bracket collects figures; ENDPATH ends collection, ABORTPATH drops them; the writer brackets every path it paints or clips
- [ ] 🟡 **FILLPATH (62), STROKEPATH (64), STROKEANDFILLPATH (63)** — EMF — Rodeo: reads, writes — the bracket is painted with the brush and pen current when it is used; the fill rule is not read (holes come from nesting)

### Text records

Code: `web/src/import/emf.ts` (`Player.text`, the `EXTTEXTOUTW` and `EXTTEXTOUTA` cases); `web/src/export/emf.ts` (`text`, `EXTTEXTOUTW`)

- [ ] 🟡 **EXTTEXTOUTW (84)** — EMF — Rodeo: reads, writes — UTF-16 characters at the reference point (or the current position with TA_UPDATECP); advances from the dx array when given (pairs with ETO_PDY), else from Helvetica's widths at the font's em; the writer writes Helvetica's advances rounded so the run adds up, in Arial
- [ ] 🟡 **EXTTEXTOUTA (83)** — EMF — Rodeo: reads — 8-bit characters taken as Latin-1 whatever the code page the font names
- [ ] 🟡 **Clip rectangle and opaque rectangle of the text (ETO_CLIPPED 4, ETO_OPAQUE 2)** — EMF — Rodeo: reads — an opaque rectangle is filled with the background colour before the text; ETO_CLIPPED is read but text is not cut to its rectangle, so it draws whole
- [ ] 🟠 **SMALLTEXTOUT (108)** — EMF — Rodeo: — — counted as "unreadable text" and not drawn (no public sample in the set uses it)
- [ ] 🟡 **POLYTEXTOUTA (96), POLYTEXTOUTW (97)** — EMF — Rodeo: reads — each EMRTEXT (40 bytes) with its own reference point, characters and advances; the text takes the flags of the record's font, and counts as text (tested on the public files that use it)
- [ ] 🟡 **Narrow and regular text in the writer** — EMF — Rodeo: writes — Arial, or Arial Narrow at 82% horizontal scale for a narrow font (`Tz`); underlines are written as filled bars, not as a font attribute

### Bitmaps, regions and other drawing records

Code: `web/src/import/emf.ts` (the `BITBLT` through `TRANSPARENTBLT` skips, the region skips, `GDICOMMENT`); `web/src/export/emf.ts` (the writer's pictures: `picture` in `pageEmf`)

- [ ] 🟡 **Bitmap records** (STRETCHDIBITS 81, SETDIBITSTODEVICE 80, BITBLT 76 and STRETCHBLT 77 with a bitmap inline) — EMF — Rodeo: reads — uncompressed DIBs of 1, 4, 8, 16, 24 and 32 bits (BI_RGB, and BI_BITFIELDS masks for 16 and 32 bits; 8 and below use the colour table, and the device-palette usage is refused), cut to the source rectangle and drawn as a PNG picture with its destination box, flipped and cropped to the clip; past 25 million pixels or in a compressed format it is counted as a picture and left out. Raster operations: SRCCOPY (0xCC0020) draws the picture, DSTNOP (0xAA0029) draws nothing, PATCOPY (0xF00021) and BLACKNESS and WHITENESS fill the destination box. SRCAND (0x8800C6) followed by SRCPAINT (0xEE0086) over the same box cuts the picture by its mask (the mask's dark pixels are opaque); a lone SRCAND draws nothing. MASKBLT 78 draws its colour bitmap where its mask is dark, and TRANSPARENTBLT 116 makes its key colour see-through (the key at +40, where BITBLT keeps its raster operation, as Wine's `EMRTRANSPARENTBLT` and its player have it; +76 is the source's background colour); both read their other fields at the offsets BITBLT uses, and are checked on built records only (no public file in the set has them). A BITBLT with no inline bitmap is a copy from a device DC and is counted and left out. PLGBLT 79 is drawn as a picture when its destination is axis-aligned (its source rectangle and DIB read at the record's fixed offsets), and a turned destination is counted as "rotated pictures"; ALPHABLEND 114 is counted as a picture and not decoded
- [ ] 🟠 **Region records** (FILLRGN 71, FRAMERGN 72, INVERTRGN 73, PAINTRGN 74) — EMF — Rodeo: — — counted as "regions" and not drawn; the region's rectangles (RGNDATA) are read for the clip records, see the clip line above
- [ ] 🟡 **Gradient fills** (GRADIENTFILL 118) — EMF — Rodeo: reads — rectangle gradients (H, V) as bands of the average colour between the two ends, and triangle gradients as one flat fill of the average colour (not blended); the bands are not smooth
- [ ] 🟡 **GDI comments** (EMR_COMMENT, type 70) — EMF — Rodeo: reads — an EMF+ comment (identifier `EMF+` at offset 12) is counted; any other comment is ignored; the writer writes none
- [ ] 🟡 **EMF+ records** (the `EMF+` comments' records: header, object, drawing, fill and text operations, images, state, containers; [MS-EMFPLUS]) — EMF+ — Rodeo: reads — a file whose first EMF+ header has the dual bit off is drawn from its EMF+ records: the header; objects (solid and gradient brushes, pens, paths, fonts, string formats, images); transforms, save and restore (with the clip); paths, rectangles, ellipses, lines and polygons (with dashes, caps and joins); fills of paths and rectangles; DrawString (the font, its size in world or pixel units, its alignment, and its colour or brush); DrawImage and DrawImagePoints of a PNG or JPEG (the source rectangle mapped to the box); DrawCurve, DrawClosedCurve and FillClosedCurve as a cardinal spline, 12 steps a segment; clip records (rectangle, path, reset, offset) with replace, AND, OR, XOR, DIFF and complement. Gradient brushes are drawn as their mean colour, not blended. Still counted as "EMF+ drawing" or skipped: an embedded metafile in DrawImagePoints (lo-TestEmfPlusDrawImagePointsWithMetafile, 7 records), custom line caps (lo-TestEmfPlusDrawPathWithCustomCap, 3 records), and SETCLIPREGION and region objects. One clip record each in lo-TestEmfPlusSave and lo-TestEmfPlusBrushPathGradientMultiSurroundColor is skipped as "clips" (not identified yet). A dual file draws its GDI records and not its EMF+ ones. The writer writes none
- [ ] 🟡 **Unknown record types** — EMF — Rodeo: reads — skipped without a count by the default branch; the player stops at a record whose size is under 8, not a multiple of 4, or runs past the end of the file

### Writer: page content

Code: `web/src/export/emf.ts` (`pageEmf`); `web/src/export/pageOps.ts` (`tokens`, `stateAlpha`, `onWhite`); `web/src/export/pdf.ts` (`layersPage`, the page it draws)

- [ ] 🟡 **Source of the records** — EMF — Rodeo: writes — the page is the PDF writer's drawing of the chosen layers at the first layer's scale (`layersPage`), read back through `pageOps.ts`; the operators it understands are `q Q cm w J j d rg RG gs m l c h re W W* n S f F f* B B* BT ET Tf Tz Tr Tm Tj`; `Do` (images) is left out and counted
- [ ] 🟡 **Transparency** — EMF — Rodeo: writes — EMF has none, so each colour is mixed with white by its opacity (`onWhite`), as Export EPSF does
- [ ] 🟡 **Units and orientation** — EMF — Rodeo: writes — the frame and the bounds in hundredths of a millimetre, y down, with points converted at 2540/72 units each; no world transform is set, so a reader needs none
- [ ] 🟡 **Pictures** — EMF — Rodeo: writes — a PNG or JPEG picture is written as STRETCHDIBITS (81): a 24-bit bottom-up DIB of its pixels, see-through ones on white, filling the box the page's matrix gives it (a mirrored one by negative destination sizes), with SRCCOPY. A JPEG is decoded to pixels first (`web/src/import/emfJpeg.ts`, baseline and extended Huffman; a progressive file is left out and counted). A picture the page turns is written as PLGBLT (79): its three corners on the bitmap, the DIB after the 112-byte head. The reader draws only an axis-aligned PLGBLT, so a turned one reads back as skipped "rotated pictures". One over 16 million pixels is left out and counted. `DrawnPage.pictures` (`web/src/export/pdf.ts`) carries each image's bytes by its XObject name. Checked by reading the export back (`web/src/export/emf.check.ts`), a JPEG's quadrants against PIL's output within 6; not opened in Windows, and no other program here reads the PLGBLT the writer makes
- [ ] ⬜ **EMF+ and WMF output** — EMF — Rodeo: writes — none

## Open questions

- **The import tick for EMF rests on Rodeo's own file.** [docs/VERSIONS.md](../VERSIONS.md#windows-metafile-emf) ticks EMF import; the only metafile in the repo is `docs/learn/files/shapes-export.emf`, which Rodeo wrote. Where the tick's outside file came from is not recorded.
- **Holes come from nesting, not the fill mode.** The reader ignores SETPOLYFILLMODE, so a WINDING polygon with an inner figure drawn the same way round is taken as a hole. Whether real files do this is not measured.
- **Clips are approximate in two places.** Fills, strokes and rectangular pictures are cut; text under a clip is drawn whole, and a picture under a clip that isn't a rectangle is cut to the clip's box. Both are said in the import's message.
- **EXTTEXTOUTA reads 8-bit characters as Latin-1**, whatever code page the font is in. Non-Latin-1 text from such a file will be wrong.
- **The writer's text is Arial**, which only Windows has as a metric twin of Helvetica; on another system the viewer substitutes a font with its own widths. Not checked in a viewer.
- **Dash lengths are in device pixels on geometric pens.** The reader takes EXTCREATEPEN's dash entries as logical units, which is exact for cosmetic pens and an approximation for geometric ones. The writer's dash entries are read back by `web/src/export/emf.check.ts`, on pages built in the check (not checked in a viewer).
- **Masked bitmaps are checked on built records only.** SRCAND and SRCPAINT, MASKBLT and TRANSPARENTBLT are composited, but no public file in the set uses them, so their offsets follow BITBLT and the MS-EMF field order, not a file's bytes. Memory-DC copies cannot be decoded from records, because EMF has no bitmap object; they are left out and counted.
- **No second reader was available.** LibreOffice and Inkscape are not installed here, so every picture and text result is checked against the records and against an independent parse, not against another program's rendering.
- **JPEG decoding is baseline only, with replicated chroma.** `web/src/import/emfJpeg.ts` matches PIL to within 2 on 4:4:4 and greyscale JPEGs. On 4:2:0 synthetic stripes it differs at the chroma edges, because fancy upsampling is not implemented. Progressive files are refused and counted.
- **EMF+ gradients and clips are approximate.** A gradient brush is its mean colour; a clip cut by a path uses the even-odd area of its figures; the complement mode (5) is checked on built records only. The one unidentified clip record in lo-TestEmfPlusSave is not read.
- **lo-TestDrawStringWithBrush places its text below its frame.** The header's device size (1920 by 1080 pixels, 192 by 108 mm) conflicts with its micrometre size (500 mm) and frame (20 by 5 mm). The text follows the records, which is not verified against another reader.
- **Pixel-unit pens are not scaled by the page transform.** A pen whose width is in pixel units may be drawn at the wrong size under a SETPAGETRANSFORM. Not checked against a reader.
- **DrawString width is estimated.** Its centring uses an approximate advance for the text, not a measured one, so a centred string can sit a few points off its layout's centre.

## Next

1. EMF+ records still counted as "EMF+ drawing": an embedded metafile in DrawImagePoints (lo-TestEmfPlusDrawImagePointsWithMetafile), custom line caps (lo-TestEmfPlusDrawPathWithCustomCap), SETCLIPREGION and region objects, and the unidentified clip record in lo-TestEmfPlusSave and lo-TestEmfPlusBrushPathGradientMultiSurroundColor.
2. Gradient brushes drawn as a blend, not their mean colour: lo-TestEmfPlusBrushPathGradientWithBlendColors and lo-TestEmfPlusBrushPathGradientMultiSurroundColor.
3. JPEG fancy upsampling for 4:2:0 and progressive JPEG (both read and written as now: the first is missing, the second refused). Needs a 4:2:0 and a progressive JPEG from the public set or a built fixture from PIL.
4. PLGBLT (79) layout: read by Rodeo and written by Rodeo from the MS-EMF field order. Check it against a second reader, and find a public file that has it.
5. WMF masks: find a public WMF with SRCAND, MASKBLT or TRANSPARENTBLT (none in the set uses them yet), so the masked WMF path is checked on a file and not only on built records.
6. Second reader check: render the public set with LibreOffice or Inkscape when one is installed, and compare the pictures and text placement with the reader's output.
