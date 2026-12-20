// Checks archicad.wasm's GDL runtime (rust/src/gdl: runtime.rs, functions.rs, attribute_requests.rs, runtime_probes.rs,
// operations 302 to 312) against the TypeScript (gdl/runtime.ts, gdl/functions.ts, gdl/attributeRequests.ts), to the bit
// (differ), and the errors by message. Run from web/:
//   npx tsx packages/archicad/src/archicadGdlRuntimeWasm.check.ts </dev/null
// Made-up inputs from a seeded generator, per part: the matrices, Space (every operation, in sequences), arcSegments
// (every RESOL / TOLER / RADIUS case), Model3 bodies, Plan2, PartMaterials, every built-in function with too few, too many
// and wrongly typed arguments, truthy, copyValue, num and str, the seeded RND, contourPoints and the attribute REQUESTs
// over the public projects' attributes. Every built-in function called with literal arguments in the public scripts
// (ARCHICAD_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/pln, recursively; never committed) runs on both sides.
// A case the TypeScript itself refuses is dropped from both sides. Lone surrogates can't be passed to WebAssembly (they go to
// the TypeScript), so those cases are counted as handed over.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import * as R from "./gdl/runtime.ts";
// the group functions (ADDGROUP and the rest) are registered by cuts.ts, which the editor loads with the interpreter
import "./gdl/cuts.ts";
import { callFunction, copyValue, truthy, seedRandom, randomDraws, type FnEnv } from "./gdl/functions.ts";
import { attributeRequests, contourPoints } from "./gdl/attributeRequests.ts";
import { parse } from "./gdl/parser.ts";
import type { Expr, Ins } from "./gdl/ast.ts";
import { objectsInFile } from "./objects.ts";
import { gsmScript, readLibraryFiles } from "./libparts.ts";
import { readAttributesTs, ATTRIBUTE_CLASSES } from "./attributes.ts";
import { wasm } from "./wasm.ts";

// The module is loaded before any comparison: a check that never loads it waits on the TypeScript.
const WASM_BYTES = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(WASM_BYTES);
if (!wasm.inUse()) throw new Error("archicad.wasm did not start");

const STRIDE = Number(process.env.GDL_STRIDE ?? 1);
let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

let compared = 0;
let refused = 0;
let handedOver = 0;
let firstDiff = "";

/** Runs the module on the kept cases and compares with the TypeScript's answers, to the bit. */
async function batch(label: string, op: number, cases: unknown[], ts: (c: unknown) => unknown): Promise<void> {
  const input: unknown[] = [];
  const want: unknown[] = [];
  for (const c of cases) {
    let w: unknown;
    try {
      w = ts(c);
    } catch {
      refused++;
      continue;
    }
    input.push(c);
    want.push(w);
  }
  if (!input.length) return;
  compared += input.length;
  let got: unknown;
  try {
    got = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript || (e instanceof Error && e.message.includes("unpaired surrogate"))) {
      handedOver += input.length;
      return;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      // a trap takes the module out of use, so find the shortest prefix of the batch that traps, loading the module again for each try
      const traps = async (k: number): Promise<boolean> => {
        await wasm.use(WASM_BYTES);
        try {
          wasm.strict(op, input.slice(0, k));
          return false;
        } catch (e2) {
          return e2 instanceof WebAssembly.RuntimeError;
        }
      };
      let lo = 1;
      let hi = input.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (await traps(mid)) hi = mid;
        else lo = mid + 1;
      }
      const text = JSON.stringify(input[lo - 1], (_k, v) => (v instanceof Map ? { map: [...v] } : v))?.slice(0, 600);
      throw new Error(`${label} (op ${op}) traps at case ${lo - 1} of ${input.length} (the prefix of ${lo} traps): input ${text}`);
    }
    throw e;
  }
  const d = differ(got, want);
  if (d && !firstDiff) firstDiff = `${label} (op ${op}): ${d}`;
}

