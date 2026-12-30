// Runs a compiled GDL Program: a program counter over its instructions, expressions, variables,
// arrays and dictionaries, the GOSUB stack and FOR loops, CALL of library macros, and the commands
// that are interpreter business (the coordinate stack, pen and material settings, PUT/GET, and the
// ones that record nothing). Commands about geometry are registered by their own modules; a command
// no module knows is counted as a warning and skipped, so one unknown word never stops a part.

import type { Access, BinOp, Expr, Ins, LValue, Program } from "./ast.ts";
import type { Binary3d } from "./binary.ts";
import { callFunction, copyValue, truthy, type FnEnv, type RequestHost } from "./functions.ts";
import {
  IDENTITY,
  isArray,
  isDict,
  commandOf,
  num,
  PartMaterials,
  registerCommands,
  rotationAxis,
  rotationX,
  rotationY,
  rotationZ,
  scaling,
  str,
  translation,
  type Command,
  type GdlArray,
  type DrawState,
  type GdlDict,
  type Mat,
  type Model3,
  type Plan2,
  type Runtime,
  type ScriptKind,
  type Space,
  type Value,
} from "./runtime.ts";

/** A library part's macro: its scripts and its parameters with their default values (from the part's PARD). */
export interface MacroPart {
  readonly name: string;
  readonly master: Program | null;
  /** the 2D and 3D scripts each compiled with the master script in front of them, as Archicad runs them */
  readonly script2d: Program | null;
  readonly script3d: Program | null;
  /** its parameters in order with their default values (from the part's PARD section) */
  readonly params: readonly { readonly name: string; readonly value: Value }[];
  /** the binary 3D model its file holds (BINARY draws it), read on first call; null when it has none */
  readonly binary?: () => Binary3d | null;
}

export interface RunOptions {
  readonly script: ScriptKind;
  readonly vars: Map<string, Value>;
  readonly globals: ReadonlyMap<string, Value>;
  readonly space: Space;
  readonly model: Model3;
  readonly plan: Plan2;
  readonly state: DrawState;
  readonly buffer: Value[];
  readonly macro?: (name: string) => MacroPart | null;
  /** the part's binary 3D model (BINARY draws it); a macro's run uses the macro's own */
  readonly binary?: () => Binary3d | null;
  /** the host's REQUEST answers first: return the function's value and fill outs, or null to fall back to the built-in table */
  readonly request?: RequestHost;
  readonly attributeIndex?: Runtime["attributeIndex"];
  /** where DEFINE MATERIAL and DEFINE TEXTURE keep what they define; a run makes its own when none is given */
  readonly materials?: PartMaterials;
  /** instructions left across the whole part (macros included); default 50,000,000 */
  readonly budget?: { left: number };
  /** macro nesting; stop calling past 64 with a warning */
  readonly depth?: number;
  /** counted warnings ("unknown command FOO", "no macro bar", "budget") */
  readonly warnings?: Map<string, number>;
}

const DEFAULT_BUDGET = 50_000_000;
const MAX_DEPTH = 64;
/** The parameters Archicad gives every part of its own accord: a call by position passes over them, to the ones its author made. */
const ADDED_PARAMS = new Set(["ZZYZX", "AC_SHOW2DHOTSPOTSIN3D", "AC_BOTTOMLEVEL", "AC_TOPLEVEL"]);
/** the most elements one array may hold: a script that asks for more is stopped, not allowed to exhaust memory */
const MAX_ELEMS = 10_000_000;
/** equality of reals: GDL treats numbers this close as equal */
const EPS = 1e-5;
/** a FOR loop's end is reached when the variable passes it by less than this, so steps like 0.1 land on their end */
const LOOP_EPS = 1e-7;

interface Ctx {
  readonly opts: RunOptions;
  readonly budget: { left: number };
  readonly depth: number;
  readonly warnings: Map<string, number>;
  /** macro lookups by the name the script gave, shared by every call of the part */
  readonly macros: Map<string, MacroPart | null>;
  /** the binary 3D model of the part whose script is running (the caller's part, or a macro's own) */
  readonly binary?: () => Binary3d | null;
}

interface Env {
  readonly vars: Map<string, Value>;
  readonly ctx: Ctx;
  readonly kind: ScriptKind;
  /** the Runtime the commands see, made for this script */
  rt: Runtime;
}

type Cell = { get(): Value | undefined; set(v: Value): void };

function warn(ctx: Ctx, what: string): void {
  ctx.warnings.set(what, (ctx.warnings.get(what) ?? 0) + 1);
}

