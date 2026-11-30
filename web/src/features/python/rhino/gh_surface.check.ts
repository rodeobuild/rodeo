// Node check of the Grasshopper surface and brep components (lib/_gh/components/surface.py). Surfaces, solids and
// breps are GhMesh values here: their areas, volumes, face counts, corners and intersections are compared with values
// worked out by hand. Two kinds of rows. (1) Measurements: a Python expression is evaluated against the component
// functions (the same ones the evaluator calls), and its result is compared with a value worked out here. (2) Solver
// rows: a definition goes through the evaluator (solve, full report) to check ports and statuses. Every comparison is
// one assertion. The check fails below 130 assertions.
// Run from web/: npx tsx src/features/python/rhino/gh_surface.check.ts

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

// Extrude: an open curve gives its sides; a closed planar curve gives a closed solid with two caps; a surface gives
// the solid of its faces (both ends and a side along each boundary edge)
m("Extrude open line: vertices and faces", `sh(C("Extrude", Line(0, 0, 0, 1, 0, 0), Vector3d(0, 0, 1)))`, [4, 1]);
m("Extrude open line: area", `C("Extrude", Line(0, 0, 0, 1, 0, 0), Vector3d(0, 0, 1)).Area()`, 1);
m("Extrude square: vertices and faces", `sh(C("Extrude", SQP(), Vector3d(0, 0, 2)))`, [8, 8]);
m("Extrude square: area", `C("Extrude", SQP(), Vector3d(0, 0, 2)).Area()`, 10);
m("Extrude square: volume", `C("Extrude", SQP(), Vector3d(0, 0, 2)).Volume()`, 2);
m("Extrude square: closed", `C("Extrude", SQP(), Vector3d(0, 0, 2)).IsClosed()`, true);
m("Extrude square: parts (sides, bottom cap, top cap)", `len(C("Extrude", SQP(), Vector3d(0, 0, 2)).parts)`, 3);
m("Extrude circle: volume within 1 percent of pi", `abs(C("Extrude", Circle(WORLD(), 1.0), Vector3d(0, 0, 1)).Volume() / math.pi - 1) < 0.01`, true);
m("Extrude a unit square face by 3", `C("Extrude", SQ(), Vector3d(0, 0, 3)).Volume()`, 3);
m("Extrude a unit square face: closed", `C("Extrude", SQ(), Vector3d(0, 0, 3)).IsClosed()`, true);
m("Extrude a unit square face: vertices and faces (base, top, four sides)", `sh(C("Extrude", SQ(), Vector3d(0, 0, 3)))`, [8, 6]);

// Extrude Point: each base edge to the apex; a closed base is capped
m("Extrude Point of a square: volume is one third of base times height", `round(C("Extrude Point", SQP(), Point3d(0.5, 0.5, 2)).Volume(), 4)`, 0.6667);
m("Extrude Point of an open line: one triangle", `sh(C("Extrude Point", Line(0, 0, 0, 1, 0, 0), Point3d(0, 1, 0)))`, [3, 1]);

// Boundary Surfaces: one planar face per closed planar curve
m("Boundary Surfaces of a square", `sh(C("Boundary Surfaces", [SQP()]))`, [4, 2]);
m("Boundary Surfaces of a square: area", `C("Boundary Surfaces", [SQP()]).Area()`, 1);
m("Boundary Surfaces of two squares (inner one given a face too)", `sh(C("Boundary Surfaces", [SQP(), SQP2()]))`, [8, 4]);
m("Boundary Surfaces leaves out an open curve", `C("Boundary Surfaces", [Line(0, 0, 0, 1, 0, 0)])`, null);

