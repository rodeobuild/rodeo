// Checks geom.wasm (rust/src/route_corners.rs, module 70, op 7000) against the TypeScript body of the walkthrough route's
// corners (routeCorners.ts: cornersTs, movie.ts's corner test), on seeded made-up routes: none, one, two and many points,
// straight runs (turn 0), right angles, reversals (turn 180, wrapping across the branch cut), the limit at and around the
// turn, closed-looking routes whose first and last points coincide, and NaN and infinite coordinates. Each answer is compared
// number by number (Object.is); the module's answers come from the routed call (run strictly, so every route must reach the
// module). Then times the TypeScript and the module on a 5,000-point route. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/routeCornersWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { routeCorners, cornersTs } from "./routeCorners.ts";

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
  if (op === 7000 && wasm.inUse()) {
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
const rnd = prng(20261223);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

/** A made-up route: a walk with sharp, gentle and reversing turns, or special coordinates now and then. */
function route(n: number): number[] {
  const out: number[] = [];
  let x = range(-50, 50);
  let y = range(-50, 50);
  let heading = range(-Math.PI, Math.PI);
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.2) heading += pick([Math.PI / 2, -Math.PI / 2, Math.PI, 0]);
    else if (r < 0.5) heading += range(-0.3, 0.3);
    else if (r < 0.52) heading += range(-0.27, 0.27) + Math.PI;
    const step = pick([range(0.5, 10), 1e-7, 0, 1e4]);
    x += step * Math.cos(heading);
    y += step * Math.sin(heading);
    if (rnd() < 0.01) out.push(pick([NaN, Infinity, -Infinity]), y);
    else out.push(x, y);
  }
  // a closed-looking route, its last point on its first
  if (n > 2 && rnd() < 0.3) {
    out[out.length - 2] = out[0];
    out[out.length - 1] = out[1];
  }
  return out;
}

const cases = 4000;
let points = 0;
let corners = 0;
let diffs = 0;
const limits = [0, 15, 45, 90, 179, 180, 181];
for (let c = 0; c < cases; c++) {
  const n = pick([0, 1, 2, 3, 3, 4, int(5, 40), int(41, 300)]);
  const flat = Float64Array.from(route(n));
  const limit = pick([...limits, range(0, 180)]);
  const want = cornersTs(limit, flat);
  const got = routeCorners(limit, flat);
  points += n;
  if (want.length !== got.length) {
    diffs++;
    continue;
  }
  for (let i = 0; i < want.length; i++) {
    if (!Object.is(want[i], got[i])) diffs++;
  }
  corners += want.length;
}
check(moduleCalls === cases, `one module call per route (got ${moduleCalls} for ${cases})`);
check(diffs === 0, `corners match the TypeScript (${diffs} differences)`);
console.log(`${cases} routes, ${points} points, ${corners} corners compared, ${diffs} differences`);

// timing: a 5,000-point route at the default limit, warm
const big = Float64Array.from(route(5000));
const runs = 50;
let t0 = performance.now();
for (let r = 0; r < runs; r++) cornersTs(15, big);
const tsMs = (performance.now() - t0) / runs;
t0 = performance.now();
for (let r = 0; r < runs; r++) routeCorners(15, big);
const modMs = (performance.now() - t0) / runs;
console.log(`timing, 5,000-point route, warm: TypeScript ${tsMs.toFixed(4)} ms, module ${modMs.toFixed(4)} ms`);

console.log(failures === 0 ? "routeCornersWasm: all checks pass" : `routeCornersWasm: ${failures} failure(s)`);
process.exitCode = failures === 0 ? 0 : 1;
