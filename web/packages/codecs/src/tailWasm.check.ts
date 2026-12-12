// Checks the codecs' routed functions that the other checks don't reach: crc32 and crc32Update (bytes.ts, codecs.wasm
// ops 0 and 1) and unfilterRows and adam7Rows (pngInterlace.ts, ops 903 and 904), with index.ts's routing. The module
// gives the TypeScript's numbers and bytes, or the same error message, to the bit. Run from web/:
//   npx tsx packages/codecs/src/tailWasm.check.ts </dev/null
// Made-up inputs: CRC-32 of every length from 0 to 70 and random lengths to 4,100 bytes, 64 KB and 4 MB, with
// initial values of every kind (0, 2^32-1, -1, 2^40+3, 1.5), and index.ts's crc32 and crc32Update across the
// CRC_FROM threshold, with the module and without it; PNG rows of 8-bit RGB, RGBA, grey and 16-bit pictures at
// sizes from 1 x 1 to 300 x 200, every filter byte, short and damaged rows, and all seven Adam7 passes, across
// the thresholds in index.ts; timings of the module against the TypeScript at each size, printed.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { crc32 as crc32Ts, crc32Update as crc32UpdateTs } from "./bytes.ts";
import * as routed from "./index.ts";
import { ADAM7, adam7Rows as adam7RowsTs, unfilterRows as unfilterRowsTs } from "./pngInterlace.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const MODULE = new URL("../codecs.wasm", import.meta.url);
await wasm.use(readFileSync(MODULE));
check(wasm.inUse(), `codecs.wasm starts (${readFileSync(MODULE).length.toLocaleString("en")} bytes)`);

// ---- helpers -------------------------------------------------------------------------------------------------------

/** a seeded generator (mulberry32), so every run checks the same inputs */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = prng(1212);
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const randBytes = (n: number): Uint8Array => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = int(256);
  return b;
};

type Outcome = { value: unknown } | { error: string } | { trap: string };
function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
/** "" when two outcomes agree (the same value to the bit, or the same error message), else what differs */
function same(a: Outcome, b: Outcome): string {
  if ("value" in a && "value" in b) return differ(a.value, b.value);
  if ("error" in a && "error" in b) return a.error === b.error ? "" : `"${a.error}" against "${b.error}"`;
  return `${"value" in a ? "a value" : "error" in a ? `error "${a.error}"` : `trap ${a.trap}`} against ${"value" in b ? "a value" : "error" in b ? `error "${b.error}"` : `trap ${b.trap}`}`;
}

let bad = 0;
let cases = 0;
function compare(label: string, rust: () => unknown, ts: () => unknown): void {
  cases++;
  const r = run(() => {
    const v = rust();
    if (v === NO_WASM) throw new Error("NO_WASM: the module handed it to the TypeScript");
    return v;
  });
  const t = run(ts);
  const d = same(r, t);
  if (d !== "") {
    bad++;
    if (bad <= 10) console.log(`     differs (${label}): ${d}`);
  }
}
function settle(section: string): void {
  check(bad === 0, `${section}: ${cases} cases agree with the TypeScript${bad ? `, ${bad} differ` : ""}`);
  bad = 0;
  cases = 0;
}

/** best of 5 trials, microseconds per call (copy in included) */
function best(f: () => unknown): number {
  f();
  let reps = 1;
  for (;;) {
    const t = performance.now();
    for (let i = 0; i < reps; i++) f();
    if (performance.now() - t > 25 || reps > 1e6) break;
    reps *= 2;
  }
  let m = Infinity;
  for (let k = 0; k < 5; k++) {
    const t = performance.now();
    for (let i = 0; i < reps; i++) f();
    m = Math.min(m, (performance.now() - t) / reps);
  }
  return m * 1000;
}
const us = (x: number): string => (x >= 1000 ? `${(x / 1000).toFixed(2)} ms` : `${x.toFixed(2)} us`);

// ---- crc32 and crc32Update ------------------------------------------------------------------------------------------

const lengths = [...Array.from({ length: 71 }, (_, i) => i), ...Array.from({ length: 40 }, () => int(4100)), 65536, 4 << 20];
for (const n of lengths) {
  const b = randBytes(n);
  compare(`crc32 ${n}`, () => wasm.strict(0, [b]), () => crc32Ts(b));
  compare(`routed crc32 ${n}`, () => routed.crc32(b), () => crc32Ts(b));
  const init = pick([0, 0xffffffff, -1, 2 ** 40 + 3, 1.5, 0x12345678]);
  compare(`crc32Update ${n}`, () => wasm.strict(1, [init, b]), () => crc32UpdateTs(init, b));
  compare(`routed crc32Update ${n}`, () => routed.crc32Update(init, b), () => crc32UpdateTs(init, b));
  // a chain of pieces: the routed result after each piece is the TypeScript's
  if (n > 2000) {
    let c1 = 0;
    let c2 = 0;
    for (let at = 0; at < n; at += 997) {
      const piece = b.subarray(at, Math.min(n, at + 997));
      c1 = routed.crc32Update(c1, piece);
      c2 = crc32UpdateTs(c2, piece);
    }
    compare(`chained crc32Update ${n}`, () => c1, () => c2);
  }
}
settle("crc32 and crc32Update");

// with the module handed back, index.ts gives the TypeScript's numbers too
await wasm.use(null);
check(!wasm.inUse(), "the module handed back: index.ts crc32 falls back to bytes.ts");
for (const n of [0, 5, 1023, 1024, 70000]) {
  const b = randBytes(n);
  compare(`routed crc32 ${n} without the module`, () => routed.crc32(b), () => crc32Ts(b));
  compare(`routed crc32Update ${n} without the module`, () => routed.crc32Update(7, b), () => crc32UpdateTs(7, b));
}
settle("crc32 and crc32Update without the module");
await wasm.use(readFileSync(MODULE));
check(wasm.inUse(), "the module handed again");

