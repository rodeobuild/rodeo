// Node check of the Rhino library's objects (rhinoscriptsyntax object.py, selection.py and the object parts of
// group.py and block.py): copying, moving, rotating, scaling, mirroring and deleting objects, their steps, their
// questions (is it an object, a curve, selected, in a box, in a group), and their attributes (layer, name, colour,
// print width, linetype, material); and selecting objects by layer, name, colour, type and group. Each assertion
// is counted; the check fails below 150. Objects already in the drawing are shaped like runner.ts's snapshot().
// Run from web/: npx tsx src/features/python/rhino/objects.check.ts

import assert from "node:assert/strict";
import { blankSnapshot, LAYER, runRhino, ranRhino, type SnapObject, type Snapshot, type VsOutcome } from "./rhinoCheck.ts";

let count = 0;
/** One assertion: equal, by deep comparison. */
function expect(label: string, actual: unknown, want: unknown): void {
  count++;
  assert.deepEqual(actual, want, label);
}
/** One assertion: a number within rounding of its value. */
function near(label: string, actual: number, want: number): void {
  count++;
  assert.ok(Math.abs(actual - want) < 1e-6, `${label}: ${actual} is not ${want}`);
}
/** One assertion: the script failed with this error, and its message names `text`. */
function fails(label: string, r: VsOutcome, name: string, text: string): void {
  count++;
  assert.equal(r.error?.name, name, `${label}: ${r.error?.message ?? "no error"}`);
  assert.ok(String(r.error?.message).includes(text), `${label}: message "${r.error?.message}" lacks "${text}"`);
}
/** The printed text, trimmed. */
const said = (r: VsOutcome): string => r.printed.trim();
/** Every step's first word, in order. */
const kinds = (r: VsOutcome): unknown[] => r.ops.map((o) => o[0]);
/** The matrix of the transform step at index i (a 2D affine: a, b, c, d, e, f). */
const matrix = (r: VsOutcome, i: number): Record<string, number> => r.ops[i]![2] as Record<string, number>;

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

/** A drawing with the objects the tests use: two lines, a circle, an open polyline, a closed rectangle, text, an arc. */
function drawing(): Snapshot {
  const snap = blankSnapshot();
  const attrs = (snap.classes as unknown as Array<{ attrs: Record<string, number> }>)[0]!.attrs;
  const base = (id: string, type: number, typeName: string, shape: any, bbox: number[], name = ""): SnapObject => ({
    id, type, typeName, layer: LAYER, parent: null, cls: "None", name, bbox, attrs, sym: null, records: {}, shape,
  });
  snap.objects.push(
    base("obj-1", 2, "line", { kind: "line", pts: [[0, 0], [10, 0]], closed: false }, [0, 0, 10, 0], "wall"),
    base("obj-2", 2, "line", { kind: "line", pts: [[0, 5], [10, 5]], closed: false }, [0, 5, 10, 5]),
    base("obj-3", 4, "circle", { kind: "arc", center: [20, 0], rx: 5, ry: 5, start: 0, sweep: 360 }, [15, -5, 25, 5]),
    base("obj-4", 21, "polyline", { kind: "polyline", pts: [[30, 0], [40, 0], [40, 10]], closed: false }, [30, 0, 40, 10]),
    base("obj-5", 21, "polygon", { kind: "polygon", pts: [[50, 0], [60, 0], [60, 10], [50, 10]], closed: true }, [50, 0, 60, 10]),
    base("obj-6", 8, "text", { kind: "text", at: [70, 0], text: "hi", size: 2.5 }, [70, 0, 75, 3]),
    base("obj-7", 4, "arc", { kind: "arc", center: [0, 30], rx: 10, ry: 10, start: 0, sweep: 90 }, [0, 30, 10, 40]),
  );
  return snap;
}
const OBJECTS = ["obj-1", "obj-2", "obj-3", "obj-4", "obj-5", "obj-6", "obj-7"];

