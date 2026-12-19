// Checks site.wasm's daylight sun over a year (module 27, op 2701, ../rust/src/daylight.rs) against the TypeScript it
// replaces (daylight.ts's sunRowsTs, astro's sunDayTs per day), to the bit: seeded made-up places (both poles, the
// equator, the tropics, the antimeridian, a spread of latitudes), zones from -12 to +14 (half hours too), years from
// 1950 to 2100, each year's every day, and altitude lists from one (the day's) to the twilight four and some made-up
// ones. Each valid case must be answered by the module (wasm.strict does not hand it back) and match the TypeScript
// day for day, altitude for altitude (Object.is, so -0 and NaN count). Then the routed entry point (sunRows) must give
// the same answers, and a typical diagram (a year at 51.5 degrees, the twilight four altitudes) is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/daylightWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { decodeSunRows, noonAltitudes, noonAltitudesTs, sunRows, sunRowsTs, type SunRow } from "./daylight.ts";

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
const rand = prng(20261219);
function pick<T>(xs: readonly T[]): T {
  return xs[Math.floor(rand() * xs.length)]!;
}

const LATS = [90, -90, 0, 89.9, -89.9, 51.5, -33.9, 12.25, 66.56, -66.56, 23.44, -23.44, 0.0001, 85, 45];
const LONS = [0, 180, -180, 179.9, -0.5, 151.2, -122.4, 0.0001, 2.35, -73.9];
const ZONES = [0, 1, -12, 14, 5.5, -3.5, 9.5, 12, -9, 2];
const ALTITUDE_SETS: readonly (readonly number[])[] = [
  [-0.833],
  [-18, -12, -6, -0.833],
  [0, -0.833, -90, 90],
  [-89.9, -0.833],
];

/** Each day of a year, as the editor makes its dates (a month and day, from Date.UTC). */
function datesOf(year: number): { month: number; day: number }[] {
  const n = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 366 : 365;
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(year, 0, 1 + i));
    return { month: d.getUTCMonth() + 1, day: d.getUTCDate() };
  });
}

/** Whether two sun rows agree: the noon and every crossing, each number by Object.is. */
function sameRows(a: readonly SunRow[], b: readonly SunRow[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i]!.noon, b[i]!.noon)) return false;
    const ca = a[i]!.crossings;
    const cb = b[i]!.crossings;
    if (ca.length !== cb.length) return false;
    for (let k = 0; k < ca.length; k++) {
      const x = ca[k]!;
      const y = cb[k]!;
      if (typeof x === "string" || typeof y === "string") {
        if (x !== y) return false;
      } else if (typeof y === "string" || !Object.is(x.rise, y.rise) || !Object.is(x.set, y.set)) {
        return false;
      }
    }
  }
  return true;
}

function countOf(rows: readonly SunRow[]): number {
  return rows.reduce((s, r) => s + r.crossings.length, 0);
}

function sunInput(year: number, latitude: number, longitude: number, zone: number, altitudes: readonly number[], dates: { month: number; day: number }[]): [number, number, number, number, Float64Array, Float64Array] {
  const pairs = new Float64Array(dates.length * 2);
  dates.forEach((d, i) => {
    pairs[2 * i] = d.month;
    pairs[2 * i + 1] = d.day;
  });
  return [year, latitude, longitude, zone, Float64Array.from(altitudes), pairs];
}

// seeded made-up cases: every place, zone and altitude set, and the years from 1950 to 2100
for (let c = 0; c < 600; c++) {
  const year = 1950 + Math.floor(rand() * 151);
  const latitude = rand() < 0.5 ? pick(LATS) : Math.round((rand() * 180 - 90) * 1000) / 1000;
  const longitude = rand() < 0.5 ? pick(LONS) : Math.round((rand() * 360 - 180) * 1000) / 1000;
  const zone = pick(ZONES);
  const altitudes = rand() < 0.6 ? pick(ALTITUDE_SETS) : [pick(ALTITUDE_SETS)[0]!, Math.round((rand() * 180 - 90) * 100) / 100];
  const days = datesOf(year);
  // every other case takes a short run of days, so the first and last of a year are also tried
  const used = rand() < 0.5 ? days : days.slice(Math.floor(rand() * days.length), Math.floor(rand() * 40) + 1);
  cases++;
  const want = sunRowsTs(year, latitude, longitude, zone, altitudes, used);
  let flat: Float64Array;
  try {
    flat = wasm.strict(2701, sunInput(year, latitude, longitude, zone, altitudes, used)) as Float64Array;
  } catch (e) {
    // a hand-off to the TypeScript is counted, not passed: the module must answer every valid case itself
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const got = decodeSunRows(flat, altitudes.length);
  check(sameRows(got, want), `case ${c}: year ${year} lat ${latitude} lon ${longitude} zone ${zone} altitudes ${altitudes.join(",")}`);
  compared += countOf(want);
}

// the routed entry point gives the same rows as the body, for a year at a time
for (const [year, latitude, longitude, zone] of [
  [2027, 51.5, 0, 0],
  [2028, -33.9, 151.2, 10],
  [2030, 90, 0, 0],
  [2031, -90, 0, 0],
  [2100, 0, 180, 12],
] as const) {
  const days = datesOf(year);
  check(sameRows(sunRows(year, latitude, longitude, zone, ALTITUDE_SETS[1]!, days), sunRowsTs(year, latitude, longitude, zone, ALTITUDE_SETS[1]!, days)), `routed year ${year} at ${latitude} matches the body`);
}

// noonAltitudes (op 2702): the noon altitude of each date, clamped at 0, to the bit, over made-up places and years
let noonCompared = 0;
for (let c = 0; c < 200; c++) {
  const year = 1950 + Math.floor(rand() * 151);
  const latitude = rand() < 0.5 ? pick(LATS) : Math.round((rand() * 180 - 90) * 1000) / 1000;
  const longitude = rand() < 0.5 ? pick(LONS) : Math.round((rand() * 360 - 180) * 1000) / 1000;
  const zone = pick(ZONES);
  const dates = datesOf(year).map((d) => ({ year, ...d }));
  const want = noonAltitudesTs(latitude, longitude, zone, dates);
  let got: number[];
  try {
    const triples = Float64Array.from(dates.flatMap((d) => [d.year, d.month, d.day]));
    const flat = wasm.strict(2702, [latitude, longitude, zone, triples]);
    got = Array.from(flat as Float64Array);
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  check(got.length === want.length && got.every((v, i) => Object.is(v, want[i])), `noon altitudes case ${c}: year ${year} lat ${latitude} lon ${longitude} zone ${zone}`);
  noonCompared += want.length;
  cases++;
}
compared += noonCompared;
check(noonAltitudes(51.5, -0.12, 0, datesOf(2027).map((d) => ({ year: 2027, ...d }))).length === 365, "routed noonAltitudes gives one value a day");

check(handed === 0, `no valid case handed back (${handed})`);
check(compared >= 1000, `at least 1,000 values compared (${compared})`);

// a typical diagram: a year's days at 51.5 degrees with the twilight four, both ways, the best of several warm runs
{
  const days = datesOf(2027);
  const altitudes = [-18, -12, -6, -0.833];
  const reps = 30;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) sunRowsTs(2027, 51.5, -0.12, 0, altitudes, days);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) sunRows(2027, 51.5, -0.12, 0, altitudes, days);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a year of ${days.length} days, 4 altitudes: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms`);
}

console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} valid compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
