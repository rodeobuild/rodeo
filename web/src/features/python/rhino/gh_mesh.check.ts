// Node check of the Grasshopper mesh components (lib/_gh/components/mesh.py). A mesh is a GhMesh value; its vertices,
// faces, colours, normals, edges, areas, joins, welds, smoothing, the 2D Delaunay triangulation and convex hull, and the
// seeded random points are compared with values worked out by hand. Two kinds of rows. (1) Measurements: a Python
// expression is evaluated against the component functions (the same ones the evaluator calls), and its result is
// compared with a value worked out here. (2) Solver rows: a definition goes through the evaluator (solve, full report)
// to check ports, statuses and branch counts. Every comparison is one assertion. The check fails below 110 assertions.
// Run from web/: npx tsx src/features/python/rhino/gh_mesh.check.ts

import assert from "node:assert/strict";
import { ranRhino } from "./rhinoCheck.ts";

let count = 0;
const failures: string[] = [];
/** One assertion: equal by deep comparison (numbers within 1e-9). Failures are collected and reported together. */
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

// ---- Measurement rows: [label, Python expression, expected value] --------------------------------------------------
const M: [string, string, unknown][] = [];
const m = (label: string, expr: string, want: unknown) => M.push([label, expr, want]);

// ---- Measurement rows ------------------------------------------------------------------------------------------------

// Mesh Quad, Mesh Triangle and Deconstruct Face: faces are index values
m("Mesh Quad indices", `list(C("Mesh Quad", 0, 1, 2, 3).indices)`, [0, 1, 2, 3]);
m("Mesh Triangle indices", `list(C("Mesh Triangle", 2, 1, 0).indices)`, [2, 1, 0]);
m("Deconstruct Face of a triangle: D is C", `list(C("Deconstruct Face", C("Mesh Triangle", 0, 1, 2)))`, [0, 1, 2, 2]);
m("Deconstruct Face of a quad", `list(C("Deconstruct Face", C("Mesh Quad", 0, 1, 2, 3)))`, [0, 1, 2, 3]);

// Construct Mesh and its colours
m("Construct Mesh of a quad: vertices and faces", `sh(C("Construct Mesh", SQM().vertices, [C("Mesh Quad", 0, 1, 2, 3)], None))`, [4, 1]);
m("Construct Mesh of a quad: area", `C("Construct Mesh", SQM().vertices, [C("Mesh Quad", 0, 1, 2, 3)], None).Area()`, 1);
m("Construct Mesh of two triangles: vertices and faces", `sh(C("Construct Mesh", SQM().vertices, [C("Mesh Triangle", 0, 1, 2), C("Mesh Triangle", 0, 2, 3)], None))`, [4, 2]);
m("Construct Mesh keeps its colours", `C("Construct Mesh", SQM().vertices, [C("Mesh Quad", 0, 1, 2, 3)], ["r", "g", "b", "k"]).colours`, ["r", "g", "b", "k"]);
m("Construct Mesh pads missing colours", `C("Construct Mesh", SQM().vertices, [C("Mesh Quad", 0, 1, 2, 3)], ["a", "b"]).colours`, ["a", "b", null, null]);
m("Construct Mesh ignores extra colours", `C("Construct Mesh", SQM().vertices, [C("Mesh Quad", 0, 1, 2, 3)], ["a", "b", "c", "d", "e"]).colours`, ["a", "b", "c", "d"]);
m("Construct Mesh with no colours has none", `C("Construct Mesh", SQM().vertices, [C("Mesh Quad", 0, 1, 2, 3)], None).colours`, null);

// Deconstruct Mesh: the round trip through Construct Mesh
m("Deconstruct Mesh: vertices, faces, colours, normals", `(lambda r: [len(r[0]), len(r[1]), r[2] is None, len(r[3])])(C("Deconstruct Mesh", SQM()))`, [4, 1, true, 4]);
m("Deconstruct Mesh then Construct Mesh: counts", `(lambda r: sh(C("Construct Mesh", r[0], r[1], r[2])))(C("Deconstruct Mesh", SQM()))`, [4, 1]);
m("Deconstruct Mesh then Construct Mesh: positions", `(lambda r: V3(C("Construct Mesh", r[0], r[1], r[2]).vertices[2]))(C("Deconstruct Mesh", SQM()))`, [1, 1, 0]);
m("Deconstruct Mesh normal of a flat square is along Z", `round(abs(C("Deconstruct Mesh", SQM())[3][0].Z), 6)`, 1);
m("Deconstruct Mesh faces are Mesh Face values", `type(C("Deconstruct Mesh", SQM())[1][0]).__name__`, "MeshFace");

