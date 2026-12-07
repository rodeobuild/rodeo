# Worksheet files (.xlsx, .csv, .txt, .dif, .slk)

The files a drawing's worksheet goes to and comes from: File › Import › Import Worksheet… and File › Export › Export Worksheet…, as Vectorworks' commands do. Five families: Excel workbooks (an OPC package of XML parts, ECMA-376), delimited text (tab-separated, or CSV with commas or semicolons), DIF (Data Interchange Format, Software Arts' table format of 1979, which Excel reads and writes), and SYLK (Microsoft's symbolic link format, cells as `C` records). Excel 97–2004 workbooks (`.xls`, a binary file in an OLE container) are refused. Rodeo reads all five and writes four of them (not `.xls`; DIF and SYLK are written, and read back, as Excel reads them).

| | |
|---|---|
| Kind | exchange |
| Extensions | read: `.xlsx`, `.xlsm`, `.csv`, `.txt`, `.tsv`, `.dif`, `.slk`, `.sylk` (any file that starts `PK` is read as a workbook). Refused: `.xls`. Written: `.xlsx`, `.csv`, `.txt`, `.dif`, `.slk` |
| Versions | no rows in [docs/VERSIONS.md](../VERSIONS.md) (its summary lists no worksheet format). The table below names the variants Rodeo meets |
| Byte notes | none in the repo. The formats are: ECMA-376 Part 1 (SpreadsheetML) and Part 2 (the Open Packaging Conventions) for `.xlsx`; RFC 4180 (informal) for CSV; the DIF description and Microsoft's SYLK description for those two |
| Rodeo code | read: `web/src/import/worksheet.ts` (`readWorksheetFile`, `readXlsx`, `parseDelimited`, `parseDif`, `parseSylk`, `decodeText`), `web/src/import/zip.ts` (`unzip`); write: `web/src/export/xlsx.ts` (`xlsxWorkbook`), `web/src/export/delimited.ts` (`delimitedText`, `difText`, `sylkText`, `windows1252`), `web/src/export/zip.ts` (`zipFiles`); the dialogs: `web/src/app/worksheetImport.ts`, `web/src/app/worksheetExport.ts` |
| Checks | `web/src/export/delimited.check.ts` (the plain-number rule, and each value read back from a workbook, DIF and SYLK as the CSV import reads it). The worksheet editor's checks (`web/src/app/worksheetEditor.check.ts` and others) don't read or write these files |
| References | ECMA-376 (ISO/IEC 29500) Parts 1 and 2; RFC 4180 (CSV); the DIF description; Microsoft's SYLK description; [SheetJS](https://sheetjs.com) (Apache-2.0 community edition), a reader and writer for all of these, not used here |
| Test files | none in the repo yet. Any Excel or LibreOffice save of a sheet is a test file of the workbook family, and Excel's own DIF and SYLK saves of the same sheet are the reference |
| Last swept | 2026-12-07 against `b8e096c3` |

## Versions

There are no version rows for these formats in docs/VERSIONS.md. The variants Rodeo meets are:

| Variant | Marker in the file | What changes from the variant before | Ledger |
|---|---|---|---|
| Excel workbook (OOXML, Excel 2007 and later) | a zip with `[Content_Types].xml`, `xl/workbook.xml` and its sheets | the package of XML parts; the `.xlsm` macro-enabled kind is read the same, its code ignored | 🟡 reads the parts listed below; writes a minimal one-sheet package |
| Excel 97–2004 workbook (`.xls`, BIFF) | starts `D0 CF 11 E0` (an OLE container) | binary records in an OLE container, not zip | ⬜ refused: "save it from Excel as an .xlsx workbook, or as CSV" |
| Tab-delimited text (`.txt`, `.tsv`) | none; the default for any text file that isn't CSV, DIF or SYLK | no header; values between tabs | 🟡 read and written |
| CSV, commas or semicolons (`.csv`) | none; the separator is told by the first line | commas, or semicolons where a comma would be a decimal mark | 🟡 read and written |
| DIF (`.dif`) | `TABLE` then `0,1` (or the extension) | a header of TABLE, VECTORS and TUPLES, then DATA with BOT and EOD markers | 🟡 read and written |
| SYLK (`.slk`, `.sylk`) | the first line starts `ID` | an ID record, then C records per value | 🟡 read and written |

## Ledger

Every part of the file, from the outside in. Workbook parts first, then the sheet, then the text forms.

### Excel workbook package (OPC zip)

Code: `web/src/import/zip.ts`, `web/src/import/worksheet.ts` (`readXlsx`), `web/src/export/zip.ts`, `web/src/export/xlsx.ts`

