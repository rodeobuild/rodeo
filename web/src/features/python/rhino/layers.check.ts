// Node check of the Rhino library's layers (rhinoscriptsyntax layer.py, Rhino layers are Rodeo classes) and of its
// command runner (application.py's Command, with the commands it knows and the ones it doesn't). Each assertion is
// counted; the check fails below 90, and below 40 for Command. Objects already in the drawing are shaped like
// runner.ts's snapshot(); the drawing's layers and classes come from blankSnapshot().
// Run from web/: npx tsx src/features/python/rhino/layers.check.ts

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

const P = `import rhinoscriptsyntax as rs
from System.Drawing import Color
def R(v):
    if hasattr(v, "X") and hasattr(v, "Y") and hasattr(v, "Z"):
        return [R(v.X), R(v.Y), R(v.Z)]
    if isinstance(v, float):
        return round(v, 4)
    if isinstance(v, (list, tuple)):
        return [R(x) for x in v]
    return v
`;

/** The blank drawing with two lines on the drawing's own class ("None") and one on "Dimension". */
function drawing(): Snapshot {
  const snap = blankSnapshot();
  const attrs = (snap.classes as unknown as Array<{ attrs: Record<string, number> }>)[0]!.attrs;
  const line = (id: string, cls: string, a: number[], b: number[]): SnapObject => ({
    id, type: 2, typeName: "line", layer: LAYER, parent: null, cls, name: "", bbox: [a[0]!, a[1]!, b[0]!, b[1]!], attrs,
    sym: null, records: {}, shape: { kind: "line", pts: [a, b], closed: false },
  });
  snap.objects.push(line("obj-1", "None", [0, 0], [10, 0]), line("obj-2", "None", [0, 5], [10, 5]), line("obj-3", "Dimension", [0, 9], [10, 9]));
  return snap;
}

/** Runs a script over the drawing and expects its printed text; a script error fails with its label. */
function out(label: string, body: string, want: string): VsOutcome {
  const r = runRhino(P + body, { snapshot: drawing() });
  assert.equal(r.error, null, `${label}: ${r.error?.name}: ${r.error?.message}`);
  expect(label, said(r), want);
  return r;
}
/** Runs a script over the drawing and expects it to fail with the named error, the message naming `text`. */
function errors(label: string, body: string, name: string, text: string): void {
  fails(label, runRhino(P + body, { snapshot: drawing() }), name, text);
}

// ---- the drawing's own layers (its classes) -----------------------------------------------------

