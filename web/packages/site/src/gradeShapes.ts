// The sums behind the Grade tool: a slope between two elevations, worked out from any two of its figures, how it
// reads, and how grades meet. Plain data in and out (grade.ts draws them).

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { fastKept, wasm } from "./wasm.ts";

export const GRADE_PARAMETERS = ["Elevation 1", "Elevation 2", "Downward Grade in %", "Upward Grade in %", "Downward Ratio (rise/run)", "Upward Ratio (rise/run)", "Elevation Change"] as const;
export type GradeParameter = (typeof GRADE_PARAMETERS)[number];

const isElevation = (p: GradeParameter): boolean => p === "Elevation 1" || p === "Elevation 2";

/** What can go with a first figure: an elevation fixes where the slope is, so one of the two has to be one. */
export const secondParameters = (first: GradeParameter): GradeParameter[] => GRADE_PARAMETERS.filter((p) => p !== first && (isElevation(first) || isElevation(p)));

/** How much a figure rises going from the first point to the second, over this length; null for an elevation. */
function riseOf(p: GradeParameter, value: number, length: number): number | null {
  if (p === "Downward Grade in %") return (-value / 100) * length;
  if (p === "Upward Grade in %") return (value / 100) * length;
  if (p === "Downward Ratio (rise/run)") return -value * length;
  if (p === "Upward Ratio (rise/run)") return value * length;
  if (p === "Elevation Change") return value;
  return null;
}

/** The two elevations from two figures; null when they don't fix them. */
export function solveGrade(first: GradeParameter, firstValue: number, second: GradeParameter, secondValue: number, length: number): { readonly e1: number; readonly e2: number } | null {
  const [i, j] = [GRADE_PARAMETERS.indexOf(first), GRADE_PARAMETERS.indexOf(second)];
  const out = i < 0 || j < 0 ? NO_WASM : wasm.call(451, [i, firstValue, j, secondValue, length]);
  if (out === NO_WASM) return solveGradeTs(first, firstValue, second, secondValue, length);
  const f = out as Float64Array | null;
  return f === null ? null : { e1: f[0], e2: f[1] };
}

/** solveGrade, in TypeScript. */
export function solveGradeTs(first: GradeParameter, firstValue: number, second: GradeParameter, secondValue: number, length: number): { readonly e1: number; readonly e2: number } | null {
  if (first === second) return null;
  if (isElevation(first) && isElevation(second)) return first === "Elevation 1" ? { e1: firstValue, e2: secondValue } : { e1: secondValue, e2: firstValue };
  const [elevation, elevationValue, other, otherValue] = isElevation(first) ? [first, firstValue, second, secondValue] : [second, secondValue, first, firstValue];
  if (!isElevation(elevation)) return null;
  const rise = riseOf(other, otherValue, length);
  if (rise === null) return null;
  return elevation === "Elevation 1" ? { e1: elevationValue, e2: elevationValue + rise } : { e1: elevationValue - rise, e2: elevationValue };
}

export interface GradeFigures {
  /** the second less the first */
  readonly change: number;
  /** always positive, as a rise over the run */
  readonly slope: number;
  readonly surface: number;
}

export const gradeFigures = (e1: number, e2: number, length: number): GradeFigures => {
  const out = wasm.call(452, [e1, e2, length]);
  if (out === NO_WASM) return gradeFiguresTs(e1, e2, length);
  const f = out as Float64Array;
  return { change: f[0], slope: f[1], surface: f[2] };
};

/** gradeFigures, in TypeScript. */
export const gradeFiguresTs = (e1: number, e2: number, length: number): GradeFigures => ({
  change: e2 - e1,
  slope: length > 0 ? Math.abs(e2 - e1) / length : 0,
  surface: Math.hypot(length, e2 - e1),
});

export const GRADE_DEFINITIONS = ["Percent", "Permille", "Run/Rise Ratio", "Rise/Run Ratio", "Angle"] as const;
export type GradeDefinition = (typeof GRADE_DEFINITIONS)[number];

/**
 * The number of a slope in one of its units, written to `precision` places (toFixed): mode 0 a percent, 1 a permille,
 * 2 an angle in degrees, 3 a ratio 1 / slope (site.wasm, module 4, op 458, when in use).
 */
const SLOPE_IN = new Float64Array(3);

