// Node check of the Rhino Python foundation: rhinoscriptsyntax's worked-example functions over the vs
// module's steps, the Rhino stand-in modules (Rhino, System, clr, scriptcontext, rhinoscript), the
// Python 2 conversions in _rhino_run.py, a command's RunCommand, and that a Vectorworks script still
// gets the vs name. Each assertion is counted; the check fails below 60.
// Run from web/: npx tsx src/features/python/rhino/foundation.check.ts

import assert from "node:assert/strict";
import { blankSnapshot, LAYER, ranRhino, runRhino, type SnapObject, type VsOutcome } from "./rhinoCheck.ts";
import { ranVs } from "../vsCheck.ts";

let count = 0;
/** One assertion: equal, by deep comparison. */
function expect(label: string, actual: unknown, want: unknown): void {
  count++;
  assert.deepEqual(actual, want, label);
}
/** One assertion: a number within a rounding of its value. */
function near(label: string, actual: number, want: number): void {
  count++;
  assert.ok(Math.abs(actual - want) < 1e-9, `${label}: ${actual} is not ${want}`);
}
/** One assertion: the script failed with this error, and its message names `text`. */
function fails(label: string, r: VsOutcome, name: string, text: string): void {
  count++;
  assert.equal(r.error?.name, name, `${label}: ${r.error?.message ?? "no error"}`);
  assert.ok(String(r.error?.message).includes(text), `${label}: message "${r.error?.message}" lacks "${text}"`);
}
/** The printed text, trimmed. */
const said = (r: VsOutcome): string => r.printed.trim();
/** The step of index i, as the steps hold it. */
const step = (r: VsOutcome, i: number): any => r.ops[i];
/** Every step's first word, in order. */
const kinds = (r: VsOutcome): unknown[] => r.ops.map((o) => o[0]);

/** Lines of the drawing as the script's copy holds them: two lines of class None on layer-1. */
function drawing(): ReturnType<typeof blankSnapshot> {
  const snap = blankSnapshot();
  const line = (id: string, a: number[], b: number[]): SnapObject => ({
    id,
    type: 2,
    typeName: "line",
    layer: LAYER,
    parent: null,
    cls: "None",
    name: "",
    bbox: [Math.min(a[0]!, b[0]!), Math.min(a[1]!, b[1]!), Math.max(a[0]!, b[0]!), Math.max(a[1]!, b[1]!)],
    attrs: {},
    sym: null,
    records: {},
    shape: { kind: "line", pts: [a, b], closed: false },
  });
  snap.objects.push(line("obj-1", [0, 0], [10, 0]), line("obj-2", [0, 5], [10, 5]));
  return snap;
}

// ---- lines, polylines, circles, points and text -------------------------------------------------

{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.AddLine((10, 20), (30, 40)))
`);
  expect("AddLine returns the id of the object it made", said(r), "new:1");
  expect("AddLine makes one step, an add of a line", kinds(r), ["add"]);
  expect("AddLine's line runs from start to end in millimetres", [step(r, 0)[3].a, step(r, 0)[3].b], [{ x: 10, y: 20 }, { x: 30, y: 40 }]);
  expect("AddLine puts the line on the active layer", step(r, 0)[2], LAYER);
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.AddLine((0, 0, 0), (1, 0, 2))
`);
  expect("a line with a z makes a 3D polygon step", step(r, 0)[3].kind, "poly3d");
  expect("the 3D polygon holds the two points, x y z", step(r, 0)[3].points, [0, 0, 0, 1, 0, 2]);
  expect("the 3D polygon is open", step(r, 0)[3].closed, false);
}
{
  const r = ranRhino(`import vs
import rhinoscriptsyntax as rs
before = vs._S.closed
rs.AddLine((0, 0, 0), (1, 0, 2))
print(before, vs._S.closed)
`);
  expect("drawing a 3D line puts the closed flag back as it was", said(r), "True True");
}
{
  const snap = blankSnapshot();
  snap.units = { mm: 25.4, mark: '"', area: "sq ft", format: 3, display: 16 };
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.AddLine((0, 0), (12, 0))
`, { snapshot: snap });
  near("in feet and inches a 12 unit line is 304.8 mm long", step(r, 0)[3].b.x, 304.8);
  expect("and it starts at the origin", step(r, 0)[3].a, { x: 0, y: 0 });
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.AddLine(5, 6)
`);
  fails("AddLine needs two points", r, "ValueError", "two points");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.AddPolyline([(0, 0), (1, 0), (1, 1)]))
