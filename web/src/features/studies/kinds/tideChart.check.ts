// Checks the Tide Chart study under Node. Run from web/:
//   npx tsx src/features/studies/kinds/tideChart.check.ts
// Its curve is split into runs of at most 150 points that join end to end and stay inside the plot;
// a month has 57 to 59 high waters; the springs and neaps fall a few days after the new or full and
// quarter moons; the settings' edge cases resolve as the brief says; and every look builds sound items.

import { renderStudy, studyKinds } from "../engine.ts";
import { bounds, sound, type Item } from "@rodeo.build/site/draw";
import { PALETTES, styleOf, type Look } from "@rodeo.build/site/style";
import { valuesOf } from "@rodeo.build/site/kind";
import { phaseEvents, utc } from "@rodeo.build/astro/astro";
import { defaultMeanLevel } from "@rodeo.build/astro/tide";
import { PLOT_RATIO, modelOf, springsAndNeaps, spanTurns, tideChart, sampleMinutes, curveSamples, curveRuns, heightRange } from "./tideChart.ts";
import { plot } from "@rodeo.build/site/kit";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const DAY = 86_400_000;
const PLACE = { Latitude: 50.4, Longitude: -4.1, UtcOffset: 0 };
const kindOf = studyKinds().find((k) => k.name === tideChart.name) ?? tideChart;
const draw = (given: Record<string, string | number | boolean>, look: Look = "scientific"): Item[] => renderStudy(kindOf, { ...PLACE, Look: look, ...given });

/** Path items that are the curve: the chart's own pen, no fill. */
function curvePaths(items: readonly Item[]): Extract<Item, { kind: "path" }>[] {
  const accent = styleOf("scientific", "ink").data.color;
  return items.filter((it): it is Extract<Item, { kind: "path" }> => it.kind === "path" && !it.fill && it.pen?.color === accent && !it.closed);
}

// the sampler: the curve's runs join and are short enough
{
  const sizes = [1, 3, 14, 30, 60];
  let joined = true;
  let maxPts = 0;
  let inside = true;
  let worst = "";
  for (const days of sizes) {
    const items = draw({ Days: days });
    const runs = curvePaths(items);
    maxPts = Math.max(maxPts, ...items.map((it) => (it.kind === "path" ? it.points.length : 0)));
    for (let i = 0; i + 1 < runs.length; i++) {
      const a = runs[i].points[runs[i].points.length - 1];
      const b = runs[i + 1].points[0];
      if (Math.abs(a.x - b.x) > 1e-9 || Math.abs(a.y - b.y) > 1e-9) joined = false;
    }
    const size = kindOf.size;
    const H = size * PLOT_RATIO;
    for (const r of runs) for (const q of r.points) {
      if (q.x < -0.01 || q.x > size + 0.01 || q.y < -0.01 || q.y > H + 0.01) {
        inside = false;
        worst = `${days} days at (${q.x.toFixed(2)}, ${q.y.toFixed(2)})`;
      }
    }
  }
  check(joined, "consecutive curve runs share their end points (days 1, 3, 14, 30, 60)");
  check(maxPts <= 150, `no path item has more than 150 points (the most is ${maxPts})`);
  check(inside, inside ? "every curve point lies in the plot for 1, 3, 14, 30 and 60 days" : `a curve point lies outside the plot: ${worst}`);
  for (const spring of [0.3, 12]) {
    const items = draw({ SpringRange: spring, Days: 30 });
    const H = kindOf.size * PLOT_RATIO;
    const pts = curvePaths(items).flatMap((r) => r.points);
    const ok = pts.every((q) => q.x >= -0.01 && q.x <= kindOf.size + 0.01 && q.y >= -0.01 && q.y <= H + 0.01);
    check(ok && pts.length > 0, `SpringRange ${spring}: all ${pts.length} curve points lie inside the plot`);
  }
}

// the sample density and the heights the axis holds
{
  const from = utc(2026, 6, 8);
  check(sampleMinutes(10) === 20 && sampleMinutes(11) === 30 && sampleMinutes(30) === 30 && sampleMinutes(31) === 45, "samples every 20, 30 then 45 minutes as the span grows");
  const model = modelOf(valuesOf(kindOf, { SpringRange: 4.8, NeapRange: 2.2 }));
  const s = curveSamples(from, 30, 50.4, -4.1, model);
  const r = heightRange(model, s);
  const lo = Math.min(...s.map((x) => x.height));
  const hi = Math.max(...s.map((x) => x.height));
  check(r.min <= lo && r.max >= hi && r.min % 0.5 === 0 && r.max % 0.5 === 0, `the axis runs ${r.min} to ${r.max} m, round half metres outside the curve (${lo.toFixed(2)} to ${hi.toFixed(2)} m)`);
  const p = plot(0, 0, 190, 72.2, 0, 30, r.min, r.max);
  check(curveRuns(s, p).every((run) => run.length <= 148 + 2), "a run of the curve holds at most 148 points, so its fill holds at most 150");
}

// high waters in a month
{
  const from = utc(2026, 6, 8);
  const model = modelOf(valuesOf(kindOf, {}));
  const highs = spanTurns(from, 30, 50.4, -4.1, model).filter((t) => t.kind === "high").length;
  check(highs >= 57 && highs <= 59, `the default 30 days have ${highs} high waters (57 to 59)`);
}