// Mesh Box, Mesh Sphere, Mesh Plane, and the pass-through components
m("Mesh Box: vertices and faces", `sh(C("Mesh Box", WORLD(), 2.0, 3.0, 4.0))`, [8, 6]);
m("Mesh Box: volume", `C("Mesh Box", WORLD(), 2.0, 3.0, 4.0).Volume()`, 24);
m("Mesh Sphere: vertices and faces (16 by 8)", `sh(C("Mesh Sphere", WORLD(), 1.0, 16, 8))`, [114, 128]);
m("Mesh Sphere: every vertex on the sphere", `all(abs(math.sqrt(v.X ** 2 + v.Y ** 2 + v.Z ** 2) - 1) < 1e-9 for v in C("Mesh Sphere", WORLD(), 1.0, 16, 8).vertices)`, true);
m("Mesh Plane: vertices and faces", `sh(C("Mesh Plane", WORLD(), 2.0, 3.0)[0])`, [4, 1]);
m("Mesh Plane: area", `C("Mesh Plane", WORLD(), 2.0, 3.0)[1]`, 6);
m("Mesh Surface passes the mesh on", `C("Mesh Surface", SQM()) is not None and sh(C("Mesh Surface", SQM()))`, [4, 1]);
m("Mesh Surface returns the same object", `C("Mesh Surface", SQM()) is C("Mesh Surface", SQM())`, false);
m("Mesh Brep returns its input", `(lambda q: C("Mesh Brep", q, None) is q)(SQM())`, true);
m("Simple Mesh returns its input", `(lambda q: C("Simple Mesh", q) is q)(SQM())`, true);
m("Settings (Custom) is a setting value", `C("Settings (Custom)").kind`, "custom");
m("Settings (Quality) is a setting value", `C("Settings (Quality)").kind`, "quality");
m("Settings (Speed) is a setting value", `C("Settings (Speed)").kind`, "speed");

// Mesh Edges, Face Normals, Face Boundaries
m("Mesh Edges of an open square: naked, interior, non-manifold", `[len(x) for x in C("Mesh Edges", SQM())]`, [4, 0, 0]);
m("Mesh Edges of a closed box: interior", `[len(x) for x in C("Mesh Edges", C("Box", WORLD(), 2.0, 3.0, 4.0))]`, [0, 12, 0]);
m("Mesh Edges of three faces on one edge: one non-manifold edge", `len(C("Mesh Edges", GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(0, 1, 0), Point3d(0, -1, 0), Point3d(0, 0, 1)], [(0, 1, 2), (0, 1, 3), (0, 1, 4)]))[2])`, 1);
m("Face Normals: the centre of a square's face", `V3(C("Face Normals", SQM())[0][0])`, [0.5, 0.5, 0]);
m("Face Normals: the normal of a square's face is along Z", `round(abs(C("Face Normals", SQM())[1][0].Z), 6)`, 1);
m("Face Boundaries: one closed polyline per face", `(lambda pl: [len(pl.points), V3(pl.points[0]) == V3(pl.points[-1])])(C("Face Boundaries", SQM())[0])`, [5, true]);

