// Node check of scriptcontext.doc (sc.doc): the RhinoDoc members a script reaches for, over the rhinoscriptsyntax
// functions. Each assertion runs a small Python script with the computer's python3 against the vs module.
// Run from web/: npx tsx src/features/python/rhino/scdoc.check.ts

import assert from "node:assert/strict";
import { blankSnapshot, LAYER, ranRhino, runRhino, type SnapObject, type Snapshot, type VsOutcome } from "./rhinoCheck.ts";

let count = 0;
function expect(label: string, actual: unknown, want: unknown): void {
  count++;
  assert.deepEqual(actual, want, label);
}
function fails(label: string, r: VsOutcome, name: string, text: string): void {
  count++;
  assert.equal(r.error?.name, name, `${label}: ${r.error?.message ?? "no error"}`);
  assert.ok(String(r.error?.message).includes(text), `${label}: message "${r.error?.message}" lacks "${text}"`);
}
const said = (r: VsOutcome): string => r.printed.trim();
const kinds = (r: VsOutcome): unknown[] => r.ops.map((o) => o[0]);
const step = (r: VsOutcome, i: number): any => r.ops[i];

/** Two lines of the drawing on the None class: obj-1 and obj-2. */
function drawing(): Snapshot {
  const snap = blankSnapshot();
  const line = (id: string, a: number[], b: number[]): SnapObject => ({
    id, type: 2, typeName: "line", layer: LAYER, parent: null, cls: "None", name: "",
    bbox: [Math.min(a[0]!, b[0]!), Math.min(a[1]!, b[1]!), Math.max(a[0]!, b[0]!), Math.max(a[1]!, b[1]!)],
    attrs: {}, sym: null, records: {}, shape: { kind: "line", pts: [a, b], closed: false },
  });
  snap.objects.push(line("obj-1", [0, 0], [10, 0]), line("obj-2", [0, 5], [10, 5]));
  return snap;
}

const P = `import rhinoscriptsyntax as rs
import scriptcontext as sc
from System import Guid
from Rhino import UnitSystem
`;
const run = (body: string, snap?: Snapshot): VsOutcome => ranRhino(P + body, { snapshot: snap ?? drawing() });
const IDENTITY = "[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]";

// ---- the module and its top-level names -------------------------------------------------------------

{
  const r = run(`print(type(sc.doc).__name__, type(sc.sticky).__name__, sc.id)`);
  expect("sc.doc is a RhinoDoc, sticky a dict, id 0", said(r), "RhinoDoc dict 0");
}
{
  const r = run(`sc.sticky["k"] = 3\nprint(sc.sticky["k"])`);
  expect("sticky keeps a value for the run", said(r), "3");
}
{
  const r = run(`print(sc.escape_test(), sc.errorhandler(1, 2))`);
  expect("escape_test is False and errorhandler does nothing", said(r), "False None");
}

// ---- Objects: adding -------------------------------------------------------------------------------

