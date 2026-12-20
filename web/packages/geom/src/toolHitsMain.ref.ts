// Check-only: main's reshape hit tests, frozen (the nearest, edgeAt and their view mapping of web/src/app/tools/reshape.ts
// and web/src/app/view.ts at the base of the port, 0c9156638: per point View.toScreen, then the distance). Pure: the
// view is passed as its six numbers and mapped the way View does, no session or canvas. toolHitsWasm.check.ts holds
// the module and its TypeScript bodies to these. Not imported by the editor or the package.

import type { Pt } from "@rodeo.build/vwx";
import { dist, distToSegment } from "./geom.ts";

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
