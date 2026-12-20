// The shadow plan's hours-of-sun grid, moved from kinds/shadowPlan.ts: the cut of the study's grid to where the sun
// reaches an hour or more (or the plan stands), and each cut cell's hours of sun, its 3 x 3 neighbours' counts evened out.
// hoursCut routes to site.wasm (module 27, op 2703, ../rust/src/shadow_grid.rs), one call a diagram; hoursCutTs is its
// TypeScript body, which the module answers to the bit. With no cell reached the cut is empty (no cells) in both.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The cut's bounds in the grid (inclusive), its cells' hours of sun, and whether the plan stands on each. */
export interface HoursCut {
  readonly i0: number;
  readonly j0: number;
  readonly i1: number;
  readonly j1: number;
  readonly hours: Float32Array;
  readonly built: Uint8Array;
}

/** The hours-of-sun cut of a w x h grid: lit (the sun's count per cell), plan (1 where the solids stand). One call a diagram. */
export function hoursCut(w: number, h: number, lit: Uint16Array, plan: Uint8Array, sunCount: number, perHour: number): HoursCut {
  const out = wasm.call(2703, [w, h, sunCount, perHour, lit, plan]);
  if (out === NO_WASM) return hoursCutTs(w, h, lit, plan, sunCount, perHour);
  return out as HoursCut;
}

/** hoursCut in TypeScript: the study's own scan of the grid, and the 3 x 3 smoothing over the cut. */
export function hoursCutTs(w: number, h: number, lit: Uint16Array, plan: Uint8Array, sunCount: number, perHour: number): HoursCut {
  let [i0, j0, i1, j1] = [w, h, -1, -1];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (lit[j * w + i] > sunCount - perHour && !plan[j * w + i]) continue;
      i0 = Math.min(i0, i);
      j0 = Math.min(j0, j);
      i1 = Math.max(i1, i);
      j1 = Math.max(j1, j);
    }
  }
  if (i1 < 0) return { i0: 0, j0: 0, i1: -1, j1: -1, hours: new Float32Array(0), built: new Uint8Array(0) };
  const pad = Math.round(Math.max(i1 - i0, j1 - j0) * 0.06) + 2;
  [i0, j0, i1, j1] = [Math.max(0, i0 - pad), Math.max(0, j0 - pad), Math.min(w - 1, i1 + pad), Math.min(h - 1, j1 + pad)];
  const cw = i1 - i0 + 1;
  const ch = j1 - j0 + 1;
  const hours = new Float32Array(cw * ch);
  const built = new Uint8Array(cw * ch);
  for (let j = 0; j < ch; j++) {
    for (let i = 0; i < cw; i++) {
      let sum = 0;
      let n = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const [x, y] = [i0 + i + di, j0 + j + dj];
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          sum += lit[y * w + x];
          n++;
        }
      }
      hours[j * cw + i] = sum / n / perHour;
      built[j * cw + i] = plan[(j0 + j) * w + i0 + i];
    }
  }
  return { i0, j0, i1, j1, hours, built };
}
