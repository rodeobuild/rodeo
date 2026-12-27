// Checks that a text object with no stored box still has bounds for fit-all (appShapes.ts shapeBBox): its box comes
// from its anchor, size, angle and justification, contains its anchor, and grows with its text; a stored box is kept.
// Run from web/:
//   node_modules/.bin/tsx packages/geom/src/textBounds.check.ts </dev/null

import type { Shape } from "@rodeo.build/vwx";
import { shapeBBox } from "./appShapes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}
const text = (over: Partial<Shape>): Shape => ({ kind: "text", points: [], closed: false, bbox: null, text: "Hello", anchor: { x: 100, y: 200 }, textSize: 10, textAngle: 0, hAlign: 1, vAlign: 1, ...over }) as Shape;

// left-justified, level: the box starts at the anchor and runs right and up from it
const left = shapeBBox(text({}));
check(left !== null, "a text with no stored box has bounds");
if (left) {
  check(Math.abs(left.x0 - 100) < 1e-6, `left-justified text starts at its anchor (x0 ${left.x0})`);
  check(left.x1 > 100 + 5 * 10 * 0.5 && left.x1 < 100 + 5 * 10 * 1.5, `the box is about as wide as five characters of size 10 (x1 ${left.x1})`);
  check(left.y1 <= 200 + 1e-6 && left.y0 < 200 - 5, "the default-aligned box hangs down from its anchor (the top at the anchor)");
}

// centred: the box is centred on the anchor
const mid = shapeBBox(text({ hAlign: 2 }));
check(mid !== null && Math.abs((mid.x0 + mid.x1) / 2 - 100) < 1e-6, "centred text is centred on its anchor");

// longer text is wider
const long = shapeBBox(text({ text: "Hello, a much longer line" }));
check(left !== null && long !== null && long.x1 - long.x0 > (left.x1 - left.x0) * 2, "a longer text gives a wider box");

// two lines are taller than one
const two = shapeBBox(text({ text: "one\rtwo" }));
check(left !== null && two !== null && two.y1 - two.y0 > (left.y1 - left.y0) * 1.5, "two lines give a taller box");

// a stored box is the box
const stored = { x0: 1, y0: 2, x1: 3, y1: 4 };
check(JSON.stringify(shapeBBox(text({ bbox: stored }))) === JSON.stringify(stored), "a text with a stored box keeps it");

// no anchor or no size: no bounds
check(shapeBBox(text({ anchor: undefined })) === null, "text with no anchor has none");
check(shapeBBox(text({ textSize: 0 })) === null, "text of no size has none");

console.log(failures ? `${failures} failures` : "all checks passed");
process.exit(failures ? 1 : 0);
