// The sightline coverage of the stage, in plan: whether a seat can see a point of the stage past the
// occluders (the proscenium, masking, any walls), each given as a segment in the stage's frame. A seat
// sees a point when the straight line between them meets no occluder. Heights and the audience's rake
// aren't tested. Seats past MAX_SEATS are sampled evenly so the map stays quick. Pure: it draws nothing.

import type { Pt, Shape } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { toStage, type StageFrame, type StagePoint } from "./stageFrame.ts";
import type { Seat } from "./sightlineSeats.ts";
import { wasm } from "./wasm.ts";

/** An occluder's segment, in stage terms. */
export interface Wall {
  readonly a: StagePoint;
  readonly b: StagePoint;
}

/** A rectangle of the stage, in stage terms. */
export interface StageRect {
  readonly across0: number;
  readonly across1: number;
  readonly up0: number;
  readonly up1: number;
}

/** The most seats a map counts; a longer audience is sampled evenly down to this. */
export const MAX_SEATS = 300;

/**
 * A map's grid: `percent` is the share of the counted seats that see each cell's centre (0 to 100), cells
 * row by row from the upstage row; `seatScores` each counted seat's share of the cells it sees (0 to 100).
 */
export interface Coverage {
  readonly cols: number;
  readonly rows: number;
  readonly rect: StageRect;
  readonly percent: Float32Array;
  readonly seatScores: Float32Array;
  /** the seats counted, in the order of seatScores */
  readonly counted: readonly Seat[];
  /** how many seats the audience has */
  readonly total: number;
}

export interface CoverageStats {
  /** the average seat's share of the stage it sees, 0 to 100 */
  readonly average: number;
  /** the worst counted seat's share */
  readonly worst: number;
  /** the share of the stage every counted seat sees */
  readonly everyone: number;
  /** the share of the stage fewer than half the counted seats see */
  readonly underHalf: number;
}

const EPS = 1e-6;

/** The turn of the path p to r through q: positive when r is anticlockwise of the direction p to q. */
function turn(p: StagePoint, q: StagePoint, r: StagePoint): number {
  return (q.across - p.across) * (r.up - p.up) - (q.up - p.up) * (r.across - p.across);
}

const sign = (v: number): number => (v > EPS ? 1 : v < -EPS ? -1 : 0);

/** Whether r lies within the box of the segment pq (used once it is known to be on its line). */
function within(p: StagePoint, q: StagePoint, r: StagePoint): boolean {
  return Math.min(p.across, q.across) - EPS <= r.across && r.across <= Math.max(p.across, q.across) + EPS && Math.min(p.up, q.up) - EPS <= r.up && r.up <= Math.max(p.up, q.up) + EPS;
}

/** Whether the segments ab and cd meet, touching at an end or lying along one another included. */
export function segmentsMeet(a: StagePoint, b: StagePoint, c: StagePoint, d: StagePoint): boolean {
  const d1 = sign(turn(c, d, a));
  const d2 = sign(turn(c, d, b));
  const d3 = sign(turn(a, b, c));
  const d4 = sign(turn(a, b, d));
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (d1 === 0 && within(c, d, a)) || (d2 === 0 && within(c, d, b)) || (d3 === 0 && within(a, b, c)) || (d4 === 0 && within(a, b, d));
}

/** Whether a seat at `seat` sees `point` in plan: no occluder meets the straight line between them. */
export function seesPoint(seat: StagePoint, point: StagePoint, occluders: readonly Wall[]): boolean {
  return !occluders.some((w) => segmentsMeet(seat, point, w.a, w.b));
}

/** The seats to count: all of them, or `max` spread evenly along the list. From stage.wasm when it is in use (the indexes). */
export function sampleSeats(seats: readonly Seat[], max = MAX_SEATS): Seat[] {
  if (seats.length <= max) return [...seats];
  const out = wasm.call(4103, [new Float64Array([seats.length, max])]);
  if (out === NO_WASM) return sampleSeatsTs(seats, max);
  return Array.from(out as Float64Array, (i) => seats[i]!);
}

/** sampleSeats' TypeScript body (the one that runs without stage.wasm). */
export function sampleSeatsTs(seats: readonly Seat[], max = MAX_SEATS): Seat[] {
  if (seats.length <= max) return [...seats];
  const step = seats.length / max;
  return Array.from({ length: max }, (_, i) => seats[Math.floor(i * step)]!);
}

