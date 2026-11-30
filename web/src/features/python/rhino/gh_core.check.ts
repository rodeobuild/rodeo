// Node check of the Grasshopper evaluator's core (lib/_gh: tree.py, convert.py, params.py, core.py): every data tree
// operation, the matching rules and statuses on small hand-built definitions, the modifiers, persistent data,
// overrides, and the conversion table. All the cases run in ONE Python run (the driver below), and each result is
// compared here. Each assertion is counted; the check fails below 150.
// Run from web/: npx tsx src/features/python/rhino/gh_core.check.ts

import assert from "node:assert/strict";
import { ranRhino } from "./rhinoCheck.ts";

let count = 0;
/** One assertion: equal by deep comparison (numbers within 1e-9). */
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
  assert.ok(close(actual, want), `${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(want)}`);
}

// ---- definitions, in the JSON shape gh-json.ts writes ------------------------------------------------------
type V = { path?: number[]; type: string; value: unknown };
const NO_MODS = { flatten: false, graft: false, reverse: false, simplify: false, expression: null };
const num = (v: number, path: number[] = [0]): V => ({ path, type: "number", value: v });
const text = (v: string, path: number[] = [0]): V => ({ path, type: "text", value: v });
type Mods = Partial<typeof NO_MODS>;
/** An input port: sources are output-port ids ("<object>:o0") or object ids; values are persistent data. */
function port(id: string, nick: string, o: { access?: string; sources?: string[]; values?: V[]; mods?: Mods } = {}) {
  return { id, name: nick, nickname: nick, access: o.access ?? "item", sources: o.sources ?? [], values: o.values ?? [], modifiers: { ...NO_MODS, ...(o.mods ?? {}) } };
}
/** A component with its input ports and its outputs (ids "<id>:o<i>"). */
function comp(id: string, typeName: string, inputs: ReturnType<typeof port>[], outs: string[] = ["R"]) {
  return { id, typeId: "", typeName, nickname: typeName, kind: "component", at: null, enabled: true, preview: true, inputs, outputs: outs.map((n, i) => port(`${id}:o${i}`, n)) };
}
function slider(id: string, value: number, integer = false) {
  return { id, typeId: "", typeName: "Number Slider", nickname: "S", kind: "slider", at: null, enabled: true, preview: true, inputs: [], outputs: [], slider: { min: -1e9, max: 1e9, value, digits: integer ? 0 : 3, integer } };
}
function param(id: string, typeName: string, values: V[]) {
  return { id, typeId: "", typeName, nickname: typeName, kind: "param", at: null, enabled: true, preview: true, inputs: [], outputs: [port(id, typeName, { values })] };
}
function panel(id: string, t: string) {
  return { id, typeId: "", typeName: "Panel", nickname: "P", kind: "panel", at: null, enabled: true, preview: true, inputs: [], outputs: [], text: t };
}
function relay(id: string) {
  return { id, typeId: "", typeName: "Relay", nickname: "", kind: "relay", at: null, enabled: true, preview: true, inputs: [], outputs: [] };
}
function defn(objects: unknown[], wires: { from: string; to: string }[] = []) {
  return { name: "check", pluginVersion: null, objects, wires, groups: [], libraries: [] };
}
const from = (id: string) => [id];

