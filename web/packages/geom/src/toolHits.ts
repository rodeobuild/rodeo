// The 2D tools' pointer hit tests (reshape's nearest and edge picks), run in geom.wasm (module 26, ops 2601 and 2602,
// rust/src/tool_hits.rs) once the program hands the module over, and in TypeScript (...Ts) until then. Each takes the
// view as six numbers (View.toScreen: the world point at the canvas centre, the scale, half the canvas's width and
// height, the plan's rotation) and the points as flat x, y pairs with the target offsets, so the editor flattens once
// per move and the module maps and scans in one call. The values, and the first hit on a tie, are the same to the bit.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";

const NEAREST_OP = 2601;
const EDGE_OP = 2602;

/** A view: [cx, cy, scale, width / 2, height / 2, rotation] (View.toScreen's own terms). */
export type FlatView = readonly [number, number, number, number, number, number];

/** A target's pick: its index in the list and the point (or edge) index within it. */
export type ToolHit = readonly [target: number, index: number];

/** The points of each target as x, y pairs: target t's points are offsets[t] to offsets[t + 1] (points, not numbers). */
export interface FlatTargets {
  readonly xy: Float64Array;
  readonly offsets: Int32Array;
}

/** geom's distToSegment: the distance from p to the segment a to b. */
function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  const q = len2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / len2 : 0;
  const t = q < 0 ? 0 : q > 1 ? 1 : q;
  return Math.hypot(ax + vx * t - px, ay + vy * t - py);
}

/** The module's input: the header, the offsets, the edges (op 2602 only) and the points, one list of numbers. */
function pack(view: FlatView, reach: number, screen: readonly [number, number], targets: FlatTargets, edges: Int32Array | null): Float64Array {
  const nt = targets.offsets.length - 1;
  const ne = edges ? edges.length : 0;
  const out = new Float64Array(10 + nt + 1 + ne + targets.xy.length);
  out.set(view, 0);
  out[6] = reach;
  out[7] = screen[0];
  out[8] = screen[1];
  out[9] = nt;
  out.set(targets.offsets, 10);
  if (edges) out.set(edges, 10 + nt + 1);
  out.set(targets.xy, 10 + nt + 1 + ne);
  return out;
}

function toHit(out: unknown): ToolHit | null {
  const a = out as ArrayLike<number>;
  return a[0] < 0 ? null : [a[0], a[1]];
}

/**
 * The point nearest the screen point `screen` within `reach` (strictly nearer than reach, the first on a tie), as
 * [target, index]; null when none is that near.
 */
export function nearestPoint(view: FlatView, reach: number, screen: readonly [number, number], targets: FlatTargets): ToolHit | null {
  const out = wasm.call(NEAREST_OP, pack(view, reach, screen, targets, null));
  return out !== NO_WASM ? toHit(out) : nearestPointTs(view, reach, screen, targets);
}

export function nearestPointTs(view: FlatView, reach: number, screen: readonly [number, number], targets: FlatTargets): ToolHit | null {
  const [sx, sy] = screen;
  const [cx, cy, scale, halfW, halfH, rotation] = view;
  const turned = rotation !== 0;
  const c = turned ? Math.cos(rotation) : 1;
  const s = turned ? Math.sin(rotation) : 0;
  let best: ToolHit | null = null;
  let bestD = reach;
  const nt = targets.offsets.length - 1;
  for (let t = 0; t < nt; t++) {
    for (let k = targets.offsets[t]; k < targets.offsets[t + 1]; k++) {
      // View.toScreen, inline: no point object per vertex
      const dx = targets.xy[2 * k] - cx;
      const dy = targets.xy[2 * k + 1] - cy;
      const rx = turned ? c * dx - s * dy : dx;
      const ry = turned ? s * dx + c * dy : dy;
      const px = rx * scale + halfW;
      const py = halfH - ry * scale;
      const d = Math.hypot(px - sx, py - sy);
      if (d < bestD) {
        best = [t, k - targets.offsets[t]];
        bestD = d;
      }
    }
  }
  return best;
}

/**
 * The edge nearest the screen point within `reach`, as [target, index]: target t's first edges[t] edges, edge i from
 * point i to point (i + 1) % n. A curved polyline's edges are its control lines.
 */
export function nearestEdge(view: FlatView, reach: number, screen: readonly [number, number], targets: FlatTargets, edges: Int32Array): ToolHit | null {
  const out = wasm.call(EDGE_OP, pack(view, reach, screen, targets, edges));
  return out !== NO_WASM ? toHit(out) : nearestEdgeTs(view, reach, screen, targets, edges);
}

