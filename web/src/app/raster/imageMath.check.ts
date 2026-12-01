// node check: npx tsx src/app/raster/imageMath.check.ts
import assert from "node:assert/strict";
import type { BBox } from "../../core/index.ts";
import { anchoredBox, flattenLayers, flipRaster, intersectBox, layGrid, mergeLayers, pickPixels, placeRaster, rectBox, trimRect, turnBox, turnRaster, unionBox, type Grid, type Layer } from "./imageMath.ts";
import { newRaster, type Raster } from "./types.ts";

const near = (a: number, b: number, msg: string): void => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);
const px = (r: Raster, x: number, y: number): number[] => [...r.data.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4)];
const fill = (w: number, h: number, c: number[]): Raster => {
  const r = newRaster(w, h);
  for (let i = 0; i < w * h; i++) r.data.set(c, i * 4);
  return r;
};

// a 10×8 picture over the box 0..50 × 0..40 (5 px per unit): pixel (0,0) is top-left
const grid: Grid = { box: { x0: 0, x1: 50, y0: 0, y1: 40 }, w: 10, h: 8 };

// Canvas Size: growing to 14×8 anchored top-left keeps the old picture at the left, the box grows right
const top = anchoredBox(grid, 14, 8, 0, 0);
assert.deepEqual([top.x0, top.x1, top.y0, top.y1], [0, 70, 0, 40], "top-left anchor");
const lay = layGrid(grid, top);
assert.equal(lay.w, 14);
assert.equal(lay.h, 8);
assert.equal(lay.ox, 0, "the old picture stays at the left");
assert.equal(lay.oy, 0, "and at the top");
// centred: the picture moves right by half the growth
const mid = anchoredBox(grid, 14, 8, 1, 1);
const lm = layGrid(grid, mid);
assert.equal(lm.ox, 2, "centre anchor moves the old left edge 2 px in");
assert.equal(lm.oy, 0);
// anchored bottom-right on a shrink: the old picture is cut from the top-left
const cut = layGrid(grid, anchoredBox(grid, 6, 4, 2, 2));
assert.equal(cut.w, 6);
assert.equal(cut.ox, -4, "cut 4 px off the left");
assert.equal(cut.oy, -4, "and 4 px off the top");
assert.equal(cut.h, 4);

// placeRaster pads with the fill and cuts what is off the new grid
const small = fill(2, 2, [255, 0, 0, 255]);
const padded = placeRaster(small, 4, 3, 1, 1, { r: 0, g: 0, b: 255, a: 255 });
assert.deepEqual(px(padded, 0, 0), [0, 0, 255, 255], "fill in the corner");
assert.deepEqual(px(padded, 1, 1), [255, 0, 0, 255], "picture at its offset");
assert.deepEqual(px(padded, 3, 2), [0, 0, 255, 255], "fill past the picture");
const cutDown = placeRaster(fill(4, 4, [9, 9, 9, 255]), 2, 2, -1, -1, null);
assert.deepEqual(px(cutDown, 0, 0), [9, 9, 9, 255], "cut keeps the inner pixel");
assert.deepEqual(px(cutDown, 1, 1), [9, 9, 9, 255]);

// flips
const strip = newRaster(3, 1);
strip.data.set([1, 0, 0, 255], 0);
strip.data.set([2, 0, 0, 255], 4);
strip.data.set([3, 0, 0, 255], 8);
assert.deepEqual(px(flipRaster(strip, "horizontal"), 0, 0), [3, 0, 0, 255]);
assert.deepEqual(px(flipRaster(strip, "vertical"), 0, 0), [1, 0, 0, 255]);

// a quarter turn is exact: a 10×8 picture turned clockwise (-90°) about its centre is 8×10
const centre = { x: 25, y: 20 };
const rot = turnBox(grid.box, centre, -90);
near(rot.x1 - rot.x0, 40, "quarter turn width");
near(rot.y1 - rot.y0, 50, "quarter turn height");
const pic = newRaster(10, 8);
for (let y = 0; y < 8; y++) for (let x = 0; x < 10; x++) pic.data.set([x, y, 0, 255], (y * 10 + x) * 4);
const to: Grid = { box: rot, w: 8, h: 10 };
const turned = turnRaster(pic, grid, centre, -90, to, "bicubic");
assert.equal(turned.width, 8);
assert.equal(turned.height, 10);
// clockwise: the old top-left pixel (0,0) moves to the top-right
assert.deepEqual(px(turned, 7, 0), [0, 0, 0, 255], "old top-left is now top-right");
assert.deepEqual(px(turned, 0, 0), [0, 7, 0, 255], "old bottom-left is now top-left");
// a half turn returns the picture
const half = turnRaster(turnRaster(pic, grid, centre, 180, grid, "nearest"), grid, centre, 180, grid, "nearest");
assert.deepEqual([...half.data], [...pic.data], "two half turns come back");

