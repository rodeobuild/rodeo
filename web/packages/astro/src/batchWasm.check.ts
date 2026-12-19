// Checks the batches over instants (../rust/src/batch.rs, astro.wasm ops 401 to 405) against the TypeScript loops they
// replace (the <name>ManyTs functions in astro.ts and tide.ts): the same values to the bit, on seeded instants from the
// years -2000 to 4000 and the places (the equator, the poles, +-180 degrees of longitude, the southern hemisphere), dates
// (solstices, equinoxes, leap days, polar day and night), declinations and solar hours (the whole year's range, the poles),
// tide models (none of the range, spring-dominated, mixed) and time lists (none, one, a month, crossing midnight). Each
// batch is run with wasm.strict, which throws unless the module ran. Then times a loop of the TypeScript against one batch
// through the module: a year of sunSky at 10-minute steps, a month of tideHeight, and a year of moonPhase. Run from web/:
//   npx tsx packages/astro/src/batchWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure astro.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { moonPhaseMany, moonPhaseManyTs, moonPositionMany, moonPositionManyTs, solarSkyMany, solarSkyManyTs, sunSkyMany, sunSkyManyTs, utcTs } from "./astro.ts";
import { tideHeightMany, tideHeightManyTs, type TideModel } from "./tide.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../astro.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `astro.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The same value to the bit: Object.is for numbers (so -0 and NaN too), keys in the same order, the same nulls and undefineds. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (a.constructor !== b.constructor || x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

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
const rand = prng(20261218 + 401);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];

const MIN_MS = utcTs(-2000, 1, 1);
const MAX_MS = utcTs(4000, 12, 31);
const PLACES: [number, number][] = [
  [0, 0],
  [90, 0],
  [-90, 0],
  [0, 180],
  [0, -180],
  [-33.87, 151.2],
  [69.6, 18.9],
];
const DATES = [utcTs(2026, 3, 20, 12), utcTs(2026, 6, 21, 12), utcTs(2026, 9, 23, 0), utcTs(2026, 12, 21, 12), utcTs(2028, 2, 29, 12), utcTs(1970, 1, 1, 0), utcTs(2000, 1, 1, 12)];
const LISTS: number[][] = [[], [DATES[0]], Array.from({ length: 30 * 24 }, (_, i) => DATES[1] + i * 3_600_000), [DATES[2] + 23 * 3_600_000, DATES[2] + 25 * 3_600_000]];

// the instants: the lists, then seeded instants anywhere in the range, whole seconds, and the epoch and its neighbours
for (const [latitude, longitude] of PLACES) {
  for (const list of LISTS) {
    check(same(wasm.strict(401, [list, latitude, longitude]), sunSkyManyTs(list, latitude, longitude)), `sunSkyMany over ${list.length} at ${latitude}, ${longitude}`);
    check(same(wasm.strict(405, [list]), moonPositionManyTs(list)), `moonPositionMany over ${list.length}`);
    check(same(wasm.strict(404, [list]), moonPhaseManyTs(list)), `moonPhaseMany over ${list.length}`);
  }
}
for (let k = 0; k < 400; k++) {
  const list: number[] = [];
  const n = 1 + Math.floor(rand() * 40);
  for (let i = 0; i < n; i++) {
    const r = rand();
    list.push(r < 0.1 ? pick([0, -0, 86_400_000, MIN_MS, MAX_MS]) : r < 0.2 ? Math.round(between(MIN_MS, MAX_MS) / 1000) * 1000 : between(MIN_MS, MAX_MS));
  }
  const latitude = pick([0, 90, -90, between(-90, 90)]);
  const longitude = pick([0, 180, -180, between(-180, 180)]);
  check(same(wasm.strict(401, [list, latitude, longitude]), sunSkyManyTs(list, latitude, longitude)), `sunSkyMany random ${k}`);
  check(same(wasm.strict(405, [list]), moonPositionManyTs(list)), `moonPositionMany random ${k}`);
  check(same(wasm.strict(404, [list]), moonPhaseManyTs(list)), `moonPhaseMany random ${k}`);
}

// solarSkyMany: declinations across the year's range and past it, solar hours from 0 to 24 and beyond, the poles
const declOf = (): number => pick([-23.44, 0, 23.44, -23.44 * 1.2, between(-23.44, 23.44)]);
for (const latitude of [0, 90, -90, 66.5, -51.2, 45]) {
  const decs: number[] = [];
  const hours: number[] = [];
  for (let h = 0; h <= 24 + 1e-9; h += 1 / 12) {
    decs.push(declOf());
    hours.push(h);
  }
  check(same(wasm.strict(402, [decs, hours, latitude]), solarSkyManyTs(decs, hours, latitude)), `solarSkyMany a day at latitude ${latitude}`);
}
for (let k = 0; k < 300; k++) {
  const n = 1 + Math.floor(rand() * 30);
  const decs = Array.from({ length: n }, declOf);
  const hours = Array.from({ length: n }, () => between(-3, 27));
  const latitude = between(-90, 90);
  check(same(wasm.strict(402, [decs, hours, latitude]), solarSkyManyTs(decs, hours, latitude)), `solarSkyMany random ${k}`);
}
check(same(wasm.strict(402, [[], [], 30]), solarSkyManyTs([], [], 30)), "solarSkyMany of none");

