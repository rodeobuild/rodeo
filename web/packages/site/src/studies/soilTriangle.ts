// The soil texture triangle's geometry, moved from kinds/soilTriangle.ts: the USDA classes' outlines, their centres and widths,
// the grid's segments and tick marks, and the samples' points, with the texture rules and the shares a sample is given.
// soilFrame routes to site.wasm (module 34, op 3401, ../../rust/src/soil_triangle.rs), one call a frame; soilFrameTs is its
// TypeScript body, which the module answers to the bit. The labels, the colours, the legend and the words stay in the editor's
// file.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "../draw.ts";
import { wasm } from "../wasm.ts";

const SQRT3_2 = Math.sqrt(3) / 2;

/** A point of the triangle for a soil of `sand` and `clay` per cent (silt the rest), on a triangle `base` wide. */
export function plotOf(sand: number, clay: number, base = 1): Pt {
  const silt = 100 - sand - clay;
  return pt(base * ((silt + clay / 2) / 100), base * SQRT3_2 * (clay / 100));
}

export interface TextureClass {
  readonly name: string;
  /** the corners as [sand, clay] per cent */
  readonly corners: readonly (readonly [number, number])[];
}

export const CLASSES: readonly TextureClass[] = [
  { name: "Sand", corners: [[100, 0], [85, 0], [90, 10]] },
  { name: "Loamy sand", corners: [[85, 0], [70, 0], [85, 15], [90, 10]] },
  { name: "Sandy loam", corners: [[70, 0], [50, 0], [43, 7], [52, 7], [52, 20], [80, 20], [85, 15]] },
  { name: "Loam", corners: [[52, 7], [43, 7], [23, 27], [45, 27], [52, 20]] },
  { name: "Silt loam", corners: [[50, 0], [20, 0], [8, 12], [0, 12], [0, 27], [23, 27]] },
  { name: "Silt", corners: [[20, 0], [0, 0], [0, 12], [8, 12]] },
  { name: "Sandy clay loam", corners: [[80, 20], [52, 20], [45, 27], [45, 35], [65, 35]] },
  { name: "Clay loam", corners: [[45, 27], [20, 27], [20, 40], [45, 40]] },
  { name: "Silty clay loam", corners: [[20, 27], [0, 27], [0, 40], [20, 40]] },
  { name: "Sandy clay", corners: [[65, 35], [45, 35], [45, 55]] },
  { name: "Silty clay", corners: [[20, 40], [0, 40], [0, 60]] },
  { name: "Clay", corners: [[45, 40], [20, 40], [0, 60], [0, 100], [45, 55]] },
];

/** The USDA class of a soil of `sand` and `clay` per cent (silt is the rest), by the texture rules. */
export function classOf(sand: number, clay: number): string {
  const silt = 100 - sand - clay;
  if (silt + 1.5 * clay < 15) return "Sand";
  if (silt + 2 * clay < 30) return "Loamy sand";
  if ((clay >= 7 && clay < 20 && sand > 52 && silt + 2 * clay >= 30) || (clay < 7 && silt < 50 && silt + 2 * clay >= 30)) return "Sandy loam";
  if (clay >= 7 && clay < 27 && silt >= 28 && silt < 50 && sand <= 52) return "Loam";
  if ((silt >= 50 && clay >= 12 && clay < 27) || (silt >= 50 && silt < 80 && clay < 12)) return "Silt loam";
  if (silt >= 80 && clay < 12) return "Silt";
  if (clay >= 20 && clay < 35 && silt < 28 && sand > 45) return "Sandy clay loam";
  if (clay >= 27 && clay < 40 && sand > 20 && sand <= 45) return "Clay loam";
  if (clay >= 27 && clay < 40 && sand <= 20) return "Silty clay loam";
  if (clay >= 35 && sand > 45) return "Sandy clay";
  if (clay >= 40 && silt >= 40) return "Silty clay";
  if (clay >= 40 && sand <= 45 && silt < 40) return "Clay";
  return "Unclassed";
}

/** A per cent kept within 0 to 100; a value that isn't a number is 0. */
function percent(n: number): number {
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
}

/** A sand and clay pair scaled so that together they are at most 100 per cent. */
export function shares(sand: number, clay: number): { sand: number; clay: number } {
  const s = percent(sand);
  const c = percent(clay);
  const sum = s + c;
  return sum > 100 ? { sand: (s * 100) / sum, clay: (c * 100) / sum } : { sand: s, clay: c };
}

export interface Sample {
  readonly name: string;
  readonly sand: number;
  readonly clay: number;
}

/** The samples a "More" setting names: "Subsoil 25 45; River bank 10 8" (a name, then sand and clay per cent). Parts that don't parse are left out. */
export function parseMore(text: string): Sample[] {
  const out: Sample[] = [];
  for (const part of text.split(";")) {
    const tokens = part.trim().split(/\s+/).filter((t) => t !== "");
    if (tokens.length < 3) continue;
    const clay = Number(tokens[tokens.length - 1]);
    const sand = Number(tokens[tokens.length - 2]);
    const name = tokens.slice(0, -2).join(" ");
    if (!name || !Number.isFinite(sand) || !Number.isFinite(clay)) continue;
    out.push({ name, ...shares(sand, clay) });
  }
  return out;
}