// arbitrary turns keep a flat colour inside and clear the corners
const flat = fill(10, 8, [40, 80, 120, 255]);
const tilt = turnBox(grid.box, centre, 30);
const t30 = turnRaster(flat, grid, centre, 30, { box: tilt, w: 20, h: 20 }, "bicubic");
assert.deepEqual(px(t30, 10, 10), [40, 80, 120, 255], "the middle keeps the colour");
assert.equal(px(t30, 0, 0)[3], 0, "the corner is clear");

// trim: transparent edges, and the colour of the top-left pixel
const framed = fill(6, 5, [255, 255, 255, 255]);
for (let x = 1; x < 5; x++) for (let y = 1; y < 4; y++) framed.data.set([0, 0, 0, 255], (y * 6 + x) * 4);
const all = { top: true, bottom: true, left: true, right: true };
assert.deepEqual(trimRect(framed, "topLeft", all), { x: 1, y: 1, w: 4, h: 3 }, "trim a white frame");
assert.deepEqual(trimRect(framed, "topLeft", { ...all, left: false, right: false }), { x: 0, y: 1, w: 6, h: 3 }, "only top and bottom");
const clearEdge = newRaster(5, 5);
for (let y = 2; y < 4; y++) for (let x = 1; x < 3; x++) clearEdge.data.set([5, 5, 5, 255], (y * 5 + x) * 4);
assert.deepEqual(trimRect(clearEdge, "transparent", all), { x: 1, y: 2, w: 2, h: 2 }, "trim clear pixels");
assert.equal(trimRect(newRaster(3, 3), "transparent", all), null, "all clear: nothing left");

// pixel selection split
const m = { width: 2, height: 1, data: new Uint8Array([255, 0]) };
const two = fill(2, 1, [7, 7, 7, 200]);
const parts = pickPixels(two, m);
assert.equal(parts.picked.data[3], 200, "selected pixel kept");
assert.equal(parts.picked.data[7], 0, "unselected pixel not copied");
assert.equal(parts.rest.data[3], 0, "cut clears the selected pixel");
assert.equal(parts.rest.data[7], 200);

// merge: a red 50% layer over a blue opaque one, both on the same grid
const blue: Layer = { box: { x0: 0, x1: 10, y0: 0, y1: 10 }, raster: fill(2, 2, [0, 0, 255, 255]), blend: "normal", opacity: 1 };
const red: Layer = { box: { x0: 0, x1: 10, y0: 0, y1: 10 }, raster: fill(2, 2, [255, 0, 0, 255]), blend: "normal", opacity: 0.5 };
const merged = mergeLayers(blue, red);
assert.equal(merged.raster.width, 2);
const mp = px(merged.raster, 0, 0);
assert.ok(mp[0] > 120 && mp[0] < 135 && mp[2] > 120 && mp[2] < 135, `half red over blue: ${mp}`);
// a layer that sticks out grows the result to hold both
const side: Layer = { box: { x0: 10, x1: 20, y0: 0, y1: 10 }, raster: fill(2, 2, [0, 255, 0, 255]), blend: "normal", opacity: 1 };
const wide = mergeLayers(blue, side);
assert.equal(wide.raster.width, 4, "grows to 20 units = 4 px");
assert.deepEqual(px(wide.raster, 3, 1), [0, 255, 0, 255], "the outer layer lands on the right");
near(wide.box.x1, 20, "box covers both");

// flatten: a clear layer over white stays white; a picture over it shows
const canvas: Grid = { box: { x0: 0, x1: 10, y0: 0, y1: 10 }, w: 4, h: 4 };
const flat2 = flattenLayers(canvas, [{ box: { x0: 0, x1: 10, y0: 0, y1: 10 }, raster: fill(4, 4, [10, 20, 30, 255]), blend: "normal", opacity: 1 }]);
assert.deepEqual(px(flat2, 2, 2), [10, 20, 30, 255]);
const none = flattenLayers(canvas, []);
assert.deepEqual(px(none, 0, 0), [255, 255, 255, 255], "nothing visible: white");

// boxes
assert.deepEqual(unionBox({ x0: 0, x1: 1, y0: 0, y1: 1 }, { x0: -2, x1: 0.5, y0: 0, y1: 3 }), { x0: -2, x1: 1, y0: 0, y1: 3 });
assert.equal(intersectBox({ x0: 0, x1: 1, y0: 0, y1: 1 }, { x0: 2, x1: 3, y0: 0, y1: 1 }), null, "no overlap");
const inter = intersectBox({ x0: 0, x1: 10, y0: 0, y1: 10 }, { x0: 5, x1: 20, y0: -5, y1: 5 });
assert.deepEqual(inter, { x0: 5, x1: 10, y0: 0, y1: 5 });
const rb: BBox = rectBox(grid, { x: 2, y: 1, w: 4, h: 3 });
assert.deepEqual([rb.x0, rb.x1, rb.y0, rb.y1], [10, 30, 20, 35], "pixel rect to drawing box");
console.log("ok imageMath");
