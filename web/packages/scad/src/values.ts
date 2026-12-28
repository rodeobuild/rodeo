// OpenSCAD's values (numbers, booleans, strings, lists, ranges, function values, undef), its arithmetic on them and its
// built-in functions. Deliberately like SketchCraft's evaluator (MIT, see ../NOTICES.md), with matrix arithmetic,
// search, lookup and rands besides.

import type { Expr, Param } from "./parser.ts";
import type { Scope } from "./scope.ts";

export class Range {
  readonly from: number;
  readonly step: number;
  readonly to: number;
  constructor(from: number, step: number, to: number) {
    this.from = from;
    this.step = step;
    this.to = to;
  }
  /** how many values it gives (0 for a range that runs the wrong way) */
  get count(): number {
    const n = (this.to - this.from) / this.step;
    return this.step !== 0 && Number.isFinite(n) && n >= -1e-9 && Number.isFinite(this.from) ? Math.floor(n + 1e-9) + 1 : 0;
  }
  at(i: number): number {
    return this.from + this.step * i;
  }
}

export class Func {
  readonly params: readonly Param[];
  readonly body: Expr;
  readonly scope: Scope;
  constructor(params: readonly Param[], body: Expr, scope: Scope) {
    this.params = params;
    this.body = body;
    this.scope = scope;
  }
}

export type Value = number | boolean | string | undefined | Range | Func | readonly Value[];

export const isList = (v: Value): v is readonly Value[] => Array.isArray(v);
export const num = (v: Value): number | undefined => (typeof v === "number" ? v : undefined);

export function truthy(v: Value): boolean {
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string" || isList(v)) return v.length > 0;
  return v === true || v instanceof Range || v instanceof Func;
}

/** A number as OpenSCAD prints it: six significant digits. */
export function numText(n: number): string {
  if (Number.isNaN(n)) return "nan";
  if (!Number.isFinite(n)) return n > 0 ? "inf" : "-inf";
  if (n === 0) return "0";
  const s = n.toPrecision(6);
  const [digits, exp] = s.split("e");
  const trimmed = digits!.includes(".") ? digits!.replace(/\.?0+$/, "") : digits!;
  return exp === undefined ? trimmed : `${trimmed}e${exp}`;
}

export function show(v: Value, quoted = false, deep = 0): string {
  if (v === undefined) return "undef";
  if (typeof v === "boolean") return String(v);
  if (typeof v === "number") return numText(v);
  if (typeof v === "string") return quoted ? `"${v}"` : v;
  if (v instanceof Range) return `[${numText(v.from)} : ${numText(v.step)} : ${numText(v.to)}]`;
  if (v instanceof Func) return "function(...)";
  return deep > 50 ? "[...]" : `[${v.map((x) => show(x, true, deep + 1)).join(", ")}]`;
}

export function equal(a: Value, b: Value): boolean {
  if (isList(a)) return isList(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (a instanceof Range) return b instanceof Range && a.from === b.from && a.step === b.step && a.to === b.to;
  return a === b;
}

function compare(op: string, a: Value, b: Value): Value {
  if ((typeof a !== "number" || typeof b !== "number") && (typeof a !== "string" || typeof b !== "string")) return undefined;
  return op === "<" ? a < b : op === "<=" ? a <= b : op === ">" ? a > b : a >= b;
}

function addSub(a: Value, b: Value, sign: number): Value {
  if (typeof a === "number" && typeof b === "number") return a + sign * b;
  if (!isList(a) || !isList(b)) return undefined;
  const n = Math.min(a.length, b.length);
  const out: Value[] = new Array<Value>(n);
  for (let i = 0; i < n; i++) out[i] = addSub(a[i], b[i], sign);
  return out;
}

export function scaled(a: Value, k: number): Value {
  if (typeof a === "number") return a * k;
  return isList(a) ? a.map((x) => scaled(x, k)) : undefined;
}

function dot(a: readonly Value[], b: readonly Value[]): number | undefined {
  if (a.length !== b.length) return undefined;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (typeof x !== "number" || typeof y !== "number") return undefined;
    sum += x * y;
  }
  return sum;
}