// ---- made-up values ------------------------------------------------------------------------------------

let seed = 9911;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];

const NUMS: number[] = [0, -0, 1, -1, 2, 3, 0.5, -0.5, 1.5, 2.5, -2.5, 6, 10, 36, 45, 90, 180, 270, 360, 720, -360, 1e-9, 1e-300, 5e-324, 1e300, -1e300, Number.MAX_VALUE, Infinity, -Infinity, NaN, 1e21, 2 ** 31, -(2 ** 31), 2 ** 32 + 1, 2 ** 53, 0.1, 0.25, 1e6, 1e9, 2 * Math.PI, -Math.PI];
const num = (): number => (rand() < 0.6 ? pick(NUMS) : (rand() - 0.5) * 10 ** (int(12) - 6));

const STRINGS = ["", "a", "abc", "ABC", "Ab c", " 12 ", "1e3", "NaN", "%d", "%0.3f", "%5", "%08.2", "%.0", "%zz", "%", "%-3m", "%.25", "%1000000000", "x y", "ümläut", "ÀÉÎ", "ßtraße", "İstanbul", "ΣΑΣ", "😀x", "a😀b", "0", "-0", "1/2"];

/** A GDL value (number, string, or an array or dictionary of them, nested a little). */
function gdlValue(depth = 0): unknown {
  const k = int(depth > 1 ? 2 : 4);
  if (k === 0) return num();
  if (k === 1) return pick(STRINGS);
  if (k === 2) {
    const n = int(5);
    const data = Array.from({ length: n }, () => gdlValue(depth + 1));
    return { kind: "array", rows: n, cols: 0, data, dynamic: rand() < 0.5 };
  }
  const map = new Map<string, unknown>();
  for (let i = int(4); i > 0; i--) map.set(pick(["A", "B", "KEY", "x", "é"]), gdlValue(depth + 1));
  return { kind: "dict", map };
}

// ---- the probes' TypeScript references ----------------------------------------------------------------

const mat = (a: readonly number[]): R.Mat => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => a[i] ?? NaN) as unknown as R.Mat;
const at = (a: readonly number[], i: number): number => a[i] ?? NaN;

/** 302: [op, numbers…] */
function matricesTs(c: number[]): unknown {
  const a = c.slice(1);
  switch (c[0]) {
    case 0: return R.translation(at(a, 0), at(a, 1), at(a, 2));
    case 1: return R.scaling(at(a, 0), at(a, 1), at(a, 2));
    case 2: return R.rotationX(at(a, 0));
    case 3: return R.rotationY(at(a, 0));
    case 4: return R.rotationZ(at(a, 0));
    case 5: return R.rotationAxis(at(a, 0), at(a, 1), at(a, 2), at(a, 3));
    case 6: return R.mul(mat(a.slice(0, 12)), mat(a.slice(12)));
    case 7: return R.apply(mat(a.slice(0, 12)), a.slice(12));
    case 8: return R.applyDir(mat(a.slice(0, 12)), a.slice(12));
    default: return R.det(mat(a));
  }
}

/** 303: a sequence of Space operations; the state after each. */
function spaceTs(ops: number[][]): unknown {
  const sp = new R.Space();
  let snap: ReturnType<R.Space["snapshot"]> | null = null;
  const out: unknown[] = [];
  for (const v of ops) {
    const a = (i: number): number => v[i] ?? NaN;
    switch (v[0]) {
      case 0: sp.push(mat(v.slice(1))); break;
      case 1: sp.del(a(1)); break;
      case 2: sp.del(a(1), a(2)); break;
      case 3: sp.delTop(); break;
      case 4: sp.base = a(1); break;
      case 5: sp.restore(a(1)); break;
      case 6: snap = sp.snapshot(); break;
      default: if (snap) sp.reset(snap);
    }
    // a state where the running script's base lies past the stack is not one the interpreter reaches: refused
    if (sp.base > sp.depth()) throw new Error("base past the stack");
    out.push([sp.ntr(), sp.depth(), ...sp.current]);
  }
  return out;
}

