// Checks the model tide (tide.ts) under Node. Run from web/:
//   npx tsx packages/astro/src/tide.check.ts
// Over two months at a place the tide turns about every 6 hours 12 minutes, its biggest ranges are
// about the spring range and come the tide's age after new and full moon, its smallest about the
// neap range after the quarters, perigee springs are bigger than apogee springs, a diurnal
// setting makes a day's two high waters unequal, and the standard levels follow from the ranges.

import { apsides, phaseEvents, utc } from "./astro.ts";
import { defaultMeanLevel, tidalPull, tideHeight, tideHeightManyTs, tideHeightsKept, tideLevels, tideTurns, tideTurnsKept, type TideModel } from "./tide.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const model: TideModel = { springRange: 4.8, neapRange: 2.2, lag: 1.5, age: 1.5, diurnal: 0, meanLevel: defaultMeanLevel(4.8) };
const [lat, lon] = [50.4, -4.1];
const from = utc(2026, 3, 1);
const to = utc(2026, 5, 1);
const turns = tideTurns(from, to, lat, lon, model);
const highs = turns.filter((t) => t.kind === "high");
const lows = turns.filter((t) => t.kind === "low");

check(turns.every((t, i) => i === 0 || t.kind !== turns[i - 1].kind), "high and low waters take turns");
const gaps = highs.slice(1).map((h, i) => (h.ms - highs[i].ms) / 3_600_000);
const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
check(Math.abs(mean - 12.42) < 0.03 && gaps.every((g) => g > 11.6 && g < 13.3), `high waters come ${mean.toFixed(2)} hours apart on average (12.42)`);

// each tide's range: a high water to the low water after it
const ranges = highs.map((h) => {
  const low = lows.find((l) => l.ms > h.ms);
  return low ? { ms: h.ms, range: h.height - low.height } : null;
}).filter((r): r is { ms: number; range: number } => r !== null);
const biggest = Math.max(...ranges.map((r) => r.range));
const smallest = Math.min(...ranges.map((r) => r.range));
check(biggest > model.springRange * 0.95 && biggest < model.springRange * 1.35, `the biggest range is ${biggest.toFixed(2)} m (springs are ${model.springRange} m on average)`);
// the moon's distance and declination make some neaps much smaller than the mean (as the N2 and K2 tides do)
check(smallest > model.neapRange * 0.4 && smallest < model.neapRange * 1.05, `the smallest is ${smallest.toFixed(2)} m (neaps are ${model.neapRange} m on average)`);

// springs come the tide's age after new and full moon, neaps after the quarters
// over a year, so that the moon's nearness, which moves a single spring a day or two either way, averages out
const yearTo = utc(2027, 3, 1);
const yearTurns = tideTurns(from, yearTo, lat, lon, model);
const yearHighs = yearTurns.filter((t) => t.kind === "high");
const yearLows = yearTurns.filter((t) => t.kind === "low");
const yearRanges = yearHighs.map((h) => {
  const low = yearLows.find((l) => l.ms > h.ms && l.ms < h.ms + 9 * 3_600_000);
  return low ? { ms: h.ms, range: h.height - low.height } : null;
}).filter((r): r is { ms: number; range: number } => r !== null);
const phases = phaseEvents(from, yearTo - 5 * 86_400_000);
const lagOf = (ms: number, biggestNear: boolean): number => {
  const near = yearRanges.filter((r) => Math.abs(r.ms - ms) < 4.5 * 86_400_000);
  const pick = near.reduce((a, b) => ((biggestNear ? b.range > a.range : b.range < a.range) ? b : a));
  return (pick.ms - ms) / 86_400_000;
};
const rangeNear = (ms: number, biggestNear: boolean): number => {
  const near = yearRanges.filter((r) => Math.abs(r.ms - ms) < 4.5 * 86_400_000).map((r) => r.range);
  return biggestNear ? Math.max(...near) : Math.min(...near);
};
const springLags = phases.filter((p) => p.quarter % 2 === 0 && p.ms > from + 4 * 86_400_000).map((p) => lagOf(p.ms, true));
const neapLags = phases.filter((p) => p.quarter % 2 === 1 && p.ms > from + 4 * 86_400_000).map((p) => lagOf(p.ms, false));
const avg = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
check(springLags.length >= 20 && Math.abs(avg(springLags) - model.age) < 0.6, `springs come ${avg(springLags).toFixed(1)} days after new and full moon on average over a year (the tide's age is ${model.age})`);
check(neapLags.length >= 20 && Math.abs(avg(neapLags) - model.age) < 0.8, `neaps come ${avg(neapLags).toFixed(1)} days after the quarters on average`);
const meanSpring = avg(phases.filter((p) => p.quarter % 2 === 0 && p.ms > from + 4 * 86_400_000).map((p) => rangeNear(p.ms + model.age * 86_400_000, true)));
const meanNeap = avg(phases.filter((p) => p.quarter % 2 === 1 && p.ms > from + 4 * 86_400_000).map((p) => rangeNear(p.ms + model.age * 86_400_000, false)));
check(Math.abs(meanSpring - model.springRange) < model.springRange * 0.12 && Math.abs(meanNeap - model.neapRange) < model.neapRange * 0.25, `over the year springs average ${meanSpring.toFixed(2)} m and neaps ${meanNeap.toFixed(2)} m (set to ${model.springRange} and ${model.neapRange})`);

