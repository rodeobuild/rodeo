// Node check of lib/_gh/geom.py: the shared curve helpers (lines, circles, arcs, ellipses, polylines, rectangles),
// curve_planar, and the GhMesh value (area, volume, closed test, transform, bounding box). Each row is one Python
// expression, evaluated in ONE run by the Rhino harness, with a hand-computed expected value. The check fails below
// 70 assertions.
// Run from web/: npx tsx src/features/python/rhino/gh_geom.check.ts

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

const PI = Math.PI;
const TAU = 2 * Math.PI;
const SQ2 = Math.SQRT2;

// [label, Python expression, expected JSON value]
const rows: [string, string, unknown][] = [
  // ---- lines
  ["line length", "curve_length(Line(P(0,0,0),P(3,4,0)))", 5],
  ["degenerate line length", "curve_length(Line(P(1,1,1),P(1,1,1)))", 0],
  ["line domain", "J(curve_domain(Line(P(0,0,0),P(3,4,0))))", [0, 1]],
  ["line point at 0.5 of length", "J(curve_point_at(Line(P(0,0,0),P(3,4,0)),0.5))", [1.5, 2, 0]],
  ["line point at param 0.25", "J(curve_point_at_param(Line(P(0,0,0),P(3,4,0)),0.25))", [0.75, 1, 0]],
  ["line point clamps above 1", "J(curve_point_at_param(Line(P(0,0,0),P(3,4,0)),2))", [3, 4, 0]],
  ["line tangent is unit", "J(curve_tangent_at_param(Line(P(0,0,0),P(3,4,0)),0.5))", [0.6, 0.8, 0]],
  ["line is open", "curve_closed(Line(P(0,0,0),P(3,4,0)))", false],
  ["line closest point beyond its end", "J(curve_closest_point(Line(P(0,0,0),P(10,0,0)),P(14,3,0)))", [[10, 0, 0], 1, 5]],
  ["line closest point inside", "J(curve_closest_point(Line(P(0,0,0),P(10,0,0)),P(4,3,0)))", [[4, 0, 0], 0.4, 3]],
  ["line as polyline", "J(as_polyline(Line(P(0,0,0),P(3,4,0))))", [[0, 0, 0], [3, 4, 0]]],
  ["line length at fraction 0.25", "curve_length_between(Line(P(0,0,0),P(10,0,0)),0,0.25)", 2.5],
  ["line param at length 2.5", "curve_param_at_length(Line(P(0,0,0),P(10,0,0)),2.5)", 0.25],

  // ---- circles
  ["circle length", "curve_length(CIRC(2))", 4 * PI],
  ["circle domain", "J(curve_domain(CIRC(2)))", [0, TAU]],
  ["circle point at 0", "J(curve_point_at_param(CIRC(2),0))", [2, 0, 0]],
  ["circle point at pi/2", "J(curve_point_at_param(CIRC(2),PI/2))", [0, 2, 0]],
  ["circle point at quarter length", "J(curve_point_at(CIRC(2),0.25))", [0, 2, 0]],
  ["circle tangent at 0", "J(curve_tangent_at_param(CIRC(2),0))", [0, 1, 0]],
  ["circle is closed", "curve_closed(CIRC(2))", true],
  ["circle closest point along x", "J(curve_closest_point(CIRC(2),P(5,0,0)))", [[2, 0, 0], 0, 3]],
  ["circle closest point below", "J(curve_closest_point(CIRC(2),P(0,-7,0)))", [[0, -2, 0], 3 * PI / 2, 5]],
  ["circle as polyline, 4 segments", "J(as_polyline(CIRC(2),4))", [[2, 0, 0], [0, 2, 0], [-2, 0, 0], [0, -2, 0], [2, 0, 0]]],
  ["circle points at quarters", "J(curve_points(CIRC(2),5))", [[2, 0, 0], [0, 2, 0], [-2, 0, 0], [0, -2, 0], [2, 0, 0]]],

  // ---- arcs
  ["arc length quarter", "curve_length(ARC(2,0,PI/2))", PI],
  ["arc domain", "J(curve_domain(ARC(2,0,PI/2)))", [0, PI / 2]],
  ["arc start point", "J(curve_point_at_param(ARC(2,0,PI/2),0))", [2, 0, 0]],
  ["arc end point", "J(curve_point_at(ARC(2,0,PI/2),1))", [0, 2, 0]],
  ["arc midpoint param", "J(curve_point_at_param(ARC(2,0,PI/2),PI/4))", [SQ2, SQ2, 0]],
  ["arc tangent at start", "J(curve_tangent_at_param(ARC(2,0,PI/2),0))", [0, 1, 0]],
  ["open arc is not closed", "curve_closed(ARC(2,0,PI/2))", false],
  ["whole-turn arc is closed", "curve_closed(ARC(2,0,TAU))", true],
  ["arc closest point off the sweep goes to the nearer end", "J(curve_closest_point(ARC(2,0,PI/2),P(-5,-1,0)))[0]", [0, 2, 0]],
  ["arc closest point on the sweep", "J(curve_closest_point(ARC(2,0,PI/2),P(5,5,0)))[1]", PI / 4],

  // ---- ellipse (sampled length)
  ["ellipse is closed", "curve_closed(ELL(3,2))", true],
  ["ellipse point at 0", "J(curve_point_at_param(ELL(3,2),0))", [3, 0, 0]],
  ["ellipse point at pi/2", "J(curve_point_at_param(ELL(3,2),PI/2))", [0, 2, 0]],
  ["ellipse length near Ramanujan's value", "abs(curve_length(ELL(3,2)) - PI*(15-math.sqrt(99))) < 1e-4", true],
  ["ellipse closest point", "all(abs(a-b) < 1e-6 for a, b in zip(J(curve_closest_point(ELL(3,2),P(0,5,0)))[0], [0, 2, 0]))", true],
  ["ellipse closest parameter", "abs(curve_closest_point(ELL(3,2),P(0,5,0))[1] - PI/2) < 1e-6", true],

  // ---- polylines
  ["polyline length", "curve_length(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]))", 7],
  ["polyline domain", "J(curve_domain(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)])))", [0, 2]],
  ["polyline point at half length", "J(curve_point_at(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]),0.5))", [3, 0.5, 0]],
  ["polyline point at param 0.5", "J(curve_point_at_param(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]),0.5))", [1.5, 0, 0]],
  ["polyline point at param 1.5", "J(curve_point_at_param(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]),1.5))", [3, 2, 0]],
  ["polyline tangent on first segment", "J(curve_tangent_at_param(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]),0.5))", [1, 0, 0]],
  ["polyline tangent on second segment", "J(curve_tangent_at_param(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]),1.5))", [0, 1, 0]],
  ["polyline tangent at the end", "J(curve_tangent_at_param(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]),2))", [0, 1, 0]],
  ["open polyline is not closed", "curve_closed(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]))", false],
  ["closed polyline is closed", "curve_closed(GhPolyline([P(0,0,0),P(1,0,0),P(0,1,0),P(0,0,0)]))", true],
  ["closed triangle length", "curve_length(GhPolyline([P(0,0,0),P(1,0,0),P(0,1,0),P(0,0,0)]))", 2 + SQ2],
  ["polyline closest point", "J(curve_closest_point(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]),P(3,2,1)))", [[3, 2, 0], 1.5, 1]],
  ["polyline closest point at a vertex", "J(curve_closest_point(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]),P(-1,-1,0)))[1]", 0],
  ["polyline points at 3 positions", "J(curve_points(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)]),3))", [[0, 0, 0], [3, 0.5, 0], [3, 4, 0]]],
  ["polyline as polyline keeps its points", "len(as_polyline(GhPolyline([P(0,0,0),P(3,0,0),P(3,4,0)])))", 3],
  ["single-point polyline has no length", "curve_length(GhPolyline([P(2,2,2)]))", 0],
  ["Polyline list input is accepted", "curve_length(Polyline([P(0,0,0),P(0,2,0)]))", 2],

  // ---- rectangles
  ["rectangle length", "curve_length(RECT(4,3))", 14],
  ["rectangle is closed", "curve_closed(RECT(4,3))", true],
  ["rectangle corners", "J(RECT(4,3).corners())", [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]]],
  ["rectangle domain", "J(curve_domain(RECT(4,3)))", [0, 4]],
  ["rectangle closest point on a side", "J(curve_closest_point(RECT(4,3),P(2,-1,0)))", [[2, 0, 0], 0.5, 1]],

  // ---- planarity
  ["planar triangle", "curve_planar(GhPolyline([P(0,0,0),P(1,0,0),P(0,1,0)]))[0]", true],
  ["planar triangle normal", "J(curve_planar(GhPolyline([P(0,0,0),P(1,0,0),P(0,1,0)]))[1].ZAxis)", [0, 0, 1]],
  ["planar triangle deviation", "curve_planar(GhPolyline([P(0,0,0),P(1,0,0),P(0,1,0)]))[2]", 0],
  ["four points not in one plane", "curve_planar(GhPolyline([P(0,0,0),P(1,0,0),P(1,1,0),P(0,1,1)]))[0]", false],
  ["a circle is planar", "curve_planar(CIRC(2))[0]", true],
  ["a line is planar", "curve_planar(Line(P(0,0,0),P(3,4,0)))[0]", true],

  // ---- mesh: unit cube
  ["cube area", "CUBE().Area()", 6],
  ["cube volume", "CUBE().Volume()", 1],
  ["cube is closed", "CUBE().IsClosed()", true],
  ["open cube (top removed) is not closed", "OPEN_CUBE().IsClosed()", false],
  ["open cube area", "OPEN_CUBE().Area()", 5],
  ["cube bounding box min", "J(CUBE().BoundingBox().Min)", [0, 0, 0]],
  ["cube bounding box max", "J(CUBE().BoundingBox().Max)", [1, 1, 1]],
  ["cube reversed faces keep the volume", "GhMesh(CUBE().vertices,[tuple(reversed(f)) for f in CUBE().faces]).Volume()", 1],
  ["translated cube's first vertex", "J(CUBE().Transform(Transform.Translation(V(1,2,3))).vertices[0])", [1, 2, 3]],
  ["translated cube's volume is unchanged", "CUBE().Transform(Transform.Translation(V(1,2,3))).Volume()", 1],
  ["translation leaves the original", "J(CUBE().Transform(Transform.Translation(V(1,2,3))).BoundingBox().Min) == [1,2,3] and J(CUBE().BoundingBox().Min) == [0,0,0]", true],

  // ---- mesh: triangle and tetrahedron
  ["one triangle area", "GhMesh([P(0,0,0),P(1,0,0),P(0,1,0)],[(0,1,2)]).Area()", 0.5],
  ["one triangle is open", "GhMesh([P(0,0,0),P(1,0,0),P(0,1,0)],[(0,1,2)]).IsClosed()", false],
  ["flat triangle volume is zero", "GhMesh([P(0,0,0),P(1,0,0),P(0,1,0)],[(0,1,2)]).Volume()", 0],
  ["tetrahedron is closed", "GhMesh([P(0,0,0),P(1,0,0),P(0,1,0),P(0,0,1)],[(0,2,1),(0,1,3),(0,3,2),(1,2,3)]).IsClosed()", true],
  ["tetrahedron volume is 1/6", "GhMesh([P(0,0,0),P(1,0,0),P(0,1,0),P(0,0,1)],[(0,2,1),(0,1,3),(0,3,2),(1,2,3)]).Volume()", 1 / 6],
  ["tetrahedron area", "GhMesh([P(0,0,0),P(1,0,0),P(0,1,0),P(0,0,1)],[(0,2,1),(0,1,3),(0,3,2),(1,2,3)]).Area()", 0.5 + 0.5 + 0.5 + Math.sqrt(3) / 2],

  // ---- mesh: quads and colours
  ["quad area", "GhMesh([P(0,0,0),P(2,0,0),P(2,3,0),P(0,3,0)],[(0,1,2,3)]).Area()", 6],
  ["quad volume is zero", "GhMesh([P(0,0,0),P(2,0,0),P(2,3,0),P(0,3,0)],[(0,1,2,3)]).Volume()", 0],
  ["colours are kept through a transform", "GhMesh([P(0,0,0),P(1,0,0),P(0,1,0)],[(0,1,2)],['a','b','c']).Transform(Transform.Translation(V(1,0,0))).colours", ["a", "b", "c"]],
  ["empty mesh area", "GhMesh().Area()", 0],
  ["empty mesh is not closed", "GhMesh().IsClosed()", false],
  ["empty mesh bounding box is unset", "GhMesh().BoundingBox().IsValid", false],

  // ---- mesh errors
  ["colours count must match vertices", "GhMesh([P(0,0,0),P(1,0,0),P(0,1,0)],[(0,1,2)],['a'])", { error: "ValueError" }],
  ["face index out of range", "GhMesh([P(0,0,0),P(1,0,0),P(0,1,0)],[(0,1,5)])", { error: "ValueError" }],
  ["five-sided face is refused", "GhMesh([P(0,0,0),P(1,0,0),P(1,1,0),P(0,1,0),P(2,2,0)],[(0,1,2,3,4)])", { error: "ValueError" }],

  // ---- rhino value types the helpers rely on
  ["cross-check: a 4000-chord circle", "curve_length(as_polyline(CIRC(1),4000))", curveLengthApprox()],
];

