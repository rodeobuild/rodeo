// A CAD plug-in guest polyline's points and AutoCAD bulges as Rodeo's vertices (bulgedVertices in
// features/cadplugins/guestDoc.ts): a bulged edge gets a point its arc passes through, kind "through". Each call runs in the
// geom module (rust/src/guest_bulge.rs, module 64, op 6401) and falls back to bulgedVerticesTs until the module is handed
// over; the values are the same to the bit. The editor keeps the reading of the polyline.

import type { Pt, VertexKind } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** the tolerance below which a bulge, or an edge, counts as none (guestDoc.ts EPS) */
const EPS = 1e-9;

export type V3 = readonly [number, number, number];

export interface BulgedVertices {
  points: Pt[];
  vertices: VertexKind[];
}

/** A polyline's points (x, y, z; z is not read) and its bulges as Rodeo's points and vertices. */
export function bulgedVertices(points: readonly V3[], bulges: readonly number[], closed: boolean): BulgedVertices {
  const n = points.length;
  const flat = new Float64Array(n * 3);
  points.forEach((p, i) => {
    flat[3 * i] = p[0];
    flat[3 * i + 1] = p[1];
    flat[3 * i + 2] = p[2];
  });
  const bl = new Float64Array(n);
  for (let i = 0; i < n; i++) bl[i] = bulges[i] ?? 0;
  const out = wasm.call(6401, [flat, bl, Float64Array.of(closed ? 1 : 0)]);
  if (out === NO_WASM) return bulgedVerticesTs(points, bulges, closed);
  const r = out as Float64Array;
  // the module's output: x y per point, then one kind per point (0 corner, 1 through), the count first
  const count = r[0] ?? 0;
  const pts: Pt[] = [];
  const kinds: VertexKind[] = [];
  for (let i = 0; i < count; i++) {
    pts.push({ x: r[1 + 2 * i] ?? 0, y: r[2 + 2 * i] ?? 0 });
    kinds.push(r[1 + 2 * count + i] === 1 ? "through" : "corner");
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
