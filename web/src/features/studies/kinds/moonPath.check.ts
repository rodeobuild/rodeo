// Checks the Moon Path diagram under Node. Run from web/:
//   npx tsx src/features/studies/kinds/moonPath.check.ts
// The night's track must rise, cross and set where the moon does for London in January, stay low in
// a June full moon, and climb high on the December full moon against the June one. Every drawn track
// point must lie in the dome, and the text must not overlap in the scientific look.

import { utc } from "@rodeo.build/astro/astro";
import { bounds, sound, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { PALETTES } from "@rodeo.build/site/style";
import { moonNight, moonPath, seasonFullMoons } from "./moonPath.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const LONDON = { Latitude: 51.5, Longitude: -0.13, UtcOffset: 0, Place: "London" };
const MIN = 60_000;

// the night of 3 January 2026 in London: the moon at its highest, rising and setting
const jan = moonNight(utc(2026, 1, 3, 12), 51.5, -0.13);
const points = jan.runs.flatMap((r) => r.points);
const top = points.reduce((a, b) => (b.altitude > a.altitude ? b : a));
check(Math.abs(top.altitude - 63.4) < 1.5, `highest sample ${top.altitude.toFixed(2)} degrees (63.4)`);
check(Math.abs(top.ms - utc(2026, 1, 4, 0 + 44 / 60)) < 25 * MIN, `highest at ${new Date(top.ms).toISOString().slice(11, 16)} UTC (00:44)`);
const rising = jan.runs[0].points[0];
check(jan.runs[0].rise && Math.abs(rising.ms - utc(2026, 1, 3, 15 + 55 / 60)) < 20 * MIN, `first above the horizon at ${new Date(rising.ms).toISOString().slice(11, 16)} UTC (15:55)`);
const lastOfFirst = jan.runs[0].points[jan.runs[0].points.length - 1];
check(rising.azimuth > 35 && rising.azimuth < 65, `rises at bearing ${rising.azimuth.toFixed(0)} (north-east, 049)`);
check(lastOfFirst.azimuth > 295 && lastOfFirst.azimuth < 330, `sets at bearing ${lastOfFirst.azimuth.toFixed(0)} (north-west, 311)`);
check(points.some((p) => p.azimuth > 165 && p.azimuth < 195), "the track passes through the south");

// a summer full moon stays low
const jun = moonNight(utc(2026, 6, 29, 12), 51.5, -0.13);
const junTop = Math.max(...jun.runs.flatMap((r) => r.points.map((p) => p.altitude)), jun.transit.altitude);
check(junTop < 20, `the night of 29 June 2026 peaks at ${junTop.toFixed(1)} degrees (under 20)`);

// the year's four full moons: December high, June low
const four = seasonFullMoons(2026, 51.5, -0.13, 0);
const winter = four.find((f) => f.name === "Winter");
const summer = four.find((f) => f.name === "Summer");
check(four.length === 4 && !!winter && !!summer, `Compare: year picks four full moons (${four.map((f) => f.name).join(", ")})`);
if (winter && summer) {
  const gap = winter.night.transit.altitude - summer.night.transit.altitude;
  check(gap > 35, `winter full moon ${winter.night.transit.altitude.toFixed(1)} degrees, summer ${summer.night.transit.altitude.toFixed(1)}: ${gap.toFixed(1)} degrees higher (over 35)`);
}

// the track and the dome: every drawn track point within the horizon circle
const R = (size: number): number => size / 2;
function trackPointsOf(items: readonly Item[], ink: string): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (const it of items) {
    if (it.kind === "path" && !it.fill) out.push(...it.points);
    // the hour ticks are in the palette's ink; the sky's own grid ticks sit outside the horizon on purpose
    if (it.kind === "strokes" && it.pen.color === ink) for (const [a, b] of it.segments) out.push(a, b);
  }
  return out;
}
const dates = ["2026-01-03", "2026-06-29"];
const modes = ["none", "month", "year"];
const lats: [number, number][] = [[51.5, -0.13], [-33.9, 151.2], [0, 0], [69.6, 19], [80, 0]];
let dome = true;
let domeCount = 0;
for (const [lat, lon] of lats) for (const date of dates) for (const compare of modes) {
  const items = renderStudy(moonPath, { Latitude: lat, Longitude: lon, Date: date, Compare: compare, Size: 110 });
  for (const p of trackPointsOf(items, PALETTES[0].ink)) {
    domeCount++;
    if (Math.hypot(p.x, p.y) > R(110) + 0.01) dome = false;
  }
}
check(dome, `every drawn track point lies in the dome (${domeCount} points, 5 latitudes, 2 dates, 3 modes)`);

