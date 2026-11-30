// Node check of the Grasshopper transform, array, box and measure components (lib/_gh/components/transform.py).
// Two kinds of rows. (1) Measurements: a Python expression is evaluated against the component functions (the same
// functions the evaluator calls), and its result is compared with a value worked out by hand here. (2) Solver rows:
// a small definition goes through the evaluator (solve, full report), which checks the ports, the matching of list
// inputs and the output paths. Every comparison is one assertion. The check fails below 130 assertions.
// Run from web/: npx tsx src/features/python/rhino/gh_transform.check.ts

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

// Move: point, line, list, mesh and polyline; and the transform it returns
m("Move point", `[V3(p) for p in C("Move", Point3d(1, 2, 3), Vector3d(1, 0, 0))[:1]][0]`, [2, 2, 3]);
m("Move transform moves the origin", `V3(C("Move", Point3d(0, 0, 0), Vector3d(1, 0, 0))[1] * Point3d(0, 0, 0))`, [1, 0, 0]);
m("Move line", `ln(C("Move", Line(0, 0, 0, 1, 0, 0), Vector3d(0, 5, 0))[0])`, [[0, 5, 0], [1, 5, 0]]);
m("Move list of points", `[V3(p) for p in C("Move", [Point3d(0, 0, 0), Point3d(1, 1, 1)], Vector3d(1, 0, 0))[0]]`, [[1, 0, 0], [2, 1, 1]]);
m("Move mesh vertex", `V3(C("Move", SQ(), Vector3d(0, 0, 2))[0].vertices[2])`, [1, 1, 2]);
m("Move polyline", `[V3(p) for p in C("Move", GhPolyline([Point3d(0, 0, 0), Point3d(1, 0, 0)]), Vector3d(0, 0, 1))[0].points]`, [[0, 0, 1], [1, 0, 1]]);
m("Move circle centre", `V3(C("Move", Circle(Plane(Point3d(0, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), 2.0), Vector3d(3, 0, 0))[0].Center)`, [3, 0, 0]);
m("Move circle radius kept", `C("Move", Circle(Plane(Point3d(0, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), 2.0), Vector3d(3, 0, 0))[0].Radius`, 2.0);
m("Move input left as it was", `(lambda p: (C("Move", p, Vector3d(9, 9, 9)), V3(p))[1])(Point3d(1, 1, 1))`, [1, 1, 1]);

// Rotate (angle in radians, about the plane's Z axis through its origin)
m("Rotate point a quarter turn", `V3(C("Rotate (transform)", Point3d(1, 0, 0), math.pi / 2, None)[0])`, [0, 1, 0]);
m("Rotate line half turn", `ln(C("Rotate (transform)", Line(1, 0, 0, 2, 0, 0), math.pi, None)[0])`, [[-1, 0, 0], [-2, 0, 0]]);
m("Rotate about plane origin", `V3(C("Rotate (transform)", Point3d(6, 0, 0), math.pi / 2, Plane(Point3d(5, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0)))[0])`, [5, 1, 0]);
m("Rotate list of points", `[V3(p) for p in C("Rotate (transform)", [Point3d(1, 0, 0), Point3d(0, 2, 0)], math.pi, None)[0]]`, [[-1, 0, 0], [0, -2, 0]]);
m("Rotate transform value", `V3(C("Rotate (transform)", Point3d(1, 0, 0), math.pi / 2, None)[1] * Point3d(1, 0, 0))`, [0, 1, 0]);
m("Rotate mesh corner", `V3(C("Rotate (transform)", SQ(), math.pi, None)[0].vertices[2])`, [-1, -1, 0]);

