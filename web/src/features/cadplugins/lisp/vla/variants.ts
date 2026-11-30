// VARIANTS AND SAFEARRAYS of the vla family: vlax-make-variant and the vlax-variant-* functions, the
// safearray functions, vlax-3d-point and vlax-tmatrix. A variant is a Variant (vt, value); an array
// is a SafeArray (element type, dims as [lower, upper] pairs, items row by row). vla-* functions take
// and give plain LISP (a point is a list); vlax-get-property and vlax-invoke-method give variants.
//
// Type codes are AutoCAD's VARTYPE values: 0 empty, 1 null, 2 short, 3 long, 4 single, 5 double,
// 8 string, 9 object, 11 boolean, 12 variant, and 8192 added for an array.

import type { Interp } from "../eval.ts";
import { prin1 } from "../printer.ts";
import { Cons, LispError, Ename, SafeArray, Variant, VlaObject, checkArgs, fromArray, isNumeric, point, toArray, type Val } from "../types.ts";

export const VT = {
  EMPTY: 0,
  NULL: 1,
  I2: 2,
  I4: 3,
  R4: 4,
  R8: 5,
  BSTR: 8,
  DISPATCH: 9,
  BOOL: 11,
  VARIANT: 12,
  ARRAY: 8192,
} as const;

/** A variant holding an array of doubles (8197), the way AutoCAD hands out a point. */
export function doubleArray(xs: readonly number[]): Variant {
  return new Variant(VT.ARRAY | VT.R8, new SafeArray(VT.R8, [[0, xs.length - 1]], xs.map((x) => x)));
}

/** The number of items an array holds: the product of its dimensions. */
export function countOf(dims: readonly (readonly [number, number])[]): number {
  return dims.reduce((n, [l, u]) => n * Math.max(0, u - l + 1), 1);
}

/** The default value of an item of an array of this element type. */
function defaultItem(vt: number): Val {
  if (vt === VT.R8 || vt === VT.R4) return 0;
  if (vt === VT.I2 || vt === VT.I4 || vt === VT.BOOL) return 0n;
  if (vt === VT.BSTR) return "";
  return null;
}

/**
 * A value as plain LISP: a variant gives its value, a safearray gives its items as a list (nested lists for
 * two dimensions); anything else is returned as it is.
 */
export function plain(v: Val): Val {
  if (v instanceof Variant) return plain(v.value);
  if (v instanceof SafeArray) return arrayList(v);
  return v;
}

/** A safearray's items as a list: flat for one dimension, a list of rows for two. */
export function arrayList(sa: SafeArray): Val {
  if (sa.dims.length <= 1) return fromArray(sa.items.slice());
  if (sa.dims.length !== 2) throw new LispError("bad argument type: safearray dimensions");
  const n0 = (sa.dims[0]?.[1] ?? 0) - (sa.dims[0]?.[0] ?? 0) + 1;
  const n1 = (sa.dims[1]?.[1] ?? 0) - (sa.dims[1]?.[0] ?? 0) + 1;
  const rows: Val[] = [];
  for (let i = 0; i < n0; i++) rows.push(fromArray(sa.items.slice(i * n1, i * n1 + n1)));
  return fromArray(rows);
}

/** The numbers of a plain list or variant array, or null when it is not one. */
export function numbersOf(v: Val): number[] | null {
  const p = plain(v);
  if (!(p instanceof Cons)) return null;
  const out: number[] = [];
  for (const x of toArray(p)) {
    if (!isNumeric(x)) return null;
    out.push(Number(x));
  }
  return out;
}

/** A point (2 or 3 numbers) from a plain list or a variant array; z is 0 when absent. */
export function pointOf(v: Val): [number, number, number] {
  return point(plain(v));
}

/** The objects of a plain list, or of an array of objects. */
export function objectsOf(v: Val): VlaObject[] {
  const p = plain(v);
  if (p === null) return [];
  const items = p instanceof Cons ? toArray(p) : [];
  return items.map((x) => {
    if (x instanceof VlaObject) return x;
    throw new LispError(`bad argument type: vla-object: ${prin1(x)}`);
  });
}