/** 304: [resol, tolerSet, toler, radiusSet, min, max, radius, angle] */
function arcTs(c: number[]): unknown {
  const a = (i: number): number => c[i] ?? NaN;
  const state: R.DrawState = {
    ...R.defaultState(),
    resol: a(0),
    toler: c[1] !== 0 ? a(2) : null,
    radius: c[3] !== 0 ? { min: a(4), max: a(5) } : null,
  };
  return R.arcSegments(state, a(6), a(7));
}

/** 305: [matrices, faces, closed]: faces are [material, points]. */
function modelTs(c: unknown[]): unknown {
  const mats = c[0] as number[];
  const space = new R.Space();
  for (let i = 0; i + 12 <= mats.length; i += 12) space.push(mat(mats.slice(i, i + 12)));
  const model = new R.Model3(space);
  const faces = (c[1] as [number, number[][]][]).map(([material, pts]) => ({ pts, material }));
  model.body(faces, c[2] === 1);
  return model.out.map((b) => ({ faces: b.faces.map((f) => ({ pts: f.pts, material: f.material })), closed: b.closed }));
}

/** 306: [matrices, ops]: [0, x, y] gives a point, [1] the turn. */
function plan2Ts(c: unknown[]): unknown {
  const mats = c[0] as number[];
  const space = new R.Space();
  for (let i = 0; i + 12 <= mats.length; i += 12) space.push(mat(mats.slice(i, i + 12)));
  const plan = new R.Plan2(space);
  return (c[1] as number[][]).map((op) => {
    if (op[0] === 0) return plan.at(op[1] ?? NaN, op[2] ?? NaN);
    const t = plan.turn();
    return [t.angle, t.mirrored ? 1 : 0, t.scale];
  });
}

/** 307: a sequence of PartMaterials operations. */
function materialsTs(ops: unknown[][]): unknown {
  const pm = new R.PartMaterials();
  const names = (s: unknown): string => String(s);
  return ops.map((op) => {
    const [kind, x, y, z, w] = op as [string, unknown, unknown, unknown, unknown];
    switch (kind) {
      case "define": {
        const rgb = y as number[];
        return pm.define(names(x), { rgb: [rgb[0] ?? NaN, rgb[1] ?? NaN, rgb[2] ?? NaN], transparency: z as number, textured: (w as number) !== 0, cutOut: (op[5] as number) !== 0 });
      }
      case "index": return pm.index(names(x));
      case "get": return pm.get(x as number);
      case "defineTexture": return pm.defineTexture(names(x), y as number);
      case "textureIndex": return pm.textureIndex(names(x));
      default: return pm.textureMask(x as number);
    }
  });
}

/** A literal argument's expression: a number, a string, a variable, or a negated number. */
function literalExpr(a: unknown): Expr {
  if (typeof a === "number") return { k: "num", v: a };
  if (typeof a === "string") return { k: "str", v: a };
  const o = a as { ref?: string; neg?: number };
  if (o.ref !== undefined) return { k: "ref", ref: { name: o.ref, path: [] } };
  return { k: "un", op: "-", e: { k: "num", v: o.neg ?? 0 } };
}