export function slopeText(mode: 0 | 1 | 2 | 3, slope: number, precision: number): string {
  SLOPE_IN[0] = mode;
  SLOPE_IN[1] = slope;
  SLOPE_IN[2] = precision;
  const out = fastKept(458, SLOPE_IN);
  if (out === NO_WASM) return slopeTextTs(mode, slope, precision);
  return String.fromCharCode.apply(null, out as unknown as number[]);
}

/** slopeText in TypeScript: the body site.wasm answers to the bit (module 4, op 458). */
export function slopeTextTs(mode: 0 | 1 | 2 | 3, slope: number, precision: number): string {
  const fixed = (v: number): string => v.toFixed(precision);
  if (mode === 0) return fixed(slope * 100);
  if (mode === 1) return fixed(slope * 1000);
  if (mode === 2) return fixed((Math.atan(slope) * 180) / Math.PI);
  return fixed(1 / slope);
}

/** A slope as it reads on the drawing. */
export function slopeLabel(slope: number, definition: GradeDefinition, precision: number): string {
  if (definition === "Percent") return `${slopeText(0, slope, precision)}%`;
  if (definition === "Permille") return `${slopeText(1, slope, precision)}‰`;
  if (definition === "Angle") return `${slopeText(2, slope, precision)}°`;
  if (!(slope > 0)) return "Level";
  return definition === "Run/Rise Ratio" ? `${slopeText(3, slope, precision)}:1` : `1:${slopeText(3, slope, precision)}`;
}

/** Where on a line a point falls closest: how far along (0 to 1), there, and how far off (site.wasm, module 4, op 456, when in use). */
export function closestOn(p: Pt, a: Pt, b: Pt): { readonly t: number; readonly at: Pt; readonly off: number } {
  const out = wasm.call(456, [Float64Array.of(p.x, p.y, a.x, a.y, b.x, b.y)]);
  return out !== NO_WASM ? (out as { t: number; at: Pt; off: number }) : closestOnTs(p, a, b);
}

/** closestOn in TypeScript: the body site.wasm answers to the bit (module 4, op 456). */
export function closestOnTs(p: Pt, a: Pt, b: Pt): { readonly t: number; readonly at: Pt; readonly off: number } {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  const at = { x: a.x + dx * t, y: a.y + dy * t };
  return { t, at, off: Math.hypot(p.x - at.x, p.y - at.y) };
}

/** Whether two lines cross, away from their ends (site.wasm, module 4, op 457, when in use). */
export function linesCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const out = wasm.call(457, [Float64Array.of(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y)]);
  return out !== NO_WASM ? (out as boolean) : linesCrossTs(a, b, c, d);
}

/** linesCross in TypeScript: the body site.wasm answers to the bit (module 4, op 457). */
export function linesCrossTs(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const turn = (p: Pt, q: Pt, r: Pt): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const near = 1e-6 * (Math.abs(b.x - a.x) + Math.abs(b.y - a.y) + Math.abs(d.x - c.x) + Math.abs(d.y - c.y)) ** 2;
  const [t1, t2, t3, t4] = [turn(a, b, c), turn(a, b, d), turn(c, d, a), turn(c, d, b)];
  if (Math.abs(t1) <= near || Math.abs(t2) <= near || Math.abs(t3) <= near || Math.abs(t4) <= near) return false;
  return t1 * t2 < 0 && t3 * t4 < 0;
}

export interface GradeLine {
  readonly id: string;
  readonly a: Pt;
  readonly b: Pt;
  readonly e1: number;
  readonly e2: number;
  readonly detached?: boolean;
}

export interface GradeChecks {
  /** percent, the slope kept to this range, or null for no check */
  readonly slope: { readonly min: number; readonly max: number } | null;
  /** the elevations kept to this range, or null for no check */
  readonly elevation: { readonly min: number; readonly max: number } | null;
  readonly intersections: boolean;
}

/** Each id's code, in order of first appearance: equal ids share one, so site.wasm compares ids as the TypeScript does. */
function codesOf(lines: readonly GradeLine[]): Map<string, number> {
  const codes = new Map<string, number>();
  for (const g of lines) if (!codes.has(g.id)) codes.set(g.id, codes.size);
  return codes;
}