/** The centre of each cell of a grid, row by row from the upstage row. */
export function cellCentres(rect: StageRect, cols: number, rows: number): StagePoint[] {
  const dA = (rect.across1 - rect.across0) / cols;
  const dU = (rect.up1 - rect.up0) / rows;
  const out: StagePoint[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push({ across: rect.across0 + (c + 0.5) * dA, up: rect.up1 - (r + 0.5) * dU });
  return out;
}

/** A grid's column or row count as the map uses it: at least 1 and whole; an infinite count has no cells (as NaN has none). */
function axisCount(n: number): number {
  return Number.isFinite(n) ? Math.max(1, Math.floor(n)) : NaN;
}

/** Each counted seat's and each cell's view of the stage, as coverage (see Coverage). */
export function coverageGrid(seats: readonly Seat[], rect: StageRect, cols: number, rows: number, occluders: readonly Wall[]): Coverage {
  const c = axisCount(cols);
  const r = axisCount(rows);
  const counted = sampleSeats(seats);
  const flat = new Float64Array(7 + 4 * occluders.length + 1 + 2 * counted.length);
  flat[0] = c;
  flat[1] = r;
  flat.set([rect.across0, rect.across1, rect.up0, rect.up1], 2);
  flat[6] = occluders.length;
  occluders.forEach((w, k) => flat.set([w.a.across, w.a.up, w.b.across, w.b.up], 7 + 4 * k));
  const s0 = 7 + 4 * occluders.length;
  flat[s0] = counted.length;
  counted.forEach((s, i) => flat.set([s.across, s.up], s0 + 1 + 2 * i));
  const out = wasm.call(4101, [flat]);
  return out !== NO_WASM ? coverageOfFlat(out as Float64Array, c, r, rect, counted, seats.length) : coverageGridTs(seats, rect, c, r, occluders);
}

/** The map's answer from stage.wasm: the counts per counted seat and per cell, divided here as coverageGridTs divides them. */
function coverageOfFlat(flat: ArrayLike<number>, c: number, r: number, rect: StageRect, counted: readonly Seat[], total: number): Coverage {
  const cells = flat[1]!;
  const seatScores = new Float32Array(counted.length);
  for (let i = 0; i < counted.length; i++) seatScores[i] = (100 * flat[2 + i]!) / cells;
  const seenAt = 2 + counted.length;
  const percent = new Float32Array(cells);
  for (let k = 0; k < cells; k++) percent[k] = counted.length ? (100 * flat[seenAt + k]!) / counted.length : 0;
  return { cols: c, rows: r, rect, percent, seatScores, counted, total };
}

/** coverageGrid's TypeScript body (the one that runs without stage.wasm). */
export function coverageGridTs(seats: readonly Seat[], rect: StageRect, cols: number, rows: number, occluders: readonly Wall[]): Coverage {
  const c = axisCount(cols);
  const r = axisCount(rows);
  const counted = sampleSeats(seats);
  const points = cellCentres(rect, c, r);
  const cells = points.length;
  const seen = new Uint32Array(cells);
  const seatScores = new Float32Array(counted.length);
  counted.forEach((seat, i) => {
    let n = 0;
    const from = { across: seat.across, up: seat.up };
    for (let k = 0; k < cells; k++) {
      if (seesPoint(from, points[k], occluders)) {
        n++;
        seen[k]++;
      }
    }
    seatScores[i] = (100 * n) / cells;
  });
  const percent = new Float32Array(cells);
  for (let k = 0; k < cells; k++) percent[k] = counted.length ? (100 * seen[k]) / counted.length : 0;
  return { cols: c, rows: r, rect, percent, seatScores, counted, total: seats.length };
}

/**
 * The overall figures of a coverage: a seat's average and worst share, and the stage every seat or under half of them see.
 * From stage.wasm when it is in use, in one call (the sums and counts; the figures are the same to the bit).
 */
export function coverageStats(cov: Coverage): CoverageStats {
  const n = cov.seatScores.length;
  const flat = new Float64Array(2 + n + cov.percent.length);
  flat[0] = n;
  flat[1] = cov.percent.length;
  flat.set(cov.seatScores, 2);
  flat.set(cov.percent, 2 + n);
  const out = wasm.call(4102, [flat]);
  if (out === NO_WASM) return coverageStatsTs(cov);
  const f = out as Float64Array;
  return { average: f[0]!, worst: f[1]!, everyone: f[2]!, underHalf: f[3]! };
}

/** coverageStats' TypeScript body (the one that runs without stage.wasm). */
export function coverageStatsTs(cov: Coverage): CoverageStats {
  const n = cov.seatScores.length;
  const cells = cov.percent.length;
  let sum = 0;
  let worst = Infinity;
  for (const v of cov.seatScores) {
    sum += v;
    worst = Math.min(worst, v);
  }
  let all = 0;
  let under = 0;
  for (const v of cov.percent) {
    if (v >= 100 - EPS) all++;
    if (v < 50) under++;
  }
  return {
    average: n ? sum / n : 0,
    worst: n ? worst : 0,
    everyone: cells ? (100 * all) / cells : 0,
    underHalf: cells ? (100 * under) / cells : 0,
  };
}

/** The most chords an arc may be drawn with: more would never finish (the TypeScript and stage.wasm both refuse it). */
export const MAX_ARC_STEPS = 100000;

/**
 * The edges of a drawn shape as walls in the stage's frame: a line's, a rectangle's, a polygon's or polyline's sides, an
 * arc's as short chords. From stage.wasm when it is in use (the chords are sampled and the walls made there).
 */
export function wallsOf(shape: Shape, frame: StageFrame): Wall[] {
  const flat = wallsInput(shape, frame);
  if (flat === null) return [];
  const out = wasm.call(4104, [flat]);
  if (out === NO_WASM) return wallsOfTs(shape, frame);
  const f = out as Float64Array;
  const walls: Wall[] = [];
  for (let k = 0; k < f[0]!; k++) {
    const b = 1 + 4 * k;
    walls.push({ a: { across: f[b]!, up: f[b + 1]! }, b: { across: f[b + 2]!, up: f[b + 3]! } });
  }
  return walls;
}

/** wallsOf's input for stage.wasm (see sightline_coverage.rs), or null when the shape has no walls (as the TypeScript gives none). */
function wallsInput(shape: Shape, frame: StageFrame): Float64Array | null {
  const head = [0, frame.x, frame.y, frame.upDeg];
  switch (shape.kind) {
    case "line":
    case "rect":
    case "polygon":
    case "polyline": {
      const closed = shape.kind === "line" ? false : shape.kind === "polyline" ? shape.closed : true;
      const flat = new Float64Array(head.length + 2 + 2 * shape.points.length);
      flat.set(head, 0);
      flat[4] = closed ? 1 : 0;
      flat[5] = shape.points.length;
      shape.points.forEach((p, k) => {
        flat[6 + 2 * k] = p.x;
        flat[7 + 2 * k] = p.y;
      });
      return flat;
    }
    case "arc": {
      const rx = shape.rx ?? 0;
      if (!shape.center || rx <= 0) return null;
      const ry = shape.ry ?? rx;
      const sweep = shape.sweepAngle ?? 360;
      if (Math.max(8, Math.ceil(Math.abs(sweep) / 6)) > MAX_ARC_STEPS) throw new RangeError(`an arc takes at most ${MAX_ARC_STEPS} steps`);
      const flat = new Float64Array([1, frame.x, frame.y, frame.upDeg, shape.center.x, shape.center.y, rx, ry, shape.startAngle ?? 0, sweep]);
      return flat;
    }
    default:
      return null;
  }
}

/** wallsOf's TypeScript body (the one that runs without stage.wasm). */
export function wallsOfTs(shape: Shape, frame: StageFrame): Wall[] {
  const chain = (pts: readonly Pt[], closed: boolean): Wall[] => {
    const s = pts.map((p) => toStage(frame, p));
    const out: Wall[] = [];
    for (let i = 0; i + 1 < s.length; i++) out.push({ a: s[i], b: s[i + 1] });
    if (closed && s.length > 2) out.push({ a: s[s.length - 1], b: s[0] });
    return out;
  };
  switch (shape.kind) {
    case "line":
      return chain(shape.points, false);
    case "rect":
    case "polygon":
      return chain(shape.points, true);
    case "polyline":
      return chain(shape.points, shape.closed);
    case "arc": {
      const rx = shape.rx ?? 0;
      if (!shape.center || rx <= 0) return [];
      const ry = shape.ry ?? rx;
      const sweep = shape.sweepAngle ?? 360;
      const full = Math.abs(sweep) >= 360;
      const steps = Math.max(8, Math.ceil(Math.abs(sweep) / 6));
      if (steps > MAX_ARC_STEPS) throw new RangeError(`an arc takes at most ${MAX_ARC_STEPS} steps`);
      const pts: Pt[] = [];
      for (let k = 0; k < (full ? steps : steps + 1); k++) {
        const t = ((shape.startAngle ?? 0) + (sweep * k) / steps) * (Math.PI / 180);
        pts.push({ x: shape.center.x + rx * Math.cos(t), y: shape.center.y + ry * Math.sin(t) });
      }
      return chain(pts, full);
    }
    default:
      return [];
  }
}
