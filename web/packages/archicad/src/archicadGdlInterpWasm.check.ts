// Checks archicad.wasm's GDL interpreter (rust/src/gdl/interp.rs, operation 320) against the TypeScript run (gdl/interp.ts), to the
// bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadGdlInterpWasm.check.ts </dev/null
// The cases: every script the interpreter checks write (the parse("…") literals of gdl/interp.check.ts and gdl/parser.check.ts);
// every master, parameter, 2D and 3D script of every library part in the public projects (ARCHICAD_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/pln, recursively; never committed), run with the part's PARD defaults and its project's
// macros; and seeded made-up scripts (nested loops, endless loops, GOSUB without RETURN, deep CALL recursion, huge DIMs,
// dictionaries, every operator on every value kind, NaN and infinities, strings with non-ASCII and lone surrogates). Each case
// the TypeScript runs is run by the module too; the ones the module hands over are counted by reason. GDL_STRIDE widens the
// public and made-up sets (every Nth case); GDL_MADE sets the made-up count.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { parse } from "./gdl/parser.ts";
import { run, type MacroPart } from "./gdl/interp.ts";
// The TypeScript side has every command the editor has (commands.ts): the module runs the 2D ones (prims2d.ts) and hands
// the rest over, so the reference must know them too, or a 2D command would read as unknown on the TypeScript side only.
import "./gdl/commands.ts";
import { Space, Model3, Plan2, PartMaterials, defaultState } from "./gdl/runtime.ts";
import { copyValue } from "./gdl/functions.ts";
import { objectsInFile } from "./objects.ts";
import { gsmScript, readLibraryFiles, readGdlParams, type GdlParam } from "./libparts.ts";
import { wasm } from "./wasm.ts";

const WASM_BYTES = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(WASM_BYTES);
if (!wasm.inUse()) throw new Error("archicad.wasm did not start");

const STRIDE = Math.max(1, Number(process.env.GDL_STRIDE ?? 1));
const MADE = Number(process.env.GDL_MADE ?? 3000);
const PUBLIC_BUDGET = 2_000_000;
let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- cases -------------------------------------------------------------------------------------------

type Kind = "master" | "2d" | "3d" | "parameter";
interface MacroIn {
  master: string | null;
  script2d: string | null;
  script3d: string | null;
  params: [string, unknown][];
}
interface Case {
  label: string;
  text: string;
  kind: Kind;
  vars: [string, unknown][];
  globals: [string, unknown][];
  macros: Map<string, MacroIn>;
  requests: unknown[];
  attributes: unknown[];
  budget: number;
}

const counts = { compared: 0, finished: 0, handed: 0, skipped: 0, refused: 0 };
const handedBy = new Map<string, number>();
let firstDiff = "";
const finished: { input: unknown; c: Case; macros: Map<string, MacroIn> }[] = [];

/** The parsed macros of a case, for the TypeScript run (exact names; the same table the module gets). */
function macroParts(macros: Map<string, MacroIn>): Map<string, MacroPart> {
  const out = new Map<string, MacroPart>();
  const tryParse = (t: string | null) => {
    if (t === null) return null;
    try {
      return parse(t);
    } catch {
      return null;
    }
  };
  for (const [name, m] of macros) {
    out.set(name, { name, master: tryParse(m.master), script2d: tryParse(m.script2d), script3d: tryParse(m.script3d), params: m.params.map(([n, v]) => ({ name: n, value: copyValue(v as never) })) });
  }
  return out;
}

/** The macros a case can reach: those named in its text, and in the macros it reaches (names are quoted in CALL). */
function reachable(text: string, all: Map<string, MacroIn>): Map<string, MacroIn> {
  const quoted = (s: string) => [...s.matchAll(/"([^"]*)"/g)].map((m) => m[1].toLowerCase().replace(/\.gsm$/, ""));
  const byBase = new Map<string, string>();
  for (const k of all.keys()) byBase.set(k.toLowerCase().replace(/\.gsm$/, ""), k);
  const keep = new Map<string, MacroIn>();
  const queue = quoted(text);
  const seen = new Set<string>();
  while (queue.length) {
    const n = queue.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    const key = byBase.get(n);
    if (key === undefined) continue;
    const m = all.get(key)!;
    keep.set(key, m);
    for (const t of [m.master, m.script2d, m.script3d]) if (t) queue.push(...quoted(t));
  }
  return keep;
}

