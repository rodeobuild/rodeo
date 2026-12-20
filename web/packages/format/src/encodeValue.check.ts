// Checks the encoder in wasm.ts against the encoder 4f3d32956 wrote, and the bounds of its shape and key cache. Run from web/:
//   node --import tsx packages/format/src/encodeValue.check.ts </dev/null
// REF below is that encoder, copied from 4f3d32956 (its "values to bytes" section, unchanged but for the export keywords).
// The bytes must match it for every value: the shape and key cache changes what a message holds, never what it says, and
// the bounds stop the cache growing past MAX_SHAPES and MAX_KEYS (wasm.ts), with the bytes decoding the same past them.

type Exports = { memory: { buffer: ArrayBuffer } };

function makeRef() {
  // the old wasm.ts's constant for its decoder, which the encoder's writers use too
  const COMPILE_AFTER = 1;
// ---- values to bytes ----------------------------------------------------------------------------------------------
//
// One pass: a value is written into a scratch buffer that grows and is kept between calls (a string's UTF-8 is written
// as its units are read; a number list is written as numbers and given up for the general form at the first value that
// is not a number). Each object key is written once and its later uses are its number; an object of a shape written
// before is its shape's number (value.rs's header). run copies the bytes into the module's memory, which takes the size
// only then. The bytes differ from the two-pass writer this replaced, but decode to the same values (encodeValue.check.ts
// keeps that writer and compares what both decode to).

/** Whether the last encode met an unpaired surrogate, which is written as U+FFFD (what TextEncoder writes). */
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

const encoder = new TextEncoder();
/** Whether the engine has String.prototype.isWellFormed (2023: Chrome 111, Safari 16.4, Firefox 119, Node 20). */
const HAS_WELL_FORMED = typeof (String.prototype as { isWellFormed?: unknown }).isWellFormed === "function";
/** From this many units a string is written by TextEncoder.encodeInto, which is faster than the loop below past it. */
const LONG_STRING = 64;

/** A string's length, then its UTF-8; an unpaired surrogate is three bytes, U+FFFD, as TextEncoder writes it. */
function putStr(s: string): void {
  const n = s.length;
  room(4 + 3 * n);
  const b = buf;
  const at = pos + 4;
  if (n >= LONG_STRING && HAS_WELL_FORMED) {
    // the same bytes as the loop: encodeInto writes an unpaired surrogate as U+FFFD too
    const written = encoder.encodeInto(s, b.subarray(at)).written;
    if (!(s as unknown as { isWellFormed(): boolean }).isWellFormed()) lone = true;
    dv.setUint32(pos, written, true);
    pos = at + written;
    return;
  }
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

/** From this many items an array of strings goes as one list (tag 23, putStrings) rather than string by string. */
const STRING_LIST = 8;

/**
 * An array of strings as one list (value.rs's tag 23): their UTF-16 lengths, then their UTF-8 written by one encodeInto
 * of them joined, rather than string by string (a list of 16,000 ids of 36 characters: 2.3 ms string by string). Each
 * string's bytes are what putStr writes for it: an unpaired surrogate is U+FFFD, one unit and three bytes, and sets
 * `lone`. A high surrogate ending one string and a low one starting the next would pair once joined, so such a list
 * is written string by string, each with its own encodeInto. False, with nothing written, when an item is not a
 * string (a hole included): the array then goes as before.
 */
function putStrings(a: readonly unknown[]): boolean {
  const n = a.length;
  let units = 0;
  let across = false;
  let highEnd = false;
  for (let i = 0; i < n; i++) {
    const x = a[i];
    if (typeof x !== "string") return false;
    const len = x.length;
    if (len > 0) {
      const first = x.charCodeAt(0);
      if (highEnd && first >= 0xdc00 && first <= 0xdfff) across = true;
      const last = x.charCodeAt(len - 1);
      highEnd = last >= 0xd800 && last <= 0xdbff;
    }
    units += len;
  }
  room(9 + 4 * n + 3 * units);
  buf[pos] = 23;
  dv.setUint32(pos + 1, n, true);
  let p = pos + 9;
  for (let i = 0; i < n; i++) {
    dv.setUint32(p, (a[i] as string).length, true);
    p += 4;
  }
  const from = p;
  if (!across) {
    const joined = (a as readonly string[]).join("");
    p += encoder.encodeInto(joined, buf.subarray(p)).written;
    if (!wellFormed(joined)) lone = true;
  } else {
    lone = true;
    for (let i = 0; i < n; i++) p += encoder.encodeInto(a[i] as string, buf.subarray(p)).written;
  }
  dv.setUint32(pos + 5, p - from, true);
  pos = p;
  return true;
}

/** Whether `s` has no unpaired surrogate. */
function wellFormed(s: string): boolean {
  if (HAS_WELL_FORMED) return (s as unknown as { isWellFormed(): boolean }).isWellFormed();
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) i++;
    else if (c >= 0xd800 && c <= 0xdfff) return false;
  }
  return true;
}

