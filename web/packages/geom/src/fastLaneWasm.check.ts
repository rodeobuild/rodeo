// Checks the fast lane (format's wasm.ts fast/fastNumber and rust/src/wasm.rs fast_in/fast_call, 2026-12-21) on geom.wasm:
// the echo op every crate answers (999999: the input back, then as many zeros as its first number) for inputs of 0 to
// 70,000 numbers, special values (NaN, -0, infinities, subnormals) kept to the bit, answers that grow the buffer and the
// module's memory (so the kept view is renewed), and fitDistance (op 2315) on the fast lane against fitDistanceTs to the
// bit over made-up radii and angles. Each module answer is taken through strict, so a crate that fails is not hidden.
// Run from web/:  node --import tsx packages/geom/src/fastLaneWasm.check.ts
import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { fitDistance, fitDistanceTs } from "./animationPath.ts";

const ECHO = 999_999;
let failures = 0;
let compared = 0;
const fail = (what: string): void => {
  failures++;
  if (failures <= 20) console.log(`FAIL ${what}`);
};
const same = (a: number, b: number): boolean => Object.is(a, b);

// no module: the TypeScript answers
if (wasm.fast(ECHO, [1, 2]) !== NO_WASM) fail("a fast call with no module in use answered");
await wasm.use(readFileSync(new URL("../geom.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("geom.wasm did not start");

const specials = [0, -0, 1, -1, NaN, Infinity, -Infinity, Number.MIN_VALUE, -Number.MIN_VALUE, Number.MAX_VALUE, 2 ** -1074, 1e-310, 0.1, 1 / 3];
let seed = 7;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 2 ** 32;
};
const sizes = [0, 1, 2, 3, 15, 16, 17, 100, 1000, 4096, 70_000];
for (const n of sizes) {
  for (const kind of [0, 1, 2]) {
    const input = new Float64Array(n);
    for (let i = 0; i < n; i++) input[i] = kind === 0 ? specials[i % specials.length]! : kind === 1 ? (rnd() - 0.5) * 1e6 : -rnd();
    // a negative or NaN first number: no zeros added
    if (n > 0 && kind === 1) input[0] = -Math.abs(input[0]!);
    const out = wasm.fast(ECHO, input, true) as Float64Array;
    if (out.length !== n) fail(`echo of ${n} (kind ${kind}) gave ${out.length} numbers`);
    for (let i = 0; i < n; i++) {
      compared++;
      if (!same(out[i]!, input[i]!)) {
        fail(`echo of ${n} (kind ${kind}) number ${i}: ${out[i]} against ${input[i]}`);
        break;
      }
    }
  }
}
// answers longer than the input: the buffer grows, past a million numbers the memory grows and the kept view is renewed
for (const more of [1, 15, 16, 1000, 100_000, 3_000_000]) {
  const input = Float64Array.of(more, 5, -0, NaN);
  const out = wasm.fast(ECHO, input, true) as Float64Array;
  compared += out.length;
  if (out.length !== 4 + more) fail(`echo asking for ${more} more gave ${out.length}`);
  if (!same(out[0]!, more) || !same(out[2]!, -0) || !Number.isNaN(out[3]!)) fail(`echo asking for ${more} more lost its input`);
  for (let i = 4; i < out.length; i += 9973) if (out[i] !== 0) fail(`echo asking for ${more} more: number ${i} is ${out[i]}`);
  // a small call straight after reads the new memory
  const small = wasm.fastNumber(ECHO, [-2], true);
  if (!same(small as number, -2)) fail(`a small call after an answer of ${more} more gave ${String(small)}`);
}
// fastInto: the answer written into the caller's array, its length given (numbers past the array's end not written)
{
  const into = new Float64Array(8).fill(7);
  const k = wasm.fastInto(ECHO, [3, -0, NaN], into, true);
  compared += 6;
  if (k !== 6) fail(`fastInto gave length ${k}, not 6`);
  if (!same(into[0]!, 3) || !same(into[1]!, -0) || !Number.isNaN(into[2]!) || into[3] !== 0 || into[5] !== 0 || into[6] !== 7) fail(`fastInto wrote ${[...into].join(",")}`);
  const short = new Float64Array(2);
  if (wasm.fastInto(ECHO, [40], short, true) !== 41 || short[0] !== 40 || short[1] !== 0) fail("fastInto into a short array");
  const big = new Float64Array(5000);
  if (wasm.fastInto(ECHO, [4000], big, true) !== 4001 || big[0] !== 4000 || big[4000] !== 0) fail("fastInto of 4,001 numbers");
  if (wasm.fastInto(123_456, [1], big) !== -1) fail("fastInto of an op with no fast form");
}
// an op the crate has not: NO_WASM, and strict throws
if (wasm.fast(123_456, [1]) !== NO_WASM) fail("an op with no fast form answered");
let threw = false;
try {
  wasm.fast(123_456, [1], true);
} catch {
  threw = true;
}
if (!threw) fail("strict did not throw for an op with no fast form");
// fitDistance on the fast lane, to the bit
const radii = [...specials, 0.5, 12.25, 1e9];
const angles = [...specials, 1, 5, 10, 40, 60, 89.9, 120, 170, 179, 200];
for (const r of radii)
  for (const a of angles) {
    compared++;
    const got = wasm.fastNumber(2315, [r, a], true);
    if (!same(got as number, fitDistanceTs(r, a))) fail(`fitDistance(${r}, ${a}): ${String(got)} against ${fitDistanceTs(r, a)}`);
    if (!same(fitDistance(r, a), fitDistanceTs(r, a))) fail(`routed fitDistance(${r}, ${a})`);
  }
for (let i = 0; i < 20_000; i++) {
  const r = rnd() * 1e4;
  const a = rnd() * 200 - 10;
  compared++;
  if (!same(fitDistance(r, a), fitDistanceTs(r, a))) fail(`fitDistance(${r}, ${a})`);
}
// timing: the general call against the fast lane against the TypeScript
const N = 200_000;
const time = (f: () => void): number => {
  for (let k = 0; k < 3; k++) f();
  let best = Infinity;
  for (let k = 0; k < 5; k++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return (best * 1e6) / N;
};
let sink = 0;
const ts = time(() => {
  for (let i = 0; i < N; i++) sink += fitDistanceTs(i, 40);
});
const general = time(() => {
  for (let i = 0; i < N; i++) sink += wasm.call(2315, [i, 40]) as number;
});
const fast = time(() => {
  for (let i = 0; i < N; i++) sink += fitDistance(i, 40);
});
console.log(`fitDistance a call: TypeScript ${ts.toFixed(1)} ns, general call ${general.toFixed(1)} ns, fast lane ${fast.toFixed(1)} ns (${sink > 0})`);
console.log(`${compared.toLocaleString("en")} numbers compared, ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
