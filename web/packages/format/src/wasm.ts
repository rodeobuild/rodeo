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
  /** How many things the module keeps between calls (rust's wasm::held); a module without it keeps nothing. */
  rodeo_held?(): number;
  /** The fast lane's buffer of at least `len` f64 (rust's wasm::fast_in): its byte address. A crate without a fast lane has none. */
  rodeo_fast_in?(len: number): number;
  /** Runs fast-lane op `op` on the buffer's first `len` numbers: the answer's length (written over the buffer's start), or -1. */
  rodeo_fast?(op: number, len: number): number;
}

interface Running {
  readonly module: WebAssembly.Module;
  readonly exports: Exports;
  renewing: Promise<void> | null;
  broken: boolean;
  /** the module's whole memory as bytes, made once and kept while the memory does not grow (viewOf) */
  view: Uint8Array | null;
  /** the same memory as a DataView, made with `view` when a call first reads a number from it (dataOf) */
  dview: DataView | null;
  /** the pending idle renewal (armIdle), if any: cleared by each later call and by a swap */
  idle: unknown;
  /** whether a caller is coming back for what it holds (CallOptions.comesBack): then HOLD_CAP_BYTES does not start it again */
  awaited: boolean;
  /** whether its memory's pages have been touched (touchPages) */
  touched: boolean;
  /** the fast lane's buffer: its byte address and how many numbers it holds (0 until the first fast call) */
  fastAt: number;
  fastCap: number;
  /** the module's memory as f64, kept while the memory does not grow (fastView) */
  f64: Float64Array | null;
}

/**
 * Touches each page of a renewed instance's memory, up to TOUCH_BYTES (each 4 KB page's first byte written with what it
 * holds, so nothing changes), so that its first call does not take the page faults of the memory it starts with. Done
 * before a renewal's swap, where nothing waits on it; the pages it commits are few beside the memory the renewal gives
 * back (more than KEEP_BYTES). Not done in warmHere: every module the editor warms would keep its starting memory
 * resident for about 0.3 ms of one call. 2026-12-18, Node, a DXF module's 8 MB: the touch takes 0.8 ms, and the first
 * call of made-up 5,000 lines after it 9.14 against 9.47 ms (median of 40, alternating); 20,000 lines level.
 */
function touchPages(r: Running): void {
  if (r.touched) return;
  r.touched = true;
  const m = viewOf(r, r.exports.memory.buffer);
  const end = Math.min(m.length, TOUCH_BYTES);
  for (let i = 0; i < end; i += 4096) m[i] = m[i]!;
}
const TOUCH_BYTES = 16 * 1024 * 1024;

/**
 * The module's memory as bytes, for a buffer the caller has just read from it: the view kept, unless the memory has
 * grown (its buffer is then a new one). Reading `memory.buffer` is the one getter a call makes, so a call reads it
 * once after the allocation and once after the operation, and both reads go through here.
 */
function viewOf(r: Running, buffer: ArrayBuffer): Uint8Array {
  if (r.view === null || r.view.buffer !== buffer) {
    r.view = new Uint8Array(buffer);
    r.dview = null;
  }
  return r.view;
}

/** The same memory as a DataView, kept with its view (see viewOf). */
function dataOf(r: Running, buffer: ArrayBuffer): DataView {
  viewOf(r, buffer);
  if (r.dview === null) r.dview = new DataView(buffer);
  return r.dview;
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
  call(op: number, input: unknown, options?: CallOptions): unknown;
  /** As call, but where call gives NO_WASM it throws: for checks, so a crate that fails is not hidden by its TypeScript. */
  strict(op: number, input: unknown, options?: CallOptions): unknown;
  /**
   * The fast lane (2026-12-21): runs fast op `op` on `input`'s numbers and gives the answer's numbers (a new
   * Float64Array), with no message encoded or decoded and no allocation in the module. For small calls of a few sums,
   * where the general call costs far more than the arithmetic. NO_WASM with no module in use, a module without a fast
   * lane, an op it has not, an input it hands to the TypeScript, or a trap. `strict` throws instead (for checks).
   */
  fast(op: number, input: ArrayLike<number>, strict?: boolean): Float64Array | typeof NO_WASM;
  /** As fast, for an answer of one number: that number (no array made). */
  fastNumber(op: number, input: ArrayLike<number>, strict?: boolean): number | typeof NO_WASM;
  /**
   * As fast, the answer written into `out` (the caller's, kept from call to call): its length, or -1 where fast gives
   * NO_WASM. Numbers past `out`'s length are not written (the length says how many there were), so nothing is made per call.
   */
  fastInto(op: number, input: ArrayLike<number>, out: Float64Array, strict?: boolean): number;
  /**
   * The in-place form of the fast lane (2026-12-21): a view of the lane's buffer for `n` numbers, which the caller fills
   * (in place of an input array, so nothing is copied in). The buffer grows first if `n` is more than it holds. Null with
   * no module in use, or a module without a fast lane (then the caller's TypeScript runs).
   * THE VIEW GOES STALE AFTER ANY CALL TO THE MODULE (a call may grow its memory, which detaches the view): fill it, then
   * fastRunIn at once, and never hold it across a call.
   */
  fastBuffer(n: number): Float64Array | null;
  /**
   * Runs fast op `op` on the `n` numbers last written into the buffer (fastBuffer(n), then the caller's writes). Gives the
   * answer's length, k, which the answer's numbers are at the start of the buffer: read them with fastBuffer(k) after
   * the call (the answer may have grown the buffer, so its address can have moved). -1 where the module gives none, as
   * fastInto; strict throws instead. `n` must not be more than the last fastBuffer asked for (the buffer is grown here
   * only for a larger answer).
   */
  fastRunIn(op: number, n: number, strict?: boolean): number;
  // ---- warming (see "First calls" below) ----
  /**
   * The package's warm-up calls: tiny inputs that run the code its real calls run (set once, where the package builds
   * them), and what warmHere runs instead of them, when given: the package's own functions on such inputs, routed to the
   * module, so the TypeScript they run around the call (making the answer's objects) is compiled too. `ops`, when given,
   * are the ops the calls run, for markWarm to read when making the calls costs something (vwx's made-up drawing).
   */
  warmWith(calls: WarmCalls, here?: () => void, ops?: readonly number[]): void;
  /** Whether operation `op` has run on the compiled module in use (here, or elsewhere as markWarm says): its code is compiled. */
  warm(op: number): boolean;
  /** The compiled module in use, or null: for warming it on another thread (with warmCalls, then markWarm). */
  module(): WebAssembly.Module | null;
  /** The warm-up calls as rodeo_call takes them, [op, input's bytes] (empty when the package has none, or one won't encode). */
  warmCalls(): [number, Uint8Array][];
  /**
   * Whether operation `op`'s code has also run long enough on the module in use for the engine to optimise it: its
   * warm-up calls ran over and over for WARM_HOT_MS (warmModule), and markWarm was told so. A big input's first call then
   * runs the optimised code, about two to three times as fast as the code a merely compiled module first runs.
   */
  hot(op: number): boolean;
  /**
   * Says the warm-up calls ran on `module` elsewhere (a worker's instance of it), so their code is compiled, and, with
   * `hot`, that they ran there for WARM_HOT_MS (warmModule), so it is optimised too; nothing when another module is in use now.
   */
  markWarm(module: WebAssembly.Module, hot?: boolean): void;
  /** Runs the warm-up (warmWith's `here`, else its calls) here, answers dropped: what a first call costs on this side once the module's code is compiled. */
  warmHere(): void;
  /**
   * Room for `bytes` bytes in the module's memory (its rodeo_alloc), for an operation that takes the room over, its input
   * naming the room by `at` and its size: so a big input is written into the module once, by the caller, not copied there
   * through a call's message. `view` is the room; write it before any call (a call may grow the memory, which detaches
   * the view). Room not handed to such an operation is given back with `free()` (a no-op once another instance is in
   * use). Null with no module in use, or when the module cannot make the room.
   */
  room(bytes: number): { at: number; view: Uint8Array; free(): void } | null;
  // ---- for checks ----
  /** What the module in use keeps between calls (rodeo_held); 0 with no module in use. */
  held(): number;
  /** How many times a module in use has been started afresh by renewal (not counting use); a check's way to see that none happened. */
  renewals(): number;
}