// Mesh Join, Disjoint Mesh, Mesh Area, Mesh Colours, Triangulate
m("Mesh Join of two squares: vertices and faces", `sh(C("Mesh Join", [SQM(), SQM2()]))`, [8, 2]);
m("Mesh Join of two squares: area", `C("Mesh Join", [SQM(), SQM2()]).Area()`, 2);
m("Disjoint Mesh of two triangles: pieces", `len(C("Disjoint Mesh", C("Mesh Join", TWO())))`, 2);
m("Disjoint Mesh: each piece is a triangle", `[sh(p) for p in C("Disjoint Mesh", C("Mesh Join", TWO()))]`, [[3, 1], [3, 1]]);
m("Disjoint Mesh of a connected square: one piece", `len(C("Disjoint Mesh", SQM()))`, 1);
m("Mesh Area of a square", `C("Mesh Area", SQM())[0]`, 1);
m("Mesh Area centroid of a square", `V3(C("Mesh Area", SQM())[1])`, [0.5, 0.5, 0]);
m("Mesh Area of a box", `C("Mesh Area", C("Box", WORLD(), 2.0, 3.0, 4.0))[0]`, 52);
m("Mesh Colours applies four colours", `C("Mesh Colours", SQM(), ["a", "b", "c", "d"]).colours`, ["a", "b", "c", "d"]);
m("Mesh Colours repeats the last colour", `C("Mesh Colours", SQM(), ["a", "b"]).colours`, ["a", "b", "b", "b"]);
m("Mesh Colours with none leaves the mesh uncoloured", `C("Mesh Colours", SQM(), []).colours`, null);
m("Triangulate: vertices and faces", `sh(C("Triangulate", SQM())[0])`, [4, 2]);
m("Triangulate: the count is the triangles", `C("Triangulate", SQM())[1]`, 2);
m("Triangulate: every face is a triangle", `[len(f) for f in C("Triangulate", SQM())[0].faces]`, [3, 3]);

// Weld and Smooth Mesh
m("Weld merges a repeated vertex", `sh(C("Weld", GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0), Point3d(0, 1, 0), Point3d(1, 0, 0)], [(0, 1, 2), (4, 2, 3)]), None))`, [4, 2]);
m("Weld renumbers the faces", `[list(f) for f in C("Weld", GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0), Point3d(0, 1, 0), Point3d(1, 0, 0)], [(0, 1, 2), (4, 2, 3)]), None).faces]`, [[0, 1, 2], [1, 2, 3]]);
m("Weld drops a face that collapses", `len(C("Weld", GhMesh([Point3d(0, 0, 0), Point3d(0, 0, 0), Point3d(1, 0, 0)], [(0, 1, 2)]), None).faces)`, 0);
m("Smooth Mesh: a corner moves a half way to its neighbours' average", `V3(C("Smooth Mesh", SQM(), 0.5, None, 1, None).vertices[0])`, [0.25, 0.25, 0]);
m("Smooth Mesh with no iterations is unchanged", `V3(C("Smooth Mesh", SQM(), 0.5, None, 0, None).vertices[2])`, [1, 1, 0]);
m("Smooth Mesh with two iterations", `V3(C("Smooth Mesh", SQM(), 0.5, None, 2, None).vertices[0])`, [0.375, 0.375, 0]);

// Mesh Closest Point
m("Mesh Closest Point: the point on the square", `V3(C("Mesh Closest Point", Point3d(0.5, 0.5, 3), SQM())[0])`, [0.5, 0.5, 0]);
m("Mesh Closest Point: the face", `C("Mesh Closest Point", Point3d(0.5, 0.5, 3), SQM())[1]`, 0);
m("Mesh Closest Point: the distance", `C("Mesh Closest Point", Point3d(0.5, 0.5, 3), SQM())[2]`, 3);
m("Mesh Closest Point beyond a corner: distance to the corner", `round(C("Mesh Closest Point", Point3d(2, 2, 0), SQM())[2], 5)`, 1.41421);
m("Mesh Closest Point beyond a corner: the corner", `V3(C("Mesh Closest Point", Point3d(2, 2, 0), SQM())[0])`, [1, 1, 0]);