// Loft and Ruled Surface: rings of 32 points each, joined ring to ring
m("Loft of two lines: vertices and faces", `sh(C("Loft", [Line(0, 0, 0, 1, 0, 0), Line(0, 1, 0, 1, 1, 0)], None))`, [64, 31]);
m("Loft first ring starts at the first curve's start", `V3(C("Loft", [Line(0, 0, 0, 1, 0, 0), Line(0, 1, 0, 1, 1, 0)], None).vertices[0])`, [0, 0, 0]);
m("Loft last vertex is the second curve's end", `V3(C("Loft", [Line(0, 0, 0, 1, 0, 0), Line(0, 1, 0, 1, 1, 0)], None).vertices[63])`, [1, 1, 0]);
m("Loft of two closed circles: closed rings", `sh(C("Loft", [Circle(WORLD(), 1.0), Circle(Plane(Point3d(0, 0, 1), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), 2.0)], None))`, [64, 32]);
m("Loft of one curve is nothing", `C("Loft", [Line(0, 0, 0, 1, 0, 0)], None)`, null);
m("Ruled Surface area of two parallel lines", `round(C("Ruled Surface", Line(0, 0, 0, 2, 0, 0), Line(0, 3, 0, 2, 3, 0)).Area(), 6)`, 6);
m("Ruled Surface vertices", `sh(C("Ruled Surface", Line(0, 0, 0, 1, 0, 0), Line(0, 1, 0, 1, 1, 0)))`, [64, 31]);

// Edge Surface: two edges are ruled; four edges give a Coons patch (here a flat square)
m("Edge Surface of four lines: area", `round(C("Edge Surface", Line(0, 0, 0, 1, 0, 0), Line(1, 0, 0, 1, 1, 0), Line(1, 1, 0, 0, 1, 0), Line(0, 1, 0, 0, 0, 0)).Area(), 6)`, 1);
m("Edge Surface of four lines: last corner", `V3(C("Edge Surface", Line(0, 0, 0, 1, 0, 0), Line(1, 0, 0, 1, 1, 0), Line(1, 1, 0, 0, 1, 0), Line(0, 1, 0, 0, 0, 0)).vertices[255])`, [1, 1, 0]);
m("Edge Surface of four lines given reversed: same area", `round(C("Edge Surface", Line(0, 0, 0, 1, 0, 0), Line(1, 1, 0, 1, 0, 0), Line(0, 1, 0, 1, 1, 0), Line(0, 0, 0, 0, 1, 0)).Area(), 6)`, 1);

// Surface From Points and 4Point Surface and Plane Surface
m("Surface From Points of a 2 by 2 grid", `sh(C("Surface From Points", [Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(0, 1, 0), Point3d(1, 1, 0)], 2, False))`, [4, 1]);
m("Surface From Points area", `C("Surface From Points", [Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(0, 1, 0), Point3d(1, 1, 0)], 2, False).Area()`, 1);
m("4Point Surface area", `C("4Point Surface", Point3d(0, 0, 0), Point3d(2, 0, 0), Point3d(2, 1, 0), Point3d(0, 1, 0)).Area()`, 2);
m("Plane Surface area from intervals", `C("Plane Surface", WORLD(), Interval(0, 2), Interval(0, 3)).Area()`, 6);
m("Plane Surface area from numbers", `C("Plane Surface", WORLD(), 2.0, 3.0).Area()`, 6);
m("Plane Surface corner from an offset interval", `V3(C("Plane Surface", WORLD(), Interval(1, 2), Interval(0, 3)).vertices[0])`, [1, 0, 0]);

// Pipe: a round tube along the rail, 12 sides
m("Pipe along a line: vertices and faces", `sh(C("Pipe", Line(0, 0, 0, 0, 0, 10), 1.0, 0))`, [24, 12]);
m("Pipe with flat caps: faces", `sh(C("Pipe", Line(0, 0, 0, 0, 0, 10), 1.0, 1))`, [24, 32]);
m("Pipe along a line: area is 12 sides times the rail's length (12 sin(pi/12) x 10 x 2 / 2 per side)", `round(C("Pipe", Line(0, 0, 0, 0, 0, 10), 1.0, 0).Area(), 4)`, 62.1166);

// Revolution: a profile turned about an axis, 36 steps for a full turn
m("Revolution of a line about an axis: vertices and faces", `sh(C("Revolution", Line(1, 0, 0, 1, 0, 1), Line(0, 0, 0, 0, 0, 1), None))`, [72, 36]);
m("Revolution of a line: lateral area within 0.2 percent of 2 pi", `abs(C("Revolution", Line(1, 0, 0, 1, 0, 1), Line(0, 0, 0, 0, 0, 1), None).Area() / (2 * math.pi) - 1) < 0.002`, true);
m("Revolution through a half turn: vertices and faces", `sh(C("Revolution", Line(1, 0, 0, 1, 0, 1), Line(0, 0, 0, 0, 0, 1), Interval(0, math.pi)))`, [74, 36]);