/** Runs a script over the drawing and expects its printed text; a script error fails with its label. */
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

// ---- every object is an object, valid, and not locked, reference, layout or solid --------------

for (const id of OBJECTS) {
  out(`IsObject(${id})`, `print(rs.IsObject("${id}"))`, "True");
  out(`IsObjectValid(${id})`, `print(rs.IsObjectValid("${id}"))`, "True");
  out(`IsObjectNormal(${id})`, `print(rs.IsObjectNormal("${id}"))`, "True");
  out(`IsObjectReference(${id})`, `print(rs.IsObjectReference("${id}"))`, "False");
  out(`IsObjectLocked(${id})`, `print(rs.IsObjectLocked("${id}"))`, "False");
  out(`IsObjectSelectable(${id})`, `print(rs.IsObjectSelectable("${id}"))`, "True");
  out(`IsLayoutObject(${id})`, `print(rs.IsLayoutObject("${id}"))`, "False");
  out(`IsVisibleInView(${id})`, `print(rs.IsVisibleInView("${id}"))`, "True");
  out(`IsObjectSelected(${id}) before selecting`, `print(rs.IsObjectSelected("${id}"))`, "False");
  out(`ObjectLayer(${id})`, `print(rs.ObjectLayer("${id}"))`, "None");
  out(`ObjectLinetype(${id})`, `print(rs.ObjectLinetype("${id}"))`, "Continuous");
  out(`ObjectMaterialIndex(${id})`, `print(rs.ObjectMaterialIndex("${id}"))`, "-1");
  out(`ObjectMaterialSource(${id})`, `print(rs.ObjectMaterialSource("${id}"))`, "0");
  out(`ObjectLinetypeSource(${id})`, `print(rs.ObjectLinetypeSource("${id}"))`, "1");
  out(`ObjectColorSource(${id})`, `print(rs.ObjectColorSource("${id}"))`, "1");
  out(`ObjectLayout(${id})`, `print(rs.ObjectLayout("${id}"))`, "None");
}
out("IsObject of a missing id", `print(rs.IsObject("obj-99"))`, "False");
out("IsObjectValid of a missing id", `print(rs.IsObjectValid("obj-99"))`, "False");
out("IsObjectSelectable of a missing id", `print(rs.IsObjectSelectable("obj-99"))`, "False");
unsupported("IsObjectSolid of a curve", `rs.IsObjectSolid("obj-1")`, "solid");
unsupported("ObjectLinetype set to a dashed linetype", `rs.ObjectLinetype("obj-1", "Dashed")`, "line type");

// ---- object types: curves share one type, text another -------------------------------------------

out("ObjectType of a line", `print(rs.ObjectType("obj-1"))`, "4");
out("ObjectType of a polyline is a curve", `print(rs.ObjectType("obj-4"))`, "4");
out("ObjectType of a circle is a curve", `print(rs.ObjectType("obj-3"))`, "4");
out("ObjectType of an arc is a curve", `print(rs.ObjectType("obj-7"))`, "4");
out("ObjectType of text is not a curve", `print(rs.ObjectType("obj-6") != 4)`, "True");
out("ObjectsByType curves are six of the seven", `print(len(rs.ObjectsByType(4)))`, "6");
out("ObjectsByType curves leave out the text", `print("obj-6" in rs.ObjectsByType(4))`, "False");
out("ObjectsByType curves include the line", `print("obj-1" in rs.ObjectsByType(4))`, "True");
out("ObjectsByType curves include the closed rectangle", `print("obj-5" in rs.ObjectsByType(4))`, "True");
out("ObjectsByType of a type nothing has", `print(rs.ObjectsByType(1))`, "[]");
out("ObjectDescription of a line names it", `print(rs.ObjectDescription("obj-1") != "")`, "True");
out("ObjectDescription of text names it", `print(rs.ObjectDescription("obj-6") != "")`, "True");

// ---- names, layers and colours of objects ----------------------------------------------------

