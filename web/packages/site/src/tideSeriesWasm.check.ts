// Checks site.wasm's tide chart series (module 27, ops 2706 and 2707, ../rust/src/tide_series.rs) against the TypeScript
// it replaces (tideSeries.ts's heightRangeTs and curveXYTs): seeded made-up heights (1 to 400 samples, a mean and a spring
// range, the heights spread, some outliers, some signed zeros) and made-up plots (the paper box and the values it shows,
// some reversed, some with a zero span). Each case must be answered by the module (wasm.strict does not hand it back) and
// match the TypeScript: the range's min and max, and every x and y (Object.is, so NaN and -0 count). The routed entry
// points must give the same answers. A typical diagram (a year of samples at 45 minutes, 11,681 of them) is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/tideSeriesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { curveXY, curveXYTs, heightRange, heightRangeTs, type SeriesPlot } from "./tideSeries.ts";

let failures = 0;
let cases = 0;
let compared = 0;
const handed = 0;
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
const rand = prng(20261219);
const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));

/** Made-up sample heights: a mean, a spring range, the heights spread about the mean, some outliers, some signed zeros. */
function heightsCase(n: number): { mean: number; spring: number; heights: Float64Array } {
  const mean = rand() < 0.1 ? 0 : rand() * 4 - 2;
  const spring = rand() < 0.05 ? 0 : rand() * 6;
  const heights = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const r = rand();
    if (r < 0.02) heights[k] = -0;
    else if (r < 0.04) heights[k] = rand() * 40 - 20;
    else heights[k] = mean + (rand() * 2 - 1) * spring * 1.3;
  }
  return { mean, spring, heights };
}

/** A made-up plot: the paper box, and the values it shows (some reversed, some with a zero span on one axis). */
function plotCase(): SeriesPlot {
  const x0 = rand() < 0.5 ? 0 : rand() * 30;
  const x1 = rand() < 0.05 ? x0 : x0 + 1 + rand() * 900;
  const xMin = rand() < 0.7 ? 0 : rand() * 10 - 5;
  const xMax = rand() < 0.03 ? xMin : xMin + 1 + rand() * 400;
  const y0 = rand() < 0.5 ? 0 : rand() * 30;
  const y1 = rand() < 0.5 ? y0 + 1 + rand() * 300 : y0 - rand() * 300;
  const yMin = rand() < 0.6 ? -2 : rand() * 8 - 4;
  const yMax = rand() < 0.03 ? yMin : yMin + 0.5 + rand() * 9;
  return { x0, x1, xMin, xMax, y0, y1, yMin, yMax };
}

const sameList = (a: Float64Array, b: Float64Array): boolean => {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) if (!Object.is(a[k], b[k])) return false;
  return true;
};

// heightRange: the module's answer against the TypeScript, and the routed entry point
for (let c = 0; c < 1200; c++) {
  const { mean, spring, heights } = heightsCase(int(0, 400));
  cases++;
  const got = wasm.strict(2706, [mean, spring, heights]) as { min: number; max: number };
  const want = heightRangeTs(mean, spring, heights);
  check(Object.is(got.min, want.min) && Object.is(got.max, want.max), `heightRange case ${c} (n ${heights.length})`);
  const routed = heightRange(mean, spring, heights);
  check(Object.is(routed.min, want.min) && Object.is(routed.max, want.max), `heightRange routed case ${c}`);
  compared += 2;
}

// curveXY: the module's points against the TypeScript, and the routed entry point
for (let c = 0; c < 1200; c++) {
  const n = int(1, 150);
  const { heights } = heightsCase(n);
  const days = new Float64Array(n);
  for (let k = 0; k < n; k++) days[k] = rand() * 400;
  const p = plotCase();
  cases++;
  const got = wasm.strict(2707, [days, heights, p.x0, p.x1, p.xMin, p.xMax, p.y0, p.y1, p.yMin, p.yMax]) as Float64Array;
  const want = curveXYTs(days, heights, p);
  check(got instanceof Float64Array && got.length === 2 * n && sameList(got, want), `curveXY case ${c} (n ${n})`);
  check(sameList(curveXY(days, heights, p), want), `curveXY routed case ${c}`);
  compared += 2 * n;
}

// the typical diagram: a year at 45 minutes, 11,681 samples, one plot
{
  const n = 11_681;
  const { mean, spring, heights } = heightsCase(n);
  const days = new Float64Array(n);
  for (let k = 0; k < n; k++) days[k] = (k * 45 * 60_000) / 86_400_000;
  const p: SeriesPlot = { x0: 0, x1: 170, xMin: 0, xMax: 365, y0: 0, y1: 70, yMin: mean - 3, yMax: mean + 3 };
  const reps = 20;
  const time = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      for (let i = 0; i < reps; i++) f();
      best = Math.min(best, (performance.now() - t0) / reps);
    }
    return best;
  };
  const tsRange = time(() => heightRangeTs(mean, spring, heights));
  const modRange = time(() => heightRange(mean, spring, heights));
  const tsCurve = time(() => curveXYTs(days, heights, p));
  const modCurve = time(() => curveXY(days, heights, p));
  console.log(`timing, ${n} samples: range TypeScript ${tsRange.toFixed(3)} ms, module ${modRange.toFixed(3)} ms; points TypeScript ${tsCurve.toFixed(3)} ms, module ${modCurve.toFixed(3)} ms`);
}

console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} valid compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
