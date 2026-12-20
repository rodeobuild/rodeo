// Rhino's annotation objects as 2D linework and text in plan: linear and aligned dimensions, radial
// dimensions, angular dimensions, ordinate dimensions and leaders. rhino3dm gives each one its defining
// points (defpt1, arrowpt1, dimline, textpt and so on) and its dimension style, but its own display lines
// are unusable in 8.35 (a linear dimension's dimension line comes back ending at 1e37), so the lines,
// arrowheads and text are built here from those points the way Rhino draws them by default: extension
// lines from each measured point across to the dimension line, filled arrowheads at the ends, the
// measured value above the line. Everything is worked in the file's units and returned in millimetres.
// A dimension's text is its measurement in the file's length display, or its own text with "<>" for the
// measurement; the decimal places are not in rhino3dm's API, so two are used.

import type { NewShape, Pt } from "@rodeo.build/vwx/types";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A point in the file's units, as rhino3dm gives it (its X, Y and Z); z is dropped in plan. */
export interface AnnotationPoint {
  readonly X: number;
  readonly Y: number;
  readonly Z?: number;
}

/** The dimension style values the drawing uses, in the file's units, as the style gives them. */
export interface AnnotationStyle {
  /** the size of an arrowhead's length (file units, scaled by the dimension scale) */
  readonly arrow: number;
  /** the gap between a measured point and where its extension line starts */
  readonly extensionOffset: number;
  /** how far an extension line runs past the dimension line */
  readonly extensionExtension: number;
  /** the text height */
  readonly textHeight: number;
  /** the gap between the text and its line */
  readonly textGap: number;
  /** the size of a leader's arrowhead (file units, scaled by the dimension scale) */
  readonly leaderArrow: number;
  /** the length of a leader's landing, when it has one */
  readonly landing: number;
  /** whether a leader has a landing */
  readonly hasLanding: boolean;
  /** millimetres in one of the file's units */
  readonly fileMm: number;
  /** how many millimetres one of the display units is (the length display), or null for the model's own units */
  readonly displayMm: number | null;
  /** the factor the measurements are multiplied by */
  readonly lengthFactor: number;
}

/** The points an annotation object names, in the file's units; each may be missing when the object doesn't give it. */
export type AnnotationPoints = Readonly<Record<string, AnnotationPoint | undefined>>;

/** Millimetres in one display unit, by the length display's index (rhino3dm's LengthDisplay order); null for the model's units. */
const DISPLAY_MM: readonly (number | null)[] = [
  null, // ModelUnits: as the file's own units
  1, // Millimeters
  10, // Centimeters
  1000, // Meters
  1000000, // Kilometers
  25.4, // InchesDecimal
  25.4, // InchesFractional
  304.8, // FeetDecimal
  304.8, // FeetAndInches
  1609344, // Miles
];

/** The millimetres one display unit is for a length display index, or null for the model's own units. */
export function displayMmOf(index: number): number | null {
  return DISPLAY_MM[index] ?? null;
}

/** An annotation's kind, as the module numbers it (rust/src/annotation.rs's job_shapes). */
export const ANNOTATION_KIND = { linear: 0, radial: 1, angular: 2, ordinate: 3, leader: 4 } as const;
export type AnnotationKind = keyof typeof ANNOTATION_KIND;

/**
 * One annotation's drawing job, for annotationShapes: its kind, its points (a leader's are a list, the others' named),
 * its plane (only a linear dimension reads it), its style without displayMm, the length display's index (the style's
 * displayMm, displayMmOf of it), the file's millimetres per unit and its text (a leader's, or a dimension's own text).
 */
export interface AnnotationJob {
  readonly kind: AnnotationKind;
  readonly points: AnnotationPoints | readonly AnnotationPoint[];
  readonly plane: { x: V2; y: V2 };
  readonly style: Omit<AnnotationStyle, "displayMm">;
  readonly display: number;
  readonly mm: number;
  readonly text: string;
}

/** A job's shapes by the TypeScript: its kind's function (linearShapes and the rest), the fallback and the oracle. */
export function annotationJobTs(job: AnnotationJob): NewShape[] {
  const style: AnnotationStyle = { ...job.style, displayMm: displayMmOf(job.display) };
  const points = job.points as AnnotationPoints;
  switch (job.kind) {
    case "linear":
      return linearShapes(points, job.plane, style, job.mm, job.text);
    case "radial":
      return radialShapes(points, style, job.mm, job.text);
    case "angular":
      return angularShapes(points, style, job.mm, job.text);
    case "ordinate":
      return ordinateShapes(points, style, job.mm, job.text);
    case "leader":
      return leaderShapes(job.points as readonly AnnotationPoint[], job.text, style, job.mm);
  }
}

