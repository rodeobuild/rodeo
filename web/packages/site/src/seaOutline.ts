// The tide forces picture's sea, moved from kinds/tideForces.ts: the sea's radius at an angle and its outline round the
// Earth. seaOutline routes to site.wasm (module 27, op 2708, ../rust/src/sea_outline.rs), one call a picture; seaOutlineTs
// is its TypeScript body, which the module answers to the bit.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "./draw.ts";
import { wasm } from "./wasm.ts";

const RAD = Math.PI / 180;

/** How far the pulls raise the sea in the picture, as a share of the sea's mean radius: visible, and never into the Earth. */
export const EXAGGERATION = 0.34;
/** The Earth's radius as a share of the picture's size. */
export const EARTH = 0.085;
/** The Earth's radius as a share of the sea's mean radius: the sea's lowest point stays outside it. */
export const EARTH_OVER_SEA = 0.6;
export const SEA_POINTS = 72;

/** The sea's radius at angle `theta` (degrees) as a share of its mean radius: both pulls, exaggerated. */
export function seaFactor(M: number, S: number, a: number, theta: number): number {
  const m = M / (M + S);
  const s = S / (M + S);
  return 1 + EXAGGERATION * (m * Math.cos(2 * (theta - a) * RAD) + s * Math.cos(2 * theta * RAD));
}

/** The sea's outline in paper mm about the Earth's centre, for a picture of `size`. One call a picture. */
export function seaOutline(M: number, S: number, a: number, size: number): Pt[] {
  const out = wasm.call(2708, [M, S, a, size]);
  if (out === NO_WASM) return seaOutlineTs(M, S, a, size);
  const xy = out as Float64Array;
  const pts: Pt[] = [];
  for (let i = 0; i < xy.length; i += 2) pts.push(pt(xy[i], xy[i + 1]));
  return pts;
}

/** seaOutline in TypeScript: the polar points of the sea's radius at each of the picture's angles. */
export function seaOutlineTs(M: number, S: number, a: number, size: number): Pt[] {
  const R = (EARTH * size) / EARTH_OVER_SEA;
  return Array.from({ length: SEA_POINTS }, (_, i) => {
    const t = (360 * i) / SEA_POINTS;
    const r = R * seaFactor(M, S, a, t);
    const rad = (t * Math.PI) / 180;
    return pt(0 + r * Math.cos(rad), 0 + r * Math.sin(rad));
  });
}