// springs and neaps come a few days after syzygy and quarter
{
  const from = utc(2026, 6, 8);
  const days = 30;
  const model = modelOf(valuesOf(kindOf, {}));
  const turns = spanTurns(from, days, 50.4, -4.1, model);
  const sp = springsAndNeaps(turns);
  const events = phaseEvents(from - 8 * DAY, from + (days + 8) * DAY);
  const syzygy = events.filter((e) => e.quarter === 0 || e.quarter === 2);
  const quarter = events.filter((e) => e.quarter === 1 || e.quarter === 3);
  const lagTo = (ms: number, list: typeof events): number => {
    const nearest = list.reduce((a, b) => (Math.abs(b.ms - ms) < Math.abs(a.ms - ms) ? b : a));
    return (ms - nearest.ms) / DAY;
  };
  const springLags = sp.springs.map((t) => lagTo(t.ms, syzygy));
  const neapLags = sp.neaps.map((t) => lagTo(t.ms, quarter));
  check(sp.springs.length >= 2 && springLags.every((d) => d >= -0.75 && d <= 3.5), `${sp.springs.length} springs, each ${Math.min(...springLags).toFixed(2)} to ${Math.max(...springLags).toFixed(2)} days after new or full moon (window: 0.75 days before to 3.5 days after, as the model allows)`);
  check(sp.neaps.length >= 2 && neapLags.every((d) => d >= -0.75 && d <= 3.5), `${sp.neaps.length} neaps, each ${Math.min(...neapLags).toFixed(2)} to ${Math.max(...neapLags).toFixed(2)} days after a quarter (window: 0.75 days before to 3.5 days after, as the model allows)`);
  const gaps = sp.springs.slice(1).map((t, i) => (t.ms - sp.springs[i].ms) / DAY);
  check(gaps.every((g) => g >= 4), `springs are at least 4 days apart (closest ${Math.min(...gaps).toFixed(1)} days)`);
}

// settings edge cases
{
  const wide = modelOf(valuesOf(kindOf, { SpringRange: 4.8, NeapRange: 6 }));
  check(wide.neapRange === 4.8, `a neap range above the spring range reads as equal to it (${wide.neapRange} m)`);
  const auto = modelOf(valuesOf(kindOf, { SpringRange: 4.8, MeanLevel: 0 }));
  check(auto.meanLevel === defaultMeanLevel(4.8), `MeanLevel 0 gives the automatic mean level (${auto.meanLevel} m)`);
  const set = modelOf(valuesOf(kindOf, { SpringRange: 4.8, MeanLevel: 3 }));
  check(set.meanLevel === 3, "a MeanLevel above 0 is used as given");
}

// item counts
{
  const n60 = draw({ Days: 60 }).length;
  const n30 = draw({}).length;
  check(n60 < 700, `60 days, scientific: ${n60} items (under 700)`);
  check(n30 < 400, `default 30 days, scientific: ${n30} items (under 400)`);
}

// the southern hemisphere and mixed tides build sound items
{
  const south = draw({ Latitude: -33.9, Longitude: 151.2, UtcOffset: 10, Diurnal: 0.8 });
  check(sound(south) === null, `Sydney with Diurnal 0.8 builds sound items (${south.length})`);
}

// every look, palette and hand-drawn, and the hard settings
{
  const cases: Record<string, string | number | boolean>[] = [
    {},
    { Days: 1 },
    { Days: 3 },
    { Days: 60 },
    { SpringRange: 0.1, NeapRange: 0.05 },
    { SpringRange: 16, NeapRange: 16 },
    { Latitude: -89.9, Longitude: 180 },
    { Latitude: 89.9, Date: "2026-02-29", Days: 60 },
    { Size: 20 },
    { Size: 2000 },
    { Diurnal: 1, MeanLevel: 20 },
  ];
  const looks: Look[] = ["scientific", "clean", "abstract"];
  let bad = "";
  let count = 0;
  for (const given of cases) for (const look of looks) for (const pal of PALETTES) {
    const items = renderStudy(kindOf, { ...PLACE, Look: look, Palette: pal.key, ...given });
    count++;
    const problem = sound(items);
    if (problem && !bad) bad = `${JSON.stringify(given)} ${look} ${pal.key}: ${problem}`;
    if (look === "abstract" && items.some((it) => it.kind === "text")) bad ||= `abstract has text: ${JSON.stringify(given)}`;
    if (items.length > 1500) bad ||= `too many items: ${items.length}`;
  }
  check(!bad, bad ? `a build failed: ${bad}` : `${count} builds (cases x looks x palettes) are sound, and the abstract look has no text`);
  const hand = renderStudy(kindOf, { ...PLACE, HandDrawn: true, Look: "clean" });
  check(sound(hand) === null, "the hand-drawn look is sound");
  const scientific = draw({});
  check(scientific.some((it) => it.kind === "text"), "the scientific look has text");
  const lb = bounds(scientific);
  check(lb !== null && lb.x1 - lb.x0 > kindOf.size, "the figure is wider than its plot (labels and the moon row sit outside it)");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
