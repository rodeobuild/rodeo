// node check: npx tsx src/app/raster/select/ops.check.ts
import assert from "node:assert/strict";
import { band, border, brushDab, colorRange, combine, contentAware, contract, distanceTo, ellipseMask, expand, feather, gradientOf, grow, invert, objectMask, polygonMask, quickDab, rectMask, referenceColours, similar, smooth, solidFill, strongestEdge, wholeRect } from "@rodeo.build/raster/select/ops";
import { newMask, newRaster, type Mask, type Raster } from "@rodeo.build/raster/types";

const count = (m: Mask, min = 128): number => m.data.reduce((a, v) => a + (v >= min ? 1 : 0), 0);
const mk = (w: number, h: number, on: (x: number, y: number) => number): Mask => {
  const m = newMask(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m.data[y * w + x] = on(x, y);
  return m;
};
const block = (w: number, h: number, x0: number, y0: number, x1: number, y1: number): Mask =>
  mk(w, h, (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? 255 : 0));
const paint = (r: Raster, x: number, y: number, c: [number, number, number]): void => {
  const i = (y * r.width + x) * 4;
  r.data.set([c[0], c[1], c[2], 255], i);
};

// combine
{
  const a = mk(2, 1, (x) => (x === 0 ? 255 : 0));
  const b = mk(2, 1, () => 255);
  assert.deepEqual([...combine("new", a, b).data], [255, 255]);
  assert.deepEqual([...combine("add", a, mk(2, 1, (x) => (x === 1 ? 255 : 0))).data], [255, 255]);
  assert.deepEqual([...combine("subtract", b, a).data], [0, 255]);
  assert.deepEqual([...combine("intersect", b, a).data], [255, 0]);
  assert.deepEqual([...combine("add", null, a).data], [255, 0]);
  assert.deepEqual([...combine("subtract", null, a).data], [0, 0]);
  assert.deepEqual([...combine("intersect", null, a).data], [255, 0]);
  const half = mk(1, 1, () => 128);
  assert.equal(combine("subtract", mk(1, 1, () => 255), half).data[0], 127);
}

// invert
assert.deepEqual([...invert(mk(3, 1, (x) => x * 100)).data], [255, 155, 55]);

// distances
{
  const seed = new Uint8Array(25);
  seed[2 * 5 + 2] = 1;
  const d = distanceTo(5, 5, seed);
  assert.equal(d[0], Math.sqrt(8));
  assert.equal(d[2 * 5 + 2], 0);
  assert.equal(d[2 * 5 + 4], 2);
}

// expand, contract, border on a 4 × 4 block
{
  const m = block(12, 12, 4, 4, 8, 8);
  assert.equal(count(m), 16);
  assert.equal(count(expand(m, 1)), 32, "a round expand: the corners stay out");
  assert.equal(count(contract(m, 1)), 4);
  assert.equal(count(contract(m, 0.5)), 16, "a half-pixel contract keeps the edge ring");
  const b = border(m, 2);
  assert.equal(b.data[5 * 12 + 5], 0, "the middle is not in the border");
  assert.equal(b.data[4 * 12 + 4], 255, "the edge is in the border");
  assert.ok(count(b) > 0 && count(b) < 36);
}

// smooth removes a lone pixel and keeps a block
{
  const m = mk(9, 9, (x, y) => (x === 0 && y === 0 ? 255 : x >= 3 && x < 7 && y >= 3 && y < 7 ? 255 : 0));
  const s = smooth(m, 1);
  assert.equal(s.data[0], 0, "the lone pixel goes");
  assert.equal(s.data[4 * 9 + 4], 255, "the block stays");
}

// feather: soft edge, same total
{
  const m = block(40, 40, 10, 10, 30, 30);
  const f = feather(m, 4);
  assert.equal(f.data[20 * 40 + 20], 255, "the middle stays full");
  assert.equal(f.data[0], 0, "far outside stays clear");
  const edge = f.data[20 * 40 + 10];
  assert.ok(edge > 60 && edge < 200, `the edge is part-selected (${edge})`);
  const sum = f.data.reduce((a, v) => a + v, 0) / 255;
  assert.ok(Math.abs(sum - 400) < 20, `total is kept (${sum})`);
  assert.deepEqual([...feather(m, 0).data], [...m.data]);
}

// shapes
{
  const r = rectMask(6, 6, 1, 1, 3, 3);
  assert.equal(count(r), 4);
  const e = ellipseMask(40, 40, 5, 5, 25, 25, true);
  const area = e.data.reduce((a, v) => a + v / 255, 0);
  assert.ok(Math.abs(area - Math.PI * 100) / (Math.PI * 100) < 0.03, `circle area ${area}`);
  const tri = polygonMask(10, 10, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }], true);
  const diag = tri.data[5 * 10 + 4];
  assert.ok(diag > 100 && diag < 160, `anti-aliased diagonal (${diag})`);
  assert.equal(tri.data[0], 255, "the corner inside");
  assert.equal(tri.data[9 * 10 + 9], 0, "outside");
  const hard = polygonMask(10, 10, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }], false);
  assert.ok(hard.data.every((v) => v === 0 || v === 255), "no anti-alias gives no part pixels");
  assert.deepEqual(wholeRect(10, 10, 1.4, 2.6, 3.2, 5.4), rectMask(10, 10, 1, 3, 3, 5));
}

