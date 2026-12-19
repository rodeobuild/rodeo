// The sun's curves of a Sun Path study, all of them in one go: each curve is a day's sun (its declination and the solar
// hours it is wanted at), and the diagram needs the points where the sun is above the horizon on the sky's plan, plus the
// sun's altitude and azimuth at every pair (for the hour labels). The Rust in ../rust/src/sun_curves.rs (module 24, op 2401)
// does every pair in one call; sunCurvesTs is the TypeScript it answers to the bit.

import { solarSkyMany } from "@rodeo.build/astro/astro";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { compass, pt } from "./draw.ts";
import { wasm } from "./wasm.ts";

/** How the sky is laid on the plan: the zenith at the centre and the horizon the outer circle, by this projection. */
export type SunProjection = "stereographic" | "equidistant" | "orthographic";

/** One curve: the (declination, solar hour) pairs of a day's sun, in the order they are drawn. */
export interface SunCurve {
  readonly decs: readonly number[];
  readonly hours: readonly number[];
}

/** For each curve: its points above the horizon, and the altitude and azimuth at every pair (above or not). */
export interface SunCurves {
  readonly points: Pt[][];
  readonly sky: { altitude: number; azimuth: number }[][];
}

const CODE: Record<SunProjection, number> = { stereographic: 0, equidistant: 1, orthographic: 2 };

/** How far from the centre an altitude falls, as a fraction of the horizon's radius. */
function radial(projection: SunProjection, altitude: number): number {
  const a = Math.max(0, Math.min(90, altitude));
  if (projection === "equidistant") return (90 - a) / 90;
  if (projection === "orthographic") return Math.cos((a * Math.PI) / 180);
  return Math.tan((((90 - a) / 2) * Math.PI) / 180);
}

/**
 * The sun's curves on a sky of radius `radius` (mm on paper), turned `north` degrees, at `latitude`, one call for all
 * of them (module 24, op 2401); the TypeScript until site.wasm is in use.
 */
export function sunCurves(projection: SunProjection, radius: number, north: number, latitude: number, curves: readonly SunCurve[]): SunCurves {
  const total = curves.reduce((n, c) => n + c.decs.length, 0);
  const decs = new Float64Array(total);
  const hours = new Float64Array(total);
  const counts = new Float64Array(curves.length);
  let j = 0;
  curves.forEach((c, i) => {
    counts[i] = c.decs.length;
    for (let k = 0; k < c.decs.length; k++, j++) {
      decs[j] = c.decs[k]!;
      hours[j] = c.hours[k]!;
    }
  });
  const out = wasm.call(2401, [CODE[projection], radius, north, latitude, decs, hours, counts]);
  if (out === NO_WASM) return sunCurvesTs(projection, radius, north, latitude, curves);
  const [xy, inside, alt, az] = out as [Float64Array, Float64Array, Float64Array, Float64Array];
  let q = 0;
  let p = 0;
  return {
    points: curves.map((_, i) => {
      const n = inside[i]!;
      const out: Pt[] = [];
      for (let m = 0; m < n; m++, q++) out.push(pt(xy[2 * q]!, xy[2 * q + 1]!));
      return out;
    }),
    sky: curves.map((c) => {
      const out: { altitude: number; azimuth: number }[] = [];
      for (let k = 0; k < c.decs.length; k++, p++) out.push({ altitude: alt[p]!, azimuth: az[p]! });
      return out;
    }),
  };
}

/** sunCurves in TypeScript: solarSkyMany over every pair, then the points above the horizon. */
export function sunCurvesTs(projection: SunProjection, radius: number, north: number, latitude: number, curves: readonly SunCurve[]): SunCurves {
  const decs: number[] = [];
  const hours: number[] = [];
  for (const c of curves) {
    decs.push(...c.decs);
    hours.push(...c.hours);
  }
  const sky = solarSkyMany(decs, hours, latitude);
  const centre = pt(0, 0);
  let j = 0;
  const points = curves.map((c) => {
    const out: Pt[] = [];
    for (let k = 0; k < c.decs.length; k++, j++) {
      const s = sky[j]!;
      if (s.altitude >= 0) out.push(compass(centre, radius * radial(projection, s.altitude), s.azimuth, north));
    }
    return out;
  });
  let m = 0;
  const skyOut = curves.map((c) => {
    const out: { altitude: number; azimuth: number }[] = [];
    for (let k = 0; k < c.decs.length; k++, m++) out.push({ altitude: sky[m]!.altitude, azimuth: sky[m]!.azimuth });
    return out;
  });
  return { points, sky: skyOut };
}
