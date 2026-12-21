// Checks geom.wasm (rust/src/hit_shapes.rs, module 69, op 6900) against the TypeScript body of a click's shape hits
// (hitShapes.ts: hitsTs, which is hittest.ts's hitsShape over the polyline and the ring), on seeded made-up candidates:
// polylines of none, one, two, three and many points, open and closed, filled and not, tolerances from none to wide,
// points on, near and far from the shapes, degenerate segments, NaN and infinite coordinates. Each answer is compared
// number by number (Object.is); the module's answers come from the routed call (run strictly, so every batch must reach
// the module). Then times the TypeScript and the module on a click with 2,000 candidates of 40 points. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/hitShapesWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { hitShapes, hitsTs } from "./hitShapes.ts";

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
  if (op === 6900 && wasm.inUse()) {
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
const rnd = prng(20261222);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

function coord(): number {
  return pick([range(-50, 50), range(-50, 50), range(-1e-6, 1e-6), 0, 1e4, range(-3, 3), NaN, Infinity, -Infinity]);
}

/** One candidate's record: flags, n, then its points. */
function randomRecord(): number[] {
  const n = pick([0, 1, 2, 3, 3, 4, 8, int(3, 40)]);
  const closed = int(0, 1);
  const filled = int(0, 1);
  const rec = [closed + 2 * filled, n];
  let x = coord();
  let y = coord();
  for (let j = 0; j < n; j++) {
    if (rnd() < 0.6) {
      x = coord();
      y = coord();
    } else {
      // a walk, so segments are short and near the click
      x += range(-4, 4);
      y += range(-4, 4);
    }
    rec.push(x, y);
  }
  return rec;
}

function randomClick(): number[] {
  return [pick([range(-40, 40), 0, NaN]), pick([range(-40, 40), 0]), pick([0, range(0, 3), range(0, 20), NaN])];
}

const cases = 4000;
let inputs = 0;
let hits = 0;
let diffs = 0;
for (let c = 0; c < cases; c++) {
  const head = randomClick();
  const count = int(0, 12);
  const body: number[] = [];
  for (let r = 0; r < count; r++) body.push(...randomRecord());
  const records = Float64Array.from([...head, ...body]);
  // a click with candidates has the packed records; an empty click is still a call
  const want = hitsTs(records);
  const got = hitShapes(records);
  inputs += count;
  if (want.length !== got.length) {
    diffs++;
    continue;
  }
  for (let i = 0; i < want.length; i++) {
    if (!Object.is(want[i], got[i])) diffs++;
    if (want[i] === 1) hits++;
  }
}
check(moduleCalls === cases, `one module call per click (got ${moduleCalls} for ${cases})`);
check(diffs === 0, `answers match the TypeScript (${diffs} differences)`);
console.log(`${cases} clicks, ${inputs} candidate shapes compared, ${hits} hits, ${diffs} differences`);

// timing: one click with 2,000 candidates of 40 points, warm
const K = 2000;
const big: number[] = [5, -3, 4];
for (let i = 0; i < K; i++) {
  big.push(1, 40);
  for (let j = 0; j < 40; j++) big.push(range(-60, 60), range(-60, 60));
}
const bigF = Float64Array.from(big);
const runs = 20;
let t0 = performance.now();
for (let r = 0; r < runs; r++) hitsTs(bigF);
const tsMs = (performance.now() - t0) / runs;
t0 = performance.now();
for (let r = 0; r < runs; r++) hitShapes(bigF);
const modMs = (performance.now() - t0) / runs;
console.log(`timing, one click, ${K} candidates of 40 points, warm: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

console.log(failures === 0 ? "hitShapesWasm: all checks pass" : `hitShapesWasm: ${failures} failure(s)`);
process.exitCode = failures === 0 ? 0 : 1;