/** Wraps a plain result for vlax-get-property and vlax-invoke-method: a list of numbers becomes a variant array. */
export function asVariant(v: Val): Val {
  if (v instanceof Cons) {
    const xs = numbersOf(v);
    if (xs !== null) return doubleArray(xs);
  }
  return v;
}

/** The VARTYPE a plain value gets when made into a variant with no type given. */
function typeOf(v: Val): number {
  if (v === null) return VT.NULL;
  if (typeof v === "bigint") return VT.I4;
  if (typeof v === "number") return VT.R8;
  if (typeof v === "string") return VT.BSTR;
  if (v instanceof VlaObject || v instanceof Ename) return VT.DISPATCH;
  if (v instanceof Cons) return VT.ARRAY | VT.R8;
  return VT.VARIANT;
}

function variantArg(v: Val): Variant {
  if (v instanceof Variant) return v;
  throw new LispError(`bad argument type: variant: ${prin1(v)}`);
}

function safeArrayArg(v: Val): SafeArray {
  const x = v instanceof Variant && v.value instanceof SafeArray ? v.value : v;
  if (x instanceof SafeArray) return x;
  throw new LispError(`bad argument type: safearray: ${prin1(v)}`);
}

function intArg(v: Val): number {
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number") return Math.trunc(v);
  throw new LispError(`bad argument type: fixnump: ${prin1(v)}`);
}

/** The flat index of the subscripts given (one per dimension), relative to each lower bound. */
function indexOf(sa: SafeArray, subs: number[]): number {
  if (subs.length !== sa.dims.length) throw new LispError("Invalid argument");
  let idx = 0;
  sa.dims.forEach(([l, u], d) => {
    const s = subs[d] ?? 0;
    if (s < l || s > u) throw new LispError("Invalid argument");
    const n = u - l + 1;
    idx = idx * n + (s - l);
  });
  return idx;
}

/** Converts a value to a variant type: the subset programs use (integers, reals, strings, booleans). */
function convertTo(value: Val, vt: number): Val {
  const plainValue = plain(value);
  switch (vt) {
    case VT.I2:
    case VT.I4:
      if (typeof plainValue === "bigint") return plainValue;
      if (typeof plainValue === "number") return BigInt(Math.trunc(plainValue));
      break;
    case VT.R4:
    case VT.R8:
      if (typeof plainValue === "bigint" || typeof plainValue === "number") return Number(plainValue);
      break;
    case VT.BSTR:
      if (typeof plainValue === "string") return plainValue;
      if (typeof plainValue === "bigint" || typeof plainValue === "number") return String(plainValue);
      break;
    case VT.BOOL:
      if (plainValue === null) return 0n;
      return -1n;
    case VT.VARIANT:
      return plainValue;
    default:
      break;
  }
  throw new LispError("Type mismatch");
}

