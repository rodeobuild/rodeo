# Worksheet files (.xlsx, .csv, .txt, .dif, .slk)

The files a drawing's worksheet goes to and comes from: File › Import › Import Worksheet… and File › Export › Export Worksheet…, as Vectorworks' commands do. Five families: Excel workbooks (an OPC package of XML parts, ECMA-376), delimited text (tab-separated, or CSV with commas or semicolons), DIF (Data Interchange Format, Software Arts' table format of 1979, which Excel reads and writes), and SYLK (Microsoft's symbolic link format, cells as `C` records). Excel 97–2004 workbooks (`.xls`, a binary file in an OLE container) are refused. Rodeo reads all five and writes four of them (not `.xls`; DIF and SYLK are written, and read back, as Excel reads them).

| | |
|---|---|
| Kind | exchange |
| Extensions | read: `.xlsx`, `.xlsm`, `.csv`, `.txt`, `.tsv`, `.dif`, `.slk`, `.sylk` (any file that starts `PK` is read as a workbook). Refused: `.xls`. Written: `.xlsx`, `.csv`, `.txt`, `.dif`, `.slk` |
| Versions | no rows in [docs/VERSIONS.md](../VERSIONS.md) (its summary lists no worksheet format). The table below names the variants Rodeo meets |
| Byte notes | none in the repo. The formats are: ECMA-376 Part 1 (SpreadsheetML) and Part 2 (the Open Packaging Conventions) for `.xlsx`; RFC 4180 (informal) for CSV; the DIF description and Microsoft's SYLK description for those two. SYLK's F record fields were checked against PhpSpreadsheet's reader (`src/PhpSpreadsheet/Reader/Slk.php`, MIT) and the Excel-written sample in the table below |
| Rodeo code | read: `web/src/import/worksheet.ts` (`readWorksheetFile`, `readXlsx`, `readSheet`, `dateText`, `parseDelimited`, `parseDif`, `readSylk`, `parseSylk`, `decodeText`), `web/packages/codecs/src/unzip.ts` (`unzip`, ZIP64 included); write: `web/src/export/xlsx.ts` (`xlsxWorkbook`, with bold, alignment and merged ranges), `web/src/export/delimited.ts` (`delimitedText`, `difText`, `sylkText`, `windows1252`, `isPlainNumber`), `web/packages/codecs/src/zip.ts` (`zipFiles`); the dialogs: `web/src/app/worksheetImport.ts` (one checkbox per sheet of a workbook), `web/src/app/worksheetExport.ts` |
| Checks | `web/src/import/worksheetFiles.check.ts`: the same rows written as tab-delimited, CSV with commas, CSV with semicolons, DIF, SYLK and xlsx, each read back, with quoting, separators, encodings (UTF-8 with and without a byte order mark, UTF-16 with its mark, Windows-1252, a character Windows-1252 lacks), line endings, the 1900 and 1904 date systems, merged cells, hidden rows and sheets, bold and alignment, SYLK F records and ZIP64 (a hand-built archive, and one of 65,537 entries). Optional: `OPENPYXL_PYTHON` reads the written workbook back in openpyxl (merged range, bold, alignment); `WORKSHEET_SAMPLES` walks public folders and prints one row per file. `web/src/export/delimited.check.ts` (the plain-number rule, and each value read back from a workbook, DIF and SYLK as the CSV import reads it). The worksheet editor's checks don't read or write these files |
| References | ECMA-376 (ISO/IEC 29500) Parts 1 and 2; RFC 4180 (CSV); the DIF description; Microsoft's SYLK description; [SheetJS](https://sheetjs.com) (Apache-2.0 community edition), a reader and writer for all of these, not used here |
| Test files | public, in `openvwx-scratch/version-samples/xlsx/` (rows in its `SOURCES.tsv`): Apache POI test-data (Apache-2.0): `TwoSheetsOneHidden.xlsx`, `TwoSheetsNoneHidden.xlsx`, `57893-many-merges.xlsx`, `62629_toMerge.xlsx`, `DateFormatTests.xlsx`, `DateFormatNumberTests.xlsx`, `SimpleMultiCell.xlsx`. LibreOffice core test data (MPL-2.0): `hidden_sheets.xlsx`, `tdf165180_date1904.xlsx`, `testDrawCircleInMergeCells.xlsx`, `tdf105840_allRowsHidden.xlsx`, `numfmt.slk`, `numfmt-2.slk`, `ooo80484-1.slk` (Excel-written, `ID;PXL`), `CVE-2011-1276-1.slk` (a binary fuzz file). pandas test data (BSD-3-Clause): `utf16_ex.txt` (UTF-16 with its mark, tab-separated). Made from public files: a workbook with merged cells and a hidden sheet (openpyxl, from `testDrawCircleInMergeCells.xlsx`), and two ZIP64 archives written by Python's `zipfile` (`force_zip64` entries; 65,537 entries). No public workbook with both merged cells and a hidden sheet holding values was found |
| Last swept | 2026-12-07 against `76f484e2` |

