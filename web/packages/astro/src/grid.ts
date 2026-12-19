// Areas worked out on a grid: triangles are filled into a grid of cells, and a grid's filled region
// is traced back into outlines. The shadow studies use it to join the shadows of thousands of faces
// (which a polygon union is slow and brittle at) and to count, cell by cell, how long each spot is
// lit. The outlines follow the cells' edges and are then straightened, so a straight edge comes back
// straight to within about a cell.
//
// Each exported function that the Rust (../rust/src/grid.rs, astro.wasm, ops 201 to 205) ports runs there once the module
// is in use, and keeps its TypeScript body as <name>Ts, which the wrapper falls back to. fillTriangle fills the mask it is
// given in place, so the module's cells are copied back into it.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface Grid {
  /** cells across and up */
  readonly w: number;
  readonly h: number;
  /** the grid's lower left corner and the size of a cell, in the caller's units */
  readonly x0: number;
  readonly y0: number;
  readonly cell: number;
}

/** A grid over the box (x0, y0)–(x1, y1) with its longer side `cells` cells long. */
export function gridOver(x0: number, y0: number, x1: number, y1: number, cells: number): Grid {
  const out = wasm.call(201, [x0, y0, x1, y1, cells]);
  return out !== NO_WASM ? (out as Grid) : gridOverTs(x0, y0, x1, y1, cells);
}

export function gridOverTs(x0: number, y0: number, x1: number, y1: number, cells: number): Grid {
  const cell = Math.max(x1 - x0, y1 - y0, 1e-9) / cells;
  return { w: Math.max(1, Math.ceil((x1 - x0) / cell)), h: Math.max(1, Math.ceil((y1 - y0) / cell)), x0, y0, cell };
}

