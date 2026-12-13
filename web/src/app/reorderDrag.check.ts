// Checks the pure parts of the pointer reorder helper under Node. Run from web/:
//   npx tsx src/app/reorderDrag.check.ts
// dropSlot says which row a drop lands on and which side of it, from the pointer's y and the rows'
// rectangles; edgeScroll says how far a list scrolls while the pointer is near its edge. The
// pointer handling itself runs in the browser (checked with Playwright, see the report).

import { dropSlot, edgeScroll } from "./reorderDrag.ts";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}
function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// three rows, 20 px each, with a 4 px gap between them
const rows = [
  { top: 0, bottom: 20 },
  { top: 24, bottom: 44 },
  { top: 48, bottom: 68 },
];

check("no rows: no slot", dropSlot([], 10) === null);
check("upper half of first row: before it", same(dropSlot(rows, 4), { index: 0, before: true }));
check("lower half of first row: after it", same(dropSlot(rows, 16), { index: 0, before: false }));
check("upper half of middle row: before it", same(dropSlot(rows, 26), { index: 1, before: true }));
check("lower half of last row: after it", same(dropSlot(rows, 66), { index: 2, before: false }));
check("gap between rows 1 and 2 counts as before row 2", same(dropSlot(rows, 22), { index: 1, before: true }));
check("gap just below row 1's middle counts as before row 2", same(dropSlot(rows, 23), { index: 1, before: true }));
check("above the list: before the first row", same(dropSlot(rows, -50), { index: 0, before: true }));
check("below the list: after the last row", same(dropSlot(rows, 500), { index: 2, before: false }));
check("single row, upper half", same(dropSlot([{ top: 10, bottom: 30 }], 12), { index: 0, before: true }));

// edgeScroll
const top = 100;
const bottom = 400;
check("middle of list: no scroll", edgeScroll(250, top, bottom) === 0);
check("just inside top edge: scroll up", edgeScroll(top + 2, top, bottom) < 0, String(edgeScroll(top + 2, top, bottom)));
check("at the top edge: fastest up", edgeScroll(top, top, bottom) === -14, String(edgeScroll(top, top, bottom)));
check("above the list: still up, capped", edgeScroll(top - 80, top, bottom) === -14);
check("just inside bottom edge: scroll down", edgeScroll(bottom - 2, top, bottom) > 0, String(edgeScroll(bottom - 2, top, bottom)));
check("below the list: down, capped", edgeScroll(bottom + 80, top, bottom) === 14);
check("the zone's inner edge does not scroll", edgeScroll(top + 24, top, bottom) === 0);

if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all reorderDrag checks passed");