/** A job as the module takes it: [kind, points, plane, style (with its display index), mm, text]. */
export function annotationJobArgs(job: AnnotationJob): unknown[] {
  return [ANNOTATION_KIND[job.kind], job.points, job.plane, { ...job.style, display: job.display }, job.mm, job.text];
}

/**
 * Every job of a file in one call (op 68, rust/src/annotation.rs's jobs_value): the shapes of each job, in the jobs'
 * order. annotationJobTs is the TypeScript it is checked against, and the fallback when no module is in use.
 */
export function annotationShapes(jobs: readonly AnnotationJob[]): NewShape[][] {
  if (jobs.length === 0) return [];
  const out = wasm.call(68, [jobs.map(annotationJobArgs)]);
  if (out === NO_WASM) return jobs.map(annotationJobTs);
  return out as NewShape[][];
}

/** Decimal places a measurement is written with (the file's own precision is not in rhino3dm's API). */
const DECIMALS = 2;
/** Angles are written with one decimal place, dropped when it is 0. */
const ANGLE_DECIMALS = 1;
/** A length below this is zero (file units). */
const EPS = 1e-9;
/** An arrowhead's half-width, as a fraction of its length. */
const ARROW_HALF_WIDTH = 1 / 6;
/** Rhino's text alignments: 1 left, 2 centre, 3 right; 3 centre and 4 bottom baseline vertically. */
const LEFT = 1;
const CENTRE = 2;
const RIGHT = 3;
const CENTRE_V = 3;
const BASELINE_V = 4;

type V2 = [number, number];

/** A point in plan (x, y), in the file's units; a missing or non-finite point gives null. */
function flat(p: AnnotationPoint | undefined): V2 | null {
  if (!p || !Number.isFinite(p.X) || !Number.isFinite(p.Y)) return null;
  return [p.X, p.Y];
}

const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: V2, b: V2): V2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: V2, k: number): V2 => [a[0] * k, a[1] * k];
const dot = (a: V2, b: V2): number => a[0] * b[0] + a[1] * b[1];
const len = (a: V2): number => Math.hypot(a[0], a[1]);
/** the unit vector along `a`, or [0, 0] when it is too short to have a direction */
const unit = (a: V2): V2 => {
  const l = len(a);
  return l > EPS ? [a[0] / l, a[1] / l] : [0, 0];
};
/** a vector turned a quarter turn counter-clockwise */
const perp = (a: V2): V2 => [-a[1], a[0]];
const same = (a: V2, b: V2): boolean => len(sub(a, b)) <= EPS;

/** A 2D plan shape in millimetres, with the numbers in the file's units scaled by `mm`. */
interface Out {
  readonly mm: number;
  readonly shapes: NewShape[];
}

const pt = (out: Out, p: V2): Pt => ({ x: p[0] * out.mm, y: p[1] * out.mm });

function line(out: Out, a: V2, b: V2): void {
  if (same(a, b)) return;
  out.shapes.push({ kind: "line", a: pt(out, a), b: pt(out, b) });
}

function polyline(out: Out, points: readonly V2[]): void {
  const p = points.filter((q, i) => i === 0 || !same(q, points[i - 1]));
  if (p.length < 2) return;
  out.shapes.push({ kind: "polyline", points: p.map((q) => pt(out, q)), closed: false });
}

/**
 * A filled arrowhead: its tip on `tip` and its body running from there in direction `into` (a unit
 * vector pointing into the drawing), `length` long and a third of its length wide. Drawn as a closed
 * outline; a fill is not in a shape.
 */
function arrowhead(out: Out, tip: V2, into: V2, length: number): void {
  if (length <= EPS || len(into) < EPS) return;
  const base = add(tip, mul(into, length));
  const half = mul(perp(into), length * ARROW_HALF_WIDTH);
  out.shapes.push({ kind: "polygon", points: [tip, add(base, half), sub(base, half)].map((q) => pt(out, q)), closed: true });
}

/** The text's measured value, in the length display's units, as written. */
function measured(value: number, style: AnnotationStyle): string {
  const scaled = (value * style.lengthFactor * style.fileMm) / (style.displayMm ?? style.fileMm);
  return fixed(scaled, DECIMALS);
}

/** A value to fixed decimals, with the sign of zero dropped (-0.00 reads 0.00). */
function fixed(v: number, decimals: number): string {
  const s = (Math.abs(v) < 0.5 * 10 ** -decimals ? 0 : v).toFixed(decimals);
  return s;
}

/**
 * A dimension's text: its own text when the file gives one (with "<>" for the measurement), else the
 * measurement; `prefix` (such as "R") is put before the measurement.
 */
function textOf(own: string, value: string, prefix = "", suffix = ""): string {
  if (own) return own.includes("<>") ? own.split("<>").join(`${prefix}${value}${suffix}`) : own;
  return `${prefix}${value}${suffix}`;
}

