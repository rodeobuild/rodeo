// Node check of the Rhino library's curves (rhinoscriptsyntax curve.py): drawing and reading lines, polylines,
// circles, arcs, ellipses, rectangles and curves; their points, domains, lengths and intersections; and the edits
// (close, reverse, join, explode, offset, divide, split, trim, extend). Each assertion is counted; the check fails
// below 220. Objects already in the drawing are shaped like runner.ts's snapshot().
// Run from web/: npx tsx src/features/python/rhino/curves.check.ts

import assert from "node:assert/strict";
import { blankSnapshot, LAYER, runRhino, type SnapObject, type Snapshot, type VsOutcome } from "./rhinoCheck.ts";

let count = 0;
/** One assertion: equal, by deep comparison. */
function expect(label: string, actual: unknown, want: unknown): void {
  count++;
  assert.deepEqual(actual, want, label);
}
/** One assertion: the script failed with this error, and its message names `text`. */
function fails(label: string, r: VsOutcome, name: string, text: string): void {
  count++;
  assert.equal(r.error?.name, name, `${label}: ${r.error?.message ?? "no error"}`);
  assert.ok(String(r.error?.message).includes(text), `${label}: message "${r.error?.message}" lacks "${text}"`);
}
/** The printed text, trimmed. */
const said = (r: VsOutcome): string => r.printed.trim();
/** A number as Python prints it after the script's R() rounding (4 places, always with a point). */
function pyf(v: number): string {
  const s = String(Math.round(v * 1e4) / 1e4);
  return s.includes(".") || s.includes("e") ? s : `${s}.0`;
}

/** The preamble: rhinoscriptsyntax, and R(), which rounds numbers and turns tuples into lists for printing. */
const P = `import rhinoscriptsyntax as rs
def R(v):
    if hasattr(v, "X") and hasattr(v, "Y") and hasattr(v, "Z"):
        return [R(v.X), R(v.Y), R(v.Z)]
    if isinstance(v, float):
        return round(v, 4)
    if isinstance(v, (list, tuple)):
        return [R(x) for x in v]
    return v
`;

/** A drawing with the objects the tests read: lines, a circle, an open polyline, a closed rectangle, an arc, text. */
function drawing(): Snapshot {
  const snap = blankSnapshot();
  const attrs = (snap.classes as unknown as Array<{ attrs: Record<string, number> }>)[0]!.attrs;
  const base = (id: string, type: number, typeName: string, shape: any, bbox: number[]): SnapObject => ({
    id, type, typeName, layer: LAYER, parent: null, cls: "None", name: "", bbox, attrs, sym: null, records: {}, shape,
  });
  snap.objects.push(
    base("obj-1", 2, "line", { kind: "line", pts: [[0, 0], [10, 0]], closed: false }, [0, 0, 10, 0]),
    base("obj-2", 2, "line", { kind: "line", pts: [[0, 5], [10, 5]], closed: false }, [0, 5, 10, 5]),
    base("obj-3", 4, "circle", { kind: "arc", center: [20, 0], rx: 5, ry: 5, start: 0, sweep: 360 }, [15, -5, 25, 5]),
    base("obj-4", 21, "polyline", { kind: "polyline", pts: [[30, 0], [40, 0], [40, 10]], closed: false }, [30, 0, 40, 10]),
    base("obj-5", 21, "polygon", { kind: "polygon", pts: [[50, 0], [60, 0], [60, 10], [50, 10]], closed: true }, [50, 0, 60, 10]),
    base("obj-6", 8, "text", { kind: "text", at: [70, 0], text: "hi", size: 2.5 }, [70, 0, 75, 3]),
    base("obj-7", 4, "arc", { kind: "arc", center: [0, 30], rx: 10, ry: 10, start: 0, sweep: 90 }, [0, 30, 10, 40]),
  );
  return snap;
}

/** Runs a script over the drawing and expects its printed text. */
function out(label: string, body: string, want: string): VsOutcome {
  const r = runRhino(P + body, { snapshot: drawing() });
  assert.equal(r.error, null, `${label}: ${r.error?.name}: ${r.error?.message}`);
  expect(label, said(r), want);
  return r;
}
/** Runs a script over the drawing and expects it to fail with a NotImplementedError naming `text`. */
function unsupported(label: string, body: string, text: string): void {
  fails(label, runRhino(P + body, { snapshot: drawing() }), "NotImplementedError", text);
}

// ---- predicates over the drawing's objects: each curve against each question ---------------------

