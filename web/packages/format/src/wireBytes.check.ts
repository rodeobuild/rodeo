// Checks that wasm.ts's encoder and decoder keep the wire's bytes: every crate's Rust (value.rs) and the vwx writer that
// builds format's bytes directly read and write the same layout, so a faster encodeValue must give the same bytes, and a
// faster decodeValue the same values, as the code below, which is wasm.ts's as of 2026-12-12, copied whole (its own
// module state). Run from web/:
//   npx tsx packages/format/src/wireBytes.check.ts
// Made-up values (seeded), of every kind the wire carries: undefined, null, booleans, numbers (whole at the int32 edges,
// -0, NaN with payloads, infinities, subnormals), strings (empty, ASCII, 2-, 3- and 4-byte UTF-8, lone surrogates at the
// start, middle and end, long ones with and without them), number lists (with holes, with a non-number late),
// arrays of mixed and nested values, every typed array kind at offsets into a bigger buffer, Maps, objects of repeated and
// new shapes (the same keys in another order, a shape's keys as a prefix of another's, keys that are only new in one
// object, numeric-looking keys, __proto__, inherited and non-enumerable properties, null prototypes), nesting deep, and
// big lists of objects of a few shapes alternating as the writers' inputs have them. Each is encoded by both and the bytes
// compared; then the bytes are decoded by both and the values compared (differ, to the bit) along with the `lone` flag.
// Also timed, warm: both encoders and decoders on a writer-shaped input.

import { existsSync, readFileSync } from "node:fs";
import { decodeValue, differ, encodeValueAndLone, NO_WASM, wasmSlot } from "./wasm.ts";

let failures = 0;
let compared = 0;
const fail = (what: string): void => {
  failures++;
  if (failures <= 20) console.log(`FAIL ${what}`);
};

// ---- the reference: wasm.ts's encoder and decoder on 2026-12-12, with wire 23 (a list of strings, 2026-12-18) added ----

let lone = false;

let buf = new Uint8Array(1 << 16);
let dv = new DataView(buf.buffer);
let pos = 0;

/** Keeps room for `n` more bytes at `pos`, growing the scratch by doubling (its contents are kept). */
function room(n: number): void {
  if (pos + n <= buf.length) return;
  let cap = buf.length * 2;
  while (cap < pos + n) cap *= 2;
  const next = new Uint8Array(cap);
  next.set(buf.subarray(0, pos));
  buf = next;
  dv = new DataView(next.buffer);
}

/** A string's length, then its UTF-8; an unpaired surrogate is three bytes, U+FFFD, as TextEncoder writes it. */
function putStr(s: string): void {
  const n = s.length;
  room(4 + 3 * n);
  const b = buf;
  const at = pos + 4;
  let p = at;
  for (let i = 0; i < n; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) {
      b[p++] = c;
    } else if (c < 0x800) {
      b[p++] = 0xc0 | (c >> 6);
      b[p++] = 0x80 | (c & 63);
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < n && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      const cp = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(i + 1) - 0xdc00);
      b[p++] = 0xf0 | (cp >> 18);
      b[p++] = 0x80 | ((cp >> 12) & 63);
      b[p++] = 0x80 | ((cp >> 6) & 63);
      b[p++] = 0x80 | (cp & 63);
      i++;
    } else {
      if (c >= 0xd800 && c <= 0xdfff) {
        lone = true;
        c = 0xfffd;
      }
      b[p++] = 0xe0 | (c >> 12);
      b[p++] = 0x80 | ((c >> 6) & 63);
      b[p++] = 0x80 | (c & 63);
    }
  }
  dv.setUint32(pos, p - at, true);
  pos = p;
}

/** The typed arrays the modules take, with their codes (the first that the value is an instance of). */
const TYPED: readonly [new (...a: never[]) => ArrayBufferView, number][] = [
  [Uint8Array, 8],
  [Float32Array, 10],
  [Float64Array, 11],
  [Uint16Array, 12],
  [Uint32Array, 13],
  [Int32Array, 14],
];

function putNumber(v: number): void {
  room(9);
  const i = v | 0;
  // a whole number in int32's range and not -0 (i === v is false for NaN; 1 / -0 is -Infinity)
  if (i === v && (i !== 0 || 1 / v > 0)) {
    buf[pos] = 17;
    dv.setInt32(pos + 1, i, true);
    pos += 5;
  } else {
    buf[pos] = 4;
    dv.setFloat64(pos + 1, v, true);
    pos += 9;
  }
}

/**
 * Wire 23 (2026-12-18), written plainly: from 8 items, an array whose every item is a string goes as one list, its
 * count, its UTF-8's byte length, each string's UTF-16 length, then each string's UTF-8 in turn as putStr writes it
 * (an unpaired surrogate U+FFFD, and `lone` set).
 */
function refStrings(a: readonly unknown[]): boolean {
  const n = a.length;
  if (n < 8) return false;
  for (let i = 0; i < n; i++) if (typeof a[i] !== "string") return false;
  room(9 + 4 * n);
  buf[pos] = 23;
  dv.setUint32(pos + 1, n, true);
  const head = pos;
  pos += 9;
  for (let i = 0; i < n; i++) {
    dv.setUint32(pos, (a[i] as string).length, true);
    pos += 4;
  }
  const from = pos;
  for (let i = 0; i < n; i++) {
    // putStr writes a length and then the UTF-8: the length's four bytes are taken back out
    const at = pos;
    putStr(a[i] as string);
    const len = pos - at - 4;
    buf.copyWithin(at, at + 4, pos);
    pos = at + len;
  }
  dv.setUint32(head + 5, pos - from, true);
  return true;
}