/** A package's warm-up calls: [op, input] pairs, each input as small as runs the op's usual paths. */
export type WarmCalls = () => readonly (readonly [op: number, input: unknown])[];

// ---- first calls ----
//
// V8 compiles a module's functions lazily, each the first time it runs (Liftoff), on the thread that calls it: a module's
// first call pays for the code it reaches, 1 to 5 ms for the format modules on a tiny input in Chromium (2026-12-14:
// dxf.wasm 4.9 ms on 10 lines, kml.wasm 1.6 on one triangle), which made their packages keep small inputs in TypeScript.
// The compiled code belongs to the compiled module, not the instance: every instance of it, on any thread it is sent to,
// runs it once one has compiled it (a worker's instance included). So a program can warm a module while the user is
// choosing (the editor's formatWarm.ts): it sends module() and warmCalls() to a worker, which runs them on its own
// instance, then markWarm; then warmHere, in an idle moment, runs them on this side (0.7 to 1.1 ms: the engine's wrappers
// and this side's coders). A package's gate may then send small inputs to the module when warm(op) says so. Neither
// Chrome's compile hints (a custom section, behind a flag in Chrome 156) nor its code cache (TurboFan code only) helps.
//
// Compiled is not optimised: that first code (Liftoff) runs a big input two to three times as slowly as the code V8
// makes once a function has run a while (TurboFan, compiled in the background and used from the function's next call).
// That code belongs to the compiled module too, so the worker runs the warm-up calls over and over for WARM_HOT_MS
// (warmModule) and the page's first big call runs optimised (2026-12-14, Node 22, gltf.wasm's operation 6 after 20 ms
// on a worker: 300 meshes of 2,048 numbers 4.4 ms on the page's first call, against 8.3 merely compiled and the
// TypeScript's 8.8). markWarm(module, true) says so, and hot(op) tells a gate.

/** The functions a crate's module imports (IMPORTS), for an instance made elsewhere, such as a worker warming a module. */
export function wasmImports(): typeof IMPORTS {
  return IMPORTS;
}

/** How long warmModule runs a module's warm-up calls over and over, so the engine optimises the code they run. */
export const WARM_HOT_MS = 20;

/**
 * Runs warm-up calls (WasmSlot.warmCalls) on a new instance of `module`, answers dropped, over and over until `ms` have
 * passed (once at least): their code is compiled, and, run that long, optimised, for every instance of the module (a
 * worker's run serves the page's). Resolves whether every call ran (an error answer counts: its code ran; a trap does not).
 */
