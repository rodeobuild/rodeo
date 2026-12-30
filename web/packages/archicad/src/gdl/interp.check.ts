// Checks the GDL interpreter (./interp.ts, ./functions.ts) on hand-built programs and on real text:
// arithmetic and precedence, strings and STR formats, static, dynamic and two-dimensional arrays,
// copies, dictionaries, FOR with real and negative steps and early GOTO, nested GOSUB, CALL with
// ALL, named, positional and RETURNED_PARAMETERS through a fake macro resolver, the coordinate stack
// (ADD, ROTZ, ADDX), DEL and DEL TOP inside a macro not touching the caller's stack, an endless loop
// stopped by the budget, and an unknown command counted rather than thrown. Scripts written as text
// go through parse() from ./parser.ts.
//   npx tsx packages/archicad/src/gdl/interp.check.ts        (from web/)

import type { Access, Expr, Ins, LValue, Program } from "./ast.ts";
import { parse } from "./parser.ts";
import { run, type MacroPart, type RunOptions } from "./interp.ts";
import { randomDraws, seedRandom } from "./functions.ts";
import { defaultState, Model3, Plan2, Space, type Value } from "./runtime.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- building programs by hand -------------------------------------------------------------------

const N = (v: number): Expr => ({ k: "num", v });
const S = (v: string): Expr => ({ k: "str", v });
const L = (name: string, ...path: Access[]): LValue => ({ name, path });
const R = (name: string, ...path: Access[]): Expr => ({ k: "ref", ref: L(name, ...path) });
const I = (idx: Expr[]): Access => ({ idx });
const K = (key: string): Access => ({ key });
const B = (op: Extract<Expr, { k: "bin" }>["op"], a: Expr, b: Expr): Expr => ({ k: "bin", op, a, b });
const F = (name: string, ...args: Expr[]): Expr => ({ k: "fn", name, args });
/** an instruction; `line` is not checked here, so it is 0 */
const ins = (x: Record<string, unknown>): Ins => ({ ...x, line: 0 }) as unknown as Ins;
const set = (name: string, value: Expr, ...path: Access[]): Ins => ins({ op: "assign", target: L(name, ...path), value });
const cmd = (name: string, ...args: Expr[]): Ins => ins({ op: "cmd", name, args });
const end = (...values: Expr[]): Ins => ins({ op: "end", values });
const prog = (list: Ins[], labels: [string, number][] = []): Program => ({ ins: list, labels: new Map(labels) });

// ---- running ------------------------------------------------------------------------------------

interface Harness {
  space: Space;
  model: Model3;
  plan: Plan2;
  state: ReturnType<typeof defaultState>;
  buffer: Value[];
  vars: Map<string, Value>;
  warnings: Map<string, number>;
}

function harness(vars: [string, Value][] = []): Harness {
  const space = new Space();
  return {
    space,
    model: new Model3(space),
    plan: new Plan2(space),
    state: defaultState(),
    buffer: [],
    vars: new Map(vars),
    warnings: new Map(),
  };
}

function runWith(h: Harness, p: Program, extra: Partial<RunOptions> = {}): { returned: Value[] } {
  return run(p, {
    script: "3d",
    vars: h.vars,
    globals: new Map(),
    space: h.space,
    model: h.model,
    plan: h.plan,
    state: h.state,
    buffer: h.buffer,
    warnings: h.warnings,
    ...extra,
  });
}

const get = (h: Harness, name: string): Value | undefined => h.vars.get(name.toUpperCase());
const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;

// ---- arithmetic, precedence, strings, STR --------------------------------------------------------

