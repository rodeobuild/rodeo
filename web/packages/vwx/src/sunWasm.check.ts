// Checks sun.rs (ops 1210 to 1216) against sun.ts's ...Ts bodies, to the bit: sunPlace, equationOfTime, sunriseSunset,
// dayOfYear (every month and day, whole and fractional, negative, NaN and Infinity, months running into later and earlier
// years, leap years and years far either side, up to the 1e15 edge), readHeliodonSun and heliodonFields on seeded Heliodon
// fields (text clocks, GMT zones, names of months, numbers and booleans where text is read), and heliodonLight. Where the
// module hands a value over (a month that is not a whole 1 to 12, a month or day past 1e15) the check counts it and does not
// compare. Then the time of both sides, warm. Run from web/:
// node --expose-gc --import tsx packages/vwx/src/sunWasm.check.ts </dev/null   (SUN_ROUNDS seeded cases, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { dayOfYear, dayOfYearTs, equationOfTime, equationOfTimeTs, heliodonFields, heliodonFieldsTs, heliodonLight, heliodonLightTs, readHeliodonSun, readHeliodonSunTs, sunPlace, sunPlaceTs, sunriseSunset, sunriseSunsetTs } from "./sun.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.SUN_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { compared: 0, handedOver: 0, notSent: 0 };

