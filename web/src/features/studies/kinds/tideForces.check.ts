// Checks the Tide Forces study under Node. Run from web/:
//   npx tsx src/features/studies/kinds/tideForces.check.ts
// The two pulls combined (their height and direction at each phase angle), the share of the biggest
// range, the sea's outline against the Earth and along its axis, the moon drawn at its phase angle,
// the captions at known dates, the labels never overlapping, and that every look, palette, hand-drawn
// and hard setting draws a sound picture.

import { apsides, moonPhase, utc } from "@rodeo.build/astro/astro";
import { bounds, sound, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { LOOKS, PALETTES } from "@rodeo.build/site/style";
import { tidalPull } from "@rodeo.build/astro/tide";
import { combined, EARTH_OVER_SEA, pullsAt, rangeShare, seaFactor, seaOutline, tideForces } from "./tideForces.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const texts = (items: readonly Item[]): string[] => items.flatMap((it) => (it.kind === "text" ? [it.text] : []));
const circles = (items: readonly Item[]): Extract<Item, { kind: "circle" }>[] => items.flatMap((it) => (it.kind === "circle" ? [it] : []));
const M = 0.536;
const S = 0.246;
const near = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);
const axisDistance = (a: number, b: number): number => {
  const d = (((a - b) % 180) + 180) % 180;
  return Math.min(d, 180 - d);
};

// the two pulls combined
const c0 = combined(M, S, 0);
const c180 = combined(M, S, 180);
const c90 = combined(M, S, 90);
const c45 = combined(M, S, 45);
check(Math.abs(c0.amplitude - 0.782) < 0.001 && Math.abs(c0.axis) < 1e-6, `at new moon the pulls add: ${c0.amplitude.toFixed(3)} m along ${c0.axis.toFixed(1)}° (0.782, 0)`);
check(Math.abs(c180.amplitude - 0.782) < 0.001 && axisDistance(c180.axis, 0) < 1e-6, `at full moon: ${c180.amplitude.toFixed(3)} m along ${c180.axis.toFixed(1)}° (0.782, 0)`);
check(Math.abs(c90.amplitude - 0.29) < 0.001 && Math.abs(c90.axis - 90) < 1e-6, `at first quarter they partly cancel: ${c90.amplitude.toFixed(3)} m along ${c90.axis.toFixed(1)}° (0.290, 90: the bulge still points at the moon)`);
check(Math.abs(c45.amplitude - Math.hypot(M, S)) < 0.001 && Math.abs(c45.axis - 32.7) < 0.1, `at 45°: ${c45.amplitude.toFixed(3)} m along ${c45.axis.toFixed(2)}° (0.590, 32.7)`);

// the share of the biggest range
check(Math.abs(rangeShare(M, S, 0) - 1) < 1e-9 && Math.abs(rangeShare(M, S, 180) - 1) < 1e-9, `springs are the whole range: share ${rangeShare(M, S, 0).toFixed(4)} at 0°, ${rangeShare(M, S, 180).toFixed(4)} at 180°`);
check(Math.abs(rangeShare(M, S, 90) - 0.371) < 0.002, `at the quarters the share is ${rangeShare(M, S, 90).toFixed(3)} (0.371)`);
const angles = [0, 15, 30, 45, 60, 75, 90];
const down = angles.slice(1).every((a, i) => rangeShare(M, S, a) < rangeShare(M, S, angles[i]));
const risingAngles = [90, 105, 120, 135, 150, 165, 180];
const up = risingAngles.slice(1).every((a, i) => rangeShare(M, S, a) > rangeShare(M, S, risingAngles[i]));
check(down && up, `the share falls from 0° to 90° and rises from 90° to 180° (${angles.map((a) => rangeShare(M, S, a).toFixed(2)).join(", ")})`);

