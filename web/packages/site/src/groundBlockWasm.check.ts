// Checks site.wasm's ground block grass blades (module 27, op 2705, ../rust/src/ground_study.rs) against the TypeScript it
// replaces (groundBlock.ts's grassBladesTs): seeded made-up blocks of 0.5 to 120 metres a side (sizes that give fewer than
// 30 blades and more than 240 both come up), scales from 0.05 to 60. Each case must be answered by the module (wasm.strict
// does not hand it back) and match the TypeScript blade for blade, every number (Object.is). The routed grassBlades must
// match too, and a typical block (20 by 12 metres at scale 3, the blades of a grass top) is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/groundBlockWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { COS30, grassBlades, grassBladesTs } from "./groundBlock.ts";

let failures = 0;
let cases = 0;
let compared = 0;
let handed = 0;
let clamped = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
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

function same(got: Float64Array, want: Float64Array): string | null {
  if (got.length !== want.length) return `length ${got.length} against ${want.length}`;
  for (let k = 0; k < want.length; k++) {
    if (!Object.is(got[k], want[k])) return `number ${k}: ${got[k]} against ${want[k]}`;
  }
  return null;
}

check(COS30 === Math.cos(Math.PI / 6), "COS30 is Math.cos(pi / 6)");

for (let c = 0; c < 1500; c++) {
  // a third of the blocks are small (fewer than 30 blades), a third big (more than 240), the rest in between
  const pick = rand();
  const width = pick < 0.33 ? between(0.5, 2) : pick < 0.66 ? between(20, 120) : between(0.5, 120);
  const breadth = pick < 0.33 ? between(0.5, 2) : pick < 0.66 ? between(20, 120) : between(0.5, 120);
  const s = between(0.05, 60);
  const want = grassBladesTs(width, breadth, s);
  const n = want.length / 4;
  if (n === 30 || n === 240) clamped++;
  let got: Float64Array;
  try {
    got = wasm.strict(2705, [width, breadth, s, COS30]) as Float64Array;
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const diff = same(got, want);
  check(diff === null, `case ${c}: ${width} by ${breadth} at ${s}: ${diff}`);
  check(diff === null ? same(grassBlades(width, breadth, s), want) === null : true, `case ${c}: routed grassBlades`);
  compared += want.length;
  cases++;
}
check(handed === 0, `no valid case handed back (${handed})`);
check(clamped >= 20, `blocks at the 30 and 240 limits were compared (${clamped})`);
check(compared >= 1000, `at least 1,000 values compared (${compared})`);

// a typical block: 20 by 12 metres at scale 3, both ways, the best of several warm runs
{
  const reps = 500;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) grassBladesTs(20, 12, 3);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) grassBlades(20, 12, 3);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a block of 20 by 12 metres at scale 3 (${grassBladesTs(20, 12, 3).length / 4} blades): TypeScript ${tsBest.toFixed(4)} ms, module ${modBest.toFixed(4)} ms`);
}

console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} valid compared, ${handed} handed back, ${clamped} at a blade limit)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
