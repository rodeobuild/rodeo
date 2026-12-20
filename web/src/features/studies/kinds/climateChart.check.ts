// Checks the climate chart (climateChart.ts) under Node. Run from web/:
//   npx tsx src/features/studies/kinds/climateChart.check.ts
// The figures are read as typed (signs and commas included), a short list falls back to London, the
// scales are round and cover the data, every bar and temperature point stays inside the plot, and
// the example places have the facts their climates imply.

import { bounds, sound, type Box, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { LOOKS, PALETTES, palette } from "@rodeo.build/site/style";
import { EXAMPLES, climateChart, monthsOf, parseSeries, rainScale, summaryOf, tempScale } from "./climateChart.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const same = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-9);
const ex = (key: string) => EXAMPLES.find((e) => e.key === key)!;

// the parser
{
  const p = parseSeries("−3, -2 0 5,8");
  check(same(p, [-3, -2, 0, 5, 8]), `"−3, -2 0 5,8" reads as ${JSON.stringify(p)} (minus signs and commas)`);
  const london = monthsOf("8 9 12 15 18 21 24 23 20 16 11 9");
  check(london !== null && london.length === 12 && same(london, [8, 9, 12, 15, 18, 21, 24, 23, 20, 16, 11, 9]), `"8 9 12 15 18 21 24 23 20 16 11 9" gives ${london?.length} months`);
  check(monthsOf("1 2 3 4 5 6 7 8 9 10 11") === null, "11 numbers are not a year");
  const base = renderStudy(climateChart, { Example: "own" });
  const short = renderStudy(climateChart, { Example: "own", Highs: "1 2 3", Sun: "1 2 3" });
  const shortHasSun = short.some((it) => it.kind === "text" && it.text === "Sunshine (h)");
  const noSun = renderStudy(climateChart, { Example: "own", Sun: "1 2 3" });
  check(!shortHasSun && JSON.stringify(short) === JSON.stringify(noSun) && JSON.stringify(renderStudy(climateChart, { Example: "own", Highs: "1 2 3" })) === JSON.stringify(base), `typed figures: a short Highs falls back to London's, a short Sun shows no sunshine (${short.length} items)`);
}

// London, Sydney, Tromso and the rest
{
  const lon = summaryOf(ex("london"));
  const lmon = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  check(lon.warmest === 6 && Math.abs(lon.means[6] - 19) < 1e-9, `London's warmest month is ${lmon[lon.warmest]} at a mean of ${lon.means[lon.warmest]} °C (19)`);
  check((lon.coldest === 0 || lon.coldest === 1) && Math.abs(lon.means[lon.coldest] - 5.5) < 1e-9, `London's coldest month is ${lmon[lon.coldest]} at ${lon.means[lon.coldest]} °C`);
  check(lon.totalRain === 603, `London's rain comes to ${lon.totalRain} mm (603)`);
  check(lon.totalSun === 1635, `London's sunshine comes to ${lon.totalSun} h (1,635)`);
  console.log(`     London annual mean ${lon.annualMean.toFixed(2)} °C, wettest ${lmon[lon.wettest]}, driest ${lmon[lon.driest]}`);
  const syd = summaryOf(ex("sydney"));
  check((syd.warmest === 0 || syd.warmest === 1) && syd.coldest === 6, `Sydney's warmest month is ${lmon[syd.warmest]} and coolest ${lmon[syd.coldest]}`);
  const tro = summaryOf(ex("tromso"));
  check(tro.means.some((m) => m < 0) && ex("tromso").sun![11] === 0 && ex("tromso").sun![0] === 0, `Tromsø has a month below 0 °C (${Math.min(...tro.means).toFixed(1)} °C at its coldest) and no sunshine in December`);
  const cai = summaryOf(ex("cairo"));
  check(cai.totalRain < 60, `Cairo gets almost no rain (${cai.totalRain} mm)`);
}

// the scales
{
  check(rainScale([69]).top === 80 || rainScale([69]).top === 100, `a wettest month of 69 mm gives a top of ${rainScale([69]).top} mm`);
  check(rainScale([255]).top === 300, `a wettest month of 255 mm gives a top of ${rainScale([255]).top} mm (300)`);
  const t = tempScale([15], [-7]);
  check(t.min === -10 && t.max === 20, `temperatures from −7 to 15 give a scale from ${t.min} to ${t.max} (−10 to 20)`);
  const l = tempScale(ex("london").highs, ex("london").lows);
  check(l.min === 0 && l.max === 25 && l.step === 5, `London's scale runs ${l.min} to ${l.max} °C in steps of ${l.step}`);
}

// the bars and the points lie inside the plot, at Size 170
const SIZE = 170;
const H = SIZE * 0.5;
function plotParts(items: readonly Item[], waterColour: string, accent: string, cool: string, width: number): { bars: number[][]; highs: number[][]; lows: number[][] } {
  const bars: number[][] = [];
  const highs: number[][] = [];
  const lows: number[][] = [];
  for (const it of items) {
    if (it.kind !== "path") continue;
    // rain bars inside the plot's width (the legend's swatch is also water-coloured, out to the right)
    if (it.fill?.color === waterColour && it.points.every((p) => p.x <= width + 0.01)) bars.push(it.points.map((p) => p.y));
    if (!it.fill && it.points.length === 12 && it.pen?.color === accent) highs.push(it.points.map((p) => p.y));
    if (!it.fill && it.points.length === 12 && it.pen?.color === cool) lows.push(it.points.map((p) => p.y));
  }
  return { bars, highs, lows };
}
for (const e of EXAMPLES) {
  const items = renderStudy(climateChart, { Look: "scientific", Example: e.key }, { scale: 1, north: 0 });
  const st = palette("ink");
  const { bars, highs, lows } = plotParts(items, st.water, st.accent, st.cool, SIZE);
  const inside = (ys: number[][]): boolean => ys.every((row) => row.every((y) => y >= -0.01 && y <= H + 0.01));
  const thin = bars.filter((b) => Math.max(...b) - Math.min(...b) < 0.05).length;
  check(bars.length === e.rain.filter((r) => r > 0).length && inside(bars) && inside(highs) && inside(lows) && thin === 0, `${e.place}: ${bars.length} rain bars, ${highs.length + lows.length} temperature lines, all in the plot, no degenerate bar`);
}

// text: no two boxes overlap in the scientific look
function boxes(items: readonly Item[]): { box: Box; word: string }[] {
  const out: { box: Box; word: string }[] = [];
  for (const it of items) {
    if (it.kind !== "text") continue;
    const b = bounds([it]);
    if (b) out.push({ box: b, word: it.text });
  }
  return out;
}
const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 - 0.05 && b.x0 < a.x1 - 0.05 && a.y0 < b.y1 - 0.05 && b.y0 < a.y1 - 0.05;
for (const size of [170, 110]) {
  for (const e of EXAMPLES.map((x) => x.key).concat("own")) {
    const items = renderStudy(climateChart, { Look: "scientific", Example: e, Size: size });
    const bs = boxes(items);
    const pairs: string[] = [];
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) if (overlaps(bs[i].box, bs[j].box)) pairs.push(`"${bs[i].word}" / "${bs[j].word}"`);
    check(pairs.length === 0, `scientific at Size ${size}, ${e}: ${bs.length} texts, ${pairs.length} overlaps${pairs.length ? ` (${pairs.slice(0, 4).join("; ")})` : ""}`);
  }
}

