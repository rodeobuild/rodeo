// Checks the climate chart's frame (studies/climateChart.ts) under Node: site.wasm's module 32 (op 3201, ../../rust/src/climate_chart.rs)
// against the TypeScript body climateFrameTs and against main's code frozen in climateChartMain.ref.ts, the same values to the bit.
// Inputs: the seven example places with and without the sunshine and at three widths (zero included), seeded made-up years
// (twelve months, now and then fewer, more or no sunshine; zero, negative and non-finite figures; wet and dry years), and the
// degenerate cases: no months, every rain zero, a NaN high, equal lows, no sunshine list when it is shown, a sunshine list of
// the wrong length, and a very wet year (the rain scale's tens above the table). Series that are not twelve months are handed
// back by the module and answered by the TypeScript body. Each pass runs twice: with the module in use (its answers also asked
// of wasm.strict where it answers), then with it off. Run from web/:
//   npx tsx packages/site/src/studies/climateChartWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { climateFrame, climateFrameTs, decodeClimate, type ClimateFrame, type ClimateSeries } from "./climateChart.ts";
import { EXAMPLES_MAIN, climateMain, type ClimateMain } from "./climateChartMain.ref.ts";

let failures = 0;
let comparisons = 0;
let answered = 0;
function check(ok: boolean, what: string): void {
  comparisons++;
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

const NON_FINITE = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

/** A seeded figure in [lo, hi]; now and then zero or a non-finite value, so the edge cases recur. */
function num(rnd: () => number, lo: number, hi: number, degenerate = 0.02): number {
  const d = rnd();
  if (d < degenerate / 2) return 0;
  if (d < degenerate) return NON_FINITE[Math.floor(rnd() * 3)]!;
  return lo + (hi - lo) * rnd();
}

const same = (a: number, b: number): boolean => Object.is(a, b);
const sameNums = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((x, i) => same(x, b[i]!));
const samePts = (a: readonly { x: number; y: number }[], b: readonly { x: number; y: number }[]): boolean =>
  a.length === b.length && a.every((p, i) => same(p.x, b[i]!.x) && same(p.y, b[i]!.y));

/** The first way a frame differs from main's, or null when none. */
function differs(got: ClimateFrame | ClimateMain, want: ClimateMain): string | null {
  if (!same(got.tempScale.min, want.tempScale.min) || !same(got.tempScale.max, want.tempScale.max) || !same(got.tempScale.step, want.tempScale.step)) return "tempScale";
  if (!same(got.rainScale.top, want.rainScale.top) || !same(got.rainScale.step, want.rainScale.step)) return "rainScale";
  if (!samePts(got.highPts, want.highPts)) return "highPts";
  if (!samePts(got.lowPts, want.lowPts)) return "lowPts";
  if (!samePts(got.meanPts, want.meanPts)) return "meanPts";
  if (!sameNums(got.rainHeights, want.rainHeights)) return "rainHeights";
  if ((got.sunHeights === null) !== (want.sunHeights === null)) return "sunHeights presence";
  if (got.sunHeights && want.sunHeights && !sameNums(got.sunHeights, want.sunHeights)) return "sunHeights";
  return null;
}

type Case = { series: ClimateSeries; W: number; H: number; showSun: boolean; label: string };
const inputs: Case[] = [];
for (const [k, ex] of EXAMPLES_MAIN.entries()) {
  for (const W of [0, 60, 320]) {
    for (const showSun of [true, false]) {
      inputs.push({ series: { highs: ex.highs, lows: ex.lows, rain: ex.rain, sun: ex.sun }, W, H: W * 0.5, showSun, label: `example ${k} width ${W} sun ${showSun}` });
    }
  }
}
const rnd = prng(20261221);
for (let i = 0; i < 300; i++) {
  const months = rnd() < 0.08 ? [5, 13, 0][Math.floor(rnd() * 3)]! : 12;
  const highs = Array.from({ length: months }, () => num(rnd, -30, 40));
  const lows = Array.from({ length: months }, (_, j) => (rnd() < 0.1 ? highs[j]! + num(rnd, 0, 5) : highs[j]! - num(rnd, 0, 20)));
  const rain = Array.from({ length: months }, () => (rnd() < 0.15 ? 0 : num(rnd, 0, 400)));
  const pick = rnd();
  const sun = pick < 0.25 ? null : pick < 0.9 ? Array.from({ length: months }, () => num(rnd, 0, 400)) : [];
  inputs.push({ series: { highs, lows, rain, sun }, W: num(rnd, 0, 320, 0.02), H: num(rnd, 0, 160, 0.02), showSun: rnd() < 0.7, label: `seeded ${i}` });
}
const twelve = (x: number): number[] => Array.from({ length: 12 }, () => x);
const degenerate: Case[] = [
  { series: { highs: [], lows: [], rain: [], sun: null }, W: 100, H: 50, showSun: true, label: "no months" },
  { series: { highs: twelve(10), lows: twelve(2), rain: twelve(0), sun: twelve(0) }, W: 100, H: 50, showSun: true, label: "every rain and sun zero" },
  { series: { highs: [Number.NaN, ...twelve(10).slice(1)], lows: twelve(2), rain: twelve(30), sun: twelve(100) }, W: 100, H: 50, showSun: true, label: "a NaN high" },
  { series: { highs: twelve(15), lows: twelve(15), rain: twelve(30), sun: twelve(100) }, W: 100, H: 50, showSun: true, label: "equal highs and lows" },
  { series: { highs: twelve(15), lows: twelve(5), rain: twelve(30), sun: null }, W: 100, H: 50, showSun: true, label: "no sunshine list" },
  { series: { highs: twelve(15), lows: twelve(5), rain: twelve(30), sun: [1, 2, 3] }, W: 100, H: 50, showSun: true, label: "a sunshine list of three" },
  { series: { highs: twelve(15), lows: twelve(5), rain: twelve(30), sun: [] }, W: 100, H: 50, showSun: true, label: "an empty sunshine list" },
  { series: { highs: twelve(15), lows: twelve(5), rain: twelve(5000), sun: twelve(9000) }, W: 100, H: 50, showSun: true, label: "a very wet and sunny year" },
  { series: { highs: twelve(15), lows: twelve(5), rain: twelve(-4), sun: twelve(-4) }, W: 100, H: 50, showSun: true, label: "negative rain and sun" },
  { series: { highs: twelve(15), lows: twelve(5), rain: twelve(30), sun: twelve(100) }, W: 0, H: 0, showSun: true, label: "zero size" },
];
for (const d of degenerate) inputs.push(d);

function pass(mode: "module" | "typescript"): { routed: number } {
  let routed = 0;
  for (const c of inputs) {
    const want = climateMain(c.series, c.W, c.H, c.showSun);
    const ts = climateFrameTs(c.series, c.W, c.H, c.showSun);
    const d1 = differs(ts, want);
    check(d1 === null, `${mode} TypeScript body, ${c.label}: ${d1 ?? "same"}`);
    const got = climateFrame(c.series, c.W, c.H, c.showSun);
    const d2 = differs(got, want);
    check(d2 === null, `${mode} routed, ${c.label}: ${d2 ?? "same"}`);
    if (mode === "module") {
      const sunList = c.showSun && c.series.sun ? c.series.sun : null;
      // a series the module hands back throws here (HandedToTypeScript): it is answered by the TypeScript body, checked above
      let direct: unknown = null;
      try {
        direct = wasm.strict(3201, [c.W, c.H, Float64Array.from(c.series.highs), Float64Array.from(c.series.lows), Float64Array.from(c.series.rain), Float64Array.from(sunList ?? []), sunList ? 1 : 0]);
      } catch (e) {
        if (!(e instanceof Error) || e.constructor.name !== "HandedToTypeScript") throw e;
      }
      // the fast lane (the same frame from flat numbers, strict): the same answer to the bit when it answers
      if (c.series.highs.length === 12 && c.series.lows.length === 12 && c.series.rain.length === 12 && (sunList === null || sunList.length === 12)) {
        const flatFast = Float64Array.from([c.W, c.H, sunList ? 1 : 0, ...c.series.highs, ...c.series.lows, ...c.series.rain, ...(sunList ?? [])]);
        let fastOut: unknown = null;
        try {
          fastOut = wasm.fast(3201, flatFast, true);
        } catch (e) {
          if (!(e instanceof Error) || e.constructor.name !== "HandedToTypeScript") throw e;
        }
        if (fastOut instanceof Float64Array) {
          const d4 = differs(decodeClimate(fastOut), want);
          check(d4 === null, `fast lane, ${c.label}: ${d4 ?? "same"}`);
        }
      }
      if (direct instanceof Float64Array) {
        answered++;
        const d3 = differs(decodeClimate(direct), want);
        check(d3 === null, `module answer, ${c.label}: ${d3 ?? "same"}`);
      }
    }
    routed++;
  }
  return { routed };
}

const inModule = pass("module");
await wasm.use(null);
check(!wasm.inUse(), "the module is off for the TypeScript pass");
const inTs = pass("typescript");

console.log(`${comparisons} comparisons (module pass ${inModule.routed} frames; TypeScript pass ${inTs.routed}; ${answered} strict module answers); ${failures} failures`);