export async function warmModule(module: WebAssembly.Module, calls: readonly (readonly [number, Uint8Array])[], ms = WARM_HOT_MS): Promise<boolean> {
  try {
    const { exports } = await WebAssembly.instantiate(module, IMPORTS);
    const x = exports as unknown as Exports;
    const end = performance.now() + ms;
    do {
      for (const [op, bytes] of calls) {
        const p = x.rodeo_alloc(bytes.length) >>> 0;
        new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
        x.rodeo_call(op, p, bytes.length);
      }
    } while (performance.now() < end && calls.length > 0);
    return true;
  } catch {
    return false;
  }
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

/**
 * WebAssembly memory never shrinks: past this, a module that holds nothing is started again in the background once it
 * has been idle for IDLE_RENEW_MS (not after the call that made the memory big, so a burst of big calls, an import's,
 * keeps one instance and its memory: a fresh instance pays for the memory again, about 3 times the cost per call).
 */
const KEEP_BYTES = 64 * 1024 * 1024;

/**
 * How long a module that is past KEEP_BYTES and holds nothing must be left without a call before it is started again
 * (each call starts the wait over). Long enough for an import's next call to come straight after the last; short
 * enough that the memory goes back soon after a job.
 */
export const IDLE_RENEW_MS = 1500;

/** The engine's timers (browsers, workers and Node all have them), typed here: the package names no DOM or Node types. */
const timers = globalThis as unknown as { setTimeout(run: () => void, ms: number): unknown; clearTimeout(timer: unknown): void };

/**
 * Past this, a module is started again even while it holds something (a file open in it), and what it held is lost, as
 * a trap loses it. 1 GB: wasm32 addresses run to 4 GB, but a module that size has little room left for its next call
 * and some engines fail to grow well short of that, so it is better to start afresh and let the caller reopen. A caller
 * that comes back at once for what a call left held says so (CallOptions.comesBack): then the module is started again
 * after it has been let go.
 */
const HOLD_CAP_BYTES = 1024 * 1024 * 1024;

const ENTRY_POINTS = ["rodeo_alloc", "rodeo_free", "rodeo_call", "rodeo_out_ptr", "rodeo_out_len"] as const;

/** What a module keeps between calls (rodeo_held); 0 for a module that has no such entry point. */
function heldBy(r: Running): number {
  return typeof r.exports.rodeo_held === "function" ? r.exports.rodeo_held() >>> 0 : 0;
}

/** Each slot's part of letGoOfIdleMemory. */
const LET_GO = new Set<() => Promise<void> | null>();

/**
 * Starts every module again that holds nothing and is past KEEP_BYTES, now rather than once it has been idle, and waits for
 * it: for a flow about to do something heavy with what a reader gave it. A reader's module otherwise kept its memory all
 * through the placing of its model (1 GB for a 15 MB Navisworks file), as a flow that doesn't stop is never idle.
 */
export async function letGoOfIdleMemory(): Promise<void> {
  await Promise.all([...LET_GO].map((letGo) => letGo()));
}

/** A new slot, empty until `use`. */
export function wasmSlot(): WasmSlot {
  let running: Running | null = null;
  // how many renewals have swapped a fresh instance in (renewals(), for checks)
  let swaps = 0;
  let warmUp: WarmCalls | null = null;
  let warmUpHere: (() => void) | null = null;
  // the ops of the warm-up calls, once warmCalls has made them
  let warmOps: number[] | null = null;
  // the ops that have run on `ran`, the compiled module (its instances share its code, so a renewal keeps them)
  let ran: WebAssembly.Module | null = null;
  const ranOps = new Set<number>();
  // the ops whose code has also run long enough on `ran` for the engine to optimise it (markWarm's `hot`)
  const hotOps = new Set<number>();
  const noteRan = (module: WebAssembly.Module, op: number, hot = false): void => {
    if (ran !== module) {
      ran = module;
      ranOps.clear();
      hotOps.clear();
    }
    ranOps.add(op);
    if (hot) hotOps.add(op);
  };

  async function start(module: WebAssembly.Module): Promise<Running> {
    const instance = await WebAssembly.instantiate(module, IMPORTS);
    const exports = instance.exports as unknown as Exports;
    for (const name of ENTRY_POINTS) if (typeof exports[name] !== "function") throw new Error(`the module has no ${name}: it is not a Rodeo format crate's`);
    return { module, exports, renewing: null, broken: false, view: null, dview: null, idle: null, awaited: false, touched: false, fastAt: 0, fastCap: 0, f64: null };
  }

  /** Whether a module may be started again now: it holds nothing, or its memory is past HOLD_CAP_BYTES and no caller is coming back for what it holds. */
  function mayRenew(r: Running): boolean {
    return heldBy(r) === 0 || (!r.awaited && r.exports.memory.buffer.byteLength > HOLD_CAP_BYTES);
  }

  /** Drops a pending idle renewal of `r`, if there is one. */
  function cancelIdle(r: Running): void {
    if (r.idle !== null) {
      timers.clearTimeout(r.idle);
      r.idle = null;
    }
  }

  /**
   * Starts `r`'s renewal once it has been idle for IDLE_RENEW_MS: a call that comes first runs on it as before (and calls
   * this again, which starts the wait over), and one that leaves it holding something cancels it. The timer is unref'd
   * where the engine allows, so a pending renewal never keeps a Node process alive.
   */
  function armIdle(r: Running): void {
    cancelIdle(r);
    const timer = timers.setTimeout(() => {
      r.idle = null;
      if (running === r && !r.broken && r.exports.memory.buffer.byteLength > KEEP_BYTES && mayRenew(r)) renew(r);
    }, IDLE_RENEW_MS);
    (timer as unknown as { unref?: () => void }).unref?.();
    r.idle = timer;
  }

  function renew(old: Running): Promise<void> {
    return (old.renewing ??= start(old.module).then(
      (fresh) => {
        old.renewing = null;
        // a module that started to hold something in the gap before the swap is kept (the next call past KEEP_BYTES
        // that leaves it holding nothing renews it again); a trapped one is always replaced
        if (running === old && (old.broken || mayRenew(old))) {
          touchPages(fresh);
          cancelIdle(old);
          running = fresh;
          swaps++;
        }
      },
      () => {
        old.renewing = null;
        if (running === old && old.broken) running = null;
      },
    ));
  }

  LET_GO.add(() => {
    const r = running;
    if (!r || r.broken || r.awaited || heldBy(r) > 0 || r.exports.memory.buffer.byteLength <= KEEP_BYTES) return null;
    return renew(r);
  });

  function run(op: number, input: unknown, strict: boolean, oneBuffer: boolean, into?: ArrayBufferView, comesBack = false): unknown {
    const r = running;
    if (!r || r.broken) {
      if (strict) throw new Error("no WebAssembly module is in use");
      return NO_WASM;
    }
    const e = r.exports;
    // the encoding throws for a value that cannot be passed, before any room is taken; after it, the copy cannot fail
    let size: number;
    try {
      size = encodeMessage(input, e);
    } catch (err) {
      abandonHoles();
      // the encoding recursed past the stack (a value nested too deep for JavaScript's own stack): like a lone surrogate,
      // the module cannot take it, so the TypeScript reads it. encodeScratch starts every encoding from clean state.
      if (!(err instanceof RangeError)) throw err;
      if (strict) throw err;
      return NO_WASM;
    }
    if (lone) {
      abandonHoles();
      if (strict) throw new Error("a string with an unpaired surrogate cannot be passed to WebAssembly");
      return NO_WASM;
    }
    let status: number;
    try {
      // the module's addresses are unsigned: past 2 GB they come to JavaScript as negative numbers
      const p = e.rodeo_alloc(size) >>> 0;
      // the scratch goes to p; each big byte array first gets its own room (copyMessage)
      copyMessage(r, p);
      holes.length = 0;
      releaseScratch();
      status = e.rodeo_call(op, p, size);
      if (ran !== r.module || !ranOps.has(op)) noteRan(r.module, op);
    } catch (err) {
      // a trap, or the module's recursion running out of stack (V8 throws a RangeError from inside the call, and the
      // module's own stack pointer is left where it was): either way this instance is spent and the TypeScript reads
      if (!(err instanceof WebAssembly.RuntimeError) && !(err instanceof RangeError)) throw err;
      r.broken = true;
      cancelIdle(r);
      renew(r);
      if (strict) throw err;
      return NO_WASM;
    }
    // the operation may have grown the memory: its buffer is read again
    const buffer = e.memory.buffer;
    const at = e.rodeo_out_ptr() >>> 0;
    const len = e.rodeo_out_len() >>> 0;
    let result: unknown;
    if (status === 0) {
      try {
        result = readOut(r, buffer, at, len, oneBuffer, into);
      } catch (err) {
        // an answer nested deeper than JavaScript's stack lets the decoder recurse no further (a cold decoder reached
        // 1,500 levels of objects in Node, not 2,000; warm, its smaller frames reach further): as with an input too deep
        // to encode, the TypeScript reads it. The decoder lets go of the answer's bytes either way (read's finally).
        if (!(err instanceof RangeError) || strict) throw err;
        result = NO_WASM;
      }
    } else {
      const out = new Uint8Array(buffer, at, len);
      const message = textOf(out, 0, out.length);
      result =
        status === 1
          ? new Error(message)
          : status === 2
            ? new HandedToTypeScript(message)
            : new Error(`the module gave status ${status}`);
    }
    // past KEEP_BYTES with nothing held, the module is started again once it is idle (armIdle), so a burst of big calls
    // keeps the instance it has; past HOLD_CAP_BYTES it is started again at once, holding or not, unless the caller of
    // this call or an earlier one is coming back for what is still held
    if (comesBack || r.awaited) r.awaited = heldBy(r) > 0;
    const bytes = buffer.byteLength;
    if (bytes > KEEP_BYTES && mayRenew(r)) {
      if (bytes > HOLD_CAP_BYTES) {
        cancelIdle(r);
        renew(r);
      } else armIdle(r);
    } else cancelIdle(r);
    if (status === 0) return result;
    if (status === 2 && !strict) return NO_WASM;
    throw result;
  }

  /**
   * The answer's value. A number or a short string is read where it sits in the module's memory, with no view of its
   * bytes made; anything else goes through read, as the bytes are (the same values either way: read's own shortcuts).
   */
  function readOut(r: Running, buffer: ArrayBuffer, at: number, len: number, oneBuffer: boolean, into?: ArrayBufferView): unknown {
    if (len > 0) {
      const u8 = viewOf(r, buffer);
      const tag = u8[at]!;
      if (into !== undefined && len >= 5) {
        // a lone typed array exactly `into`'s size: its bytes are copied once, straight into `into` (see DecodeOptions.into)
        const w = TYPED_WIDTH[tag] ?? 0;
        if (w > 0) {
          const n = dataOf(r, buffer).getUint32(at + 1, true);
          if (len === 5 + n * w && n * w === into.byteLength) {
            new Uint8Array(into.buffer, into.byteOffset, into.byteLength).set(u8.subarray(at + 5, at + 5 + n * w));
            return into;
          }
        }
      }
      if (len === 1 && tag <= 3) return tag === 0 ? undefined : tag === 1 ? null : tag === 3;
      if (tag === 4 && len === 9) return dataOf(r, buffer).getFloat64(at + 1, true);
      if (tag === 17 && len === 5) return dataOf(r, buffer).getInt32(at + 1, true);
      if (tag === 5 && len >= 5) {
        const n = dataOf(r, buffer).getUint32(at + 1, true);
        if (len === 5 + n) return textOf(u8, at + 5, n);
      }
    }
    return read(new Uint8Array(buffer, at, len), oneBuffer);
  }

  /**
   * The fast lane's helpers (WasmSlot.fast, fastInto, fastNumber, fastBuffer, fastRunIn). `fastGrow` makes the buffer hold
   * `n` numbers (rodeo_fast_in may grow the memory); `fastView` is the memory as f64, made again once a grow detached it.
   * A trap in the module renews it (fastFault): -1, or the trap thrown in strict.
   */
  function fastGrow(r: Running, n: number): void {
    if (n > r.fastCap) {
      r.fastAt = r.exports.rodeo_fast_in!(n) >>> 0;
      r.fastCap = Math.max(n, 16);
    }
  }
  function fastView(r: Running): Float64Array {
    let f64 = r.f64;
    // a memory that grew detached its old buffer, so a kept view of it has length 0: no getter read per call
    if (f64 === null || f64.length === 0) f64 = r.f64 = new Float64Array(r.exports.memory.buffer);
    return f64;
  }
  function fastFault(r: Running, err: unknown, strict: boolean): number {
    if (!(err instanceof WebAssembly.RuntimeError) && !(err instanceof RangeError)) throw err;
    r.broken = true;
    cancelIdle(r);
    renew(r);
    if (strict) throw err;
    return -1;
  }
  // the last fast op noted as run on `ran` (noteRan), so a run of the same op skips the set
  let lastFast = -1;
  /** Runs fast op `op` on the `n` numbers already in the buffer (the core of fastRunIn, fastRun, fastInto, fastNumber). */
  function fastCall(op: number, n: number, strict: boolean): number {
    const r = running;
    if (!r || r.broken) {
      if (strict) throw new Error("no WebAssembly module is in use");
      return -1;
    }
    const e = r.exports;
    const run = e.rodeo_fast;
    if (!e.rodeo_fast_in || !run) {
      if (strict) throw new Error("the module has no fast lane");
      return -1;
    }
    let k: number;
    try {
      fastGrow(r, n);
      k = run(op, n);
      if (op !== lastFast || ran !== r.module) {
        if (ran !== r.module || !ranOps.has(op)) noteRan(r.module, op);
        lastFast = op;
      }
      // the answer grew the buffer: its new address (asking for no more than it holds moves nothing)
      if (k > r.fastCap) {
        r.fastAt = e.rodeo_fast_in!(k) >>> 0;
        r.fastCap = k;
      }
    } catch (err) {
      return fastFault(r, err, strict);
    }
    if (k < 0 && strict) throw new Error(`the module has no fast op ${op} for this input`);
    return k;
  }
  /**
   * Runs fast op `op` on `input` (see WasmSlot.fast): the answer's length, its numbers at the start of the buffer, which
   * `out` then reads; -1 when the module gives none (strict throws instead).
   */
  function fastRun(op: number, input: ArrayLike<number>, strict: boolean): number {
    const r = running;
    if (!r || r.broken) {
      if (strict) throw new Error("no WebAssembly module is in use");
      return -1;
    }
    if (!r.exports.rodeo_fast_in || !r.exports.rodeo_fast) {
      if (strict) throw new Error("the module has no fast lane");
      return -1;
    }
    const n = input.length;
    try {
      fastGrow(r, n);
      const f64 = fastView(r);
      const at = r.fastAt >>> 3;
      // a short input by a plain loop (set's own setup costs more than the copy below about 16 numbers)
      if (n <= 16) for (let i = 0; i < n; i++) f64[at + i] = input[i]!;
      else f64.set(input, at);
    } catch (err) {
      return fastFault(r, err, strict);
    }
    return fastCall(op, n, strict);
  }

  return {
    fast(op, input, strict = false) {
      const k = fastRun(op, input, strict);
      if (k < 0) return NO_WASM;
      const r = running!;
      const at = r.fastAt >>> 3;
      return fastView(r).slice(at, at + k);
    },
    fastInto(op, input, out, strict = false) {
      const k = fastRun(op, input, strict);
      if (k < 0) return -1;
      const r = running!;
      const f64 = fastView(r);
      const at = r.fastAt >>> 3;
      const n = Math.min(k, out.length);
      if (n <= 32) for (let i = 0; i < n; i++) out[i] = f64[at + i]!;
      else out.set(f64.subarray(at, at + n));
      return k;
    },
    fastNumber(op, input, strict = false) {
      const k = fastRun(op, input, strict);
      if (k < 1) {
        if (k === 0 && strict) throw new Error(`fast op ${op} gave no number`);
        return NO_WASM;
      }
      const r = running!;
      return fastView(r)[r.fastAt >>> 3]!;
    },
    fastBuffer(n) {
      const r = running;
      if (!r || r.broken || !r.exports.rodeo_fast_in || !r.exports.rodeo_fast) return null;
      try {
        fastGrow(r, n);
      } catch (err) {
        fastFault(r, err, false);
        return null;
      }
      const at = r.fastAt >>> 3;
      return fastView(r).subarray(at, at + n);
    },
    fastRunIn(op, n, strict = false) {
      return fastCall(op, n, strict);
    },
    async use(source) {
      if (source === null) {
        if (running) cancelIdle(running);
        running = null;
        return;
      }
      const module = source instanceof WebAssembly.Module ? source : await WebAssembly.compile(source);
      if (running) cancelIdle(running);
      running = await start(module);
    },
    inUse: () => !!running && !running.broken,
    held: () => (running && !running.broken ? heldBy(running) : 0),
    renewals: () => swaps,
    room(bytes) {
      const r = running;
      if (!r || r.broken || !(bytes >= 0) || bytes > 0xffffffff) return null;
      const e = r.exports;
      let at: number;
      try {
        at = e.rodeo_alloc(bytes) >>> 0;
      } catch (err) {
        // out of memory traps (as a call's allocation does): this instance is spent
        if (!(err instanceof WebAssembly.RuntimeError) && !(err instanceof RangeError)) throw err;
        r.broken = true;
        cancelIdle(r);
        renew(r);
        return null;
      }
      let freed = false;
      return {
        at,
        view: new Uint8Array(e.memory.buffer, at, bytes),
        free() {
          if (freed || running !== r || r.broken) return;
          freed = true;
          e.rodeo_free(at, bytes);
        },
      };
    },
    call: (op, input, options) => run(op, input, false, options?.oneBuffer === true, options?.into, options?.comesBack === true),
    strict: (op, input, options) => run(op, input, true, options?.oneBuffer === true, options?.into, options?.comesBack === true),
    warmWith(calls, here, ops) {
      warmUp = calls;
      warmUpHere = here ?? null;
      warmOps = ops ? [...ops] : null;
    },
    warm: (op) => !!running && !running.broken && ran === running.module && ranOps.has(op),
    module: () => (running && !running.broken ? running.module : null),
    warmCalls() {
      const out: [number, Uint8Array][] = [];
      const calls = warmUp?.() ?? [];
      warmOps = calls.map(([op]) => op);
      for (const [op, input] of calls) {
        try {
          const { bytes, lone: hasLone } = encodeValueAndLone(input);
          if (!hasLone) out.push([op, bytes]);
        } catch {
          // an input that won't encode is left out
        }
      }
      return out;
    },
    hot: (op) => !!running && !running.broken && ran === running.module && hotOps.has(op),
    markWarm(module, hot = false) {
      if (!running || running.module !== module) return;
      for (const op of warmOps ?? (warmUp?.() ?? []).map(([o]) => o)) noteRan(module, op, hot);
    },
    warmHere() {
      if (warmUpHere) {
        try {
          warmUpHere();
        } catch {
          // a warm-up's error is no matter: its code ran
        }
        return;
      }
      for (const [op, input] of warmUp?.() ?? []) {
        try {
          run(op, input, false, false);
        } catch {
          // a warm-up's error (a refusal the reader raises) is no matter: its code ran
        }
      }
    },
  };
}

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

// The shapes, by their first key (a bucket each: the shapes whose key lists start with it). A Written is a key list's
// own, kept from one encode to the next: its key records (the numbers its keys have in the message being written) and its
// compiled writer are made once, and a shape's number is the message's, given when the message's header first names it
// (`epoch` is the message that gave it `shape`). Bounded by MAX_CACHED_SHAPES, cleared between messages.
let shapeCache = new Map<string, Written[]>();
let cachedShapes = 0;
const MAX_CACHED_SHAPES = 1 << 13;
// the shapes the message being written has numbered so far
let shapes = 0;

/** A shape: its keys, their key records, its number in the message that last wrote it, and how its objects' values are written. */
interface Written {
  readonly keys: readonly string[];
  /** each key's record (keyRecords), in the key list's order */
  readonly recs: readonly KeyRecord[];
  /** the encode (epoch) that wrote this shape's header last, and its number there */
  epoch: number;
  shape: number;
  /** how many of its objects have been written (see COMPILE_AFTER) */
  uses: number;
  /** its compiled writer; null until it is made, undefined when it can't be (a __proto__ key, or no eval) */
  write: ((v: Record<string, unknown>) => void) | null | undefined;
}

/** Whether two key lists are the same keys in the same order. */
function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  const n = b.length;
  if (a.length !== n) return false;
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
}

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
  // the shape of this key list, if it was met before (any message): its bucket is by the first key
  let bucket = shapeCache.get(keys[0]!);
  let s: Written | undefined;
  if (bucket !== undefined) {
    for (let j = 0; j < bucket.length; j++) {
      if (sameKeys(bucket[j]!.keys, keys)) {
        s = bucket[j];
        break;
      }
    }
  }
  // written already in this message: its number, with no keys
  if (s !== undefined && s.epoch === epoch) {
    buf[pos] = 19;
    dv.setUint32(pos + 1, s.shape, true);
    pos += 5;
    return s;
  }
  if (s === undefined) {
    // the bounds, checked as a shape is added (not once a message): past MAX_CACHED_SHAPES the shapes are let go, and
    // past MAX_KEY_RECORDS the key records with them. A message that met a shape it had let go writes its header again
    // (a new number, its keys' numbers still its own), so the bytes decode the same; they differ only past a bound.
    if (cachedShapes >= MAX_CACHED_SHAPES || keyRecords.size + n > MAX_KEY_RECORDS) {
      if (keyRecords.size + n > MAX_KEY_RECORDS) keyRecords = new Map();
      shapeCache = new Map();
      cachedShapes = 0;
      bucket = undefined;
    }
    // the key records (each key's number in every message, see keyRecords), kept with the shape
    const recs: KeyRecord[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const k = keys[i]!;
      let rec = keyRecords.get(k);
      if (rec === undefined) {
        rec = { epoch: -1, id: -1 };
        keyRecords.set(k, rec);
      }
      recs[i] = rec;
    }
    s = { keys, recs, epoch: -1, shape: -1, uses: 0, write: null };
    if (bucket === undefined) shapeCache.set(keys[0]!, [s]);
    else bucket.push(s);
    cachedShapes++;
  }
  // the header: a shape number, then each key's text where this message first names it, else its number
  buf[pos] = 18;
  dv.setUint32(pos + 1, n, true);
  pos += 5;
  const recs = s.recs;
  for (let i = 0; i < n; i++) {
    const rec = recs[i]!;
    if (rec.epoch === epoch) {
      room(4);
      dv.setUint32(pos, 0x80000000 | rec.id, true);
      pos += 4;
    } else {
      rec.id = keyCount++;
      rec.epoch = epoch;
      putStr(keys[i]!);
    }
  }
  s.shape = shapes++;
  s.epoch = epoch;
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
    // the shapes' bounds are checked where a shape is added (putHeader)
    shapes = 0;
    headerWritten = false;
  }
  depth = 0;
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

