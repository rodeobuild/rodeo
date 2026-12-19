// Measuring along a path, for Duplicate Along Path: a point and the path's direction
// at any distance from its start, and the distances copies go to. Pure: no DOM, no
// store. Paths are read as cutting.ts reads them; lengths are document units.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import type { CutPath } from "./cutting.ts";
import { degToRad, dist } from "./geom.ts";
import { flatPts } from "./flatPoints.ts";
import { wasm } from "./wasm.ts";

/** Where a distance along a path lands, and the path's direction there (degrees from +x). */
export interface Spot {
  readonly p: Pt;
  readonly angle: number;
}

/** A path measured along its length. */
export interface Walk {
  readonly length: number;
  readonly closed: boolean;
  at(d: number): Spot;
  /** `at` for each distance of a list, in order: one call to the module, not one a distance */
  atMany(ds: readonly number[]): Spot[];
}

/** The spots of a flat [x, y, angle, …] answer of the module. */
function spotsOfFlat(flat: Float64Array): Spot[] {
  const out: Spot[] = new Array(flat.length / 3);
  for (let k = 0; k < out.length; k++) out[k] = { p: { x: flat[3 * k]!, y: flat[3 * k + 1]! }, angle: flat[3 * k + 2]! };
  return out;
}

/** The distance from the start to each point of `pts` (the module, op 1251, or the TypeScript loop). */
function endsOf(pts: readonly Pt[]): number[] {
  if (pts.length > 0 && pts.every(Boolean)) {
    const flat = wasm.call(1251, [flatPts(pts)]);
    if (flat !== NO_WASM) return Array.from(flat as Float64Array);
  }
  const ends = [0];
  for (let i = 1; i < pts.length; i++) ends.push(ends[i - 1] + dist(pts[i - 1], pts[i]));
  return ends;
}

export function walkOf(path: CutPath): Walk {
  if (path.kind === "arc") {
    const r = path.radius;
    const sign = Math.sign(path.sweep);
    const at = (d: number): Spot => {
      const deg = path.start + (sign * d * 180) / (Math.PI * r);
      const a = degToRad(deg);
      return { p: { x: path.centre.x + r * Math.cos(a), y: path.centre.y + r * Math.sin(a) }, angle: deg + sign * 90 };
    };
    return {
      length: (Math.abs(path.sweep) * Math.PI * r) / 180,
      closed: path.closed,
      at,
      atMany: (ds) => {
        // routed to the module (op 1253): the centre, radius, start and sign, then the distances
        const out = wasm.call(1253, [Float64Array.of(path.start, r, path.centre.x, path.centre.y, sign), Float64Array.from(ds)]);
        return out === NO_WASM ? ds.map(at) : spotsOfFlat(out as Float64Array);
      },
    };
  }
  const pts = path.closed ? [...path.pts, path.pts[0]] : path.pts;
  const ends = endsOf(pts);
  const length = ends[ends.length - 1];
  const at = (d: number): Spot => {
    let i = 1;
    while (i < pts.length - 1 && ends[i] < d) i++;
    // a zero-length piece takes its direction from the next piece that has one
    let j = i;
    while (j < pts.length - 1 && dist(pts[j - 1], pts[j]) === 0) j++;
    const a = pts[i - 1];
    const b = pts[i];
    const span = ends[i] - ends[i - 1];
    const t = span > 0 ? Math.min(1, Math.max(0, (d - ends[i - 1]) / span)) : 0;
    const dir = Math.atan2(pts[j].y - pts[j - 1].y, pts[j].x - pts[j - 1].x);
    return { p: { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }, angle: (dir * 180) / Math.PI };
  };
  return {
    length,
    closed: path.closed,
    at,
    atMany: (ds) => {
      // a path of fewer than two points has no piece to walk: the TypeScript body says what that gives
      if (pts.length < 2) return ds.map(at);
      // routed to the module (op 1252): the points, their distances and the distances asked for
      const out = wasm.call(1252, [flatPts(pts), Float64Array.from(ends), Float64Array.from(ds)]);
      return out === NO_WASM ? ds.map(at) : spotsOfFlat(out as Float64Array);
    },
  };
}

/** How the copies are spaced. */
export interface Spacing {
  readonly by: "number" | "distance";
  /** the number of copies, or the distance between them (mm) */
  readonly value: number;
  /** where the first copy goes, as a distance from the path's start (mm) */
  readonly offset: number;
}

/**
 * The distances along the path the copies go to. Routed to the module (op 1254), except a distance that is not above
 * 0, which the TypeScript body loops on for ever.
 */
export function spotsAlong(length: number, closed: boolean, s: Spacing): number[] {
  const out = wasm.call(1254, [length, Boolean(closed), s.by === "number", s.value, s.offset]);
  return out !== NO_WASM ? (out as number[]) : spotsAlongTs(length, closed, s);
}

/** spotsAlong's TypeScript body. */
export function spotsAlongTs(length: number, closed: boolean, s: Spacing): number[] {
  const out: number[] = [];
  if (s.by === "number") {
    const n = Math.round(s.value);
    if (closed) for (let i = 0; i < n; i++) out.push((s.offset + (i * length) / n) % length);
    else if (n === 1) out.push(s.offset);
    else for (let i = 0; i < n; i++) out.push(s.offset + (i * (length - s.offset)) / (n - 1));
    return out;
  }
  // a spacing not above 0 (or not a number) would step for ever: the one spot at the offset
  if (!(s.value > 0)) return [closed ? s.offset % length : s.offset];
  // a closed path goes round once, stopping short of the first spot again (which it always has)
  const end = closed ? s.offset + length - s.value / 2 : length + 1e-9;
  for (let d = s.offset; d <= end || out.length === 0; d += s.value) out.push(closed ? d % length : d);
  return out;
}