out("ObjectName of a named line", `print(rs.ObjectName("obj-1"))`, "wall");
out("ObjectName of an unnamed line", `print(repr(rs.ObjectName("obj-2")))`, "''");
out("ObjectName set returns nothing", `print(rs.ObjectName("obj-2", "beam"))`, "None");
out("ObjectColor of a line is black", `c = rs.ObjectColor("obj-1")\nprint(c.R, c.G, c.B)`, "0 0 0");
out("ObjectColor of a line has full opacity", `c = rs.ObjectColor("obj-1")\nprint(c.A)`, "255");
out("ObjectColorSource of a line is its own (not its layer)", `print(rs.ObjectColorSource("obj-1"))`, "1");
out("ObjectPrintColor of a line is black", `c = rs.ObjectPrintColor("obj-1")\nprint(c.R, c.G, c.B)`, "0 0 0");
out("ObjectPrintWidth of a line is its line weight in mils, as millimetres", `print(R(rs.ObjectPrintWidth("obj-1")))`, "0.0013");
out("ObjectPrintWidthSource of a line is its own", `print(rs.ObjectPrintWidthSource("obj-1"))`, "1");
out("ObjectPrintColorSource of a line is its own", `print(rs.ObjectPrintColorSource("obj-1"))`, "1");
out("ObjectGroups of a line with no groups is an empty tuple", `print(rs.ObjectGroups("obj-1"))`, "()");
out("IsObjectInGroup of a line with no groups", `print(rs.IsObjectInGroup("obj-1"))`, "False");
out("ObjectTopGroup of a line with no groups", `print(rs.ObjectTopGroup("obj-1"))`, "None");

// ---- copying, moving, rotating, scaling, mirroring, transforming and deleting ------------------

out("CopyObject gives a new id", `c = rs.CopyObject("obj-1", (0, 5))\nprint(c != "obj-1")`, "True");
out("CopyObject leaves the original", `c = rs.CopyObject("obj-1", (0, 5))\nprint(rs.IsObject("obj-1"))`, "True");
out("CopyObject's copy is an object", `c = rs.CopyObject("obj-1", (0, 5))\nprint(rs.IsObject(c))`, "True");
out("CopyObject with no translation is still a copy", `c = rs.CopyObject("obj-1")\nprint(rs.IsObject(c))`, "True");
out("CopyObjects copies each", `c = rs.CopyObjects(["obj-1", "obj-2"], (0, 20))\nprint(len(c))`, "2");
out("CopyObjects copies in the list's order", `c = rs.CopyObjects(["obj-1", "obj-2"], (0, 20))\nprint(rs.IsObject(c[1]))`, "True");
out("DeleteObject removes the object", `rs.DeleteObject("obj-2")\nprint(rs.IsObject("obj-2"))`, "False");
out("DeleteObjects removes each object", `rs.DeleteObjects(["obj-1", "obj-2"])\nprint(rs.IsObject("obj-1") or rs.IsObject("obj-2"))`, "False");
out("MoveObject leaves the object an object", `rs.MoveObject("obj-1", (5, 0))\nprint(rs.IsObject("obj-1"))`, "True");
out("MoveObjects returns the moved ids", `print(len(rs.MoveObjects(["obj-1", "obj-2"], (0, 1))))`, "2");
out("MoveObject returns the moved id", `r = rs.MoveObject("obj-1", (5, 0))\nprint(r)`, "obj-1");
out("RotateObject keeps the object", `rs.RotateObject("obj-1", (0, 0), 90)\nprint(rs.IsObject("obj-1"))`, "True");
out("ScaleObject keeps the object", `rs.ScaleObject("obj-1", (0, 0), (2, 2, 1))\nprint(rs.IsObject("obj-1"))`, "True");
out("MirrorObject keeps the object", `rs.MirrorObject("obj-1", (0, 0), (0, 1))\nprint(rs.IsObject("obj-1"))`, "True");
out("TransformObject keeps the object", `rs.TransformObject("obj-1", [[1, 0, 0, 3], [0, 1, 0, 4], [0, 0, 1, 0], [0, 0, 0, 1]])\nprint(rs.IsObject("obj-1"))`, "True");
out("FlashObject does nothing and returns None", `print(rs.FlashObject(["obj-1"]))`, "None");
out("MoveObject in z gives a new object, and the old one is gone", `r = rs.MoveObject("obj-1", (0, 0, 5))\nprint(r != "obj-1", rs.IsObject("obj-1"), rs.IsObject(r))`, "True False True");
out("MoveObject in z makes a 3D polygon at that height", `rs.MoveObject("obj-1", (0, 0, 5))\nprint(rs.ObjectType(rs.LastCreatedObjects()[0]))`, "4");
out("RotateObject about the x axis keeps the object", `print(rs.IsObject(rs.RotateObject("obj-1", (0, 0), 90, (1, 0, 0))))`, "True");
out("ScaleObject in z keeps the object", `print(rs.IsObject(rs.ScaleObject("obj-1", (0, 0), (2, 2, 3))))`, "True");
fails("MoveObject of a missing id", runRhino(P + `rs.MoveObject("obj-9", (0, 0, 0))`, { snapshot: drawing() }), "ValueError", "no object");

