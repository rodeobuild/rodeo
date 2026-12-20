// Checks astro.wasm (the Rust in ../rust, astro.rs and tide.rs) against the TypeScript bodies (the <name>Ts functions in
// astro.ts and tide.ts): the same values to the bit, object keys in the same order, on seeded random instants from the
// years -2000 to 4000, latitudes -90 to 90 (the poles exactly), longitudes -180 to 180, and scans of a day, a month and a
// year. Each module operation is run with wasm.strict, which throws unless the module ran, so nothing passes on the
// TypeScript's own answer. Then times the TypeScript against the module on a year's phase events, a year of sun
// passages at one place, and a month of tide turns. Run from web/:
//   npx tsx packages/astro/src/astroWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure astro.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  apsides,
  apsidesTs,
  daysInMonth,
  daysInMonthTs,
  dayOfYear,
  dayOfYearTs,
  equationOfTime,
  equationOfTimeTs,
  moonPassage,
  moonPassageTs,
  moonPhase,
  moonPhaseTs,
  moonPosition,
  moonPositionTs,
  moonSky,
  moonSkyTs,
  phaseEvents,
  phaseEventsTs,
  phaseName,
  phaseNameTs,
  rev,
  revTs,
  seasons,
  seasonsTs,
  siderealTime,
  siderealTimeTs,
  skyPlace,
  skyPlaceTs,
  solarSky,
  solarSkyTs,
  sunDay,
  sunDayTs,
  sunPassage,
  sunPassageTs,
  sunPosition,
  sunPositionTs,
  sunSky,
  sunSkyTs,
  utc,
  utcTs,
  wrap180,
  wrap180Ts,
} from "./astro.ts";
import { defaultMeanLevel, defaultMeanLevelTs, tideHeight, tideHeightTs, tideLevels, tideLevelsTs, tidalPull, tidalPullTs, tideTurns, tideTurnsTs, type TideModel } from "./tide.ts";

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
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Runs the module operation (strict: a fallback throws) and compares it with the TypeScript's answer. */
function viaModule(op: number, args: unknown[], ts: unknown, what: string): void {
  const got = wasm.strict(op, args);
  check(same(got, ts), `${what}: module ${JSON.stringify(got)} against TypeScript ${JSON.stringify(ts)}`);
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
const rand = prng(20261218);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];

const MIN_MS = utcTs(-2000, 1, 1);
const MAX_MS = utcTs(4000, 12, 31);
/** Random instants: most anywhere in the range, some whole seconds, and the epoch and its neighbours. */
function instant(): number {
  const r = rand();
  if (r < 0.1) return pick([0, -0, 86_400_000, -86_400_000, MIN_MS, MAX_MS, 946_684_800_000]);
  if (r < 0.2) return Math.round(between(MIN_MS, MAX_MS) / 1000) * 1000;
  return between(MIN_MS, MAX_MS);
}
function latitude(): number {
  const r = rand();
  if (r < 0.05) return pick([-90, 90, -0, 0]);
  return between(-90, 90);
}
function longitude(): number {
  const r = rand();
  if (r < 0.05) return pick([-180, 180, 0]);
  return between(-180, 180);
}