{
  const h = harness();
  // x = 2 + 3 * 4 (14); y = (2 + 3) * 4 (20); z = 2 ^ 3 ^ 2 is the parser's; here 2^3 (8); m = 7 MOD 3 (1)
  runWith(h, prog([set("X", B("+", N(2), B("*", N(3), N(4)))), set("Y", B("*", B("+", N(2), N(3)), N(4))), set("P", B("^", N(2), N(3))), set("M", B("MOD", N(7), N(3)))]));
  check(get(h, "X") === 14 && get(h, "Y") === 20, `precedence: 2+3*4=${get(h, "X")}, (2+3)*4=${get(h, "Y")}`);
  check(get(h, "P") === 8 && get(h, "M") === 1, `power ${get(h, "P")}, MOD ${get(h, "M")}`);
}
{
  const h = harness();
  runWith(h, prog([set("S", B("+", S("ab"), S("cd"))), set("C", B("<", S("abc"), S("abd"))), set("E", B("=", N(0.1 + 0.2), N(0.3))), set("NE", B("<>", N(1), N(2)))]));
  check(get(h, "S") === "abcd" && get(h, "C") === 1, `string join ${get(h, "S")}, string compare ${get(h, "C")}`);
  check(get(h, "E") === 1 && get(h, "NE") === 1, "reals equal within the tolerance; 1 <> 2 is true");
}
{
  const h = harness();
  runWith(h, prog([
    set("A", F("STR", S("%.2"), N(3.14159))),
    set("B", F("STR", N(3.14159), N(8), N(2))),
    set("C", F("STR", S("%0.3"), N(2))),
    set("D", F("STR", N(2.5))),
    set("E", F("STRSTR", S("Hello World"), S("WORLD"), N(1))),
    set("F", F("STRSTR", S("Hello World"), S("WORLD"))),
    set("G", F("STRSUB", S("abcdef"), N(2), N(3))),
    set("H", F("STRLEN", S("abcd"))),
    set("LOC", F("_", S("Frame"))),
  ]));
  check(get(h, "A") === "3.14", `STR("%.2", pi) is ${JSON.stringify(get(h, "A"))}`);
  check(get(h, "B") === "    3.14", `STR(pi, 8, 2) is ${JSON.stringify(get(h, "B"))}`);
  check(get(h, "C") === "2.000", `STR("%0.3", 2) is ${JSON.stringify(get(h, "C"))}`);
  check(get(h, "D") === "2.5", `STR(2.5) is ${JSON.stringify(get(h, "D"))}`);
  check(get(h, "E") === 7 && get(h, "F") === 0, `STRSTR case-insensitive ${get(h, "E")}, case-sensitive ${get(h, "F")}`);
  check(get(h, "G") === "bcd" && get(h, "H") === 4, `STRSUB ${get(h, "G")}, STRLEN ${get(h, "H")}`);
  check(get(h, "LOC") === "Frame", `_("text") is the text (${get(h, "LOC")})`);
}

// ---- functions ----------------------------------------------------------------------------------

{
  const h = harness();
  runWith(h, prog([
    set("A", F("ATN", N(1))),
    set("B", F("ASN", N(1))),
    set("C", F("INT", N(-1.23))),
    set("D", F("MIN", N(3), N(1), N(2))),
    set("E", F("BITTEST", N(5), N(0))),
    set("G", F("BITSET", N(0), N(2))),
    set("H", F("PI")),
  ]));
  check(near(get(h, "A") as number, 45) && near(get(h, "B") as number, 90), `ATN(1) ${get(h, "A")}, ASN(1) ${get(h, "B")} (degrees)`);
  check(get(h, "C") === -2, `INT(-1.23) is ${get(h, "C")}`);
  check(get(h, "D") === 1 && get(h, "E") === 1 && get(h, "G") === 4, `MIN ${get(h, "D")}, BITTEST ${get(h, "E")}, BITSET ${get(h, "G")}`);
}

// ---- arrays -------------------------------------------------------------------------------------

{
  const h = harness();
  runWith(h, prog([
    ins({ op: "dim", items: [{ name: "a", dims: [N(3)] }, { name: "d", dims: [] }, { name: "b", dims: [N(2), N(3)] }] }),
    set("a", N(5), I([N(2)])),
    set("x", R("a", I([N(2)]))),
    set("y", R("a", I([N(4)]))),
    set("b", N(7), I([N(2)]), I([N(3)])),
    set("z", R("b", I([N(2), N(3)]))),
    set("d", N(1), I([N(5)])),
    set("n", F("VARDIM1", R("d"))),
    set("c", R("a")),
    set("c", N(9), I([N(2)])),
    set("keep", R("a", I([N(2)]))),
  ]));
  check(get(h, "x") === 5 && get(h, "y") === 0, `static array a[2]=${get(h, "x")}, a[4] past the end=${get(h, "y")}`);
  check(get(h, "z") === 7, `two-dimensional b[2][3] and b[2,3] both read ${get(h, "z")}`);
  check(get(h, "n") === 5, `dynamic array grew to 5 on write to d[5] (VARDIM1=${get(h, "n")})`);
  check(get(h, "keep") === 5, "a whole-array copy does not share storage with its source");
}
{
  // A two-dimensional array read as a[i][j] (two brackets) and a[i, j].
  const h = harness();
  runWith(h, prog([
    ins({ op: "dim", items: [{ name: "m", dims: [N(2), N(2)] }] }),
    set("m", N(4), I([N(1)]), I([N(2)])),
    set("p", R("m", I([N(1), N(2)]))),
  ]));
  check(get(h, "p") === 4, `m[1][2] written and read as m[1, 2]: ${get(h, "p")}`);
}

