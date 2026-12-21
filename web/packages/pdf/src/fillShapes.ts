// Filled rings as polygons: each outer ring with the holes directly inside it, joined in. The editor's PDF import and the DXF
// placement give a fill its holes this way (src/app/pdfImport.ts fillShapes; src/app/dxfImport.ts). The ring maths runs in
// pdf.wasm (rust/src/fill.rs, operation 260) once the program hands the module over; the hole joining is geom's joinHoles
// (surfaceBooleans.ts), copied here so the package imports nothing from the editor or another package.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { MAX_NESTED_SUBPATHS } from "./read.ts";
import { wasm } from "./wasm.ts";

/** geom's EPS (surfaceBooleans.ts). */
const EPS = 1e-7;

/** Twice a ring's signed area. */
function area2(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x - pts[i].x) * (pts[j].y + pts[i].y);
  return a;
}

function inside(p: Pt, ring: readonly Pt[]): boolean {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on;
  }
  return on;
}

/**
 * A point inside a ring, off its outline: the middle of the first span a line across its middle height has inside it.
 * A ring's first corner can lie on an outline it shares (a band cut to the same clip as the shape holding it), so
 * nesting is tested from here instead. The first corner when the ring has no area.
 */
export function innerPoint(ring: readonly Pt[]): Pt {
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of ring) {
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  // a height a little off the middle, so the line passes no corner
  const y = y0 + (y1 - y0) * 0.4999;
  const xs: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
  }
  xs.sort((a, b) => a - b);
  return xs.length >= 2 && xs[1] > xs[0] ? { x: (xs[0] + xs[1]) / 2, y } : ring[0];
}

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Which side of the line from a to b the point p is on: 1 left, -1 right, 0 on it. */
function sideOf(a: Pt, b: Pt, p: Pt): number {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  return cross > EPS ? 1 : cross < -EPS ? -1 : 0;
}

/** True when p lies in the box of segment ab. */
function within(a: Pt, b: Pt, p: Pt): boolean {
  return p.x >= Math.min(a.x, b.x) - EPS && p.x <= Math.max(a.x, b.x) + EPS && p.y >= Math.min(a.y, b.y) - EPS && p.y <= Math.max(a.y, b.y) + EPS;
}

/** True when segments ab and cd meet, touching included. */
function meets(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = sideOf(c, d, a);
  const d2 = sideOf(c, d, b);
  const d3 = sideOf(a, b, c);
  const d4 = sideOf(a, b, d);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (d1 === 0 && within(c, d, a)) || (d2 === 0 && within(c, d, b)) || (d3 === 0 && within(a, b, c)) || (d4 === 0 && within(a, b, d));
}

function edgesOf(pts: readonly Pt[]): [Pt, Pt][] {
  return pts.map((p, i): [Pt, Pt] => [p, pts[(i + 1) % pts.length]]);
}

/** Index of the ring vertex the hole's bridge goes to: the nearest one the segment from m reaches without crossing an edge. */
function bridgeFrom(ring: readonly Pt[], hole: readonly Pt[], m: Pt): number {
  const edges = [...edgesOf(ring), ...edgesOf(hole)];
  const order = ring.map((_, i) => i).sort((i, j) => dist(ring[i], m) - dist(ring[j], m));
  for (const i of order) {
    const p = ring[i];
    const clear = edges.every(([a, b]) => samePoint(a, p) || samePoint(b, p) || samePoint(a, m) || samePoint(b, m) || !meets(m, p, a, b));
    if (clear) return i;
  }
  return order[0];
}

function maxX(pts: readonly Pt[]): number {
  return Math.max(...pts.map((p) => p.x));
}

function leftmost(pts: readonly Pt[]): number {
  let best = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].x < pts[best].x) best = i;
  return best;
}