/** The literal Runtime of a probe: the variables it names, the warnings and the stores (as runtime.ts's Runtime needs). */
function literalRuntime(vars: [string, unknown][], warnings: Map<string, number>): { rt: R.Runtime; vars: Map<string, unknown> } {
  const varMap = new Map<string, unknown>(vars);
  const value = (e: Expr): unknown => {
    switch (e.k) {
      case "num": return e.v;
      case "str": return e.v;
      case "ref": return e.ref.path.length === 0 ? (varMap.has(e.ref.name) ? varMap.get(e.ref.name) : 0) : 0;
      case "un": {
        const v = value(e.e);
        if (e.op === "-") return -(typeof v === "number" ? v : 0);
        if (e.op === "+") return typeof v === "number" ? v : 0;
        return truthy(v as R.Value) ? 0 : 1;
      }
      default: return 0;
    }
  };
  const space = new R.Space();
  const rt: R.Runtime = {
    script: "2d",
    spend: () => {},
    room: () => Infinity,
    space,
    model: new R.Model3(space),
    plan: new R.Plan2(space),
    state: R.defaultState(),
    materials: new R.PartMaterials(),
    buffer: [],
    value: (e) => value(e) as R.Value,
    number: (e) => R.num(value(e) as R.Value),
    string: (e) => R.str(value(e) as R.Value),
    numbers: (args, from = 0) => {
      const out: number[] = [];
      for (const a of args.slice(from)) {
        const v = value(a) as R.Value;
        if (R.isArray(v)) for (const x of v.data) out.push(R.num(x));
        else out.push(R.num(v));
      }
      return out;
    },
    keyword: (e) => (e.k === "ref" && e.ref.path.length === 0 ? e.ref.name : null),
    assign: (lv, v) => {
      if (lv.path.length === 0) varMap.set(lv.name, copyValue(v));
    },
    attributeIndex: () => 0,
    warn: (what) => warnings.set(what, (warnings.get(what) ?? 0) + 1),
  };
  return { rt, vars: varMap };
}

const ENV: FnEnv = { globals: new Map(), request: undefined, params: undefined };

/** 308: a built-in call on literal arguments, with its variables: {name, args, vars, seed?}. */
function functionsTs(c: { name: string; args: unknown[]; vars: [string, unknown][]; seed?: string }): unknown {
  if (c.seed !== undefined) seedRandom(c.seed);
  const warnings = new Map<string, number>();
  const { rt, vars } = literalRuntime(c.vars, warnings);
  const value = callFunction(c.name, rt, c.args.map(literalExpr), ENV);
  return { value, warnings: [...warnings.entries()], vars: [...vars.entries()] };
}

/** 309: [truthy, copy, num, str] of a value. */
function helpersTs(v: unknown): unknown {
  return [truthy(v as R.Value), copyValue(v as R.Value), R.num(v as R.Value), R.str(v as R.Value)];
}

/** 310: [seed, n]: RND(1) n times after seeding; the values and the draws they made. */
function randomTs(c: [string, number]): unknown {
  seedRandom(c[0]);
  const before = randomDraws();
  const out: number[] = [];
  for (let i = 0; i < c[1]; i++) out.push(callFunction("RND", literalRuntime([], new Map()).rt, [{ k: "num", v: 1 }], ENV) as number);
  out.push(randomDraws() - before);
  return out;
}

/** 311: [points as x, y pairs, arcs as from, angle pairs]. */
function contoursTs(c: [number[], number[]]): unknown {
  const points = [];
  for (let i = 0; i < c[0].length; i += 2) points.push({ x: c[0][i]!, y: c[0][i + 1]! });
  const arcs = [];
  for (let i = 0; i < c[1].length; i += 2) arcs.push({ from: c[1][i]!, angle: c[1][i + 1]! });
  const out: number[] = [];
  for (const p of contourPoints({ points, arcs })) out.push(p.x, p.y);
  return out;
}

// ---- the public projects ----------------------------------------------------------------------------------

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

const projectFiles = roots.flatMap(filesUnder);
const scripts: string[] = [];
const attributeSets: unknown[] = [];
for (const path of projectFiles) {
  const objects = objectsInFile(readFileSync(path), null);
  for (const f of readLibraryFiles(objects).files) {
    if (!f.gsm) continue;
    for (const s of f.gsm.sections) {
      const text = gsmScript(f.bytes, f.gsm, s.name);
      if (text !== null) scripts.push(text);
    }
  }
  attributeSets.push(readAttributesTs(objectsInFile(readFileSync(path), ATTRIBUTE_CLASSES)));
}
console.log(`${scripts.length} scripts and ${attributeSets.length} attribute sets from ${projectFiles.length} public projects`);

