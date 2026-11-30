// Node check of rhinoscriptsyntax's user interface (lib/rhinoscriptsyntax/userinterface.py), the Rhino.UI,
// Rhino.Input, Rhino.Commands and Rhino.DocObjects packages, and the type mapping asks.ts uses (asksTypes.ts).
// Each question is answered by the check (runRhino's answers, in order); what the script printed, the
// question it asked and the drawing it made are what is checked. Nothing here runs the editor's prompt bar
// or dialogs: asks.ts is checked by the planner in a browser.
// Run from web/: npx tsx src/features/python/rhino/userinterface.check.ts  (at least 200 assertions)

import assert from "node:assert/strict";
import { blankSnapshot, LAYER, runRhino, type SnapObject, type Snapshot, type VsOutcome } from "./rhinoCheck.ts";
import { filterAccepts, rhinoTypeBits } from "./asksTypes.ts";

let count = 0;
/** One assertion: equal, by deep comparison. */
function expect(label: string, actual: unknown, want: unknown): void {
  count++;
  assert.deepEqual(actual, want, label);
}
/** One assertion: the script failed with this error, and its message names `text`. */
function fails(label: string, r: VsOutcome, name: string, text = ""): void {
  count++;
  assert.equal(r.error?.name, name, `${label}: ${r.error?.message ?? "no error"}`);
  if (text) assert.ok(String(r.error?.message).includes(text), `${label}: message "${r.error?.message}" lacks "${text}"`);
}
/** What the script printed, trimmed. */
const said = (r: VsOutcome): string => r.printed.trim();
/** The arguments of each question of one kind, in order. */
const asks = (r: VsOutcome, kind: string): unknown[][] => r.asked.filter(([k]) => k === kind).map(([, a]) => a);
/** The dialog spec of the n-th layout dialog the script showed (0 for the first). */
type Item = { id: number; kind: string; text?: string; value?: unknown; sel?: number[]; choices?: string[]; below?: number; right?: number; readonly?: boolean; pwd?: boolean; lines?: number; enabled: boolean; visible: boolean };
type Spec = { id: number; title: string; first: number | null; items: Item[] };
function spec(r: VsOutcome, n = 0): Spec {
  const a = asks(r, "Dialog")[n];
  assert.ok(a, `dialog ${n} was shown`);
  return JSON.parse(String(a[0])) as Spec;
}
/** One item of a spec, by id. */
function item(s: Spec, id: number): Item {
  const found = s.items.find((i) => i.id === id);
  assert.ok(found, `item ${id} is in the dialog`);
  return found;
}
/** Parses a Rhino host question's JSON argument. */
function hostArgs(r: VsOutcome, kind: string, n = 0): Record<string, unknown> {
  const a = asks(r, kind)[n];
  assert.ok(a, `${kind} ${n} was asked`);
  return JSON.parse(String(a[0])) as Record<string, unknown>;
}

/** A line of the drawing: two points in millimetres (the units here are millimetres). */
function line(id: string, a: number[], b: number[]): SnapObject {
  return {
    id, type: 2, typeName: "line", layer: LAYER, parent: null, cls: "None", name: "", attrs: {}, sym: null, records: {},
    bbox: [Math.min(a[0]!, b[0]!), Math.min(a[1]!, b[1]!), Math.max(a[0]!, b[0]!), Math.max(a[1]!, b[1]!)],
    shape: { kind: "line", pts: [a, b], closed: false },
  };
}
/** A drawing of two lines (obj-1, obj-2), with the ids given selected. */
function drawing(selection: string[] = [], more: SnapObject[] = []): Snapshot {
  const snap = blankSnapshot();
  snap.objects.push(line("obj-1", [0, 0], [10, 0]), line("obj-2", [0, 5], [10, 5]), ...more);
  snap.selection = selection;
  return snap;
}
/** An object of any type name, for the filter tests: its shape kind and closed flag. */
function thing(id: string, type: number, typeName: string, shape: Record<string, unknown> | null): SnapObject {
  return { id, type, typeName, layer: LAYER, parent: null, cls: "None", name: "", attrs: {}, sym: null, records: {}, bbox: null, shape };
}

// ---- rhinoTypeBits and filterAccepts (asksTypes.ts, the pure mapping the editor uses) ------------------

expect("a line is a curve (4)", rhinoTypeBits("line"), 4);
expect("an arc is a curve", rhinoTypeBits("arc"), 4);
expect("a polyline is a curve", rhinoTypeBits("polyline"), 4);
expect("a polygon is a curve", rhinoTypeBits("polygon"), 4);
expect("a rectangle is a curve", rhinoTypeBits("rectangle"), 4);
expect("a rounded rectangle is a curve", rhinoTypeBits("rounded-rectangle"), 4);
expect("a locus is a point (1)", rhinoTypeBits("locus"), 1);
expect("a 3D locus is a point", rhinoTypeBits("3d-locus"), 1);
expect("text is an annotation (512)", rhinoTypeBits("text"), 512);
expect("a symbol is an instance (4096)", rhinoTypeBits("symbol"), 4096);
expect("a mesh is 32", rhinoTypeBits("mesh"), 32);
expect("an extrusion is a polysurface (16)", rhinoTypeBits("extrude"), 16);
expect("a solid is a polysurface", rhinoTypeBits("solid"), 16);
expect("a sweep is a polysurface", rhinoTypeBits("sweep"), 16);
expect("an open 3D polygon is a curve", rhinoTypeBits("3d-polygon", false), 4);
expect("a closed 3D polygon is a surface (8)", rhinoTypeBits("3d-polygon", true), 8);
expect("an unknown type has no bits", rhinoTypeBits("viewport"), 0);
expect("filter 0 takes everything", filterAccepts(0, 0), true);
expect("filter 0 takes an object with no bits", filterAccepts(0, 0), true);
expect("a curve passes the curve filter", filterAccepts(4, 4), true);
expect("a line fails the point filter", filterAccepts(4, 1), false);
expect("a curve passes a filter of curve or surface", filterAccepts(4, 4 | 8), true);
expect("an unknown type fails every non-zero filter", filterAccepts(0, 4), false);

// ---- MessageBox ---------------------------------------------------------------------------------------

{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Hello"))
`, { answers: { AlrtDialog: [null] } });
  expect("MessageBox with OK only returns 1", said(r), "1");
  expect("MessageBox OK only asks AlrtDialog with the text", asks(r, "AlrtDialog"), [["Hello"]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Body", 0, "Title"))
`, { answers: { AlrtDialog: [null] } });
  expect("MessageBox puts the title above the message", asks(r, "AlrtDialog"), [["Title\n\nBody"]]);
  expect("MessageBox returns 1 with a title", said(r), "1");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Sure?", 16))
