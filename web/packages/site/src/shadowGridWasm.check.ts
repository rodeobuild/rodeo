// Checks site.wasm's shadow plan hours-of-sun grid (module 27, op 2703, ../rust/src/shadow_grid.rs) against the TypeScript
// it replaces (shadowGrid.ts's hoursCutTs): seeded made-up grids of 1 to 40 cells a side (and one of 640 by 640), the
// sun's counts from 1 to 30 (and 49, a day's hours at a sample of six a hour), the lit counts spread, all at the sun's
// count, or with holes, and the plan empty, sparse, full or a block. Each case must be answered by the module (wasm.strict
// does not hand it back) and match the TypeScript: the cut's bounds, every hour (Object.is, as a Float32Array holds them)
// and every built flag. A case with no cell reached (the cut empty) counts too. Then the routed entry point (hoursCut)
// must give the same answers, and a typical diagram (640 by 640, 49 sun times, a block of buildings) is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/shadowGridWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { hoursCut, hoursCutTs, type HoursCut } from "./shadowGrid.ts";

let failures = 0;
let cases = 0;
let compared = 0;
let handed = 0;
let emptyCuts = 0;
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
const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));

/** A made-up grid: the lit counts (up to sunCount) and the plan (1 where a solid stands). */
function gridCase(w: number, h: number, sunCount: number, litMode: number, planMode: number): { lit: Uint16Array; plan: Uint8Array } {
  const lit = new Uint16Array(w * h);
  const plan = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) {
    if (litMode === 0) lit[k] = int(0, sunCount);
    else if (litMode === 1) lit[k] = rand() < 0.1 ? 0 : sunCount;
    else if (litMode === 2) lit[k] = sunCount;
    else lit[k] = Math.max(0, sunCount - int(0, 3));
  }
  for (let k = 0; k < w * h; k++) {
    if (planMode === 0) plan[k] = 0;
    else if (planMode === 1) plan[k] = rand() < 0.08 ? 1 : 0;
    else if (planMode === 2) plan[k] = 1;
    else {
      const i = k % w;
      const j = Math.floor(k / w);
      plan[k] = i >= w / 3 && i < (2 * w) / 3 && j >= h / 3 && j < (2 * h) / 3 ? 1 : 0;
    }
  }
  return { lit, plan };
}

function same(got: HoursCut, want: HoursCut): string | null {
  for (const key of ["i0", "j0", "i1", "j1"] as const) {
    if (!Object.is(got[key], want[key])) return `${key} ${got[key]} against ${want[key]}`;
  }
  if (got.hours.length !== want.hours.length) return `hours length ${got.hours.length} against ${want.hours.length}`;
  for (let k = 0; k < want.hours.length; k++) {
    if (!Object.is(got.hours[k], want.hours[k])) return `hours[${k}] ${got.hours[k]} against ${want.hours[k]}`;
  }
  if (got.built.length !== want.built.length) return `built length ${got.built.length} against ${want.built.length}`;
  for (let k = 0; k < want.built.length; k++) {
    if (got.built[k] !== want.built[k]) return `built[${k}] ${got.built[k]} against ${want.built[k]}`;
  }
  return null;
}

const SUN_COUNTS = [1, 2, 6, 12, 30, 49];
for (let c = 0; c < 1500; c++) {
  const w = int(1, 40);
  const h = int(1, 40);
  const sunCount = SUN_COUNTS[int(0, SUN_COUNTS.length - 1)]!;
  const perHour = rand() < 0.8 ? 6 : int(1, 10);
  const { lit, plan } = gridCase(w, h, sunCount, int(0, 3), int(0, 3));
  const want = hoursCutTs(w, h, lit, plan, sunCount, perHour);
  let got: HoursCut;
  try {
    got = wasm.strict(2703, [w, h, sunCount, perHour, lit, plan]) as HoursCut;
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const diff = same(got, want);
  check(diff === null, `case ${c}: ${w}x${h} sun ${sunCount} per hour ${perHour}: ${diff}`);
  check(diff === null ? same(hoursCut(w, h, lit, plan, sunCount, perHour), want) === null : true, `case ${c}: routed hoursCut`);
  if (want.i1 < 0) emptyCuts++;
  compared += 4 + want.hours.length + want.built.length;
  cases++;
}

// one big grid, the whole range of the study's samples, and the empty cut (every cell in the sun, no plan) both ways
for (const [w, h, sunCount, litMode, planMode] of [
  [640, 640, 49, 0, 3],
  [640, 640, 49, 1, 1],
  [200, 150, 13, 2, 0],
  [120, 90, 6, 3, 2],
] as const) {
  const { lit, plan } = gridCase(w, h, sunCount, litMode, planMode);
  const want = hoursCutTs(w, h, lit, plan, sunCount, 6);
  const got = wasm.strict(2703, [w, h, sunCount, 6, lit, plan]) as HoursCut;
  const diff = same(got, want);
  check(diff === null, `big ${w}x${h}: ${diff}`);
  compared += 4 + want.hours.length + want.built.length;
  cases++;
}
{
  const w = 50;
  const h = 30;
  const lit = new Uint16Array(w * h).fill(49);
  const plan = new Uint8Array(w * h);
  const want = hoursCutTs(w, h, lit, plan, 49, 6);
  check(want.i1 < 0 && want.hours.length === 0, "an empty cut is empty in TypeScript");
  const got = wasm.strict(2703, [w, h, 49, 6, lit, plan]) as HoursCut;
  const diff = same(got, want);
  check(diff === null, `empty cut: ${diff}`);
  emptyCuts++;
  cases++;
}

check(handed === 0, `no valid case handed back (${handed})`);
check(emptyCuts >= 1, `empty cuts were compared (${emptyCuts})`);
check(compared >= 1000, `at least 1,000 values compared (${compared})`);

// a typical diagram: 640 by 640 cells, 49 sun times, a block of buildings in the middle, both ways, best of several warm runs
{
  const w = 640;
  const h = 640;
  const sunCount = 49;
  const lit = new Uint16Array(w * h);
  const plan = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const inBlock = i >= 280 && i < 360 && j >= 280 && j < 360;
      plan[k] = inBlock ? 1 : 0;
      const shadow = i >= 360 && i < 420 && j >= 250 && j < 390 ? 30 : 0;
      lit[k] = Math.max(0, sunCount - shadow - ((i * 7 + j * 3) % 5));
    }
  }
  const reps = 20;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) hoursCutTs(w, h, lit, plan, sunCount, 6);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) hoursCut(w, h, lit, plan, sunCount, 6);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, 640 by 640 cells, ${sunCount} sun times: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms`);
}

console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} valid compared, ${handed} handed back, ${emptyCuts} empty cuts)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