// ---- dictionaries -------------------------------------------------------------------------------

{
  const h = harness();
  runWith(h, prog([
    ins({ op: "dict", names: ["D"] }),
    set("D", N(1), K("X")),
    set("D", N(2), K("A"), K("B")),
    set("D", S("hi"), K("LIST"), I([N(2)]), K("NAME")),
    set("x", R("D", K("X"))),
    set("ab", R("D", K("A"), K("B"))),
    set("name", R("D", K("LIST"), I([N(2)]), K("NAME"))),
    set("E", R("D")),
    set("D", N(9), K("X")),
    set("ex", R("E", K("X"))),
    set("hk", F("HASKEY", R("D"), S("X"))),
  ]));
  check(get(h, "x") === 1 && get(h, "ab") === 2, `dictionary members d.x=${get(h, "x")}, nested d.a.b=${get(h, "ab")}`);
  check(get(h, "name") === "hi", `d.list[2].name = ${get(h, "name")}`);
  check(get(h, "ex") === 1 && get(h, "hk") === 1, "a dictionary assigned to another is copied, not shared");
}

// ---- FOR and control flow -----------------------------------------------------------------------

{
  // FOR i = 0 TO 1 STEP 0.25 runs 5 times; FOR j = 3 TO 1 STEP -1 runs 3 times.
  const body = [set("n", B("+", R("n"), N(1)))];
  const p = prog([
    set("n", N(0)),
    ins({ op: "for", v: L("i"), from: N(0), to: N(1), step: N(0.25), exit: 3 + body.length }),
    ...body,
    ins({ op: "next", loop: 1 }),
    set("m", N(0)),
    ins({ op: "for", v: L("j"), from: N(3), to: N(1), step: N(-1), exit: 8 }),
    set("m", B("+", R("m"), N(1))),
    ins({ op: "next", loop: 5 }),
    end(R("n"), R("m")),
  ]);
  const h = harness();
  const r = runWith(h, p);
  check(get(h, "n") === 5 && get(h, "m") === 3, `FOR with a real step ran ${get(h, "n")} times, negative step ${get(h, "m")} times`);
  check(r.returned.length === 2 && r.returned[0] === 5, "END returns its values");
}
{
  // FOR i = 1 TO 10, GOTO out when i = 3; the loop variable is changed in the body too.
  const p = prog(
    [
      set("hit", N(0)), // 0
      ins({ op: "for", v: L("i"), from: N(1), to: N(10), step: null, exit: 6 }), // 1
      ins({ op: "jumpIfNot", cond: B("=", R("i"), N(3)), to: 4 }), // 2
      ins({ op: "goto", label: S("OUT") }), // 3
      ins({ op: "next", loop: 1 }), // 4
      set("hit", N(99)), // 5 (reached only when the loop ends without GOTO)
      set("hit", N(1)), // 6 OUT
    ],
    [["OUT", 6]],
  );
  const h = harness();
  runWith(h, p);
  check(get(h, "hit") === 1 && get(h, "i") === 3, "GOTO out of a FOR jumps to the labelled instruction with the loop variable where it was");
}
{
  // Nested GOSUB: the inner subroutine returns to the outer one.
  const p = prog(
    [
      set("n", N(0)),
      ins({ op: "gosub", label: N(100) }),
      set("n", B("+", R("n"), N(100))),
      end(),
      ins({ op: "gosub", label: N(200) }), // 4: subroutine 100
      set("n", B("+", R("n"), N(10))),
      ins({ op: "return" }),
      set("n", B("+", R("n"), N(1))), // 7: subroutine 200
      ins({ op: "return" }),
    ],
    [["100", 4], ["200", 7]],
  );
  const h = harness();
  runWith(h, p);
  check(get(h, "n") === 111, `nested GOSUB ran both subroutines and came back: n=${get(h, "n")}`);
}

// ---- CALL and macros ----------------------------------------------------------------------------