const OBJECTS = ["obj-1", "obj-2", "obj-3", "obj-4", "obj-5", "obj-6", "obj-7"];
const PREDICATES: Array<[string, Record<string, boolean>]> = [
  // [question, the answer for each object above]
  ["IsCurve", { "obj-1": true, "obj-2": true, "obj-3": true, "obj-4": true, "obj-5": true, "obj-6": false, "obj-7": true }],
  ["IsLine", { "obj-1": true, "obj-2": true, "obj-3": false, "obj-4": false, "obj-5": false, "obj-6": false, "obj-7": false }],
  ["IsPolyline", { "obj-1": false, "obj-2": false, "obj-3": false, "obj-4": true, "obj-5": true, "obj-6": false, "obj-7": false }],
  ["IsCircle", { "obj-1": false, "obj-2": false, "obj-3": true, "obj-4": false, "obj-5": false, "obj-6": false, "obj-7": false }],
  ["IsArc", { "obj-1": false, "obj-2": false, "obj-3": false, "obj-4": false, "obj-5": false, "obj-6": false, "obj-7": true }],
  ["IsEllipse", { "obj-1": false, "obj-2": false, "obj-3": false, "obj-4": false, "obj-5": false, "obj-6": false, "obj-7": false }],
  ["IsCurveClosed", { "obj-1": false, "obj-2": false, "obj-3": true, "obj-4": false, "obj-5": true, "obj-6": false, "obj-7": false }],
];
for (const [fn, answers] of PREDICATES) {
  for (const id of OBJECTS) {
    out(`${fn}(${id})`, `print(rs.${fn}("${id}"))`, answers[id] ? "True" : "False");
  }
}

// ---- points, domains and edit points of the drawing's curves ----------------------------------

out("CurveStartPoint of a line", `print(R(rs.CurveStartPoint("obj-1")))`, "[0.0, 0.0, 0.0]");
out("CurveEndPoint of a line", `print(R(rs.CurveEndPoint("obj-1")))`, "[10.0, 0.0, 0.0]");
out("CurveMidPoint of a line", `print(R(rs.CurveMidPoint("obj-1")))`, "[5.0, 0.0, 0.0]");
out("CurveStartPoint of an arc", `print(R(rs.CurveStartPoint("obj-7")))`, "[10.0, 30.0, 0.0]");
out("CurveEndPoint of an arc", `print(R(rs.CurveEndPoint("obj-7")))`, "[0.0, 40.0, 0.0]");
out("CurveEndPoint of a polyline", `print(R(rs.CurveEndPoint("obj-4")))`, "[40.0, 10.0, 0.0]");
out("CurvePoints of a polyline", `print(R(rs.CurvePoints("obj-4")))`, "[[30.0, 0.0, 0.0], [40.0, 0.0, 0.0], [40.0, 10.0, 0.0]]");
out("PolylineVertices of a polyline", `print(len(rs.PolylineVertices("obj-4")))`, "3");
out("CurveEditPoints of a line", `print(len(rs.CurveEditPoints("obj-1")))`, "2");
out("CurveEditPoints of a polyline", `print(len(rs.CurveEditPoints("obj-4")))`, "3");
out("CurvePointCount of a polyline", `print(rs.CurvePointCount("obj-4"))`, "3");
out("CurveDomain of a line", `print(R(rs.CurveDomain("obj-1")))`, "[0.0, 1.0]");
out("CurveDomain of a polyline", `print(R(rs.CurveDomain("obj-4")))`, "[0.0, 2.0]");
out("CurveDomain of an arc", `print(R(rs.CurveDomain("obj-7")))`, "[0.0, 1.5708]");
out("CurveDegree of a line", `print(rs.CurveDegree("obj-1"))`, "1");
out("CurveDegree of a polyline", `print(rs.CurveDegree("obj-4"))`, "1");
out("CurveDegree of an arc", `print(rs.CurveDegree("obj-7"))`, "2");
out("CurveDim of a curve", `print(rs.CurveDim("obj-1"))`, "3");
out("CurveSeam of a closed rectangle", `print(rs.CurveSeam("obj-5", 0.0))`, "False");
out("IsCurvePeriodic of a circle", `print(rs.IsCurvePeriodic("obj-3"))`, "True");
out("IsCurvePeriodic of a line", `print(rs.IsCurvePeriodic("obj-1"))`, "False");
out("IsCurveLinear of a line", `print(rs.IsCurveLinear("obj-1"))`, "True");
out("IsCurveLinear of a circle", `print(rs.IsCurveLinear("obj-3"))`, "False");
out("IsCurvePlanar of a polyline", `print(rs.IsCurvePlanar("obj-4"))`, "True");
out("IsCurveInPlane of a polyline in the world plane", `print(rs.IsCurveInPlane("obj-4"))`, "True");
out("IsPointOnCurve on a line", `print(rs.IsPointOnCurve("obj-1", (5, 0)))`, "True");
out("IsPointOnCurve off a line", `print(rs.IsPointOnCurve("obj-1", (5, 1)))`, "False");
out("IsPointOnCurve on a circle", `print(rs.IsPointOnCurve("obj-3", (25, 0)))`, "True");
out("IsPointOnCurve at a circle's centre", `print(rs.IsPointOnCurve("obj-3", (20, 0)))`, "False");
out("PointInPlanarClosedCurve inside a rectangle", `print(rs.PointInPlanarClosedCurve((55, 5), "obj-5"))`, "1");
out("PointInPlanarClosedCurve outside a rectangle", `print(rs.PointInPlanarClosedCurve((0, 0), "obj-5"))`, "0");
out("CurveDirectionsMatch of parallel lines going the same way", `a = rs.AddLine((0, 5), (10, 5))\nprint(rs.CurveDirectionsMatch("obj-1", a))`, "True");
out("CurveDirectionsMatch of parallel lines going opposite ways", `a = rs.AddLine((10, 5), (0, 5))\nprint(rs.CurveDirectionsMatch("obj-1", a))`, "False");
out("CurveEndPoint of an added line", `a = rs.AddLine((1, 1), (4, 5))\nprint(R(rs.CurveEndPoint(a)))`, "[4.0, 5.0, 0.0]");

