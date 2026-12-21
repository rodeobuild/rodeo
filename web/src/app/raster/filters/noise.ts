// Filter › Noise: Add Noise…, Despeckle, Dust & Scratches…, Median… and Reduce Noise…. Random
// filters use a hash of each pixel's position and a fixed seed, so the preview and OK agree and a
// run repeats exactly. The median is a sliding histogram, so big radii stay affordable. The whole-picture
// loops are in @rodeo.build/raster/filters/noise (the module, else its TypeScript).

import type { CommandSpec } from "../run.ts";
import { num, pick, flag } from "@rodeo.build/raster/filters/convolve";
import { addNoisePass, despeckle, dustPicture, medianPicture, reduceNoisePass } from "@rodeo.build/raster/filters/noise";
import { check, choice, slider } from "./params.ts";

export { despeckle, medianPicture };

/** Median…: each pixel takes the median of the square round it. */
export const medianSpec: CommandSpec = {
  title: "Median",
  params: [slider("radius", "Radius", 1, 500, 1, "px")],
  apply: (src, dst, v) => {
    dst.data.set(medianPicture(src, Math.round(num(v, "radius"))));
  },
};

/** Dust & Scratches…: a pixel that differs from its median by more than the threshold takes the median. */
export const dustSpec: CommandSpec = {
  title: "Dust & Scratches",
  params: [slider("radius", "Radius", 1, 500, 1, "px"), slider("threshold", "Threshold", 0, 255, 0, "")],
  apply: (src, dst, v) => dustPicture(src, dst, Math.round(num(v, "radius")), num(v, "threshold")),
};

/** Add Noise…: random grey or colour specks of `amount` percent, uniform or Gaussian. */
export const addNoiseSpec: CommandSpec = {
  title: "Add Noise",
  params: [
    slider("amount", "Amount", 0.1, 400, 12.5, "%", 0.1),
    choice("distribution", "Distribution", "Uniform", ["Uniform", "Gaussian"]),
    check("mono", "Monochromatic", false),
  ],
  apply: (src, dst, v) => addNoisePass(src, dst, num(v, "amount"), pick(v, "distribution") === "gaussian", flag(v, "mono")),
};

/** Reduce Noise…: edge-aware smoothing of the brightness and of the colour noise, then a little sharpening back. */
export const reduceNoiseSpec: CommandSpec = {
  title: "Reduce Noise",
  params: [
    slider("strength", "Strength", 0, 10, 6),
    slider("preserve", "Preserve Details", 0, 100, 60, "%"),
    slider("color", "Reduce Color Noise", 0, 100, 45, "%"),
    slider("sharpen", "Sharpen Details", 0, 100, 25, "%"),
  ],
  apply: (src, dst, v) => reduceNoisePass(src, dst, num(v, "strength"), num(v, "preserve"), num(v, "color"), num(v, "sharpen")),
};
