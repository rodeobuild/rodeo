// Checks wasm.ts's encodeValue (what every ported package hands its input to its module through) against the
// encodeValue it replaced: the bytes differ (keys are written once and objects of one shape share a number), so what
// they must agree on is what they decode to (decodeValue, to the bit), the `lone` flag that run() reads (an unpaired
// surrogate anywhere in the input means the TypeScript reads the file), and encodeValue's own bytes. The reference
// below is the old code, copied whole (its own module state),
// so the comparison stays after wasm.ts changes. Run from web/:
//   npx tsx packages/format/src/encodeValue.check.ts
// Made-up values (seeded): every kind (undefined, null, booleans, whole numbers at the int32 edges, -0, NaN, infinities,
// floats), strings (empty, ASCII, 2-, 3- and 4-byte UTF-8, lone high and low surrogates at the start, middle and end,
// just under and over LONG, long strings with and without surrogates), arrays (empty, of numbers, with holes, mixed,
// nested deep, with extra properties), every typed array kind at offsets into a bigger buffer (and two kinds that cannot
// be passed), Maps with non-string keys, objects with numeric-looking keys (their order), non-ASCII and lone-surrogate
// keys, inherited enumerable properties, zero keys and thousands of keys, Dates and null-prototype objects, and values
// that cannot be passed (the message must match). Timed warm, old against new, on plain data shaped like the writers'
// drawing input (100,000 objects). The real inputs (the PDF writer's drawPagesInput and the IFC writer's gatherIfc on
// the public samples) are compared by the packages that own them, which import their own gatherers.

import { decodeValue, differ, encodeValue, encodeValueAndLone } from "./wasm.ts";

let failures = 0;
let compared = 0;
const fail = (what: string): void => {
  failures++;
  console.log(`FAIL ${what}`);
};

// ---- the reference: the encodeValue this check was written against (wasm.ts before it was made fast) ----------------

const refEncoder = new TextEncoder();
let refLone = false;

function refUtf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else {
      if (c >= 0xd800 && c <= 0xdfff) refLone = true;
      n += 3;
    }
  }
  return n;
}

const REF_LONG = 4096;
const refLong: (Uint8Array | null)[] = [];
let refLongAt = 0;
const REF_SURROGATE = /[\uD800-\uDFFF]/;

function refStrSize(s: string): number {
  if (s.length < REF_LONG) return refUtf8Length(s);
  if (REF_SURROGATE.test(s)) {
    const before = refLone;
    refLone = false;
    const n = refUtf8Length(s);
    const unpaired = refLone;
    refLone ||= before;
    if (unpaired) {
      refLong.push(null);
      return n;
    }
  }
  const b = refEncoder.encode(s);
  refLong.push(b);
  return b.length;
}

const refIsWhole = (n: number): boolean => Number.isInteger(n) && n >= -2147483648 && n <= 2147483647 && !Object.is(n, -0);
const refIsNumbers = (a: readonly unknown[]): boolean => a.length > 0 && a.every((x) => typeof x === "number");

const REF_TYPED: readonly [new (...a: never[]) => ArrayBufferView, number][] = [
  [Uint8Array, 8],
  [Float32Array, 10],
  [Float64Array, 11],
  [Uint16Array, 12],
  [Uint32Array, 13],
  [Int32Array, 14],
];

function refSizeOf(v: unknown): number {
  if (v === undefined || v === null || typeof v === "boolean") return 1;
  if (typeof v === "number") return refIsWhole(v) ? 5 : 9;
  if (typeof v === "string") return 5 + refStrSize(v);
  if (Array.isArray(v)) {
    if (refIsNumbers(v)) return 5 + 8 * v.length;
    let n = 5;
    for (const x of v) n += refSizeOf(x);
    return n;
  }
  if (ArrayBuffer.isView(v)) {
    if (!REF_TYPED.some(([T]) => v instanceof T)) throw new Error("only Uint8, Float32, Float64, Uint16, Uint32 and Int32 arrays can be passed to WebAssembly");
    return 5 + v.byteLength;
  }
  if (v instanceof Map) {
    let n = 5;
    for (const [k, x] of v) n += refSizeOf(k) + refSizeOf(x);
    return n;
  }
  if (typeof v === "object") {
    let n = 5;
    for (const [k, x] of Object.entries(v)) n += 4 + refStrSize(k) + refSizeOf(x);
    return n;
  }
  throw new Error(`a ${typeof v} cannot be passed to WebAssembly`);
}