// ---- evaluation: parameters, closest points, tangents, arc length --------------------------------

out("EvaluateCurve at the middle of a line", `print(R(rs.EvaluateCurve("obj-1", 0.5)))`, "[5.0, 0.0, 0.0]");
out("EvaluateCurve at the end of a line", `print(R(rs.EvaluateCurve("obj-1", 1.0)))`, "[10.0, 0.0, 0.0]");
out("EvaluateCurve at the start of a polyline", `print(R(rs.EvaluateCurve("obj-4", 0.0)))`, "[30.0, 0.0, 0.0]");
out("CurveNormalizedParameter on a line", `print(R(rs.CurveNormalizedParameter("obj-1", 0.25)))`, "0.25");
out("CurveClosestPoint on a line", `print(R(rs.CurveClosestPoint("obj-1", (5, 3))))`, "0.5");
out("CurveTangent of a line", `print(R(rs.CurveTangent("obj-1", 0.5)))`, "[1.0, 0.0, 0.0]");
out("CurveArcLengthPoint from the start", `print(R(rs.CurveArcLengthPoint("obj-1", 4)))`, "[4.0, 0.0, 0.0]");
out("CurveArcLengthPoint from the end", `print(R(rs.CurveArcLengthPoint("obj-1", 4, False)))`, "[6.0, 0.0, 0.0]");
out("CurveParameter of a point on a line", `print(R(rs.CurveParameter("obj-1", point=(5, 0))))`, "0.5");
out("CurveAreaCentroid of a rectangle", `print(R(rs.CurveAreaCentroid("obj-5")[0]))`, "[55.0, 5.0, 0.0]");
out("CurveArea of a rectangle", `print(R(rs.CurveArea("obj-5")[0]))`, "100.0");

// ---- lengths: the drawing's curves, and generated ones --------------------------------------------

out("CurveLength of a line", `print(R(rs.CurveLength("obj-1")))`, "10.0");
out("CurveLength of a circle", `print(R(rs.CurveLength("obj-3")))`, pyf(2 * Math.PI * 5));
out("CurveLength of a quarter arc", `print(R(rs.CurveLength("obj-7")))`, pyf(10 * Math.PI / 2));
out("CurveLength of an open polyline", `print(R(rs.CurveLength("obj-4")))`, "20.0");
out("CurveLength of a closed rectangle", `print(R(rs.CurveLength("obj-5")))`, "40.0");

// Lines of known length, from one point to another.
const LINES: Array<[number[], number[], number]> = [
  [[0, 0], [3, 4], 5], [[0, 0], [0, 7], 7], [[1, 1], [4, 5], 5], [[0, 0], [6, 8], 10], [[2, 0], [2, 9], 9],
  [[-3, -4], [0, 0], 5], [[5, 12], [0, 0], 13], [[0, 0], [1, 0], 1], [[10, 10], [10, 30], 20], [[0, 0], [0, 0.5], 0.5],
  [[0, 0], [12, 16], 20], [[-1, 2], [-1, -6], 8],
];
for (const [a, b, len] of LINES) {
  out(`CurveLength of a line from (${a}) to (${b})`, `print(R(rs.CurveLength(rs.AddLine((${a[0]}, ${a[1]}), (${b[0]}, ${b[1]})))))`, pyf(len));
}