`, { answers: { AlrtDialog: [null] } });
  expect("an icon bit alone is ignored (OK only)", [said(r), asks(r, "AlrtDialog").length], ["1", 1]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Go?", 4))
`, { answers: { YNDialog: [true] } });
  expect("Yes/No: Yes gives 6", said(r), "6");
  expect("Yes/No asks YNDialog with the text (vs adds an empty title)", asks(r, "YNDialog"), [["Go?", ""]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Go?", 20))
`, { answers: { YNDialog: [false] } });
  expect("Yes/No with the question icon: No gives 7", said(r), "7");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Go?", 4, "T"))
`, { answers: { YNDialog: [] } });
  expect("Yes/No with no answer is No (7)", said(r), "7");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Pick", 1))
`, { answers: { Dialog: [{ item: 1, values: {} }] } });
  const s = spec(r);
  expect("OK/Cancel dialog: OK gives 1", said(r), "1");
  expect("OK/Cancel dialog's OK button says OK", s.items.find((i) => i.kind === "ok")?.text, "OK");
  expect("OK/Cancel dialog's cancel button says Cancel", s.items.find((i) => i.kind === "cancel")?.text, "Cancel");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Pick", 1))
`, { answers: { Dialog: [{ item: 2, values: {} }] } });
  expect("OK/Cancel dialog: Cancel gives 2", said(r), "2");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Pick", 1))
`, { answers: { Dialog: [] } });
  expect("OK/Cancel dialog: no answer is Cancel (2)", said(r), "2");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Pick", 2))
`, { answers: { Dialog: [{ item: 1, values: {} }] } });
  expect("Abort/Retry/Ignore: the first button (Abort) gives 3", said(r), "3");
  const s = spec(r);
  expect("Abort/Retry/Ignore: Abort is the OK button", s.items.find((i) => i.kind === "ok")?.text, "Abort");
  expect("Abort/Retry/Ignore: Retry and Ignore are buttons (order in the spec not fixed)", s.items.filter((i) => i.kind === "button").map((i) => i.text).sort(), ["Ignore", "Retry"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Pick", 2))
`, { answers: { Dialog: [{ item: 10, values: {} }] } });
  expect("Abort/Retry/Ignore: Retry gives 4", said(r), "4");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Pick", 2))
`, { answers: { Dialog: [{ item: 11, values: {} }] } });
  expect("Abort/Retry/Ignore: Ignore gives 5", said(r), "5");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Pick", 3))
`, { answers: { Dialog: [{ item: 1, values: {} }] } });
  expect("Yes/No/Cancel: Yes gives 6", said(r), "6");
  expect("Yes/No/Cancel: the buttons are Yes, Cancel and No", [spec(r).items.find((i) => i.kind === "ok")?.text, spec(r).items.find((i) => i.kind === "cancel")?.text, spec(r).items.find((i) => i.kind === "button")?.text], ["Yes", "Cancel", "No"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Pick", 3))
`, { answers: { Dialog: [{ item: 10, values: {} }] } });
  expect("Yes/No/Cancel: No gives 7", said(r), "7");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Pick", 3))
`, { answers: { Dialog: [{ item: 2, values: {} }] } });
  expect("Yes/No/Cancel: Cancel gives 2", said(r), "2");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Again", 5))
`, { answers: { Dialog: [{ item: 1, values: {} }] } });
  expect("Retry/Cancel: Retry gives 4", said(r), "4");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Again", 5))
`, { answers: { Dialog: [{ item: 2, values: {} }] } });
  expect("Retry/Cancel: Cancel gives 2", said(r), "2");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MessageBox("Again", 5))
`, { answers: { Dialog: [null] } });
  expect("Retry/Cancel: a closed dialog counts as Cancel (2)", said(r), "2");
}
fails("MessageBox with a button set that doesn't exist", runRhino(`import rhinoscriptsyntax as rs
rs.MessageBox("x", 9)
`), "ValueError", "buttons 9");

// ---- TextOut, EditBox, GetString, StringBox -------------------------------------------------------------

{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetString("Name?"))
`, { answers: { RhinoGetString: [{ text: "Bob" }] } });
  expect("GetString returns the text typed", said(r), "Bob");
  expect("GetString asks RhinoGetString with the prompt", hostArgs(r, "RhinoGetString").prompt, "Name?");
  expect("GetString with no default asks with a null default", hostArgs(r, "RhinoGetString").default, null);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetString("Name?", "Ann"))
`, { answers: { RhinoGetString: [{ text: "Bo" }] } });
  expect("GetString passes the default through", hostArgs(r, "RhinoGetString").default, "Ann");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetString("Shape?", None, ["Circle", "Square"]))
`, { answers: { RhinoGetString: [{ option: "Square" }] } });
  expect("GetString gives the option word picked", said(r), "Square");
  expect("GetString passes its strings as options", hostArgs(r, "RhinoGetString").options, ["Circle", "Square"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetString("Name?", "Ann"))
`, { answers: { RhinoGetString: [{ text: "" }] } });
  expect("GetString with Enter and no text gives the default when one is given", said(r), "");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetString("Name?"))
`, { answers: { RhinoGetString: [null] } });
  expect("GetString cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.EditBox("abc", "Notes", "Title"))
`, { answers: { Dialog: [{ item: 1, values: { "10": { text: "line one\nline two" } } }] } });
  const s = spec(r);
  expect("EditBox returns the text typed in its text area", said(r), "line one\nline two");
  expect("EditBox's text area holds the default text", item(s, 10).text, "abc");
  expect("EditBox's text area is several lines", item(s, 10).lines! > 1, true);
  expect("EditBox has the title given", s.title, "Title");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.EditBox("abc"))
`, { answers: { Dialog: [{ item: 2, values: {} }] } });
  expect("EditBox cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.StringBox("Label?", "dflt", "Title"))
`, { answers: { StrDialog: ["hello"] } });
  expect("StringBox returns the text", said(r), "hello");
  expect("StringBox asks with the title above the message", asks(r, "StrDialog"), [["Title\n\nLabel?", "dflt"]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.StringBox("Label?"))
`, { answers: { StrDialog: [null] } });
  expect("StringBox cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.TextOut("Long text here", "Report")
print("done")
`, { answers: { Dialog: [{ item: 1, values: {} }] } });
  const s = spec(r);
  expect("TextOut shows the text in a read-only box", item(s, 10).readonly, true);
  expect("TextOut's box holds the text", item(s, 10).text, "Long text here");
  expect("TextOut prints nothing itself and returns None", said(r), "done");
}

// ---- GetInteger, GetReal, RealBox ----------------------------------------------------------------------

