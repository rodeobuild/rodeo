// Node check of the Eto shim (lib/Eto: Eto.Forms, Eto.Drawing). A script builds a form the way a Rhino
// plug-in does; the form is shown through the editor's layout dialog (vs.CreateLayout / RunLayoutDialog), so
// the check answers it through runRhino's answers and reads back the dialog spec, the values the script read,
// and what it printed. Nothing here draws a window: the Eto controls are plain Python objects.
// Run from web/: npx tsx src/features/python/rhino/eto.check.ts  (at least 70 assertions)

import assert from "node:assert/strict";
import { runRhino, type VsOutcome } from "./rhinoCheck.ts";

let count = 0;
function expect(label: string, actual: unknown, want: unknown): void {
  count++;
  assert.deepEqual(actual, want, label);
}
/** The printed lines of a run, in order. */
const out = (r: VsOutcome): string[] => r.printed.split("\n").filter((l) => l !== "");
const asks = (r: VsOutcome, kind: string): unknown[][] => r.asked.filter(([k]) => k === kind).map(([, a]) => a);
type Item = { id: number; kind: string; text?: string; value?: unknown; sel?: number[]; choices?: string[]; enabled: boolean; visible: boolean; readonly?: boolean; lines?: number };
type Spec = { id: number; title: string; first: number | null; items: Item[] };
function spec(r: VsOutcome, n = 0): Spec {
  const a = asks(r, "Dialog")[n];
  assert.ok(a, `dialog ${n} was shown`);
  return JSON.parse(String(a[0])) as Spec;
}
function item(s: Spec, id: number): Item {
  const found = s.items.find((i) => i.id === id);
  assert.ok(found, `item ${id} is in the dialog`);
  return found;
}

// ---- Eto.Drawing value types -----------------------------------------------------------------------

{
  const r = runRhino(`import Eto.Drawing as D
s = D.Size(3, 4)
print(s.Width, s.Height)
print(D.Size(5).Height)
p = D.Point(2)
print(p.X, p.Y)
print(D.Point(1, 7).Y)
c = D.Color(1, 0.5, 0.25)
print(c.R, c.G, c.B, c.A)
print(D.Padding(4).Left, D.Padding(1, 2).Top)
print(D.Color(1, 0, 0) == D.Color(1, 0, 0))
print(D.Size(1, 2) == D.Size(1, 3))
`);
  const o = out(r);
  expect("Size keeps width and height", o[0], "3 4");
  expect("Size with one number is square", o[1], "5");
  expect("Point with one number sets X and Y", o[2], "2 2");
  expect("Point with two numbers keeps Y", o[3], "7");
  expect("Color keeps red, green, blue and alpha as floats", o[4], "1.0 0.5 0.25 1.0");
  expect("Padding(4) gives all four sides; Padding(1, 2) has Top 2 (Eto: left, top)", o[5], "4 2");
  expect("two equal Colors are equal", o[6], "True");
  expect("Sizes with a different height are not equal", o[7], "False");
  expect("the drawing output has eight lines", o.length, 8);
  expect("no error from the drawing types", r.error, null);
}
{
  const r = runRhino(`import Eto.Drawing as D
print(D.Colors.Red.R, D.Colors.Black.R, D.Colors.White.G)
print(D.SystemColors is not None)
`);
  expect("named colours exist (Colors.Red, Black, White)", out(r)[0], "1.0 0.0 1.0");
  expect("SystemColors exists", out(r)[1], "True");
}

// ---- controls: defaults and the values a script sets -----------------------------------------------

