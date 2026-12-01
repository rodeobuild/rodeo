// node check: npx tsx src/app/raster/sliceMath.check.ts
import assert from "node:assert/strict";
import {
  aspectRect,
  autoSlices,
  cropRgba,
  defaultSliceName,
  divideRect,
  gridFromCuts,
  handleAt,
  moveRect,
  numberLabel,
  numberSlices,
  resizeRect,
  sizeRect,
  snapRect,
  uniqueNames,
} from "./sliceMath.ts";

// numbers: at least two digits
assert.equal(numberLabel(1), "01");
assert.equal(numberLabel(9), "09");
assert.equal(numberLabel(10), "10");
assert.equal(numberLabel(123), "123");

// a drag snaps out to whole pixels and is kept on a 100 × 80 canvas
assert.deepEqual(snapRect({ x: 10.2, y: 5.7 }, { x: 20.1, y: 15.4 }, 100, 80), { x0: 10, y0: 5, x1: 21, y1: 16 });
assert.deepEqual(snapRect({ x: 90, y: 70 }, { x: 140, y: 120 }, 100, 80), { x0: 90, y0: 70, x1: 100, y1: 80 });
assert.equal(snapRect({ x: 5, y: 5 }, { x: 5, y: 9 }, 100, 80), null, "no width: no slice");
// backwards drags work too
assert.deepEqual(snapRect({ x: 20, y: 20 }, { x: 10, y: 10 }, 100, 80), { x0: 10, y0: 10, x1: 20, y1: 20 });

// Fixed Aspect Ratio 2:1 from an anchor, the drag's larger reach sets the size
assert.deepEqual(aspectRect({ x: 10, y: 10 }, { x: 30, y: 12 }, 2, 1, 100, 80), { x0: 10, y0: 10, x1: 30, y1: 20 });
assert.deepEqual(aspectRect({ x: 50, y: 50 }, { x: 40, y: 30 }, 2, 1, 100, 80), { x0: 10, y0: 30, x1: 50, y1: 50 }, "dragged up and left: the larger reach (20 up) sets the size");

// Fixed Size is placed at the click and kept on the canvas
assert.deepEqual(sizeRect({ x: 10.9, y: 20 }, 30, 15, 100, 80), { x0: 10, y0: 20, x1: 40, y1: 35 });
assert.deepEqual(sizeRect({ x: 95, y: 79 }, 30, 15, 100, 80), { x0: 70, y0: 65, x1: 100, y1: 80 });

// moving keeps the size and stops at the edges
assert.deepEqual(moveRect({ x0: 10, y0: 10, x1: 30, y1: 20 }, 5, -3, 100, 80), { x0: 15, y0: 7, x1: 35, y1: 17 });
assert.deepEqual(moveRect({ x0: 10, y0: 10, x1: 30, y1: 20 }, -50, 500, 100, 80), { x0: 0, y0: 70, x1: 20, y1: 80 }, "clamped");

// the handles: a hit within the tolerance, the corner first
const r = { x0: 10, y0: 10, x1: 30, y1: 20 };
assert.equal(handleAt(r, { x: 30.5, y: 20.4 }, 1), "se");
assert.equal(handleAt(r, { x: 20, y: 15 }, 1), null);
assert.deepEqual(resizeRect(r, "e", { x: 40, y: 99 }, 100, 80), { x0: 10, y0: 10, x1: 40, y1: 20 });
assert.deepEqual(resizeRect(r, "nw", { x: 5, y: 2 }, 100, 80), { x0: 5, y0: 2, x1: 30, y1: 20 });
// dragged past the opposite side it turns over, never empty
assert.deepEqual(resizeRect(r, "e", { x: 2, y: 15 }, 100, 80), { x0: 2, y0: 10, x1: 10, y1: 20 });
assert.deepEqual(resizeRect(r, "w", { x: 30, y: 15 }, 100, 80), { x0: 30, y0: 10, x1: 31, y1: 20 }, "one pixel left");

// Divide: equal whole pieces, stacked or side by side
assert.deepEqual(divideRect({ x0: 0, y0: 0, x1: 30, y1: 10 }, 3, false), [
  { x0: 0, y0: 0, x1: 10, y1: 10 },
  { x0: 10, y0: 0, x1: 20, y1: 10 },
  { x0: 20, y0: 0, x1: 30, y1: 10 },
]);
assert.deepEqual(divideRect({ x0: 0, y0: 0, x1: 10, y1: 10 }, 2, true), [
  { x0: 0, y0: 0, x1: 10, y1: 5 },
  { x0: 0, y0: 5, x1: 10, y1: 10 },
]);
assert.equal(divideRect({ x0: 0, y0: 0, x1: 10, y1: 2 }, 3, true), null, "too many for the height");
assert.equal(divideRect({ x0: 0, y0: 0, x1: 10, y1: 2 }, 1, true), null);