// ---- the cases: data tree operations ----------------------------------------------------------------------
type Case = Record<string, unknown>;
const cases: Case[] = [];
const expects: ((x: any) => void)[] = [];
/** A tree case: the input branches, the operation, its arguments, and what the result must be (dump form). */
function tree(label: string, op: string, branches: [number[], unknown[]][], args: unknown[], want: unknown): void {
  cases.push({ kind: "tree", label, op, branches, args });
  expects.push((r) => same(label, r.result, want));
}
const B = (path: number[], items: unknown[]): [number[], unknown[]] => [path, items];
tree("flatten default merges every branch into {0} in path order", "flatten", [B([0, 0], ["a"]), B([0, 1], ["b"]), B([1], ["c"])], [], [[[0], ["a", "b", "c"]]]);
tree("flatten under a prefix keeps the other branches", "flatten_prefix", [B([0, 0], ["a"]), B([0, 1], ["b"]), B([1, 0], ["c"])], [[0]], [[[0], ["a", "b"]], [[1, 0], ["c"]]]);
tree("graft gives every item a branch of its own", "graft", [B([0], ["a", "b"]), B([1], ["c"])], [], [[[0, 0], ["a"]], [[0, 1], ["b"]], [[1, 0], ["c"]]]);
tree("simplify removes a shared leading element", "simplify", [B([0, 0], ["a"]), B([0, 1], ["b"])], [true], [[[0], ["a"]], [[1], ["b"]]]);
tree("simplify leaves paths with nothing shared alone", "simplify", [B([0, 0], ["a"]), B([1, 0], ["b"])], [true], [[[0, 0], ["a"]], [[1, 0], ["b"]]]);
tree("simplify from the back removes a shared last element", "simplify", [B([0, 0], ["a"]), B([1, 0], ["b"])], [false], [[[0], ["a"]], [[1], ["b"]]]);
tree("reverse reverses the items of each branch", "reverse", [B([0], ["a", "b", "c"]), B([1], ["d"])], [], [[[0], ["c", "b", "a"]], [[1], ["d"]]]);
tree("trim removes the element at the depth and merges the branches", "trim", [B([0, 1], ["a"]), B([1, 1], ["b"])], [0], [[[1], ["a", "b"]]]);
tree("trim keeps a path too short to have that element", "trim", [B([0], ["a"]), B([0, 2], ["b"])], [1], [[[0], ["a", "b"]]]);
tree("shift paths adds the offset to the first element", "shift_paths", [B([0], ["a"]), B([0, 1], ["b"])], [1], [[[1], ["a"]], [[1, 1], ["b"]]]);
tree("flip reverses each path", "flip", [B([0, 1], ["a"]), B([2, 0], ["b"])], [], [[[0, 2], ["b"]], [[1, 0], ["a"]]]);
tree("merge joins branches with the same path in input order", "merge", [B([0], [1]), B([1], [3])], [[[[0], [2]]]], [[[0], [1, 2]], [[1], [3]]]);
tree("entwine puts tree i under the element i", "entwine", [B([0], ["a"])], [[[[0], ["b"]]]], [[[0, 0], ["a"]], [[1, 0], ["b"]]]);
tree("prepend puts a prefix in front of every path", "prepend", [B([0], ["a"]), B([1, 2], ["b"])], [[5]], [[[5, 0], ["a"]], [[5, 1, 2], ["b"]]]);
tree("from_list makes one branch", "from_list", [], [["x", "y"], [0]], [[[0], ["x", "y"]]]);
tree("from_item makes one item", "from_item", [], ["x", [2]], [[[2], ["x"]]]);
tree("an empty list makes no branch", "from_list", [], [[], [0]], []);
tree("branch by path gives its items", "branch", [B([0, 1], ["a", "b"])], [[0, 1]], ["a", "b"]);
tree("branch of a missing path is empty", "branch", [B([0], ["a"])], [[7]], []);
tree("Branch(i) takes the i-th path in path order", "Branch", [B([1], ["c"]), B([0, 1], ["b"]), B([0], ["a"])], [1], ["b"]);
tree("Path(i) gives the i-th path in path order", "Path", [B([1], ["c"]), B([0, 1], ["b"]), B([0], ["a"])], [2], [1]);
tree("AllData gives every item in path order", "AllData", [B([1], ["c"]), B([0, 1], ["b"]), B([0], ["a"])], [], ["a", "b", "c"]);
tree("branch and item counts", "counts", [B([0], ["a", "b"]), B([1, 0], ["c"])], [], [2, 3]);
tree("paths come back sorted", "paths", [B([1], ["c"]), B([0, 1], ["b"]), B([0], ["a"])], [], [[0], [0, 1], [1]]);
tree("parse_path reads text, a list and an int", "parse", [], ["{0;1}", [2, 0], 4], [[0, 1], [2, 0], [4]]);
tree("path_text writes a path as Grasshopper does", "path_text", [], [[0, 1]], "{0;1}");
tree("set_branch with no items removes the branch", "set_remove", [B([0], ["a"]), B([1], ["b"])], [[1]], [[[0], ["a"]]]);
tree("add appends an item to a branch", "add", [B([0], ["a"])], ["b", [0]], [[[0], ["a", "b"]]]);
tree("grafted items keep their order inside the branch", "graft", [B([3], ["p", "q", "r"])], [], [[[3, 0], ["p"]], [[3, 1], ["q"]], [[3, 2], ["r"]]]);
tree("flatten of an empty tree is empty", "flatten", [], [], []);