/** The grades as site.wasm takes them: eight numbers each (the id's code, a, b, e1, e2, and whether it is detached). */
function flatLines(lines: readonly GradeLine[], codes: Map<string, number>): Float64Array {
  const f = new Float64Array(lines.length * 8);
  lines.forEach((g, i) => f.set([codes.get(g.id) ?? -1, g.a.x, g.a.y, g.b.x, g.b.y, g.e1, g.e2, g.detached ? 1 : 0], i * 8));
  return f;
}

/** The grades that fail the checks (in site.wasm when in use). */
export function criticalGrades(lines: readonly GradeLine[], checks: GradeChecks): Set<string> {
  const out = wasm.call(453, [
    flatLines(lines, codesOf(lines)),
    [checks.slope ? 1 : 0, checks.slope?.min ?? 0, checks.slope?.max ?? 0, checks.elevation ? 1 : 0, checks.elevation?.min ?? 0, checks.elevation?.max ?? 0, checks.intersections ? 1 : 0],
  ]);
  if (out === NO_WASM) return criticalGradesTs(lines, checks);
  return new Set(Array.from(out as Float64Array, (i) => lines[i].id));
}

/** criticalGrades, in TypeScript. */
export function criticalGradesTs(lines: readonly GradeLine[], checks: GradeChecks): Set<string> {
  const out = new Set<string>();
  for (const g of lines) {
    const percent = gradeFigures(g.e1, g.e2, Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y)).slope * 100;
    if (checks.slope && (percent < checks.slope.min - 1e-9 || percent > checks.slope.max + 1e-9)) out.add(g.id);
    if (checks.elevation && [g.e1, g.e2].some((e) => e < (checks.elevation as { min: number }).min - 1e-6 || e > (checks.elevation as { max: number }).max + 1e-6)) out.add(g.id);
  }
  if (checks.intersections) {
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        if (linesCross(lines[i].a, lines[i].b, lines[j].a, lines[j].b)) {
          out.add(lines[i].id);
          out.add(lines[j].id);
        }
      }
    }
  }
  return out;
}

const SAME = 1;

const samePlace = (p: Pt, q: Pt): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= SAME;

/** The grades joined to one, by ends in the same place: its network, itself among them. */
export function networkOf(lines: readonly GradeLine[], id: string): GradeLine[] {
  const codes = codesOf(lines);
  const out = wasm.call(454, [flatLines(lines, codes), codes.get(id) ?? -1]);
  if (out === NO_WASM) return networkOfTs(lines, id);
  return Array.from(out as Float64Array, (i) => lines[i]);
}

/** networkOf, in TypeScript. */
export function networkOfTs(lines: readonly GradeLine[], id: string): GradeLine[] {
  const start = lines.find((g) => g.id === id);
  if (!start || start.detached) return start ? [start] : [];
  const found = new Set([start.id]);
  const out = [start];
  for (let i = 0; i < out.length; i++) {
    const g = out[i];
    for (const other of lines) {
      if (found.has(other.id) || other.detached) continue;
      if (samePlace(g.a, other.a) || samePlace(g.a, other.b) || samePlace(g.b, other.a) || samePlace(g.b, other.b)) {
        found.add(other.id);
        out.push(other);
      }
    }
  }
  return out;
}

/** The other grades' ends in this place: each grade's id and which end. */
export function endsAt(lines: readonly GradeLine[], at: Pt, except: string): { readonly id: string; readonly end: 1 | 2 }[] {
  const codes = codesOf(lines);
  const out = wasm.call(455, [flatLines(lines, codes), Float64Array.of(at.x, at.y), codes.get(except) ?? -1]);
  if (out === NO_WASM) return endsAtTs(lines, at, except);
  const f = out as Float64Array;
  const res: { id: string; end: 1 | 2 }[] = [];
  for (let k = 0; k < f.length; k += 2) res.push({ id: lines[f[k]].id, end: f[k + 1] === 1 ? 1 : 2 });
  return res;
}

/** endsAt, in TypeScript. */
export function endsAtTs(lines: readonly GradeLine[], at: Pt, except: string): { readonly id: string; readonly end: 1 | 2 }[] {
  const out: { id: string; end: 1 | 2 }[] = [];
  for (const g of lines) {
    if (g.id === except || g.detached) continue;
    if (samePlace(g.a, at)) out.push({ id: g.id, end: 1 });
    if (samePlace(g.b, at)) out.push({ id: g.id, end: 2 });
  }
  return out;
}
