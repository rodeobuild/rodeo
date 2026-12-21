// Filter › Distort: Pinch…, Polar Coordinates…, Ripple…, Spherize…, Twirl…, Wave… and ZigZag….
// Each moves pixels: for every output pixel a map gives the source position, which is sampled
// bilinearly. Undefined areas repeat the edge, wrap round, or stay clear, as the setting says.
// The warps are in @rodeo.build/raster/filters/distort (the module, else its TypeScript).

import type { CommandSpec } from "../run.ts";
import { num, pick } from "@rodeo.build/raster/filters/convolve";
import { pinchPass, polarPass, ripplePass, spherizePass, twirlPass, wavePass, waveShifts, zigzagPass } from "@rodeo.build/raster/filters/distort";
import { choice, slider } from "./params.ts";

/** Pinch…: pulls the middle toward the centre (positive) or pushes it out (negative). */
export const pinchSpec: CommandSpec = {
  title: "Pinch",
  params: [slider("amount", "Amount", -100, 100, 50, "%")],
  apply: (src, dst, v) => pinchPass(src, dst, num(v, "amount")),
};

/** Polar Coordinates…: the picture rolled into a circle, or a circle unrolled into the picture. */
export const polarSpec: CommandSpec = {
  title: "Polar Coordinates",
  params: [choice("type", "Type", "Rectangular to Polar", ["Rectangular to Polar", "Polar to Rectangular"])],
  apply: (src, dst, v) => polarPass(src, dst, pick(v, "type") === "rectangular-to-polar" ? 0 : 1),
};

/** Ripple…: waves across the picture, in size Small, Medium or Large. */
export const rippleSpec: CommandSpec = {
  title: "Ripple",
  params: [slider("amount", "Amount", -999, 999, 100, "%"), choice("size", "Size", "Medium", ["Small", "Medium", "Large"])],
  apply: (src, dst, v) => {
    const periods: Record<string, number> = { small: 12, medium: 24, large: 48 };
    ripplePass(src, dst, num(v, "amount"), periods[pick(v, "size")] ?? 24);
  },
};

/** Spherize…: bulges the middle out (positive) or pinches it in (negative), as a sphere would. */
export const spherizeSpec: CommandSpec = {
  title: "Spherize",
  params: [slider("amount", "Amount", -100, 100, 100, "%"), choice("mode", "Mode", "Normal", ["Normal", "Horizontal Only", "Vertical Only"])],
  apply: (src, dst, v) => {
    const modes: Record<string, number> = { normal: 0, "horizontal-only": 1, "vertical-only": 2 };
    spherizePass(src, dst, num(v, "amount"), modes[pick(v, "mode")] ?? 0);
  },
};

/** Twirl…: rotates the middle of the picture by `angle` degrees, easing off toward the rim. */
export const twirlSpec: CommandSpec = {
  title: "Twirl",
  params: [slider("angle", "Angle", -999, 999, 50, "°")],
  apply: (src, dst, v) => twirlPass(src, dst, num(v, "angle")),
};

/** Wave…: a number of random waves that push the picture up-down and left-right. */
export const waveSpec: CommandSpec = {
  title: "Wave",
  params: [
    slider("gens", "Number Of Generators", 1, 999, 5),
    slider("lmin", "Wavelength Min", 1, 999, 10, "px"),
    slider("lmax", "Wavelength Max", 1, 999, 120, "px"),
    slider("amin", "Amplitude Min", 1, 999, 5, "px"),
    slider("amax", "Amplitude Max", 1, 999, 35, "px"),
    slider("sh", "Scale Horizontal", 1, 100, 100, "%"),
    slider("sv", "Scale Vertical", 1, 100, 100, "%"),
    choice("type", "Type", "Sine", ["Sine", "Triangle", "Square"]),
    choice("undefined", "Undefined Areas", "Repeat Edge Pixels", ["Wrap Around", "Repeat Edge Pixels"]),
    slider("seed", "Seed", 1, 9999, 1),
  ],
  apply: (src, dst, v) => {
    const { dxRow, dyCol } = waveShifts(src.width, src.height, {
      gens: num(v, "gens"),
      lmin: num(v, "lmin"),
      lmax: num(v, "lmax"),
      amin: num(v, "amin"),
      amax: num(v, "amax"),
      sh: num(v, "sh"),
      sv: num(v, "sv"),
      type: pick(v, "type"),
      seed: num(v, "seed"),
    });
    wavePass(src, dst, dxRow, dyCol, pick(v, "undefined") === "wrap-around");
  },
};

/** ZigZag…: rings of waves round the centre, as Around Center, Out From Center or Pond Ripples. */
export const zigzagSpec: CommandSpec = {
  title: "ZigZag",
  params: [
    slider("amount", "Amount", -100, 100, 10, "%"),
    slider("ridges", "Ridges", 0, 20, 5),
    choice("style", "Style", "Around Center", ["Around Center", "Out From Center", "Pond Ripples"]),
  ],
  apply: (src, dst, v) => {
    const styles: Record<string, number> = { "around-center": 0, "out-from-center": 1, "pond-ripples": 2 };
    zigzagPass(src, dst, num(v, "ridges"), num(v, "amount"), styles[pick(v, "style")] ?? 0);
  },
};
