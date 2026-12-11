// Checks the 2D commands of GDL (rust/src/gdl/prims2d.rs, through operation 320) and the polygon helpers (rust/src/gdl/polygon.rs,
// operations 321 to 323) against the TypeScript (gdl/prims2d.ts, gdl/polygon.ts), to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadGdl2dWasm.check.ts </dev/null
// The 2D cases: every 2D script of every library part in the public projects (ARCHICAD_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/pln, recursively; never committed), with the part's master in front, as host.ts
// runs it; the GDL sources the 2D and interpreter checks write (the exec("…") and parse("…") literals of gdl/*.check.ts), run as
// 2D scripts; and seeded made-up 2D scripts (every 2D command with too few, too many and wrongly typed arguments, every
// POLY2 status and method bit, NaN, infinities, -0, degenerate polygons, text with non-ASCII and lone surrogates). The polygon
// probes (321 contours, 322 signedArea, 323 triangulate) run on seeded made-up points and rings. A command the module doesn't
// have is handed over and counted by command. GDL_STRIDE widens the public and made-up sets; GDL_MADE sets the made-up count.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { parse } from "./gdl/parser.ts";
import { run, type MacroPart } from "./gdl/interp.ts";
// The TypeScript side has every command the editor has (commands.ts), as the module has the 2D ones and hands the rest over.
import "./gdl/commands.ts";
import { Space, Model3, Plan2, PartMaterials, defaultState } from "./gdl/runtime.ts";
import { contours, signedArea, triangulate, type PolyPoint } from "./gdl/polygon.ts";
import { copyValue } from "./gdl/functions.ts";
import { objectsInFile } from "./objects.ts";
import { gsmScript, readLibraryFiles, readGdlParams, type GdlParam } from "./libparts.ts";
import { wasm } from "./wasm.ts";

const WASM_BYTES = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(WASM_BYTES);
if (!wasm.inUse()) throw new Error("archicad.wasm did not start");

const STRIDE = Math.max(1, Number(process.env.GDL_STRIDE ?? 1));
const MADE = Number(process.env.GDL_MADE ?? 1500);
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

/** The 2D commands the module has, and the ones it hands over: the names a case is counted under. */
const COMMANDS_2D = [
  "LINE2", "WALLLINE2", "RECT2", "ARC2", "WALLARC2", "CIRCLE2", "TEXT2", "RICHTEXT2", "POLY2", "POLY2_", "POLY2_A", "POLY2_B",
  "POLY2_B{2}", "POLY2_B{3}", "POLY2_B{5}", "POLY2_B{6}", "WALLBLOCK2", "WALLBLOCK2{2}", "SPLINE2", "SPLINE2A", "WALLHOLE2",
  "FRAGMENT2", "DRAWINDEX", "LINE_PROPERTY", "HOTSPOT2", "HOTLINE2", "HOTARC2", "TEXTBLOCK", "PARAGRAPH", "PARAGRAPH PEN",
  "PARAGRAPH STYLE", "PARAGRAPH MATERIAL", "PARAGRAPH TEXT", "ENDPARAGRAPH", "PICTURE2", "PICTURE2{2}", "LINE_TYPE",
  "SET LINE_TYPE", "FILL", "SET FILL", "STYLE", "SET STYLE", "DEFINE STYLE", "DEFINE STYLE{2}", "PROJECT2", "PROJECT2{3}", "DRAWING3",
];
const counts = { compared: 0, finished: 0, handed: 0, refused: 0 };
const finishedBy = new Map<string, number>();
const handedBy = new Map<string, number>();
const handedWhy = new Map<string, number>();
const commandRe = COMMANDS_2D.map((name) => {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
  return [name, new RegExp(`(^|[^A-Z0-9_{])${esc}(?![A-Z0-9_])`, "i")] as const;
});
/** The 2D commands a script's text names (for the per-command counts). */
function commandsIn(text: string): string[] {
  return commandRe.filter(([, re]) => re.test(text)).map(([name]) => name);
}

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
      if (process.env.GDL_SHOW_REFUSED && counts.refused <= 6) {
        try {
          parse(c.text);
        } catch (e) {
          console.log(`refused ${c.label}: ${(e as Error).message}\n${c.text.split("\n").slice(0, 12).join("\n")}`);
        }
      }
      continue;
    }
    const input = wasmInput(c, macros);
    counts.compared++;
    const named = commandsIn(c.text);
    let got: unknown;
    try {
      got = wasm.strict(320, input);
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        counts.handed++;
        const why = e.message.slice(0, 60);
        handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
        const key = named.length ? named.join(", ") : "(none)";
        handedBy.set(key, (handedBy.get(key) ?? 0) + 1);
        continue;
      }
      if (e instanceof Error && e.message.includes("unpaired surrogate")) {
        counts.handed++;
        handedWhy.set("lone surrogate", (handedWhy.get("lone surrogate") ?? 0) + 1);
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
    for (const name of named) finishedBy.set(name, (finishedBy.get(name) ?? 0) + 1);
    finished.push({ input, c, macros });
    const d = differ(got, want);
    if (d) {
      if (!firstDiff) firstDiff = `${group} ${c.label}: ${d}`;
      failures++;
    }
  }
}