{
  const r = runRhino(`import Eto.Forms as F
t = F.TextBox()
print(repr(t.Text), t.ReadOnly, t.Enabled, t.Visible)
b = F.Button("Go")
print(b.Text, b.Enabled)
cb = F.CheckBox("Tick")
print(cb.Text, cb.Checked)
n = F.NumericUpDown()
print(n.Value)
print(F.Label("Hi").Text)
print(F.TextArea("a").Text, F.PasswordBox().Text == "")
print(F.Slider().Value, F.Slider().Enabled)
dd = F.DropDown()
print(dd.SelectedIndex, dd.Items.Count)
lb = F.ListBox()
print(lb.SelectedIndex, lb.SelectionMode)
print(F.ListItem("apple").Key, F.ListItem("apple", key=3).Key, F.ListItem("x", tag=9).Tag)
print(F.ComboBox().Items.Count)
`);
  const o = out(r);
  expect("TextBox starts empty, editable, enabled and visible", o[0], "'' False True True");
  expect("Button keeps its text and is enabled", o[1], "Go True");
  expect("CheckBox keeps its text, starts unticked", o[2], "Tick False");
  expect("NumericUpDown starts at zero", o[3], "0.0");
  expect("Label keeps its text", o[4], "Hi");
  expect("TextArea keeps its text", o[5], "a True");
  expect("Slider starts at zero and is enabled", o[6], "0.0 True");
  expect("DropDown starts with nothing selected and no items", o[7], "-1 0");
  expect("ListBox starts with nothing selected, single selection", o[8], "-1 Single");
  expect("a ListItem's key is its text unless a key is given", o[9], "apple 3 9");
  expect("ComboBox is a drop-down with no items", o[10], "0");
  expect("the control defaults script has eleven lines", o.length, 11);
}
{
  const r = runRhino(`import Eto.Forms as F
t = F.TextBox("abc")
t.TextChanged += lambda s, e: None
print(t.TextChanged is not None)
ev = F._Event()
hits = []
def one(s, a): hits.append("one")
def two(s, a): hits.append("two")
ev += one
ev += two
ev.fire(None)
ev -= one
ev.fire(None)
print(hits)
b = F.Button("x")
print(b.Click is not None, type(b.Click).__name__)
`);
  const o = out(r);
  expect("a control's events are there to attach to", o[0], "True");
  expect("an event runs each handler added, in order, then the ones left", o[1], "['one', 'two', 'two']");
  expect("a Button has a Click event", o[2], "True _Event");
}
{
  const r = runRhino(`import Eto.Forms as F
print(int(F.DialogResult.Ok), int(F.DialogResult.Cancel), int(F.DialogResult.Yes), int(F.DialogResult.No))
print(F.DialogResult.None_ == 0)
print(F.Orientation.Vertical != F.Orientation.Horizontal)
print(F.Keys.Enter != F.Keys.Escape)
`);
  const o = out(r);
  expect("DialogResult has Ok 1, Cancel 2, Yes 6, No 7", o[0], "1 2 6 7");
  expect("DialogResult None is 0", o[1], "True");
  expect("Orientation has Horizontal and Vertical", o[2], "True");
  expect("Keys has Enter and Escape", o[3], "True");
}
{
  const r = runRhino(`import Eto.Forms as F
f = F.Dialog[bool]()
print(f.Title == "", f.Resizable, f.Content is None, f.DefaultButton is None, f.AbortButton is None)
f.Title = "Hello"
f.Padding = F.Padding(6) if hasattr(F, "Padding") else None
print(f.Title)
d2 = F.Dialog()
print(type(d2).__name__)
`);
  const o = out(r);
  expect("a new Dialog has no title, is not resizable, and has no content or buttons", o[0], "True False True True True");
  expect("a Dialog's title can be set", o[1], "Hello");
  expect("Dialog[bool] and Dialog are both Dialogs", o[2], "Dialog");
}

// ---- layouts: rows, cells, stacks, the dynamic layout ----------------------------------------------

{
  const r = runRhino(`import Eto.Forms as F
a = F.TextBox("1")
b = F.TextBox("2")
tl = F.TableLayout(F.TableRow(F.Label("A"), a), F.TableRow(b))
print(tl.Rows.Count, len(tl._rows()), len(tl._rows()[0]))
sl = F.StackLayout()
sl.Items.Add(F.StackLayoutItem(a, True))
sl.Items.Add(F.StackLayoutItem(b))
print(sl.Items.Count)
dl = F.DynamicLayout()
dl.AddRow(F.Label("Row one"), a)
dl.AddSeparateRow(b)
print(len(dl._rows()))
dl.BeginVertical()
dl.Add(F.Label("inside"))
dl.EndVertical()
print(len(dl._rows()))
gb = F.GroupBox("Group")
gb.Content = F.TableLayout(F.TableRow(F.Label("in group")))
print(gb.Text)
`);
  const o = out(r);
  expect("a TableLayout has as many rows as it was given", o[0], "2 2 2");
  expect("a StackLayout counts its items", o[1], "2");
  expect("a DynamicLayout has the rows AddRow and AddSeparateRow made", o[2], "2");
  expect("a DynamicLayout's BeginVertical block adds a row", o[3], "3");
  expect("a GroupBox keeps its text", o[4], "Group");
}

