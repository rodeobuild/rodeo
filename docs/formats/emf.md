# Windows metafile (.emf, .wmf)

Windows' picture files, both made of drawing records: the Enhanced Metafile (EMF, 1993) is a list of 32-bit GDI records (pens, brushes, paths, text, bitmaps) with a header that gives the picture's frame and the device it was made for; the older Windows Metafile (WMF, 1990) is the same idea with 16-bit records and a 22-byte "placeable" header in front. Both are specified by Microsoft in the Open Specifications ([MS-EMF], [MS-WMF]), free to read. EMF+ (2001, [MS-EMFPLUS]) is a second record set, GDI+'s, carried inside EMF comment records beside the GDI fallback records. Rodeo reads EMF: the Import Metafile command and the converter place its line work, fills and text. It writes EMF with the Export Metafile command. It refuses WMF with a message and reads no WMF or EMF+ records.

| | |
|---|---|
| Kind | page |
| Extensions | `.emf`; `.wmf` is refused by the Import Metafile command with a message saying to save the picture as EMF |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#windows-metafile-emf) has the import/export tick for every version |
| Byte notes | none in FORMAT.md. The spec is [MS-EMF] (and [MS-WMF], [MS-EMFPLUS]) from Microsoft's Open Specifications |
| Rodeo code | read: `web/src/import/emf.ts` (`readEmf`, the header and the record player), `web/src/app/emfImport.ts` (the Import Metafile command, refuses .wmf), `web/src/convert/read.ts` (the converter's `metafile`); write: `web/src/export/emf.ts` (`pageEmf`, the records), `web/src/export/pageOps.ts` (reads the PDF writer's operators back), `web/src/export/pdf.ts` (`layersPage`, the page it draws), `web/src/convert/write.ts` (the `emf` case) |
| Checks | no check of its own for the reader or the writer. `web/src/convert/check.ts` writes the fixture as EMF and reads it back with `readEmf` (in its round-trip list). The text advances and the header's device arithmetic are not checked by a file |
| References | [MS-EMF], [MS-EMFPLUS] and [MS-WMF] (Microsoft Open Specifications, free); Wine's GDI metafile code (LGPL-2.1-or-later); libEMF (LGPL-2.1, a C reader and writer); LibreOffice's EMF import (MPL-2.0 and LGPL). The open-source survey in the scratchpad has no EMF or WMF entry; the licences are from the projects and not re-checked in this sweep |
| Test files | public sample files only: `docs/learn/files/shapes-export.emf` (Rodeo's own export, made for its tutorials and read back by Rodeo). No metafile from another program is in the repo |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

The marker is in the first record: EMF's header record (type 1) with the signature ` EMF` (0x464D4520) at offset 40 and the version 0x00010000 at offset 44. WMF has no such header: it starts with the placeable key 0x9AC6CDD7 (a 22-byte header) or a bare header of 16-bit records, and EMF+ is found inside EMF comment records. The rows are the ones in [docs/VERSIONS.md](../VERSIONS.md#windows-metafile-emf).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| WMF (Windows 3.0 and later) | placeable key `D7 CD C6 9A` at 0, or a bare 16-bit header | the 16-bit record format: each record a count of words, a function number and parameters, with no handles beyond the object table. Import refuses it with a message | ⬜ not read (refused); not written |
| EMF (1993) | ` EMF` at offset 40 of the header record; version 0x00010000 at 44 | 32-bit records, a header with the frame and the reference device, the path brackets and the world transform. The only EMF version there is | 🟡 read (VERSIONS.md ticks import; the only EMF file in the repo is Rodeo's own) and written in the same layout |
| EMF+ (2001) | `EMF+` identifier (0x2B464D45) at offset 12 of an EMR_COMMENT record | GDI+ records (objects, paths, text, images, transforms) carried in comments beside the GDI fallback. A file with only EMF+ records draws nothing here | ⬜ counted as "EMF+ drawing" when it has no GDI drawing; not decoded; not written |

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
- [ ] ⬜ **Clipping records** (INTERSECTCLIPRECT 30, EXCLUDECLIPRECT 29, OFFSETCLIPRGN 26, EXTSELECTCLIPRGN 75) — EMF — Rodeo: — — ignored, so a clip doesn't crop what is drawn (the import guide says so)
- [ ] 🟠 **SELECTCLIPPATH (67)** — EMF — Rodeo: reads, writes — the path bracket is dropped without a clip; the writer makes its clips with it at RGN_AND (1) after the path it names
- [ ] 🟡 **SETPOLYFILLMODE (19)** — EMF — Rodeo: writes; reads (ignored) — the writer sets ALTERNATE (even-odd, for `f*`) or WINDING per fill; the reader ignores the mode and finds holes by nesting, as Import PDF does
- [ ] 🟡 **SETBKMODE (18)** — EMF — Rodeo: writes; reads (ignored) — the writer sets TRANSPARENT so text has no background box; the reader has no background at all
- [ ] ⬜ **Other state records** (SETBKCOLOR 25, SETROP2 20, SETMITERLIMIT 58, SETSTRETCHBLTMODE 21, SETICMMODE 98, SETTEXTCHAREXTRA 33 range, SETTEXTJUSTIFICATION 120, SETLAYOUT 115, SETCOLORADJUSTMENT 23) — EMF — Rodeo: — — not read; the default branch ignores them without a count

### Text colour and alignment

Code: `web/src/import/emf.ts` (`setTextColor`, `setTextAlign`, the alignment constants); `web/src/export/emf.ts` (`SETTEXTALIGN` 24, `SETTEXTCOLOR`)

- [ ] 🟡 **SETTEXTCOLOR (24)** — EMF — Rodeo: reads, writes — a COLORREF (red in the low byte); the text takes it
- [ ] 🟡 **SETTEXTALIGN (22)** — EMF — Rodeo: reads, writes — horizontal left, centre and right (TA_LEFT 0, TA_CENTER 6, TA_RIGHT 2), vertical baseline, bottom and top (TA_BASELINE 24, TA_BOTTOM 8, TA_TOP 0), and TA_UPDATECP (1), which starts the text at the current position; the writer uses 24 (baseline, left)

### Pens, brushes and fonts

Code: `web/src/import/emf.ts` (`CREATEPEN`, `EXTCREATEPEN`, `CREATEBRUSHINDIRECT`, `EXTCREATEFONTINDIRECTW`, `select`, `delete`, `STOCK_OBJECTS`); `web/src/export/emf.ts` (`paint`, `text`, the `EXTCREATEPEN`, `CREATEBRUSHINDIRECT`, `EXTCREATEFONTINDIRECTW`, `SELECTOBJECT` and `DELETEOBJECT` records)

- [ ] 🟡 **CREATEPEN (38)** — EMF — Rodeo: reads — style (PS_NULL draws no line), width (0 is the cosmetic thinnest line) and COLORREF; the writer doesn't use it
- [ ] 🟡 **EXTCREATEPEN (95)** — EMF — Rodeo: reads, writes — style (geometric or cosmetic), width, brush style and colour read; patterned pens are counted as "patterned lines" and not drawn; dash entries, caps and joins are not read (dashes come in solid); the writer writes a geometric pen with its cap and join bits and dashes as PS_USERSTYLE with entries
- [ ] 🟡 **CREATEBRUSHINDIRECT (39)** — EMF — Rodeo: reads, writes — solid (BS_SOLID, colour) and null (BS_NULL); hatch and pattern styles are counted as "hatched or patterned fills" and drawn with no fill; the writer writes solid brushes
- [ ] 🟠 **CREATEMONOBRUSH (93), CREATEDIBPATTERNBRUSHPT (94)** — EMF — Rodeo: — — counted as "hatched or patterned fills" and drawn with no fill; the brush's bitmap is not read
- [ ] 🟡 **EXTCREATEFONTINDIRECTW (82)** — EMF — Rodeo: reads, writes — height (negative is an em, positive a cell, read as 1.15 em to the cell) and escapement (tenths of a degree) are read; the writer writes bold (weight 700), italic, the face Arial or Arial Narrow and the Helvetica advances; weight, italic and face name are not read on import, so every font comes in at Helvetica's regular widths
- [ ] 🟡 **SELECTOBJECT (37), DELETEOBJECT (40)** — EMF — Rodeo: reads, writes — objects by handle; the stock objects 0 to 8, 18 and 19 are read (white, light gray, gray, dark gray and black brushes; null, white and black pens); the stock fonts (10 to 13) are not in the table, so selecting one keeps the current font; the writer selects its own pens and brushes, the null pen and brush, and the system font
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
- [ ] 🟡 **Clip rectangle and opaque rectangle of the text (ETO_CLIPPED 4, ETO_OPAQUE 2)** — EMF — Rodeo: — — not read; text clipped to its rectangle draws whole
- [ ] 🟠 **SMALLTEXTOUT (108)** — EMF — Rodeo: — — counted as "unreadable text" and not drawn
- [ ] ⬜ **POLYTEXTOUTA (96), POLYTEXTOUTW (97)** — EMF — Rodeo: — — not read; the default branch skips them without a count
- [ ] 🟡 **Narrow and regular text in the writer** — EMF — Rodeo: writes — Arial, or Arial Narrow at 82% horizontal scale for a narrow font (`Tz`); underlines are written as filled bars, not as a font attribute

### Bitmaps, regions and other drawing records

Code: `web/src/import/emf.ts` (the `BITBLT` through `TRANSPARENTBLT` skips, the region skips, `GDICOMMENT`); `web/src/export/emf.ts` (none: the writer makes no bitmaps)

- [ ] 🟠 **Bitmap records** (BITBLT 76, STRETCHBLT 77, MASKBLT 78, PLGBLT 79, SETDIBITSTODEVICE 80, STRETCHDIBITS 81, ALPHABLEND 114, TRANSPARENTBLT 116) — EMF — Rodeo: — — counted as "pictures" and not decoded; a DIB's bits and its colour table are not read
- [ ] 🟠 **Region records** (FILLRGN 71, FRAMERGN 72, INVERTRGN 73, PAINTRGN 74) — EMF — Rodeo: — — counted as "regions" and not drawn; EXTSELECTCLIPRGN is in the clip line above
- [ ] ⬜ **Gradient fills** (GRADIENTFILL 118) — EMF — Rodeo: — — not read; the default branch ignores it without a count, so a gradient-filled shape comes in with no fill
- [ ] 🟡 **GDI comments** (EMR_COMMENT, type 70) — EMF — Rodeo: reads — an EMF+ comment (identifier `EMF+` at offset 12) is counted; any other comment is ignored; the writer writes none
- [ ] ⬜ **EMF+ records** (the `EMF+` comments' records: header, object, drawing, fill and text operations, images, state, containers; [MS-EMFPLUS]) — EMF+ — Rodeo: — — not decoded; a picture with only EMF+ records shows nothing and is counted "EMF+ drawing"; the writer writes none
- [ ] 🟡 **Unknown record types** — EMF — Rodeo: reads — skipped without a count by the default branch; the player stops at a record whose size is under 8, not a multiple of 4, or runs past the end of the file

### Writer: page content

Code: `web/src/export/emf.ts` (`pageEmf`); `web/src/export/pageOps.ts` (`tokens`, `stateAlpha`, `onWhite`); `web/src/export/pdf.ts` (`layersPage`, the page it draws)

- [ ] 🟡 **Source of the records** — EMF — Rodeo: writes — the page is the PDF writer's drawing of the chosen layers at the first layer's scale (`layersPage`), read back through `pageOps.ts`; the operators it understands are `q Q cm w J j d rg RG gs m l c h re W W* n S f F f* B B* BT ET Tf Tz Tr Tm Tj`; `Do` (images) is left out and counted
- [ ] 🟡 **Transparency** — EMF — Rodeo: writes — EMF has none, so each colour is mixed with white by its opacity (`onWhite`), as Export EPSF does
- [ ] 🟡 **Units and orientation** — EMF — Rodeo: writes — the frame and the bounds in hundredths of a millimetre, y down, with points converted at 2540/72 units each; no world transform is set, so a reader needs none
- [ ] ⬜ **Pictures** — EMF — Rodeo: writes — not written (the caller says how many were left out)
- [ ] ⬜ **EMF+ and WMF output** — EMF — Rodeo: writes — none

## Open questions

- **The import tick for EMF rests on Rodeo's own file.** [docs/VERSIONS.md](../VERSIONS.md#windows-metafile-emf) ticks EMF import; the only metafile in the repo is `docs/learn/files/shapes-export.emf`, which Rodeo wrote. Where the tick's outside file came from is not recorded.
- **Text comes in at regular Helvetica widths whatever the font says.** The reader takes only the height and escapement of LOGFONTW, so bold, italic and the face name are lost. A metafile of a bold heading gets the regular widths.
- **Holes come from nesting, not the fill mode.** The reader ignores SETPOLYFILLMODE, so a WINDING polygon with an inner figure drawn the same way round is taken as a hole. Whether real files do this is not measured.
- **Clip records are ignored.** Import drops every clip, so drawing outside a clipped area (a cropped picture in a document) comes in whole. The import guide says clipping is left out; how common this is in real EMFs is unknown.
- **Stock fonts 10 to 13 are not in the table**, so selecting one silently keeps the last font. Office files select stock fonts often; the effect has not been looked at.
- **Gradient fills and POLYTEXTOUT are skipped without a count**, unlike bitmaps and regions, so the summary says nothing about them.
- **EXTTEXTOUTA reads 8-bit characters as Latin-1**, whatever code page the font is in. Non-Latin-1 text from such a file will be wrong.
- **The writer's text is Arial**, which only Windows has as a metric twin of Helvetica; on another system the viewer substitutes a font with its own widths. Not checked in a viewer.
- **Dashed pens lose their dashes on import**, and the writer's dash entries are not read back by the reader, so the round trip through EMF is not tested beyond the fixture.

## Next

1. Read LOGFONTW's weight, italic and face name, and map them to a regular, bold or italic face of the drawing's font list (Arial, Times, Courier metrics). Moves the EXTCREATEFONTINDIRECTW and EXTTEXTOUTW lines to ✅ once tested.
2. Bitmap records: decode STRETCHDIBITS and SETDIBITSTODEVICE for uncompressed 24 and 32-bit DIBs, and BITBLT from memory DCs when the source is a bitmap, into pictures. Moves the Bitmap records line from 🟠 to 🟡; common in Office logos.
3. Dash entries, caps and joins of EXTCREATEPEN (its style array and cap and join bits), applied to the imported line. Moves the dashes part of EXTCREATEPEN from ⬜ to 🟡.
4. Clip rectangles and clip paths (INTERSECTCLIPRECT, EXTSELECTCLIPRGN with a rectangle, SELECTCLIPPATH) applied to what they cover, as Import PDF's clipping would be. Moves the clipping lines from ⬜ to 🟡.
5. WMF (MS-WMF): the placeable header and its 16-bit records through the same player, so old pictures import. Moves the WMF version row from ⬜ to 🟡.
6. GRADIENTFILL (118) as linear and rectangular fills, and POLYTEXTOUT (96 and 97) as text, counted when left out. Moves the two ⬜ lines to 🟡.
7. The writer's pictures: STRETCHDIBITS for the image records, as the PDF writer has them, so Export Metafile keeps pictures. Moves "Pictures" in the writer from ⬜ to 🟡.
8. EMF+ records: the object table, DrawPath, FillPath, DrawString and DrawImage at least, for files that carry only EMF+. Moves the EMF+ records line from ⬜ to 🟡.
9. Hatch and DIB pattern brushes (HS_* hatches and the 8×8 monochrome patterns) as their fills. Moves the two 🟠 brush lines to 🟡.
10. ETO_CLIPPED and ETO_OPAQUE for text, and the stock font table (10 to 13). Small; moves the two text lines to 🟡.