/** The text's anchor and alignment: above its line (or below it when the line runs the other way, so it reads from the right). */
function placeText(
  out: Out,
  text: string,
  at: V2,
  dir: V2,
  gap: number,
  height: number,
  sideUp: V2,
): void {
  if (!text) return;
  // a text reads left to right: when its line runs leftwards, it is turned about and sits on the far side
  const flip = dir[0] < -EPS || (Math.abs(dir[0]) <= EPS && dir[1] < 0);
  const d = flip ? [-dir[0], -dir[1]] : dir;
  const angle = (Math.atan2(d[1], d[0]) * 180) / Math.PI;
  const side = flip ? mul(sideUp, -1) : sideUp;
  const anchor = add(at, mul(side, gap));
  out.shapes.push({
    kind: "text",
    at: pt(out, anchor),
    text,
    height: height * out.mm,
    hAlign: CENTRE,
    vAlign: BASELINE_V,
    angle: Math.abs(angle) < EPS ? undefined : angle,
  });
}

/** A text that is not turned: its left end (or right when `right`) on `at`, its baseline above `at`. */
function placeLabel(out: Out, text: string, at: V2, right: boolean, height: number): void {
  if (!text) return;
  out.shapes.push({ kind: "text", at: pt(out, at), text, height: height * out.mm, hAlign: right ? RIGHT : LEFT, vAlign: BASELINE_V });
}

/** Scales the style's sizes for drawing (the dimension scale is already in them). */
function sizes(style: AnnotationStyle): { arrow: number; extOff: number; ext: number; text: number; gap: number } {
  return { arrow: style.arrow, extOff: style.extensionOffset, ext: style.extensionExtension, text: style.textHeight, gap: style.textGap };
}

/**
 * A linear or aligned dimension: the extension lines from its two measured points out past the
 * dimension line, the dimension line between its arrow points with an arrowhead at each end, and the
 * measured distance (along the dimension's own x axis) above the line.
 */
export function linearShapes(p: AnnotationPoints, plane: { x: V2; y: V2 }, style: AnnotationStyle, mm: number, own = ""): NewShape[] {
  const out: Out = { mm, shapes: [] };
  const d1 = flat(p.defpt1);
  const d2 = flat(p.defpt2);
  if (!d1 || !d2) return [];
  const x = unit(plane.x);
  const y = unit(plane.y);
  if (len(x) < EPS || len(y) < EPS) return [];
  const s = sizes(style);
  const ref = flat(p.dimline) ?? flat(p.arrowpt1) ?? d1;
  // how far the dimension line is from the measured points, across the dimension
  const off = dot(sub(ref, d1), y);
  if (Math.abs(off) > EPS) {
    const sg = Math.sign(off);
    for (const d of [d1, d2]) line(out, add(d, mul(y, sg * s.extOff)), add(d, mul(y, off + sg * s.ext)));
  }
  const a1 = flat(p.arrowpt1) ?? add(d1, mul(y, off));
  const a2 = flat(p.arrowpt2) ?? add(d2, mul(y, off));
  line(out, a1, a2);
  arrowhead(out, a1, unit(sub(a2, a1)), s.arrow);
  arrowhead(out, a2, unit(sub(a1, a2)), s.arrow);
  const text = textOf(own, measured(dot(sub(d2, d1), x), style));
  const at = flat(p.textpt) ?? mul(add(a1, a2), 0.5);
  placeText(out, text, at, x, s.gap, s.text, y);
  return out.shapes;
}

/**
 * A radial dimension: the leader from its arc point to the knee, the shelf from the knee to the landing,
 * an arrowhead on the arc point pointing to the centre, and "R" with the radius above the shelf.
 */
export function radialShapes(p: AnnotationPoints, style: AnnotationStyle, mm: number, own = ""): NewShape[] {
  const out: Out = { mm, shapes: [] };
  const c = flat(p.centerpt);
  const r = flat(p.radiuspt);
  if (!c || !r) return [];
  const s = sizes(style);
  const k = flat(p.kneept) ?? r;
  const dl = flat(p.dimlinept) ?? k;
  line(out, r, k);
  line(out, k, dl);
  arrowhead(out, r, unit(sub(c, r)), s.arrow);
  const value = measured(len(sub(r, c)), style);
  const h = unit(sub(dl, k));
  const text = textOf(own, value, "R");
  placeLabel(out, text, [dl[0], dl[1] + s.gap], h[0] < 0, s.text);
  return out.shapes;
}

/**
 * An angular dimension: the arc between its two arrow points, centred on its centre point, the extension
 * lines along the two rays through the measured points out past the arc, an arrowhead at each end of the
 * arc, and the angle in degrees at its text point. The arc's radius is its dimension line's (the
 * landing point's) distance from the centre, else the arrow points' mean.
 */