function putArray(a: readonly unknown[]): void {
  const n = a.length;
  if (refStrings(a)) return;
  if (n > 0) {
    // a number list when every present element is a number (a hole is written as NaN, as the list always was)
    const start = pos;
    room(5 + 8 * n);
    buf[pos] = 9;
    dv.setUint32(pos + 1, n, true);
    let p = pos + 5;
    let numbers = true;
    for (let i = 0; i < n; i++) {
      const x = a[i];
      if (typeof x === "number") dv.setFloat64(p, x, true);
      else if (x === undefined && !(i in a)) dv.setFloat64(p, NaN, true);
      else {
        numbers = false;
        break;
      }
      p += 8;
    }
    if (numbers) {
      pos = p;
      return;
    }
    pos = start;
  }
  room(5);
  buf[pos] = 6;
  dv.setUint32(pos + 1, n, true);
  pos += 5;
  for (let i = 0; i < n; i++) put(a[i]);
}

function putView(v: ArrayBufferView): void {
  const kind = TYPED.find(([T]) => v instanceof T);
  if (!kind) throw new Error("only Uint8, Float32, Float64, Uint16, Uint32 and Int32 arrays can be passed to WebAssembly");
  const per = (v as unknown as { BYTES_PER_ELEMENT: number }).BYTES_PER_ELEMENT;
  room(5 + v.byteLength);
  buf[pos] = kind[1];
  dv.setUint32(pos + 1, v.byteLength / per, true);
  buf.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), pos + 5);
  pos += 5 + v.byteLength;
}

// The object keys, numbered as the header of value.rs says: a key's text the first time it is written, its number after
// (0x80000000 | number). The numbers are this encode's, from 0, in the order the texts are written, as the readers number them.
let keyIds = new Map<string, number>();

/** A node of the shape trie: the key numbers of a key list, its shape number once an object of that list is written. */
interface ShapeNode {
  readonly next: Map<number, ShapeNode>;
  shape: number;
}

function newShapeNode(): ShapeNode {
  return { next: new Map(), shape: -1 };
}

let shapeRoot = newShapeNode();
let shapes = 0;

// The keys and key numbers of the objects being written: an object's own, and the nested objects' above them while they
// are written (each object takes its keys off the top when it is done).
const keyStack: string[] = [];
const idStack: number[] = [];

/**
 * An object: a shape (tag 18) the first time its key list is written, or its number (tag 19) after that; each key its
 * text the first time, else its number. Keys are the own enumerable keys, in Object.keys' order (what Object.entries gave).
 */
function putObject(v: Record<string, unknown>): void {
  const base = keyStack.length;
  for (const k in v) {
    if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
    keyStack.push(k);
    const id = keyIds.get(k);
    idStack.push(id === undefined ? -1 : id);
  }
  const n = keyStack.length - base;
  room(5);
  if (n === 0) {
    buf[pos] = 7;
    dv.setUint32(pos + 1, 0, true);
    pos += 5;
    return;
  }
  // the shape, if this key list was written before (a key not yet written makes it a new one)
  let known: ShapeNode | undefined = shapeRoot;
  for (let i = 0; i < n && known; i++) {
    const id = idStack[base + i]!;
    known = id < 0 ? undefined : known.next.get(id);
  }
  if (known && known.shape >= 0) {
    buf[pos] = 19;
    dv.setUint32(pos + 1, known.shape, true);
    pos += 5;
  } else {
    buf[pos] = 18;
    dv.setUint32(pos + 1, n, true);
    pos += 5;
    let node = shapeRoot;
    for (let i = 0; i < n; i++) {
      let id = idStack[base + i]!;
      if (id < 0) {
        const k = keyStack[base + i]!;
        id = keyIds.size;
        keyIds.set(k, id);
        putStr(k);
      } else {
        room(4);
        dv.setUint32(pos, 0x80000000 | id, true);
        pos += 4;
      }
      let next = node.next.get(id);
      if (!next) {
        next = newShapeNode();
        node.next.set(id, next);
      }
      node = next;
    }
    node.shape = shapes++;
  }
  for (let i = 0; i < n; i++) put(v[keyStack[base + i]!]);
  keyStack.length = base;
  idStack.length = base;
}

/** Writes a value at the end of the scratch. */
function put(v: unknown): void {
  if (v === undefined) {
    room(1);
    buf[pos++] = 0;
  } else if (v === null) {
    room(1);
    buf[pos++] = 1;
  } else if (typeof v === "boolean") {
    room(1);
    buf[pos++] = v ? 3 : 2;
  } else if (typeof v === "number") {
    putNumber(v);
  } else if (typeof v === "string") {
    room(1);
    buf[pos++] = 5;
    putStr(v);
  } else if (Array.isArray(v)) {
    putArray(v);
  } else if (ArrayBuffer.isView(v)) {
    putView(v);
  } else if (v instanceof Map) {
    room(5);
    buf[pos] = 15;
    dv.setUint32(pos + 1, v.size, true);
    pos += 5;
    for (const [k, x] of v) {
      put(k);
      put(x);
    }
  } else if (typeof v === "object") {
    putObject(v as Record<string, unknown>);
  } else {
    throw new Error(`a ${typeof v} cannot be passed to WebAssembly`);
  }
}

/**
 * Writes the value into the scratch and gives its size; the flag `lone` says whether a string had an unpaired surrogate.
 * The scratch is kept for the next value up to 64 MB; a bigger one is let go, so one huge value does not pin its memory.
 */
