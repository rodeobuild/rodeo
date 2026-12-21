// The Sun Path's own geometry, moved from kinds/sunPath.ts: every curve of the diagram (the sun's track at each declination and
// solar hour, on the sky's radius), the wash between the highest and lowest paths, the sky's grid (the altitude rings, the bearing
// spokes and ticks, and the compass and degree anchors), the hour names' anchors and the sun at the date and clock time.
// pathFrame routes it to site.wasm (module 47, op 4701, ../../rust/src/sun_path.rs), one call a frame; pathFrameTs is its
// TypeScript body, which the module answers to the bit. The words, the pens and the legend stay in the kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { solarSky } from "@rodeo.build/astro/astro";
import { pt } from "../draw.ts";
import { fastKept } from "../wasm.ts";

export type Projection = "stereographic" | "equidistant" | "orthographic";

/** A curve of the diagram: its (declination, solar hour) pairs, in the order they are drawn. */
export type CurvePairs = readonly (readonly [number, number])[];

export interface PathFrameInput {
  readonly projection: Projection;
  /** the sky's radius, mm on paper */
  readonly radius: number;
  readonly north: number;
  readonly latitude: number;
  readonly minor: boolean;
  /** whether the hour lines are drawn (their curves are the ones from hourFirst on, 17 of them, hours 4 to 20) */
  readonly hourLines: boolean;
  readonly hourFirst: number;
  readonly text: number;
  readonly small: number;
  /** the sun at the date and clock time, or null when it is not drawn */
  readonly sun: { readonly altitude: number; readonly azimuth: number } | null;
  readonly curves: readonly CurvePairs[];
}

export interface PathFrame {
  /** each curve's points above the horizon */
  readonly curves: Pt[][];
  /** the wash's outline round the horizon, or null when the highest path has two points or fewer */
  readonly wash: Pt[] | null;
  readonly rings: readonly { readonly altitude: number; readonly radius: number; readonly label: Pt }[];
  readonly spokes: readonly { readonly bearing: number; readonly major: boolean; readonly spoke: boolean; readonly end: Pt; readonly tickStart: Pt; readonly tickEnd: Pt }[];
  /** N, E, S and W at the compass label radius */
  readonly compass: readonly Pt[];
  readonly degrees: readonly { readonly bearing: number; readonly at: Pt }[];
  /** each hour's altitude and azimuth on its line's high end, and the anchor its name is set at */
  readonly hours: readonly { readonly altitude: number; readonly azimuth: number; readonly anchor: Pt }[];
  readonly sun: Pt;
}

const PROJECTION_CODE: Record<Projection, number> = { stereographic: 0, equidistant: 1, orthographic: 2 };

/** How far from the centre an altitude falls, as a fraction of the horizon's radius (sunPath's radial). */
function radial(projection: Projection, altitude: number): number {
  const a = Math.max(0, Math.min(90, altitude));
  if (projection === "equidistant") return (90 - a) / 90;
  if (projection === "orthographic") return Math.cos((a * Math.PI) / 180);
  return Math.tan((((90 - a) / 2) * Math.PI) / 180);
}

/** compass(c, r, bearing, north) about the origin: the bearing clockwise from north, turned by `north`. */
function compassOf(r: number, bearing: number, north: number): Pt {
  const t = ((90 - bearing + north) * Math.PI) / 180;
  return pt(0 + r * Math.cos(t), 0 + r * Math.sin(t));
}

/** The wash's arc: the points round the horizon from a to b the short way. */
function along(r: number, a: Pt, b: Pt): Pt[] {
  const t0 = Math.atan2(a.y, a.x);
  let dt = Math.atan2(b.y, b.x) - t0;
  if (dt > Math.PI) dt -= 2 * Math.PI;
  if (dt < -Math.PI) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / 0.06));
  return Array.from({ length: n - 1 }, (_, i) => pt(r * Math.cos(t0 + (dt * (i + 1)) / n), r * Math.sin(t0 + (dt * (i + 1)) / n)));
}

