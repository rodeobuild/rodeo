// Node check of the pure part of the Grasshopper panel (grasshopperInputs.ts): the inputs a definition has (their kinds,
// names, values, order on the canvas and their groups), the value a value list entry gives, the colour override, and the
// driver's Python. The driver's text is run for real (with the Rhino library, in ONE Python run) on a definition with
// quotes, backslashes, non-ASCII text, an emoji and a 200 KB script component: each text must come back exactly.
// The check fails below 40 assertions. Run from web/: npx tsx src/features/python/rhino/grasshopperInputs.check.ts

import assert from "node:assert/strict";
import type { GhDefinition, GhObject } from "../../../import/grasshopper/definition.ts";
import { ranRhino } from "./rhinoCheck.ts";
import { colourOverride, driverCode, inputsOf, pyString, reportOf, valueOfChoice } from "./grasshopperInputs.ts";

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

// ---- definitions as objects, in the shape definition.ts gives --------------------------------------------------
const NO_MODS = { flatten: false, graft: false, reverse: false, simplify: false, expression: null };
function port(id: string, nick: string, sources: string[] = []) {
  return { id, name: nick, nickname: nick, access: "item" as const, sources, values: [], modifiers: { ...NO_MODS } };
}
function base(id: string, kind: GhObject["kind"], o: Partial<GhObject> = {}): GhObject {
  return { id, typeId: "", typeName: "", nickname: "", kind, at: null, inputs: [], outputs: [], enabled: true, preview: true, ...o };
}
const slider = (id: string, o: { nick?: string; at?: { x: number; y: number }; value?: number; integer?: boolean; digits?: number; enabled?: boolean } = {}) =>
  base(id, "slider", { typeName: "Number Slider", nickname: o.nick ?? "", at: o.at ?? null, enabled: o.enabled ?? true,
    slider: { min: -5, max: 25, value: o.value ?? 3, digits: o.digits ?? (o.integer === false ? 3 : 0), integer: o.integer ?? true } });
const toggle = (id: string, o: { nick?: string; at?: { x: number; y: number }; value?: boolean } = {}) =>
  base(id, "toggle", { typeName: "Boolean Toggle", nickname: o.nick ?? "", at: o.at ?? null, toggle: o.value ?? false });
const valueList = (id: string, choices: { name: string; expression: string; selected: boolean }[], at?: { x: number; y: number }) =>
  base(id, "valuelist", { typeName: "Value List", nickname: "Mode", at: at ?? null, choices });
const panel = (id: string, text: string, at?: { x: number; y: number }) =>
  base(id, "panel", { typeName: "Panel", nickname: "Note", at: at ?? null, text });
const swatch = (id: string, c: { A: number; R: number; G: number; B: number } | undefined, at?: { x: number; y: number }) =>
  base(id, "colour", { typeName: "Colour Swatch", nickname: "Ink", at: at ?? null, colour: c });
const component = (id: string, typeName: string, inputs: ReturnType<typeof port>[], at?: { x: number; y: number }) =>
  base(id, "component", { typeName, nickname: typeName, at: at ?? null, inputs, outputs: [port(`${id}:o0`, "R")] });

/** A definition: wires are the sources of each input port, as the reader writes them. */
function defn(objects: GhObject[], groups: GhDefinition["groups"] = []): GhDefinition {
  const wires = objects.flatMap((o) => o.inputs.flatMap((p) => p.sources.map((s) => ({ from: s, to: p.id }))));
  return { name: "panel check", pluginVersion: null, objects, wires, groups, libraries: [] };
}