// ---- the cases: solving definitions ------------------------------------------------------------------------
type Solve = { label: string; def: unknown; overrides?: Record<string, unknown>; want: (r: any) => void };
const obj = (r: any, id: string) => r.objects.find((o: any) => o.id === id);
const branchesOf = (r: any, id: string, i = 0) => obj(r, id).outputs[i].branches;
const itemsOf = (r: any, id: string, i = 0) => branchesOf(r, id, i).flatMap((b: any) => b.values);
const pairsOf = (r: any, id: string, i = 0) => branchesOf(r, id, i).map((b: any) => [b.path, b.values]);
const solves: Solve[] = [];
function solve(label: string, def: unknown, want: (r: any) => void, overrides?: Record<string, unknown>): void {
  solves.push({ label, def, want, overrides });
  cases.push({ kind: "solve", label, def, overrides: overrides ?? null, run_scripts: true });
  expects.push((r) => {
    // every object of the definition is in the report, in file order
    same(`${label}: every object is reported`, r.report.objects.map((o: any) => o.id), (def as any).objects.map((o: any) => o.id));
    want(r.report);
  });
}

solve("a slider drives Negative", defn([slider("s", 3), comp("n", "Negative", [port("p", "x", { sources: from("s") })], ["y"])]),
  (r) => same("slider to Negative", itemsOf(r, "n"), [-3]));
solve("Addition runs once per item, the shorter list repeats its last item",
  defn([param("a", "Number", [num(1), num(2), num(3)]), param("b", "Number", [num(10)]),
    comp("add", "Addition", [port("p1", "A", { sources: from("a") }), port("p2", "B", { sources: from("b") })])]),
  (r) => same("1,2,3 + 10", itemsOf(r, "add"), [11, 12, 13]));
solve("Addition with two lists of different lengths", defn([param("a", "Number", [num(1), num(2), num(3)]), param("b", "Number", [num(10), num(20)]),
  comp("add", "Addition", [port("p1", "A", { sources: from("a") }), port("p2", "B", { sources: from("b") })])]),
  (r) => same("1,2,3 + 10,20", itemsOf(r, "add"), [11, 22, 23]));
solve("branches are matched by index, a single branch repeats", defn([
  param("a", "Number", [num(1, [0, 0]), num(2, [0, 1])]), param("b", "Number", [num(10)]),
  comp("add", "Addition", [port("p1", "A", { sources: from("a") }), port("p2", "B", { sources: from("b") })])]),
  (r) => same("{0;0} and {0;1}", pairsOf(r, "add"), [["{0;0}", [11]], ["{0;1}", [12]]]));
solve("the driving path is the longer one when branches differ in depth", defn([
  param("a", "Number", [num(1, [0])]), param("b", "Number", [num(10, [0, 4])]),
  comp("add", "Addition", [port("p1", "A", { sources: from("a") }), port("p2", "B", { sources: from("b") })])]),
  (r) => same("output at the deeper path", pairsOf(r, "add"), [["{0;4}", [11]]]));
solve("Series(0, 2, 4) is 0 2 4 6", defn([param("a", "Number", [num(0)]), param("b", "Number", [num(2)]),
  param("c", "Integer", [{ path: [0], type: "integer", value: 4 }]),
  comp("se", "Series", [port("p1", "S", { sources: from("a") }), port("p2", "N", { sources: from("b") }), port("p3", "C", { sources: from("c") })], ["S"])]),
  (r) => same("series", itemsOf(r, "se"), [0, 2, 4, 6]));
solve("Range over 0..10 in 5 steps gives six values", defn([param("d", "Interval", [{ path: [0], type: "interval", value: { A: 0, B: 10 } }]),
  param("n", "Integer", [{ path: [0], type: "integer", value: 5 }]),
  comp("ra", "Range", [port("p1", "D", { sources: from("d") }), port("p2", "N", { sources: from("n") })], ["R"])]),
  (r) => same("range", itemsOf(r, "ra"), [0, 2, 4, 6, 8, 10]));