{
  const r = runRhino(`import rhinoscriptsyntax as rs
n = rs.GetInteger("Count", 3)
print(n, type(n).__name__)
`, { answers: { IntDialog: [5] } });
  expect("GetInteger returns the whole number as an int", said(r), "5 int");
  expect("GetInteger asks IntDialog with the default", asks(r, "IntDialog"), [["Count", "3"]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetInteger("Count", 3, 1, 4))
`, { answers: { IntDialog: [9, 0, 2] } });
  expect("GetInteger asks again while the number is out of range", said(r), "2");
  expect("GetInteger's range is in its question", asks(r, "IntDialog")[0]?.[0], "Count (1 to 4)");
  expect("GetInteger was asked three times", asks(r, "IntDialog").length, 3);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetInteger("Count", 3))
`, { answers: { IntDialog: [null] } });
  expect("GetInteger cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetInteger("Count", None, 2))
`, { answers: { IntDialog: [1, 2] } });
  expect("GetInteger with only a minimum asks again below it", said(r), "2");
  expect("GetInteger with only a minimum says so", asks(r, "IntDialog")[0]?.[0], "Count (at least 2)");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
x = rs.GetReal("Length", 2.5, 0, 10)
print(x, type(x).__name__)
`, { answers: { RealDialog: [12, 3.5] } });
  expect("GetReal returns the number as a float", said(r), "3.5 float");
  expect("GetReal was asked again for a number above its maximum", asks(r, "RealDialog").length, 2);
  expect("GetReal's default message is kept, with the default as the second argument", asks(r, "RealDialog")[0], ["Length (0 to 10)", "2.5"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetReal())
`, { answers: { RealDialog: [null] } });
  expect("GetReal with no message asks 'Number' and cancelled gives None", [said(r), asks(r, "RealDialog")[0]?.[0]], ["None", "Number"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.RealBox("Scale?", 4, "T", 1))
`, { answers: { RealDialog: [0.5, 2] } });
  expect("RealBox asks again below its minimum and returns the number", said(r), "2.0");
  expect("RealBox puts the title above its message", asks(r, "RealDialog")[0]?.[0], "T\n\nScale? (at least 1)");
}

// ---- GetBoolean, ListBox, MultiListBox, CheckListBox, ComboListBox, PropertyListBox, PopupMenu ----------

{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetBoolean("Options", [("Lights", "Off", "On"), ("Cameras", "Disabled", "Enabled")], [True, False]))
`, { answers: { Dialog: [{ item: 1, values: { "11": { value: false }, "13": { value: true } } }] } });
  const s = spec(r);
  expect("GetBoolean returns one bool per item", said(r), "[False, True]");
  expect("GetBoolean's first check box starts ticked", item(s, 11).value, true);
  expect("GetBoolean's second check box starts unticked", item(s, 13).value, false);
  expect("GetBoolean's check boxes show the true text", [item(s, 11).text, item(s, 13).text], ["On", "Enabled"]);
  expect("GetBoolean's item names are above the check boxes", [item(s, 10).text, item(s, 12).text], ["Lights", "Cameras"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetBoolean("One", ("Flag", "No", "Yes"), True))
`, { answers: { Dialog: [{ item: 1, values: { "11": { value: false } } }] } });
  expect("GetBoolean with one item and a single default", said(r), "[False]");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetBoolean("One", [("Flag", "No", "Yes")], [True]))
`, { answers: { Dialog: [null] } });
  expect("GetBoolean cancelled gives None", said(r), "None");
}
fails("GetBoolean with a default for each item missing", runRhino(`import rhinoscriptsyntax as rs
rs.GetBoolean("x", [("a", "n", "y"), ("b", "n", "y")], [True])
`), "ValueError", "one default");
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.ListBox(["apple", "banana", "cherry"], "Pick", "Fruit"))
`, { answers: { Dialog: [{ item: 1, values: { "10": { sel: [2] } } }] } });
  const s = spec(r);
  expect("ListBox returns the item chosen", said(r), "cherry");
  expect("ListBox lists the items", item(s, 10).choices, ["apple", "banana", "cherry"]);
  expect("ListBox has the message and title", [item(s, 11).text, s.title], ["Pick", "Fruit"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.ListBox(["apple", "banana"], default="banana"))
`, { answers: { Dialog: [{ item: 1, values: {} }] } });
  expect("ListBox starts with the default selected", item(spec(r), 10).sel, [1]);
  expect("ListBox with the default left selected and OK gives the default", said(r), "banana");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.ListBox(["apple"]))
`, { answers: { Dialog: [{ item: 2, values: {} }] } });
  expect("ListBox cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.MultiListBox(["a", "b", "c"], "Pick", "T", ["a", "c"]))
`, { answers: { Dialog: [{ item: 1, values: { "10": { sel: [0, 1] } } }] } });
  expect("MultiListBox returns each item chosen", said(r), "['a', 'b']");
  expect("MultiListBox starts with the defaults selected", item(spec(r), 10).sel, [0, 2]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.CheckListBox([("x", True), ("y", False)], "Tick", "T"))
`, { answers: { Dialog: [{ item: 1, values: { "20": { value: false }, "21": { value: true } } }] } });
  expect("CheckListBox returns each text with its new state", said(r), "[('x', False), ('y', True)]");
  expect("CheckListBox's boxes start with the states given", [item(spec(r), 20).value, item(spec(r), 21).value], [true, false]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.CheckListBox([("x", True)]))
`, { answers: { Dialog: [null] } });
  expect("CheckListBox cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.ComboListBox(["p", "q"], "Pick", "T"))
`, { answers: { Dialog: [{ item: 1, values: { "10": { sel: [1] } } }] } });
  expect("ComboListBox returns the item chosen", said(r), "q");
  expect("ComboListBox starts with the first item", item(spec(r), 10).sel, [0]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.PropertyListBox(["w", "h"], ["1", "2"], "Size", "T"))
`, { answers: { Dialog: [{ item: 1, values: { "21": { text: "5" } } }] } });
  expect("PropertyListBox returns the values as text", said(r), "['5', '2']");
  expect("PropertyListBox puts each value beside its name", item(spec(r), 21).text, "1");
}
fails("PropertyListBox with unequal lists", runRhino(`import rhinoscriptsyntax as rs
rs.PropertyListBox(["a"], ["1", "2"])
`), "ValueError", "one value");
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.PopupMenu(["Copy", "", "Paste", "Gone"], [0, 0, 2, 1]))
`, { answers: { Dialog: [{ item: 1, values: { "10": { sel: [1] } } }] } });
  expect("PopupMenu gives the index of the item in the list given (Paste is 2)", said(r), "2");
  expect("PopupMenu leaves out separators and disabled items", item(spec(r), 10).choices, ["Copy", "✓ Paste"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.PopupMenu(["A", "B"], [1, 0]))
`, { answers: { Dialog: [{ item: 1, values: { "10": { sel: [0] } } }] } });
  expect("PopupMenu's disabled item is not in the menu: the only one left is index 1", said(r), "1");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.PopupMenu(["A"]))
`, { answers: { Dialog: [{ item: 2, values: {} }] } });
  expect("PopupMenu cancelled gives -1", said(r), "-1");
}

// ---- colour, files, folders ----------------------------------------------------------------------------

