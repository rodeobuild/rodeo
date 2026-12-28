// Checks a polyline's outline read back as curves (outlineCurves): every curve passes through the points the polyline is
// drawn at and goes nowhere else, for each kind of vertex, open and closed, turned, scaled and mirrored; and what is no
// curve (all corners, hidden edges, an uneven scale) is left to its points. Run from web/:
//   npx tsx packages/vwx/src/outlineCurves.check.ts </dev/null

import { blankDrawing } from "./blank.ts";
import { type OutlineCurves, outlineCurves, pieceCubics } from "./geometry.ts";
import { openVwx } from "./index.ts";
import { mapShape } from "./model.ts";
import type { NewShape, Pt, Shape, VertexKind } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "curves.vwx");
const layer = s.doc.layers().find((l) => l.kind === "design")!;
const made = (points: Pt[], vertices: VertexKind[], closed: boolean, radii?: number[], hidden?: number[]): Shape => {
  const id = s.addObject(layer.id, { kind: "polyline", points, closed, vertices, ...(radii ? { radii } : {}), ...(hidden ? { hidden } : {}) } as NewShape);
  return s.doc.object(id)!.shape!;
};
const P = (...xy: number[]): Pt[] => Array.from({ length: xy.length / 2 }, (_, i) => ({ x: xy[2 * i], y: xy[2 * i + 1] }));

/** The outline as a dense run of points along its curves. */
function along(c: OutlineCurves): Pt[] {
  const out = [c.from];
  let at = c.from;
  for (const piece of c.pieces) {
    const cubics = pieceCubics(at, piece);
    if (cubics.length === 0) for (let k = 1; k <= 64; k++) out.push({ x: at.x + ((piece.to.x - at.x) * k) / 64, y: at.y + ((piece.to.y - at.y) * k) / 64 });
    for (const [a, b, e] of cubics) {
      for (let k = 1; k <= 256; k++) {
        const t = k / 256;
        const u = 1 - t;
        const f = (p: number, q: number, r: number, w: number) => u * u * u * p + 3 * u * u * t * q + 3 * u * t * t * r + t * t * t * w;
        out.push({ x: f(at.x, a.x, b.x, e.x), y: f(at.y, a.y, b.y, e.y) });
      }
      at = e;
    }
    at = piece.to;
  }
  return out;
}
/** How far p is from the run of points, by its nearest segment. */
function off(p: Pt, run: readonly Pt[]): number {
  let best = Infinity;
  for (let i = 1; i < run.length; i++) {
    const [a, b] = [run[i - 1], run[i]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const l = dx * dx + dy * dy;
    const t = l > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

const cases: [string, Shape, number][] = [
  ["a rounded corner, its radius given", made(P(0, 0, 1000, 0, 1000, 800), ["corner", "arc", "corner"], false, [0, 200, 0]), 1],
  ["a slot, closed, every corner as large as fits", made(P(0, 0, 1000, 0, 1000, 400, 0, 400), ["arc", "arc", "arc", "arc"], true), 4],
  ["a sharp corner's arc, over a quarter turn", made(P(0, 0, 1000, 0, 100, 300), ["corner", "arc", "corner"], false, [0, 60, 0]), 1],
  ["arcs through points", made(P(0, 0, 500, 500, 1000, 0, 1500, -100, 2000, 0), ["corner", "through", "corner", "through", "corner"], false), 2],
  ["an arc of 300 degrees", made(P(0, 0, 100, 373.205, 200, 0), ["corner", "through", "corner"], false), 1],
  ["a circle of two arcs", made(P(0, 0, 500, 500, 1000, 0, 500, -500), ["corner", "through", "corner", "through"], true), 2],
  ["a closed outline that starts on an arc's middle", made(P(500, 500, 1000, 0, 0, 0), ["through", "corner", "corner"], true), 1],
  ["a wave of bezier vertices", made(P(0, 0, 300, 600, 700, -600, 1000, 0), ["corner", "bezier", "bezier", "corner"], false), 2],
  ["a blob of bezier vertices", made(P(0, 0, 1000, 0, 1000, 800, 0, 800), ["bezier", "bezier", "bezier", "bezier"], true), 4],
  ["a curve through its cubic vertices", made(P(0, 0, 300, 600, 700, -600, 1000, 0, 1500, 300), ["corner", "cubic", "cubic", "cubic", "corner"], false), 3],
  ["corners, an arc and a bezier together", made(P(0, 0, 400, 0, 400, 300, 800, 300, 900, 700, 1200, 300), ["corner", "arc", "corner", "corner", "bezier", "corner"], false, [0, 100, 0, 0, 0, 0]), 2],
];
for (const [what, shape, bends] of cases) {
  const c0 = 0.6;
  const s0 = 0.8;
  for (const [how, placed] of [
    ["as drawn", shape],
    ["turned, twice the size, far away", mapShape(shape, { a: 2 * c0, b: 2 * s0, c: -2 * s0, d: 2 * c0, e: 5e6, f: -3e6 })],
    ["mirrored", mapShape(shape, { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 })],
  ] as [string, Shape][]) {
    const got = outlineCurves(placed);
    if (!got) {
      check(false, `${what}, ${how}: read as curves`);
      continue;
    }
    const size = Math.hypot(placed.bbox!.x1 - placed.bbox!.x0, placed.bbox!.y1 - placed.bbox!.y0);
    const curved = got.pieces.filter((p) => p.quad || p.arc).length;
    const run = along(got);
    const missed = Math.max(...placed.points.map((p) => off(p, run)));
    const strayed = Math.max(...run.map((p) => off(p, placed.closed ? [...placed.points, placed.points[0]] : placed.points)));
    // the sampled edges cut inside the curve by up to half a hundredth of its size; a cubic is an arc to 3 parts in 10,000
    check(curved === bends && missed < size * 4e-4 && strayed < size * 6e-3, `${what}, ${how}: ${curved} bends, ${missed.toExponential(1)} off its points, ${strayed.toFixed(2)} from its edges`);
  }
}

const corners = made(P(0, 0, 1000, 0, 1000, 800), ["corner", "corner", "corner"], false);
check(outlineCurves(corners) === null, "corners only: no curves");
check(outlineCurves(made(P(0, 0, 1000, 0, 1000, 800), ["corner", "arc", "corner"], false, [0, 200, 0], [0])) === null, "a hidden edge: left to its points");
check(outlineCurves(mapShape(cases[0][1], { a: 3, b: 0, c: 0, d: 1, e: 0, f: 0 })) === null, "a rounded corner scaled unevenly is no circle: left to its points");
check(outlineCurves({ ...cases[0][1], points: cases[0][1].points.slice(1) }) === null, "points that are not the vertices' own: left as they are");
{
  const c = outlineCurves(cases[4][1])!;
  const arc = c.pieces[0].arc!;
  check(Math.abs(Math.abs((arc.sweep * 180) / Math.PI) - 300) < 0.01 && Math.abs(arc.r - 200) < 0.01, `the 300 degree arc: ${((arc.sweep * 180) / Math.PI).toFixed(2)} degrees, radius ${arc.r.toFixed(2)}`);
}

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all checks passed");
