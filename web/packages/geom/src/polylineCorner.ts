// The Fillet tool's corner of a polyline: the corner between two of its straight sides becomes an arc vertex of the
// radius, which the polyline draws as a fillet tangent to both sides (filletArcs in vwx). Pure: no DOM, no store.
// Segment i of a polyline runs from point i to point i+1, and the last one back to the first when it is closed.

import type { Pt, VertexKind } from "@rodeo.build/vwx";

/** The index of the segment of `points` nearest `p`, or -1 when there is none. */
export function segmentAt(points: readonly Pt[], closed: boolean, p: Pt): number {
  const n = points.length;
  const count = closed ? n : n - 1;
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < count; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    const d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** The point two sides of an n-point polyline meet at, or -1 when they don't meet (or are the same side). */
export function sharedVertex(n: number, closed: boolean, i: number, j: number): number {
  const count = closed ? n : n - 1;
  if (n < 3 || i === j || i < 0 || j < 0 || i >= count || j >= count) return -1;
  const ends = [i, (i + 1) % n];
  const other = [j, (j + 1) % n];
  return ends.find((v) => other.includes(v)) ?? -1;
}

/** The vertices of a polyline with vertex `v` made an arc vertex of radius `r`: its kinds and radii as the shape stores them. */
export function roundedCorner(kinds: readonly VertexKind[], radii: readonly number[] | undefined, n: number, v: number, r: number): { vertices: VertexKind[]; radii: number[] } {
  const vertices: VertexKind[] = Array.from({ length: n }, (_, k) => kinds[k] ?? "corner");
  const rs: number[] = Array.from({ length: n }, (_, k) => radii?.[k] ?? 0);
  vertices[v] = "arc";
  rs[v] = r;
  return { vertices, radii: rs };
}