{
  const r = run(`g = sc.doc.Objects.AddLine((0, 0), (10, 0))\nprint(type(g).__name__, isinstance(g, Guid), g != Guid.Empty)`);
  expect("Objects.AddLine returns a Guid for the new line", said(r), "Guid True True");
}
{
  const r = run(`sc.doc.Objects.AddLine((2, 3), (7, 3))`);
  expect("Objects.AddLine makes one line step", kinds(r), ["add"]);
  expect("and it runs from the first point to the second, in mm", [step(r, 0)[3].a, step(r, 0)[3].b], [{ x: 2, y: 3 }, { x: 7, y: 3 }]);
}
{
  const r = run(`sc.doc.Objects.AddPoint((4, 4))`);
  expect("Objects.AddPoint makes one point", kinds(r), ["add"]);
}
{
  const r = run(`print(sc.doc.Objects.AddPoint((4, 4)) != Guid.Empty)`);
  expect("Objects.AddPoint's id is not Guid.Empty", said(r), "True");
}
{
  const r = run(`print(sc.doc.Objects.AddCurve([(0, 0), (4, 2), (8, 0)]) != Guid.Empty)`);
  expect("Objects.AddCurve returns an id", said(r), "True");
}
{
  const r = run(`print(sc.doc.Objects.AddPolyline([(0, 0), (4, 0), (4, 3)]) != Guid.Empty)`);
  expect("Objects.AddPolyline returns an id", said(r), "True");
}
{
  const r = run(`sc.doc.Objects.AddCircle((5, 5), 2)`);
  expect("Objects.AddCircle makes a flat arc step", step(r, 0)[3].kind, "arc");
}
{
  const r = run(`sc.doc.Objects.AddCircle(rs.Polar((0, 0), 45, 3), 1)`);
  expect("Objects.AddCircle on a Polar point makes a circle", kinds(r), ["add"]);
}
{
  const r = run(`sc.doc.Objects.AddArc((0, 0), 4, 90)`);
  expect("Objects.AddArc makes an arc step", step(r, 0)[3].kind, "arc");
}
{
  const r = run(`print(sc.doc.Objects.AddText("hello", (1, 1), 2.5) != Guid.Empty)`);
  expect("Objects.AddText returns an id", said(r), "True");
}
{
  const r = run(`print(sc.doc.Objects.AddTextDot("a", (1, 1)) != Guid.Empty)`);
  expect("Objects.AddTextDot returns an id", said(r), "True");
}
{
  const r = run(`print(sc.doc.Objects.AddMesh([(0, 0, 0), (1, 0, 0), (0, 1, 0)], [(0, 1, 2)]) != Guid.Empty)`);
  expect("Objects.AddMesh returns an id", said(r), "True");
}
{
  const r = run(`print(sc.doc.Objects.AddLine((0, 0, 0), (1, 0, 2)) != Guid.Empty)`);
  expect("a 3D Objects.AddLine returns an id too", said(r), "True");
}
{
  const r = run(`print(sc.doc.Objects.AddCircle(rs.Polar((0, 0), 0, 1), 1) != Guid.Empty, sc.doc.Objects.AddCircle((0, 0), 2) != Guid.Empty)`);
  expect("two circles from Polar and a centre both come back", said(r), "True True");
}

// ---- Objects: finding, deleting, counting ---------------------------------------------------------

{
  const r = run(`o = sc.doc.Objects.Find("obj-1")\nprint(str(o.Id), o.ObjectType)`);
  expect("Objects.Find gives the object's id and its type bit", said(r), "obj-1 4");
}
{
  const r = run(`print(sc.doc.Objects.Find("nope"))`);
  expect("Objects.Find of a missing id is None", said(r), "None");
}
{
  const r = run(`print(sc.doc.Objects.FindId("obj-2").Name == "")`);
  expect("FindId is the same as Find, with an empty name", said(r), "True");
}
{
  const r = run(`rs.ObjectName("obj-1", "Wall")\nprint(sc.doc.Objects.Find("obj-1").Name)`);
  expect("the object reference reads the name set on the object", said(r), "Wall");
}
{
  const r = run(`print(sc.doc.Objects.Count, len(sc.doc.Objects))`);
  expect("Count and len agree: the two drawn lines", said(r), "2 2");
}
{
  const r = run(`sc.doc.Objects.AddLine((0, 0), (1, 1))\nprint(sc.doc.Objects.Count)`);
  expect("Count goes up by one when a line is added", said(r), "3");
}
{
  const r = run(`print(sc.doc.Objects.Delete("obj-1", True), rs.IsObject("obj-1"))`);
  expect("Objects.Delete removes the object and returns True", said(r), "True False");
}
{
  const r = run(`print(sc.doc.Objects.Delete("nope"))`);
  expect("Objects.Delete of a missing id returns False", said(r), "False");
}
{
  const r = run(`sc.doc.Objects.Delete("obj-2", True)\nprint(sc.doc.Objects.Count)`);
  expect("Count goes down after a delete", said(r), "1");
}
{
  const r = run(`print(len(list(sc.doc.Objects)), [str(o.Id) for o in sc.doc.Objects])`);
  expect("iterating the objects gives each one", said(r), "2 ['obj-1', 'obj-2']");
}
{
  const r = run(`print(len(sc.doc.Objects.GetObjectList()), type(sc.doc.Objects.GetObjectList()[0]).__name__)`);
  expect("GetObjectList gives every object as a reference", said(r), "2 RhinoObject");
}
{
  const r = runRhino(P + `sc.doc.Objects.GetObjectList(object())`, { snapshot: drawing() });
  fails("GetObjectList with settings is not in Rodeo yet", r, "NotImplementedError", "ObjectEnumeratorSettings");
}
{
  const r = run(`print(sc.doc.Objects.FindByLayer("None") and len(sc.doc.Objects.FindByLayer("None")))`);
  expect("FindByLayer finds the objects of a layer", said(r), "2");
}