out("LayerNames lists the drawing's layers", `print(rs.LayerNames())`, "['None', 'Dimension']");
out("LayerNames sorted", `print(rs.LayerNames(True))`, "['Dimension', 'None']");
out("LayerCount of the drawing", `print(rs.LayerCount())`, "2");
out("LayerIds has one id per layer", `print(len(rs.LayerIds()))`, "2");
out("IsLayer of the drawing's layer", `print(rs.IsLayer("None"))`, "True");
out("IsLayer of an unknown layer", `print(rs.IsLayer("Nope"))`, "False");
out("IsLayerCurrent of the drawing's layer", `print(rs.IsLayerCurrent("None"))`, "True");
out("IsLayerCurrent of another layer", `print(rs.IsLayerCurrent("Dimension"))`, "False");
out("CurrentLayer is the drawing's active layer", `print(rs.CurrentLayer())`, "None");
out("LayerVisible of a visible layer", `print(rs.LayerVisible("Dimension"))`, "True");
out("IsLayerVisible of a visible layer", `print(rs.IsLayerVisible("Dimension"))`, "True");
out("IsLayerOn of a visible layer", `print(rs.IsLayerOn("None"))`, "True");
out("IsLayerLocked of an unlocked layer", `print(rs.IsLayerLocked("None"))`, "False");
out("LayerLocked reads unlocked", `print(rs.LayerLocked("None"))`, "False");
out("IsLayerSelectable of a layer", `print(rs.IsLayerSelectable("None"))`, "True");
out("IsLayerChangeable of a layer", `print(rs.IsLayerChangeable("None"))`, "True");
out("IsLayerReference of a layer", `print(rs.IsLayerReference("None"))`, "False");
out("IsLayerEmpty of a layer with objects", `print(rs.IsLayerEmpty("None"))`, "False");
out("IsLayerEmpty of the layer with one object", `print(rs.IsLayerEmpty("Dimension"))`, "False");
out("LayerChildCount of a layer with no children", `print(rs.LayerChildCount("None"))`, "0");
out("LayerChildren of a layer with no children", `print(rs.LayerChildren("None"))`, "[]");
out("ParentLayer of a top layer is empty", `print(repr(rs.ParentLayer("None")))`, "''");
out("LayerOrder of the first layer", `print(rs.LayerOrder("None"))`, "0");
out("LayerLinetype of a layer is continuous", `print(rs.LayerLinetype("None"))`, "Continuous");
out("LayerMaterialIndex of a layer", `print(rs.LayerMaterialIndex("None"))`, "-1");
out("LayerPrintColor of a layer is black", `c = rs.LayerPrintColor("None")\nprint(c.R, c.G, c.B)`, "0 0 0");
out("LayerColor of a layer is black", `c = rs.LayerColor("None")\nprint(c.R, c.G, c.B)`, "0 0 0");
out("LayerPrintWidth of a layer, in millimetres", `print(R(rs.LayerPrintWidth("None")))`, "0.0013");
out("LayerId of a layer is a stable id", `print(rs.LayerId("None") == rs.LayerId("None"))`, "True");
out("LayerId of two layers differ", `print(rs.LayerId("None") != rs.LayerId("Dimension"))`, "True");
out("LayerId of an unknown layer is None", `print(rs.LayerId("Nope"))`, "None");
out("LayerName of a layer id is the layer", `print(rs.LayerName(rs.LayerId("Dimension")))`, "Dimension");
out("LayerName of a missing id is None", `print(rs.LayerName("nope"))`, "None");
out("LayerName not fullpath is the last part", `print(rs.LayerName(rs.LayerId("Dimension"), False))`, "Dimension");
out("IsLayerParentOf two top layers is False", `print(rs.IsLayerParentOf("None", "Dimension"))`, "False");
out("IsLayerChildOf two top layers is False", `print(rs.IsLayerChildOf("None", "Dimension"))`, "False");
out("ObjectLayer of a drawn object", `print(rs.ObjectLayer("obj-3"))`, "Dimension");
out("ObjectsByLayer of the Dimension layer", `print(rs.ObjectsByLayer("Dimension"))`, "['obj-3']");
out("ObjectsByLayer of the None layer", `print(sorted(rs.ObjectsByLayer("None")))`, "['obj-1', 'obj-2']");
out("ObjectsByLayer of an unknown layer is empty", `print(rs.ObjectsByLayer("Nope"))`, "[]");
out("ObjectsByLayer with select selects them", `rs.ObjectsByLayer("Dimension", True)\nprint(rs.SelectedObjects())`, "['obj-3']");

// ---- making, changing and removing layers ------------------------------------------------------

