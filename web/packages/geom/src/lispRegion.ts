// The CAD plug-in LISP region selection (regionIds in features/cadplugins/lisp/builtins/commands/engine.ts) and the
// circumcentre the LISP arc commands use (draw.ts). regionFlags says, for each object's bounds box, whether a window
// (inside the box), a crossing (touching it) or a fence (a segment of it crosses the box's sides) takes the object; the
// points are in millimetres. A null box (no bounds) is never taken. Each export runs in the geom module
// (rust/src/lisp_region.rs, module 63, ops 6301 and 6302) and falls back to its ...Ts body until the module is handed over;
// the values are the same to the bit. The editor keeps the picks, the document and the messages.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type Box = readonly [number, number, number, number];
export type RegionKind = "window" | "crossing" | "fence";
export type V3 = readonly [number, number, number];

const KIND: Record<RegionKind, number> = { window: 0, crossing: 1, fence: 2 };

/** Whether a segment touches a box: an end inside it, or a crossing of one of the box's sides (no tolerance). */
export function segmentTouches(a: readonly [number, number], b: readonly [number, number], box: Box): boolean {
  const [x0, y0, x1, y1] = box;
  const inside = (p: readonly [number, number]) => x0 <= p[0] && p[0] <= x1 && y0 <= p[1] && p[1] <= y1;
  if (inside(a) || inside(b)) return true;
  const cross = (p1: readonly [number, number], p2: readonly [number, number], p3: readonly [number, number], p4: readonly [number, number]) => {
    const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
    if (d === 0) return false;
    const t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
    const u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1;
  };
  const corners = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ] as const;
  for (let i = 0; i < 4; i++) if (cross(a, b, corners[i] as [number, number], corners[(i + 1) % 4] as [number, number])) return true;
  return false;
}

/**
 * One flag per box: whether the region takes the object. `pts` are the picked points (the window's two corners, or a
 * polygon's or fence's points), in millimetres. A window or crossing takes its box from the points' bounding box.
 */
export function regionFlags(boxes: readonly (Box | null)[], kind: RegionKind, pts: readonly (readonly [number, number])[]): boolean[] {
  const b = new Float64Array(boxes.length * 4);
  boxes.forEach((x, i) => {
    for (let k = 0; k < 4; k++) b[4 * i + k] = x ? x[k] : Number.NaN;
  });
  const p = new Float64Array(pts.length * 2);
  pts.forEach((q, i) => {
    p[2 * i] = q[0];
    p[2 * i + 1] = q[1];
  });
  const out = wasm.call(6301, [b, KIND[kind], p]);
  return out === NO_WASM ? regionFlagsTs(boxes, kind, pts) : Array.from(out as Uint8Array, (x) => x !== 0);
}

export function regionFlagsTs(boxes: readonly (Box | null)[], kind: RegionKind, pts: readonly (readonly [number, number])[]): boolean[] {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const box: Box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return boxes.map((b) => {
    if (b === null || !b.every((x) => Number.isFinite(x))) return false;
    if (kind === "window") return box[0] <= b[0] && b[2] <= box[2] && box[1] <= b[1] && b[3] <= box[3];
    if (kind === "crossing") return !(b[2] < box[0] || b[0] > box[2] || b[3] < box[1] || b[1] > box[3]);
    for (let i = 0; i + 1 < pts.length; i++) if (segmentTouches(pts[i] as [number, number], pts[i + 1] as [number, number], b)) return true;
    return false;
  });
}

/** The centre of the circle through three points (their z is taken from the first), or null when they are in a line. */
export function circumcentre(a: readonly number[], b: readonly number[], c: readonly number[]): V3 | null {
  const out = wasm.call(6302, [Float64Array.of(a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, b[0] ?? 0, b[1] ?? 0, b[2] ?? 0, c[0] ?? 0, c[1] ?? 0, c[2] ?? 0)]);
  if (out === NO_WASM) return circumcentreTs(a, b, c);
  const r = out as Float64Array;
  return r.length === 0 ? null : [r[0] ?? 0, r[1] ?? 0, r[2] ?? 0];
}

export function circumcentreTs(a: readonly number[], b: readonly number[], c: readonly number[]): V3 | null {
  const ax = a[0] ?? 0;
  const ay = a[1] ?? 0;
  const bx = b[0] ?? 0;
  const by = b[1] ?? 0;
  const cx = c[0] ?? 0;
  const cy = c[1] ?? 0;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  return [(a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d, a[2] ?? 0];
}
