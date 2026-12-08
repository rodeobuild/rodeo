# @rodeo.build/worksheet

Reads and writes spreadsheet tables: CSV and tab-delimited text, DIF and SYLK (the older text formats), and Excel workbooks (.xlsx). Reading gives each sheet's cells as text or numbers, with their bold, alignment, column widths and merged cells. Writing takes a grid of text cells and writes it as tab, comma or semicolon text, DIF, SYLK or an .xlsx workbook with its formats.

Part of [Rodeo](https://rodeo.build)'s packages. Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun. Its table types are the worksheet model of [@rodeo.build/vwx](../vwx).

## Use

```js
import { parseDelimited, readWorksheetFile, delimitedText, xlsxWorkbook } from "@rodeo.build/worksheet";

const sheets = readWorksheetFile("costs.xlsx", bytes); // one ImportedSheet per sheet
const rows = parseDelimited(text, ",");                 // rows of text cells
const csv = delimitedText(rows, "comma");               // text back out
const book = xlsxWorkbook("Costs", rows);               // an .xlsx file's bytes
```

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/worksheet](https://github.com/rodeobuild/rodeo/tree/main/web/packages/worksheet).