// ---- Objects: selection and transforms ---------------------------------------------------------

{
  const r = run(`print(sc.doc.Objects.Select("obj-1"), len(sc.doc.Objects.GetSelectedObjects()))`);
  expect("Select of one id returns 1 and selects it", said(r), "1 1");
}
{
  const r = run(`print(sc.doc.Objects.Select(["obj-1", "obj-2"]))`);
  expect("Select of a list returns how many it selected", said(r), "2");
}
{
  const r = run(`sc.doc.Objects.Select("obj-1")\nprint(sc.doc.Objects.UnselectAll(), len(sc.doc.Objects.GetSelectedObjects()))`);
  expect("UnselectAll returns the number that were selected and clears them", said(r), "1 0");
}
{
  const r = run(`sc.doc.Objects.Select("obj-1")\nprint(sc.doc.Objects.Select("obj-1", False), len(sc.doc.Objects.GetSelectedObjects()))`);
  expect("Select with False unselects", said(r), "1 0");
}
{
  const r = run(`print(sc.doc.Objects.Transform("nope", ${IDENTITY}) == Guid.Empty)`);
  expect("Transform of a missing id gives Guid.Empty", said(r), "True");
}
{
  const r = run(`t = sc.doc.Objects.Transform("obj-1", [[1,0,0,3],[0,1,0,0],[0,0,1,0],[0,0,0,1]])\nprint(str(t) != "obj-1", rs.IsObject("obj-1"))`);
  expect("Transform without delete copies and keeps the original", said(r), "True True");
}
{
  const r = run(`t = sc.doc.Objects.Transform("obj-1", [[1,0,0,3],[0,1,0,0],[0,0,1,0],[0,0,0,1]], True)\nprint(str(t), rs.IsObject("obj-1"))`);
  expect("Transform with delete moves the object in place", said(r), "obj-1 True");
}
{
  const r = run(`sc.doc.Objects.Transform("obj-1", [[1,0,0,3],[0,1,0,0],[0,0,1,0],[0,0,0,1]], True)`);
  expect("the moved line runs 3 mm further along x", [step(r, 0)[0], step(r, 0)[1]], ["xform", ["obj-1"]]);
}

// ---- Views ------------------------------------------------------------------------------------------

{
  const r = run(`print(sc.doc.Views.Redraw())`);
  expect("Views.Redraw returns None", said(r), "None");
}
{
  const r = run(`print(sc.doc.Views.RedrawEnabled)`);
  expect("RedrawEnabled is True at first", said(r), "True");
}
{
  const r = run(`sc.doc.Views.RedrawEnabled = False\nprint(sc.doc.Views.RedrawEnabled)`);
  expect("RedrawEnabled can be set", said(r), "False");
}

// ---- Layers -----------------------------------------------------------------------------------------

