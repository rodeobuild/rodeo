// Node check of the Grasshopper components (lib/_gh/components: maths, sets, vector, script). Each row is one
// component on a small definition with literal inputs, with hand-computed outputs (branch paths and values, in the
// JSON form the report writes). Every row is solved by the evaluator in ONE Python run, and each row's status,
// messages and outputs are compared here. Script rows run their code (run_scripts on), and again with it off.
// The check fails below 220 assertions.
// Run from web/: npx tsx src/features/python/rhino/gh_components.check.ts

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

// ---- values as persistent data (the shapes gh-json writes) ----------------------------------------------------
type V = { path: number[]; type: string; value: unknown };
const n = (x: number, path = [0]): V => ({ path, type: "number", value: x });
const t = (x: string, path = [0]): V => ({ path, type: "text", value: x });
const b = (x: boolean, path = [0]): V => ({ path, type: "boolean", value: x });
const i = (x: number, path = [0]): V => ({ path, type: "integer", value: x });
const pt = (x: number, y: number, z: number, path = [0]): V => ({ path, type: "point", value: { X: x, Y: y, Z: z } });
const vec = (x: number, y: number, z: number, path = [0]): V => ({ path, type: "vector", value: { X: x, Y: y, Z: z } });
const iv = (a: number, c: number, path = [0]): V => ({ path, type: "interval", value: { A: a, B: c } });
const pl = (o: number[], x: number[], y: number[], path = [0]): V => ({ path, type: "plane", value: {
  Ox: o[0], Oy: o[1], Oz: o[2], Xx: x[0], Xy: x[1], Xz: x[2], Yx: y[0], Yy: y[1], Yz: y[2] } });

// expected values, in the report's JSON form
const P3 = (x: number, y: number, z: number) => ({ point: [x, y, z] });
const V3 = (x: number, y: number, z: number) => ({ vector: [x, y, z] });
const IV = (a: number, c: number) => ({ interval: [a, c] });
const PL = (o: number[], x: number[], y: number[]) => ({ plane: [o, x, y, [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]] });

/** Expected branches of one output: [path text, values]. */
type Br = [string, unknown[]];
const NONE: Br[] = [];
const at0 = (...vs: unknown[]): Br[] => [["{0}", vs]];

// ---- rows -------------------------------------------------------------------------------------------------------
type Inp = { nick: string; access: "item" | "list" | "tree"; vals: V[] };
type Row = {
  name: string;
  inputs: Inp[];
  outs: Br[][];                 // one entry per output port of the component, in its order
  nicks?: string[];             // dynamic components: output names come from the file (and inputs from `inputs`)
  outNicks?: string[];
  expression?: string;         // Expression objects: the expression text
  script?: { language: string; code: string };
  status?: string;              // default "ok"
  message?: string;             // a substring one of the object's messages must contain
  check?: (o: any) => void;     // an extra check, for rows whose outputs are checked another way
};
const rows: Row[] = [];
/** Item input. */
const I = (nick: string, ...vals: V[]): Inp => ({ nick, access: "item", vals });
/** List input: the values are the list at {0}. */
const L = (nick: string, ...vals: V[]): Inp => ({ nick, access: "list", vals });
/** Tree input: each value carries its own path. */
const T = (nick: string, ...vals: V[]): Inp => ({ nick, access: "tree", vals });
const R = (name: string, inputs: Inp[], outs: Br[][], extra: Partial<Row> = {}) => rows.push({ name, inputs, outs, ...extra });
const ok1 = (...vs: unknown[]) => at0(...vs);

