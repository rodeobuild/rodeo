// The graph maths of boundary.ts, for the Polygon tool's Inner and Outer Boundary modes and Modify > Combine into
// Surface. The pieces' outlines are cut where they cross and joined where they meet into a planar graph; loose ends are
// trimmed away, since they bound nothing. An area is then a face of the graph, traced round with it on the left: the
// inner boundary is the face a click falls in, the outer boundary the outside of the connected pieces around it.
// Pure: no DOM, no store, no shapes. A segment is its four numbers [ax, ay, bx, by].

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pointInPolygonTs, signedAreaTs } from "./geom.ts";
import { wasm } from "./wasm.ts";

/** A segment from a to b, as [ax, ay, bx, by]. */
export type SegNums = readonly number[];

type Seg = readonly [Pt, Pt];

/** Points closer than this fraction of the pieces' extent are one point. */
const MERGE_TOL = 1e-7;
/** A ray direction that is never exactly along a drawn edge or through a vertex in practice. */
const RAY = { x: Math.cos(0.0137), y: Math.sin(0.0137) };

/** A planar graph: its vertices and, for each, its neighbours sorted counter-clockwise by direction. */
export interface Graph {
  readonly pts: readonly Pt[];
  readonly adj: readonly (readonly number[])[];
}

/** Where along a→b (0 to 1) the segment c→d crosses or touches it, within `tol`; several where they overlap. */
function cuts(a: Pt, b: Pt, c: Pt, d: Pt, tol: number): number[] {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const len2 = rx * rx + ry * ry;
  if (len2 === 0) return [];
  const den = rx * sy - ry * sx;
  const len = Math.sqrt(len2);
  const slen = Math.hypot(sx, sy);
  // the param along a→b of a point lying on it within tol, or null
  const along = (p: Pt): number | null => {
    const t = ((p.x - a.x) * rx + (p.y - a.y) * ry) / len2;
    if (t < -tol / len || t > 1 + tol / len) return null;
    const off = Math.abs((p.x - a.x) * ry - (p.y - a.y) * rx) / len;
    return off <= tol ? Math.min(1, Math.max(0, t)) : null;
  };
  if (Math.abs(den) <= 1e-12 * len * slen) {
    // parallel: only where they overlap, at the other's ends
    return [along(c), along(d)].filter((t): t is number => t !== null);
  }
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
  const et = tol / len;
  const eu = slen > 0 ? tol / slen : 0;
  if (t < -et || t > 1 + et || u < -eu || u > 1 + eu) return [];
  return [Math.min(1, Math.max(0, t))];
}

/**
 * The graph `segs` make: each cut where another crosses or ends on it, ends within a hair of
 * each other joined, repeated edges dropped and loose ends trimmed back to where they meet
 * something.
 */