/** The area centre of a polygon given in [sand, clay]. */
export function centroidOf(corners: readonly (readonly [number, number])[]): { sand: number; clay: number } {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < corners.length; i++) {
    const [x0, y0] = corners[i]!;
    const [x1, y1] = corners[(i + 1) % corners.length]!;
    const cross = x0 * y1 - x1 * y0;
    a += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  return { sand: cx / (3 * a), clay: cy / (3 * a) };
}

/** The width of a polygon across the horizontal line at height `y`, between its outermost crossings. */
export function chordWidth(poly: readonly Pt[], y: number): number {
  const xs: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (a.y > y !== b.y > y) xs.push(a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y));
  }
  return xs.length < 2 ? 0 : Math.max(...xs) - Math.min(...xs);
}

/** One texture class on paper: its centre (as sand and clay), the centre's point, its outline, and the width across it there. */
export interface SoilClassFrame {
  readonly name: string;
  readonly sand: number;
  readonly clay: number;
  readonly at: Pt;
  readonly chord: number;
  readonly polygon: readonly Pt[];
}

export interface SoilFrame {
  readonly classes: readonly SoilClassFrame[];
  /** the grid's lines, two points each */
  readonly segments: readonly (readonly [Pt, Pt])[];
  /** the tick marks on the three sides, two points each */
  readonly ticks: readonly (readonly [Pt, Pt])[];
  /** each sample's point, in the order given */
  readonly samples: readonly Pt[];
}

/** The triangle's geometry in TypeScript: the same values as the module's answer. */
export function soilFrameTs(base: number, step: number, tick: number, samples: readonly { readonly sand: number; readonly clay: number }[]): SoilFrame {
  const P = (s: number, c: number): Pt => plotOf(s, c, base);
  const classes = CLASSES.map((cl) => {
    const cen = centroidOf(cl.corners);
    const at = P(cen.sand, cen.clay);
    const polygon = cl.corners.map(([s, c]) => P(s, c));
    return { name: cl.name, sand: cen.sand, clay: cen.clay, at, chord: chordWidth(polygon, at.y), polygon };
  });
  const segments: [Pt, Pt][] = [];
  for (let k = step; k < 100; k += step) {
    segments.push([P(k, 0), P(k, 100 - k)], [P(100 - k, k), P(0, k)], [P(100 - k, 0), P(0, 100 - k)]);
  }
  const ticks: [Pt, Pt][] = [];
  for (let k = 0; k <= 100; k += step) {
    const b = P(k, 0);
    const l = P(100 - k, k);
    const r = P(0, 100 - k);
    ticks.push([b, pt(b.x, b.y - tick)], [l, pt(l.x - tick, l.y)], [r, pt(r.x + tick, r.y)]);
  }
  return { classes, segments, ticks, samples: samples.map((sm) => P(sm.sand, sm.clay)) };
}

/** The triangle's geometry: site.wasm's answer (module 34, op 3401), or soilFrameTs when the module is not in. */
export function soilFrame(base: number, step: number, tick: number, samples: readonly { readonly sand: number; readonly clay: number }[]): SoilFrame {
  const pairs = new Float64Array(samples.length * 2);
  samples.forEach((sm, i) => {
    pairs[2 * i] = sm.sand;
    pairs[2 * i + 1] = sm.clay;
  });
  const out = wasm.call(3401, [base, step, tick, pairs]);
  if (out === NO_WASM) return soilFrameTs(base, step, tick, samples);
  return decodeSoil(out as Float64Array);
}

/** The module's answer, decoded (see soil_triangle.rs for the layout). */
export function decodeSoil(f: Float64Array): SoilFrame {
  let at = 0;
  const next = (): number => f[at++]!;
  const point = (): Pt => {
    const x = next();
    return pt(x, next());
  };
  const classes: SoilClassFrame[] = CLASSES.map((cl) => {
    const sand = next();
    const clay = next();
    const center = point();
    const chord = next();
    const n = next();
    const polygon: Pt[] = [];
    for (let j = 0; j < n; j++) polygon.push(point());
    return { name: cl.name, sand, clay, at: center, chord, polygon };
  });
  const segments: [Pt, Pt][] = [];
  for (let s = next(), j = 0; j < s; j++) {
    const a = point();
    const b = point();
    segments.push([a, b]);
  }
  const ticks: [Pt, Pt][] = [];
  for (let t = next(), j = 0; j < t; j++) {
    const a = point();
    const b = point();
    ticks.push([a, b]);
  }
  const samples: Pt[] = [];
  for (let m = next(), j = 0; j < m; j++) samples.push(point());
  return { classes, segments, ticks, samples };
}