// Polylines with known lengths.
const POLYS: Array<[string, number]> = [
  ["[(0, 0), (3, 0), (3, 4)]", 7], ["[(0, 0), (0, 1), (1, 1), (1, 0)]", 3], ["[(0, 0), (10, 0), (10, 10), (0, 10)]", 30],
  ["[(0, 0), (6, 8)]", 10], ["[(1, 1), (2, 2), (3, 3), (4, 4)]", 3 * Math.SQRT2],
];
for (const [pts, len] of POLYS) {
  out(`CurveLength of polyline ${pts}`, `print(R(rs.CurveLength(rs.AddPolyline(${pts}))))`, pyf(len));
}

// Circles of known radius, centred at (3, 4).
for (const r of [1, 2.5, 5, 10, 25, 100]) {
  out(`CircleRadius of radius ${r}`, `c = rs.AddCircle((3, 4), ${r})\nprint(R(rs.CircleRadius(c)))`, pyf(r));
  out(`CircleCircumference of radius ${r}`, `c = rs.AddCircle((3, 4), ${r})\nprint(R(rs.CircleCircumference(c)))`, pyf(2 * Math.PI * r));
  out(`CircleCenterPoint of radius ${r}`, `c = rs.AddCircle((3, 4), ${r})\nprint(R(rs.CircleCenterPoint(c)))`, "[3.0, 4.0, 0.0]");
}
out("IsCircle of an added circle", `print(rs.IsCircle(rs.AddCircle((0, 0), 5)))`, "True");
out("IsCurveClosed of an added circle", `print(rs.IsCurveClosed(rs.AddCircle((0, 0), 5)))`, "True");
out("CircleCenterPoint of a three-point circle", `print(R(rs.CircleCenterPoint(rs.AddCircle3Pt((0, 0), (10, 0), (0, 10)))))`, "[5.0, 5.0, 0.0]");
out("CircleRadius of a three-point circle", `print(R(rs.CircleRadius(rs.AddCircle3Pt((0, 0), (10, 0), (0, 10)))))`, pyf(5 * Math.SQRT2));
out("CircleRadius of a right-angle circle", `print(R(rs.CircleRadius(rs.AddCircle3Pt((0, 0), (1, 0), (0, 1)))))`, "0.7071");
out("IsCircle of a three-point circle", `print(rs.IsCircle(rs.AddCircle3Pt((0, 0), (10, 0), (0, 10))))`, "True");

// Arcs through three points, of known radius and sweep.
for (const r of [2, 5, 10, 40]) {
  out(`AddArc3Pt semicircle radius ${r}: angle`, `a = rs.AddArc3Pt((${r}, 0), (-${r}, 0), (0, ${r}))\nprint(R(rs.ArcAngle(a)))`, "180.0");
  out(`AddArc3Pt semicircle radius ${r}: radius`, `a = rs.AddArc3Pt((${r}, 0), (-${r}, 0), (0, ${r}))\nprint(R(rs.ArcRadius(a)))`, pyf(r));
  out(`AddArc3Pt semicircle radius ${r}: centre`, `a = rs.AddArc3Pt((${r}, 0), (-${r}, 0), (0, ${r}))\nprint(R(rs.ArcCenterPoint(a)))`, "[0.0, 0.0, 0.0]");
}
out("AddArc3Pt quarter arc: angle", `a = rs.AddArc3Pt((10, 0), (0, 10), (7.0710678, 7.0710678))\nprint(R(rs.ArcAngle(a)))`, "90.0");
out("AddArc3Pt quarter arc: midpoint", `a = rs.AddArc3Pt((10, 0), (0, 10), (7.0710678, 7.0710678))\nprint(R(rs.ArcMidPoint(a)))`, "[7.0711, 7.0711, 0.0]");
out("IsArc of an added arc", `print(rs.IsArc(rs.AddArc3Pt((10, 0), (0, 10), (7.0710678, 7.0710678))))`, "True");
out("IsCurveClosed of an added arc", `print(rs.IsCurveClosed(rs.AddArc3Pt((10, 0), (0, 10), (7.0710678, 7.0710678))))`, "False");
out("ArcAngle of the drawn arc", `print(R(rs.ArcAngle("obj-7")))`, "90.0");
out("ArcRadius of the drawn arc", `print(R(rs.ArcRadius("obj-7")))`, "10.0");
out("ArcCenterPoint of the drawn arc", `print(R(rs.ArcCenterPoint("obj-7")))`, "[0.0, 30.0, 0.0]");
out("ArcMidPoint of the drawn arc", `print(R(rs.ArcMidPoint("obj-7")))`, "[7.0711, 37.0711, 0.0]");
out("CircleRadius of the drawn circle", `print(R(rs.CircleRadius("obj-3")))`, "5.0");
out("CircleCenterPoint of the drawn circle", `print(R(rs.CircleCenterPoint("obj-3")))`, "[20.0, 0.0, 0.0]");
out("CircleCircumference of the drawn circle", `print(R(rs.CircleCircumference("obj-3")))`, pyf(2 * Math.PI * 5));
out("ArcAngle of a circle, not an arc", `print(rs.ArcRadius("obj-1"))`, "None");
out("CircleRadius of an arc is None", `print(rs.CircleRadius("obj-7"))`, "None");
out("IsEllipse of an added ellipse", `print(rs.IsEllipse(rs.AddEllipse((0, 0), 5, 3)))`, "True");
out("EllipseCenterPoint of an added ellipse", `print(R(rs.EllipseCenterPoint(rs.AddEllipse((4, 2), 5, 3))))`, "[4.0, 2.0, 0.0]");
out("EllipseQuadPoints of an added ellipse", `print(len(rs.EllipseQuadPoints(rs.AddEllipse((0, 0), 5, 3))))`, "4");
out("IsEllipse of a circle", `print(rs.IsEllipse("obj-3"))`, "False");