/** What the module's input carries for a case (plain data; Maps cross as Maps). */
function wasmInput(c: Case, macros: Map<string, MacroIn>): unknown {
  return {
    text: c.text,
    script: c.kind,
    vars: new Map(structuredClone(c.vars)),
    globals: new Map(structuredClone(c.globals)),
    macros: new Map([...macros].map(([k, m]) => [k, structuredClone(m)])),
    requests: structuredClone(c.requests),
    attributes: structuredClone(c.attributes),
    budget: c.budget,
  };
}

/** The TypeScript's run of a case, in the same shape the module answers with. */
function tsRun(c: Case, parts: Map<string, MacroPart>): unknown | null {
  let prog;
  try {
    prog = parse(c.text);
  } catch {
    return null;
  }
  const vars = new Map<string, unknown>(structuredClone(c.vars));
  const globals = new Map<string, unknown>(structuredClone(c.globals));
  const requests = new Map<string, { value: number | null; outs: (unknown | null)[] }>();
  for (const r of structuredClone(c.requests) as [string, number | null, (unknown | null)[]][]) requests.set(r[0], { value: r[1], outs: r[2] });
  const attrs = (structuredClone(c.attributes) as [string, string, number][]).map(([k, n, i]) => [k, n, i] as const);
  const space = new Space();
  const model = new Model3(space);
  const plan = new Plan2(space);
  const state = defaultState();
  const buffer: unknown[] = [];
  const warnings = new Map<string, number>();
  const materials = new PartMaterials();
  const res = run(prog, {
    script: c.kind as never,
    vars: vars as never,
    globals: globals as never,
    space,
    model,
    plan,
    state,
    buffer: buffer as never,
    warnings,
    materials,
    budget: { left: c.budget },
    macro: (name: string) => parts.get(name) ?? null,
    attributeIndex: (kind: string, name: string) => {
      for (const [k, n, i] of attrs) if (k === kind && n === name) return i;
      return 0;
    },
    request: ((name: string, _arg: unknown, outs: (v: readonly unknown[]) => void) => {
      const r = requests.get(name);
      if (!r || r.value === null) return null;
      outs(r.outs.map((x) => (x === null ? undefined : x)) as unknown[]);
      return r.value;
    }) as never,
  } as never);
  const sp = space as unknown as { stack: number[][]; products: number[][]; base: number };
  const mt = materials as unknown as { list: { rgb: number[]; transparency: number; textured: boolean; cutOut: boolean }[]; names: Map<string, number>; textures: Map<string, { index: number; mask: number }>; masks: number[] };
  const byName = (a: [string, unknown], b: [string, unknown]) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return {
    returned: res.returned,
    vars: new Map(vars),
    space: { base: sp.base, stack: sp.stack.map((m) => [...m]), products: sp.products.map((m) => [...m]) },
    state: {
      pen: state.pen,
      material: state.material,
      lineType: state.lineType,
      fill: state.fill,
      resol: state.resol,
      toler: state.toler,
      radius: state.radius ? [state.radius.min, state.radius.max] : null,
      model: state.model,
      shadow: state.shadow,
      style: state.style,
    },
    buffer,
    materials: {
      list: mt.list.map((d) => ({ rgb: [...d.rgb], transparency: d.transparency, textured: d.textured, cutOut: d.cutOut })),
      names: [...mt.names].sort(byName),
      textures: [...mt.textures].map(([k, v]) => [k, v.index, v.mask] as [string, number, number]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
      masks: [...mt.masks],
    },
    warnings,
    bodies: model.out,
    wires: model.wires,
    plan: plan.out,
  };
}

// ---- running a set of cases ----------------------------------------------------------------------

async function batch(cases: { c: Case; macros: Map<string, MacroIn> }[], group: string): Promise<void> {
  for (const { c, macros } of cases) {
    const parts = macroParts(macros);
    const want = tsRun(c, parts);
    if (want === null) {
      counts.refused++;
      continue;
    }
    const input = wasmInput(c, macros);
    counts.compared++;
    let got: unknown;
    try {
      got = wasm.strict(320, input);
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        counts.handed++;
        const why = e.message.slice(0, 60);
        handedBy.set(why, (handedBy.get(why) ?? 0) + 1);
        continue;
      }
      if (e instanceof Error && e.message.includes("unpaired surrogate")) {
        counts.handed++;
        handedBy.set("lone surrogate", (handedBy.get("lone surrogate") ?? 0) + 1);
        continue;
      }
      if (e instanceof WebAssembly.RuntimeError) {
        await wasm.use(WASM_BYTES);
        if (!firstDiff) firstDiff = `${group} ${c.label}: trap`;
        console.log(`trap in ${group} ${c.label}`);
        failures++;
        continue;
      }
      throw e;
    }
    counts.finished++;
    finished.push({ input, c, macros });
    const d = differ(got, want);
    if (d) {
      if (!firstDiff) firstDiff = `${group} ${c.label}: ${d}`;
      failures++;
    }
  }
}