function encodeScratch(v: unknown): number {
  lone = false;
  pos = 0;
  keyIds = new Map();
  shapeRoot = newShapeNode();
  shapes = 0;
  keyStack.length = 0;
  idStack.length = 0;
  put(v);
  return pos;
}

function releaseScratch(): void {
  if (buf.length <= 64 * 1024 * 1024) return;
  buf = new Uint8Array(1 << 16);
  dv = new DataView(buf.buffer);
}

/** A value as bytes, as the crates read them. */
function refEncodeValue(v: unknown): Uint8Array {
  return refEncodeValueAndLone(v).bytes;
}

/** refEncodeValue, with the `lone` flag its encoding left (for refEncodeValue.check.ts). */
function refEncodeValueAndLone(v: unknown): { bytes: Uint8Array; lone: boolean } {
  const size = encodeScratch(v);
  const bytes = buf.slice(0, size);
  releaseScratch();
  return { bytes, lone };
}

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

function textOf(b: Uint8Array, at: number, n: number): string {
  if (n < 48) {
    let s = "";
    for (let i = at; i < at + n; i++) {
      const c = b[i]!;
      if (c >= 0x80) return decoder.decode(b.subarray(at, at + n));
      s += String.fromCharCode(c);
    }
    return s;
  }
  return decoder.decode(b.subarray(at, at + n));
}

/** One shape (key list) of the objects a decode reads: tags 18 and 19 in value.rs's header. */
interface Shape {
  readonly keys: readonly string[];
}

function read(b: Uint8Array): unknown {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 0;
  // the object keys read so far, by number: a key's later uses are its number with the top bit set (value.rs's header)
  const keys: string[] = [];
  // the shapes read so far, by number (tags 18 and 19)
  const shapes: Shape[] = [];
  const u32 = (): number => {
    const n = d.getUint32(at, true);
    at += 4;
    return n;
  };
  const str = (): string => {
    const n = u32();
    const s = textOf(b, at, n);
    at += n;
    return s;
  };
  const copy = (bytes: number): ArrayBuffer => {
    const out = b.buffer.slice(b.byteOffset + at, b.byteOffset + at + bytes) as ArrayBuffer;
    at += bytes;
    return out;
  };
  const key = (): string => {
    const len = u32();
    if (len >= 0x80000000) {
      const known = keys[len - 0x80000000];
      if (known === undefined) throw new Error("a key number with no key");
      return known;
    }
    const k = textOf(b, at, len);
    at += len;
    keys.push(k);
    return k;
  };
  // The reader keeps its own stack of the arrays, objects and maps it is filling, so a value nested deeper than
  // JavaScript's stack is read as well as a flat one: recursion here overflowed Node's default stack on the 2,000 levels
  // of "deep objects" below (the reference only, at two frames a level), depending on how warm its code was. Each value
  // is made as the recursive reader made it: arrays filled in order, objects key by key (a key named __proto__ its own),
  // a shape's keys read before its values, a map's key before its value.
  type Frame =
    | { t: 6; a: unknown[]; i: number }
    | { t: 7; o: Record<string, unknown>; left: number; k: string }
    | { t: 18; o: Record<string, unknown>; keys: readonly string[]; i: number }
    | { t: 15; m: Map<unknown, unknown>; left: number; k: unknown; hasKey: boolean };
  const stack: Frame[] = [];
  const OPENED = Symbol("opened");
  const put = (o: Record<string, unknown>, k: string, v: unknown): void => {
    // a key named __proto__ is the object's own, as in a record made with Object.create(null)
    if (k === "__proto__") Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
    else o[k] = v;
  };
  const openShape = (shape: Shape): unknown => {
    const o: Record<string, unknown> = {};
    if (shape.keys.length === 0) return o;
    stack.push({ t: 18, o, keys: shape.keys, i: 0 });
    return OPENED;
  };
  /** The value at `at`, or OPENED when it is an array, object or map with values still to read (pushed on the stack). */
  const begin = (): unknown => {
    const tag = b[at++];
    switch (tag) {
      case 0:
        return undefined;
      case 1:
        return null;
      case 2:
        return false;
      case 3:
        return true;
      case 4: {
        const n = d.getFloat64(at, true);
        at += 8;
        return n;
      }
      case 5:
        return str();
      case 6: {
        const n = u32();
        const a = new Array<unknown>(n);
        if (n === 0) return a;
        stack.push({ t: 6, a, i: 0 });
        return OPENED;
      }
      case 7: {
        const n = u32();
        const o: Record<string, unknown> = {};
        if (n === 0) return o;
        stack.push({ t: 7, o, left: n, k: key() });
        return OPENED;
      }
      case 18: {
        const n = u32();
        const ks = new Array<string>(n);
        for (let i = 0; i < n; i++) ks[i] = key();
        const shape: Shape = { keys: ks };
        shapes.push(shape);
        return openShape(shape);
      }
      case 19: {
        const shape = shapes[u32()];
        if (shape === undefined) throw new Error("a shape number with no shape");
        return openShape(shape);
      }
      case 8:
        return new Uint8Array(copy(u32()));
      case 9: {
        const n = u32();
        const a = new Array<number>(n);
        for (let i = 0; i < n; i++) a[i] = d.getFloat64(at + 8 * i, true);
        at += 8 * n;
        return a;
      }
      case 10:
        return new Float32Array(copy(4 * u32()));
      case 11:
        return new Float64Array(copy(8 * u32()));
      case 12:
        return new Uint16Array(copy(2 * u32()));
      case 13:
        return new Uint32Array(copy(4 * u32()));
      case 14:
        return new Int32Array(copy(4 * u32()));
      case 15: {
        const n = u32();
        const m = new Map<unknown, unknown>();
        if (n === 0) return m;
        stack.push({ t: 15, m, left: n, k: undefined, hasKey: false });
        return OPENED;
      }
      case 16: {
        const n = u32();
        let s = "";
        for (let i = 0; i < n; i += 4096) {
          const units: number[] = [];
          for (let j = i; j < Math.min(n, i + 4096); j++) units.push(d.getUint16(at + 2 * j, true));
          s += String.fromCharCode(...units);
        }
        at += 2 * n;
        return s;
      }
      case 17: {
        const n = d.getInt32(at, true);
        at += 4;
        return n;
      }
      case 23: {
        // each string's bytes found by walking its UTF-16 length through the UTF-8 (a lead byte's width; 4 bytes are 2 units)
        const n = u32();
        const bytes = u32();
        let lens = at;
        at += 4 * n;
        const end = at + bytes;
        const a = new Array<string>(n);
        for (let i = 0; i < n; i++) {
          const units = d.getUint32(lens, true);
          lens += 4;
          const start = at;
          let u = 0;
          while (u < units) {
            const c = b[at]!;
            if (c < 0x80) (at += 1), (u += 1);
            else if (c < 0xe0) (at += 2), (u += 1);
            else if (c < 0xf0) (at += 3), (u += 1);
            else (at += 4), (u += 2);
          }
          a[i] = textOf(b, start, at - start);
        }
        if (at !== end) throw new Error("a string list whose lengths are not its bytes");
        return a;
      }
      default:
        throw new Error(`a value with tag ${tag}, which is not one`);
    }
  };
  let v = begin();
  for (;;) {
    if (v === OPENED) {
      v = begin();
      continue;
    }
    // a whole value: into what is being filled, which may then be whole itself
    const f = stack[stack.length - 1];
    if (f === undefined) return v;
    if (f.t === 6) {
      f.a[f.i++] = v;
      if (f.i === f.a.length) {
        stack.pop();
        v = f.a;
        continue;
      }
    } else if (f.t === 7) {
      put(f.o, f.k, v);
      if (--f.left === 0) {
        stack.pop();
        v = f.o;
        continue;
      }
      f.k = key();
    } else if (f.t === 18) {
      put(f.o, f.keys[f.i++]!, v);
      if (f.i === f.keys.length) {
        stack.pop();
        v = f.o;
        continue;
      }
    } else if (!f.hasKey) {
      f.k = v;
      f.hasKey = true;
    } else {
      f.m.set(f.k, v);
      f.hasKey = false;
      if (--f.left === 0) {
        stack.pop();
        v = f.m;
        continue;
      }
    }
    v = begin();
  }
}

