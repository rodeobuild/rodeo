// Checks of countMath.ts: numbering per group, renumbering after a delete, clear, move and colours.
// Run with: cd web && npx tsx src/app/raster/measure/countMath.check.ts

import { addMark, clearGroup, colorForGroup, countOf, GROUP_COLORS, moveMark, nameForGroup, numberOf, removeMark, type CountMark } from "./countMath.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}

const at = (x: number, y: number) => ({ x, y });

// five marks: group 0 at indexes 0, 2, 4 and group 1 at indexes 1 and 3
let marks: CountMark[] = [];
marks = addMark(marks, 0, at(1, 1));
marks = addMark(marks, 1, at(2, 2));
marks = addMark(marks, 0, at(3, 3));
marks = addMark(marks, 1, at(4, 4));
marks = addMark(marks, 0, at(5, 5));

const numbers = (list: CountMark[]): string => list.map((_, i) => numberOf(list, i)).join(",");
check(numbers(marks) === "1,1,2,2,3", `numbers run per group (got ${numbers(marks)})`);
check(countOf(marks, 0) === 3 && countOf(marks, 1) === 2, "counts per group");

// Alt-click the second mark of group 0 (index 2): the rest renumber 1, 2
const afterDelete = removeMark(marks, 2);
check(afterDelete.length === 4, "a delete takes one mark out");
check(numbers(afterDelete) === "1,1,2,2", `after a delete the rest renumber (got ${numbers(afterDelete)})`);
check(marks.length === 5, "the delete does not change the list it came from");

// deleting the first mark of a group renumbers the rest from 1
const firstGone = removeMark(marks, 0);
check(numbers(firstGone) === "1,1,2,2", `first mark gone (got ${numbers(firstGone)})`);
check(numberOf(firstGone, 1) === 1 && numberOf(firstGone, 2) === 2, "group 0's marks now number 1 and 2 from its first");

// clear a group leaves the other group's numbers from 1
const cleared = clearGroup(marks, 0);
check(cleared.length === 2 && cleared.every((m) => m.group === 1), "clear a group takes its marks and no others");
check(numbers(cleared) === "1,2", `the other group keeps its numbers (got ${numbers(cleared)})`);

// move keeps the group and the place in the list
const moved = moveMark(marks, 1, at(9, 9));
check(moved[1].x === 9 && moved[1].y === 9 && moved[1].group === 1 && numberOf(moved, 1) === 1, "move changes the place, not the group or the number");

// group names and colours
check(nameForGroup(0) === "Count Group 1" && nameForGroup(1) === "Count Group 2", "groups are named from 1");
check(colorForGroup(0) === GROUP_COLORS[0] && colorForGroup(1) === GROUP_COLORS[1], "groups take the colours in turn");
check(colorForGroup(GROUP_COLORS.length) === GROUP_COLORS[0], "the colours wrap round after the last");

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all countMath checks pass");