// ---- the interpreter's own check scripts: the parse("…") literals of gdl/interp.check.ts and gdl/parser.check.ts ----

const literalTexts: string[] = [];
for (const file of ["gdl/interp.check.ts", "gdl/parser.check.ts"]) {
  const src = readFileSync(new URL(file, import.meta.url), "utf8");
  for (const m of src.matchAll(/parse\(\s*(`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/g)) {
    try {
      const v = new Function(`return ${m[1]}`)();
      if (typeof v === "string") literalTexts.push(v);
    } catch {
      /* not a plain literal */
    }
  }
}
// unknown command names (interp.ts's cmd branch): an unregistered name is counted and skipped, a UI_ or DEFINE name silently; a
// name the TypeScript registers with a {n} suffix runs; the run goes on after each
literalTexts.push(
  "FROBNICATE 1, 2\nADD 1, 0, 0",
  "UI_BUTTON 1\nADD 2, 0, 0",
  "DEFINE FOO 1\nADD 3, 0, 0",
  "FROBNICATE{3} 1\nADD 4, 0, 0",
  "VALUES{2} 1, 2\nFROB{2} 5\nADD 6, 0, 0",
);
console.log(`${literalTexts.length} script literals in the interpreter's checks`);

const EMPTY_MACROS = new Map<string, MacroIn>();
const checkCases: { c: Case; macros: Map<string, MacroIn> }[] = [];
for (const [i, text] of literalTexts.entries()) {
  for (const kind of ["3d", "master"] as Kind[]) {
    checkCases.push({ c: { label: `check ${i} ${kind}`, text, kind, vars: [], globals: [], macros: EMPTY_MACROS, requests: [], attributes: [], budget: 200_000 }, macros: EMPTY_MACROS });
  }
}

// calls by position, a comma after the name or none, past the parameters Archicad gives every part; more values than parameters
{
  const macros = new Map<string, MacroIn>([["Cab", { master: null, script2d: null, script3d: "END a, b, ZZYZX, AC_show2DHotspotsIn3D, ac_bottomlevel, ac_toplevel, c, d\n", params: [["A", 1], ["B", 2], ["ZZYZX", 3], ["AC_show2DHotspotsIn3D", 4], ["ac_bottomlevel", 5], ["ac_toplevel", 6], ["C", 7], ["D", "x"]] }]]);
  for (const [i, call] of ['"Cab" 10, 20, 30', '"Cab", 10, 20', '"Cab" 1, 2, 3, 4, 5, 6', '"Cab", PARAMETERS c = 4', '"Cab" "a", q[1], -3'].entries()) {
    const text = `DIM q[2]\nCALL ${call} RETURNED_PARAMETERS r1, r2, r3, r4, r5, r6, r7, r8\nEND r1, r2, r3, r4, r5, r6, r7, r8\n`;
    checkCases.push({ c: { label: `by position ${i}`, text, kind: "3d", vars: [], globals: [], macros, requests: [], attributes: [], budget: 200_000 }, macros });
  }
}

// ---- the public projects: every script of every library part, with its PARD defaults and its project's macros -------

const roots = process.env.ARCHICAD_SAMPLES ? [process.env.ARCHICAD_SAMPLES] : [join(homedir(), "Desktop/openvwx-scratch/version-samples/pln")];

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln|tpl)$/i.test(name)) out.push(p);
  }
  return out.sort();
}

/** A parameter's value as the host gives it a variable (host.ts's placedValue): a number or string as it is, an array with its dims. */
function pardValue(p: GdlParam): unknown {
  const v = p.value;
  if (typeof v === "number" || typeof v === "string") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null) return 0;
  const data = (v as readonly (number | string | boolean)[]).map((x) => (typeof x === "boolean" ? (x ? 1 : 0) : x));
  return { kind: "array", rows: p.dims ? p.dims[0] : data.length, cols: p.dims ? p.dims[1] : 0, data, dynamic: false };
}

