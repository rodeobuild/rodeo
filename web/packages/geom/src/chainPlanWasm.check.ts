// Checks geom.wasm (rust/src/chain.rs, module 9, ops 902 chainPlan and 903 chainPath) against the TypeScript bodies of
// the Chain Extrude's path and plan (chainExtrudeShapes.ts: chainPathTs, chainPlanTs). Seeded made-up input: paths of
// 0 to 9 corners, open and closed, flipped and not, with repeats, near-repeats, a closing point that repeats the first,
// collinear runs, a doubling back, NaN; plans over sections of 0 to 4 repeating shapes and a continuous one (locus or
// not), with ribs centred, at the corners, both or neither, thicknesses and spacings from none to zero and negative. Each
// path and plan is compared to the bit (Object.is), and each error string by value. The routed calls run strictly, so
// every case must reach the module. Then times the TypeScript and the module on a 2,000-corner closed path with ribs.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/chainPlanWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { chainPath, chainPathTs, chainPlan, chainPlanTs, chainSections, type ChainOptions, type ChainPath, type ChainProfile } from "./chainExtrudeShapes.ts";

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
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if ((op === 902 || op === 903) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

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
const rnd = prng(20261225);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "string" || typeof b === "string") return a === b;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return Object.is(a, b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function randomPoints(): Pt[] {
  const n = pick([0, 1, 2, 2, 3, 3, 4, 5, 6, 9]);
  const kind = pick(["random", "random", "square", "collinear", "repeats", "doubling", "nan"]);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (kind === "square") pts.push(pick([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]));
    else if (kind === "collinear") pts.push({ x: i * 7, y: 3 });
    else if (kind === "repeats") pts.push(pts.length && rnd() < 0.4 ? { ...(pts[pts.length - 1] as Pt) } : { x: range(-50, 50), y: range(-50, 50) });
    else if (kind === "doubling") pts.push(i === 2 ? { x: 0, y: 0 } : { x: range(-30, 30), y: range(-30, 30) });
    else if (kind === "nan") pts.push({ x: i === 1 ? NaN : range(-50, 50), y: range(-50, 50) });
    else pts.push({ x: range(-50, 50), y: range(-50, 50) });
  }
  if (rnd() < 0.2 && pts.length > 1) pts.push({ x: pts[0]!.x + 1e-9, y: pts[0]!.y });
  return pts;
}

function randomProfile(): ChainProfile {
  const shape = (): Pt[] => {
    const n = int(1, 6);
    const out: Pt[] = [];
    for (let i = 0; i < n; i++) out.push({ x: range(0, 40), y: range(-20, 20) });
    return out;
  };
  const repeating: Pt[][] = [];
  const reps = pick([0, 1, 2, 4]);
  for (let i = 0; i < reps; i++) repeating.push(shape());
  return {
    continuous: shape(),
    repeating,
    locus: pick([null, null, { x: range(-30, 30), y: range(-30, 30) }]),
  };
}

function randomOptions(): ChainOptions {
  return {
    flip: rnd() < 0.5,
    centerRibs: rnd() < 0.5,
    cornerRibs: rnd() < 0.5,
    datum: pick(["top", "bottom"]) as "top" | "bottom",
    thickness: pick([range(0.5, 6), 2, 0, -1, NaN]),
    spacing: pick([range(5, 40), 10, -3]), // no zero spacing: the ribs would never stop (as the TypeScript has it)
    elevation: pick([range(0, 3000), 0, 900]),
  };
}

let pathCases = 0;
let pathErrors = 0;
let planCases = 0;
for (let c = 0; c < 6000; c++) {
  const points = randomPoints();
  const closed = rnd() < 0.5;
  const flip = rnd() < 0.5;
  const beforePath = calls(903);
  const gotPath = chainPath(points, closed, flip);
  const wantPath = chainPathTs(points, closed, flip);
  check(calls(903) === beforePath + 1, `path case ${c} reaches the module`);
  check(sameValue(gotPath, wantPath), `path case ${c} (closed ${closed}, flip ${flip}): module ${JSON.stringify(gotPath)}, TypeScript ${JSON.stringify(wantPath)}`);
  if (typeof wantPath === "string") pathErrors++;
  pathCases++;

  if (typeof wantPath !== "string") {
    const profile = randomProfile();
    const o = randomOptions();
    const sections = chainSections(profile, o.datum);
    const beforePlan = calls(902);
    const gotPlan = chainPlan(wantPath as ChainPath, sections, o);
    const wantPlan = chainPlanTs(wantPath as ChainPath, sections, o);
    check(calls(902) === beforePlan + 1, `plan case ${c} reaches the module`);
    check(sameValue(gotPlan, wantPlan), `plan case ${c}: module and TypeScript differ (lines ${gotPlan.lines.length}, ribs ${gotPlan.ribs.length})`);
    planCases++;
  }
}
console.log(`path: ${pathCases} paths compared (${pathErrors} refused with the same reason); plan: ${planCases} plans compared`);

// timing: a 2,000-corner closed path with its ribs
const ring: Pt[] = [];
for (let i = 0; i < 2000; i++) {
  const t = (i / 2000) * 2 * Math.PI;
  ring.push({ x: 500 * Math.cos(t), y: 500 * Math.sin(t) });
}
const bigPath = chainPathTs(ring, true, false) as ChainPath;
const bigSections = chainSections({ continuous: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }], repeating: [[{ x: 1, y: 0 }, { x: 2, y: 1 }]], locus: null }, "top");
const bigOptions: ChainOptions = { flip: false, centerRibs: true, cornerRibs: true, datum: "top", thickness: 2, spacing: 20, elevation: 0 };
function time(f: () => unknown): number {
  for (let i = 0; i < 5; i++) f();
  const runs: number[] = [];
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) f();
    runs.push((performance.now() - t0) / 5);
  }
  return Math.min(...runs);
}
console.log(
  `timing, warm, best of five (ms): path 2,000 corners TS ${time(() => chainPathTs(ring, true, false)).toFixed(3)}, module ${time(() => chainPath(ring, true, false)).toFixed(3)}; plan 2,000 corners with ribs TS ${time(() => chainPlanTs(bigPath, bigSections, bigOptions)).toFixed(3)}, module ${time(() => chainPlan(bigPath, bigSections, bigOptions)).toFixed(3)}`,
);

check(failures === 0, "chain path and plan: no differences");
console.log(failures === 0 ? "chainPlanWasm: 0 differences" : `chainPlanWasm: ${failures} differences`);
if (failures > 0) process.exitCode = 1;