/** `*`: numbers, a number and a vector, two vectors (their dot product), and matrices with either. */
function times(a: Value, b: Value, spend: (n: number) => void): Value {
  if (typeof a === "number") return typeof b === "number" ? a * b : scaled(b, a);
  if (typeof b === "number") return scaled(a, b);
  if (!isList(a) || !isList(b) || !a.length || !b.length) return undefined;
  if (isList(a[0])) {
    // a matrix times a vector, or a matrix
    spend(a.length * b.length);
    return isList(b[0]) ? a.map((row) => times(row, b, spend)) : a.map((row) => (isList(row) ? dot(row, b) : undefined));
  }
  if (isList(b[0])) {
    spend(a.length * b.length);
    return b[0].map((_, i) => dot(a, b.map((row) => (isList(row) ? row[i] : undefined))));
  }
  return dot(a, b);
}

export function arithmetic(op: string, a: Value, b: Value, spend: (n: number) => void): Value {
  switch (op) {
    case "==":
      return equal(a, b);
    case "!=":
      return !equal(a, b);
    case "+":
    case "-":
      if (isList(a)) spend(a.length);
      return addSub(a, b, op === "+" ? 1 : -1);
    case "*":
      if (isList(a)) spend(a.length);
      return times(a, b, spend);
    case "/":
      if (typeof b === "number") return scaled(a, 1 / b) !== undefined && typeof a === "number" ? a / b : scaled(a, 1 / b);
      return typeof a === "number" && isList(b) ? b.map((x) => (typeof x === "number" ? a / x : undefined)) : undefined;
    case "%":
      return typeof a === "number" && typeof b === "number" ? a % b : undefined;
    case "^":
      return typeof a === "number" && typeof b === "number" ? a ** b : undefined;
    default:
      return compare(op, a, b);
  }
}

export function indexOf(base: Value, at: Value): Value {
  if (typeof at !== "number") return undefined;
  const i = Math.floor(at);
  if (i < 0) return undefined;
  if (isList(base) || typeof base === "string") return base[i];
  if (base instanceof Range) return i === 0 ? base.from : i === 1 ? base.step : i === 2 ? base.to : undefined;
  return undefined;
}

/** sine of degrees, exact at the angles whose sine is rational, as a script's `cos(90) == 0` expects */
export function sinDeg(deg: number): number {
  const a = ((deg % 360) + 360) % 360;
  if (a % 30 === 0) {
    const exact = [0, 0.5, undefined, 1, undefined, 0.5, 0, -0.5, undefined, -1, undefined, -0.5][a / 30];
    if (exact !== undefined) return exact;
  }
  return Math.sin((a * Math.PI) / 180);
}
export const cosDeg = (deg: number): number => sinDeg(deg + 90);

const RAD = 180 / Math.PI;
const ONE: Record<string, (x: number) => number> = {
  abs: Math.abs,
  sign: Math.sign,
  floor: Math.floor,
  ceil: Math.ceil,
  round: (x) => Math.sign(x) * Math.round(Math.abs(x)),
  sqrt: Math.sqrt,
  ln: Math.log,
  log: Math.log10,
  exp: Math.exp,
  sin: sinDeg,
  cos: cosDeg,
  tan: (x) => sinDeg(x) / cosDeg(x),
  asin: (x) => Math.asin(x) * RAD,
  acos: (x) => Math.acos(x) * RAD,
  atan: (x) => Math.atan(x) * RAD,
};

function extreme(vals: readonly Value[], f: (a: number, b: number) => number): Value {
  const list = vals.length === 1 && isList(vals[0]) ? vals[0] : vals;
  let out: number | undefined;
  for (const v of list) {
    if (typeof v !== "number") return undefined;
    out = out === undefined ? v : f(out, v);
  }
  return out;
}

function search(match: Value, table: Value, returns: number, column: number): Value {
  const find = (m: Value): number[] => {
    const out: number[] = [];
    const n = typeof table === "string" || isList(table) ? table.length : 0;
    for (let i = 0; i < n && (returns === 0 || out.length < returns); i++) {
      const row: Value = (table as string | readonly Value[])[i];
      if (equal(row, m) || (isList(row) && equal(row[column], m))) out.push(i);
    }
    return out;
  };
  if (typeof match === "number") return find(match);
  const keys: readonly Value[] | undefined = typeof match === "string" ? [...match] : isList(match) ? match : undefined;
  if (!keys) return undefined;
  if (returns !== 1) return keys.map(find);
  // one result each: a string's characters not found are left out, a list's are []
  const out: Value[] = [];
  for (const k of keys) {
    const found = find(k);
    if (found.length) out.push(found[0]);
    else if (typeof match !== "string") out.push([]);
  }
  return out;
}