/**
 * Lets go of the scratch the encoding keeps between calls (up to 64 MB, the size of the biggest value since) when it is
 * past 8 MB, for a quiet moment after big calls with only small ones to come: a drawing's read passes its file to a
 * module, and the scratch that left (32 to 64 MB for a 20 to 56 MB file) was otherwise held all session. A smaller one is
 * kept (little to hold, and something to grow again); the next big value grows a new one.
 */
export function letGoOfScratch(): void {
  if (buf.length <= 8 * 1024 * 1024) return;
  buf = new Uint8Array(1 << 16);
  dv = new DataView(buf.buffer);
}

/**
 * A call's message: the value written into the scratch with its big byte views as holes (see putView). Its size is the
 * scratch's bytes; the holes' bytes go to rooms of their own (run). `e` is the module's exports (a view of its memory
 * is not a hole).
 */
function encodeMessage(v: unknown, e: Exports): number {
  // a copy that threw left its holes (run): they are not this message's
  if (holes.length !== 0) abandonHoles();
  holesOn = true;
  holeExports = e;
  // a throw leaves holesOn set: run's catch clears it (abandonHoles) before anything else encodes
  const n = encodeScratch(v);
  holesOn = false;
  holeExports = null;
  return n;
}

/** Drops the holes of a message that was not sent (its encoding threw, or it was held back). */
function abandonHoles(): void {
  holesOn = false;
  holeExports = null;
  holes.length = 0;
}