// ---- inputsOf: the kinds, names, values and order ------------------------------------------------------------------
const ordered = defn([
  slider("s1", { at: { x: 100, y: 50 }, value: 7 }),
  toggle("t1", { at: { x: 10, y: 50 }, value: true }),
  valueList("v1", [{ name: "Fast", expression: '"fast"', selected: false }, { name: "Slow", expression: "2.5", selected: true }], { x: 300, y: 10 }),
  panel("p1", "one\ntwo", { x: 5, y: 200 }),
  component("c1", "Addition", [port("c1:i0", "A", ["s1"])], { x: 0, y: 0 }),
  slider("s2", { nick: "Radius", value: 1.5, integer: false, digits: 2 }),
]);
// the panel p1 feeds Addition's input from it, so it must be fed by a wire from p1
ordered.objects.find((o) => o.id === "c1")!.inputs = [port("c1:i0", "A", ["p1"])];
ordered.wires = ordered.objects.flatMap((o) => o.inputs.flatMap((p) => p.sources.map((s) => ({ from: s, to: p.id }))));
const inOrder = inputsOf(ordered);
same("the inputs are the setable things only (the component is not one)", inOrder.length, 5);
same("canvas order: top to bottom, then left to right, then the ones with no position in file order", inOrder.map((i) => i.id), ["v1", "t1", "s1", "p1", "s2"]);
same("the slider's name is its nickname or Slider", inOrder.find((i) => i.id === "s1")?.name, "Slider");
same("a slider keeps its value", (inOrder.find((i) => i.id === "s1") as any).value, 7);
same("a slider keeps its range", [(inOrder.find((i) => i.id === "s1") as any).min, (inOrder.find((i) => i.id === "s1") as any).max], [-5, 25]);
same("an integer slider is integer", (inOrder.find((i) => i.id === "s1") as any).integer, true);
same("a decimal slider is not integer and keeps its digits", [(inOrder.find((i) => i.id === "s2") as any).integer, (inOrder.find((i) => i.id === "s2") as any).digits], [false, 2]);
same("a slider with a nickname is named by it", inOrder.find((i) => i.id === "s2")?.name, "Radius");
same("a toggle keeps its value", inOrder.find((i) => i.id === "t1"), { kind: "toggle", id: "t1", name: "Toggle", group: null, value: true });
same("a value list gives its choices and the selected index", (inOrder.find((i) => i.id === "v1") as any).selected, 1);
same("a value list's choices keep their names and expressions", (inOrder.find((i) => i.id === "v1") as any).choices, [
  { name: "Fast", expression: '"fast"' }, { name: "Slow", expression: "2.5" }]);
same("an input panel gives its text", inOrder.find((i) => i.id === "p1"), { kind: "panel", id: "p1", name: "Note", group: null, text: "one\ntwo" });

// panels: only one that is fed and has no sources is an input
const notFed = defn([panel("p2", "not fed")]);
same("a panel nothing feeds is not an input", inputsOf(notFed).length, 0);
const wiredIn = defn([panel("p3", "source"), panel("p4", "display"), component("c2", "Negative", [port("c2:i0", "x", ["p3"])])]);
wiredIn.objects.find((o) => o.id === "p4")!.inputs = [port("p4:i0", "in", ["c2:o0"])];
wiredIn.wires = wiredIn.objects.flatMap((o) => o.inputs.flatMap((p) => p.sources.map((s) => ({ from: s, to: p.id }))));
same("a panel that is fed and has a source is not an input", inputsOf(wiredIn).map((i) => i.id), ["p3"]);
const feedsOnly = defn([panel("p5", "text"), component("c3", "Negative", [port("c3:i0", "x", ["p5"])])]);
same("a panel with no sources that feeds something is an input", inputsOf(feedsOnly).map((i) => i.id), ["p5"]);

// colour swatches
same("a colour swatch with a colour is an input, with its colour", inputsOf(defn([swatch("k1", { A: 255, R: 10, G: 20, B: 30 })])),
  [{ kind: "colour", id: "k1", name: "Ink", group: null, colour: { A: 255, R: 10, G: 20, B: 30 } }]);
same("a colour swatch with no colour recorded is not an input", inputsOf(defn([swatch("k2", undefined)])).length, 0);

// disabled objects are left out
same("a disabled slider is not an input", inputsOf(defn([slider("s9", { enabled: false })])).length, 0);

// groups: an input under a canvas group takes the group's nickname as its heading
const grouped = defn([slider("g1", { at: { x: 0, y: 0 } }), slider("g2", { at: { x: 0, y: 10 } }), toggle("g3", { at: { x: 0, y: 20 } })],
  [{ id: "grp", name: "Group", nickname: "Site", colour: null, members: ["g1", "g3"] }]);
same("an input in a canvas group carries the group's nickname", inputsOf(grouped).map((i) => i.group), ["Site", null, "Site"]);
const groupNameOnly = defn([toggle("g4", { at: { x: 0, y: 0 } })], [{ id: "grp2", name: "Named", nickname: "", colour: null, members: ["g4"] }]);
same("a group with no nickname uses its name", inputsOf(groupNameOnly)[0].group, "Named");
const groupNone = defn([toggle("g5", { at: { x: 0, y: 0 } })], [{ id: "grp3", name: "", nickname: "", colour: null, members: ["g5"] }]);
same("a group with no name either is called Group", inputsOf(groupNone)[0].group, "Group");

