// What Rigging's Straight Truss, Curved Truss, Lighting Pipe, Lighting Pipe Ladder, House Rigging
// Point, Hoist, Bridle and Mother Grid draw (tools/rigging.ts) in Top/Plan, as plain geometry seen
// from above: a truss's top chords, ladder bars and lacing in its sections, a short last section
// apart (drawn red when highlighted); a pipe as a line or a tube along its path with its end
// markers and tick marks; a ladder lying flat or standing up; the schematic circle a rigging point
// or hoist shows without its library symbol, with their labels; a bridle's legs, measured from its
// heights; and a load's circle or line with its weights. Kept apart from the tools so it runs
// without the page.

import type { Pt } from "@rodeo.build/vwx";
import { dist, offsetPolyline } from "@rodeo.build/geom/geom";
import type { MarkerDrawing, MarkerText } from "./markerShapes.ts";
import { millimetresPerUnit, parseLength } from "@rodeo.build/vwx/units";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type TrussProfile = "box" | "triangle" | "ladder";
export type PipeEnds = "none" | "start" | "end" | "both";
export type TickKind = "none" | "line" | "dot";
export type TickOrigin = "centre" | "split";
export type LadderVerticals = "both" | "left" | "right" | "none";
export type LadderGuide = "centre" | "inside" | "outside";
export type HoistPosition = "up" | "down" | "none";

/** What a truss draws: its parts, and its short last section's apart (red when highlighted). */
export interface TrussPlan extends MarkerDrawing {
  readonly odd: { readonly outlines: Pt[][]; readonly lines: Pt[][] };
}

/** most sections, ladder bars and tick marks drawn, so a slip of the units can't hang the page */
export const MAX_SECTIONS = 2000;
export const MAX_BARS = 20000;
export const MAX_TICKS = 5000;
/** degrees an arc is drawn in steps of, at most */
const ARC_STEP = 2;

const at = (x: number, y: number): Pt => ({ x, y });
const rad = (deg: number): number => (deg * Math.PI) / 180;

type Draft = { outlines: Pt[][]; lines: Pt[][]; circles: { center: Pt; radius: number }[]; filled: Pt[][]; texts: MarkerText[] };
const empty = (): Draft => ({ outlines: [], lines: [], circles: [], filled: [], texts: [] });

/** A truss's section through its top: the same for straight and curved ones. */
export interface TrussSection {
  readonly profile: TrussProfile;
  /** outside to outside, mm */
  readonly width: number;
  /** the chords' diameter or width */
  readonly chord: number;
  /** the top ladder bars' and lacing's diameters: 0 draws none */
  readonly ladderBar: number;
  readonly lacing: number;
  readonly folding: boolean;
  readonly highlight: boolean;
}

export interface StraightTruss extends TrussSection {
  readonly interval: number;
  readonly ladderSpacing: number;
  readonly direction: boolean;
}

export interface CurvedTruss extends TrussSection {
  /** outside to outside, mm */
  readonly diameter: number;
  /** degrees: the whole arc, each section's and the ladder bars' spacing */
  readonly totalArc: number;
  readonly segmentArc: number;
  readonly ladderArc: number;
}

/** Why a truss's section can't be drawn, or null: the configuration rules Vectorworks gives. */
export function sectionProblem(t: TrussSection): string | null {
  if (!(t.chord > 0)) return "Set a Chord Width over 0.";
  if (!(t.width > 3 * t.chord)) return "The truss must be wider than three chord widths.";
  if (t.ladderBar > t.chord || t.lacing > t.chord) return "The ladder bars and lacing can't be thicker than the chords.";
  if (t.folding && t.lacing > 0) return "A folding truss can't have top lacing: set the Top Lacing Diameter to 0.";
  return null;
}

/**
 * The stations across a section `length` long where its ladder bars and lacing meet: its end bars
 * stand in half a chord, and the bays between them are as near `spacing` as divides it evenly.
 */
export function bayStations(length: number, chord: number, spacing: number): number[] {
  const bays = Math.max(1, Math.round((length - chord) / spacing));
  return Array.from({ length: bays + 1 }, (_, i) => chord / 2 + ((length - chord) * i) / bays);
}

/**
 * The chords, ladder bars and lacing across one section, through `frame(s, d)`: the point `s`
 * along the section (0 to `length`) and `d` across it from its middle (positive to the left).
 * Its end bars stand in half a chord, so sections meet with two bars side by side; the bays
 * between bars are as near `spacing` as divides the section evenly, laced corner to corner.
 */
function section(into: { outlines: Pt[][]; lines: Pt[][] }, t: TrussSection, length: number, spacing: number, frame: (s: number, d: number) => Pt, steps: number): void {
  const c = t.chord;
  const yc = t.width / 2 - c / 2;
  const yi = yc - c / 2;
  const along = (d: number): Pt[] => Array.from({ length: steps + 1 }, (_, i) => frame((length * i) / steps, d));
  const chord = (y: number): Pt[] => [...along(y - c / 2), ...along(y + c / 2).reverse()];
  into.outlines.push(chord(-yc), chord(yc));
  if (t.profile === "triangle") into.outlines.push(chord(0));
  const xs = bayStations(length, c, spacing);
  const bays = xs.length - 1;
  if (t.ladderBar > 0) for (const x of xs) into.lines.push([frame(x, -yi), frame(x, yi)]);
  if (t.lacing <= 0) return;
  for (let i = 0; i < bays; i++) {
    const s = i % 2 === 0 ? 1 : -1;
    if (t.profile === "triangle") {
      into.lines.push([frame(xs[i], (s * c) / 2), frame(xs[i + 1], s * yi)]);
      into.lines.push([frame(xs[i], (-s * c) / 2), frame(xs[i + 1], -s * yi)]);
    } else into.lines.push([frame(xs[i], s * yi), frame(xs[i + 1], -s * yi)]);
  }
}

