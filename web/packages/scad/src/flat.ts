// The 2D shapes of a script: regions as polygons with holes (polygon-clipping's MultiPolygon), their booleans, hull,
// offset, minkowski sum and triangles. The geometry follows SketchCraft's geom.rs (MIT, see ../NOTICES.md); offset
// with delta and chamfer, and several `paths`, are added.

import polygonClipping, { type Geom, type MultiPolygon, type Pair, type Polygon, type Ring } from "polygon-clipping";
import { triangulateHoles, type Point3 } from "@rodeo.build/format";
import { ScadError } from "./errors.ts";

export type { MultiPolygon, Pair, Ring };

const cross = (o: Pair, a: Pair, b: Pair): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

export function area(ring: Ring): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j]![0] - ring[i]![0]) * (ring[j]![1] + ring[i]![1]);
  return sum / 2;
}

/** A ring without its closing point, repeated points or points partway along a side. */
function tidy(ring: Ring): Ring {
  const out: Ring = [];
  const straight = (a: Pair, b: Pair, c: Pair): boolean =>
    Math.abs(cross(a, b, c)) <= 1e-9 * Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - a[0], c[1] - a[1]);
  for (const p of ring) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-9 && Math.abs(last[1] - p[1]) < 1e-9) continue;
    while (out.length > 1 && straight(out[out.length - 2]!, out[out.length - 1]!, p)) out.pop();
    out.push(p);
  }
  while (out.length > 2) {
    const [a, b] = [out[out.length - 1]!, out[0]!];
    if ((Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) || straight(out[out.length - 2]!, a, b)) out.pop();
    else if (straight(a, b, out[1]!)) out.shift();
    else break;
  }
  return out;
}

/** Each polygon's outline anticlockwise and its holes clockwise, tidied; what has no area dropped. */
function clean(mp: MultiPolygon): MultiPolygon {
  const out: MultiPolygon = [];
  for (const poly of mp) {
    const rings: Polygon = [];
    for (let i = 0; i < poly.length; i++) {
      const r = tidy(poly[i]!);
      const a = r.length < 3 ? 0 : area(r);
      if (Math.abs(a) < 1e-12) {
        if (i === 0) break;
        continue;
      }
      if (a > 0 !== (i === 0)) r.reverse();
      rings.push(r);
    }
    if (rings.length) out.push(rings);
  }
  return out;
}

type Op = "union" | "difference" | "intersection" | "xor";

/** A boolean on regions. Points are snapped to a grid first, a coarser one if the sweep fails on them. */
export function boolean2(op: Op, shapes: readonly (MultiPolygon | Polygon)[]): MultiPolygon {
  if (!shapes.length) return [];
  let failure: unknown;
  for (const grid of [1e9, 1e6, 1e4]) {
    const snap = (g: MultiPolygon | Polygon): Geom => {
      const ring = (r: Ring): Ring => r.map((p) => [Math.round(p[0] * grid) / grid, Math.round(p[1] * grid) / grid] as Pair);
      return (typeof g[0]?.[0]?.[0] === "number" ? (g as Polygon).map(ring) : (g as MultiPolygon).map((p) => p.map(ring))) as Geom;
    };
    try {
      const [first, ...rest] = shapes.map(snap);
      return clean(polygonClipping[op](first!, ...rest));
    } catch (err) {
      failure = err;
    }
  }
  throw new ScadError(`a 2D shape couldn't be worked out (${failure instanceof Error ? failure.message.slice(0, 80) : "boolean failed"})`);
}

export function circleRing(r: number, sides: number, cx = 0, cy = 0, cos: (d: number) => number, sin: (d: number) => number): Ring {
  return Array.from({ length: sides }, (_, i): Pair => [cx + r * cos((360 * i) / sides), cy + r * sin((360 * i) / sides)]);
}