// maths: arithmetic and powers
R("Addition", [I("A", n(1)), I("B", n(2))], [ok1(3)]);
R("Subtraction", [I("A", n(5)), I("B", n(2))], [ok1(3)]);
R("Multiplication", [I("A", n(3)), I("B", n(4))], [ok1(12)]);
R("Division", [I("A", n(7)), I("B", n(2))], [ok1(3.5)]);
R("Division", [I("A", n(1)), I("B", n(0))], [NONE], { message: "Division by zero" });
R("Negative", [I("V", n(4))], [ok1(-4)]);
R("Absolute", [I("V", n(-3))], [ok1(3)]);
R("Power", [I("A", n(2)), I("B", n(10))], [ok1(1024)]);
R("Square", [I("x", n(5))], [ok1(25)], { nicks: ["x"], outNicks: ["Result"] });
R("Square Root", [I("V", n(16))], [ok1(4)]);
R("Square Root", [I("V", n(-4))], [NONE], { message: "negative" });
R("Modulus", [I("A", n(7)), I("B", n(3))], [ok1(1)]);
R("Integer Division", [I("A", i(7)), I("B", i(2))], [ok1(3)]);
R("Mass Addition", [L("Input", n(1), n(2), n(3))], [ok1(6), at0(1, 3, 6)]);
R("Mass Multiplication", [L("Input", n(2), n(3), n(4))], [ok1(24), at0(2, 6, 24)]);
R("Average", [L("Input", n(1), n(2), n(3), n(4))], [ok1(2.5)]);
R("Minimum", [I("A", n(3)), I("B", n(5))], [ok1(3)]);
R("Maximum", [I("A", n(3)), I("B", n(5))], [ok1(5)]);
R("Round", [I("Number", n(2.4))], [ok1(2), ok1(2), ok1(3)]);
R("Sine", [I("V", n(0))], [ok1(0)]);
R("Cosine", [I("V", n(0))], [ok1(1)]);
R("Tangent", [I("V", n(0))], [ok1(0)]);
R("ArcSine", [I("V", n(1))], [ok1(Math.PI / 2)]);
R("ArcCosine", [I("V", n(1))], [ok1(0)]);
R("ArcTangent", [I("V", n(1))], [ok1(Math.PI / 4)]);
R("Pi", [I("Factor", n(2))], [ok1(2 * Math.PI)]);
R("Pi", [I("Factor")], [ok1(Math.PI)]);
R("Radians", [I("Degrees", n(180))], [ok1(Math.PI)]);
R("Degrees", [I("Radians", n(Math.PI))], [ok1(180)]);
R("Smaller Than", [I("A", n(3)), I("B", n(3))], [ok1(false), ok1(true)]);
R("Smaller Than", [I("A", n(2)), I("B", n(3))], [ok1(true), ok1(true)]);
R("Larger Than", [I("A", n(5)), I("B", n(3))], [ok1(true), ok1(true)]);
R("Larger Than", [I("A", n(3)), I("B", n(3))], [ok1(false), ok1(true)]);
R("Equality", [I("A", n(2)), I("B", n(2))], [ok1(true), ok1(false)]);
R("Equality", [I("A", n(2)), I("B", n(3))], [ok1(false), ok1(true)]);
R("Gate And", [I("A", b(true)), I("B", b(false))], [ok1(false)]);
R("Gate Or", [I("A", b(true)), I("B", b(false))], [ok1(true)]);
R("Gate Not", [I("A", b(true))], [ok1(false)]);
R("Construct Domain", [I("Start", n(0)), I("End", n(10))], [ok1(IV(0, 10))]);
R("Deconstruct Domain", [I("Domain", iv(2, 7))], [ok1(2), ok1(7)]);
R("Bounds", [L("Numbers", n(3), n(9), n(1))], [ok1(IV(1, 9))]);
R("Remap Numbers", [I("Value", n(5)), I("Source", iv(0, 10)), I("Target", iv(0, 100))], [ok1(50), ok1(50)]);
R("Series", [I("Start", n(0)), I("Step", n(1)), I("Count", i(3))], [ok1(0, 1, 2)]);
R("Range", [I("Domain", iv(0, 1)), I("Steps", i(4))], [ok1(0, 0.25, 0.5, 0.75, 1)]);
R("Random", [I("Range", iv(0, 1)), I("Number", i(3)), I("Seed", i(7))], [ok1()], {
  check: (o) => same("Random: three numbers in 0..1", o.outputs[0].branches.flatMap((x: any) => x.values).filter((x: number) => x >= 0 && x <= 1).length, 3) });
R("Jitter", [L("List", n(1), n(2), n(3)), I("Jitter", n(0)), I("Seed", i(1))], [ok1()], {
  check: (o) => same("Jitter: the values are a permutation of the list", o.outputs[0].branches.flatMap((x: any) => x.values).sort(), [1, 2, 3]) });