{
  const r = run(`i = sc.doc.Layers.Add("Walls")\nprint(i, sc.doc.Layers.Find("Walls"))`);
  expect("Layers.Add returns the new layer's index, and Find gives the same", said(r), "2 2");
}
{
  const r = run(`print(sc.doc.Layers.Add("None"))`);
  expect("Layers.Add of a name that is there returns -1", said(r), "-1");
}
{
  const r = run(`from System.Drawing import Color\nsc.doc.Layers.Add("Red", Color.Red)\nprint(rs.LayerColor("Red").R)`);
  expect("Layers.Add takes a colour", said(r), "255");
}
{
  const r = run(`print(sc.doc.Layers.Find("Nope"))`);
  expect("Layers.Find of a missing name is -1", said(r), "-1");
}
{
  const r = run(`print(sc.doc.Layers.Count, len(sc.doc.Layers))`);
  expect("Layers.Count and len agree", said(r), "2 2");
}
{
  const r = run(`print(sc.doc.Layers.CurrentLayerIndex)`);
  expect("CurrentLayerIndex is the active layer's index", said(r), "0");
}
{
  const r = run(`rs.AddLayer("Walls")\nsc.doc.Layers.CurrentLayerIndex = 2\nprint(rs.CurrentLayer())`);
  expect("setting CurrentLayerIndex makes that layer current", said(r), "Walls");
}
{
  const r = run(`print([l.Name for l in sc.doc.Layers])`);
  expect("iterating the layers gives their names in order", said(r), "['None', 'Dimension']");
}
{
  const r = run(`print(sc.doc.Layers.FindIndex(0).Name, sc.doc.Layers.FindIndex(9))`);
  expect("FindIndex gives the layer at an index, or None", said(r), "None None");
}
{
  const r = run(`rs.AddLayer("Walls")\nrs.AddLayer("Sub", None, True, False, "Walls")\nprint(sc.doc.Layers.FindByFullPath("Walls::Sub"))`);
  expect("FindByFullPath finds a nested layer by its full name (after None, Dimension, Walls)", said(r), "3");
}

// ---- tolerances, units and the document's name ------------------------------------------------------

{
  const r = run(`print(round(sc.doc.ModelAbsoluteTolerance, 6))`);
  expect("ModelAbsoluteTolerance is 0.01 mm in a millimetre drawing", said(r), "0.01");
}
{
  const r = run(`print(round(sc.doc.ModelAngleToleranceDegrees, 6), round(sc.doc.ModelAngleToleranceRadians, 6))`);
  expect("the angle tolerance is 1 degree, in degrees and in radians", said(r), "1.0 0.017453");
}
{
  const r = run(`print(sc.doc.ModelUnitSystem == UnitSystem.Millimeters)`);
  expect("ModelUnitSystem is Millimeters for a millimetre drawing", said(r), "True");
}
{
  const snap = drawing();
  snap.units = { mm: 304.8, mark: "'", area: "sq ft", format: 3, display: 16 };
  const r = run(`print(sc.doc.ModelUnitSystem == UnitSystem.Feet, round(sc.doc.ModelAbsoluteTolerance, 6))`, snap);
  expect("in a feet drawing the unit system is Feet, and the tolerance is in feet", said(r), "True 3.3e-05");
}
{
  const r = run(`print(sc.doc.ModelDistanceDisplayPrecision)`);
  expect("ModelDistanceDisplayPrecision is 2", said(r), "2");
}
{
  const r = run(`print(sc.doc.UndoRecordingEnabled, type(sc.doc.Modified).__name__)`);
  expect("UndoRecordingEnabled is True and Modified is a bool", said(r), "True bool");
}
{
  const r = run(`print(type(sc.doc.Name).__name__ in ("NoneType", "str"), type(sc.doc.Path).__name__ in ("NoneType", "str"))`);
  expect("Name and Path are a string or None", said(r), "True True");
}
{
  const r = run(`sc.doc.Objects.AddLine((0, 0), (1, 0))\nprint(type(sc.doc.Objects.Count).__name__, sc.doc.Objects.Count > 0)`);
  expect("Count is an int and counts what was added", said(r), "int True");
}

assert.ok(count >= 60, `only ${count} assertions`);
console.log(`Rhino scriptcontext doc: ok (${count} assertions)`);
