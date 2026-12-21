// A CAD plug-in guest polyline's points and AutoCAD bulges as Rodeo's vertices (bulgedVertices in
// features/cadplugins/guestDoc.ts): a bulged edge gets a point its arc passes through, kind "through". Each call runs in the
// geom module (rust/src/guest_bulge.rs, module 64, op 6401) and falls back to bulgedVerticesTs until the module is handed
// over; the values are the same to the bit. The editor keeps the reading of the polyline.

import type { Pt, VertexKind } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";

/** the tolerance below which a bulge, or an edge, counts as none (guestDoc.ts EPS) */
const EPS = 1e-9;

export type V3 = readonly [number, number, number];

export interface BulgedVertices {
  points: Pt[];
  vertices: VertexKind[];
}

// The input and the answer are kept arrays (one pair per size), so the call makes none. The input: the points' x and y,
// the bulges, the length of each edge (Math.hypot here, for the bulged edges: the same value the module would ask the
// engine for, one crossing less), then the closed flag. The module's fast lane answers the count, then x y kind (0 corner,
// 1 through) per point.
let inKept = new Float64Array(1);
let outKept = new Float64Array(1);

/** A polyline's points (x, y, z; z is not read) and its bulges as Rodeo's points and vertices. */
export function bulgedVertices(points: readonly V3[], bulges: readonly number[], closed: boolean): BulgedVertices {
  const n = points.length;
  if (inKept.length !== 4 * n + 1) inKept = new Float64Array(4 * n + 1);
  if (outKept.length !== 6 * n + 1) outKept = new Float64Array(6 * n + 1);
  const IN = inKept;
  for (let i = 0; i < n; i++) {
    const p = points[i] as V3;
    IN[2 * i] = p[0];
    IN[2 * i + 1] = p[1];
  }
  for (let i = 0; i < n; i++) IN[2 * n + i] = bulges[i] ?? 0;
  for (let i = 0; i < n; i++) {
    const b = IN[2 * n + i]!;
    if (Math.abs(b) < EPS || (!closed && i === n - 1)) {
      IN[3 * n + i] = 0;
      continue;
    }
    const p = points[i] as V3;
    const q = points[(i + 1) % n] as V3;
    IN[3 * n + i] = Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  IN[4 * n] = closed ? 1 : 0;
  const k = wasm.fastInto(6401, IN, outKept);
  if (k < 0) return bulgedVerticesTs(points, bulges, closed);
  const OUT = outKept;
  const count = OUT[0] ?? 0;
  const pts: Pt[] = [];
  const kinds: VertexKind[] = [];
  for (let i = 0; i < count; i++) {
    pts.push({ x: OUT[1 + 3 * i] ?? 0, y: OUT[2 + 3 * i] ?? 0 });
    kinds.push(OUT[3 + 3 * i] === 1 ? "through" : "corner");
  }
  return { points: pts, vertices: kinds };
}

export function bulgedVerticesTs(points: readonly V3[], bulges: readonly number[], closed: boolean): BulgedVertices {
  const out: Pt[] = [];
  const kinds: VertexKind[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i] as V3;
    out.push({ x: p[0], y: p[1] });
    kinds.push("corner");
    const b = bulges[i] ?? 0;
    if (Math.abs(b) < EPS || (!closed && i === n - 1)) continue;
    const q = points[(i + 1) % n] as V3;
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const d = Math.hypot(dx, dy);
    if (d < EPS) continue;
    const sag = (b * d) / 2;
    out.push({ x: (p[0] + q[0]) / 2 + (sag * dy) / d, y: (p[1] + q[1]) / 2 - (sag * dx) / d });
    kinds.push("through");
  }
  return { points: out, vertices: kinds };
}