/** Marks in `mask` (one byte a cell, row by row from the bottom) the cells whose centres lie in the triangle. */
export function fillTriangle(g: Grid, mask: Uint8Array, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void {
  const out = wasm.call(202, [g, mask, ax, ay, bx, by, cx, cy]);
  if (out !== NO_WASM) mask.set(out as Uint8Array);
  else fillTriangleTs(g, mask, ax, ay, bx, by, cx, cy);
}

export function fillTriangleTs(g: Grid, mask: Uint8Array, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void {
  // to cell units, centres at whole numbers + 0.5
  const k = 1 / g.cell;
  const x = [(ax - g.x0) * k, (bx - g.x0) * k, (cx - g.x0) * k];
  const y = [(ay - g.y0) * k, (by - g.y0) * k, (cy - g.y0) * k];
  const lo = Math.max(0, Math.ceil(Math.min(y[0], y[1], y[2]) - 0.5));
  const hi = Math.min(g.h - 1, Math.floor(Math.max(y[0], y[1], y[2]) - 0.5));
  for (let j = lo; j <= hi; j++) {
    const yc = j + 0.5;
    let from = Infinity;
    let to = -Infinity;
    for (let e = 0; e < 3; e++) {
      const y1 = y[e];
      const y2 = y[(e + 1) % 3];
      if (y1 === y2 || yc < Math.min(y1, y2) || yc > Math.max(y1, y2)) continue;
      const xi = x[e] + ((yc - y1) / (y2 - y1)) * (x[(e + 1) % 3] - x[e]);
      if (xi < from) from = xi;
      if (xi > to) to = xi;
    }
    if (from > to) continue;
    const i0 = Math.max(0, Math.ceil(from - 0.5));
    const i1 = Math.min(g.w - 1, Math.floor(to - 0.5));
    if (i1 >= i0) mask.fill(1, j * g.w + i0, j * g.w + i1 + 1);
  }
}

export type Ring = { x: number; y: number }[];

/** Keeps the points of a closed ring that stand more than `tol` off the line between their kept neighbours (Douglas and Peucker's way). */
export function simplifyRing(ring: Ring, tol: number): Ring {
  const out = wasm.call(205, [ring, tol]);
  return out !== NO_WASM ? (out as Ring) : simplifyRingTs(ring, tol);
}

export function simplifyRingTs(ring: Ring, tol: number): Ring {
  const n = ring.length;
  if (n < 5) return ring;
  // split at the two points farthest apart-ish: the first, and the one farthest from it
  let far = 0;
  let best = -1;
  for (let i = 1; i < n; i++) {
    const d = (ring[i].x - ring[0].x) ** 2 + (ring[i].y - ring[0].y) ** 2;
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[far] = 1;
  const run = (a: number, b: number): void => {
    // from index a to index b going forward round the ring
    const stack: [number, number][] = [[a, b]];
    while (stack.length) {
      const [p, q] = stack.pop()!;
      const len = (q - p + n) % n;
      if (len < 2) continue;
      const A = ring[p];
      const B = ring[q];
      const dx = B.x - A.x;
      const dy = B.y - A.y;
      const norm = Math.hypot(dx, dy) || 1;
      let worst = -1;
      let at = -1;
      for (let s = 1; s < len; s++) {
        const i = (p + s) % n;
        const d = Math.abs((ring[i].x - A.x) * dy - (ring[i].y - A.y) * dx) / norm;
        if (d > worst) {
          worst = d;
          at = i;
        }
      }
      if (worst > tol) {
        keep[at] = 1;
        stack.push([p, at], [at, q]);
      }
    }
  };
  run(0, far);
  run(far, 0);
  const out = ring.filter((_, i) => keep[i]);
  return out.length >= 3 ? out : ring;
}

function area(ring: Ring): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
  return a / 2;
}

/** One region of a traced mask: its outer edge (counter-clockwise) and the holes in it (clockwise). */
export interface Region {
  readonly outer: Ring;
  readonly holes: Ring[];
}

function inside(p: { x: number; y: number }, ring: Ring): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/**
 * The outlines of the cells of `mask` that are filled (a cell is filled when its value is at least `atLeast`), in the
 * caller's units: each region's outer edge with its holes, straightened to within `tol` cells (0 keeps every cell
 * corner). Regions smaller than `minCells` cells are dropped, as are holes that small.
 */
export function traceRegions(g: Grid, mask: ArrayLike<number>, atLeast: number, tol = 0.8, minCells = 3): Region[] {
  const out = wasm.call(203, [g, mask, atLeast, tol, minCells]);
  return out !== NO_WASM ? (out as Region[]) : traceRegionsTs(g, mask, atLeast, tol, minCells);
}

export function traceRegionsTs(g: Grid, mask: ArrayLike<number>, atLeast: number, tol = 0.8, minCells = 3): Region[] {
  const filled = (v: number): boolean => v >= atLeast;
  const { w, h } = g;
  const on = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < w && j < h && filled(mask[j * w + i]);
  // each cell edge between a filled cell and an empty one, walked with the filled cell on its left:
  // out of each grid corner (numbered j * (w + 1) + i) at most one edge leaves in each of the four ways
  const W = w + 1;
  const next = new Map<number, number[]>();
  const add = (from: number, to: number): void => {
    const list = next.get(from);
    if (list) list.push(to);
    else next.set(from, [to]);
  };
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!on(i, j)) continue;
      if (!on(i, j - 1)) add(j * W + i, j * W + i + 1);
      if (!on(i + 1, j)) add(j * W + i + 1, (j + 1) * W + i + 1);
      if (!on(i, j + 1)) add((j + 1) * W + i + 1, (j + 1) * W + i);
      if (!on(i - 1, j)) add((j + 1) * W + i, j * W + i);
    }
  }
  const rings: Ring[] = [];
  for (const [start, list] of next) {
    while (list.length) {
      const ring: number[] = [];
      let at = start;
      let came = -1;
      for (;;) {
        const outs = next.get(at);
        if (!outs?.length) break;
        // where two regions touch at a corner two edges leave it: take the one turning left most, which keeps each region's ring its own
        let pick = 0;
        if (outs.length > 1 && came >= 0) {
          const dir = (a: number, b: number): number => (b - a === 1 ? 0 : b - a === W ? 1 : b - a === -1 ? 2 : 3);
          const d0 = dir(came, at);
          let bestTurn = -1;
          outs.forEach((to, k) => {
            const turn = (dir(at, to) - d0 + 5) % 4;
            if (turn > bestTurn) {
              bestTurn = turn;
              pick = k;
            }
          });
        }
        const to = outs.splice(pick, 1)[0];
        ring.push(at);
        came = at;
        at = to;
        if (at === start) break;
      }
      if (ring.length >= 4) {
        // drop the corners along straight runs, then straighten the stairs
        const pts = ring.map((c) => ({ x: c % W, y: Math.floor(c / W) }));
        const corners = pts.filter((p, i) => {
          const a = pts[(i + pts.length - 1) % pts.length];
          const b = pts[(i + 1) % pts.length];
          return (p.x - a.x) * (b.y - p.y) !== (p.y - a.y) * (b.x - p.x);
        });
        rings.push(corners);
      }
    }
  }
  const outers: { ring: Ring; raw: Ring; holes: Ring[] }[] = [];
  const holes: { ring: Ring; raw: Ring }[] = [];
  for (const raw of rings) {
    const a = area(raw);
    if (Math.abs(a) < minCells) continue;
    const ring = tol > 0 ? simplifyRing(raw, tol) : raw;
    if (ring.length < 3) continue;
    if (a > 0) outers.push({ ring, raw, holes: [] });
    else holes.push({ ring, raw });
  }
  // each hole belongs to the smallest outer ring that holds it
  outers.sort((p, q) => Math.abs(area(p.raw)) - Math.abs(area(q.raw)));
  for (const hole of holes) {
    const probe = { x: hole.raw[0].x + 1e-3, y: hole.raw[0].y + 1e-3 };
    outers.find((o) => inside(probe, o.raw))?.holes.push(hole.ring);
  }
  const world = (ring: Ring): Ring => ring.map((p) => ({ x: g.x0 + p.x * g.cell, y: g.y0 + p.y * g.cell }));
  return outers.map((o) => ({ outer: world(o.ring), holes: o.holes.map(world) }));
}

