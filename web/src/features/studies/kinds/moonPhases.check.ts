// Checks the Moon Phases study under Node. Run from web/:
//   npx tsx src/features/studies/kinds/moonPhases.check.ts
// The moon's face each day (local noon) and its principal phases, the calendar's grid, the southern
// mirror, the year's notes, and that every look, palette and hard setting draws a sound picture.

import { sound, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { LOOKS, PALETTES } from "@rodeo.build/site/style";
import { gridDisc, monthDays, monthGrid, moonPhases, principalPhases } from "./moonPhases.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const texts = (items: readonly Item[]): string[] => items.flatMap((it) => (it.kind === "text" ? [it.text] : []));

// June 2026: the lit share of each day at local noon
const june = monthDays(2026, 6, 0);
const most = june.reduce((a, b) => (b.phase.lit > a.phase.lit ? b : a));
const least = june.reduce((a, b) => (b.phase.lit < a.phase.lit ? b : a));
check(june.length === 30, `June 2026 has ${june.length} days`);
check([29, 30].includes(most.day) && [14, 15].includes(least.day), `the most lit day is ${most.day} June (${(most.phase.lit * 100).toFixed(2)}%), the least ${least.day} June (${(least.phase.lit * 100).toFixed(2)}%)`);
const between = june.filter((d) => d.day >= least.day && d.day <= most.day);
check(between.every((d, i) => i === 0 || d.phase.lit >= between[i - 1].phase.lit), `from ${least.day} to ${most.day} June the lit share only rises (${between.length} days)`);

// January 2026: the principal phases at UTC and at UTC+10
const jan = principalPhases(2026, 1, 0);
check(jan.map((e) => e.quarter).join() === "2,3,0,1" && jan.map((e) => e.local.day).join() === "3,10,18,26", `January 2026's phases fall on local days ${jan.map((e) => `${e.local.day} (${["new", "first qtr", "full", "last qtr"][e.quarter]})`).join(", ")}`);
const newJan = jan.find((e) => e.quarter === 0)!;
const expectNew = Date.UTC(2026, 0, 18, 19, 52);
check(Math.abs(newJan.ms - expectNew) < 3 * 60_000, `the new moon is at ${new Date(newJan.ms).toISOString()} (18 January 19:52 UTC)`);
const janTen = principalPhases(2026, 1, 10).find((e) => e.quarter === 0)!;
check(janTen.local.day === 19, `with UTC+10 that new moon is on local day ${janTen.local.day} (19 January)`);

// May 2026: two full moons, on the 1st and the 31st
const mayFulls = principalPhases(2026, 5, 0).filter((e) => e.quarter === 2).map((e) => e.local.day);
check(mayFulls.join() === "1,31", `May 2026 has full moons on the ${mayFulls.join(" and ")}`);
const yearNotes = texts(renderStudy(moonPhases, { Span: "year", Date: "2026-05-15", UtcOffset: 0 }));
check(yearNotes.some((t) => t.includes("Two full moons in May")), `the year's notes say "${yearNotes.find((t) => t.includes("Two full moons")) ?? "nothing about two full moons"}"`);

// the grid: where the 1st falls, and how many rows a month needs
const g1 = monthGrid(2026, 6);
const g2 = monthGrid(2026, 2);
const g3 = monthGrid(2026, 8);
check(g1.column === 0 && g1.rows === 5, `1 June 2026 is in column ${g1.column} (Monday) of ${g1.rows} rows`);
check(g2.column === 6 && g2.rows === 5, `1 February 2026 is in column ${g2.column} (Sunday) of ${g2.rows} rows`);
check(g3.column === 5 && g3.rows === 6, `August 2026 starts in column ${g3.column} (Saturday) and needs ${g3.rows} rows`);

// the southern hemisphere mirrors the discs: a waxing crescent's lit side moves to the left
const crescent = june.find((d) => d.phase.waxing && d.phase.angle > 20 && d.phase.angle < 70)!;
const { centre, radius } = gridDisc(2026, 6, crescent.day, 170);
const litMeanX = (southern: boolean): { x: number; n: number } => {
  const lit = renderStudy(moonPhases, { Date: "2026-06-01", Southern: southern }).filter(
    (it): it is Extract<Item, { kind: "path" }> => it.kind === "path" && it.fill?.color === PALETTES[0].light && it.points.every((p) => Math.hypot(p.x - centre.x, p.y - centre.y) <= radius * 1.02),
  );
  const pts = lit.flatMap((it) => it.points);
  return { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, n: lit.length };
};
const north = litMeanX(false);
const south = litMeanX(true);
check(north.n === 1 && south.n === 1 && north.x > centre.x && south.x < centre.x, `the ${crescent.day} June crescent (${crescent.phase.angle.toFixed(0)}°): lit mean x ${north.x.toFixed(2)} against centre ${centre.x.toFixed(2)} north, ${south.x.toFixed(2)} southern`);

// item counts and text by look
const monthSci = renderStudy(moonPhases, { Look: "scientific" });
check(monthSci.length < 400, `the month grid (scientific) draws ${monthSci.length} items (under 400)`);
for (const look of LOOKS) {
  const yr = renderStudy(moonPhases, { Look: look.value, Span: "year" });
  check(yr.length < 1500, `the year (${look.value}) draws ${yr.length} items (under 1,500)`);
}
const abstractMonth = renderStudy(moonPhases, { Look: "abstract" });
const abstractYear = renderStudy(moonPhases, { Look: "abstract", Span: "year" });
check(texts(abstractMonth).length === 0 && texts(abstractYear).length === 0, "the abstract look has no text in either span");
check(texts(monthSci).length > 0, `the scientific look has ${texts(monthSci).length} texts`);

// leap day
check(monthDays(2024, 2, 0).length === 29, `February 2024 has ${monthDays(2024, 2, 0).length} days`);
const leap = texts(renderStudy(moonPhases, { Date: "2024-02-29" }));
check(leap.includes("February 2024 · UTC"), `the leap day's month is titled "${leap.find((t) => t.startsWith("February")) ?? "none"}"`);

// robustness: every look, palette and span, both hemispheres, and the hard settings
let drawn = 0;
let biggest = 0;
let bad: string | null = null;
const tryOne = (given: Record<string, string | number | boolean | undefined>): void => {
  const settings = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) as Record<string, string | number | boolean>;
  const items = renderStudy(moonPhases, settings);
  drawn++;
  biggest = Math.max(biggest, items.length);
  const problem = sound(items);
  if (problem && !bad) bad = `${JSON.stringify(given)}: ${problem}`;
};
for (const look of LOOKS) for (const pal of PALETTES) for (const span of ["month", "year"]) for (const southern of [false, true]) tryOne({ Look: look.value, Palette: pal.key, Span: span, Southern: southern });
for (const look of LOOKS) tryOne({ Look: look.value, HandDrawn: true, Span: "year" });
for (const extra of [{ Size: 20 }, { Size: 2000 }, { Date: "2024-02-29", UtcOffset: 14 }, { Date: "2026-12-31", UtcOffset: -12, Layout: "strip" }, { Date: "2026-08-01", Layout: "strip", Southern: true }, { TextSize: 12 }])
  for (const look of LOOKS) tryOne({ Look: look.value, ...extra });
for (const extra of [{ Size: 20, Span: "year" }, { Size: 2000, Span: "year" }, { Events: false }, { Layout: "strip", Events: false }]) tryOne({ Look: "scientific", ...extra });
check(bad === null, `${drawn} drawings are sound and well formed${bad ? `; first problem: ${bad}` : ""}`);
check(biggest < 1500, `the largest drawing has ${biggest} items`);

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