// high water follows the moon's passage by the lag: with no solar tide, exactly
{
  const lunarOnly: TideModel = { ...model, springRange: 3, neapRange: 3 };
  const t = tideTurns(from, from + 3 * 86_400_000, lat, lon, lunarOnly).filter((x) => x.kind === "high");
  const later: TideModel = { ...lunarOnly, lag: 3.5 };
  const t2 = tideTurns(from, from + 3 * 86_400_000, lat, lon, later).filter((x) => x.kind === "high");
  const shift = t2.map((x) => (x.ms - t.reduce((a, b) => (Math.abs(b.ms + 2 * 3_600_000 - x.ms) < Math.abs(a.ms + 2 * 3_600_000 - x.ms) ? b : a)).ms) / 3_600_000).filter((h) => Math.abs(h - 2) < 5);
  check(shift.length >= 4 && shift.every((h) => Math.abs(h - 2) < 0.15), `two hours more lag moves high water two hours later (${shift.map((h) => h.toFixed(2)).join(", ")})`);
}

// a spring tide near perigee is bigger than one near apogee
{
  const year = tideTurns(utc(2026, 1, 1), utc(2027, 1, 1), lat, lon, model);
  const hi = year.filter((t) => t.kind === "high");
  const aps = apsides(utc(2026, 1, 1), utc(2027, 1, 1));
  const near = (ms: number): number => Math.max(...hi.filter((h) => Math.abs(h.ms - ms) < 2 * 86_400_000).map((h) => h.height), 0);
  const syzygies = phaseEvents(utc(2026, 1, 3), utc(2026, 12, 28)).filter((p) => p.quarter % 2 === 0);
  const withApsis = (kind: "perigee" | "apogee"): number[] => syzygies.filter((p) => aps.some((a) => a.kind === kind && Math.abs(a.ms - p.ms) < 2.5 * 86_400_000)).map((p) => near(p.ms + model.age * 86_400_000));
  const peri = withApsis("perigee");
  const apo = withApsis("apogee");
  check(peri.length > 0 && apo.length > 0 && avg(peri) > avg(apo) + 0.25, `springs near perigee reach ${avg(peri).toFixed(2)} m, near apogee ${avg(apo).toFixed(2)} m`);
}

// a mixed tide: a day's two high waters differ, most when the moon is far from the equator
{
  const mixed: TideModel = { ...model, diurnal: 0.7 };
  const hi = tideTurns(from, to, lat, lon, mixed).filter((t) => t.kind === "high");
  const diffs = hi.slice(1).map((h, i) => Math.abs(h.height - hi[i].height));
  const plain = highs.slice(1).map((h, i) => Math.abs(h.height - highs[i].height));
  check(Math.max(...diffs) > 1 && Math.max(...plain) < 0.5, `with a diurnal part, successive high waters differ by up to ${Math.max(...diffs).toFixed(2)} m (${Math.max(...plain).toFixed(2)} m without)`);
}

const lv = tideLevels(model);
check(lv.mhws - lv.mlws === model.springRange && Math.abs(lv.mhwn - lv.mlwn - model.neapRange) < 1e-9 && lv.mlws > 0 && lv.mhws > lv.mhwn && lv.mhwn > lv.msl && lv.msl > lv.mlwn && lv.mlwn > lv.mlws, `the levels: MHWS ${lv.mhws.toFixed(2)}, MHWN ${lv.mhwn.toFixed(2)}, MSL ${lv.msl.toFixed(2)}, MLWN ${lv.mlwn.toFixed(2)}, MLWS ${lv.mlws.toFixed(2)} m`);
const pull = tidalPull(utc(2026, 3, 1));
check(pull.moon > 0.42 && pull.moon < 0.68 && pull.sun > 0.23 && pull.sun < 0.27 && pull.moon / pull.sun > 1.7 && pull.moon / pull.sun < 2.8, `the moon's pull raises ${pull.moon.toFixed(2)} m, the sun's ${pull.sun.toFixed(2)} m`);
check(Number.isFinite(tideHeight(utc(2026, 6, 1), -33.9, 151.2, { ...model, diurnal: 0.5 })), "the southern hemisphere has tides too");

// the frame memo (tideHeightsKept, tideTurnsKept): a first call makes the answers, a second answers them from the memo; both
// agree with the plain calls to the bit (Object.is), and a span of turns keeps its own copy
{
  const times = Array.from({ length: 300 }, (_, i) => utc(2026, 4, 1) + i * 45 * 60_000);
  const plainH = tideHeightManyTs(times, 51.5, -0.1, model);
  const first = tideHeightsKept(times, 51.5, -0.1, model);
  const second = tideHeightsKept(times, 51.5, -0.1, model);
  check(plainH.every((h, i) => Object.is(h, first[i]) && Object.is(h, second[i])), "the kept heights agree with the plain ones to the bit, first call and memo");
  const from = utc(2026, 4, 1);
  const plainT = tideTurns(from, from + 20 * 86_400_000, 51.5, -0.1, model);
  const keptT1 = tideTurnsKept(from, from + 20 * 86_400_000, 51.5, -0.1, model);
  const keptT2 = tideTurnsKept(from, from + 20 * 86_400_000, 51.5, -0.1, model);
  const same = (a: readonly { ms: number; height: number; kind: string }[], b: readonly { ms: number; height: number; kind: string }[]): boolean =>
    a.length === b.length && a.every((t, i) => Object.is(t.ms, b[i]!.ms) && Object.is(t.height, b[i]!.height) && t.kind === b[i]!.kind);
  check(same(plainT, keptT1) && same(plainT, keptT2) && keptT2 !== keptT1, `the kept turns agree with the plain ones (${plainT.length} turns) and each call gets its own array`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