/** The built-in calls with literal arguments the public scripts make: [name, args] each once. */
function literalCalls(): { name: string; args: unknown[] }[] {
  const seen = new Set<string>();
  const out: { name: string; args: unknown[] }[] = [];
  const literal = (e: Expr): unknown | undefined => {
    if (e.k === "num") return e.v;
    if (e.k === "str") return e.v;
    if (e.k === "un" && e.op === "-" && e.e.k === "num") return { neg: e.e.v };
    return undefined;
  };
  const walk = (e: Expr): void => {
    if (e.k === "un") walk(e.e);
    else if (e.k === "bin") {
      walk(e.a);
      walk(e.b);
    } else if (e.k === "ref") {
      for (const a of e.ref.path) if ("idx" in a) a.idx.forEach(walk);
    } else if (e.k === "fn") {
      const args = e.args.map(literal);
      if (args.every((x) => x !== undefined)) {
        const key = JSON.stringify([e.name, args]);
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ name: e.name, args });
        }
      }
      e.args.forEach(walk);
    }
  };
  for (const text of scripts) {
    // a script the parser refuses has no calls to collect (the parse check covers it)
    let program: ReturnType<typeof parse>;
    try {
      program = parse(text);
    } catch {
      continue;
    }
    for (const ins of program.ins as (Ins & { line: number })[]) {
      switch (ins.op) {
        case "assign": walk(ins.value); break;
        case "jumpIfNot": walk(ins.cond); break;
        case "goto": case "gosub": walk(ins.label); break;
        case "for": walk(ins.from); walk(ins.to); if (ins.step) walk(ins.step); break;
        case "cmd": ins.args.forEach(walk); break;
        case "call": walk(ins.macro); ins.positional.forEach(walk); ins.named.forEach((n) => walk(n.value)); break;
        case "parameters": ins.items.forEach((i) => walk(i.value)); break;
        case "end": ins.values.forEach(walk); break;
        case "dim": ins.items.forEach((i) => i.dims.forEach(walk)); break;
        default: break;
      }
    }
  }
  return out;
}

// ---- the cases ------------------------------------------------------------------------------------------

const N = (base: number): number => Math.max(1, Math.floor(base / STRIDE));
const timing: string[] = [];
async function timed(label: string, fn: () => Promise<void>): Promise<void> {
  const t0 = performance.now();
  await fn();
  timing.push(`${label} ${(performance.now() - t0).toFixed(0)} ms`);
}

// 302: the matrices
await timed("matrices", async () => {
  const cases: number[][] = [];
  for (let k = 0; k < N(1200); k++) {
    const op = int(10);
    const n = op === 0 || op === 1 ? 3 : op === 5 ? 4 : op === 6 ? 24 : op === 7 || op === 8 ? 12 + int(5) : op === 9 ? 12 : 1;
    cases.push([op, ...Array.from({ length: n }, num)]);
  }
  await batch("matrices", 302, cases, (c) => matricesTs(c as number[]));
});

// 303: Space sequences
await timed("space", async () => {
  const cases: number[][][] = [];
  for (let k = 0; k < N(900); k++) {
    const ops: number[][] = [];
    for (let i = 1 + int(12); i > 0; i--) {
      const code = int(8);
      if (code === 0) ops.push([0, ...Array.from({ length: 12 }, num)]);
      else if (code === 1) ops.push([1, pick([-1, 0, 1, 2, 3, 5, NaN, Infinity, 1.5, num()])]);
      else if (code === 2) ops.push([2, pick([-1, 0, 1, 2, 3, NaN, Infinity, 1.5, num()]), pick([0, 1, 2, 3, NaN, Infinity, -3, 1.5, 5])]);
      else if (code === 3) ops.push([3]);
      else if (code === 4) ops.push([4, int(4)]);
      else if (code === 5) ops.push([5, int(4)]);
      else ops.push([code === 6 ? 6 : 7]);
    }
    cases.push(ops);
  }
  await batch("space", 303, cases, (c) => spaceTs(c as number[][]));
});