- [ ] 🟡 **Zip container** — read: reads — `unzip` finds the end of central directory in the last 64 KB, reads the central directory, and reads each file stored (method 0) or deflated (method 8); another method is refused ("compressed in a way that can't be read"). Written: each part deflated (`zipFiles`), stored when asked. ZIP64 is not handled on read (a package over 4 GB or with more than 65,535 entries would fail)
- [ ] 🟡 **[Content_Types].xml** — write: a default for `rels` and `xml`, and overrides for the workbook (`sheet.main+xml`), `xl/worksheets/sheet1.xml` (`worksheet+xml`) and `xl/styles.xml` (`styles+xml`). Read: not read (the parts are found by their relationships). Written by hand, checked only by Excel's acceptance of the files, which isn't in the repo
- [ ] 🟡 **Package relationships (`_rels/.rels` and `xl/_rels/workbook.xml.rels`)** — read: the officeDocument relationship in the root names the workbook (`xl/workbook.xml` when missing); the workbook's own relationships name sheets by id, `sharedStrings` and `styles` by their Type suffix, and targets are resolved against the part's folder, with `..` folded. Written: `rId1` officeDocument to `xl/workbook.xml`; `rId1` worksheet to `worksheets/sheet1.xml` and `rId2` styles to `styles.xml`
- [ ] 🟡 **xl/workbook.xml: sheets (name, sheetId, r:id) and workbookPr date1904** — read: sheets in their order, named by their `name` (`Sheet n` when unnamed), each read through its relationship; a sheet whose part is missing is skipped; a workbook with no sheet is refused ("this workbook has no worksheets"); `date1904` (1 or true) sets the date serial base. Written: one sheet, `sheetId` 1, its name from `sheetName` (no `[]:*?/\`, at most 31 characters, `Worksheet` when empty); no `date1904`
- [ ] 🟡 **Sheet state (visible, hidden, veryHidden)** — read: not read; every sheet is read, hidden or not. Written: none
- [ ] 🟡 **xl/sharedStrings.xml (`si`, `t`, runs `r`, phonetic `rPh`)** — read: each string is its `t` texts joined (runs included), phonetic readings (`rPh`) dropped, the XML escapes and numeric character references decoded. Written: none; text goes in each cell as `inlineStr`, so no shared strings part is written
- [ ] 🟡 **xl/styles.xml: numFmts (custom number format codes)** — read: used only to find date cells (see Dates below); no other number format is applied, so a cell shows its stored value. Written: none; the default style alone
- [ ] 🟡 **Fonts: bold** — read: a font with `b` whose `val` is not 0 or false is bold; a cell's bold comes from its cell format's font. Written: one font, Calibri 11, not bold. The export has no bold, so a header row comes back plain
- [ ] 🟡 **Cell formats (cellXfs `xf`: numFmtId, fontId, alignment horizontal)** — read: a cell's style index picks its bold, its horizontal alignment (`left` and `right` as they are; `center` and `centerContinuous` as center; other values as none) and whether it is a date. Written: one format (general, no alignment)
- [ ] ⬜ **Other fonts (size, name, colour, italic, underline, strike), fills, borders, theme colours, cell protection** — read: not read; the fill and border of a cell don't come in. Written: none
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
- [ ] ⬜ **Row heights and hidden rows (`row` with `ht`, `customHeight`, `hidden`)** — read: not read. Written: none
- [ ] ⬜ **Merged cells (`mergeCells`)** — read: not read; the value in the merged cell's first cell comes in, the rest of the range is plain cells. Written: none. The worksheet export's own text says the merged cell's text is in its first cell
- [ ] ⬜ **Sheet views, freeze panes, selection, zoom, print setup and headers, page breaks** — read: not read. Written: none
- [ ] ⬜ **Conditional formats, data validation, hyperlinks, comments and notes, drawings, charts, images, tables (ListObjects), pivot tables, sparklines, sheet protection** — read: not read; the cells' values under them come in. Written: none
- [ ] 🟡 **Dates (serials with a date or time format)** — read: built-in formats 14 to 22 and 45 to 47, and custom codes with d, m, y, h or s outside quotes and brackets, are dates; the serial becomes text, `2026-11-01`, `2026-11-01 14:30`, or `14:30:15` for a time under one day, in UTC with the 1900 base (1899-12-30), or the 1904 base when `date1904` is set. Written: none; a date in the drawing's worksheet goes out as its text, so a date cell comes back as text
- [ ] 🟡 **Excel's serial base** — read: serial 60 (1900-02-29, a day Excel counts but 1900 didn't have) and the ones before it are one day out; the code uses 1899-12-30 for all serials. Written: none

### Delimited text (tab and CSV)

Code: `web/src/import/worksheet.ts` (`parseDelimited`, `csvSeparator`, `cellOf`), `web/src/export/delimited.ts` (`delimitedText`, `isPlainNumber`), `web/src/app/worksheetExport.ts` (the BOM)

- [ ] 🟡 **Encoding: UTF-8 with an optional byte order mark (dropped on read), or Windows-1252 when the bytes aren't UTF-8** — read: a fatal UTF-8 decode, and when it fails the bytes read as Windows-1252, decoded by hand from a 32-character table for 0x80 to 0x9F (so € and the curly quotes come through). Written: UTF-8 with a byte order mark (`﻿`), marked as `charset=utf-8` in the download
- [ ] ⬜ **UTF-16 text (Excel's "Unicode text", with its byte order mark)** — read: not read; it fails the UTF-8 decode and comes in as Windows-1252 with a NUL between the letters. Written: none
- [ ] 🟡 **Line endings (CRLF, LF, CR)** — read: all three; a last empty line is no row. Written: CRLF after every row
- [ ] 🟡 **Tab-delimited values** — read: a tab ends a value; a value that starts with a quote is read as quoted, to its closing quote, with doubled quotes as one. Written: values with a tab or a line break have them made spaces; quotes are not doubled or wrapped, so a value that starts with a quote reads back changed (see the open questions)
- [ ] 🟡 **CSV with commas** — read: a value ends at a comma; a quoted value (its quotes doubled) may hold commas and line breaks; text after a closing quote is kept. Written: a value holding the separator, a quote or a line break is wrapped in quotes with its quotes doubled; others as they are
- [ ] 🟡 **CSV with semicolons (`csvSeparator`)** — read: semicolons are the separator when the first line, outside quotes, has more of them than commas; else commas. Written: the same quoting with `;`
- [ ] 🟡 **Trailing empty rows** — written: left out. Read: a last line with nothing in it is no row
- [ ] 🟡 **Plain numbers (values that read as numbers)** — one rule for both sides, `isPlainNumber` (`web/src/export/delimited.ts`), which `cellOf` uses: an optional sign, digits with no leading zero before another digit, an optional fraction and exponent, at least one digit, finite. `007`, `00`, `1.`, `1,000` and any text with letters stay text; `0`, `-0`, `.5`, `+3`, `1e5` and `1.50` are numbers. Written as text in tab and CSV (the file is text); as numbers in Excel, DIF and SYLK, so each reads back as the CSV import reads the same text (`web/src/export/delimited.check.ts`). Missing: a number keeps no trailing zeros or sign on the way out (`1.50` is written as 1.5, `+3` as 3), since no number format goes with it
- [ ] 🟡 **Dates in text** — read: stay text (`2026-11-01` is not converted); written as text

### DIF

Code: `web/src/import/worksheet.ts` (`parseDif`), `web/src/export/delimited.ts` (`difText`)

- [ ] 🟡 **TABLE header (`TABLE`, `0,1`, the title in quotes)** — read: the file is DIF when its extension is `.dif` or its text starts `TABLE` then `0,1`; the title is not read. Written: `TABLE`, `0,1`, the title in quotes with its quotes doubled, all CRLF
- [ ] 🟡 **VECTORS and TUPLES (the counts of columns and rows)** — read: not read; the row count is what the BOT markers give. Written: `VECTORS` with `0,` and the column count, `TUPLES` with `0,` and the row count, each with an empty string after
- [ ] 🟡 **DATA section (`DATA`, `0,0`, empty string)** — read: the three lines after DATA are skipped. Written: the same three lines
- [ ] 🟡 **Row marker (`-1,0` then `BOT`)** — read: each BOT starts a row; values before the first BOT are dropped. Written: one per row
- [ ] 🟡 **Number value (`0,n` then `V`)** — read: the number through `cellOf`, so a number text in a DIF file comes in as a number; `NA` and `ERROR` come in as empty cells; `TRUE` and `FALSE` as their words. Written: a plain number as `0,n` then `V`
- [ ] 🟡 **String value (`1,0` then the quoted text)** — read: the text with its doubled quotes restored and its ends trimmed, then `cellOf`, so a string of digits reads as a number. Written: every other value (text, and an empty cell as `""`), quotes doubled, line breaks and tabs made spaces
- [ ] 🟡 **End of data (`-1,0` then `EOD`)** — read: ends the rows. Written: at the end
- [ ] ⬜ **Format, label and ID records of the DIF files Excel writes beyond these** — read: not read; a file with other records in its header would still read if its DATA section is in the same shape. Written: none

### SYLK

Code: `web/src/import/worksheet.ts` (`parseSylk`), `web/src/export/delimited.ts` (`sylkText`)

- [ ] 🟡 **ID record (`ID;P…`)** — read: the file must start `ID` (else "this isn't a SYLK file"). Written: `ID;PRodeo`
- [ ] 🟡 **B record (sheet bounds, `B;Y…;X…`)** — read: not read. Written: the rows and the columns
- [ ] 🟡 **C record (cell value at `Y` row and `X` column, with `K` value)** — read: `Y` and `X` are 1-based, and an omitted one keeps the last; `K` is the value: a quoted text (its quotes taken off at the ends; `;;` read as `;`), `TRUE` or `FALSE` as words, or a number through `cellOf`. Cells left out in a row are empty. Written: one per non-empty cell, numbers as they are, text quoted with `;` doubled
- [ ] 🟡 **F record (cell format, column width, font)** — read: F records are skipped for their values; their formats (bold, alignment, width) are not read. Written: none
- [ ] ⬜ **Formula text in a C record (the `E` field)** — read: not read; the `K` value (the cached one) is used when there is one. Written: none
- [ ] ⬜ **Other records (`P`, `NN`, `NE`, `W`, `D`, `G`, `N`)** — read: not read. Written: none
- [ ] 🟡 **E record (end)** — read: stops the reading. Written: the last line

### Encoding of DIF and SYLK on write

Code: `web/src/export/delimited.ts` (`windows1252`, `CP1252_HIGH`), `web/src/app/worksheetExport.ts`

- [ ] 🟡 **Windows-1252 bytes** — written: a character that Windows-1252 has is its byte (ASCII, 0xA0 to 0xFF, and the 27 with a code in 0x80 to 0x9F); any other character becomes `?` and is counted, and the export says how many "can't hold". Read: the decode is UTF-8 first, else Windows-1252, as for text

### Which reader is used

Code: `web/src/import/worksheet.ts` (`readWorksheetFile`)

- [ ] 🟡 **Format by extension, then by content** — read: `.xlsx`, `.xlsm`, or a file whose first two bytes are `PK`, is a workbook; `.xls`, or `D0 CF`, is refused; `.dif` or text `TABLE` then `0,1` is DIF; `.slk`, `.sylk` or text starting `ID;` is SYLK; `.csv` is CSV; anything else is tab-delimited. A file's name without an extension is read by its content. Written: by the format chosen in the export dialog (tab, comma, semicolon, DIF, SYLK, Excel)

## Open questions

- A number's written form is lost on the way out to a workbook, DIF or SYLK: `1.50` goes out as 1.5 and `+3` as 3, as the CSV import reads them. Writing a number format (`0.00`) with such a cell would keep how it reads; Excel itself keeps the number and its format apart. (Leading zeros were lost too until 2026-12-07; `007` now stays text everywhere.)
- Long digit strings: `Number(v)` in the writers keeps 15 to 17 significant digits, so a 20-digit code written as a number comes back with its tail changed. The same applies to DIF and SYLK.
- A tab-delimited value that starts with a quote is read as quoted by `parseDelimited`, whatever the separator, so a tab-delimited export of a text such as `"A" and "B"` is read back altered.
- CSV separator: the only test is "more semicolons than commas on the first line, outside quotes". A semicolon file whose first line has decimal commas (`1,5;2,5;3,5` has three commas and two semicolons) is read as comma-separated and comes in wrong.
- The 1900 serial base is one day out for serials below 61 (Excel counts 1900-02-29, which 1900 didn't have, as serial 60). Rare, but a date before 1900-03-01 in a workbook would be off.
- Hidden sheets and the active sheet aren't told apart: a workbook's hidden sheets come in as worksheets as well.
- `.xls` (BIFF) isn't read. Whether a BIFF reader is worth writing depends on how many drawings' worksheets are saved as `.xls`.
- `unzip` doesn't handle ZIP64 entries, so a workbook over 4 GB, or with more than 65,535 parts, fails.
- The workbook export writes one sheet with no styles, so a drawing's bold headers, alignment and number formats don't survive an xlsx export; the DIF, SYLK and text exports have no styles either.
- No check file covers any of these readers or writers. The `xlsx.ts` header says Excel, Numbers and LibreOffice open the workbook it writes, and that hasn't been tested in this repo.

## Next

1. Write a check file for the worksheet readers and writers: each format written from the same rows and read back, with the quoting, separator, encoding and date cases above (moves the writer and reader lines to ✅ where they hold).
2. Write the bold and horizontal alignment of a cell into the workbook's styles on export, so a header row keeps its bold (the font and cell-format lines).
3. Read `mergeCells` on import and write them on export, to match the export's own note about the merged cell's text (the merged cells line).
4. Read the row `hidden` flag and the sheet `state` on import, and skip the hidden sheets as the importer's dialog would (the hidden-rows and sheet-state lines).
5. Fix the 1900 serial base for serials below 61 (the serial base line).
6. Handle ZIP64 in `web/src/import/zip.ts` (the zip container line).
7. Read UTF-16 text with its byte order mark (the UTF-16 line).
8. Read SYLK's F records for bold, alignment and widths, to match what the workbook import reads (the F record line).
9. Decide on `.xls`: write a BIFF reader, or name the refusal in the import guide with the reason (the `.xls` variant row).