// the steps the moves make (their matrices)
{
  const r = runRhino(P + `rs.MoveObject("obj-1", (5, 0))`, { snapshot: drawing() });
  expect("MoveObject records one transform step", kinds(r), ["xform"]);
  expect("MoveObject's matrix shifts x by 5", [matrix(r, 0).a, matrix(r, 0).d, matrix(r, 0).e, matrix(r, 0).f], [1, 1, 5, 0]);
}
{
  const r = runRhino(P + `rs.CopyObject("obj-1", (0, 5))`, { snapshot: drawing() });
  expect("CopyObject records a duplicate step", kinds(r), ["dup"]);
}
{
  const r = runRhino(P + `rs.DeleteObject("obj-2")`, { snapshot: drawing() });
  expect("DeleteObject records a delete step", kinds(r), ["delete"]);
}
{
  const r = runRhino(P + `rs.RotateObject("obj-1", (0, 0), 90)`, { snapshot: drawing() });
  const m = matrix(r, 0);
  near("RotateObject 90 degrees: a is cos 90", m.a, 0);
  near("RotateObject 90 degrees: b is sin 90", m.b, 1);
  near("RotateObject 90 degrees: c is -sin 90", m.c, -1);
  near("RotateObject 90 degrees: d is cos 90", m.d, 0);
}
{
  const r = runRhino(P + `rs.ScaleObject("obj-1", (0, 0), (2, 3, 1))`, { snapshot: drawing() });
  const m = matrix(r, 0);
  near("ScaleObject by 2 and 3: a", m.a, 2);
  near("ScaleObject by 2 and 3: d", m.d, 3);
  near("ScaleObject about the origin: e", m.e, 0);
}
{
  const r = runRhino(P + `rs.MirrorObject("obj-1", (0, 0), (0, 1))`, { snapshot: drawing() });
  const m = matrix(r, 0);
  near("MirrorObject across the y axis: a is -1", m.a, -1);
  near("MirrorObject across the y axis: d is 1", m.d, 1);
}
{
  const r = runRhino(P + `rs.TransformObject("obj-1", [[1, 0, 0, 3], [0, 1, 0, 4], [0, 0, 1, 0], [0, 0, 0, 1]])`, { snapshot: drawing() });
  const m = matrix(r, 0);
  near("TransformObject translates x by 3", m.e, 3);
  near("TransformObject translates y by 4", m.f, 4);
}
{
  const r = runRhino(P + `rs.CopyObjects(["obj-1", "obj-2"], (0, 20))`, { snapshot: drawing() });
  expect("CopyObjects makes one duplicate step for both", [kinds(r), r.ops[0]![2]], [["dup"], ["obj-1", "obj-2"]]);
}