function refWriteStr(s: string, d: DataView, at: number): number {
  const b = s.length >= REF_LONG ? refLong[refLongAt++] : null;
  if (b) {
    d.setUint32(at, b.length, true);
    new Uint8Array(d.buffer, d.byteOffset + at + 4, b.length).set(b);
    return at + 4 + b.length;
  }
  const n = refUtf8Length(s);
  d.setUint32(at, n, true);
  refEncoder.encodeInto(s, new Uint8Array(d.buffer, d.byteOffset + at + 4, n));
  return at + 4 + n;
}

function refWrite(v: unknown, d: DataView, at: number): number {
  if (v === undefined) return d.setUint8(at, 0), at + 1;
  if (v === null) return d.setUint8(at, 1), at + 1;
  if (typeof v === "boolean") return d.setUint8(at, v ? 3 : 2), at + 1;
  if (typeof v === "number") {
    if (refIsWhole(v)) {
      d.setUint8(at, 17);
      d.setInt32(at + 1, v, true);
      return at + 5;
    }
    d.setUint8(at, 4);
    d.setFloat64(at + 1, v, true);
    return at + 9;
  }
  if (typeof v === "string") return d.setUint8(at, 5), refWriteStr(v, d, at + 1);
  if (Array.isArray(v)) {
    if (refIsNumbers(v)) {
      d.setUint8(at, 9);
      d.setUint32(at + 1, v.length, true);
      let p = at + 5;
      for (const x of v as number[]) {
        d.setFloat64(p, x, true);
        p += 8;
      }
      return p;
    }
    d.setUint8(at, 6);
    d.setUint32(at + 1, v.length, true);
    let p = at + 5;
    for (const x of v) p = refWrite(x, d, p);
    return p;
  }
  if (ArrayBuffer.isView(v)) {
    const kind = REF_TYPED.find(([T]) => v instanceof T)!;
    const per = (v as unknown as { BYTES_PER_ELEMENT: number }).BYTES_PER_ELEMENT;
    d.setUint8(at, kind[1]);
    d.setUint32(at + 1, v.byteLength / per, true);
    new Uint8Array(d.buffer, d.byteOffset + at + 5, v.byteLength).set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    return at + 5 + v.byteLength;
  }
  if (v instanceof Map) {
    d.setUint8(at, 15);
    d.setUint32(at + 1, v.size, true);
    let p = at + 5;
    for (const [k, x] of v) p = refWrite(x, d, refWrite(k, d, p));
    return p;
  }
  const entries = Object.entries(v as object);
  d.setUint8(at, 7);
  d.setUint32(at + 1, entries.length, true);
  let p = at + 5;
  for (const [k, x] of entries) p = refWrite(x, d, refWriteStr(k, d, p));
  return p;
}

/** The old encodeValue: its bytes, and the lone flag its sizing left. */
function refEncode(v: unknown): { bytes: Uint8Array; lone: boolean } {
  refLong.length = 0;
  refLongAt = 0;
  refLone = false;
  const out = new Uint8Array(refSizeOf(v));
  refWrite(v, new DataView(out.buffer), 0);
  refLong.length = 0;
  return { bytes: out, lone: refLone };
}

// ---- comparing ------------------------------------------------------------------------------------------------------

