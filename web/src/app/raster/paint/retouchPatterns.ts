// The patterns the Pattern Stamp Tool paints with, made in code from the foreground and background
// colours: Checkerboard, Stripes, Dots, Bricks and Noise, each a small tile that repeats. Pure.

import { newRaster, type Raster, type Rgb } from "@rodeo.build/raster/types";
import { hash01 } from "./retouchStamp.ts";

/** The pattern names the Pattern Stamp offers, in the menu's order. */
export const PATTERN_IDS = ["checker", "stripes", "dots", "bricks", "noise"] as const;

/** One of the patterns. */
export type PatternId = (typeof PATTERN_IDS)[number];

/**
 * A tile of `pattern` in `fg` and `bg`, one pixel per pixel of the tile (repeats in both directions).
 * Unknown names give the checkerboard.
 */
export function patternTile(pattern: string, fg: Rgb, bg: Rgb): Raster {
  const [w, h] = pattern === "bricks" ? [24, 24] : pattern === "dots" ? [12, 12] : [16, 16];
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let on: boolean;
      switch (pattern) {
        case "stripes":
          on = Math.floor(x / 4) % 2 === 0;
          break;
        case "dots": {
          const dx = x + 0.5 - 6;
          const dy = y + 0.5 - 6;
          on = dx * dx + dy * dy <= 9;
          break;
        }
        case "bricks": {
          const row = Math.floor(y / 12);
          const shift = row % 2 ? 12 : 0;
          const bx = (x + shift) % 24;
          on = y % 12 !== 0 && bx !== 0;
          break;
        }
        case "noise":
          on = hash01(x, y) > 0.5;
          break;
        default:
          on = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0;
      }
      const c = on ? fg : bg;
      r.data.set([c.r, c.g, c.b, 255], (y * w + x) * 4);
    }
  }
  return r;
}