/**
 * Gives each hole of the message (encodeMessage's) its own room in the module, copies its bytes there and writes the
 * room's address into the message's slot, then copies the scratch's bytes to `p`. Every room is allocated with
 * rodeo_alloc, which may grow the memory, so the memory is taken again after each allocation.
 */
function copyMessage(r: Running, p: number): void {
  const e = r.exports;
  for (const h of holes) {
    const q = e.rodeo_alloc(h.view.length) >>> 0;
    viewOf(r, e.memory.buffer).set(h.view, q);
    dv.setUint32(h.at, q, true);
  }
  const mem = viewOf(r, e.memory.buffer);
  // a short input is copied unit by unit: a subarray and set cost more than the copy (a view made for each call)
  if (pos <= 64 && p + pos <= mem.length) {
    for (let i = 0; i < pos; i++) mem[p + i] = buf[i]!;
  } else mem.set(buf.subarray(0, pos), p);
}

/** What the encoder keeps between values: its shapes and its key records (for checks: the bounds hold them). */
export function encoderTables(): { shapes: number; keys: number } {
  return { shapes: cachedShapes, keys: keyRecords.size };
}

/** A value as bytes, as the crates read them. */
export function encodeValue(v: unknown): Uint8Array {
  return encodeValueAndLone(v).bytes;
}

/** encodeValue, with the `lone` flag its encoding left (for encodeValue.check.ts). */
export function encodeValueAndLone(v: unknown): { bytes: Uint8Array; lone: boolean } {
  const size = encodeScratch(v);
  const bytes = buf.slice(0, size);
  releaseScratch();
  return { bytes, lone };
}

// ---- bytes to values ----------------------------------------------------------------------------------------

// ignoreBOM: a string that starts with U+FEFF keeps it
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/** The one-character strings of ASCII, by their code: a one-character string is read from here. */
const ASCII_CHARS: readonly string[] = Array.from({ length: 128 }, (_, c) => String.fromCharCode(c));

/**
 * Text from its UTF-8. A short ASCII string (up to 12 bytes) is made from its bytes by one String.fromCharCode with the
 * bytes as arguments: a switch on its length, no loop, no array (2026-12-16, Node: 4 bytes 15 ns against 27 for the old
 * character-at-a-time concatenation, 12 bytes 24 against 76; a cons string of 13 or more is what the concatenation
 * avoided, and from 13 on TextDecoder makes a flat string, about 65 ns, which is the same as before). Anything that is not
 * ASCII, or longer, goes to TextDecoder, which gives the same text (ignoreBOM: a leading U+FEFF is kept).
 */