/**
 * A drawing's shapes as rig_shapes.rs flattens them: the drawings in order, each its counts (outlines, lines, circles,
 * filled), the point count of each outline, line and filled shape, the points as x, y pairs, then its circles as
 * centre x, centre y, radius. Rebuilt here as the objects the TypeScript makes.
 */
interface FlatShapes {
  readonly outlines: Pt[][];
  readonly lines: Pt[][];
  readonly circles: { readonly center: Pt; readonly radius: number }[];
  readonly filled: Pt[][];
}

function shapesOfFlat(flat: ArrayLike<number>): FlatShapes[] {
  let k = 0;
  const drawings: FlatShapes[] = [];
  for (let n = flat[k++]!; n > 0; n--) {
    const nOut = flat[k++]!;
    const nLine = flat[k++]!;
    const nCirc = flat[k++]!;
    const nFill = flat[k++]!;
    const lens: number[] = [];
    for (let i = 0; i < nOut + nLine + nFill; i++) lens.push(flat[k++]!);
    const shapes: Pt[][] = lens.map((len) => {
      const pts: Pt[] = new Array(len);
      for (let j = 0; j < len; j++, k += 2) pts[j] = { x: flat[k]!, y: flat[k + 1]! };
      return pts;
    });
    const circles: { center: Pt; radius: number }[] = [];
    for (let i = 0; i < nCirc; i++, k += 3) circles.push({ center: { x: flat[k]!, y: flat[k + 1]! }, radius: flat[k + 2]! });
    drawings.push({ outlines: shapes.slice(0, nOut), lines: shapes.slice(nOut, nOut + nLine), circles, filled: shapes.slice(nOut + nLine) });
  }
  return drawings;
}

/** A drawing with no text, in the key order the TypeScript's empty drawing has. */
function markerOf(s: FlatShapes): MarkerDrawing {
  return { outlines: s.outlines, lines: s.lines, circles: s.circles, filled: s.filled, texts: [] };
}

/** A truss plan from its flat list: the main drawing, then the odd section's outlines and lines. */
function trussOfFlat(flat: ArrayLike<number>): TrussPlan {
  const [main, odd] = shapesOfFlat(flat);
  return { ...markerOf(main!), odd: { outlines: odd!.outlines, lines: odd!.lines } };
}

/** Why a straight truss `length` long can't be drawn, or null. */
export function straightTrussProblem(t: StraightTruss, length: number): string | null {
  const problem = sectionProblem(t);
  if (problem) return problem;
  if (t.ladderBar > 0 && !(t.ladderSpacing > 3 * t.ladderBar)) return "Space the ladder bars more than three times their diameter apart.";
  if (!(t.ladderSpacing > 0) || !(t.interval > t.ladderSpacing)) return "The Connection Interval must be longer than the Ladder Bar Spacing, both over 0.";
  if (!(length > 0)) return "Drag a longer truss.";
  if (length / t.interval > MAX_SECTIONS || length / t.ladderSpacing > MAX_BARS) return "The truss has too many sections to draw: set a longer Connection Interval or Ladder Bar Spacing.";
  return null;
}

/**
 * A straight truss `length` long from the origin along +x, centred across it: sections a
 * Connection Interval long, the last one shorter when the length doesn't divide (apart in `odd`);
 * with Show Direction, an arrowhead pointing along it at its middle.
 */
export function straightTruss(t: StraightTruss, length: number): TrussPlan | string {
  const problem = straightTrussProblem(t, length);
  if (problem) return problem;
  const out = wasm.call(2101, [t.profile, t.width, t.chord, t.ladderBar, t.lacing, t.highlight ? 1 : 0, t.interval, t.ladderSpacing, t.direction ? 1 : 0, length]);
  return out !== NO_WASM ? trussOfFlat(out as Float64Array) : straightTrussTs(t, length);
}

/** straightTruss's TypeScript body (the one that runs without stage.wasm). */
export function straightTrussTs(t: StraightTruss, length: number): TrussPlan | string {
  const problem = straightTrussProblem(t, length);
  if (problem) return problem;
  const d = empty();
  const odd = { outlines: [] as Pt[][], lines: [] as Pt[][] };
  const full = Math.floor((length + 0.5) / t.interval);
  const rest = length - full * t.interval;
  const starts = Array.from({ length: full }, (_, i) => i * t.interval);
  for (const x0 of starts) section(d, t, t.interval, t.ladderSpacing, (s, y) => at(x0 + s, y), 1);
  if (rest > t.chord) section(t.highlight ? odd : d, t, rest, t.ladderSpacing, (s, y) => at(full * t.interval + s, y), 1);
  if (t.direction) {
    const h = t.width / 4;
    d.filled.push([at(length / 2 + h, 0), at(length / 2 - h, h * 0.6), at(length / 2 - h, -h * 0.6)]);
  }
  return { ...d, odd };
}

/**
 * A curved truss round the origin, its arc's middle on +y: sections a Segment Arc long (the
 * last one shorter, apart in `odd`), the ladder bars spaced by the Ladder Spacing Arc.
 */
/** Why a curved truss can't be drawn, or null: the section's rules and the arc's. */
export function curvedTrussProblem(t: CurvedTruss): string | null {
  const problem = sectionProblem(t);
  if (problem) return problem;
  if (!(t.diameter > 2 * t.width)) return "The Diameter must be more than twice the truss width.";
  if (!(t.totalArc > 0 && t.totalArc <= 360)) return "Set a Total Arc over 0° and up to 360°.";
  if (!(t.ladderArc > 0) || !(t.segmentArc > t.ladderArc)) return "The Segment Arc must be more than the Ladder Spacing Arc, both over 0°.";
  if (t.totalArc / t.segmentArc > MAX_SECTIONS || t.totalArc / t.ladderArc > MAX_BARS) return "The truss has too many sections to draw: set a larger Segment Arc or Ladder Spacing Arc.";
  return null;
}

