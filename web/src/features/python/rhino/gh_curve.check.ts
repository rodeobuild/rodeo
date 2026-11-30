// Node check of the Grasshopper curve components (lib/_gh/components/curve.py). Each row is a small definition: the
// component under test with literal inputs, and sometimes the components it feeds (Length, End Points, and so on),
// so curve-valued outputs are checked through what they measure. Expected values are hand-computed. Every row is
// solved by the evaluator in ONE Python run, and each node's status and each output port is compared here.
// The check fails below 200 assertions.
// Run from web/: npx tsx src/features/python/rhino/gh_curve.check.ts

import assert from "node:assert/strict";
import { ranRhino } from "./rhinoCheck.ts";

let count = 0;
const failures: string[] = [];

/** One assertion: deep equality, numbers within 1e-9. Failures are collected and reported together. */
function same(label: string, actual: unknown, want: unknown): void {
  count++;
  const close = (a: any, b: any): boolean => {
    if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-9;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => close(x, b[i]));
    if (a && b && typeof a === "object" && typeof b === "object") {
      const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
      return ka.length === kb.length && ka.every((k, i) => k === kb[i] && close(a[k], b[k]));
    }
    return a === b;
  };
  if (!close(actual, want)) failures.push(`${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(want)}`);
}

// ---- values as persistent data (the shapes gh-json writes) -----------------------------------------------------
type V = { path: number[]; type: string; value: unknown };
const n = (x: number): V => ({ path: [0], type: "number", value: x });
const i = (x: number): V => ({ path: [0], type: "integer", value: x });
const b = (x: boolean): V => ({ path: [0], type: "boolean", value: x });
const pt = (x: number, y: number, z: number): V => ({ path: [0], type: "point", value: { X: x, Y: y, Z: z } });
const vec = (x: number, y: number, z: number): V => ({ path: [0], type: "vector", value: { X: x, Y: y, Z: z } });
const iv = (a: number, c: number): V => ({ path: [0], type: "interval", value: { A: a, B: c } });
const pl = (o: number[], x: number[], y: number[]): V => ({ path: [0], type: "plane", value: {
  Ox: o[0], Oy: o[1], Oz: o[2], Xx: x[0], Xy: x[1], Xz: x[2], Yx: y[0], Yy: y[1], Yz: y[2] } });

// expected values, in the report's JSON form
const P3 = (x: number, y: number, z: number) => ({ point: [x, y, z] });
const V3 = (x: number, y: number, z: number) => ({ vector: [x, y, z] });
const LN = (a: number[], c: number[]) => ({ line: [a, c] });
const PL = (o: number[], x: number[], y: number[]) => ({ plane: [o, x, y, [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]] });
const PI = Math.PI;
const IV = (a: number, c: number) => ({ interval: [a, c] });

// ---- node and row builders ---------------------------------------------------------------------------------------
type In = { nick: string; access: "item" | "list"; vals?: V[]; from?: string; port?: number };
/** An item input with literal values (one item each). */
const I = (nick: string, ...vals: V[]): In => ({ nick, access: "item", vals });
/** A list input with literal values (the whole list). */
const L = (nick: string, ...vals: V[]): In => ({ nick, access: "list", vals });
/** An input fed from output `port` of the node `from` (in this row). */
const F = (nick: string, from: string, port = 0, access: "item" | "list" = "item"): In => ({ nick, access, vals: [], from, port });
type Nd = { id: string; name: string; nout: number; ins: In[] };
const nd = (id: string, name: string, nout: number, ...ins: In[]): Nd => ({ id, name, nout, ins });
/** Expected branches of one output port of a node: [path text, values]. */
type Br = [string, unknown[]];
type Ex = { node: string; port: number; branches: Br[] };
/** Expected: one branch {0} with these values. */
const at = (node: string, port: number, ...vals: unknown[]): Ex => ({ node, port, branches: [["{0}", vals]] });
/** Expected: the given branches. */
const br = (node: string, port: number, ...branches: Br[]): Ex => ({ node, port, branches });
type Row = { label: string; nodes: Nd[]; ex: Ex[] };
const rows: Row[] = [];
const R = (label: string, nodes: Nd[], ex: Ex[]) => rows.push({ label, nodes, ex });

