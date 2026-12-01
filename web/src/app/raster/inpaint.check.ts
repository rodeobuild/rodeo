// node check: npx tsx src/app/raster/inpaint.check.ts
// inpaint (patch fill with edge colour match) and healBlend (detail over the surrounding colour) on small pictures.
import assert from "node:assert/strict";
import { healBlend, inpaint } from "./inpaint.ts";
import { newMask, newRaster, cloneRaster, type Raster } from "./types.ts";

/** A picture w × h whose red and green rise with x and y, blue constant. */
function gradient(w: number, h: number): Raster {
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) r.data.set([x * 2, y * 2, 120, 255], (y * w + x) * 4);
  }
  return r;
}

/** A flat grey picture. */
function flat(w: number, h: number, v: number): Raster {
  const r = newRaster(w, h);
  for (let p = 0; p < w * h; p++) r.data.set([v, v, v, 255], p * 4);
  return r;
}

/** A mask w × h with a rectangle x0..x1, y0..y1 (inclusive) at 255. */
function box(w: number, h: number, x0: number, y0: number, x1: number, y1: number, value = 255): ReturnType<typeof newMask> {
  const m = newMask(w, h);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m.data[y * w + x] = value;
  return m;
}

/** The largest colour error between two pictures inside a mask. */
function maxErr(a: Raster, b: Raster, m: ReturnType<typeof newMask>): number {
  let e = 0;
  for (let p = 0; p < a.width * a.height; p++) {
    if (!m.data[p]) continue;
    for (let k = 0; k < 3; k++) e = Math.max(e, Math.abs(a.data[p * 4 + k] - b.data[p * 4 + k]));
  }
  return e;
}

// a hole in a gradient fills close to the gradient
{
  const w = 100;
  const h = 60;
  const want = gradient(w, h);
  const r = cloneRaster(want);
  const hole = box(w, h, 40, 20, 59, 39);
  for (let p = 0; p < w * h; p++) if (hole.data[p]) r.data.set([0, 0, 0, 255], p * 4);
  inpaint(r, hole, { seed: 3 });
  const err = maxErr(r, want, hole);
  assert.ok(err <= 8, `gradient fill is close to the gradient (max error ${err})`);
}

// a dark dot on a flat background goes
{
  const w = 60;
  const h = 60;
  const r = flat(w, h, 200);
  const hole = box(w, h, 28, 28, 33, 33);
  for (let p = 0; p < w * h; p++) if (hole.data[p]) r.data.set([20, 20, 20, 255], p * 4);
  inpaint(r, hole);
  for (let p = 0; p < w * h; p++) if (hole.data[p]) assert.ok(Math.abs(r.data[p * 4] - 200) <= 3, "the dot is gone from flat grey");
}

// the same seed gives the same fill; a hole outside a picture changes nothing
{
  const w = 50;
  const h = 40;
  const a = gradient(w, h);
  const b = cloneRaster(a);
  for (const r of [a, b]) for (let p = 0; p < w * h; p++) if (p % 7 === 0) r.data.set([0, 0, 0, 255], p * 4);
  const hole = newMask(w, h);
  for (let p = 0; p < w * h; p++) if (p % 7 === 0) hole.data[p] = 255;
  inpaint(a, hole, { seed: 9 });
  inpaint(b, hole, { seed: 9 });
  assert.deepEqual(a.data, b.data, "a fixed seed fills the same way twice");
  const none = gradient(w, h);
  const before = cloneRaster(none);
  inpaint(none, newMask(w, h));
  assert.deepEqual(none.data, before.data, "an empty hole changes nothing");
}

// a 200 × 200 hole in a 2000 × 1500 picture finishes in under 2 s
{
  const w = 2000;
  const h = 1500;
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = 100 + ((x * 7 + y * 3) % 40) + (x > 1000 ? 30 : 0);
      r.data.set([v, v, 255 - v, 255], (y * w + x) * 4);
    }
  }
  const hole = box(w, h, 900, 600, 1099, 799);
  const t0 = Date.now();
  inpaint(r, hole, { seed: 1 });
  const ms = Date.now() - t0;
  console.log(`inpaint 200x200 in 2000x1500: ${ms} ms`);
  assert.ok(ms < 2000, `under 2 s (took ${ms} ms)`);
}

// healBlend keeps src's detail on dst's colour, and leaves the picture outside the mask alone
{
  const w = 60;
  const h = 40;
  const src = newRaster(w, h);
  const dst = flat(w, h, 150);
  for (let p = 0; p < w * h; p++) {
    const x = p % w;
    const v = (x % 4) < 2 ? 200 : 100; // a stripe: the detail
    src.data.set([v, v, v, 255], p * 4);
  }
  const mask = box(w, h, 20, 10, 39, 29);
  const out = healBlend(src, dst, mask);
  let lo = 255;
  let hi = 0;
  let sum = 0;
  let n = 0;
  for (let p = 0; p < w * h; p++) {
    if (!mask.data[p]) {
      assert.equal(out.data[p * 4], 150, "outside the mask nothing changes");
      continue;
    }
    const v = out.data[p * 4];
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
    sum += v;
    n++;
  }
  assert.ok(hi - lo > 40, `the stripe's detail survives (range ${hi - lo})`);
  assert.ok(Math.abs(sum / n - 150) <= 12, `the mean colour is dst's (${sum / n})`);
  const none = newMask(w, h);
  assert.deepEqual(healBlend(src, dst, none).data, dst.data, "an empty mask returns dst");
}

console.log("inpaint.check: ok");
