// node check: npx tsx src/app/raster/filters/filters.check.ts
// Every filter runs on a small picture and keeps its size; the maths properties the filters rely on
// (a blur of a flat colour is flat, Offset wraps, Median removes specks, ...) hold; seeded noise
// repeats exactly; and Gaussian Blur radius 10 on 4000×3000 is timed.

import assert from "node:assert/strict";
import { cloneRaster, newRaster, type Raster } from "@rodeo.build/raster/types";
import { boxBlur, gaussianBlur, toPremul, type Buf } from "@rodeo.build/raster/filters/convolve";
import * as blur from "./blur.ts";
import * as distort from "./distort.ts";
import * as noise from "./noise.ts";
import * as pixelate from "./pixelate.ts";
import * as render from "./render.ts";
import * as sharpen from "./sharpen.ts";
import * as stylize from "./stylize.ts";
import * as other from "./other.ts";
import type { CommandSpec, Param, Values } from "../run.ts";

/** A picture from a function of (x, y): its colour and alpha at each pixel. */
function make(w: number, h: number, f: (x: number, y: number) => [number, number, number, number]): Raster {
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) r.data.set(f(x, y), (y * w + x) * 4);
  }
  return r;
}

/** A busy test picture: gradients, a dark stripe and some clear pixels. */
const busy = make(64, 48, (x, y) => [(x * 37 + y * 11) % 256, (x * 5 + y * 91) % 256, ((x ^ y) * 17) % 256, x % 9 === 0 && y % 7 === 0 ? 0 : 255]);

/** The values a dialog starts from: each setting's own default. */
function defaults(params: readonly Param[]): Values {
  const v: Values = {};
  for (const p of params) v[p.id] = p.value;
  return v;
}

/** Runs a dialog filter on `src` with its defaults, except the settings named in `over`. */
function runSpec(spec: CommandSpec, src: Raster, over: Values = {}): Raster {
  const dst = cloneRaster(src);
  spec.apply(src, dst, { ...defaults(spec.params), ...over }, null);
  return dst;
}

/** Runs a plain filter on `src`. */
function runPlain(fn: (src: Raster, dst: Raster) => void, src: Raster): Raster {
  const dst = cloneRaster(src);
  fn(src, dst);
  return dst;
}

/** Every visible pixel of `out` is within `tol` of `src` in each channel (clear pixels have no colour to compare). */
function assertClose(out: Raster, src: Raster, tol: number, msg: string): void {
  for (let i = 0; i < src.data.length; i += 4) {
    if (src.data[i + 3] === 0) continue;
    for (let c = 0; c < 4; c++) assert.ok(Math.abs(out.data[i + c] - src.data[i + c]) <= tol, msg);
  }
}