const N = 1500;
for (let i = 0; i < N; i++) {
  const ms = instant();
  const lat = latitude();
  const lon = longitude();
  const angle = between(-720, 720);
  viaModule(1, [ms], sunPositionTs(ms), `sunPosition(${ms})`);
  check(same(sunPosition(ms), sunPositionTs(ms)), `sunPosition routed (${ms})`);
  viaModule(2, [ms], moonPositionTs(ms), `moonPosition(${ms})`);
  check(same(moonPosition(ms), moonPositionTs(ms)), `moonPosition routed (${ms})`);
  viaModule(3, [ms], siderealTimeTs(ms), `siderealTime(${ms})`);
  check(same(siderealTime(ms), siderealTimeTs(ms)), `siderealTime routed (${ms})`);
  viaModule(7, [ms], equationOfTimeTs(ms), `equationOfTime(${ms})`);
  check(same(equationOfTime(ms), equationOfTimeTs(ms)), `equationOfTime routed (${ms})`);
  viaModule(8, [ms], moonPhaseTs(ms), `moonPhase(${ms})`);
  check(same(moonPhase(ms), moonPhaseTs(ms)), `moonPhase routed (${ms})`);
  viaModule(5, [ms, lat, lon], sunSkyTs(ms, lat, lon), `sunSky(${ms}, ${lat}, ${lon})`);
  viaModule(6, [ms, lat, lon], moonSkyTs(ms, lat, lon), `moonSky(${ms}, ${lat}, ${lon})`);
  // skyPlace with a body near (parallax) and far, and with km missing (an undefined km gives no parallax)
  const eq = moonPositionTs(ms);
  viaModule(4, [eq.ra, eq.dec, eq.km, ms, lat, lon], skyPlaceTs(eq, ms, lat, lon), `skyPlace moon ${ms}`);
  const sunEq = sunPositionTs(ms);
  viaModule(4, [sunEq.ra, sunEq.dec, sunEq.km, ms, lat, lon], skyPlaceTs(sunEq, ms, lat, lon), `skyPlace sun ${ms}`);
  const bare = { ra: eq.ra, dec: eq.dec };
  check(same(skyPlace(bare, ms, lat, lon), skyPlaceTs(bare, ms, lat, lon)), `skyPlace without km ${ms}`);
  viaModule(20, [angle], revTs(angle), `rev(${angle})`);
  viaModule(21, [angle], wrap180Ts(angle), `wrap180(${angle})`);
  check(same(rev(angle), revTs(angle)) && same(wrap180(angle), wrap180Ts(angle)), `rev and wrap180 routed (${angle})`);
  check(same(sunSky(ms, lat, lon), sunSkyTs(ms, lat, lon)) && same(moonSky(ms, lat, lon), moonSkyTs(ms, lat, lon)), `sunSky and moonSky routed (${ms})`);
  // phase names at random angles, the four principal phases' edges and a NaN
  const pa = i % 50 === 0 ? pick([NaN, 0, 6.1, 90, 180, 270, 360, -6.1, 83.9]) : angle;
  viaModule(9, [pa, 6.1], phaseNameTs(pa, 6.1), `phaseName(${pa})`);
  check(same(phaseName(pa), phaseNameTs(pa)), `phaseName routed (${pa})`);
  // utc and the calendar, with years 0 to 99 (Date.UTC's 1900s) and the range's ends
  const year = i % 40 === 0 ? pick([0, 1, 50, 99, 100, -2000, 4000]) : Math.floor(between(-2000, 4000));
  const month = Math.floor(between(1, 12.99));
  const day = Math.floor(between(1, 31.99));
  const hours = between(0, 23.99);
  viaModule(10, [year, month, day, hours], utcTs(year, month, day, hours), `utc(${year}, ${month}, ${day}, ${hours})`);
  check(same(utc(year, month, day, hours), utcTs(year, month, day, hours)), `utc routed (${year}, ${month}, ${day})`);
  viaModule(11, [year, month, day], dayOfYearTs(year, month, day), `dayOfYear(${year}, ${month}, ${day})`);
  check(same(dayOfYear(year, month, day), dayOfYearTs(year, month, day)), `dayOfYear routed (${year}, ${month}, ${day})`);
  viaModule(12, [year, month], daysInMonthTs(year, month), `daysInMonth(${year}, ${month})`);
  check(same(daysInMonth(year, month), daysInMonthTs(year, month)), `daysInMonth routed (${year}, ${month})`);
}