solve("List Item takes each index in turn", defn([param("l", "List", [text("a"), text("b"), text("c")]),
  param("i", "Integer", [{ path: [0], type: "integer", value: 0 }, { path: [0], type: "integer", value: 2 }]),
  comp("li", "List Item", [port("p1", "L", { access: "list", sources: from("l") }), port("p2", "i", { sources: from("i") })], ["Item", "Item +1"])]),
  (r) => same("items 0 and 2", itemsOf(r, "li", 0), ["a", "c"]));
solve("List Item out of range is an error naming the index", defn([param("l", "List", [text("a"), text("b")]),
  comp("li", "List Item", [port("p1", "L", { access: "list", sources: from("l") }), port("p2", "i", { values: [num(5)] })], ["Item", "Item +1"])]),
  (r) => { same("error", obj(r, "li").status, "error"); same("message", obj(r, "li").messages[0].includes("out of range"), true); });
solve("Merge joins the trees by path", defn([param("d1", "Data", [num(1), num(2)]), param("d2", "Data", [num(3), num(4, [1])]),
  comp("m", "Merge", [port("p1", "D1", { access: "tree", sources: from("d1") }), port("p2", "D2", { access: "tree", sources: from("d2") })], ["R"])]),
  (r) => same("merge", pairsOf(r, "m"), [["{0}", [1, 2, 3]], ["{1}", [4]]]));
solve("a list result per item grafts under the item's index (Divide Curve-like)", defn([param("c", "Text", [text("c1"), text("c2")]),
  comp("dv", "Test Divide", [port("p1", "C", { sources: from("c") })], ["Points"])]),
  (r) => same("two curves, two branches", pairsOf(r, "dv"), [["{0;0}", ["c1/a", "c1/b"]], ["{0;1}", ["c2/a", "c2/b"]]]));
solve("a list result for one item stays in its branch", defn([param("c", "Text", [text("c1")]),
  comp("dv", "Test Divide", [port("p1", "C", { sources: from("c") })], ["Points"])]),
  (r) => same("one curve", pairsOf(r, "dv"), [["{0}", ["c1/a", "c1/b"]]]));
solve("a component returning one Polyline (a list subclass) gives ONE item", defn([param("n", "Number", [num(1)]),
  comp("pl", "Test Polyline", [port("p1", "C", { sources: from("n") })], ["Curve"])]),
  (r) => {
    same("one branch", branchesOf(r, "pl").map((b: any) => b.count), [1]);
    same("the item is the polyline's text, not its points", itemsOf(r, "pl").length, 1);
  });
solve("a component returning a plain list of three Polylines gives three items", defn([param("n", "Number", [num(1)]),
  comp("pls", "Test Polylines", [port("p1", "C", { sources: from("n") })], ["Curves"])]),
  (r) => same("three items in {0}", branchesOf(r, "pls").map((b: any) => [b.path, b.count]), [["{0}", 3]]));
solve("tree access: Graft Tree gets the whole tree and grafts each item", defn([param("d", "Data", [num(1, [0, 0]), num(2, [1])]),
  comp("gt", "Graft Tree", [port("p1", "T", { access: "tree", sources: from("d") })], ["Tree"])]),
  (r) => same("grafted", pairsOf(r, "gt"), [["{0;0;0}", [1]], ["{1;0}", [2]]]));
solve("a missing required input is a warning; downstream skips; an unrelated object still runs", defn([
  param("a", "Number", []), slider("s", 2),
  comp("add", "Addition", [port("p1", "A", { sources: from("a") }), port("p2", "B", { sources: from("s") })]),
  comp("neg", "Negative", [port("p3", "x", { sources: from("add:o0") })], ["y"]),
  comp("other", "Negative", [port("p4", "x", { sources: from("s") })], ["y"])]),
  (r) => {
    same("warning", obj(r, "add").status, "warning");
    same("message", obj(r, "add").messages[0], "Input parameter A failed to collect data");
    same("downstream skipped", obj(r, "neg").status, "skipped");
    same("unrelated runs", itemsOf(r, "other"), [-2]);
  });