/** The TypeScript body: the same values as the module's answer. */
export function pathFrameTs(s: PathFrameInput): PathFrame {
  const R = s.radius;
  const north = s.north;
  const projection = s.projection;
  const sky = s.curves.map((pairs) => pairs.map(([dec, hour]) => solarSky(dec, hour, s.latitude)));
  const curves = s.curves.map((_, i) => {
    const out: Pt[] = [];
    s.curves[i]!.forEach((_p, k) => {
      const q = sky[i]![k]!;
      if (q.altitude >= 0) out.push(compassOf(R * radial(projection, q.altitude), q.azimuth, north));
    });
    return out;
  });

  const hi = curves[0] ?? [];
  const lo = curves[1] ?? [];
  let wash: Pt[] | null = null;
  if (hi.length > 2) {
    wash = lo.length > 2 ? [...hi, ...along(R, hi[hi.length - 1]!, lo[lo.length - 1]!), ...[...lo].reverse(), ...along(R, lo[0]!, hi[0]!)] : hi;
  }

  const rings: { altitude: number; radius: number; label: Pt }[] = [];
  for (let a = 10; a < 90; a += 10) {
    if (a % 30 !== 0 && !s.minor) continue;
    rings.push({ altitude: a, radius: R * radial(projection, a), label: compassOf(R * radial(projection, a), 0, north) });
  }
  const spokes: PathFrame["spokes"][number][] = [];
  for (let b = 0; b < 360; b += s.minor ? 10 : 45) {
    const major = b % 90 === 0;
    spokes.push({
      bearing: b,
      major,
      spoke: b % 30 === 0 || b % 45 === 0,
      end: compassOf(R, b, north),
      tickStart: compassOf(R, b, north),
      tickEnd: compassOf(R + (major ? 2 : 1.2), b, north),
    });
  }
  const compass = [0, 90, 180, 270].map((b) => compassOf(R + 2.6 + s.text * 0.7, b, north));
  const degrees: { bearing: number; at: Pt }[] = [];
  for (let b = 30; b < 360; b += 30) if (b % 90 !== 0) degrees.push({ bearing: b, at: compassOf(R + 2.2 + s.small * 0.8, b, north) });

  const hours: { altitude: number; azimuth: number; anchor: Pt }[] = [];
  for (let h = 4; h <= 20; h++) {
    if (!s.hourLines) {
      hours.push({ altitude: 0, azimuth: 0, anchor: pt(0, 0) });
      continue;
    }
    const top = sky[s.hourFirst + 17 + h - 4]?.[0];
    const altitude = top?.altitude ?? 0;
    const azimuth = top?.azimuth ?? 0;
    const p = compassOf(R * radial(projection, altitude), azimuth, north);
    const out = Math.hypot(p.x, p.y) || 1;
    hours.push({ altitude, azimuth, anchor: pt(p.x - (p.x / out) * s.small * 1.3, p.y - (p.y / out) * s.small * 1.3) });
  }
  const sunAt = s.sun ? compassOf(R * radial(projection, s.sun.altitude), s.sun.azimuth, north) : pt(0, 0);
  return { curves, wash, rings, spokes, compass, degrees, hours, sun: sunAt };
}

/** The sun path's geometry: site.wasm's answer (module 47, op 4701), or pathFrameTs when the module is not in. */
/** The input's numbers, written in order into one kept array (grown when a diagram has more): no array is made per call. */
let pathIn = new Float64Array(1024);
let pathN = 0;
function putPath(v: number): void {
  if (pathN === pathIn.length) {
    const grown = new Float64Array(pathN * 2);
    grown.set(pathIn);
    pathIn = grown;
  }
  pathIn[pathN++] = v;
}

export function pathFrame(s: PathFrameInput): PathFrame {
  pathN = 0;
  putPath(PROJECTION_CODE[s.projection]);
  putPath(s.radius);
  putPath(s.north);
  putPath(s.latitude);
  putPath(s.minor ? 1 : 0);
  putPath(s.hourLines ? 1 : 0);
  putPath(s.hourFirst);
  putPath(s.text);
  putPath(s.small);
  putPath(s.sun ? 1 : 0);
  putPath(s.sun?.altitude ?? 0);
  putPath(s.sun?.azimuth ?? 0);
  putPath(s.curves.length);
  for (const pairs of s.curves) {
    putPath(pairs.length);
    for (const [dec, hour] of pairs) {
      putPath(dec);
      putPath(hour);
    }
  }
  const out = fastKept(4701, pathIn.subarray(0, pathN));
  if (out === NO_WASM) return pathFrameTs(s);
  return decodePath(out, s);
}

/** The module's answer, decoded (see sun_path.rs for the layout): read by index, in the module's order. */
export function decodePath(f: Float64Array, s: PathFrameInput): PathFrame {
  let at = 0;
  const curves: Pt[][] = s.curves.map(() => {
    const n = f[at++]!;
    const out: Pt[] = [];
    for (let i = 0; i < n; i++, at += 2) out.push(pt(f[at]!, f[at + 1]!));
    return out;
  });
  let wash: Pt[] | null = null;
  const washN = f[at++]!;
  if (washN > 0) {
    wash = [];
    for (let i = 0; i < washN; i++, at += 2) wash.push(pt(f[at]!, f[at + 1]!));
  }
  const rings: { altitude: number; radius: number; label: Pt }[] = [];
  const ringN = f[at++]!;
  for (let i = 0; i < ringN; i++, at += 4) rings.push({ altitude: f[at]!, radius: f[at + 1]!, label: pt(f[at + 2]!, f[at + 3]!) });
  const spokes: PathFrame["spokes"][number][] = [];
  const spokeN = f[at++]!;
  for (let i = 0; i < spokeN; i++, at += 9) {
    spokes.push({
      bearing: f[at]!,
      major: f[at + 1] === 1,
      spoke: f[at + 2] === 1,
      end: pt(f[at + 3]!, f[at + 4]!),
      tickStart: pt(f[at + 5]!, f[at + 6]!),
      tickEnd: pt(f[at + 7]!, f[at + 8]!),
    });
  }
  const compass = [pt(f[at]!, f[at + 1]!), pt(f[at + 2]!, f[at + 3]!), pt(f[at + 4]!, f[at + 5]!), pt(f[at + 6]!, f[at + 7]!)];
  at += 8;
  const degrees: { bearing: number; at: Pt }[] = [];
  const degN = f[at++]!;
  for (let i = 0; i < degN; i++, at += 3) degrees.push({ bearing: f[at]!, at: pt(f[at + 1]!, f[at + 2]!) });
  const hours: { altitude: number; azimuth: number; anchor: Pt }[] = [];
  for (let i = 0; i < 17; i++, at += 4) hours.push({ altitude: f[at]!, azimuth: f[at + 1]!, anchor: pt(f[at + 2]!, f[at + 3]!) });
  const sun = pt(f[at]!, f[at + 1]!);
  return { curves, wash, rings, spokes, compass, degrees, hours, sun };
}