const modifiers = { flatten: false, graft: false, reverse: false, simplify: false, expression: null };

/** The report objects of one row: ids are prefixed by the row number, sources point at output ids. */
function objectsOf(k: number, row: Row) {
  const full = (id: string) => `r${k}_${id}`;
  return row.nodes.map((n) => ({
    id: full(n.id), typeId: "", typeName: n.name, nickname: n.name, kind: "component", at: null, enabled: true, preview: true,
    inputs: n.ins.map((inp, j) => ({
      id: `${full(n.id)}:i${j}`, name: inp.nick, nickname: inp.nick, access: inp.access, values: inp.vals ?? [],
      sources: inp.from !== undefined ? [`${full(inp.from)}:o${inp.port ?? 0}`] : [], modifiers,
    })),
    outputs: Array.from({ length: n.nout }, (_, q) => ({
      id: `${full(n.id)}:o${q}`, name: `o${q}`, nickname: `o${q}`, access: "item", sources: [], values: [], modifiers,
    })),
  }));
}

// ---- rows: lines and polylines ---------------------------------------------------------------------------------
R("Line", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(3, 4, 0)))],
  [at("l", 0, LN([0, 0, 0], [3, 4, 0]))]);
R("Line with a list of starts", [nd("l", "Line", 1, L("A", pt(0, 0, 0), pt(0, 1, 0)), I("B", pt(4, 0, 0)))],
  [br("l", 0, ["{0}", [LN([0, 0, 0], [4, 0, 0]), LN([0, 1, 0], [4, 0, 0])]])]);
R("Line SDL", [nd("l", "Line SDL", 1, I("S", pt(1, 1, 0)), I("D", vec(0, 0, 5)), I("L", n(2)))],
  [at("l", 0, LN([1, 1, 0], [1, 1, 2]))]);
R("Length of a polyline", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(3, 0, 0), pt(3, 4, 0)), I("C", b(false))),
  nd("len", "Length", 1, F("Curve", "p"))], [at("len", 0, 7)]);
R("Length of a closed polyline", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(3, 0, 0), pt(3, 4, 0)), I("C", b(true))),
  nd("len", "Length", 1, F("Curve", "p"))], [at("len", 0, 12)]);
R("Polyline end points", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(3, 0, 0), pt(3, 4, 0)), I("C", b(false))),
  nd("e", "End Points", 2, F("Curve", "p"))], [at("e", 0, P3(0, 0, 0)), at("e", 1, P3(3, 4, 0))]);
R("Polyline with one point is refused", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0)), I("C", b(false)))], []);
R("Explode a line", [nd("l", "Line", 1, I("A", pt(1, 2, 3)), I("B", pt(4, 6, 3))), nd("x", "Explode", 2, F("Curve", "l"), I("Recursive", b(false)))],
  [at("x", 1, P3(1, 2, 3), P3(4, 6, 3))]);
R("Closed test on a polyline that returns to its start", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(1, 0, 0), pt(0, 1, 0), pt(0, 0, 0)), I("C", b(false))),
  nd("cl", "Closed", 2, F("Curve", "p"))], [at("cl", 0, true)]);
R("Closed polyline keeps its closing point", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(1, 0, 0), pt(0, 1, 0)), I("C", b(true))),
  nd("e", "End Points", 2, F("Curve", "p"))], [at("e", 0, P3(0, 0, 0)), at("e", 1, P3(0, 0, 0))]);
R("Explode a polyline", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(1, 0, 0), pt(1, 1, 0)), I("C", b(false))),
  nd("x", "Explode", 2, F("Curve", "p"), I("Recursive", b(false)))],
  [br("x", 0, ["{0}", [LN([0, 0, 0], [1, 0, 0]), LN([1, 0, 0], [1, 1, 0])]]), br("x", 1, ["{0}", [P3(0, 0, 0), P3(1, 0, 0), P3(1, 1, 0)]])]);