// Rectangles: closed polylines with known perimeter.
out("AddRectangle is a closed curve", `print(rs.IsCurveClosed(rs.AddRectangle((0, 0), 4, 3)))`, "True");
out("AddRectangle is a polyline", `print(rs.IsPolyline(rs.AddRectangle((0, 0), 4, 3)))`, "True");
out("AddRectangle perimeter", `print(R(rs.CurveLength(rs.AddRectangle((0, 0), 4, 3))))`, "14.0");
for (const [w, h] of [[1, 1], [2, 5], [10, 4], [7, 0.5]]) {
  out(`AddRectangle ${w} by ${h} perimeter`, `print(R(rs.CurveLength(rs.AddRectangle((0, 0), ${w}, ${h}))))`, pyf(2 * (w + h)));
}

// Splines and spirals: curves of the right kind.
out("AddCurve through points is a curve", `print(rs.IsCurve(rs.AddCurve([(0, 0), (1, 2), (2, 0)], 2)))`, "True");
out("AddCurve through points keeps its start", `print(R(rs.CurveStartPoint(rs.AddCurve([(0, 0), (1, 2), (2, 0)], 2))))`, "[0.0, 0.0, 0.0]");
out("AddCurve through points keeps its end", `print(R(rs.CurveEndPoint(rs.AddCurve([(0, 0), (1, 2), (2, 0)], 2))))`, "[2.0, 0.0, 0.0]");
out("AddCurve with a degree", `print(rs.IsCurve(rs.AddCurve([(0, 0), (1, 2), (2, 0), (3, 1)], 2)))`, "True");
out("AddInterpCurve through points is a curve", `print(rs.IsCurve(rs.AddInterpCurve([(0, 0), (4, 3), (8, 0)])))`, "True");
out("AddSpiral is a curve", `print(rs.IsCurve(rs.AddSpiral((0, 0), (5, 0), 2, 2, 1)))`, "True");
out("AddNurbsCurve without weights is a curve", `print(rs.IsCurve(rs.AddNurbsCurve([(0, 0), (1, 2), (2, 0), (3, 2)], [0, 0, 0, 0, 1, 1, 1, 1], 3)))`, "True");
unsupported("AddNurbsCurve with weights", `rs.AddNurbsCurve([(0, 0), (1, 2), (2, 0)], None, 2, [1, 2, 1])`, "weights");
unsupported("AddInterpCurve with a start tangent", `rs.AddInterpCurve([(0, 0), (4, 3)], 3, 0, (1, 0, 0))`, "tangents");
unsupported("AddInterpCurve with a chord-length knot style", `rs.AddInterpCurve([(0, 0), (4, 3)], 3, 1)`, "knotstyle");

// ---- making curves in place: polylines, arcs and circles from the same drawing ----------------