function putArray(a: readonly unknown[]): void {
  const n = a.length;
  if (n >= STRING_LIST && typeof a[0] === "string" && putStrings(a)) return;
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

/** The wire code of a view's typed array (TYPED's first that it is an instance of), or 0 for one the modules don't take. */
function viewCode(v: ArrayBufferView): number {
  if (v instanceof Uint8Array) return 8;
  for (let i = 1; i < TYPED.length; i++) if (v instanceof TYPED[i]![0]) return TYPED[i]![1];
  return 0;
}

function putView(v: ArrayBufferView): void {
  const code = viewCode(v);
  if (code === 0) throw new Error("only Uint8, Float32, Float64, Uint16, Uint32 and Int32 arrays can be passed to WebAssembly");
  const per = (v as unknown as { BYTES_PER_ELEMENT: number }).BYTES_PER_ELEMENT;
  if (holesOn && code === 8 && v.byteLength >= HOLE_MIN && v.buffer !== holeExports!.memory.buffer) {
    // a big byte array is not copied into the scratch: it gets a room of its own in the module (run), which the module
    // takes over (value.rs's tag 20), so its bytes are copied once and never held twice. The header names the room's
    // address, written once it is allocated (run fills the slot).
    room(9);
    buf[pos] = 20;
    dv.setUint32(pos + 1, v.byteLength, true);
    dv.setUint32(pos + 5, 0, true);
    holes.push({ at: pos + 5, view: new Uint8Array(v.buffer, v.byteOffset, v.byteLength) });
    pos += 9;
    return;
  }
  room(5 + v.byteLength);
  buf[pos] = code;
  dv.setUint32(pos + 1, v.byteLength / per, true);
  // a Uint8Array is copied as it is (no byte view made for it); a small one byte by byte, which is cheaper than set's call
  if (code === 8) {
    const u = v as Uint8Array;
    const n = u.length;
    if (n <= SMALL_VIEW) {
      const b = buf;
      const at = pos + 5;
      for (let i = 0; i < n; i++) b[at + i] = u[i]!;
    } else buf.set(u, pos + 5);
  } else buf.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), pos + 5);
  pos += 5 + v.byteLength;
}

/**
 * The big byte views of the message being encoded for a call (encodeMessage): each is a hole, whose address slot is at
 * scratch position `at`. run gives each its own room in the module, copies its bytes there and writes the room's
 * address into the slot, so the module takes the bytes over (value.rs's tag 20). Only a call's encoding has holes
 * (holesOn); the rest of the wire is the one encodeValue writes.
 */
interface Hole {
  at: number;
  view: Uint8Array;
}
/** Up to this many bytes a Uint8Array is copied into the scratch byte by byte rather than by set. */
const SMALL_VIEW = 32;
/** From this many bytes a byte view is a hole in a call's message rather than copied into the scratch. */
const HOLE_MIN = 64 * 1024;
let holes: Hole[] = [];
let holesOn = false;
/**
 * The module whose call is being encoded: a view of its memory is copied into the scratch, not made a hole (the memory's
 * buffer moves when a call's allocation grows it, so such a view would be detached before its bytes are copied).
 */
let holeExports: Exports | null = null;

// The object keys, numbered as the header of value.rs says: a key's text the first time it is written, its number after
// (0x80000000 | number). The numbers are this encode's, from 0, in the order the texts are written, as the readers number them.
// Each key's record: the encode (epoch) that numbered it last, and its number then. A record outlives the encode, so a key
// met again costs one lookup rather than a lookup and an insert; the records are dropped past MAX_KEY_RECORDS.
interface KeyRecord {
  epoch: number;
  id: number;
}
let keyRecords = new Map<string, KeyRecord>();
const MAX_KEY_RECORDS = 1 << 16;
/** The encode numbering keys now, and how many keys it has numbered (the next key's number). */
let epoch = 0;
let keyCount = 0;

