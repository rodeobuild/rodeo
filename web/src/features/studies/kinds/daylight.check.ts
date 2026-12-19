// Checks the Daylight study (daylight.ts) under Node. Run from web/:
//   npx tsx src/features/studies/kinds/daylight.check.ts
// The day's sunrise, sunset and length are checked against London's almanac times, summer time is
// checked to move the clock an hour between its two change days, the arctic days that stay up or down
// are found, the bands are checked to stay inside the chart and the ring, and every setting is drawn.

import { bounds, sound, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { LOOKS, PALETTES } from "@rodeo.build/site/style";
import { dayLight, daylight, sampledDays, summerTimeChanges, yearDays } from "./daylight.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const hm = (h: number): string => `${Math.floor(h)}:${String(Math.round((h - Math.floor(h)) * 60)).padStart(2, "0")}`;

// London, zone 0: the almanac gives sunrise 03:43 and sunset 20:21 on 21 June 2026, 7 h 50 min of
// daylight on 21 December and 12 h 08 min on the March equinox (the 20th)
const lon = { lat: 51.5, lng: -0.13, zone: 0 };
const june = dayLight(2026, 6, 21, lon.lat, lon.lng, lon.zone);
if (typeof june === "string") throw new Error("London has a day that is up or down all day");
check(Math.abs(june.rise - (3 + 43 / 60)) < 4 / 60 && Math.abs(june.set - (20 + 21 / 60)) < 4 / 60, `London 21 June 2026: sunrise ${hm(june.rise)}, sunset ${hm(june.set)} (03:43, 20:21)`);
check(Math.abs(june.length - (16 + 38 / 60)) < 6 / 60, `London 21 June 2026: ${hm(june.length)} of daylight (16:38)`);
const dec = dayLight(2026, 12, 21, lon.lat, lon.lng, lon.zone);
check(typeof dec === "object" && Math.abs(dec.length - (7 + 50 / 60)) < 6 / 60, `London 21 December 2026: ${typeof dec === "object" ? hm(dec.length) : dec} of daylight (7:50)`);
const march = dayLight(2026, 3, 20, lon.lat, lon.lng, lon.zone);
check(typeof march === "object" && Math.abs(march.length - (12 + 10 / 60)) < 8 / 60, `London 20 March 2026: ${typeof march === "object" ? hm(march.length) : march} of daylight (12:10, within 8 min)`);

// summer time: the clock is an hour on from the change days' span, and December is untouched
const summerJune = dayLight(2026, 6, 21, lon.lat, lon.lng, lon.zone, true);
const summerDec = dayLight(2026, 12, 21, lon.lat, lon.lng, lon.zone, true);
check(typeof summerJune === "object" && typeof june === "object" && Math.abs(summerJune.rise - june.rise - 1) < 1e-9 && Math.abs(summerJune.rise - (4 + 43 / 60)) < 4 / 60, `with summer time, London 21 June sunrise reads ${typeof summerJune === "object" ? hm(summerJune.rise) : ""} (04:43), one hour on`);
check(typeof summerDec === "object" && typeof dec === "object" && summerDec.rise === dec.rise && summerDec.set === dec.set, `with summer time, London 21 December is unchanged`);
const changes = summerTimeChanges(2026);
check(changes.start.month === 3 && changes.start.day === 29 && changes.end.month === 10 && changes.end.day === 25, `the summer time change days of 2026 are ${changes.start.day} March and ${changes.end.day} October (29 March, 25 October)`);

// arctic: Tromso has days the sun stays up all day in June and down all day in December
const tromso = { lat: 69.65, lng: 18.96, zone: 1 };
let up = 0;
let down = 0;
for (let d = 1; d <= 30; d++) {
  if (dayLight(2026, 6, d, tromso.lat, tromso.lng, tromso.zone) === "up") up++;
  if (dayLight(2026, 12, d, tromso.lat, tromso.lng, tromso.zone) === "down") down++;
}
check(up > 0 && down > 0, `Tromso: ${up} days of June up all day in the first 30 (June), ${down} of December down all day`);

// the sampled days: every second day and the last, of 366 in a leap year and 365 in others
check(yearDays(2024) === 366 && yearDays(2026) === 365, `a leap year has ${yearDays(2024)} days (2024), others ${yearDays(2026)} (2026)`);
const s24 = sampledDays(2024);
check(s24[0] === 0 && s24[s24.length - 1] === 365 && s24.length === 184, `2024 samples ${s24.length} days from ${s24[0]} to ${s24[s24.length - 1]} (every second day, and the last)`);

// the bands stay inside the chart (170 wide, 102 high) and the ring (radius 85)
const places: { name: string; params: Record<string, string | number> }[] = [
  { name: "London", params: { Latitude: 51.5, Longitude: -0.13, UtcOffset: 0, Place: "London" } },
  { name: "Tromso", params: { Latitude: 69.65, Longitude: 18.96, UtcOffset: 1, Place: "Tromso" } },
  { name: "Sydney", params: { Latitude: -33.87, Longitude: 151.21, UtcOffset: 10, Place: "Sydney" } },
  { name: "Quito", params: { Latitude: -0.18, Longitude: -78.47, UtcOffset: -5, Place: "Quito" } },
  { name: "Longyearbyen", params: { Latitude: 78.22, Longitude: 15.63, UtcOffset: 1, Place: "Longyearbyen" } },
];
const W = 170;
const H = W * 0.6;
const R = W / 2;
const rIn = 0.28 * R;
/** The band shapes: filled paths with no pen (the legend's swatches and the ring's labels have pens). */
const bandsOf = (items: readonly Item[]): { x: number; y: number }[][] => items.flatMap((it) => (it.kind === "path" && it.fill && !it.pen ? [it.points.map((q) => ({ x: q.x, y: q.y }))] : []));
for (const pl of places) {
  const chart = renderStudy(daylight, { ...pl.params, Form: "chart", Look: "scientific" });
  let outside = 0;
  let count = 0;
  for (const band of bandsOf(chart)) for (const q of band) {
    count++;
    if (q.x < -0.01 || q.x > W + 0.01 || q.y < -0.01 || q.y > H + 0.01) outside++;
  }
  check(count > 0 && outside === 0, `chart, ${pl.name}: ${count} band points, ${outside} outside the plot`);
  const ring = renderStudy(daylight, { ...pl.params, Form: "ring", Look: "scientific" });
  let far = 0;
  let rings = 0;
  for (const band of bandsOf(ring)) for (const q of band) {
    rings++;
    const r = Math.hypot(q.x, q.y);
    if (r < rIn - 0.01 || r > R + 0.01) far++;
  }
  check(rings > 0 && far === 0, `ring, ${pl.name}: ${rings} band points, ${far} outside the ring (${rIn.toFixed(1)} to ${R} mm)`);
}

// the notes: the midnight sun and the polar night are said in words for Tromso
const tromsoNotes = renderStudy(daylight, { ...places[1].params, Date: "2026-06-21" })
  .flatMap((it) => (it.kind === "text" ? [it.text] : []))
  .join(" | ");
check(tromsoNotes.includes("The sun is up all day") && tromsoNotes.includes("The sun is down all day"), `Tromso's notes name the sun up all day and down all day`);

// every setting in every palette, look, hand-drawn, form and twilight option: sound and under the item limit
const settings: Record<string, string | number | boolean>[] = [
  {},
  places[1].params,
  places[2].params,
  { ...places[3].params, Year: 2024, Date: "2024-02-29" },
  { ...places[4].params, Date: "2026-06-21" },
  { Latitude: 89.9, Longitude: 0, UtcOffset: 0, Date: "2026-06-21" },
  { Latitude: -89.9, Longitude: 0, UtcOffset: 0, Date: "2026-12-21" },
  { Size: 20, TextSize: 12 },
  { Size: 2000, SummerTime: true },
];
let worst = 0;
let bad = "";
for (const s of settings)
  for (const pal of PALETTES)
    for (const look of LOOKS)
      for (const hand of [false, true])
        for (const form of ["chart", "ring"])
          for (const twilight of [true, false]) {
            const items = renderStudy(daylight, { ...s, Palette: pal.key, Look: look.value, HandDrawn: hand, Form: form, Twilight: twilight, SummerTime: s.SummerTime ?? true });
            const problem = sound(items);
            worst = Math.max(worst, items.length);
            if (problem || items.length > 1500) bad += ` [${JSON.stringify(s)} ${pal.key} ${look.value} hand=${hand} ${form} twilight=${twilight}: ${problem ?? `${items.length} items`}]`;
          }
check(bad === "", `every setting, palette, look, hand-drawn, form and twilight option: sound and under 1500 items (most items ${worst})${bad}`);

// the abstract look has no text; the scientific look does
const abstract = renderStudy(daylight, { Look: "abstract" });
const scientific = renderStudy(daylight, { Look: "scientific" });
check(!abstract.some((it) => it.kind === "text"), `the abstract look has no text (${abstract.length} items)`);
check(scientific.some((it) => it.kind === "text"), `the scientific look has text (${scientific.filter((it) => it.kind === "text").length} texts)`);

// the size: the chart is as wide as its Size
const wide = (size: number): number => Math.max(...bandsOf(renderStudy(daylight, { Size: size, Look: "clean" })).flatMap((band) => band.map((q) => q.x)));
const ratio = wide(340) / wide(170);
check(Math.abs(ratio - 2) < 0.03, `twice the Size makes the chart about twice as wide: ratio ${ratio.toFixed(3)}`);
const bx = bounds(scientific);
check(bx !== null && bx.x1 - bx.x0 > W * 0.9, `the scientific figure is ${bx ? (bx.x1 - bx.x0).toFixed(0) : 0} mm across at Size 170`);

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