export function buildGraphTs(segsNums: readonly SegNums[]): Graph {
  const segs: Seg[] = segsNums.map((s) => [
    { x: s[0]!, y: s[1]! },
    { x: s[2]!, y: s[3]! },
  ]);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [a, b] of segs) {
    x0 = Math.min(x0, a.x, b.x);
    y0 = Math.min(y0, a.y, b.y);
    x1 = Math.max(x1, a.x, b.x);
    y1 = Math.max(y1, a.y, b.y);
  }
  const extent = Math.max(x1 - x0, y1 - y0);
  if (!(extent > 0)) return { pts: [], adj: [] };
  const tol = extent * MERGE_TOL;

  // sweep along x: only segments whose x spans overlap can meet
  const order = segs.map((_, i) => i).sort((i, j) => Math.min(segs[i][0].x, segs[i][1].x) - Math.min(segs[j][0].x, segs[j][1].x));
  const params: number[][] = segs.map(() => [0, 1]);
  for (let oi = 0; oi < order.length; oi++) {
    const i = order[oi];
    const [a, b] = segs[i];
    const ix1 = Math.max(a.x, b.x) + tol;
    const iy0 = Math.min(a.y, b.y) - tol;
    const iy1 = Math.max(a.y, b.y) + tol;
    for (let oj = oi + 1; oj < order.length; oj++) {
      const j = order[oj];
      const [c, d] = segs[j];
      if (Math.min(c.x, d.x) > ix1) break;
      if (Math.max(c.y, d.y) < iy0 || Math.min(c.y, d.y) > iy1) continue;
      params[i].push(...cuts(a, b, c, d, tol));
      params[j].push(...cuts(c, d, a, b, tol));
    }
  }

  // vertices, merged on a grid of cells `tol` wide (neighbouring cells checked too)
  const pts: Pt[] = [];
  const cells = new Map<string, number[]>();
  const vertexAt = (p: Pt): number => {
    const cx = Math.floor(p.x / tol);
    const cy = Math.floor(p.y / tol);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const k of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (Math.abs(pts[k].x - p.x) <= tol && Math.abs(pts[k].y - p.y) <= tol) return k;
        }
      }
    }
    pts.push(p);
    const key = `${cx},${cy}`;
    const list = cells.get(key);
    if (list) list.push(pts.length - 1);
    else cells.set(key, [pts.length - 1]);
    return pts.length - 1;
  };

  const nbrs: Set<number>[] = [];
  const link = (u: number, v: number): void => {
    if (u === v) return;
    while (nbrs.length <= Math.max(u, v)) nbrs.push(new Set());
    nbrs[u].add(v);
    nbrs[v].add(u);
  };
  segs.forEach(([a, b], i) => {
    const ts = [...new Set(params[i])].sort((s, t) => s - t);
    let prev = vertexAt(a);
    for (const t of ts) {
      if (t === 0) continue;
      const v = t === 1 ? vertexAt(b) : vertexAt({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
      link(prev, v);
      prev = v;
    }
  });
  while (nbrs.length < pts.length) nbrs.push(new Set());

  // trim loose ends: a vertex with one neighbour bounds nothing
  const stack = nbrs.map((s, i) => (s.size === 1 ? i : -1)).filter((i) => i >= 0);
  while (stack.length > 0) {
    const v = stack.pop() as number;
    if (nbrs[v].size !== 1) continue;
    const [u] = nbrs[v];
    nbrs[v].clear();
    nbrs[u].delete(v);
    if (nbrs[u].size === 1) stack.push(u);
  }

  const adj = nbrs.map((s, v) => {
    const angle = (u: number): number => Math.atan2(pts[u].y - pts[v].y, pts[u].x - pts[v].x);
    return [...s].sort((p, q) => angle(p) - angle(q));
  });
  return { pts, adj };
}

/** The face on the left of u→v, traced round: at each vertex the edge just clockwise of the way back. */
function traceFace(g: Graph, u: number, v: number): number[] | null {
  const cycle: number[] = [];
  let a = u;
  let b = v;
  const limit = g.pts.length * 4 + 8;
  for (let step = 0; step < limit; step++) {
    cycle.push(a);
    const around = g.adj[b];
    const i = around.indexOf(a);
    if (i < 0) return null;
    const c = around[(i - 1 + around.length) % around.length];
    a = b;
    b = c;
    if (a === u && b === v) return cycle;
  }
  return null;
}

/** A cycle's points with the vertices that only continue a straight edge left out. */
function polygonOf(g: Graph, cycle: readonly number[]): Pt[] {
  const pts = cycle.map((k) => g.pts[k]);
  const out: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[(i - 1 + pts.length) % pts.length];
    const q = pts[i];
    const r = pts[(i + 1) % pts.length];
    const cross = (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x);
    const scale = Math.hypot(q.x - p.x, q.y - p.y) * Math.hypot(r.x - q.x, r.y - q.y);
    const backward = (q.x - p.x) * (r.x - q.x) + (q.y - p.y) * (r.y - q.y) < 0;
    if (Math.abs(cross) > 1e-9 * scale || backward) out.push(q);
  }
  return out;
}

/** The edges the ray from `p` crosses, nearest first, each oriented with `p` on its left. */
function edgesAlongRay(g: Graph, p: Pt): [number, number][] {
  const hits: { at: number; u: number; v: number }[] = [];
  g.adj.forEach((around, u) => {
    for (const v of around) {
      if (v < u) continue;
      const a = g.pts[u];
      const b = g.pts[v];
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const den = RAY.x * ey - RAY.y * ex;
      if (den === 0) continue;
      const s = ((a.x - p.x) * ey - (a.y - p.y) * ex) / den;
      const t = ((a.x - p.x) * RAY.y - (a.y - p.y) * RAY.x) / den;
      if (s <= 0 || t < 0 || t > 1) continue;
      const left = ex * (p.y - a.y) - ey * (p.x - a.x) > 0;
      hits.push({ at: s, u: left ? u : v, v: left ? v : u });
    }
  });
  return hits.sort((h, k) => h.at - k.at).map((h) => [h.u, h.v]);
}

/** The vertex cycle of the smallest area of `g` holding `p`, counter-clockwise; null when `p` is in none. */
function innerCycle(g: Graph, p: Pt): number[] | null {
  for (const [u, v] of edgesAlongRay(g, p)) {
    const cycle = traceFace(g, u, v);
    if (!cycle || cycle.length < 3) continue;
    const pts = cycle.map((k) => g.pts[k]);
    // the outside of an island traces clockwise, or does not hold p: look further along the ray
    if (signedAreaTs(pts) > 0 && pointInPolygonTs(p, pts)) return cycle;
  }
  return null;
}