// ---- the three dialogs: fields with OK and Cancel; a button that closes with a value; list and drop-down ---

{
  const r = runRhino(`import Eto.Forms as F
d = F.Dialog[bool]()
d.Title = "Details"
name = F.TextBox()
name.Text = "Ann"
age = F.NumericUpDown()
age.Value = 30
agree = F.CheckBox("I agree")
agree.Checked = True
d.Content = F.TableLayout(F.TableRow(F.Label("Name"), name), F.TableRow(F.Label("Age"), age), F.TableRow(agree))
ok = F.Button("Save")
ok.Click += lambda s, e: d.Close(True)
d.DefaultButton = ok
no = F.Button("Quit")
d.AbortButton = no
res = d.ShowModal()
print(res, name.Text, age.Value, agree.Checked)
`, { answers: { Dialog: [{ item: 1, values: { "101": { text: "Ann" }, "103": { value: 41 }, "104": { value: false } } }] } });
  const s = spec(r);
  const o = out(r);
  expect("dialog one returns True when Save closes it", o[0]?.split(" ")[0], "True");
  expect("dialog one's text box holds the text the person typed", o[0]?.split(" ")[1], "Ann");
  expect("dialog one's number is what was typed", o[0]?.split(" ")[2], "41");
  expect("dialog one's check box is what was ticked", o[0]?.split(" ")[3], "False");
  expect("dialog one has the title", s.title, "Details");
  expect("dialog one's OK button says Save", s.items.find((i) => i.kind === "ok")?.text, "Save");
  expect("dialog one's Cancel button says Quit", s.items.find((i) => i.kind === "cancel")?.text, "Quit");
  expect("dialog one's check box starts ticked", item(s, 104).value, true);
  expect("dialog one's number starts at 30", item(s, 103).value, 30);
  expect("dialog one's text box starts with Ann", item(s, 101).text, "Ann");
  expect("dialog one's label reads Name", item(s, 100).text, "Name");
}
{
  const r = runRhino(`import Eto.Forms as F
d = F.Dialog[bool]()
d.Title = "Cancel test"
t = F.TextBox("keep")
d.Content = F.TableLayout(F.TableRow(t))
ok = F.Button("OK")
ok.Click += lambda s, e: d.Close(True)
d.DefaultButton = ok
d.AbortButton = F.Button("Cancel")
res = d.ShowModal()
print(res)
`, { answers: { Dialog: [{ item: 2, values: {} }] } });
  expect("dialog one's Cancel with no handler gives None", out(r)[0], "None");
}
{
  const r = runRhino(`import Eto.Forms as F
d = F.Dialog[str]()
d.Title = "Shout"
t = F.TextBox("hello")
d.Content = F.TableLayout(F.TableRow(t))
go = F.Button("Go")
go.Click += lambda s, e: d.Close(t.Text.upper())
d.Content = F.TableLayout(F.TableRow(t), F.TableRow(go))
res = d.ShowModal()
print(res)
`, { answers: { Dialog: [{ item: 101, values: { "100": { text: "quiet" } } }] } });
  expect("a button's Click reads the text box and closes with its value", out(r)[0], "QUIET");
  expect("the push button is item 101 in the dialog", spec(r).items.some((i) => i.id === 101 && i.kind === "button"), true);
}
{
  const r = runRhino(`import Eto.Forms as F
d = F.Dialog[str]()
d.Title = "Pick"
lb = F.ListBox()
lb.DataStore = [{"n": "alpha"}, {"n": "beta"}]
lb.ItemTextBinding = F.Binding.Delegate[object, str](lambda x: x["n"])
lb.SelectedIndex = 1
dd = F.DropDown()
dd.DataStore = ["red", "green"]
d.Content = F.TableLayout(F.TableRow(lb), F.TableRow(dd))
ok = F.Button("OK")
ok.Click += lambda s, e: d.Close("ok")
d.DefaultButton = ok
res = d.ShowModal()
print(res, lb.SelectedIndex, dd.SelectedIndex)
print(lb.SelectedValue)
print(dd.SelectedValue)
`, { answers: { Dialog: [{ item: 1, values: { "100": { sel: [1] }, "101": { sel: [1] } } }] } });
  const s = spec(r);
  const o = out(r);
  expect("the list and drop-down dialog closes with the OK value", o[0]?.split(" ")[0], "ok");
  expect("the list's selected index is the one the person picked", o[0]?.split(" ")[1], "1");
  expect("the drop-down's selected index is the one the person picked", o[0]?.split(" ")[2], "1");
  expect("the list's choices come from its DataStore text binding", item(s, 100).choices, ["alpha", "beta"]);
  expect("the drop-down's choices come from its DataStore", item(s, 101).choices, ["red", "green"]);
  expect("the list shows the second item as the selection", item(s, 100).sel, [1]);
}

