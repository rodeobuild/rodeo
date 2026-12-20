// Check-only: main's reshape hit tests, frozen (the nearest, edgeAt and their view mapping of web/src/app/tools/reshape.ts
// and web/src/app/view.ts at the base of the port, 0c9156638: per point View.toScreen, then the distance). Pure: the
// view is passed as its six numbers and mapped the way View does, no session or canvas. toolHitsWasm.check.ts holds
// the module and its TypeScript bodies to these. Not imported by the editor or the package.

import type { Pt } from "@rodeo.build/vwx";
import { dist, distToSegment, sideOf } from "./geom.ts";

/** View.toScreen of a view given as [cx, cy, scale, width / 2, height / 2, rotation]. */
export function viewToScreen(v: readonly [number, number, number, number, number, number]) {
  const [cx, cy, scale, halfW, halfH, rotation] = v;
  const turn = (dx: number, dy: number): Pt => {
    if (rotation === 0) return { x: dx, y: dy };
    const c = Math.cos(rotation);
    const s = Math.sin(rotation);
    return { x: c * dx - s * dy, y: s * dx + c * dy };
  };
  return (p: Pt): Pt => {
    const r = turn(p.x - cx, p.y - cy);
    return { x: r.x * scale + halfW, y: halfH - r.y * scale };
  };
}

export interface MainTarget {
  readonly vertices: readonly Pt[];
  readonly edges: number;
  readonly midpoints: readonly Pt[];
}

export interface MainHit {
  readonly target: MainTarget;
  readonly index: number;
}

/** main's nearest: the point of any target nearest the pointer within reach, the first on a tie. */
export function mainNearest(
  toScreen: (p: Pt) => Pt,
  reach: number,
  targets: readonly MainTarget[],
  screen: Pt,
  points: (t: MainTarget) => readonly Pt[],
): MainHit | null {
  let best: MainHit | null = null;
  let bestD = reach;
  for (const target of targets) {
    points(target).forEach((p, index) => {
      const d = dist(toScreen(p), screen);
      if (d < bestD) {
        best = { target, index };
        bestD = d;
      }
    });
  }
  return best;
}

/** main's edgeAt. */
export function mainEdgeAt(toScreen: (p: Pt) => Pt, reach: number, targets: readonly MainTarget[], screen: Pt): MainHit | null {
  let best: MainHit | null = null;
  let bestD = reach;
  for (const target of targets) {
    const n = target.vertices.length;
    for (let index = 0; index < target.edges; index++) {
      const a = toScreen(target.vertices[index]);
      const b = toScreen(target.vertices[(index + 1) % n]);
      const d = distToSegment(screen, a, b);
      if (d < bestD) {
        best = { target, index };
        bestD = d;
      }
    }
  }
  return best;
}

/** main's wallCrossings (split.ts): the walls the line from a to b crosses within both, as [wall index, x, y] in order. */
export function mainWallCrossings(a: Pt, b: Pt, walls: readonly { readonly start: Pt; readonly end: Pt }[]): [number, number, number][] {
  const out: [number, number, number][] = [];
  walls.forEach((w, index) => {
    // where the two segments cross, as fractions along each
    const d = { x: w.end.x - w.start.x, y: w.end.y - w.start.y };
    const l = { x: b.x - a.x, y: b.y - a.y };
    const den = d.x * l.y - d.y * l.x;
    if (den === 0) return;
    const t = ((a.x - w.start.x) * l.y - (a.y - w.start.y) * l.x) / den;
    const u = ((a.x - w.start.x) * d.y - (a.y - w.start.y) * d.x) / den;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) out.push([index, w.start.x + d.x * t, w.start.y + d.y * t]);
  });
  return out;
}

/** main's sideOfShape (split.ts) from an outline's points and closed flag (shapeOutline already applied). */
export function mainSideOfOutline(pts: readonly Pt[], closed: boolean, a: Pt, b: Pt): number {
  if (pts.length === 0) return 0;
  if (closed) {
    const c = pts.reduce((m, p) => ({ x: m.x + p.x / pts.length, y: m.y + p.y / pts.length }), { x: 0, y: 0 });
    return sideOf(c, a, b);
  }
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
  let left = total / 2;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1], pts[i]);
    if (d >= left && d > 0) {
      const t = left / d;
      return sideOf({ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t }, a, b);
    }
    left -= d;
  }
  return sideOf(pts[pts.length - 1], a, b);
}