solve("an unknown component is named in the report and its downstream is skipped", defn([slider("s", 1),
  comp("u", "Frobnicate Widget", [port("p1", "x", { sources: from("s") })], ["y"]),
  comp("n", "Negative", [port("p2", "x", { sources: from("u:o0") })], ["y"])]),
  (r) => { same("unknown", obj(r, "u").status, "unknown component"); same("listed", r.unknown["Frobnicate Widget"], 1); same("skipped", obj(r, "n").status, "skipped"); });
solve("a cycle: both objects are errors, the object after them is skipped", defn([
  comp("a", "Negative", [port("pa", "x", { sources: from("b:o0") })], ["y"]),
  comp("b", "Negative", [port("pb", "x", { sources: from("a:o0") })], ["y"]),
  comp("c", "Negative", [port("pc", "x", { sources: from("b:o0") })], ["y"])]),
  (r) => {
    same("a error", obj(r, "a").status, "error");
    same("b error", obj(r, "b").status, "error");
    same("loop named", obj(r, "a").messages[0].includes("loop"), true);
    same("c skipped", obj(r, "c").status, "skipped");
  });
solve("an exception in a component is that component's error and names it", defn([param("a", "Number", [num(-8)]), param("e", "Number", [num(0.5)]),
  comp("pw", "Power", [port("p1", "A", { sources: from("a") }), port("p2", "B", { sources: from("e") })])]),
  (r) => { same("error", obj(r, "pw").status, "error"); same("names it", obj(r, "pw").messages[0].startsWith("Power"), true); });
solve("a disabled object does not run and nothing downstream does", defn([slider("s", 4),
  { ...comp("n", "Negative", [port("p1", "x", { sources: from("s") })], ["y"]), enabled: false },
  comp("m", "Negative", [port("p2", "x", { sources: from("n:o0") })], ["y"])]),
  (r) => { same("disabled", obj(r, "n").status, "skipped"); same("downstream", obj(r, "m").status, "skipped"); same("says so", obj(r, "n").messages[0].includes("disabled"), true); });
solve("persistent text becomes a number at a number input", defn([comp("n", "Negative", [port("p1", "x", { values: [text("1.5")] })], ["y"])]),
  (r) => same("-1.5", itemsOf(r, "n"), [-1.5]));
solve("a multi-line Panel is one item per line", defn([panel("pn", "1\n2\n3"), comp("n", "Negative", [port("p1", "x", { sources: from("pn") })], ["y"])]),
  (r) => same("one per line, converted", itemsOf(r, "n"), [-1, -2, -3]));
solve("a Panel fed from a slider shows what it receives and has no output", defn([slider("s", 6), panel("pn", "ignored")], [{ from: "s", to: "pn" }]),
  (r) => { same("ok", obj(r, "pn").status, "ok"); same("shows the value", obj(r, "pn").shows[0].first, ["6"]); same("no outputs", obj(r, "pn").outputs.length, 0); });
solve("a relay passes its source's data through", defn([slider("s", 5), relay("rl"), comp("n", "Negative", [port("p1", "x", { sources: from("rl") })], ["y"])],
  [{ from: "s", to: "rl" }]), (r) => same("through", itemsOf(r, "n"), [-5]));
solve("an override replaces a slider's value", defn([slider("s", 3), comp("n", "Negative", [port("p1", "x", { sources: from("s") })], ["y"])]),
  (r) => same("override 7 gives -7", itemsOf(r, "n"), [-7]), { s: 7 });
solve("an override list gives the items in {0}", defn([slider("s", 3), comp("n", "Negative", [port("p1", "x", { sources: from("s") })], ["y"])]),
  (r) => same("override list", itemsOf(r, "n"), [-1, -2]), { s: [1, 2] });
solve("an override of a list of lists gives one branch per list", defn([slider("s", 3), comp("n", "Negative", [port("p1", "x", { sources: from("s") })], ["y"])]),
  (r) => same("override branches", pairsOf(r, "n"), [["{0}", [-1, -2]], ["{1}", [-3]]]), { s: [[1, 2], [3]] });