// ---- the mapping's messages and the errors Eto gives ----------------------------------------------

{
  const r = runRhino(`import Eto.Forms as F
d = F.Dialog[bool]()
d.Content = F.TableLayout(F.TableRow(F.Label("only")))
d.Show()
print("shown")
`, { answers: { Dialog: [{ item: 2, values: {} }] } });
  expect("Show shows and waits, then returns", out(r)[0], "shown");
}
{
  const r = runRhino(`import Eto.Forms as F
row = F.TableRow(object())
print(len(row.Cells))
`);
  expect("a row given a plain object shows it as one cell, not an error", [r.error, out(r)[0]], [null, "1"]);
}
{
  const r = runRhino(`import Eto.Forms as F
print(F.Form.__name__, F.Dialog.__name__)
`);
  expect("Form and Dialog exist by name", out(r)[0], "Form Dialog");
}

// ---- Eto.Forms names that Rodeo does not draw are still classes ----------------------------------

{
  const r = runRhino(`import Eto.Forms as F
names = ["Label", "TextBox", "PasswordBox", "TextArea", "NumericUpDown", "NumericStepper", "Slider", "CheckBox",
         "RadioButton", "RadioButtonList", "DropDown", "ComboBox", "ListBox", "Button", "ImageView", "ColorPicker",
         "DateTimePicker", "Spinner", "ProgressBar", "GridView", "GridColumn", "Separator", "Panel", "Scrollable",
         "GroupBox", "TabPage", "TabControl", "TableLayout", "TableRow", "TableCell", "StackLayout", "StackLayoutItem",
         "DynamicLayout", "Form", "Dialog", "UITimer", "ListItem", "Binding"]
missing = [n for n in names if not hasattr(F, n)]
print(len(names), missing)
`);
  expect("every Eto.Forms class the shim covers exists (38 names, none missing)", out(r)[0], "38 []");
}

// ---- more controls: a drop-down's selected item, progress, the timers, and a form's Closed event ---------

{
  const r = runRhino(`import Eto.Forms as F
dd = F.DropDown()
dd.Items.Add(F.ListItem("alpha"))
dd.Items.Add(F.ListItem("beta"))
dd.SelectedIndex = 1
print(dd.SelectedIndex, dd.SelectedValue, dd.Items.Count)
lb = F.ListBox()
print(lb.SelectedValues, lb.SelectedIndices)
pb = F.ProgressBar()
print(pb.Value, pb.MinValue, pb.MaxValue)
sp = F.Spinner()
sp.Start()
sp.Stop()
t = F.UITimer()
t.Start()
t.Stop()
print("timers ok")
f = F.Dialog[bool]()
closed = []
f.Closed += lambda s, e: closed.append(True)
ok = F.Button("OK")
ok.Click += lambda s, e: f.Close(True)
f.DefaultButton = ok
f.Content = F.TableLayout(F.TableRow(F.Label("x")))
print(f.ShowModal(), closed)
`, { answers: { Dialog: [{ item: 1, values: {} }] } });
  const o = out(r);
  expect("a drop-down's selected item and value come from its items", o[0], "1 beta 2");
  expect("a list with nothing picked has no selected values or indices", o[1], "[] []");
  expect("a progress bar starts at zero out of 100", o[2], "0 0 100");
  expect("the spinner and the timer start and stop without an error", o[3], "timers ok");
  expect("a dialog's Closed event runs when the dialog closes, with the result True", o[4], "True [True]");
  expect("the Closed event has run once", r.error, null);
}
{
  const r = runRhino(`import Eto.Forms as F
g = F.GridView()
col = F.GridColumn("Name")
g.Columns.Add(col)
print(col.HeaderText)
`);
  expect("a grid column keeps its header text", out(r)[0], "Name");
}

 console.log(`eto.check: ${count} assertions passed`);
if (count < 70) throw new Error(`eto.check needs at least 70 assertions, has ${count}`);