// The shapes written in this encode, by their key numbers joined with commas (one key list has one shape, and the
// numbers are the list's: a key list of n keys is n numbers, so the join is the list). A Written is the shape's own, so
// its compiled writer is made once and used by every object of the shape.
let shapeByIds = new Map<string, Written>();
let shapes = 0;

// The key numbers of the object whose header is being written (putHeader's scratch).
const idStack: number[] = [];
// the key records of that object's keys, in the same order
const recStack: KeyRecord[] = [];

/** A shape written in this encode: its keys, its number, and how its objects' values are written. */
interface Written {
  readonly keys: readonly string[];
  readonly shape: number;
  /** how many of its objects this encode has written key by key */
  uses: number;
  /** its compiled writer; null until it is made, undefined when it can't be (a __proto__ key, or no eval) */
  write: ((v: Record<string, unknown>) => void) | null | undefined;
}

/** By its first key, the last shape written that starts with it (putObject's fast path). */
let recentShape = new Map<string, Written>();

/**
 * The compiled writers of the shapes encodes have met often, by their key lists (JSON): each reads the shape's keys by
 * name in order and writes each value, which V8 does several times as fast as reading them by a key it is handed (one
 * place reading many shapes' keys). They read the same properties in the same order, so the bytes are the same. Kept
 * for later encodes, up to MAX_WRITERS of them.
 */
const WRITERS = new Map<string, ((v: Record<string, unknown>) => void) | undefined>();
const MAX_WRITERS = 4096;
/** False once a page's content policy has refused `new Function`: every object is then written key by key. */
let canCompileWriters = true;

function writerOf(keys: readonly string[]): ((v: Record<string, unknown>) => void) | undefined {
  const sig = JSON.stringify(keys);
  if (WRITERS.has(sig)) return WRITERS.get(sig);
  let w: ((v: Record<string, unknown>) => void) | undefined;
  // v["__proto__"] in a literal reads an own __proto__ as v[k] would, but such objects are rare: written key by key
  if (canCompileWriters && !keys.includes("__proto__")) {
    try {
      w = new Function("put", `return function (v) { ${keys.map((k) => `put(v[${JSON.stringify(k)}]);`).join(" ")} };`)(put) as (v: Record<string, unknown>) => void;
    } catch {
      canCompileWriters = false;
    }
  }
  if (WRITERS.size < MAX_WRITERS) WRITERS.set(sig, w);
  return w;
}

/**
 * How deep objects are nested at the one being written (putObject). Past WRITER_DEPTH, values are written key by key
 * in putObject itself: a compiled writer adds two frames a level, and a deep input (a formula's tree 1,500 levels down)
 * must reach as deep as it did before the writers.
 */
let depth = 0;
const WRITER_DEPTH = 64;

/** An object's values in its shape's key order: by the shape's compiled writer once the shape is common. */
function putValues(v: Record<string, unknown>, s: Written): void {
  if (s.write) return s.write(v);
  if (s.write === null && ++s.uses >= COMPILE_AFTER) {
    s.write = writerOf(s.keys);
    if (s.write) return s.write(v);
  }
  const keys = s.keys;
  for (let i = 0; i < keys.length; i++) put(v[keys[i]!]);
}

/**
 * An object: a shape (tag 18) the first time its key list is written, or its number (tag 19) after that; each key its
 * text the first time, else its number. Keys are the own enumerable keys, in Object.keys' order (what Object.entries gave).
 */
function putObject(v: Record<string, unknown>): void {
  // kept small (its header in putHeader, which doesn't recurse): this frame is on the stack once a nesting level
  const keys = Object.keys(v);
  const s = putHeader(keys);
  if (s === null) return;
  if (depth < WRITER_DEPTH) putShallow(v, s);
  else for (let i = 0; i < keys.length; i++) put(v[keys[i]!]);
}