// Primitives
m("Sphere: vertices and faces", `sh(C("Sphere", WORLD(), 1.0))`, [482, 512]);
m("Sphere volume within 2 percent of 4 pi / 3", `abs(C("Sphere", WORLD(), 1.0).Volume() / (4 * math.pi / 3) - 1) < 0.02`, true);
m("Sphere is closed", `C("Sphere", WORLD(), 1.0).IsClosed()`, true);
m("Sphere radius 2 is eight times the volume", `round(C("Sphere", WORLD(), 2.0).Volume() / C("Sphere", WORLD(), 1.0).Volume(), 6)`, 8);
m("Cylinder: vertices and faces", `sh(C("Cylinder", WORLD(), 1.0, 2.0))`, [48, 68]);
m("Cylinder volume within 2 percent of pi r squared h", `abs(C("Cylinder", WORLD(), 1.0, 2.0).Volume() / (2 * math.pi) - 1) < 0.02`, true);
m("Cylinder parts: side and two caps", `len(C("Cylinder", WORLD(), 1.0, 2.0).parts)`, 3);
m("Cone: vertices and faces", `sh(C("Cone", WORLD(), 1.0, 2.0)[0])`, [25, 46]);
m("Cone tip", `V3(C("Cone", WORLD(), 1.0, 2.0)[1])`, [0, 0, 2]);
m("Cone volume within 2 percent of pi r squared h / 3", `abs(C("Cone", WORLD(), 1.0, 2.0)[0].Volume() / (2 * math.pi / 3) - 1) < 0.02`, true);
m("Box: vertices and faces", `sh(C("Box", WORLD(), 2.0, 3.0, 4.0))`, [8, 6]);
m("Box volume", `C("Box", WORLD(), 2.0, 3.0, 4.0).Volume()`, 24);
m("Box has six face parts", `len(C("Box", WORLD(), 2.0, 3.0, 4.0).parts)`, 6);
m("Box with no base is on the world plane", `C("Box", None, 1.0, 1.0, 1.0).Volume()`, 1);

// Cap Holes: an open box (top missing) gets a fan over its top loop
m("Cap Holes closes an open box", `C("Cap Holes", OPENBOX()).IsClosed()`, true);
m("Cap Holes adds two triangles", `len(C("Cap Holes", OPENBOX()).faces)`, 7);
m("Cap Holes leaves a closed box alone", `C("Cap Holes", C("Box", WORLD(), 1.0, 1.0, 1.0)) is not None`, true);

// Brep Join and Deconstruct Brep
m("Brep Join of two boxes: vertices and faces", `sh(C("Brep Join", [C("Box", WORLD(), 2.0, 3.0, 4.0), C("Box", Plane(Point3d(5, 0, 0), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), 1.0, 1.0, 1.0)], outs=["B", "C"])[0])`, [16, 12]);
m("Brep Join of two boxes: closed", `C("Brep Join", [C("Box", WORLD(), 2.0, 3.0, 4.0), C("Box", WORLD(), 1.0, 1.0, 1.0)], outs=["B", "C"])[1]`, true);
m("Brep Join of an open square: not closed", `C("Brep Join", [SQ()], outs=["B", "C"])[1]`, false);
m("Deconstruct Brep of a box: six faces", `len(C("Deconstruct Brep", C("Box", WORLD(), 2.0, 3.0, 4.0), outs=["F", "E", "V"])[0])`, 6);
m("Deconstruct Brep of a box: face areas", `sorted(round(f.Area(), 6) for f in C("Deconstruct Brep", C("Box", WORLD(), 2.0, 3.0, 4.0), outs=["F", "E", "V"])[0])`, [6, 6, 8, 8, 12, 12]);
m("Deconstruct Brep of a box: one edge loop per face", `len(C("Deconstruct Brep", C("Box", WORLD(), 2.0, 3.0, 4.0), outs=["F", "E", "V"])[1])`, 6);
m("Deconstruct Brep of a box: eight vertices", `len(C("Deconstruct Brep", C("Box", WORLD(), 2.0, 3.0, 4.0), outs=["F", "E", "V"])[2])`, 8);
m("Deconstruct Brep of a plain mesh: one face per triangle", `len(C("Deconstruct Brep", GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0), Point3d(0, 1, 0)], [(0, 1, 2), (0, 2, 3)]), outs=["F", "E", "V"])[0])`, 2);

