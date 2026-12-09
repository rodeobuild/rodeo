// A package's Rust, run in place of its TypeScript. A package that has been ported keeps a crate in its rust/ folder
// (rodeo-<package>, on rodeo-format in format/rust), built to WebAssembly as <package>.wasm (web/scripts/rust.ts),
// which gives the TypeScript's values exactly, faster. The package keeps a slot for the module: until the program
// hands it one (`slot.use(bytes)`, async), and if the module ever traps, its TypeScript does the work, so nothing
// changes for a program that never does. The package fetches nothing itself.
//
// Values go both ways as bytes (rodeo-format's value.rs has the layout): what the TypeScript passes (a file's bytes
// and the options) is written into the module's memory, and what it gives back is read out as the same plain
// objects, arrays and typed arrays the TypeScript makes, keys in the same order.

/** What `call` gives when no module is in use, or it trapped: the TypeScript then does the work. */
export const NO_WASM: unique symbol = Symbol("no wasm");

/**
 * What `strict` throws where the module hands its input to the TypeScript (rodeo-format's `to_typescript`: a value it
 * cannot give to the bit, which is no reason to refuse the file), with the module's reason; `call` gives NO_WASM there.
 */
export class HandedToTypeScript extends Error {}

interface Exports {
  readonly memory: { readonly buffer: ArrayBuffer };
  rodeo_alloc(len: number): number;
  rodeo_free(p: number, len: number): void;
  rodeo_call(op: number, p: number, len: number): number;
  rodeo_out_ptr(): number;
  rodeo_out_len(): number;
}

interface Running {
  readonly module: WebAssembly.Module;
  readonly exports: Exports;
  renewing: boolean;
  broken: boolean;
}

/** A package's place for its module. */
export interface WasmSlot {
  /** Starts the module (compiled, or its bytes); null goes back to the TypeScript. */
  use(source: WebAssembly.Module | BufferSource | null): Promise<void>;
  /** Whether a module is in use. */
  inUse(): boolean;
  /**
   * Runs operation `op` on `input`: its value, or NO_WASM when no module is in use, it trapped, it handed the input to
   * the TypeScript, or a string in the input has an unpaired surrogate (which UTF-8, and so Rust, cannot hold). Throws
   * the reader's error.
   */
  call(op: number, input: unknown): unknown;
  /** As call, but where call gives NO_WASM it throws: for checks, so a crate that fails is not hidden by its TypeScript. */
  strict(op: number, input: unknown): unknown;
}

/**
 * What a crate's module imports: Math's functions whose last bit each engine computes its own way (rodeo-format's
 * js.rs calls these rather than Rust's, so a crate gives the TypeScript's numbers in every browser).
 */
const IMPORTS = {
  js: {
    js_sin: Math.sin,
    js_cos: Math.cos,
    js_tan: Math.tan,
    js_asin: Math.asin,
    js_acos: Math.acos,
    js_atan: Math.atan,
    js_atan2: Math.atan2,
    js_sinh: Math.sinh,
    js_cosh: Math.cosh,
    js_tanh: Math.tanh,
    js_asinh: Math.asinh,
    js_acosh: Math.acosh,
    js_atanh: Math.atanh,
    js_exp: Math.exp,
    js_expm1: Math.expm1,
    js_log: Math.log,
    js_log1p: Math.log1p,
    js_log2: Math.log2,
    js_log10: Math.log10,
    js_cbrt: Math.cbrt,
    js_pow: Math.pow,
    js_hypot2: Math.hypot,
    js_hypot3: Math.hypot,
  },
};

/** WebAssembly memory never shrinks: past this, the module is started again in the background after a call. */
const KEEP_BYTES = 64 * 1024 * 1024;

const ENTRY_POINTS = ["rodeo_alloc", "rodeo_free", "rodeo_call", "rodeo_out_ptr", "rodeo_out_len"] as const;