solve("a Boolean Toggle gives a boolean, and true is 1 at a number input", defn([
  { id: "t", typeId: "", typeName: "Boolean Toggle", nickname: "B", kind: "toggle", at: null, enabled: true, preview: true, inputs: [], outputs: [], toggle: true },
  comp("n", "Negative", [port("p1", "x", { sources: from("t") })], ["y"])]),
  (r) => same("toggle", itemsOf(r, "n"), [-1]));
solve("a Value List gives the selected entry's expression as a number", defn([
  { id: "v", typeId: "", typeName: "Value List", nickname: "L", kind: "valuelist", at: null, enabled: true, preview: true, inputs: [], outputs: [],
    choices: [{ name: "Animation", expression: "0", selected: false }, { name: "Slider", expression: "2", selected: true }] },
  comp("n", "Negative", [port("p1", "x", { sources: from("v") })], ["y"])]),
  (r) => same("selected 2", itemsOf(r, "n"), [-2]));
solve("a quoted Value List entry is text", defn([
  { id: "v", typeId: "", typeName: "Value List", nickname: "L", kind: "valuelist", at: null, enabled: true, preview: true, inputs: [], outputs: [],
    choices: [{ name: "x", expression: '"Slider"', selected: true }] }]),
  (r) => same("text", itemsOf(r, "v"), ["Slider"]));
solve("a Button gives False", defn([{ id: "b", typeId: "", typeName: "Button", nickname: "B", kind: "button", at: null, enabled: true, preview: true, inputs: [], outputs: [] },
  comp("n", "Gate Not", [port("p1", "A", { sources: from("b") })], ["R"])]),
  (r) => same("not False", itemsOf(r, "n"), [true]));
solve("the flatten modifier merges an input's branches", defn([param("d", "Data", [num(1, [0, 0]), num(2, [0, 1])]),
  comp("n", "Negative", [port("p1", "x", { sources: from("d"), mods: { flatten: true } })], ["y"])]),
  (r) => same("flattened", pairsOf(r, "n"), [["{0}", [-1, -2]]]));
solve("the graft modifier gives each item a branch", defn([comp("n", "Negative", [port("p1", "x", { values: [num(1), num(2)], mods: { graft: true } })], ["y"])]),
  (r) => same("grafted", pairsOf(r, "n"), [["{0;0}", [-1]], ["{0;1}", [-2]]]));
solve("the simplify modifier removes the shared front element", defn([param("d", "Data", [num(1, [0, 0]), num(2, [0, 1])]),
  comp("n", "Negative", [port("p1", "x", { sources: from("d"), mods: { simplify: true } })], ["y"])]),
  (r) => same("simplified", pairsOf(r, "n"), [["{0}", [-1]], ["{1}", [-2]]]));
solve("a parameter with no source and no data gives no branches and is ok", defn([param("a", "Point", [])]),
  (r) => { same("ok", obj(r, "a").status, "ok"); same("no branches", branchesOf(r, "a"), []); });
solve("an input with no data at all fails to collect (B of Addition)", defn([param("a", "Number", [num(3)]),
  comp("ad", "Addition", [port("p1", "A", { sources: from("a") }), port("p2", "B", { values: [] })])]),
  (r) => { same("warning", obj(r, "ad").status, "warning"); same("message", obj(r, "ad").messages[0], "Input parameter B failed to collect data"); });
solve("the report counts add up to the objects", defn([slider("s", 1), comp("u", "Frobnicate", [port("p", "x", { sources: from("s") })], ["y"])]),
  (r) => { same("ok plus unknown", r.counts.ok + r.counts["unknown component"], 2); same("order holds both", r.order.length, 2); });
solve("an empty definition gives an empty report", defn([]), (r) => same("no objects", r.objects, []));
solve("a conversion that fails leaves the item out with a warning; the rest of the list runs",
  defn([param("a", "Text", [text("2"), text("x"), text("4")]), comp("n", "Negative", [port("p1", "x", { sources: from("a") })], ["y"])]),
  (r) => { same("items 2 and 4 negated", itemsOf(r, "n"), [-2, -4]); same("warning kept", obj(r, "n").messages[0].includes("Data conversion failed"), true); });