// every look, palette, hand-drawn and example; and hard settings
{
  let problems = 0;
  let most = 0;
  for (const look of LOOKS) {
    for (const pal of PALETTES) {
      for (const hand of [false, true]) {
        for (const e of EXAMPLES.map((x) => x.key).concat("own")) {
          const items = renderStudy(climateChart, { Look: look.value, Palette: pal.key, HandDrawn: hand, Example: e });
          const bad = sound(items);
          most = Math.max(most, items.length);
          if (bad) console.log(`     ${bad}`);
          if (bad || items.length >= 200) problems++;
          if (look.value === "abstract" && items.some((it) => it.kind === "text")) problems++;
          if (look.value === "scientific" && !items.some((it) => it.kind === "text")) problems++;
        }
      }
    }
  }
  check(problems === 0, `every look, palette (${PALETTES.length}), hand-drawn and example: sound, under 200 items, abstract has no text (most items ${most})`);
  const hard: Record<string, string | number | boolean>[] = [
    { Size: 20 }, { Size: 2000 }, { Size: 90 }, { Example: "own", Highs: "-30 -30 -30 -30 -30 -30 -30 -30 -30 -30 -30 -30", Lows: "-40 -40 -40 -40 -40 -40 -40 -40 -40 -40 -40 -40", Rain: "0 0 0 0 0 0 0 0 0 0 0 0", Sun: "0 0 0 0 0 0 0 0 0 0 0 0" },
    { Example: "own", Highs: "50 50 50 50 50 50 50 50 50 50 50 50", Lows: "45 45 45 45 45 45 45 45 45 45 45 45", Rain: "3000 0 0 0 0 0 0 0 0 0 0 0" }, { Example: "own", Highs: "1 2", Rain: "x y z" }, { Sunshine: false, Comfort: false }, { Place: "" },
  ];
  for (const h of hard) {
    const items = renderStudy(climateChart, { Look: "scientific", ...h });
    const bad = sound(items);
    check(bad === null && items.length < 400, `settings ${JSON.stringify(h).slice(0, 110)}: ${bad ?? `sound, ${items.length} items`}`);
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