/**
 * A region as one outline with no holes: each hole joined to the outer edge by a slit of no width
 * (out along it and back), so a plain fill of the outline leaves the holes empty.
 */
export function withoutHoles(region: Region): Ring {
  const out = wasm.call(204, [region]);
  return out !== NO_WASM ? (out as Ring) : withoutHolesTs(region);
}

export function withoutHolesTs(region: Region): Ring {
  let outer = [...region.outer];
  // the rightmost holes first, each bridged from its rightmost point to the nearest point of the outline so far
  const holes = [...region.holes].sort((a, b) => Math.max(...b.map((p) => p.x)) - Math.max(...a.map((p) => p.x)));
  for (const hole of holes) {
    let hi = 0;
    hole.forEach((p, i) => {
      if (p.x > hole[hi].x) hi = i;
    });
    const from = hole[hi];
    let oi = 0;
    let best = Infinity;
    outer.forEach((p, i) => {
      const d = (p.x - from.x) ** 2 + (p.y - from.y) ** 2;
      // a bridge that crosses nothing is likeliest to the right of the hole's rightmost point
      const penalty = p.x < from.x ? 4 : 1;
      if (d * penalty < best) {
        best = d * penalty;
        oi = i;
      }
    });
    const turned = [...hole.slice(hi), ...hole.slice(0, hi)];
    outer = [...outer.slice(0, oi + 1), ...turned, { ...from }, { ...outer[oi] }, ...outer.slice(oi + 1)];
  }
  return outer;
}