R("Join two lines that meet", [nd("l", "Line", 1, L("A", pt(0, 0, 0), pt(1, 0, 0)), L("B", pt(1, 0, 0), pt(2, 0, 0))),
  nd("j", "Join Curves", 1, F("Curves", "l", 0, "list"), I("Preserve", b(true))),
  nd("len", "Length", 1, F("Curve", "j"))], [at("len", 0, 2)]);
R("Flip a line", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(1, 2, 0))),
  nd("f", "Flip Curve", 2, F("Curve", "l"), I("Guide", pt(0, 0, 0)))],
  [at("f", 0, LN([1, 2, 0], [0, 0, 0])), at("f", 1, true)]);
R("Control points of a polyline", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(1, 0, 0), pt(1, 1, 0)), I("C", b(false))),
  nd("c", "Control Points", 3, F("Curve", "p"))],
  [at("c", 0, P3(0, 0, 0), P3(1, 0, 0), P3(1, 1, 0)), at("c", 1, 1, 1, 1), br("c", 2)]);
R("Discontinuity at a corner", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(1, 0, 0), pt(1, 1, 0)), I("C", b(false))),
  nd("d", "Discontinuity", 2, F("Curve", "p"), I("Level", i(1)))],
  [at("d", 0, P3(1, 0, 0)), at("d", 1, 1)]);
R("Simplify a straight corner", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(1, 0, 0), pt(2, 0, 0), pt(2, 1, 0)), I("C", b(false))),
  nd("s", "Simplify Curve", 2, F("Curve", "p"), I("Distance", n(0.01)), I("Angle", n(0.01))),
  nd("len", "Length", 1, F("Curve", "s", 0))],
  [at("s", 1, true), at("len", 0, 3)]);
R("Reduce a polyline", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(1, 0.01, 0), pt(2, 0, 0)), I("C", b(false))),
  nd("r", "Reduce", 2, F("Polyline", "p"), I("Tolerance", n(0.1))), nd("len", "Length", 1, F("Curve", "r", 0))],
  [at("r", 1, 1), at("len", 0, 2)]);

// ---- rows: circles, arcs, ellipses, rectangles, polygons --------------------------------------------------------
R("Circle length", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(2))), nd("len", "Length", 1, F("Curve", "c"))],
  [at("len", 0, 4 * PI)]);
R("Circle is closed", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(2))), nd("cl", "Closed", 2, F("Curve", "c"))],
  [at("cl", 0, true)]);
R("Circle end points", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(2))), nd("e", "End Points", 2, F("Curve", "c"))],
  [at("e", 0, P3(2, 0, 0))]);
R("Circle CNR", [nd("c", "Circle CNR", 1, I("C", pt(1, 2, 3)), I("N", vec(0, 0, 1)), I("R", n(3))),
  nd("e", "End Points", 2, F("Curve", "c")), nd("len", "Length", 1, F("Curve", "c"))],
  [at("e", 0, P3(4, 2, 3)), at("len", 0, 6 * PI)]);
R("Circle 3Pt", [nd("c", "Circle 3Pt", 3, I("A", pt(1, 0, 0)), I("B", pt(0, 1, 0)), I("C", pt(-1, 0, 0)))],
  [at("c", 1, P3(0, 0, 0)), at("c", 2, 1)]);
R("Arc quarter turn", [nd("a", "Arc", 2, I("Plane", pt(0, 0, 0)), I("Radius", n(2)), I("Angle", iv(0, PI / 2))),
  nd("e", "End Points", 2, F("Curve", "a"))], [at("a", 1, PI), at("e", 1, P3(0, 2, 0))]);
R("Arc 3Pt", [nd("a", "Arc 3Pt", 3, I("A", pt(1, 0, 0)), I("B", pt(0, 1, 0)), I("C", pt(-1, 0, 0)))],
  [at("a", 1, P3(0, 0, 0)), at("a", 2, 1)]);