// colour range
{
  const r = newRaster(3, 1);
  paint(r, 0, 0, [255, 0, 0]);
  paint(r, 1, 0, [0, 0, 255]);
  paint(r, 2, 0, [128, 128, 128]);
  const reds = colorRange(r, "reds", 40);
  assert.equal(reds.data[0], 255);
  assert.equal(reds.data[1], 0);
  assert.equal(reds.data[2], 0, "grey is not red");
  const blues = colorRange(r, "blues", 40);
  assert.equal(blues.data[1], 255);
  const mids = colorRange(r, "midtones", 40);
  assert.ok(mids.data[2] >= 250, "mid grey is a midtone");
  const sampled = colorRange(r, "sampled", 40, { r: 0, g: 0, b: 255 });
  assert.equal(sampled.data[1], 255);
  assert.equal(sampled.data[0], 0);
}

// object: a white square on black
{
  const w = 40;
  const r = newRaster(w, w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) paint(r, x, y, x >= 12 && x < 28 && y >= 12 && y < 28 ? [240, 240, 240] : [10, 10, 10]);
  const m = objectMask(r, null);
  assert.equal(m.data[20 * w + 20], 255, "the square is the object");
  assert.equal(m.data[2 * w + 2], 0, "the background is not");
  assert.ok(count(m, 255) >= 240 && count(m, 255) <= 260, `square size (${count(m, 255)})`);
}

// object with a hole in it, and a stray speck that is dropped
{
  const w = 40;
  const r = newRaster(w, w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) paint(r, x, y, [10, 10, 10]);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) paint(r, x, y, [200, 60, 60]);
  for (let y = 15; y < 25; y++) for (let x = 15; x < 25; x++) paint(r, x, y, [10, 10, 10]);
  paint(r, 3, 35, [200, 60, 60]);
  const m = objectMask(r, null);
  assert.equal(m.data[20 * w + 20], 255, "the hole is filled");
  assert.equal(m.data[35 * w + 3], 0, "the speck is dropped");
}

// grow and similar
{
  const w = 10;
  const r = newRaster(w, 1);
  for (let x = 0; x < w; x++) paint(r, x, 0, x < 5 ? [200, 0, 0] : [0, 0, 200]);
  const sel = block(w, 1, 0, 0, 2, 1);
  const g = grow(r, sel, 10);
  assert.equal(count(g), 5, "grow joins the red run only");
  const s = similar(r, sel, 10);
  assert.equal(count(s), 5, "similar takes every red pixel");
  assert.deepEqual(referenceColours(r, sel).slice(0, 3), [204, 4, 4]);
}

// quick dab: one colour half
{
  const w = 20;
  const r = newRaster(w, 10);
  for (let y = 0; y < 10; y++) for (let x = 0; x < w; x++) paint(r, x, y, x < 10 ? [30, 90, 30] : [240, 240, 240]);
  const m = newMask(w, 10);
  quickDab(r, m, 4, 5, 3, true);
  assert.equal(m.data[5 * w + 4], 255);
  assert.equal(m.data[5 * w + 15], 0, "the other colour is not joined");
  assert.equal(count(m), 100, "the green half is joined");
  quickDab(r, m, 4, 5, 3, false);
  assert.equal(count(m), 0, "subtract takes it away");
}

// brush dab
{
  const m = newMask(9, 9);
  brushDab(m, 4.5, 4.5, 3, 255, 0.5);
  assert.equal(m.data[4 * 9 + 4], 255);
  assert.equal(m.data[0], 0);
  brushDab(m, 4.5, 4.5, 3, 0, 1);
  assert.equal(m.data[4 * 9 + 4], 0, "erase");
}

// strokes: band inside and outside a block
{
  const m = block(12, 12, 4, 4, 8, 8);
  const inside = band(m, 1, "inside");
  assert.equal(count(inside), 12, "a one-pixel inside stroke is the ring");
  const outside = band(m, 1, "outside");
  assert.equal(count(outside), 16, "a one-pixel outside stroke is the ring round the block (corners out)");
  const fillOut = newRaster(12, 12);
  const src = newRaster(12, 12);
  solidFill(src, fillOut, inside, { r: 255, g: 0, b: 0 }, 1, "normal", false);
  assert.equal(fillOut.data[(4 * 12 + 4) * 4], 255);
  assert.equal(fillOut.data[(6 * 12 + 6) * 4], 0);
}

// content-aware: a hole in a flat grey picture is grey again
{
  const w = 16;
  const r = newRaster(w, w);
  for (let p = 0; p < w * w; p++) r.data.set([100, 100, 100, 255], p * 4);
  for (let y = 6; y < 10; y++) for (let x = 6; x < 10; x++) r.data.set([250, 0, 0, 255], (y * w + x) * 4);
  const hole = block(w, w, 6, 6, 10, 10);
  const out = contentAware(r, hole);
  const i = (8 * w + 8) * 4;
  assert.ok(Math.abs(out.data[i] - 100) <= 12, `filled grey (${out.data[i]})`);
  assert.equal(out.data[0], 100);
}

// magnetic: the strongest edge near a point
{
  const w = 12;
  const r = newRaster(w, 4);
  for (let y = 0; y < 4; y++) for (let x = 0; x < w; x++) paint(r, x, y, x < 6 ? [0, 0, 0] : [255, 255, 255]);
  const g = gradientOf(r);
  const e = strongestEdge(g, w, 4, 4.2, 2, 3);
  assert.ok(Math.abs(e.x - 6) <= 0.5, "snaps to the boundary at x 6");
}

console.log("ops.check.ts: all checks passed");
