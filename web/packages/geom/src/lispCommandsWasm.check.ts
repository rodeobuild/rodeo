// Checks geom.wasm (rust/src/lisp_commands.rs, module 28, ops 2800 to 2805) against the TypeScript bodies of lispCommands.ts
// (sideOfTs, distToSegmentTs, distsToSegmentsTs, sweepCcwTs, arcWithRadiusTs, trimLineTs) and against main's frozen
// command maths (lispCommandsMain.ref.ts), on seeded made-up input: lines and zero-length segments, parallel and collinear
// points, arcs through points on a line, radii too small or exact, huge and tiny coordinates, and non-finite input (handed
// to the TypeScript, which must agree too). Every value must match to the bit (Object.is). Finite cases run the routed
// exports with wasm.strict, so a trap or a hand-off fails rather than falling back. It then times the TypeScript against the
// module (best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/lispCommandsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  arcWithRadius,
  arcWithRadiusTs,
  distToSegment,
  distToSegmentTs,
  distsToSegments,
  distsToSegmentsTs,
  sideOf,
  sideOfTs,
  sweepCcw,
  sweepCcwTs,
  trimLine,
  trimLineTs,
  type V3,
} from "./lispCommands.ts";
import {
  mainArcWithRadius,
  mainDistToSegment,
  mainSideOf,
  mainSweepCcw,
  mainTrimLine,
} from "./lispCommandsMain.ref.ts";

let failures = 0;
let checks = 0;
function check(ok: boolean, what: string): void {
  checks++;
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
let handOffs = 0;
let strictOn = true;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 2800 && op <= 2805) {
    moduleCalls++;
    if (strictOn) return wasm.strict(op, input);
    const r = realCall(op, input);
    if (r === NO_WASM) handOffs++;
    return r;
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

const rng = prng(20261220);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T;
/** A made-up coordinate: ordinary, huge or tiny, or repeated from a list of values that make ties. */
function coord(scale: number): number {
  const k = rng();
  if (k < 0.08) return pick([0, -0, 1, -1, 0.5]);
  if (k < 0.12) return between(-1, 1) * 1e12;
  if (k < 0.16) return between(-1, 1) * 1e-12;
  return between(-1, 1) * scale;
}
const p3 = (scale: number): V3 => [coord(scale), coord(scale), coord(scale)];
const p2 = (scale: number): number[] => [coord(scale), coord(scale)];
const v3 = (a: readonly number[]): V3 => [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0];

/** What a call gives: its value, or the error it throws. */
function outcome(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { threw: (e as Error).name, message: (e as Error).message };
  }
}

