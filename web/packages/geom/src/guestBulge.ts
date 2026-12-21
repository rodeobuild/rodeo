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

// The kept arrays, made again only when their size changes. DIST holds, for each edge, the length to the next point when the
// edge bulges a through point, else -1 (the TypeScript decides which edges bulge: Math.abs(b) at least EPS, not the last edge
// of an open polyline, and a length at least EPS; the length is Math.hypot, the same value the module would ask the engine
// for). The module's input is the point count, the points' x and y, then i, b and the length for each bulged edge only; its
// answer is x y of each through point, in edge order.
let DIST = new Float64Array(0);
let inKept = new Float64Array(1);
let outKept = new Float64Array(0);

/** A polyline's points (x, y, z; z is not read) and its bulges as Rodeo's points and vertices. */
export function bulgedVertices(points: readonly V3[], bulges: readonly number[], closed: boolean): BulgedVertices {
  const n = points.length;
  if (DIST.length !== n) DIST = new Float64Array(n);
  const D = DIST;
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(bulges[i] ?? 0) < EPS || (!closed && i === n - 1)) {
      D[i] = -1;
      continue;
    }
    const p = points[i] as V3;
    const q = points[(i + 1) % n] as V3;
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < EPS) {
      D[i] = -1;
      continue;
    }
    D[i] = d;
    k++;
  }
  const size = 1 + 2 * n + 3 * k;
  if (inKept.length !== size) inKept = new Float64Array(size);
  if (outKept.length !== 2 * k) outKept = new Float64Array(2 * k);
  const IN = inKept;
  IN[0] = n;
  for (let i = 0; i < n; i++) {
    const p = points[i] as V3;
    IN[1 + 2 * i] = p[0];
    IN[2 + 2 * i] = p[1];
  }
  for (let i = 0, at = 1 + 2 * n; i < n; i++) {
    if (D[i] === -1) continue;
    IN[at] = i;
    IN[at + 1] = bulges[i] ?? 0;
    IN[at + 2] = D[i]!;
    at += 3;
  }
  // no bulged edge: the answer is the corners alone, and the module is not asked
  if (k > 0 && wasm.fastInto(6401, IN, outKept) < 0) return bulgedVerticesTs(points, bulges, closed);
  const OUT = outKept;
  const out: Pt[] = [];
  const kinds: VertexKind[] = [];
  for (let i = 0, t = 0; i < n; i++) {
    const p = points[i] as V3;
    out.push({ x: p[0], y: p[1] });
    kinds.push("corner");
    if (D[i] === -1) continue;
    out.push({ x: OUT[2 * t]!, y: OUT[2 * t + 1]! });
    kinds.push("through");
    t++;
  }
  return { points: out, vertices: kinds };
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
