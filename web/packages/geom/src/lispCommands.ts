// The pure geometry of the CAD plug-in LISP commands (modify.ts, draw.ts): which side of a directed segment a point lies
// on, the distance from a point to a segment, the start and sweep of an arc, the arc through a radius, and the trim of a
// line at a point. Points are plain numbers ([x, y, z]), with no editor, document or message in them: the commands keep
// their parsing, the guest document and their messages, and call these. Each export runs in the geom module
// (rust/src/lisp_commands.rs, module 28, ops 2800 to 2805) once a program hands the module over, and in its ...Ts body until
// then or if the module traps; the values are the same to the bit.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type V3 = readonly [number, number, number];

const TAU = 2 * Math.PI;

const angleRad = (a: readonly number[], b: readonly number[]): number => Math.atan2((b[1] ?? 0) - (a[1] ?? 0), (b[0] ?? 0) - (a[0] ?? 0));
const dist2 = (a: readonly number[], b: readonly number[]): number => Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));
const degOf = (r: number): number => (r * 180) / Math.PI;
const turn2 = (r: number): number => ((r % TAU) + TAU) % TAU;

// ---- sides and distances -----------------------------------------------------------------------

/** The side of a directed segment a point lies on: +1 left, -1 right. */
export function sideOfTs(a: readonly number[], b: readonly number[], p: readonly number[]): number {
  const dx = (b[0] ?? 0) - (a[0] ?? 0);
  const dy = (b[1] ?? 0) - (a[1] ?? 0);
  const cross = dx * ((p[1] ?? 0) - (a[1] ?? 0)) - dy * ((p[0] ?? 0) - (a[0] ?? 0));
  return cross >= 0 ? 1 : -1;
}

/** The distance from a point to a segment (a, b), in the plane. */
export function distToSegmentTs(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const dx = (b[0] ?? 0) - (a[0] ?? 0);
  const dy = (b[1] ?? 0) - (a[1] ?? 0);
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, (((p[0] ?? 0) - (a[0] ?? 0)) * dx + ((p[1] ?? 0) - (a[1] ?? 0)) * dy) / l2));
  return Math.hypot((a[0] ?? 0) + t * dx - (p[0] ?? 0), (a[1] ?? 0) + t * dy - (p[1] ?? 0));
}

/** The side of a directed segment each point of a list lies on (+1 left, -1 right). */
export function sideOf(a: readonly number[], b: readonly number[], p: readonly number[]): number {
  const out = wasm.call(2800, [Float64Array.of(a[0] ?? 0, a[1] ?? 0, b[0] ?? 0, b[1] ?? 0, p[0] ?? 0, p[1] ?? 0)]);
  return out === NO_WASM ? sideOfTs(a, b, p) : (out as number);
}

/** The distance from a point to a segment, in the plane. */
export function distToSegment(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const out = wasm.call(2801, [Float64Array.of(p[0] ?? 0, p[1] ?? 0, a[0] ?? 0, a[1] ?? 0, b[0] ?? 0, b[1] ?? 0)]);
  return out === NO_WASM ? distToSegmentTs(p, a, b) : (out as number);
}

/** The distance from one point to each segment of a polyline, the segments as (ax, ay, bx, by) in a row: the batch form. */
export function distsToSegmentsTs(p: readonly number[], segs: readonly (readonly number[])[]): number[] {
  return segs.map((s) => distToSegmentTs(p, [s[0] ?? 0, s[1] ?? 0], [s[2] ?? 0, s[3] ?? 0]));
}

export function distsToSegments(p: readonly number[], segs: readonly (readonly number[])[]): number[] {
  const flat = new Float64Array(segs.length * 4);
  segs.forEach((s, i) => {
    flat[4 * i] = s[0] ?? 0;
    flat[4 * i + 1] = s[1] ?? 0;
    flat[4 * i + 2] = s[2] ?? 0;
    flat[4 * i + 3] = s[3] ?? 0;
  });
  const out = wasm.call(2805, [Float64Array.of(p[0] ?? 0, p[1] ?? 0), flat]);
  return out === NO_WASM ? distsToSegmentsTs(p, segs) : Array.from(out as Float64Array);
}

// ---- arcs ----------------------------------------------------------------------------------------

/** Start and sweep (degrees) of the counter-clockwise arc from s to e about c. */
export function sweepCcwTs(c: readonly number[], s: readonly number[], e: readonly number[]): { start: number; sweep: number } {
  const a1 = angleRad(c, s);
  return { start: degOf(a1), sweep: degOf(turn2(angleRad(c, e) - a1)) };
}

/** The arc from s to e of radius r whose centre lies to the left of s to e (the minor arc counter-clockwise); null when there is none. */
export function arcWithRadiusTs(s: V3, e: V3, r: number): { c: V3; start: number; sweep: number } | null {
  const h = dist2(s, e) / 2;
  if (h <= 0 || h > r + 1e-9) return null;
  const d = Math.sqrt(Math.max(0, r * r - h * h));
  const len = dist2(s, e);
  const nx = -(e[1] - s[1]) / len;
  const ny = (e[0] - s[0]) / len;
  const c: V3 = [(s[0] + e[0]) / 2 + nx * d, (s[1] + e[1]) / 2 + ny * d, s[2]];
  return { c, ...sweepCcwTs(c, s, e) };
}

export function sweepCcw(c: readonly number[], s: readonly number[], e: readonly number[]): { start: number; sweep: number } {
  const out = wasm.call(2802, [Float64Array.of(c[0] ?? 0, c[1] ?? 0, s[0] ?? 0, s[1] ?? 0, e[0] ?? 0, e[1] ?? 0)]);
  if (out === NO_WASM) return sweepCcwTs(c, s, e);
  const v = out as Float64Array;
  return { start: v[0] ?? NaN, sweep: v[1] ?? NaN };
}

export function arcWithRadius(s: V3, e: V3, r: number): { c: V3; start: number; sweep: number } | null {
  const out = wasm.call(2803, [Float64Array.of(s[0], s[1], s[2], e[0], e[1], e[2], r)]);
  if (out === NO_WASM) return arcWithRadiusTs(s, e, r);
  const v = out as Float64Array;
  if (v.length === 0) return null;
  return { c: [v[0] ?? NaN, v[1] ?? NaN, v[2] ?? NaN], start: v[3] ?? NaN, sweep: v[4] ?? NaN };
}

// ---- lines ---------------------------------------------------------------------------------------

/** The line (a, b) cut at point t, keeping the part that holds the pick point. */
export function trimLineTs(a: V3, b: V3, t: V3, pick: V3): { a: V3; b: V3 } {
  const d = [b[0] - a[0], b[1] - a[1]];
  const len2 = d[0] * d[0] + d[1] * d[1];
  const param = (p: V3): number => ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / len2;
  return param(pick) > param(t) ? { a: [...t], b: [...b] } : { a: [...a], b: [...t] };
}

export function trimLine(a: V3, b: V3, t: V3, pick: V3): { a: V3; b: V3 } {
  const out = wasm.call(2804, [Float64Array.of(...a, ...b, ...t, ...pick)]);
  if (out === NO_WASM) return trimLineTs(a, b, t, pick);
  const v = out as Float64Array;
  return { a: [v[0] ?? NaN, v[1] ?? NaN, v[2] ?? NaN], b: [v[3] ?? NaN, v[4] ?? NaN, v[5] ?? NaN] };
}