// expression language (the Expression component)
R("Expression", [I("x", n(3))], [ok1(7)], { nicks: ["x"], outNicks: ["Result"], expression: "x*2+1" });
R("Expression", [I("x", n(3))], [ok1(4)], { nicks: ["x"], outNicks: ["Result"], expression: "If(x > 2, sqrt(16), -1)" });
R("Expression", [I("x", n(1))], [ok1(-1)], { nicks: ["x"], outNicks: ["Result"], expression: "If(x > 2, sqrt(16), -1)" });
R("Expression", [I("x", n(1))], [ok1(2 * Math.PI)], { nicks: ["x"], outNicks: ["Result"], expression: "2*π*x²" });
R("Expression", [I("x", n(2))], [ok1(-8)], { nicks: ["x"], outNicks: ["Result"], expression: "-x^3" });
R("Expression", [I("x", n(1))], [NONE], { nicks: ["x"], outNicks: ["Result"], expression: "Format(x)", status: "unknown component" });
// Evaluate: the first input is the expression text, the others are variables
R("Evaluate", [I("F", t("x+y")), I("x", n(2)), I("y", n(5))], [ok1(7)], { nicks: ["F", "x", "y"], outNicks: ["Result"] });
// Hexagonal is not built: it is an unknown component
R("Hexagonal", [I("Plane", pl([0, 0, 0], [1, 0, 0], [0, 1, 0])), I("Size", n(1)), I("Ex", i(1)), I("Ey", i(1))], [NONE, NONE],
  { nicks: ["Plane", "Size", "Ex", "Ey"], outNicks: ["Cells", "Points"], status: "unknown component" });
// Square as a grid is not built (the cells are not evaluated): a warning, and the points are given
R("Square", [I("Plane", pl([0, 0, 0], [1, 0, 0], [0, 1, 0])), I("Size", n(1)), I("Ex", i(1)), I("Ey", i(1))],
  [NONE, [["{0}", [P3(0, 0, 0), P3(1, 0, 0), P3(0, 1, 0), P3(1, 1, 0)]]]],
  { nicks: ["P", "S", "Ex", "Ey"], outNicks: ["Cells", "Points"], message: "cells" });