export function curvedTruss(t: CurvedTruss): TrussPlan | string {
  const problem = curvedTrussProblem(t);
  if (problem) return problem;
  const out = wasm.call(2102, [t.profile, t.width, t.chord, t.ladderBar, t.lacing, t.highlight ? 1 : 0, t.diameter, t.totalArc, t.segmentArc, t.ladderArc]);
  return out !== NO_WASM ? trussOfFlat(out as Float64Array) : curvedTrussTs(t);
}

/** curvedTruss's TypeScript body (the one that runs without stage.wasm). */
export function curvedTrussTs(t: CurvedTruss): TrussPlan | string {
  const problem = curvedTrussProblem(t);
  if (problem) return problem;
  const d = empty();
  const odd = { outlines: [] as Pt[][], lines: [] as Pt[][] };
  // the section's middle line, and the length along it that a degree spans
  const mid = t.diameter / 2 - t.width / 2;
  const perDeg = rad(mid);
  const start = 90 - t.totalArc / 2;
  const sectionAt = (from: number, sweep: number, into: { outlines: Pt[][]; lines: Pt[][] }) =>
    section(
      into,
      t,
      sweep * perDeg,
      t.ladderArc * perDeg,
      (s, y) => {
        const a = rad(from + s / perDeg);
        const r = mid + y;
        return at(r * Math.cos(a), r * Math.sin(a));
      },
      Math.max(2, Math.ceil(sweep / ARC_STEP)),
    );
  const full = Math.floor(t.totalArc / t.segmentArc + 1e-9);
  for (let i = 0; i < full; i++) sectionAt(start + i * t.segmentArc, t.segmentArc, d);
  const rest = t.totalArc - full * t.segmentArc;
  if (rest * perDeg > t.chord) sectionAt(start + full * t.segmentArc, rest, t.highlight ? odd : d);
  return { ...d, odd };
}

export interface Pipe {
  readonly double: boolean;
  readonly diameter: number;
  readonly ends: PipeEnds;
  readonly centreline: boolean;
  readonly direction: boolean;
  readonly ticks: TickKind;
  /** between tick centres, a tick's length or dot's diameter, and the shift along the pipe */
  readonly centers: number;
  readonly tickSize: number;
  readonly offset: number;
  readonly origin: TickOrigin;
}

/** What a pipe draws: its parts, and its centre line apart (dashed). */
export interface PipePlan extends MarkerDrawing {
  readonly hidden: Pt[][];
}

/** The point `s` along a path, and the direction it runs there. */
function walk(pts: readonly Pt[], s: number): { p: Pt; dir: Pt } {
  let left = s;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = dist(a, b);
    if (len === 0) continue;
    const dir = at((b.x - a.x) / len, (b.y - a.y) / len);
    if (left <= len || i === pts.length - 1) return { p: at(a.x + dir.x * left, a.y + dir.y * left), dir };
    left -= len;
  }
  return { p: pts[0], dir: at(1, 0) };
}

const pathLength = (pts: readonly Pt[]): number => pts.slice(1).reduce((sum, p, i) => sum + dist(pts[i], p), 0);

/**
 * A lighting pipe along a clicked path: a single line, or a tube its diameter across (capped at
 * open ends, its centre line apart when shown); an end marker at an open end, a bar across it
 * four diameters long; tick marks every Centers from the middle of the run (or split either side
 * of it), shifted by the Offset, as lines across it or dots; with Show Direction, an arrowhead at
 * its middle pointing along it.
 */
export function lightingPipeTs(path: readonly Pt[], closed: boolean, p: Pipe): PipePlan | string {
  if (path.length < 2) return "Click at least two points for the pipe.";
  if (!(p.diameter > 0)) return "Set a pipe Diameter over 0.";
  const pts = closed ? [...path, path[0]] : [...path];
  const total = pathLength(pts);
  if (!(total > 0)) return "Click points apart for the pipe.";
  if (p.ticks !== "none") {
    if (!(p.centers > 0 && p.tickSize > 0)) return "Set the tick marks' Centers and Size over 0.";
    if (total / p.centers > MAX_TICKS) return "The pipe has too many tick marks to draw: set wider Centers.";
  }
  const d = { ...empty(), hidden: [] as Pt[][] };
  if (p.double) {
    const l = offsetPolyline(path, closed, p.diameter / 2);
    const r = offsetPolyline(path, closed, -p.diameter / 2);
    if (!l || !r) return "The pipe turns too tightly for its diameter.";
    if (closed) d.outlines.push(l, r);
    else d.outlines.push([...l, ...r.reverse()]);
    if (p.centreline) d.hidden.push(pts);
  } else d.lines.push(pts);
  const across = (q: Pt, dir: Pt, len: number): Pt[] => [at(q.x - (dir.y * len) / 2, q.y + (dir.x * len) / 2), at(q.x + (dir.y * len) / 2, q.y - (dir.x * len) / 2)];
  if (!closed) {
    if (p.ends === "start" || p.ends === "both") {
      const w = walk(pts, 0);
      d.lines.push(across(w.p, w.dir, 4 * p.diameter));
    }
    if (p.ends === "end" || p.ends === "both") {
      const w = walk(pts, total);
      d.lines.push(across(w.p, w.dir, 4 * p.diameter));
    }
  }
  if (p.ticks !== "none") {
    const first = total / 2 + p.offset + (p.origin === "split" ? p.centers / 2 : 0);
    const k0 = Math.ceil((0 - first) / p.centers - 1e-9);
    for (let k = k0; first + k * p.centers <= total + 1e-9; k++) {
      const w = walk(pts, first + k * p.centers);
      if (p.ticks === "line") d.lines.push(across(w.p, w.dir, p.tickSize));
      else d.filled.push(Array.from({ length: 16 }, (_, i) => at(w.p.x + (p.tickSize / 2) * Math.cos((i * Math.PI) / 8), w.p.y + (p.tickSize / 2) * Math.sin((i * Math.PI) / 8))));
    }
  }
  if (p.direction) {
    const w = walk(pts, total / 2);
    const h = Math.max(p.diameter, 50) * 2;
    const back = at(w.p.x - w.dir.x * h, w.p.y - w.dir.y * h);
    d.filled.push([at(w.p.x + w.dir.x * h, w.p.y + w.dir.y * h), ...across(back, w.dir, h * 1.2)]);
  }
  return d;
}