function textOf(b: Uint8Array, at: number, n: number): string {
  switch (n) {
    case 0:
      return "";
    case 1: {
      const c = b[at]!;
      return c < 0x80 ? ASCII_CHARS[c]! : decoder.decode(b.subarray(at, at + 1));
    }
    case 2: {
      const c0 = b[at]!; const c1 = b[at+1]!;
      if ((c0 | c1) >= 0x80) break;
      return String.fromCharCode(c0, c1);
    }
    case 3: {
      const c0 = b[at]!; const c1 = b[at+1]!; const c2 = b[at+2]!;
      if ((c0 | c1 | c2) >= 0x80) break;
      return String.fromCharCode(c0, c1, c2);
    }
    case 4: {
      const c0 = b[at]!; const c1 = b[at+1]!; const c2 = b[at+2]!; const c3 = b[at+3]!;
      if ((c0 | c1 | c2 | c3) >= 0x80) break;
      return String.fromCharCode(c0, c1, c2, c3);
    }
    case 5: {
      const c0 = b[at]!; const c1 = b[at+1]!; const c2 = b[at+2]!; const c3 = b[at+3]!; const c4 = b[at+4]!;
      if ((c0 | c1 | c2 | c3 | c4) >= 0x80) break;
      return String.fromCharCode(c0, c1, c2, c3, c4);
    }
    case 6: {
      const c0 = b[at]!; const c1 = b[at+1]!; const c2 = b[at+2]!; const c3 = b[at+3]!; const c4 = b[at+4]!; const c5 = b[at+5]!;
      if ((c0 | c1 | c2 | c3 | c4 | c5) >= 0x80) break;
      return String.fromCharCode(c0, c1, c2, c3, c4, c5);
    }
    case 7: {
      const c0 = b[at]!; const c1 = b[at+1]!; const c2 = b[at+2]!; const c3 = b[at+3]!; const c4 = b[at+4]!; const c5 = b[at+5]!; const c6 = b[at+6]!;
      if ((c0 | c1 | c2 | c3 | c4 | c5 | c6) >= 0x80) break;
      return String.fromCharCode(c0, c1, c2, c3, c4, c5, c6);
    }
    case 8: {
      const c0 = b[at]!; const c1 = b[at+1]!; const c2 = b[at+2]!; const c3 = b[at+3]!; const c4 = b[at+4]!; const c5 = b[at+5]!; const c6 = b[at+6]!; const c7 = b[at+7]!;
      if ((c0 | c1 | c2 | c3 | c4 | c5 | c6 | c7) >= 0x80) break;
      return String.fromCharCode(c0, c1, c2, c3, c4, c5, c6, c7);
    }
    case 9: {
      const c0 = b[at]!; const c1 = b[at+1]!; const c2 = b[at+2]!; const c3 = b[at+3]!; const c4 = b[at+4]!; const c5 = b[at+5]!; const c6 = b[at+6]!; const c7 = b[at+7]!; const c8 = b[at+8]!;
      if ((c0 | c1 | c2 | c3 | c4 | c5 | c6 | c7 | c8) >= 0x80) break;
      return String.fromCharCode(c0, c1, c2, c3, c4, c5, c6, c7, c8);
    }
    case 10: {
      const c0 = b[at]!; const c1 = b[at+1]!; const c2 = b[at+2]!; const c3 = b[at+3]!; const c4 = b[at+4]!; const c5 = b[at+5]!; const c6 = b[at+6]!; const c7 = b[at+7]!; const c8 = b[at+8]!; const c9 = b[at+9]!;
      if ((c0 | c1 | c2 | c3 | c4 | c5 | c6 | c7 | c8 | c9) >= 0x80) break;
      return String.fromCharCode(c0, c1, c2, c3, c4, c5, c6, c7, c8, c9);
    }
    case 11: {
      const c0 = b[at]!; const c1 = b[at+1]!; const c2 = b[at+2]!; const c3 = b[at+3]!; const c4 = b[at+4]!; const c5 = b[at+5]!; const c6 = b[at+6]!; const c7 = b[at+7]!; const c8 = b[at+8]!; const c9 = b[at+9]!; const c10 = b[at+10]!;
      if ((c0 | c1 | c2 | c3 | c4 | c5 | c6 | c7 | c8 | c9 | c10) >= 0x80) break;
      return String.fromCharCode(c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10);
    }
    case 12: {
      const c0 = b[at]!; const c1 = b[at+1]!; const c2 = b[at+2]!; const c3 = b[at+3]!; const c4 = b[at+4]!; const c5 = b[at+5]!; const c6 = b[at+6]!; const c7 = b[at+7]!; const c8 = b[at+8]!; const c9 = b[at+9]!; const c10 = b[at+10]!; const c11 = b[at+11]!;
      if ((c0 | c1 | c2 | c3 | c4 | c5 | c6 | c7 | c8 | c9 | c10 | c11) >= 0x80) break;
      return String.fromCharCode(c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11);
    }
    default:
      break;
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
 * The compiled constructors of the shapes decodes have met, by their key lists (Shape.sig): an object literal of the keys
 * in order, each value read in turn. A literal is made from its own allocation site, so it needs no property transitions:
 * an object made key by key builds a map for each key, and after a full GC those maps are gone (no live object holds them),
 * so each key costs about a microsecond again on the next decode (2026-12-16, Node: the first decode after gc() took 3 to 4
 * times as long as a warm one, most of it in such maps and in the megamorphic stores that key-by-key writes make). Kept for
 * later decodes, up to MAX_FACTORIES of them.
 */
const FACTORIES = new Map<string, ((v: () => unknown) => Record<string, unknown>) | undefined>();
const MAX_FACTORIES = 4096;
/** A shape's objects a decode makes key by key before it compiles the shape's constructor: the first one, so a shape is literal from its first object. */
const COMPILE_AFTER = 1;
/** False once a page's content policy has refused `new Function`: every object is then made key by key. */
let canCompile = true;

/** The constructor of a shape's objects, or undefined when it can't be made. */
function factoryOf(keys: readonly string[]): ((v: () => unknown) => Record<string, unknown>) | undefined {
  // an object literal's __proto__ sets its prototype: such an object is made key by key, its __proto__ its own
  if (!canCompile || keys.includes("__proto__")) return undefined;
  try {
    // the decoder's own value() passed in (one function for every shape, so its call is monomorphic)
    return new Function("v", `return {${keys.map((k) => `${JSON.stringify(k)}: v()`).join(", ")}};`) as (v: () => unknown) => Record<string, unknown>;
  } catch {
    canCompile = false;
    return undefined;
  }
}

// the typed arrays a tag makes of its bytes (module scope, so a decode makes no closure for them)
const MAKE_U8 = (x: ArrayBuffer, o: number, n: number): unknown => new Uint8Array(x, o, n);
const MAKE_F32 = (x: ArrayBuffer, o: number, n: number): unknown => new Float32Array(x, o, n);
const MAKE_F64 = (x: ArrayBuffer, o: number, n: number): unknown => new Float64Array(x, o, n);
const MAKE_U16 = (x: ArrayBuffer, o: number, n: number): unknown => new Uint16Array(x, o, n);
const MAKE_U32 = (x: ArrayBuffer, o: number, n: number): unknown => new Uint32Array(x, o, n);
const MAKE_I32 = (x: ArrayBuffer, o: number, n: number): unknown => new Int32Array(x, o, n);

// A typed array of SMALL_TYPED bytes or fewer, decoded without oneBuffer, is copied into SCRATCH and sliced out of its
// view of the array's type: V8 keeps a typed array that small in its own heap, so the copy costs no ArrayBuffer of its
// own (about 130 ns, not 450, 2026-12-17). slice of the same type copies the bytes, so every value keeps its bits.
const SMALL_TYPED = 64;
const SCRATCH = new ArrayBuffer(SMALL_TYPED);
const SCRATCH_U8 = new Uint8Array(SCRATCH);
const SCRATCH_F32 = new Float32Array(SCRATCH);
const SCRATCH_F64 = new Float64Array(SCRATCH);
const SCRATCH_U16 = new Uint16Array(SCRATCH);
const SCRATCH_U32 = new Uint32Array(SCRATCH);
const SCRATCH_I32 = new Int32Array(SCRATCH);

// With oneBuffer, an answer whose typed arrays fit in POOL_TAKE bytes takes their buffer from POOL, a slab of POOL_BYTES
// that later small answers share, as Node's Buffer pool does: a new ArrayBuffer costs about 450 ns whatever its size, a
// view of the slab about 120 (2026-12-17). oneBuffer's arrays already share a buffer and may start past its first byte;
// a slab lives while any array of it does (at most POOL_BYTES kept for an array kept).
const POOL_BYTES = 8192;
const POOL_TAKE = 1024;
let pool: ArrayBuffer | null = null;
let poolU8: Uint8Array = new Uint8Array(0);
let poolAt = 0;

// ---- one decode's state ----
// A decode keeps its state at module level, not in an object made per decode: a fresh object (a class instance with its
// fields) needs its property maps again after each full GC, which is a microsecond a property. A decode is synchronous and
// starts no other inside itself, so one state serves every decode; read() sets it and drops it again.
const NO_BYTES = new Uint8Array(0);
const NO_VIEW = new DataView(new ArrayBuffer(0));
const NO_KEYS: string[] = [];
const NO_SHAPES: Shape[] = [];
// the bytes, their view, the position, and (with oneBuffer) the one buffer the typed arrays are views into, made at the
// first typed array, as big as the bytes left (so it is the only one), each array 8-aligned in it
let rB: Uint8Array = NO_BYTES;
let rD: DataView = NO_VIEW;
let rAt = 0;
let rOne = false;
let rShared: ArrayBuffer | null = null;
let rSharedU8: Uint8Array = NO_BYTES;
let rSharedAt = 0;
// the object keys read so far, by number: a key's later uses are its number with the top bit set (value.rs's header)
let rKeys: string[] = NO_KEYS;
// the shapes read so far, by number (tags 18 and 19)
let rShapes: Shape[] = NO_SHAPES;
// the strings kept so far, by number (tags 21 and 22): each is decoded once, and every value with it is that one string
let rStrs: string[] = NO_KEYS;

function rU32(): number {
  const n = rD.getUint32(rAt, true);
  rAt += 4;
  return n;
}

function rStr(): string {
  const n = rU32();
  const s = textOf(rB, rAt, n);
  rAt += n;
  return s;
}

function rCopy(bytes: number): ArrayBuffer {
  const b = rB;
  const out = b.buffer.slice(b.byteOffset + rAt, b.byteOffset + rAt + bytes) as ArrayBuffer;
  rAt += bytes;
  return out;
}

/**
 * A typed array of `n` items of `w` bytes: its own buffer, a copy of its bytes (a small one sliced from `scratch`, the
 * type's view of SCRATCH); or with oneBuffer a view into the shared one (for a small answer, a part of POOL).
 */
function rTyped(n: number, w: number, make: (buffer: ArrayBuffer, offset: number, length: number) => unknown, scratch: { slice(start: number, end: number): unknown }): unknown {
  const bytes = n * w;
  const b = rB;
  if (rAt + bytes > b.length) throw new Error("a typed array past the end of the bytes");
  if (!rOne) {
    if (bytes > SMALL_TYPED) return make(rCopy(bytes), 0, n);
    for (let i = 0; i < bytes; i++) SCRATCH_U8[i] = b[rAt + i]!;
    rAt += bytes;
    return scratch.slice(0, n);
  }
  rSharedAt = (rSharedAt + 7) & ~7;
  if (rShared === null || rSharedAt + bytes > rShared.byteLength) {
    // (only when a buffer is too small for what is left, which can't happen: every array is in the bytes left)
    const need = b.length - rAt + 8;
    if (rShared === null && need <= POOL_TAKE) {
      // the rest of the answer's room, taken from the pool at once (8-aligned)
      poolAt = (poolAt + 7) & ~7;
      if (pool === null || poolAt + need > POOL_BYTES) {
        pool = new ArrayBuffer(POOL_BYTES);
        poolU8 = new Uint8Array(pool);
        poolAt = 0;
      }
      rShared = pool;
      rSharedU8 = poolU8;
      rSharedAt = poolAt;
      poolAt += need;
    } else {
      rShared = new ArrayBuffer(need);
      rSharedU8 = new Uint8Array(rShared);
      rSharedAt = 0;
    }
  }
  if (bytes <= 32) for (let i = 0; i < bytes; i++) rSharedU8[rSharedAt + i] = b[rAt + i]!;
  else rSharedU8.set(b.subarray(rAt, rAt + bytes), rSharedAt);
  rAt += bytes;
  const out = make(rShared, rSharedAt, n);
  rSharedAt += bytes;
  return out;
}

function rKey(): string {
  const len = rU32();
  if (len >= 0x80000000) {
    const known = rKeys[len - 0x80000000];
    if (known === undefined) throw new Error("a key number with no key");
    return known;
  }
  const k = textOf(rB, rAt, len);
  rAt += len;
  rKeys.push(k);
  return k;
}

/** an object of a shape: by its constructor once the shape has one, else key by key (tag 7's way) */
function rShaped(shape: Shape): Record<string, unknown> {
  if (shape.make) return shape.make(rValue);
  if (shape.make === null && ++shape.uses >= COMPILE_AFTER) {
    shape.make = factoryOf(shape.keys);
    if (FACTORIES.size < MAX_FACTORIES) FACTORIES.set(shape.sig, shape.make);
    if (shape.make) return shape.make(rValue);
  }
  const o: Record<string, unknown> = {};
  for (const k of shape.keys) {
    if (k === "__proto__") Object.defineProperty(o, k, { value: rValue(), enumerable: true, writable: true, configurable: true });
    else o[k] = rValue();
  }
  return o;
}

// Shapes whose header names every key in full (no key by number), by the header's bytes: a later answer with the same
// header takes its shape here, its keys not decoded nor their JSON made again (the same keys, so the same values).
interface HeadShape {
  readonly bytes: Uint8Array;
  readonly shape: Shape;
}
const HEAD_SHAPES = new Map<number, HeadShape[]>();
let headShapes = 0;
const MAX_HEAD_SHAPES = 4096;
const MAX_HEAD_BYTES = 1024;

/** A shape's header (tag 18's key count and keys), read: from HEAD_SHAPES when its bytes are there. */
function rShapeHead(): Shape {
  const b = rB;
  const d = rD;
  const start = rAt;
  // where the header ends, when every key is in full, and an FNV-1a hash of it
  let end = -1;
  let hash = 0x811c9dc5;
  if (start + 4 <= b.length) {
    const n = d.getUint32(start, true);
    let p = start + 4;
    let i = 0;
    for (; i < n && p + 4 <= b.length && p - start <= MAX_HEAD_BYTES; i++) {
      const len = d.getUint32(p, true);
      if (len >= 0x80000000) break;
      p += 4 + len;
    }
    if (i === n && p <= b.length && p - start <= MAX_HEAD_BYTES) {
      end = p;
      // the hash of its length and of up to 16 bytes, its first and last 8 (a hit is compared byte by byte anyway)
      hash = Math.imul(hash ^ (end - start), 0x01000193);
      const head = Math.min(end, start + 12);
      for (let j = start + 4; j < head; j++) hash = Math.imul(hash ^ b[j]!, 0x01000193);
      for (let j = Math.max(head, end - 8); j < end; j++) hash = Math.imul(hash ^ b[j]!, 0x01000193);
    }
  }
  if (end >= 0) {
    const list = HEAD_SHAPES.get(hash);
    if (list !== undefined) {
      for (const h of list) {
        const hb = h.bytes;
        if (hb.length !== end - start) continue;
        let same = true;
        for (let j = 0; j < hb.length; j++) {
          if (hb[j] !== b[start + j]) {
            same = false;
            break;
          }
        }
        if (!same) continue;
        // its keys are this answer's first uses of them: later keys by number count them
        for (const k of h.shape.keys) rKeys.push(k);
        rAt = end;
        return h.shape;
      }
    }
  }
  const n = rU32();
  const ks = new Array<string>(n);
  for (let i = 0; i < n; i++) ks[i] = rKey();
  const sig = JSON.stringify(ks);
  const shape: Shape = { keys: ks, sig, uses: 0, make: FACTORIES.has(sig) ? FACTORIES.get(sig) : null };
  if (end >= 0 && rAt === end && headShapes < MAX_HEAD_SHAPES) {
    const list = HEAD_SHAPES.get(hash);
    const h = { bytes: b.slice(start, end), shape };
    if (list === undefined) HEAD_SHAPES.set(hash, [h]);
    else list.push(h);
    headShapes++;
  }
  return shape;
}

function rValue(): unknown {
  const b = rB;
  const d = rD;
  const tag = b[rAt++];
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
      const n = d.getFloat64(rAt, true);
      rAt += 8;
      return n;
    }
    case 5:
      return rStr();
    case 6: {
      const n = rU32();
      const a = new Array<unknown>(n);
      for (let i = 0; i < n; i++) a[i] = rValue();
      return a;
    }
    case 7: {
      const n = rU32();
      const o: Record<string, unknown> = {};
      for (let i = 0; i < n; i++) {
        const k = rKey();
        // a key named __proto__ is the object's own, as in a record made with Object.create(null)
        if (k === "__proto__") Object.defineProperty(o, k, { value: rValue(), enumerable: true, writable: true, configurable: true });
        else o[k] = rValue();
      }
      return o;
    }
    case 18: {
      const shape = rShapeHead();
      rShapes.push(shape);
      return rShaped(shape);
    }
    case 19: {
      const shape = rShapes[rU32()];
      if (shape === undefined) throw new Error("a shape number with no shape");
      // the constructor called here, not through rShaped: a level of a deep nest then takes two frames, not three
      if (shape.make) return shape.make(rValue);
      return rShaped(shape);
    }
    case 8:
      return rTyped(rU32(), 1, MAKE_U8, SCRATCH_U8);
    case 9: {
      const n = rU32();
      const a = new Array<number>(n);
      for (let i = 0; i < n; i++) a[i] = d.getFloat64(rAt + 8 * i, true);
      rAt += 8 * n;
      return a;
    }
    case 10:
      return rTyped(rU32(), 4, MAKE_F32, SCRATCH_F32);
    case 11:
      return rTyped(rU32(), 8, MAKE_F64, SCRATCH_F64);
    case 12:
      return rTyped(rU32(), 2, MAKE_U16, SCRATCH_U16);
    case 13:
      return rTyped(rU32(), 4, MAKE_U32, SCRATCH_U32);
    case 14:
      return rTyped(rU32(), 4, MAKE_I32, SCRATCH_I32);
    case 15: {
      const n = rU32();
      const m = new Map<unknown, unknown>();
      for (let i = 0; i < n; i++) {
        const k = rValue();
        m.set(k, rValue());
      }
      return m;
    }
    case 16: {
      const n = rU32();
      let s = "";
      for (let i = 0; i < n; i += 4096) {
        const units: number[] = [];
        for (let j = i; j < Math.min(n, i + 4096); j++) units.push(d.getUint16(rAt + 2 * j, true));
        s += String.fromCharCode(...units);
      }
      rAt += 2 * n;
      return s;
    }
    case 17: {
      const n = d.getInt32(rAt, true);
      rAt += 4;
      return n;
    }
    case 21: {
      const s = rStr();
      rStrs.push(s);
      return s;
    }
    case 22: {
      const s = rStrs[rU32()];
      if (s === undefined) throw new Error("a string number with no kept string");
      return s;
    }
    case 23: {
      // an array of strings: their UTF-16 lengths, then their UTF-8 together (putStrings), decoded once and sliced
      const n = rU32();
      const bytes = rU32();
      const lens = rAt;
      rAt += 4 * n;
      const text = textOf(b, rAt, bytes);
      rAt += bytes;
      const a = new Array<string>(n);
      let at = 0;
      for (let i = 0; i < n; i++) {
        const len = d.getUint32(lens + 4 * i, true);
        a[i] = text.slice(at, at + len);
        at += len;
      }
      if (at !== text.length) throw new Error("a string list whose lengths are not its text's");
      return a;
    }
    default:
      throw new Error(`a value with tag ${tag}, which is not one`);
  }
}

