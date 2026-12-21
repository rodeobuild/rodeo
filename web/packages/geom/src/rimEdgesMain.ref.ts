// Check-only: main's rimEdges (the rim of a Power Pack surface cut at its corners), frozen from packages/geom/src/powerPackShapes.ts
// at HEAD (before the port to geom.wasm's op 616). It takes the loops openLoops gives, as the body at HEAD did. The check compares
// geom.wasm and rimEdges with these. Never imported by the app.

import type { Indexed } from "./solidOps.ts";

type Point3 = readonly [number, number, number];

const sub = (a: Point3, b: Point3): Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point3, b: Point3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: Point3, k: number): Point3 => [a[0] * k, a[1] * k, a[2] * k];
const length = (a: Point3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Point3): Point3 => {
  const n = length(a);
  return n > 0 ? scale(a, 1 / n) : [0, 0, 0];
};

const RIM_CORNER = (30 * Math.PI) / 180;

/** One edge of a surface's rim, between corners or all the way round. */
export interface RimEdge {
  /** point numbers along it */
  readonly points: readonly number[];
  readonly closed: boolean;
}

/** The rim's open loops, each cut at its corners into edges. */
export function rimEdgesMain(mesh: Indexed, loops: readonly (readonly number[])[]): RimEdge[] {
  const edges: RimEdge[] = [];
  for (const loop of loops) {
    const n = loop.length;
    const turnAt = (i: number): number => {
      const [a, b] = [unit(sub(mesh.points[loop[i]], mesh.points[loop[(i + n - 1) % n]])), unit(sub(mesh.points[loop[(i + 1) % n]], mesh.points[loop[i]]))];
      return Math.acos(Math.min(1, Math.max(-1, dot(a, b))));
    };
    const corners = loop.map((_, i) => i).filter((i) => turnAt(i) > RIM_CORNER);
    if (!corners.length) {
      edges.push({ points: loop, closed: true });
      continue;
    }
    corners.forEach((c, k) => {
      const next = corners[(k + 1) % corners.length];
      const points = [loop[c]];
      for (let i = c; i !== next || points.length === 1; ) {
        i = (i + 1) % n;
        points.push(loop[i]);
        if (i === next) break;
      }
      edges.push({ points, closed: false });
    });
  }
  return edges;
}