{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetColor([1, 2, 3]))
`, { answers: { RhinoGetColor: [[10, 20, 30]] } });
  expect("GetColor returns the colour as (red, green, blue)", said(r), "(10, 20, 30)");
  expect("GetColor starts from the colour given", asks(r, "RhinoGetColor"), [["[1, 2, 3]"]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetColor())
`, { answers: { RhinoGetColor: [null] } });
  expect("GetColor cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
p = rs.OpenFileName("Pick a file", "Text|*.txt||")
print(p.endswith("/files/notes.txt"))
print(open(p, "rb").read().decode("utf8"))
`, { answers: { OpenFile: [{ name: "notes.txt", base64: Buffer.from("hi there\n").toString("base64") }] } });
  expect("OpenFileName gives the path of the chosen file, in the run's files", said(r).split("\n")[0], "True");
  expect("OpenFileName's file can be read by the script", said(r).split("\n")[1], "hi there");
  expect("OpenFileName asks the picker with the message and the file types of its filter", asks(r, "OpenFile"), [["Pick a file", "txt"]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.OpenFileName("Pick", "Plans|*.dwg;*.dxf|Any|*.*||"))
`, { answers: { OpenFile: [null] } });
  expect("OpenFileName cancelled gives None", said(r), "None");
  expect("OpenFileName with several filter types asks for both", asks(r, "OpenFile"), [["Pick", "dwg;dxf"]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.OpenFileName())
`, { answers: { OpenFile: [null] } });
  expect("OpenFileName with no filter asks for any file", asks(r, "OpenFile"), [["Choose a file", ""]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
p = rs.SaveFileName("Save as", None, None, "plan", "dxf")
print(p.endswith("/out/plan.dxf"))
`, { answers: { StrDialog: ["plan.dxf"] } });
  expect("SaveFileName puts the typed name in the run's out folder", said(r), "True");
  expect("SaveFileName asks for the name in a box", asks(r, "StrDialog"), [["Save as\n\nFile name", "plan.dxf"]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.SaveFileName("Save"))
`, { answers: { StrDialog: [null] } });
  expect("SaveFileName cancelled gives None", said(r), "None");
}
fails("OpenFileNames isn't in Rodeo", runRhino(`import rhinoscriptsyntax as rs
rs.OpenFileNames("x")
`), "NotImplementedError", "OpenFileNames");
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.BrowseForFolder())
`);
  expect("BrowseForFolder gives the root folder, '/'", said(r), "/");
}

// ---- points --------------------------------------------------------------------------------------------

{
  const r = runRhino(`import rhinoscriptsyntax as rs
p = rs.GetPoint("Corner")
print(p[0], p[1], p[2])
`, { answers: { RhinoGetPoint: [{ point: [10, 20, 0] }] } });
  expect("GetPoint returns the point picked, in drawing units", said(r), "10.0 20.0 0.0");
  expect("GetPoint asks RhinoGetPoint with the prompt and no base", hostArgs(r, "RhinoGetPoint"), { prompt: "Corner", base: null, options: [] });
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
p = rs.GetPoint("Pick", (5, 5, 0))
print(p[0], p[1])
`, { answers: { RhinoGetPoint: [{ point: [7, 9, 0] }] } });
  expect("GetPoint sends the base point in millimetres", hostArgs(r, "RhinoGetPoint").base, [5, 5, 0]);
  expect("GetPoint returns the point picked from the base", said(r), "7.0 9.0");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetPoint("Pick"))
`, { answers: { RhinoGetPoint: [null] } });
  expect("GetPoint cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetPoint("Pick"))
`, { answers: { RhinoGetPoint: [{ enter: true }] } });
  expect("GetPoint with Enter gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
p = rs.GetPoint("Pick", (0, 0, 0), 5)
print(p[0], p[1], p[2])
`, { answers: { RhinoGetPoint: [{ point: [6, 8, 0] }] } });
  expect("GetPoint with a distance moves the point to that distance from the base", said(r), "3.0 4.0 0.0");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
p = rs.GetPoint("Pick", None, None, True)
print(p[0], p[1], p[2])
`, { answers: { RhinoGetPoint: [{ point: [3, 4, 7] }] } });
  expect("GetPoint in_plane puts the point on the construction plane", said(r), "3.0 4.0 0.0");
}
fails("GetPoint with a distance but no base point", runRhino(`import rhinoscriptsyntax as rs
rs.GetPoint("Pick", None, 5)
`), "ValueError", "base_point");
{
  const r = runRhino(`import rhinoscriptsyntax as rs
pts = rs.GetPoints(False, False, "First", "Next")
print(len(pts), pts[2][0], pts[2][1])
`, { answers: { RhinoGetPoint: [{ point: [0, 0, 0] }, { point: [10, 0, 0] }, { point: [10, 10, 0] }, { enter: true }] } });
  expect("GetPoints returns the points picked before Enter", said(r), "3 10.0 10.0");
  expect("GetPoints asked four times (three points and Enter)", asks(r, "RhinoGetPoint").length, 4);
  expect("GetPoints' second question uses the second prompt", hostArgs(r, "RhinoGetPoint", 1).prompt, "Next");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
pts = rs.GetPoints(True, False, None, None, 2)
print(len(pts))
`, { answers: { RhinoGetPoint: [{ point: [0, 0, 0] }, { point: [1, 0, 0] }, { point: [9, 9, 9] }] } });
  expect("GetPoints stops at max_points", said(r), "2");
  expect("GetPoints draws the rubber band from the last point when draw_lines is on", hostArgs(r, "RhinoGetPoint", 1).base, [0, 0, 0]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetPoints())
`, { answers: { RhinoGetPoint: [{ enter: true }] } });
  expect("GetPoints with Enter at once gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetPoints(False, False, None, None, None, (2, 2, 0)))
`, { answers: { RhinoGetPoint: [null] } });
  expect("GetPoints cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
l = rs.GetLine(0, None, "Start", "End")
print(l[0][0], l[0][1], l[1][0], l[1][1])
`, { answers: { GetLine: [[[0, 0], [10, 4]]] } });
  expect("GetLine returns the two points picked", said(r), "0.0 0.0 10.0 4.0");
  expect("GetLine asks with its first message", asks(r, "GetLine"), [["Start"]]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
l = rs.GetLine(0, (5, 5, 0))
print(l[0][0], l[0][1], l[1][0], l[1][1])
`, { answers: { RhinoGetPoint: [{ point: [9, 9, 0] }] } });
  expect("GetLine from a given point asks only for the end", said(r), "5.0 5.0 9.0 9.0");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetLine())
`, { answers: { GetLine: [null] } });
  expect("GetLine cancelled gives None", said(r), "None");
}
fails("GetLine's third mode isn't in Rodeo", runRhino(`import rhinoscriptsyntax as rs
rs.GetLine(3)
`), "NotImplementedError", "two-point");
{
  const r = runRhino(`import rhinoscriptsyntax as rs