/**
 * The work a value costs when a script reads or copies it whole: each character of a text, and each
 * element or member of an array or dictionary (and what those hold). The budget counts instructions,
 * so a construct that does a lot of work in one instruction (copying a 10,000,000-element array,
 * building a text of 30 doublings, STR(x, 65536)) is charged this on top, and no script can spend
 * more than the budget on the work of its instructions.
 */
function weight(v: Value | undefined): number {
  if (typeof v === "string") return v.length;
  if (typeof v !== "object" || v === null) return 0;
  let n = v.kind === "array" ? v.data.length : v.map.size;
  if (v.kind === "array") for (const x of v.data) n += weight(x);
  else for (const x of v.map.values()) n += weight(x);
  return n;
}

/** Charges the budget for work beyond an instruction (see weight). */
function spend(ctx: Ctx, n: number): void {
  ctx.budget.left -= n;
}

/** copyValue for an assignment, a parameter, a returned or a PUT value: charged what it copies. */
function copyFor(v: Value, ctx: Ctx): Value {
  const c = copyValue(v);
  spend(ctx, weight(v));
  return c;
}

const isEmpty = (v: Value | undefined): boolean => v === undefined || v === 0 || v === "";

function fnEnv(env: Env): FnEnv {
  const macro = env.ctx.opts.macro;
  return { globals: env.ctx.opts.globals, request: env.ctx.opts.request, params: macro ? (part) => macro(part)?.params ?? null : undefined };
}

// ---- values, variables, arrays and dictionaries -------------------------------------------------

/** Finds the place an l-value names. For writing, missing containers are made (a dynamic array, a dictionary); for reading, a missing one gives null. */
function resolve(lv: LValue, env: Env, write: boolean): Cell | null {
  const name = lv.name.toUpperCase();
  const vars = env.vars;
  const globals = env.ctx.opts.globals;
  let cell: Cell = {
    get: () => (write ? vars.get(name) : (vars.get(name) ?? globals.get(name))),
    set: (v) => {
      vars.set(name, v);
    },
  };
  const path = lv.path;
  for (let k = 0; k < path.length; k++) {
    const acc: Access = path[k];
    const cur = cell.get();
    if ("key" in acc) {
      let dict: GdlDict;
      if (isDict(cur)) dict = cur;
      else if (write && isEmpty(cur)) {
        dict = { kind: "dict", map: new Map() };
        cell.set(dict);
      } else return null;
      const d = dict;
      const key = acc.key.toUpperCase();
      cell = {
        get: () => d.map.get(key),
        set: (v) => {
          d.map.set(key, v);
        },
      };
      continue;
    }
    let arr: GdlArray;
    if (isArray(cur)) arr = cur;
    else if (write && isEmpty(cur)) {
      arr = { kind: "array", rows: 0, cols: 0, data: [], dynamic: true };
      cell.set(arr);
    } else return null;
    const idx = acc.idx.map((e) => Math.floor(num(evalExpr(e, env))));
    const flat = flatIndex(arr, idx, path[k + 1], env);
    if (flat === null) return null;
    if (arr.cols > 0 && idx.length < 2) k++;
    cell = elemCell(arr, flat, env.ctx);
  }
  return cell;
}

/**
 * The 1-based place in an array that a[i], a[i, j] or a[i][j] names. A two-dimensional array takes
 * a[i, j] or a[i][j]; for a[i][j] the second bracket is `next`, read ahead here (the caller steps
 * past it). Null where a two-dimensional array is given no column, or a row or column out of range.
 */
function flatIndex(arr: GdlArray, idx: readonly number[], next: Access | undefined, env: Env): number | null {
  if (arr.cols === 0) return idx[0] ?? 0;
  let r: number;
  let c: number;
  if (idx.length >= 2) {
    r = idx[0];
    c = idx[1];
  } else if (idx.length === 1 && next && "idx" in next && next.idx.length === 1) {
    r = idx[0];
    c = Math.floor(num(evalExpr(next.idx[0], env)));
  } else return null;
  if (r < 1 || c < 1 || c > arr.cols) return null;
  return (r - 1) * arr.cols + c;
}