solve("a multi-output component with several outputs gives each its own tree", defn([param("a", "Number", [num(3), num(4)]),
  comp("q", "Round", [port("p1", "Number", { sources: from("a") })], ["Nearest", "Floor", "Ceiling"])]),
  (r) => { same("floor", itemsOf(r, "q", 1), [3, 4]); same("ceiling", itemsOf(r, "q", 2), [3, 4]); });

// ---- conversions --------------------------------------------------------------------------------------------
const conv: [string, unknown, string, unknown][] = [
  ["text 1.5 to number", { type: "text", value: "1.5" }, "number", { ok: 1.5 }],
  ["text abc to number fails", { type: "text", value: "abc" }, "number", { error: "Data conversion failed from Text to Number" }],
  ["integer 3 to number", { type: "integer", value: 3 }, "number", { ok: 3 }],
  ["number 2.7 to integer truncates", { type: "number", value: 2.7 }, "integer", { ok: 2 }],
  ["number -2.7 to integer truncates toward zero", { type: "number", value: -2.7 }, "integer", { ok: -2 }],
  ["boolean true to number is 1", { type: "boolean", value: true }, "number", { ok: 1 }],
  ["number 0 to boolean is false", { type: "number", value: 0 }, "boolean", { ok: false }],
  ["number 2 to text", { type: "number", value: 2 }, "text", { ok: "2" }],
  ["number 0.5 to text", { type: "number", value: 0.5 }, "text", { ok: "0.5" }],
  ["text true to boolean", { type: "text", value: "true" }, "boolean", { ok: true }],
  ["text maybe to boolean fails", { type: "text", value: "maybe" }, "boolean", { error: "Data conversion failed from Text to Boolean" }],
  ["text 1,2,3 to point", { type: "text", value: "1,2,3" }, "point", { ok: { point: [1, 2, 3] } }],
  ["text 1,2 to point has z 0", { type: "text", value: "1,2" }, "point", { ok: { point: [1, 2, 0] } }],
  ["text with spaces to vector", { type: "text", value: "1, 2, 3" }, "vector", { ok: { vector: [1, 2, 3] } }],
  ["point to vector", { type: "point", value: { X: 1, Y: 2, Z: 3 } }, "vector", { ok: { vector: [1, 2, 3] } }],
  ["vector to point", { type: "vector", value: { X: 4, Y: 5, Z: 6 } }, "point", { ok: { point: [4, 5, 6] } }],
  ["number to point fails", { type: "number", value: 3 }, "point", { error: "Data conversion failed from Number to Point" }],
  ["plane to number fails", { type: "plane", value: { Ox: 0, Oy: 0, Oz: 0, Xx: 1, Xy: 0, Xz: 0, Yx: 0, Yy: 1, Yz: 0 } }, "number", { error: "Data conversion failed from Plane to Number" }],
  ["a line is a curve", { type: "line", value: { Ax: 0, Ay: 0, Az: 0, Bx: 1, By: 0, Bz: 0 } }, "curve", { ok: { line: [[0, 0, 0], [1, 0, 0]] } }],
  ["point to number fails", { type: "point", value: { X: 1, Y: 2, Z: 3 } }, "number", { error: "Data conversion failed from Point to Number" }],
  ["interval to number fails", { type: "interval", value: { A: 0, B: 1 } }, "number", { error: "Data conversion failed from Interval to Number" }],
  ["text to text is itself", { type: "text", value: "hi" }, "text", { ok: "hi" }],
  ["number to generic passes", { type: "number", value: 7 }, "generic", { ok: 7 }],
  ["text to interval fails", { type: "text", value: "0 to 1" }, "interval", { error: "Data conversion failed from Text to Interval" }],
  ["point to text", { type: "point", value: { X: 1, Y: 2, Z: 3 } }, "text", { ok: "(1,2,3)" }],
  ["colour to colour", { type: "colour", value: { A: 255, R: 10, G: 20, B: 30 } }, "colour", { ok: { colour: [255, 10, 20, 30] } }],
  ["number to colour fails", { type: "number", value: 1 }, "colour", { error: "Data conversion failed from Number to Colour" }],
  ["text to number with a comma fails", { type: "text", value: "1,5" }, "number", { error: "Data conversion failed from Text to Number" }],
];
for (const [label, value, hint, want] of conv) {
  cases.push({ kind: "convert", label, value, hint });
  expects.push((r) => same(label, r.result, want));
}