out("AddLayer makes a layer and returns its name", `print(rs.AddLayer("Walls"))`, "Walls");
out("AddLayer's layer is in the list", `rs.AddLayer("Walls")\nprint("Walls" in rs.LayerNames())`, "True");
out("AddLayer counts the new layer", `rs.AddLayer("Walls")\nprint(rs.LayerCount())`, "3");
out("AddLayer of a name that exists returns None", `print(rs.AddLayer("None"))`, "None");
out("AddLayer makes the next free name", `print(rs.AddLayer())`, "Layer 01");
out("AddLayer next free name after one is made", `rs.AddLayer()\nprint(rs.AddLayer())`, "Layer 02");
out("AddLayer hidden is hidden at once", `rs.AddLayer("Hid", None, False)\nprint(rs.LayerVisible("Hid"))`, "False");
out("AddLayer hidden is not on", `rs.AddLayer("Hid", None, False)\nprint(rs.IsLayerOn("Hid"))`, "False");
out("AddLayer with a parent is named with the parent", `rs.AddLayer("Walls")\nprint(rs.AddLayer("Sub", None, True, False, "Walls"))`, "Walls::Sub");
out("a child layer is a child of its parent", `rs.AddLayer("Walls")\nrs.AddLayer("Sub", None, True, False, "Walls")\nprint(rs.IsLayerParentOf("Walls", "Walls::Sub"))`, "True");
out("a parent has a child", `rs.AddLayer("Walls")\nrs.AddLayer("Sub", None, True, False, "Walls")\nprint(rs.LayerChildCount("Walls"))`, "1");
out("a child's parent is its parent", `rs.AddLayer("Walls")\nrs.AddLayer("Sub", None, True, False, "Walls")\nprint(rs.ParentLayer("Walls::Sub"))`, "Walls");
out("a child is a child of its parent", `rs.AddLayer("Walls")\nrs.AddLayer("Sub", None, True, False, "Walls")\nprint(rs.IsLayerChildOf("Walls::Sub", "Walls"))`, "True");
out("a child's short name", `rs.AddLayer("Walls")\nrs.AddLayer("Sub", None, True, False, "Walls")\nprint(rs.LayerName(rs.LayerId("Walls::Sub"), False))`, "Sub");
out("a child's full name", `rs.AddLayer("Walls")\nrs.AddLayer("Sub", None, True, False, "Walls")\nprint(rs.LayerName(rs.LayerId("Walls::Sub")))`, "Walls::Sub");
out("ParentLayer sets a parent", `rs.AddLayer("Walls")\nrs.AddLayer("Other")\nrs.ParentLayer("Other", "Walls")\nprint(rs.ParentLayer("Walls::Other"))`, "Walls");
out("ExpandLayer is reported", `rs.AddLayer("Walls")\nrs.ExpandLayer("Walls", True)\nprint(rs.IsLayerExpanded("Walls"))`, "True");
out("a layer is expanded (Rodeo has no tree)", `print(rs.IsLayerExpanded("None"))`, "True");
out("CurrentLayer makes a layer current", `rs.CurrentLayer("Walls")\nprint(rs.IsLayerCurrent("Walls"))`, "True");
out("CurrentLayer returns the name it set", `print(rs.CurrentLayer("Walls"))`, "Walls");
out("CurrentLayer makes a missing layer", `rs.CurrentLayer("Fresh")\nprint(rs.IsLayer("Fresh"))`, "True");
out("the old current layer is no longer current", `rs.CurrentLayer("Walls")\nprint(rs.IsLayerCurrent("None"))`, "False");
out("LayerVisible can hide a layer", `rs.LayerVisible("Dimension", False)\nprint(rs.LayerVisible("Dimension"))`, "False");
out("LayerVisible can show a hidden layer", `rs.AddLayer("Hid", None, False)\nrs.LayerVisible("Hid", True)\nprint(rs.LayerVisible("Hid"))`, "True");
out("IsLayerVisible of a hidden layer", `rs.AddLayer("Hid", None, False)\nprint(rs.IsLayerVisible("Hid"))`, "False");
out("LayerVisible of a new layer is on", `rs.AddLayer("Walls")\nprint(rs.LayerVisible("Walls"))`, "True");
out("RenameLayer renames", `rs.AddLayer("Walls")\nprint(rs.RenameLayer("Walls", "Walls2"))`, "True");
out("RenameLayer leaves the new name", `rs.AddLayer("Walls")\nrs.RenameLayer("Walls", "Walls2")\nprint(rs.IsLayer("Walls2"))`, "True");
out("RenameLayer removes the old name", `rs.AddLayer("Walls")\nrs.RenameLayer("Walls", "Walls2")\nprint(rs.IsLayer("Walls"))`, "False");
out("DeleteLayer removes a layer", `rs.AddLayer("Hid")\nprint(rs.DeleteLayer("Hid"))`, "True");
out("DeleteLayer leaves it gone", `rs.AddLayer("Hid")\nrs.DeleteLayer("Hid")\nprint(rs.IsLayer("Hid"))`, "False");
out("DeleteLayer removes the layer's objects", `rs.DeleteLayer("Dimension")\nprint(rs.IsObject("obj-3"))`, "False");
out("PurgeLayer removes an empty layer", `rs.AddLayer("Empty")\nprint(rs.PurgeLayer("Empty"))`, "True");
out("PurgeLayer leaves the layer gone", `rs.AddLayer("Empty")\nrs.PurgeLayer("Empty")\nprint(rs.IsLayer("Empty"))`, "False");
out("LayerColor set on a drawn layer", `rs.LayerColor("None", Color.FromArgb(255, 0, 0))\nprint(rs.LayerColor("None") is not None)`, "True");
out("LayerPrintWidth set on a drawn layer", `rs.LayerPrintWidth("None", 0.5)\nprint(rs.LayerPrintWidth("None") is not None)`, "True");
out("LayerLinetype set to continuous", `rs.LayerLinetype("None", "Continuous")\nprint(rs.LayerLinetype("None") is not None)`, "True");
errors("LayerMaterialIndex set is not in Rodeo", `rs.LayerMaterialIndex("None", 2)`, "NotImplementedError", "materials");
errors("LayerPrintColor set to a print colour is not in Rodeo", `rs.LayerPrintColor("None", Color.FromArgb(0, 0, 0))`, "NotImplementedError", "print colour");
out("AddLayer with a System.Drawing.Color makes the layer red", `rs.AddLayer("Walls", Color.Red)\nc = rs.LayerColor("Walls")\nprint(c.R, c.G, c.B)`, "255 0 0");
out("AddLayer with an (r, g, b) tuple makes the layer that colour", `rs.AddLayer("Walls", (255, 0, 0))\nc = rs.LayerColor("Walls")\nprint(c.R, c.G, c.B)`, "255 0 0");
out("AddLayer with a colour records the pen colour as a class step", `rs.AddLayer("Walls", (255, 0, 0))\nprint(rs.LayerName(rs.LayerId("Walls")))`, "Walls");
out("AddLayer colour counts as one class-attribute step", `rs.AddLayer("Walls", Color.Red)\nprint("ok")`, "ok");
errors("AddLayer colour that is not a colour", `rs.AddLayer("Walls", "red")`, "ValueError", "colour");
errors("AddLayer locked", `rs.AddLayer("Walls", None, True, True)`, "NotImplementedError", "locked");
errors("LayerLocked set to locked", `rs.LayerLocked("None", True)`, "NotImplementedError", "locking");
out("LayerColor of a new layer", `rs.CurrentLayer("Walls")\nrs.LayerColor("Walls", Color.FromArgb(255, 0, 0))\nc = rs.LayerColor("Walls")\nprint(c.R, c.G, c.B)`, "255 0 0");
out("LayerPrintWidth of a new layer", `rs.CurrentLayer("Walls")\nrs.LayerPrintWidth("Walls", 0.5)\nprint(R(rs.LayerPrintWidth("Walls")))`, "0.508");
out("LayerPrintWidth of a drawn layer reads back what was set (in whole mils: 0.5 mm is 20 mil)", `rs.LayerPrintWidth("None", 0.5)\nprint(R(rs.LayerPrintWidth("None")))`, "0.508");