/** The convex hull of points (Andrew's monotone chain), anticlockwise. */
export function hull2(points: readonly Pair[]): Ring {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const half = (list: readonly Pair[]): Ring => {
    const out: Ring = [];
    for (const q of list) {
      while (out.length > 1 && cross(out[out.length - 2]!, out[out.length - 1]!, q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}

export const pointsOf = (mp: MultiPolygon): Pair[] => mp.flat(2) as Pair[];

export const areaOf = (mp: MultiPolygon): number => mp.reduce((n, p) => n + p.reduce((m, r) => m + area(r), 0), 0);

/**
 * `offset`: grown (`r > 0`) or shrunk. Rounded corners (`r`) add a capsule along each side; `delta` adds a band along
 * each side and fills the corners out to where the sides' offsets meet, or with `chamfer` cuts them straight across.
 */
export function offsetShape(mp: MultiPolygon, r: number, round: boolean, chamfer: boolean, sides: number, cos: (d: number) => number, sin: (d: number) => number): MultiPolygon {
  if (Math.abs(r) < 1e-12 || !mp.length) return mp;
  const d = Math.abs(r);
  const sign = Math.sign(r);
  const pieces: Polygon[] = [];
  for (const poly of mp) {
    for (const ring of poly) {
      const n = ring.length;
      // the offset side of each side: out of the region when growing (rings run with it on their left)
      const normals = ring.map((a, i): Pair => {
        const b = ring[(i + 1) % n]!;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        return [(sign * (b[1] - a[1])) / len, (sign * (a[0] - b[0])) / len];
      });
      for (let i = 0; i < n; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % n]!;
        const m = normals[i]!;
        if (round) {
          pieces.push([hull2([...circleRing(d, sides, a[0], a[1], cos, sin), ...circleRing(d, sides, b[0], b[1], cos, sin)])]);
          continue;
        }
        pieces.push([[a, b, [b[0] + d * m[0], b[1] + d * m[1]], [a[0] + d * m[0], a[1] + d * m[1]]]]);
        const before = normals[(i + n - 1) % n]!;
        const prev = ring[(i + n - 1) % n]!;
        // a corner that opens a gap between the two bands
        if (sign * cross(prev, a, b) <= 0) continue;
        const wedge: Ring = [a, [a[0] + d * before[0], a[1] + d * before[1]]];
        const k = 1 + before[0] * m[0] + before[1] * m[1];
        if (!chamfer && k > 1e-6) wedge.push([a[0] + (d * (before[0] + m[0])) / k, a[1] + (d * (before[1] + m[1])) / k]);
        wedge.push([a[0] + d * m[0], a[1] + d * m[1]]);
        pieces.push([wedge]);
      }
    }
  }
  const band = boolean2("union", pieces);
  return boolean2(sign > 0 ? "union" : "difference", [mp, band]);
}

/** The triangles of one polygon (outline and holes), as indices into its points taken ring by ring, anticlockwise. */
export function trianglesOf(rings: Polygon): [number, number, number][] {
  const pts = rings.flat();
  const out = triangulateHoles(rings.map((r) => r.map((p): Point3 => [p[0], p[1], 0])));
  for (const t of out) if (cross(pts[t[0]]!, pts[t[1]]!, pts[t[2]]!) < 0) [t[1], t[2]] = [t[2], t[1]];
  // earcut may pass over a point partway along a side; the walls have it, so the cap must too
  const used = new Set(out.flat());
  for (let p = 0; p < pts.length; p++) {
    if (used.has(p)) continue;
    const q = pts[p]!;
    split: for (let i = 0; i < out.length; i++) {
      for (let k = 0; k < 3; k++) {
        const [a, b, c] = [out[i]![k]!, out[i]![(k + 1) % 3]!, out[i]![(k + 2) % 3]!];
        const A = pts[a]!;
        const B = pts[b]!;
        const len2 = (B[0] - A[0]) ** 2 + (B[1] - A[1]) ** 2;
        const t = ((q[0] - A[0]) * (B[0] - A[0]) + (q[1] - A[1]) * (B[1] - A[1])) / len2;
        if (!(t > 0 && t < 1) || Math.abs(cross(A, B, q)) > 1e-9 * len2) continue;
        out[i] = [a, p, c];
        out.push([p, b, c]);
        used.add(p);
        break split;
      }
    }
  }
  return out;
}