// ---- run them all in one Python run ---------------------------------------------------------------------------
const DRIVER = `import json
from _gh import solve
from _gh import tree as T
from _gh.tree import DataTree, parse_path, path_text
from _gh.convert import convert, to_json, ConversionError
from _gh.params import value_of
from _gh.components import component, P

from Rhino.Geometry import Point3d, Polyline

@component("Test Polyline", inputs=[P("Count", "item")], outputs=["Curve"])
def _test_polyline(c):
    return Polyline([Point3d(0, 0, 0), Point3d(1, 0, 0), Point3d(1, 1, 0)])

@component("Test Polylines", inputs=[P("Count", "item")], outputs=["Curves"])
def _test_polylines(c):
    return [Polyline([Point3d(0, 0, 0), Point3d(1, 0, 0)]) for _ in range(3)]

@component("Test Divide", inputs=[P("Curve", "item")], outputs=["Points"])
def _test_divide(c):
    return [c + "/a", c + "/b"]

def tree_of(pairs):
    t = DataTree()
    for path, items in pairs:
        t.extend(items, tuple(path))
    return t

def dump(t):
    return [[list(p), items] for p, items in t]

def run_tree(c):
    op, a = c["op"], c["args"]
    t = tree_of(c["branches"])
    if op == "flatten": return dump(T.flatten(t))
    if op == "flatten_prefix": return dump(T.flatten(t, tuple(a[0])))
    if op == "graft": return dump(T.graft(t))
    if op == "simplify": return dump(T.simplify(t, front=a[0]))
    if op == "reverse": return dump(T.reverse(t))
    if op == "trim": return dump(T.trim(t, a[0]))
    if op == "shift_paths": return dump(T.shift_paths(t, a[0]))
    if op == "flip": return dump(T.flip(t))
    if op == "merge": return dump(T.merge([t, tree_of(a[0])]))
    if op == "entwine": return dump(T.entwine([t, tree_of(a[0])]))
    if op == "prepend": return dump(T.prepend(t, tuple(a[0])))
    if op == "from_list": return dump(DataTree.from_list(a[0], tuple(a[1])))
    if op == "from_item": return dump(DataTree.from_item(a[0], tuple(a[1])))
    if op == "branch": return t.branch(tuple(a[0]))
    if op == "Branch": return t.Branch(a[0])
    if op == "Path": return list(t.Path(a[0]))
    if op == "AllData": return t.AllData()
    if op == "counts": return [t.branch_count, t.count]
    if op == "paths": return [list(p) for p in t.paths()]
    if op == "parse": return [list(parse_path(x)) for x in a]
    if op == "path_text": return path_text(tuple(a[0]))
    if op == "set_remove":
        t.set_branch(tuple(a[0]), [])
        return dump(t)
    if op == "add":
        t.add(a[0], tuple(a[1]))
        return dump(t)
    raise ValueError("no tree op " + op)

def run_convert(c):
    try:
        return {"ok": to_json(convert(value_of(c["value"]), c["hint"]))}
    except ConversionError as e:
        return {"error": str(e)}

CASES = json.loads(__CASES__)
out = []
for c in CASES:
    try:
        if c["kind"] == "tree":
            out.append({"result": run_tree(c)})
        elif c["kind"] == "convert":
            out.append({"result": run_convert(c)})
        else:
            out.append({"report": solve(c["def"], overrides=c.get("overrides") or None, run_scripts=True, full=True)})
    except Exception as e:
        out.append({"exception": type(e).__name__ + ": " + str(e)})
print(json.dumps(out))
`;

const code = DRIVER.replace("__CASES__", JSON.stringify(JSON.stringify(cases)));
const outcome = ranRhino(code);
const results: any[] = JSON.parse(outcome.printed.trim());
assert.equal(results.length, cases.length, "one result per case");
expects.forEach((check, i) => {
  if (results[i].exception) assert.fail(`case ${i} raised: ${results[i].exception}`);
  check(results[i]);
});
// the solve cases that are only checked for their statuses are in `solves` above (the expectations ran with them)
void solves;

assert.ok(count >= 150, `only ${count} assertions`);
console.log(`Grasshopper core: ok (${count} assertions)`);