// Brep Edges and Brep Wireframe
m("Brep Edges of a closed box: naked", `len(C("Brep Edges", C("Box", WORLD(), 2.0, 3.0, 4.0))[0])`, 0);
m("Brep Edges of a closed box: interior", `len(C("Brep Edges", C("Box", WORLD(), 2.0, 3.0, 4.0))[1])`, 12);
m("Brep Edges of an open box: naked rim", `len(C("Brep Edges", OPENBOX())[0])`, 4);
m("Brep Edges of an open box: interior", `len(C("Brep Edges", OPENBOX())[1])`, 8);
m("Brep Wireframe of a box: its twelve edges", `len(C("Brep Wireframe", C("Box", WORLD(), 2.0, 3.0, 4.0), 1, outs=["W"]))`, 12);

// Evaluate Surface and Divide Surface on a grid (the plane surface of X 2 and Y 3)
m("Evaluate Surface at the middle", `V3(C("Evaluate Surface", C("Plane Surface", WORLD(), 2.0, 3.0), Point3d(0.5, 0.5, 0), outs=["P", "N", "F"])[0])`, [1, 1.5, 0]);
m("Evaluate Surface normal", `V3(C("Evaluate Surface", C("Plane Surface", WORLD(), 2.0, 3.0), Point3d(0.5, 0.5, 0), outs=["P", "N", "F"])[1])`, [0, 0, 1]);
m("Evaluate Surface frame origin", `V3(C("Evaluate Surface", C("Plane Surface", WORLD(), 2.0, 3.0), Point3d(0.5, 0.5, 0), outs=["P", "N", "F"])[2].Origin)`, [1, 1.5, 0]);
m("Evaluate Surface derivatives (five outputs)", `[V3(v) for v in C("Evaluate Surface", C("Plane Surface", WORLD(), 2.0, 3.0), Point3d(0, 1, 0), outs=["P", "N", "U", "V", "F"])[2:4]]`, [[2, 0, 0], [0, 3, 0]]);
m("Evaluate Surface with no grid gives nothing", `C("Evaluate Surface", SQ(), Point3d(0.5, 0.5, 0), outs=["P", "N", "F"])`, null);
m("Divide Surface count: (U + 1) by (V + 1)", `len(C("Divide Surface", C("Plane Surface", WORLD(), 2.0, 3.0), 2, 3)[0])`, 12);
m("Divide Surface last point", `V3(C("Divide Surface", C("Plane Surface", WORLD(), 2.0, 3.0), 2, 3)[0][-1])`, [2, 3, 0]);
m("Divide Surface normal", `V3(C("Divide Surface", C("Plane Surface", WORLD(), 2.0, 3.0), 2, 3)[1][5])`, [0, 0, 1]);
m("Divide Surface parameter of the second point", `[round(v, 4) for v in V3(C("Divide Surface", C("Plane Surface", WORLD(), 2.0, 3.0), 2, 3)[2][1])]`, [0, 0.3333, 0]);
m("Surface Closest Point: the point on the plane", `V3(C("Surface Closest Point", Point3d(1, 1, 5), C("Plane Surface", WORLD(), 2.0, 3.0), outs=["P", "UV", "D"])[0])`, [1, 1, 0]);
m("Surface Closest Point: distance", `C("Surface Closest Point", Point3d(1, 1, 5), C("Plane Surface", WORLD(), 2.0, 3.0), outs=["P", "UV", "D"])[2]`, 5);
m("Surface Closest Point: uv to 1/64", `[round(C("Surface Closest Point", Point3d(1, 1, 5), C("Plane Surface", WORLD(), 2.0, 3.0), outs=["P", "UV", "D"])[1].X, 4), round(C("Surface Closest Point", Point3d(1, 1, 5), C("Plane Surface", WORLD(), 2.0, 3.0), outs=["P", "UV", "D"])[1].Y, 4)]`, [0.5, 0.3281]);
m("Dimensions of a plane surface", `list(C("Dimensions", C("Plane Surface", WORLD(), 2.0, 3.0)))`, [2, 3]);
m("Is Planar: a square", `C("Is Planar", SQ(), None)[0]`, true);
m("Is Planar: the square's plane is the Z plane", `round(abs(C("Is Planar", SQ(), None)[1].ZAxis.Z), 6)`, 1);
m("Is Planar: a bent quad", `C("Is Planar", GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 1), Point3d(0, 1, 0)], [(0, 1, 2, 3)]), None)[0]`, false);
m("Offset Surface moves a square up", `V3(C("Offset Surface", SQ(), 2.0, False).vertices[0])`, [0, 0, 2]);
m("Offset Surface solid is closed with volume 2", `[C("Offset Surface", SQ(), 2.0, True).IsClosed(), round(C("Offset Surface", SQ(), 2.0, True).Volume(), 6)]`, [true, 2]);
m("Flip turns the faces round", `list(C("Flip", SQ(), True)[0].faces[0])`, [3, 2, 1, 0]);
m("Flip with the flag off changes nothing", `list(C("Flip", SQ(), False)[0].faces[0])`, [0, 1, 2, 3]);
m("Flip reports that it reversed", `C("Flip", SQ(), True)[1]`, true);