function lookup(key: Value, table: Value): Value {
  if (typeof key !== "number" || !isList(table)) return undefined;
  let below: readonly [number, number] | undefined;
  let above: readonly [number, number] | undefined;
  for (const row of table) {
    if (!isList(row) || typeof row[0] !== "number" || typeof row[1] !== "number") continue;
    const at = [row[0], row[1]] as const;
    if (at[0] <= key && (!below || at[0] > below[0])) below = at;
    if (at[0] >= key && (!above || at[0] < above[0])) above = at;
  }
  if (!below || !above) return (below ?? above)?.[1];
  return above[0] === below[0] ? below[1] : below[1] + ((above[1] - below[1]) * (key - below[0])) / (above[0] - below[0]);
}

/** `rands`: the same numbers each time a file is read (mulberry32), seeded or not. */
function rands(min: number, max: number, count: number, seed: number, spend: (n: number) => void): Value {
  const n = Math.max(0, Math.floor(count)) || 0;
  spend(n);
  let a = (Math.floor(seed * 65536) ^ 0x6d2b79f5) >>> 0;
  return Array.from({ length: n }, () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return min + (max - min) * (((t ^ (t >>> 14)) >>> 0) / 4294967296);
  });
}

/** A built-in function on its arguments' values; `known` is false for a name that is none. */
export function builtin(name: string, v: readonly Value[], spend: (n: number) => void): { readonly known: boolean; readonly value?: Value } {
  const a = v[0];
  const give = (value: Value): { known: true; value: Value } => ({ known: true, value });
  const one = ONE[name];
  if (one) return give(typeof a === "number" ? one(a) : undefined);
  switch (name) {
    case "atan2":
      return give(typeof a === "number" && typeof v[1] === "number" ? Math.atan2(a, v[1]) * RAD : undefined);
    case "pow":
      return give(typeof a === "number" && typeof v[1] === "number" ? a ** v[1] : undefined);
    case "min":
      return give(extreme(v, Math.min));
    case "max":
      return give(extreme(v, Math.max));
    case "norm": {
      const sq = isList(a) ? dot(a, a) : undefined;
      return give(sq === undefined ? undefined : Math.sqrt(sq));
    }
    case "cross": {
      const b = v[1];
      if (!isList(a) || !isList(b)) return give(undefined);
      const [x1, y1, z1] = a as readonly number[];
      const [x2, y2, z2] = b as readonly number[];
      if (a.length === 2) return give(x1! * y2! - y1! * x2!);
      return give([y1! * z2! - z1! * y2!, z1! * x2! - x1! * z2!, x1! * y2! - y1! * x2!]);
    }
    case "len":
      return give(isList(a) || typeof a === "string" ? a.length : undefined);
    case "concat": {
      const out: Value[] = [];
      for (const x of v) {
        if (isList(x)) {
          spend(x.length);
          for (const y of x) out.push(y);
        } else out.push(x);
      }
      return give(out);
    }
    case "str": {
      let out = "";
      for (const x of v) {
        out += show(x);
        spend(out.length >> 4);
      }
      return give(out);
    }
    case "chr": {
      let out = "";
      const walk = (x: Value): void => {
        if (typeof x === "number" && x > 0 && x <= 0x10ffff) out += String.fromCodePoint(x);
        else if (isList(x)) x.forEach(walk);
        else if (x instanceof Range) for (let i = 0; i < Math.min(x.count, 100000); i++) walk(x.at(i));
      };
      v.forEach(walk);
      spend(out.length);
      return give(out);
    }
    case "ord":
      return give(typeof a === "string" ? a.codePointAt(0) : undefined);
    case "search":
      spend(isList(v[1]) || typeof v[1] === "string" ? v[1].length : 1);
      return give(search(a, v[1], num(v[2]) ?? 1, num(v[3]) ?? 0));
    case "lookup":
      return give(lookup(a, v[1]));
    case "rands":
      return give(rands(num(a) ?? 0, num(v[1]) ?? 1, num(v[2]) ?? 1, num(v[3]) ?? 1, spend));
    case "is_undef":
      return give(a === undefined);
    case "is_bool":
      return give(typeof a === "boolean");
    case "is_num":
      return give(typeof a === "number" && !Number.isNaN(a));
    case "is_string":
      return give(typeof a === "string");
    case "is_list":
      return give(isList(a));
    case "is_function":
      return give(a instanceof Func);
    case "version":
      return give([2021, 1, 0]);
    case "version_num":
      return give(20210100);
  }
  return { known: false };
}