## Versions

There are no version rows for these formats in docs/VERSIONS.md. The variants Rodeo meets are:

| Variant | Marker in the file | What changes from the variant before | Ledger |
|---|---|---|---|
| Excel workbook (OOXML, Excel 2007 and later) | a zip with `[Content_Types].xml`, `xl/workbook.xml` and its sheets | the package of XML parts; the `.xlsm` macro-enabled kind is read the same, its code ignored | 🟡 reads the parts listed below; writes a one-sheet package with its styles and merged ranges |
| Excel 97–2004 workbook (`.xls`, BIFF) | starts `D0 CF 11 E0` (an OLE container) | binary records in an OLE container, not zip | ⬜ refused: "Excel 97–2004 workbooks (.xls) can't be read yet: save it from Excel as an .xlsx workbook, or as CSV". The reason is that Rodeo has no BIFF reader yet (the import guide says the same: "aren't read yet"), so a `.xls` needs its records parsed, which nothing in the repo does |
| Tab-delimited text (`.txt`, `.tsv`) | none; the default for any text file that isn't CSV, DIF or SYLK | no header; values between tabs | 🟡 read and written |
| CSV, commas or semicolons (`.csv`) | none; the separator is told by the first line | commas, or semicolons where a comma would be a decimal mark | 🟡 read and written |
| DIF (`.dif`) | `TABLE` then `0,1` (or the extension) | a header of TABLE, VECTORS and TUPLES, then DATA with BOT and EOD markers | 🟡 read and written; no public DIF file in the repo yet (checked against Rodeo's own writer only) |
| SYLK (`.slk`, `.sylk`) | the first line starts `ID` | an ID record, then C records per value, F records for formats and widths | 🟡 read and written |
| UTF-16 text (`.txt`, Excel's "Unicode text") | byte order mark FF FE or FE FF | the same rows as tab-delimited text, in UTF-16 | ✅ read by its mark |

## Ledger

Every part of the file, from the outside in. Workbook parts first, then the sheet, then the text forms.

### Excel workbook package (OPC zip)

Code: `web/packages/codecs/src/unzip.ts`, `web/src/import/worksheet.ts` (`readXlsx`), `web/packages/codecs/src/zip.ts`, `web/src/export/xlsx.ts`

- [ ] 🟡 **Zip container** — read: reads — `unzip` finds the end of central directory in the last 64 KB, reads the central directory, and reads each file stored (method 0) or deflated (method 8); another method is refused ("compressed in a way that can't be read"). ZIP64 is read now: a locator before the end record points at the ZIP64 end record (true entry count and directory offset), and each entry's sizes and offset come from its extra field (id 0x0001) when the 32-bit ones read 0xFFFFFFFF. Checked on a hand-built archive, on one of 65,537 entries, and on Python `zipfile` `force_zip64` archives. Written: each part deflated (`zipFiles`), stored when asked. Missing: split (multi-disk) archives, other methods (Deflate64, bzip2, LZMA), encryption, and the CRC is not checked
- [ ] 🟡 **[Content_Types].xml** — write: a default for `rels` and `xml`, and overrides for the workbook (`sheet.main+xml`), `xl/worksheets/sheet1.xml` (`worksheet+xml`) and `xl/styles.xml` (`styles+xml`). Read: not read (the parts are found by their relationships). Written by hand, checked only by Excel's acceptance of the files, which isn't in the repo
- [ ] 🟡 **Package relationships (`_rels/.rels` and `xl/_rels/workbook.xml.rels`)** — read: the officeDocument relationship in the root names the workbook (`xl/workbook.xml` when missing); the workbook's own relationships name sheets by id, `sharedStrings` and `styles` by their Type suffix, and targets are resolved against the part's folder, with `..` folded. Written: `rId1` officeDocument to `xl/workbook.xml`; `rId1` worksheet to `worksheets/sheet1.xml`, `rId2` styles to `styles.xml`. Checked in `worksheetFiles.check.ts` (hand-built parts, and openpyxl's read of Rodeo's package). Missing: relationship types other than these (external links, drawings)
- [ ] 🟡 **xl/workbook.xml: sheets (name, sheetId, r:id) and workbookPr date1904** — read: sheets in their order, named by their `name` (`Sheet n` when unnamed), each read through its relationship; a sheet whose part is missing is skipped; a workbook with no sheet is refused ("this workbook has no worksheets"); `date1904` (1 or true) sets the date serial base, checked on LibreOffice's `tdf165180_date1904.xlsx`. Written: one sheet, `sheetId` 1, its name from `sheetName` (no `[]:*?/\`, at most 31 characters, `Worksheet` when empty); no `date1904`. Missing: the active tab (`activeTab`), defined names, and the workbook views
- [x] ✅ **Sheet state (visible, hidden, veryHidden)** — read: `state` `hidden` or `veryHidden` sets the sheet's `hidden` flag; its values are read all the same. The import dialog lists each sheet of a workbook with a checkbox: visible sheets holding values ticked, hidden ones marked "(hidden)" and unticked, and at least one must be ticked. Checked on `TwoSheetsOneHidden.xlsx`, `hidden_sheets.xlsx` (LibreOffice) and a hand-built workbook with a very hidden sheet. Written: none (every sheet written is visible)
- [ ] 🟡 **xl/sharedStrings.xml (`si`, `t`, runs `r`, phonetic `rPh`)** — read: each string is its `t` texts joined (runs included), phonetic readings (`rPh`) dropped, the XML escapes and numeric character references decoded. Written: none; text goes in each cell as `inlineStr`, so no shared strings part is written. Shared strings are read in the public samples, but no check builds one
- [ ] 🟡 **xl/styles.xml: numFmts (custom number format codes)** — read: used only to find date cells (see Dates below); no other number format is applied, so a cell shows its stored value. Written: none; the default style and the bold and alignment styles only
- [x] ✅ **Fonts: bold** — read: a font with `b` whose `val` is not 0 or false is bold; a cell's bold comes from its cell format's font. Written: two fonts, Calibri 11 regular and Calibri 11 bold, the bold one used by each cell whose bold is set. Checked: a bold cell comes back bold from Rodeo's reader and openpyxl reads `font.b` on it
- [ ] 🟡 **Cell formats (cellXfs `xf`: numFmtId, fontId, alignment horizontal)** — read: a cell's style index picks its bold, its horizontal alignment (`left` and `right` as they are; `center` and `centerContinuous` as center; other values as none) and whether it is a date. Written: one cell format per (bold, horizontal alignment) pair used, `s=` on each cell that needs one (general for the rest), with `cellStyles` naming Normal. Export Worksheet gives each cell's bold and alignment from the worksheet (`worksheetGrid`, `formattedRows`; see Open questions for which alignments go out). Checked on Rodeo's round trip and openpyxl. Missing: wrap text, indent, vertical alignment, protection, and fill and border on read
- [ ] ⬜ **Other fonts (size, name, colour, italic, underline, strike), fills, borders, theme colours, cell protection** — read: not read; the fill and border of a cell don't come in. Written: none; the font size is always 11
- [ ] ⬜ **Number formats other than dates (currency, percent, decimals, thousands separators, text `@`, fractions, custom)** — read: not applied; the stored value comes in. Written: none; the export writes the worksheet's text
- [ ] ⬜ **Theme (xl/theme/theme1.xml)** — read: not read; a theme colour in a font or fill would not come in anyway
- [ ] ⬜ **Document properties, custom XML, digital signatures, encryption** — read: not read; an encrypted workbook fails in `unzip` or in the read

### Sheet (xl/worksheets/sheetN.xml)

Code: `web/src/import/worksheet.ts` (`readSheet`, `refOf`), `web/src/export/xlsx.ts` (`sheetXml`)

- [ ] 🟡 **sheetData: rows (`row` with `r`) and cells (`c` with `r` as A1 references)** — read: a row takes its `r`, else the one after the last; a cell takes its column from its `r`, else the next column; rows and cells with no value are left empty; rows are placed at their number, so blank rows between them are kept as empty rows. Written: rows from 1 to the last with a value (trailing empty rows left out), each cell with a value at its column (`A`, `B`, … `AA`), empty cells omitted
- [ ] 🟡 **Cell type `n` (number, the default)** — read: the `v` text as a number, or as a date text when the cell's format is a date; a value that isn't a number stays text. Written: a plain number (see Plain numbers below) as `<v>` with no `t`
- [ ] 🟡 **Cell type `s` (shared string index)** — read: the string at that index; an index past the table is an empty string. Written: none
- [ ] 🟡 **Cell type `inlineStr` (text in the cell)** — read: the text of `is` (runs included). Written: all text, as `t="inlineStr"` with `xml:space="preserve"` where the text has spaces at its ends or a line break; XML-forbidden control characters removed
- [ ] 🟡 **Cell types `str` (formula text), `e` (error) and `d` (ISO date)** — read: the `v` text as it is; an error comes in as its text (`#DIV/0!`); not written
- [ ] 🟡 **Cell type `b` (boolean)** — read: `TRUE` or `FALSE`. Written: none (a boolean is written as text)
- [ ] 🟡 **Formulas (`f`) and their values (`v`)** — read: the cached value (`v`) is the cell's value, the last one Excel calculated. A formula cell with no cached value is left empty and counted in `uncalculated`, which the import reports. Written: none; the worksheet export works its formulas out first (`recalculateNow`) and writes the values
- [ ] ⬜ **Formula text, shared formulas (`t="shared"`, `ref`), array and data-table formulas, dynamic-array spills** — read: not read; only the cached value at each cell. Written: none
- [ ] 🟡 **Column widths (`cols`, `col` with `min`, `max`, `width`, `hidden`)** — read: width in characters converted to points by Calibri 11's digit width (7 px and 5 px of padding, then × 3/4, rounded); a hidden column has no width; a run is read to column 4,096. Written: each column with a value gets `width` = longest line + 2 characters, between 8 and 60, `customWidth` 1
- [ ] 🟡 **Hidden rows (`row` with `hidden`)** — read: the row's values come in and the rows are counted (`hiddenRows`); the import's note says how many came in hidden. The hiding itself is not kept: a hidden row shows in the worksheet. Written: none. Checked on hand-built sheets (`hidden="1"` and `"true"`) and on LibreOffice's `tdf105840_allRowsHidden.xlsx`
- [ ] ⬜ **Row heights (`row` with `ht`, `customHeight`)** — read: not read. Written: none
- [ ] 🟡 **Merged cells (`mergeCells`, `mergeCell` with `ref`)** — read: each range is read into the sheet as `merges` (0-based rows and columns, inclusive), checked on POI's `57893-many-merges.xlsx`, LibreOffice's `testDrawCircleInMergeCells.xlsx`, and hand-built. Import Worksheet makes each range a merged cell of the new worksheet (`newWorksheetRecord` writes the range, 1-based top, bottom, left and right at +0x12 after the flag at +0x11, on every cell of it, the covered empty cells too, as Vectorworks does: 52 of 52 covered cells in the worksheets checked carry their range); a range cut by the rows kept is cut, and a one-cell range dropped. Written: each merged range of the worksheet (`worksheetGrid`'s spans, through `formattedRows`), after the data. Checked: `worksheetNew.check.ts` (the bytes of every cell of a range) and `worksheetFiles.check.ts` (a workbook's merge, bold and centring through import, a Rodeo worksheet and Export Worksheet, read back); seen in the app 2026-12-07 (a workbook's 2 by 2 merged header came in as one merged cell). Not opened in Vectorworks
- [ ] ⬜ **Sheet views, freeze panes, selection, zoom, print setup and headers, page breaks** — read: not read. Written: none
- [ ] ⬜ **Conditional formats, data validation, hyperlinks, comments and notes, drawings, charts, images, tables (ListObjects), pivot tables, sparklines, sheet protection** — read: not read; the cells' values under them come in. Written: none
- [ ] 🟡 **Dates (serials with a date or time format)** — read: built-in formats 14 to 22 and 45 to 47, and custom codes with d, m, y, h or s outside quotes and brackets, are dates; the serial becomes text, `2026-11-01`, `2026-11-01 14:30`, or `12:00` (a time under one day, hours and minutes, seconds only when set), in UTC with the 1900 base or the 1904 base when `date1904` is set. Checked against openpyxl's reading of every date cell in `DateFormatTests.xlsx` (45 of 45 agree) and `tdf165180_date1904.xlsx` (3 of 3). Missing: a time shows as `HH:MM`, not as Excel's `12:00 PM`; the custom code set is what the public files use. Written: none; a date in the drawing's worksheet goes out as its text, so a date cell comes back as text
- [x] ✅ **Excel's serial base** — read: serials 1 to 59 are 1900-01-01 to 1900-02-28 (serial 1 is 1900-01-01); serial 60 reads `1900-02-29`, the day Excel counts but 1900 didn't have, as Excel shows it; from 61 the serial counts from 1899-12-30 (61 is 1900-03-01); 1904 counts from 1904-01-01. Checked by `worksheetFiles.check.ts` on serials 1, 59, 60, 61 and 45,000 (2023-03-15), and on 1904 serials 1 and 1461. openpyxl's `from_excel` gives 1900-02-28 for serial 60, as it doesn't model the day; Rodeo follows Excel's display, so the two differ on that one serial only. Written: none

### Delimited text (tab and CSV)

Code: `web/src/import/worksheet.ts` (`parseDelimited`, `csvSeparator`, `cellOf`), `web/src/export/delimited.ts` (`delimitedText`, `isPlainNumber`), `web/src/app/worksheetExport.ts` (the BOM)

- [x] ✅ **Encoding: UTF-8 with an optional byte order mark (dropped on read), or Windows-1252 when the bytes aren't UTF-8** — read: a fatal UTF-8 decode, and when it fails the bytes read as Windows-1252, decoded by hand from a 32-character table for 0x80 to 0x9F (so € and the curly quotes come through). Written: UTF-8 with a byte order mark (`﻿`), marked as `charset=utf-8` in the download. Checked: a byte order mark dropped, Windows-1252 é and € read, and a Windows-1252 write with the lost characters counted
- [x] ✅ **UTF-16 text (Excel's "Unicode text", with its byte order mark)** — read: a file starting FF FE is little-endian and FE FF big-endian, the mark deciding; the mark is dropped. Checked on both byte orders and on pandas' `utf16_ex.txt`. Not read: UTF-16 without a mark (it reads as Windows-1252, which is what it looked like before). Written: none
- [x] ✅ **Line endings (CRLF, LF, CR)** — read: all three; a last empty line is no row. Written: CRLF after every row. Checked
- [x] ✅ **Tab-delimited values** — read: a tab ends a value; a value that starts with a quote is read as quoted, to its closing quote, with doubled quotes as one. Written: values with a tab or a line break have them made spaces; a value that starts with a quote is wrapped in quotes with its quotes doubled, so it reads back as written (fixed 2026-12-07; was changed on read before). Checked by round trip
- [x] ✅ **CSV with commas** — read: a value ends at a comma; a quoted value (its quotes doubled) may hold commas and line breaks; text after a closing quote is kept. Written: a value holding the separator, a quote or a line break is wrapped in quotes with its quotes doubled; others as they are. Checked by round trip, including a value with a line break
- [ ] 🟡 **CSV with semicolons (`csvSeparator`)** — read: semicolons are the separator when the first line, outside quotes, has more of them than commas; else commas. Written: the same quoting with `;`. Missing: a semicolon file whose first line has decimal commas is read as commas (see Open questions)
- [x] ✅ **Trailing empty rows** — written: left out. Read: a last line with nothing in it is no row. Checked
- [ ] 🟡 **Plain numbers (values that read as numbers)** — one rule for both sides, `isPlainNumber` (`web/src/export/delimited.ts`), which `cellOf` uses: an optional sign, digits with no leading zero before another digit, an optional fraction and exponent, at least one digit, finite, and at most 15 significant digits. `007`, `00`, `1.`, `1,000`, any text with letters, and a 20-digit code stay text; `0`, `-0`, `.5`, `+3`, `1e5` and `1.50` are numbers. Written as text in tab and CSV (the file is text); as numbers in Excel, DIF and SYLK, so each reads back as the CSV import reads the same text (`web/src/export/delimited.check.ts`). Missing: a number keeps no trailing zeros or sign on the way out (`1.50` is written as 1.5, `+3` as 3), since no number format goes with it
- [x] ✅ **Dates in text** — read: stay text (`2026-11-01` is not converted); written as text. Checked

### DIF

Code: `web/src/import/worksheet.ts` (`parseDif`), `web/src/export/delimited.ts` (`difText`)

- [ ] 🟡 **TABLE header (`TABLE`, `0,1`, the title in quotes)** — read: the file is DIF when its extension is `.dif` or its text starts `TABLE` then `0,1`; the title is not read. Written: `TABLE`, `0,1`, the title in quotes with its quotes doubled, all CRLF
- [ ] 🟡 **VECTORS and TUPLES (the counts of columns and rows)** — read: not read; the row count is what the BOT markers give. Written: `VECTORS` with `0,` and the column count, `TUPLES` with `0,` and the row count, each with an empty string after
- [ ] 🟡 **DATA section (`DATA`, `0,0`, empty string)** — read: the three lines after DATA are skipped. Written: the same three lines
- [ ] 🟡 **Row marker (`-1,0` then `BOT`)** — read: each BOT starts a row; values before the first BOT are dropped. Written: one per row
- [ ] 🟡 **Number value (`0,n` then `V`)** — read: the number through `cellOf`, so a number text in a DIF file comes in as a number; `NA` and `ERROR` come in as empty cells; `TRUE` and `FALSE` as their words. Written: a plain number as `0,n` then `V`
- [ ] 🟡 **String value (`1,0` then the quoted text)** — read: the text with its doubled quotes restored and its ends trimmed, then `cellOf`, so a string of digits reads as a number. Written: every other value (text, and an empty cell as `""`), quotes doubled, line breaks and tabs made spaces. Checked by round trip of the same rows (quotes, a leading quote, a line break, a lost character)
- [ ] 🟡 **End of data (`-1,0` then `EOD`)** — read: ends the rows. Written: at the end. Checked by round trip only; no public DIF file yet
- [ ] ⬜ **Format, label and ID records of the DIF files Excel writes beyond these** — read: not read; a file with other records in its header would still read if its DATA section is in the same shape. Written: none

### SYLK

Code: `web/src/import/worksheet.ts` (`readSylk`, `parseSylk`), `web/src/export/delimited.ts` (`sylkText`)

- [ ] 🟡 **ID record (`ID;P…`)** — read: the file must start `ID` (else "this isn't a SYLK file: it doesn't start with ID"). A file that starts with a blank line is refused this way (LibreOffice's `numfmt.slk`, `numfmt-2.slk`; see Open questions). Written: `ID;PRodeo`. Excel's own is `ID;PXL;N;E` (`ooo80484-1.slk`), read
- [ ] 🟡 **B record (sheet bounds, `B;Y…;X…`)** — read: not read. Written: the rows and the columns
- [ ] 🟡 **C record (cell value at `Y` row and `X` column, with `K` value)** — read: `Y` and `X` are 1-based, and an omitted one keeps the last; `K` is the value: a quoted text (its quotes taken off at the ends; `;;` read as `;`), `TRUE` or `FALSE` as words, or a number through `cellOf`. Cells left out in a row are empty. Written: one per non-empty cell, numbers as they are, text quoted with `;` doubled. Read on Excel's `ooo80484-1.slk` (11 rows, its text and numbers); `E` formula text is not read
- [ ] 🟡 **F record (cell format, column width, font): `S` style, `F` alignment, `W` widths** — read: a C record takes the format of the F record at its place (same Y and X, the one before it). Bold when the F's `S` field holds `D` (PhpSpreadsheet's reading); horizontal alignment when the F's own field (`F` then a letter, a font digit and an alignment letter, as Excel writes `FG0C`, `FF2R`, `FG0L`) ends in `L`, `C` or `R`; `W<first> <last> <width>` sets the columns' widths (characters, converted as the workbook's are). Checked on hand-built F records (bold, centred, right, a bold cell with no alignment, widths, a format with no value) and on the Excel-written `ooo80484-1.slk`. Missing: no bold sample from Excel or LibreOffice, so the `D` reading and the alignment letters come from PhpSpreadsheet and the one sample; the `G` and `F` letters before the font digit are not read; `P` font and format records are not used. Written: none (the export writes no formats)
- [ ] ⬜ **Formula text in a C record (the `E` field)** — read: not read; the `K` value (the cached one) is used when there is one. Written: none
- [ ] ⬜ **Other records (`P` formats and fonts, `NN`, `NE`, `W`, `D`, `G`, `N`, `F` fields `D` and `N`)** — read: not read; `P` records hold the number format strings (`P;PGeneral`, `P;P0.00`, `P;Pm/d/yy`, `P;PXL`-style names) and are the next thing to read. Written: none
- [x] ✅ **E record (end)** — read: stops the reading; anything after it is ignored. Written: the last line. Checked

### Encoding of DIF and SYLK on write

Code: `web/src/export/delimited.ts` (`windows1252`, `CP1252_HIGH`), `web/src/app/worksheetExport.ts`

- [x] ✅ **Windows-1252 bytes** — written: a character that Windows-1252 has is its byte (ASCII, 0xA0 to 0xFF, and the 27 with a code in 0x80 to 0x9F); any other character becomes `?` and is counted, and the export says how many "can't hold". Read: the decode is UTF-8 first, else Windows-1252, as for text. Checked: € written as 0x80 and read back; 中 and Ł written as `?` and counted

### Which reader is used

Code: `web/src/import/worksheet.ts` (`readWorksheetFile`)

- [ ] 🟡 **Format by extension, then by content** — read: `.xlsx`, `.xlsm`, or a file whose first two bytes are `PK`, is a workbook; `.xls`, or `D0 CF`, is refused; `.dif` or text `TABLE` then `0,1` is DIF; `.slk`, `.sylk` or text starting `ID;` is SYLK; `.csv` is CSV; anything else is tab-delimited. Written: by the format chosen in the export dialog (tab, comma, semicolon, DIF, SYLK, Excel). Checked for each written format's name. Missing: a file with no extension read by its content is not checked

## Open questions

- A number's written form is lost on the way out to a workbook, DIF or SYLK: `1.50` goes out as 1.5 and `+3` as 3, as the CSV import reads them. Writing a number format (`0.00`) with such a cell would keep how it reads; Excel itself keeps the number and its format apart.
- Long digit strings: fixed 2026-12-07. A number with more than 15 significant digits is text on every side (a spreadsheet keeps 15), so a 20-digit code comes back unchanged.
- A tab-delimited value that starts with a quote: fixed 2026-12-07 (the writer wraps it, as the reader expects).
- CSV separator: the only test is "more semicolons than commas on the first line, outside quotes". A semicolon file whose first line has decimal commas (`1,5;2,5;3,5` has three commas and two semicolons) is read as comma-separated and comes in wrong.
- The 1900 serial base: fixed 2026-12-07 (see the serial base line). openpyxl's `from_excel(60)` gives 1900-02-28; Excel displays 1900-02-29, and Rodeo follows Excel.
- Hidden sheets and the active sheet aren't told apart: the active tab (`activeTab` in workbook views) is not read, so the import dialog ticks the first visible sheet holding values rather than the one Excel opens on.
- Hidden rows come in with their values but are not hidden in the drawing's worksheet: the hiding is not kept, and the worksheet's model has no row flag to keep it in (core).
- Alignment on export: a worksheet cell's alignment is written only where it differs from what a spreadsheet gives anyway (numbers right, text left), because the worksheet model gives a general cell the alignment its value shows; a cell set to left that holds text, or to right that holds a number, so goes out general.
- `.xls` (BIFF) isn't read: Rodeo has no BIFF reader, and the refusal is the import guide's "aren't read yet". Whether a reader is worth writing depends on how many drawings' worksheets are saved as `.xls`.
- The workbook's `unzip` reads ZIP64 now; a split archive or another compression method still fails with the message above.
- SYLK: a file that starts with a blank line (LibreOffice's `numfmt.slk`) is refused as "doesn't start with ID"; Excel's behaviour with such a file is not known. `CVE-2011-1276-1.slk` is a binary fuzz file and is refused, as it should be.
- SYLK F records: the `D` and `N` fields of `F;P0;DG0G10;N3 10` (in `ooo80484-1.slk`, the one cell that has them) are not understood, nor the `G` or `F` letter before the font digit. The bold rule (`S` with `D`) has no sample with bold in the repo.
- `unzip` doesn't check CRC-32, so a damaged stored entry reads as the bytes it has.
- No check opens these files in Excel, Numbers or LibreOffice. `Numbers.app` is on the Mac these were checked on, but not used; the xlsx is written to match what openpyxl reads, which is not the same test.

## Next

1. A public SYLK file with bold cells (Excel or LibreOffice) to confirm the `S` `D` reading and the alignment letters, and the `G`/`F` letters before the font digit.
2. Read SYLK's `P` records (the number formats by name) and the `F` font digit, so a number cell keeps its format.
3. A public DIF file (LibreOffice's DIF tests, or any Excel save) to check the header records, VECTORS and TUPLES against the file, not only the writer.
4. The active tab of a workbook (`activeTab`), so the import dialog ticks the sheet Excel opens on.
5. Row heights (`ht`, `customHeight`) and the hidden flag kept in the worksheet, if core gains a row flag.
6. Fonts beyond bold, and the wrap and indent of a cell format, on read.
7. Open a Rodeo-written workbook in Numbers.app (installed on the Mac) and record what it shows.