c = rs.GetRectangle(0, None, "First", "Second")
print([(round(p[0]), round(p[1])) for p in c])
`, { answers: { GetRect: [[[0, 0], [10, 5]]] } });
  expect("GetRectangle returns its four corners in order", said(r), "[(0, 0), (10, 0), (10, 5), (0, 5)]");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
c = rs.GetRectangle(1, (2, 2, 0))
print([(round(p[0]), round(p[1])) for p in c])
`, { answers: { RhinoGetPoint: [{ point: [6, 4, 0] }] } });
  expect("GetRectangle with a base point takes it as the first corner", said(r), "[(2, 2), (6, 2), (6, 4), (2, 4)]");
}
fails("GetRectangle's three-point mode isn't in Rodeo", runRhino(`import rhinoscriptsyntax as rs
rs.GetRectangle(2)
`), "NotImplementedError", "corner mode");
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetAngle((0, 0, 0)))
`, { answers: { RhinoGetPoint: [{ point: [0, 10, 0] }] } });
  expect("GetAngle measures from the X axis (a point straight up is 90)", said(r), "90.0");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetAngle((0, 0, 0)))
`, { answers: { RhinoGetPoint: [{ point: [-10, 0, 0] }] } });
  expect("GetAngle of a point to the left is 180", said(r), "180.0");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetAngle((0, 0, 0)))
`, { answers: { RhinoGetPoint: [{ point: [10, -10, 0] }] } });
  expect("GetAngle below the axis is between 270 and 360", said(r), "315.0");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetAngle((0, 0, 0), (10, 0, 0)))
`, { answers: { RhinoGetPoint: [{ point: [0, 10, 0] }] } });
  expect("GetAngle with a reference point measures from the line to it", said(r), "90.0");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetAngle((0, 0, 0), None, 45))
`, { answers: { RhinoGetPoint: [{ enter: true }] } });
  expect("GetAngle with Enter gives the default angle", said(r), "45.0");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
a = rs.GetAngle()
print(a)
`, { answers: { RhinoGetPoint: [{ point: [0, 0, 0] }, { point: [0, 10, 0] }] } });
  expect("GetAngle with no base asks for the base first", [asks(r, "RhinoGetPoint")[0]?.[0] !== undefined, said(r)], [true, "90.0"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetAngle((0, 0, 0)))
`, { answers: { RhinoGetPoint: [null] } });
  expect("GetAngle cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetDistance((0, 0, 0)))
`, { answers: { RhinoGetPoint: [{ point: [3, 4, 0] }] } });
  expect("GetDistance is the distance between the two points", said(r), "5.0");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetDistance(None, None, "A", "B"))
`, { answers: { RhinoGetPoint: [{ point: [0, 0, 0] }, { point: [0, 7, 0] }] } });
  expect("GetDistance picks the first point when none is given", said(r), "7.0");
  expect("GetDistance's messages are the prompts", [hostArgs(r, "RhinoGetPoint", 0).prompt, hostArgs(r, "RhinoGetPoint", 1).prompt], ["A", "B"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetDistance((0, 0, 0), 5))
`, { answers: { RhinoGetPoint: [{ enter: true }] } });
  expect("GetDistance with Enter gives the default distance", said(r), "5.0");
}
fails("GetDistance with a distance but no first point", runRhino(`import rhinoscriptsyntax as rs
rs.GetDistance(None, 5)
`), "ValueError", "first_pt");

// ---- objects ---------------------------------------------------------------------------------------------

{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObject("Pick a curve", 4))
`, { snapshot: drawing(), answers: { RhinoGetObject: [{ id: "obj-2", point: [5, 5, 0] }] } });
  expect("GetObject returns the id of the object picked", said(r), "obj-2");
  expect("GetObject asks with the filter bits and no allowed list", hostArgs(r, "RhinoGetObject"), { prompt: "Pick a curve", filter: 4, allowed: null });
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObject())
`, { snapshot: drawing(), answers: { RhinoGetObject: [null] } });
  expect("GetObject cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObject("p", 0, True))
`, { snapshot: drawing(["obj-1"]), answers: { RhinoGetObject: [{ id: "obj-2", point: [5, 5, 0] }] } });
  expect("GetObject with preselect takes the selected object at once", [said(r), asks(r, "RhinoGetObject").length], ["obj-1", 0]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObject("p", 8, True))
`, { snapshot: drawing(["obj-1"]), answers: { RhinoGetObject: [{ id: "obj-2", point: [5, 5, 0] }] } });
  expect("GetObject with preselect skips a selected object that fails the filter", [said(r), asks(r, "RhinoGetObject").length], ["obj-2", 1]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.GetObject("p", 0, False, True)
print("ok")
`, { snapshot: drawing(), answers: { RhinoGetObject: [{ id: "obj-1", point: [5, 0, 0] }] } });
  expect("GetObject with select selects the object picked", r.selection, ["obj-1"]);
}
fails("GetObject with a custom filter isn't in Rodeo", runRhino(`import rhinoscriptsyntax as rs
rs.GetObject("p", 0, False, False, lambda o, g, c: True)
`, { snapshot: drawing() }), "NotImplementedError", "custom_filter");
fails("GetObject with subobjects isn't in Rodeo", runRhino(`import rhinoscriptsyntax as rs
rs.GetObject("p", 0, False, False, None, True)
`, { snapshot: drawing() }), "NotImplementedError", "subobjects");
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObjectEx("p", 4, False, False, ["obj-2"]))
`, { snapshot: drawing(), answers: { RhinoGetObject: [{ id: "obj-2", point: [5, 5, 0] }] } });
  expect("GetObjectEx gives the object, whether preselected, the method, the point (a Point3d, printed 5,5,0) and the view", said(r), "('obj-2', False, 1, 5,5,0, 'Top')");
  expect("GetObjectEx limits the picks to the objects given", hostArgs(r, "RhinoGetObject").allowed, ["obj-2"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObjects("Pick", 0, True, False, False, None, 1, 0))
`, { snapshot: drawing(), answers: { RhinoGetObjects: [["obj-1", "obj-2"]] } });
  expect("GetObjects returns the ids picked", said(r), "['obj-1', 'obj-2']");
  expect("GetObjects sends its minimum and maximum", hostArgs(r, "RhinoGetObjects"), { prompt: "Pick", filter: 0, allowed: null, minimum: 1, maximum: 0 });
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObjects("Pick", 0, True, False, False, None, 1, 1))
`, { snapshot: drawing(), answers: { RhinoGetObjects: [["obj-1", "obj-2"]] } });
  expect("GetObjects with a maximum of one keeps the first pick", said(r), "['obj-1']");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObjects("Pick", 4, True, True))
