// Checks geom.wasm (rust/src/fill_frames.rs, module 68, op 6800) against the TypeScript body of the redraw's hatch and tile
// frames (fillFrames.ts: framesTs), on seeded made-up records: hatches and tiles, with and without a fill mapping, maps
// that are parallel, zero-length, NaN or ordinary, tiles with the more horizontal repeat on either axis, bounds and culls
// that leave nothing visible, moves, and NaN and infinite numbers. Each answer is compared number by number (Object.is),
// the module's answers come from the routed call (run strictly, so every batch must reach the module). Then times the
// TypeScript and the module on 20,000 records. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/fillFramesWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { fillFrames, framesTs, RECORD, OUT } from "./fillFrames.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 6800 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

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
const rnd = prng(20261221);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

/** One coordinate of a made-up value: ordinary, tiny, huge, zero, or a special number. */
function coord(): number {
  return pick([range(-50, 50), range(-50, 50), range(-1e-7, 1e-7), 0, 1e6, range(-3, 3), NaN, Infinity, -Infinity]);
}

function randomRecord(): number[] {
  const isTile = int(0, 1);
  const hasMap = pick([0, 1, 1]);
  const k = pick([1, range(0.1, 4), 0, -2]);
  const ox = coord();
  const oy = coord();
  const mu = [coord(), coord()];
  const mv = [coord(), coord()];
  // parallel or zero-length axes now and then
  if (rnd() < 0.2) {
    mv[0] = mu[0] * 2;
    mv[1] = mu[1] * 2;
  }
  if (rnd() < 0.1) {
    mu[0] = 0;
    mu[1] = 0;
  }
  const tu = [coord(), coord()];
  const tv = [coord(), coord()];
  if (rnd() < 0.3) {
    tv[0] = tu[0] * -1;
    tv[1] = tu[1] * -1;
  }
  const tile = isTile ? [tu[0], tu[1], tv[0], tv[1]] : [0, 0, 0, 0];
  const x0 = coord();
  const y0 = coord();
  const x1 = pick([range(-40, 60), x0 + range(0, 30), x0 - 1, NaN]);
  const y1 = pick([range(-40, 60), y0 + range(0, 30), y0 - 1, NaN]);
  const cull = [coord(), coord(), coord(), coord()];
  if (rnd() < 0.5) {
    cull[2] = cull[0] + range(0, 80);
    cull[3] = cull[1] + range(0, 80);
  }
  const dx = pick([0, 0, range(-5, 5), NaN]);
  const dy = pick([0, 0, range(-5, 5), NaN]);
  return [isTile, hasMap, k, ox, oy, mu[0], mu[1], mv[0], mv[1], ...tile, x0, y0, x1, y1, ...cull, dx, dy];
}

const N = 3000;
const recs: number[] = [];
for (let i = 0; i < N; i++) recs.push(...randomRecord());
const input = Float64Array.from(recs);
check(input.length === N * RECORD, "the records line up");

const want = framesTs(input);
const got = fillFrames(input);
check(moduleCalls === 1, `one module call for the batch (got ${moduleCalls})`);
let diffs = 0;
let visible = 0;
for (let i = 0; i < want.length; i++) {
  if (!Object.is(want[i], got[i])) diffs++;
}
for (let i = 0; i < N; i++) if (want[i * OUT] === 1) visible++;
check(diffs === 0, `answers match the TypeScript (${diffs} differences)`);
check(got.length === N * OUT, "one answer of OUT numbers per record");
console.log(`${N} records compared: ${want.length} numbers, ${visible} with a visible box, ${diffs} differences`);

// the empty batch and one record
const empty = fillFrames(new Float64Array(0));
check(empty.length === 0, "an empty batch gives no answers");

// timing on 20,000 records (warm)
const T = 20000;
const big = new Float64Array(T * RECORD);
for (let i = 0; i < T; i++) big.set(randomRecord().map((x) => (Number.isFinite(x) ? x : 1)), i * RECORD);
const runs = 20;
let t0 = performance.now();
for (let r = 0; r < runs; r++) framesTs(big);
const tsMs = (performance.now() - t0) / runs;
t0 = performance.now();
for (let r = 0; r < runs; r++) fillFrames(big);
const modMs = (performance.now() - t0) / runs;
console.log(`timing, ${T} records, warm: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

console.log(failures === 0 ? "fillFramesWasm: all checks pass" : `fillFramesWasm: ${failures} failure(s)`);
process.exitCode = failures === 0 ? 0 : 1;