`);
  expect("AddPolyline returns its id", said(r), "new:1");
  expect("a flat polyline is a polygon step, open", [step(r, 0)[3].kind, step(r, 0)[3].closed], ["polygon", false]);
  expect("and holds its three points", step(r, 0)[3].points.length, 3);
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.AddPolyline([(0, 0, 0), (1, 0, 1), (2, 0, 0)])
`);
  expect("a polyline with heights is a 3D polygon of nine numbers", [step(r, 0)[3].kind, step(r, 0)[3].points], ["poly3d", [0, 0, 0, 1, 0, 1, 2, 0, 0]]);
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
a = rs.AddLine((0, 0), (1, 0))
print(rs.AddPolyline([(0, 0), (2, 0), (2, 2)], a))
`);
  expect("replace_id deletes the old object as the new one is drawn", step(r, 1), ["delete", ["new:1"]]);
  expect("and the new polyline takes a new id", said(r), "new:2");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.AddPolyline([(0, 0)])
`);
  fails("a polyline needs two points", r, "ValueError", "at least two points");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.AddPolyline([(0, 0), (1, 0)], "nope")
`);
  fails("replacing an id that isn't there fails", r, "ValueError", "no object with that id");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.AddCircle((5, 5), 2)
`);
  expect("a flat circle is an arc step", step(r, 0)[3].kind, "arc");
  expect("a circle is centred where it was put, in mm", step(r, 0)[3].center, { x: 5, y: 5 });
  expect("and has a full turn", [step(r, 0)[3].radius, step(r, 0)[3].sweepAngle], [2, 360]);
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.AddCircle((0, 0, 5), 1)
`);
  expect("a circle above the plane is a closed 3D polygon of 48 points", [step(r, 0)[3].kind, step(r, 0)[3].closed, step(r, 0)[3].points.length], ["poly3d", true, 144]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
class P(object):
    pass
p = P()
p.Origin = (0, 0, 0)
rs.AddCircle(p, 2)
`);
  fails("a circle on something that is neither a plane nor a point is a ValueError", r, "ValueError", "plane");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.AddCircle((0, 0), 0)
`);
  fails("a circle needs a radius above 0", r, "ValueError", "radius");
}
{
  const r = ranRhino(`from rhinoscriptsyntax import _core as c
c.add_arc((0, 0, 0), 10, 0, 90)
`);
  expect("the arc helper draws a flat arc with its sweep", [step(r, 0)[3].kind, step(r, 0)[3].sweepAngle], ["arc", 90]);
}
{
  const r = ranRhino(`from rhinoscriptsyntax import _core as c
c.add_arc((0, 0, 4), 10, 0, 90)
`);
  expect("the arc helper above the plane is a 48-point 3D polyline", [step(r, 0)[3].kind, step(r, 0)[3].points.length / 3], ["poly3d", 48]);
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.AddPoint(1, 2))
rs.AddPoint((3, 4))
`);
  expect("AddPoint with x and y returns its id", said(r), "new:1");
  expect("a point at z 0 is a locus step", [step(r, 0)[0], step(r, 0)[3].kind, step(r, 0)[3].at], ["add", "locus", { x: 1, y: 2 }]);
  expect("a point given as a tuple is a locus too", step(r, 1)[3].at, { x: 3, y: 4 });
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.AddPoint(1, 2, 3)
`);
  expect("a point off the plane is a 3D locus step", step(r, 0), ["loc3", "new:1", LAYER, "None", 1, 2, 3]);
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.AddText("hi", (1, 1), 2.5))
`);
  expect("AddText returns its id", said(r), "new:1");
  expect("a text step holds its text, point and height", [step(r, 0)[3].kind, step(r, 0)[3].text, step(r, 0)[3].at, step(r, 0)[3].height], ["text", "hi", { x: 1, y: 1 }, 2.5]);
}
{
  const r = ranRhino(`import vs
import rhinoscriptsyntax as rs
rs.AddText("hi", (1, 1), 2.5)
print(vs._S.text_pts, vs._S.pen)
`);
  expect("AddText leaves the text size and pen as they were", said(r), "None (0.0, 0.0)");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.AddText("hi", (1, 1), 2.5, "Arial")
`);
  fails("a font in AddText is not in Rodeo yet", r, "NotImplementedError", "font");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.AddText("hi", (1, 1), 2.5, justification=2)
`);
  fails("a justification in AddText is not in Rodeo yet", r, "NotImplementedError", "justification");
}

