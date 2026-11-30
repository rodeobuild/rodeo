// Numbers, comparisons, predicates, geometry, console output and environment functions.

import {
  Cons,
  LispError,
  T,
  checkArgs,
  eqVals,
  equalVals,
  int,
  isNumeric,
  isTrue,
  num,
  point,
  pointVal,
  str,
  sym,
  type Val,
  fromArray,
} from "../types.ts";
import { prin1, princ } from "../printer.ts";
import { readOne } from "../reader.ts";
import type { Interp } from "../eval.ts";
import { emitText } from "./files.ts";

/** Wraps an INT to 32 bits. */
function wrap(x: bigint): bigint {
  return BigInt.asIntN(32, x);
}

/** A number argument, checked. */
function numArg(v: Val): bigint | number {
  if (isNumeric(v)) return v;
  throw new LispError(`bad argument type: numberp: ${prin1(v)}`);
}

/** Left-to-right arithmetic: two INTs stay INT (32-bit wrap), anything with a REAL gives a REAL. */
function fold(args: Val[], iop: (x: bigint, y: bigint) => bigint, rop: (x: number, y: number) => number): Val {
  let acc = numArg(args[0]);
  for (let i = 1; i < args.length; i++) {
    const y = numArg(args[i]);
    if (typeof acc === "bigint" && typeof y === "bigint") acc = wrap(iop(acc, y));
    else acc = rop(Number(acc), Number(y));
  }
  return acc;
}

function divide(x: bigint, y: bigint): bigint {
  if (y === 0n) throw new LispError("divide by zero");
  return x / y;
}

function divideReal(x: number, y: number): number {
  if (y === 0) throw new LispError("divide by zero");
  return x / y;
}

/**
 * AutoLISP's = and /= take any values, as real programs use them: (= nil x), (= "" s), (= 'ENAME (type e)).
 * Two numbers compare by value; anything else compares as equal or not (nil against a number is not equal).
 */
function sameValue(a: Val, b: Val): boolean {
  if (isNumeric(a) && isNumeric(b)) return compare(a, b) === 0;
  if (isNumeric(a) || isNumeric(b)) return false;
  if (a instanceof Cons || b instanceof Cons) return equalVals(a, b, 0);
  return eqVals(a, b);
}

/** Compares two numbers, or two strings. */
function compare(a: Val, b: Val): number {
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  const x = numArg(a);
  const y = numArg(b);
  if (typeof x === "bigint" && typeof y === "bigint") return x < y ? -1 : x > y ? 1 : 0;
  const nx = Number(x);
  const ny = Number(y);
  return nx < ny ? -1 : nx > ny ? 1 : 0;
}

/** True when every adjacent pair of arguments passes the test. */
function chain(args: Val[], test: (c: number) => boolean): Val {
  for (let i = 1; i < args.length; i++) if (!test(compare(args[i - 1], args[i]))) return null;
  return T;
}

function realOf(v: Val): number {
  return num(v);
}

/** A point with the same number of coordinates as src (a 2D point stays 2D). */
function pointLike(src: Val, xyz: [number, number, number]): Val {
  return listLength(src) === 3 ? pointVal(xyz) : fromArray([xyz[0], xyz[1]]);
}

function listLength(v: Val): number {
  let n = 0;
  let cur: Val = v;
  while (cur instanceof Cons) {
    n++;
    cur = cur.cdr;
  }
  return n;
}

/** Integer power by repeated squaring, wrapping to 32 bits at each step. */
function powInt(base: bigint, exp: bigint): bigint {
  let result = 1n;
  let b = wrap(base);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = wrap(result * b);
    b = wrap(b * b);
    e >>= 1n;
  }
  return result;
}

