// Checks Compose keeps arcs and Decompose gives them back, under Node. Run from web/:
//   node_modules/.bin/tsx --expose-gc src/app/composeArcs.check.ts
// A chain of lines and circular arcs is one polyline whose arcs are "through" vertices; taking it
// apart again gives lines and arcs with the same centre, radius and sweep. Lines alone join as the
// Compose join always has.

import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import type { NewShape, Pt, Shape } from "@rodeo.build/vwx";
import { chainRunsTs } from "@rodeo.build/geom/outlinePoints";
import { chainNewShape, chainNodes, decomposeArcLines, nodeChainTolerance, openNodes } from "./composeArcs.ts";
import type { Node, NodeRun } from "./composeArcs.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const DEG = Math.PI / 180;
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;
const line = (a: Pt, b: Pt): Shape => ({ kind: "line", points: [a, b], closed: false, bbox: null });
/** A circular arc as the app stores it: centre, radius, start and sweep in degrees. */
const arc = (c: Pt, r: number, start: number, sweep: number): Shape => ({
  kind: "arc", points: [], closed: false, bbox: null, center: c, rx: r, ry: r, startAngle: start, sweepAngle: sweep,
});
const polyline = (vs: { p: Pt; kind: Node["kind"]; radius?: number }[], closed = false): Shape => ({
  kind: "polyline",
  points: vs.map((v) => v.p),
  closed,
  bbox: null,
  vertices: vs.map((v) => ({ p: v.p, kind: v.kind, radius: v.radius ?? 0 })),
});
const at = (c: Pt, r: number, deg: number): Pt => ({ x: c.x + r * Math.cos(deg * DEG), y: c.y + r * Math.sin(deg * DEG) });

/** Joins the shapes the way Compose does, and returns the one shape it makes (or null when nothing joins). */
function composeShapes(shapes: Shape[]): NewShape | null {
  const runs: NodeRun<number>[] = [];
  shapes.forEach((s, i) => {
    const nodes = openNodes(s);
    if (nodes) runs.push({ key: i, nodes });
  });
  const chains = chainNodes(runs, nodeChainTolerance(runs));
  return chains.length === 1 ? chainNewShape(chains[0]!) : null;
}