// every filter, with defaults, runs and keeps the size
const specs: [string, CommandSpec][] = [
  ["Box Blur", blur.boxBlurSpec],
  ["Gaussian Blur", blur.gaussianBlurSpec],
  ["Motion Blur", blur.motionBlurSpec],
  ["Radial Blur", blur.radialBlurSpec],
  ["Smart Blur", blur.smartBlurSpec],
  ["Surface Blur", blur.surfaceBlurSpec],
  ["Pinch", distort.pinchSpec],
  ["Polar Coordinates", distort.polarSpec],
  ["Ripple", distort.rippleSpec],
  ["Spherize", distort.spherizeSpec],
  ["Twirl", distort.twirlSpec],
  ["Wave", distort.waveSpec],
  ["ZigZag", distort.zigzagSpec],
  ["Median", noise.medianSpec],
  ["Dust & Scratches", noise.dustSpec],
  ["Add Noise", noise.addNoiseSpec],
  ["Reduce Noise", noise.reduceNoiseSpec],
  ["Color Halftone", pixelate.halftoneSpec],
  ["Crystallize", pixelate.crystallizeSpec],
  ["Mezzotint", pixelate.mezzotintSpec],
  ["Mosaic", pixelate.mosaicSpec],
  ["Pointillize", pixelate.pointillizeSpec],
  ["Fibers", render.fibersSpec],
  ["Lens Flare", render.lensFlareSpec],
  ["Smart Sharpen", sharpen.smartSharpenSpec],
  ["Unsharp Mask", sharpen.unsharpSpec],
  ["Diffuse", stylize.diffuseSpec],
  ["Emboss", stylize.embossSpec],
  ["Oil Paint", stylize.oilPaintSpec],
  ["Tiles", stylize.tilesSpec],
  ["Trace Contour", stylize.traceContourSpec],
  ["Wind", stylize.windSpec],
  ["Custom", other.customSpec],
  ["High Pass", other.highPassSpec],
  ["HSB/HSL", other.hsbSpec],
  ["Maximum", other.maximumSpec],
  ["Minimum", other.minimumSpec],
  ["Offset", other.offsetSpec],
];
for (const [name, spec] of specs) {
  const out = runSpec(spec, busy);
  assert.equal(out.width, busy.width, `${name} keeps the width`);
  assert.equal(out.height, busy.height, `${name} keeps the height`);
  assert.equal(out.data.length, busy.data.length, `${name} keeps the size`);
}
const plains: [string, (s: Raster, d: Raster) => void][] = [
  ["Average", blur.averageFill],
  ["Blur", blur.blurSmall],
  ["Blur More", blur.blurMore],
  ["Despeckle", noise.despeckle],
  ["Facet", pixelate.facet],
  ["Fragment", pixelate.fragment],
  ["Clouds", render.clouds],
  ["Difference Clouds", render.differenceClouds],
  ["Sharpen", sharpen.sharpen],
  ["Sharpen More", sharpen.sharpenMore],
  ["Sharpen Edges", sharpen.sharpenEdges],
  ["Find Edges", stylize.findEdges],
  ["Solarize", stylize.solarize],
];
for (const [name, fn] of plains) {
  const out = runPlain(fn, busy);
  assert.equal(out.data.length, busy.data.length, `${name} keeps the size`);
}

// Gaussian blur of a flat colour is flat; of a dot it sums to about the dot
const flat = make(40, 30, () => [100, 150, 200, 255]);
const flatOut = runSpec(blur.gaussianBlurSpec, flat);
for (let i = 0; i < flatOut.data.length; i += 4) {
  assert.ok(Math.abs(flatOut.data[i] - 100) <= 1 && Math.abs(flatOut.data[i + 1] - 150) <= 1 && Math.abs(flatOut.data[i + 2] - 200) <= 1, "flat stays flat");
}
const dot = toPremul(make(41, 41, (x, y) => (x === 20 && y === 20 ? [255, 255, 255, 255] : [0, 0, 0, 255])));
const dotBlur = gaussianBlur(dot, 41, 41, 2);
let sum = 0;
for (let i = 0; i < dotBlur.length; i += 4) sum += dotBlur[i] / 255;
assert.ok(Math.abs(sum - 1) < 0.02, `a Gaussian of a dot keeps its weight (${sum.toFixed(4)})`);

// box blur radius 0 is the identity
const pm: Buf = toPremul(busy);
const b0 = boxBlur(pm, busy.width, busy.height, 0, 0);
assert.deepEqual(Array.from(b0), Array.from(pm), "box blur radius 0 is the identity");

// Offset wraps exactly
const wrapped = runSpec(other.offsetSpec, busy, { dx: 3, dy: 2, undefined: "wrap-around" });
for (let y = 0; y < busy.height; y++) {
  for (let x = 0; x < busy.width; x++) {
    const sx = (((x - 3) % busy.width) + busy.width) % busy.width;
    const sy = (((y - 2) % busy.height) + busy.height) % busy.height;
    const q = (sy * busy.width + sx) * 4;
    const p = (y * busy.width + x) * 4;
    assert.equal(wrapped.data[p], busy.data[q], "offset wraps");
    assert.equal(wrapped.data[p + 1], busy.data[q + 1], "offset wraps green");
  }
}