/** Element i (1-based) of an array: reads past the end give nothing; writes grow a dynamic array and are dropped for a static one. */
function elemCell(a: GdlArray, i: number, ctx: Ctx): Cell {
  return {
    get: () => (i >= 1 && i <= a.data.length ? a.data[i - 1] : undefined),
    set: (v) => {
      // not (i >= 1): a NaN index is refused like a low one (it used to set a property named NaN, which nothing reads)
      if (!(i >= 1)) {
        warn(ctx, "array index");
        return;
      }
      if (i > a.data.length) {
        if (!a.dynamic) {
          warn(ctx, "array index");
          return;
        }
        if (i > MAX_ELEMS) {
          warn(ctx, "array too big");
          return;
        }
        spend(ctx, i - a.data.length);
        while (a.data.length < i) a.data.push(0);
      }
      a.data[i - 1] = v;
      a.rows = a.cols === 0 ? a.data.length : Math.ceil(a.data.length / a.cols);
    },
  };
}

/** Functions GDL lets a script name without brackets (PRISM_ NSP / 3, h, GET(NSP); x = PI). */
const BARE_FUNCTIONS = new Set(["NSP", "PI"]);

/** A variable's value, or an element's or key's of one; 0 where there is none. */
function readLV(lv: LValue, env: Env): Value {
  return findLV(lv, env) ?? 0;
}

/**
 * What a variable, element or key holds, undefined where there is none (HASKEY's question): what
 * resolve's place would give, found without making a place (reads are most of a script's work, and
 * each place was three objects).
 */
function findLV(lv: LValue, env: Env): Value | undefined {
  const name = lv.name.toUpperCase();
  const path = lv.path;
  if (path.length === 0 && BARE_FUNCTIONS.has(name) && !env.vars.has(name)) {
    return callFunction(name, env.rt, [], fnEnv(env)) ?? 0;
  }
  let cur: Value | undefined = env.vars.get(name) ?? env.ctx.opts.globals.get(name);
  for (let k = 0; k < path.length; k++) {
    const acc: Access = path[k];
    if ("key" in acc) {
      if (!isDict(cur)) return undefined;
      cur = cur.map.get(acc.key.toUpperCase());
      continue;
    }
    if (!isArray(cur)) return undefined;
    const arr = cur;
    const idx = acc.idx.map((e) => Math.floor(num(evalExpr(e, env))));
    const flat = flatIndex(arr, idx, path[k + 1], env);
    if (flat === null) return undefined;
    if (arr.cols > 0 && idx.length < 2) k++;
    cur = flat >= 1 && flat <= arr.data.length ? arr.data[flat - 1] : undefined;
  }
  return cur;
}

/** Stores a value; a whole array or dictionary is copied, so the two names never share storage. */
function assignTo(lv: LValue, v: Value, env: Env): void {
  if (lv.path.length === 0) {
    env.vars.set(lv.name.toUpperCase(), copyFor(v, env.ctx));
    return;
  }
  const cell = resolve(lv, env, true);
  if (!cell) {
    warn(env.ctx, `bad assignment to ${lv.name.toUpperCase()}`);
    return;
  }
  cell.set(copyFor(v, env.ctx));
}

// ---- expressions ---------------------------------------------------------------------------------

function compare(op: "=" | "<>" | "<" | ">" | "<=" | ">=", a: Value, b: Value): Value {
  let c: number;
  if (typeof a === "string" && typeof b === "string") c = a < b ? -1 : a > b ? 1 : 0;
  else {
    const x = num(a);
    const y = num(b);
    c = Math.abs(x - y) < EPS ? 0 : x < y ? -1 : 1;
  }
  const r = op === "=" ? c === 0 : op === "<>" ? c !== 0 : op === "<" ? c < 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : c >= 0;
  return r ? 1 : 0;
}

function binary(op: BinOp, a: Value, b: Value, env: Env): Value {
  switch (op) {
    case "+": {
      if (typeof a !== "string" && typeof b !== "string") return num(a) + num(b);
      const s = str(a) + str(b);
      spend(env.ctx, s.length);
      return s;
    }
    case "-":
      return num(a) - num(b);
    case "*":
      return num(a) * num(b);
    case "/": {
      const d = num(b);
      if (d === 0) {
        warn(env.ctx, "division by zero");
        return 0;
      }
      return num(a) / d;
    }
    case "^": {
      const r = Math.pow(num(a), num(b));
      return Number.isFinite(r) ? r : 0;
    }
    case "MOD": {
      const d = num(b);
      if (d === 0) {
        warn(env.ctx, "division by zero");
        return 0;
      }
      return num(a) % d;
    }
    case "=":
    case "<>":
    case "<":
    case ">":
    case "<=":
    case ">=":
      return compare(op, a, b);
    case "AND":
      return truthy(a) && truthy(b) ? 1 : 0;
    case "OR":
      return truthy(a) || truthy(b) ? 1 : 0;
    case "EXOR":
      return truthy(a) !== truthy(b) ? 1 : 0;
  }
}