/** The pieces a decomposed polyline gives back, as lines and arcs. */
/** The shape as a drawing holds it: its bends sampled into its points. */
function shapeOf(ns: NewShape): Shape {
  const s = openVwx(blankDrawing("mm"), "compose.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!;
  return s.doc.object(s.addObject(layer.id, ns))!.shape!;
}

const C = { x: 0, y: 0 };

// --- lines alone join as before -------------------------------------------------------------
{
  const a = { x: 0, y: 0 }, b = { x: 10, y: 0 }, c = { x: 10, y: 5 }, d = { x: 0, y: 5 };
  const shapes = [line(a, b), line(d, c), line(c, b)];
  const runs = shapes.map((s, i) => ({ key: i, nodes: openNodes(s)! }));
  const old = chainRunsTs(
    shapes.map((s) => ({ pts: s.points, closed: false })),
    1e-7,
  );
  const now = chainNodes(runs, nodeChainTolerance(runs));
  check(now.length === old.length && now.length === 1, "lines: one chain, as the old join finds");
  check(
    JSON.stringify(now[0]!.nodes.map((n) => n.p)) === JSON.stringify(old[0]!.pts),
    "lines: the same points in the same order as the old join",
  );
  check(now[0]!.nodes.every((n) => n.kind === "corner"), "lines: every vertex a corner");
  const shape = chainNewShape(now[0]!);
  check(shape.kind === "polyline" && shape.vertices === undefined, "lines: still a plain polyline (no vertices written)");
}

// --- a half circle and its chord: a closed chain with one through vertex --------------------
{
  const s = composeShapes([arc(C, 5, 0, 180), line({ x: -5, y: 0 }, { x: 5, y: 0 })]);
  check(s !== null && s.kind === "polyline" && s.closed, "half circle + chord: one closed polyline");
  if (s && s.kind === "polyline") {
    check(s.points.length === 3, "half circle + chord: three vertices (two corners and the arc's middle)");
    check(s.vertices?.join() === "corner,through,corner", `half circle + chord: corner, through, corner (got ${s.vertices?.join()})`);
  }
  const parts = decomposeArcLines(shapeOf(s!)) ?? [];
  const arcs = parts.filter((p) => p.kind === "arc");
  const lines = parts.filter((p) => p.kind === "line");
  check(arcs.length === 1 && lines.length === 1, "half circle + chord: decomposes into one arc and one line");
  const ar = arcs[0];
  if (ar && ar.kind === "arc") {
    check(near(ar.center.x, 0) && near(ar.center.y, 0) && near(ar.radius, 5), "half circle: same centre and radius back");
    check(near(ar.startAngle, 0) && near(ar.sweepAngle, 180), `half circle: same start and sweep back (got ${ar.startAngle}, ${ar.sweepAngle})`);
  }
}

// --- an arc over 180 degrees, drawn both ways round, with a polyline ----------------------------
{
  // three quarters of a circle from 0 to 270, then a line onward, joined from the far end
  const big = arc(C, 4, 0, 270);
  const tail = line(at(C, 4, 270), { x: 0, y: -10 });
  const s = composeShapes([tail, big]);
  check(s !== null && s.kind === "polyline" && !s.closed, "270 degree arc + line: one open polyline");
  const parts = s ? decomposeArcLines(shapeOf(s)) ?? [] : [];
  const ar = parts.find((p) => p.kind === "arc");
  check(!!ar && ar.kind === "arc" && near(ar.sweepAngle, 270, 1e-6), `270 degree arc: sweep 270 back (got ${ar?.kind === "arc" ? ar.sweepAngle : "none"})`);
  if (ar && ar.kind === "arc") check(near(ar.radius, 4) && near(ar.center.x, 0) && near(ar.center.y, 0), "270 degree arc: centre and radius back");
}
{
  // the same arc drawn clockwise (a negative sweep) from its far end, joined to a line from its start
  const cw = arc(C, 3, 90, -200);
  const s = composeShapes([cw, line(at(C, 3, 90), { x: 0, y: 20 })]);
  check(s !== null && s.kind === "polyline", "clockwise arc + line: one polyline");
  const parts = s ? decomposeArcLines(shapeOf(s)) ?? [] : [];
  const ar = parts.find((p) => p.kind === "arc");
  check(!!ar && ar.kind === "arc" && near(ar.sweepAngle, -200, 1e-6) && near(ar.startAngle, 90, 1e-6),
    `clockwise arc: start 90, sweep -200 back (got ${ar?.kind === "arc" ? `${ar.startAngle}, ${ar.sweepAngle}` : "none"})`);
}
{
  // two quarter arcs in a row: from 180 to 270, then from 270 to 360
  const s = composeShapes([arc(C, 2, 270, 90), arc(C, 2, 180, 90)]);
  check(s !== null && s.kind === "polyline" && !s.closed && s.vertices?.join() === "corner,through,corner,through,corner",
    `two arcs in a row: corner, through, corner, through, corner (got ${s && s.kind === "polyline" ? s.vertices?.join() : "none"})`);
  const parts = s ? decomposeArcLines(shapeOf(s)) ?? [] : [];
  check(parts.length === 2 && parts.every((p) => p.kind === "arc" && near(p.sweepAngle, 90, 1e-6)),
    "two arcs in a row: two quarter arcs back");
}

// --- a gap is not joined ----------------------------------------------------------------------
{
  const s = composeShapes([arc(C, 5, 0, 90), line({ x: 0, y: 6 }, { x: 0, y: 9 })]);
  check(s === null, "an arc and a line with a gap do not join");
}

// --- a polyline that already holds an arc keeps it -------------------------------------------
{
  const pl = polyline([
    { p: { x: 5, y: 0 }, kind: "corner" },
    { p: at(C, 5, 45), kind: "through" },
    { p: at(C, 5, 90), kind: "corner" },
    { p: { x: 0, y: 10 }, kind: "corner" },
  ]);
  const s = composeShapes([pl, line({ x: 0, y: 10 }, { x: -6, y: 10 })]);
  check(s !== null && s.kind === "polyline" && s.vertices?.join() === "corner,through,corner,corner,corner",
    `polyline with an arc + line: the arc stays (got ${s && s.kind === "polyline" ? s.vertices?.join() : "none"})`);
  const parts = s ? decomposeArcLines(shapeOf(s)) ?? [] : [];
  check(parts.filter((p) => p.kind === "arc").length === 1 && parts.filter((p) => p.kind === "line").length === 2,
    "polyline with an arc + line: one arc and two lines back");
}

// --- a rounded corner comes apart into its two lines and its arc ------------------------------
{
  const s = shapeOf({ kind: "polyline", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }], closed: false, vertices: ["corner", "arc", "corner"], radii: [0, 2, 0] });
  const parts = decomposeArcLines(s) ?? [];
  check(parts.map((p) => p.kind).join() === "line,arc,line" && parts.some((p) => p.kind === "arc" && near(p.radius, 2) && near(p.center.x, 8) && near(p.center.y, 2) && near(p.sweepAngle, 90, 1e-6)),
    `rounded corner: line, arc of radius 2, line (got ${parts.map((p) => p.kind).join()})`);
}

// --- an arc that is not a circle is sampled (not kept): openNodes gives no nodes --------------
{
  const ell: Shape = { kind: "arc", points: [], closed: false, bbox: null, center: C, rx: 5, ry: 3, startAngle: 0, sweepAngle: 90 };
  check(openNodes(ell) === null, "an ellipse arc is left to the sampled path");
  check(openNodes(arc(C, 5, 0, 360)) === null, "a full circle is not an open run");
}

// --- Decompose leaves polylines without arcs as they were --------------------------------------
{
  const plain = polyline([{ p: { x: 0, y: 0 }, kind: "corner" }, { p: { x: 4, y: 0 }, kind: "corner" }, { p: { x: 4, y: 3 }, kind: "corner" }]);
  check(decomposeArcLines(plain) === null, "a polyline with only corners is not taken apart here");
}

console.log(failures === 0 ? "all pass" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