out("AddLine returns an id", `print(bool(rs.AddLine((0, 0), (1, 0))))`, "True");
out("AddPolyline with replace_id deletes the old polyline", `p = rs.AddPolyline([(0, 0), (3, 0)])\nq = rs.AddPolyline([(0, 0), (3, 0), (3, 4)], p)\nprint(rs.IsObject(p))`, "False");
out("AddPolyline replaced has its new length", `p = rs.AddPolyline([(0, 0), (3, 0)])\nq = rs.AddPolyline([(0, 0), (3, 0), (3, 4)], p)\nprint(R(rs.CurveLength(q)))`, "7.0");
out("AddEllipse3Pt is an ellipse or circle", `print(rs.IsCurve(rs.AddEllipse3Pt((0, 0), (5, 0), (0, 3))))`, "True");
out("ReverseCurve of a line swaps its ends", `a = rs.AddLine((0, 0), (10, 0))\nrs.ReverseCurve(a)\nprint(R(rs.CurveStartPoint(a)))`, "[10.0, 0.0, 0.0]");
out("ReverseCurve of a line swaps its end", `a = rs.AddLine((0, 0), (10, 0))\nrs.ReverseCurve(a)\nprint(R(rs.CurveEndPoint(a)))`, "[0.0, 0.0, 0.0]");
out("ReverseCurve of a polyline swaps its ends", `p = rs.AddPolyline([(0, 0), (3, 0), (3, 4)])\nrs.ReverseCurve(p)\nprint(R(rs.CurveStartPoint(p)))`, "[3.0, 4.0, 0.0]");
out("ReverseCurve keeps the length", `p = rs.AddPolyline([(0, 0), (3, 0), (3, 4)])\nrs.ReverseCurve(p)\nprint(R(rs.CurveLength(p)))`, "7.0");
out("CloseCurve closes an open polyline", `p = rs.AddPolyline([(0, 0), (3, 0), (3, 4)])\nrs.CloseCurve(p)\nprint(rs.IsCurveClosed(p))`, "True");
out("CloseCurve adds the closing side", `p = rs.AddPolyline([(0, 0), (3, 0), (3, 4)])\nrs.CloseCurve(p)\nprint(R(rs.CurveLength(p)))`, "12.0");

// ---- join, explode, offset, divide, split, trim, extend ---------------------------------------