// the scans: a day, a month and a year of phase events, apsides and passages, and seasons for many years
const DAY = 86_400_000;
const yearStart = utcTs(2026, 1, 1);
const spans: Array<[string, number, number]> = [
  ["a day", yearStart, yearStart + DAY],
  ["a month", utcTs(2026, 3, 1), utcTs(2026, 4, 1)],
  ["a year", yearStart, utcTs(2027, 1, 1)],
  ["a span across 1 January 0 AD", utcTs(-1, 12, 15), utcTs(0, 1, 20)],
];
for (const [name, from, to] of spans) {
  viaModule(14, [from, to], phaseEventsTs(from, to), `phaseEvents over ${name}`);
  check(same(phaseEvents(from, to), phaseEventsTs(from, to)), `phaseEvents routed over ${name}`);
  viaModule(15, [from, to], apsidesTs(from, to), `apsides over ${name}`);
  check(same(apsides(from, to), apsidesTs(from, to)), `apsides routed over ${name}`);
}
for (let k = 0; k < 40; k++) {
  const from = between(MIN_MS, MAX_MS - 40 * DAY);
  const to = from + between(0, 35 * DAY);
  viaModule(14, [from, to], phaseEventsTs(from, to), `phaseEvents random ${k}`);
  viaModule(15, [from, to], apsidesTs(from, to), `apsides random ${k}`);
}
for (let y = -2000; y <= 4000; y += 97) {
  viaModule(13, [y], seasonsTs(y), `seasons(${y})`);
  check(same(seasons(y), seasonsTs(y)), `seasons routed (${y})`);
}
for (let k = 0; k < 300; k++) {
  const from = instant();
  const lat = latitude();
  const lon = longitude();
  const hours = pick([24, 1, 6.5, 48, 100]);
  const horizon = pick([-0.833, 0.125, 0, -6]);
  viaModule(16, [from, lat, lon, horizon], sunPassageTs(from, lat, lon, horizon), `sunPassage ${k}`);
  check(same(sunPassage(from, lat, lon, horizon), sunPassageTs(from, lat, lon, horizon)), `sunPassage routed ${k}`);
  viaModule(17, [from, lat, lon, hours], moonPassageTs(from, lat, lon, hours), `moonPassage ${k}`);
  check(same(moonPassage(from, lat, lon, hours), moonPassageTs(from, lat, lon, hours)), `moonPassage routed ${k}`);
}
// sunDay: the day's numbers, and its crossings at random altitudes (crossing is TypeScript on those numbers)
for (let k = 0; k < 400; k++) {
  const y = Math.floor(between(-2000, 4000));
  const mo = Math.floor(between(1, 12.99));
  const d = Math.floor(between(1, 28.99));
  const lat = latitude();
  const lon = longitude();
  const zone = pick([0, 1, -5, 5.5, 12, -12]);
  const got = sunDay(y, mo, d, lat, lon, zone);
  const ts = sunDayTs(y, mo, d, lat, lon, zone);
  const fields = (s: { declination: number; equationOfTime: number; noon: number; noonAltitude: number }) => [s.declination, s.equationOfTime, s.noon, s.noonAltitude];
  wasm.strict(18, [y, mo, d, lat, lon, zone]);
  check(same(fields(got), fields(ts)) && Object.keys(got).join() === Object.keys(ts).join(), `sunDay ${y}-${mo}-${d} ${lat} ${lon} ${zone}`);
  for (const alt of [-90, -0.833, 0, 10, 45, 89.9, between(-90, 90)]) check(same(got.crossing(alt), ts.crossing(alt)), `sunDay crossing ${alt}`);
  const solar = between(0, 24);
  const dec = between(-23.5, 23.5);
  viaModule(19, [dec, solar, lat], solarSkyTs(dec, solar, lat), `solarSky ${dec} ${solar} ${lat}`);
  check(same(solarSky(dec, solar, lat), solarSkyTs(dec, solar, lat)), `solarSky routed ${k}`);
}
// the module's own tide model: its numbers and the scans
const models: TideModel[] = [
  { springRange: 4, neapRange: 2, lag: 2.5, age: 1.5, diurnal: 0, meanLevel: 2.48 },
  { springRange: 6.2, neapRange: 3.1, lag: 0, age: 0, diurnal: 0.8, meanLevel: 3.84 },
  { springRange: 1.4, neapRange: 0.4, lag: 11, age: 2.6, diurnal: 1, meanLevel: 0 },
];
for (let k = 0; k < 40; k++) {
  const sr = between(0, 12);
  const nr = between(0, sr);
  const m: TideModel = { springRange: sr, neapRange: nr, lag: between(0, 24), age: between(0, 3), diurnal: pick([0, between(0, 1), 1]), meanLevel: between(-1, 5) };
  models.push(m);
  check(same(defaultMeanLevel(sr), defaultMeanLevelTs(sr)), `defaultMeanLevel(${sr})`);
  check(same(tideLevels(m), tideLevelsTs(m)), `tideLevels ${k}`);
  const ms = instant();
  const lat = latitude();
  const lon = longitude();
  viaModule(101, [ms, lat, lon, m.springRange, m.neapRange, m.lag, m.age, m.diurnal, m.meanLevel], tideHeightTs(ms, lat, lon, m), `tideHeight ${k}`);
  check(same(tideHeight(ms, lat, lon, m), tideHeightTs(ms, lat, lon, m)), `tideHeight routed ${k}`);
  viaModule(104, [ms], tidalPullTs(ms), `tidalPull ${k}`);
  check(same(tidalPull(ms), tidalPullTs(ms)), `tidalPull routed ${k}`);
}
for (const m of models.slice(0, 3)) {
  const from = utcTs(2026, 6, 1);
  viaModule(102, [from, from + 30 * DAY, 51.5, -0.1, m.springRange, m.neapRange, m.lag, m.age, m.diurnal, m.meanLevel], tideTurnsTs(from, from + 30 * DAY, 51.5, -0.1, m), `tideTurns month`);
  check(same(tideTurns(from, from + 2 * DAY, -33.9, 151.2, m), tideTurnsTs(from, from + 2 * DAY, -33.9, 151.2, m)), `tideTurns routed`);
}

