// The outline's point clean-up (outlines.ts's dropRepeats): a point that repeats the one before it, within 1e-7 on each
// axis, is dropped, and so is a last point that repeats the first. Routed to the module (op 6701, ../rust/src/outline_points.rs).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface XY {
  x: number;
  y: number;
}

/** Copies of the points without repeats in a row, and without a last point that repeats the first. */
// The fast lane's arrays (2026-12-21): the points' x, y pairs and the kept points, both kept from call to call (made again only
// when the point count changes; the kept points never outnumber the input).
let DROP_IN = new Float64Array(0);
let DROP_OUT = new Float64Array(0);
export function dropRepeats(pts: readonly XY[]): XY[] {
  const n = pts.length * 2;
  if (DROP_IN.length !== n) {
    DROP_IN = new Float64Array(n);
    DROP_OUT = new Float64Array(n);
  }
  for (let i = 0; i < pts.length; i++) {
    DROP_IN[2 * i] = pts[i]!.x;
    DROP_IN[2 * i + 1] = pts[i]!.y;
  }
  const k = wasm.fastInto(6701, DROP_IN, DROP_OUT);
  if (k < 0) return dropRepeatsTs(pts);
  const res: XY[] = [];
  for (let i = 0; i + 1 < k; i += 2) res.push({ x: DROP_OUT[i]!, y: DROP_OUT[i + 1]! });
  return res;
}

/** dropRepeats in TypeScript alone: the fallback where the module is not in use, and what its check compares with. */
export function dropRepeatsTs(pts: readonly XY[]): XY[] {
  const out: XY[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || !samePoint(last, p)) out.push({ x: p.x, y: p.y });
  }
  while (out.length > 1 && samePoint(out[0], out[out.length - 1])) out.pop();
  return out;
}

const EPS = 1e-7;

function samePoint(a: XY, b: XY): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
}

/**
 * Text Along Path's placement of every traced point, all glyphs in one call (op 6702). `params` is [sx, sy, drop];
 * `glyphs` is five numbers per drawn glyph (the spot's x and y, its cos and sin, and mid); `runs` a pair per traced
 * polyline (its glyph's index, its point count); `pts` the polylines' x, y pairs in order. Returns the placed x, y pairs.
 */
export function placeAlongPath(params: readonly number[], glyphs: readonly number[], runs: readonly number[], pts: readonly number[]): number[] {
  const out = wasm.call(6702, [Float64Array.from(params), Float64Array.from(glyphs), Float64Array.from(runs), Float64Array.from(pts)]);
  if (out === NO_WASM) return placeAlongPathTs(params, glyphs, runs, pts);
  return Array.from(out as ArrayLike<number>);
}

/** A run of points for chaining, with whether it is closed. */
export interface ChainRun {
  readonly pts: readonly XY[];
  readonly closed: boolean;
}

/** A chain: the runs' indices in chain order, whether the ends meet, and the joined points. */
export interface ChainOut {
  readonly order: number[];
  readonly closed: boolean;
  readonly pts: XY[];
}

/**
 * Joins open runs whose ends meet within `tol` into chains (compose.ts's chainSegments, which keeps its keys). Routed to
 * the module (op 6703). A run that meets no other is left out.
 */
export function chainRuns(runs: readonly ChainRun[], tol: number): ChainOut[] {
  const count = runs.reduce((n, r) => n + r.pts.length, 0);
  const flat = new Float64Array(count * 2);
  const meta: number[] = [];
  let at = 0;
  for (const r of runs) {
    r.pts.forEach((p, i) => {
      flat[2 * (at + i)] = p.x;
      flat[2 * (at + i) + 1] = p.y;
    });
    at += r.pts.length;
    meta.push(r.pts.length, r.closed ? 1 : 0);
  }
  const out = wasm.call(6703, [flat, Float64Array.from(meta), Float64Array.from([tol])]);
  if (out === NO_WASM) return chainRunsTs(runs, tol);
  const [header, points] = out as [Float64Array, Float64Array];
  const chains: ChainOut[] = [];
  let p = 0;
  let q = 0;
  while (p < header.length) {
    const closed = header[p] === 1;
    const k = header[p + 1]!;
    const order = Array.from(header.slice(p + 2, p + 2 + k));
    const m = header[p + 2 + k]!;
    p += 3 + k;
    const pts: XY[] = [];
    for (let i = 0; i < m; i++) pts.push({ x: points[2 * (q + i)]!, y: points[2 * (q + i) + 1]! });
    q += m;
    chains.push({ order, closed, pts });
  }
  return chains;
}