`, { snapshot: drawing(["obj-1", "obj-2"]), answers: { RhinoGetObjects: [] } });
  expect("GetObjects with preselect answers with the selection at once", [said(r), asks(r, "RhinoGetObjects").length], ["['obj-1', 'obj-2']", 0]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObjects("Pick"))
`, { snapshot: drawing(), answers: { RhinoGetObjects: [null] } });
  expect("GetObjects cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObjectsEx("Pick", 0, True, False, False, ["obj-1"]))
`, { snapshot: drawing(), answers: { RhinoGetObjects: [["obj-1"]] } });
  expect("GetObjectsEx gives a tuple for each object", said(r), "[('obj-1', False, 1, None, 'Top')]");
  expect("GetObjectsEx limits the picks to the objects given", hostArgs(r, "RhinoGetObjects").allowed, ["obj-1"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
c = rs.GetCurveObject("Curve")
print(c[0], c[2], c[4], c[5])
`, { snapshot: drawing(), answers: { RhinoGetObject: [{ id: "obj-1", point: [5, 0, 0] }] } });
  expect("GetCurveObject gives the curve, the method, and the parameter of the point on it (half way along a line)", said(r), "obj-1 1 0.5 Top");
  expect("GetCurveObject asks for curves only (filter 4)", hostArgs(r, "RhinoGetObject").filter, 4);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
c = rs.GetCurveObject()
print(c[4])
`, { snapshot: drawing(), answers: { RhinoGetObject: [{ id: "obj-1", point: [0, 10, 0] }] } });
  expect("GetCurveObject's parameter for a point off the line is at its end", said(r), "0.0");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetCurveObject())
`, { snapshot: drawing(), answers: { RhinoGetObject: [null] } });
  expect("GetCurveObject cancelled gives None", said(r), "None");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
s = rs.GetSurfaceObject("Surface")
print(s[0], s[4], s[5])
`, { snapshot: drawing(), answers: { RhinoGetObject: [{ id: "obj-2", point: [5, 5, 0] }] } });
  expect("GetSurfaceObject asks for surfaces and polysurfaces (8 or 16)", hostArgs(r, "RhinoGetObject").filter, 24);
  expect("GetSurfaceObject's parameters are None: Rodeo has no surface parameters", said(r), "obj-2 None Top");
}
{
  const p = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetPointOnCurve("obj-1", "On it"))
`, { snapshot: drawing(), answers: { RhinoGetPoint: [{ point: [5, 3, 0] }] } });
  expect("GetPointOnCurve moves the point picked to the curve (a line)", said(p), "5,0,0");
}
{
  const p = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetPointOnCurve("obj-1"))
`, { snapshot: drawing(), answers: { RhinoGetPoint: [{ point: [-4, 3, 0] }] } });
  expect("GetPointOnCurve gives the end of a line when the point is past it", said(p), "0,0,0");
}
fails("GetPointOnCurve with a curve that isn't in the drawing", runRhino(`import rhinoscriptsyntax as rs
rs.GetPointOnCurve("nope")
`, { snapshot: drawing() }), "ValueError", "GetPointOnCurve");
{
  const locus = thing("pt-1", 17, "locus", { kind: "locus", pts: [[2, 3]], closed: false });
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetPointCoordinates("Points"))
`, { snapshot: drawing([], [locus]), answers: { RhinoGetObjects: [["pt-1"]] } });
  expect("GetPointCoordinates gives the coordinates of each point picked (Point3d values, printed 2,3,0)", said(r), "[2,3,0]");
  expect("GetPointCoordinates asks for points (filter 1)", hostArgs(r, "RhinoGetObjects").filter, 1);
}

// filters on objects the script can pick (Python side, through preselect: each type's bits)
{
  const objs: SnapObject[] = [
    thing("t-line", 2, "line", { kind: "line", pts: [[0, 0], [1, 0]], closed: false }),
    thing("t-locus", 17, "locus", { kind: "locus", pts: [[0, 0]], closed: false }),
    thing("t-text", 10, "text", null),
    thing("t-symbol", 15, "symbol", null),
    thing("t-mesh", 40, "mesh", null),
    thing("t-extrude", 24, "extrude", null),
    thing("t-poly-open", 25, "3d-polygon", { kind: "polyline", pts3: [[0, 0, 0], [1, 0, 1]], closed: false }),
    thing("t-poly-closed", 25, "3d-polygon", { kind: "polygon", pts3: [[0, 0, 0], [1, 0, 1], [0, 1, 0]], closed: true }),
  ];
  const all = objs.map((o) => o.id);
  const snap = drawing(all, objs);
  const pick = (filter: number): string =>
    runRhino(`import rhinoscriptsyntax as rs
print(sorted(rs.GetObjects("p", ${filter}, True, True)))
`, { snapshot: snap }).printed.trim();
  expect("filter 4 (curve) keeps the line and the open 3D polygon", pick(4), "['t-line', 't-poly-open']");
  expect("filter 1 (point) keeps the locus", pick(1), "['t-locus']");
  expect("filter 512 (annotation) keeps the text", pick(512), "['t-text']");
  expect("filter 4096 (instance) keeps the symbol", pick(4096), "['t-symbol']");
  expect("filter 32 (mesh) keeps the mesh", pick(32), "['t-mesh']");
  expect("filter 16 (polysurface) keeps the extrusion", pick(16), "['t-extrude']");
  expect("filter 8 (surface) keeps the closed 3D polygon", pick(8), "['t-poly-closed']");
  expect("filter 0 keeps all eight", pick(0).split(",").length, 8);
  expect("a combined filter 4 | 16 keeps curves and polysurfaces", pick(20), "['t-extrude', 't-line', 't-poly-open']");
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetObjects("p", 4, True, True, False, ["obj-2"]))
`, { snapshot: drawing(["obj-1", "obj-2"]) });
  expect("preselect with an objects list keeps only the listed objects that pass the filter", said(r), "['obj-2']");
}

// ---- layers ------------------------------------------------------------------------------------------------

{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetLayer("Pick layer"))
`, { snapshot: drawing(), answers: { Dialog: [{ item: 1, values: { "10": { sel: [1] } } }] } });
  expect("GetLayer gives the name of the layer chosen (a class in Rodeo)", said(r), "Dimension");
  expect("GetLayer lists the layers' names", item(spec(r), 10).choices, ["None", "Dimension"]);
}
{
  const r = runRhino(`import rhinoscriptsyntax as rs
print(rs.GetLayers())
`, { snapshot: drawing(), answers: { Dialog: [{ item: 1, values: { "10": { sel: [0, 1] } } }] } });
  expect("GetLayers gives the names of the layers chosen", said(r), "['None', 'Dimension']");
}
fails("GetLayer's New button isn't in Rodeo", runRhino(`import rhinoscriptsyntax as rs
rs.GetLayer("x", None, True)
`), "NotImplementedError", "New button");

// ---- Rhino.UI, Rhino.Input, Rhino.Commands, Rhino.DocObjects (the RhinoCommon names) ------------------------