// ---- layers ---------------------------------------------------------------------------------------

{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.AddLayer("Walls"), rs.IsLayer("Walls"), rs.AddLayer("Walls"))
`);
  expect("AddLayer returns the name, then None for a layer already there", said(r), "Walls True None");
  expect("and makes the class", r.ops[0], ["newclass", "Walls"]);
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.AddLayer(), rs.AddLayer())
`);
  expect("AddLayer with no name takes the next free Layer nn", said(r), "Layer 01 Layer 02");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.AddLayer("Red", color=(255, 0, 0))
print(rs.LayerColor("Red").R)
`);
  expect("AddLayer with a colour makes a layer that keeps it", said(r), "255");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.CurrentLayer())
print(rs.CurrentLayer("Walls"), rs.CurrentLayer())
`);
  expect("CurrentLayer is the active class, None at first", r.printed.split("\n").slice(0, 1).join(""), "None");
  expect("setting it makes the class the active one, and the result says so", r.activeClass, "Walls");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.IsLayer("Nope"), rs.IsLayer("None"))
`);
  expect("IsLayer is False for a layer the drawing hasn't, True for None", said(r), "False True");
}

// ---- objects ----------------------------------------------------------------------------------------

{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.ObjectLayer("obj-1"))
rs.ObjectLayer("obj-1", "Walls")
print(rs.ObjectLayer("obj-1"))
`, { snapshot: drawing() });
  expect("ObjectLayer reads the class of an object first, then the one it set", said(r), "None\nWalls");
  expect("setting it makes the class and sets the object's class", [step(r, 0), step(r, 1)], [["newclass", "Walls"], ["class", ["obj-1"], "Walls"]]);
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
a = rs.AddLine((0, 0), (1, 0))
rs.ObjectLayer(a, "Walls")
`);
  expect("ObjectLayer on an object the script drew names its id", kinds(r), ["add", "newclass", "class"]);
  expect("and the class step holds that id", step(r, 2)[1], ["new:1"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.ObjectLayer("nope", "Walls")
`);
  fails("ObjectLayer of a missing id fails", r, "ValueError", "no object with that id");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.ObjectName("obj-1", "wall")
print(rs.ObjectName("obj-1"))
`, { snapshot: drawing() });
  expect("ObjectName sets a name", step(r, 0), ["name", "obj-1", "wall"]);
  expect("and reads it back at once", said(r), "wall");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
a = rs.AddLine((0, 0), (1, 0))
rs.DeleteObject(a)
print(rs.IsObject(a))
`);
  expect("DeleteObject makes a delete step for the new object", step(r, 1), ["delete", ["new:1"]]);
  expect("and the object is gone from the script's copy", said(r), "False");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.DeleteObject("obj-2")
`, { snapshot: drawing() });
  expect("DeleteObject of an existing object is a delete step", step(r, 0), ["delete", ["obj-2"]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.DeleteObject("nope")
`);
  fails("DeleteObject of a missing id fails", r, "ValueError", "no object with that id");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
a = rs.AddLine((0, 0), (1, 0))
b = rs.AddLine((0, 1), (1, 1))
rs.DeleteObjects([a, b])
print(rs.IsObject(a), rs.IsObject(b))
`);
  expect("DeleteObjects deletes every id in one step", step(r, 2), ["delete", ["new:1", "new:2"]]);
  expect("and both are gone", said(r), "False False");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.DeleteObjects(["obj-1", "nope"])
`, { snapshot: drawing() });
  fails("DeleteObjects with a missing id deletes nothing and fails", r, "ValueError", "no object with that id");
  expect("and no delete step was made", r.ops.length, 0);
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.IsObject("obj-1"), rs.IsObject("nope"))
`, { snapshot: drawing() });
  expect("IsObject is True for an object of the drawing, False for a missing id", said(r), "True False");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.MoveObject("obj-1", (10, 0))
`, { snapshot: drawing() });
  expect("MoveObject moves the object as a transform step", step(r, 0), ["xform", ["obj-1"], { a: 1, b: 0, c: 0, d: 1, e: 10, f: 0 }]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.MoveObject("obj-1", (0, 0, 5))
`, { snapshot: drawing() });
  expect("a move in z of a flat line makes a 3D polygon at that height", [step(r, 0)[0], step(r, 0)[3].kind], ["add", "poly3d"]);
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(type(rs.MoveObject("obj-1", (1, 2))).__name__)
`, { snapshot: drawing() });
  expect("MoveObject gives back a Guid", said(r), "Guid");
}

