// Checks site.wasm's Sun Chart sky sweep (the Rust in ../rust/src/sun_curves.rs, module 24, op 2402) against the TypeScript it
// replaces (sunSweep.ts's sunSweepTs), the same values to the bit: seeded made-up places over many latitudes (both poles,
// the equator with its signed zeros, the tropics, the far south and north, the solstice tilt and others), sun tilts from
// none to 30 degrees, chart widths from one column to 400. Each case must be answered by the module (wasm.strict does not
// hand it back), and the routed sunSweep must match the TypeScript column for column, x, low and high, to the bit. Then times
// the TypeScript against the module on a typical Sun Chart. Run from web/:
//   npx tsx packages/site/src/sunSweepWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { sunSweep, sunSweepTs, type SkyColumn } from "./sunSweep.ts";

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

const LATITUDES = [90, -90, 0, -0, 89.99, -89.99, 23.44, -23.44, 66.56, -66.56, 1e-9, -1e-9, 51.5, -33.9, 12.97, 0.5, 1e-12];
const TILTS = [23.44, 0, 1e-6, 20];

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  return a === b;
}

function sameColumns(a: readonly SkyColumn[], b: readonly SkyColumn[]): string | null {
  if (a.length !== b.length) return `${a.length} columns, the TypeScript ${b.length}`;
  for (let k = 0; k < a.length; k++) {
    const x = a[k]!;
    const y = b[k]!;
    if (!sameValue(x.x, y.x) || !sameValue(x.low, y.low) || !sameValue(x.high, y.high)) return `column ${k}`;
  }
  return null;
}

// The module's own answer for the same input, not handed back.
function moduleAnswer(latitude: number, tilt: number, columns: number): boolean {
  try {
    const out = wasm.strict(2402, [latitude, tilt, columns]);
    return out instanceof Float64Array;
  } catch {
    return false;
  }
}

const rnd = prng(20261219);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const between = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

const CASES = 600;
for (let c = 0; c < CASES; c++) {
  const latitude = rnd() < 0.5 ? pick(LATITUDES) : between(-90, 90);
  const tilt = rnd() < 0.7 ? 23.44 : rnd() < 0.5 ? pick(TILTS) : between(0, 30);
  const columns = rnd() < 0.6 ? 180 : rnd() < 0.5 ? 1 + Math.floor(rnd() * 12) : 1 + Math.floor(rnd() * 400);
  cases++;
  const ts = sunSweepTs(latitude, tilt, columns);
  const answered = moduleAnswer(latitude, tilt, columns);
  if (!answered) handed++;
  check(answered, `case ${c}: the module answers (not handed back) at lat ${latitude}, tilt ${tilt}, ${columns} columns`);
  const routed = sunSweep(latitude, tilt, columns);
  const why = sameColumns(routed, ts);
  check(why === null, `case ${c} (lat ${latitude}, tilt ${tilt}, ${columns} columns): ${why}`);
  compared += ts.length;
}

// the Sun Chart's own case: a mid-latitude north, and a southern one (wrapped bearings)
for (const latitude of [51.5, -33.9]) {
  const ts = sunSweepTs(latitude, 23.44, 180);
  check(moduleAnswer(latitude, 23.44, 180), `typical lat ${latitude}: the module answers`);
  const why = sameColumns(sunSweep(latitude, 23.44, 180), ts);
  check(why === null, `typical lat ${latitude}: ${why}`);
  compared += ts.length;
}

function time(run: () => unknown, reps: number): number {
  for (let i = 0; i < 3; i++) run();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const tsMs = time(() => sunSweepTs(51.5, 23.44, 180), 20);
const modMs = time(() => sunSweep(51.5, 23.44, 180), 20);
console.log(`timing (ms per call, a Sun Chart's sky sweep, 121 × 1,441 sun positions, 180 columns): TypeScript ${tsMs.toFixed(3)}, module ${modMs.toFixed(3)}`);
console.log(`${cases} cases, ${compared} columns compared, ${handed} handed back`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("sunSweep wasm ok");