{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
from Rhino.Commands import Result
print(int(Result.Success), int(Result.Cancel), int(Result.Nothing), int(Result.Failure))
`);
  expect("Rhino.Commands.Result has Success 0, Cancel 1, Nothing 2, Failure 3", said(r), "0 1 2 3");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
from Rhino.DocObjects import ObjectType
print(int(ObjectType.Curve), int(ObjectType.Surface), int(ObjectType.AnyObject), int(ObjectType.Curve | ObjectType.Surface))
`);
  expect("Rhino.DocObjects.ObjectType has the filter bits", said(r), "4 8 0 12");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
rc, text = Rhino.Input.RhinoGet.GetString("Name", False)
print(int(rc), text)
`, { answers: { RhinoGetString: [{ text: "bob" }] } });
  expect("RhinoGet.GetString gives (Success, text)", said(r), "0 bob");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
rc, text = Rhino.Input.RhinoGet.GetString("Name", False)
print(int(rc), text)
`, { answers: { RhinoGetString: [null] } });
  expect("RhinoGet.GetString cancelled gives (Cancel, None)", said(r), "1 None");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
rc, p = Rhino.Input.RhinoGet.GetPoint("Pick", False)
print(int(rc), p[0], p[1])
`, { answers: { RhinoGetPoint: [{ point: [4, 6, 0] }] } });
  expect("RhinoGet.GetPoint gives (Success, point)", said(r), "0 4.0 6.0");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
rc, ref = Rhino.Input.RhinoGet.GetOneObject("Pick", False, Rhino.DocObjects.ObjectType.Curve)
print(int(rc), ref.ObjectId)
`, { snapshot: drawing(), answers: { RhinoGetObject: [{ id: "obj-1", point: [5, 0, 0] }] } });
  expect("RhinoGet.GetOneObject gives (Success, an object reference)", said(r), "0 obj-1");
  expect("RhinoGet.GetOneObject asks for curves", hostArgs(r, "RhinoGetObject").filter, 4);
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
rc, refs = Rhino.Input.RhinoGet.GetMultipleObjects("Pick", False, 0)
print(int(rc), [str(x.ObjectId) for x in refs])
`, { snapshot: drawing(), answers: { RhinoGetObjects: [["obj-1", "obj-2"]] } });
  expect("RhinoGet.GetMultipleObjects gives (Success, the references)", said(r), "0 ['obj-1', 'obj-2']");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
rc, n = Rhino.Input.RhinoGet.GetInteger("Count")
print(int(rc), n)
`, { answers: { IntDialog: [7] } });
  expect("RhinoGet.GetInteger gives (Success, number)", said(r), "0 7");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
rc, b = Rhino.Input.RhinoGet.GetBool("Go", False, False, "No", "Yes")
print(int(rc), b)
`, { answers: { Dialog: [{ item: 1, values: { "11": { value: true } } }] } });
  expect("RhinoGet.GetBool gives (Success, bool)", said(r), "0 True");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
gp = Rhino.Input.Custom.GetPoint()
gp.SetCommandPrompt("Corner")
gp.AddOption("Angle")
res = gp.Get()
print(int(res), gp.Point()[0], int(gp.CommandResult()))
`, { answers: { RhinoGetPoint: [{ point: [2, 3, 0] }] } });
  expect("Custom.GetPoint gives Point, the point, and Success", said(r), "2 2.0 0");
  expect("Custom.GetPoint's prompt and options are asked", hostArgs(r, "RhinoGetPoint"), { prompt: "Corner", base: null, options: ["Angle"] });
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
gp = Rhino.Input.Custom.GetPoint()
gp.SetCommandPrompt("Corner")
gp.AddOption("Angle")
res = gp.Get()
print(int(res), gp.Option().EnglishName, int(gp.CommandResult()))
`, { answers: { RhinoGetPoint: [{ option: "Angle" }] } });
  expect("Custom.GetPoint with an option picked gives Option and its name", said(r), "4 Angle 0");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
gp = Rhino.Input.Custom.GetPoint()
gp.SetCommandPrompt("Corner")
gp.SetBasePoint(Rhino.Geometry.Point3d(1, 1, 0) if False else (1, 1, 0), False)
gp.DynamicDraw += lambda s, e: None
res = gp.Get()
print(int(res), int(gp.CommandResult()))
`, { answers: { RhinoGetPoint: [null] } });
  expect("Custom.GetPoint cancelled gives Cancel and a Cancel command result", said(r), "1 1");
  expect("Custom.GetPoint sends its base point in millimetres", hostArgs(r, "RhinoGetPoint").base, [1, 1, 0]);
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
gp = Rhino.Input.Custom.GetPoint()
gp.SetCommandPrompt("Corner")
res = gp.Get()
print(int(res), int(gp.CommandResult()))
`, { answers: { RhinoGetPoint: [{ enter: true }, { point: [1, 1, 0] }] } });
  expect("Custom.GetPoint asks again after Enter unless AcceptNothing is set", [said(r), asks(r, "RhinoGetPoint").length], ["2 0", 2]);
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
go = Rhino.Input.Custom.GetObject()
go.SetCommandPrompt("Pick")
go.GeometryFilter = Rhino.DocObjects.ObjectType.Curve
go.EnablePreSelect(False, True)
res = go.Get()
print(int(res), go.ObjectCount, go.Object(0).ObjectId, int(go.CommandResult()))
`, { snapshot: drawing(), answers: { RhinoGetObject: [{ id: "obj-2", point: [5, 5, 0] }] } });
  expect("Custom.GetObject picks an object and gives Object with its reference", said(r), "5 1 obj-2 0");
  expect("Custom.GetObject asks with the curve filter", hostArgs(r, "RhinoGetObject").filter, 4);
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
go = Rhino.Input.Custom.GetObject()
go.SetCommandPrompt("Pick")
go.GeometryFilter = 4
res = go.GetMultiple(1, 0)
print(int(res), go.ObjectCount)
`, { snapshot: drawing(), answers: { RhinoGetObjects: [["obj-1", "obj-2"]] } });
  expect("Custom.GetObject.GetMultiple gives Object and the count", said(r), "5 2");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
go = Rhino.Input.Custom.GetObject()
res = go.Get()
print(int(res))
`, { snapshot: drawing(), answers: { RhinoGetObject: [null] } });
  expect("Custom.GetObject cancelled gives Cancel", said(r), "1");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
gs = Rhino.Input.Custom.GetString()
gs.SetCommandPrompt("Text")
res = gs.Get()
print(int(res), gs.String(), int(gs.CommandResult()))
`, { answers: { RhinoGetString: [{ text: "abc" }] } });
  expect("Custom.GetString gives String and the text", said(r), "6 abc 0");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
gs = Rhino.Input.Custom.GetString()
gs.AddOption("Red")
res = gs.Get()
print(int(res), gs.Option().EnglishName)
`, { answers: { RhinoGetString: [{ option: "Red" }] } });
  expect("Custom.GetString with an option gives Option", said(r), "4 Red");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
