// A straight wall's ends where other walls meet it: a corner is a mitre, a tee stops at the other wall's face, and a wall
// that meets a lower one is cut only as high as that one stands. Each end is given as cuts, one over another up the
// wall, each saying where the wall's two faces start; here the wall's elevation (wallProfile.ts) is turned into the
// outline of each face, corner for corner, so the wall is drawn by joining the two.

import type { Pt } from "./types.ts";

/** What one end of a wall is cut to over some of its height, mm. */
export interface WallEndCut {
  /** from and to, up from the wall's foot */
  bottom: number;
  top: number;
  /** how far from the end of the wall's line into the wall its left face (left of start to end) and its right one start; less than nothing is past the end */
  left: number;
  right: number;
}

/** A wall's start and end; no cuts is a square end. */
export type WallEnds = readonly [readonly WallEndCut[], readonly WallEndCut[]];

const EPS = 1e-6;
const SQUARE: WallEndCut = { bottom: -Infinity, top: Infinity, left: 0, right: 0 };

/** An end's cuts with the lowest and the highest running on, so they cover the wall whatever its heights were rounded to. */
const whole = (cuts: readonly WallEndCut[]): WallEndCut[] =>
  cuts.length ? cuts.map((c, i) => ({ ...c, bottom: i ? c.bottom : -Infinity, top: i + 1 < cuts.length ? c.top : Infinity })) : [SQUARE];

/** Whether something of both faces is left between the two ends at every height. */
export function endsFit(length: number, ends: WallEnds): boolean {
  const [starts, stops] = [whole(ends[0]), whole(ends[1])];
  return starts.every((s) => stops.every((e) => Math.min(s.top, e.top) - Math.max(s.bottom, e.bottom) <= EPS || (length - s.left - e.left > 1 && length - s.right - e.right > 1)));
}

/** The cut an end has at height `z`. */
const cutAt = (cuts: readonly WallEndCut[], z: number): WallEndCut => whole(cuts).find((c) => z <= c.top + EPS) ?? SQUARE;

/**
 * The openings as an end's cuts leave them: one that reaches past an end's cut is open at that end; one that starts
 * inside a slanted cut starts where the slant has run out.
 */
export function openingsAtEnds(length: number, ends: WallEnds, openings: readonly (readonly Pt[])[]): Pt[][] {
  return openings.flatMap((o) => {
    if (o.length < 3) return [];
    let out = o.map((p) => ({ ...p }));
    const [z0, z1] = [Math.min(...o.map((p) => p.y)), Math.max(...o.map((p) => p.y))];
    const more: Pt[][] = [];
    for (const e of [0, 1] as const) {
      const over = whole(ends[e]).filter((c) => c.top > z0 + EPS && c.bottom < z1 - EPS);
      const deep = Math.max(...over.flatMap((c) => [c.left, c.right]));
      const shallow = Math.min(...over.flatMap((c) => [c.left, c.right]));
      // from this end into the wall
      const into = (x: number): number => (e ? length - x : x);
      const from = Math.min(...out.map((p) => into(p.x)));
      if (from >= deep || deep <= 0) continue;
      if (from <= shallow + EPS) {
        const [a, b] = [into(-1), into(deep)];
        more.push([
          { x: a, y: z0 },
          { x: b, y: z0 },
          { x: b, y: z1 },
          { x: a, y: z1 },
        ]);
      } else out = out.map((p) => (into(p.x) < deep ? { x: into(deep), y: p.y } : p));
    }
    return [out, ...more];
  });
}

/** A ring of a wall's elevation as each of its faces has it, corner for corner. */
export interface CutRing {
  left: Pt[];
  right: Pt[];
  /**
   * Where a step goes forward on one face and back on the other, the lines across the wall at its two corners cross:
   * for each of them where that is, along the wall and up, and `across` from its right face (0) to its left (1).
   */
  over: ({ x: number; y: number; across: number } | null)[];
}

/** The rings of a wall's elevation (along its line, up from its foot) as each of its faces has them. */
export function cutFaces(rings: readonly (readonly Pt[])[], length: number, ends: WallEnds): CutRing[] {
  const sideOf = (p: Pt): 0 | 1 | -1 => (Math.abs(p.x) < EPS ? 0 : Math.abs(p.x - length) < EPS ? 1 : -1);
  return rings.map((ring) => {
    const left: Pt[] = [];
    const right: Pt[] = [];
    const same = (a: Pt, b: Pt): boolean => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
    const push = (l: Pt, r: Pt): void => {
      const n = left.length;
      if (n && same(left[n - 1], l) && same(right[n - 1], r)) return;
      left.push(l);
      right.push(r);
    };
    const cut = (e: 0 | 1, c: WallEndCut, z: number): void => push({ x: e ? length - c.left : c.left, y: z }, { x: e ? length - c.right : c.right, y: z });
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length], before = ring[(i + ring.length - 1) % ring.length];
      const e = sideOf(p);
      if (e < 0) return push({ ...p }, { ...p });
      if (sideOf(q) === e && Math.abs(q.y - p.y) > EPS) {
        // up or down the end: a step wherever one cut gives way to the other
        const [lo, hi] = [Math.min(p.y, q.y), Math.max(p.y, q.y)];
        const cuts = whole(ends[e as 0 | 1]).filter((c) => c.top > lo + EPS && c.bottom < hi - EPS);
        const up = q.y > p.y;
        for (const c of up ? cuts : cuts.reverse()) {
          const [a, b] = [Math.max(lo, c.bottom), Math.min(hi, c.top)];
          cut(e as 0 | 1, c, up ? a : b);
          cut(e as 0 | 1, c, up ? b : a);
        }
      } else if (!(sideOf(before) === e && Math.abs(before.y - p.y) > EPS)) cut(e as 0 | 1, cutAt(ends[e as 0 | 1], p.y), p.y);
    });
    const n = left.length;
    if (n > 1 && same(left[0], left[n - 1]) && same(right[0], right[n - 1])) {
      left.pop();
      right.pop();
    }
    const over: CutRing["over"] = left.map(() => null);
    left.forEach((l, i) => {
      const j = (i + 1) % left.length;
      const [a, b] = [left[j].x - l.x, right[j].x - right[i].x];
      if (Math.abs(left[j].y - l.y) > EPS || !(a * b < 0)) return;
      const across = b / (b - a);
      over[i] = over[j] = { x: right[i].x + across * (l.x - right[i].x), y: l.y, across };
    });
    return { left, right, over };
  });
}

/** Where a plan at height `z` finds each run along the wall's line on its two faces: [left from, left to, right from, right to]. */
export function cutRuns(runs: readonly (readonly [number, number])[], length: number, ends: WallEnds, z: number): [number, number, number, number][] {
  const [s, e] = [cutAt(ends[0], z), cutAt(ends[1], z)];
  return runs.map(([a, b]) => {
    const [first, last] = [Math.abs(a) < EPS, Math.abs(b - length) < EPS];
    return [first ? s.left : a, last ? length - e.left : b, first ? s.right : a, last ? length - e.right : b];
  });
}