const publicCases: { c: Case; macros: Map<string, MacroIn> }[] = [];
let projects = 0;
for (const path of roots.flatMap(filesUnder)) {
  const objects = objectsInFile(readFileSync(path), null);
  const files = readLibraryFiles(objects).files.filter((f) => f.gsm);
  if (!files.length) continue;
  projects++;
  // every library part's macro (host.ts's scriptsOf: a section with the master in front of it, or alone)
  const all = new Map<string, MacroIn>();
  for (const f of files) {
    const gsm = f.gsm!;
    const master = gsmScript(f.bytes, gsm, "1DSC");
    const withMaster = (section: string): string | null => {
      const own = gsmScript(f.bytes, gsm, section);
      return own === null ? null : master === null ? own : `${master}\n${own}`;
    };
    let params: [string, unknown][] = [];
    try {
      params = readGdlParams(f.bytes).map((p) => [p.name.toUpperCase(), pardValue(p)]);
    } catch {
      params = [];
    }
    const name = f.fileName.replace(/\.gsm$/i, "");
    all.set(name, { master, script2d: withMaster("2DSC"), script3d: withMaster("3DSC"), params });
  }
  for (const f of files) {
    const gsm = f.gsm!;
    const name = f.fileName.replace(/\.gsm$/i, "");
    const master = gsmScript(f.bytes, gsm, "1DSC");
    const param = gsmScript(f.bytes, gsm, "PRSC");
    const mine = all.get(name)!;
    let vars: [string, unknown][] = [];
    try {
      vars = readGdlParams(f.bytes).map((p) => [p.name.toUpperCase(), pardValue(p)]);
    } catch {
      vars = [];
    }
    // the 2D and 3D runs are the part's script with its master in front (host.ts: scripts.script3d ?? scripts.master)
    const runs: [Kind, string | null][] = [
      ["master", master],
      ["parameter", param],
      ["3d", mine.script3d ?? master],
      ["2d", mine.script2d ?? master],
    ];
    for (const [kind, text] of runs) {
      if (text === null || text.length === 0) continue;
      const context = kind === "3d" ? 3 : 2;
      const c: Case = {
        label: `${path.split("/").pop()} ${f.fileName} ${kind}`,
        text,
        kind,
        vars,
        globals: [
          ["GLOB_CONTEXT", context],
          ["GLOB_SCRIPT_TYPE", context === 3 ? 3 : 2],
        ],
        macros: new Map(),
        requests: [],
        attributes: [],
        budget: PUBLIC_BUDGET,
      };
      publicCases.push({ c, macros: reachable(c.text, all) });
    }
  }
}
console.log(`${publicCases.length} public scripts in ${projects} projects (stride ${STRIDE})`);