/** The value bytes hold, as the crates write them. */
function refDecodeValue(bytes: Uint8Array): unknown {
  return read(bytes);
}

// ---- made-up values ------------------------------------------------------------------------------------------------------

let seed = 20261212;
const r = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
const int = (n: number): number => Math.floor(r() * n);

const nanWithPayload = (): number => {
  const f = new Float64Array(1);
  const u = new Uint32Array(f.buffer);
  u[0] = int(0xffffffff);
  u[1] = 0x7ff80000 | int(0x7ffff);
  return f[0]!;
};
const NUMBERS = [0, -0, 1, -1, 2147483647, -2147483648, 2147483648, -2147483649, 0.5, -1e-310, 5e-324, 1e308, Infinity, -Infinity, NaN, Math.PI, 1 / 3, 4294967295, 9007199254740993];
const number = (): number => (r() < 0.1 ? nanWithPayload() : r() < 0.5 ? pick(NUMBERS) : r() < 0.5 ? int(100000) - 50000 : (r() - 0.5) * 10 ** int(30));

const PIECES = ["a", "Z", "0", " ", "é", "ß", "Ω", "中", "😀", "\u{10FFFF}", "\uD800", "\uDBFF", "\uDC00", "\uDFFF", "\u0000", "﻿", "\u007F", "\u0080", "߿", "ࠀ", "￿", "�"];
function string(): string {
  const n = pick([0, 1, 2, 5, 31, 32, 47, 48, 49, 63, 64, 65, 200, 1000, 5000]);
  let s = "";
  const ascii = r() < 0.5;
  for (let i = 0; i < n; i++) s += ascii && r() < 0.98 ? String.fromCharCode(32 + int(95)) : pick(PIECES);
  return s;
}

const KEYS = ["x", "y", "z", "kind", "id", "name", "points", "closed", "fill", "pen", "0", "1", "10", "-1", "01", "é", "__proto__", "", "constructor", "toString", "\uD800k"];
const VIEW_KINDS = [Uint8Array, Float32Array, Float64Array, Uint16Array, Uint32Array, Int32Array] as const;

function typed(): ArrayBufferView {
  const T = pick(VIEW_KINDS);
  const n = int(40);
  const off = int(4);
  const buf = new ArrayBuffer((n + off + 2) * T.BYTES_PER_ELEMENT);
  const a = new T(buf, off * T.BYTES_PER_ELEMENT, n);
  for (let i = 0; i < n; i++) (a as unknown as number[])[i] = T === Float32Array || T === Float64Array ? number() : int(70000) - (T === Int32Array ? 35000 : 0);
  return a;
}