/** A list of points for stage.wasm: the count, then the x, y pairs. */
const flatPoints = (pts: readonly Pt[]): number[] => [pts.length, ...pts.flatMap((q) => [q.x, q.y])];
const ENDS_CODE: Record<PipeEnds, number> = { none: 0, start: 1, end: 2, both: 3 };
const TICKS_CODE: Record<TickKind, number> = { none: 0, line: 1, dot: 2 };

/**
 * lightingPipeTs in one call to stage.wasm (op 2107): the pipe, its ends, ticks and direction. The checks and the two
 * offsets (offsetPolyline, from geom) stay here; a message when the pipe can't be drawn.
 */
export function lightingPipe(path: readonly Pt[], closed: boolean, p: Pipe): PipePlan | string {
  if (path.length < 2) return "Click at least two points for the pipe.";
  if (!(p.diameter > 0)) return "Set a pipe Diameter over 0.";
  const pts = closed ? [...path, path[0]] : [...path];
  const total = pathLength(pts);
  if (!(total > 0)) return "Click points apart for the pipe.";
  if (p.ticks !== "none") {
    if (!(p.centers > 0 && p.tickSize > 0)) return "Set the tick marks' Centers and Size over 0.";
    if (total / p.centers > MAX_TICKS) return "The pipe has too many tick marks to draw: set wider Centers.";
  }
  let l: readonly Pt[] = [];
  let r: readonly Pt[] = [];
  if (p.double) {
    const inner = offsetPolyline(path, closed, p.diameter / 2);
    const outer = offsetPolyline(path, closed, -p.diameter / 2);
    if (!inner || !outer) return "The pipe turns too tightly for its diameter.";
    l = inner;
    r = outer;
  }
  const out = wasm.call(2107, [
    closed ? 1 : 0,
    p.diameter,
    p.double ? 1 : 0,
    ENDS_CODE[p.ends],
    TICKS_CODE[p.ticks],
    p.offset,
    p.origin === "split" ? 1 : 0,
    p.centers,
    p.tickSize,
    p.direction ? 1 : 0,
    ...flatPoints(pts),
    ...flatPoints(l),
    ...flatPoints(r),
  ]);
  if (out === NO_WASM) return lightingPipeTs(path, closed, p);
  return { ...markerOf(shapesOfFlat(out as Float64Array)[0]!), hidden: p.double && p.centreline ? [pts] : [] };
}

export interface Ladder {
  readonly rungs: number;
  readonly double: boolean;
  readonly rungDiameter: number;
  readonly sideDiameter: number;
  readonly verticals: LadderVerticals;
  readonly guides: LadderGuide;
}

/** most rungs a ladder takes */
export const MAX_RUNGS = 500;

/** A pipe from `a` to `b`: a line, or a tube `diameter` across. */
function pipe(into: Draft, a: Pt, b: Pt, diameter: number, double: boolean): void {
  const len = dist(a, b);
  if (!double || len === 0) {
    into.lines.push([a, b]);
    return;
  }
  const n = at((-(b.y - a.y) / len) * (diameter / 2), ((b.x - a.x) / len) * (diameter / 2));
  into.outlines.push([at(a.x + n.x, a.y + n.y), at(b.x + n.x, b.y + n.y), at(b.x - n.x, b.y - n.y), at(a.x - n.x, a.y - n.y)]);
}

/** Why a ladder can't be drawn, or null. */
function ladderProblem(l: Ladder, width: number, height: number): string | null {
  if (!(l.rungs >= 1 && l.rungs <= MAX_RUNGS)) return `Set from 1 to ${MAX_RUNGS} rungs.`;
  if (!(l.rungDiameter > 0 && l.sideDiameter > 0)) return "Set the rung and side Diameters over 0.";
  if (!(width > 2 * l.sideDiameter) || !(height > 0)) return "Drag a larger ladder: wider than two side diameters.";
  return null;
}

/**
 * A ladder lying flat in the rectangle from `a` to `b`: its sides along the rectangle's height
 * (both, either or none) and its rungs across it, evenly spaced from the bottom to the top (a
 * single rung at the top), their centre lines on the rectangle, inside it or outside it by the
 * Guides.
 */
export function flatLadderTs(a: Pt, b: Pt, l: Ladder): MarkerDrawing | string {
  const shift = l.guides === "inside" ? -1 : l.guides === "outside" ? 1 : 0;
  const x0 = Math.min(a.x, b.x) - (shift * l.sideDiameter) / 2;
  const x1 = Math.max(a.x, b.x) + (shift * l.sideDiameter) / 2;
  const y0 = Math.min(a.y, b.y) - (shift * l.rungDiameter) / 2;
  const y1 = Math.max(a.y, b.y) + (shift * l.rungDiameter) / 2;
  const problem = ladderProblem(l, x1 - x0, y1 - y0);
  if (problem) return problem;
  const d = empty();
  if (l.verticals === "both" || l.verticals === "left") pipe(d, at(x0, y0), at(x0, y1), l.sideDiameter, l.double);
  if (l.verticals === "both" || l.verticals === "right") pipe(d, at(x1, y0), at(x1, y1), l.sideDiameter, l.double);
  for (let i = 0; i < l.rungs; i++) {
    const y = l.rungs === 1 ? y1 : y0 + ((y1 - y0) * i) / (l.rungs - 1);
    pipe(d, at(x0, y), at(x1, y), l.rungDiameter, l.double);
  }
  return d;
}