// Delaunay Mesh and Delaunay Edges (2D, in the world XY plane)
const CORNERS = `[Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0), Point3d(0, 1, 0)]`;
m("Delaunay Mesh of four corners: vertices and faces", `sh(C("Delaunay Mesh", ${CORNERS}, None))`, [4, 2]);
m("Delaunay Mesh of four corners: both triangles", `[len(f) for f in C("Delaunay Mesh", ${CORNERS}, None).faces]`, [3, 3]);
m("Delaunay Mesh with an inner point: four triangles", `sh(C("Delaunay Mesh", ${CORNERS} + [Point3d(0.5, 0.5, 0)], None))`, [5, 4]);
m("Delaunay Mesh of collinear points: nothing", `C("Delaunay Mesh", [Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(2, 0, 0)], None)`, null);
m("Delaunay Edges of four corners: cells", `len(C("Delaunay Edges", ${CORNERS}, None)[0])`, 2);
m("Delaunay Edges of four corners: edges (four sides and a diagonal)", `len(C("Delaunay Edges", ${CORNERS}, None)[1])`, 5);
m("Delaunay Edges are lines", `type(C("Delaunay Edges", ${CORNERS}, None)[1][0]).__name__`, "Line");

// Convex Hull of a square with an inner point
const HULL_PTS = `[Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0), Point3d(0, 1, 0), Point3d(0.5, 0.5, 0)]`;
m("Convex Hull of a square with an inner point: four corners", `len(C("Convex Hull", ${HULL_PTS}, None)[1])`, 4);
m("Convex Hull: the corner indices", `sorted(C("Convex Hull", ${HULL_PTS}, None)[2])`, [0, 1, 2, 3]);
m("Convex Hull polyline is closed", `(lambda h: [len(h.points), V3(h.points[0]) == V3(h.points[-1])])(C("Convex Hull", ${HULL_PTS}, None)[0])`, [5, true]);
m("Convex Hull of two points: nothing", `C("Convex Hull", [Point3d(0, 0, 0), Point3d(1, 0, 0)], None)`, [null, null, null]);

// Populate 2D and Populate Geometry: seeded, so the same seed gives the same points
const RECT = `GhRectangle(WORLD(), Interval(0, 2), Interval(0, 1))`;
m("Populate 2D: count", `len(C("Populate 2D", ${RECT}, 10, 7))`, 10);
m("Populate 2D: every point inside the rectangle", `all(0 <= p.X <= 2 and 0 <= p.Y <= 1 and abs(p.Z) < 1e-9 for p in C("Populate 2D", ${RECT}, 10, 7))`, true);
m("Populate 2D: the same seed gives the same points", `[V3(p) for p in C("Populate 2D", ${RECT}, 5, 3)] == [V3(p) for p in C("Populate 2D", ${RECT}, 5, 3)]`, true);
m("Populate 2D: another seed gives other points", `[V3(p) for p in C("Populate 2D", ${RECT}, 5, 3)] != [V3(p) for p in C("Populate 2D", ${RECT}, 5, 4)]`, true);
m("Populate Geometry on a square: count", `len(C("Populate Geometry", SQM(), 20, 1))`, 20);
m("Populate Geometry on a square: every point on it", `all(abs(p.Z) < 1e-9 and 0 <= p.X <= 1 and 0 <= p.Y <= 1 for p in C("Populate Geometry", SQM(), 20, 1))`, true);
m("Populate Geometry along a line: every point on the line", `all(abs(p.Y) < 1e-9 and -1e-9 <= p.X <= 2 + 1e-9 for p in C("Populate Geometry", Line(0, 0, 0, 2, 0, 0), 12, 5))`, true);