/** chainRuns in TypeScript alone: the fallback where the module is not in use, and what its check compares with. */
export function chainRunsTs(runs: readonly ChainRun[], tol: number): ChainOut[] {
  const used: boolean[] = runs.map(() => false);
  const chains: ChainOut[] = [];
  for (let i = 0; i < runs.length; i++) {
    if (used[i] || !isOpenRun(runs[i]!)) continue;
    used[i] = true;
    const order: number[] = [i];
    let pts: XY[] = [...runs[i]!.pts];
    while (!meets(pts, tol)) {
      const join = findJoin(runs, used, pts, tol);
      if (!join) break;
      used[join.index] = true;
      pts = join.pts;
      if (join.atEnd) order.push(join.index);
      else order.unshift(join.index);
    }
    if (order.length < 2) continue;
    const closed = meets(pts, tol);
    if (closed) pts.pop();
    chains.push({ order, closed, pts });
  }
  return chains;
}

function near(a: XY, b: XY, tol: number): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= tol;
}

function isOpenRun(run: ChainRun): boolean {
  return !run.closed && run.pts.length >= 2;
}

/** True when the chain's ends meet and it has at least four points (three distinct ones). */
function meets(pts: readonly XY[], tol: number): boolean {
  return pts.length >= 4 && near(pts[0]!, pts[pts.length - 1]!, tol);
}

/** joinPts: the chain with the run joined on at one end (the run reversed where they meet), or null. */
function joinPts(pts: readonly XY[], run: readonly XY[], tol: number): { pts: XY[]; atEnd: boolean } | null {
  const head = pts[0]!;
  const tail = pts[pts.length - 1]!;
  const first = run[0]!;
  const last = run[run.length - 1]!;
  if (near(tail, first, tol)) return { pts: [...pts, ...run.slice(1)], atEnd: true };
  if (near(tail, last, tol)) return { pts: [...pts, ...run.slice(0, -1).reverse()], atEnd: true };
  if (near(head, last, tol)) return { pts: [...run.slice(0, -1), ...pts], atEnd: false };
  if (near(head, first, tol)) return { pts: [...run.slice(1).reverse(), ...pts], atEnd: false };
  return null;
}

/** findJoin: the first unused open run that meets either end of the chain, with the chain joined on. */
function findJoin(runs: readonly ChainRun[], used: readonly boolean[], pts: readonly XY[], tol: number): { index: number; pts: XY[]; atEnd: boolean } | null {
  for (let j = 0; j < runs.length; j++) {
    if (used[j] || !isOpenRun(runs[j]!)) continue;
    const joined = joinPts(pts, runs[j]!.pts, tol);
    if (joined) return { index: j, ...joined };
  }
  return null;
}

/** placeAlongPath in TypeScript alone: the fallback where the module is not in use, and what its check compares with. */
export function placeAlongPathTs(params: readonly number[], glyphs: readonly number[], runs: readonly number[], pts: readonly number[]): number[] {
  const [sx, sy, drop] = params;
  const out: number[] = [];
  let at = 0;
  for (let r = 0; r + 1 < runs.length; r += 2) {
    const g = runs[r] * 5;
    const n = runs[r + 1];
    const [px, py, cos, sin, mid] = glyphs.slice(g, g + 5);
    for (let k = at; k < at + n; k++) {
      const u = (pts[2 * k] - mid) * sx;
      const v = pts[2 * k + 1] * sy + drop;
      out.push(px + u * cos - v * sin, py + u * sin + v * cos);
    }
    at += n;
  }
  return out;
}