// Tromso: the notes say what the moon does
for (const date of ["2026-01-03", "2026-06-29"]) {
  const given = { Latitude: 69.65, Longitude: 18.96, UtcOffset: 1, Place: "Tromso", Date: date };
  const items = renderStudy(moonPath, given);
  check(sound(items) === null, `Tromso on ${date} draws sound items`);
  const night = moonNight(utc(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10)), 12), 69.65, 18.96);
  const notes = items.flatMap((it) => (it.kind === "text" ? [it.text] : []));
  const said = night.runs.length === 0 ? notes.some((t) => t.includes("does not rise")) : true;
  const sayOther = night.runs.length === 0 || night.runs.every((r) => r.rise && r.set) || notes.some((t) => /does not|up all night|up at noon/.test(t));
  check(said && sayOther, `Tromso on ${date}: ${night.runs.length} runs; the notes say so`);
}

// the text in the scientific look: no two boxes overlap
function overlapping(items: readonly Item[]): string[] {
  const boxes = items.flatMap((it) => {
    if (it.kind !== "text") return [];
    const b = bounds([it]);
    return b ? [{ t: it.text, b }] : [];
  });
  const out: string[] = [];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].b;
      const c = boxes[j].b;
      if (a.x0 < c.x1 - 0.05 && c.x0 < a.x1 - 0.05 && a.y0 < c.y1 - 0.05 && c.y0 < a.y1 - 0.05) out.push(`"${boxes[i].t}" / "${boxes[j].t}"`);
    }
  return out;
}
for (const size of [110, 70]) {
  const items = renderStudy(moonPath, { ...LONDON, Date: "2026-01-03", Compare: "none", Look: "scientific", Size: size });
  const clash = overlapping(items);
  check(clash.length === 0, `scientific, London 3 Jan, Size ${size}: no overlapping text${clash.length ? ` (${clash.join("; ")})` : ""}`);
}

// the date beside each year-mode disc, and the year and month views: no two texts overlap at Size 110
for (const compare of ["year", "month"]) for (const date of ["2026-01-03", "2026-06-29"]) {
  const items = renderStudy(moonPath, { ...LONDON, Date: date, Compare: compare, Look: "scientific", Size: 110 });
  const clash = overlapping(items);
  check(clash.length === 0, `scientific, London ${date}, Compare ${compare}, Size 110: no overlapping text${clash.length ? ` (${clash.slice(0, 6).join("; ")})` : ""}`);
}

// the three looks and every palette, and the hard settings, draw sound pictures under the item limit
let soundOk = true;
let worst = 0;
let noTextInAbstract = true;
let textInScientific = true;
const hard = [
  { Latitude: -33.9, Longitude: 151.2, UtcOffset: 10 },
  { Latitude: 69.6, Longitude: 19 },
  { Latitude: 89.9, Longitude: 0 },
  { Latitude: -89.9, Longitude: 0 },
];
for (const look of ["scientific", "clean", "abstract"]) for (const pal of PALETTES) for (const compare of modes) for (const extra of [{}, ...hard]) {
  for (const size of [20, 110, 2000]) {
    const items = renderStudy(moonPath, { ...LONDON, ...extra, Look: look, Palette: pal.key, Compare: compare, Date: "2024-02-29", Size: size, HandDrawn: size === 110 && pal.key === "ink" });
    const bad = sound(items);
    if (bad) {
      soundOk = false;
      console.log(`  ${look} ${pal.key} ${compare} size ${size}: ${bad}`);
    }
    worst = Math.max(worst, items.length);
    const texts = items.filter((it) => it.kind === "text").length;
    if (look === "abstract" && texts > 0) noTextInAbstract = false;
    if (look === "scientific" && size === 110 && pal.key === "ink" && texts === 0) textInScientific = false;
  }
}
check(soundOk, "every look, palette, compare mode and hard setting (southern, polar, Size 20 and 2000, leap day) draws sound items");
check(noTextInAbstract, "the abstract look draws no text");
check(textInScientific, "the scientific look draws text");
check(worst < 400, `the largest picture has ${worst} items (under 400)`);

// a moon that is up or down all day: the notes say so, and the picture is still sound
const polarUp = moonNight(utc(2026, 6, 21, 12), 85, 0);
console.log(`info polar moon runs at 85N on 21 June: ${polarUp.runs.length}`);
const polarItems = renderStudy(moonPath, { Latitude: 85, Longitude: 0, Date: "2026-06-21" });
check(sound(polarItems) === null, "polar night and day: the picture is sound");

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
