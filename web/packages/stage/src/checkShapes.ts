// The geometry behind ConnectCAD's Check Drawing and renumbering (connectcad/ccadChecks.ts): a ring of points round a
// point (the outline of an issue), an outline pushed out from its middle, and the order renumbering runs in. Pure: the
// issues, their words and the labels are the editor's. The module (stage.wasm module 60, ops 6001 to 6003,
// rust/src/check_shapes.rs) takes the numbers; the ...Ts functions are the bodies that run without it.

import { NO_WASM } from "@rodeo.build/format";
import { HeldList } from "./heldList.ts";
import { wasm } from "./wasm.ts";

/** A point, mm. */
export interface Point2 {
  readonly x: number;
  readonly y: number;
}

/** The order a renumbering runs in: as drawn, by rows from the top, or by columns from the left. */
export type RenumberDirection = "Drawing Order" | "Left to Right, then Down" | "Top to Bottom, then Right";

const DIRECTION_CODE: Record<RenumberDirection, number> = { "Drawing Order": 0, "Left to Right, then Down": 1, "Top to Bottom, then Right": 2 };

// the fast lane's input for ringAround, kept from call to call
const RING_IN = new Float64Array(4);

/** A ring of `n` points round a point. */
export function ringAround(at: Point2, r: number, n = 20): Point2[] {
  RING_IN[0] = at.x;
  RING_IN[1] = at.y;
  RING_IN[2] = r;
  RING_IN[3] = n;
  const got = wasm.fast(6001, RING_IN);
  if (got === NO_WASM) return ringAroundTs(at, r, n);
  const f = got as Float64Array;
  return Array.from({ length: f.length / 2 }, (_, k) => ({ x: f[2 * k], y: f[2 * k + 1] }));
}

export function ringAroundTs(at: Point2, r: number, n = 20): Point2[] {
  return Array.from({ length: n }, (_, i) => ({ x: at.x + r * Math.cos((2 * Math.PI * i) / n), y: at.y + r * Math.sin((2 * Math.PI * i) / n) }));
}

/** An outline pushed out from its middle by `by` (a box's corners stay square for a box). */
export function grown(outline: readonly Point2[], by: number): Point2[] {
  const flat = Float64Array.from(outline.flatMap((p) => [p.x, p.y]));
  const got = wasm.call(6002, [flat, Float64Array.of(by)]);
  if (got === NO_WASM) return grownTs(outline, by);
  const f = got as Float64Array;
  return Array.from({ length: f.length / 2 }, (_, k) => ({ x: f[2 * k], y: f[2 * k + 1] }));
}

export function grownTs(outline: readonly Point2[], by: number): Point2[] {
  const c = { x: outline.reduce((n, p) => n + p.x, 0) / outline.length, y: outline.reduce((n, p) => n + p.y, 0) / outline.length };
  return outline.map((p) => {
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    return { x: p.x + Math.sign(dx) * by, y: p.y + Math.sign(dy) * by };
  });
}

/** The indexes of `points` in the order `direction` renumbers them in (ties keep the drawing's order). */
export function renumberIndexes(points: readonly Point2[], direction: RenumberDirection): number[] {
  const flat = Float64Array.from(points.flatMap((p) => [p.x, p.y]));
  const got = wasm.call(6003, [flat, Float64Array.of(DIRECTION_CODE[direction])]);
  if (got === NO_WASM) return renumberIndexesTs(points, direction);
  return Array.from(got as Float64Array);
}

/** The points as the module's held list (x and y each, in order); made only when the module first holds it. */
export function heldPoints(points: readonly Point2[]): HeldList {
  return new HeldList(() => {
    const flat = new Float64Array(2 * points.length);
    points.forEach((p, k) => {
      flat[2 * k] = p.x;
      flat[2 * k + 1] = p.y;
    });
    return flat;
  });
}

/** renumberIndexes over held points (heldPoints of `points`): only the direction is sent. Falls back to the TypeScript body. */
export function renumberIndexesHeld(held: HeldList, points: readonly Point2[], direction: RenumberDirection): number[] {
  const got = held.callWith(6004, Float64Array.of(DIRECTION_CODE[direction]));
  if (got === NO_WASM) return renumberIndexesTs(points, direction);
  return Array.from(got as Float64Array);
}

export function renumberIndexesTs(points: readonly Point2[], direction: RenumberDirection): number[] {
  const list = points.map((p, i) => ({ p, i }));
  if (direction === "Left to Right, then Down") list.sort((a, b) => b.p.y - a.p.y || a.p.x - b.p.x || a.i - b.i);
  else if (direction === "Top to Bottom, then Right") list.sort((a, b) => a.p.x - b.p.x || b.p.y - a.p.y || a.i - b.i);
  return list.map((x) => x.i);
}
