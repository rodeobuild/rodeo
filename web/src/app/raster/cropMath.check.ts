// node check: npx tsx src/app/raster/cropMath.check.ts
import assert from "node:assert/strict";
import { drawBox, fitRatio, handleAt, handlePoints, moveBox, ratioOf, resizeBox, boxOf } from "./cropMath.ts";

const b = { x0: 0, x1: 40, y0: 0, y1: 30 };
assert.equal(ratioOf("free", 10, 5), null);
assert.equal(ratioOf("original", 10, 5), 2);
assert.equal(ratioOf("16x9", 0, 0), 16 / 9);

// the eight handles sit on the corners and the middle of each side
const hp = handlePoints(b);
assert.equal(hp.length, 8);
assert.deepEqual(hp.find((h) => h.id === "nw"), { id: "nw", x: 0, y: 30 });
assert.deepEqual(hp.find((h) => h.id === "e"), { id: "e", x: 40, y: 15 });

// hit testing: a handle first, then inside is a move, outside is nothing
assert.equal(handleAt(b, { x: 40.2, y: 15.1 }, 1), "e");
assert.equal(handleAt(b, { x: 20, y: 15 }, 1), "move");
assert.equal(handleAt(b, { x: 50, y: 15 }, 1), null);

// a free side drag moves only that side
assert.deepEqual(resizeBox(b, "e", { x: 30, y: 99 }, null), { x0: 0, x1: 30, y0: 0, y1: 30 });
assert.deepEqual(resizeBox(b, "n", { x: 99, y: 20 }, null), { x0: 0, x1: 40, y0: 0, y1: 20 });
// a corner drag keeps the opposite corner
assert.deepEqual(resizeBox(b, "nw", { x: 10, y: 20 }, null), { x0: 10, x1: 40, y0: 0, y1: 20 });
// dragging past the anchor turns the box over, normalised
assert.deepEqual(resizeBox(b, "e", { x: -5, y: 0 }, null), { x0: -5, x1: 0, y0: 0, y1: 30 });

// a ratio keeps width over height 2:1 on a corner drag, the corner following the pointer
const r2 = resizeBox(b, "se", { x: 40, y: 0 }, 2);
assert.ok(Math.abs((r2.x1 - r2.x0) / (r2.y1 - r2.y0) - 2) < 1e-9, "2:1 kept");
assert.equal(r2.x0, 0, "the opposite corner stays");
assert.equal(r2.y1, 30, "and its edge");
// a side drag with a ratio keeps the box centred on the other axis
const e2 = resizeBox(b, "e", { x: 20, y: 0 }, 1);
assert.deepEqual(e2, { x0: 0, x1: 20, y0: 5, y1: 25 });

assert.deepEqual(moveBox(b, 5, -3), { x0: 5, x1: 45, y0: -3, y1: 27 });
assert.deepEqual(fitRatio({ x0: 0, x1: 20, y0: 0, y1: 20 }, 2), { x0: 0, x1: 20, y0: 10, y1: 20 });
assert.deepEqual(drawBox({ x: 0, y: 0 }, { x: 10, y: 3 }, null), { x0: 0, x1: 10, y0: 0, y1: 3 });
const dr = drawBox({ x: 0, y: 0 }, { x: 10, y: 3 }, 2);
assert.deepEqual([dr.x1 - dr.x0, dr.y1 - dr.y0], [10, 5], "a 2:1 box grows to the pointer, its height taken from the width");
assert.deepEqual(boxOf({ x: 4, y: 1 }, { x: 0, y: 5 }), { x0: 0, x1: 4, y0: 1, y1: 5 });
console.log("ok cropMath");