// Brep | Plane, Brep | Line, Mesh | Ray, Mesh | Curve and Point In Brep on the box 2 x 3 x 4
m("Brep | Plane section: segments (one per triangle)", `len(C("Brep | Plane", C("Box", WORLD(), 2.0, 3.0, 4.0), Plane(Point3d(0, 0, 2), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), outs=["C", "P"])[0])`, 8);
m("Brep | Plane section: points", `len(C("Brep | Plane", C("Box", WORLD(), 2.0, 3.0, 4.0), Plane(Point3d(0, 0, 2), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), outs=["C", "P"])[1])`, 16);
m("Brep | Line through the box: two points", `len(C("Brep | Line", C("Box", WORLD(), 2.0, 3.0, 4.0), Line(1, 1, -1, 1, 1, 5), outs=["C", "P"])[1])`, 2);
m("Brep | Line: the first point is on the bottom", `V3(C("Brep | Line", C("Box", WORLD(), 2.0, 3.0, 4.0), Line(1, 1, -1, 1, 1, 5), outs=["C", "P"])[1][0])`, [1, 1, 0]);
m("Mesh | Ray from below: two hits", `len(C("Mesh | Ray", C("Box", WORLD(), 2.0, 3.0, 4.0), Point3d(1, 1, -1), Vector3d(0, 0, 1))[0])`, 2);
m("Mesh | Ray: the top hit", `V3(C("Mesh | Ray", C("Box", WORLD(), 2.0, 3.0, 4.0), Point3d(1, 1, -1), Vector3d(0, 0, 1))[0][1])`, [1, 1, 4]);
m("Mesh | Ray behind the start: no hit", `len(C("Mesh | Ray", C("Box", WORLD(), 2.0, 3.0, 4.0), Point3d(1, 1, -1), Vector3d(0, 0, -1))[0])`, 1);
m("Mesh | Curve of a line: two crossings", `len(C("Mesh | Curve", C("Box", WORLD(), 2.0, 3.0, 4.0), Line(1, 1, -1, 1, 1, 5), outs=["X", "F"])[0])`, 2);
m("Point In Brep: inside", `C("Point In Brep", C("Box", WORLD(), 2.0, 3.0, 4.0), Point3d(1, 1, 2), False)`, true);
m("Point In Brep: outside", `C("Point In Brep", C("Box", WORLD(), 2.0, 3.0, 4.0), Point3d(5, 5, 5), False)`, false);
m("Point In Brep: an open mesh is tested as if closed", `C("Point In Brep", OPENBOX(), Point3d(1, 1, 2), False)`, true);

