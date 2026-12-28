// Checks where viewports go on a sheet's page and which scale a set is drawn at (sheetFit.ts), with no session.
// Run from web/:
//   node_modules/.bin/tsx --expose-gc src/app/sheetFit.check.ts

import type { BBox } from "@rodeo.build/vwx";
import { firstFreeSpot, spotOnSheet, fitsPaper, largestFittingScale, typedScale, usualScales } from "./sheetFit.ts";

let failed = 0;
const ok = (cond: boolean, what: string): void => {
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
};
const box = (x0: number, y0: number, x1: number, y1: number): BBox => ({ x0, y0, x1, y1 });

// the scale lists: ascending, unique, with the architectural ones only for feet and inches
const metric = usualScales(false);
const imperial = usualScales(true);
ok(metric.every((n, i) => i === 0 || n > metric[i - 1]!), "metric scales ascend");
ok(metric[0] === 1 && metric[metric.length - 1] === 5000, "metric scales run 1:1 to 1:5000");
ok(imperial.includes(48) && imperial.includes(96) && imperial.length > metric.length, "feet and inches add the architectural scales");
ok(!metric.includes(96), "a metric drawing has no architectural scale");

// the largest drawing that fits: fits from some n up, so the first n in the list that fits is the answer
ok(largestFittingScale(metric, (n) => n >= 150) === 150, "the first scale that fits is taken (1:150)");
ok(largestFittingScale(metric, () => true) === 1, "everything fits: 1:1");
ok(largestFittingScale(metric, () => false) === null, "nothing fits: null");

// typed scales
ok(typedScale("50") === 50 && typedScale("1:50") === 50 && typedScale(" 1 : 2500 ") === 2500, "typed: 50, 1:50, 1 : 2500");
ok(typedScale("") === null && typedScale("abc") === null && typedScale("0") === null, "blank, junk and zero mean no typed scale");

// a rectangle inside the paper (tabloid, landscape)
const tabloid = { width: 431.8, height: 279.4 };
ok(fitsPaper({ x: 0, y: 0 }, 200, 100, tabloid), "a box at the origin fits");
ok(!fitsPaper({ x: 0, y: 0 }, 300, 100, tabloid), "a box wider than the paper does not");
ok(!fitsPaper({ x: 200, y: 0 }, 20, 20, tabloid), "a box past the right edge does not");

// placing: the preferred spot wins when it's free and on the paper
ok(firstFreeSpot(tabloid, [], 40, 30, 20, { x: 100, y: 50 })?.x === 100, "a free preferred spot is taken");

// placing: the preferred spot runs off the page, so the first free spot on the page is taken
const spot = firstFreeSpot(tabloid, [], 60, 40, 20, { x: 200, y: 0 });
ok(spot !== null && fitsPaper(spot, 60, 40, tabloid), "off the page: a spot on the page is found");

// placing: a spot overlapping what's there is passed over, the gap kept
ok(firstFreeSpot(tabloid, [box(-215, -139, 215, 139)], 60, 40, 20, { x: 0, y: 0 }) === null, "a full page has no spot");
const s2 = firstFreeSpot(tabloid, [box(-215, -139, 0, 139)], 60, 40, 20, { x: 0, y: 0 });
ok(s2 !== null && s2.x - 60 >= 20 - 1e-6, "left half taken: the spot is clear of it by the gap");

// placing: a row below when the row above is full
const s3 = firstFreeSpot(tabloid, [box(-215, 60, 215, 139)], 60, 40, 20, { x: 0, y: 100 });
ok(s3 !== null && s3.y + 40 <= 60 - 20 + 1e-6, "the next free spot is below the full row");

// a new viewport among what the sheet holds: a border round the page takes no room, a viewport that size does
const border = { box: box(-210, -134, 210, 134), viewport: false };
const alone = spotOnSheet(tabloid, [border], 60, 40, 20);
ok(alone.x === 0 && alone.y === 0, "a sheet with only its border: the page's middle");
const beside = spotOnSheet(tabloid, [border, { box: box(-60, -40, 60, 40), viewport: true }], 50, 40, 20);
ok(beside.x === 130 && beside.y === 0, `beside the first, inside the border (${beside.x}, ${beside.y})`);
const below = spotOnSheet(tabloid, [border, { box: box(-190, 20, 190, 120), viewport: true }], 60, 40, 20);
ok(fitsPaper(below, 60, 40, tabloid) && below.y + 40 <= 0, `under a wide one, on the page (${below.x}, ${below.y})`);
const full = spotOnSheet(tabloid, [{ box: box(-210, -134, 210, 134), viewport: true }], 60, 40, 20);
ok(full.x === 210 + 20 + 60, "a sheet full of one viewport: right of it, as before");

console.log(failed === 0 ? "all checks passed" : `${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
