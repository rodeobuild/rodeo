// The raster module's warm-up (format's warmWith), for the editor's formatWarm.ts (PACKAGES: raster): one made-up call
// per routed operation, so each one's code is compiled before the first use, on the worker's instance and here
// (warmHere). The calls are made up here, from no picture, and small: 2×2 and 1×1 pictures.
// warmWith takes all of them at once (a second call would replace the first), so every routed op is listed here.

import { u8 } from "./adjust/color.ts";
import { gradientTable } from "./adjust/tone.ts";
import { wasm } from "./wasm.ts";

export { wasm };

const pixels = (n: number): Uint8Array => new Uint8Array(4 * n);

wasm.warmWith(() => {
  const table = gradientTable(
    [
      { at: 0, r: 0, g: 0, b: 0 },
      { at: 1, r: 255, g: 255, b: 255 },
    ],
    false,
  );
  return [
    // desaturate (tone.ts, 403)
    [403, [u8(pixels(1)), u8(pixels(1)), 1, 1]],
    // equalize (tone.ts, 414)
    [414, [u8(pixels(1)), u8(pixels(1)), 1, 1]],
    // gradient map (tone.ts, 418): the gradient's table
    [418, [u8(pixels(1)), u8(pixels(1)), 1, 1, table, 0]],
    // colour balance (colour.ts, 407): nine values and Preserve Luminosity
    [407, [u8(pixels(1)), u8(pixels(1)), 1, 1, Float64Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])]],
    // polygon mask (select/ops.ts, 803): a triangle on a 4×4 picture
    [803, [4, 4, Float64Array.from([0, 0, 4, 0, 0, 4]), 1]],
    // colour range (select/ops.ts, 804): sampled, on a 2×2 picture
    [804, [u8(pixels(4)), 2, 2, 0, 10, 128, 128, 128]],
    // gradient strength (select/ops.ts, 810, the magnetic lasso's gradientOf): a 2×2 picture
    [810, [u8(pixels(4)), 2, 2]],
    // a brush stroke (BrushStroke, ops 813 to 816): held, dabbed, read and dropped under key 0 on a made-up 1×1 mask
    [813, [0, 1, 1, u8(new Uint8Array(1))]],
    [814, [0, 0, 0, 1, 255, 0.6]],
    [815, [0]],
    [816, [0]],
    // transform (transform.ts, 501): the identity map, bilinear, on a 2×2 picture
    [501, [u8(pixels(4)), 2, 2, Float64Array.from([1, 0, 0, 1, 0, 0]), Float64Array.from([0, 0, 2, 2, 0, 0, 1, 0]), "bilinear"]],
    // turn (imageMath.ts, 502): a quarter turn of a 2×2 picture into 2×2
    [502, [u8(pixels(4)), 2, 2, Float64Array.from([1, 0, 0, 0, 0, 2, 1, 0, 0, 2, 1, 0]), 2, 2, "bilinear"]],
  ];
});
