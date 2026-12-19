// Checks site.wasm's tide forces sea outline (module 27, op 2708, ../rust/src/sea_outline.rs) against the TypeScript it
// replaces (seaOutline.ts's seaOutlineTs): seeded made-up pulls (the moon's and the sun's, from tiny to large, one of them
// sometimes zero), phase angles from -360 to 720 degrees, and picture sizes from 0.5 to 200. Each case must be answered by
// the module (wasm.strict does not hand it back) and match the TypeScript at all 72 points, x and y (Object.is). The routed
// entry point must give the same answers. A typical picture (one call, 72 points) is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/seaOutlineWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { seaOutline, seaOutlineTs, SEA_POINTS } from "./seaOutline.ts";

let failures = 0;
let cases = 0;
let compared = 0;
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
const rand = prng(20261220);

/** The pulls in metres, sometimes one of them zero, from tiny to large. */
function pull(): number {
  if (rand() < 0.03) return 0;
  if (rand() < 0.2) return rand() * 0.01;
  return rand() * (rand() < 0.5 ? 1 : 6);
}

for (let c = 0; c < 1200; c++) {
  const M = pull();
  const S = pull();
  const a = rand() < 0.2 ? Math.round(rand() * 6) * 60 : rand() * 1080 - 360;
  const size = 0.5 + rand() * 199.5;
  cases++;
  const got = wasm.strict(2708, [M, S, a, size]) as Float64Array;
  const want = seaOutlineTs(M, S, a, size);
  let same = got instanceof Float64Array && got.length === 2 * want.length && want.length === SEA_POINTS;
  if (same) {
    for (let i = 0; i < want.length; i++) {
      if (!Object.is(got[2 * i], want[i].x) || !Object.is(got[2 * i + 1], want[i].y)) {
        same = false;
        break;
      }
    }
  }
  check(same, `seaOutline case ${c} (M ${M}, S ${S}, a ${a}, size ${size})`);
  const routed = seaOutline(M, S, a, size);
  let sameRouted = routed.length === want.length;
  for (let i = 0; sameRouted && i < want.length; i++) sameRouted = Object.is(routed[i].x, want[i].x) && Object.is(routed[i].y, want[i].y);
  check(sameRouted, `seaOutline routed case ${c}`);
  compared += 2 * SEA_POINTS;
}

// a typical picture: a pair of pulls at a mid angle, a size of 180
{
  const M = 0.536;
  const S = 0.246;
  const reps = 2000;
  const time = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      for (let i = 0; i < reps; i++) f();
      best = Math.min(best, (performance.now() - t0) / reps);
    }
    return best;
  };
  const tsMs = time(() => seaOutlineTs(M, S, 37, 180));
  const modMs = time(() => seaOutline(M, S, 37, 180));
  console.log(`timing, one picture (72 points): TypeScript ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us`);
}

console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} valid compared)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