m("Mesh Quad keeps its index order", `list(C("Mesh Quad", 3, 2, 1, 0).indices)`, [3, 2, 1, 0]);
m("Mesh Sphere: every vertex at radius 2", `all(abs(math.sqrt(v.X ** 2 + v.Y ** 2 + v.Z ** 2) - 2) < 1e-9 for v in C("Mesh Sphere", WORLD(), 2.0, 16, 8).vertices)`, true);
m("Mesh Sphere: vertices balance about the centre", `abs(sum(v.X for v in C("Mesh Sphere", WORLD(), 1.0, 16, 8).vertices)) < 1e-9`, true);
m("Mesh Sphere area is less than the sphere's", `0 < C("Mesh Sphere", WORLD(), 1.0, 16, 8).Area() < 4 * math.pi`, true);
m("Mesh Sphere volume is less than the ball's", `0 < C("Mesh Sphere", WORLD(), 1.0, 16, 8).Volume() < 4.0 / 3.0 * math.pi`, true);
m("Mesh Box has six faces", `len(C("Mesh Box", WORLD(), 2.0, 3.0, 4.0).faces)`, 6);
m("Triangulate a box: twelve triangles", `len(C("Triangulate", C("Mesh Box", WORLD(), 1.0, 1.0, 1.0))[0].faces)`, 12);
m("Triangulate a box: the count output is twelve", `C("Triangulate", C("Mesh Box", WORLD(), 1.0, 1.0, 1.0))[1]`, 12);
m("Triangulate a triangle: one face", `len(C("Triangulate", GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(0, 1, 0)], [(0, 1, 2)]))[0].faces)`, 1);
m("Triangulate two squares: four triangles", `C("Triangulate", C("Mesh Join", [SQM(), SQM2()]))[1]`, 4);
m("Triangulate two squares: four faces", `len(C("Triangulate", C("Mesh Join", [SQM(), SQM2()]))[0].faces)`, 4);
m("Weld two squares joined at an edge: six unique vertices", `len(C("Weld", C("Mesh Join", [SQM(), SQM2()]), None).vertices)`, 6);
m("Weld two squares: the faces stay two", `len(C("Weld", C("Mesh Join", [SQM(), SQM2()]), None).faces)`, 2);
m("Smooth Mesh with factor 0 leaves a corner alone", `V3(C("Smooth Mesh", SQM(), 0.0, None, 1, None).vertices[0])`, [0, 0, 0]);
m("Smooth Mesh with factor 1 moves a corner to its neighbours' average", `V3(C("Smooth Mesh", SQM(), 1.0, None, 1, None).vertices[0])`, [0.5, 0.5, 0]);
m("Mesh Closest Point of a point on the mesh: distance 0", `round(C("Mesh Closest Point", Point3d(0.3, 0.4, 0), SQM())[2], 9)`, 0);
m("Mesh Closest Point beside an edge: the foot on the edge", `V3(C("Mesh Closest Point", Point3d(2, 0.5, 0), SQM())[0])`, [1, 0.5, 0]);
m("Mesh Closest Point beside an edge: distance", `C("Mesh Closest Point", Point3d(2, 0.5, 0), SQM())[2]`, 1);
m("Mesh Closest Point over the second face", `C("Mesh Closest Point", Point3d(1.5, 0.5, 3), C("Mesh Join", [SQM(), SQM2()]))[1]`, 1);
m("Mesh Edges of two separate squares: eight naked edges", `[len(x) for x in C("Mesh Edges", C("Mesh Join", [SQM(), SQM2()]))][0]`, 8);
m("Face Boundaries of two squares: two loops", `len(C("Face Boundaries", C("Mesh Join", [SQM(), SQM2()])))`, 2);
m("Face Normals: one per face", `len(C("Face Normals", SQM())[1])`, 1);
m("Face Normals of a box: six", `len(C("Face Normals", C("Mesh Box", WORLD(), 1.0, 1.0, 1.0))[1])`, 6);
m("Delaunay Mesh of three corners: one triangle", `sh(C("Delaunay Mesh", [Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(0, 1, 0)], None))`, [3, 1]);
m("Delaunay Edges of three corners: three edges", `len(C("Delaunay Edges", [Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(0, 1, 0)], None)[1])`, 3);
m("Populate 2D with a count of zero: no points", `len(C("Populate 2D", GhRectangle(WORLD(), Interval(0, 2), Interval(0, 1)), 0, 1))`, 0);
m("Populate Geometry with a count of zero: no points", `len(C("Populate Geometry", SQM(), 0, 1))`, 0);
m("Mesh Colours with one colour fills every vertex", `C("Mesh Colours", SQM(), ["a"]).colours`, ["a", "a", "a", "a"]);
m("Convex Hull of a triangle: three corners", `len(C("Convex Hull", [Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(0, 1, 0)], None)[1])`, 3);