/** A new slot, empty until `use`. */
export function wasmSlot(): WasmSlot {
  let running: Running | null = null;

  async function start(module: WebAssembly.Module): Promise<Running> {
    const instance = await WebAssembly.instantiate(module, IMPORTS);
    const exports = instance.exports as unknown as Exports;
    for (const name of ENTRY_POINTS) if (typeof exports[name] !== "function") throw new Error(`the module has no ${name}: it is not a Rodeo format crate's`);
    return { module, exports, renewing: false, broken: false };
  }

  function renew(old: Running): void {
    if (old.renewing) return;
    old.renewing = true;
    start(old.module).then(
      (fresh) => {
        if (running === old) running = fresh;
      },
      () => {
        if (running === old && old.broken) running = null;
      },
    );
  }

  function run(op: number, input: unknown, strict: boolean): unknown {
    const r = running;
    if (!r || r.broken) {
      if (strict) throw new Error("no WebAssembly module is in use");
      return NO_WASM;
    }
    const e = r.exports;
    // sizeOf throws for a value that cannot be passed, before any room is taken; after it, write cannot fail
    lone = false;
    long.length = 0;
    longAt = 0;
    const size = sizeOf(input);
    if (lone) {
      if (strict) throw new Error("a string with an unpaired surrogate cannot be passed to WebAssembly");
      return NO_WASM;
    }
    let status: number;
    try {
      // the module's addresses are unsigned: past 2 GB they come to JavaScript as negative numbers
      const p = e.rodeo_alloc(size) >>> 0;
      write(input, new DataView(e.memory.buffer, p, size), 0);
      long.length = 0;
      status = e.rodeo_call(op, p, size);
    } catch (err) {
      // a trap, or the module's recursion running out of stack (V8 throws a RangeError from inside the call, and the
      // module's own stack pointer is left where it was): either way this instance is spent and the TypeScript reads
      if (!(err instanceof WebAssembly.RuntimeError) && !(err instanceof RangeError)) throw err;
      r.broken = true;
      renew(r);
      if (strict) throw err;
      return NO_WASM;
    }
    const out = new Uint8Array(e.memory.buffer, e.rodeo_out_ptr() >>> 0, e.rodeo_out_len() >>> 0);
    const result =
      status === 0
        ? read(out)
        : status === 1
          ? new Error(textOf(out, 0, out.length))
          : status === 2
            ? new HandedToTypeScript(textOf(out, 0, out.length))
            : new Error(`the module gave status ${status}`);
    if (e.memory.buffer.byteLength > KEEP_BYTES) renew(r);
    if (result instanceof HandedToTypeScript && !strict) return NO_WASM;
    if (result instanceof Error) throw result;
    return result;
  }

  return {
    async use(source) {
      if (source === null) {
        running = null;
        return;
      }
      const module = source instanceof WebAssembly.Module ? source : await WebAssembly.compile(source);
      running = await start(module);
    },
    inUse: () => !!running && !running.broken,
    call: (op, input) => run(op, input, false),
    strict: (op, input) => run(op, input, true),
  };
}

// ---- values to bytes ----------------------------------------------------------------------------------------

const encoder = new TextEncoder();

/** Whether the last sizeOf met an unpaired surrogate, which TextEncoder would write as U+FFFD. */
let lone = false;

/** How many bytes a string takes as UTF-8 (an unpaired surrogate as U+FFFD, three, as TextEncoder writes it). */
function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else {
      if (c >= 0xd800 && c <= 0xdfff) lone = true;
      n += 3;
    }
  }
  return n;
}

/**
 * A long string's UTF-8, encoded once by sizeOf (TextEncoder's native code, rather than counting the units here) and
 * written by write, which meets the long strings in the same order. A string with no surrogate at all (most texts)
 * is encoded without counting; one with surrogates is counted first, which notes an unpaired one, and one with an
 * unpaired surrogate is left for write to encode as it does a short string (null in its place).
 */
const LONG = 4096;
const long: (Uint8Array | null)[] = [];
let longAt = 0;
const SURROGATE = /[\uD800-\uDFFF]/;

function strSize(s: string): number {
  if (s.length < LONG) return utf8Length(s);
  if (SURROGATE.test(s)) {
    const before = lone;
    lone = false;
    const n = utf8Length(s);
    const unpaired = lone;
    lone ||= before;
    if (unpaired) {
      long.push(null);
      return n;
    }
  }
  const b = encoder.encode(s);
  long.push(b);
  return b.length;
}

const isWhole = (n: number): boolean => Number.isInteger(n) && n >= -2147483648 && n <= 2147483647 && !Object.is(n, -0);
const isNumbers = (a: readonly unknown[]): boolean => a.length > 0 && a.every((x) => typeof x === "number");

function sizeOf(v: unknown): number {
  if (v === undefined || v === null || typeof v === "boolean") return 1;
  if (typeof v === "number") return isWhole(v) ? 5 : 9;
  if (typeof v === "string") return 5 + strSize(v);
  if (Array.isArray(v)) {
    if (isNumbers(v)) return 5 + 8 * v.length;
    let n = 5;
    for (const x of v) n += sizeOf(x);
    return n;
  }
  if (ArrayBuffer.isView(v)) {
    if (!TYPED.some(([T]) => v instanceof T)) throw new Error("only Uint8, Float32, Float64, Uint16, Uint32 and Int32 arrays can be passed to WebAssembly");
    return 5 + v.byteLength;
  }
  if (v instanceof Map) {
    let n = 5;
    for (const [k, x] of v) n += sizeOf(k) + sizeOf(x);
    return n;
  }
  if (typeof v === "object") {
    let n = 5;
    for (const [k, x] of Object.entries(v)) n += 4 + strSize(k) + sizeOf(x);
    return n;
  }
  throw new Error(`a ${typeof v} cannot be passed to WebAssembly`);
}

