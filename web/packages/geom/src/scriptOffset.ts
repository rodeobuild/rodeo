// The Python script's 2D offset of a path and its area (features/python/vs/miscSteps.ts: offsetPath, area), in geom.wasm
// (module 46, rust/src/script_offset.rs: ops 4601 offset and 4602 area) once the program hands the module over, and in
// TypeScript (...Ts) until then. The same points to the bit, and the same error for a path too short to offset.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";

const OFFSET_OP = 4601;
const AREA_OP = 4602;

/** The error a path too short to offset throws (the same in both bodies). */
export const OFFSET_ERROR = "an offset needs two different points, or three for a closed shape";

/**
 * Offsets a path by d (mm): positive outward for a closed one, to its left for an open one (Rodeo's reading). Throws
 * OFFSET_ERROR when the path has too few distinct points.
 */
export function offsetPath(input: readonly Pt[], closed: boolean, d: number, smooth: boolean): Pt[] {
  const packed = new Float64Array(3 + 2 * input.length);
  packed.set([closed ? 1 : 0, d, smooth ? 1 : 0]);
  input.forEach((p, k) => {
    packed[3 + 2 * k] = p.x;
    packed[4 + 2 * k] = p.y;
  });
  const out = wasm.call(OFFSET_OP, packed);
  if (out === NO_WASM) return offsetPathTs(input, closed, d, smooth);
  const o = out as Float64Array;
  if (o[0] === 1) throw new Error(OFFSET_ERROR);
  const pts: Pt[] = [];
  for (let i = 1; i + 1 < o.length; i += 2) pts.push({ x: o[i] as number, y: o[i + 1] as number });
  return pts;
}

/** The signed area of the points as a ring (the shoelace over two, positive counter-clockwise). */
export function areaOf(pts: readonly Pt[]): number {
  const flat = new Float64Array(2 * pts.length);
  pts.forEach((p, k) => {
    flat[2 * k] = p.x;
    flat[2 * k + 1] = p.y;
  });
  const out = wasm.call(AREA_OP, flat);
  return out !== NO_WASM ? (out as number) : areaTs(pts);
}

export function offsetPathTs(input: readonly Pt[], closed: boolean, d: number, smooth: boolean): Pt[] {
  const P = dedupeTs(input, closed);
  const n = P.length;
  if (n < 2 || (closed && n < 3)) throw new Error(OFFSET_ERROR);
  const side = closed ? (areaTs(P) > 0 ? -1 : 1) : 1;
  const segs = closed ? n : n - 1;
  const u: Pt[] = [];
  for (let i = 0; i < segs; i++) {
    const p = P[i] as Pt;
    const q = P[(i + 1) % n] as Pt;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    u.push({ x: (q.x - p.x) / len, y: (q.y - p.y) / len });
  }
  // the offset vector of segment k: its left normal, turned to the offset's side, d long
  const off = (k: number): Pt => ({ x: -(u[k] as Pt).y * side * d, y: (u[k] as Pt).x * side * d });
  const at = (p: Pt, v: Pt): Pt => ({ x: p.x + v.x, y: p.y + v.y });
  const out: Pt[] = [];
  for (let j = 0; j < n; j++) {
    const p = P[j] as Pt;
    if (!closed && j === 0) {
      out.push(at(p, off(0)));
      continue;
    }
    if (!closed && j === n - 1) {
      out.push(at(p, off(segs - 1)));
      continue;
    }
    const prev = closed ? (j - 1 + segs) % segs : j - 1;
    const next = closed ? j % segs : j;
    const A = at(p, off(prev));
    const B = at(p, off(next));
    const up = u[prev] as Pt;
    const un = u[next] as Pt;
    const cross = up.x * un.y - up.y * un.x;
    if (Math.abs(cross) < 1e-12) {
      out.push(A);
      continue;
    }
    // an outer corner is the offset's side turning away: smooth joins it with an arc, else a mitre
    // (cut back to two points when it would run far past the corner)
    if (cross * side < 0 && smooth) {
      const r = Math.abs(d);
      const a0 = Math.atan2(A.y - p.y, A.x - p.x);
      let sweep = Math.atan2(B.y - p.y, B.x - p.x) - a0;
      while (sweep > Math.PI) sweep -= 2 * Math.PI;
      while (sweep <= -Math.PI) sweep += 2 * Math.PI;
      const steps = 8;
      for (let k = 0; k <= steps; k++) out.push({ x: p.x + r * Math.cos(a0 + (sweep * k) / steps), y: p.y + r * Math.sin(a0 + (sweep * k) / steps) });
      continue;
    }
    const t = ((B.x - A.x) * un.y - (B.y - A.y) * un.x) / cross;
    const M = { x: A.x + t * up.x, y: A.y + t * up.y };
    if (Math.hypot(M.x - p.x, M.y - p.y) <= 4 * Math.abs(d)) out.push(M);
    else out.push(A, B);
  }
  return out;
}

export function areaTs(pts: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i] as Pt;
    const b = pts[(i + 1) % pts.length] as Pt;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** The points without repeats in a row (and without a closing point that repeats the first). */
export function dedupeTs(pts: readonly Pt[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1e-9) out.push({ x: p.x, y: p.y });
  }
  if (closed) while (out.length > 1 && Math.hypot(out[0]!.x - out[out.length - 1]!.x, out[0]!.y - out[out.length - 1]!.y) <= 1e-9) out.pop();
  return out;
}
