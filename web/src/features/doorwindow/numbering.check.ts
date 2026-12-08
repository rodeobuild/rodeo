// Checks the numbering of doors and windows (numbering.ts): the padding of labels, the order they are numbered in (left to
// right and top to bottom, rows within 1 m of their top; or as drawn), the numbers a start and a next free number give.
// Run from web/:
//   npx tsx src/features/doorwindow/numbering.check.ts

import { formatLabel, nextNumber, numberPlan, orderItems, type NumberItem } from "./numbering.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const ids = (items: readonly NumberItem[]): string => items.map((i) => i.id).join(",");

// labels: padded to the digits, never cut short
check(formatLabel(1, 2) === "01", "one is 01 at two digits");
check(formatLabel(9, 2) === "09", "nine is 09 at two digits");
check(formatLabel(10, 2) === "10", "ten is 10 at two digits");
check(formatLabel(100, 2) === "100", "a longer number is not cut short");
check(formatLabel(7, 4) === "0007", "four digits pad to 0007");
check(formatLabel(3, 1) === "3", "one digit is not padded");

// left to right, top to bottom: the top row first, each row left to right
const grid: NumberItem[] = [
  { id: "bottom-left", x: 0, y: 0 },
  { id: "top-right", x: 5000, y: 6000 },
  { id: "top-left", x: 0, y: 6200 },
  { id: "bottom-right", x: 5000, y: 100 },
  { id: "middle", x: 2000, y: 3000 },
];
check(ids(orderItems(grid, "lrtb")) === "top-left,top-right,middle,bottom-left,bottom-right", `rows read like a page: ${ids(orderItems(grid, "lrtb"))}`);

// items within ROW_BAND (1000 mm) of a row's top share the row
const band: NumberItem[] = [
  { id: "a", x: 3000, y: 5000 },
  { id: "b", x: 1000, y: 4400 },
  { id: "c", x: 2000, y: 3600 },
];
check(ids(orderItems(band, "lrtb")) === "b,a,c", `doors 600 mm apart in y share one row: ${ids(orderItems(band, "lrtb"))}`);

// as drawn keeps the order given
check(ids(orderItems(grid, "drawn")) === ids(grid), "as drawn keeps the drawing's order");

// the labels count up from the start, in the order
const plan = numberPlan(grid, { start: 1, digits: 2, order: "lrtb" });
check(plan.map((p) => p.label).join(",") === "01,02,03,04,05", `labels count up and pad: ${plan.map((p) => p.label).join(",")}`);
check(plan[0].id === "top-left" && plan[4].id === "bottom-right", "the first label goes to the first in the order");
const from = numberPlan(grid, { start: 12, digits: 3, order: "drawn" });
check(from.map((p) => p.label).join(",") === "012,013,014,015,016", "a start of 12 at three digits gives 012 on");
check(numberPlan([], { start: 1, digits: 2, order: "lrtb" }).length === 0, "nothing to number gives no labels");

// the next free number of a kind: after the highest whole number, skipping what isn't a number
check(nextNumber([]) === 1, "a drawing with no numbers gives 1");
check(nextNumber(["01", "02", "05"]) === 6, "after the highest number");
check(nextNumber(["", "D03", "07"]) === 8, "labels that aren't numbers are skipped");
check(nextNumber(["12", "3"]) === 13, "the highest, not the last, counts");
check(nextNumber([" 04 "]) === 5, "a label's spaces are ignored");

console.log(failures === 0 ? "numbering.check: all passed" : `numbering.check: ${failures} failed`);
if (failures) process.exit(1);