/** A fake macro resolver: "LEAF" takes a, b and gives a*10 and b back; "STACK" pushes and pops. */
function resolver(parts: Record<string, MacroPart>): (name: string) => MacroPart | null {
  return (name) => parts[name.replace(/\.gsm$/i, "").toUpperCase()] ?? null;
}

const leaf: MacroPart = {
  name: "LEAF",
  master: prog([end(B("*", R("A"), N(10)), R("B"))]),
  script2d: null,
  script3d: null,
  params: [
    { name: "a", value: 1 },
    { name: "b", value: 2 },
  ],
};
{
  // Defaults only, then positional, then named, then ALL from the caller.
  const h = harness([["A", 7], ["B", 8]]);
  const callOne = ins({ op: "call", macro: S("leaf"), all: false, named: [], positional: [], returned: [L("r1"), L("r2")] });
  runWith(h, prog([callOne]), { macro: resolver({ LEAF: leaf }) });
  check(get(h, "r1") === 10 && get(h, "r2") === 2, `CALL with defaults: returned ${get(h, "r1")}, ${get(h, "r2")}`);

  const pos = ins({ op: "call", macro: S("leaf.gsm"), all: false, named: [], positional: [N(3)], returned: [L("r1"), L("r2")] });
  const named = ins({ op: "call", macro: S("LEAF"), all: false, named: [{ name: "b", value: N(5) }], positional: [], returned: [L("r1"), L("r2")] });
  const all = ins({ op: "call", macro: S("LEAF"), all: true, named: [], positional: [], returned: [L("r1"), L("r2")] });
  const h2 = harness([["A", 7], ["B", 8]]);
  runWith(h2, prog([pos]), { macro: resolver({ LEAF: leaf }) });
  check(get(h2, "r1") === 30 && get(h2, "r2") === 2, `CALL positional (a=3): ${get(h2, "r1")}, ${get(h2, "r2")}`);
  const h3 = harness([["A", 7], ["B", 8]]);
  runWith(h3, prog([named]), { macro: resolver({ LEAF: leaf }) });
  check(get(h3, "r1") === 10 && get(h3, "r2") === 5, `CALL named (b=5): ${get(h3, "r1")}, ${get(h3, "r2")}`);
  const h4 = harness([["A", 7], ["B", 8]]);
  runWith(h4, prog([all]), { macro: resolver({ LEAF: leaf }) });
  check(get(h4, "r1") === 70 && get(h4, "r2") === 8, `CALL ALL takes the caller's A and B: ${get(h4, "r1")}, ${get(h4, "r2")}`);
  check(get(h4, "A") === 7, "the macro's variables do not leak back into the caller");
}
{
  // By position, the values go to the macro's own parameters, past the four Archicad gives every part (a public kitchen's
  // CALL "nmlwal" WAA, WAB, WH1, 3, H to a cabinet whose parameters are A, B, ZZYZX, … C, D, E).
  const params = [["A", 1], ["B", 2], ["ZZYZX", 3], ["AC_show2DHotspotsIn3D", 4], ["ac_bottomlevel", 5], ["ac_toplevel", 6], ["C", 7], ["D", 8]].map(([name, value]) => ({ name: name as string, value: value as number }));
  const h = harness();
  runWith(h, parse('CALL "cab" 10, 20, 30 RETURNED_PARAMETERS a, b, z, h, l, t, c, d\n'), { macro: resolver({ CAB: { name: "CAB", master: null, script2d: null, script3d: parse("END a, b, ZZYZX, AC_show2DHotspotsIn3D, ac_bottomlevel, ac_toplevel, c, d\n"), params } }) });
  const got = ["a", "b", "z", "h", "l", "t", "c", "d"].map((n) => get(h, n)).join();
  check(got === "10,20,3,4,5,6,30,8", `CALL by position passes over the parameters Archicad adds (${got})`);
}
{
  // Unknown macro: counted, and the script goes on.
  const h = harness();
  runWith(h, prog([ins({ op: "call", macro: S("bar"), all: false, named: [], positional: [], returned: [] }), set("after", N(1))]), { macro: resolver({}) });
  check(h.warnings.get("no macro bar") === 1 && get(h, "after") === 1, "an unknown macro is counted as 'no macro bar' and the script goes on");
}
{
  // A macro's DEL TOP and DEL 5 cannot reach the caller's transformation; the caller's ADD survives.
  const pusher: MacroPart = {
    name: "PUSH",
    master: prog([cmd("ADDX", N(5)), cmd("ROTZ", N(90)), cmd("DEL", N(5)), cmd("ADDY", N(2)), cmd("DEL TOP")]),
    script2d: null,
    script3d: null,
    params: [],
  };
  const h = harness();
  runWith(h, prog([cmd("ADD", N(1), N(0), N(0)), ins({ op: "call", macro: S("push"), all: false, named: [], positional: [], returned: [] }), end()]), { macro: resolver({ PUSH: pusher }) });
  check(h.space.ntr() === 1, `after the macro the caller keeps its own transformation (ntr=${h.space.ntr()})`);
  const p = h.space.current;
  check(near(p[3], 1) && near(p[7], 0), `and the origin lands at (${p[3]}, ${p[7]}) after ADD 1,0,0`);
}