/** Runs op through the module (strict) and compares with the TypeScript body's answer. */
function compare(op: number, input: unknown[], want: () => unknown, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else if (/unpaired surrogate/.test((e as Error).message)) counts.notSent++;
    else fail(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.compared++;
  const d = differ(got, want());
  if (d) fail(`${label}: ${d}`);
}

const pick = <T>(rnd: () => number, list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const SPECIAL = [0, -0, 1, -1, 0.5, -0.5, 12, 24, 90, -90, 23.44, 360, 720, 1e300, -1e300, 1e-300, Number.NaN, Infinity, -Infinity, 180, 366, 365, 1e15, -1e15];
function num(rnd: () => number, span: number): number {
  const x = rnd();
  if (x < 0.15) return pick(rnd, SPECIAL);
  if (x < 0.3) return Math.round((rnd() * 2 - 1) * span);
  return (rnd() * 2 - 1) * span;
}

// ---- sunPlace, equationOfTime, sunriseSunset, heliodonLight -----------------------------------------------------------

const rnd = rng(0x5ea1);
for (let k = 0; k < ROUNDS; k++) {
  const v = { latitude: num(rnd, 100), dayOfYear: num(rnd, 400), hour: num(rnd, 60), north: num(rnd, 720) };
  compare(1210, [v], () => sunPlaceTs(v), `sunPlace ${JSON.stringify(v)}`);
  const eot = num(rnd, 400);
  compare(1211, [eot], () => equationOfTimeTs(eot), `equationOfTime ${eot}`);
  const lat = num(rnd, 100);
  const day = num(rnd, 400);
  compare(1212, [lat, day], () => sunriseSunsetTs(lat, day), `sunriseSunset ${lat} ${day}`);
  const sun = { altitude: num(rnd, 120), azimuth: num(rnd, 800) };
  compare(1216, [sun], () => heliodonLightTs(sun), `heliodonLight ${JSON.stringify(sun)}`);
}
for (const lat of SPECIAL) for (const day of [1, 60, 172, 355, 366, Number.NaN, 0]) {
  const v = { latitude: lat, dayOfYear: day, hour: 12, north: 0 };
  compare(1210, [v], () => sunPlaceTs(v), `sunPlace edge ${JSON.stringify(v)}`);
  compare(1212, [lat, day], () => sunriseSunsetTs(lat, day), `sunriseSunset edge ${lat} ${day}`);
}
for (let d = -2; d <= 400; d++) {
  compare(1211, [d], () => equationOfTimeTs(d), `equationOfTime ${d}`);
  for (const lat of [-89.5, -66.6, -23.44, 0, 23.44, 51.5, 66.6, 89.9]) compare(1212, [lat, d], () => sunriseSunsetTs(lat, d), `sunriseSunset ${lat} ${d}`);
}

// ---- dayOfYear: every month and day, and the months and days around them ----------------------------------------------

const DAY_VALUES: number[] = [];
for (let d = -40; d <= 420; d++) DAY_VALUES.push(d);
DAY_VALUES.push(0.5, 1.7, -0.5, 31.9, 1e8, 1e9, 1e12, 1e15, 1e15 + 1, -1e15, Number.NaN, Infinity, -Infinity, -0);
const MONTH_VALUES: number[] = [];
for (let m = -3000; m <= 3000; m++) MONTH_VALUES.push(m);
MONTH_VALUES.push(0.5, 1.9, -0.5, 1e6, -1e6, 1e7, -1e7, 1e15, -1e15, 1e15 + 1, Number.NaN, Infinity, -Infinity, -0);
for (const m of MONTH_VALUES) {
  for (const d of [1, 2, 15, 28, 29, 30, 31, 0, -1, 365, 1.5, -40, 1e8, 1e9, 1e12]) {
    compare(1213, [m, d], () => dayOfYearTs(m, d), `dayOfYear ${m} ${d}`);
  }
}
// leap years and years far either side: months that roll the year, every day of February in them
for (let y = -400; y <= 4000; y += 3) {
  const m = (y - 2025) * 12 + 2;
  compare(1213, [m, 29], () => dayOfYearTs(m, 29), `dayOfYear leap ${y}`);
  compare(1213, [m, 1], () => dayOfYearTs(m, 1), `dayOfYear year ${y}`);
}
for (let k = 0; k < ROUNDS; k++) {
  const m = rnd() < 0.5 ? Math.floor(rnd() * 25) : Math.round(num(rnd, 200000));
  const d = rnd() < 0.7 ? Math.floor(rnd() * 40) - 4 : Math.round(num(rnd, 3000000));
  compare(1213, [m, d], () => dayOfYearTs(m, d), `dayOfYear ${m} ${d}`);
}
for (const m of MONTH_VALUES) compare(1213, [m, 1.2e15], () => dayOfYearTs(m, 1.2e15), `dayOfYear past 1e15 ${m}`);

// ---- readHeliodonSun and heliodonFields -------------------------------------------------------------------------------

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_FIELD = [...MONTH_NAMES, "may", "", "Janus", "Sept", undefined, 3, true];
const DAY_FIELD = [1, 15, 31, 0, 32, 31.5, 1.5, "15", "9", Number.NaN, -3, undefined, true, false];
const TIME_FIELD = ["16:30", "4:30 PM", "4:30pm", " 9:05am", "12:00 AM", "12:00 PM", "0:00", "24:00", "23:59 pm", "13:00 am", "7:5", "7:05 x", "123:00", "12:60", "", "abc", " 9:00", "9:00 PM", "09:00 a", 12, undefined, "1:5 pm", "12:30:45"];
const ZONE_FIELD = ["GMT+01:00", "GMT-5:30", "GMT +10:00", "GMT+123:00", "GMT", "gmt+1:00", "GMT-08:00 Pacific", "(GMT-08:00) Pacific", "GMT+10:0", "", undefined, 5, "GMT+1:00 GMT-2:00", "GMT\t-0:45"];
const NUM_FIELD = [0, -0, 51.5, -33.9, 90, -90, 0.0001, 180, -180, 137.6, Number.NaN, Infinity, "51.5", undefined, true];
const NS_FIELD = ["N", "S", "n", undefined, "", 1];
const EW_FIELD = ["E", "W", "w", undefined, "", 0];
const BOOL_FIELD = [true, false, undefined, "yes", 1, 0];
for (let k = 0; k < ROUNDS; k++) {
  const f = new Map<string, unknown>();
  const put = (key: string, v: unknown): void => {
    if (v !== undefined || rnd() < 0.5) f.set(key, v);
  };
  put("__Latitude", pick(rnd, NUM_FIELD));
  put("__Longitude", pick(rnd, NUM_FIELD));
  put("__NorthSouth", pick(rnd, NS_FIELD));
  put("__EastWest", pick(rnd, EW_FIELD));
  put("Month", pick(rnd, MONTH_FIELD));
  put("Day", pick(rnd, DAY_FIELD));
  put("Time", pick(rnd, TIME_FIELD));
  put("UseSolarTime", pick(rnd, BOOL_FIELD));
  put("StdMeridian", pick(rnd, ZONE_FIELD));
  put("DaylightSavings", pick(rnd, BOOL_FIELD));
  const fields = f as Map<string, number | boolean | string>;
  compare(1214, [fields], () => readHeliodonSunTs(fields), `readHeliodonSun ${JSON.stringify([...f.entries()])}`);

  const next = {
    latitude: num(rnd, 90),
    month: rnd() < 0.9 ? 1 + Math.floor(rnd() * 12) : pick(rnd, [0, 13, 1.5, -1, Number.NaN]),
    day: 1 + Math.floor(rnd() * 31),
    hour: num(rnd, 30),
  };
  compare(1215, [fields, next], () => heliodonFieldsTs(fields, next), `heliodonFields ${JSON.stringify([...f.entries()])} ${JSON.stringify(next)}`);
}
// the Heliodon's own sun: a set of fields it writes (heliodonFields) read back (readHeliodonSun)
const fieldsOf = new Map<string, number | boolean | string>([
  ["__Latitude", 51.5],
  ["__NorthSouth", "N"],
  ["__Longitude", 0.1],
  ["__EastWest", "W"],
  ["Month", "June"],
  ["Day", 21],
  ["Time", "12:00"],
  ["StdMeridian", "GMT+00:00"],
  ["DaylightSavings", false],
  ["UseSolarTime", true],
]);
compare(1214, [fieldsOf], () => readHeliodonSunTs(fieldsOf), "readHeliodonSun worked example");
compare(1215, [fieldsOf, { latitude: 51.5, month: 6, day: 21, hour: 12 }], () => heliodonFieldsTs(fieldsOf, { latitude: 51.5, month: 6, day: 21, hour: 12 }), "heliodonFields worked example");

console.log(`sun: ${counts.compared} compared with the module, ${counts.handedOver} handed to the TypeScript, ${counts.notSent} not sent (a lone surrogate)`);

// ---- time: TypeScript against the module, warm -------------------------------------------------------------------------

function warm(f: () => unknown): number {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      f();
      calls++;
    } while (performance.now() - s < 200);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
}
const TIMED: [string, () => unknown, () => unknown][] = [
  ["sunPlace", () => sunPlaceTs({ latitude: 51.5, dayOfYear: 172, hour: 12.25, north: 0 }), () => wasm.strict(1210, [{ latitude: 51.5, dayOfYear: 172, hour: 12.25, north: 0 }])],
  ["dayOfYear", () => dayOfYearTs(6, 21), () => wasm.strict(1213, [6, 21])],
  ["readHeliodonSun", () => readHeliodonSunTs(fieldsOf), () => wasm.strict(1214, [fieldsOf])],
  ["heliodonFields", () => heliodonFieldsTs(fieldsOf, { latitude: 51.5, month: 6, day: 21, hour: 12 }), () => wasm.strict(1215, [fieldsOf, { latitude: 51.5, month: 6, day: 21, hour: 12 }])],
];
for (const [label, ts, mod] of TIMED) {
  const tsUs = warm(ts) * 1000;
  const modUs = warm(mod) * 1000;
  console.log(`${label}: TypeScript ${tsUs.toFixed(3)} µs, module ${modUs.toFixed(3)} µs (warm)`);
}
void dayOfYear;
void equationOfTime;
void heliodonFields;
void heliodonLight;
void readHeliodonSun;
void sunPlace;
void sunriseSunset;

for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `sunWasm: ${failures} failures` : "sunWasm: all match");
if (failures) process.exit(1);