export function install(it: Interp): void {
  it.def("VLAX-MAKE-VARIANT", (a) => {
    checkArgs(a, 1, 2);
    const value = a[0] ?? null;
    if (a.length === 2) {
      const vt = intArg(a[1] ?? null);
      return new Variant(vt, value instanceof Variant ? value.value : value);
    }
    if (value instanceof Variant) return value;
    const xs = value instanceof Cons ? numbersOf(value) : null;
    if (xs !== null) return doubleArray(xs);
    return new Variant(typeOf(value), value);
  });

  it.def("VLAX-VARIANT-VALUE", (a) => {
    checkArgs(a, 1);
    return variantArg(a[0] ?? null).value;
  });

  it.def("VLAX-VARIANT-TYPE", (a) => {
    checkArgs(a, 1);
    return BigInt(variantArg(a[0] ?? null).vt);
  });

  it.def("VLAX-VARIANT-CHANGE-TYPE", (a) => {
    checkArgs(a, 2);
    const v = variantArg(a[0] ?? null);
    const vt = intArg(a[1] ?? null);
    return new Variant(vt, convertTo(v.value, vt));
  });

  it.def("VLAX-MAKE-SAFEARRAY", (a) => {
    checkArgs(a, 2, 1000);
    const vt = intArg(a[0] ?? null);
    const dims: [number, number][] = [];
    for (const b of a.slice(1)) {
      if (!(b instanceof Cons) || !(b.car !== null && isNumeric(b.car)) || !(b.cdr !== null && isNumeric(b.cdr))) {
        throw new LispError(`bad argument type: consp ${prin1(b)}`);
      }
      dims.push([Number(b.car), Number(b.cdr)]);
    }
    for (const [l, u] of dims) if (u < l) throw new LispError("Invalid argument");
    const n = countOf(dims);
    return new SafeArray(vt, dims, Array.from({ length: n }, () => defaultItem(vt)));
  });

  it.def("VLAX-SAFEARRAY-FILL", (a) => {
    checkArgs(a, 2);
    const sa = safeArrayArg(a[0] ?? null);
    const flat: Val[] = [];
    const collect = (v: Val, depth: number): void => {
      if (depth === 0 || !(v instanceof Cons)) {
        flat.push(plain(v));
        return;
      }
      for (const x of toArray(v)) collect(x, depth - 1);
    };
    collect(plain(a[1] ?? null), sa.dims.length);
    if (flat.length !== sa.items.length) throw new LispError("Invalid argument");
    flat.forEach((x, i) => (sa.items[i] = x));
    return a[0] ?? null;
  });

  it.def("VLAX-SAFEARRAY->LIST", (a) => {
    checkArgs(a, 1);
    return arrayList(safeArrayArg(a[0] ?? null));
  });

  it.def("VLAX-SAFEARRAY-GET-ELEMENT", (a) => {
    if (a.length < 2) throw new LispError("too few arguments");
    const sa = safeArrayArg(a[0] ?? null);
    const subs = a.slice(1).map(intArg);
    return sa.items[indexOf(sa, subs)] ?? null;
  });

  it.def("VLAX-SAFEARRAY-PUT-ELEMENT", (a) => {
    if (a.length < 3) throw new LispError("too few arguments");
    const sa = safeArrayArg(a[0] ?? null);
    const subs = a.slice(1, -1).map(intArg);
    const value = plain(a[a.length - 1] ?? null);
    sa.items[indexOf(sa, subs)] = value;
    return value;
  });

  it.def("VLAX-SAFEARRAY-GET-DIM", (a) => {
    checkArgs(a, 1);
    return BigInt(safeArrayArg(a[0] ?? null).dims.length);
  });

  const bound = (a: Val[], upper: boolean): Val => {
    checkArgs(a, 2);
    const sa = safeArrayArg(a[0] ?? null);
    const d = intArg(a[1] ?? null) - 1;
    const dim = sa.dims[d];
    if (!dim) throw new LispError("Invalid argument");
    return BigInt(upper ? dim[1] : dim[0]);
  };
  it.def("VLAX-SAFEARRAY-GET-L-BOUND", (a) => bound(a, false));
  it.def("VLAX-SAFEARRAY-GET-U-BOUND", (a) => bound(a, true));

  it.def("VLAX-SAFEARRAY-TYPE", (a) => {
    checkArgs(a, 1);
    return BigInt(safeArrayArg(a[0] ?? null).vt);
  });

  it.def("VLAX-3D-POINT", (a) => {
    if (a.length === 1) {
      const p = pointOf(a[0] ?? null);
      return doubleArray(p);
    }
    if (a.length === 2 || a.length === 3) {
      const xs = a.map((v) => {
        if (!isNumeric(v ?? null)) throw new LispError(`bad argument type: numberp: ${prin1(v ?? null)}`);
        return Number(v);
      });
      return doubleArray(xs.length === 2 ? [xs[0] ?? 0, xs[1] ?? 0, 0] : xs);
    }
    throw new LispError(a.length < 1 ? "too few arguments" : "too many arguments");
  });

  it.def("VLAX-TMATRIX", (a) => {
    checkArgs(a, 1);
    const rows = toArray(plain(a[0] ?? null)).map((r) => numbersOf(r));
    if (rows.length !== 4 || rows.some((r) => r === null || r.length !== 4)) throw new LispError("bad argument type: tmatrix");
    const items = (rows as number[][]).flat();
    return new Variant(VT.ARRAY | VT.R8, new SafeArray(VT.R8, [[0, 3], [0, 3]], items));
  });
}