// the calendar facts: the caption names the tide, and the share is what it says
const at = (y: number, m: number, d: number, h: number): number => utc(y, m, d, h);
const caption = (date: string, time: string): string => texts(renderStudy(tideForces, { Look: "scientific", Date: date, Time: time, UtcOffset: 0 })).find((t) => t.includes("The pulls")) ?? "";
const newMoon = pullsAt(at(2026, 1, 18, 19 + 52 / 60));
const fullMoon = pullsAt(at(2026, 1, 3, 10 + 3 / 60));
const quarter = pullsAt(at(2026, 1, 26, 4 + 47 / 60));
check(newMoon.phase === "New Moon" && newMoon.share > 0.97 && caption("2026-01-18", "19:52").includes("spring tides"), `18 January 2026 19:52: ${newMoon.phase}, share ${newMoon.share.toFixed(3)}, caption "${caption("2026-01-18", "19:52")}"`);
check(fullMoon.phase === "Full Moon" && fullMoon.share > 0.97 && caption("2026-01-03", "10:03").includes("spring tides"), `3 January 2026 10:03: ${fullMoon.phase}, share ${fullMoon.share.toFixed(3)}, caption "${caption("2026-01-03", "10:03")}"`);
check(quarter.phase === "First Quarter" && quarter.share < 0.5 && caption("2026-01-26", "04:47").includes("neap tides"), `26 January 2026 04:47: ${quarter.phase}, share ${quarter.share.toFixed(3)}, caption "${caption("2026-01-26", "04:47")}"`);

// the sea stays outside the Earth: at the perigee and apogee pulls of 2026, and across the phase angles
const year = apsides(utc(2026, 1, 1), utc(2027, 1, 1));
const peri = year.find((e) => e.kind === "perigee");
const apo = year.find((e) => e.kind === "apogee");
if (!peri || !apo) throw new Error("no apsides found in 2026");
const perigeePull = tidalPull(peri.ms);
const apogeePull = tidalPull(apo.ms);
const pulls = [
  { M, S },
  { M: perigeePull.moon, S: perigeePull.sun },
  { M: apogeePull.moon, S: apogeePull.sun },
];
let lowest = Infinity;
let insideCount = 0;
for (const p of pulls)
  for (const a of [0, 45, 90, 135]) {
    const pts = seaOutline(p.M, p.S, a, 170);
    const earth = 0.085 * 170;
    for (const q of pts) {
      const r = Math.hypot(q.x, q.y);
      lowest = Math.min(lowest, r);
      if (r <= earth) insideCount++;
    }
    let minFactor = Infinity;
    for (let t = 0; t < 360; t += 0.1) minFactor = Math.min(minFactor, seaFactor(p.M, p.S, a, t));
    if (minFactor <= EARTH_OVER_SEA) insideCount++;
  }
check(insideCount === 0, `the sea never comes inside the Earth's disc (lowest sea point ${lowest.toFixed(2)} mm, Earth 14.45 mm, at mean, perigee and apogee pulls and 0, 45, 90, 135°)`);

// the sea's longest radius lies along the combined axis
for (const a of [0, 30, 60, 90, 120, 150]) {
  const pts = seaOutline(M, S, a, 170);
  let best = 0;
  let bestAngle = 0;
  pts.forEach((q, i) => {
    const r = Math.hypot(q.x, q.y);
    if (r > best) {
      best = r;
      bestAngle = (360 * i) / pts.length;
    }
  });
  const axis = combined(M, S, a).axis;
  const off = axisDistance(bestAngle, axis);
  check(off <= 3, `at ${a}° the sea's longest radius is at ${bestAngle.toFixed(0)}°, the combined axis ${axis.toFixed(1)}° (${off.toFixed(1)}° apart)`);
}

// the moon is drawn at its phase angle: the first quarter's moon is straight above the Earth
{
  const items = renderStudy(tideForces, { Look: "scientific", Date: "2026-01-26", Time: "04:47", UtcOffset: 0 });
  const moonDisc = circles(items).find((c) => c.fill?.color === PALETTES[0].dark && Math.abs(c.radius - 0.035 * 170) < 0.01);
  const angle = moonPhase(at(2026, 1, 26, 4 + 47 / 60)).angle;
  const orbit = 0.36 * 170;
  check(!!moonDisc && Math.abs(moonDisc.center.x) < 0.03 * orbit && moonDisc.center.y > 0 && near(angle, 90) < 2, `the first quarter's moon sits at (${moonDisc?.center.x.toFixed(2)}, ${moonDisc?.center.y.toFixed(2)}) mm, phase angle ${angle.toFixed(2)}°`);
}