// Maximum grows a dot to 3×3; Minimum shrinks a 3×3 block to its centre
const dotPic = make(9, 9, (x, y) => (x === 4 && y === 4 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
const grown = runSpec(other.maximumSpec, dotPic, { radius: 1 });
let whites = 0;
for (let i = 0; i < grown.data.length; i += 4) if (grown.data[i] === 255) whites++;
assert.equal(whites, 9, "maximum grows the dot to 3×3");
const block = make(9, 9, (x, y) => (x >= 3 && x <= 5 && y >= 3 && y <= 5 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
const shrunk = runSpec(other.minimumSpec, block, { radius: 1 });
whites = 0;
for (let i = 0; i < shrunk.data.length; i += 4) if (shrunk.data[i] === 255) whites++;
assert.equal(whites, 1, "minimum shrinks the 3×3 block to its centre");

// Mosaic gives flat cells
const mo = runSpec(pixelate.mosaicSpec, busy, { cell: 4 });
const cellAt = (x: number, y: number): number => (y * busy.width + x) * 4;
for (let by = 0; by < 48; by += 4) {
  for (let bx = 0; bx < 64; bx += 4) {
    const r0 = mo.data[cellAt(bx, by)];
    for (let y = by; y < by + 4; y++) for (let x = bx; x < bx + 4; x++) assert.equal(mo.data[cellAt(x, y)], r0, "mosaic cells are flat");
  }
}

// Median removes salt-and-pepper
const speck = make(9, 9, (x, y) => (x === 4 && y === 4 ? [255, 255, 255, 255] : x === 1 && y === 6 ? [0, 0, 0, 255] : [128, 128, 128, 255]));
const medOut = noise.medianPicture(speck, 1);
for (let i = 0; i < medOut.length; i += 4) assert.equal(medOut[i], 128, "median removes the specks");

// Find Edges of a constant is white
const ff = runPlain(stylize.findEdges, flat);
for (let i = 0; i < ff.data.length; i += 4) assert.equal(ff.data[i], 255, "find edges of flat is white");

// Unsharp Mask with a tiny amount is almost the identity
const us = runSpec(sharpen.unsharpSpec, busy, { amount: 1 });
assertClose(us, busy, 3, "unsharp with a small amount is near the identity");

// Twirl and Pinch at 0 are the identity
const tw0 = runSpec(distort.twirlSpec, busy, { angle: 0 });
assertClose(tw0, busy, 2, "twirl 0 is the identity");
const pi0 = runSpec(distort.pinchSpec, busy, { amount: 0 });
assertClose(pi0, busy, 2, "pinch 0 is the identity");

// Polar there-and-back is close to the identity in the middle of the picture
const grad = make(64, 64, (x, y) => [x * 4, y * 4, 128, 255]);
const toPolar = runSpec(distort.polarSpec, grad, { type: "rectangular-to-polar" });
const back = runSpec(distort.polarSpec, toPolar, { type: "polar-to-rectangular" });
let worst = 0;
let count = 0;
for (let y = 16; y < 48; y++) {
  for (let x = 16; x < 48; x++) {
    const p = (y * 64 + x) * 4;
    worst += Math.abs(back.data[p] - grad.data[p]) + Math.abs(back.data[p + 1] - grad.data[p + 1]);
    count++;
  }
}
assert.ok(worst / count / 2 < 12, `polar there and back is close (mean ${(worst / count / 2).toFixed(2)})`);

// seeded noise repeats exactly
const n1 = runSpec(noise.addNoiseSpec, busy);
const n2 = runSpec(noise.addNoiseSpec, busy);
assert.deepEqual(Array.from(n1.data), Array.from(n2.data), "add noise repeats");
const w1 = runSpec(distort.waveSpec, busy);
const w2 = runSpec(distort.waveSpec, busy);
assert.deepEqual(Array.from(w1.data), Array.from(w2.data), "wave repeats");
const f1 = runSpec(render.fibersSpec, busy);
const f2 = runSpec(render.fibersSpec, busy);
assert.deepEqual(Array.from(f1.data), Array.from(f2.data), "fibers repeat");

// Gaussian Blur radius 10 on 4000×3000 (timing, printed)
const big: Raster = { width: 4000, height: 3000, data: new Uint8ClampedArray(4000 * 3000 * 4).fill(127) };
for (let i = 3; i < big.data.length; i += 4) big.data[i] = 255;
const bigDst = cloneRaster(big);
const t0 = performance.now();
blur.gaussianBlurSpec.apply(big, bigDst, { radius: 10 }, null);
console.log(`gaussian blur radius 10 on 4000×3000: ${(performance.now() - t0).toFixed(0)} ms`);
console.log("filters.check.ts: all checks passed");