// ---- selection ----------------------------------------------------------------------------------

{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.AddLine((0, 0), (1, 0))
print(len(rs.AllObjects()))
`, { snapshot: drawing() });
  expect("AllObjects sees the drawing's objects and the ones the script drew", said(r), "3");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
ids = rs.AllObjects(select=True)
print(type(ids[0]).__name__, sorted(str(i) for i in ids))
`, { snapshot: drawing() });
  expect("AllObjects gives Guids, and select selects every object", said(r), "Guid ['obj-1', 'obj-2']");
  expect("the selection is what the script left selected", r.selection, ["obj-1", "obj-2"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.AllObjects(include_lights=True)
`);
  fails("lights aren't in Rodeo yet", r, "NotImplementedError", "include_lights");
}

// ---- messages ---------------------------------------------------------------------------------

{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("hi"))
`);
  expect("MessageBox asks the host to show the message", r.asked, [["AlrtDialog", ["hi"]]]);
  expect("and gives back 1, the OK button", said(r), "1");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
rs.MessageBox("hi", title="Title")
`);
  expect("a title goes above the message", r.asked, [["AlrtDialog", ["Title\n\nhi"]]]);
}
{
  // Yes/No and the other button sets came with the userinterface family (userinterface.check.ts has them all)
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("hi", 4))
`, { answers: { YNDialog: [true] } });
  assert.equal(r.error, null, "a Yes/No message box runs");
  assert.equal(r.printed.trim(), "6", "and Yes answers 6");
}

// ---- utility ------------------------------------------------------------------------------------

{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.Distance((0, 0), (3, 4)), rs.Distance((0, 0, 0), (2, 3, 6)))
`);
  expect("Distance is the straight-line distance, 2D and 3D", said(r), "5.0 7.0");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.coerce3dpoint("1,2,3"), rs.coerce3dpoint([4, 5]))
`);
  expect("coerce3dpoint reads a string or a list, and prints as a Point3d does", said(r), "1,2,3 4,5,0");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.coerce3dpoint("x"))
`);
  expect("coerce3dpoint gives None for what isn't a point", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.coerce3dpoint("x", True)
`);
  fails("coerce3dpoint can raise instead", r, "ValueError", "isn't a point");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(rs.coerceguid("obj-1") is not None, rs.coerceguid("nope"))
`, { snapshot: drawing() });
  expect("coerceguid gives a Guid for an object of the drawing, else None", said(r), "True None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.coerceguid("nope", True)
`);
  fails("coerceguid can raise instead", r, "ValueError", "no object");
}

// ---- the stand-in modules ---------------------------------------------------------------------