const COMPARISONS: ReadonlySet<BinOp> = new Set<BinOp>(["=", "<>", "<", ">", "<=", ">="]);

/**
 * One side of a comparison, undefined for a dictionary key that isn't there: no comparison with one holds. Archicad's kitchen
 * cabinet macro starts "if cabinetGeometry.numValidEdges < 3 then end" with a dictionary nobody fills, and Archicad's own
 * drawings of those cabinets show it goes on. An array's element that isn't there still counts as 0.
 */
function compared(e: Expr, env: Env): Value | undefined {
  const path = e.k === "ref" ? e.ref.path : null;
  if (e.k !== "ref" || !path?.length || !("key" in path[path.length - 1])) return evalExpr(e, env);
  const v = findLV(e.ref, env);
  spend(env.ctx, weight(v));
  return v;
}

function evalExpr(e: Expr, env: Env): Value {
  switch (e.k) {
    case "num":
      return e.v;
    case "str":
      return e.v;
    case "ref": {
      const v = readLV(e.ref, env);
      spend(env.ctx, weight(v));
      return v;
    }
    case "un": {
      const v = evalExpr(e.e, env);
      if (e.op === "NOT") return truthy(v) ? 0 : 1;
      if (e.op === "-") return -num(v);
      return num(v);
    }
    case "bin": {
      if (!COMPARISONS.has(e.op)) return binary(e.op, evalExpr(e.a, env), evalExpr(e.b, env), env);
      const a = compared(e.a, env);
      const b = compared(e.b, env);
      return a === undefined || b === undefined ? 0 : binary(e.op, a, b, env);
    }
    case "fn": {
      const r = callFunction(e.name, env.rt, e.args, fnEnv(env));
      if (r === undefined) {
        warn(env.ctx, `unknown function ${e.name}`);
        return 0;
      }
      spend(env.ctx, weight(r));
      return r;
    }
  }
}

// ---- the Runtime the commands see ----------------------------------------------------------------

function makeEnv(vars: Map<string, Value>, ctx: Ctx, kind: ScriptKind): Env {
  const env = { vars, ctx, kind, rt: undefined as unknown as Runtime } satisfies Env;
  env.rt = makeRuntime(env);
  return env;
}

function makeRuntime(env: Env): Runtime {
  const { ctx } = env;
  const o = ctx.opts;
  return {
    script: env.kind,
    space: o.space,
    model: o.model,
    plan: o.plan,
    state: o.state,
    buffer: o.buffer,
    value: (e) => evalExpr(e, env),
    number: (e) => num(evalExpr(e, env)),
    string: (e) => str(evalExpr(e, env)),
    numbers: (args, from = 0) => {
      const out: number[] = [];
      for (const a of args.slice(from)) {
        const v = evalExpr(a, env);
        if (isArray(v)) for (const x of v.data) out.push(num(x));
        else out.push(num(v));
      }
      return out;
    },
    keyword: (e) => (e.k === "ref" && e.ref.path.length === 0 ? e.ref.name : null),
    has: (e) => e.k === "ref" && findLV(e.ref, env) !== undefined,
    assign: (lv, v) => assignTo(lv, v, env),
    materials: o.materials!,
    attributeIndex: (kind, name) => {
      if (kind === "material") {
        const own = o.materials!.index(name);
        if (own !== undefined) return own;
      }
      if (kind === "texture") return o.materials!.textureIndex(name) ?? 0;
      return o.attributeIndex ? o.attributeIndex(kind, name) : 0;
    },
    warn: (what) => warn(ctx, what),
    spend: (n) => {
      if (Number.isFinite(n)) spend(ctx, n);
    },
    room: () => ctx.budget.left,
    binary: () => ctx.binary?.() ?? null,
  };
}

// ---- macros --------------------------------------------------------------------------------------

function resolveMacro(name: string, ctx: Ctx): MacroPart | null {
  const resolver = ctx.opts.macro;
  if (!resolver) return null;
  const cached = ctx.macros.get(name);
  if (cached !== undefined) return cached;
  // Try the name as given, then without and with the .gsm the packed files carry, in both cases.
  const base = name.replace(/\.gsm$/i, "");
  const forms = [...new Set([name, base, `${base}.gsm`, base.toLowerCase(), base.toUpperCase(), `${base.toLowerCase()}.gsm`, `${base.toUpperCase()}.gsm`])];
  let found: MacroPart | null = null;
  for (const f of forms) {
    found = resolver(f);
    if (found) break;
  }
  ctx.macros.set(name, found);
  return found;
}