/** geom's joinHoles: the holes (three corners or more) joined into the outline, the widest first. */
export function joinHolesTs(outer: readonly Pt[], holes: readonly Pt[][]): Pt[] {
  let ring: Pt[] = outer.map((p) => ({ x: p.x, y: p.y }));
  const pending = holes.filter((h) => h.length >= 3).sort((a, b) => maxX(b) - maxX(a));
  for (const hole of pending) {
    const m = leftmost(hole);
    const at = bridgeFrom(ring, hole, hole[m]);
    const loop = [...hole.slice(m), ...hole.slice(0, m), hole[m]];
    ring = [...ring.slice(0, at + 1), ...loop, ring[at], ...ring.slice(at + 1)];
  }
  return ring;
}

/** fillShapes in TypeScript: each ring nested by innerPoint (the reference the module is checked against, operation 260). */
export function fillShapesTs(rings: Pt[][]): { points: Pt[]; holes: boolean }[] {
  return fillWith(rings, innerPoint);
}

/**
 * convert/place.ts's fillShapes in TypeScript: as fillShapesTs, but each ring is nested from its first corner (the
 * converter's older reading of the same fill). The reference the module is checked against, operation 261.
 */
export function fillShapesFirstTs(rings: Pt[][]): { points: Pt[]; holes: boolean }[] {
  return fillWith(rings, (ring) => ring[0]);
}

function fillWith(rings: Pt[][], nestAt: (ring: readonly Pt[]) => Pt): { points: Pt[]; holes: boolean }[] {
  if (rings.length === 1 || rings.length > MAX_NESTED_SUBPATHS) return rings.map((points) => ({ points, holes: false }));
  const sized = rings.map((points) => ({ points, size: Math.abs(area2(points)), depth: 0, parent: -1 })).sort((a, b) => b.size - a.size);
  for (let i = 0; i < sized.length; i++) {
    // the smallest ring holding this one is the one checked last
    for (let j = i - 1; j >= 0; j--) {
      if (inside(nestAt(sized[i].points), sized[j].points)) {
        sized[i].parent = j;
        sized[i].depth = sized[j].depth + 1;
        break;
      }
    }
  }
  const out: { points: Pt[]; holes: boolean }[] = [];
  sized.forEach((r, i) => {
    if (r.depth % 2 === 1) return;
    const holes = sized.filter((x) => x.parent === i && x.depth % 2 === 1).map((x) => x.points);
    out.push({ points: holes.length ? joinHolesTs(r.points, holes) : r.points, holes: holes.length > 0 });
  });
  return out;
}

/** Filled rings as polygons (fillShapesTs), in pdf.wasm when the program has handed it over (operation 260). */
export function fillShapes(rings: Pt[][]): { points: Pt[]; holes: boolean }[] {
  return viaModule(260, rings, fillShapesTs);
}

/** convert/place.ts's fillShapes (fillShapesFirstTs), in pdf.wasm when handed over (operation 261). */
export function fillShapesFirst(rings: Pt[][]): { points: Pt[]; holes: boolean }[] {
  return viaModule(261, rings, fillShapesFirstTs);
}

/** One of the two fills in pdf.wasm (op 260 or 261), or its TypeScript body when the module is not in use. */
function viaModule(op: number, rings: Pt[][], ts: (rings: Pt[][]) => { points: Pt[]; holes: boolean }[]): { points: Pt[]; holes: boolean }[] {
  if (rings.length <= 1 || rings.length > MAX_NESTED_SUBPATHS) return ts(rings);
  let count = 0;
  for (const r of rings) count += r.length;
  const xy = new Float64Array(2 * count);
  const counts = new Uint32Array(rings.length);
  let k = 0;
  rings.forEach((r, i) => {
    counts[i] = r.length;
    for (const p of r) {
      xy[k++] = p.x;
      xy[k++] = p.y;
    }
  });
  const out = wasm.call(op, [xy, counts, Uint32Array.of(rings.length)]);
  if (out === NO_WASM) return ts(rings);
  const [fills] = out as { xy: Float64Array; holes: boolean }[][];
  return fills.map((f) => {
    const points: Pt[] = [];
    for (let i = 0; i < f.xy.length; i += 2) points.push({ x: f.xy[i], y: f.xy[i + 1] });
    return { points, holes: f.holes };
  });
}