out("JoinCurves of two lines that meet", `a = rs.AddLine((0, 0), (10, 0))\nb = rs.AddLine((10, 0), (10, 10))\nj = rs.JoinCurves([a, b])\nprint(len(j))`, "1");
out("JoinCurves gives the joined length", `a = rs.AddLine((0, 0), (10, 0))\nb = rs.AddLine((10, 0), (10, 10))\nj = rs.JoinCurves([a, b])\nprint(R(rs.CurveLength(j[0])))`, "20.0");
out("JoinCurves with delete_input removes the first line", `a = rs.AddLine((0, 0), (10, 0))\nb = rs.AddLine((10, 0), (10, 10))\nj = rs.JoinCurves([a, b], True)\nprint(rs.IsObject(a))`, "False");
out("JoinCurves with delete_input removes the second line", `a = rs.AddLine((0, 0), (10, 0))\nb = rs.AddLine((10, 0), (10, 10))\nj = rs.JoinCurves([a, b], True)\nprint(rs.IsObject(b))`, "False");
out("JoinCurves without delete_input keeps the first line", `a = rs.AddLine((0, 0), (10, 0))\nb = rs.AddLine((10, 0), (10, 10))\nj = rs.JoinCurves([a, b])\nprint(rs.IsObject(a))`, "True");
out("JoinCurves of three lines in a chain", `a = rs.AddLine((0, 0), (1, 0))\nb = rs.AddLine((1, 0), (1, 1))\nc = rs.AddLine((1, 1), (2, 1))\nj = rs.JoinCurves([a, b, c])\nprint(R(rs.CurveLength(j[0])))`, "3.0");
unsupported("JoinCurves with an arc", `a = rs.AddArc3Pt((10, 0), (0, 10), (7.0710678, 7.0710678))\nb = rs.AddLine((10, 0), (20, 0))\nrs.JoinCurves([a, b])`, "arcs");
out("ExplodeCurves of a polyline gives its segments", `p = rs.AddPolyline([(0, 0), (3, 0), (3, 4)])\ne = rs.ExplodeCurves([p])\nprint(len(e))`, "2");
out("ExplodeCurves of a line leaves it out of the list", `a = rs.AddLine((0, 0), (1, 0))\nprint(len(rs.ExplodeCurves([a])))`, "0");
out("ExplodeCurves of a polyline's first segment is a line", `p = rs.AddPolyline([(0, 0), (3, 0), (3, 4)])\ne = rs.ExplodeCurves([p])\nprint(rs.IsLine(e[0]))`, "True");
out("ExplodeCurves of a polyline's second segment length", `p = rs.AddPolyline([(0, 0), (3, 0), (3, 4)])\ne = rs.ExplodeCurves([p])\nprint(R(rs.CurveLength(e[1])))`, "4.0");
out("ExplodeCurves with delete_input removes the polyline", `p = rs.AddPolyline([(0, 0), (3, 0), (3, 4)])\nrs.ExplodeCurves([p], True)\nprint(rs.IsObject(p))`, "False");
out("OffsetCurve of a line gives one curve", `o = rs.OffsetCurve("obj-1", (0, 5), 5)\nprint(len(o))`, "1");
out("OffsetCurve of a line moves it to the side", `o = rs.OffsetCurve("obj-1", (0, 5), 5)\nprint(R(rs.CurveStartPoint(o[0])))`, "[0.0, 5.0, 0.0]");
out("OffsetCurve of a line keeps its length", `o = rs.OffsetCurve("obj-1", (0, 5), 5)\nprint(R(rs.CurveLength(o[0])))`, "10.0");
out("OffsetCurve of a circle outward is a circle", `o = rs.OffsetCurve("obj-3", (30, 0), 2)\nprint(R(rs.CircleRadius(o[0])))`, "7.0");
unsupported("OffsetCurve with a round corner style", `rs.OffsetCurve("obj-4", (0, 0), 1, None, 2)`, "style");
out("DivideCurve of a line gives points", `print(len(rs.DivideCurve("obj-1", 4)))`, "5");
out("DivideCurve of a line gives its first point", `print(R(rs.DivideCurve("obj-1", 4)[0]))`, "[0.0, 0.0, 0.0]");
out("DivideCurve of a line gives its quarter point", `print(R(rs.DivideCurve("obj-1", 4)[1]))`, "[2.5, 0.0, 0.0]");
unsupported("DivideCurveLength without points", `rs.DivideCurveLength("obj-1", 2, False, False)`, "parameters");
unsupported("DivideCurveEquidistant without points", `rs.DivideCurveEquidistant("obj-1", 2, False, False)`, "parameters");
out("SplitCurve of a line gives two pieces", `a = rs.AddLine((0, 0), (10, 0))\nr = rs.SplitCurve(a, 0.5, False)\nprint(len(r))`, "2");
out("SplitCurve of a line keeps the first piece's length", `a = rs.AddLine((0, 0), (10, 0))\nr = rs.SplitCurve(a, 0.5, False)\nprint(R(rs.CurveLength(r[0])))`, "5.0");
out("SplitCurve with delete_input removes the line", `a = rs.AddLine((0, 0), (10, 0))\nrs.SplitCurve(a, 0.5, True)\nprint(rs.IsObject(a))`, "False");
unsupported("SplitCurve of a circle", `c = rs.AddCircle((0, 0), 5)\nrs.SplitCurve(c, 1.0)`, "circles");
out("TrimCurve keeps the interval", `a = rs.AddLine((0, 0), (10, 0))\nt = rs.TrimCurve(a, (0, 0.5), False)\nprint(R(rs.CurveLength(t)))`, "5.0");
unsupported("TrimCurve with a decreasing interval", `a = rs.AddLine((0, 0), (10, 0))\nrs.TrimCurve(a, (0.8, 0.2))`, "decreasing");
out("ExtendCurveLength extends a line's end", `a = rs.AddLine((0, 0), (10, 0))\nrs.ExtendCurveLength(a, 0, 1, 5)\nprint(R(rs.CurveEndPoint(a)))`, "[15.0, 0.0, 0.0]");
out("ExtendCurveLength extends a line's length", `a = rs.AddLine((0, 0), (10, 0))\nrs.ExtendCurveLength(a, 0, 1, 5)\nprint(R(rs.CurveLength(a)))`, "15.0");
unsupported("ExtendCurveLength of a polyline", `p = rs.AddPolyline([(0, 0), (3, 0), (3, 4)])\nrs.ExtendCurveLength(p, 1, 1, 5)`, "line extension");
out("SimplifyCurve reports done", `print(rs.SimplifyCurve("obj-4"))`, "True");
unsupported("MakeCurveNonPeriodic of a circle", `rs.MakeCurveNonPeriodic("obj-3")`, "circles");
out("ChangeCurveDegree is not changed", `print(rs.ChangeCurveDegree("obj-1", 3))`, "False");
out("LineFitFromPoints of points on a line gives its ends", `print(len(rs.LineFitFromPoints([(0, 0), (5, 5), (10, 10)])))`, "2");

// ---- intersections -----------------------------------------------------------------------------