// ---- unfilterRows and adam7Rows ------------------------------------------------------------------------------------

/** a PNG's filtered scan lines for a w x h picture (one pass, or the seven Adam7 passes), each line's filter byte 0 to 4 */
function filtered(w: number, h: number, ch: number, depth: number, passes: boolean): Uint8Array {
  const bits = ch * depth;
  const sets: readonly (readonly [number, number, number, number])[] = passes ? ADAM7 : [[0, 0, 1, 1]];
  const plan: number[] = [];
  let total = 0;
  for (const [x0, y0, dx, dy] of sets) {
    const pw = w > x0 ? Math.ceil((w - x0) / dx) : 0;
    const ph = h > y0 ? Math.ceil((h - y0) / dy) : 0;
    if (pw && ph) {
      const stride = Math.ceil((pw * bits) / 8);
      total += ph * (1 + stride);
      plan.push(ph, stride);
    }
  }
  const b = randBytes(total);
  let at = 0;
  for (let s = 0; s < plan.length; s += 2) {
    for (let r = 0; r < plan[s]; r++) {
      b[at] = int(5);
      at += 1 + plan[s + 1];
    }
  }
  return b;
}

const shapes: [number, number, number, number][] = [];
for (const [w, h] of [
  [1, 1], [2, 3], [4, 4], [8, 8], [12, 12], [16, 16], [17, 9], [24, 24], [32, 32], [48, 48], [64, 40], [100, 7], [300, 200],
] as const) {
  for (const [ch, depth] of [[1, 8], [3, 8], [4, 8], [2, 16], [3, 16], [1, 1], [1, 4], [2, 2]] as const) shapes.push([w, h, ch, depth]);
}
for (const [w, h, ch, depth] of shapes) {
  for (const passes of [false, true]) {
    const raw = filtered(w, h, ch, depth, passes);
    if (passes) {
      compare(`adam7Rows ${w}x${h} x${ch} d${depth}`, () => wasm.strict(904, [raw, w, h, ch, depth]), () => adam7RowsTs(raw, w, h, ch, depth));
      compare(`routed adam7Rows ${w}x${h} x${ch} d${depth}`, () => routed.adam7Rows(raw, w, h, ch, depth), () => adam7RowsTs(raw, w, h, ch, depth));
    } else {
      compare(`unfilterRows ${w}x${h} x${ch} d${depth}`, () => wasm.strict(903, [raw, w, h, ch, depth]), () => unfilterRowsTs(raw, w, h, ch, depth));
      compare(`routed unfilterRows ${w}x${h} x${ch} d${depth}`, () => routed.unfilterRows(raw, w, h, ch, depth), () => unfilterRowsTs(raw, w, h, ch, depth));
    }
    // short, and with a filter byte past 4: both refuse with the same message
    const short = raw.subarray(0, Math.max(0, raw.length - 1));
    const badFilter = raw.slice();
    badFilter[0] = 9;
    for (const [label, input] of [["short", short], ["bad filter", badFilter]] as const) {
      if (passes) compare(`adam7Rows ${label} ${w}x${h}`, () => routed.adam7Rows(input, w, h, ch, depth), () => adam7RowsTs(input, w, h, ch, depth));
      else compare(`unfilterRows ${label} ${w}x${h}`, () => routed.unfilterRows(input, w, h, ch, depth), () => unfilterRowsTs(input, w, h, ch, depth));
    }
  }
}
// a picture the module refuses (channels or depth it does not take) is the TypeScript's, the same way
const odd = filtered(4, 4, 5, 8, false);
compare("unfilterRows 5 channels", () => routed.unfilterRows(odd, 4, 4, 5, 8), () => unfilterRowsTs(odd, 4, 4, 5, 8));
settle("unfilterRows and adam7Rows");

// ---- timings at the thresholds: the module against the TypeScript, copy in included ----------------------------------

console.log("timings (best of 5, microseconds per call, TypeScript then codecs.wasm):");
for (const n of [256, 1023, 1024, 4096, 65536, 1 << 20, 16 << 20]) {
  const b = randBytes(n);
  const t = best(() => crc32Ts(b));
  const m = best(() => wasm.call(0, [b]));
  console.log(`     crc32 ${n.toLocaleString("en")} bytes: ${us(t)} | ${us(m)}${m < t ? "  (module quicker)" : ""}`);
}
for (const [w, h, passes] of [[4, 4, false], [8, 8, false], [16, 16, false], [24, 24, false], [48, 48, false], [4, 4, true], [8, 8, true], [16, 16, true], [48, 48, true], [2048, 2048, true]] as const) {
  const raw = filtered(w, h, 3, 8, passes);
  if (passes) {
    const t = best(() => adam7RowsTs(raw, w, h, 3, 8));
    const m = best(() => wasm.call(904, [raw, w, h, 3, 8]));
    console.log(`     adam7Rows ${w}x${h} x3 (${raw.length.toLocaleString("en")} B): ${us(t)} | ${us(m)}${m < t ? "  (module quicker)" : ""}`);
  } else {
    const t = best(() => unfilterRowsTs(raw, w, h, 3, 8));
    const m = best(() => wasm.call(903, [raw, w, h, 3, 8]));
    console.log(`     unfilterRows ${w}x${h} x3 (${raw.length.toLocaleString("en")} B): ${us(t)} | ${us(m)}${m < t ? "  (module quicker)" : ""}`);
  }
}

console.log(failures === 0 ? "all tailWasm checks pass" : `${failures} tailWasm check(s) FAILED`);
if (failures) process.exit(1);
