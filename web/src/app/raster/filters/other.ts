// Filter › Other: Custom…, High Pass…, HSB/HSL, Maximum…, Minimum… and Offset…. Maximum and Minimum
// use a van Herk sliding window (cost does not grow with the radius for square shapes); round
// shapes run one such pass per row of the disc. The whole-picture loops are in
// @rodeo.build/raster/filters/other (the module, else its TypeScript).

import type { CommandSpec, Param } from "../run.ts";
import { num, pick } from "@rodeo.build/raster/filters/convolve";
import { customPass, hsbPass, morphPass, offsetPass, highPassPass } from "@rodeo.build/raster/filters/other";
import { choice, slider } from "./params.ts";

/** The 5×5 grid of a Custom filter, row by row, with the centre weight 1 (an unchanged picture). */
const IDENTITY_GRID: number[] = Array.from({ length: 25 }, (_, i) => (i === 12 ? 1 : 0));

/** Puts a 5×5 grid of number boxes into the dialog; `set` gets a copy of the grid after each change. */
function mountGrid(el: HTMLElement, value: unknown, set: (v: unknown) => void): () => void {
  const cells = Array.isArray(value) && value.length === 25 ? (value as number[]).slice() : IDENTITY_GRID.slice();
  el.style.display = "grid";
  el.style.gridTemplateColumns = "repeat(5, 4.2em)";
  el.style.gap = "3px";
  for (let i = 0; i < 25; i++) {
    const box = document.createElement("input");
    box.type = "number";
    box.min = "-999";
    box.max = "999";
    box.step = "1";
    box.className = "menu-dialog-input";
    box.value = String(cells[i]);
    box.addEventListener("change", () => {
      const n = Number.parseFloat(box.value);
      cells[i] = Number.isFinite(n) ? Math.min(999, Math.max(-999, n)) : cells[i];
      box.value = String(cells[i]);
      set(cells.slice());
    });
    el.append(box);
  }
  return () => {};
}

/** Custom…: a 5×5 convolution with weights of your own, divided by Scale and then offset. */
export const customSpec: CommandSpec = {
  title: "Custom",
  params: [
    { kind: "custom", id: "grid", value: IDENTITY_GRID.slice(), mount: mountGrid } satisfies Param,
    slider("scale", "Scale", 1, 9999, 1),
    slider("offset", "Offset", -9999, 9999, 0),
  ],
  apply: (src, dst, v) => {
    const grid = Array.isArray(v.grid) && v.grid.length === 25 ? (v.grid as number[]) : IDENTITY_GRID;
    customPass(src, dst, grid, num(v, "scale"), num(v, "offset"));
  },
};

/** High Pass…: the detail only, on mid grey (the picture minus its blur, plus 128). */
export const highPassSpec: CommandSpec = {
  title: "High Pass",
  params: [slider("radius", "Radius", 0.1, 1000, 10, "px", 0.1)],
  apply: (src, dst, v) => highPassPass(src, dst, num(v, "radius")),
};

/** HSB/HSL: the picture's hue, saturation and brightness (or lightness) put into its red, green and blue. */
export const hsbSpec: CommandSpec = {
  title: "HSB/HSL",
  params: [choice("input", "Input Mode", "RGB Color", ["RGB Color"]), choice("order", "Row Order", "HSB", ["HSB", "HSL"])],
  apply: (src, dst, v) => hsbPass(src, dst, pick(v, "order") === "hsl"),
};

/** Maximum…: each pixel takes the brightest of the neighbourhood, so dark dots shrink and light ones grow. */
export const maximumSpec: CommandSpec = {
  title: "Maximum",
  params: [slider("radius", "Radius", 1, 500, 1, "px"), choice("preserve", "Preserve", "Squareness", ["Squareness", "Roundness"])],
  apply: (src, dst, v) => morphPass(src, dst, Math.round(num(v, "radius")), true, pick(v, "preserve") === "roundness"),
};

/** Minimum…: each pixel takes the darkest of the neighbourhood. */
export const minimumSpec: CommandSpec = {
  title: "Minimum",
  params: [slider("radius", "Radius", 1, 500, 1, "px"), choice("preserve", "Preserve", "Squareness", ["Squareness", "Roundness"])],
  apply: (src, dst, v) => morphPass(src, dst, Math.round(num(v, "radius")), false, pick(v, "preserve") === "roundness"),
};

/** Offset…: the picture moved by a whole number of pixels, its edges wrapping, repeating or left clear. */
export const offsetSpec: CommandSpec = {
  title: "Offset",
  params: [
    slider("dx", "Horizontal", -30000, 30000, 0, "px"),
    slider("dy", "Vertical", -30000, 30000, 0, "px"),
    choice("undefined", "Undefined Areas", "Repeat Edge Pixels", ["Set to Transparent", "Repeat Edge Pixels", "Wrap Around"]),
  ],
  apply: (src, dst, v) => {
    const modes: Record<string, number> = { "set-to-transparent": 0, "repeat-edge-pixels": 1, "wrap-around": 2 };
    offsetPass(src, dst, Math.round(num(v, "dx")), Math.round(num(v, "dy")), modes[pick(v, "undefined")] ?? 0);
  },
};