// lists
R("List Item", [L("List", t("a"), t("b"), t("c")), I("Index", i(1))], [ok1("b"), ok1("c")]);
R("List Item", [L("List", t("a"), t("b"), t("c")), I("Index", i(5)), I("Wrap", b(true))], [ok1("c"), ok1("a")]);
R("List Item", [L("List", t("a"), t("b")), I("Index", i(5))], [NONE, NONE], { status: "error", message: "out of range" });
R("List Length", [L("List", t("a"), t("b"))], [ok1(2)]);
R("Reverse List", [L("List", t("a"), t("b"), t("c"))], [ok1("c", "b", "a")]);
R("Shift List", [L("List", n(1), n(2), n(3), n(4)), I("Shift", i(1)), I("Wrap", b(true))], [ok1(2, 3, 4, 1)]);
R("Sort List", [L("Keys", n(3), n(1), n(2)), L("Values A", t("c"), t("a"), t("b"))], [ok1(1, 2, 3), ok1("a", "b", "c"), NONE]);
R("Split List", [L("List", t("a"), t("b"), t("c"), t("d")), I("Index", i(1))], [ok1("a"), ok1("b", "c", "d")]);
R("Partition List", [L("List", n(1), n(2), n(3), n(4), n(5)), L("Size", i(2))], [[["{0}", [1, 2]], ["{1}", [3, 4]], ["{2}", [5]]]]);
R("Cull Pattern", [L("List", t("a"), t("b"), t("c"), t("d")), L("Cull Pattern", b(true), b(false))], [ok1("a", "c")]);
R("Cull Index", [L("List", t("a"), t("b"), t("c")), L("Indices", i(1)), I("Wrap", b(false))], [ok1("a", "c")]);
R("Cull Nth", [L("List", n(1), n(2), n(3), n(4)), I("Cull frequency", i(2))], [ok1(1, 3)]);
R("Dispatch", [L("List", n(1), n(2), n(3), n(4)), L("Dispatch pattern", b(true), b(false))], [ok1(1, 3), ok1(2, 4)]);
R("Weave", [L("Pattern", i(0), i(1), i(0)), L("Stream 0", t("a"), t("b")), L("Stream 1", t("x"))], [ok1("a", "x", "b")]);
R("Insert Items", [L("List", t("a"), t("b")), L("Item", t("X")), L("Indices", i(1)), I("Wrap", b(false))], [ok1("a", "X", "b")]);
R("Item Index", [L("List", t("a"), t("b"), t("c")), I("Item", t("b"))], [ok1(1)]);
R("Item Index", [L("List", t("a"), t("b")), I("Item", t("z"))], [ok1(-1)]);
R("Repeat Data", [L("Data", t("a"), t("b")), I("Length", i(5))], [ok1("a", "b", "a", "b", "a")]);
R("Duplicate Data", [L("Data", t("a"), t("b")), I("Number", i(2)), I("Order", b(false))], [ok1("a", "a", "b", "b")]);
R("Duplicate Data", [L("Data", t("a"), t("b")), I("Number", i(2)), I("Order", b(true))], [ok1("a", "b", "a", "b")]);
R("Create Set", [L("List", t("a"), t("b"), t("a"), t("c"))], [ok1("a", "b", "c"), ok1(0, 1, 0, 2)]);
R("Member Index", [L("Set", t("a"), t("b"), t("a")), I("Member", t("a"))], [ok1(0), ok1(2)]);
R("Merge", [T("D1", n(1)), T("D2", n(2))], [ok1(1, 2)], { nicks: ["D1", "D2"], outNicks: ["Result"] });
R("Entwine", [T("D1", n(1)), T("D2", n(2))], [[["{0;0}", [1]], ["{1;0}", [2]]]], { nicks: ["D1", "D2"], outNicks: ["Result"] });
R("Graft Tree", [T("Tree", t("a"), t("b"))], [[["{0;0}", ["a"]], ["{0;1}", ["b"]]]]);
R("Flatten Tree", [T("Tree", t("a", [0, 0]), t("b", [0, 1]), t("c", [1])), I("Path", t("{0}"))],
  [[["{0}", ["a", "b"]], ["{1}", ["c"]]]]);
R("Simplify Tree", [T("Tree", t("a", [0, 0]), t("b", [0, 1])), I("Front", b(true))], [[["{0}", ["a"]], ["{1}", ["b"]]]]);
R("Trim Tree", [T("Tree", t("a", [0, 1]), t("b", [1, 1])), I("Depth", i(0))], [[["{1}", ["a", "b"]]]]);
R("Shift Paths", [T("Data", t("a")), I("Offset", i(2))], [[["{2}", ["a"]]]]);
R("Flip Matrix", [T("Data", t("a", [0, 1]))], [[["{1;0}", ["a"]]]]);
R("Explode Tree", [T("Tree", t("a", [0]), t("b", [0]), t("c", [1]))], [ok1("a", "b"), ok1("c")], { nicks: ["Tree"], outNicks: ["Branch 0", "Branch 1"] });
R("Tree Statistics", [T("Tree", t("a", [0, 0]), t("b", [0, 1]), t("c", [0, 1]))], [ok1("{0;0}", "{0;1}"), ok1(2), ok1(3)]);
R("Tree Branch", [T("Tree", t("a", [0, 1]), t("b", [0, 1])), I("Path", t("{0;1}"))], [ok1("a", "b")]);
R("Tree Item", [T("Tree", t("a"), t("b"), t("c")), I("Path", t("{0}")), I("Index", i(-1)), I("Wrap", b(true))], [ok1("c")]);
R("Stream Filter", [I("Gate", i(1)), T("Stream 0", t("a")), T("Stream 1", t("b"))], [[["{0}", ["b"]]]]);
R("Stream Gate", [T("Stream", t("a")), I("Gate", i(0))], [[["{0}", ["a"]]], NONE]);
R("Null Item", [I("Item")], [ok1(true), ok1(false), ok1("Null")]);
R("Clean Tree", [T("T", t("a", [0]), t("b", [1])), I("N", b(false)), I("X", b(false))], [[["{0}", ["a"]], ["{1}", ["b"]]]],
  { nicks: ["T", "N", "X"], outNicks: ["Tree"] });
