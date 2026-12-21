// Checks site.wasm's model measure of the Shadow Plan (module 45, op 4502, ../../rust/src/shadow_plan.rs) against the TypeScript
// it replaces (shadowPlan.ts's measureTs): seeded made-up models of 0 to 8 solids, each of 0 to 400 triangles (some with a
// corner not a number, some with a corner at infinity), levels from minus 5 to 40 metres, least from 0 to 1 metre. Each case
// must be answered by the module (wasm.strict does not hand it back) and match the TypeScript to the bit (Object.is): the box,
// its four numbers, the top and the peak, and the absence of either. A large model (300,000 triangles) is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/studies/shadowMeasureWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { measureOf, measureTs, type Measure, type MeasureSolid } from "./shadowPlan.ts";

let failures = 0;
let cases = 0;
let compared = 0;
let withBox = 0;
let withPeak = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rand = prng(20261222);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

/** A made-up model: solids of random triangles, sometimes with corners that are not numbers or are infinite. */
function model(): MeasureSolid[] {
  const solids: MeasureSolid[] = [];
  const n = Math.floor(rand() * 9);
  for (let s = 0; s < n; s++) {
    const tris = Math.floor(rand() * 400);
    const t = new Float64Array(tris * 9);
    for (let i = 0; i < t.length; i++) t[i] = between(-60, 60);
    for (let i = 2; i < t.length; i += 3) if (rand() < 0.5) t[i] = between(-5, 40);
    if (rand() < 0.1 && t.length) t[Math.floor(rand() * t.length)] = Number.NaN;
    if (rand() < 0.1 && t.length) t[Math.floor(rand() * t.length)] = Number.POSITIVE_INFINITY;
    solids.push({ triangles: t });
  }
  return solids;
}

function same(a: Measure, b: Measure): boolean {
  const boxOf = (m: Measure) => (m.box ? [m.box.x0, m.box.y0, m.box.x1, m.box.y1] : null);
  const ba = boxOf(a);
  const bb = boxOf(b);
  if ((ba === null) !== (bb === null)) return false;
  if (ba && bb && !ba.every((v, i) => Object.is(v, bb[i]))) return false;
  if (!Object.is(a.top, b.top)) return false;
  if ((a.peak === null) !== (b.peak === null)) return false;
  return !a.peak || (a.peak.every((v, i) => Object.is(v, b.peak![i])));
}

for (let i = 0; i < 1500; i++) {
  const solids = model();
  const level = between(-5, 40);
  const least = rand() < 0.5 ? 0 : between(0, 1);
  const want = measureTs(solids, level, least);
  let got: Measure;
  try {
    got = measureOf(solids, level, least);
  } catch (e) {
    check(false, `measure case ${i} handed back a valid input: ${(e as Error).message.slice(0, 120)}`);
    continue;
  }
  cases++;
  compared++;
  if (want.box) withBox++;
  if (want.peak) withPeak++;
  check(same(got, want), `measure case ${i}: module ${JSON.stringify(got)} against ${JSON.stringify(want)}`);
}
check(compared >= 1000, `at least 1000 cases compared (${compared})`);

// the routed call through the module, strict (a hand-back throws), on the same model: the answer is the module's own
const big = [{ triangles: Float64Array.from({ length: 300000 * 9 }, (_, i) => (i % 9 === 2 ? 30 * Math.sin(i) : 80 * Math.cos(i))) }];
const tsBig = measureTs(big, 2, 0.1);
let modBig: Measure | null = null;
try {
  modBig = measureOf(big, 2, 0.1);
} catch (e) {
  check(false, `large model handed back: ${(e as Error).message.slice(0, 120)}`);
}
check(modBig !== null && same(modBig, tsBig), "a large model (300,000 triangles) matches");

// timing, both ways, on the large model
function timed(label: string, fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let k = 0; k < reps; k++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${best.toFixed(3)} ms`);
  return best;
}
const tsT = timed("measure 300,000 triangles, TypeScript", () => measureTs(big, 2, 0.1), 5);
const modT = timed("measure 300,000 triangles, module", () => measureOf(big, 2, 0.1), 5);
console.log(`times: measure ${(tsT / modT).toFixed(2)}x (TypeScript over module)`);

console.log(`${cases} cases, ${withBox} with a box, ${withPeak} with a peak, ${compared} compared, ${handed} handed back`);
console.log(failures === 0 ? "all checks passed" : `${failures} FAILED`);
if (failures > 0) process.exit(1);
