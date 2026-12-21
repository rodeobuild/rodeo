// Filter › Stylize: Diffuse…, Emboss…, Find Edges, Oil Paint…, Solarize, Tiles…, Trace Contour… and
// Wind…. Each is a look rather than a measured effect: Oil Paint is a Kuwahara filter with a
// lighting pass, Wind draws streaks from the edges, and the others are a few neighbour lookups.
// The whole-picture loops are in @rodeo.build/raster/filters/stylize (the module, else its TypeScript).

import { background, foreground } from "../colors.ts";
import type { CommandSpec } from "../run.ts";
import { flag, num, pick } from "@rodeo.build/raster/filters/convolve";
import {
  diffusePass,
  embossPass,
  findEdgesPass,
  oilPaintPass,
  solarizePass,
  TILE_FILL,
  tilesPass,
  traceContourPass,
  windPass,
} from "@rodeo.build/raster/filters/stylize";
import type { Raster } from "@rodeo.build/raster/types";
import { check, choice, slider } from "./params.ts";

/** Diffuse…: each pixel takes the colour of a random neighbour (Darken/Lighten Only take the darker/brighter of four). */
export const diffuseSpec: CommandSpec = {
  title: "Diffuse",
  params: [choice("mode", "Mode", "Normal", ["Normal", "Darken Only", "Lighten Only", "Anisotropic"])],
  apply: (src, dst, v) => {
    const modes: Record<string, number> = { normal: 0, "darken-only": 1, "lighten-only": 2, anisotropic: 3 };
    diffusePass(src, dst, modes[pick(v, "mode")] ?? 0);
  },
};

/** Emboss…: a grey relief of the picture's brightness, lit from `angle`. */
export const embossSpec: CommandSpec = {
  title: "Emboss",
  params: [slider("angle", "Angle", -180, 180, 135, "°"), slider("height", "Height", 1, 100, 3, "px"), slider("amount", "Amount", 1, 500, 100, "%")],
  apply: (src, dst, v) => embossPass(src, dst, num(v, "angle"), num(v, "height"), num(v, "amount")),
};

/** Find Edges: the Sobel edges of each colour, dark on white (a flat picture is white). */
export function findEdges(src: Raster, dst: Raster): void {
  findEdgesPass(src, dst);
}

/** Oil Paint…: a Kuwahara smoothing (each pixel takes the calmest of four quadrants round it), with a light from `angle`. */
export const oilPaintSpec: CommandSpec = {
  title: "Oil Paint",
  params: [
    slider("stylization", "Stylization", 0.1, 10, 5, "", 0.1),
    slider("cleanliness", "Cleanliness", 0, 10, 5, "", 0.1),
    slider("scale", "Scale", 0.1, 10, 1, "", 0.1),
    slider("bristle", "Bristle Detail", 0, 10, 5, "", 0.1),
    check("lighting", "Lighting", true),
    slider("angle", "Angle", -180, 180, -60, "°"),
    slider("shine", "Shine", 0, 10, 1, "", 0.1),
  ],
  apply: (src, dst, v) =>
    oilPaintPass(src, dst, {
      stylization: num(v, "stylization"),
      cleanliness: num(v, "cleanliness"),
      scale: num(v, "scale"),
      bristle: num(v, "bristle"),
      lighting: flag(v, "lighting"),
      angle: num(v, "angle"),
      shine: num(v, "shine"),
    }),
};

/** Solarize: each colour above half brightness is inverted. */
export function solarize(src: Raster, dst: Raster): void {
  solarizePass(src, dst);
}

/** Tiles…: the picture cut into tiles, each shifted a little at random; the gaps get the fill. */
export const tilesSpec: CommandSpec = {
  title: "Tiles",
  params: [
    slider("tiles", "Number Of Tiles", 1, 99, 10),
    slider("offset", "Maximum Offset", 1, 99, 10, "%"),
    choice("fill", "Fill Empty Area With", "Background Color", ["Background Color", "Foreground Color", "Inverse Image", "Unaltered Image"]),
  ],
  apply: (src, dst, v) => {
    const fills: Record<string, number> = {
      "background-color": TILE_FILL.background,
      "foreground-color": TILE_FILL.foreground,
      "inverse-image": TILE_FILL.inverse,
      "unaltered-image": TILE_FILL.unaltered,
    };
    tilesPass(src, dst, Math.round(num(v, "tiles")), num(v, "offset"), fills[pick(v, "fill")] ?? TILE_FILL.unaltered, foreground(), background());
  },
};

/** Trace Contour…: black lines where the brightness crosses Level, within the Edge Lower and Upper range. */
export const traceContourSpec: CommandSpec = {
  title: "Trace Contour",
  params: [slider("level", "Level", 0, 255, 128), slider("lower", "Edge Lower", 0, 255, 0), slider("upper", "Edge Upper", 0, 255, 255)],
  apply: (src, dst, v) => traceContourPass(src, dst, num(v, "level"), num(v, "lower"), num(v, "upper")),
};

/** Wind…: short streaks run out from each edge, to the left or right, as wind would smear it. */
export const windSpec: CommandSpec = {
  title: "Wind",
  params: [choice("method", "Method", "Wind", ["Wind", "Blast", "Stagger"]), choice("direction", "Direction", "From the Right", ["From the Right", "From the Left"])],
  apply: (src, dst, v) => {
    const methods: Record<string, number> = { wind: 0, blast: 1, stagger: 2 };
    windPass(src, dst, methods[pick(v, "method")] ?? 0, pick(v, "direction") === "from-the-left" ? 1 : -1);
  },
};