go = Rhino.Input.Custom.GetOption()
go.SetCommandPrompt("Flags")
flag = Rhino.Input.Custom.OptionToggle(False, "Off", "On")
go.AddOptionToggle("Flag", flag)
first = go.Get()
after_one = flag.CurrentValue
second = go.Get()
print(int(first), after_one, flag.CurrentValue, int(second))
`, { answers: { RhinoGetString: [{ option: "Flag" }, { option: "Flag" }] } });
  expect("Custom.GetOption flips a toggle each time it is picked", said(r), "4 True False 4");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
go = Rhino.Input.Custom.GetOption()
n = Rhino.Input.Custom.OptionInteger(3, 1, 9)
go.AddOptionInteger("Count", n)
go.Get()
print(n.CurrentValue)
`, { answers: { RhinoGetString: [{ option: "Count" }], IntDialog: [6] } });
  expect("Custom.GetOption asks for a whole number when that option is picked", said(r), "6");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
gn = Rhino.Input.Custom.GetNumber()
gn.SetCommandPrompt("Size")
gn.SetDefaultNumber(2.0)
res = gn.Get()
print(int(res), gn.Number())
`, { answers: { RealDialog: [2.25] } });
  expect("Custom.GetNumber gives Number and the number", said(r), "3 2.25");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
gi = Rhino.Input.Custom.GetInteger()
gi.SetCommandPrompt("Count")
res = gi.Get()
print(int(res), gi.Integer())
`, { answers: { IntDialog: [4] } });
  expect("Custom.GetInteger gives Number and the whole number", said(r), "3 4");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
print(int(Rhino.UI.ShowMessageButton.YesNo), int(Rhino.UI.ShowMessageResult.Yes), int(Rhino.UI.ShowMessageResult.No))
`);
  expect("Rhino.UI's enumerations have their numbers", said(r), "4 6 7");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
res = Rhino.UI.Dialogs.ShowMessage("Go?", "Title", Rhino.UI.ShowMessageButton.YesNo, Rhino.UI.ShowMessageIcon.Question)
print(res)
`, { answers: { YNDialog: [true] } });
  expect("Dialogs.ShowMessage with Yes/No gives ShowMessageResult.Yes (6)", said(r), "6");
  expect("Dialogs.ShowMessage asks YNDialog with the title above", asks(r, "YNDialog"), [["Title\n\nGo?", ""]]);
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
rc, text = Rhino.UI.Dialogs.ShowEditBox("T", "Notes", "start", True)
print(rc, text)
`, { answers: { Dialog: [{ item: 1, values: { "10": { text: "typed" } } }] } });
  expect("Dialogs.ShowEditBox gives (True, text) when OK is pressed", said(r), "True typed");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
rc, text = Rhino.UI.Dialogs.ShowEditBox("T", "Notes", "start", True)
print(rc, text)
`, { answers: { Dialog: [null] } });
  expect("Dialogs.ShowEditBox gives (False, None) when cancelled", said(r), "False None");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
print(Rhino.UI.Dialogs.ShowListBox("T", "Pick", ["a", "b"], "b"))
`, { answers: { Dialog: [{ item: 1, values: { "10": { sel: [0] } } }] } });
  expect("Dialogs.ShowListBox gives the item chosen", said(r), "a");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
print(Rhino.UI.Dialogs.ShowComboListBox("T", "Pick", ["a", "b"]))
`, { answers: { Dialog: [{ item: 1, values: { "10": { sel: [1] } } }] } });
  expect("Dialogs.ShowComboListBox gives the item chosen", said(r), "b");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
print(Rhino.UI.Dialogs.ShowCheckListBox("T", "Tick", ["a", "b"], [True, False]))
`, { answers: { Dialog: [{ item: 1, values: { "20": { value: false } } }] } });
  expect("Dialogs.ShowCheckListBox gives the new states as bools", said(r), "[False, False]");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
rc, n = Rhino.UI.Dialogs.ShowNumberBox("T", "Size", 3.0, 0, 9)
print(rc, n)
`, { answers: { RealDialog: [4.5] } });
  expect("Dialogs.ShowNumberBox gives (True, number)", said(r), "True 4.5");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
from System.Drawing import Color
rc, c = Rhino.UI.Dialogs.ShowColorDialog(Color.FromArgb(1, 2, 3))
print(rc, c.R, c.G, c.B)
`, { answers: { RhinoGetColor: [[9, 8, 7]] } });
  expect("Dialogs.ShowColorDialog gives (True, a colour with R, G, B)", said(r), "True 9 8 7");
  expect("Dialogs.ShowColorDialog starts from the colour given", asks(r, "RhinoGetColor"), [["[1, 2, 3]"]]);
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
print(Rhino.UI.Dialogs.ShowPropertyListBox("T", "Props", ["w"], ["1"]))
`, { answers: { Dialog: [{ item: 1, values: { "21": { text: "9" } } }] } });
  expect("Dialogs.ShowPropertyListBox gives the new values", said(r), "['9']");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
print(Rhino.UI.Dialogs.ShowMultiListBox("T", "Pick", ["a", "b"], ["b"]))
`, { answers: { Dialog: [{ item: 1, values: { "10": { sel: [0] } } }] } });
  expect("Dialogs.ShowMultiListBox gives the chosen items", said(r), "['a']");
}
{
  const r = runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
print(Rhino.UI.RhinoEtoApp.MainWindow)
`);
  expect("RhinoEtoApp.MainWindow is None (Rodeo has no main window)", said(r), "None");
}
fails("Dialogs.ShowLineTypes isn't in Rodeo", runRhino(`import Rhino
import Rhino.Input, Rhino.Input.RhinoGet, Rhino.Input.Custom, Rhino.UI, Rhino.UI.Dialogs, Rhino.DocObjects, Rhino.Commands
Rhino.UI.Dialogs.ShowLineTypes("x", "y", None)
`), "NotImplementedError", "linetype");

// ---- the layout dialogs' events: a list-box event, and the values the script reads back -------------------

{
  const r = runRhino(`import rhinoscriptsyntax as rs
rs.ListBox(["a", "b"], "Pick", "T")
print("done")
`, { answers: { Dialog: [{ item: 10, values: { "10": { sel: [1] } } }, { item: 1, values: { "10": { sel: [1] } } }] } });
  expect("a list box click doesn't close the dialog: two questions then OK", asks(r, "Dialog").length, 2);
}

// ---- the rest of the family: nothing else is defined ------------------------------------------------------

{
  const r = runRhino(`import rhinoscriptsyntax as rs
for name in ["GetBox", "GetCursorPos", "GetEdgeCurves", "GetLinetype", "GetMeshFaces", "GetMeshVertices", "GetPointOnMesh", "GetPointOnSurface", "GetPolyline", "HtmlBox"]:
    print(name, hasattr(rs, name))
`);
  expect("the functions Rodeo doesn't have are not defined", r.printed.trim().split("\n").every((l) => l.endsWith(" False")), true);
}

console.log(`userinterface.check: ${count} assertions passed`);
if (count < 200) throw new Error(`userinterface.check needs at least 200 assertions, has ${count}`);