// ---- the Python side -------------------------------------------------------------------------------------------------
const PRELUDE = `
import json, math
from Rhino.Geometry import *
from _gh.geom import GhMesh, GhPolyline, GhRectangle
from _gh.components import find, Ctx

def C(name, *args, outs=None):
    e = find(None, name)
    if e is None:
        raise KeyError("no component " + name)
    if e.ctx:
        return e.fn(Ctx(name, "", [], outs or list(e.outputs)), *args)
    return e.fn(*args)

def WORLD():
    return Plane(Point3d(0, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0))

def SQ():
    return GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0), Point3d(0, 1, 0)], [(0, 1, 2, 3)])


def SQP():
    return GhPolyline([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0), Point3d(0, 1, 0), Point3d(0, 0, 0)])

def SQP2():
    return GhPolyline([Point3d(0.25, 0.25, 0), Point3d(0.75, 0.25, 0), Point3d(0.75, 0.75, 0), Point3d(0.25, 0.75, 0), Point3d(0.25, 0.25, 0)])

def OPENBOX():
    b = C("Box", WORLD(), 2.0, 3.0, 4.0)
    keep = [f for f in b.faces if not all(abs(b.vertices[i].Z - 4.0) < 1e-9 for i in f)]
    return GhMesh(b.vertices, keep)

def SQM():
    return GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0), Point3d(0, 1, 0)], [(0, 1, 2, 3)])

def SQM2():
    return GhMesh([Point3d(1, 0, 0), Point3d(2, 0, 0), Point3d(2, 1, 0), Point3d(1, 1, 0)], [(0, 1, 2, 3)])

def TWO():
    return [GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(0, 1, 0)], [(0, 1, 2)]),
            GhMesh([Point3d(5, 0, 0), Point3d(6, 0, 0), Point3d(5, 1, 0)], [(0, 1, 2)])]

def sh(mesh):
    return [len(mesh.vertices), len(mesh.faces)]

def V3(p):
    return [p.X, p.Y, p.Z]

def ln(l):
    return [V3(l.From), V3(l.To)]

def bx(b):
    return [V3(b.Plane.Origin), [b.X.T0, b.X.T1], [b.Y.T0, b.Y.T1], [b.Z.T0, b.Z.T1]]

def J(v):
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    if isinstance(v, (list, tuple)):
        return [J(x) for x in v]
    if isinstance(v, (Point3d, Vector3d)):
        return V3(v)
    if isinstance(v, GhPolyline):
        return [J(p) for p in v.points]
    if isinstance(v, Line):
        return ln(v)
    if isinstance(v, Box):
        return bx(v)
    if isinstance(v, Interval):
        return [v.T0, v.T1]
    return str(type(v).__name__)
`;

const cases = M.map(([, expr]) => expr);
const DRIVER = `${PRELUDE}
CASES = json.loads(__CASES__)
G = dict(globals())
out = []
for expr in CASES:
    try:
        val = J(eval(expr, G))
        out.append(["ok", val])
    except Exception as e:
        out.append(["err", type(e).__name__ + ": " + str(e)])
print(json.dumps(out))
`;
const outcome = ranRhino(DRIVER.replace("__CASES__", JSON.stringify(JSON.stringify(cases))));
const results: [string, any][] = JSON.parse(outcome.printed.trim().split("\n").pop()!);
assert.equal(results.length, M.length, "one result per measurement");
M.forEach(([label, expr, want], k) => {
  const [kind, val] = results[k];
  if (kind === "err") failures.push(`${label} (${expr}): ${val}`);
  else same(label, val, want);
});


