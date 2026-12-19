// The tide chart's series, moved from kinds/tideChart.ts: the plot's height range over the sampled heights, and the sample
// points on paper. heightRange routes to site.wasm (module 27, op 2706) and curveXY to op 2707 (../rust/src/tide_series.rs),
// one call each a diagram; heightRangeTs and curveXYTs are their TypeScript bodies, which the module answers to the bit.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The plot's measures: the paper box and the values it shows (kit.ts's Plot has these). */
export interface SeriesPlot {
  readonly x0: number;
  readonly x1: number;
  readonly xMin: number;
  readonly xMax: number;
  readonly y0: number;
  readonly y1: number;
  readonly yMin: number;
  readonly yMax: number;
}

/** The plot's height range: a round half metre outside the model's year-round extremes and the samples. One call a diagram. */
export function heightRange(meanLevel: number, springRange: number, heights: Float64Array): { readonly min: number; readonly max: number } {
  const out = wasm.call(2706, [meanLevel, springRange, heights]);
  if (out === NO_WASM) return heightRangeTs(meanLevel, springRange, heights);
  return out as { min: number; max: number };
}

/** heightRange in TypeScript. */
export function heightRangeTs(meanLevel: number, springRange: number, heights: Float64Array): { readonly min: number; readonly max: number } {
  let lo = meanLevel - 0.62 * springRange;
  let hi = meanLevel + 0.62 * springRange;
  for (let i = 0; i < heights.length; i++) {
    lo = Math.min(lo, heights[i]);
    hi = Math.max(hi, heights[i]);
  }
  return { min: Math.floor(lo * 2) / 2, max: Math.ceil(hi * 2) / 2 };
}

/** The sample points on paper, x then y for each sample (days and heights as the samples give them). One call a diagram. */
export function curveXY(days: Float64Array, heights: Float64Array, p: SeriesPlot): Float64Array {
  const out = wasm.call(2707, [days, heights, p.x0, p.x1, p.xMin, p.xMax, p.y0, p.y1, p.yMin, p.yMax]);
  if (out === NO_WASM) return curveXYTs(days, heights, p);
  return out as Float64Array;
}

/** curveXY in TypeScript: kit.ts's plot maps, applied to each sample. */
export function curveXYTs(days: Float64Array, heights: Float64Array, p: SeriesPlot): Float64Array {
  const xy = new Float64Array(2 * days.length);
  for (let i = 0; i < days.length; i++) {
    xy[2 * i] = p.x0 + ((days[i] - p.xMin) / (p.xMax - p.xMin)) * (p.x1 - p.x0);
    xy[2 * i + 1] = p.y0 + ((heights[i] - p.yMin) / (p.yMax - p.yMin)) * (p.y1 - p.y0);
  }
  return xy;
}