R("Arc SED", [nd("a", "Arc SED", 3, I("S", pt(1, 0, 0)), I("E", pt(-1, 0, 0)), I("D", vec(0, 1, 0)))],
  [at("a", 1, P3(0, 0, 0)), at("a", 2, 1)]);
R("Ellipse focus points", [nd("e", "Ellipse", 3, I("Plane", pt(0, 0, 0)), I("R1", n(3)), I("R2", n(2)))],
  [at("e", 1, P3(Math.sqrt(5), 0, 0)), at("e", 2, P3(-Math.sqrt(5), 0, 0))]);
R("Rectangle size", [nd("r", "Rectangle", 2, I("Plane", pt(0, 0, 0)), I("X Size", n(4)), I("Y Size", n(3)), I("Radius", n(0)))],
  [at("r", 1, 14)]);
R("Rectangle 2Pt length", [nd("r", "Rectangle 2Pt", 2, I("Plane", pt(0, 0, 0)), I("A", pt(1, 1, 0)), I("B", pt(4, 3, 0)), I("Radius", n(0)))],
  [at("r", 1, 10)]);
R("Rectangle 3Pt length", [nd("r", "Rectangle 3Pt", 2, I("A", pt(0, 0, 0)), I("B", pt(4, 0, 0)), I("C", pt(0, 3, 0)))],
  [at("r", 1, 14)]);
R("Polygon of four sides", [nd("p", "Polygon", 2, I("Plane", pt(0, 0, 0)), I("Radius", n(1)), I("Segments", i(4)), I("Fillet Radius", n(0))),
  nd("e", "End Points", 2, F("Curve", "p"))],
  [at("p", 1, 4 * 2 * Math.sin(PI / 4)), at("e", 0, P3(1, 0, 0))]);
R("Polygon with fewer than three sides is refused", [nd("p", "Polygon", 2, I("Plane", pt(0, 0, 0)), I("Radius", n(1)), I("Segments", i(2)), I("Fillet Radius", n(0)))], []);

// ---- rows: curves through points ------------------------------------------------------------------------------
R("Interpolate through three points", [nd("c", "Interpolate", 3, L("Vertices", pt(0, 0, 0), pt(1, 0, 0), pt(2, 0, 0)), I("Degree", i(3)), I("Periodic", b(false)), I("Knot Style", i(0))),
  nd("e", "End Points", 2, F("Curve", "c"))], [at("e", 0, P3(0, 0, 0)), at("e", 1, P3(2, 0, 0))]);
R("Nurbs curve starts and ends at its end points", [nd("c", "Nurbs Curve", 3, L("Vertices", pt(0, 0, 0), pt(1, 2, 0), pt(2, 0, 0), pt(3, 2, 0)), I("Degree", i(3)), I("Periodic", b(false))),
  nd("e", "End Points", 2, F("Curve", "c"))], [at("e", 0, P3(0, 0, 0)), at("e", 1, P3(3, 2, 0))]);
R("Curve component through points", [nd("c", "Curve", 1, L("Vertices", pt(0, 0, 0), pt(1, 2, 0), pt(2, 0, 0), pt(3, 2, 0)), I("Degree", i(3)), I("Periodic", b(false))),
  nd("e", "End Points", 2, F("Curve", "c"))], [at("e", 0, P3(0, 0, 0)), at("e", 1, P3(3, 2, 0))]);
R("Tween of two lines", [nd("a", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(2, 0, 0))), nd("b", "Line", 1, I("A", pt(0, 2, 0)), I("B", pt(2, 2, 0))),
  nd("t", "Tween Curve", 1, F("A", "a"), F("B", "b"), I("Factor", n(0.5))), nd("e", "End Points", 2, F("Curve", "t"))],
  [at("e", 0, P3(0, 1, 0)), at("e", 1, P3(2, 1, 0))]);