const VERTICAL_CODE: Record<LadderVerticals, number> = { both: 0, left: 1, right: 2, none: 3 };

/** A flat ladder in one call to stage.wasm (op 2105): the sides and the rungs; the checks stay here. */
export function flatLadder(a: Pt, b: Pt, l: Ladder): MarkerDrawing | string {
  const shift = l.guides === "inside" ? -1 : l.guides === "outside" ? 1 : 0;
  const x0 = Math.min(a.x, b.x) - (shift * l.sideDiameter) / 2;
  const x1 = Math.max(a.x, b.x) + (shift * l.sideDiameter) / 2;
  const y0 = Math.min(a.y, b.y) - (shift * l.rungDiameter) / 2;
  const y1 = Math.max(a.y, b.y) + (shift * l.rungDiameter) / 2;
  const problem = ladderProblem(l, x1 - x0, y1 - y0);
  if (problem) return problem;
  const out = wasm.call(2105, [x0, x1, y0, y1, l.rungs, l.double ? 1 : 0, l.rungDiameter, l.sideDiameter, VERTICAL_CODE[l.verticals]]);
  return out !== NO_WASM ? markerOf(shapesOfFlat(out as Float64Array)[0]!) : flatLadderTs(a, b, l);
}

/** A ladder standing up in one call to stage.wasm (op 2106). */
export function standingLadder(width: number, l: Ladder): MarkerDrawing | string {
  const problem = ladderProblem(l, width, 1);
  if (problem) return problem;
  const out = wasm.call(2106, [width, l.rungDiameter, l.sideDiameter, l.double ? 1 : 0, VERTICAL_CODE[l.verticals]]);
  return out !== NO_WASM ? markerOf(shapesOfFlat(out as Float64Array)[0]!) : standingLadderTs(width, l);
}

/** A ladder standing up, `width` wide, centred on the origin along x: from above, its top rung and its sides' tops. */
export function standingLadderTs(width: number, l: Ladder): MarkerDrawing | string {
  const problem = ladderProblem(l, width, 1);
  if (problem) return problem;
  const d = empty();
  pipe(d, at(-width / 2, 0), at(width / 2, 0), l.rungDiameter, l.double);
  if (l.verticals === "both" || l.verticals === "left") d.circles.push({ center: at(-width / 2, 0), radius: l.sideDiameter / 2 });
  if (l.verticals === "both" || l.verticals === "right") d.circles.push({ center: at(width / 2, 0), radius: l.sideDiameter / 2 });
  return d;
}

/** a label's height against the symbol's size, and its gap from it */
const LABEL_SHARE = 0.3;
const LABEL_GAP = 0.15;

/** `lines` of text stacked down from `top`, left-justified at `x`. */
function stack(into: Draft, lines: readonly string[], x: number, top: number, height: number): void {
  lines.forEach((text, i) => into.texts.push({ at: at(x, top - height * 1.4 * i - height / 2), text, height, justify: "left" }));
}

/**
 * A house rigging point's schematic `size` across: a square round a circle, crossed through its
 * middle; its name and ID stacked beside it.
 */
export function riggingPointTs(size: number, label: readonly string[]): MarkerDrawing | string {
  if (!(size > 0)) return "Set a Size over 0.";
  const d = empty();
  const h = size / 2;
  d.outlines.push([at(-h, -h), at(h, -h), at(h, h), at(-h, h)]);
  d.circles.push({ center: at(0, 0), radius: h * 0.7 });
  d.lines.push([at(-h, 0), at(h, 0)], [at(0, -h), at(0, h)]);
  stack(d, label.filter((t) => t.trim()), h + size * LABEL_GAP, h, size * LABEL_SHARE);
  return d;
}

/** A house rigging point in one call to stage.wasm (op 2110): its geometry, with its label stacked beside it. */
export function riggingPoint(size: number, label: readonly string[]): MarkerDrawing | string {
  if (!(size > 0)) return "Set a Size over 0.";
  const out = wasm.call(2110, [size]);
  if (out === NO_WASM) return riggingPointTs(size, label);
  const d = markerOf(shapesOfFlat(out as Float64Array)[0]!);
  const h = size / 2;
  stack(d, label.filter((t) => t.trim()), h + size * LABEL_GAP, h, size * LABEL_SHARE);
  return d;
}

/** A hoist's texts: its ID above to the right, and its measurement label's lines below to the left. */
function hoistTexts(d: Draft, size: number, id: string, measure: readonly string[]): void {
  const r = size / 2;
  const h = size * LABEL_SHARE;
  if (id.trim()) d.texts.push({ at: at(r + size * LABEL_GAP, r), text: id.trim(), height: h, justify: "left" });
  measure.forEach((text, i) => d.texts.push({ at: at(-r, -r - size * LABEL_GAP - h / 2 - h * 1.4 * i), text, height: h, justify: "right" }));
}

/** A hoist in one call to stage.wasm (op 2111: its size and whether its position is none); its texts here. */
export function hoist(size: number, position: HoistPosition, id: string, measure: readonly string[]): MarkerDrawing | string {
  if (!(size > 0)) return "Set a Hoist Symbol Scale over 0.";
  const out = wasm.call(2111, [size, position === "none" ? 1 : 0]);
  if (out === NO_WASM) return hoistTs(size, position, id, measure);
  const d = markerOf(shapesOfFlat(out as Float64Array)[0]!);
  hoistTexts(d, size, id, measure);
  return d;
}

/**
 * A hoist's schematic `size` across: its motor a circle in quarters, the upper left and lower
 * right filled (none when its position isn't shown: a cross on the hook point instead); its ID
 * above to the right and the measurement label's X and Y below to the left.
 */
