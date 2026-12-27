// AutoLISP values, errors and small helpers. Plain TypeScript: no DOM, runs under Node and in the browser.
// nil is null, T is the symbol T, INT is bigint (32-bit), REAL is number, STR is string.

import type { Interp } from "./eval.ts";
import { prin1 } from "./printer.ts";

/** An AutoLISP error, worded the way AutoCAD words it. */
export class LispError extends Error {
  /** Line of the top-level form that failed. */
  line?: number;
  /** Source file name when the form came from load or from run(text, fileName). */
  file?: string;
  /** User function names active when the error was raised, most recent first. */
  frames?: string[];

  constructor(message: string, line?: number) {
    super(message);
    this.name = "LispError";
    this.line = line;
  }
}

/**
 * vl-exit-with-value: the program ends here and gives the value, without an error. *error* is not called
 * and nothing is shown; the file or command that was running gives the value as its result.
 */
export class LispExit extends LispError {
  readonly value: Val;

  constructor(value: Val) {
    super("quit / exit abort");
    this.name = "LispExit";
    this.value = value;
  }
}

export class Sym {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }
}

const symbols = new Map<string, Sym>();

/** The interned symbol for a name. Symbols are case-insensitive, so the name is kept in upper case. */
export function sym(name: string): Sym {
  const key = name.toUpperCase();
  let s = symbols.get(key);
  if (s === undefined) {
    s = new Sym(key);
    symbols.set(key, s);
  }
  return s;
}

export const T = sym("T");

export class Cons {
  car: Val;
  cdr: Val;

  constructor(car: Val, cdr: Val) {
    this.car = car;
    this.cdr = cdr;
  }
}

export function cons(a: Val, d: Val): Cons {
  return new Cons(a, d);
}

/** Builds a list from an array, ending in tail (nil by default; a non-nil tail makes a dotted list). */
export function fromArray(items: Val[], tail: Val = null): Val {
  let r = tail;
  for (let i = items.length - 1; i >= 0; i--) r = new Cons(items[i], r);
  return r;
}

export function list(...items: Val[]): Val {
  return fromArray(items);
}

/** The elements of a list. An improper list throws "bad list" unless allowImproper is set (the tail is then dropped). */
export function toArray(v: Val, allowImproper = false): Val[] {
  const out: Val[] = [];
  let cur: Val = v;
  while (cur instanceof Cons) {
    out.push(cur.car);
    cur = cur.cdr;
  }
  if (cur !== null && !allowImproper) {
    if (v instanceof Cons) throw new LispError("bad list");
    throw new LispError(`bad argument type: listp: ${prin1(v)}`);
  }
  return out;
}

export class Subr {
  readonly name: string;
  readonly fn: (args: Val[], it: Interp) => Val | Promise<Val>;

  constructor(name: string, fn: (args: Val[], it: Interp) => Val | Promise<Val>) {
    this.name = name;
    this.fn = fn;
  }
}

/** A user function, made by defun, defun-q or lambda. */
export class Usubr {
  readonly name: string;
  readonly params: Sym[];
  readonly locals: Sym[];
  readonly body: Val[];

  constructor(name: string, params: Sym[], locals: Sym[], body: Val[]) {
    this.name = name;
    this.params = params;
    this.locals = locals;
    this.body = body;
  }
}

/** An entity name. */
export class Ename {
  readonly id: string;

  constructor(id: string) {
    this.id = id;
  }
}

/** A selection set. */
export class PickSet {
  readonly ids: string[];

  constructor(ids: string[]) {
    this.ids = ids;
  }
}

/** An open file. */
export class FileDesc {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }
}

/** A VLA object (the COM-style wrapper around an entity or a drawing object). */
export class VlaObject {
  readonly kind: string;
  readonly ref: unknown;
  props?: Record<string, Val>;

  constructor(kind: string, ref: unknown, props?: Record<string, Val>) {
    this.kind = kind;
    this.ref = ref;
    this.props = props;
  }
}

export class Variant {
  readonly vt: number;
  readonly value: Val;

  constructor(vt: number, value: Val) {
    this.vt = vt;
    this.value = value;
  }
}

export class SafeArray {
  readonly vt: number;
  readonly dims: [number, number][];
  readonly items: Val[];

  constructor(vt: number, dims: [number, number][], items: Val[]) {
    this.vt = vt;
    this.dims = dims;
    this.items = items;
  }
}

