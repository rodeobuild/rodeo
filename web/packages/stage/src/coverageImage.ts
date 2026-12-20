// The light coverage map's picture (stage > lighting > Light Coverage Map, features/theatre/beam/coverageMap.ts): each
// cell's lux as a colour on the heat ramp, from the floor (clear) up to the most lux on the map. The editor puts the
// bytes on a canvas; this module makes them. Pure: no DOM.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** the colour ramp, from the floor (0, transparent) up to the most lux on the map (1) */
export const COVERAGE_RAMP: readonly { readonly at: number; readonly rgb: readonly [number, number, number] }[] = [
  { at: 0, rgb: [31, 59, 255] },
  { at: 0.35, rgb: [22, 179, 100] },
  { at: 0.7, rgb: [255, 214, 10] },
  { at: 1, rgb: [255, 59, 31] },
];
/** the share of the most lux over which the floor fades in, and the heat's opacity */
export const COVERAGE_FADE = 0.05;
export const COVERAGE_ALPHA = 0.7;

/**
 * The map's RGBA, four bytes a cell, row 0 first: lux (a Float32Array, one value a cell) against `top`, the most lux on the
 * map. One call to the module (rust/src/coverage_image.rs, op 306); the TypeScript body when there is no module.
 */
export function coverageRgba(lux: Float32Array, top: number): Uint8ClampedArray {
  const out = wasm.call(306, [lux, top]);
  if (out !== NO_WASM) {
    const b = out as Uint8Array;
    return new Uint8ClampedArray(b.buffer, b.byteOffset, b.length);
  }
  return coverageRgbaTs(lux, top);
}

/** coverageRgba's TypeScript body (the one that runs without stage.wasm). */
export function coverageRgbaTs(lux: Float32Array, top: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(lux.length * 4);
  for (let i = 0; i < lux.length; i++) {
    const t = top > 0 ? lux[i] / top : 0;
    const [r, g, b] = rampAt(t);
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = t > 0 ? Math.round(255 * COVERAGE_ALPHA * Math.min(1, t / COVERAGE_FADE)) : 0;
  }
  return out;
}

/** The ramp's colour at t, 0 to 1. */
function rampAt(t: number): [number, number, number] {
  for (let i = 1; i < COVERAGE_RAMP.length; i++) {
    const hi = COVERAGE_RAMP[i];
    if (t <= hi.at) {
      const lo = COVERAGE_RAMP[i - 1];
      const k = (t - lo.at) / (hi.at - lo.at);
      return [lo.rgb[0] + (hi.rgb[0] - lo.rgb[0]) * k, lo.rgb[1] + (hi.rgb[1] - lo.rgb[1]) * k, lo.rgb[2] + (hi.rgb[2] - lo.rgb[2]) * k];
    }
  }
  return [...COVERAGE_RAMP[COVERAGE_RAMP.length - 1].rgb];
}