R("Replace Nulls", [L("Items", t("a")), L("Replacements", t("b"))], [ok1("a"), ok1(0)], {
  check: (o) => same("Replace Nulls: no null to replace, so the items are kept", o.outputs[0].branches[0].values, ["a"]) });

// text
R("Concatenate", [I("Fragment A", t("ab")), I("Fragment B", t("cd"))], [ok1("abcd")]);
R("Text Join", [L("Text", t("a"), t("b"), t("c")), I("Join", t("-"))], [ok1("a-b-c")]);
R("Text Split", [I("Text", t("a,b;c")), I("Separators", t(",;"))], [ok1("a", "b", "c")]);
R("Text Length", [I("Text", t("hello"))], [ok1(5)]);
R("Format", [I("F", t("{0}-{1}")), I("C"), I("0", t("a")), I("1", t("b"))], [ok1("a-b")], { nicks: ["F", "C", "0", "1"], outNicks: ["Text"] });
R("Characters", [I("Text", t("hi"))], [ok1("h", "i"), ok1(104, 105)]);
R("GhPython Script", [I("a", n(3)), L("b", n(1), n(2))], [ok1(9)], {
  nicks: ["a", "b"], outNicks: ["c"], script: { language: "python", code: "c = a * 2 + sum(b)" } });
R("GhPython Script", [I("x", n(1), n(2), n(3))], [ok1(10, 20, 30)], {
  nicks: ["x"], outNicks: ["y"], script: { language: "python", code: "y = x * 10" } });
R("GhPython Script", [T("t", n(1, [0, 0]), n(2, [0, 1]))], [ok1(2), ok1(1)], {
  nicks: ["t"], outNicks: ["n", "first"], script: { language: "python", code: "n = t.BranchCount\nfirst = t.Branch(0)[0]" } });
R("GhPython Script", [I("x", n(1))], [NONE], {
  nicks: ["x"], outNicks: ["y"], script: { language: "python", code: "x = 1\ny = 1/0" }, status: "error", message: "line 2" });
R("GhPython Script", [I("x", n(1))], [ok1(1)], {
  nicks: ["x"], outNicks: ["y"], script: { language: "python", code: "ghenv.Component.Message = 'hi'\ny = x" } });
R("C# Script", [I("x", n(1))], [NONE], {
  nicks: ["x"], outNicks: ["y"], script: { language: "csharp", code: "" }, status: "unknown component", message: "C# script components can't run in Rodeo" });

// vectors, points and planes
R("Construct Point", [I("X", n(1)), I("Y", n(2)), I("Z", n(3))], [ok1(P3(1, 2, 3))]);
R("Construct Point", [I("X", n(1)), I("Y", n(2))], [ok1(P3(1, 2, 0))]);
R("Deconstruct", [I("Point", pt(4, 5, 6))], [ok1(4), ok1(5), ok1(6)]);
R("Unit X", [I("Factor", n(3))], [ok1(V3(3, 0, 0))]);
R("Unit Y", [I("Factor")], [ok1(V3(0, 1, 0))]);
R("Unit Z", [I("Factor", n(2))], [ok1(V3(0, 0, 2))]);
R("Vector XYZ", [I("X", n(1)), I("Y", n(2)), I("Z", n(2))], [ok1(V3(1, 2, 2)), ok1(3)]);
R("Deconstruct Vector", [I("Vector", vec(7, 8, 9))], [ok1(7), ok1(8), ok1(9)]);
R("Vector 2Pt", [I("A", pt(0, 0, 0)), I("B", pt(3, 4, 0)), I("Unitize", b(false))], [ok1(V3(3, 4, 0)), ok1(5)]);
R("Amplitude", [I("Vector", vec(3, 4, 0)), I("Amplitude", n(10))], [ok1(V3(6, 8, 0))]);
R("Unit Vector", [I("Vector", vec(0, 0, 5))], [ok1(V3(0, 0, 1))]);
R("Vector Length", [I("Vector", vec(3, 4, 12))], [ok1(13)]);
R("Reverse", [I("Vector", vec(1, 2, 3))], [ok1(V3(-1, -2, -3))]);
R("Cross Product", [I("A", vec(1, 0, 0)), I("B", vec(0, 1, 0)), I("Unitize", b(false))], [ok1(V3(0, 0, 1)), ok1(1)]);
R("Dot Product", [I("A", vec(1, 2, 3)), I("B", vec(4, 5, 6)), I("Unitize", b(false))], [ok1(32)]);
R("Angle", [I("A", vec(1, 0, 0)), I("B", vec(0, 1, 0)), I("P", pl([0, 0, 0], [1, 0, 0], [0, 1, 0]))],
  [ok1(Math.PI / 2), ok1(Math.PI / 2)], { nicks: ["A", "B", "P"], outNicks: ["Angle", "Reflex"] });
