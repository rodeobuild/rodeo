// The Moon Path's sky mapping, moved from kinds/moonPath.ts: each altitude and azimuth of the sky on the place's
// stereographic dome, as the point on the drawing (the zenith at the centre, the horizon at the radius R, north turned by
// `north`). planeOf maps a whole list in one call to site.wasm (module 37, op 3701, ../../rust/src/moon_dome.rs);
// domePlanarTs is the body it answers to the bit. The moon's nights and the sun's track come from moonTrack (module 26),
// the hour marks' and the words' placement stay in the editor's kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { compass, pt } from "../draw.ts";
import { wasm } from "../wasm.ts";

/** The moon's altitude from the place's stereographic dome: the zenith at the centre, the horizon at 1. */
export function radial(altitude: number): number {
  const a = Math.max(0, Math.min(90, altitude));
  return Math.tan((((90 - a) / 2) * Math.PI) / 180);
}

/** A sky point: its altitude and azimuth (degrees). */
export interface SkyAngle {
  readonly altitude: number;
  readonly azimuth: number;
}

/** The planar points of a list of sky points in TypeScript: the same values as the module's answer. */
export function domePlanarTs(R: number, north: number, points: readonly SkyAngle[]): Pt[] {
  const c = pt(0, 0);
  return points.map((p) => compass(c, R * radial(p.altitude), p.azimuth, north));
}

/** The planar points of a list of sky points: one call of site.wasm's module 37, or domePlanarTs when the module is not in. */
export function planeOf(R: number, north: number, points: readonly SkyAngle[]): Pt[] {
  const flat = new Float64Array(2 + 2 * points.length);
  flat[0] = R;
  flat[1] = north;
  points.forEach((p, i) => {
    flat[2 + 2 * i] = p.altitude;
    flat[3 + 2 * i] = p.azimuth;
  });
  const out = wasm.call(3701, [flat]);
  if (out === NO_WASM) return domePlanarTs(R, north, points);
  const f = out as Float64Array;
  const planar: Pt[] = [];
  for (let i = 0; i < points.length; i++) planar.push(pt(f[2 * i]!, f[2 * i + 1]!));
  return planar;
}