// ---- made-up scripts from a seed -------------------------------------------------------------------------

let seed = 4242;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];

const NUM_TEXT = ["0", "1", "2", "-1", "3.5", "0.1", "1E9", "2.5", "10", "1E300*1E300", "1E300*1E300-1E300*1E300", "-1E300*1E300", "1E-9", "0.5", "-0", "360"];
const STR_TEXT = ['"abc"', '""', '"ÀÉÎ"', '"ßtraße"', '"😀x"', '"\\uD800"', '"12"', '"1e3"', '"x y"', '"%d"', '"İ"', '"ΣΑΣ"'];
const VARS = ["A", "B", "C", "D", "X", "Y", "NSP", "PI", "NTR()", "GLOB_CONTEXT", "P1", "ARR[1]", "ARR[2]", "M[1,2]", "DD.K", "DD.K.J"];
const OPS = ["+", "-", "*", "/", "^", "MOD", "=", "<>", "<", ">", "<=", ">=", "AND", "OR", "EXOR"];
const FNS = ["ABS", "STR", "MIN", "MAX", "SIN", "COS", "SQR", "INT", "ATN", "FOO", "LEN", "CHR", "NSP", "NTR", "STR", "LIBRARYGLOBAL"];
const CMDS = ["ADD 1,2,3", "ADDX 2", "ADDZ 1", "ROT 90,0,0,1", "ROTX 45", "MUL 2,3,4", "MULY 2", "XFORM 1,0,0,0,0,1,0,0,0,0,1,0", "DEL 1", "DEL TOP", "PEN 3", "MATERIAL 2", "MATERIAL \"wood\"", "PUT 1,2,\"x\"", "RESOL 8", "TOLER 0.5", "RADIUS 1,2", "MODEL SOLID", "MODEL WIRE", "SHADOW OFF", "PRINT 1", "HOTSPOT 1,2", "DEFINE MATERIAL \"m\", 0, 1, 0, 0", "DEFINE TEXTURE \"t\", \"p\", 1, 1, 1", "BUILDING_MATERIAL \"brick\"", "UI_DIALOG 1", "DEFINE STYLE \"s\"", "BRICK 1,1,1", "SPHERE 1", "PEN \"blue\""];

function expr(d: number): string {
  const k = int(d > 2 ? 3 : 9);
  if (k === 0) return pick(NUM_TEXT);
  if (k === 1) return pick(STR_TEXT);
  if (k === 2) return pick(VARS);
  if (k === 3) return `${expr(d + 1)} ${pick(OPS)} ${expr(d + 1)}`;
  if (k === 4) return `${pick(["-", "NOT "])}${expr(d + 1)}`;
  if (k === 5) return `${pick(FNS)}(${expr(d + 1)}${rand() < 0.4 ? `, ${expr(d + 1)}` : ""})`;
  if (k === 6) return `(${expr(d + 1)})`;
  return `${pick(["ARR", "M", "DD"])}[${expr(d + 1)}]`;
}