/** The length of a 4000-segment circle polygon: 2*R*4000*sin(pi/4000), computed here (not by the helper). */
function curveLengthApprox(): number {
  return 4000 * 2 * Math.sin(Math.PI / 4000);
}

const PRELUDE = `import json, math
from Rhino.Geometry import *
from _gh.geom import *
def P(x, y, z=0.0):
    return Point3d(x, y, z)
def V(x, y, z=0.0):
    return Vector3d(x, y, z)
PI = math.pi
TAU = 2 * math.pi
def WORLD():
    return Plane(Point3d(0,0,0), Vector3d(1,0,0), Vector3d(0,1,0))
def CIRC(r):
    return Circle(WORLD(), r)
def ARC(r, a0, a1):
    a = Arc(WORLD(), r, 0.0)
    a.StartAngle = a0
    a.EndAngle = a1
    return a
def ELL(a, b):
    return Ellipse(WORLD(), a, b)
def RECT(x, y):
    return GhRectangle(WORLD(), Interval(0.0, x), Interval(0.0, y))
def CUBE():
    v = [(0,0,0),(1,0,0),(1,1,0),(0,1,0),(0,0,1),(1,0,1),(1,1,1),(0,1,1)]
    f = [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
    return GhMesh([P(*p) for p in v], f)
def OPEN_CUBE():
    m = CUBE()
    return GhMesh(m.vertices, m.faces[:-1])
def J(v):
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    if isinstance(v, Point3d) or isinstance(v, Vector3d):
        return [v.X, v.Y, v.Z]
    if isinstance(v, Interval):
        return [v.T0, v.T1]
    if isinstance(v, Plane):
        return [J(v.Origin), J(v.XAxis), J(v.YAxis), J(v.ZAxis)]
    if isinstance(v, GhPolyline):
        return [J(p) for p in v.points]
    if isinstance(v, (list, tuple, Polyline)):
        return [J(x) for x in v]
    return repr(v)
`;

// The Python side: each expression is evaluated on its own; an exception is reported by its class name.
const DRIVER = `${PRELUDE}
ROWS = json.loads(__ROWS__)
out = []
for label, expr in ROWS:
    try:
        v = eval(expr)
        out.append([label, J(v)])
    except Exception as e:
        out.append([label, {"error": type(e).__name__}])
print(json.dumps(out))
`;

const payload = JSON.stringify(rows.map(([label, expr]) => [label, expr]));
const outcome = ranRhino(DRIVER.replace("__ROWS__", JSON.stringify(payload)));
const results: [string, unknown][] = JSON.parse(outcome.printed.trim().split("\n").pop()!);
assert.equal(results.length, rows.length, "one result per row");

rows.forEach(([label, , want], i) => {
  same(label, results[i][1], want);
});

if (failures.length) {
  console.log(failures.join("\n"));
  assert.fail(`${failures.length} of ${count} assertions failed`);
}
assert.ok(count >= 70, `only ${count} assertions`);
console.log(`GH geometry helpers: ok (${count} assertions)`);