function writeStr(s: string, d: DataView, at: number): number {
  const b = s.length >= LONG ? long[longAt++] : null;
  if (b) {
    d.setUint32(at, b.length, true);
    new Uint8Array(d.buffer, d.byteOffset + at + 4, b.length).set(b);
    return at + 4 + b.length;
  }
  const n = utf8Length(s);
  d.setUint32(at, n, true);
  encoder.encodeInto(s, new Uint8Array(d.buffer, d.byteOffset + at + 4, n));
  return at + 4 + n;
}

const TYPED: readonly [new (...a: never[]) => ArrayBufferView, number][] = [
  [Uint8Array, 8],
  [Float32Array, 10],
  [Float64Array, 11],
  [Uint16Array, 12],
  [Uint32Array, 13],
  [Int32Array, 14],
];

/** Writes a value at `at`; gives where it ends. */
function write(v: unknown, d: DataView, at: number): number {
  if (v === undefined) return d.setUint8(at, 0), at + 1;
  if (v === null) return d.setUint8(at, 1), at + 1;
  if (typeof v === "boolean") return d.setUint8(at, v ? 3 : 2), at + 1;
  if (typeof v === "number") {
    if (isWhole(v)) {
      d.setUint8(at, 17);
      d.setInt32(at + 1, v, true);
      return at + 5;
    }
    d.setUint8(at, 4);
    d.setFloat64(at + 1, v, true);
    return at + 9;
  }
  if (typeof v === "string") return d.setUint8(at, 5), writeStr(v, d, at + 1);
  if (Array.isArray(v)) {
    if (isNumbers(v)) {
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
    for (const x of v) p = write(x, d, p);
    return p;
  }
  if (ArrayBuffer.isView(v)) {
    const kind = TYPED.find(([T]) => v instanceof T)!;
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
    for (const [k, x] of v) p = write(x, d, write(k, d, p));
    return p;
  }
  const entries = Object.entries(v as object);
  d.setUint8(at, 7);
  d.setUint32(at + 1, entries.length, true);
  let p = at + 5;
  for (const [k, x] of entries) p = write(x, d, writeStr(k, d, p));
  return p;
}

/** A value as bytes, as the crates read them. */
export function encodeValue(v: unknown): Uint8Array {
  long.length = 0;
  longAt = 0;
  const out = new Uint8Array(sizeOf(v));
  write(v, new DataView(out.buffer), 0);
  long.length = 0;
  return out;
}

// ---- bytes to values ----------------------------------------------------------------------------------------

// ignoreBOM: a string that starts with U+FEFF keeps it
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
  /** the shape's key list as one string (JSON, so no two lists share one, as [] and [""] joined would), the key of FACTORIES */
  readonly sig: string;
  /** how many of its objects this decode has made */
  uses: number;
  /** its compiled constructor; null until it is made, undefined when it can't be (a __proto__ key, or no eval) */
  make: ((v: () => unknown) => Record<string, unknown>) | null | undefined;
}

/**
 * The compiled constructors of the shapes decodes have met often, by their key lists (Shape.sig): an object literal of
 * the keys in order, each value read in turn, which V8 builds about eight times as fast as an object whose keys are set
 * one by one. Kept for later decodes, up to MAX_FACTORIES of them.
 */
const FACTORIES = new Map<string, ((v: () => unknown) => Record<string, unknown>) | undefined>();
const MAX_FACTORIES = 4096;
/** A shape's objects a decode makes key by key before it compiles the shape's constructor. */
const COMPILE_AFTER = 8;
/** False once a page's content policy has refused `new Function`: every object is then made key by key. */
let canCompile = true;

