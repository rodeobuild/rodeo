// Checks for quickMaskMath.ts: the mask and the selection convert both ways, and the tint and the grey are right.
// Run with: cd web && npx tsx src/app/raster/quickMaskMath.check.ts

import assert from "node:assert/strict";
import { greyOf, maskRaster, selectionMask, settleStroke, tintAlpha, tintRaster } from "./quickMaskMath.ts";
import { newRaster, type Mask } from "@rodeo.build/raster/types";

let failures = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${name}\n     ${String(err)}`);
  }
}

// a soft-edged selection: a 6 x 2 grid with a ramp of values across it
const soft: Mask = { width: 6, height: 2, data: Uint8Array.from([0, 1, 64, 128, 200, 255, 255, 200, 128, 64, 1, 0]) };

check("a soft-edged selection round-trips through the mask picture", () => {
  const back = selectionMask(maskRaster(soft));
  assert.equal(back.width, 6);
  assert.equal(back.height, 2);
  assert.deepEqual(Array.from(back.data), Array.from(soft.data));
});

check("the mask picture is opaque with equal greys", () => {
  const r = maskRaster(soft);
  for (let i = 0; i < soft.data.length; i++) {
    assert.equal(r.data[i * 4], soft.data[i]);
    assert.equal(r.data[i * 4 + 1], soft.data[i]);
    assert.equal(r.data[i * 4 + 2], soft.data[i]);
    assert.equal(r.data[i * 4 + 3], 255);
  }
});

check("tint alpha: 50% at 0 (not selected), none at 255 (selected), linear between", () => {
  assert.equal(tintAlpha(0), 0.5);
  assert.equal(tintAlpha(255), 0);
  assert.ok(Math.abs(tintAlpha(128) - 0.5 * (127 / 255)) < 1e-12);
  assert.equal(tintAlpha(-20), 0.5);
  assert.equal(tintAlpha(300), 0);
});

check("the tint picture is red with each pixel's alpha", () => {
  const t = tintRaster(maskRaster(soft));
  assert.deepEqual([t.data[0], t.data[1], t.data[2]], [255, 0, 0]);
  assert.equal(t.data[3], 128); // grey 0
  assert.equal(t.data[4 * 5 + 3], 0); // grey 255 (index 5)
  assert.equal(t.data[4 * 2 + 3], Math.round(tintAlpha(64) * 255));
});

check("a colour shows as its grey (luma): black 0, white 255, pure red 76", () => {
  assert.deepEqual(greyOf({ r: 0, g: 0, b: 0 }), { r: 0, g: 0, b: 0 });
  assert.deepEqual(greyOf({ r: 255, g: 255, b: 255 }), { r: 255, g: 255, b: 255 });
  assert.equal(greyOf({ r: 255, g: 0, b: 0 }).r, 76);
});

check("a painted opaque grey stays as painted", () => {
  const r = newRaster(1, 1);
  r.data.set([40, 40, 40, 255]);
  settleStroke(r, 255);
  assert.deepEqual(Array.from(r.data), [40, 40, 40, 255]);
});

check("an erased pixel fades to the erase grey, half-cleared gives the mix", () => {
  const cleared = newRaster(1, 1);
  cleared.data.set([0, 0, 0, 0]);
  settleStroke(cleared, 255);
  assert.deepEqual(Array.from(cleared.data), [255, 255, 255, 255]);
  const half = newRaster(1, 1);
  half.data.set([200, 200, 200, 128]);
  settleStroke(half, 0);
  assert.deepEqual(Array.from(half.data), [100, 100, 100, 255]);
});

check("a mask with nothing selected converts to an all-zero selection", () => {
  const none: Mask = { width: 2, height: 2, data: new Uint8Array(4) };
  assert.ok(selectionMask(maskRaster(none)).data.every((v) => v === 0));
});

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all quickMaskMath checks passed");