R("Fit and rebuild keep a straight line's length", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(3, 0, 0))),
  nd("rb", "Rebuild Curve", 1, F("Curve", "l"), I("Degree", i(3)), I("Count", i(4)), I("Type", i(0))),
  nd("ft", "Fit Curve", 1, F("Curve", "l"), I("Degree", i(3)), I("Tolerance", n(0.1))),
  nd("lr", "Length", 1, F("Curve", "rb")), nd("lf", "Length", 1, F("Curve", "ft"))], [at("lr", 0, 3), at("lf", 0, 3)]);

// ---- rows: points, measures, division ------------------------------------------------------------------------
R("End points of a line", [nd("l", "Line", 1, I("A", pt(1, 2, 3)), I("B", pt(4, 6, 3))), nd("e", "End Points", 2, F("Curve", "l"))],
  [at("e", 0, P3(1, 2, 3)), at("e", 1, P3(4, 6, 3))]);
R("Evaluate a circle at a parameter", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(1))),
  nd("ev", "Evaluate Curve", 3, F("Curve", "c"), I("Parameter", n(0.25)))],
  [at("ev", 0, P3(Math.cos(0.25), Math.sin(0.25), 0)), at("ev", 1, V3(-Math.sin(0.25), Math.cos(0.25), 0))]);
R("Evaluate length as a fraction", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(10, 0, 0))),
  nd("ev", "Evaluate Length", 3, F("Curve", "l"), I("Length", n(0.25)), I("Normalized", b(true)))],
  [at("ev", 0, P3(2.5, 0, 0)), at("ev", 1, V3(1, 0, 0)), at("ev", 2, 0.25)]);
R("Evaluate length in units", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(10, 0, 0))),
  nd("ev", "Evaluate Length", 3, F("Curve", "l"), I("Length", n(2.5)), I("Normalized", b(false)))],
  [at("ev", 0, P3(2.5, 0, 0)), at("ev", 2, 0.25)]);
R("Curve middle of a line", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(4, 0, 0))), nd("m", "Curve Middle", 1, F("Curve", "l"))],
  [at("m", 0, P3(2, 0, 0))]);
R("Divide a line into four", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(4, 0, 0))),
  nd("d", "Divide Curve", 3, F("Curve", "l"), I("Count", i(4)), I("Kinks", b(false)))],
  [at("d", 0, P3(0, 0, 0), P3(1, 0, 0), P3(2, 0, 0), P3(3, 0, 0), P3(4, 0, 0)),
    at("d", 1, V3(1, 0, 0), V3(1, 0, 0), V3(1, 0, 0), V3(1, 0, 0), V3(1, 0, 0)), at("d", 2, 0, 0.25, 0.5, 0.75, 1)]);
R("Divide each of two lines", [nd("l", "Line", 1, L("A", pt(0, 0, 0), pt(0, 1, 0)), I("B", pt(4, 0, 0))),
  nd("d", "Divide Curve", 3, F("Curve", "l"), I("Count", i(2)), I("Kinks", b(false)))],
  [br("d", 0, ["{0;0}", [P3(0, 0, 0), P3(2, 0, 0), P3(4, 0, 0)]], ["{0;1}", [P3(0, 1, 0), P3(2, 0.5, 0), P3(4, 0, 0)]]),
    br("d", 2, ["{0;0}", [0, 0.5, 1]], ["{0;1}", [0, 0.5, 1]])]);
R("Divide a line every length", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(5, 0, 0))),
  nd("d", "Divide Length", 3, F("Curve", "l"), I("Length", n(2)))],
  [at("d", 0, P3(0, 0, 0), P3(2, 0, 0), P3(4, 0, 0)), at("d", 2, 0, 0.4, 0.8)]);
R("Divide a line by distance", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(6, 0, 0))),
  nd("d", "Divide Distance", 3, F("Curve", "l"), I("Distance", n(2)))],
  [at("d", 0, P3(0, 0, 0), P3(2, 0, 0), P3(4, 0, 0), P3(6, 0, 0)), at("d", 2, 0, 1 / 3, 2 / 3, 1)]);
