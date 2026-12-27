// Checks how far a click reaches from a line's centre line (lineReach.ts): the pick reach, or half the width the line is drawn
// at where that is more. Run from web/:
//   node_modules/.bin/tsx src/app/lineReach.check.ts

import { lineReach } from "./lineReach.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

// 6 px pick reach at 1 px per unit (scale 1): a thin line (weight 100 mils = 7.2 px) keeps it
check(near(lineReach(100, 1, false, 1, 6), 6), "a thin line keeps the 6 px pick reach");
// weight 200 mils = 14.4 px wide: half of it, 7.2 px, is more than 6
check(near(lineReach(200, 1, false, 1, 6), 7.2), "a 14.4 px line reaches half its width, 7.2 px");
// at 2 px per unit the same line is 14.4 px = 7.2 units wide, so it reaches 3.6 units (7.2 px) from its centre line
check(near(lineReach(200, 2, false, 1, 3), 3.6), "the reach is measured as drawn at the current zoom (2 px per unit)");
// a line of weight 0 draws as a hairline of 1 px: the pick reach stands
check(near(lineReach(0, 1, false, 1, 6), 6), "a hairline keeps the pick reach");
// with Zoom Line Thickness the width is weight x 0.0254 mm in drawing units of the layer's scale: 200 mils at scale 50 = 254 units wide
check(near(lineReach(200, 1, true, 50, 6), 127), "with Zoom Line Thickness a line's width is in drawing units of its layer's scale");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("lineReach.check.ts: all checks passed");
