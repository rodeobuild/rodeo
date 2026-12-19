// Checks the Moon Cycle study under Node. Run from web/:
//   npx tsx src/features/studies/kinds/moonCycle.check.ts
// The orbit's places for each phase angle, the marked date's phase, the eight places and their
// faces, the sun side of every moon on the orbit, the labels' spacing at two sizes, and that every
// look, palette and hard setting draws a sound picture.

import { sound, bounds, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { LOOKS, PALETTES } from "@rodeo.build/site/style";
import { cycleLayout, dateMoon, moonCycle, orbitPoint } from "./moonCycle.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const texts = (items: readonly Item[]): string[] => items.flatMap((it) => (it.kind === "text" ? [it.text] : []));
const near = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);
const paths = (items: readonly Item[]): Extract<Item, { kind: "path" }>[] => items.flatMap((it) => (it.kind === "path" ? [it] : []));

// the orbit: 0 to the right of the Earth, 90 above, 180 to the left, 270 below
const p0 = orbitPoint(150, 0);
const p90 = orbitPoint(150, 90);
const p180 = orbitPoint(150, 180);
const p270 = orbitPoint(150, 270);
check(p0.x > 0 && Math.abs(p0.y) < 1e-9 && Math.abs(p90.x) < 1e-9 && p90.y > 0 && p180.x < 0 && Math.abs(p180.y) < 1e-9 && p270.y < 0, `the orbit: 0 at (${p0.x.toFixed(1)}, ${p0.y.toFixed(1)}), 90 at (${p90.x.toFixed(1)}, ${p90.y.toFixed(1)}), 180 at (${p180.x.toFixed(1)}, ${p180.y.toFixed(1)}), 270 at (${p270.x.toFixed(1)}, ${p270.y.toFixed(1)})`);

// the marked date's phase
const full = dateMoon({ year: 2026, month: 1, day: 3 }, 10 + 3 / 60, 0);
const newMoon = dateMoon({ year: 2026, month: 1, day: 18 }, 19 + 52 / 60, 0);
check(near(full.angle, 180) < 2, `3 January 2026 10:03 UTC is at phase angle ${full.angle.toFixed(2)} (within 2 of 180)`);
check(near(newMoon.angle, 0) < 2, `18 January 2026 19:52 UTC is at phase angle ${newMoon.angle.toFixed(2)} (within 2 of 0)`);
const fullText = texts(renderStudy(moonCycle, { Date: "2026-01-03", Time: "10:03", UtcOffset: 0 })).find((t) => t.startsWith("3 January 2026"));
const newText = texts(renderStudy(moonCycle, { Date: "2026-01-18", Time: "19:52", UtcOffset: 0 })).find((t) => t.startsWith("18 January 2026"));
check(fullText !== undefined && fullText.includes("Full Moon"), `the caption for 3 January names it: "${fullText}"`);
check(newText !== undefined && newText.includes("New Moon"), `the caption for 18 January names it: "${newText}"`);

// eight places, eight faces, in order from the new moon
const places = cycleLayout(150);
const expected = ["New Moon", "Waxing Crescent", "First Quarter", "Waxing Gibbous", "Full Moon", "Waning Gibbous", "Last Quarter", "Waning Crescent"];
check(places.length === 8 && places.map((p) => p.name).join("|") === expected.join("|"), `the eight places are ${places.map((p) => p.name).join(", ")}`);
const drawn = renderStudy(moonCycle, { Look: "scientific" });
const labelled = expected.every((n) => texts(drawn).includes(n));
check(labelled, "each of the eight faces is named on the picture");

// every moon on the orbit lit on its sun side, and every face mirrored in the southern hemisphere
const sunSideOf = (items: readonly Item[], c: { x: number; y: number }, r: number): number[] =>
  paths(items)
    .filter((p) => p.fill?.color === PALETTES[0].light && p.points.every((q) => Math.hypot(q.x - c.x, q.y - c.y) <= r * 1.02))
    .map((p) => p.points.reduce((a, q) => a + q.x, 0) / p.points.length - c.x);
const orbitSides = places.map((p) => sunSideOf(drawn, p.orbit, 0.028 * 150));
check(orbitSides.every((s) => s.length >= 1 && s.every((dx) => dx > 0)), `every orbit moon is lit on its sun side (${orbitSides.map((s) => (s[0] ?? 0).toFixed(2)).join(", ")} mm to the right of centre)`);
const southFaces = renderStudy(moonCycle, { Look: "scientific", Southern: true });
const crescentNorth = sunSideOf(drawn, places[1].face, 0.05 * 150);
const crescentSouth = sunSideOf(southFaces, places[1].face, 0.05 * 150);
check(crescentNorth.length === 1 && crescentSouth.length === 1 && crescentNorth[0] > 0 && crescentSouth[0] < 0, `the waxing crescent face is lit on the right in the north (${crescentNorth[0]?.toFixed(2)}) and on the left in the south (${crescentSouth[0]?.toFixed(2)})`);

// the labels never overlap, at a large and a small Size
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
for (const size of [150, 60, 40, 20]) {
  const items = renderStudy(moonCycle, { Look: "scientific", Size: size });
  const clash = overlaps(items);
  check(clash === null, `at Size ${size} the ${texts(items).length} texts do not overlap${clash ? `: ${clash}` : ""}`);
}

// the look, the counts and the robustness
check(texts(renderStudy(moonCycle, { Look: "abstract" })).length === 0, "the abstract look has no text");
check(texts(drawn).length > 0, `the scientific look has ${texts(drawn).length} texts`);
let drawings = 0;
let biggest = 0;
let bad: string | null = null;
const tryOne = (given: Record<string, string | number | boolean | undefined>): void => {
  const settings = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) as Record<string, string | number | boolean>;
  const items = renderStudy(moonCycle, settings);
  drawings++;
  biggest = Math.max(biggest, items.length);
  const problem = sound(items);
  if (problem && !bad) bad = `${JSON.stringify(settings)}: ${problem}`;
};
for (const look of LOOKS) for (const pal of PALETTES) for (const southern of [false, true]) tryOne({ Look: look.value, Palette: pal.key, Southern: southern });
for (const look of LOOKS) tryOne({ Look: look.value, HandDrawn: true });
for (const extra of [{ Size: 20 }, { Size: 2000 }, { Date: "2024-02-29", Time: "00:00", UtcOffset: 14 }, { Date: "2026-12-31", Time: "23:59", UtcOffset: -12, ShowDate: false }, { TextSize: 12 }])
  for (const look of LOOKS) tryOne({ Look: look.value, ...extra });
check(bad === null, `${drawings} drawings are sound and well formed${bad ? `; first problem: ${bad}` : ""}`);
check(biggest < 400, `the largest drawing has ${biggest} items (under 400)`);

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