/** The constructor of a shape's objects, or undefined when it can't be made. */
function factoryOf(keys: readonly string[]): ((v: () => unknown) => Record<string, unknown>) | undefined {
  // an object literal's __proto__ sets its prototype: such an object is made key by key, its __proto__ its own
  if (!canCompile || keys.includes("__proto__")) return undefined;
  try {
    return new Function("v", `return {${keys.map((k) => `${JSON.stringify(k)}: v()`).join(", ")}};`) as (v: () => unknown) => Record<string, unknown>;
  } catch {
    canCompile = false;
    return undefined;
  }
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
  // an object of a shape: by its constructor once the shape is common, else key by key as tag 7 makes one
  const shaped = (shape: Shape): Record<string, unknown> => {
    if (shape.make) return shape.make(value);
    if (shape.make === null && ++shape.uses >= COMPILE_AFTER) {
      shape.make = factoryOf(shape.keys);
      if (FACTORIES.size < MAX_FACTORIES) FACTORIES.set(shape.sig, shape.make);
      if (shape.make) return shape.make(value);
    }
    const o: Record<string, unknown> = {};
    for (const k of shape.keys) {
      if (k === "__proto__") Object.defineProperty(o, k, { value: value(), enumerable: true, writable: true, configurable: true });
      else o[k] = value();
    }
    return o;
  };
  const value = (): unknown => {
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
        for (let i = 0; i < n; i++) a[i] = value();
        return a;
      }
      case 7: {
        const n = u32();
        const o: Record<string, unknown> = {};
        for (let i = 0; i < n; i++) {
          const k = key();
          // a key named __proto__ is the object's own, as in a record made with Object.create(null)
          if (k === "__proto__") Object.defineProperty(o, k, { value: value(), enumerable: true, writable: true, configurable: true });
          else o[k] = value();
        }
        return o;
      }
      case 18: {
        const n = u32();
        const ks = new Array<string>(n);
        for (let i = 0; i < n; i++) ks[i] = key();
        const sig = JSON.stringify(ks);
        const shape: Shape = { keys: ks, sig, uses: 0, make: FACTORIES.has(sig) ? FACTORIES.get(sig) : null };
        shapes.push(shape);
        return shaped(shape);
      }
      case 19: {
        const shape = shapes[u32()];
        if (shape === undefined) throw new Error("a shape number with no shape");
        return shaped(shape);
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
        for (let i = 0; i < n; i++) {
          const k = value();
          m.set(k, value());
        }
        return m;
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
      default:
        throw new Error(`a value with tag ${tag}, which is not one`);
    }
  };
  return value();
}

/** The value bytes hold, as the crates write them. */
export function decodeValue(bytes: Uint8Array): unknown {
  return read(bytes);
}

/**
 * Whether two values are the same to the bit: numbers by Object.is (so -0 is not 0, and NaN is NaN), objects with
 * the same keys in the same order, arrays and typed arrays item by item, Maps entry by entry. Gives where they first
 * differ ("parts[3].faces[0][2]: 1 is not 1.0000000000000002"), or "" when they are the same.
 */
export function differ(a: unknown, b: unknown, at = ""): string {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b) ? "" : `${at}: ${a} is not ${b}`;
  if (a === b) return "";
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return `${at}: ${show(a)} is not ${show(b)}`;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.constructor !== b.constructor) return `${at}: a ${a.constructor.name} is not a ${(b as object).constructor.name}`;
    const [x, y] = [a as unknown as ArrayLike<number>, b as unknown as ArrayLike<number>];
    if (x.length !== y.length) return `${at}: ${x.length} items are not ${y.length}`;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return `${at}[${i}]: ${x[i]} is not ${y[i]}`;
    return "";
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return `${at}: an array is not ${show(Array.isArray(a) ? b : a)}`;
    if (a.length !== b.length) return `${at}: ${a.length} items are not ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = differ(a[i], b[i], `${at}[${i}]`);
      if (d) return d;
    }
    return "";
  }
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map) || !(b instanceof Map)) return `${at}: a Map is not ${show(a instanceof Map ? b : a)}`;
    const [x, y] = [[...a], [...b]];
    if (x.length !== y.length) return `${at}: ${x.length} entries are not ${y.length}`;
    for (let i = 0; i < x.length; i++) {
      const d = differ(x[i]![0], y[i]![0], `${at}.keys[${i}]`) || differ(x[i]![1], y[i]![1], `${at}.get(${show(x[i]![0])})`);
      if (d) return d;
    }
    return "";
  }
  const [ka, kb] = [Object.keys(a), Object.keys(b as object)];
  if (ka.join("\u0000") !== kb.join("\u0000")) return `${at}: keys ${ka.join(",")} are not ${kb.join(",")}`;
  for (const k of ka) {
    const d = differ((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], at ? `${at}.${k}` : k);
    if (d) return d;
  }
  return "";
}

function show(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v.length > 60 ? `${v.slice(0, 60)}…` : v);
  if (Array.isArray(v)) return "an array";
  if (v instanceof Map) return "a Map";
  if (v && typeof v === "object") return "an object";
  return String(v);
}
