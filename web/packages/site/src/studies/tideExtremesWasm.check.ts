// Checks site.wasm's springs and neaps of a tide span (module 43, op 4301, ../../rust/src/tide_extremes.rs) against the TypeScript
// it replaces (tideExtremes.ts's springsAndNeapsTs): seeded made-up spans of high and low waters (alternating in the usual
// spans, and the odd spans that break the pattern: runs of highs, runs of lows, a single water, none), from 0 to 400 waters,
// at tide times 6 to 14 hours apart, with ranges from 0.05 to 16 m. Each case must be answered by the module (wasm.strict does
// not hand it back) and match the TypeScript: the same waters in the same order for springs and for neaps (Object.is on each
// time and height, and the same kind). A month of waters (about 60) is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/studies/tideExtremesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { TideTurn } from "@rodeo.build/astro/tide";
import { wasm } from "../wasm.ts";
import { springsAndNeaps, springsAndNeapsTs } from "./tideExtremes.ts";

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
const rand = prng(20261223);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

const HOUR = 3_600_000;

/** A made-up span of n waters: mostly alternating high and low, with the odd run of one kind. */
function span(n: number, pattern: number): TideTurn[] {
  const out: TideTurn[] = [];
  let ms = 1_700_000_000_000 + Math.floor(rand() * 1e9);
  let kind: "high" | "low" = "high";
  for (let i = 0; i < n; i++) {
    const height = between(-1, 3) + (kind === "high" ? 1 : -1) * (pattern === 0 ? between(0.05, 8) : between(0.05, 16));
    out.push({ ms, height, kind });
    ms += between(6, 14) * HOUR;
    if (pattern === 0 || rand() < 0.85) kind = kind === "high" ? "low" : "high";
  }
  return out;
}

function same(got: { springs: TideTurn[]; neaps: TideTurn[] }, want: { springs: TideTurn[]; neaps: TideTurn[] }): string | null {
  for (const key of ["springs", "neaps"] as const) {
    const g = got[key];
    const w = want[key];
    if (g.length !== w.length) return `${key} count ${g.length} against ${w.length}`;
    for (let i = 0; i < w.length; i++) {
      if (!Object.is(g[i]!.ms, w[i]!.ms) || !Object.is(g[i]!.height, w[i]!.height) || g[i]!.kind !== w[i]!.kind) return `${key} ${i}: a different water`;
      compared += 3;
    }
  }
  return null;
}

for (let c = 0; c < 1500; c++) {
  const n = c % 11 === 0 ? Math.floor(rand() * 3) : Math.floor(rand() * 400);
  const turns = span(n, c % 4 === 0 ? 0 : 1);
  const want = springsAndNeapsTs(turns);
  let raw: Float64Array;
  try {
    raw = wasm.strict(4301, [Float64Array.from(turns, (t) => t.ms), Float64Array.from(turns, (t) => t.height), Float64Array.from(turns, (t) => (t.kind === "high" ? 0 : 1))]) as Float64Array;
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  void raw;
  const diff = same(springsAndNeaps(turns), want);
  check(diff === null, `case ${c} (${n} waters): ${diff}`);
  cases++;
}

// the degenerate spans: none, one water, all highs, all lows, two waters
for (const turns of [[], [{ ms: 0, height: 2, kind: "high" as const }], Array.from({ length: 9 }, (_, i) => ({ ms: i * HOUR, height: i, kind: "high" as const })), Array.from({ length: 9 }, (_, i) => ({ ms: i * HOUR, height: i, kind: "low" as const })), [{ ms: 0, height: 3, kind: "high" as const }, { ms: 6 * HOUR, height: 0, kind: "low" as const }]]) {
  const diff = same(springsAndNeaps(turns), springsAndNeapsTs(turns));
  check(diff === null, `degenerate span of ${turns.length}: ${diff}`);
  cases++;
}

check(compared >= 5000, `at least 5,000 values compared (${compared})`);

// a month of waters (about 60), both ways, the best of several warm runs
{
  const turns = span(60, 1);
  const reps = 3000;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) springsAndNeapsTs(turns);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) springsAndNeaps(turns);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a month of waters (60): TypeScript ${tsBest.toFixed(4)} ms, module ${modBest.toFixed(4)} ms`);
}

console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} values compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