export function hoistTs(size: number, position: HoistPosition, id: string, measure: readonly string[]): MarkerDrawing | string {
  if (!(size > 0)) return "Set a Hoist Symbol Scale over 0.";
  const d = empty();
  const r = size / 2;
  if (position === "none") d.lines.push([at(-r / 3, 0), at(r / 3, 0)], [at(0, -r / 3), at(0, r / 3)]);
  else {
    d.circles.push({ center: at(0, 0), radius: r });
    d.lines.push([at(-r, 0), at(r, 0)], [at(0, -r), at(0, r)]);
    const quarter = (from: number): Pt[] => [at(0, 0), ...Array.from({ length: 13 }, (_, i) => at(r * Math.cos(rad(from + 7.5 * i)), r * Math.sin(rad(from + 7.5 * i))))];
    d.filled.push(quarter(90), quarter(270));
  }
  hoistTexts(d, size, id, measure);
  return d;
}

/**
 * A hoist origin's schematic `size` across: a square round a circle, crossed by lines the full size
 * through its middle on the point (the origin); its name centred on `labelAt`.
 */
export function hoistOriginTs(size: number, name: string, labelAt: Pt): MarkerDrawing | string {
  if (!(size > 0)) return "Set a Size over 0.";
  const d = empty();
  const h = size / 2;
  const s = size * 0.3;
  d.outlines.push([at(-s, -s), at(s, -s), at(s, s), at(-s, s)]);
  d.circles.push({ center: at(0, 0), radius: s * 0.7 });
  d.lines.push([at(-h, 0), at(h, 0)], [at(0, -h), at(0, h)]);
  if (name.trim()) d.texts.push({ at: labelAt, text: name.trim(), height: size * LABEL_SHARE, justify: "centre" });
  return d;
}

/** A hoist origin in one call to stage.wasm (op 2112); its name centred on labelAt here. */
export function hoistOrigin(size: number, name: string, labelAt: Pt): MarkerDrawing | string {
  if (!(size > 0)) return "Set a Size over 0.";
  const out = wasm.call(2112, [size]);
  if (out === NO_WASM) return hoistOriginTs(size, name, labelAt);
  const d = markerOf(shapesOfFlat(out as Float64Array)[0]!);
  if (name.trim()) d.texts.push({ at: labelAt, text: name.trim(), height: size * LABEL_SHARE, justify: "centre" });
  return d;
}

export type BridleType = "two" | "three" | "reversed";

/** how many legs each bridle type has */
export const BRIDLE_LEGS: Readonly<Record<BridleType, number>> = { two: 2, three: 3, reversed: 2 };

/**
 * A bridle's heights: the rigging point its legs hang from (a reversed bridle's one point), its
 * apex where the legs meet, and its trim, where its down leg meets the truss (a reversed bridle's
 * legs reach the truss there).
 */
export interface BridleHeights {
  readonly rigging: number;
  readonly apex: number;
  readonly trim: number;
}

export interface BridleLeg {
  /** where the leg reaches, in plan */
  readonly to: Pt;
  readonly length: number;
  /** from vertical, degrees */
  readonly angle: number;
}

export interface BridlePlan {
  readonly legs: BridleLeg[];
  /** the one leg straight up or down from the apex: a bridle's down leg to the truss, a reversed one's to its rigging point */
  readonly single: number;
}

/**
 * A bridle whose apex stands over `apex` in plan (a bridle's connection to the truss, a reversed
 * one's rigging point), its legs reaching `legs`: each leg's length and angle from vertical, from
 * how far it reaches across and how far it rises (from the apex to the rigging points, or from the
 * truss to a reversed bridle's apex). A message when the heights or points can't make one.
 */
export function bridle(type: BridleType, apex: Pt, legs: readonly Pt[], h: BridleHeights): BridlePlan | string {
  if (legs.length !== BRIDLE_LEGS[type]) return `A ${type === "three" ? "three" : "two"} leg bridle needs ${BRIDLE_LEGS[type]} leg points.`;
  if (!(h.trim < h.apex && h.apex < h.rigging)) return "Set the Trim Height under the Apex Height, under the Rigging Point Height.";
  const out = wasm.call(2109, [BRIDLE_CODE[type], apex.x, apex.y, h.rigging, h.apex, h.trim, ...flatPoints(legs)]);
  if (out === NO_WASM) return bridleTs(type, apex, legs, h);
  const flat = out as Float64Array;
  if (flat[0] === 0) return "Click each leg's point away from the apex.";
  return { legs: legs.map((to, i) => ({ to, length: flat[2 + 2 * i]!, angle: flat[3 + 2 * i]! })), single: flat[1]! };
}

const BRIDLE_CODE: Record<BridleType, number> = { two: 0, three: 1, reversed: 2 };

/** bridle's TypeScript body (the one that runs without stage.wasm). */
export function bridleTs(type: BridleType, apex: Pt, legs: readonly Pt[], h: BridleHeights): BridlePlan | string {
  if (legs.length !== BRIDLE_LEGS[type]) return `A ${type === "three" ? "three" : "two"} leg bridle needs ${BRIDLE_LEGS[type]} leg points.`;
  if (!(h.trim < h.apex && h.apex < h.rigging)) return "Set the Trim Height under the Apex Height, under the Rigging Point Height.";
  const rise = type === "reversed" ? h.apex - h.trim : h.rigging - h.apex;
  const out: BridleLeg[] = [];
  for (const to of legs) {
    const across = dist(apex, to);
    if (!(across > 1)) return "Click each leg's point away from the apex.";
    out.push({ to, length: Math.hypot(across, rise), angle: (Math.atan2(across, rise) * 180) / Math.PI });
  }
  return { legs: out, single: type === "reversed" ? h.rigging - h.apex : h.apex - h.trim };
}

/** Where along the line from `a` to `b` (0 at `a`, 1 at `b`) the point nearest `p` lies. */
export function alongLine(a: Pt, b: Pt, p: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  return len2 > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
}

/** pounds in a kilogram's weight */
const KG_PER_LB = 0.45359237;
/** a load's weight per length is shown per foot in an imperial drawing, per metre otherwise, mm */
const FOOT = 304.8;
const METRE = 1000;

