// Checks astro.ts under Node. Run from web/:
//   npx tsx src/features/studies/astro.check.ts
// The sun's and the moon's places against worked examples in Meeus' Astronomical Algorithms, the
// instants of phases against published almanac times (US Naval Observatory, NAOJ), an apogee, the
// seasons, and that risings, settings and the sky's angles hang together. Nothing is drawn.

import { apsides, dayOfYear, daysInMonth, equationOfTime, moonPassage, moonPhase, moonPosition, moonSky, phaseEvents, phaseName, seasons, solarSky, sunDay, sunPassage, sunPosition, sunSky, utc, wrap180 } from "./astro.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const within = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const minutes = (a: number, b: number): number => Math.abs(a - b) / 60_000;
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

// Meeus example 25.a: 1992 October 13, 0h: the sun's longitude 199.909, RA 198.381, declination -7.785
{
  const s = sunPosition(utc(1992, 10, 13));
  check(within(s.lon, 199.909, 0.03), `sun's longitude 1992-10-13: ${s.lon.toFixed(3)} (199.909)`);
  check(within(s.ra, 198.381, 0.03) && within(s.dec, -7.785, 0.02), `sun's RA and declination: ${s.ra.toFixed(3)}, ${s.dec.toFixed(3)} (198.381, -7.785)`);
}

// Meeus example 47.a: 1992 April 12, 0h: the moon's longitude 133.163, latitude -3.229, 368,410 km, RA 134.688, declination 13.768
{
  const m = moonPosition(utc(1992, 4, 12));
  check(within(m.lon, 133.163, 0.08), `moon's longitude 1992-04-12: ${m.lon.toFixed(3)} (133.163)`);
  check(within(m.lat, -3.229, 0.05), `moon's latitude: ${m.lat.toFixed(3)} (-3.229)`);
  check(within(m.km, 368_410, 1200), `moon's distance: ${Math.round(m.km)} km (368,410)`);
  check(within(m.ra, 134.688, 0.1) && within(m.dec, 13.768, 0.06), `moon's RA and declination: ${m.ra.toFixed(3)}, ${m.dec.toFixed(3)} (134.688, 13.768)`);
}

// published phase instants, UTC
const PHASES: readonly (readonly [number, 0 | 1 | 2 | 3, string])[] = [
  [utc(2000, 1, 6, 18 + 14 / 60), 0, "new moon 2000-01-06 18:14"],
  [utc(2017, 8, 21, 18 + 30 / 60), 0, "new moon 2017-08-21 18:30 (the eclipse)"],
  [utc(2019, 1, 21, 5 + 16 / 60), 2, "full moon 2019-01-21 05:16"],
  [utc(2024, 4, 8, 18 + 21 / 60), 0, "new moon 2024-04-08 18:21 (the eclipse)"],
  [utc(2026, 1, 3, 10 + 3 / 60), 2, "full moon 2026-01-03 10:03"],
  [utc(2026, 1, 18, 19 + 52 / 60), 0, "new moon 2026-01-18 19:52"],
  [utc(2026, 1, 26, 4 + 47 / 60), 1, "first quarter 2026-01-26 04:47"],
  [utc(2026, 2, 1, 22 + 9 / 60), 2, "full moon 2026-02-01 22:09"],
  [utc(2026, 2, 9, 12 + 43 / 60), 3, "last quarter 2026-02-09 12:43"],
  [utc(2026, 5, 16, 20 + 1 / 60), 0, "new moon 2026-05-16 20:01"],
];
for (const [ms, quarter, what] of PHASES) {
  const found = phaseEvents(ms - 2 * 86_400_000, ms + 2 * 86_400_000).filter((e) => e.quarter === quarter);
  check(found.length === 1 && minutes(found[0].ms, ms) < 20, `${what}: ${found.map((e) => iso(e.ms)).join(", ") || "none found"}`);
}

// a year has 12 or 13 of each phase, in order, about a week apart
{
  const events = phaseEvents(utc(2026, 1, 1), utc(2027, 1, 1));
  const counts = [0, 1, 2, 3].map((q) => events.filter((e) => e.quarter === q).length);
  check(counts.every((n) => n === 12 || n === 13), `2026 has ${counts.join(", ")} new, first-quarter, full and last-quarter moons`);
  const gaps = events.slice(1).map((e, i) => (e.ms - events[i].ms) / 86_400_000);
  check(gaps.every((g) => g > 6 && g < 8.6) && events.every((e, i) => i === 0 || e.quarter === (events[i - 1].quarter + 1) % 4), "the phases follow one another 6 to 8.6 days apart");
  const full = events.filter((e) => e.quarter === 2).map((e) => iso(e.ms).slice(0, 10));
  check(full.includes("2026-05-01") && full.includes("2026-05-31"), `May 2026 has two full moons: ${full.filter((d) => d.startsWith("2026-05")).join(", ")}`);
}