function stmt(d: number, labels: string[]): string[] {
  const k = int(d > 2 ? 6 : 20);
  const v = pick(["A", "B", "C", "X", "Y", "D", "P1"]);
  switch (k) {
    case 0:
      return [`${v} = ${expr(0)}`];
    case 1:
      return [`ARR[${int(6)}] = ${expr(0)}`];
    case 2:
      return [`M[${int(4)}, ${int(4)}] = ${expr(0)}`];
    case 3:
      return [`DD.K${rand() < 0.5 ? `.J` : ""} = ${expr(0)}`];
    case 4:
      return [pick(CMDS)];
    case 5:
      return [`END ${expr(0)}`];
    case 6:
      return [`IF ${expr(1)} THEN`, ...block(d + 1, labels), "ENDIF"];
    case 7:
      return [`FOR I = 1 TO ${pick(["3", "0", "2.5", "1E300*1E300"])}${rand() < 0.3 ? " STEP -1" : ""}`, ...block(d + 1, labels), "NEXT I"];
    case 8:
      return [`FOR J = 1 TO 3`, `FOR K = 1 TO 2`, ...block(d + 1, labels), "NEXT K", "NEXT J"];
    case 9:
      return [`GOSUB "${pick(labels)}"`];
    case 10:
      return [`RETURN`];
    case 11:
      return [`GOTO "${pick(labels)}"`];
    case 12:
      return [`"${pick(labels)}":`];
    case 13:
      return [`CALL "${pick(["M1", "REC", "M2", "missing", "m1.gsm"])}"${rand() < 0.5 ? ` PARAMETERS P1 = ${expr(1)}` : ""}${rand() < 0.3 ? " RETURNED_PARAMETERS A" : ""}`];
    case 14:
      return [`DIM ARR[${pick(["3", "0", "5", "2, 3", "1E300*1E300-1E300*1E300", "1200, 1200", "3000, 3000", "4"])}]`];
    case 15:
      return [`DICT DD`];
    case 16:
      return [`PARAMETERS P2 = ${expr(1)}`];
    case 17:
      return [`${v} = ${expr(1)}`, `ARR[${expr(1)}] = ${expr(1)}`];
    case 18:
      return [`DIM M[2, ${pick(["2", "0", "1E300*1E300-1E300*1E300"])}]`];
    default:
      return [`${v} = ${pick(STR_TEXT)} + ${expr(1)}`];
  }
}

function block(d: number, labels: string[]): string[] {
  const n = 1 + int(3);
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(...stmt(d, labels));
  return out;
}

function madeUpText(): string {
  const labels = ["L1", "L2", "L3"];
  const lines: string[] = [];
  const n = 2 + int(8);
  for (let i = 0; i < n; i++) lines.push(...stmt(0, labels));
  if (rand() < 0.7) lines.push(`END ${expr(0)}`);
  return lines.join("\n") + "\n";
}

// the accidents the TypeScript now refuses or charges (interp.ts): a NaN index or size, work the budget pays for (zeros made by
// DIM, elements copied, text built), and values nested to the copy's limit (100 levels, MAX_VALUE_DEPTH; a run past it is handed over)
const NAN = "1E300*1E300-1E300*1E300";
const FIXES: [string, string, number][] = [
  ["nan index write", `DIM A[2]\nA[${NAN}] = 5\nEND A[1], A[2]\n`, 20000],
  ["nan index dynamic", `DIM D[]\nD[${NAN}] = 5\nEND D[1], VARDIM1(D)\n`, 20000],
  ["nan index 2d", `DIM M[2, 2]\nM[${NAN}, 1] = 3\nM[1, ${NAN}] = 4\nEND M[1, 1], M[2, 2]\n`, 20000],
  ["nan index writes repeated", `FOR I = 1 TO 5\nA[${NAN}] = I\nNEXT I\nEND 0\n`, 20000],
  ["nan dim", `DIM Q[${NAN}]\nQ[1] = 2\nEND Q[1], VARDIM1(Q)\n`, 20000],
  ["nan dim 2d", `DIM R[2, ${NAN}]\nEND R[1, 1], VARDIM2(R)\n`, 20000],
  ["dim charged", "FOR I = 1 TO 100\nDIM X[100000]\nNEXT I\nEND I\n", 300000],
  ["copy charged", "DIM A[50000]\nFOR I = 1 TO 100\nB = A\nNEXT I\nEND 0\n", 300000],
  ["text charged", 'S = "AB"\nFOR I = 1 TO 40\nS = S + S\nNEXT I\nEND 0\n', 300000],
  ["elements grown charged", "DIM G[]\nFOR I = 1 TO 50\nG[I * 2000] = I\nNEXT I\nEND VARDIM1(G)\n", 300000],
  ["nested 99", "DIM X[1]\nFOR I = 1 TO 99\nX[1] = X\nNEXT I\nEND 1\n", 2000000],
  ["nested 100", "DIM X[1]\nFOR I = 1 TO 100\nX[1] = X\nNEXT I\nEND 1\n", 2000000],
  ["nested 101", "DIM X[1]\nFOR I = 1 TO 101\nX[1] = X\nNEXT I\nEND 1\n", 2000000],
];
for (const [label, text, budget] of FIXES) {
  for (const kind of ["master", "3d"] as Kind[]) {
    checkCases.push({ c: { label: `fix ${label} ${kind}`, text, kind, vars: [], globals: [], macros: EMPTY_MACROS, requests: [], attributes: [], budget }, macros: EMPTY_MACROS });
  }
}