R("Rotate", [I("V", vec(1, 0, 0)), I("X", vec(0, 0, 1)), I("A", n(Math.PI / 2))], [ok1(V3(0, 1, 0))], { nicks: ["V", "X", "A"], outNicks: ["Vector"] });
R("Distance", [I("Point A", pt(0, 0, 0)), I("Point B", pt(3, 4, 0))], [ok1(5)]);
R("XY Plane", [I("Origin", pt(1, 2, 3))], [ok1(PL([1, 2, 3], [1, 0, 0], [0, 1, 0]))]);
R("XZ Plane", [I("Origin")], [ok1(PL([0, 0, 0], [1, 0, 0], [0, 0, 1]))]);
R("YZ Plane", [I("Origin")], [ok1(PL([0, 0, 0], [0, 1, 0], [0, 0, 1]))]);
R("Construct Plane", [I("Origin", pt(0, 0, 0)), I("X-Axis", vec(1, 0, 0)), I("Y-Axis", vec(0, 1, 0))], [ok1(PL([0, 0, 0], [1, 0, 0], [0, 1, 0]))]);
R("Deconstruct Plane", [I("Plane", pl([1, 1, 1], [1, 0, 0], [0, 1, 0]))],
  [ok1(P3(1, 1, 1)), ok1(V3(1, 0, 0)), ok1(V3(0, 1, 0)), ok1(V3(0, 0, 1))].map((x) => at0(...(x[0][1] as unknown[]))));
R("Plane Normal", [I("Origin", pt(0, 0, 0)), I("Z-Axis", vec(0, 0, 1))], [NONE], {
  check: (o) => same("Plane Normal: the plane's normal is the Z-axis", o.outputs[0].branches[0].values[0].plane[3], [0, 0, 1]) });
R("Plane Origin", [I("Base", pl([0, 0, 0], [1, 0, 0], [0, 1, 0])), I("Origin", pt(5, 5, 5))], [ok1(PL([5, 5, 5], [1, 0, 0], [0, 1, 0]))]);
R("Closest Point", [I("Point", pt(0.9, 0, 0)), L("Cloud", pt(0, 0, 0), pt(1, 0, 0), pt(5, 0, 0))],
  [ok1(P3(1, 0, 0)), ok1(1), ok1(0.1)]);
R("Closest Points", [I("Point", pt(0, 0, 0)), L("Cloud", pt(1, 0, 0), pt(2, 0, 0), pt(3, 0, 0)), I("Count", i(2))],
  [ok1(P3(1, 0, 0), P3(2, 0, 0)), ok1(0, 1), ok1(1, 2)]);
R("Sort Points", [L("Points", pt(2, 0, 0), pt(1, 0, 0))], [ok1(P3(1, 0, 0), P3(2, 0, 0)), ok1(1, 0)]);
R("Point List", [L("Points", pt(1, 0, 0))], []);
R("Numbers to Points", [L("Numbers", n(1), n(2), n(3), n(4), n(5), n(6)), I("Mask", i(0))], [ok1(P3(1, 2, 3), P3(4, 5, 6))]);
R("Points to Numbers", [L("Points", pt(1, 2, 3)), I("Mask", i(0))], [ok1(1, 2, 3)]);
R("Rectangular", [I("Plane", pl([0, 0, 0], [1, 0, 0], [0, 1, 0])), I("Size X", n(1)), I("Size Y", n(2)), I("Extent X", i(1)), I("Extent Y", i(1))],
  [NONE, [["{0}", [P3(0, 0, 0), P3(1, 0, 0), P3(0, 2, 0), P3(1, 2, 0)]]]], { message: "cells" });