// phases at an instant
{
  const full = moonPhase(utc(2026, 1, 3, 10));
  const fresh = moonPhase(utc(2026, 1, 18, 20));
  const quarter = moonPhase(utc(2026, 1, 26, 5));
  check(full.lit > 0.995 && full.name === "Full Moon", `lit ${full.lit.toFixed(3)} at full moon, named ${full.name}`);
  check(fresh.lit < 0.005 && fresh.name === "New Moon", `lit ${fresh.lit.toFixed(3)} at new moon, named ${fresh.name}`);
  check(within(quarter.lit, 0.5, 0.02) && quarter.waxing && quarter.name === "First Quarter", `lit ${quarter.lit.toFixed(3)} at first quarter, waxing`);
  check(phaseName(45) === "Waxing Crescent" && phaseName(135) === "Waxing Gibbous" && phaseName(225) === "Waning Gibbous" && phaseName(315) === "Waning Crescent", "the phases between are named");
}

// Meeus example 50.a: the apogee of 1988 October 7, 20:30, at 406,476 km
{
  const a = apsides(utc(1988, 10, 1), utc(1988, 10, 14)).filter((x) => x.kind === "apogee");
  check(a.length === 1 && minutes(a[0].ms, utc(1988, 10, 7, 20.5)) < 240 && within(a[0].km, 406_476, 1500), `apogee 1988-10-07 20:30 at 406,476 km: ${a.map((x) => `${iso(x.ms)} ${Math.round(x.km)} km`).join(", ")}`);
  const year = apsides(utc(2026, 1, 1), utc(2027, 1, 1));
  const peri = year.filter((x) => x.kind === "perigee");
  const apo = year.filter((x) => x.kind === "apogee");
  check(peri.length >= 13 && peri.length <= 14 && apo.length >= 13 && apo.length <= 14, `2026 has ${peri.length} perigees and ${apo.length} apogees`);
  check(peri.every((x) => x.km > 355_000 && x.km < 371_000) && apo.every((x) => x.km > 404_000 && x.km < 407_500), "perigees lie 355,000 to 371,000 km off, apogees 404,000 to 407,500 km");
}

// the seasons of 2026: 20 March 14:46, 21 June 08:24, 23 September 00:05, 21 December 20:50
{
  const s = seasons(2026);
  const want = { march: utc(2026, 3, 20, 14 + 46 / 60), june: utc(2026, 6, 21, 8 + 24 / 60), september: utc(2026, 9, 23, 5 / 60), december: utc(2026, 12, 21, 20 + 50 / 60) };
  for (const k of ["march", "june", "september", "december"] as const) check(minutes(s[k], want[k]) < 30, `${k} 2026: ${iso(s[k])} (${iso(want[k])})`);
}