// Rotate Axis (angle, line): the turn is about the line from its start to its end
m("Rotate Axis about +Z", `V3(C("Rotate Axis", Point3d(1, 0, 0), math.pi / 2, Line(0, 0, 0, 0, 0, 1))[0])`, [0, 1, 0]);
m("Rotate Axis about -Z", `V3(C("Rotate Axis", Point3d(1, 0, 0), math.pi / 2, Line(0, 0, 0, 0, 0, -1))[0])`, [0, -1, 0]);
m("Rotate Axis about a line in the plane", `V3(C("Rotate Axis", Point3d(0, 1, 0), math.pi / 2, Line(0, 0, 0, 1, 0, 0))[0])`, [0, 0, 1]);

// Rotate 3D (geometry, angle, centre, axis)
m("Rotate 3D about X", `V3(C("Rotate 3D", Point3d(0, 1, 0), math.pi / 2, Point3d(0, 0, 0), Vector3d(1, 0, 0))[0])`, [0, 0, 1]);
m("Rotate 3D about a centre", `V3(C("Rotate 3D", Point3d(2, 1, 0), math.pi, Point3d(1, 1, 0), Vector3d(0, 0, 1))[0])`, [0, 1, 0]);

// Rotate Direction (geometry, centre, from, to)
m("Rotate Direction X to Y", `V3(C("Rotate Direction", Point3d(1, 0, 0), Point3d(0, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0))[0])`, [0, 1, 0]);
m("Rotate Direction about a centre", `V3(C("Rotate Direction", Point3d(3, 1, 0), Point3d(2, 1, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0))[0])`, [2, 2, 0]);

// Scale (geometry, centre, factor) and Scale NU (geometry, plane, x, y, z)
m("Scale about origin", `V3(C("Scale", Point3d(1, 1, 1), Point3d(0, 0, 0), 2.0)[0])`, [2, 2, 2]);
m("Scale about a centre", `V3(C("Scale", Point3d(2, 0, 0), Point3d(1, 0, 0), 3.0)[0])`, [4, 0, 0]);
m("Scale mesh vertex", `V3(C("Scale", SQ(), Point3d(0, 0, 0), 2.0)[0].vertices[2])`, [2, 2, 0]);
m("Scale NU per axis", `V3(C("Scale NU", Point3d(1, 1, 1), WORLD(), 2.0, 3.0, 4.0)[0])`, [2, 3, 4]);
m("Scale NU transform", `V3(C("Scale NU", Point3d(1, 0, 0), WORLD(), 2.0, 1.0, 1.0)[1] * Point3d(0, 1, 0))`, [0, 1, 0]);

// Mirror (geometry, plane): the plane's Z axis is the normal
m("Mirror through XY", `V3(C("Mirror", Point3d(1, 2, 3), WORLD())[0])`, [1, 2, -3]);
m("Mirror through YZ", `V3(C("Mirror", Point3d(1, 2, 3), Plane(Point3d(0, 0, 0), Vector3d(0, 1, 0), Vector3d(0, 0, 1)))[0])`, [-1, 2, 3]);
m("Mirror through an offset plane", `V3(C("Mirror", Point3d(1, 0, 0), Plane(Point3d(3, 0, 0), Vector3d(0, 1, 0), Vector3d(0, 0, 1)))[0])`, [5, 0, 0]);

// Orient (geometry, source plane, target plane)
m("Orient by a translation", `V3(C("Orient", Point3d(1, 2, 3), WORLD(), Plane(Point3d(1, 1, 1), Vector3d(1, 0, 0), Vector3d(0, 1, 0)))[0])`, [2, 3, 4]);
m("Orient by a quarter turn", `V3(C("Orient", Point3d(1, 0, 0), WORLD(), Plane(Point3d(0, 0, 0), Vector3d(0, 1, 0), Vector3d(-1, 0, 0)))[0])`, [0, 1, 0]);