function object(depth: number): Record<string, unknown> {
  const kind = r();
  let o: Record<string, unknown>;
  if (kind < 0.1) o = Object.create(null) as Record<string, unknown>;
  else if (kind < 0.15) o = Object.create({ inherited: 1 }) as Record<string, unknown>;
  else o = {};
  const n = pick([0, 1, 2, 3, 5, 8]);
  for (let i = 0; i < n; i++) {
    const k = pick(KEYS);
    if (k === "__proto__") Object.defineProperty(o, k, { value: value(depth + 1), enumerable: true, writable: true, configurable: true });
    else o[k] = value(depth + 1);
  }
  if (r() < 0.05) Object.defineProperty(o, "hidden", { value: 1, enumerable: false });
  return o;
}

function value(depth = 0): unknown {
  const t = r();
  if (depth > 6) return t < 0.5 ? number() : string();
  if (t < 0.05) return undefined;
  if (t < 0.08) return null;
  if (t < 0.12) return r() < 0.5;
  if (t < 0.3) return number();
  if (t < 0.45) return string();
  if (t < 0.55) {
    const a: unknown[] = Array.from({ length: int(12) }, number);
    if (r() < 0.2 && a.length > 2) delete a[1];
    if (r() < 0.2) a.push(r() < 0.5 ? "late" : null);
    return a;
  }
  if (t < 0.65) return Array.from({ length: int(6) }, () => value(depth + 1));
  if (t < 0.72) return typed();
  if (t < 0.75) return new Map(Array.from({ length: int(4) }, () => [value(depth + 1), value(depth + 1)] as [unknown, unknown]));
  return object(depth);
}

/** A writer-shaped list: objects of a few shapes alternating, nested, with points and some keys in another order. */
function shapedList(n: number, labels = false): unknown {
  const out: unknown[] = [];
  for (let i = 0; i < n; i++) {
    const k = i % 5;
    const pt = (): Record<string, number> => ({ x: number(), y: number() });
    if (k === 0) out.push({ kind: "line", a: pt(), b: pt(), pen: int(5) });
    else if (k === 1) out.push({ kind: "poly", points: [pt(), pt(), pt()], closed: r() < 0.5, pen: int(5) });
    else if (k === 2) out.push({ kind: "text", at: pt(), text: labels ? `Room ${i}` : string(), pen: int(5) });
    else if (k === 3) out.push({ pen: int(5), kind: "line", a: pt(), b: pt() }); // the same keys as k 0, in another order
    else out.push({ kind: "line", a: pt(), b: pt(), pen: int(5), extra: r() < 0.5 ? undefined : 1 }); // k 0's keys and one more
  }
  return out;
}

function same(label: string, v: unknown): void {
  compared++;
  let refBytes: Uint8Array;
  let refLoneFlag: boolean;
  let refErr = "";
  try {
    const x = refEncodeValueAndLone(v);
    refBytes = x.bytes;
    refLoneFlag = x.lone;
  } catch (e) {
    refErr = String(e);
    refBytes = new Uint8Array(0);
    refLoneFlag = false;
  }
  let got: { bytes: Uint8Array; lone: boolean };
  try {
    got = encodeValueAndLone(v);
  } catch (e) {
    if (String(e) !== refErr) fail(`${label}: the encoder threw ${String(e)}, the reference ${refErr || "nothing"}`);
    return;
  }
  if (refErr) return fail(`${label}: the reference threw ${refErr}, the encoder did not`);
  if (got.lone !== refLoneFlag) fail(`${label}: lone ${got.lone}, the reference ${refLoneFlag}`);
  if (got.bytes.length !== refBytes.length || got.bytes.some((b, i) => b !== refBytes[i])) {
    const at = got.bytes.findIndex((b, i) => b !== refBytes[i]);
    return fail(`${label}: the bytes differ (${got.bytes.length} against ${refBytes.length}, first at ${at})`);
  }
  const want = refDecodeValue(refBytes);
  const d = differ(decodeValue(got.bytes), want);
  if (d) fail(`${label}: the decoded values differ at ${d}`);
  // the decoder on bytes from offsets other than 0 (a view into a bigger buffer, as a module's memory is)
  const wide = new Uint8Array(got.bytes.length + 3);
  wide.set(got.bytes, 3);
  const d2 = differ(decodeValue(wide.subarray(3)), want);
  if (d2) fail(`${label}: decoded from an offset, the values differ at ${d2}`);
  // with oneBuffer (every typed array a view into one buffer), from an offset too
  const one = decodeValue(wide.subarray(3), { oneBuffer: true });
  const d4 = differ(one, want);
  if (d4) fail(`${label}: decoded with oneBuffer, the values differ at ${d4}`);
  // and to the bit (differ's Object.is can't see a NaN's payload in a typed array): each decoding written again is the bytes
  for (const [how, back] of [["", decodeValue(got.bytes)], [" with oneBuffer", one]] as const) {
    const again = encodeValueAndLone(back).bytes;
    if (again.length !== got.bytes.length || again.some((x, i) => x !== got.bytes[i])) fail(`${label}: decoded${how} and written again, the bytes differ`);
  }
  // the Rust side: value.rs reads the bytes and writes them back (the probe's echo); what that decodes to is the value,
  // and with an older probe given, its bytes are the older one's
  if (probe) {
    const echo = echoOf(probe, got.bytes);
    rustCompared++;
    const d3 = differ(decodeValue(echo), want);
    if (d3) fail(`${label}: value.rs's echo decodes to another value, at ${d3}`);
    if (echo.length === got.bytes.length && echo.every((b, i) => b === got.bytes[i])) rustSameAsJs++;
    // value.rs reads its own bytes (kept strings, tags 21 and 22, among them) and writes them again the same
    const again = echoOf(probe, echo);
    if (again.length !== echo.length || again.some((b, i) => b !== echo[i])) fail(`${label}: value.rs's echo, read and written again by value.rs, differs`);
    // value.rs's Writer, the value written part by part (operation 57): to_bytes's very bytes (the echo's)
    const streamed = echoOf(probe, got.bytes, 57);
    if (streamed.length !== echo.length || streamed.some((b, i) => b !== echo[i])) {
      const at = streamed.findIndex((b, i) => b !== echo[i]);
      fail(`${label}: the Writer's bytes differ from to_bytes's (${streamed.length} against ${echo.length}, first at ${at})`);
    } else writerCompared++;
    if (oldProbe) {
      const before = echoOf(oldProbe, got.bytes);
      if (before.length !== echo.length || before.some((b, i) => b !== echo[i])) fail(`${label}: value.rs's bytes differ from the older probe's (${echo.length} against ${before.length})`);
    }
  }
}