function read(b: Uint8Array, oneBuffer: boolean): unknown {
  // a lone number or string, the commonest answers, is read without the decoder (its keys, shapes and closure), as the
  // decoder reads it; only when the bytes are exactly that value's, so anything else goes to the decoder as before
  const tag = b[0];
  if (tag === 4 && b.length === 9) return new DataView(b.buffer, b.byteOffset, 9).getFloat64(1, true);
  if (tag === 17 && b.length === 5) return new DataView(b.buffer, b.byteOffset, 5).getInt32(1, true);
  if (tag === 5 && b.length >= 5) {
    const n = b[1]! + b[2]! * 0x100 + b[3]! * 0x10000 + b[4]! * 0x1000000;
    if (b.length === 5 + n) return textOf(b, 5, n);
  }
  rB = b;
  rD = new DataView(b.buffer, b.byteOffset, b.byteLength);
  rAt = 0;
  rOne = oneBuffer;
  rShared = null;
  rSharedU8 = NO_BYTES;
  rSharedAt = 0;
  rKeys = [];
  rShapes = [];
  rStrs = [];
  try {
    return rValue();
  } finally {
    // the answer's bytes are let go of here, whatever the decode did
    rB = NO_BYTES;
    rD = NO_VIEW;
    rShared = null;
    rSharedU8 = NO_BYTES;
    rKeys = NO_KEYS;
    rShapes = NO_SHAPES;
    rStrs = NO_KEYS;
  }
}

