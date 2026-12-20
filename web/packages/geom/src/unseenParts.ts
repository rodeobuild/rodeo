// Make 2D Drawing's hidden-part maths (make2d.ts runs it): the parts of the hidden lines no visible line lies along. An
// object's back rim seen square on lies under its front rim, so it is already a visible line and is not drawn hidden as
// well. Plain data in and out: the lines are polylines of points, and the whole pass is one call of geom.wasm (module 21,
// op 2101, rust/src/unseen_parts.rs); unseenPartsTs is the TypeScript it is checked against.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/**
 * The parts of the hidden lines no visible line lies along: an object's back rim seen square on
 * lies under its front rim, so it's already drawn as a visible line and isn't drawn hidden as well.
 * Collinear overlaps only, within `tol`; the rest of each hidden line comes back as lines, joined
 * where they meet.
 */
export function unseenParts(hidden: readonly Pt[][], visible: readonly Pt[][], tol: number): Pt[][] {
  const out = wasm.call(2101, [hidden.map(flatLine), visible.map(flatLine), tol]);
  if (out === NO_WASM) return unseenPartsTs(hidden, visible, tol);
  return (out as Float64Array[]).map((f) => {
    const line: Pt[] = [];
    for (let i = 0; i < f.length; i += 2) line.push({ x: f[i], y: f[i + 1] });
    return line;
  });
}

/** A polyline as x, y pairs. */
function flatLine(l: readonly Pt[]): Float64Array {
  const f = new Float64Array(l.length * 2);
  l.forEach((p, i) => {
    f[2 * i] = p.x;
    f[2 * i + 1] = p.y;
  });
  return f;
}

/** unseenParts in TypeScript. */
export function unseenPartsTs(hidden: readonly Pt[][], visible: readonly Pt[][], tol: number): Pt[][] {
  interface Seg {
    readonly a: Pt;
    readonly b: Pt;
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
  }
  const segs: Seg[] = [];
  for (const l of visible)
    for (let i = 0; i + 1 < l.length; i++) {
      const a = l[i];
      const b = l[i + 1];
      segs.push({ a, b, x0: Math.min(a.x, b.x) - tol, y0: Math.min(a.y, b.y) - tol, x1: Math.max(a.x, b.x) + tol, y1: Math.max(a.y, b.y) + tol });
    }
  if (!segs.length) return hidden.map((l) => [...l]);
  let gx0 = Infinity;
  let gy0 = Infinity;
  let gx1 = -Infinity;
  let gy1 = -Infinity;
  for (const s of segs) {
    gx0 = Math.min(gx0, s.x0);
    gy0 = Math.min(gy0, s.y0);
    gx1 = Math.max(gx1, s.x1);
    gy1 = Math.max(gy1, s.y1);
  }
  const N = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(segs.length))));
  const cs = Math.max(gx1 - gx0, gy1 - gy0, tol) / N;
  const cell = (v: number, o: number): number => Math.max(0, Math.min(N - 1, Math.floor((v - o) / cs)));
  // the visible segments each grid cell holds (by their boxes)
  const grid = new Map<number, number[]>();
  segs.forEach((s, i) => {
    for (let cx = cell(s.x0, gx0); cx <= cell(s.x1, gx0); cx++)
      for (let cy = cell(s.y0, gy0); cy <= cell(s.y1, gy0); cy++) {
        const k = cx * N + cy;
        const list = grid.get(k);
        if (list) list.push(i);
        else grid.set(k, [i]);
      }
  });
  /** the parts of hidden segment a→b that no visible segment lies along */
  const uncovered = (a: Pt, b: Pt): [Pt, Pt][] => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(len > tol)) return [];
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const cover: [number, number][] = [];
    const seen = new Set<number>();
    for (let cx = cell(Math.min(a.x, b.x) - tol, gx0); cx <= cell(Math.max(a.x, b.x) + tol, gx0); cx++)
      for (let cy = cell(Math.min(a.y, b.y) - tol, gy0); cy <= cell(Math.max(a.y, b.y) + tol, gy0); cy++)
        for (const i of grid.get(cx * N + cy) ?? []) {
          if (seen.has(i)) continue;
          seen.add(i);
          const s = segs[i];
          // both ends of it within tol of a→b's line: it lies along it
          const offA = Math.abs((s.a.x - a.x) * uy - (s.a.y - a.y) * ux);
          const offB = Math.abs((s.b.x - a.x) * uy - (s.b.y - a.y) * ux);
          if (offA > tol || offB > tol) continue;
          const ta = ((s.a.x - a.x) * ux + (s.a.y - a.y) * uy) / len;
          const tb = ((s.b.x - a.x) * ux + (s.b.y - a.y) * uy) / len;
          const lo = Math.max(0, Math.min(ta, tb));
          const hi = Math.min(1, Math.max(ta, tb));
          if (hi > lo) cover.push([lo, hi]);
        }
    cover.sort((p, q) => p[0] - q[0]);
    const at = (t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const out: [Pt, Pt][] = [];
    let from = 0;
    for (const [lo, hi] of cover) {
      if (lo > from && (lo - from) * len > 4 * tol) out.push([at(from), at(lo)]);
      from = Math.max(from, hi);
    }
    if (from < 1 && (1 - from) * len > 4 * tol) out.push([at(from), at(1)]);
    return out;
  };
  // each piece once: two hidden edges lying over each other (an object's back rim and its side) are one line
  const emitted = new Set<string>();
  const keyOf = (p: Pt): string => `${Math.round(p.x / tol)},${Math.round(p.y / tol)}`;
  const out: Pt[][] = [];
  for (const line of hidden) {
    let run: Pt[] = [];
    const flush = (): void => {
      if (run.length > 1) out.push(run);
      run = [];
    };
    for (let i = 0; i + 1 < line.length; i++)
      for (const [p, q] of uncovered(line[i], line[i + 1])) {
        const [k1, k2] = [keyOf(p), keyOf(q)].sort();
        const key = `${k1}|${k2}`;
        if (emitted.has(key)) {
          flush();
          continue;
        }
        emitted.add(key);
        const last = run[run.length - 1];
        if (last && Math.hypot(p.x - last.x, p.y - last.y) <= tol) run.push(q);
        else {
          flush();
          run = [p, q];
        }
      }
    flush();
  }
  return out;
}
