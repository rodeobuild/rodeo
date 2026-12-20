// Checks the Moon Year diagram under Node. Run from web/:
//   npx tsx src/features/studies/kinds/moonYear.check.ts
// The year's full moons at London, Sydney and Tromso fall where the moon's and the sun's yearly
// paths say they should: the full moon stands high when the sun stands low, the 24 December 2026
// full moon is a supermoon, and every plotted point lies inside its chart.

import { bounds, sound, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { fullMoonsOfYear, moonYear, sunNoonAltitudes, sunWash } from "./moonYear.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const monthOf = (ms: number, zone: number): number => new Date(ms + zone * 3_600_000).getUTCMonth() + 1;
const dayOf = (ms: number, zone: number): number => new Date(ms + zone * 3_600_000).getUTCDate();

// London 2026: thirteen full moons, the highest high in winter, the lowest low in summer
const lon2026 = fullMoonsOfYear(2026, 51.5, -0.13, 0);
check(lon2026.length === 13, `London 2026 has ${lon2026.length} full moons (13)`);
const highest = lon2026.reduce((a, b) => (b.altitude > a.altitude ? b : a));
const lowest = lon2026.reduce((a, b) => (b.altitude < a.altitude ? b : a));
check(highest.altitude > 58 && [12, 1].includes(highest.local.month), `highest ${highest.altitude.toFixed(1)} degrees on ${highest.local.day}/${highest.local.month} (over 58, December or January)`);
check(lowest.altitude < 16 && [6, 7].includes(lowest.local.month), `lowest ${lowest.altitude.toFixed(1)} degrees on ${lowest.local.day}/${lowest.local.month} (under 16, June or July)`);
const may = lon2026.filter((f) => f.local.month === 5).map((f) => f.local.day);
check(may.length === 2 && may.includes(1) && may.includes(31), `May 2026 has two full moons on ${may.join(" and ")} (1 and 31)`);

// supermoons: 24 December 2026 yes, 29/30 June 2026 no
const dec = lon2026.find((f) => f.local.month === 12);
const jun = lon2026.find((f) => f.local.month === 6);
check(!!dec && dec.km < 361_000, `24 December 2026 full moon is a supermoon at ${dec ? Math.round(dec.km) : "?"} km (under 361,000)`);
check(!!jun && jun.km >= 361_000, `the June 2026 full moon is not a supermoon at ${jun ? Math.round(jun.km) : "?"} km`);

// the sun's noon height at London: highest in June, lowest in December
const noon = sunNoonAltitudes(2026, 51.5, -0.13, 0, 1);
const june = noon.filter((s) => new Date(s.ms).getUTCMonth() === 5).map((s) => s.altitude);
const decSun = noon.filter((s) => new Date(s.ms).getUTCMonth() === 11).map((s) => s.altitude);
const peak = Math.max(...june);
const bottom = Math.min(...decSun);
check(Math.abs(peak - 61.9) < 0.3, `London sun at noon peaks at ${peak.toFixed(2)} degrees in June (61.9)`);
check(Math.abs(bottom - 15.1) < 0.3, `London sun at noon bottoms at ${bottom.toFixed(2)} degrees in December (15.1)`);

// Sydney: the highest full moon is in the southern winter
const syd = fullMoonsOfYear(2026, -33.87, 151.21, 10);
const sydHigh = syd.reduce((a, b) => (b.altitude > a.altitude ? b : a));
const sydMonth = monthOf(sydHigh.ms, 10);
check([6, 7].includes(sydMonth), `Sydney's highest full moon is on ${dayOf(sydHigh.ms, 10)}/${sydMonth} at ${sydHigh.altitude.toFixed(1)} degrees (June or July)`);

// the drawing: every plotted point inside its chart's rectangle
const SIZE = 180;
const W = SIZE;
const H = 0.42 * W;
const gap = 2.4 * 1.5;
const LH = 0.2 * W;
const lowTop = -gap;
const lowBottom = lowTop - LH;
const EPS = 0.01;
function plottedPoints(items: readonly Item[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (const it of items) {
    if (it.kind === "path" && !it.fill) out.push(...it.points);
    if (it.kind === "circle") out.push(it.center);
  }
  return out;
}
function inPanels(p: { x: number; y: number }): boolean {
  if (p.x > W + 1 || p.x < -1) return true; // the legend, beside the charts
  const upper = p.x >= -EPS && p.x <= W + EPS && p.y >= -EPS && p.y <= H + EPS;
  const lower = p.x >= -EPS && p.x <= W + EPS && p.y >= lowBottom - EPS && p.y <= lowTop + EPS;
  return upper || lower;
}
for (const [name, lat, lon, zone] of [
  ["London", 51.5, -0.13, 0],
  ["Sydney", -33.87, 151.21, 10],
  ["Quito", -0.18, -78.47, -5],
  ["Tromso", 69.65, 18.96, 1],
] as const) {
  const items = renderStudy(moonYear, { Latitude: lat, Longitude: lon, UtcOffset: zone, Year: 2026, Size: SIZE, Look: "scientific" });
  const outside = plottedPoints(items).filter((p) => !inPanels(p));
  check(outside.length === 0, `${name}: every plotted point lies in its chart (${plottedPoints(items).length} points${outside.length ? `, ${outside.length} outside` : ""})`);
  check(sound(items) === null, `${name}: the picture is sound`);
}

// the sun's wash: closed on the chart's right edge and bottom, every point inside the upper chart
for (const [name, lat, lon, zone] of [
  ["London", 51.5, -0.13, 0],
  ["Sydney", -33.87, 151.21, 10],
  ["Quito", -0.18, -78.47, -5],
  ["Tromso", 69.65, 18.96, 1],
] as const) {
  const wash = sunWash(2026, lat, lon, zone, SIZE);
  const inside = wash.outline.every((p) => p.x >= -EPS && p.x <= W + EPS && p.y >= -EPS && p.y <= H + EPS);
  const last = wash.curve[wash.curve.length - 1];
  const corner = wash.outline[wash.outline.length - 2];
  check(inside && Math.abs(last.x - W) < EPS && corner.x === W && corner.y === 0, `${name}: the sun's wash (${wash.outline.length} points) lies in the upper chart and closes on its right edge and bottom`);
}

// the text in the scientific look: no two boxes overlap, at two sizes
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
for (const size of [180, 100]) {
  const items = renderStudy(moonYear, { Latitude: 51.5, Longitude: -0.13, Year: 2026, Look: "scientific", Size: size });
  const clash = overlapping(items);
  check(clash.length === 0, `scientific, London 2026, Size ${size}: no overlapping text${clash.length ? ` (${clash.slice(0, 6).join("; ")})` : ""}`);
}

// the leap year builds, the hard settings draw sound pictures, and the item count stays under 400
let soundOk = true;
let worst = 0;
const combos: Record<string, string | number | boolean>[] = [];
for (const look of ["scientific", "clean", "abstract"]) for (const sz of [20, 100, 180, 2000]) {
  combos.push({ Look: look, Size: sz });
  combos.push({ Look: look, Size: sz, Latitude: -89.9, Longitude: 0, UtcOffset: 14 });
  combos.push({ Look: look, Size: sz, Latitude: 89.9, Longitude: 0, Year: 1900, Distance: false, NewMoons: false });
  combos.push({ Look: look, Size: sz, Year: 2100, Latitude: -33.87, Longitude: 151.21, UtcOffset: 10, Date: "2024-02-29" });
  combos.push({ Look: look, Size: sz, Year: 2024, Latitude: 69.65, Longitude: 18.96, UtcOffset: 1, HandDrawn: true, Palette: "night" });
}
for (const given of combos) {
  const items = renderStudy(moonYear, given);
  const bad = sound(items);
  if (bad) {
    soundOk = false;
    console.log(`  ${JSON.stringify(given)}: ${bad}`);
  }
  worst = Math.max(worst, items.length);
}
check(soundOk, `${combos.length} settings (looks, sizes, polar, southern, years 1900 and 2100, leap years) draw sound pictures`);
const leap = renderStudy(moonYear, { Year: 2024, Latitude: 51.5, Longitude: -0.13 });
check(sound(leap) === null && leap.length < 400, `leap year 2024 builds (${leap.length} items)`);
check(worst < 400, `the largest picture has ${worst} items (under 400)`);
const abstractText = renderStudy(moonYear, { Look: "abstract" }).filter((it) => it.kind === "text").length;
check(abstractText === 0, "the abstract look draws no text");

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