// the rows are all solved in one run; the Python side returns one report per case
const objectsOf = (row: Row, id: string) => {
  const nicks = row.nicks ?? [];
  const inputs = row.inputs.map((inp, j) => ({
    id: `${id}:i${j}`, name: inp.nick, nickname: nicks[j] ?? inp.nick, access: inp.access, sources: [],
    values: inp.vals, modifiers: { flatten: false, graft: false, reverse: false, simplify: false, expression: null },
  }));
  const outputs = row.outs.map((_, q) => ({
    id: `${id}:o${q}`, name: row.outNicks?.[q] ?? `o${q}`, nickname: row.outNicks?.[q] ?? `o${q}`, access: "item", sources: [], values: [],
    modifiers: { flatten: false, graft: false, reverse: false, simplify: false, expression: null },
  }));
  return {
    id, typeId: "", typeName: row.name, nickname: row.name, kind: row.script ? "script" : "component", at: null, enabled: true, preview: true,
    inputs, outputs,
    ...(row.expression !== undefined ? { expression: row.expression } : {}),
    ...(row.script ? { script: row.script } : {}),
  };
};
const defn = (objects: unknown[]) => ({ name: "components", pluginVersion: null, objects, wires: [], groups: [], libraries: [] });

// the cases: each row on its own; script rows also with scripts off (they must then be skipped)
const cases: { row: number; def: unknown; runScripts: boolean }[] = [];
rows.forEach((row, k) => {
  const def = defn([objectsOf(row, `r${k}`)]);
  cases.push({ row: k, def, runScripts: true });
  if (row.script && row.script.language !== "csharp") cases.push({ row: k, def, runScripts: false });
});

const DRIVER = `import json
from _gh import solve
CASES = json.loads(__CASES__)
out = []
for c in CASES:
    try:
        out.append({"report": solve(c["def"], run_scripts=c["runScripts"], full=True)})
    except Exception as e:
        out.append({"exception": type(e).__name__ + ": " + str(e)})
print(json.dumps(out))
`;

const outcome = ranRhino(DRIVER.replace("__CASES__", JSON.stringify(JSON.stringify(cases.map((c) => ({ def: c.def, runScripts: c.runScripts }))))));
const results: any[] = JSON.parse(outcome.printed.trim());
assert.equal(results.length, cases.length, "one result per case");

cases.forEach((c, idx) => {
  const row = rows[c.row];
  const label = `${c.row} ${row.name}${row.expression ? " " + row.expression : ""}${row.script ? " (" + row.script.language + ")" : ""}`;
  const res = results[idx];
  if (res.exception) assert.fail(`${label} raised: ${res.exception}`);
  const o = res.report.objects.find((x: any) => x.id === `r${c.row}`);
  count++; // the object is in the report
  assert.ok(o, `${label}: not in the report`);
  if (!c.runScripts) {
    // the scripts-off run: a Python script is skipped, a C# one stays unknown
    same(`${label} with scripts off: status`, o.status, "skipped");
    return;
  }
  same(`${label}: status`, o.status, row.status ?? "ok");
  if (row.message) same(`${label}: message`, o.messages.some((m: string) => m.includes(row.message!)), true);
  if (row.check) {
    row.check(o);
    return;
  }
  row.outs.forEach((want, q) => {
    const got = (o.outputs[q]?.branches ?? []).map((br: any) => [br.path, br.values]);
    same(`${label}: output ${q}`, got, want);
  });
});

if (failures.length) {
  console.log(failures.join("\n"));
  assert.fail(`${failures.length} of ${count} assertions failed`);
}
assert.ok(count >= 220, `only ${count} assertions`);
console.log(`Grasshopper components: ok (${count} assertions, ${rows.length} rows)`);