// ---- the coordinate stack -----------------------------------------------------------------------

{
  // ADD 1,0,0 then ROTZ 90 then ADDX 1 puts the origin at (1, 1, 0): ADDX moves along the turned x axis of
  // the local frame, which the planner's Space applies before the rotation.
  const h = harness();
  runWith(h, prog([cmd("ADD", N(1), N(0), N(0)), cmd("ROTZ", N(90)), cmd("ADDX", N(1))]));
  const p = h.space.current;
  check(near(p[3], 1) && near(p[7], 1) && near(p[11], 0), `ADD, ROTZ 90, ADDX 1 puts the origin at (${p[3].toFixed(3)}, ${p[7].toFixed(3)}, ${p[11].toFixed(3)})`);
  check(h.space.ntr() === 3, "NTR() counts the three transformations");
}

// ---- budget, unknown commands, state -------------------------------------------------------------

{
  const h = harness();
  const endless = prog([ins({ op: "jump", to: 0 })]);
  runWith(h, endless, { budget: { left: 1000 } });
  check(h.warnings.get("budget") === 1, "an endless loop is stopped by the budget and counted");
}
{
  const h = harness();
  let threw = false;
  try {
    runWith(h, prog([cmd("FROBNICATE", N(1)), set("after", N(2))]));
  } catch {
    threw = true;
  }
  check(!threw && h.warnings.get("unknown command FROBNICATE") === 1 && get(h, "after") === 2, "an unknown command is counted and skipped");
}
{
  // Pen, material by name, RESOL and the drawing state reaching the Runtime.
  const h = harness();
  const names: Record<string, number> = { brick: 42 };
  runWith(h, prog([cmd("PEN", N(7)), cmd("MATERIAL", S("brick")), cmd("RESOL", N(12)), cmd("MODEL", R("SOLID"))]), {
    attributeIndex: (_k, name) => names[name.toLowerCase()] ?? 0,
  });
  check(h.state.pen === 7 && h.state.material === 42 && h.state.resol === 12 && h.state.model === "solid", `state pen ${h.state.pen}, material ${h.state.material}, resol ${h.state.resol}, model ${h.state.model}`);
}
{
  // A macro starts with an empty buffer (it sees only its own PUT 9), and what it leaves comes back
  // after the caller's values.
  const counter: MacroPart = { name: "COUNT", master: parse("PUT 9\nEND NSP\n"), script2d: null, script3d: null, params: [] };
  const p = parse('PUT 1, 2, 3\nCALL "count" PARAMETERS RETURNED_PARAMETERS n\nEND n, NSP, GET(1), GET(3)\n');
  const h = harness();
  const r = runWith(h, p, { macro: resolver({ COUNT: counter }) });
  check(r.returned[0] === 1 && r.returned[1] === 4 && r.returned[2] === 1 && JSON.stringify(r.returned[3]) === JSON.stringify({ kind: "array", rows: 3, cols: 0, data: [2, 3, 9], dynamic: true }), `a macro's buffer starts empty and what it leaves follows the caller's (${JSON.stringify(r.returned)})`);
}
{
  // PUT of USE(n) puts its values one by one: "put use(2), -1, 0" repeats a contour's first point.
  const h = harness();
  const r = runWith(h, parse("PUT 4, 5, 1\nPUT USE(2), -1, 0\nEND NSP, GET(NSP)\n"));
  check(r.returned[0] === 7 && JSON.stringify(r.returned[1]) === JSON.stringify({ kind: "array", rows: 7, cols: 0, data: [4, 5, 1, 4, 5, -1, 0], dynamic: true }), `put use(2) spreads its values (${JSON.stringify(r.returned)})`);
}
{
  // Real text through the parser: a script with a label, a loop and a function.
  const p = parse("n = 0\nFOR i = 1 TO 4\n  n = n + i\nNEXT i\nEND n\n");
  const h = harness();
  const r = runWith(h, p);
  check(r.returned.length === 1 && r.returned[0] === 10, `parsed text: FOR 1..4 sums to ${r.returned[0]}`);
}

