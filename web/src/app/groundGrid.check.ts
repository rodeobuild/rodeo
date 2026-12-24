// npx tsx src/app/groundGrid.check.ts — the ground grid's cells at any zoom.
import assert from "node:assert/strict";
import { groundStep } from "./groundGrid.ts";

for (const base of [1, 304.8])
  for (let across = 10; across < 1e8; across *= 1.7) {
    const { step, blend } = groundStep(across, base);
    const cells = across / step;
    assert.ok(cells >= 11.999 && cells < 120.001, `${across} mm shows ${cells} cells`);
    assert.ok(blend >= 0 && blend < 1);
    const n = Math.log10(step / base);
    assert.ok(Math.abs(n - Math.round(n)) < 1e-9, `${step} is ${base} times a power of ten`);
  }
assert.ok(Number.isFinite(groundStep(0).step), "a view with no size still has a step");
console.log("groundGrid: ok");
