// Checks the worksheet made of a schedule an Archicad import brings in (archicadSchedules.ts). Run from web/:
//   npx tsx src/app/archicadSchedules.check.ts
// A made-up table, its worksheet made in a new drawing, and read back from the saved file: its columns' widths, its
// texts as texts (one that starts with "=" too), their sides, and its merged cells.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { ScheduleTable } from "@rodeo.build/archicad/schedules";
import { scheduleSheet } from "./archicadSchedules.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const table: ScheduleTable = {
  // 4.1 mm is 11.6 points: nine such columns are 105 wide, not nine times 12
  widths: [...new Array<number>(9).fill(4.1), 60],
  heights: [10, 6, 6, 40, 6],
  rows: [
    [{ text: "Doors", justify: "center" }, ...new Array<null>(9).fill(null)],
    [{ text: "ID", justify: "left" }, { text: "Size", justify: "right" }, ...new Array<null>(8).fill(null)],
    [{ text: "=1+1", justify: "left" }, { text: "2,100", justify: "right" }, ...new Array<null>(8).fill(null)],
    [{ text: "two\nlines", justify: "full" }, ...new Array<null>(9).fill(null)],
    new Array<null>(10).fill(null),
  ],
  merges: [[0, 0, 0, 9]],
};
const sheet = scheduleSheet("Door List", table);
const total = sheet.widths.reduce((a, b) => a + b, 0);
check(total === Math.round((96.9 * 72) / 25.4) && sheet.widths.every((w) => Number.isInteger(w)), `the columns are as wide together as the schedule's (${total} points)`);

const s = openVwx(blankDrawing("mm"), "schedule.vwx");
const index = s.createWorksheet(sheet);
const again = openVwx(s.doc.toBytes(), "again.vwx");
const got = again.doc.worksheetContents(index);
const text = (row: number, col: number): string => got?.cells.find((c) => c.row === row && c.col === col)?.display ?? "";
check(got?.name === "Door List" && got.cols === 10 && got.rows === 5, `it comes back with its name, columns and rows (${got?.name}, ${got?.cols} by ${got?.rows})`);
check(text(0, 0) === "Doors" && text(1, 1) === "Size" && text(2, 1) === "2,100" && text(3, 0) === "two lines", "its texts are in their cells");
check(text(2, 0) === "=1+1" && !got?.cells.some((c) => c.kind === "formula"), `a text that starts with "=" stays a text (${text(2, 0)})`);

const cells = again.doc.worksheetGrid(index)?.cells ?? [];
const title = cells.find((c) => c.text === "Doors");
const size = cells.find((c) => c.text === "Size");
check(title?.colSpan === 10 && title.rowSpan === 1 && title.align === "center" && size?.align === "right" && size.colSpan === 1, `its title spans the columns, and texts keep their side (${title?.colSpan}, ${title?.align}, ${size?.align})`);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