// ---- value.rs, through rodeo-format-probe's echo (operation 0) ------------------------------------------------------------

interface ProbeExports {
  memory: WebAssembly.Memory;
  rodeo_alloc(n: number): number;
  rodeo_call(op: number, p: number, n: number): number;
  rodeo_out_ptr(): number;
  rodeo_out_len(): number;
}
// what a crate's module imports (wasm.ts's IMPORTS): Math's functions under js_ names
const mathImports = { js: Object.fromEntries(["sin", "cos", "tan", "asin", "acos", "atan", "atan2", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh", "exp", "expm1", "log", "log1p", "log2", "log10", "cbrt", "pow"].map((f) => [`js_${f}`, (Math as unknown as Record<string, unknown>)[f]]).concat([["js_hypot2", Math.hypot], ["js_hypot3", Math.hypot]])) };
async function probeAt(path: string | undefined): Promise<ProbeExports | null> {
  if (!path || !existsSync(path)) return null;
  const { instance } = await WebAssembly.instantiate(readFileSync(path), mathImports);
  return instance.exports as unknown as ProbeExports;
}
function echoOf(e: ProbeExports, bytes: Uint8Array, op = 0): Uint8Array {
  const p = e.rodeo_alloc(bytes.length) >>> 0;
  new Uint8Array(e.memory.buffer, p, bytes.length).set(bytes);
  const status = e.rodeo_call(op, p, bytes.length);
  const out = new Uint8Array(e.memory.buffer, e.rodeo_out_ptr() >>> 0, e.rodeo_out_len() >>> 0).slice();
  if (status !== 0) throw new Error(`the probe gave status ${status}: ${new TextDecoder().decode(out)}`);
  return out;
}
const PROBE_PATH = process.env.WIRE_PROBE ?? new URL("../../target/wasm32-unknown-unknown/release/rodeo_format_probe.wasm", import.meta.url).pathname;
const probe = await probeAt(PROBE_PATH);
const oldProbe = await probeAt(process.env.WIRE_PROBE_OLD);
let rustCompared = 0;
let writerCompared = 0;
let rustSameAsJs = 0;
if (!probe) console.log(`     (no format probe at ${PROBE_PATH}: build it with cargo build --release --target wasm32-unknown-unknown -p rodeo-format-probe, or set WIRE_PROBE; value.rs not checked)`);

// an answer nested deeper than the decoder's stack: a module's call falls back (NO_WASM, the TypeScript reads it) where
// the decoder would overflow, and never throws for it; a value it does decode is the whole chain. Through a slot of the
// probe, whose op 0 answers its input as it is (an input too deep to encode, or for value.rs, falls back before the
// decode, as before). Run first, while the decoder is cold: its frames are biggest then (2026-12-18, Node: cold, a
// 2,500-level answer that value.rs echoed overflowed the decoder, and the call threw a RangeError before run caught it)
if (probe) {
  const slot = wasmSlot();
  await slot.use(readFileSync(PROBE_PATH));
  const outcomes: string[] = [];
  for (const levels of [1000, 2000, 2500, 3000, 4000, 8000]) {
    let deep: unknown = { k: "num", v: 1 };
    for (let i = 0; i < levels; i++) deep = { k: "neg", a: deep };
    let out: unknown;
    try {
      out = slot.call(0, deep);
    } catch (e) {
      fail(`a ${levels}-level answer: the call threw ${String(e)}`);
      continue;
    }
    if (out === NO_WASM) {
      outcomes.push(`${levels}: TypeScript`);
      continue;
    }
    // the chain compared level by level (differ recurses as deep as the value)
    let a = out as { k: string; a?: unknown; v?: number };
    let n = 0;
    while (a && a.k === "neg") {
      a = a.a as typeof a;
      n++;
    }
    if (n !== levels || !a || a.k !== "num" || a.v !== 1) fail(`a ${levels}-level answer decoded to ${n} levels`);
    outcomes.push(`${levels}: module`);
  }
  compared += 6;
  console.log(`ok   deep answers through a slot: ${outcomes.join(", ")}`);
}

// kept strings (value.rs's tags 21 and 22, wire version 2): past an answer's first 64 strings of 4 to 1024 UTF-8 bytes, such
// a string is written in full the first time its slot sees it, kept the second and by number after; shorter and longer
// ones always in full.
// value.rs's echo of values that repeat strings of each length, in arrays, objects, Maps (as keys and values) and as
// strings equal to a key, decodes to the same value; its bytes are shorter than the same value with no repeats would
// make them when they repeat, never longer; and the decoded repeats are the one string. The Writer (operation 57, the
// value part by part and in parts whole) keeps the same strings: to_bytes's very bytes.
if (probe) {
  const streamedSame = (what: string, input: Uint8Array, echo: Uint8Array): void => {
    const streamed = echoOf(probe, input, 57);
    if (streamed.length !== echo.length || streamed.some((b, i) => b !== echo[i])) {
      fail(`kept strings ${what}: the Writer's bytes differ from to_bytes's (${streamed.length} against ${echo.length}, first at ${streamed.findIndex((b, i) => b !== echo[i])})`);
    } else writerCompared++;
  };
  const texts = ["abc", "abcd", "ünï", "日本語x", "a".repeat(1024), "b".repeat(1025), "\ud83d\ude00!!", "id", "layerId"];
  let n = 0;
  for (let round = 0; round < 200; round++) {
    const pick = (): string => texts[int(texts.length)]!;
    const v = {
      list: Array.from({ length: 1 + int(400) }, () => (int(3) === 0 ? { id: pick(), layerId: pick(), n: int(9) } : pick())),
      map: new Map(Array.from({ length: int(6) }, () => [pick(), pick()] as const)),
      nested: [[pick(), [pick(), { [pick()]: pick() }]], pick()],
    };
    const input = encodeValueAndLone(v).bytes;
    const echo = echoOf(probe, input);
    const d = differ(decodeValue(echo), v);
    if (d) fail(`kept strings ${round}: value.rs's echo decodes to another value, at ${d}`);
    streamedSame(`${round}`, input, echo);
    const again = echoOf(probe, echo);
    if (again.length !== echo.length || again.some((b, i) => b !== echo[i])) fail(`kept strings ${round}: value.rs's echo written again differs`);
    n++;
  }
  // a list of one kept string many times: in full for the first 64 such strings (KEEP_AFTER) and once more as the table
  // sees it, kept once, then 5 bytes each
  const s = "Design Layer-1";
  const list = Array.from({ length: 1000 }, () => s);
  const listInput = encodeValueAndLone(list).bytes;
  const echo = echoOf(probe, listInput);
  streamedSame("list of one string", listInput, echo);
  const want = 5 + 66 * (5 + s.length) + 934 * 5;
  if (echo.length !== want) fail(`kept strings: a list of 1,000 of one string is ${echo.length} bytes, not ${want}`);
  const back = decodeValue(echo) as string[];
  if (back.length !== 1000 || back.some((x) => x !== s)) fail("kept strings: the list decodes to other strings");
  // shorter than 4 bytes and longer than 1024: in full every time
  for (const t of ["abc", "c".repeat(1025)]) {
    const tInput = encodeValueAndLone(Array.from({ length: 200 }, () => t)).bytes;
    const e = echoOf(probe, tInput);
    streamedSame(`${t.length}-byte strings`, tInput, e);
    if (e.length !== 5 + 200 * (5 + t.length)) fail(`kept strings: ${t.length} bytes are kept (${e.length} bytes)`);
  }
  compared += n + 3;
  console.log(`ok   kept strings: ${n} values echoed by value.rs to the same value and the same bytes again, the Writer's bytes the same; repeats by number, short and long ones in full`);
}

const ROUNDS = Number(process.env.WIRE_ROUNDS ?? 20000);
for (let i = 0; i < ROUNDS; i++) same(`seeded value ${i}`, value());
for (let i = 0; i < 40; i++) same(`writer-shaped list ${i}`, shapedList(1 + int(3000)));
// small answers decoded with oneBuffer, all kept: their typed arrays share wasm.ts's pool of small answers (2026-12-17), so
// each must still hold its own bits once thousands more have been decoded after it (the pool rolls over many times), and
// small typed arrays decoded without it (sliced from a scratch view) likewise; NaNs with payloads in every float kind
{
  const kinds = [Uint8Array, Uint16Array, Uint32Array, Int32Array, Float32Array, Float64Array] as const;
  const kept: { bytes: Uint8Array; one: unknown; own: unknown }[] = [];
  for (let i = 0; i < 4000; i++) {
    const arrays: unknown[] = [];
    for (let k = int(4); k >= 0; k--) {
      const K = kinds[int(kinds.length)]!;
      const n = int(40);
      const raw = new Uint8Array(n * K.BYTES_PER_ELEMENT);
      for (let j = 0; j < raw.length; j++) raw[j] = int(256);
      // a float NaN's payload kept: an f32 or f64 of all ones in its exponent, a payload of the random bytes
      if (K === Float64Array && n > 0) raw[7] = 0x7f, raw[6] |= 0xf0;
      if (K === Float32Array && n > 0) raw[3] = 0x7f, raw[2] |= 0x80;
      arrays.push(new K(raw.buffer, 0, n));
    }
    const v = { id: i, name: `a${i % 5}`, arrays };
    const bytes = encodeValueAndLone(v).bytes;
    kept.push({ bytes, one: decodeValue(bytes, { oneBuffer: true }), own: decodeValue(bytes) });
  }
  let pooled = 0;
  for (const [i, k] of kept.entries()) {
    compared++;
    for (const [how, back] of [["with oneBuffer", k.one], ["without", k.own]] as const) {
      const again = encodeValueAndLone(back).bytes;
      if (again.length !== k.bytes.length || again.some((x, j) => x !== k.bytes[j])) fail(`small answer ${i}, decoded ${how} and kept while 4,000 more were: the bytes differ`);
    }
    for (const a of (k.own as { arrays: ArrayBufferView[] }).arrays) if (a.byteOffset !== 0 || a.buffer.byteLength !== a.byteLength) fail(`small answer ${i}: an array decoded without oneBuffer does not own its buffer`);
    const one = (k.one as { arrays: ArrayBufferView[] }).arrays;
    if (one.length > 1 && one[0]!.buffer === one[1]!.buffer && one[0]!.buffer.byteLength > k.bytes.length + 8) pooled++;
  }
  if (pooled === 0) fail("no small answer decoded with oneBuffer took its arrays from the pool");
  console.log(`ok   4,000 small answers kept and decoded both ways keep their bits (${pooled} took the pool's buffer)`);
}
// long strings past every threshold, with a lone surrogate at the start, middle, end, and none
for (const n of [0, 1, 15, 16, 17, 31, 32, 33, 63, 64, 65, 1000, 100000, 3000000]) {
  const base = "a".repeat(n);
  same(`ascii ${n}`, base);
  same(`non-ASCII ${n}`, "é".repeat(n));
  same(`mixed ${n}`, Array.from({ length: n }, (_, i) => (i % 7 === 0 ? "中" : i % 11 === 0 ? "😀" : "b")).join(""));
  for (const where of [0, Math.floor(n / 2), n]) same(`lone at ${where} of ${n}`, base.slice(0, where) + "\uD800" + base.slice(where));
  same(`lone low at end of ${n}`, base + "\uDC00");
}
// arrays of strings (wire 23 from 8 well-formed ones, string by string otherwise): seeded lists of every piece, lists
// around the floor, surrogates at items' edges (a high ending one, a low starting the next), a hole, a late non-string,
// and 16,000 ids
for (let i = 0; i < 400; i++) same(`string list ${i}`, Array.from({ length: int(40) }, () => string()));
for (const n of [0, 1, 7, 8, 9, 64]) same(`string list of ${n}`, Array.from({ length: n }, (_, i) => "s" + i + "é".repeat(i % 3)));
same("string list, high then low across items", ["a", "b", "c", "x\uD800", "\uDC00y", "d", "e", "f", "g"]);
same("string list, a lone low starting one", ["a", "b", "c", "\uDC00y", "d", "e", "f", "g"]);
same("string list, pairs inside items", ["😀", "a😀", "😀b", "\u{10FFFF}", "c", "d", "e", "f"]);
same("string list with a hole", (() => { const a: unknown[] = Array.from({ length: 9 }, (_, i) => "h" + i); delete a[3]; return a; })());
same("string list ending in a number", [...Array.from({ length: 9 }, (_, i) => "n" + i), 5]);
same("string list of empties", Array(12).fill(""));
same("16,000 ids", Array.from({ length: 16000 }, (_, i) => `{${(i * 2654435761 >>> 0).toString(16).padStart(8, "0")}-0000-4000-8000-${String(i).padStart(12, "0")}}`));
same("string lists nested in objects", { strs: Array.from({ length: 30 }, (_, i) => "t" + i), more: [Array(8).fill("x"), Array(8).fill("😀")] });
// objects that share keys in other orders and prefixes, many times over, and shapes past the cache
const shapeList: unknown[] = [];
for (let i = 0; i < 20000; i++) {
  const ks = ["a", "b", "c", "d", "e"].slice(0, 1 + (i % 5));
  if (i % 3 === 0) ks.reverse();
  const o: Record<string, number> = {};
  for (const k of ks) o[k] = i;
  shapeList.push(o, { [`k${i % 900}`]: i, a: i });
}
same("shapes in other orders and many first keys", shapeList);
same("deep nesting", JSON.parse("[".repeat(2000) + "1" + "]".repeat(2000)));
// objects nested as deep as a formula's tree (vwxFormulaWasm's 1,500 levels): the old encoder reached about 3,300
{
  let deep: unknown = { k: "num", v: 1 };
  for (let i = 0; i < 2000; i++) deep = { k: "neg", a: deep };
  same("deep objects", deep);
}

// ---- timing ---------------------------------------------------------------------------------------------------------------

const big = shapedList(300000, true);
const bigString = "abc ".repeat(5_000_000);
const best = (f: () => unknown): number => {
  let b = Infinity;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
};
const bigBytes = encodeValueAndLone(big).bytes;
console.log(`     timing, 300,000 writer-shaped objects (${(bigBytes.length / 1e6).toFixed(1)} MB), warm: encode ${best(() => encodeValueAndLone(big)).toFixed(0)} ms against the reference's ${best(() => refEncodeValueAndLone(big)).toFixed(0)}, decode ${best(() => decodeValue(bigBytes)).toFixed(0)} against ${best(() => refDecodeValue(bigBytes)).toFixed(0)}`);
console.log(`     timing, a 20 MB string: encode ${best(() => encodeValueAndLone(bigString)).toFixed(0)} ms against the reference's ${best(() => refEncodeValue(bigString)).toFixed(0)}`);

if (probe) console.log(`     value.rs: ${rustCompared.toLocaleString("en")} values echoed to the same value, ${writerCompared.toLocaleString("en")} written by the Writer in to_bytes's bytes${oldProbe ? ", the same bytes as the older probe's" : ""}; ${rustSameAsJs.toLocaleString("en")} of them in the very bytes encodeValue wrote`);
console.log(failures === 0 ? `all wireBytes checks pass (${compared.toLocaleString("en")} values: the same bytes, the same values, the same lone flag)` : `${failures} failures in ${compared} values`);
if (failures) process.exit(1);