// timings: the TypeScript against the module, best of three, each side on the same inputs
function best(fn: () => unknown): number {
  let b = Infinity;
  for (let r = 0; r < 3; r++) {
    const t = performance.now();
    fn();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}
const timed = (label: string, ts: () => unknown, mod: () => unknown): void => {
  const tsMs = best(ts);
  const modMs = best(mod);
  console.log(`time ${label}: TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms`);
};
const phaseTs = () => phaseEventsTs(yearStart, utcTs(2027, 1, 1));
const phaseMod = () => phaseEvents(yearStart, utcTs(2027, 1, 1));
check(same(phaseMod(), phaseTs()), "a year's phase events agree");
timed("a year of phaseEvents", phaseTs, phaseMod);
const passTs = () => {
  for (let d = 0; d < 365; d++) sunPassageTs(yearStart + d * DAY, 51.5, -0.1);
};
const passMod = () => {
  for (let d = 0; d < 365; d++) sunPassage(yearStart + d * DAY, 51.5, -0.1);
};
timed("a year of sunPassage at one place", passTs, passMod);
const tideTs = () => tideTurnsTs(utcTs(2026, 6, 1), utcTs(2026, 7, 1), 51.5, -0.1, models[0]);
const tideMod = () => tideTurns(utcTs(2026, 6, 1), utcTs(2026, 7, 1), 51.5, -0.1, models[0]);
check(same(tideMod(), tideTs()), "a month of tide turns agrees");
timed("a month of tideTurns", tideTs, tideMod);

console.log(`${cases} cases, ${failures} failures`);
if (failures) process.exit(1);
console.log("all passed");