// 304: arcSegments on every RESOL / TOLER / RADIUS combination
await timed("arcs", async () => {
  const cases: number[][] = [];
  const resols = [0, 1, 2, 3, 4, 6, 36, 100, -5, NaN, Infinity, 1e300];
  const tolers = [0, 0.01, 1e-9, -1, NaN, 0.5];
  const radii = [0, 0.5, 1, 10, 1e6, NaN, Infinity, -1, 3];
  const angles = [0, 90, -90, 180, 360, 720, 1e9, NaN, Infinity, -0, 1e-9];
  for (let k = 0; k < N(3000); k++) {
    cases.push([pick(resols), int(2), pick(tolers), int(2), pick(radii), pick(radii), pick(radii), pick(angles)]);
  }
  await batch("arcs", 304, cases, (c) => arcTs(c as number[]));
});

// 305: Model3 bodies, with mirrored and turned stacks
await timed("model", async () => {
  const cases: unknown[][] = [];
  for (let k = 0; k < N(900); k++) {
    const mats: number[] = [];
    for (let i = int(4); i > 0; i--) mats.push(...Array.from({ length: 12 }, () => (rand() < 0.5 ? num() : pick([1, 0, -1, 0.5]))));
    const faces: [number, number[][]][] = [];
    for (let f = int(5); f > 0; f--) {
      const pts: number[][] = [];
      for (let p = int(6); p > 0; p--) pts.push(Array.from({ length: int(4) }, num));
      faces.push([pick([0, 1, 1000001, -1, NaN]), pts]);
    }
    cases.push([mats, faces, int(2)]);
  }
  await batch("model", 305, cases, (c) => modelTs(c as unknown[]));
});

// 306: Plan2 points and turns
await timed("plan", async () => {
  const cases: unknown[][] = [];
  for (let k = 0; k < N(900); k++) {
    const mats: number[] = [];
    for (let i = int(3); i > 0; i--) mats.push(...Array.from({ length: 12 }, () => (rand() < 0.5 ? num() : pick([1, 0, -1, 0.5, 2]))));
    const ops: number[][] = [];
    for (let i = 1 + int(4); i > 0; i--) ops.push(rand() < 0.6 ? [0, num(), num()] : [1]);
    cases.push([mats, ops]);
  }
  await batch("plan", 306, cases, (c) => plan2Ts(c as unknown[]));
});

// 307: PartMaterials sequences
await timed("materials", async () => {
  const cases: unknown[][][] = [];
  const names = ["A", " a ", "Bb", "ümlaut", "", "x y", "İ", "ΣΑΣ", "Tex"];
  for (let k = 0; k < N(600); k++) {
    const ops: unknown[][] = [];
    for (let i = 1 + int(8); i > 0; i--) {
      const code = int(6);
      const name = pick(names);
      if (code === 0) ops.push(["define", name, [num(), num(), num()], num(), int(2), int(2)]);
      else if (code === 1) ops.push(["index", name]);
      else if (code === 2) ops.push(["get", pick([1000000, 1000001, 1000002, 999999, 1000000.5, NaN, 1, Infinity])]);
      else if (code === 3) ops.push(["defineTexture", name, pick([0, 1, 2, 3, -1, num()])]);
      else if (code === 4) ops.push(["textureIndex", name]);
      else ops.push(["textureMask", pick([1, 2, 3, 0, -1, 1.5, NaN, Infinity])]);
    }
    cases.push(ops);
  }
  await batch("materials", 307, cases, (c) => materialsTs(c as unknown[][]));
});