// ---- the 2D sources the checks write: the exec("…") and parse("…") literals of gdl/*.check.ts, run as 2D scripts ----

const literalTexts: string[] = [];
for (const file of ["gdl/prims2d.check.ts", "gdl/interp.check.ts", "gdl/parser.check.ts", "gdl/host.check.ts", "gdl/polygon.check.ts"]) {
  const src = readFileSync(new URL(file, import.meta.url), "utf8");
  for (const m of src.matchAll(/(?:exec|parse)\(\s*(`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/g)) {
    try {
      const v = new Function(`return ${m[1]}`)();
      if (typeof v === "string") literalTexts.push(v);
    } catch {
      /* not a plain literal */
    }
  }
}
console.log(`${literalTexts.length} script literals in the 2D and interpreter checks`);

const EMPTY_MACROS = new Map<string, MacroIn>();
const checkCases: { c: Case; macros: Map<string, MacroIn> }[] = [];
for (const [i, text] of literalTexts.entries()) {
  checkCases.push({ c: { label: `check ${i} 2d`, text, kind: "2d", vars: [], globals: [], macros: EMPTY_MACROS, requests: [], attributes: [], budget: 200_000 }, macros: EMPTY_MACROS });
}

// the degenerate and boundary scripts the brief names, always run: zero-length and degenerate polygons, zero and negative
// sweeps, NaN and infinite and huge counts and radii, every POLY2 method bit, a RESOL past the arc cap, text with non-ASCII
const FIXED_2D: string[] = [
  "POLY2_ 3, 1, 0,0, 0,0, 0,0\nEND 0\n",
  "POLY2_ 4, 7, 0,0,1, 2,0,1, 2,2,1, 0,0,-1\nEND 0\n",
  "POLY2_ 1E300*1E300, 1, 0,0,1, 1,0,1, 1,1,1\nEND 0\n",
  "POLY2_ -2, 6, 0,0,1, 1,0,1, 1,1,1\nEND 0\n",
  "POLY2_B{5} 3, 3, 0, 0, 0, 0,0,1, 1,0,1, 0,1,1\nEND 0\n",
  "POLY2_B{5} 3, 3, 1, 2, 3, 0,0,1, 1,0,1, 1,1,1\nFILL 3\nEND 0\n",
  "POLY2_B{3} 3, 7, 0,0,0,0,0,0,0,0,0, 0,0,1, 1,0,1, 1,1,1\nEND 0\n",
  "POLY2_A 3, 1, 4, 0,0,1, 1,0,1, 1,1,1\nEND 0\n",
  "POLY2_ 5, 1, 0,0,600, 1,0,700, 1,1,800, 2,1,900, 2,2,1000\nEND 0\n",
  "POLY2_ 4, 1, 0,0,2000, 0,0,1, 3,0,3000, 0,4,4000\nEND 0\n",
  "POLY2_ 4, 1, 0,0,-1, 1,0,-1, 1,1,1, 0,1,1\nEND 0\n",
  "POLY2_ 6, 1, 0,0,900, 1,0,4360, 1,1,1, 1,1,-1, 0,0,1, 1E300*1E300,1,1\nEND 0\n",
  "POLY2_ 4, 1, 0,0,1, 2,0,1, 1E300*1E300,1E300*1E300,1, 0,2,1\nEND 0\n",
  "ARC2 0,0,1,0,0\nEND 0\n",
  "ARC2 0,0,1,0,-0\nEND 0\n",
  "ARC2 0,0,1,360,0\nEND 0\n",
  "ARC2 0,0,1,0,-90\nEND 0\n",
  "ARC2 0,0,-0,0,90\nEND 0\n",
  "ARC2 0,0,1E300*1E300,0,90\nEND 0\n",
  "ARC2 0,0,1,1E300*1E300,90\nEND 0\n",
  "CIRCLE2 0,0,1E300*1E300\nEND 0\n",
  "CIRCLE2 0,0,0\nEND 0\n",
  "TOLER 1\nARC2 0,0,1E300*1E300,0,90\nEND 0\n",
  "TOLER 0.001\nCIRCLE2 0,0,1000\nEND 0\n",
  "RADIUS 1, 2\nARC2 0,0,1.5,0,180\nEND 0\n",
  "RESOL 1E300*1E300\nCIRCLE2 0,0,1\nEND 0\n",
  "RESOL 0\nCIRCLE2 0,0,1\nEND 0\n",
  "RESOL 1E9\nARC2 0,0,1,0,90\nEND 0\n",
  "LINE2 0,0,0,0\nLINE2 -0,0,1E300*1E300,0\nEND 0\n",
  "RECT2 1,1,1,1\nRECT2 0,0,1E300*1E300,1E300*1E300\nEND 0\n",
  "SPLINE2 3, 0,0, 1,1, 2,0\nEND 0\n",
  "SPLINE2 1E300*1E300, 0,0, 1,1, 2,0\nEND 0\n",
  "SPLINE2A 2, 0,0,1, 1,1,1\nEND 0\n",
  "TEXT2 0,0,\"ßÀÉ😀 Σας\"\nEND 0\n",
  "TEXT2 1,2\nSET STYLE \"NOPE\"\nTEXT2 1,2,\"x\"\nEND 0\n",
  "DEFINE STYLE \"S\", \"Arial\", 2.5, 0\nSET STYLE \"s\"\nTEXT2 0,0,\"abc\"\nEND 0\n",
  "DEFINE STYLE \"S\", \"Arial\", 0\nSTYLE \"S\"\nTEXT2 0,0,\"abc\"\nRICHTEXT2 0,0,\"B\"\nEND 0\n",
  "PARAGRAPH \"A\"\nPARAGRAPH TEXT \"ABC\\nDEF\"\nPARAGRAPH PEN 4\nPARAGRAPH TEXT \"tail\"\nENDPARAGRAPH\nTEXTBLOCK \"B\", 10, 1, 45, 0, 1, 0, \"A\", \"ghi\\njk\"\nRICHTEXT2 1, 2, \"B\"\nEND 0\n",
  "TEXTBLOCK \"E\", 10, 11, 0, 1, 1, 0, \"\"\nRICHTEXT2 1, 2, \"E\"\nRICHTEXT2 1, 2, \"NONE\"\nEND 0\n",
  "TEXTBLOCK \"B\", 10, 1, 0, 1, 1, 0\nEND 0\n",
  "FILL \"dots\"\nRECT2 0,0,1,1\nLINE_TYPE \"dash\"\nLINE2 0,0,1,1\nEND 0\n",
  "FILL 1E300*1E300\nRECT2 0,0,1,1\nLINE_TYPE -0\nEND 0\n",
  "ADD2 1, 2\nROT2 90\nMUL2 2, -1\nARC2 0,0,1,0,90\nTEXT2 0,0,\"r\"\nEND 0\n",
  "PROJECT2 3, 0, 2\nDRAWING3 3, 0, 2\nEND 0\n",
];
for (const [i, text] of FIXED_2D.entries()) {
  checkCases.push({ c: { label: `fixed ${i} 2d`, text, kind: "2d", vars: [], globals: [], macros: EMPTY_MACROS, requests: [], attributes: [], budget: 200_000 }, macros: EMPTY_MACROS });
}

// ---- the public projects: every 2D script of every library part, with its PARD defaults and its project's macros -------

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

/** A parameter's value as the host gives it a variable (host.ts's placedValue). */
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
    all.set(f.fileName.replace(/\.gsm$/i, ""), { master, script2d: withMaster("2DSC"), script3d: withMaster("3DSC"), params });
  }
  for (const f of files) {
    const gsm = f.gsm!;
    const name = f.fileName.replace(/\.gsm$/i, "");
    const master = gsmScript(f.bytes, gsm, "1DSC");
    const mine = all.get(name)!;
    let vars: [string, unknown][] = [];
    try {
      vars = readGdlParams(f.bytes).map((p) => [p.name.toUpperCase(), pardValue(p)]);
    } catch {
      vars = [];
    }
    // the 2D run is the part's 2D script with its master in front (host.ts: scripts.script2d ?? scripts.master)
    const text = mine.script2d ?? master;
    if (text === null || text.length === 0) continue;
    const c: Case = {
      label: `${path.split("/").pop()} ${f.fileName} 2d`,
      text,
      kind: "2d",
      vars,
      globals: [
        ["GLOB_CONTEXT", 2],
        ["GLOB_SCRIPT_TYPE", 2],
      ],
      macros: new Map(),
      requests: [],
      attributes: [],
      budget: PUBLIC_BUDGET,
    };
    publicCases.push({ c, macros: reachable(c.text, all) });
  }
}
console.log(`${publicCases.length} public 2D scripts in ${projects} projects (stride ${STRIDE})`);

// ---- made-up 2D scripts from a seed -------------------------------------------------------------------------

let seed = 9091;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];

const NUM = ["0", "1", "2", "3", "-1", "2.5", "0.5", "-0", "1E9", "1E-9", "360", "-360", "720", "45", "90", "180", "-90", "0.25", "1.5", "1E300*1E300", "-1E300*1E300", "1E300*1E300-1E300*1E300", "8", "12"];
const STR = ['"A"', '""', '"ÀÉÎ"', '"ß"', '"😀"', '"Σ"', '"a\\nb"', '"x\\ny"', '"12"', '"abc"', '" "', '"Arial"', '"BLK"', '"P1"', '"S1"', '"dots"', '"blue"', '"fill"'];
const LONE = `"x${"\uD800"}y"`;
const VARS = ["A", "B", "X", "Y", "NSP", "PI", "ARR[1]", "ARR[2]", "GLOB_CONTEXT", "NTR()", "P1", "M[1,2]"];
const STATUS = ["0", "1", "2", "3", "4", "5", "8", "9", "15", "64", "65", "79", "-1", "-1", "100", "101", "104", "108", "114", "115", "200", "201", "250", "300", "315", "400", "500", "600", "604", "700", "800", "900", "915", "1000", "1004", "1100", "2000", "2004", "3000", "3004", "4000", "4004", "4360", "5000", "-5", "-100", "1E300*1E300-1E300*1E300", "1E300*1E300", "2.5"];

/** An argument: mostly numbers, some strings, some variables and expressions, and rarely a lone surrogate. */
function arg(): string {
  const k = int(20);
  if (k < 11) return pick(NUM);
  if (k < 15) return pick(STR);
  if (k < 17) return pick(VARS);
  if (k < 18) return `${pick(NUM)} ${pick(["+", "-", "*", "/"])} ${pick(NUM)}`;
  if (k < 19) return LONE;
  return pick(["TRUE", "FALSE", "NOT 1", "-A"]);
}

/** A polygon command's arguments: the count, then the method and the other header values, then a row a point. */
function polyArgs(header: number, stride: number): string {
  const rows = 1 + int(7);
  const out: string[] = [];
  out.push(rand() < 0.85 ? String(rows) : pick(["0", "-2", "2.5", "1E300*1E300", "1E300*1E300-1E300*1E300", "A", "99"]));
  for (let h = 1; h < header; h++) out.push(rand() < 0.8 ? pick(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "13", "14", "15", "-1", "1E300*1E300-1E300*1E300"]) : arg());
  for (let r = 0; r < rows; r++) {
    out.push(pick(NUM.concat(["A", "B"])), pick(NUM.concat(["X"])));
    if (stride === 3) out.push(pick(STATUS));
  }
  if (rand() < 0.15) out.splice(int(out.length), 0, pick(NUM));
  if (rand() < 0.15) out.length = Math.max(0, out.length - 1 - int(3));
  return out.join(", ");
}

/** One 2D command line, with a random shape of arguments. */
function command2d(): string {
  const k = int(44);
  switch (k) {
    case 0: return `LINE2 ${Array.from({ length: int(7) }, () => arg()).join(", ")}`;
    case 1: return `WALLLINE2 ${Array.from({ length: 4 }, () => pick(NUM)).join(", ")}`;
    case 2: return `RECT2 ${Array.from({ length: int(6) }, () => arg()).join(", ")}`;
    case 3: return `ARC2 ${Array.from({ length: 4 + int(3) }, () => pick(NUM)).join(", ")}`;
    case 4: return `WALLARC2 ${Array.from({ length: 5 }, () => pick(NUM)).join(", ")}`;
    case 5: return `CIRCLE2 ${Array.from({ length: int(5) }, () => arg()).join(", ")}`;
    case 6: return `TEXT2 ${Array.from({ length: int(4) }, () => arg()).join(", ")}`;
    case 7: return `RICHTEXT2 ${pick(["0", "1", "A"])}, ${pick(["0", "2"])}, ${pick(['"BLK"', '"P1"', '"NONE"', "A"])}`;
    case 8: return `POLY2 ${polyArgs(2, 2)}`;
    case 9: return `POLY2_ ${polyArgs(2, 3)}`;
    case 10: return `POLY2_A ${polyArgs(3, 3)}`;
    case 11: return `POLY2_B ${polyArgs(4, 3)}`;
    case 12: return `POLY2_B{2} ${polyArgs(4, 3)}`;
    case 13: return `POLY2_B{3} ${polyArgs(10, 3)}`;
    case 14: return `POLY2_B{5} ${polyArgs(13, 3)}`;
    case 15: return `POLY2_B{6} ${polyArgs(12, 3)}`;
    case 16: return `WALLBLOCK2 ${polyArgs(4, 3)}`;
    case 17: return `WALLBLOCK2{2} ${polyArgs(4, 3)}`;
    case 18: return `SPLINE2 ${polyArgs(0, 3).replace(/^\d+,?\s?/, "")}`;
    case 19: return `SPLINE2A ${polyArgs(0, 5)}`;
    case 20: return `TEXTBLOCK ${pick(['"BLK"', '"B2"'])}, ${pick(NUM)}, ${pick(["1", "5", "9", "10", "0"])}, ${pick(["0", "45", "-90"])}, ${pick(["1", "0", "2", "NAN"].map((x) => (x === "NAN" ? "1E300*1E300-1E300*1E300" : x)))}, 1, 0, ${pick(['"P1"', '"text"', '"a\\nb"', LONE, '"BLK"'])}, ${pick(['"P1"', '"plain"', LONE])}`;
    case 21: return `PARAGRAPH ${pick(['"P1"', '"P2"', '""', "A"])}\n${pick(['PARAGRAPH TEXT "abc"', 'PARAGRAPH PEN 2', 'PARAGRAPH STYLE "S1"', 'PARAGRAPH TEXT "a\\nb"', 'PARAGRAPH TEXT A'])}\nENDPARAGRAPH`;
    // the paragraph's own lines are only read inside a PARAGRAPH … ENDPARAGRAPH (the parser wants the end)
    case 22: return `PARAGRAPH "Q"\nPARAGRAPH PEN ${pick(NUM)}\nENDPARAGRAPH`;
    case 23: return `PARAGRAPH "Q"\nPARAGRAPH STYLE ${pick(STR)}\nENDPARAGRAPH`;
    case 24: return `PARAGRAPH "Q"\nPARAGRAPH TEXT ${pick(STR.concat([LONE, "A"]))}\nENDPARAGRAPH`;
    case 25: return `ENDPARAGRAPH`;
    case 26: return `LINE_TYPE ${pick(["1", "2", '"dash"', '"blue"', "A", "-1", "NOT 1"])}`;
    case 27: return `SET FILL ${pick(["0", "1", "3", '"fill"', "A"])}`;
    case 28: return `FILL ${pick(["0", "2", '"dots"', "1E300*1E300"])}`;
    case 29: return `STYLE ${pick(['"S1"', '"s1"', "A", "2"])}`;
    case 30: return `SET STYLE ${pick(['"S1"', '"abc"', LONE])}`;
    case 31: return `DEFINE STYLE ${pick(['"S1"', '"s1"', '"S2"', LONE])}, ${pick(['"Arial"', '""', LONE])}, ${pick(NUM)}${rand() < 0.6 ? `, ${pick(["1", "5", "9", "10", "0", "-2", "4.5", "1E300*1E300"])}` : ""}`;
    case 32: return `DEFINE STYLE ${pick(['"S1"', '"S3"'])}, "Arial", 2.5`;
    case 33: return `WALLHOLE2 ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}`;
    case 34: return `FRAGMENT2 ${pick(NUM)}, ${pick(NUM)}, "F"`;
    case 35: return `DRAWINDEX ${pick(NUM)}`;
    case 36: return `LINE_PROPERTY ${pick(NUM)}`;
    case 37: return `HOTSPOT2 ${pick(NUM)}, ${pick(NUM)}, 1`;
    case 38: return `HOTLINE2 ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}`;
    case 39: return `HOTARC2 ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, 0, 90`;
    case 40: return `PICTURE2 ${pick(['"p.png"', '""'])}, 0, 0`;
    case 41: return rand() < 0.5 ? `ADD2 ${pick(NUM)}, ${pick(NUM)}` : `ROT2 ${pick(NUM)}`;
    case 42: return rand() < 0.5 ? `MUL2 ${pick(NUM)}, ${pick(NUM)}` : `PEN ${pick(NUM)}`;
    default: return rand() < 0.5 ? `PROJECT2 ${pick(["3", "4", "-3"])}, 0, 2` : `RECT2 1, 1, 2, 2`;
  }
}

/** A block of lines of 2D commands, with a loop or a branch now and then. */
function block2d(depth: number): string[] {
  const n = 1 + int(4);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = rand();
    if (depth < 2 && r < 0.08) out.push(`FOR I = 1 TO ${pick(["2", "0", "3"])}`, ...block2d(depth + 1), "NEXT I");
    else if (depth < 2 && r < 0.14) out.push(`IF ${pick(["A", "1", "0", "NOT B"])} THEN`, ...block2d(depth + 1), "ELSE", ...block2d(depth + 1), "ENDIF");
    else if (depth < 2 && r < 0.18) out.push(`ADDX ${pick(NUM)}`, ...block2d(depth + 1), "DEL 1");
    else out.push(command2d());
  }
  return out;
}

function madeUp2d(): string {
  const lines = ["DIM ARR[3]", "ARR[1] = 2", "A = 1", "B = 0.5", "X = 3", "Y = -2", "P1 = 4", ...block2d(0)];
  if (rand() < 0.7) lines.push("END 0");
  return lines.join("\n") + "\n";
}

const MADE_ATTRS: unknown[] = [
  ["pen", "blue", 3],
  ["pen", "red", 2],
  ["fill", "dots", 7],
  ["fill", "fill", 4],
  ["lineType", "dash", 4],
  ["lineType", "blue", 5],
  ["style", "S1", 2],
];

const madeCases: { c: Case; macros: Map<string, MacroIn> }[] = [];
for (let i = 0; i < MADE; i++) {
  const text = madeUp2d();
  const c: Case = {
    label: `made ${i}`,
    text,
    kind: "2d",
    vars: rand() < 0.5 ? [["A", pick([0, 1, 2, -1, 0.5])], ["ARR", { kind: "array", rows: 2, cols: 0, data: [1, "b"], dynamic: true }], ["P1", 3]] : [["X", "7"]],
    globals: [
      ["GLOB_CONTEXT", 2],
      ["GLOB_SCRIPT_TYPE", 2],
    ],
    macros: EMPTY_MACROS,
    requests: [],
    attributes: MADE_ATTRS,
    budget: 20_000,
  };
  madeCases.push({ c, macros: EMPTY_MACROS });
}

// ---- the polygon probes (321 contours, 322 signedArea, 323 triangulate) on seeded made-up input -----------------------

const PT_VALUES = ["0", "1", "-1", "0.5", "2", "-0", "3.25", "1E300*1E300", "-1E300*1E300", "1E300*1E300-1E300*1E300"];
function rv(): number {
  const k = int(10);
  if (k < 3) return Number(pick(PT_VALUES));
  if (k < 4) return Math.round(rand() * 4) - 2;
  return (rand() - 0.5) * 6;
}
const POLY_STATUS = [0, 1, 2, 3, 4, 5, 8, 9, 15, 64, 65, 79, -1, -1, 100, 101, 104, 108, 114, 115, 200, 201, 250, 300, 315, 400, 500, 600, 604, 700, 800, 900, 915, 1000, 1004, 1100, 2000, 2004, 3000, 3004, 4000, 4004, 4360, 5000, -5, -100, NaN, Infinity, 2.5];
const POLY_CASES = Math.max(50, Math.floor(MADE / 3));
const RESOLS = [36, 8, 3, 0, -1, NaN, Infinity, 12, 4];
const TOLERS: (number | null)[] = [null, null, 0.5, 0, -1, 1, 1e-3, Infinity, NaN];
const RADII: ([number, number] | null)[] = [null, null, [0.5, 2], [2, 1], [0, 0], [1e9, 1e9]];

let probeCount = 0;
let probeFailures = 0;
function polyProbe(): void {
  for (let i = 0; i < POLY_CASES; i++) {
    const n = int(12);
    const points: PolyPoint[] = [];
    for (let k = 0; k < n; k++) {
      const status = rand() < 0.3 ? pick(POLY_STATUS) : pick(POLY_STATUS.slice(0, 30));
      points.push({ x: rv(), y: rv(), status, tag: rand() < 0.2 ? int(4) : 0 });
    }
    const resol = pick(RESOLS);
    const toler = pick(TOLERS);
    const radius = pick(RADII);
    const state = { ...defaultState(), resol, toler, radius: radius ? { min: radius[0], max: radius[1] } : null };
    const warnings: string[] = [];
    const cs = contours(points, state as never, (w) => warnings.push(w));
    const want = { contours: cs.map((c) => ({ pts: c.pts.map((p) => [...p]), edgeStatus: [...c.edgeStatus], edgeTag: [...c.edgeTag] })), warnings };
    const got = wasm.strict(321, { points: points.map((p) => [p.x, p.y, p.status, p.tag]), resol, toler, radius: radius ? [...radius] : null });
    probeCount++;
    const d = differ(got, want);
    if (d) {
      probeFailures++;
      if (probeFailures <= 3) console.log(`  contours probe ${i}: ${d}`);
    }
    // signedArea on the same points' outline, and triangulate on a made-up ring with holes
    const ring = points.map((p) => [p.x, p.y] as [number, number]);
    const areaWant = signedArea(ring);
    const areaGot = wasm.strict(322, { pts: ring.map((p) => [...p]) });
    probeCount++;
    if (!Object.is(areaGot, areaWant)) {
      probeFailures++;
      if (probeFailures <= 3) console.log(`  signedArea probe ${i}: ${String(areaGot)} is not ${String(areaWant)}`);
    }
  }
}

function ringOf(cx: number, cy: number, r: number, n: number, noisy: boolean): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    const a = (2 * Math.PI * k) / n + (noisy ? (rand() - 0.5) * 0.3 : 0);
    const rr = noisy ? r * (0.6 + rand() * 0.6) : r;
    out.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  if (rand() < 0.15) out.push(out[0]!); // a repeated point
  if (rand() < 0.1) out.splice(1, 0, [NaN, 0]); // a NaN corner
  return out;
}

function triangulateProbe(): void {
  for (let i = 0; i < POLY_CASES; i++) {
    const rings: [number, number][][] = [ringOf(0, 0, 4, 3 + int(7), rand() < 0.6)];
    const holes = int(4);
    for (let h = 0; h < holes; h++) rings.push(ringOf((rand() - 0.5) * 4, (rand() - 0.5) * 4, 0.2 + rand() * 0.8, 3 + int(5), rand() < 0.5));
    if (rand() < 0.1) rings.push([[1, 1], [2, 2]]); // a hole too short to count
    if (rand() < 0.1) rings.reverse(); // the outline given clockwise
    const want = triangulate(rings);
    const got = wasm.strict(323, { contours: rings.map((r) => r.map((p) => [...p])) });
    probeCount++;
    const d = differ(got, want);
    if (d) {
      probeFailures++;
      if (probeFailures <= 3) console.log(`  triangulate probe ${i}: ${d}`);
    }
  }
}

// ---- go ------------------------------------------------------------------------------------------------

const all = [
  ...checkCases,
  ...publicCases.filter((_, i) => i % STRIDE === 0),
  ...madeCases.filter((_, i) => i % STRIDE === 0),
];
const t0 = performance.now();
await batch(all, "2d scripts");
console.log(`compared ${counts.compared}: ${counts.finished} finished in the module, ${counts.handed} handed to the TypeScript; ${counts.refused} refused by the TypeScript too (parse errors)`);
console.log("finished in the module, by 2D command named in the script:");
for (const [name, n] of [...finishedBy].sort((a, b) => b[1] - a[1])) console.log(`  finished ${n} ${name}`);
console.log("handed to the TypeScript, by the commands the script names (a run naming two counts under both):");
for (const [key, n] of [...handedBy].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`  handed ${n} ${key}`);
console.log("handed to the TypeScript, by reason:");
for (const [why, n] of [...handedWhy].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  handed ${n} ${why}`);
console.log(`batch took ${Math.round(performance.now() - t0)} ms`);
check(firstDiff === "", `every 2D run the module finishes agrees with the TypeScript${firstDiff ? `: first difference ${firstDiff.slice(0, 400)}` : ""}`);

const t1 = performance.now();
polyProbe();
triangulateProbe();
console.log(`${probeCount} polygon probes (contours, signedArea, triangulate) on made-up input, ${probeFailures} differ, ${Math.round(performance.now() - t1)} ms`);
check(probeFailures === 0, "the polygon probes agree with the TypeScript to the bit");

// ---- timing: the 2D runs that finish in the module, warm -------------------------------------------------------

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
console.log(`timing over ${timed.length} 2D runs that finish in the module (warm, best of 2, parsing included on the TypeScript side): TypeScript ${tsMs.toFixed(0)} ms, module ${wasmMs.toFixed(0)} ms`);

console.log(failures ? `${failures} FAILED` : "all passed");
if (failures) process.exit(1);
