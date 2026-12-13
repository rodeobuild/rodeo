// Checks measureTotals (measureTotals.ts) under Node: the totals Object Info shows for several
// selected objects, built from shapes a blank drawing keeps. Run from web/:
//   npx tsx src/app/panels/measureTotals.check.ts
// Closed shapes add area and perimeter; lines, open chains and arcs add length; text and anything
// else measureShape cannot measure counts as not measured. Synthetic geometry only.

import assert from "node:assert/strict";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { NewShape, Shape } from "@rodeo.build/vwx/types";
import { measureTotals } from "./measureTotals.ts";

const s = openVwx(blankDrawing("mm"), "totals.vwx");
const layer = s.doc.layers().find((l) => l.kind === "design")!;
const shapeOf = (spec: NewShape): Shape | null => s.doc.object(s.addObject(layer.id, spec))?.shape ?? null;

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;
let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// a 10 × 20 rectangle: area 200, perimeter 60
const rect = shapeOf({ kind: "rect", x0: 0, y0: 0, x1: 10, y1: 20 });
// a right triangle with legs 3 and 4 (a 3-4-5): area 6, perimeter 12
const tri = shapeOf({ kind: "polygon", points: [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 0, y: 4 }], closed: true });
// an open line of length 5
const line = shapeOf({ kind: "line", a: { x: 0, y: 0 }, b: { x: 3, y: 4 } });
// an open polyline of two legs, 3 and 4: length 7
const chain = shapeOf({ kind: "polyline", points: [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }], closed: false });
// a square of side 10 turned 45°: area 100, perimeter 40
const h = 5 * Math.SQRT2;
const diamond = shapeOf({ kind: "polygon", points: [{ x: 0, y: 0 }, { x: h, y: h }, { x: 0, y: 2 * h }, { x: -h, y: h }], closed: true });
// a full circle of radius 10 is closed: area 100π, perimeter 20π
const circle = shapeOf({ kind: "arc", center: { x: 0, y: 0 }, radius: 10, startAngle: 0, sweepAngle: 360 });
// a quarter arc of radius 10 is open: length 5π, and it has no area
const quarter = shapeOf({ kind: "arc", center: { x: 0, y: 0 }, radius: 10, startAngle: 0, sweepAngle: 90 });
// text cannot be measured
const text = shapeOf({ kind: "text", at: { x: 0, y: 0 }, text: "Hello", height: 10 });

// two closed shapes: rectangle and triangle
{
  const t = measureTotals([rect, tri]);
  check(t.total === 2 && t.measured === 2, "two closed shapes: both measured");
  check(near(t.area!, 206), `two closed shapes: area ${t.area} = 200 + 6`);
  check(near(t.perimeter!, 72), `two closed shapes: perimeter ${t.perimeter} = 60 + 12`);
  check(t.length === null, "two closed shapes: no length");
}

// closed and open together, with text in the selection
{
  const t = measureTotals([rect, line, text, tri]);
  check(t.total === 4 && t.measured === 3, `one of four cannot be measured: ${t.measured} of ${t.total}`);
  check(near(t.area!, 206) && near(t.perimeter!, 72), "the closed shapes' totals ignore the line and the text");
  check(near(t.length!, 5), `the line's length alone is the length: ${t.length}`);
}

// open shapes only: lines and open chains add length; no area or perimeter
{
  const t = measureTotals([line, chain]);
  check(t.measured === 2 && t.area === null && t.perimeter === null, "open shapes give no area or perimeter");
  check(near(t.length!, 12), `line 5 + chain 7 = ${t.length}`);
}

// arcs: a quarter arc adds its length; a full circle adds area and perimeter, not length
{
  const t = measureTotals([quarter, circle]);
  check(near(t.length!, 5 * Math.PI, 1e-3), `a quarter arc of radius 10 adds 5π to length: ${t.length}`);
  check(near(t.area!, 100 * Math.PI, 1e-3) && near(t.perimeter!, 20 * Math.PI, 1e-3), "a full circle adds its area and perimeter");
}

// a turned square: the rotated outline's own area and perimeter
{
  const t = measureTotals([diamond]);
  check(near(t.area!, 100, 1e-6) && near(t.perimeter!, 40, 1e-6), `a square turned 45°: area ${t.area}, perimeter ${t.perimeter}`);
}

// nothing measurable: no totals and nothing measured
{
  const t = measureTotals([text, null, undefined]);
  check(t.total === 3 && t.measured === 0, "nothing measurable: 0 measured of 3");
  check(t.area === null && t.perimeter === null && t.length === null, "nothing measurable: no totals");
}

// an empty selection
{
  const t = measureTotals([]);
  check(t.total === 0 && t.measured === 0 && t.area === null && t.length === null, "an empty selection measures nothing");
}

// a rectangle and a second rectangle: the same object twice counts twice (the panel passes each once)
{
  const t = measureTotals([rect, rect]);
  check(near(t.area!, 400) && near(t.perimeter!, 120), "two rectangles add up");
}

console.log(failures === 0 ? "all measureTotals checks passed" : `${failures} failed`);
assert.equal(failures, 0);