out("CurveCurveIntersection of parallel lines finds none", `print(rs.CurveCurveIntersection("obj-1", "obj-2"))`, "None");
out("CurveCurveIntersection of a line crossing a line", `a = rs.AddLine((5, -5), (5, 5))\nr = rs.CurveCurveIntersection("obj-1", a)\nprint(r[0][0])`, "1");
out("CurveCurveIntersection of a line crossing a line gives the point", `a = rs.AddLine((5, -5), (5, 5))\nr = rs.CurveCurveIntersection("obj-1", a)\nprint(R(r[0][1]))`, "[5.0, 0.0, 0.0]");
out("CurveCurveIntersection of a line through a circle finds two", `a = rs.AddLine((10, 0), (30, 0))\nr = rs.CurveCurveIntersection("obj-3", a)\nprint(len(r))`, "2");
out("CurveCurveIntersection of a line missing a circle finds none", `a = rs.AddLine((0, 20), (30, 20))\nprint(rs.CurveCurveIntersection("obj-3", a))`, "None");
out("CurveCurveIntersection of a line through a circle gives the near point", `a = rs.AddLine((10, 0), (30, 0))\nr = rs.CurveCurveIntersection("obj-3", a)\nprint(R(sorted([r[0][1], r[1][1]], key=lambda p: p[0])[0]))`, "[15.0, 0.0, 0.0]");
unsupported("CurveCurveIntersection of a curve with itself", `rs.CurveCurveIntersection("obj-4")`, "self-intersection");

// ---- the drawn curves are the same after the script runs -----------------------------------------

out("the drawn line keeps its start", `print(R(rs.CurveStartPoint("obj-2")))`, "[0.0, 5.0, 0.0]");
out("the drawn circle is still a circle", `print(rs.IsCircle("obj-3"))`, "True");
unsupported("CurveStartPoint with a new point", `rs.CurveStartPoint("obj-1", point=(1, 1))`, "moving");
unsupported("CurvePoints of an arc", `rs.CurvePoints("obj-7")`, "control points");
unsupported("CurveEditPoints of an arc", `rs.CurveEditPoints("obj-7")`, "edit points");
unsupported("CurvePointCount of an arc", `rs.CurvePointCount("obj-7")`, "control points");
unsupported("CurveLength with a sub domain", `rs.CurveLength("obj-1", -1, (0, 0.5))`, "sub_domain");

// ---- a polyline whose last point is its first is closed ---------------------------------------------

out("AddPolyline closes when the last point is the first", `c = rs.AddPolyline([(0, 0), (4, 0), (4, 3), (0, 0)])\nprint(rs.IsCurveClosed(c))`, "True");
out("a closed polyline drops the repeated point", `c = rs.AddPolyline([(0, 0), (4, 0), (4, 3), (0, 0)])\nprint(rs.PointCount(c) if hasattr(rs, "PointCount") else len(rs.CurvePoints(c)))`, "3");
out("an open polyline is not closed", `c = rs.AddPolyline([(0, 0), (4, 0), (4, 3)])\nprint(rs.IsCurveClosed(c))`, "False");
out("a closed 3D polyline is closed too", `c = rs.AddPolyline([(0, 0, 0), (4, 0, 1), (4, 3, 0), (0, 0, 0)])\nprint(rs.IsCurveClosed(c))`, "True");
out("a closed polyline is a planar surface's outline", `c = rs.AddPolyline([(0, 0), (4, 0), (4, 3), (0, 0)])\nprint(rs.IsCurveClosed(c) and rs.IsCurvePlanar(c))`, "True");
out("AddPlanarSrf takes a closed polyline", `c = rs.AddPolyline([(0, 0), (4, 0), (4, 3), (0, 0)])\nprint(len(rs.AddPlanarSrf([c])))`, "1");
out("CurveArea of a closed polyline is its area", `c = rs.AddPolyline([(0, 0), (4, 0), (4, 3), (0, 0)])\nprint(round(rs.CurveArea(c)[0], 6))`, "6.0");
out("PointInPlanarClosedCurve takes a closed polyline", `c = rs.AddPolyline([(0, 0), (4, 0), (4, 3), (0, 0)])\nprint(rs.PointInPlanarClosedCurve((3, 1), c), rs.PointInPlanarClosedCurve((1, 1), c))`, "1 0");
out("ExtrudeCurveStraight takes a closed polyline", `c = rs.AddPolyline([(0, 0), (4, 0), (4, 3), (0, 0)])\nprint(rs.ExtrudeCurveStraight(c, (0, 0, 0), (0, 0, 5)) is not None)`, "True");
out("a closed polyline of three points with a repeat is a triangle", `c = rs.AddPolyline([(0, 0), (4, 0), (0, 3), (0, 0)])\nprint(rs.IsCurveClosed(c))`, "True");

assert.ok(count >= 230, `only ${count} assertions`);
console.log(`Rhino curves: ok (${count} assertions)`);
