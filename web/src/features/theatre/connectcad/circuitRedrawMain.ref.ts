// FROZEN REFERENCE, check-only: never imported by the app. It is the circuit geometry that main (8a81afc33) built in
// schematic.ts, as the schematic wrote it: planOf's points (the route, or the last run with its ends moved to the tips),
// hopsOn with hopped, and drawCircuit's arrows, hopped run, breakout dots, number, cable mid and warnings, in the frame
// the circuit is drawn in. circuitRedraw.check.ts compares the package step (stage's circuitRedraw.ts) with it. The app's
// schematic.ts now calls the package step; this copy stays as main had it.

import { along, arrowEnd, crossings, hopped, numberPlaces, pathLength, route, warningTriangle, NUMBER_DISPLAYS, type Bounds, type End, type NumberDisplay, type Writing } from "@rodeo.build/stage/ccadShapes";
import type { Pt, VertexKind } from "@rodeo.build/vwx";

/** main's turn (schematic.ts). */
const turn = (p: Pt, deg: number): Pt => {
  const t = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) };
};

/** What main read off the drawing for one circuit: its world inputs (as planOf made them from `at`), and the frame drawn in (here). */
export interface MainCircuit {
  readonly arrow: boolean;
  readonly pitch: number;
  /** the record's insertion point and angle when planOf worked the world out */
  readonly at: Pt;
  /** the insertion point and angle drawCircuit draws in (`here`, after any move) */
  readonly hereAt: Pt;
  readonly hereAngle: number;
  readonly displayText: string;
  readonly numberText: string;
  readonly cableText: string;
  readonly source: End | null;
  readonly destination: End | null;
  readonly boxes: readonly [Bounds, Bounds] | null;
  readonly corners: readonly Pt[];
  readonly nodes: readonly Pt[];
  readonly last: readonly Pt[];
  /** each circuit it hops: the hop, and that circuit's run (null when it is not on this layer) */
  readonly hops: readonly { readonly radius: number; readonly down: boolean; readonly run: readonly Pt[] | null }[];
}

export interface MainDrawing {
  readonly points: readonly Pt[];
  readonly path: readonly Pt[];
  readonly corners: readonly Pt[];
  readonly nodes: readonly Pt[];
  readonly run: { readonly points: readonly Pt[]; readonly vertices: readonly VertexKind[] } | null;
  readonly dots: readonly (readonly Pt[])[];
  readonly numbers: readonly Writing[];
  readonly cable: Pt | null;
  readonly warnings: readonly { readonly side: "source" | "destination"; readonly triangle: readonly Pt[]; readonly mark: Pt }[];
  readonly arrows: readonly { readonly side: "source" | "destination"; readonly line: readonly [Pt, Pt]; readonly head: readonly Pt[]; readonly note: Writing }[];
}

/** main's planOf points and drawCircuit's shapes, step for step. */
export function mainRedraw(c: MainCircuit): MainDrawing {
  const { source, destination, pitch } = c;
  const local = (q: Pt): Pt => turn({ x: q.x - c.hereAt.x, y: q.y - c.hereAt.y }, -c.hereAngle);
  // planOf
  let points: Pt[];
  if (source && destination) points = c.arrow ? [source.tip, destination.tip] : route(source, destination, c.corners, pitch, [c.boxes![0], c.boxes![1]]);
  else {
    points = c.last.length >= 2 ? [...c.last] : [c.at, c.at];
    if (source) points[0] = source.tip;
    if (destination) points[points.length - 1] = destination.tip;
  }
  // drawCircuit
  const path = points.map(local);
  const corners = c.corners.map(local);
  const nodes = c.nodes.map(local);
  const display = (NUMBER_DISPLAYS as readonly string[]).includes(c.displayText) ? (c.displayText as NumberDisplay) : "Auto";
  const number = c.numberText.trim();
  const cable = c.cableText.trim();
  const arrows: MainDrawing["arrows"][number][] = [];
  let run: MainDrawing["run"] = null;
  const dots: Pt[][] = [];
  let numbers: Writing[] = [];
  let cableAt: Pt | null = null;
  if (c.arrow) {
    for (const [j, source2] of [
      [source, true],
      [destination, false],
    ] as const) {
      if (!j) continue;
      const a = arrowEnd({ tip: local(j.tip), out: turn(j.out, -c.hereAngle) }, pitch, source2);
      arrows.push({ side: source2 ? "source" : "destination", line: [a.line[0], a.line[1]], head: a.head, note: a.note });
    }
  } else if (points.length >= 2) {
    // hopsOn: the crossings of each hopped circuit's run, in the circuit's own run
    const crossed = c.hops.flatMap((h) => (h.run ? crossings(points, h.run).map((x) => ({ ...x, radius: h.radius, down: h.down })) : []));
    const hop = hopped(points, crossed);
    run = { points: hop.points.map(local), vertices: hop.vertices };
    for (const n of c.nodes) dots.push(Array.from({ length: 12 }, (_, i) => ({ x: local(n).x + 0.15 * pitch * Math.cos((i * Math.PI) / 6), y: local(n).y + 0.15 * pitch * Math.sin((i * Math.PI) / 6) })));
    if (number) numbers = numberPlaces(path, display, pitch);
    if (cable) cableAt = along(path, pathLength(path) / 2).at;
  }
  const warnings: MainDrawing["warnings"][number][] = [];
  for (const [side, j, at] of [
    ["source", source, path[0]],
    ["destination", destination, path[path.length - 1]],
  ] as const) {
    if (j || !at) continue;
    warnings.push({ side, triangle: warningTriangle(at, pitch), mark: { x: at.x, y: at.y - 0.05 * pitch } });
  }
  return { points, path, corners, nodes, run, dots, numbers, cable: cableAt, warnings, arrows };
}
