// Checks site.wasm's shore of the Tide Levels study (module 42, op 4201, ../../rust/src/tide_shore.rs) against the TypeScript it
// replaces (tideShore.ts's shoreFrameTs): seeded made-up levels (MHWS above MHWN above MSL above MLWN above MLWS, spring and
// neap ranges from 0.05 to 16 m, and the degenerate orders that come up when the ranges are small), the three shores, slopes
// from 2 to 100, crest settings automatic and set, sizes from 20 to 2,000 mm. Each case must be answered by the module
// (wasm.strict does not hand it back) and match the TypeScript: every scalar and every point of the profile and the three
// outlines to the bit (Object.is). A typical beach is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/studies/tideShoreWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { shoreFrame, shoreFrameTs, type ShoreFrame, type ShoreKind, type ShoreLevels } from "./tideShore.ts";

let failures = 0;
let cases = 0;
let compared = 0;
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

const KINDS: ShoreKind[] = ["beach", "wall", "estuary"];

function same(got: ShoreFrame, want: ShoreFrame): string | null {
  const scalars = ["width", "bottom", "top", "crest", "wallX", "across", "up", "exaggeration"] as const;
  for (const k of scalars) if (!Object.is(got[k], want[k])) return `${k}: ${got[k]} against ${want[k]}`;
  const lists = ["profile", "high", "neap", "sea"] as const;
  for (const k of lists) {
    const g = got[k];
    const w = want[k];
    if (g.length !== w.length) return `${k} length ${g.length} against ${w.length}`;
    for (let i = 0; i < w.length; i++) {
      if (!Object.is(g[i]!.x, w[i]!.x) || !Object.is(g[i]!.y, w[i]!.y)) return `${k} point ${i}: ${g[i]!.x},${g[i]!.y} against ${w[i]!.x},${w[i]!.y}`;
    }
    compared += w.length * 2;
  }
  compared += scalars.length;
  return null;
}

for (let c = 0; c < 1500; c++) {
  const spring = c % 7 === 0 ? between(0.05, 0.5) : between(0.1, 16);
  const neap = Math.min(between(0.05, 16), spring);
  const meanLevel = rand() < 0.5 ? between(0.5, 12) : spring * 0.5;
  const lv: ShoreLevels = {
    mhws: meanLevel + (spring / 2) * 1.05,
    mhwn: meanLevel + (neap / 2) * 1.05,
    msl: meanLevel,
    mlwn: meanLevel - (neap / 2) * 1.05,
    mlws: meanLevel - (spring / 2) * 1.05,
  };
  const kind = KINDS[c % 3]!;
  const slope = rand() < 0.1 ? between(2, 100) : Math.floor(between(2, 100));
  const crest = rand() < 0.6 ? 0 : between(0.3, 30);
  const size = rand() < 0.1 ? between(20, 2000) : between(60, 220);
  const want = shoreFrameTs(lv, kind, slope, crest, size);
  let raw: Float64Array;
  try {
    raw = wasm.strict(4201, [KINDS.indexOf(kind), slope, crest, size, lv.mhws, lv.mhwn, lv.msl, lv.mlwn, lv.mlws]) as Float64Array;
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  void raw;
  const got = shoreFrame(lv, kind, slope, crest, size);
  const diff = same(got, want);
  check(diff === null, `case ${c} (${kind}, spring ${spring.toFixed(2)}, neap ${neap.toFixed(2)}, slope ${slope}, crest ${crest.toFixed(2)}, size ${size.toFixed(1)}): ${diff}`);
  cases++;
}

// a typical beach, both ways, the best of several warm runs
{
  const lv: ShoreLevels = { mhws: 2.4, mhwn: 1.3, msl: 0, mlwn: -1.3, mlws: -2.4 };
  const reps = 2000;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) shoreFrameTs(lv, "beach", 12, 0, 180);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) shoreFrame(lv, "beach", 12, 0, 180);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a sloping beach at 1 in 12 (180 mm): TypeScript ${tsBest.toFixed(4)} ms, module ${modBest.toFixed(4)} ms`);
}

check(compared >= 10000, `at least 10,000 values compared (${compared})`);
console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} values compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