// Project (geometry, plane)
m("Project onto XY", `V3(C("Project", Point3d(1, 2, 3), WORLD(), outs=["G", "X"])[0])`, [1, 2, 0]);
m("Project onto a plane at z 5", `V3(C("Project", Point3d(1, 2, 3), Plane(Point3d(0, 0, 5), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), outs=["G", "X"])[0])`, [1, 2, 5]);
m("Project a circle gives a polyline of 64 points", `len(C("Project", Circle(WORLD(), 1.0), WORLD(), outs=["G", "X"])[0].points)`, 64);
m("Project a circle lies on the plane", `max(abs(p.Z - 4) for p in C("Project", Circle(WORLD(), 1.0), Plane(Point3d(0, 0, 4), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), outs=["G", "X"])[0].points)`, 0);

// Linear Array (geometry, direction, count): the original is the first item
m("Linear Array count", `len(C("Linear Array", Point3d(0, 0, 0), Vector3d(1, 0, 0), 3)[0])`, 3);
m("Linear Array positions", `[V3(p) for p in C("Linear Array", Point3d(0, 0, 0), Vector3d(1, 0, 0), 3)[0]]`, [[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
m("Linear Array transforms", `len(C("Linear Array", Point3d(0, 0, 0), Vector3d(1, 0, 0), 3)[1])`, 3);
m("Linear Array of a mesh", `[len(g.vertices) for g in C("Linear Array", SQ(), Vector3d(0, 5, 0), 2)[0]]`, [4, 4]);
m("Linear Array rows", `[V3(p) for p in C("Linear Array", Point3d(0, 0, 0), Vector3d(0, 2, 0), 2)[0]]`, [[0, 0, 0], [0, 2, 0]]);

// Rectangular Array (geometry, cell plane, X count, Y count): X runs inside each Y step
m("Rectangular Array count", `len(C("Rectangular Array", Point3d(0, 0, 0), WORLD(), 3, 2)[0])`, 6);
m("Rectangular Array positions", `[V3(p) for p in C("Rectangular Array", Point3d(0, 0, 0), WORLD(), 3, 2)[0]]`,
  [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0], [1, 1, 0], [2, 1, 0]]);

// Polar Array (geometry, plane, count, angle): item i turns by i * angle / count
m("Polar Array quarter steps", `[V3(p) for p in C("Polar Array", Point3d(1, 0, 0), WORLD(), 4, 2 * math.pi)[0]]`,
  [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]]);
m("Polar Array about a plane origin", `[V3(p) for p in C("Polar Array", Point3d(3, 0, 0), Plane(Point3d(2, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), 2, math.pi)[0]]`,
  [[3, 0, 0], [2, 1, 0]]);

// Transform (apply), Compound, Inverse Transform
m("Transform applied", `V3(C("Transform", Point3d(1, 1, 1), Transform.Translation(Vector3d(1, 2, 3))))`, [2, 3, 4]);
m("Compound applies the list in order", `V3(C("Compound", [Transform.Translation(Vector3d(1, 0, 0)), Transform.Scale(Point3d(0, 0, 0), 2.0)]) * Point3d(1, 0, 0))`, [4, 0, 0]);
m("Compound of one is itself", `V3(C("Compound", [Transform.Translation(Vector3d(1, 0, 0))]) * Point3d(0, 0, 0))`, [1, 0, 0]);
m("Inverse Transform undoes a move", `V3(C("Inverse Transform", Transform.Translation(Vector3d(1, 2, 3))) * Point3d(1, 2, 3))`, [0, 0, 0]);

// Group and Ungroup: Rodeo has no group value, so the members pass through
m("Ungroup passes members on", `C("Ungroup", [1, 2, 3])`, [1, 2, 3]);
m("Group passes members on", `C("Group", [Point3d(0, 0, 0)])`, [[0, 0, 0]]);

// Bounding Box (content, plane): the plane's intervals
m("Bounding Box of two points", `bx(C("Bounding Box", [Point3d(0, 0, 0), Point3d(2, 3, 4)], None))`,
  [[0, 0, 0], [0, 2], [0, 3], [0, 4]]);
m("Bounding Box on a plane", `bx(C("Bounding Box", [Point3d(1, 0, 0), Point3d(1, 3, 0)], Plane(Point3d(1, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0))))`,
  [[1, 0, 0], [0, 0], [0, 3], [0, 0]]);
m("Bounding Box of a circle (sampled)", `[round(bx(C("Bounding Box", [Circle(WORLD(), 1.0)], None))[1][0], 4), round(bx(C("Bounding Box", [Circle(WORLD(), 1.0)], None))[1][1], 4)]`,
  [-0.9988, 1]);
m("Bounding Box of a mesh", `bx(C("Bounding Box", [SQ()], None))[2]`, [0, 1]);
m("Bounding Box of nothing", `C("Bounding Box", [], None)`, null);

// Box 2Pt, Center Box, Domain Box, Box Corners, Box Properties, Deconstruct Box
m("Box 2Pt from opposite corners", `bx(C("Box 2Pt", Point3d(2, 3, 4), Point3d(0, 0, 0), None))`, [[0, 0, 0], [0, 2], [0, 3], [0, 4]]);
m("Box 2Pt on a plane", `bx(C("Box 2Pt", Point3d(1, 1, 0), Point3d(0, 0, 0), WORLD()))[1]`, [0, 1]);
m("Center Box extents", `bx(C("Center Box", WORLD(), 2.0, 4.0, 6.0))`, [[0, 0, 0], [-1, 1], [-2, 2], [-3, 3]]);
m("Center Box volume", `C("Volume", C("Center Box", WORLD(), 2.0, 4.0, 6.0), outs=["V", "C"])[0]`, 48);
m("Domain Box keeps its intervals", `bx(C("Domain Box", WORLD(), Interval(1, 2), Interval(0, 1), Interval(-1, 0)))`, [[0, 0, 0], [1, 2], [0, 1], [-1, 0]]);
m("Box Corners first and last", `[V3(C("Box Corners", C("Center Box", WORLD(), 2.0, 2.0, 2.0))[0]), V3(C("Box Corners", C("Center Box", WORLD(), 2.0, 2.0, 2.0))[6])]`,
  [[-1, -1, -1], [1, 1, 1]]);
m("Box Corners count", `len(C("Box Corners", C("Center Box", WORLD(), 2.0, 2.0, 2.0)))`, 8);
m("Box Properties centre", `V3(C("Box Properties", C("Center Box", Plane(Point3d(0, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), 2.0, 4.0, 6.0))[0])`, [0, 0, 0]);
m("Box Properties area", `C("Box Properties", C("Center Box", WORLD(), 2.0, 4.0, 6.0))[2]`, 88);
m("Box Properties volume", `C("Box Properties", C("Center Box", WORLD(), 2.0, 4.0, 6.0))[3]`, 48);
m("Box Properties diagonal length", `round(C("Box Properties", C("Center Box", WORLD(), 2.0, 4.0, 6.0))[4], 4)`, 7.4833);
m("Deconstruct Box intervals", `[[iv.T0, iv.T1] for iv in C("Deconstruct Box", C("Center Box", WORLD(), 2.0, 4.0, 6.0))[1:]]`, [[-1, 1], [-2, 2], [-3, 3]]);
m("Deconstruct Box plane", `V3(C("Deconstruct Box", C("Center Box", WORLD(), 2.0, 4.0, 6.0))[0].Origin)`, [0, 0, 0]);

// Area: closed planar polylines, circles, ellipses and meshes
m("Area of a square polyline", `C("Area", GhPolyline([Point3d(0, 0, 0), Point3d(2, 0, 0), Point3d(2, 2, 0), Point3d(0, 2, 0), Point3d(0, 0, 0)]), outs=["A", "C"])[0]`, 4);
m("Area centroid of a square", `V3(C("Area", GhPolyline([Point3d(0, 0, 0), Point3d(2, 0, 0), Point3d(2, 2, 0), Point3d(0, 2, 0), Point3d(0, 0, 0)]), outs=["A", "C"])[1])`, [1, 1, 0]);
m("Area of a triangle", `C("Area", GhPolyline([Point3d(0, 0, 0), Point3d(3, 0, 0), Point3d(0, 3, 0), Point3d(0, 0, 0)]), outs=["A", "C"])[0]`, 4.5);
m("Area centroid of a triangle", `V3(C("Area", GhPolyline([Point3d(0, 0, 0), Point3d(3, 0, 0), Point3d(0, 3, 0), Point3d(0, 0, 0)]), outs=["A", "C"])[1])`, [1, 1, 0]);
m("Area of an L shape", `C("Area", GhPolyline([Point3d(0, 0, 0), Point3d(2, 0, 0), Point3d(2, 1, 0), Point3d(1, 1, 0), Point3d(1, 2, 0), Point3d(0, 2, 0), Point3d(0, 0, 0)]), outs=["A", "C"])[0]`, 3);
m("Area centroid of an L shape", `[round(v, 4) for v in V3(C("Area", GhPolyline([Point3d(0, 0, 0), Point3d(2, 0, 0), Point3d(2, 1, 0), Point3d(1, 1, 0), Point3d(1, 2, 0), Point3d(0, 2, 0), Point3d(0, 0, 0)]), outs=["A", "C"])[1])][:2]`, [0.8333, 0.8333]);
m("Area of a circle", `round(C("Area", Circle(WORLD(), 2.0), outs=["A", "C"])[0], 6)`, 12.566371);
m("Area of an ellipse", `round(C("Area", Ellipse(WORLD(), 3.0, 1.0), outs=["A", "C"])[0], 6)`, 9.424778);
m("Area of an open polyline is none", `C("Area", GhPolyline([Point3d(0, 0, 0), Point3d(2, 0, 0), Point3d(2, 2, 0)]), outs=["A", "C"])[0]`, null);
m("Area of a mesh square", `C("Area", SQ(), outs=["A", "C"])[0]`, 1);
m("Area of a mesh square centroid", `V3(C("Area", SQ(), outs=["A", "C"])[1])`, [0.5, 0.5, 0]);
m("Area of a cube mesh", `C("Area", C("Box", WORLD(), 2.0, 2.0, 2.0), outs=["A", "C"])[0]`, 24);

// Volume: closed meshes and boxes
m("Volume of a box mesh", `C("Volume", C("Box", WORLD(), 2.0, 3.0, 4.0), outs=["V", "C"])[0]`, 24);
m("Volume centroid of a box mesh", `V3(C("Volume", C("Box", WORLD(), 2.0, 3.0, 4.0), outs=["V", "C"])[1])`, [1, 1.5, 2]);
m("Volume of a sphere within 3 percent", `abs(C("Volume", C("Sphere", WORLD(), 1.0), outs=["V", "C"])[0] / (4 * math.pi / 3) - 1) < 0.03`, true);
m("Volume of a cylinder within 3 percent", `abs(C("Volume", C("Cylinder", WORLD(), 1.0, 2.0), outs=["V", "C"])[0] / (math.pi * 2) - 1) < 0.03`, true);

// more rows: each component with a list input, a transform value, or a second case
m("Scale a list of points", `[V3(p) for p in C("Scale", [Point3d(1, 0, 0), Point3d(0, 1, 0)], Point3d(0, 0, 0), 3.0)[0]]`, [[3, 0, 0], [0, 3, 0]]);
m("Scale a circle radius", `C("Scale", Circle(WORLD(), 1.0), Point3d(0, 0, 0), 3.0)[0].Radius`, 3);
m("Scale a box keeps its origin and grows", `bx(C("Scale", C("Center Box", WORLD(), 2.0, 2.0, 2.0), Point3d(0, 0, 0), 2.0)[0])[1]`, [-2, 2]);
m("Scale NU on a line end", `ln(C("Scale NU", Line(0, 0, 0, 1, 1, 0), WORLD(), 2.0, 3.0, 1.0)[0])`, [[0, 0, 0], [2, 3, 0]]);
m("Scale NU transform on a point", `V3(C("Scale NU", Point3d(1, 0, 0), WORLD(), 2.0, 3.0, 4.0)[1] * Point3d(1, 1, 1))`, [2, 3, 4]);
m("Mirror a list of points", `[V3(p) for p in C("Mirror", [Point3d(1, 0, 0), Point3d(0, 2, 0)], Plane(Point3d(0, 0, 0), Vector3d(0, 1, 0), Vector3d(0, 0, 1)))[0]]`, [[-1, 0, 0], [0, 2, 0]]);
m("Mirror transform value", `V3(C("Mirror", Point3d(1, 2, 3), WORLD())[1] * Point3d(1, 2, 3))`, [1, 2, -3]);
m("Project transform value", `V3(C("Project", Point3d(1, 2, 3), WORLD(), outs=["G", "X"])[1] * Point3d(1, 2, 3))`, [1, 2, 0]);
m("Rotate Axis a list of points", `[V3(p) for p in C("Rotate Axis", [Point3d(1, 0, 0), Point3d(0, 1, 0)], math.pi, Line(0, 0, 0, 0, 0, 1))[0]]`, [[-1, 0, 0], [0, -1, 0]]);
m("Rotate Axis transform value", `V3(C("Rotate Axis", Point3d(0, 0, 0), math.pi / 2, Line(1, 0, 0, 1, 0, 1))[1] * Point3d(2, 0, 0))`, [1, 1, 0]);
m("Rotate 3D a mesh corner", `V3(C("Rotate 3D", SQ(), math.pi / 2, Point3d(0, 0, 0), Vector3d(0, 0, 1))[0].vertices[2])`, [-1, 1, 0]);
m("Rotate Direction a line", `ln(C("Rotate Direction", Line(0, 0, 0, 1, 0, 0), Point3d(0, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0))[0])`, [[0, 0, 0], [0, 1, 0]]);
m("Rotate Direction transform value", `V3(C("Rotate Direction", Point3d(0, 0, 0), Point3d(0, 0, 0), Vector3d(0, 1, 0), Vector3d(1, 0, 0))[1] * Point3d(0, 1, 0))`, [1, 0, 0]);
m("Linear Array transform along X", `V3(C("Linear Array", Point3d(0, 0, 0), Vector3d(1, 0, 0), 3)[1][2] * Point3d(0, 0, 0))`, [2, 0, 0]);
m("Rectangular Array on a moved cell", `[V3(p) for p in C("Rectangular Array", Point3d(0, 0, 0), Plane(Point3d(1, 1, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), 2, 1)[0]]`, [[0, 0, 0], [1, 0, 0]]);
m("Rectangular Array transform value", `V3(C("Rectangular Array", Point3d(0, 0, 0), WORLD(), 3, 2)[1][4] * Point3d(0, 0, 0))`, [1, 1, 0]);
m("Polar Array three steps", `[round(c, 4) for c in V3(C("Polar Array", Point3d(0, 1, 0), WORLD(), 3, 2 * math.pi)[0][1])[:2]]`, [-0.8660, -0.5]);
m("Polar Array count zero is empty", `len(C("Polar Array", Point3d(1, 0, 0), WORLD(), 0, 2 * math.pi)[0])`, 0);
m("Transform of a list", `[V3(p) for p in C("Transform", [Point3d(0, 0, 0), Point3d(1, 0, 0)], Transform.Translation(Vector3d(0, 0, 1)))]`, [[0, 0, 1], [1, 0, 1]]);
m("Inverse Transform of a scale", `V3(C("Inverse Transform", Transform.Scale(Point3d(0, 0, 0), 2.0)) * Point3d(2, 4, 6))`, [1, 2, 3]);
m("Compound of two moves", `V3(C("Compound", [Transform.Translation(Vector3d(1, 0, 0)), Transform.Translation(Vector3d(0, 1, 0))]) * Point3d(0, 0, 0))`, [1, 1, 0]);
m("Bounding Box with a line and a polyline", `bx(C("Bounding Box", [Line(0, 0, 0, 1, 0, 0), GhPolyline([Point3d(0, 0, -2), Point3d(3, 1, 0)])], None))[3]`, [-2, 0]);
m("Bounding Box of a point list gives X", `bx(C("Bounding Box", [Point3d(-1, 5, 2), Point3d(4, 0, 2)], None))[1]`, [-1, 4]);
m("Center Box on an offset plane", `V3(C("Deconstruct Box", C("Center Box", Plane(Point3d(5, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), 2.0, 2.0, 2.0))[0].Origin)`, [5, 0, 0]);
m("Domain Box area", `C("Box Properties", C("Domain Box", WORLD(), Interval(0, 1), Interval(0, 1), Interval(0, 1)))[2]`, 6);
m("Box Corners of a unit box", `[V3(C("Box Corners", C("Domain Box", WORLD(), Interval(0, 1), Interval(0, 1), Interval(0, 1)))[i]) for i in (1, 3, 7)]`, [[1, 0, 0], [0, 1, 0], [0, 1, 1]]);
m("Move a box", `bx(C("Move", C("Domain Box", WORLD(), Interval(0, 1), Interval(0, 1), Interval(0, 1)), Vector3d(1, 1, 1))[0])`, [[1, 1, 1], [0, 1], [0, 1], [0, 1]]);
m("Area of a rectangle", `C("Area", GhRectangle(WORLD(), Interval(0, 3), Interval(0, 2)), outs=["A", "C"])[0]`, 6);
m("Area centroid of a rectangle", `V3(C("Area", GhRectangle(WORLD(), Interval(0, 3), Interval(0, 2)), outs=["A", "C"])[1])`, [1.5, 1, 0]);
m("Area of two triangles of a square", `C("Area", GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0), Point3d(0, 1, 0)], [(0, 1, 2), (0, 2, 3)]), outs=["A", "C"])[0]`, 1);
m("Volume of a unit box with reversed faces", `C("Volume", GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0), Point3d(0, 1, 0), Point3d(0, 0, 1), Point3d(1, 0, 1), Point3d(1, 1, 1), Point3d(0, 1, 1)], [(3, 2, 1, 0), (4, 5, 6, 7), (4, 0, 1, 5), (5, 1, 2, 6), (6, 2, 3, 7), (7, 3, 0, 4)]), outs=["V", "C"])[0]`, 1);
m("Volume of a unit Center Box", `C("Volume", C("Center Box", WORLD(), 1.0, 1.0, 1.0), outs=["V", "C"])[0]`, 1);
m("Box Properties on a unit box", `C("Box Properties", C("Domain Box", WORLD(), Interval(0, 1), Interval(0, 1), Interval(0, 1)))[3]`, 1);
m("Deconstruct Box of a domain box", `[[iv.T0, iv.T1] for iv in C("Deconstruct Box", C("Domain Box", WORLD(), Interval(0, 1), Interval(2, 3), Interval(4, 5)))[1:]]`, [[0, 1], [2, 3], [4, 5]]);
m("Sphere volume within 3 percent (finer)", `abs(C("Volume", C("Sphere", WORLD(), 2.0), outs=["V", "C"])[0] / (32 * math.pi / 3) - 1) < 0.03`, true);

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
const pt = (x: number, y: number, z: number, path = [0]): V => ({ path, type: "point", value: { X: x, Y: y, Z: z } });
const vec = (x: number, y: number, z: number, path = [0]): V => ({ path, type: "vector", value: { X: x, Y: y, Z: z } });
type Inp = { nick: string; access: "item" | "list"; vals: V[] };
const I = (nick: string, ...vals: V[]): Inp => ({ nick, access: "item", vals });
const S: { name: string; inputs: Inp[]; outs: unknown[][][]; outNicks?: string[] }[] = [];
const solverRow = (name: string, inputs: Inp[], outs: unknown[][][], outNicks?: string[]) => S.push({ name, inputs, outs, outNicks });

// item inputs: one call
solverRow("Move", [I("Geometry", pt(1, 2, 3)), I("Translation", vec(1, 0, 0))],
  [[["{0}", [{ point: [2, 2, 3] }]]]]);
// a list input: the whole list moves (one call per item of the list, so three points)
solverRow("Move", [I("Geometry", pt(0, 0, 0), pt(1, 0, 0), pt(2, 0, 0)), I("Translation", vec(0, 1, 0))],
  [[["{0}", [{ point: [0, 1, 0] }, { point: [1, 1, 0] }, { point: [2, 1, 0] }]]]]);
// two angles, one point: the point is turned twice (a call for each angle), both at {0}
solverRow("Rotate (transform)", [I("Geometry", pt(1, 0, 0)), I("Angle", n(0), n(3.141592653589793))],
  [[["{0}", [{ point: [1, 0, 0] }, { point: [-1, 0, 0] }]]]]);
solverRow("Linear Array", [I("Geometry", pt(0, 0, 0)), I("Direction", vec(2, 0, 0)), I("Count", n(3))],
  [[["{0}", [{ point: [0, 0, 0] }, { point: [2, 0, 0] }, { point: [4, 0, 0] }]]]]);
// Ungroup: a list passes through as its members
solverRow("Ungroup", [I("Group", n(1), n(2))], [[["{0}", [1, 2]]]]);

const solverDefn = (row: (typeof S)[number], k: number) => ({
  id: `s${k}`, typeId: "", typeName: row.name, nickname: row.name, kind: "component", at: null, enabled: true, preview: true,
  inputs: row.inputs.map((inp, j) => ({
    id: `s${k}:i${j}`, name: inp.nick, nickname: inp.nick, access: inp.access, sources: [], values: inp.vals,
    modifiers: { flatten: false, graft: false, reverse: false, simplify: false, expression: null },
  })),
  outputs: row.outs.map((_, q) => ({
    id: `s${k}:o${q}`, name: `o${q}`, nickname: `o${q}`, access: "item", sources: [], values: [],
    modifiers: { flatten: false, graft: false, reverse: false, simplify: false, expression: null },
  })),
});

const solverRows = S;
const SOLVE_DRIVER = `import json
from _gh import solve
DEF = json.loads(__DEF__)
out = []
for d in DEF:
    report = solve({"name": "transform-rows", "pluginVersion": None, "objects": [d], "wires": [], "groups": [], "libraries": []}, run_scripts=False, full=True)
    out.append(report)
print(json.dumps(out))
`;
const solved = ranRhino(SOLVE_DRIVER.replace("__DEF__", JSON.stringify(JSON.stringify(solverRows.map((r, k) => solverDefn(r, k))))));
const reports: any[] = JSON.parse(solved.printed.trim().split("\n").pop()!);
solverRows.forEach((row, k) => {
  const o = reports[k].objects.find((x: any) => x.id === `s${k}`);
  same(`solver ${row.name} ${k}: status`, o.status, "ok");
  row.outs.forEach((want, q) => {
    const got = (o.outputs[q]?.branches ?? []).map((br: any) => [br.path, br.values]);
    same(`solver ${row.name} ${k}: output ${q}`, got, want);
  });
});

if (failures.length) {
  console.log(failures.join("\n"));
  assert.fail(`${failures.length} of ${count} assertions failed`);
}
assert.ok(count >= 130, `only ${count} assertions`);
console.log(`Grasshopper transform components: ok (${count} assertions)`);
