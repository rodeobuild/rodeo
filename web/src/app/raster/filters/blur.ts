// Filter › Blur: Average, Blur, Blur More, Box Blur…, Gaussian Blur…, Motion Blur…, Radial Blur…,
// Smart Blur… and Surface Blur…. The maths works in premultiplied colour, so clear pixels don't
// darken the edges of a blur. Each export is either a plain command (src, dst) or a dialog's spec.
// The whole-picture loops are in @rodeo.build/raster/filters/blur (the module, else its TypeScript).

import type { CommandSpec } from "../run.ts";
import { boxBlur, convolveSeparable, gaussianBlur, num, pick, toPremul, writeStraight } from "@rodeo.build/raster/filters/convolve";
import { averageFill, edgeAwareBlur, edgeMap, motionBlur, radialBlur } from "@rodeo.build/raster/filters/blur";
import { choice, slider } from "./params.ts";
import type { Raster } from "@rodeo.build/raster/types";

export { averageFill };

/** Blur: a light 3×3 smoothing. */
export function blurSmall(src: Raster, dst: Raster): void {
  writeStraight(convolveSeparable(toPremul(src), src.width, src.height, [0.25, 0.5, 0.25]), dst);
}

/** Blur More: a stronger 5×5 smoothing. */
export function blurMore(src: Raster, dst: Raster): void {
  writeStraight(convolveSeparable(toPremul(src), src.width, src.height, [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16]), dst);
}

/** Box Blur…: a square average of `radius` pixels each way. */
export const boxBlurSpec: CommandSpec = {
  title: "Box Blur",
  params: [slider("radius", "Radius", 1, 2000, 10, "px")],
  apply: (src, dst, v) => {
    const r = Math.round(num(v, "radius"));
    writeStraight(boxBlur(toPremul(src), src.width, src.height, r, r), dst);
  },
};

/** Gaussian Blur…: a soft blur of standard deviation `radius` pixels. */
export const gaussianBlurSpec: CommandSpec = {
  title: "Gaussian Blur",
  params: [slider("radius", "Radius", 0.1, 1000, 1, "px", 0.1)],
  apply: (src, dst, v) => {
    writeStraight(gaussianBlur(toPremul(src), src.width, src.height, num(v, "radius")), dst);
  },
};

/** Motion Blur…: an average along a line of `distance` pixels at `angle` degrees (0 is across). */
export const motionBlurSpec: CommandSpec = {
  title: "Motion Blur",
  params: [slider("angle", "Angle", -90, 90, 0, "°"), slider("distance", "Distance", 1, 2000, 10, "px")],
  apply: (src, dst, v) => motionBlur(src, dst, num(v, "angle"), num(v, "distance")),
};

/** Radial Blur…: spin round the centre, or zoom out from it, by `amount`. */
export const radialBlurSpec: CommandSpec = {
  title: "Radial Blur",
  params: [
    slider("amount", "Amount", 1, 100, 10),
    choice("method", "Blur Method", "Spin", ["Spin", "Zoom"]),
    choice("quality", "Quality", "Good", ["Draft", "Good", "Best"]),
    slider("cx", "Center X", 0, 100, 50, "%"),
    slider("cy", "Center Y", 0, 100, 50, "%"),
  ],
  apply: (src, dst, v) => {
    const samples: Record<string, number> = { draft: 4, good: 10, best: 24 };
    const n = samples[pick(v, "quality")] ?? 10;
    radialBlur(src, dst, num(v, "amount"), pick(v, "method") === "spin", n, num(v, "cx"), num(v, "cy"));
  },
};

/** Smart Blur…: edge-aware blur, or just the edges (white on black, or over grey). */
export const smartBlurSpec: CommandSpec = {
  title: "Smart Blur",
  params: [
    slider("radius", "Radius", 0.1, 100, 3, "px", 0.1),
    slider("threshold", "Threshold", 0.1, 100, 25, "", 0.1),
    choice("quality", "Quality", "High", ["Low", "Medium", "High"]),
    choice("mode", "Mode", "Normal", ["Normal", "Edge Only", "Overlay Edge"]),
  ],
  apply: (src, dst, v) => {
    const quality = pick(v, "quality") === "low" ? 2 : 1;
    const mode = pick(v, "mode");
    if (mode === "normal") {
      edgeAwareBlur(src, dst, num(v, "radius"), num(v, "threshold"), quality);
      return;
    }
    edgeMap(src, dst, mode === "edge-only" ? 0 : 128);
  },
};

/** Surface Blur…: edge-aware blur that keeps the strongest detail (a Radius and a Threshold). */
export const surfaceBlurSpec: CommandSpec = {
  title: "Surface Blur",
  params: [slider("radius", "Radius", 1, 100, 5, "px"), slider("threshold", "Threshold", 2, 255, 15)],
  apply: (src, dst, v) => edgeAwareBlur(src, dst, num(v, "radius"), num(v, "threshold"), 1),
};