/** Two results agree to the bit: numbers by Object.is (so -0 and NaN count), arrays and objects element by element. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

const N = 1500;
let sideCases = 0;
let distCases = 0;
let sweepCases = 0;
let arcCases = 0;
let trimCases = 0;

for (let i = 0; i < N; i++) {
  const scale = pick([1, 1e6, 1e-6, 1e9]);
  // sideOf and distToSegment: a segment that may be zero length, and a point
  const a = p2(scale);
  const b = rng() < 0.1 ? [...a] : p2(scale);
  const q = rng() < 0.15 ? [a[0] ?? 0, a[1] ?? 0] : p2(scale);
  const tsSide = outcome(() => sideOfTs(a, b, q));
  const side = outcome(() => sideOf(a, b, q));
  check(same(tsSide, side), `sideOf case ${i}`);
  check(same(tsSide, mainSideOf(a, b, q)), `sideOf vs main ${i}`);
  const tsDist = outcome(() => distToSegmentTs(q, a, b));
  const dist = outcome(() => distToSegment(q, a, b));
  check(same(tsDist, dist), `distToSegment case ${i}`);
  check(same(tsDist, mainDistToSegment(q, a, b)), `distToSegment vs main ${i}`);
  sideCases++;
  distCases++;

  // sweepCcw and arcWithRadius: a centre and two points; the radius may be too small, exact or large
  const c = p3(scale);
  const s = rng() < 0.05 ? v3(c) : p3(scale);
  const e = rng() < 0.05 ? v3(s) : p3(scale);
  const sw = outcome(() => sweepCcwTs(c, s, e));
  check(same(sw, sweepCcw(c, s, e)), `sweepCcw case ${i}`);
  check(same(sw, mainSweepCcw(c, s, e)), `sweepCcw vs main ${i}`);
  sweepCases++;
  const h = Math.hypot((s[0] ?? 0) - (e[0] ?? 0), (s[1] ?? 0) - (e[1] ?? 0)) / 2;
  const r = pick([h, h * 1.0000000001, h * 0.5, between(0, 2) * scale, 0, -1]);
  const tsArc = outcome(() => arcWithRadiusTs(s, e, r));
  const arc = outcome(() => arcWithRadius(s, e, r));
  check(same(tsArc, arc), `arcWithRadius case ${i}`);
  check(same(tsArc, outcome(() => mainArcWithRadius(s, e, r))), `arcWithRadius vs main ${i}`);
  arcCases++;

  // trimLine: a line, the cut point (on the line or not), and the pick point; a zero-length line is included
  const la = p3(scale);
  const lb = rng() < 0.05 ? v3(la) : p3(scale);
  const t = rng() < 0.3 ? [la[0] + (lb[0] - la[0]) * rng(), la[1] + (lb[1] - la[1]) * rng(), la[2]] as V3 : p3(scale);
  const pk = rng() < 0.1 ? v3(t) : p3(scale);
  const tsTrim = outcome(() => trimLineTs(la, lb, t, pk));
  const trim = outcome(() => trimLine(la, lb, t, pk));
  check(same(tsTrim, trim), `trimLine case ${i}`);
  check(same(tsTrim, outcome(() => mainTrimLine({ a: la, b: lb }, t, pk))), `trimLine vs main ${i}`);
  trimCases++;
}

// The batch form: one point against many segments, the same as one call each.
for (let i = 0; i < 60; i++) {
  const segs = Array.from({ length: 1 + Math.floor(rng() * 40) }, () => [...p2(pick([1, 1e6]) ), ...p2(pick([1, 1e6]))]);
  const q = p2(pick([1, 1e6]));
  const batch = distsToSegments(q, segs);
  const each = segs.map((s) => distToSegmentTs(q, [s[0] ?? 0, s[1] ?? 0], [s[2] ?? 0, s[3] ?? 0]));
  check(same(batch, each) && same(batch, distsToSegmentsTs(q, segs)), `distsToSegments batch ${i}`);
}

// Non-finite input: the module hands it to the TypeScript, which gives the same answer.
const nanCases: [string, () => unknown, () => unknown][] = [
  ["sideOf NaN", () => sideOfTs([NaN, 0], [1, 0], [0, 1]), () => sideOf([NaN, 0], [1, 0], [0, 1])],
  ["distToSegment Infinity", () => distToSegmentTs([Infinity, 0], [0, 0], [1, 0]), () => distToSegment([Infinity, 0], [0, 0], [1, 0])],
  ["sweepCcw NaN", () => sweepCcwTs([0, 0], [NaN, 1], [1, 0]), () => sweepCcw([0, 0], [NaN, 1], [1, 0])],
  ["arcWithRadius NaN", () => arcWithRadiusTs([0, 0, 0], [NaN, 1, 0], 1), () => arcWithRadius([0, 0, 0], [NaN, 1, 0], 1)],
  ["trimLine NaN", () => trimLineTs([0, 0, 0], [1, 0, 0], [NaN, 0, 0], [0.5, 0, 0]), () => trimLine([0, 0, 0], [1, 0, 0], [NaN, 0, 0], [0.5, 0, 0])],
];
for (const [what, ts, routed] of nanCases) {
  strictOn = false;
  const got = outcome(routed);
  strictOn = true;
  check(same(outcome(ts), got), `non-finite ${what}`);
  checks++;
}
check(handOffs >= 4, `non-finite input is handed to the TypeScript (${handOffs} hand-offs)`);

// Timing: the TypeScript against the module, one batch of 2000 segments and 20000 side tests (best of three, warm).
const segs = Array.from({ length: 2000 }, () => [...p2(1000), ...p2(1000)]);
const q0 = p2(1000);
const time = (f: () => unknown): number => {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
};
const tsBatch = time(() => distsToSegmentsTs(q0, segs));
const wasmBatch = time(() => distsToSegments(q0, segs));
const sideSamples = Array.from({ length: 20000 }, () => [p2(1000), p2(1000), p2(1000)] as const);
const tsSides = time(() => sideSamples.forEach(([a, b, p]) => sideOfTs(a, b, p)));
const wasmSides = time(() => sideSamples.forEach(([a, b, p]) => sideOf(a, b, p)));
console.log(`timing (best of 3): distsToSegments x2000  TS ${tsBatch.toFixed(3)} ms  module ${wasmBatch.toFixed(3)} ms`);
console.log(`timing (best of 3): sideOf x20000  TS ${tsSides.toFixed(3)} ms  module ${wasmSides.toFixed(3)} ms`);

console.log(`cases: side ${sideCases}, distance ${distCases}, sweep ${sweepCases}, arc ${arcCases}, trim ${trimCases}; module calls ${moduleCalls}`);
console.log(`${checks} checks, ${failures} failures`);
if (failures > 0) process.exit(1);