// the labels never overlap, scientific look, both views, two sizes, the dates
const overlaps = (items: readonly Item[]): string | null => {
  const boxes = items.flatMap((it) => {
    if (it.kind !== "text") return [];
    const b = bounds([it]);
    return b ? [{ t: it.text, b }] : [];
  });
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].b;
      const c = boxes[j].b;
      if (a.x0 < c.x1 && c.x0 < a.x1 && a.y0 < c.y1 && c.y0 < a.y1) return `"${boxes[i].t}" and "${boxes[j].t}"`;
    }
  return null;
};
const dates = [
  { Date: "2026-01-18", Time: "19:52" },
  { Date: "2026-01-03", Time: "10:03" },
  { Date: "2026-01-26", Time: "04:47" },
  { Date: "2026-06-25", Time: "12:00" },
];
for (const size of [170, 110]) {
  for (const d of dates) {
    const items = renderStudy(tideForces, { Look: "scientific", Size: size, UtcOffset: 0, ...d });
    const clash = overlaps(items);
    check(clash === null, `on ${d.Date} at Size ${size} the ${texts(items).length} texts do not overlap${clash ? `: ${clash}` : ""}`);
  }
  const sn = renderStudy(tideForces, { Look: "scientific", Size: size, View: "springneap" });
  const clash = overlaps(sn);
  check(clash === null, `springs and neaps at Size ${size} the ${texts(sn).length} texts do not overlap${clash ? `: ${clash}` : ""}`);
}
{
  const t = texts(renderStudy(tideForces, { Look: "scientific", Date: "2026-06-25", Time: "12:00" }));
  check(t.includes("Sun") && t.some((s) => s.startsWith("Moon ·")) && t.includes("High water") && t.includes("Low water"), `the scientific date view names the Sun, the Moon and the water (${t.length} texts)`);
}

// the look, the counts and the robustness
check(texts(renderStudy(tideForces, { Look: "abstract" })).length === 0, "the abstract look has no text");
check(texts(renderStudy(tideForces, { Look: "scientific" })).length > 0, `the scientific look has ${texts(renderStudy(tideForces, { Look: "scientific" })).length} texts`);
let drawings = 0;
let biggest = 0;
let bad: string | null = null;
const tryOne = (given: Record<string, string | number | boolean>): void => {
  const items = renderStudy(tideForces, given);
  drawings++;
  biggest = Math.max(biggest, items.length);
  const problem = sound(items);
  if (problem && !bad) bad = `${JSON.stringify(given)}: ${problem}`;
};
for (const look of LOOKS)
  for (const pal of PALETTES)
    for (const view of ["date", "springneap"])
      for (const hand of [false, true]) tryOne({ Look: look.value, Palette: pal.key, View: view, HandDrawn: hand, Date: "2026-06-25" });
const hard: Record<string, string | number | boolean>[] = [
  { Size: 20 },
  { Size: 2000 },
  { Size: 20, View: "springneap" },
  { Size: 2000, View: "springneap" },
  { Date: "2024-02-29", Time: "00:00", UtcOffset: 14 },
  { Date: "2026-12-31", Time: "23:59", UtcOffset: -12, Bulges: false, Arrows: false },
  { Date: "2026-03-20", Time: "00:00", UtcOffset: 14 },
  { Date: "2026-09-23", Time: "24:00", UtcOffset: -12, Bulges: false },
  { Date: "not a date", Time: "not a time" },
  { TextSize: 12 },
  { Bulges: false, Arrows: false, View: "springneap" },
];
for (const extra of hard) for (const look of LOOKS) tryOne({ Look: look.value, ...extra });
check(bad === null, `${drawings} drawings are sound and well formed${bad ? `; first problem: ${bad}` : ""}`);
check(biggest < 150, `the largest drawing has ${biggest} items (under 150)`);

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