R("Length of a line", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(3, 4, 0))), nd("len", "Length", 1, F("Curve", "l"))],
  [at("len", 0, 5)]);
R("Length of a domain", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(10, 0, 0))),
  nd("ld", "Length Domain", 1, F("Curve", "l"), I("Domain", iv(0.2, 0.7)))], [at("ld", 0, 5)]);
R("Length on either side of a parameter", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(10, 0, 0))),
  nd("lp", "Length Parameter", 2, F("Curve", "l"), I("Parameter", n(0.25)))], [at("lp", 0, 2.5), at("lp", 1, 7.5)]);
R("Domain of a line", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(10, 0, 0))), nd("cd", "Curve Domain", 2, F("Curve", "l"))],
  [at("cd", 1, IV(0, 1))]);
R("Domain of a circle", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(1))), nd("cd", "Curve Domain", 2, F("Curve", "c"))],
  [at("cd", 1, IV(0, 2 * PI))]);
R("A line is not closed", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(1, 0, 0))), nd("cl", "Closed", 2, F("Curve", "l"))],
  [at("cl", 0, false)]);
R("A planar polyline", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(1, 0, 0), pt(0, 1, 0)), I("C", b(false))),
  nd("pl", "Planar", 3, F("Curve", "p"))], [at("pl", 0, true), at("pl", 1, PL([0, 0, 0], [1, 0, 0], [0, 1, 0])), at("pl", 2, 0)]);
R("Curve closest point", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(1, 0, 0))),
  nd("cp", "Curve Closest Point", 3, I("Point", pt(0.5, 1, 0)), F("Curve", "l"))],
  [at("cp", 0, P3(0.5, 0, 0)), at("cp", 1, 0.5), at("cp", 2, 1)]);

// ---- rows: frames ----------------------------------------------------------------------------------------------
R("Curve frames along a line", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(4, 0, 0))),
  nd("f", "Curve Frames", 2, F("Curve", "l"), I("Count", i(1)))],
  [br("f", 0, ["{0}", [PL([0, 0, 0], [0, 1, 0], [0, 0, 1]), PL([4, 0, 0], [0, 1, 0], [0, 0, 1])]]), at("f", 1, 0, 1)]);
R("Horizontal frames along a line", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(4, 0, 0))),
  nd("f", "Horizontal Frames", 2, F("Curve", "l"), I("Count", i(1)))],
  [br("f", 0, ["{0}", [PL([0, 0, 0], [1, 0, 0], [0, 1, 0]), PL([4, 0, 0], [1, 0, 0], [0, 1, 0])]]), at("f", 1, 0, 1)]);
R("Perp frames with no turn", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(4, 0, 0))),
  nd("f", "Perp Frames", 2, F("Curve", "l"), I("Count", i(1)), I("Angle", n(0)))],
  [br("f", 0, ["{0}", [PL([0, 0, 0], [0, 1, 0], [0, 0, 1]), PL([4, 0, 0], [0, 1, 0], [0, 0, 1])]])]);

// ---- rows: lengths, joins, offsets, extensions, cuts -------------------------------------------------------------
R("Length(Line) sets the length from the start", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(3, 4, 0))),
  nd("ln", "Length(Line)", 1, F("Line", "l"), I("Length", n(10)), I("Strength", b(false))),
  nd("e", "End Points", 2, F("Curve", "ln"))], [at("e", 1, P3(6, 8, 0))]);
R("Offset a circle inward", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(2))),
  nd("o", "Offset Curve", 1, F("Curve", "c"), I("Distance", n(0.5)), I("Plane", pt(0, 0, 0)), I("Corners", i(1))),
  nd("len", "Length", 1, F("Curve", "o", 0))], [at("len", 0, 3 * PI)]);