// ---- selection ---------------------------------------------------------------------------------

out("SelectObject selects one", `rs.SelectObject("obj-1")\nprint(rs.IsObjectSelected("obj-1"))`, "True");
out("SelectObject leaves the others unselected", `rs.SelectObject("obj-1")\nprint(rs.IsObjectSelected("obj-2"))`, "False");
out("UnselectObject clears one", `rs.SelectObject("obj-1")\nrs.UnselectObject("obj-1")\nprint(rs.IsObjectSelected("obj-1"))`, "False");
out("SelectObjects selects each", `rs.SelectObjects(["obj-1", "obj-2"])\nprint(sorted(rs.SelectedObjects()))`, "['obj-1', 'obj-2']");
out("UnselectObjects clears each", `rs.SelectObjects(["obj-1", "obj-2"])\nrs.UnselectObjects(["obj-1", "obj-2"])\nprint(rs.SelectedObjects())`, "[]");
out("UnselectAllObjects clears everything", `rs.SelectObjects(["obj-1", "obj-2"])\nrs.UnselectAllObjects()\nprint(rs.SelectedObjects())`, "[]");
out("InvertSelectedObjects selects the rest and counts them", `rs.SelectObjects(["obj-1"])\nprint(rs.InvertSelectedObjects())`, "6");
out("InvertSelectedObjects leaves out the selected one", `rs.SelectObjects(["obj-1"])\nrs.InvertSelectedObjects()\nprint(rs.IsObjectSelected("obj-1"))`, "False");
out("AllObjects counts the drawing's objects", `print(len(rs.AllObjects()))`, "7");
out("AllObjects with select selects them", `rs.AllObjects(True)\nprint(len(rs.SelectedObjects()))`, "7");
out("FirstObject is the first object", `print(rs.FirstObject())`, "obj-1");
out("LastObject is the last object", `print(rs.LastObject())`, "obj-7");
out("NextObject after the first is the second", `print(rs.NextObject("obj-1"))`, "obj-2");
out("NextObject after the last is None", `print(rs.NextObject("obj-7"))`, "None");
out("NormalObjects gives every normal object", `print(len(rs.NormalObjects()))`, "7");
out("HiddenObjects is empty", `print(rs.HiddenObjects())`, "[]");
out("LockedObjects is empty", `print(rs.LockedObjects())`, "[]");
out("VisibleObjects gives every object", `print(len(rs.VisibleObjects()))`, "7");
out("LastCreatedObjects is empty before anything is made", `print(rs.LastCreatedObjects())`, "[]");
out("LastCreatedObjects after a copy has the copy", `c = rs.CopyObject("obj-1", (0, 5))\nprint(rs.LastCreatedObjects() == [c])`, "True");
out("ObjectsByLayer of the drawing's layer gives the objects", `print(len(rs.ObjectsByLayer("None")))`, "7");
out("ObjectsByLayer of an unknown layer gives none", `print(rs.ObjectsByLayer("Nope"))`, "[]");
out("ObjectsByName finds the named line", `print(rs.ObjectsByName("wall"))`, "['obj-1']");
out("ObjectsByName finds nothing named so", `print(rs.ObjectsByName("beam"))`, "[]");
out("ObjectsByColor of black gives the drawn objects", `from System.Drawing import Color\nprint(len(rs.ObjectsByColor(Color.FromArgb(0, 0, 0))))`, "7");
out("ObjectsByColor of red gives none", `from System.Drawing import Color\nprint(rs.ObjectsByColor(Color.FromArgb(255, 0, 0)))`, "[]");
out("ObjectsByGroup of an unknown group gives none", `print(rs.ObjectsByGroup("nope"))`, "None");
out("WindowPick of a box round the first line", `print(rs.WindowPick((-1, -1), (11, 1)))`, "['obj-1']");
out("WindowPick of an empty box", `print(rs.WindowPick((100, 100), (101, 101)))`, "[]");
out("IsObjectInBox round the first line", `print(rs.IsObjectInBox("obj-1", [(-1, -1, 0), (11, -1, 0), (11, 1, 0), (-1, 1, 0), (-1, -1, 1), (11, -1, 1), (11, 1, 1), (-1, 1, 1)]))`, "True");
out("IsObjectInBox round a line not in the box", `print(rs.IsObjectInBox("obj-2", [(-1, -1, 0), (11, -1, 0), (11, 1, 0), (-1, 1, 0), (-1, -1, 1), (11, -1, 1), (11, 1, 1), (-1, 1, 1)]))`, "False");