function callMacro(c: Extract<Ins, { op: "call" }>, env: Env): void {
  const name = str(evalExpr(c.macro, env));
  const ctx = env.ctx;
  const part = resolveMacro(name, ctx);
  if (!part) {
    warn(ctx, `no macro ${name}`);
    return;
  }
  if (ctx.depth >= MAX_DEPTH) {
    warn(ctx, "macro depth");
    return;
  }
  // The macro's own variables: its defaults, then ALL (the caller's variables of its parameter names),
  // then the named values, then the positional ones in parameter order.
  const vars = new Map<string, Value>();
  for (const p of part.params) vars.set(p.name.toUpperCase(), copyFor(p.value, ctx));
  if (c.all) {
    for (const p of part.params) {
      const k = p.name.toUpperCase();
      const v = env.vars.get(k);
      if (v !== undefined) vars.set(k, copyFor(v, ctx));
    }
  }
  for (const n of c.named) vars.set(n.name.toUpperCase(), copyFor(evalExpr(n.value, env), ctx));
  const own = c.positional.length ? part.params.filter((p) => !ADDED_PARAMS.has(p.name.toUpperCase())) : [];
  c.positional.forEach((e, i) => {
    const p = own[i];
    if (p) vars.set(p.name.toUpperCase(), copyFor(evalExpr(e, env), ctx));
  });

  const sub: Ctx = { ...ctx, depth: ctx.depth + 1, binary: part.binary };
  const state = ctx.opts.state;
  const savedState = { ...state };
  const space = ctx.opts.space;
  const depth = space.depth();
  const base = space.base;
  // The macro's transformations start above its caller's: DEL and DEL TOP inside it cannot reach the caller's.
  space.base = depth;
  const runScript = (prog: Program, kind: ScriptKind): Value[] => exec(prog, makeEnv(vars, sub, kind));
  let rets: Value[] = [];
  // A macro starts with an empty PUT/GET buffer: it doesn't see its caller's values (a door handle macro
  // would read a frame's leftover outline as its path). What it leaves comes back after the caller's,
  // for the caller to GET (m_DSProfiles puts a downspout's outline for the gutter that calls it).
  const buffer = ctx.opts.buffer;
  const callersBuffer = buffer.splice(0);
  const { materials } = ctx.opts;
  if (materials) materials.macros++;
  try {
    // The macro's script of the caller's kind, which holds its master in front of it (see MacroPart);
    // from a master script, or when it has no script of that kind, only the master runs.
    if (env.kind === "3d" && part.script3d) rets = runScript(part.script3d, "3d");
    else if (env.kind === "2d" && part.script2d) rets = runScript(part.script2d, "2d");
    else if (part.master) rets = runScript(part.master, "master");
  } finally {
    if (materials) materials.macros--;
    space.restore(depth);
    space.base = base;
    Object.assign(state, savedState);
    buffer.unshift(...callersBuffer);
  }
  c.returned.forEach((lv, i) => {
    if (i < rets.length) assignTo(lv, rets[i], env);
  });
}

// ---- the program counter -------------------------------------------------------------------------

/** Where a label's instruction is: by the label as written, then by its name in any case (GDL names are not case-sensitive). */
function labelIndex(prog: Program, label: Value): { key: string; at: number | undefined } {
  const key = typeof label === "number" ? String(label) : typeof label === "string" ? label : "";
  let at = prog.labels.get(key) ?? prog.labels.get(key.toUpperCase());
  if (at === undefined) {
    const up = key.toUpperCase();
    for (const [k, v] of prog.labels) {
      if (k.toUpperCase() === up) {
        at = v;
        break;
      }
    }
  }
  return { key, at };
}