R("Offset an open polyline with a mitred corner", [nd("p", "PolyLine", 1, L("V", pt(0, 0, 0), pt(4, 0, 0), pt(4, 3, 0)), I("C", b(false))),
  nd("o", "Offset Curve", 1, F("Curve", "p"), I("Distance", n(1)), I("Plane", pt(0, 0, 0)), I("Corners", i(1))),
  nd("e", "End Points", 2, F("Curve", "o", 0))], [at("e", 0, P3(0, 1, 0)), at("e", 1, P3(3, 3, 0))]);
R("Offset Loose a line", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(4, 0, 0))),
  nd("o", "Offset Loose", 1, F("Curve", "l"), I("Distance", n(1)), I("Plane", pt(0, 0, 0))),
  nd("e", "End Points", 2, F("Curve", "o"))], [at("e", 0, P3(0, 1, 0)), at("e", 1, P3(4, 1, 0))]);
R("Extend a line at both ends", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(2, 0, 0))),
  nd("x", "Extend Curve", 1, F("Curve", "l"), I("Type", i(0)), I("Start Length", n(1)), I("End Length", n(2))),
  nd("e", "End Points", 2, F("Curve", "x"))], [at("e", 0, P3(-1, 0, 0)), at("e", 1, P3(4, 0, 0))]);
R("Shatter a line at two parameters", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(10, 0, 0))),
  nd("s", "Shatter", 1, F("Curve", "l"), L("Parameters", n(0.25), n(0.5)))],
  [at("s", 0, LN([0, 0, 0], [2.5, 0, 0]), LN([2.5, 0, 0], [5, 0, 0]), LN([5, 0, 0], [10, 0, 0]))]);
R("Sub curve of a line", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(10, 0, 0))),
  nd("sc", "Sub Curve", 1, F("Curve", "l"), I("Domain", iv(0.2, 0.6))), nd("e", "End Points", 2, F("Curve", "sc"))],
  [at("e", 0, P3(2, 0, 0)), at("e", 1, P3(6, 0, 0))]);
R("Curve to polyline by chord tolerance", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(1))),
  nd("cp", "Curve To Polyline", 2, F("Curve", "c"), I("Distance Tolerance", n(0.01))),
  nd("e", "End Points", 2, F("Curve", "cp", 0))],
  [at("cp", 1, Math.ceil(2 * PI / (2 * Math.acos(1 - 0.01)))), at("e", 1, P3(1, 0, 0))]);
R("Rebuild a line to four points", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(3, 0, 0))),
  nd("rb", "Rebuild Curve", 1, F("Curve", "l"), I("Degree", i(3)), I("Count", i(4)), I("Type", i(0))), nd("len", "Length", 1, F("Curve", "rb"))],
  [at("len", 0, 3)]);

// ---- rows: intersections ----------------------------------------------------------------------------------------
const crossing = [nd("l1", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(2, 2, 0))), nd("l2", "Line", 1, I("A", pt(0, 2, 0)), I("B", pt(2, 0, 0)))];
R("Curve | Curve crossing lines", [...crossing, nd("cc", "Curve | Curve", 3, F("A", "l1"), F("B", "l2"))],
  [br("cc", 0, ["{0}", [P3(1, 1, 0)]]), at("cc", 1, 0.5), at("cc", 2, 0.5)]);
R("Curve | Line crossing lines", [...crossing, nd("cl", "Curve | Line", 3, F("Curve", "l1"), F("Line", "l2"))],
  [br("cl", 0, ["{0}", [P3(1, 1, 0)]]), at("cl", 1, 0.5), at("cl", 2, 1)]);
R("Line | Line crossing lines", [...crossing, nd("ll", "Line | Line", 4, F("A", "l1"), F("B", "l2"))],
  [at("ll", 0, 0.5), at("ll", 1, 0.5), at("ll", 2, P3(1, 1, 0)), at("ll", 3, P3(1, 1, 0))]);
R("Line | Plane", [nd("l", "Line", 1, I("A", pt(0, 0, 0)), I("B", pt(0, 0, 2))), nd("lp", "Line | Plane", 3, F("Line", "l"), I("Plane", pt(0, 0, 1)))],
  [at("lp", 0, P3(0, 0, 1)), at("lp", 1, 0.5)]);
