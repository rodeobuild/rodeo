// Checks the Sun Chart (sunChart.ts) under Node. Run from web/:
//   npx tsx src/features/studies/kinds/sunChart.check.ts
// The sun's track is checked against the noon altitudes of known days (90 minus the gap between the
// latitude and the declination), the chart's curves are checked to stay inside the plot, the skyline
// is read, and the midnight sun and the polar night are checked to be noted in words.

import { bounds, sound, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { LOOKS, PALETTES } from "@rodeo.build/site/style";
import { acrossAt, chartHeight, parseSkyline, sunChart, sunTrack, type Track } from "./sunChart.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The highest point of a track. */
function highest(track: readonly Track[]): Track {
  let best: Track = { azimuth: 0, altitude: -1 };
  for (const s of track) if (s.altitude > best.altitude) best = s;
  return best;
}

// the noon altitude is 90 - |latitude - declination|, at north when the sun is south of the place (and the reverse)
const june = highest(sunTrack(23.44, 51.5));
check(Math.abs(june.altitude - 61.94) < 0.3 && Math.abs(june.azimuth - 180) < 2, `June solstice at 51.5 N: highest ${june.altitude.toFixed(2)} deg at bearing ${june.azimuth.toFixed(1)} (61.9, 180)`);
const equinox = highest(sunTrack(0, 51.5));
check(Math.abs(equinox.altitude - 38.5) < 0.3, `equinox at 51.5 N: highest ${equinox.altitude.toFixed(2)} deg (38.5)`);
const december = highest(sunTrack(-23.44, -33.9));
const northish = Math.min(december.azimuth, 360 - december.azimuth);
check(Math.abs(december.altitude - 79.5) < 0.3 && northish < 2, `December solstice at 33.9 S: highest ${december.altitude.toFixed(2)} deg at bearing ${december.azimuth.toFixed(1)} (79.5, north)`);
check(acrossAt(200, 51.5) === 200 && acrossAt(200, -33.9) === -160 && acrossAt(0, -33.9) === 0, `bearings across the chart: north ${acrossAt(200, 51.5).toFixed(0)}, south ${acrossAt(200, -33.9).toFixed(0)} (-160: east on the right)`);

// every curve stays inside the plot, with 0.01 mm of tolerance
const W = 160;
const H = chartHeight(W);
for (const lat of [51.5, -33.9, 0, 69.6, 85]) {
  const items: Item[] = renderStudy(sunChart, { Latitude: lat, Look: "scientific", Palette: "ink", Skyline: "90:8, 180:12, 270:6" });
  let points = 0;
  let outside = 0;
  for (const it of items) {
    if (it.kind !== "path") continue;
    for (const q of it.points) {
      points++;
      if (q.x < -0.01 || q.x > W + 0.01 || q.y < -0.01 || q.y > H + 0.01) outside++;
    }
  }
  check(outside === 0 && points > 0, `curves at latitude ${lat}: ${points} points, ${outside} outside the plot (${W} x ${H.toFixed(1)} mm)`);
}

// the skyline: pairs that parse, the rest left out
const sky = parseSkyline("90:8, 180:12 junk 270:6");
check(sky.length === 3 && sky[0].bearing === 90 && sky[2].altitude === 6, `skyline "90:8, 180:12 junk 270:6" gives ${sky.length} pairs`);
check(parseSkyline("").length === 0, `an empty skyline gives ${parseSkyline("").length} pairs`);
check(parseSkyline("400:95")[0].altitude === 90 && parseSkyline("400:95")[0].bearing === 40, `a skyline pair is kept within its limits: bearing 400 is ${parseSkyline("400:95")[0].bearing}, altitude 95 is ${parseSkyline("400:95")[0].altitude}`);

// the midnight sun and the polar night are named, and nothing breaks
const sun = renderStudy(sunChart, { Latitude: 69.6, Longitude: 18.96, UtcOffset: 1, Date: "2026-06-21" });
const dark = renderStudy(sunChart, { Latitude: 69.6, Longitude: 18.96, UtcOffset: 1, Date: "2026-12-21" });
const words = (items: Item[]): string => items.map((it) => (it.kind === "text" ? it.text : "")).join(" | ");
check(sound(sun) === null && words(sun).includes("does not set"), `69.6 N in June: no bad item, and the notes say the sun does not set`);
check(sound(dark) === null && words(dark).includes("does not rise"), `69.6 N in December: no bad item, and the notes say the sun does not rise`);

// every setting in every look and palette, by hand or not: sound, under the item limit, and the looks
const settings: Record<string, string | number | boolean>[] = [
  {},
  { Latitude: -33.9, Longitude: 151.21, UtcOffset: 10, Place: "Sydney", Date: "2026-12-21" },
  { Latitude: 69.6, Longitude: 18.96, UtcOffset: 1, Date: "2026-06-21", Paths: "months", Skyline: "90:8, 180:12, 270:6" },
  { Latitude: 85, Date: "2026-03-20", Paths: "day" },
  { Latitude: 0, Longitude: -78.47, UtcOffset: -5, Date: "2026-09-22", HourLines: false },
  { Size: 20, TextSize: 12, Date: "2026-02-29" },
  { Size: 2000, Skyline: "not numbers" },
];
let worst = 0;
let bad = "";
for (const s of settings)
  for (const pal of PALETTES)
    for (const look of LOOKS)
      for (const hand of [false, true]) {
        const items = renderStudy(sunChart, { ...s, Palette: pal.key, Look: look.value, HandDrawn: hand });
        const problem = sound(items);
        worst = Math.max(worst, items.length);
        if (problem || items.length > 1500) bad += ` [${JSON.stringify(s)} ${pal.key} ${look.value} hand=${hand}: ${problem ?? `${items.length} items`}]`;
      }
check(bad === "", `every setting, palette, look and hand-drawn: sound and under 1500 items (most items ${worst})${bad}`);

const abstract = renderStudy(sunChart, { Look: "abstract" });
const scientific = renderStudy(sunChart, { Look: "scientific" });
check(!abstract.some((it) => it.kind === "text"), `the abstract look has no text (${abstract.length} items)`);
check(scientific.some((it) => it.kind === "text"), `the scientific look has text (${scientific.filter((it) => it.kind === "text").length} texts)`);

// the size: the chart is as wide as its Size
const wide = (size: number): number => Math.max(...renderStudy(sunChart, { Size: size, Look: "clean" }).flatMap((it) => (it.kind === "path" ? it.points.map((q) => q.x) : [0])));
const ratio = wide(320) / wide(160);
check(Math.abs(ratio - 2) < 0.03, `twice the Size makes the chart about twice as wide: ratio ${ratio.toFixed(3)}`);
const bx = bounds(scientific);
check(bx !== null && bx.x1 - bx.x0 > W * 0.9, `the scientific figure is ${bx ? (bx.x1 - bx.x0).toFixed(0) : 0} mm across at Size 160`);

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