// ---- type and name relations between the drawn objects -------------------------------------

out("ObjectType of the arc", `print(rs.ObjectType("obj-7") == rs.ObjectType("obj-3"))`, "True");
out("the line and the closed rectangle are the same type", `print(rs.ObjectType("obj-1") == rs.ObjectType("obj-5"))`, "True");
out("ObjectName of the rectangle is empty", `print(repr(rs.ObjectName("obj-5")))`, "''");
out("ObjectName of the polyline is empty", `print(repr(rs.ObjectName("obj-4")))`, "''");

// ---- the drawing's object list -------------------------------------------------------------------

{
  const r = ranRhino(P + `print(sorted(rs.AllObjects()))`, { snapshot: drawing() });
  expect("AllObjects lists the seven ids sorted", said(r), "['obj-1', 'obj-2', 'obj-3', 'obj-4', 'obj-5', 'obj-6', 'obj-7']");
}

// ---- rs.filter, coercerhinoobject, PointClosestObject ---------------------------------------------

out("rs.filter gives Rhino's object type bits", `print(rs.filter.allobjects, rs.filter.point, rs.filter.curve, rs.filter.light, rs.filter.textdot)`, "0 1 4 256 8192");
out("rs.filter.polysurface and mesh are the bits 16 and 32", `print(rs.filter.polysurface, rs.filter.mesh)`, "16 32");
out("coercerhinoobject of an object's id is its RhinoObject reference", `c = rs.coercerhinoobject("obj-1")\nprint(type(c).__name__, str(c.Id), c.ObjectType)`, "RhinoObject obj-1 4");
out("coercerhinoobject of a missing id is None", `print(rs.coercerhinoobject("nope"))`, "None");
out("coercerhinoobject of a RhinoObject gives it back", `c = rs.coercerhinoobject("obj-2")\nprint(rs.coercerhinoobject(c) is c)`, "True");
fails("coercerhinoobject of a missing id can raise", runRhino(P + `rs.coercerhinoobject("nope", False, True)`, { snapshot: drawing() }), "ValueError", "no object");
out("PointClosestObject finds the line nearest the point, and the point on it", `r = rs.PointClosestObject((5, 2), ["obj-1"])\nprint(str(r[0]), r[1].X, r[1].Y)`, "obj-1 5.0 0.0");
out("PointClosestObject gives the distance's object as the first of two", `r = rs.PointClosestObject((5, 7), ["obj-1", "obj-2"])\nprint(str(r[0]), r[1].X, r[1].Y)`, "obj-2 5.0 5.0");
out("PointClosestObject of a point object is the point", `p = rs.AddPoint((4, 5))\nr = rs.PointClosestObject((1, 1), [p])\nprint(r[1].X, r[1].Y)`, "4.0 5.0");
out("PointClosestObject with nothing to measure is None", `print(rs.PointClosestObject((5, 5), []))`, "None");
out("PointClosestObject skips a missing id", `print(str(rs.PointClosestObject((5, 2), ["nope", "obj-1"])[0]))`, "obj-1");
fails("PointClosestObject needs a point", runRhino(P + `rs.PointClosestObject("x", ["obj-1"])`, { snapshot: drawing() }), "ValueError", "needs a point");

assert.ok(count >= 150, `only ${count} assertions`);
console.log(`Rhino objects: ok (${count} assertions)`);