/** Whether the drawing's `units` are imperial, its loads weighed in pounds. */
export function imperialUnits(units: string | undefined): boolean {
  return [25.4, 304.8, 914.4, 1609344].includes(millimetresPerUnit(units));
}

/** A weight typed as a number with lb or kg after it if wished (else pounds when `imperial`), in kg; null when it isn't one or is negative. */
export function parseWeight(text: string, imperial: boolean): number | null {
  const m = /^\s*(\d+(?:[.,]\d*)?|[.,]\d+)\s*(lbs?|#|kgs?)?\s*$/i.exec(text);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  const unit = (m[2] ?? (imperial ? "lb" : "kg")).toLowerCase();
  return unit.startsWith("kg") ? n : n * KG_PER_LB;
}

/** A weight in kg, as the drawing shows it: "150.00 lb" or "68.04 kg". */
export function formatWeight(kg: number, imperial: boolean): string {
  return imperial ? `${(kg / KG_PER_LB).toFixed(2)} lb` : `${kg.toFixed(2)} kg`;
}

/** A weight per length in kg per mm, as the drawing shows it: "100.00 lb/ft" or "148.82 kg/m". */
export function formatPerLength(kgPerMm: number, imperial: boolean): string {
  return imperial ? `${((kgPerMm * FOOT) / KG_PER_LB).toFixed(2)} lb/ft` : `${(kgPerMm * METRE).toFixed(2)} kg/m`;
}

/**
 * A distributed load's weights along `length` mm: `text` its weight per length (500/10 is 500 per
 * 10 of the drawing's units, a bare weight per foot or metre) or, `total`, its whole weight. Its
 * whole weight in kg and its weight per mm, or why it can't be read.
 */
export function distributedWeights(text: string, total: boolean, length: number, units: string | undefined): { total: number; perMm: number } | string {
  const imperial = imperialUnits(units);
  if (!(length > 0)) return "Click points apart for the load.";
  if (total) {
    const kg = parseWeight(text, imperial);
    return kg === null ? "Set the load's Total Weight: a number, lb or kg after it if you like." : { total: kg, perMm: kg / length };
  }
  const [w, per, extra] = text.split("/");
  const kg = parseWeight(w ?? "", imperial);
  const over = per === undefined ? (imperial ? FOOT : METRE) : parseLength(per, units);
  if (kg === null || extra !== undefined || over === null || !(over > 0)) return "Set the load's Distributed Weight: a weight, or a weight / the length it's spread over (500/10).";
  return { total: (kg / over) * length, perMm: kg / over };
}

/**
 * A point load's generic schematic `size` across on the origin: a circle with its legend over it,
 * and its label's lines (`textSize` high) stacked beside it to the right, the block turned
 * `labelAngle` degrees about the circle's centre.
 */
export function pointLoad(size: number, legend: string, label: readonly string[], textSize: number, labelAngle: number): MarkerDrawing {
  const out = wasm.call(2113, [size]);
  if (out === NO_WASM) return pointLoadTs(size, legend, label, textSize, labelAngle);
  const d = markerOf(shapesOfFlat(out as Float64Array)[0]!);
  pointLoadTexts(d, size / 2, legend, label, textSize, labelAngle);
  return d;
}

/** pointLoad's TypeScript body (the one that runs without stage.wasm). */
export function pointLoadTs(size: number, legend: string, label: readonly string[], textSize: number, labelAngle: number): MarkerDrawing {
  const d = empty();
  const r = size / 2;
  d.circles.push({ center: at(0, 0), radius: r });
  pointLoadTexts(d, r, legend, label, textSize, labelAngle);
  return d;
}

/** pointLoad's texts: the legend over the circle, and the label's lines beside it, the block turned labelAngle about its centre. */
function pointLoadTexts(d: Draft, r: number, legend: string, label: readonly string[], textSize: number, labelAngle: number): void {
  if (legend.trim()) d.texts.push({ at: at(0, 0), text: legend.trim(), height: textSize * 0.6, justify: "centre" });
  const lines = label.filter((t) => t.trim());
  const c = Math.cos(rad(labelAngle));
  const s = Math.sin(rad(labelAngle));
  lines.forEach((text, i) => {
    // the block centred on the circle's middle, each line under the last
    const x = r + textSize * 0.6;
    const y = textSize * 0.7 * (lines.length - 1) - textSize * 1.4 * i;
    d.texts.push({ at: at(x * c - y * s, x * s + y * c), text: text.trim(), height: textSize, justify: "left", angle: labelAngle });
  });
}

/**
 * A distributed load along `path`: the path, and its label's lines (`textSize` high) stacked level
 * beside its middle, on its left (above a path drawn left to right).
 */
export function distributedLoad(path: readonly Pt[], label: readonly string[], textSize: number): MarkerDrawing | string {
  if (path.length < 2) return "Click at least two points for the load.";
  if (!(pathLength(path) > 0)) return "Click points apart for the load.";
  const lines = label.filter((t) => t.trim());
  const out = wasm.call(2108, [lines.length, textSize, ...flatPoints(path)]);
  if (out === NO_WASM) return distributedLoadTs(path, label, textSize);
  const flat = out as Float64Array;
  const d = markerOf(shapesOfFlat(flat.slice(4))[0]!);
  const justify: MarkerText["justify"] = flat[2] === 2 ? "right" : flat[2] === 1 ? "left" : "centre";
  lines.forEach((text, k) => d.texts.push({ at: at(flat[0]!, flat[1]! - flat[3]! * k), text: text.trim(), height: textSize, justify }));
  return d;
}

/** distributedLoad's TypeScript body (the one that runs without stage.wasm). */
export function distributedLoadTs(path: readonly Pt[], label: readonly string[], textSize: number): MarkerDrawing | string {
  if (path.length < 2) return "Click at least two points for the load.";
  const lens = path.slice(1).map((q, i) => dist(path[i], q));
  const total = lens.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return "Click points apart for the load.";
  const d = empty();
  d.lines.push([...path]);
  let left = total / 2;
  let i = 0;
  while (i < lens.length - 1 && left > lens[i]) left -= lens[i++];
  const u = at((path[i + 1].x - path[i].x) / lens[i], (path[i + 1].y - path[i].y) / lens[i]);
  const mid = at(path[i].x + u.x * left, path[i].y + u.y * left);
  // the block on the path's left: centred beside a steep path, else above or below its middle
  const n = at(-u.y, u.x);
  const lines = label.filter((t) => t.trim());
  const pitch = textSize * 1.4;
  const steep = Math.abs(n.y) < 0.5;
  const top = steep ? mid.y + (pitch * (lines.length - 1)) / 2 : n.y > 0 ? mid.y + textSize + pitch * (lines.length - 1) : mid.y - textSize;
  const x = steep ? mid.x + Math.sign(n.x) * textSize * 0.6 : mid.x;
  const justify = steep ? (n.x < 0 ? "right" : "left") : "centre";
  lines.forEach((text, k) => d.texts.push({ at: at(x, top - pitch * k), text: text.trim(), height: textSize, justify }));
  return d;
}

/** A junction's kind: how many ways its chords run out of its block (corner 2, tee 3, cross 4, cube 6). */
export type JunctionKind = "corner" | "tee" | "cross" | "cube";
/** Each kind's arms: the unit directions its chords run, in x, y and z (z up). */
export const JUNCTION_ARMS: Readonly<Record<JunctionKind, readonly (readonly [number, number, number])[]>> = {
  corner: [[1, 0, 0], [0, 1, 0]],
  tee: [[1, 0, 0], [-1, 0, 0], [0, 1, 0]],
  cross: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]],
  cube: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
};