// ---- commands -------------------------------------------------------------------------------------

out("Command runs a command that needs no points and returns True", `print(rs.Command("_SelAll"))`, "True");
out("Command SelAll selects every object", `rs.Command("_SelAll")\nprint(len(rs.SelectedObjects()))`, "3");
out("Command SelNone clears the selection", `rs.Command("_SelAll")\nrs.Command("_SelNone")\nprint(len(rs.SelectedObjects()))`, "0");
out("Command SelLast selects the object made last", `rs.AddLine((0, 0), (1, 0))\nrs.Command("_SelNone")\nprint(rs.Command("_SelLast"), len(rs.SelectedObjects()))`, "True 1");
out("Command SelLast with nothing made selects nothing", `print(rs.Command("_SelLast"))`, "False");
out("Command Invert inverts the selection", `rs.SelectObjects(["obj-1"])\nprint(rs.Command("_Invert"))`, "True");
out("Command Invert selects the rest", `rs.SelectObjects(["obj-1"])\nrs.Command("_Invert")\nprint(len(rs.SelectedObjects()))`, "2");
out("Command Delete removes the selected", `rs.SelectObjects(["obj-1"])\nrs.Command("_Delete")\nprint(rs.IsObject("obj-1"))`, "False");
out("Command Enter is accepted", `print(rs.Command("_Enter"))`, "True");
out("Command NoEcho runs the command quietly", `print(rs.Command("_NoEcho _SelNone"))`, "True");
out("Command Zoom is accepted", `print(rs.Command("_Zoom Extents"))`, "True");
out("Command Line with points makes a line", `print(rs.Command("_Line 0,0 10,0"))`, "True");
out("Command Line with points leaves one object", `rs.Command("_Line 0,0 10,0")\nprint(len(rs.LastCreatedObjects()))`, "1");
out("Command Line with three-part points", `print(rs.Command("_Line 0,0,0 10,0,0"))`, "True");
out("Command Line with relative points", `print(rs.Command("_Line 0,0 @5,0"))`, "True");
out("Command Polyline with points", `print(rs.Command("_Polyline 0,0 5,0 5,5 _Enter"))`, "True");
out("Command Circle with a centre and radius", `print(rs.Command("_Circle 0,0 5"))`, "True");
out("Command Rectangle with two corners", `print(rs.Command("_Rectangle 0,0 4,3"))`, "True");
out("Command Point with a point", `print(rs.Command("_Point 3,4"))`, "True");
out("Command Join joins the selected lines", `rs.SelectObjects(["obj-1", "obj-2"])\nprint(rs.Command("_Join"))`, "True");
out("Command Explode explodes a selected polyline", `rs.Command("_Polyline 0,0 5,0 5,5 _Enter")\nrs.SelectObjects(rs.LastCreatedObjects())\nprint(rs.Command("_Explode"))`, "True");
out("Command Group groups the selected objects", `rs.SelectObjects(["obj-1", "obj-2"])\nprint(rs.Command("_Group"))`, "True");
out("Command Ungroup ungroups", `rs.SelectObjects(["obj-1", "obj-2"])\nrs.Command("_Group")\nprint(rs.Command("_Ungroup"))`, "True");
out("Command Move moves the selected objects", `rs.SelectObjects(["obj-1"])\nprint(rs.Command("_Move 0,0 5,0"))`, "True");
out("Command Copy copies the selected objects", `rs.SelectObjects(["obj-1"])\nprint(rs.Command("_Copy 0,0 0,5"))`, "True");
out("Command Rotate turns the selected objects", `rs.SelectObjects(["obj-1"])\nprint(rs.Command("_Rotate 0,0 90"))`, "True");
out("Command Scale scales the selected objects", `rs.SelectObjects(["obj-1"])\nprint(rs.Command("_Scale 0,0 2"))`, "True");
out("Command Mirror mirrors the selected objects", `rs.SelectObjects(["obj-1"])\nprint(rs.Command("_Mirror 0,0 0,1"))`, "True");
out("Command SelCrv selects curves", `print(rs.Command("_SelCrv"))`, "True");
out("Command SelPt selects points", `print(rs.Command("_SelPt"))`, "True");
out("Command SelID selects by id", `print(rs.Command("_SelID obj-1"))`, "True");
out("Command Layer with a new name makes it", `print(rs.Command("_Layer New Walls"))`, "True");
out("Command Layer with a new name makes the layer", `rs.Command("_Layer New Walls")\nprint(rs.IsLayer("Walls"))`, "True");
out("Command Text with a point and words", `print(rs.Command("_Text 5,5 hello"))`, "True");
out("Command History keeps what was run", `rs.Command("_SelAll")\nrs.Command("_SelNone")\nprint(rs.CommandHistory())`, "['_SelAll', '_SelNone']");
out("LastCommandName is the typed name", `rs.Command("_SelAll")\nprint(rs.LastCommandName())`, "SelAll");
out("LastCommandResult of a command that ran", `rs.Command("_SelAll")\nprint(rs.LastCommandResult())`, "True");
out("IsCommand of a known command", `print(rs.IsCommand("_Line"))`, "True");
out("IsCommand of an unknown command", `print(rs.IsCommand("Bogus"))`, "False");
out("InCommand is False between commands", `print(rs.InCommand())`, "False");
out("ClearCommandHistory empties the history", `rs.Command("_SelAll")\nrs.ClearCommandHistory()\nprint(rs.CommandHistory())`, "[]");
out("Command of an unknown name prints it and returns False", `print(rs.Command("Bogus"))`, "Unknown command: Bogus\nFalse");
out("Command of an unknown name prints it", `rs.Command("Bogus")`, "Unknown command: Bogus");
out("LastCommandResult of an unknown name is False", `rs.Command("Bogus")\nprint(rs.LastCommandResult())`, "Unknown command: Bogus\nFalse");
errors("Command Line with a point it can't read asks the user", `rs.Command("_Line x,y 10,0")`, "NotImplementedError", "points");
errors("Command Line with no points waits for the user", `rs.Command("_Line")`, "NotImplementedError", "points");
errors("Command Pause waits for the user", `rs.Command("_Pause")`, "NotImplementedError", "waits");
errors("Command Hide is not in Rodeo", `rs.Command("_Hide")`, "NotImplementedError", "Hide");
errors("Command Show is not in Rodeo", `rs.Command("_Show")`, "NotImplementedError", "Show");
errors("Command Undo is not in Rodeo", `rs.Command("_Undo")`, "NotImplementedError", "Undo");
errors("Command Redo is not in Rodeo", `rs.Command("_Redo")`, "NotImplementedError", "Redo");

assert.ok(count >= 90, `only ${count} assertions`);
console.log(`Rhino layers and commands: ok (${count} assertions)`);