/** A boole operation: bit k of the result is bit (3 - (2a + b)) of op, for the bits a and b. */
function boole(op: bigint, a: bigint, b: bigint): bigint {
  const ua = BigInt.asUintN(32, a);
  const ub = BigInt.asUintN(32, b);
  let res = 0n;
  for (let i = 0n; i < 32n; i++) {
    const ab = (ua >> i) & 1n;
    const bb = (ub >> i) & 1n;
    const bit = (op >> (3n - (2n * ab + bb))) & 1n;
    res |= bit << i;
  }
  return wrap(res);
}

/** Intersection of the lines p1p2 and p3p4; with a segment check when onSeg is set. */
function intersect(p1: number[], p2: number[], p3: number[], p4: number[], onSeg: boolean): [number, number] | null {
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  const [x3, y3] = p3;
  const [x4, y4] = p4;
  const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (den === 0) return null;
  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
  const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / den;
  if (onSeg && (t < 0 || t > 1 || u < 0 || u > 1)) return null;
  return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

export function install(it: Interp): void {
  it.set("PI", Math.PI);

  // Arithmetic.
  it.def("+", (a) => fold(a.length === 0 ? [0n] : a, (x, y) => x + y, (x, y) => x + y));
  it.def("-", (a) => {
    checkArgs(a, 1, Infinity);
    if (a.length === 1) {
      const v = numArg(a[0]);
      return typeof v === "bigint" ? wrap(-v) : -v;
    }
    return fold(a, (x, y) => x - y, (x, y) => x - y);
  });
  it.def("*", (a) => fold(a.length === 0 ? [1n] : a, (x, y) => x * y, (x, y) => x * y));
  it.def("/", (a) => {
    checkArgs(a, 1, Infinity);
    // A single argument is returned unchanged (brief: (/ 5) is 5).
    if (a.length === 1) return numArg(a[0]);
    return fold(a, divide, divideReal);
  });
  it.def("1+", (a) => {
    checkArgs(a, 1);
    const v = numArg(a[0]);
    return typeof v === "bigint" ? wrap(v + 1n) : v + 1;
  });
  it.def("1-", (a) => {
    checkArgs(a, 1);
    const v = numArg(a[0]);
    return typeof v === "bigint" ? wrap(v - 1n) : v - 1;
  });
  it.def("REM", (a) => {
    checkArgs(a, 2);
    const x = numArg(a[0]);
    const y = numArg(a[1]);
    if (typeof x === "bigint" && typeof y === "bigint") {
      if (y === 0n) throw new LispError("divide by zero");
      return wrap(x % y);
    }
    if (Number(y) === 0) throw new LispError("divide by zero");
    return Number(x) % Number(y);
  });
  it.def("GCD", (a) => {
    checkArgs(a, 2);
    return wrap(gcd(int(a[0]), int(a[1])));
  });
  it.def("LCM", (a) => {
    checkArgs(a, 2);
    const x = int(a[0]);
    const y = int(a[1]);
    if (x === 0n || y === 0n) return 0n;
    const g = gcd(x, y);
    return wrap(((x < 0n ? -x : x) / g) * (y < 0n ? -y : y));
  });
  it.def("ABS", (a) => {
    checkArgs(a, 1);
    const v = numArg(a[0]);
    return typeof v === "bigint" ? wrap(v < 0n ? -v : v) : Math.abs(v);
  });
  const extreme = (pick: number): ((a: Val[]) => Val) => {
    return (a) => {
      checkArgs(a, 1, Infinity);
      let best = numArg(a[0]);
      let anyReal = typeof best === "number";
      for (let i = 1; i < a.length; i++) {
        const v = numArg(a[i]);
        if (typeof v === "number") anyReal = true;
        if (compare(v, best) * pick > 0) best = v;
      }
      return anyReal ? Number(best) : best;
    };
  };
  it.def("MAX", extreme(1));
  it.def("MIN", extreme(-1));
  it.def("FIX", (a) => {
    checkArgs(a, 1);
    const v = numArg(a[0]);
    if (typeof v === "bigint") return v;
    if (!Number.isFinite(v)) throw new LispError(`bad argument type: numberp: ${prin1(a[0])}`);
    return wrap(BigInt(Math.trunc(v)));
  });
  it.def("FLOAT", (a) => {
    checkArgs(a, 1);
    return realOf(a[0]);
  });

  // Real functions: always REAL results.
  it.def("SQRT", (a) => {
    checkArgs(a, 1);
    const x = realOf(a[0]);
    if (x < 0) throw new LispError("function undefined for argument");
    return Math.sqrt(x);
  });
  it.def("EXP", (a) => {
    checkArgs(a, 1);
    return Math.exp(realOf(a[0]));
  });
  it.def("LOG", (a) => {
    checkArgs(a, 1);
    const x = realOf(a[0]);
    if (x <= 0) throw new LispError("function undefined for argument");
    return Math.log(x);
  });
  it.def("SIN", (a) => {
    checkArgs(a, 1);
    return Math.sin(realOf(a[0]));
  });
  it.def("COS", (a) => {
    checkArgs(a, 1);
    return Math.cos(realOf(a[0]));
  });
  it.def("ATAN", (a) => {
    checkArgs(a, 1, 2);
    if (a.length === 1) return Math.atan(realOf(a[0]));
    return Math.atan2(realOf(a[0]), realOf(a[1]));
  });
  it.def("EXPT", (a) => {
    checkArgs(a, 2);
    const base = numArg(a[0]);
    const power = numArg(a[1]);
    if (typeof base === "bigint" && typeof power === "bigint" && power >= 0n) return powInt(base, power);
    return Math.pow(Number(base), Number(power));
  });

  // Bit operations.
  it.def("~", (a) => {
    checkArgs(a, 1);
    return wrap(~int(a[0]));
  });
  it.def("LOGAND", (a) => {
    checkArgs(a, 1, Infinity);
    let r = int(a[0]);
    for (const v of a.slice(1)) r &= int(v);
    return wrap(r);
  });
  it.def("LOGIOR", (a) => {
    checkArgs(a, 1, Infinity);
    let r = int(a[0]);
    for (const v of a.slice(1)) r |= int(v);
    return wrap(r);
  });
  it.def("LSH", (a) => {
    checkArgs(a, 2);
    const x = int(a[0]);
    const n = int(a[1]);
    if (n >= 0n) return wrap(BigInt.asUintN(32, x) << n);
    return wrap(BigInt.asUintN(32, x) >> -n);
  });
  it.def("BOOLE", (a) => {
    checkArgs(a, 3);
    return boole(int(a[0]), int(a[1]), int(a[2]));
  });

  // Comparisons.
  it.def("=", (a) => {
    checkArgs(a, 1, Infinity);
    for (let i = 1; i < a.length; i++) if (!sameValue(a[i - 1], a[i])) return null;
    return T;
  });
  it.def("/=", (a) => {
    checkArgs(a, 2, Infinity);
    // T unless two neighbouring arguments are equal.
    for (let i = 1; i < a.length; i++) if (sameValue(a[i - 1], a[i])) return null;
    return T;
  });
  it.def("<", (a) => {
    checkArgs(a, 1, Infinity);
    return chain(a, (c) => c < 0);
  });
  it.def(">", (a) => {
    checkArgs(a, 1, Infinity);
    return chain(a, (c) => c > 0);
  });
  it.def("<=", (a) => {
    checkArgs(a, 1, Infinity);
    return chain(a, (c) => c <= 0);
  });
  it.def(">=", (a) => {
    checkArgs(a, 1, Infinity);
    return chain(a, (c) => c >= 0);
  });
  it.def("EQ", (a) => {
    checkArgs(a, 2);
    return eqVals(a[0], a[1]) ? T : null;
  });
  it.def("EQUAL", (a) => {
    checkArgs(a, 2, 3);
    const fuzz = a.length === 3 ? realOf(a[2]) : 1e-10;
    return equalVals(a[0], a[1], fuzz) ? T : null;
  });

  // Predicates.
  it.def("ZEROP", (a) => {
    checkArgs(a, 1);
    return realOf(a[0]) === 0 ? T : null;
  });
  it.def("MINUSP", (a) => {
    checkArgs(a, 1);
    return realOf(a[0]) < 0 ? T : null;
  });
  it.def("NUMBERP", (a) => {
    checkArgs(a, 1);
    return isNumeric(a[0]) ? T : null;
  });
  it.def("NULL", (a) => {
    checkArgs(a, 1);
    return a[0] === null ? T : null;
  });
  it.def("NOT", (a) => {
    checkArgs(a, 1);
    return a[0] === null ? T : null;
  });
  it.def("ATOM", (a) => {
    checkArgs(a, 1);
    return a[0] instanceof Cons ? null : T;
  });
  it.def("LISTP", (a) => {
    checkArgs(a, 1);
    return a[0] === null || a[0] instanceof Cons ? T : null;
  });
  it.def("VL-CONSP", (a) => {
    checkArgs(a, 1);
    return a[0] instanceof Cons ? T : null;
  });

  // Geometry.
  it.def("POLAR", (a) => {
    checkArgs(a, 3);
    const p = point(a[0]);
    const ang = realOf(a[1]);
    const d = realOf(a[2]);
    return pointLike(a[0], [p[0] + d * Math.cos(ang), p[1] + d * Math.sin(ang), p[2]]);
  });
  it.def("ANGLE", (a) => {
    checkArgs(a, 2);
    const p = point(a[0]);
    const q = point(a[1]);
    let ang = Math.atan2(q[1] - p[1], q[0] - p[0]);
    if (ang < 0) ang += 2 * Math.PI;
    return ang;
  });
  it.def("DISTANCE", (a) => {
    checkArgs(a, 2);
    const p = point(a[0]);
    const q = point(a[1]);
    return Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  });
  it.def("INTERS", (a) => {
    checkArgs(a, 4, 5);
    const pts = a.slice(0, 4).map((v) => point(v));
    const onSeg = a.length === 5 && isTrue(a[4]);
    const hit = intersect(pts[0], pts[1], pts[2], pts[3], onSeg);
    if (hit === null) return null;
    const flat = a.slice(0, 4).every((v) => listLength(v) === 2);
    return flat ? fromArray([hit[0], hit[1]]) : pointVal([hit[0], hit[1], 0]);
  });

  // Console output.
  // The optional second argument is a file to write to; nil or none means the console.
  it.def("PRINC", (a, me) => {
    checkArgs(a, 0, 2);
    if (a.length === 0) return sym("");
    emitText(me, a[1], princ(a[0]));
    return a[0];
  });
  it.def("PRIN1", (a, me) => {
    checkArgs(a, 0, 2);
    if (a.length === 0) return null;
    emitText(me, a[1], prin1(a[0]));
    return a[0];
  });
  it.def("PRINT", (a, me) => {
    checkArgs(a, 0, 2);
    if (a.length === 0) return null;
    emitText(me, a[1], `\n${prin1(a[0])} `);
    return a[0];
  });
  it.def("PROMPT", (a, me) => {
    checkArgs(a, 1);
    me.write(str(a[0], "prompt"));
    return null;
  });
  it.def("TERPRI", (_a, me) => {
    me.write("\n");
    return null;
  });

  it.def("VER", () => "Visual LISP 2024 (en)");

  // Environment.
  it.def("GETENV", (a, me) => {
    checkArgs(a, 1);
    const v = me.env.get(str(a[0], "getenv"));
    return v === undefined ? null : v;
  });
  it.def("SETENV", (a, me) => {
    checkArgs(a, 2);
    me.env.set(str(a[0], "setenv"), str(a[1], "setenv"));
    return a[1];
  });

  // Reading text (the read function).
  it.def("READ", (a) => {
    checkArgs(a, 1);
    return readOne(str(a[0], "read"));
  });

}