R("Curve | Plane through a circle", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(2))),
  nd("cp", "Curve | Plane", 3, F("Curve", "c"), I("Plane", pl([0, 0, 0], [1, 0, 0], [0, 0, 1])))],
  [br("cp", 0, ["{0}", [P3(2, 0, 0), P3(-2, 0, 0)]]), br("cp", 1, ["{0}", [0, PI]])]);
R("Multiple curves cross", [nd("l", "Line", 1, L("A", pt(0, 0, 0), pt(0, 2, 0)), L("B", pt(2, 2, 0), pt(2, 0, 0))),
  nd("m", "Multiple Curves", 5, F("Curves", "l", 0, "list"))],
  [br("m", 0, ["{0}", [P3(1, 1, 0)]]), at("m", 1, 0), at("m", 2, 1), at("m", 3, 0.5), at("m", 4, 0.5)]);
R("Point inside a circle", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(2))),
  nd("pc", "Point In Curve", 2, I("Point", pt(0, 0, 0)), F("Curve", "c"))], [at("pc", 0, 2)]);
R("Point on a circle", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(2))),
  nd("pc", "Point In Curve", 2, I("Point", pt(2, 0, 0)), F("Curve", "c"))], [at("pc", 0, 1)]);
R("Point outside a circle", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), I("Radius", n(2))),
  nd("pc", "Point In Curve", 2, I("Point", pt(5, 0, 0)), F("Curve", "c"))], [at("pc", 0, 0)]);
R("Point in two circles", [nd("c", "Circle", 1, I("Plane", pt(0, 0, 0)), L("Radius", n(1), n(3))),
  nd("pcs", "Point in Curves", 3, I("Point", pt(0, 0, 0)), F("Curves", "c", 0, "list"))],
  [at("pcs", 0, 2), at("pcs", 1, 0), at("pcs", 2, P3(1, 0, 0))]);

// ---- the run ---------------------------------------------------------------------------------------------------
const cases = rows.map((row, k) => ({
  k,
  def: { name: "curve", pluginVersion: null, objects: objectsOf(k, row), wires: [], groups: [], libraries: [] },
}));

const DRIVER = `import json
from _gh import solve
CASES = json.loads(__CASES__)
out = []
for c in CASES:
    try:
        out.append({"report": solve(c, run_scripts=False, full=True)})
    except Exception as e:
        out.append({"exception": type(e).__name__ + ": " + str(e)})
print(json.dumps(out))
`;

const outcome = ranRhino(DRIVER.replace("__CASES__", JSON.stringify(JSON.stringify(cases.map((c) => c.def)))));
const results: any[] = JSON.parse(outcome.printed.trim());
assert.equal(results.length, rows.length, "one result per row");

rows.forEach((row, k) => {
  const res = results[k];
  if (res.exception) assert.fail(`${row.label} raised: ${res.exception}`);
  const byId = new Map<string, any>(res.report.objects.map((o: any) => [o.id, o]));
  const prefix = `r${k}_`;
  // every node of the row ran ok (a row that refuses its input is written with no expectations)
  const statuses = row.nodes.map((nd) => byId.get(prefix + nd.id)?.status);
  if (row.ex.length) same(`${row.label}: nodes ok`, statuses, row.nodes.map(() => "ok"));
  for (const ex of row.ex) {
    const o = byId.get(prefix + ex.node);
    const got = (o?.outputs?.[ex.port]?.branches ?? []).map((b: any) => [b.path, b.values]);
    same(`${row.label}: ${ex.node} output ${ex.port}`, got, ex.branches);
  }
});

if (failures.length) {
  console.log(failures.join("\n"));
  assert.fail(`${failures.length} of ${count} assertions failed`);
}
assert.ok(count >= 200, `only ${count} assertions`);
console.log(`Grasshopper curve components: ok (${count} assertions, ${rows.length} rows)`);