const MADE_MACROS = new Map<string, MacroIn>([
  ["M1", { master: "A = P1 + 1\nEND A\n", script2d: null, script3d: null, params: [["P1", 2]] }],
  ["REC", { master: 'A = A + 1\nCALL "REC"\nEND NSP\n', script2d: null, script3d: null, params: [["P1", 0]] }],
  ["M2", { master: "DIM Z[3]\nPUT 5, 6\nPUT USE(2), Z\nEND GET(1), NSP\n", script2d: null, script3d: 'DEFINE MATERIAL "mm", 0, 0.5, 0.2, 0.1\nMATERIAL 2\nEND NSP\n', params: [] }],
]);

const madeCases: { c: Case; macros: Map<string, MacroIn> }[] = [];
for (let i = 0; i < MADE; i++) {
  const text = madeUpText();
  const kind = pick(["master", "2d", "3d", "parameter"] as Kind[]);
  const c: Case = {
    label: `made ${i} ${kind}`,
    text,
    kind,
    vars: rand() < 0.5 ? [["A", pick(NUM_TEXT.map((x) => Number(x) || 0))], ["ARR", { kind: "array", rows: 2, cols: 0, data: [1, "b"], dynamic: true }], ["DD", { kind: "dict", map: new Map([["K", 4]]) }]] : [["X", "7"]],
    globals: [["GLOB_CONTEXT", 3], ["GLOB_SCRIPT_TYPE", 3]],
    macros: MADE_MACROS,
    requests: [["NAME_OF_MAIN", 1, [null]], ["ANYTHING", null, []], ["ONE", 2, [9, null]]],
    attributes: [["material", "wood", 5], ["pen", "blue", 3], ["texture", "t", 2]],
    budget: 20_000,
  };
  madeCases.push({ c, macros: reachable(text, MADE_MACROS) });
}

// ---- go ------------------------------------------------------------------------------------------------

const all = [
  ...checkCases,
  ...publicCases.filter((_, i) => i % STRIDE === 0),
  ...madeCases.filter((_, i) => i % STRIDE === 0),
];
const t0 = performance.now();
await batch(all, "scripts");
console.log(`compared ${counts.compared}: ${counts.finished} finished in the module, ${counts.handed} handed to the TypeScript; ${counts.refused} refused by the TypeScript too (parse errors)`);
for (const [why, n] of [...handedBy].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  handed ${n} ${why}`);
console.log(`batch took ${Math.round(performance.now() - t0)} ms`);
check(firstDiff === "", `every finished run agrees with the TypeScript${firstDiff ? `: first difference ${firstDiff.slice(0, 400)}` : ""}`);

// ---- timing: the runs that finish in the module, warm -------------------------------------------------------

const timed = finished.slice(0, 1500);
let tsMs = Infinity;
let wasmMs = Infinity;
for (let rep = 0; rep < 2; rep++) {
  let t = performance.now();
  for (const { c, macros } of timed) tsRun(c, macroParts(macros));
  tsMs = Math.min(tsMs, performance.now() - t);
  t = performance.now();
  for (const { input } of timed) wasm.strict(320, input);
  wasmMs = Math.min(wasmMs, performance.now() - t);
}
console.log(`timing over ${timed.length} runs that finish in the module (warm, best of 2, macro parsing included on the TypeScript side): TypeScript ${tsMs.toFixed(0)} ms, module ${wasmMs.toFixed(0)} ms`);

console.log(failures ? `${failures} FAILED` : "all passed");
if (failures) process.exit(1);
