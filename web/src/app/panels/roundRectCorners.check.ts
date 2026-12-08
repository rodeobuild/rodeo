// Checks a rounded rectangle's corner diameters and Corner Type: the write path on the edit session
// (setRoundRectDiameters, read back through the document's own geometry), the clamp to each side,
// the symmetrical and proportional rules in roundRectCorners.ts, and that a turned rectangle keeps
// its turn when its diameters change. Built on a blank drawing; no client data. Run from web/:
//   npx tsx src/app/panels/roundRectCorners.check.ts

import assert from "node:assert/strict";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import {
  chooseCornerType,
  cornerTypeOf,
  diametersAfterResize,
  diametersForEdit,
} from "./roundRectCorners.ts";

let failures = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${name}\n     ${(err as Error).message}`);
  }
}

// a 100 by 50 rounded rectangle with 10 and 10 diameters
const s = openVwx(blankDrawing("mm"), "roundrect-check.vwx");
const layer = s.doc.layers()[0].id;
const id = s.addObject(layer, { kind: "roundrect", x0: 0, y0: 0, x1: 100, y1: 50, rx: 5, ry: 5 });

/** The stored diameters (Diam X, Diam Y) of the object, as the document reads them. */
function diams(): [number, number] {
  const rr = s.doc.object(id)?.shape?.roundRect;
  assert.ok(rr, "the object reads back as a rounded rectangle");
  return [2 * rr.rx, 2 * rr.ry];
}
const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

check("a new rounded rectangle reads its 10 and 10 diameters, symmetrical", () => {
  const [x, y] = diams();
  near(x, 10);
  near(y, 10);
  assert.equal(cornerTypeOf(id, x, y), "symmetrical");
});

check("setRoundRectDiameters writes both diameters and reads them back", () => {
  const before = s.recordedSteps;
  s.setRoundRectDiameters(id, 30, 20);
  const [x, y] = diams();
  near(x, 30);
  near(y, 20);
  assert.equal(s.recordedSteps - before, 1, "one edit is one undo step");
  assert.equal(cornerTypeOf(id, x, y), "unconstrained", "unequal diameters read as unconstrained");
});

check("a diameter is clamped to the side it spans (X to the width, Y to the height, never below 0)", () => {
  s.setRoundRectDiameters(id, 500, -3);
  const [x, y] = diams();
  near(x, 100);
  near(y, 0);
  s.setRoundRectDiameters(id, 20, 80);
  const [x2, y2] = diams();
  near(x2, 20);
  near(y2, 50);
});

check("symmetrical: Diam X sets both to one value, limited by the smaller side", () => {
  s.setRoundRectDiameters(id, 20, 50);
  chooseCornerType(id, "symmetrical", 20, 50, 100, 50);
  // choosing Symmetrical writes one value for both first, as the palette does
  s.setRoundRectDiameters(id, 20, 20);
  assert.equal(cornerTypeOf(id, ...diams()), "symmetrical");
  const d = diametersForEdit(id, "x", 80, 20, 20, 100, 50);
  near(d.x, 50);
  near(d.y, 50);
  s.setRoundRectDiameters(id, d.x, d.y);
  const [x, y] = diams();
  near(x, 50);
  near(y, 50);
  assert.equal(cornerTypeOf(id, x, y), "symmetrical");
});

check("proportional: fractions of the sides are kept, so a resize scales the diameters", () => {
  s.setRoundRectDiameters(id, 20, 10);
  chooseCornerType(id, "proportional", 20, 10, 100, 50);
  assert.equal(cornerTypeOf(id, 20, 10), "proportional");
  const d = diametersAfterResize(id, 20, 10, 200, 100);
  near(d.x, 40);
  near(d.y, 20);
  // the Width edit's own write: a setGeometry with the new frame and radii, as Object Info sends it
  s.setGeometry(id, { kind: "roundrect", x0: 0, y0: 0, x1: 200, y1: 100, rx: d.x / 2, ry: d.y / 2 });
  const [x, y] = diams();
  near(x, 40);
  near(y, 20);
  // a Diam X edit refreshes the fraction: 60 of 200 is 0.3
  const e = diametersForEdit(id, "x", 60, x, y, 200, 100);
  near(e.x, 60);
  near(e.y, 20);
  const next = diametersAfterResize(id, 60, 20, 100, 100);
  near(next.x, 30);
});

check("unconstrained kept while the diameters are equal stays unconstrained", () => {
  s.setRoundRectDiameters(id, 15, 15);
  chooseCornerType(id, "unconstrained", 15, 15, 200, 100);
  assert.equal(cornerTypeOf(id, 15, 15), "unconstrained");
  const d = diametersAfterResize(id, 15, 15, 10, 100);
  near(d.x, 10);
  near(d.y, 15);
});

check("a turned rounded rectangle keeps its turn when its diameters change", () => {
  const c = Math.cos(Math.PI / 6);
  const sn = Math.sin(Math.PI / 6);
  s.transformObjects([id], { a: c, b: sn, c: -sn, d: c, e: 0, f: 0 });
  s.setRoundRectDiameters(id, 12, 8);
  const shape = s.doc.object(id)?.shape;
  const rr = shape?.roundRect;
  assert.ok(rr && shape, "still a rounded rectangle");
  const [p0, p1] = rr.corners;
  const angle = (Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI;
  assert.ok(Math.abs(angle - 30) < 1e-6, `the frame still runs at 30 degrees, not ${angle}`);
  const [x, y] = diams();
  near(x, 12);
  near(y, 8);
});

check("a rounded rectangle refuses a Diam edit on another kind of object", () => {
  const line = s.addObject(layer, { kind: "line", a: { x: 0, y: 0 }, b: { x: 10, y: 0 } });
  assert.throws(() => s.setRoundRectDiameters(line, 1, 1), /not a rounded rectangle/);
});

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all rounded rectangle checks passed");