{
  const r = ranRhino(`import Rhino
import System
from System.Drawing import Color
import clr
clr.AddReference("RhinoCommon")
print("imports ok", Color.Red.R, System.Guid.Empty)
`);
  expect("Rhino, System, System.Drawing and clr all import", said(r), "imports ok 255 00000000-0000-0000-0000-000000000000");
}
{
  const r = ranRhino(`import System
g = System.Guid.NewGuid()
print(type(g).__name__, len(str(g)), isinstance(g, str))
`);
  expect("Guid.NewGuid makes a 36 character Guid", said(r), "Guid 36 True");
}
{
  const r = ranRhino(`from System.Drawing import Color
c = Color.FromArgb(10, 20, 30)
d = Color.FromArgb(128, 1, 2, 3)
print(c.R, c.G, c.B, c.A, d.A, c == Color.FromArgb(255, 10, 20, 30))
`);
  expect("Color.FromArgb takes r, g, b or a, r, g, b", said(r), "10 20 30 255 128 True");
}
{
  const r = ranRhino(`from System.Collections.Generic import List
from System import Guid
l = List[Guid]()
l.Add(1)
l.AddRange([2, 3])
print(l.Count, l.ToArray())
`);
  expect("List has Add, AddRange, Count and ToArray", said(r), "3 [1, 2, 3]");
}
{
  const r = ranRhino(`import scriptcontext
scriptcontext.sticky["k"] = 1
print(scriptcontext.sticky, scriptcontext.doc.ModelAbsoluteTolerance, scriptcontext.doc.ModelUnitSystem, scriptcontext.escape_test())
`);
  expect("scriptcontext has sticky, the tolerance and the units", said(r), "{'k': 1} 0.01 Millimeters False");
}
{
  const r = ranRhino(`import rhinoscript.userinterface
import rhinoscriptsyntax as rs
from rhinoscript import userinterface as ui
print(rhinoscript.userinterface.MessageBox is rs.MessageBox, ui is rhinoscript.userinterface)
`);
  expect("the old rhinoscript names are the same modules", said(r), "True True");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.ZzzNotARhinoFunction((0, 0), 1)
`);
  fails("a function that doesn't exist raises AttributeError naming it", r, "AttributeError", "ZzzNotARhinoFunction");
}
{
  const r = ranRhino(`import rhinoscriptsyntax as rs
print(hasattr(rs, "ZzzNotARhinoFunction"), hasattr(rs, "AddLine"))
`);
  expect("hasattr is False for a function that doesn't exist and True for a written one", said(r), "False True");
}

// ---- commands ------------------------------------------------------------------------------------

{
  const r = ranRhino(`__commandname__ = "Hello"
def RunCommand(is_interactive):
    print("ran", is_interactive)
`);
  expect("a script with __commandname__ runs RunCommand(True)", said(r), "ran True");
}
{
  const r = ranRhino(`def RunCommand(is_interactive):
    print("ran")
`);
  expect("without __commandname__ RunCommand is not called", said(r), "");
}

// ---- Python 2 scripts ------------------------------------------------------------------------------

{
  const r = ranRhino(`print "a", 1
`);
  expect("print with commas becomes print with a space between", said(r), "a 1");
}
{
  const r = ranRhino(`import sys
print >>sys.stdout, "to stdout"
`);
  expect("print >>f writes to f", said(r), "to stdout");
}
{
  const r = ranRhino(`print "a",
print "b"
`);
  expect("a trailing comma keeps the line open", r.printed, "a b\n");
}
{
  const r = ranRhino(`try:
    raise ValueError, "bad"
except ValueError, e:
    print "caught", e
`);
  expect("raise E, msg and except E, e (in one script)", said(r), "caught bad");
}
{
  const r = ranRhino(`x = 5
print \`x\`
`);
  expect("backticks become repr", said(r), "5");
}
{
  const r = ranRhino(`print 1 <> 2
`);
  expect("<> becomes !=", said(r), "True");
}
{
  const r = ranRhino(`print 0777
`);
  expect("a leading-zero octal literal is read as octal", said(r), "511");
}
{
  const r = ranRhino(`print 10L + 1
`);
  expect("a long literal's L is dropped", said(r), "11");
}
{
  const r = ranRhino(`ns = {}
exec "y = 4" in ns
print ns["y"]
`);
  expect("exec code in ns runs in ns", said(r), "4");
}
{
  const r = ranRhino(`d = {"a": 1}
print d.has_key("a"), d.has_key("b")
`);
  expect("has_key becomes an in test", said(r), "True False");
}
{
  const r = ranRhino(`print sum(xrange(4))
`);
  expect("xrange becomes range", said(r), "6");
}
{
  const r = ranRhino(`f = raw_input
g = unicode
print(f is input, g is str)
`);
  expect("raw_input is input and unicode is str", said(r), "True True");
}
{
  const r = ranRhino(`for k, v in {"a": 1}.iteritems():
    print k, v
`);
  expect("iteritems becomes items", said(r), "a 1");
}
{
  const r = ranRhino(`if True:\n\tif True:\n\t        print "x"\n`);
  expect("tabs and spaces mixed in indentation are read at 8 columns", said(r), "x");
}
{
  const r = runRhino(`a = 1
b = 2
def f(:
  pass
`);
  expect("a real syntax error is reported on its own line", r.error?.line, 3);
  expect("and as a SyntaxError", r.error?.name, "SyntaxError");
}
{
  const r = runRhino(`print "ok"
x = (1 +
`);
  count++;
  assert.ok(r.error !== null, "a script that still doesn't compile reports an error");
}

// ---- the Vectorworks dialect is unchanged ------------------------------------------------------

{
  const r = ranVs(`import vs
vs.Line(10, 0)
print(type(vs).__name__)
`);
  expect("a Vectorworks script still gets vs, and its line is an add step", [kinds(r), said(r)], [["add"], "module"]);
}
{
  const r = ranRhino(`try:
    vs
    print("has vs")
except NameError:
    print("no vs")
`);
  expect("a Rhino script doesn't get the vs name", said(r), "no vs");
}

assert.ok(count >= 60, `only ${count} assertions`);
console.log(`Rhino foundation: ok (${count} assertions)`);