/** An object's header for these keys (tag 7 when there are none, else 18 or 19) and its shape, or null for none. */
function putHeader(keys: string[]): Written | null {
  const n = keys.length;
  room(5);
  if (n === 0) {
    buf[pos] = 7;
    dv.setUint32(pos + 1, 0, true);
    pos += 5;
    return null;
  }
  headerWritten = true;
  // the last shape written whose first key is this one: when its keys are these, in this order, it is this object's
  // shape (a key list has one shape number), and no key need be looked up
  const recent = recentShape.get(keys[0]!);
  if (recent !== undefined && recent.keys.length === n) {
    let i = 1;
    while (i < n && recent.keys[i] === keys[i]) i++;
    if (i === n) {
      buf[pos] = 19;
      dv.setUint32(pos + 1, recent.shape, true);
      pos += 5;
      return recent;
    }
  }
  // the keys' numbers (-1 for a key not yet written: the list is then a new shape)
  idStack.length = 0;
  recStack.length = 0;
  let known = true;
  for (let i = 0; i < n; i++) {
    const k = keys[i]!;
    let rec = keyRecords.get(k);
    if (rec === undefined) {
      rec = { epoch: -1, id: -1 };
      keyRecords.set(k, rec);
    }
    recStack.push(rec);
    if (rec.epoch === epoch) idStack.push(rec.id);
    else {
      known = false;
      idStack.push(-1);
    }
  }
  // the shape, if this key list was written before
  if (known) {
    const s = shapeByIds.get(idStack.join(","));
    if (s !== undefined) {
      buf[pos] = 19;
      dv.setUint32(pos + 1, s.shape, true);
      pos += 5;
      recentShape.set(keys[0]!, s);
      return s;
    }
  }
  buf[pos] = 18;
  dv.setUint32(pos + 1, n, true);
  pos += 5;
  for (let i = 0; i < n; i++) {
    let id = idStack[i]!;
    if (id < 0) {
      const rec = recStack[i]!;
      id = keyCount++;
      rec.epoch = epoch;
      rec.id = id;
      putStr(keys[i]!);
      idStack[i] = id;
    } else {
      room(4);
      dv.setUint32(pos, 0x80000000 | id, true);
      pos += 4;
    }
  }
  const s: Written = { keys, shape: shapes++, uses: 0, write: null };
  shapeByIds.set(idStack.join(","), s);
  recentShape.set(keys[0]!, s);
  return s;
}

/** An object's values near the top (depth below WRITER_DEPTH): by putValues, counting the level. */
function putShallow(v: Record<string, unknown>, s: Written): void {
  depth++;
  putValues(v, s);
  depth--;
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
  // the key and shape tables are made fresh only after an encode that wrote an object's header (putHeader sets
  // headerWritten): a number list or a string, the commonest arguments, starts with the tables it already has
  if (headerWritten) {
    // a new epoch: every key is unnumbered until this encode writes it (keyRecords' records are then stale)
    epoch++;
    keyCount = 0;
    if (keyRecords.size > MAX_KEY_RECORDS) keyRecords = new Map();
    shapeByIds.clear();
    shapes = 0;
    recentShape.clear();
    headerWritten = false;
  }
  depth = 0;
  idStack.length = 0;
  if (!putFlat(v)) put(v);
  return pos;
}

/**
 * A plain object whose values are all primitives (a record of strings and numbers, the commonest argument of a call),
 * written without the object tables: as the first and only object of its message, its header is tag 18 and its keys'
 * texts in order, which is what putHeader writes for it once the tables are fresh (encodeScratch makes them so when a
 * header was written, and this writes none, so they stay fresh). Gives false, having written nothing, for any other
 * value: the general writer then writes it as before, and the same bytes decode to the same values either way.
 */
function putFlat(v: unknown): boolean {
  if (typeof v !== "object" || v === null || Array.isArray(v) || ArrayBuffer.isView(v) || v instanceof Map) return false;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  const n = keys.length;
  if (n === 0) return false;
  for (let i = 0; i < n; i++) {
    const k = keys[i]!;
    if (k === "__proto__") return false;
    const x = o[k];
    if ((typeof x === "object" && x !== null) || typeof x === "function" || typeof x === "symbol" || typeof x === "bigint") return false;
  }
  room(5);
  buf[pos] = 18;
  dv.setUint32(pos + 1, n, true);
  pos += 5;
  for (let i = 0; i < n; i++) putStr(keys[i]!);
  for (let i = 0; i < n; i++) put(o[keys[i]!]);
  return true;
}

/** Whether an object's header was written since the tables were last made fresh (encodeScratch). */
let headerWritten = false;