/** How decodeValue makes what it reads. */
export interface DecodeOptions {
  /**
   * Every typed array a view into one ArrayBuffer made for them all, rather than each its own copy. The same values, and
   * one allocation for all their bytes instead of one each: V8 runs a full collection for about every 64 MB of buffers
   * made, over the whole heap, so a big answer of many typed arrays decodes far faster (op 941's 634 MB of meshes, in a
   * process holding a drawing: 317 ms, not 1,799). Only for a caller whose arrays never have their `buffer` transferred
   * (postMessage) or read whole: the buffer is shared, an array's byteOffset need not be 0, and the buffer lives while
   * any of its arrays does. A small answer's arrays (POOL_TAKE bytes) share a slab with other small answers' (POOL), so
   * a buffer may hold other answers' arrays too, up to POOL_BYTES.
   */
  readonly oneBuffer?: boolean;
  /**
   * Where an answer that is one typed array (bytes, Float32Array, Float64Array, Uint16Array, Uint32Array or Int32Array)
   * of exactly this view's byte length goes: its bytes are copied once from the module's memory into `into`, and the call
   * answers `into` itself, so a caller filling its own array (a picture's pixels) skips the decoder's copy and its own.
   * Any other answer is decoded as without it. The caller tells the two apart by `answer === into`.
   */
  readonly into?: ArrayBufferView;
}

/** How a call is made: how its answer is decoded, and whether its caller comes back for what it leaves in the module. */
export interface CallOptions extends DecodeOptions {
  /**
   * The next call finishes what this one leaves held in the module (a run that waits for pictures to be decoded), so past
   * HOLD_CAP_BYTES the module is not started again, losing it, until nothing is held. For a hold of moments: one that
   * stays (a file open in the module) leaves this out, and is reopened by its caller when the cap takes it.
   */
  readonly comesBack?: boolean;
}

/** Bytes per item of each typed array tag in an answer (8 bytes, 10 Float32, 11 Float64, 12 Uint16, 13 Uint32, 14 Int32). */
const TYPED_WIDTH: readonly (number | undefined)[] = [, , , , , , , , 1, , 4, 8, 2, 4, 4];

/** The value bytes hold, as the crates write them. */
export function decodeValue(bytes: Uint8Array, options?: DecodeOptions): unknown {
  return read(bytes, options?.oneBuffer === true);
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
