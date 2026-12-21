// Filter › Pixelate: Color Halftone…, Crystallize…, Facet, Fragment, Mezzotint…, Mosaic… and
// Pointillize…. Each breaks the picture into cells, dots or flat blocks; the random ones use a
// hash of the cell so a run repeats exactly. The whole-picture loops are in
// @rodeo.build/raster/filters/pixelate (the module, else its TypeScript); Facet is the median.

import type { CommandSpec } from "../run.ts";
import { num, pick } from "@rodeo.build/raster/filters/convolve";
import { colorHalftonePass, crystallizePass, fragment, mezzotintPass, MEZZO_KIND, mosaicPass, pointillizePass } from "@rodeo.build/raster/filters/pixelate";
import { medianPicture } from "./noise.ts";
import type { Raster } from "@rodeo.build/raster/types";
import { background } from "../colors.ts";
import { choice, slider } from "./params.ts";

export { fragment };

/** Color Halftone…: four screens of cyan, magenta, yellow and black dots, on white paper. */
export const halftoneSpec: CommandSpec = {
  title: "Color Halftone",
  params: [
    slider("radius", "Max. Radius", 4, 127, 8, "px"),
    slider("a1", "Channel 1", 0, 360, 108, "°"),
    slider("a2", "Channel 2", 0, 360, 162, "°"),
    slider("a3", "Channel 3", 0, 360, 90, "°"),
    slider("a4", "Channel 4", 0, 360, 45, "°"),
  ],
  apply: (src, dst, v) =>
    colorHalftonePass(src, dst, num(v, "radius"), [num(v, "a1"), num(v, "a2"), num(v, "a3"), num(v, "a4")]),
};

/** Crystallize…: the picture cut into random polygons, each the colour of its seed point. */
export const crystallizeSpec: CommandSpec = {
  title: "Crystallize",
  params: [slider("cell", "Cell Size", 3, 300, 10, "")],
  apply: (src, dst, v) => crystallizePass(src, dst, num(v, "cell")),
};

/** Facet: each pixel takes the middle colour of its 3×3 neighbours, so areas go flat and faceted. */
export function facet(src: Raster, dst: Raster): void {
  dst.data.set(medianPicture(src, 1));
}

/** The kind and cell size of each Mezzotint type. */
const MEZZO: Record<string, { readonly kind: number; readonly size: number }> = {
  "fine-dots": { kind: MEZZO_KIND.dots, size: 2 },
  "medium-dots": { kind: MEZZO_KIND.dots, size: 4 },
  "grainy-dots": { kind: MEZZO_KIND.grain, size: 1 },
  "coarse-dots": { kind: MEZZO_KIND.dots, size: 8 },
  "short-lines": { kind: MEZZO_KIND.lines, size: 4 },
  "medium-lines": { kind: MEZZO_KIND.lines, size: 8 },
  "long-lines": { kind: MEZZO_KIND.lines, size: 16 },
  "short-strokes": { kind: MEZZO_KIND.strokes, size: 6 },
  "medium-strokes": { kind: MEZZO_KIND.strokes, size: 12 },
  "long-strokes": { kind: MEZZO_KIND.strokes, size: 24 },
};

/** Mezzotint…: the picture turned black and white with dots, lines or strokes as dark as it was. */
export const mezzotintSpec: CommandSpec = {
  title: "Mezzotint",
  params: [
    choice("type", "Type", "Medium Dots", [
      "Fine Dots",
      "Medium Dots",
      "Grainy Dots",
      "Coarse Dots",
      "Short Lines",
      "Medium Lines",
      "Long Lines",
      "Short Strokes",
      "Medium Strokes",
      "Long Strokes",
    ]),
  ],
  apply: (src, dst, v) => {
    const spec = MEZZO[pick(v, "type")] ?? MEZZO["medium-dots"];
    mezzotintPass(src, dst, spec.kind, spec.size);
  },
};

/** Mosaic…: square cells, each filled with the average colour of the picture under it. */
export const mosaicSpec: CommandSpec = {
  title: "Mosaic",
  params: [slider("cell", "Cell Size", 2, 200, 10, "")],
  apply: (src, dst, v) => mosaicPass(src, dst, Math.round(num(v, "cell"))),
};

/** Pointillize…: random dots of the picture's colour on the background colour. */
export const pointillizeSpec: CommandSpec = {
  title: "Pointillize",
  params: [slider("cell", "Cell Size", 3, 300, 5, "")],
  apply: (src, dst, v) => pointillizePass(src, dst, num(v, "cell"), background()),
};