function releaseScratch(): void {
  if (buf.length <= 64 * 1024 * 1024) return;
  buf = new Uint8Array(1 << 16);
  dv = new DataView(buf.buffer);
}





/** A value as bytes, as the crates read them. */
function encodeValue(v: unknown): Uint8Array {
  return encodeValueAndLone(v).bytes;
}

/** encodeValue, with the `lone` flag its encoding left (for encodeValue.check.ts). */
function encodeValueAndLone(v: unknown): { bytes: Uint8Array; lone: boolean } {
  const size = encodeScratch(v);
  const bytes = buf.slice(0, size);
  releaseScratch();
  return { bytes, lone };
}

  return { encodeValue, encodeValueAndLone };
}
const REF = makeRef();

import { decodeValue, differ, encodeValue, encodeValueAndLone, encoderTables } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

// ---- the bounds (the shape and key cache) ------------------------------------------------------------------------

// wasm.ts's MAX_CACHED_SHAPES and MAX_KEY_RECORDS: the tables may not pass them, however many shapes an encoder meets
const MAX_SHAPES = 1 << 13;
const MAX_KEYS = 1 << 16;

{
  // one message of 100,000 objects, each with its own key list (a shape never met before), then bytes that decode to them
  const objs: Record<string, unknown>[] = [];
  for (let i = 0; i < 100_000; i++) objs.push({ [`k${i}`]: i, z: i % 7 });
  const bytes = encodeValue(objs);
  const t = encoderTables();
  check(t.shapes <= MAX_SHAPES, `one message of 100,000 distinct shapes: ${t.shapes} shapes kept, bound ${MAX_SHAPES}`);
  check(t.keys <= MAX_KEYS, `one message of 100,000 distinct shapes: ${t.keys} key records kept, bound ${MAX_KEYS}`);
  const back = decodeValue(bytes);
  check(differ(back, objs) === "", `100,000 distinct shapes decode to the same objects: ${differ(back, objs)}`);
}
{
  // then 100,000 messages, each a new shape: the tables stay inside the bounds all the way through
  let worst = 0;
  let worstKeys = 0;
  for (let i = 0; i < 100_000; i++) {
    const v = { [`m${i}`]: [i, `s${i}`], tail: { [`n${i}`]: true } };
    const bytes = encodeValue(v);
    if (i % 997 === 0) check(differ(decodeValue(bytes), v) === "", `message ${i} of new shapes decodes to its value`);
    const t = encoderTables();
    worst = Math.max(worst, t.shapes);
    worstKeys = Math.max(worstKeys, t.keys);
  }
  check(worst <= MAX_SHAPES, `100,000 messages of new shapes: at most ${worst} shapes kept, bound ${MAX_SHAPES}`);
  check(worstKeys <= MAX_KEYS, `100,000 messages of new shapes: at most ${worstKeys} key records kept, bound ${MAX_KEYS}`);
}

// ---- parity with the encoder 4f3d32956 wrote (the reference below) ---------------------------------------------

