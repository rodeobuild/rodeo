// Climate Chart: a place's year in one picture, the classic climate diagram. Twelve months across;
// the mean daily high and low temperatures as a band, with the mean as a dashed line; rainfall as
// bars on a scale of its own at the right; and the sunshine hours as a strip under the months. The
// figures are the user's own, or example figures of the kind published for a place (rounded).

import { circle, fill, line, pen, polygon, polyline, pt, rect, text, textWidth, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import type { BuildContext, Choice, StudyKind, Values } from "@rodeo.build/site/kind";
import { axes, finish, legend, MONTHS, MONTHS_SHORT, plot, type LegendRow, type Tick } from "@rodeo.build/site/kit";
import { mix } from "@rodeo.build/site/style";

/** Twelve monthly figures for one place. Sunshine is null where a place has none. */
export interface ClimateSeries {
  readonly highs: readonly number[];
  readonly lows: readonly number[];
  readonly rain: readonly number[];
  readonly sun: readonly number[] | null;
}

export interface ClimateExample extends ClimateSeries {
  readonly key: string;
  readonly label: string;
  readonly place: string;
  readonly kind: string;
}

/** Example figures of the kind published for each place, rounded: plausible shapes, not the record. */
export const EXAMPLES: readonly ClimateExample[] = [
  {
    key: "london", label: "London, temperate oceanic", place: "London", kind: "temperate oceanic",
    highs: [8, 9, 12, 15, 18, 21, 24, 23, 20, 16, 11, 9], lows: [3, 3, 4, 6, 9, 12, 14, 14, 11, 9, 5, 3],
    rain: [55, 41, 42, 44, 49, 45, 45, 50, 49, 69, 59, 55], sun: [62, 78, 115, 169, 199, 204, 212, 205, 149, 117, 73, 52],
  },
  {
    key: "madrid", label: "Madrid, hot-summer Mediterranean", place: "Madrid", kind: "hot-summer Mediterranean",
    highs: [11, 13, 16, 19, 24, 29, 33, 33, 27, 20, 14, 11], lows: [3, 4, 6, 8, 12, 16, 19, 19, 15, 10, 6, 3],
    rain: [30, 31, 33, 45, 50, 25, 9, 12, 33, 60, 50, 40], sun: [159, 167, 215, 224, 270, 314, 366, 335, 256, 200, 159, 139],
  },
  {
    key: "singapore", label: "Singapore, equatorial", place: "Singapore", kind: "equatorial",
    highs: [31, 31, 32, 32, 33, 32, 32, 32, 31, 31, 30, 30], lows: [23, 23, 24, 24, 24, 24, 24, 24, 24, 23, 23, 23],
    rain: [234, 160, 178, 180, 180, 150, 160, 180, 180, 200, 260, 280], sun: [180, 180, 190, 190, 190, 170, 180, 170, 160, 160, 150, 150],
  },
  {
    key: "cairo", label: "Cairo, hot desert", place: "Cairo", kind: "hot desert",
    highs: [19, 21, 24, 29, 34, 37, 37, 36, 34, 30, 25, 20], lows: [8, 9, 12, 15, 19, 22, 23, 23, 21, 18, 13, 9],
    rain: [5, 5, 5, 2, 1, 0, 0, 0, 0, 1, 5, 6], sun: [250, 260, 300, 320, 350, 370, 370, 340, 300, 280, 250, 240],
  },
  {
    key: "montreal", label: "Montreal, humid continental", place: "Montreal", kind: "humid continental",
    highs: [-6, -4, 2, 11, 19, 24, 27, 25, 20, 13, 5, -2], lows: [-14, -13, -6, 2, 9, 14, 18, 17, 12, 6, 0, -9],
    rain: [70, 60, 70, 80, 90, 100, 90, 90, 90, 70, 80, 80], sun: [100, 120, 160, 180, 240, 260, 280, 250, 190, 150, 90, 70],
  },
  {
    key: "sydney", label: "Sydney, humid subtropical (southern)", place: "Sydney", kind: "humid subtropical (southern)",
    highs: [26, 26, 25, 23, 20, 17, 16, 18, 20, 22, 23, 25], lows: [18, 18, 17, 14, 11, 9, 7, 8, 11, 13, 15, 17],
    rain: [95, 110, 130, 120, 110, 130, 70, 70, 60, 70, 80, 90], sun: [260, 230, 220, 200, 190, 160, 190, 220, 220, 240, 240, 260],
  },
  {
    key: "tromso", label: "Tromsø, subarctic", place: "Tromsø", kind: "subarctic",
    highs: [-1, -1, 1, 5, 10, 15, 18, 17, 12, 6, 2, 0], lows: [-6, -7, -5, -1, 3, 7, 10, 9, 5, 1, -3, -5],
    rain: [48, 40, 38, 30, 30, 40, 50, 60, 70, 70, 60, 50], sun: [0, 0, 25, 110, 240, 300, 300, 190, 90, 30, 0, 0],
  },
];

const LONDON = EXAMPLES[0];
const RAIN_NICE = [20, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000];

/** Numbers in a text, separated by spaces, commas or semicolons; a true minus sign reads as one. */
export function parseSeries(text: string): number[] {
  return text
    .replace(/−/g, "-")
    .split(/[\s,;]+/)
    .filter((s) => s !== "")
    .map(Number)
    .filter((n) => Number.isFinite(n));
}

/** Twelve monthly figures from a text (any more are left out), or null when there are fewer. */
export function monthsOf(text: string): number[] | null {
  const nums = parseSeries(text);
  return nums.length >= 12 ? nums.slice(0, 12) : null;
}

export interface TempScale {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

/** The temperature scale: a round step, from a round number at or below the lowest low (at most 0) to one above the highest high. */
export function tempScale(highs: readonly number[], lows: readonly number[]): TempScale {
  const hi = Math.max(...highs);
  const lo = Math.min(...lows);
  const step = hi - lo <= 25 ? 5 : 10;
  return { min: Math.min(0, Math.floor(lo / step) * step), max: Math.floor(hi / step) * step + step, step };
}

/** The rainfall scale: the first round top above 110% of the wettest month, and a tick step giving about eight ticks. */
export function rainScale(rain: readonly number[]): { readonly top: number; readonly step: number } {
  const wet = Math.max(0, ...rain);
  const top = RAIN_NICE.find((n) => n >= wet * 1.1) ?? Math.ceil((wet * 1.1) / 100) * 100;
  const step = [20, 50, 100, 200, 500, 1000].find((n) => n >= top / 8) ?? Math.ceil(top / 8 / 1000) * 1000;
  return { top, step };
}

export interface ClimateSummary {
  /** the mean temperature of each month: the midpoint of its high and low */
  readonly means: readonly number[];
  readonly warmest: number;
  readonly coldest: number;
  readonly annualMean: number;
  readonly totalRain: number;
  readonly wettest: number;
  readonly driest: number;
  readonly totalSun: number | null;
}

/** What a year of a place comes to: its warmest and coldest months, its mean, its rain and its sunshine. */
export function summaryOf(s: ClimateSeries): ClimateSummary {
  const means = s.highs.map((h, i) => (h + (s.lows[i] ?? h)) / 2);
  const argMax = (xs: readonly number[]): number => xs.indexOf(Math.max(...xs));
  const argMin = (xs: readonly number[]): number => xs.indexOf(Math.min(...xs));
  return {
    means,
    warmest: argMax(means),
    coldest: argMin(means),
    annualMean: means.reduce((a, b) => a + b, 0) / means.length,
    totalRain: s.rain.reduce((a, b) => a + b, 0),
    wettest: argMax(s.rain),
    driest: argMin(s.rain),
    totalSun: s.sun ? s.sun.reduce((a, b) => a + b, 0) : null,
  };
}

const fmt1 = (n: number): string => n.toFixed(1);
const fmtInt = (n: number): string => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const signed = (n: number): string => String(n).replace("-", "−");

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const ex = EXAMPLES.find((e) => e.key === v.pick("Example"));
  const series: ClimateSeries = ex ?? {
    highs: monthsOf(v.str("Highs")) ?? LONDON.highs,
    lows: monthsOf(v.str("Lows")) ?? LONDON.lows,
    rain: monthsOf(v.str("Rain")) ?? LONDON.rain,
    sun: monthsOf(v.str("Sun")),
  };
  const sunOn = v.bool("Sunshine") && series.sun !== null;
  const typedPlace = v.str("Place").trim();
  const place = ex && (typedPlace === "" || typedPlace === "London") ? ex.place : typedPlace;

  const W = ctx.size;
  const H = W * 0.5;
  const ts = tempScale(series.highs, series.lows);
  const rs = rainScale(series.rain);
  const p = plot(0, 0, W, H, 0, 12, ts.min, ts.max);
  const cx = (i: number): number => p.x(i + 0.5);
  const ry = (r: number): number => (r / rs.top) * H;
  const tick = st.text * 0.5;
  const colW = W / 12;
  const bar = colW * 0.7;
  const monthName = ctx.size < 90 ? MONTHS_SHORT.map((m) => m[0]) : MONTHS_SHORT;
  const rainFill = Math.min(1, 0.4 + 0.55 * st.fills);
  const sunColor = mix(st.pal.warm, st.pal.light, 0.35);
  const items: Item[] = [];

  // the frame, the month and temperature ticks, and the grid
  const xs: Tick[] = Array.from({ length: 13 }, (_, i) => ({ at: i, major: true }));
  const ys: Tick[] = [];
  for (let n = Math.ceil(ts.min / ts.step); n * ts.step <= ts.max; n++) ys.push({ at: n * ts.step, label: signed(n * ts.step), major: true });
  items.push(...axes(st, p, xs, ys, { y: "Temperature (°C)" }));

  // the comfort band, 18 to 24 degrees, clipped to the scale
  const comfortLo = Math.max(18, ts.min);
  const comfortHi = Math.min(24, ts.max);
  const comfort = v.bool("Comfort") && st.grid && comfortHi > comfortLo;
  if (comfort) items.push(rect(0, p.y(comfortLo), W, p.y(comfortHi), { fill: fill(st.pal.third, 0.12) }));

  // rainfall: a bar a month from the base up, each value named in the bar when the scientific look says numbers
  series.rain.forEach((r, i) => {
    const h = ry(r);
    if (h >= 0.05) items.push(rect(cx(i) - bar / 2, 0, cx(i) + bar / 2, h, { fill: fill(st.pal.water, rainFill) }));
    if (st.numbers) items.push(text(pt(cx(i), st.small * 0.4), String(Math.round(r)), st.small, st.pal.ink, { align: "centre", valign: "bottom" }));
  });

  // temperature: the band between the highs and lows, its two edges, the mean and a dot on each month's high and low
  const highPts = series.highs.map((t, i) => pt(cx(i), p.y(t)));
  const lowPts = series.lows.map((t, i) => pt(cx(i), p.y(t)));
  items.push(polygon([...highPts, ...[...lowPts].reverse()], { fill: fill(st.pal.warm, Math.min(1, 0.3 + 0.4 * st.fills)) }));
  if (st.grid && ts.min < 0 && series.lows.some((t) => t < 0)) {
    items.push(line(pt(0, p.y(0)), pt(W, p.y(0)), st.thin));
    if (st.numbers) items.push(text(pt(W - st.small * 0.5, p.y(0) + st.small * 0.4), "0 °C", st.small, st.pal.soft, { align: "right", valign: "bottom" }));
  }
  items.push(polyline(highPts, st.data));
  items.push(polyline(lowPts, pen(st.pal.cool, st.data.width)));
  if (st.labels) {
    const means = summaryOf(series).means.map((m, i) => pt(cx(i), p.y(m)));
    items.push(polyline(means, pen(st.pal.ink, st.thin.width, { dash: [1.2, 0.9] })));
    for (const q of highPts) items.push(circle(q, st.small * 0.22, { fill: fill(st.pal.accent) }));
    for (const q of lowPts) items.push(circle(q, st.small * 0.22, { fill: fill(st.pal.cool) }));
  }
  if (comfort && st.numbers) items.push(text(pt(W - st.small * 0.5, p.y(comfortLo) + st.small * 0.4), "comfort 18–24 °C", st.small, st.pal.soft, { align: "right", valign: "bottom" }));

  // the rainfall scale on the right, its own
  const rainTicks: number[] = [];
  for (let r = 0; r <= rs.top + 1e-9; r += rs.step) rainTicks.push(r);
  const widest = Math.max(0, ...rainTicks.map((r) => textWidth(String(r), st.small)));
  if (st.grid) {
    if (!st.minor) items.push(line(pt(W, 0), pt(W, H), st.thin));
    for (const r of rainTicks) {
      items.push(line(pt(W, ry(r)), pt(W + tick, ry(r)), st.thin));
      if (st.labels) items.push(text(pt(W + tick + st.small * 0.5, ry(r)), String(r), st.small, st.pal.soft, { align: "left", valign: "middle" }));
    }
  }
  const rightName = W + tick + st.small * 0.5 + widest + st.small * 1.6;
  if (st.labels) items.push(text(pt(rightName, H / 2), "Rain (mm)", st.small, st.pal.soft, { align: "centre", valign: "bottom", angle: -90 }));

  // the month names, then the sunshine strip under them
  const monthTop = -(tick + st.small * 0.6);
  if (st.labels) for (let i = 0; i < 12; i++) items.push(text(pt(cx(i), monthTop), monthName[i], st.small, st.pal.soft, { align: "centre", valign: "top" }));
  if (sunOn && series.sun) {
    const sun = series.sun;
    const SH = 0.14 * W;
    const stripTop = monthTop - st.small * 2.5;
    const base = stripTop - SH;
    const sunTop = Math.max(100, Math.ceil((Math.max(...sun) * 1.25) / 100) * 100);
    const sh = (hours: number): number => (hours / sunTop) * SH;
    if (st.grid) items.push(line(pt(0, base), pt(W, base), st.thin));
    sun.forEach((hours, i) => {
      if (sh(hours) >= 0.05) items.push(rect(cx(i) - bar / 2, base, cx(i) + bar / 2, base + sh(hours), { fill: fill(sunColor) }));
      if (st.numbers) items.push(text(pt(cx(i), base + sh(hours) + st.small * 0.3), String(Math.round(hours)), st.small, st.pal.soft, { align: "centre", valign: "bottom" }));
    });
    if (st.labels) items.push(text(pt(-tick - st.small * 0.5, base + SH / 2), "Sunshine (h)", st.small, st.pal.soft, { align: "right", valign: "middle" }));
  }

  // the legend, to the right of the rain scale
  if (st.labels) {
    const rows: LegendRow[] = [
      { label: "Mean daily high", pen: st.data },
      { label: "Mean daily low", pen: pen(st.pal.cool, st.data.width) },
      { label: "Mean", pen: { ...st.thin, dash: [1.2, 0.9] } },
      { label: "Rainfall", fill: { color: st.pal.water, opacity: rainFill } },
    ];
    if (sunOn) rows.push({ label: "Sunshine", fill: { color: sunColor } });
    items.push(...legend(st, pt(rightName + st.small * 1.6 + st.small * 1.5, H), rows));
  }

  const s = summaryOf(series);
  const notes = [
    `Warmest month ${MONTHS[s.warmest]} (mean ${fmt1(s.means[s.warmest])} °C), coldest ${MONTHS[s.coldest]} (${fmt1(s.means[s.coldest])} °C). Annual mean ${fmt1(s.annualMean)} °C.`,
    `Rain ${fmtInt(s.totalRain)} mm a year: wettest ${MONTHS[s.wettest]} (${Math.round(series.rain[s.wettest])} mm), driest ${MONTHS[s.driest]} (${Math.round(series.rain[s.driest])} mm).`,
  ];
  if (s.totalSun !== null) notes.push(`Sunshine ${fmtInt(s.totalSun)} hours a year.`);
  if (ex) notes.push("Example figures of the kind published for this place, rounded: check against the local climate normals.");
  const climate = ex ? ex.kind : "typed figures";
  return finish(items, ctx, { title: "Climate Chart", subtitle: place ? `${place} · ${climate}` : climate, notes });
}

const CHOICES: readonly Choice[] = [{ value: "own", label: "My own figures" }, ...EXAMPLES.map((e) => ({ value: e.key, label: e.label }))];
const ownOnly = (v: Values): boolean => v.pick("Example") === "own";

export const climateChart: StudyKind = {
  name: "Rodeo Climate Chart",
  label: "Climate Chart",
  family: "climate",
  blurb: "A year's temperature, rain and sunshine by month",
  size: 170,
  fields: [
    { name: "Place", label: "Place name (blank: the example's place)", type: "text", value: "", group: "Climate" },
    { name: "Example", label: "Start from", type: "choice", value: "london", choices: CHOICES, group: "Climate" },
    { name: "Highs", label: "Mean daily high °C, Jan to Dec", type: "text", value: "8 9 12 15 18 21 24 23 20 16 11 9", group: "Climate", when: ownOnly },
    { name: "Lows", label: "Mean daily low °C, Jan to Dec", type: "text", value: "3 3 4 6 9 12 14 14 11 9 5 3", group: "Climate", when: ownOnly },
    { name: "Rain", label: "Rainfall mm, Jan to Dec", type: "text", value: "55 41 42 44 49 45 45 50 49 69 59 55", group: "Climate", when: ownOnly },
    { name: "Sun", label: "Sunshine hours, Jan to Dec (optional)", type: "text", value: "62 78 115 169 199 204 212 205 149 117 73 52", group: "Climate", when: ownOnly },
    { name: "Sunshine", label: "Show sunshine hours", type: "bool", value: true, group: "Diagram" },
    { name: "Comfort", label: "Mark the comfort band (18 to 24 °C)", type: "bool", value: true, group: "Diagram" },
  ],
  build,
};

registerStudy(climateChart);