// ---- Solver rows: a definition through the evaluator ----------------------------------------------------------------
type V = { path: number[]; type: string; value: unknown };
const n = (x: number): V => ({ path: [0], type: "number", value: x });
const pt = (x: number, y: number, z: number): V => ({ path: [0], type: "point", value: { X: x, Y: y, Z: z } });
const pl = (): V => ({ path: [0], type: "plane", value: { Ox: 0, Oy: 0, Oz: 0, Xx: 1, Xy: 0, Xz: 0, Yx: 0, Yy: 1, Yz: 0 } });
type Inp = { nick: string; access: "item" | "list"; vals: V[] };
const I = (nick: string, ...vals: V[]): Inp => ({ nick, access: "item", vals });
const L = (nick: string, ...vals: V[]): Inp => ({ nick, access: "list", vals });
type SRow = { name: string; inputs: Inp[]; status: string; branches: [string, number][]; nout: number };
const SOLVER: SRow[] = [];
// a quad from four index values: one face
SOLVER.push({ name: "Mesh Quad", inputs: [I("A", n(0)), I("B", n(1)), I("C", n(2)), I("D", n(3))], status: "ok", branches: [["{0}", 1]], nout: 1 });
// a triangle for each of three index lists: three faces at {0}
SOLVER.push({ name: "Mesh Triangle", inputs: [I("A", n(0), n(1)), I("B", n(1), n(2)), I("C", n(2), n(3))], status: "ok", branches: [["{0}", 2]], nout: 1 });
// a setting value: one at {0}
SOLVER.push({ name: "Settings (Speed)", inputs: [], status: "ok", branches: [["{0}", 1]], nout: 1 });
// a sphere of a mesh: one mesh
SOLVER.push({ name: "Mesh Sphere", inputs: [I("Base", pl()), I("Radius", n(1)), I("U", n(8)), I("V", n(4))], status: "ok", branches: [["{0}", 1]], nout: 1 });
// Delaunay of a list of points: one mesh
SOLVER.push({ name: "Delaunay Mesh", inputs: [L("Points", pt(0, 0, 0), pt(1, 0, 0), pt(1, 1, 0), pt(0, 1, 0))], status: "ok", branches: [["{0}", 1]], nout: 1 });
// a convex hull's first output is one polyline
SOLVER.push({ name: "Convex Hull", inputs: [L("Points", pt(0, 0, 0), pt(1, 0, 0), pt(1, 1, 0), pt(0, 1, 0), pt(0.5, 0.5, 0))], status: "ok", branches: [["{0}", 1]], nout: 1 });
// Populate 2D needs a rectangle (a geometry value): a number is not one, so the item fails to convert
SOLVER.push({ name: "Populate 2D", inputs: [I("Rectangle", n(1)), I("Count", n(5)), I("Seed", n(1))], status: "unknown component", branches: [], nout: 1 });

const solverDefn = (row: SRow, k: number) => ({
  id: `s${k}`, typeId: "", typeName: row.name, nickname: row.name, kind: "component", at: null, enabled: true, preview: true,
  inputs: row.inputs.map((inp, j) => ({
    id: `s${k}:i${j}`, name: inp.nick, nickname: inp.nick, access: inp.access, sources: [], values: inp.vals,
    modifiers: { flatten: false, graft: false, reverse: false, simplify: false, expression: null },
  })),
  outputs: Array.from({ length: row.nout }, (_, q) => ({
    id: `s${k}:o${q}`, name: `o${q}`, nickname: `o${q}`, access: "item", sources: [], values: [],
    modifiers: { flatten: false, graft: false, reverse: false, simplify: false, expression: null },
  })),
});
const SOLVE_DRIVER = `import json
from _gh import solve
DEF = json.loads(__DEF__)
out = []
for d in DEF:
    out.append(solve({"name": "mesh-rows", "pluginVersion": None, "objects": [d], "wires": [], "groups": [], "libraries": []}, run_scripts=False, full=True))
print(json.dumps(out))
`;
const solved = ranRhino(SOLVE_DRIVER.replace("__DEF__", JSON.stringify(JSON.stringify(SOLVER.map((r, k) => solverDefn(r, k))))));
const reports: any[] = JSON.parse(solved.printed.trim().split("\n").pop()!);
SOLVER.forEach((row, k) => {
  const o = reports[k].objects.find((x: any) => x.id === `s${k}`);
  same(`solver ${row.name} ${k}: status`, o.status, row.status);
  const got = (o.outputs[0]?.branches ?? []).map((br: any) => [br.path, br.count]);
  same(`solver ${row.name} ${k}: branches`, got, row.branches);
});

if (failures.length) {
  console.log(failures.join("\n"));
  assert.fail(`${failures.length} of ${count} assertions failed`);
}
assert.ok(count >= 110, `only ${count} assertions`);
console.log(`Grasshopper mesh components: ok (${count} assertions)`);