// 308: the built-in functions: every public literal call, then made-up calls with too few, too many and wrongly typed arguments
await timed("functions", async () => {
  const cases: { name: string; args: unknown[]; vars: [string, unknown][]; seed?: string }[] = [];
  const calls = literalCalls();
  for (const c of calls) cases.push({ ...c, vars: [], seed: "guid-" + cases.length });
  const NAMES = ["ABS", "CEIL", "INT", "FRA", "ROUND_INT", "SGN", "SQR", "EXP", "LOG", "LGT", "SIN", "COS", "TAN", "ASN", "ACS", "ATN", "PI", "RND", "MIN", "MAX", "BITTEST", "BITSET", "STR", "STR{2}", "STR{3}", "STRLEN", "STRSTR", "STRSUB", "STRTOLOWER", "STRTOUPPER", "SPLIT", "STW", "VARDIM1", "VARDIM2", "VARTYPE", "HASKEY", "NTR", "NSP", "GET", "USE", "IND", "REQUEST", "REQUEST{2}", "LIBRARYGLOBAL", "APPLICATION_QUERY", "REFERENCE_COLLISION_DETECTION", "PARVALUE_DESCRIPTION", "Name_Of_Program", "TEXTBLOCK_INFO", "NOT_A_FUNCTION"];
  const ARG_POOL: unknown[] = [...NUMS.slice(0, 12), ...STRINGS, "%0.3f", "PREFIX_X", "wall", "MATERIAL", "fill", { ref: "X" }, { ref: "S" }, { ref: "A" }, { ref: "D" }, { ref: "NEW" }, { neg: 2 }, { neg: 0 }, "gs_profile_surface", "Building_Material_Info"];
  const vars: [string, unknown][] = [
    ["X", 3],
    ["S", "abc"],
    ["A", { kind: "array", rows: 3, cols: 0, data: [1, 2, 3], dynamic: true }],
    ["D", { kind: "dict", map: new Map<string, unknown>([["KEY", 7], ["B", "text"]]) }],
  ];
  for (const name of NAMES) {
    for (let k = 0; k < N(60); k++) {
      const args = Array.from({ length: int(5) }, () => pick(ARG_POOL));
      cases.push({ name, args, vars: rand() < 0.5 ? vars : [], seed: "s" + k });
    }
  }
  // the big arrays: MIN and MAX of a long array (the TypeScript's reduce), STR's widths, STRSUB of long text
  const big = { kind: "array", rows: 200000, cols: 0, data: Array.from({ length: 200000 }, (_, i) => (i * 7919) % 1000 - 500), dynamic: true };
  cases.push({ name: "MIN", args: [{ ref: "BIG" }], vars: [["BIG", big]] });
  cases.push({ name: "MAX", args: [{ ref: "BIG" }], vars: [["BIG", big]] });
  cases.push({ name: "STR", args: [1, 1e9], vars: [] }, { name: "STR", args: ["%1000000000", 2], vars: [] }, { name: "STR", args: [2, 1e400], vars: [] });
  cases.push({ name: "STRSUB", args: ["😀ab", 2, 2], vars: [] }, { name: "STRSUB", args: ["😀ab", 1, 1], vars: [] });
  await batch("functions", 308, cases, (c) => functionsTs(c as Parameters<typeof functionsTs>[0]));
  console.log(`  ${calls.length} built-in calls with literal arguments in the public scripts, ${cases.length - calls.length} made up`);
});

// 309: truthy, copyValue, num and str
await timed("helpers", async () => {
  const cases: unknown[] = [];
  for (let k = 0; k < N(1500); k++) cases.push(gdlValue());
  cases.push(Array.from({ length: 5000 }, (_, i) => i), { kind: "array", rows: 0, cols: 0, data: [], dynamic: false });
  await batch("helpers", 309, cases, (c) => helpersTs(c));
});

