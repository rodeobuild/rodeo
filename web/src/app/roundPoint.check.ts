// npx tsx src/app/roundPoint.check.ts: the steps corners placed by eye are drawn to.
import assert from "node:assert/strict";
import { drawStep, roundFrom } from "./roundPoint.ts";

// never more than four pixels, never finer than it need be
for (let scale = 0.0005; scale < 400; scale *= 1.13) {
  for (const imperial of [false, true]) {
    const step = drawStep(scale, imperial);
    assert.ok(step * scale <= 4 + 1e-9, `${step} mm is ${step * scale} px at ${scale}`);
    if (!imperial && step > 0.01 && step < 5e6) assert.ok(step * 2.5 * scale > 4, `${step} mm is finer than it need be at ${scale}`);
  }
}
assert.equal(drawStep(0.05, false), 50);
assert.equal(drawStep(1, false), 2);
assert.equal(drawStep(0.05, true), 3 * 25.4);
assert.equal(drawStep(0, false), 0);
assert.deepEqual(roundFrom({ x: 3487.42, y: 12.1 }, { x: 0, y: 0 }, 50), { x: 3500, y: 0 });
// from an odd point the distance is what is round
assert.deepEqual(roundFrom({ x: 1010.3, y: 7.25 }, { x: 7.25, y: 7.25 }, 50), { x: 1007.25, y: 7.25 });
assert.deepEqual(roundFrom({ x: 1.5, y: 2.5 }, { x: 0, y: 0 }, 0), { x: 1.5, y: 2.5 });
console.log("roundPoint: ok");