// tideHeightMany: three tide models, against the TypeScript's tideHeight over each time
const MODELS: TideModel[] = [
  { springRange: 4.2, neapRange: 1.6, lag: 2.5, age: 1.7, diurnal: 0.05, meanLevel: 2.1 },
  { springRange: 6.5, neapRange: 0.9, lag: 11.25, age: 2.4, diurnal: 0.7, meanLevel: 0 },
  { springRange: 0.3, neapRange: 0.25, lag: 0, age: 0, diurnal: 1, meanLevel: -0.4 },
];
for (const model of MODELS) {
  for (const [latitude, longitude] of PLACES) {
    for (const list of LISTS) {
      check(same(wasm.strict(403, [list, latitude, longitude, model.springRange, model.neapRange, model.lag, model.age, model.diurnal, model.meanLevel]), tideHeightManyTs(list, latitude, longitude, model)), `tideHeightMany over ${list.length} at ${latitude}, ${longitude}`);
    }
  }
}
for (let k = 0; k < 100; k++) {
  const model = MODELS[k % MODELS.length];
  const list = Array.from({ length: 1 + Math.floor(rand() * 60) }, () => between(MIN_MS, MAX_MS));
  const latitude = between(-90, 90);
  const longitude = between(-180, 180);
  check(same(tideHeightMany(list, latitude, longitude, model), tideHeightManyTs(list, latitude, longitude, model)), `tideHeightMany random ${k}`);
}

// the public wrappers agree with the TypeScript (the module is in use)
check(same(sunSkyMany(LISTS[2], 52, 4.9), sunSkyManyTs(LISTS[2], 52, 4.9)), "sunSkyMany wrapper");
check(same(solarSkyMany([10, -20], [6, 18], 40), solarSkyManyTs([10, -20], [6, 18], 40)), "solarSkyMany wrapper");
check(same(moonPhaseMany(LISTS[2]), moonPhaseManyTs(LISTS[2])), "moonPhaseMany wrapper");
check(same(moonPositionMany(LISTS[2]), moonPositionManyTs(LISTS[2])), "moonPositionMany wrapper");
check(same(tideHeightMany(LISTS[2], 52, 4.9, MODELS[0]), tideHeightManyTs(LISTS[2], 52, 4.9, MODELS[0])), "tideHeightMany wrapper");

// timings, best of three: a loop of sunSkyTs against one batch of a year at 10-minute steps; a month of tideHeight at
// 10 minutes, as a loop and as one batch; a year of moonPhase, as a loop and as one batch
function best(f: () => void): number {
  let b = Infinity;
  for (let r = 0; r < 3; r++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}
const YEAR_10MIN = Array.from({ length: 52_560 }, (_, i) => utcTs(2028, 1, 1) + i * 600_000);
const MONTH_10MIN = Array.from({ length: 4_464 }, (_, i) => utcTs(2026, 7, 1) + i * 600_000);
const YEAR_DAYS = Array.from({ length: 366 }, (_, i) => utcTs(2028, 1, 1) + i * 86_400_000);
const tsSky = best(() => {
  for (const ms of YEAR_10MIN) sunSkyManyTs([ms], 52, 4.9);
});
const batchSky = best(() => sunSkyMany(YEAR_10MIN, 52, 4.9));
const tsSkyLoop = best(() => sunSkyManyTs(YEAR_10MIN, 52, 4.9));
console.log(`timed: a year of sunSky at 10-minute steps (${YEAR_10MIN.length}): TypeScript one call a time ${tsSky.toFixed(2)} ms, TypeScript batch ${tsSkyLoop.toFixed(2)} ms, module batch ${batchSky.toFixed(2)} ms`);
const tideTs = best(() => tideHeightManyTs(MONTH_10MIN, 52, 4.9, MODELS[0]));
const tideMod = best(() => tideHeightMany(MONTH_10MIN, 52, 4.9, MODELS[0]));
console.log(`timed: a month of tideHeight at 10-minute steps (${MONTH_10MIN.length}): TypeScript ${tideTs.toFixed(2)} ms, module batch ${tideMod.toFixed(2)} ms`);
const phaseTs = best(() => moonPhaseManyTs(YEAR_DAYS));
const phaseMod = best(() => moonPhaseMany(YEAR_DAYS));
console.log(`timed: a year of moonPhase at noon (${YEAR_DAYS.length} days): TypeScript ${phaseTs.toFixed(2)} ms, module batch ${phaseMod.toFixed(2)} ms`);

console.log(`${cases} cases, ${failures} failures`);
if (failures) process.exit(1);
console.log("all passed");