let seed = 0x2f6e2b1;
function rnd(): number {
  // mulberry32
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function pick<T>(a: readonly T[]): T {
  return a[Math.floor(rnd() * a.length)]!;
}

// key lists that recur, some in another order and some with a key added to a list met before (the same shape re-used
// after a key is added: its own shape, not the old one)
const SHAPES: readonly (readonly string[])[] = [
  ["a", "b"],
  ["b", "a"],
  ["a", "b", "c"],
  ["a", "b", "c", "d"],
  ["x"],
  ["name", "id", "tags"],
  ["é", "🙂"],
  ["trim", "left", "right"],
  ["width", "height", "config", "leaf"],
  ["k0", "k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8", "k9", "k10", "k11"],
];

const STRINGS = ["", "a", "hello", "é", "🙂 text", "a longer string that is kept past the first few", "\ud800", "x\udc00y", "\ud83d"];
const NUMBERS = [0, -0, 1, -1, 2147483647, -2147483648, 2147483648, 0.5, -1.25, 1e300, 5e-324, NaN, Infinity, -Infinity];

function value(depth: number): unknown {
  const r = rnd();
  if (depth > 3 || r < 0.3) {
    const q = rnd();
    if (q < 0.35) return pick(NUMBERS);
    if (q < 0.6) return pick(STRINGS);
    if (q < 0.7) return pick([true, false, null, undefined]);
    return Math.floor(rnd() * 1000) - 300;
  }
  if (r < 0.4) {
    // dense or sparse arrays (a hole is in the list as undefined)
    const n = Math.floor(rnd() * 12);
    const a: unknown[] = [];
    for (let i = 0; i < n; i++) a.push(rnd() < 0.15 ? undefined : rnd() < 0.7 ? Math.floor(rnd() * 50) : value(depth + 1));
    if (rnd() < 0.1) a.length += 2;
    return a;
  }
  if (r < 0.46) {
    // typed arrays, small and big (a 100 KB one is the big case)
    const big = rnd() < 0.2;
    const n = big ? 100_000 : Math.floor(rnd() * 8);
    switch (Math.floor(rnd() * 6)) {
      case 0:
        return Uint8Array.from({ length: n }, () => Math.floor(rnd() * 256));
      case 1:
        return Float64Array.from({ length: n }, () => rnd() * 1000 - 500);
      case 2:
        return Float32Array.from({ length: n }, () => rnd());
      case 3:
        return Int32Array.from({ length: n }, () => Math.floor(rnd() * 100) - 50);
      case 4:
        return Uint16Array.from({ length: n }, () => Math.floor(rnd() * 65536));
      default:
        return Uint32Array.from({ length: n }, () => Math.floor(rnd() * 4000000000));
    }
  }
  if (r < 0.5) {
    const m = new Map<string, unknown>();
    m.set(pick(["x", "y"]), value(depth + 1));
    return m;
  }
  // an object: a shape (its key order may be shuffled), its values written in between other shapes' objects
  const keys = [...pick(SHAPES)];
  if (rnd() < 0.2) keys.reverse();
  const o: Record<string, unknown> = {};
  for (const k of keys) o[k] = value(depth + 1);
  return o;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

function compare(v: unknown, what: string): number {
  const a = REF.encodeValueAndLone(v);
  const b = encodeValueAndLone(v);
  check(same(a.bytes, b.bytes), `${what}: bytes differ (${a.bytes.length} against ${b.bytes.length})`);
  check(a.lone === b.lone, `${what}: lone surrogate flag differs`);
  const d = differ(decodeValue(a.bytes), decodeValue(b.bytes));
  check(d === "", `${what}: the bytes decode differently: ${d}`);
  return b.bytes.length;
}

// the cases named, each once, in an order that puts other shapes between them
compare({ a: 1, b: 2 }, "a shape");
compare({ b: 2, a: 1 }, "the same keys in another order");
compare({ a: 1, b: 2, c: 3 }, "the shape with a key added");
compare({ a: 1, b: 2 }, "the first shape again, after the added one");
compare([{ a: 1 }, { a: 2, b: 3 }, { b: 3, a: 2 }, { a: 4, b: 5 }], "shapes sharing keys in one message");
compare({ n: -0, m: NaN, inf: -Infinity, zero: 0 }, "-0 and NaN");
compare(["\ud800", "x\udc00y", "\ud83d alone", "ok"], "lone surrogates in strings and keys");
compare({ "\ud800": 1, ok: "\udc00" }, "lone surrogates as keys");
compare([, 1, , 2], "sparse array");
compare(new Float64Array(100_000).map((_, i) => i * 0.5), "a 100,000 item Float64Array");
compare(new Uint8Array(200_000).map((_, i) => i & 255), "a 200,000 byte Uint8Array");
compare({ wrap: new Int32Array([1, -2, 3]), again: { a: 1, b: 2 } }, "a typed array between shapes");

// 20,000 seeded values, each encoded by the reference and by the new encoder in the same order, so both carry their state
// from one value to the next
const ROUNDS = 20_000;
let bytesTotal = 0;
for (let i = 0; i < ROUNDS; i++) {
  const v = rnd() < 0.2 ? pick(SHAPES.map((s) => Object.fromEntries(s.map((k) => [k, i])))) : value(0);
  bytesTotal += compare(v, `value ${i}`);
}
check(bytesTotal > 0, "the seeded values wrote bytes");
console.log(`encodeValue: ${ROUNDS} seeded values and ${bytesTotal.toLocaleString("en")} bytes compared with the reference`);
console.log(failures === 0 ? "encodeValue: all match" : `encodeValue: ${failures} FAILED`);
if (failures !== 0) process.exit(1);