export function angularShapes(p: AnnotationPoints, style: AnnotationStyle, mm: number, own = ""): NewShape[] {
  const out: Out = { mm, shapes: [] };
  const c = flat(p.centerpt);
  const a1 = flat(p.arrowpt1);
  const a2 = flat(p.arrowpt2);
  if (!c || !a1 || !a2) return [];
  const s = sizes(style);
  const dl = flat(p.dimlinept);
  const radius = dl && len(sub(dl, c)) > EPS ? len(sub(dl, c)) : (len(sub(a1, c)) + len(sub(a2, c))) / 2;
  const start = Math.atan2(a1[1] - c[1], a1[0] - c[0]);
  let sweep = Math.atan2(a2[1] - c[1], a2[0] - c[0]) - start;
  // the shorter way round, which is the angle Rhino measures
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep <= -Math.PI) sweep += 2 * Math.PI;
  const deg = (r: number): number => (r * 180) / Math.PI;
  if (radius > EPS && Math.abs(sweep) > EPS) {
    out.shapes.push({
      kind: "arc",
      center: pt(out, c),
      radius: radius * mm,
      startAngle: ((deg(start) % 360) + 360) % 360,
      sweepAngle: deg(sweep),
    });
  }
  for (const [d, a] of [
    [flat(p.defpt1), a1],
    [flat(p.defpt2), a2],
  ] as const) {
    const u = d && len(sub(d, c)) > EPS ? unit(sub(d, c)) : unit(sub(a, c));
    if (len(u) < EPS) continue;
    const from = d ? len(sub(d, c)) : 0;
    line(out, add(c, mul(u, from + s.extOff)), add(c, mul(u, radius + s.ext)));
  }
  // the arrowheads point along the arc, each into the arc from its end
  const sg = Math.sign(sweep) || 1;
  arrowhead(out, a1, mul(perp(unit(sub(a1, c))), sg), s.arrow);
  arrowhead(out, a2, mul(perp(unit(sub(a2, c))), -sg), s.arrow);
  const text = textOf(own, fixed(Math.abs(deg(sweep)), ANGLE_DECIMALS).replace(/\.0$/, ""), "", "°");
  const at = flat(p.textpt) ?? add(c, mul(unit(add(unit(sub(a1, c)), unit(sub(a2, c)))), radius));
  if (text) out.shapes.push({ kind: "text", at: pt(out, at), text, height: s.text * mm, hAlign: CENTRE, vAlign: CENTRE_V });
  return out.shapes;
}

/**
 * An ordinate dimension: its measured point's coordinate from the base point, along the axis its first
 * leader segment is parallel to's perpendicular (a horizontal segment reads y, a vertical one x), its
 * extension line from the point to the first kink, the leader through the second kink, and the landing
 * to the text point.
 */
export function ordinateShapes(p: AnnotationPoints, style: AnnotationStyle, mm: number, own = ""): NewShape[] {
  const out: Out = { mm, shapes: [] };
  const b = flat(p.basept);
  const d = flat(p.defpt);
  if (!b || !d) return [];
  const s = sizes(style);
  const k1 = flat(p.kinkpt1) ?? d;
  const k2 = flat(p.kinkpt2) ?? k1;
  const lp = flat(p.leaderpt) ?? k2;
  const horizontal = Math.abs(k1[1] - d[1]) <= EPS * Math.max(1, Math.abs(d[1]));
  const value = horizontal ? d[1] - b[1] : d[0] - b[0];
  const first = unit(sub(k1, d));
  line(out, add(d, mul(first, s.extOff)), k1);
  line(out, k1, k2);
  line(out, k2, lp);
  const right = lp[0] < k2[0];
  const text = textOf(own, measured(value, style));
  placeLabel(out, text, [lp[0], lp[1] + s.gap], right, s.text);
  return out.shapes;
}

/**
 * A leader: its points as a polyline from the arrow at its first point through the rest, with a landing
 * when the style has one, and its text above its last point.
 */
export function leaderShapes(points: readonly AnnotationPoint[], text: string, style: AnnotationStyle, mm: number): NewShape[] {
  const out: Out = { mm, shapes: [] };
  const p = points.map(flat).filter((q): q is V2 => q !== null);
  if (p.length < 2) return [];
  polyline(out, p);
  const s = sizes(style);
  arrowhead(out, p[0], unit(sub(p[1], p[0])), style.leaderArrow);
  const last = p[p.length - 1];
  const prev = p[p.length - 2];
  let end = last;
  if (style.hasLanding && style.landing > EPS) {
    const h: V2 = last[0] >= prev[0] ? [1, 0] : [-1, 0];
    end = add(last, mul(h, style.landing));
    line(out, last, end);
  }
  placeLabel(out, text, [end[0], end[1] + s.gap], end[0] < last[0], s.text);
  return out.shapes;
}