/** The boundary of the smallest area holding `p`, counter-clockwise; null when no outline encloses it. */
export function innerBoundaryTs(g: Graph, p: Pt): Pt[] | null {
  const cycle = innerCycle(g, p);
  return cycle ? polygonOf(g, cycle) : null;
}

/** The outside of the connected outlines starting at `start`, counter-clockwise. */
function outerOf(g: Graph, start: number): Pt[] | null {
  // the component, and its leftmost (then lowest) vertex, which lies on its outside
  const seen = new Set([start]);
  const queue = [start];
  let left = start;
  while (queue.length > 0) {
    const v = queue.pop() as number;
    const a = g.pts[v];
    const l = g.pts[left];
    if (a.x < l.x || (a.x === l.x && a.y < l.y)) left = v;
    for (const u of g.adj[v]) {
      if (!seen.has(u)) {
        seen.add(u);
        queue.push(u);
      }
    }
  }
  const around = g.adj[left];
  if (around.length === 0) return null;
  // coming in from the far left, the next edge is the one turned furthest counter-clockwise: the outside is on its left
  const cycle = traceFace(g, left, around[around.length - 1]);
  if (!cycle || cycle.length < 3) return null;
  return polygonOf(g, cycle).reverse();
}

/** The outside boundary of the connected outlines around `p`, counter-clockwise; null when none enclose it. */
export function outerBoundaryTs(g: Graph, p: Pt): Pt[] | null {
  const cycle = innerCycle(g, p);
  return cycle ? outerOf(g, cycle[0]) : null;
}

/**
 * The outside boundary of each set of connected outlines that encloses something,
 * counter-clockwise; sets lying inside another's boundary (islands) are left out.
 */
export function outerBoundariesTs(g: Graph): Pt[][] {
  const done = new Set<number>();
  const out: Pt[][] = [];
  g.adj.forEach((around, v) => {
    if (around.length === 0 || done.has(v)) return;
    const queue = [v];
    done.add(v);
    while (queue.length > 0) {
      const w = queue.pop() as number;
      for (const u of g.adj[w]) {
        if (!done.has(u)) {
          done.add(u);
          queue.push(u);
        }
      }
    }
    const outline = outerOf(g, v);
    if (outline && outline.length >= 3) out.push(outline);
  });
  return out.filter((o) => !out.some((other) => other !== o && pointInPolygonTs(o[0], other)));
}

// ---- routed through geom.wasm (boundary.rs, module 3, ops 301 to 304): each keeps its TypeScript body as `<name>Ts`,
// which the module matches to the bit. NO_WASM (no module in use, or the module hands the input over) runs the body.

/** The x, y pairs of a flat list, as points. */
function pairsOf(f: number[]): Pt[] {
  const res: Pt[] = [];
  for (let i = 0; i < f.length; i += 2) res.push({ x: f[i]!, y: f[i + 1]! });
  return res;
}

/** A graph as the module reads it: its points flat, and each vertex's neighbours. */
function graphArg(g: Graph): [Float64Array, number[][]] {
  const flat = new Float64Array(g.pts.length * 2);
  g.pts.forEach((p, i) => {
    flat[2 * i] = p.x;
    flat[2 * i + 1] = p.y;
  });
  return [flat, g.adj.map((l) => [...l])];
}

/** The planar graph the segments make (buildGraphTs, in geom.wasm when in use). */
export function buildGraph(segs: readonly SegNums[]): Graph {
  const out = wasm.call(301, [Float64Array.from(segs.flat())]);
  if (out === NO_WASM) return buildGraphTs(segs);
  const [pts, adj] = out as [number[], number[][]];
  return { pts: pairsOf(pts), adj };
}

/** The boundary of the smallest area holding `p` (innerBoundaryTs, in geom.wasm when in use). */
export function innerBoundary(g: Graph, p: Pt): Pt[] | null {
  const out = wasm.call(302, [graphArg(g), [p.x, p.y]]);
  if (out === NO_WASM) return innerBoundaryTs(g, p);
  return out === null ? null : pairsOf(out as number[]);
}

/** The outside boundary of the connected outlines around `p` (outerBoundaryTs, in geom.wasm when in use). */
export function outerBoundary(g: Graph, p: Pt): Pt[] | null {
  const out = wasm.call(303, [graphArg(g), [p.x, p.y]]);
  if (out === NO_WASM) return outerBoundaryTs(g, p);
  return out === null ? null : pairsOf(out as number[]);
}

/** The outside boundary of each set of connected outlines that encloses something (outerBoundariesTs, in geom.wasm when in use). */
export function outerBoundaries(g: Graph): Pt[][] {
  const out = wasm.call(304, [graphArg(g)]);
  if (out === NO_WASM) return outerBoundariesTs(g);
  return (out as number[][]).map((f) => pairsOf(f));
}
