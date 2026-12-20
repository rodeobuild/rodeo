// The wind rose's geometry, moved from kinds/windRose.ts: the shares as percentages with their strong parts, the nice
// scale and its rings, the gap where the labels go, the prevailing direction, and each petal as a light polygon and a dark
// sector. roseGeometry routes to site.wasm (module 31, op 3101, ../../rust/src/wind_rose.rs), one call a frame; roseGeometryTs
// is its TypeScript body, which the module answers to the bit. Labels, pens, fills, the arrow and the words stay in the
// editor's file.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { arcPointsTs } from "../draw.ts";
import { sectorTs } from "../kit.ts";
import { wasm } from "../wasm.ts";

/** A petal's two parts, each a polygon's points, or null where the petal has none to draw. */
export interface RosePetal {
  /** the light part, from the centre out to (share - strong): the centre first, then an arc */
  readonly light: readonly Pt[] | null;
  /** the darker strong part beyond it, a sector of the annulus */
  readonly dark: readonly Pt[] | null;
}

export interface RoseGeometry {
  /** each direction's share as a percentage of the sum */
  readonly share: readonly number[];
  /** each direction's strong part as a percentage, never more than its share */
  readonly strong: readonly number[];
  /** the outer ring's percentage: the smallest round one at or above the largest share */
  readonly scaleMax: number;
  /** the direction the wind blows from most (the first largest), or -1 */
  readonly top: number;
  /** the gap between two petals where the ring labels go, and its bearing in degrees clockwise from north */
  readonly gapK: number;
  readonly gapBearing: number;
  /** the percentage rings (only drawn when the editor asks) and their radii */
  readonly rings: readonly number[];
  readonly ringRadii: readonly number[];
  readonly petals: readonly RosePetal[];
}

const NICE_MAX = [5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 80, 100];

/** The shares as percentages of their sum, and each strong part as a percentage too, never more than its share. */
export function percentsOf(shares: readonly number[], strong: readonly number[]): { share: number[]; strong: number[] } {
  const sum = shares.reduce((a, b) => a + b, 0);
  const share = shares.map((s) => (100 * s) / sum);
  return { share, strong: share.map((p, i) => Math.min(p, (100 * (strong[i] ?? 0)) / sum)) };
}

/** The smallest round percentage at or above `largest`: the rose's outer ring. */
export function niceMax(largest: number): number {
  const need = Math.max(0, largest);
  return NICE_MAX.find((n) => n >= need) ?? Math.ceil(need / 10) * 10;
}

/** The index of the direction the wind blows from most. */
export function prevailingIndex(shares: readonly number[]): number {
  return shares.indexOf(Math.max(...shares));
}

/** The rose's geometry in TypeScript: the same values as the module's answer. */
export function roseGeometryTs(shares: readonly number[], strong: readonly number[], R: number, north: number): RoseGeometry {
  const n = shares.length;
  const slot = 360 / n;
  const span = 0.8 * slot;
  const { share, strong: strongP } = percentsOf(shares, strong);
  const scaleMax = niceMax(Math.max(...share));
  const rOf = (p: number): number => (R * p) / scaleMax;
  const top = prevailingIndex(share);

  let gapK = 0;
  let gapSum = Infinity;
  for (let k = 0; k < n; k++) {
    const s = share[k]! + share[(k + 1) % n]!;
    if (s < gapSum) {
      gapSum = s;
      gapK = k;
    }
  }
  const gapBearing = (gapK + 0.5) * slot;

  const step = scaleMax <= 25 ? 5 : scaleMax <= 50 ? 10 : 20;
  if (scaleMax / step > 1e6) throw new RangeError("the rings are too many");
  const rings: number[] = [];
  for (let p = step; p < scaleMax; p += step) rings.push(p);
  rings.push(scaleMax);

  const c: Pt = { x: 0, y: 0 };
  const petals: RosePetal[] = share.map((s, i) => {
    if (!(s > 0)) return { light: null, dark: null };
    const a0 = 90 - i * slot + north - span / 2;
    const rIn = rOf(s - strongP[i]!);
    const rOut = rOf(s);
    return {
      light: rIn > 0.05 ? [c, ...arcPointsTs(c, rIn, a0, span, 2)] : null,
      dark: rOut - rIn > 0.05 ? sectorTs(c, rIn, rOut, a0, span) : null,
    };
  });

  return { share, strong: strongP, scaleMax, top, gapK, gapBearing, rings, ringRadii: rings.map(rOf), petals };
}

/** The rose's geometry: site.wasm's answer (module 31, op 3101), or roseGeometryTs when the module is not in. */
export function roseGeometry(shares: readonly number[], strong: readonly number[], R: number, north: number): RoseGeometry {
  const out = wasm.call(3101, [R, north, Float64Array.from(shares), Float64Array.from(strong)]);
  if (out === NO_WASM) return roseGeometryTs(shares, strong, R, north);
  return decodeRose(out as Float64Array);
}

/** The module's answer, decoded (see wind_rose.rs for the layout). */
export function decodeRose(f: Float64Array): RoseGeometry {
  let at = 0;
  const scaleMax = f[at++]!;
  const top = f[at++]!;
  const gapK = f[at++]!;
  const gapBearing = f[at++]!;
  const n = f[at++]!;
  const m = f[at++]!;
  const rings = Array.from(f.subarray(at, at + m));
  at += m;
  const ringRadii = Array.from(f.subarray(at, at + m));
  at += m;
  const share = Array.from(f.subarray(at, at + n));
  at += n;
  const strong = Array.from(f.subarray(at, at + n));
  at += n;
  const pts = (count: number): Pt[] => {
    const out: Pt[] = [];
    for (let k = 0; k < count; k++) out.push({ x: f[at++]!, y: f[at++]! });
    return out;
  };
  const petals: RosePetal[] = [];
  for (let i = 0; i < n; i++) {
    const hasLight = f[at++] === 1;
    const lightCount = f[at++]!;
    const hasDark = f[at++] === 1;
    const darkCount = f[at++]!;
    const light = hasLight ? pts(lightCount) : null;
    const dark = hasDark ? pts(darkCount) : null;
    petals.push({ light, dark });
  }
  return { share, strong, scaleMax, top, gapK, gapBearing, rings, ringRadii, petals };
}
