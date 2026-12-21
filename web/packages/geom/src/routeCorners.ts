// The walkthrough route's corners (movie.ts's selectedRoute: the keyframes where the route turns), in geom.wasm (module 70,
// op 7000, rust/src/route_corners.rs) once the program hands the module over, and in TypeScript (cornersTs) until then.
// The input is the limit in degrees, then the route's points as x, y pairs; the answer is the indices of the corners.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const CORNERS_OP = 7000;

/** The indices of the route's interior points that turn more than `limitDeg` degrees (see the header). */
export function routeCorners(limitDeg: number, flat: Float64Array): Float64Array {
  const input = new Float64Array(flat.length + 1);
  input[0] = limitDeg;
  input.set(flat, 1);
  const out = wasm.call(CORNERS_OP, input);
  return out !== NO_WASM ? (out as Float64Array) : cornersTs(limitDeg, flat);
}

/** The TypeScript body of routeCorners (movie.ts's corner test, as it was). */
export function cornersTs(limitDeg: number, flat: Float64Array): Float64Array {
  const n = flat.length >> 1;
  const deg = (r: number): number => (r * 180) / Math.PI;
  const out: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const px = flat[2 * i];
    const py = flat[2 * i + 1];
    const a = Math.atan2(py - flat[2 * i - 1], px - flat[2 * i - 2]);
    const b = Math.atan2(flat[2 * i + 3] - py, flat[2 * i + 2] - px);
    const turn = Math.abs(deg(Math.atan2(Math.sin(b - a), Math.cos(b - a))));
    if (turn > limitDeg) out.push(i);
  }
  return Float64Array.from(out);
}