function exec(prog: Program, env: Env): Value[] {
  const ins = prog.ins;
  const ctx = env.ctx;
  const gosub: number[] = [];
  const loops = new Map<number, { to: number; step: number }>();
  let returned: Value[] = [];
  let ip = 0;
  while (ip < ins.length) {
    if (ctx.budget.left <= 0) {
      warn(ctx, "budget");
      break;
    }
    ctx.budget.left--;
    const i = ins[ip];
    let next = ip + 1;
    try {
      switch (i.op) {
        case "assign":
          assignTo(i.target, evalExpr(i.value, env), env);
          break;
        case "jump":
          next = i.to;
          break;
        case "jumpIfNot":
          if (!truthy(evalExpr(i.cond, env))) next = i.to;
          break;
        case "goto":
        case "gosub": {
          const label = labelIndex(prog, evalExpr(i.label, env));
          if (label.at === undefined) {
            warn(ctx, `unknown label ${label.key}`);
            next = ins.length;
            break;
          }
          if (i.op === "gosub") gosub.push(ip + 1);
          next = label.at;
          break;
        }
        case "return":
          next = gosub.length ? (gosub.pop() as number) : ins.length;
          break;
        case "for": {
          const from = num(evalExpr(i.from, env));
          const to = num(evalExpr(i.to, env));
          let step = i.step ? num(evalExpr(i.step, env)) : 1;
          if (step === 0) {
            warn(ctx, "FOR step 0");
            step = 1;
          }
          assignTo(i.v, from, env);
          const runs = step > 0 ? from <= to + LOOP_EPS : from >= to - LOOP_EPS;
          if (!runs) next = i.exit;
          else loops.set(ip, { to, step });
          break;
        }
        case "next": {
          const f = ins[i.loop];
          const st = loops.get(i.loop);
          if (!st || f.op !== "for") {
            warn(ctx, "NEXT without FOR");
            break;
          }
          const v = num(readLV(f.v, env)) + st.step;
          assignTo(f.v, v, env);
          const again = st.step > 0 ? v <= st.to + LOOP_EPS : v >= st.to - LOOP_EPS;
          if (again) next = i.loop + 1;
          break;
        }
        case "end":
          returned = i.values.map((e) => copyFor(evalExpr(e, env), ctx));
          next = ins.length;
          break;
        case "cmd": {
          let fn = commandOf(i.name);
          if (!fn && i.name.includes("{")) fn = commandOf(i.name.replace(/\{[^}]*\}$/, ""));
          if (fn) fn(env.rt, i.args);
          else if (!isSilent(i.name)) warn(ctx, `unknown command ${i.name}`);
          break;
        }
        case "call":
          callMacro(i, env);
          break;
        case "parameters":
          for (const it of i.items) assignTo({ name: it.name, path: [] }, evalExpr(it.value, env), env);
          break;
        case "dim":
          for (const it of i.items) env.vars.set(it.name.toUpperCase(), makeArray(it.dims, env));
          break;
        case "dict":
          for (const n of i.names) env.vars.set(n.toUpperCase(), { kind: "dict", map: new Map() });
          break;
      }
    } catch (err) {
      // A command that breaks on a malformed script is counted, not thrown: the part still comes in.
      warn(ctx, `error: ${err instanceof Error ? err.message : String(err)}`);
    }
    ip = next;
  }
  return returned;
}

/** DIM a[] (dynamic), a[n] (static), a[r][c] (static two-dimensional): zeros, or a dynamic array with nothing in it. */
function makeArray(dims: readonly Expr[], env: Env): GdlArray {
  // A NaN size is 0 (it used to reach new Array, which threw an error worded by the engine, and the run counted it).
  const sizes = dims.map((d) => {
    const n = Math.floor(num(evalExpr(d, env)));
    return Number.isNaN(n) ? 0 : Math.max(0, n);
  });
  const empty = (): GdlArray => ({ kind: "array", rows: 0, cols: 0, data: [], dynamic: true });
  if (sizes.length === 0 || sizes[0] === 0) {
    if (sizes.length === 2) return { kind: "array", rows: 0, cols: sizes[1], data: [], dynamic: true };
    return empty();
  }
  const rows = sizes[0];
  const cols = sizes.length >= 2 ? sizes[1] : 0;
  const count = rows * Math.max(1, cols);
  if (count > MAX_ELEMS) {
    warn(env.ctx, "array too big");
    return empty();
  }
  // the zeros written are work the budget pays for, as the elements a write grows an array by are
  spend(env.ctx, count);
  return { kind: "array", rows, cols, data: new Array<Value>(count).fill(0), dynamic: false };
}

// ---- the commands that are interpreter business ---------------------------------------------------

/** A material, fill, line type or pen given either as its index or as its name. */
function indexOrName(rt: Runtime, e: Expr, kind: Parameters<Runtime["attributeIndex"]>[0]): number {
  const v = rt.value(e);
  if (typeof v === "string" && v.trim() !== "" && Number.isNaN(Number(v))) return rt.attributeIndex(kind, v);
  return Math.round(num(v));
}

/** Whether a command name is one this interpreter ignores on purpose (the interface, the definitions). */
function isSilent(name: string): boolean {
  return name.startsWith("UI_") || name.startsWith("DEFINE");
}

const at = (n: readonly number[], i: number, dflt = 0): number => n[i] ?? dflt;
const noop = (): void => {};