// RND: seeded per run, so the same seed draws the same numbers, each within [0, n)
{
  const p = parse("END RND(10), RND(10), RND(10)\n");
  const draw = (seed: string): number[] => {
    seedRandom(seed);
    return runWith(harness(), p).returned as number[];
  };
  const a = draw("part 3d");
  const b = draw("part 3d");
  const c = draw("other 3d");
  check(a.join() === b.join() && a.join() !== c.join() && a.every((x) => x >= 0 && x < 10) && new Set(a).size === 3, `RND repeats for a seed and differs for another (${a.map((x) => x.toFixed(3)).join(", ")})`);
  // a run that draws is told apart from one that doesn't, so the import runs a drawing part per placing
  const before = randomDraws();
  draw("part 3d");
  const drew = randomDraws() - before;
  runWith(harness(), parse("END 1 + 2\n"));
  check(drew === 3 && randomDraws() - before === 3, `RND counts its draws, a run without RND draws none (${drew})`);
}

// HASKEY(dict.key), the one form the public library parts write: whether the dictionary, or an array element in it, has the key
{
  const h = harness();
  runWith(h, parse("DICT d\nd.a = 0\nd.list[2].b = 5\nh1 = HASKEY(d.a)\nh2 = HASKEY(d.nokey)\nh3 = HASKEY(d.list[2])\nh4 = HASKEY(d.list[7])\nh5 = HASKEY(d.list[2].b)\nh6 = HASKEY(d.list[2].c)\nh7 = HASKEY(d.no.deeper)\nEND 0\n"));
  const got = [1, 2, 3, 4, 5, 6, 7].map((i) => get(h, `h${i}`)).join();
  check(got === "1,0,1,0,1,0,0", `HASKEY(d.a) tells a key that is there, at 0 too, from one that isn't (${got})`);
}
// a comparison with a key that isn't there doesn't hold, either way round (a kitchen cabinet's "if d.n < 3 then end" with an empty
// dictionary); a value that is there, a variable never set and an empty array's element count as before
{
  const h = harness();
  runWith(h, parse("DICT d\nd.n = 2\na = 0\nb = 0\nc = 0\ne = 0\nf = 0\nIF d.none < 3 THEN a = 1\nIF 3 > d.none THEN a = 1\nIF d.none = 0 THEN b = 1\nIF d.none <> 1 THEN b = 1\nIF d.n < 3 THEN c = 1\nIF never = 0 THEN e = 1\nDIM z[3]\nIF z[2] = 0 THEN f = 1\ng = d.none + 1\nEND 0\n"));
  const got = ["a", "b", "c", "e", "f", "g"].map((n) => get(h, n)).join();
  check(got === "0,0,1,1,1,1", `a comparison with a key the dictionary lacks doesn't hold (${got})`);
}
// the same in a macro the dictionary is handed to: an empty one draws, one of two edges stops
{
  const macro: MacroPart = { name: "Cabinet", master: null, script2d: null, script3d: parse("IF g.edges < 3 THEN END 1\nIF HASKEY(g.edges) THEN END 2\nEND 3\n"), params: [{ name: "g", value: 0 }] };
  const ends = (text: string): Value | undefined => {
    const h = harness();
    runWith(h, parse(text), { macro: (name) => (name === "Cabinet" ? macro : null) });
    return get(h, "r");
  };
  const got = [ends('DICT q\nCALL "Cabinet" PARAMETERS g = q RETURNED_PARAMETERS r\nEND 0\n'), ends('DICT q\nq.edges = 2\nCALL "Cabinet" PARAMETERS g = q RETURNED_PARAMETERS r\nEND 0\n'), ends('DICT q\nq.edges = 4\nCALL "Cabinet" PARAMETERS g = q RETURNED_PARAMETERS r\nEND 0\n')].join();
  check(got === "3,1,2", `a macro told no edges goes on, one told two stops, one told four finds the key (${got})`);
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures) process.exitCode = 1;