// more cross-checks: counts that follow from the construction, and points that follow from the geometry
m("Extrude circle: vertices and faces (63 samples)", `sh(C("Extrude", Circle(WORLD(), 1.0), Vector3d(0, 0, 1)))`, [126, 185]);
m("Extrude circle: closed", `C("Extrude", Circle(WORLD(), 1.0), Vector3d(0, 0, 1)).IsClosed()`, true);
m("Extrude Point of a square: closed", `C("Extrude Point", SQP(), Point3d(0.5, 0.5, 2)).IsClosed()`, true);
m("Extrude Point of a square: vertices and faces", `sh(C("Extrude Point", SQP(), Point3d(0.5, 0.5, 2)))`, [5, 6]);
m("Boundary Surfaces of a circle: area within 0.5 percent of pi", `abs(C("Boundary Surfaces", [Circle(WORLD(), 1.0)]).Area() / math.pi - 1) < 0.005`, true);
m("Loft of three lines: vertices and faces", `sh(C("Loft", [Line(0, 0, 0, 1, 0, 0), Line(0, 1, 0, 1, 1, 0), Line(0, 2, 0, 1, 2, 0)], None))`, [96, 62]);
m("Edge Surface of two lines: area", `round(C("Edge Surface", Line(0, 0, 0, 1, 0, 0), Line(0, 1, 0, 1, 1, 0), None, None).Area(), 6)`, 1);
m("Surface From Points of a 3 by 2 grid: vertices and faces", `sh(C("Surface From Points", [Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(2, 0, 0), Point3d(0, 1, 0), Point3d(1, 1, 0), Point3d(2, 1, 0)], 3, False))`, [6, 2]);
m("Surface From Points of a 3 by 2 grid: area", `C("Surface From Points", [Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(2, 0, 0), Point3d(0, 1, 0), Point3d(1, 1, 0), Point3d(2, 1, 0)], 3, False).Area()`, 2);
m("Plane Surface: vertices and faces", `sh(C("Plane Surface", WORLD(), 2.0, 3.0))`, [4, 1]);
m("Pipe along a bent rail: vertices and faces", `sh(C("Pipe", GhPolyline([Point3d(0, 0, 0), Point3d(0, 0, 5), Point3d(5, 0, 5)]), 1.0, 0))`, [36, 24]);
m("Sphere has one part", `len(C("Sphere", WORLD(), 1.0).parts)`, 1);
m("Cylinder is closed", `C("Cylinder", WORLD(), 1.0, 2.0).IsClosed()`, true);
m("Cone is closed", `C("Cone", WORLD(), 1.0, 2.0)[0].IsClosed()`, true);
m("Cap Holes keeps all eight corners", `len(C("Cap Holes", OPENBOX()).vertices)`, 8);
m("Mesh | Curve: the first crossing is on the bottom", `V3(C("Mesh | Curve", C("Box", WORLD(), 2.0, 3.0, 4.0), Line(1, 1, -1, 1, 1, 5), outs=["X", "F"])[0][0])`, [1, 1, 0]);
m("Brep | Line: the second point is on the top", `V3(C("Brep | Line", C("Box", WORLD(), 2.0, 3.0, 4.0), Line(1, 1, -1, 1, 1, 5), outs=["C", "P"])[1][1])`, [1, 1, 4]);
m("Brep | Plane: every point is on the cutting plane", `all(abs(p.Z - 2) < 1e-9 for p in C("Brep | Plane", C("Box", WORLD(), 2.0, 3.0, 4.0), Plane(Point3d(0, 0, 2), Vector3d(1, 0, 0), Vector3d(0, 1, 0)), outs=["C", "P"])[1])`, true);
m("Mesh | Ray: the hit faces are whole numbers", `[type(f).__name__ for f in C("Mesh | Ray", C("Box", WORLD(), 2.0, 3.0, 4.0), Point3d(1, 1, -1), Vector3d(0, 0, 1))[1]]`, ["int", "int"]);
m("Evaluate Surface at the far corner", `V3(C("Evaluate Surface", C("Plane Surface", WORLD(), 2.0, 3.0), Point3d(1, 0, 0), outs=["P", "N", "F"])[0])`, [2, 0, 0]);
m("Divide Surface first point", `V3(C("Divide Surface", C("Plane Surface", WORLD(), 2.0, 3.0), 2, 3)[0][0])`, [0, 0, 0]);
m("Surface Closest Point outside a corner: the corner", `V3(C("Surface Closest Point", Point3d(5, 5, 0), C("Plane Surface", WORLD(), 2.0, 3.0), outs=["P", "UV", "D"])[0])`, [2, 3, 0]);
m("Surface Closest Point outside a corner: distance", `round(C("Surface Closest Point", Point3d(5, 5, 0), C("Plane Surface", WORLD(), 2.0, 3.0), outs=["P", "UV", "D"])[2], 4)`, 3.6056);
m("Dimensions of a mesh with no grid", `list(C("Dimensions", SQ()))`, [null, null]);
m("Is Planar: a bent quad within a loose tolerance", `C("Is Planar", GhMesh([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 1), Point3d(0, 1, 0)], [(0, 1, 2, 3)]), 2.0)[0]`, true);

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
// (ports and statuses; the geometry outputs are text in the report, so only their branch paths are compared)
type V = { path: number[]; type: string; value: unknown };
const n = (x: number): V => ({ path: [0], type: "number", value: x });
const pt = (x: number, y: number, z: number): V => ({ path: [0], type: "point", value: { X: x, Y: y, Z: z } });
const iv = (a: number, b: number): V => ({ path: [0], type: "interval", value: { A: a, B: b } });
const pl = (): V => ({ path: [0], type: "plane", value: { Ox: 0, Oy: 0, Oz: 0, Xx: 1, Xy: 0, Xz: 0, Yx: 0, Yy: 1, Yz: 0 } });
type Inp = { nick: string; access: "item" | "list"; vals: V[] };
const I = (nick: string, ...vals: V[]): Inp => ({ nick, access: "item", vals });
const L = (nick: string, ...vals: V[]): Inp => ({ nick, access: "list", vals });
type SRow = { name: string; inputs: Inp[]; status: string; branches: [string, number][]; nout: number };
const SOLVER: SRow[] = [];
// a sphere: one mesh (one branch) at {0}
SOLVER.push({ name: "Sphere", inputs: [I("Base", pl()), I("Radius", n(2))], status: "ok", branches: [["{0}", 1]], nout: 1 });
// a sphere for each radius in a list: two meshes at {0}
SOLVER.push({ name: "Sphere", inputs: [I("Base", pl()), I("Radius", n(1), n(2))], status: "ok", branches: [["{0}", 2]], nout: 1 });
// Box with three sizes as items: one mesh per call, all at {0}
SOLVER.push({ name: "Box", inputs: [I("Base", pl()), I("X size", n(1)), I("Y size", n(2)), I("Z size", n(3))], status: "ok", branches: [["{0}", 1]], nout: 1 });
// Cylinder: a list of radii gives one cylinder per radius
SOLVER.push({ name: "Cylinder", inputs: [I("Base", pl()), I("Radius", n(1), n(2)), I("Length", n(1))], status: "ok", branches: [["{0}", 2]], nout: 1 });
// a boolean operation is not built: unknown component, with its own message
SOLVER.push({ name: "Solid Union", inputs: [L("Brep A", n(1)), L("Brep B", n(2))], status: "unknown component", branches: [], nout: 1 });
// Plane Surface with numbers: one surface
SOLVER.push({ name: "Plane Surface", inputs: [I("Plane", pl()), I("X", iv(0, 2)), I("Y", iv(0, 3))], status: "ok", branches: [["{0}", 1]], nout: 1 });
// a 4Point Surface from four points: one surface
SOLVER.push({ name: "4Point Surface", inputs: [I("A", pt(0, 0, 0)), I("B", pt(1, 0, 0)), I("C", pt(1, 1, 0)), I("D", pt(0, 1, 0))], status: "ok", branches: [["{0}", 1]], nout: 1 });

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
    out.append(solve({"name": "surface-rows", "pluginVersion": None, "objects": [d], "wires": [], "groups": [], "libraries": []}, run_scripts=False, full=True))
print(json.dumps(out))
`;
const solved = ranRhino(SOLVE_DRIVER.replace("__DEF__", JSON.stringify(JSON.stringify(SOLVER.map((r, k) => solverDefn(r, k))))));
const reports: any[] = JSON.parse(solved.printed.trim().split("\n").pop()!);
SOLVER.forEach((row, k) => {
  const o = reports[k].objects.find((x: any) => x.id === `s${k}`);
  same(`solver ${row.name} ${k}: status`, o.status, row.status);
  if (row.status !== "ok") return;
  const got = (o.outputs[0]?.branches ?? []).map((br: any) => [br.path, br.count]);
  same(`solver ${row.name} ${k}: branches`, got, row.branches);
});

if (failures.length) {
  console.log(failures.join("\n"));
  assert.fail(`${failures.length} of ${count} assertions failed`);
}
assert.ok(count >= 130, `only ${count} assertions`);
console.log(`Grasshopper surface components: ok (${count} assertions)`);