/** The reference's error (if it throws) or its bytes and flag, and the same for the new code. */
function outcome(f: () => { bytes: Uint8Array; lone: boolean }): { bytes: Uint8Array; lone: boolean } | { error: string } {
  try {
    return f();
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): string {
  if (a.length !== b.length) return `length ${a.length} is not ${b.length}`;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return `byte ${i}: ${a[i]} is not ${b[i]}`;
  return "";
}

function compare(label: string, v: unknown): void {
  compared++;
  const ref = outcome(() => refEncode(v));
  const got = outcome(() => encodeValueAndLone(v));
  if ("error" in ref || "error" in got) {
    if (!("error" in ref) || !("error" in got) || ref.error !== got.error) {
      fail(`${label}: ${"error" in ref ? `reference threw ${ref.error}` : "reference gave bytes"}, new ${"error" in got ? `threw ${got.error}` : "gave bytes"}`);
    }
    return;
  }
  // the bytes differ by design (each key is written once, objects of one shape share a number): what they decode to
  // must be the same, to the bit, through decodeValue, and the lone flag the same
  const diff = differ(decodeValue(got.bytes), decodeValue(ref.bytes));
  if (diff) fail(`${label}: decodes differently: ${diff}`);
  if (ref.lone !== got.lone) fail(`${label}: lone ${got.lone} is not ${ref.lone}`);
  // the bytes the public function gives are the same too
  const plain = encodeValue(v);
  const plainDiff = sameBytes(got.bytes, plain);
  if (plainDiff) fail(`${label}: encodeValue gives different bytes from encodeValueAndLone: ${plainDiff}`);
}

// ---- made-up values -------------------------------------------------------------------------------------------------

/** mulberry32: a seeded generator, so a failing case can be run again. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NUMS = [0, -0, 1, -1, 7, 2147483647, -2147483648, 2147483648, -2147483649, 4294967295, 4294967296, 0.5, -0.25, 1e300, 5e-324, NaN, Infinity, -Infinity, 3.14159, 1e21, 123456789.123, -1e-7];
const LONG_ASCII = "abcdefghij".repeat(420);
const STRINGS: string[] = [
  "", "a", "abc", "hello world", "é", "漢字", "😀", "a😀b", "\ud800", "\udc00", "a\ud800", "\udc00b", "x\ud800y", "𐀀", "a😀\udc00b", "\ud83d", "\ude00\ud83d",
  "ÿ".repeat(3), "漢".repeat(40), "😀".repeat(30), "q".repeat(4095), "q".repeat(4096), "q".repeat(4097), LONG_ASCII,
  "\ud800" + "a".repeat(4096), "a".repeat(4096) + "\udc00", "a".repeat(2000) + "\ud800" + "b".repeat(2100),
  "é".repeat(3000) + "\udc00", "😀".repeat(1500) + "\ud800", "漢".repeat(2000) + "😀", "b".repeat(4095) + "\ud800",
  "c".repeat(4096) + "😀".repeat(10),
];
const KEYS: string[] = [
  "", "x", "a", "b", "c", "id", "name", "x1", "10", "2", "-1", "01", "1.5", "4294967295", "4294967296", "0", "é", "漢", "😀", "k\ud800", "\udc00",
  "key\ud800end", "long key ".repeat(600), "q".repeat(4096), "ÿ", "abc\u0000", " ",
];

function randomKey(r: () => number): string {
  const roll = r();
  if (roll < 0.7) return KEYS[Math.floor(r() * KEYS.length)]!;
  if (roll < 0.9) return String(Math.floor(r() * 100000) - 50);
  return "k" + Math.floor(r() * 1000000).toString(36);
}

function randomString(r: () => number): string {
  if (r() < 0.6) return STRINGS[Math.floor(r() * STRINGS.length)]!;
  const n = Math.floor(r() * 40);
  let s = "";
  for (let i = 0; i < n; i++) {
    const roll = r();
    s += roll < 0.6 ? String.fromCharCode(32 + Math.floor(r() * 90)) : roll < 0.8 ? "é" : roll < 0.9 ? "😀" : roll < 0.95 ? "\ud800" : "\udfff";
  }
  return s;
}

function typedArray(r: () => number): ArrayBufferView {
  const kinds = [Uint8Array, Float32Array, Float64Array, Uint16Array, Uint32Array, Int32Array];
  const K = kinds[Math.floor(r() * kinds.length)]!;
  const per = K.BYTES_PER_ELEMENT;
  const big = new ArrayBuffer(per * 64 + 24);
  // an offset that is a multiple of the element size (a typed array's own rule), or a Uint8Array's any offset
  const offset = K === Uint8Array ? Math.floor(r() * 9) : Math.floor(r() * 3) * per;
  const n = Math.floor(r() * 8);
  const view = new K(big, offset, n);
  for (let i = 0; i < view.length; i++) (view as unknown as Record<number, number>)[i] = NUMS[Math.floor(r() * NUMS.length)]!;
  if (r() < 0.05) return new Int8Array(new ArrayBuffer(4));
  if (r() < 0.03) return new DataView(new ArrayBuffer(8));
  return view;
}

function randomValue(r: () => number, depth: number): unknown {
  const roll = r();
  if (roll < 0.1) return undefined;
  if (roll < 0.14) return null;
  if (roll < 0.17) return r() < 0.5;
  if (roll < 0.35) return NUMS[Math.floor(r() * NUMS.length)];
  if (roll < 0.45) return r() * 1000 - 500;
  if (roll < 0.6) return randomString(r);
  if (depth > 4) return Math.floor(r() * 10);
  if (roll < 0.66) return typedArray(r);
  if (roll < 0.72) {
    const n = Math.floor(r() * 6);
    return Array.from({ length: n }, () => NUMS[Math.floor(r() * NUMS.length)]);
  }
  if (roll < 0.78) {
    const n = Math.floor(r() * 5);
    return Array.from({ length: n }, () => randomValue(r, depth + 1));
  }
  if (roll < 0.82) {
    const m = new Map<unknown, unknown>();
    const n = Math.floor(r() * 5);
    for (let i = 0; i < n; i++) {
      const k = r() < 0.5 ? NUMS[Math.floor(r() * NUMS.length)] : r() < 0.3 ? null : r() < 0.5 ? { o: 1 } : randomString(r);
      m.set(k, randomValue(r, depth + 1));
    }
    return m;
  }
  const o: Record<string, unknown> = r() < 0.1 ? Object.create(null) : {};
  const n = Math.floor(r() * 7);
  for (let i = 0; i < n; i++) o[randomKey(r)] = randomValue(r, depth + 1);
  return o;
}

// the cases that matter by hand, then the seeded ones
const HAND: [string, unknown][] = [
  ["undefined", undefined],
  ["null", null],
  ["true", true],
  ["false", false],
  ["empty string", ""],
  ["empty array", []],
  ["empty object", {}],
  ["empty Map", new Map()],
  ["Date", new Date(0)],
  ["null-prototype object", Object.assign(Object.create(null), { a: 1 })],
  ["ArrayBuffer", new ArrayBuffer(4)],
  ["function", () => 1],
  ["symbol", Symbol("s")],
  ["bigint", 10n],
  ["typed array of an unsupported kind", new Int8Array(3)],
  ["a DataView", new DataView(new ArrayBuffer(4))],
  ["an object holding a function", { a: () => 1 }],
  ["an array holding a symbol", [1, Symbol("x")]],
  ["a Map holding a bigint key", new Map([[1n, 2]])],
  ["a number array with a hole", [1, , 3]],
  ["an array of holes", new Array(5)],
  ["an array with holes and strings", [, "a", , "b"]],
  ["an array with an undefined", [1, undefined, 2]],
  ["an array with an extra property", Object.assign([1, 2, 3], { extra: "x" })],
  ["an array of numbers and a string", [1, 2, "3"]],
  ["int32 edges", [2147483647, -2147483648, 2147483648, -2147483649, 0, -0]],
  ["-0 and NaN", [-0, NaN, Infinity, -Infinity]],
  ["the number 1e21", 1e21],
  ["a long string with a lone high surrogate at the start", "\ud800" + "z".repeat(5000)],
  ["a long string with a lone low surrogate at the end", "z".repeat(5000) + "\udc00"],
  ["a long string with a lone surrogate in the middle", "z".repeat(2500) + "\ud800" + "z".repeat(2500)],
  ["a long string of paired surrogates", "😀".repeat(3000)],
  ["a long string of 4095 characters", "q".repeat(4095)],
  ["a long string of 4096 characters", "q".repeat(4096)],
  ["a long string of 4097 characters", "q".repeat(4097)],
  ["a long key with a lone surrogate", { ["k".repeat(4000) + "\ud800" + "k".repeat(200)]: 1 }],
  ["a long key", { ["k".repeat(4100)]: "v" }],
  ["numeric-looking keys", { "10": "a", "2": "b", "-1": "c", "01": "d", "4294967295": "e", "x": "f", "1.5": "g", "0": "h" }],
  ["keys with non-ASCII and lone surrogates", { "é": 1, "漢": 2, "😀": 3, "\ud800": 4, "\udc00x": 5, "a\ud800b": 6 }],
  ["an object with an inherited enumerable property", Object.assign(Object.create({ inherited: 1, b: 2 }), { own: 3 })],
  ["an array of 3000 numbers", Array.from({ length: 3000 }, (_, i) => i * 0.5)],
  ["an array of 100000 whole numbers", Array.from({ length: 100000 }, (_, i) => i)],
  ["an object with 3000 keys", Object.fromEntries(Array.from({ length: 3000 }, (_, i) => ["key" + i, i]))],
  ["a Map with non-string keys", new Map<unknown, unknown>([[1, "a"], [2.5, "b"], [null, "c"], [undefined, "d"], [{ o: 1 }, "e"], [true, "f"], ["s", "g"]])],
  ["a Map holding a Map", new Map<unknown, unknown>([["inner", new Map([[1, new Uint8Array([1, 2])]])]])],
  ["a sparse number array", [1, , , 4]],
  ["a deep nest", (() => {
    let v: unknown = 1;
    for (let i = 0; i < 300; i++) v = [v, "x"];
    return v;
  })()],
  ["a deep object nest", (() => {
    let v: unknown = "leaf";
    for (let i = 0; i < 300; i++) v = { k: v };
    return v;
  })()],
];
for (const [label, v] of HAND) compare(`hand: ${label}`, v);

// arrays of strings, which go as one list (tag 23) from STRING_LIST items when every item is a well-formed string, and
// string by string otherwise: either way the same value and the same lone flag
{
  const guid = (i: number): string => `{${(i * 2654435761 >>> 0).toString(16).padStart(8, "0")}-0000-4000-8000-${String(i).padStart(12, "0")}}`;
  const lists: [string, unknown[]][] = [
    ["7 strings (under the list's floor)", ["a", "b", "c", "d", "e", "f", "g"]],
    ["8 strings", ["a", "bb", "ccc", "", "é", "漢字", "😀", "z"]],
    ["9 empty strings", Array(9).fill("")],
    ["strings of 2-, 3- and 4-byte UTF-8", Array.from({ length: 40 }, (_, i) => ["é", "ü", "漢", "😀x", "a😀b", ""][i % 6]!.repeat(1 + (i % 5)))],
    ["a high surrogate ending one string, a low starting the next", ["a", "b", "c", "d", "x\ud800", "\udc00y", "e", "f", "g"]],
    ["a lone high surrogate in the middle of one", ["a", "b", "c", "d", "x\ud800y", "e", "f", "g"]],
    ["a lone low surrogate starting one", ["a", "b", "c", "d", "\udc00y", "e", "f", "g"]],
    ["a lone high surrogate ending the last", ["a", "b", "c", "d", "e", "f", "g", "h\ud800"]],
    ["a paired surrogate across items' insides", ["😀", "a😀", "😀b", "c", "d", "e", "f", "g"]],
    ["a number at the end", ["a", "b", "c", "d", "e", "f", "g", "h", 1]],
    ["a hole", (() => { const a: unknown[] = ["a", "b", "c", "d", "e", "f", "g", "h", "i"]; delete a[4]; return a; })()],
    ["undefined in it", ["a", "b", "c", "d", undefined, "f", "g", "h"]],
    ["a string object in it", ["a", "b", "c", "d", new String("e"), "f", "g", "h"]],
    ["16,000 ids of 38 characters", Array.from({ length: 16000 }, (_, i) => guid(i))],
    ["long strings", Array.from({ length: 12 }, (_, i) => "long text ".repeat(50 + i) + "é漢😀")],
    ["nested lists of strings", [Array.from({ length: 10 }, (_, i) => "s" + i), { names: Array.from({ length: 20 }, (_, i) => "n" + i) }, Array(8).fill("same")]],
  ];
  for (const [label, v] of lists) compare(`strings: ${label}`, v);
  for (let seed = 1; seed <= 200; seed++) {
    const r = rng(seed * 104729);
    const n = Math.floor(r() * 40);
    compare(`strings: seed ${seed}`, Array.from({ length: n }, () => randomString(r)));
  }
}

// the typed arrays at offsets into bigger buffers, each kind
{
  const big = new ArrayBuffer(1024);
  const kinds: [string, new (b: ArrayBuffer, o: number, n: number) => ArrayBufferView, number][] = [
    ["Uint8Array", Uint8Array, 1],
    ["Float32Array", Float32Array, 4],
    ["Float64Array", Float64Array, 8],
    ["Uint16Array", Uint16Array, 2],
    ["Uint32Array", Uint32Array, 4],
    ["Int32Array", Int32Array, 4],
  ];
  for (const [name, K, per] of kinds) {
    for (const off of [0, 1, 2, 3, 8, 13]) {
      for (const n of [0, 1, 5, 33]) {
        if (off + n * per > big.byteLength) continue;
        const aligned = off - (off % per);
        const v = new K(big, aligned, n);
        compare(`typed ${name} at ${aligned} of ${n}`, v);
      }
    }
  }
  // a view over the middle of a buffer, with a byte offset that is not a multiple of its element size
  const u8 = new Uint8Array(big, 5, 17);
  compare("a Uint8Array view at offset 5", u8);
  compare("a Uint8Array subarray", new Uint8Array([9, 8, 7, 6, 5]).subarray(1, 4));
}

// seeded made-up values
const SEEDS = Math.max(1, Number(process.env.ENCODE_SEEDS ?? 400));
for (let seed = 1; seed <= SEEDS; seed++) {
  const r = rng(seed);
  compare(`seed ${seed}`, randomValue(r, 0));
}
// one big, sparse, mixed object of the kinds the writers hand over
for (let seed = 1; seed <= 20; seed++) {
  const r = rng(seed * 7919);
  const rows = Array.from({ length: 2000 }, () => ({ a: NUMS[Math.floor(r() * NUMS.length)], b: randomString(r), c: [r(), r()], d: randomKey(r) }));
  compare(`rows ${seed}`, { rows, names: ["x", "é", "😀"], flags: new Uint8Array(64).fill(seed) });
}
console.log(`${failures === 0 ? "ok  " : "FAIL"} ${compared} made-up values compared with the reference (decoded to the bit, and the lone flag)`);

// ---- timing: warm, the old code against the new, on the inputs the writers hand over --------------------------------

function time(fn: () => unknown, runs: number): number {
  fn();
  let best = Infinity;
  for (let k = 0; k < runs; k++) {
    const t = performance.now();
    fn();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}
function timeInput(label: string, input: unknown, runs: number): void {
  const old = time(() => refEncode(input), runs);
  const neu = time(() => encodeValue(input), runs);
  const again = time(() => refEncode(input), runs);
  const bytes = encodeValue(input).length;
  console.log(`time ${label}: ${(bytes / 1048576).toFixed(2)} MB, encodeValue old ${old.toFixed(1)} ms (again ${again.toFixed(1)} ms), new ${neu.toFixed(1)} ms`);
}

{
  // 100,000 drawing objects as plain data: a text or a line, each with points, a layer, and a list of numbers
  const objects = Array.from({ length: 100000 }, (_, k) =>
    k % 10 === 0
      ? { kind: "text", text: "Room " + k, at: { x: k, y: 0 }, height: 4, layer: "plan", line: [0.25, 0.5], hidden: false }
      : { kind: "line", a: { x: k, y: 0 }, b: { x: k + 1, y: 1 }, layer: "plan", line: [0.25, 0.5], hidden: false },
  );
  const input = { objects, layers: ["plan"], paper: [210, 297], pages: Array.from({ length: 50 }, (_, i) => ({ id: i, name: "Sheet " + i })) };
  timeInput("plain data: 100,000 drawing objects", input, 9);
  compare("plain data: 100,000 drawing objects", input);
}

console.log(`${failures === 0 ? "ok" : "FAIL"}: ${compared} comparisons, ${failures} failure${failures === 1 ? "" : "s"}`);
if (failures > 0) process.exit(1);