/** What vl-catch-all-apply returns when the call raised an error. */
export class CatchAllError {
  readonly message: string;

  constructor(message: string) {
    this.message = message;
  }
}

export type Val =
  | null
  | bigint
  | number
  | string
  | Sym
  | Cons
  | Subr
  | Usubr
  | Ename
  | PickSet
  | FileDesc
  | VlaObject
  | Variant
  | SafeArray
  | CatchAllError;

/** Throws "too few arguments" or "too many arguments" unless the count is within [min, max]. */
export function checkArgs(args: unknown[], min: number, max: number = min): void {
  if (args.length < min) throw new LispError("too few arguments");
  if (args.length > max) throw new LispError("too many arguments");
}

export function isTrue(v: Val): boolean {
  return v !== null;
}

export function isNumeric(v: Val): v is bigint | number {
  return typeof v === "bigint" || typeof v === "number";
}

/** A JavaScript number from an INT or REAL. */
export function num(v: Val, _fnName?: string): number {
  if (typeof v === "bigint" || typeof v === "number") return Number(v);
  throw new LispError(`bad argument type: numberp: ${prin1(v)}`);
}

/** An INT (bigint). A REAL is refused, as AutoCAD refuses it for integer-only arguments. */
export function int(v: Val, _fnName?: string): bigint {
  if (typeof v === "bigint") return v;
  throw new LispError(`bad argument type: fixnump: ${prin1(v)}`);
}

export function str(v: Val, _fnName?: string): string {
  if (typeof v === "string") return v;
  throw new LispError(`bad argument type: stringp: ${prin1(v)}`);
}

/** The type symbol that the type function returns: INT, REAL, STR, SYM, LIST and so on. nil gives nil. */
export function typeName(v: Val): Val {
  if (v === null) return null;
  if (typeof v === "bigint") return sym("INT");
  if (typeof v === "number") return sym("REAL");
  if (typeof v === "string") return sym("STR");
  if (v instanceof Sym) return sym("SYM");
  if (v instanceof Cons) return sym("LIST");
  if (v instanceof Subr) return sym("SUBR");
  if (v instanceof Usubr) return sym("USUBR");
  if (v instanceof Ename) return sym("ENAME");
  if (v instanceof PickSet) return sym("PICKSET");
  if (v instanceof FileDesc) return sym("FILE");
  if (v instanceof VlaObject) return sym("VLA-OBJECT");
  if (v instanceof Variant) return sym("VARIANT");
  if (v instanceof SafeArray) return sym("SAFEARRAY");
  return sym("VLA-ERROR");
}

/** A point as [x, y, z] from a list of two or three numbers (z is 0 when absent). */
export function point(v: Val): [number, number, number] {
  const bad = (): LispError => new LispError(`bad argument type: point: ${prin1(v)}`);
  if (!(v instanceof Cons)) throw bad();
  const xs: number[] = [];
  let cur: Val = v;
  while (cur instanceof Cons) {
    if (!isNumeric(cur.car)) throw bad();
    xs.push(Number(cur.car));
    cur = cur.cdr;
  }
  if (cur !== null || (xs.length !== 2 && xs.length !== 3)) throw bad();
  return [xs[0], xs[1], xs.length === 3 ? xs[2] : 0];
}

export function pointVal(p: [number, number, number]): Val {
  return fromArray([p[0], p[1], p[2]]);
}

/**
 * AutoLISP equal: deep comparison of lists; numbers within fuzz of each other are equal (INT pairs compare exactly).
 */
export function equalVals(a: Val, b: Val, fuzz = 1e-10): boolean {
  if (isNumeric(a) && isNumeric(b)) {
    if (typeof a === "bigint" && typeof b === "bigint") return a === b;
    return Math.abs(Number(a) - Number(b)) <= fuzz;
  }
  if (a instanceof Cons && b instanceof Cons) {
    let x: Val = a;
    let y: Val = b;
    while (x instanceof Cons && y instanceof Cons) {
      if (!equalVals(x.car, y.car, fuzz)) return false;
      x = x.cdr;
      y = y.cdr;
    }
    return equalVals(x, y, fuzz);
  }
  return a === b;
}

/** AutoLISP eq: identity. Numbers and strings compare by value here (a simplification, see the check). */
export function eqVals(a: Val, b: Val): boolean {
  if (a instanceof Ename && b instanceof Ename) return a.id === b.id;
  return a === b;
}