// auto slices, as Photoshop cuts them: horizontal bands at the user slices' top and bottom edges.
// One user slice in the middle of a 100 × 80 canvas (x 40–60, y 30–50): the band above it (y 0–30)
// and the band below it (y 50–80) are full-width auto slices; the band it spans (y 30–50) is cut at
// its left and right edges (x 0–40 and 60–100). That is 4 auto slices: top, left, right, bottom.
const oneUser = [{ x0: 40, y0: 30, x1: 60, y1: 50 }];
const autoOne = autoSlices(100, 80, oneUser);
assert.equal(autoOne.length, 4);
assert.ok(autoOne.some((a) => a.x0 === 0 && a.x1 === 100 && a.y0 === 0 && a.y1 === 30), "top band");
assert.ok(autoOne.some((a) => a.x0 === 0 && a.x1 === 40 && a.y0 === 30 && a.y1 === 50), "left");
assert.ok(autoOne.some((a) => a.x0 === 60 && a.x1 === 100 && a.y0 === 30 && a.y1 === 50), "right");
assert.ok(autoOne.some((a) => a.x0 === 0 && a.x1 === 100 && a.y0 === 50 && a.y1 === 80), "bottom band");
const area = autoOne.reduce((s, a) => s + (a.x1 - a.x0) * (a.y1 - a.y0), 0);
assert.equal(area, 100 * 80 - 20 * 20, "the auto slices cover the canvas but the user slice");

// two user slices side by side in one row (10–30 and 50–70, y 10–30) on a 100 × 80 canvas. The
// bands: y 0–10 full width (1 piece); y 10–30 spanned by both, so cut at x 0, 10, 30, 50, 70, 100,
// the gaps 0–10, 30–50 and 70–100 are auto (3 pieces); y 30–80 full width (1 piece). Nothing merges
// (no two neighbours share both edges). 1 + 3 + 1 = 5 auto slices.
const twoUsers = [
  { x0: 10, y0: 10, x1: 30, y1: 30 },
  { x0: 50, y0: 10, x1: 70, y1: 30 },
];
const autoTwo = autoSlices(100, 80, twoUsers);
assert.equal(autoTwo.length, 5);
assert.ok(autoTwo.some((a) => a.x0 === 30 && a.x1 === 50 && a.y0 === 10 && a.y1 === 30), "the gap between the two");
const areaTwo = autoTwo.reduce((s, a) => s + (a.x1 - a.x0) * (a.y1 - a.y0), 0);
assert.equal(areaTwo, 100 * 80 - 2 * 400);

// merge: one user slice (x 30–60, y 10–30) spanning two bands with the same gaps on each side.
// Bands: y 0–10 full (1); y 10–20 and y 20–30 each give the gaps 0–30 and 60–100, which merge into
// one piece each (2); y 30–80 full (1). 4 auto slices, not 6.
const tall = autoSlices(100, 80, [{ x0: 30, y0: 10, x1: 60, y1: 30 }]);
assert.equal(tall.length, 4, "the left and right gaps merge across the two bands");
assert.ok(tall.some((a) => a.x0 === 0 && a.x1 === 30 && a.y0 === 10 && a.y1 === 30), "merged left gap");
assert.ok(tall.some((a) => a.x0 === 60 && a.x1 === 100 && a.y0 === 10 && a.y1 === 30), "merged right gap");

// numbering: reading order, top to bottom then left to right; user first when they share a corner.
// Two-user case above, sorted: 1 = top band (0,0); 2 = gap (0,10); 3 = user a (10,10);
// 4 = gap (30,10); 5 = user b (50,10); 6 = gap (70,10); 7 = bottom band (0,30).
const numbered = numberSlices(
  [
    { id: "b", rect: { x0: 50, y0: 10, x1: 70, y1: 30 } },
    { id: "a", rect: { x0: 10, y0: 10, x1: 30, y1: 30 } },
  ],
  autoTwo,
);
assert.equal(numbered.length, 7);
assert.equal(numbered[0].kind, "auto");
assert.equal(numbered.find((s) => s.id === "a")?.number, 3);
assert.equal(numbered.find((s) => s.id === "b")?.number, 5);
assert.deepEqual(numbered.map((s) => s.number), numbered.map((_, i) => i + 1));

// Slices From Guides: lines at x 25 and y 40 cut the 100 × 80 canvas into 4 slices
assert.equal(gridFromCuts([25], [40], 100, 80).length, 4);
assert.equal(gridFromCuts([25, 25, 250, -3], [], 100, 80).length, 2, "repeats and outside lines dropped");

// names: "file_01", and no two files share a name
assert.equal(defaultSliceName("logo", 3), "logo_03");
assert.deepEqual(uniqueNames(["a", "A", "a", "b"]), ["a", "A_2", "a_3", "b"]);
assert.deepEqual(uniqueNames(["", "x"]), ["Slice", "x"]);

// cropping RGBA: a 2×2 slice of a 3-wide picture
const src = new Uint8ClampedArray(3 * 3 * 4);
for (let i = 0; i < src.length; i++) src[i] = i;
const cut = cropRgba(src, 3, { x0: 1, y0: 1, x1: 3, y1: 3 });
assert.equal(cut.length, 2 * 2 * 4);
assert.equal(cut[0], src[(1 * 3 + 1) * 4]);
assert.equal(cut[8], src[(2 * 3 + 1) * 4], "second row starts at the picture's row 2");

console.log("sliceMath.check: all passed");
