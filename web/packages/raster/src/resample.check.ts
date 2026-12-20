// node check: npx tsx src/app/raster/resample.check.ts
import assert from "node:assert/strict";
import { resampleRaster, sampleRaster } from "./resample.ts";
import { newRaster, type Raster } from "./types.ts";

function flat(w: number, h: number, c: [number, number, number, number]): Raster {
  const r = newRaster(w, h);
  for (let i = 0; i < w * h; i++) r.data.set(c, i * 4);
  return r;
}

// a flat colour stays flat under every method, up and down
for (const m of ["automatic", "preserve", "bicubic-smoother", "bicubic-sharper", "bicubic", "nearest", "bilinear"] as const) {
  for (const [w, h] of [[7, 5], [23, 17], [3, 2]] as const) {
    const out = resampleRaster(flat(10, 8, [200, 100, 50, 255]), w, h, m);
    assert.equal(out.width, w);
    assert.equal(out.height, h);
    for (let i = 0; i < w * h; i++) assert.deepEqual([...out.data.subarray(i * 4, i * 4 + 4)], [200, 100, 50, 255], `${m} ${w}x${h} keeps a flat colour`);
  }
}

// half size with nearest: each output pixel is the source pixel under its centre (a 4×2 picture to 2×1 takes row 1)
const src = newRaster(4, 2);
for (let i = 0; i < 8; i++) src.data.set([i * 30, 0, 0, 255], i * 4);
const half = resampleRaster(src, 2, 1, "nearest");
assert.equal(half.data[0], 150, "nearest takes pixel (1,1) for output 0");
assert.equal(half.data[4], 210, "nearest takes pixel (3,1) for output 1");

// a clear pixel next to a red one does not darken the red edge (premultiplied filtering)
const edge = newRaster(4, 1);
edge.data.set([255, 0, 0, 255], 0);
edge.data.set([0, 0, 0, 0], 4);
edge.data.set([0, 0, 0, 0], 8);
edge.data.set([0, 0, 0, 0], 12);
const up = resampleRaster(edge, 8, 1, "bilinear");
assert.equal(up.data[0], 255, "red stays red at the edge");
assert.ok(up.data[4 + 3] < 255 && up.data[4 + 3] > 0, "alpha falls off across the edge");

// a gradient keeps its ends when shrunk (bicubic keeps the middle near the average)
const grad = newRaster(16, 1);
for (let x = 0; x < 16; x++) grad.data.set([x * 16, 0, 0, 255], x * 4);
const g8 = resampleRaster(grad, 8, 1, "bicubic");
assert.ok(g8.data[0] < 40 && g8.data[7 * 4] > 210, "ends follow the gradient");

// sampling a clear area outside the picture gives clear
const buf = new Float64Array(4);
sampleRaster(flat(4, 4, [10, 20, 30, 255]), -5, -5, "bicubic", buf);
assert.equal(buf[3], 0, "outside is clear");
sampleRaster(flat(4, 4, [10, 20, 30, 255]), 1, 1, "bicubic", buf);
assert.ok(Math.abs(buf[3] - 255) < 0.01, "inside is opaque");
assert.ok(Math.abs(buf[0] - 10) < 0.01, "a flat colour samples as itself");
console.log("ok resample");