/** BUILDING_MATERIAL, SET BUILDING_MATERIAL: the building material, whose surface the following bodies are drawn in. */
const setBuildingMaterial: Command = (rt, args) => {
  if (!args.length) return;
  const v = rt.value(args[0]);
  const surface = rt.attributeIndex("buildingMaterialSurface", typeof v === "string" ? v : String(num(v)));
  if (surface > 0) rt.state.material = surface;
};

registerCommands({
  ADD: (rt, args) => {
    const n = rt.numbers(args);
    rt.space.push(translation(at(n, 0), at(n, 1), at(n, 2)));
  },
  ADDX: (rt, args) => rt.space.push(translation(at(rt.numbers(args), 0), 0, 0)),
  ADDY: (rt, args) => rt.space.push(translation(0, at(rt.numbers(args), 0), 0)),
  ADDZ: (rt, args) => rt.space.push(translation(0, 0, at(rt.numbers(args), 0))),
  ADD2: (rt, args) => {
    const n = rt.numbers(args);
    rt.space.push(translation(at(n, 0), at(n, 1), 0));
  },
  ROT: (rt, args) => {
    const n = rt.numbers(args);
    rt.space.push(rotationAxis(at(n, 0), at(n, 1), at(n, 2), at(n, 3)));
  },
  ROTX: (rt, args) => rt.space.push(rotationX(at(rt.numbers(args), 0))),
  ROTY: (rt, args) => rt.space.push(rotationY(at(rt.numbers(args), 0))),
  ROTZ: (rt, args) => rt.space.push(rotationZ(at(rt.numbers(args), 0))),
  ROT2: (rt, args) => rt.space.push(rotationZ(at(rt.numbers(args), 0))),
  MUL: (rt, args) => {
    const n = rt.numbers(args);
    rt.space.push(scaling(at(n, 0, 1), at(n, 1, 1), at(n, 2, 1)));
  },
  MULX: (rt, args) => rt.space.push(scaling(at(rt.numbers(args), 0, 1), 1, 1)),
  MULY: (rt, args) => rt.space.push(scaling(1, at(rt.numbers(args), 0, 1), 1)),
  MULZ: (rt, args) => rt.space.push(scaling(1, 1, at(rt.numbers(args), 0, 1))),
  MUL2: (rt, args) => {
    const n = rt.numbers(args);
    rt.space.push(scaling(at(n, 0, 1), at(n, 1, 1), 1));
  },
  // XFORM takes the twelve numbers of a 3×4 matrix, row by row (the rows x, y, z); missing ones are the identity's.
  XFORM: (rt, args) => {
    const n = rt.numbers(args);
    if (n.length < 12) rt.warn("XFORM");
    const m: Mat = Array.from({ length: 12 }, (_, k) => n[k] ?? IDENTITY[k]);
    rt.space.push(m);
  },
  DEL: (rt, args) => {
    const n = args.length ? rt.number(args[0]) : 1;
    const begin = args.length > 1 ? rt.number(args[1]) : undefined;
    rt.space.del(n, begin);
  },
  "DEL TOP": (rt) => rt.space.delTop(),
  PEN: (rt, args) => {
    if (args.length) rt.state.pen = indexOrName(rt, args[0], "pen");
  },
  MATERIAL: (rt, args) => {
    if (args.length) rt.state.material = indexOrName(rt, args[0], "material");
  },
  BUILDING_MATERIAL: setBuildingMaterial,
  "SET BUILDING_MATERIAL": setBuildingMaterial,
  // DEFINE MATERIAL name type, surface red, green, blue, …: a material of the part's own. Types 0, 10
  // and 20 give the surface's colour, then ambient, diffuse, specular and transparency…, 20 (and 10)
  // ending with a fill, its colour and a texture; types 1-7 (and 11-17) a kind (glass: 4) and the
  // colour, 11-17 then a fill, its colour and a texture. ADDITIONAL_DATA ends the list.
  "DEFINE MATERIAL": (rt, args) => {
    if (args.length < 2) return;
    const name = rt.string(args[0]);
    const type = rt.number(args[1]);
    const rest = args.slice(2);
    const stop = rest.findIndex((e) => rt.keyword(e)?.toUpperCase() === "ADDITIONAL_DATA");
    const v = rt.numbers(stop < 0 ? rest : rest.slice(0, stop));
    const clamp = (x: number | undefined): number => (x === undefined || !Number.isFinite(x) ? 0 : Math.min(1, Math.max(0, x)));
    const kind = type % 10;
    const general = kind === 0;
    const texture = general ? (type >= 10 ? v[18] : undefined) : type >= 10 ? v[5] : undefined;
    const mask = texture !== undefined && texture > 0 ? rt.materials.textureMask(texture) : undefined;
    const picture = mask !== undefined ? rt.materials.texturePicture(texture!) : undefined;
    rt.materials.define(name, {
      rgb: [clamp(v[0]), clamp(v[1]), clamp(v[2])],
      transparency: general ? clamp(v[6]) : kind === 4 ? 0.7 : 0,
      textured: mask !== undefined,
      cutOut: mask !== undefined && (mask & 1) === 1,
      ...(picture ? { picture } : {}),
    });
  },
  // DEFINE TEXTURE name picture, width, height, mask, angle: a picture a material can be painted with
  "DEFINE TEXTURE": (rt, args) => {
    if (args.length < 1) return;
    const name = rt.string(args[0]);
    const mask = args.length > 4 ? rt.number(args[4]) : 0;
    if (args.length < 4) return void rt.materials.defineTexture(name, mask);
    const shown = rt.value(args[1]);
    const width = rt.number(args[2]);
    const height = rt.number(args[3]);
    const { file, macros } = rt.materials;
    const key = typeof shown === "string" ? shown.trim() : typeof shown === "number" && Number.isInteger(shown) && shown > 0 && file && !macros ? `${file}#${shown}` : "";
    rt.materials.defineTexture(name, mask, key && width > 0 && width < 1e6 && height > 0 && height < 1e6 ? { key, width, height } : undefined);
  },
  "SET MATERIAL": (rt, args) => {
    if (args.length) rt.state.material = indexOrName(rt, args[0], "material");
  },
  // RESOL, TOLER and RADIUS each replace the others: the last one set says how arcs are divided.
  RESOL: (rt, args) => {
    rt.state.resol = rt.number(args[0] ?? { k: "num", v: 36 });
    rt.state.toler = null;
    rt.state.radius = null;
  },
  TOLER: (rt, args) => {
    rt.state.toler = rt.number(args[0] ?? { k: "num", v: 0 });
    rt.state.radius = null;
  },
  RADIUS: (rt, args) => {
    const n = rt.numbers(args);
    rt.state.radius = { min: at(n, 0), max: at(n, 1, at(n, 0)) };
    rt.state.toler = null;
  },
  MODEL: (rt, args) => {
    const k = args.length ? rt.keyword(args[0]) : null;
    if (k === "SOLID") rt.state.model = "solid";
    else if (k === "SURFACE") rt.state.model = "surface";
    else if (k === "WIRE") rt.state.model = "wire";
    else rt.warn("MODEL");
  },
  SHADOW: (rt, args) => {
    const k = args.length ? rt.keyword(args[0]) : null;
    if (k === "ON") rt.state.shadow = true;
    else if (k === "OFF") rt.state.shadow = false;
    else rt.state.shadow = args.length ? truthy(rt.value(args[0])) : true;
  },
  // An array (what USE(n) or GET(n) of more than one value gives back) puts its values one by one:
  // "put use(2), STATUS_END, 0" repeats a contour's first point, as Railing Profile_m closes its section.
  PUT: (rt, args) => {
    for (const a of args) {
      const v = rt.value(a);
      if (isArray(v)) for (const x of v.data) rt.buffer.push(copyValue(x));
      else rt.buffer.push(copyValue(v));
    }
  },
  // Commands that record nothing here: the host has no use for them yet, and they must not stop a part.
  // The 2D attribute, text and hotspot commands are prims2d.ts's.
  PRINT: noop,
  HOTSPOT: noop,
  HOTLINE: noop,
  HOTARC: noop,
  VALUES: noop,
  "VALUES{2}": noop,
  LOCK: noop,
  HIDEPARAMETER: noop,
  FILE_DEPENDENCE: noop,
  RICHTEXT: noop,
  SECT_FILL: noop,
  SECT_ATTRS: noop,
  // the niche a door or window cuts in its wall: the importer cuts the wall's opening itself
  WALLNICHE: noop,
});

/** Runs a compiled script to its end, its END or its EXIT, and returns the values END gave. Never throws: a failing command is counted. */
export function run(program: Program, given: RunOptions): { readonly returned: Value[] } {
  const opts: RunOptions = given.materials ? given : { ...given, materials: new PartMaterials() };
  const ctx: Ctx = {
    opts,
    budget: opts.budget ?? { left: DEFAULT_BUDGET },
    depth: opts.depth ?? 0,
    warnings: opts.warnings ?? new Map(),
    macros: new Map(),
    binary: opts.binary,
  };
  const env = makeEnv(opts.vars, ctx, opts.script);
  return { returned: exec(program, env) };
}