// London, 21 June 2026: sunrise 03:43, sunset 20:21 UTC, the sun 62 degrees up at noon, rising in the north-east
{
  const day = sunPassage(utc(2026, 6, 21), 51.5, -0.13);
  check(day.rise !== null && minutes(day.rise, utc(2026, 6, 21, 3 + 43 / 60)) < 4, `London sunrise 21 June: ${day.rise === null ? "none" : iso(day.rise)} (03:43)`);
  check(day.set !== null && minutes(day.set, utc(2026, 6, 21, 20 + 21 / 60)) < 4, `London sunset 21 June: ${day.set === null ? "none" : iso(day.set)} (20:21)`);
  check(within(day.transitAltitude, 61.9, 0.2), `the sun's noon altitude: ${day.transitAltitude.toFixed(2)} (61.9)`);
  check(day.riseAzimuth !== null && within(day.riseAzimuth, 49, 1.5) && day.setAzimuth !== null && within(day.setAzimuth, 311, 1.5), `it rises at ${day.riseAzimuth?.toFixed(1)} and sets at ${day.setAzimuth?.toFixed(1)} (49, 311)`);
  const d = sunDay(2026, 6, 21, 51.5, -0.13, 1);
  const rs = d.crossing(-0.833);
  check(rs !== "up" && rs !== "down" && within(rs.rise, 4 + 43 / 60, 0.05) && within(rs.set, 21 + 21 / 60, 0.05), `sunDay by British Summer Time: ${rs === "up" || rs === "down" ? rs : `${rs.rise.toFixed(2)} to ${rs.set.toFixed(2)}`} (4.72 to 21.35)`);
  check(within(d.noon, 13 + 2 / 60, 0.03) && within(d.noonAltitude, 61.9, 0.2), `clock noon ${d.noon.toFixed(3)} (13.03), ${d.noonAltitude.toFixed(2)} up`);
  check(d.crossing(-18) === "up", "no astronomical night in London at midsummer");
  const polar = sunDay(2026, 6, 21, 78, 15, 2);
  const dark = sunDay(2026, 12, 21, 78, 15, 1);
  check(polar.crossing(-0.833) === "up" && dark.crossing(-0.833) === "down", "midnight sun and polar night at 78 north");
  // the solar-time place agrees with the instant's at the sun's highest
  const solar = solarSky(d.declination, 12, 51.5);
  const real = sunSky(day.transit, 51.5, -0.13);
  check(within(solar.altitude, real.altitude, 0.05) && within(wrap180(solar.azimuth - real.azimuth), 0, 0.5), `solar noon by declination: ${solar.altitude.toFixed(2)} at ${solar.azimuth.toFixed(1)}; by instant ${real.altitude.toFixed(2)} at ${real.azimuth.toFixed(1)}`);
  check(within(solarSky(d.declination, 6, 51.5).azimuth, 90, 20) && solarSky(d.declination, 18, 51.5).azimuth > 250, "east in the morning, west in the evening");
}

// the equation of time: about -14 minutes in mid February, +16 in early November, near 0 in mid April
check(within(equationOfTime(utc(2026, 2, 11, 12)), -14.2, 0.4) && within(equationOfTime(utc(2026, 11, 3, 12)), 16.4, 0.4) && within(equationOfTime(utc(2026, 4, 15, 12)), 0, 0.5), `equation of time: ${equationOfTime(utc(2026, 2, 11, 12)).toFixed(1)}, ${equationOfTime(utc(2026, 11, 3, 12)).toFixed(1)}, ${equationOfTime(utc(2026, 4, 15, 12)).toFixed(1)} min`);

// the moon over London: a full moon rises about sunset and stands highest about midnight, opposite the sun; a winter full
// moon rides high and a summer one low
{
  const winter = moonPassage(utc(2026, 1, 3, 12), 51.5, -0.13);
  const summer = moonPassage(utc(2026, 6, 29, 12), 51.5, -0.13);
  check(winter.rise !== null && minutes(winter.rise, utc(2026, 1, 3, 16)) < 90, `the full moon of 3 January rises near sunset: ${winter.rise === null ? "none" : iso(winter.rise)}`);
  check(minutes(winter.transit, utc(2026, 1, 4, 0)) < 90, `and is highest near midnight: ${iso(winter.transit)}`);
  check(winter.transitAltitude > 58 && summer.transitAltitude < 20, `a winter full moon rides high (${winter.transitAltitude.toFixed(1)}), a summer one low (${summer.transitAltitude.toFixed(1)})`);
  const sky = moonSky(winter.transit, 51.5, -0.13);
  check(within(wrap180(sky.azimuth - 180), 0, 1.5), `it is due south when highest: ${sky.azimuth.toFixed(1)}`);
  // over a month the moon rises later each day, about 50 minutes on average
  let last: number | null = null;
  const gaps: number[] = [];
  for (let day = 1; day <= 28; day++) {
    const p = moonPassage(utc(2026, 3, day), 51.5, -0.13);
    if (p.rise !== null && last !== null && p.rise - last > 3_600_000) gaps.push((p.rise - last) / 3_600_000);
    if (p.rise !== null) last = p.rise;
  }
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  check(within(mean, 24.84, 0.25), `moonrise comes ${mean.toFixed(2)} hours after the last on average (24.84)`);
}

check(daysInMonth(2024, 2) === 29 && daysInMonth(2026, 2) === 28 && dayOfYear(2026, 12, 31) === 365 && dayOfYear(2024, 3, 1) === 61, "calendar: leap years and the day of the year");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