/** Why a junction block, base plate or tower can't be drawn, or null. A block is as wide as its truss. */
export function junctionProblem(width: number, chord: number): string | null {
  if (!(chord > 0)) return "Set a Chord Width over 0.";
  if (!(width > 2 * chord)) return "The junction must be wider than two chord widths.";
  return null;
}

/**
 * A junction block at the origin, as wide as the truss (`width`) with its chords (`chord`) running
 * out along each of its kind's arms, one arm's length (a width) from its block: a square block and
 * the two lines of each arm in plan, a vertical arm (a cube's) as a circle of its chords.
 */
export function junction(kind: JunctionKind, width: number, chord: number): MarkerDrawing | string {
  const problem = junctionProblem(width, chord);
  if (problem) return problem;
  const out = wasm.call(2103, [kind, width, chord]);
  return out !== NO_WASM ? markerOf(shapesOfFlat(out as Float64Array)[0]!) : junctionTs(kind, width, chord);
}

/** junction's TypeScript body (the one that runs without stage.wasm). */
export function junctionTs(kind: JunctionKind, width: number, chord: number): MarkerDrawing | string {
  const problem = junctionProblem(width, chord);
  if (problem) return problem;
  const h = width / 2;
  const yc = h - chord / 2;
  const d = empty();
  d.outlines.push([at(-h, -h), at(h, -h), at(h, h), at(-h, h)]);
  for (const arm of JUNCTION_ARMS[kind]) {
    if (arm[2] !== 0) {
      if (arm[2] > 0) d.circles.push({ center: at(0, 0), radius: yc });
      continue;
    }
    // across the arm: the chords' two lines, from the block's face out an arm's length
    const u = arm[0] !== 0 ? at(0, 1) : at(1, 0);
    for (const o of [-yc, yc]) d.lines.push([at(u.x * o + arm[0] * h, u.y * o + arm[1] * h), at(u.x * o + arm[0] * (h + width), u.y * o + arm[1] * (h + width))]);
  }
  return d;
}

/** A base plate, `size` square, at the origin: its outline and a cross on it, in one call to stage.wasm (op 2114). */
export function basePlate(size: number): MarkerDrawing | string {
  if (!(size > 0)) return "Set the plate's Size over 0.";
  const out = wasm.call(2114, [size]);
  return out !== NO_WASM ? markerOf(shapesOfFlat(out as Float64Array)[0]!) : basePlateTs(size);
}

/** basePlate's TypeScript body (the one that runs without stage.wasm). */
export function basePlateTs(size: number): MarkerDrawing | string {
  if (!(size > 0)) return "Set the plate's Size over 0.";
  const h = size / 2;
  const d = empty();
  d.outlines.push([at(-h, -h), at(h, -h), at(h, h), at(-h, h)]);
  d.lines.push([at(-h, -h), at(h, h)], [at(h, -h), at(-h, h)]);
  return d;
}

/**
 * A tower of truss section `t` standing at the origin: its four chords seen from above, each a
 * square the chord's width, within the tower's outline; its footprint in plan.
 */
export function tower(t: TrussSection): MarkerDrawing | string {
  const problem = sectionProblem(t) ?? junctionProblem(t.width, t.chord);
  if (problem) return problem;
  const out = wasm.call(2104, [t.width, t.chord]);
  return out !== NO_WASM ? markerOf(shapesOfFlat(out as Float64Array)[0]!) : towerTs(t);
}

/** tower's TypeScript body (the one that runs without stage.wasm). */
export function towerTs(t: TrussSection): MarkerDrawing | string {
  const problem = sectionProblem(t) ?? junctionProblem(t.width, t.chord);
  if (problem) return problem;
  const h = t.width / 2;
  const yc = h - t.chord / 2;
  const c = t.chord / 2;
  const d = empty();
  d.outlines.push([at(-h, -h), at(h, -h), at(h, h), at(-h, h)]);
  for (const [x, y] of [[-yc, -yc], [yc, -yc], [yc, yc], [-yc, yc]]) d.outlines.push([at(x - c, y - c), at(x + c, y - c), at(x + c, y + c), at(x - c, y + c)]);
  return d;
}