// the same object is in one group only: the first group that holds it
const twoGroups = defn([toggle("g6", { at: { x: 0, y: 0 } })], [
  { id: "a", name: "A", nickname: "First", colour: null, members: ["g6"] },
  { id: "b", name: "B", nickname: "Second", colour: null, members: ["g6"] }]);
same("an object in two groups takes the first", inputsOf(twoGroups)[0].group, "First");

// ---- valueOfChoice and colourOverride ----------------------------------------------------------------------------
same("a quoted expression is its text", valueOfChoice('"fast"'), "fast");
same("a quoted expression keeps spaces inside", valueOfChoice('"a b  c"'), "a b  c");
same("a number expression is a number", valueOfChoice("2.5"), 2.5);
same("a negative number is a number", valueOfChoice("-3"), -3);
same("spaces around a number are dropped", valueOfChoice("  4  "), 4);
same("anything else is its text as written", valueOfChoice("Circle"), "Circle");
same("an empty expression is empty text", valueOfChoice(""), "");
same("a colour's override is the ARGB parts", colourOverride({ A: 128, R: 1, G: 2, B: 3 }), { colour: [128, 1, 2, 3] });

// ---- driverCode: its text, its mode, and the escapes -------------------------------------------------------------
const dc = driverCode("{}", { s: 4 }, "outputs");
same("the driver imports the bake module and prints the report line", dc.startsWith("import _gh.bake as b, json; print(\"GHREPORT \" + json.dumps(b.run("), true);
same("the driver ends with one newline", dc.endsWith(")))\n"), true);
same("the driver's mode is the one asked for", driverCode("{}", {}, "report").includes('mode="report"'), true);
let rejected = false;
try { driverCode("{}", {}, "draw" as "outputs"); } catch { rejected = true; }
same("an unknown mode is refused", rejected, true);
same("pyString keeps quotes, backslashes and newlines as one literal", pyString('a"b\\c\nd'), '"a\\"b\\\\c\\nd"');
same("reportOf reads the GHREPORT line", reportOf(["starting", 'GHREPORT {"a": 1}']), { a: 1 });
same("reportOf gives nothing when no line has it", reportOf(["hello"]), undefined);
same("reportOf reads a line inside a printed block", reportOf(["x\nGHREPORT {\"b\": 2}\n"]), { b: 2 });

// ---- the driver's Python, run for real: the texts come back exactly ------------------------------------------------
const TRICKY = 'He said "hi" \\ back\\slash ünï 漢字 😀 \' end';
const BIG_CODE = "# " + "x".repeat(200_000) + "\nout = 7\n";
const roundTrip: GhDefinition = {
  name: "round trip", pluginVersion: null, libraries: [], groups: [],
  objects: [
    panel("pn", TRICKY),
    base("pe", "panel", { typeName: "Panel", nickname: "Override", text: "" }),
    base("sc", "component", {
      typeName: "GhPython Script", nickname: "Script", script: { language: "python", code: BIG_CODE },
      outputs: [port("sc:o0", "out")], inputs: [],
    }),
  ],
  wires: [],
};
// the panel "pe" is overridden with the tricky text, so the run gives that text back through an override too
const dcReport = driverCode(JSON.stringify(roundTrip), { pe: TRICKY }, "report");
const got = ranRhino(dcReport);
assert.equal(got.error, null, "the driver runs without an error");
const rep: any = reportOf(got.printed.split("\n"));
assert.ok(rep, "the driver printed a report line");
const byId = (id: string) => rep.report.objects.find((o: any) => o.id === id);
same("a panel's text comes back exactly, quotes, backslashes, non-ASCII and emoji", byId("pn").outputs[0].branches[0].first[0], TRICKY);
same("an override's text comes back exactly", byId("pe").outputs[0].branches[0].first[0], TRICKY);
same("a 200 KB script component runs to the end (its output is 7)", byId("sc").outputs[0].branches[0].first[0], "7");
same("the 200 KB script is ok", byId("sc").status, "ok");
same("report mode draws nothing", got.ops.length, 0);

if (failures.length) {
  console.log(failures.join("\n"));
  assert.fail(`${failures.length} of ${count} assertions failed`);
}
assert.ok(count >= 40, `only ${count} assertions`);
console.log(`Grasshopper panel inputs: ok (${count} assertions)`);