export function nearestEdgeTs(view: FlatView, reach: number, screen: readonly [number, number], targets: FlatTargets, edges: Int32Array): ToolHit | null {
  const [sx, sy] = screen;
  const [cx, cy, scale, halfW, halfH, rotation] = view;
  const turned = rotation !== 0;
  const c = turned ? Math.cos(rotation) : 1;
  const s = turned ? Math.sin(rotation) : 0;
  // View.toScreen of point k, inline
  const at = (k: number, out: number[]): void => {
    const dx = targets.xy[2 * k] - cx;
    const dy = targets.xy[2 * k + 1] - cy;
    const rx = turned ? c * dx - s * dy : dx;
    const ry = turned ? s * dx + c * dy : dy;
    out[0] = rx * scale + halfW;
    out[1] = halfH - ry * scale;
  };
  const a = [0, 0];
  const b = [0, 0];
  let best: ToolHit | null = null;
  let bestD = reach;
  const nt = targets.offsets.length - 1;
  for (let t = 0; t < nt; t++) {
    const base = targets.offsets[t];
    const n = targets.offsets[t + 1] - base;
    for (let index = 0; index < edges[t]; index++) {
      at(base + index, a);
      at(base + ((index + 1) % n), b);
      const d = distToSegment(sx, sy, a[0], a[1], b[0], b[1]);
      if (d < bestD) {
        best = [t, index];
        bestD = d;
      }
    }
  }
  return best;
}

// ---- split: the walls a cut line crosses, and the side of a shape ----

const WALL_CROSS_OP = 2603;
const SIDE_OP = 2604;
const SIDE_EPS = 1e-9;

/** A wall the line crosses: its index in the list and the point where they cross. */
export type WallCross = readonly [wall: number, x: number, y: number];

/**
 * The walls (4 numbers each: start x, y, end x, y) that the line from a to b crosses strictly within both (t in (0, 1),
 * u in [0, 1]), in list order, with the crossing point. A wall parallel to the line (den 0) is never crossed.
 */
export function wallCrossings(a: Pt, b: Pt, segs: Float64Array): WallCross[] {
  const input = new Float64Array(4 + segs.length);
  input.set([a.x, a.y, b.x, b.y]);
  input.set(segs, 4);
  const out = wasm.call(WALL_CROSS_OP, input);
  if (out === NO_WASM) return wallCrossingsTs(a, b, segs);
  const o = out as ArrayLike<number>;
  const hits: WallCross[] = [];
  for (let i = 0; i < o.length; i += 3) hits.push([o[i], o[i + 1], o[i + 2]]);
  return hits;
}

export function wallCrossingsTs(a: Pt, b: Pt, segs: Float64Array): WallCross[] {
  const lx = b.x - a.x;
  const ly = b.y - a.y;
  const out: WallCross[] = [];
  for (let i = 0; i < segs.length / 4; i++) {
    const sx = segs[4 * i];
    const sy = segs[4 * i + 1];
    const dx = segs[4 * i + 2] - sx;
    const dy = segs[4 * i + 3] - sy;
    const den = dx * ly - dy * lx;
    if (den === 0) continue;
    const t = ((a.x - sx) * ly - (a.y - sy) * lx) / den;
    const u = ((a.x - sx) * dy - (a.y - sy) * dx) / den;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) out.push([i, sx + dx * t, sy + dy * t]);
  }
  return out;
}

/**
 * Which side of the line a to b a piece lies on (split's sideOfShape, from the outline's points: x, y pairs, and closed):
 * the average of a closed outline's points, or the middle of an open one's length. 0 for no points.
 */
export function sideOfOutline(a: Pt, b: Pt, pts: Float64Array, closed: boolean): number {
  const input = new Float64Array(5 + pts.length);
  input.set([a.x, a.y, b.x, b.y, closed ? 1 : 0]);
  input.set(pts, 5);
  const out = wasm.call(SIDE_OP, input);
  return out !== NO_WASM ? (out as number) : sideOfOutlineTs(a, b, pts, closed);
}

export function sideOfOutlineTs(a: Pt, b: Pt, pts: Float64Array, closed: boolean): number {
  const n = pts.length / 2;
  if (n === 0) return 0;
  if (closed) {
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < n; i++) {
      cx = cx + pts[2 * i] / n;
      cy = cy + pts[2 * i + 1] / n;
    }
    return sideOfPoint(cx, cy, a, b);
  }
  let total = 0;
  for (let i = 1; i < n; i++) total += Math.hypot(pts[2 * (i - 1)] - pts[2 * i], pts[2 * (i - 1) + 1] - pts[2 * i + 1]);
  let left = total / 2;
  for (let i = 1; i < n; i++) {
    const px = pts[2 * (i - 1)];
    const py = pts[2 * (i - 1) + 1];
    const d = Math.hypot(px - pts[2 * i], py - pts[2 * i + 1]);
    if (d >= left && d > 0) {
      const t = left / d;
      return sideOfPoint(px + (pts[2 * i] - px) * t, py + (pts[2 * i + 1] - py) * t, a, b);
    }
    left -= d;
  }
  return sideOfPoint(pts[2 * (n - 1)], pts[2 * (n - 1) + 1], a, b);
}

/** geom's sideOf: which side of the line a to b the point (px, py) lies on, 0 on it (within EPS). */
function sideOfPoint(px: number, py: number, a: Pt, b: Pt): number {
  const len = Math.hypot(a.x - b.x, a.y - b.y);
  if (len <= SIDE_EPS) return 0;
  const offset = ((b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x)) / len;
  return offset > SIDE_EPS ? 1 : offset < -SIDE_EPS ? -1 : 0;
}