// 310: the seeded RND
await timed("random", async () => {
  const cases: [string, number][] = [];
  for (let k = 0; k < N(300); k++) cases.push([pick(["", "a", "guid-1", "😀", "0", "NaN", "Stairs 2 (k)"]) + k, pick([0, 1, 5, 40, 300])]);
  await batch("random", 310, cases, (c) => randomTs(c as [string, number]));
});

// 311: contourPoints, arcs turning less than, past and across a full turn
await timed("contours", async () => {
  const cases: [number[], number[]][] = [];
  const angles = [0, 1e-10, 0.5, -0.5, Math.PI, -Math.PI, 2 * Math.PI, -2 * Math.PI, 3 * Math.PI, 1e9, Infinity, -Infinity, NaN, 1.2];
  for (let k = 0; k < N(900); k++) {
    const n = 2 + int(5);
    const pts: number[] = [];
    for (let i = 0; i < 2 * n; i++) pts.push(rand() < 0.8 ? (rand() - 0.5) * 4 : pick(NUMS));
    const arcs: number[] = [];
    for (let i = int(n + 1); i > 0; i--) arcs.push(int(n), pick(angles));
    cases.push([pts, arcs]);
  }
  await batch("contours", 311, cases, (c) => contoursTs(c as [number[], number[]]));
});

// 312: the attribute REQUESTs over the public projects' attributes
await timed("requests", async () => {
  const names = ["PROFILE_COMPONENTS", "PROFILE_DEFAULT_BOUNDINGBOX", "PROFILE_DEFAULT_GEOMETRY", "PROFILE_COMPONENT_INFO", "BUILDING_MATERIAL_INFO", "profile_components", "Not_A_Request"];
  const fields = ["gs_profile_bmat", "gs_profile_surface", "gs_profile_comp_surfaces", "gs_profile_fill", "gs_profile_fillpen", "gs_profile_bkgpen", "GS_PROFILE_SURFACE", " gs_bmat_surface ", "gs_bmat_surface", "gs_profile_outlinepen", ""];
  for (const [setIndex, attrs] of attributeSets.entries()) {
    const a = attrs as { profiles: { index: number; parts: unknown[] }[]; buildingMaterials: { index: number }[] };
    const idx = [...a.profiles.map((p) => p.index), ...a.buildingMaterials.map((b) => b.index), 0, -1, 1.5, 999999];
    const cases: { name: string; arg: unknown; inputs: unknown[] }[] = [];
    for (let k = 0; k < N(400); k++) cases.push({ name: pick(names), arg: pick(idx), inputs: [pick([0, 1, 2, 3, -1, 1.5, NaN, num()]), pick(fields)].slice(0, int(3)) });
    // probe 312 takes one {attributes, cases} object per attribute set, not a list of cases
    const payload = { attributes: attrs, cases };
    const host = attributeRequests(attrs as Parameters<typeof attributeRequests>[0]);
    const want = cases.map((c) => {
      let outs: unknown[] = [];
      const answer = host(c.name, c.arg as never, (values) => {
        outs = [...values];
      }, (i) => (i < c.inputs.length ? c.inputs[i] : 0) as never);
      return { answer: answer ?? null, outs };
    });
    compared += cases.length;
    let got: unknown;
    try {
      got = wasm.strict(312, payload);
    } catch (e) {
      if (e instanceof HandedToTypeScript || (e instanceof Error && e.message.includes("unpaired surrogate"))) {
        handedOver += cases.length;
        continue;
      }
      throw e;
    }
    const d = differ(got, want);
    if (d && !firstDiff) firstDiff = `requests ${setIndex} (op 312): ${d}`;
  }
});

// ---- results ---------------------------------------------------------------------------------------------

check(compared > 0, `compared ${compared} cases with the module (${refused} refused by the TypeScript, dropped from both sides; ${handedOver} handed to the TypeScript)`);
check(firstDiff === "", firstDiff || "the module and the TypeScript give the same runtime results to the bit, and the same messages");
console.log(`  timing: ${timing.join(", ")}`);
console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures) process.exit(1);
