// Tide Chart: the sea's height over some days at a place, drawn with the moon above it so that the
// link between the two shows. The tide is the model in tide.ts, worked from where the moon and the
// sun are: its curve is filled in water colour, the widest and narrowest tides of each spring-neap
// cycle are named, and a row of moons above the plot shows each day's phase, with a faint line down
// from each new and full moon so the lag to the springs (the tide's age) can be read off.

import type { Pt } from "@rodeo.build/vwx";
import { apsides, moonPhase, phaseEvents } from "@rodeo.build/astro/astro";
import { circle, fill, line, polygon, polyline, pt, text, textWidth, type Item, type Pen } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import { placeFields, placeOf, type BuildContext, type FieldDef, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { axes, clock, dateLabel, dateShort, finish, heavier, instant, localParts, moonDisc, placeLabel, plot, zoneLabel, type Plot, type Tick } from "@rodeo.build/site/kit";
import { defaultMeanLevel, tideHeightMany, tideLevels, tideTurns, type TideModel, type TideTurn } from "@rodeo.build/astro/tide";
import { curveXY, heightRange as heightRangeOf } from "@rodeo.build/site/tideSeries";

const DAY_MS = 86_400_000;
/** Points in one run of the curve. 148, so a run's fill (its points and two bottom corners) stays within 150. */
const RUN = 148;
/** The plot's height as a share of its width. */
export const PLOT_RATIO = 0.38;
const QUARTER_NAMES = ["New", "First qtr", "Full", "Last qtr"] as const;

/** The tide settings every tide study shares. */
function tideFields(): FieldDef[] {
  return [
    { name: "SpringRange", label: "Spring range (m)", type: "number", value: 4.8, min: 0.1, max: 16, step: 0.1, group: "Tide" },
    { name: "NeapRange", label: "Neap range (m)", type: "number", value: 2.2, min: 0.05, max: 16, step: 0.1, group: "Tide" },
    { name: "MeanLevel", label: "Mean sea level above datum (m, 0 = automatic)", type: "number", value: 0, min: 0, max: 20, step: 0.05, group: "Tide" },
  ];
}

/** The model tide the settings give. A neap range larger than the spring range counts as equal to it. */
export function modelOf(v: Values): TideModel {
  const springRange = v.num("SpringRange");
  const meanSet = v.num("MeanLevel");
  return {
    springRange,
    neapRange: Math.min(v.num("NeapRange"), springRange),
    lag: v.num("Lag"),
    age: v.num("Age"),
    diurnal: v.num("Diurnal"),
    meanLevel: meanSet > 0 ? meanSet : defaultMeanLevel(springRange),
  };
}

export interface Sample {
  /** days from the span's start */
  readonly day: number;
  /** metres above chart datum */
  readonly height: number;
}

/** Minutes between the curve's samples: finer for a short span. */
export function sampleMinutes(days: number): number {
  return days <= 10 ? 20 : days <= 30 ? 30 : 45;
}

/** The sea's height sampled through `days` days from `from`. */
export function curveSamples(from: number, days: number, latitude: number, longitude: number, m: TideModel): Sample[] {
  const step = sampleMinutes(days) * 60_000;
  const n = Math.round((days * DAY_MS) / step);
  const times = Array.from({ length: n + 1 }, (_, i) => from + i * step);
  const heights = tideHeightMany(times, latitude, longitude, m);
  return times.map((_, i) => ({ day: (i * step) / DAY_MS, height: heights[i] }));
}

/** The plot's height range: a round half metre outside the model's year-round extremes and the samples. */
export function heightRange(m: TideModel, samples: readonly Sample[]): { readonly min: number; readonly max: number } {
  return heightRangeOf(m.meanLevel, m.springRange, Float64Array.from(samples, (s) => s.height));
}

/** The curve as runs of points on the plot. Each run is at most RUN long, and each shares its end point with the next. */
export function curveRuns(samples: readonly Sample[], p: Plot): Pt[][] {
  const xy = curveXY(Float64Array.from(samples, (s) => s.day), Float64Array.from(samples, (s) => s.height), p);
  const pts: Pt[] = [];
  for (let i = 0; i < samples.length; i++) pts.push(pt(xy[2 * i], xy[2 * i + 1]));
  const runs: Pt[][] = [];
  for (let i = 0; i < pts.length - 1; i += RUN - 1) runs.push(pts.slice(i, Math.min(i + RUN, pts.length)));
  return runs;
}

/** The high and low waters across `days` days from `from`, in order. */
export function spanTurns(from: number, days: number, latitude: number, longitude: number, m: TideModel): TideTurn[] {
  return tideTurns(from, from + days * DAY_MS, latitude, longitude, m);
}

/**
 * The springs and the neaps of a span: the high water of the widest tide and of the narrowest tide
 * in each spring-neap swing, at least four days apart. A tide's range runs from its high water to
 * the low water after it.
 */
export function springsAndNeaps(turns: readonly TideTurn[]): { springs: TideTurn[]; neaps: TideTurn[] } {
  const rows: { turn: TideTurn; range: number }[] = [];
  turns.forEach((t, i) => {
    const next = turns[i + 1];
    if (t.kind === "high" && next && next.kind === "low") rows.push({ turn: t, range: t.height - next.height });
  });
  // a local extreme is the widest (sign 1) or narrowest (sign -1) of the tides within about 3.5 days
  const W = 7;
  const extremes = (sign: 1 | -1): TideTurn[] => {
    const found: { turn: TideTurn; range: number }[] = [];
    rows.forEach((r, i) => {
      for (let j = Math.max(0, i - W); j <= Math.min(rows.length - 1, i + W); j++) {
        if (j !== i && sign * (rows[j].range - r.range) > 0) return;
      }
      const last = found[found.length - 1];
      if (last && r.turn.ms - last.turn.ms < 4 * DAY_MS) {
        if (sign * (r.range - last.range) > 0) found[found.length - 1] = r;
      } else found.push(r);
    });
    return found.map((f) => f.turn);
  };
  return { springs: extremes(1), neaps: extremes(-1) };
}

/** Heights pushed apart, top down, so that no two are nearer than `gap`. */
function spreadY(ys: readonly number[], gap: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => b.y - a.y);
  const out = new Array<number>(ys.length);
  let prev = Infinity;
  for (const { y, i } of order) {
    const v = Math.min(y, prev - gap);
    out[i] = v;
    prev = v;
  }
  return out;
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const place = placeOf(v);
  const date = v.date("Date");
  const days = v.int("Days");
  const model = modelOf(v);
  const zone = place.zone;
  const from = instant(date, 0, zone);
  const to = from + days * DAY_MS;
  const size = ctx.size;
  const H = size * PLOT_RATIO;
  const dayOf = (ms: number): number => (ms - from) / DAY_MS;
  const dayParts = (k: number) => localParts(from + k * DAY_MS, zone);

  const samples = curveSamples(from, days, place.latitude, place.longitude, model);
  const range = heightRange(model, samples);
  // room above the plot for the labels that stand over the highest waters
  const top = range.max + (st.labels ? 0.5 : 0);
  const p = plot(0, 0, size, H, 0, days, range.min, top);
  const turns = spanTurns(from, days, place.latitude, place.longitude, model);
  const highs = turns.filter((t) => t.kind === "high");
  const lows = turns.filter((t) => t.kind === "low");
  const items: Item[] = [];

  // the fill under the curve first, so the grid and the lines lie over it
  const runs = curveRuns(samples, p);
  // a long span's curve is thinner and its fill a little stronger, so that the envelope reads
  const fillK = days > 20 ? 0.8 : 0.6;
  for (const run of runs) items.push(polygon([...run, pt(run[run.length - 1].x, p.y0), pt(run[0].x, p.y0)], { fill: fill(st.pal.water, fillK * st.fills) }));

  // the frame: a tick a day (a label each major one when they fit), a tick every 6 hours for three days or fewer
  const major = days <= 14 ? 1 : days <= 35 ? 5 : 7;
  const labelsFit = (size / days) * major >= textWidth("28 Jun", st.small) * 1.2;
  const xs: Tick[] = [];
  for (let k = 0; k < days; k++) {
    const isMajor = k % major === 0;
    xs.push({ at: k, label: isMajor && labelsFit ? dateShort(dayParts(k)) : undefined, major: isMajor });
  }
  if (days <= 3) for (let k = 0; k < days; k++) for (const f of [0.25, 0.5, 0.75]) xs.push({ at: k + f, major: false });
  const step = top - range.min < 4 ? 0.5 : 1;
  const ys: Tick[] = [];
  for (let n = Math.ceil(range.min / step); n * step <= top + 1e-9; n++) {
    const val = n * step;
    ys.push({ at: val, label: step < 1 ? val.toFixed(1) : val.toFixed(0), major: true });
  }
  items.push(...axes(st, p, xs, ys, { y: "Height above chart datum (m)" }));

  // the mean levels, each named past the right end of the plot
  if (v.bool("Levels") && st.grid) {
    const lv = tideLevels(model);
    const rows: [string, number][] = [
      ["MHWS", lv.mhws],
      ["MHWN", lv.mhwn],
      ["MSL", lv.msl],
      ["MLWN", lv.mlwn],
      ["MLWS", lv.mlws],
    ];
    const dashed: Pen = { ...st.thin, dash: [1.2, 0.9] };
    for (const [, h] of rows) items.push(line(pt(0, p.y(h)), pt(size, p.y(h)), dashed));
    if (st.labels) {
      const ys2 = spreadY(rows.map(([, h]) => p.y(h)), st.small * 1.5);
      rows.forEach(([name, h], i) => items.push(text(pt(size + st.small * 0.8, ys2[i]), st.numbers ? `${name} ${h.toFixed(2)}` : name, st.small, st.pal.soft, { valign: "middle" })));
    }
  }

  // the envelope: a thin line through the high waters and another through the low waters
  if (days >= 6) {
    items.push(polyline(highs.map((t) => pt(p.x(dayOf(t.ms)), p.y(t.height))), st.thin));
    items.push(polyline(lows.map((t) => pt(p.x(dayOf(t.ms)), p.y(t.height))), st.thin));
    if (st.labels) {
      const sp = springsAndNeaps(turns);
      for (const [list, word] of [[sp.springs, "Springs"], [sp.neaps, "Neaps"]] as const) {
        for (const t of list) items.push(text(pt(p.x(dayOf(t.ms)), p.y(t.height) + st.small * 0.6), word, st.small, st.pal.ink, { align: "centre", valign: "bottom" }));
      }
    }
  }

  // the curve itself, each run a path of its own
  const curvePen = heavier(st.data, days <= 7 ? 1 : days <= 20 ? 0.75 : 0.55);
  for (const run of runs) items.push(polyline(run, curvePen));

  // each high and low water marked, and when there are three days or fewer, named with its time and height
  if (days <= 3 && st.labels) {
    let edgeHigh = -Infinity;
    let edgeLow = -Infinity;
    for (const t of turns) {
      const x = p.x(dayOf(t.ms));
      const y = p.y(t.height);
      items.push(circle(pt(x, y), st.small * 0.22, { fill: fill(st.pal.ink) }));
      const high = t.kind === "high";
      const str = `${clock(localParts(t.ms, zone).hours)} · ${t.height.toFixed(1)} m`;
      // a label near either edge of the plot turns inward, so that it stays on the paper inside the axes
      const w = textWidth(str, st.small);
      const align = x - w / 2 < 0 ? "left" : x + w / 2 > size ? "right" : "centre";
      const left = align === "left" ? x : align === "right" ? x - w : x - w / 2;
      if (high ? left < edgeHigh : left < edgeLow) continue;
      items.push(text(pt(x, high ? y + st.small * 0.6 : y - st.small * 0.6), str, st.small, st.pal.soft, { align, valign: high ? "bottom" : "top" }));
      if (high) edgeHigh = left + w + st.small * 0.6;
      else edgeLow = left + w + st.small * 0.6;
    }
  }

  // the moons: one at local noon of each day (every second day beyond 31), then the principal phases above them
  if (v.bool("MoonStrip")) {
    const every = days <= 31 ? 1 : 2;
    const stepDays = (size / days) * every;
    const rd = Math.min(size * 0.014, stepDays * 0.35);
    const yM = H + rd + st.small * 2.6;
    for (let k = 0; k < days; k += every) {
      items.push(...moonDisc(pt(p.x(k + 0.5), yM), rd, moonPhase(from + (k + 0.5) * DAY_MS).angle, st, { southern: place.latitude < 0 }));
    }
    let edge = -Infinity;
    for (const e of phaseEvents(from, to)) {
      const x = p.x(dayOf(e.ms));
      if (st.grid && (e.quarter === 0 || e.quarter === 2)) items.push(line(pt(x, yM - rd), pt(x, 0), st.hair));
      if (st.labels) {
        const name = QUARTER_NAMES[e.quarter];
        const w = textWidth(name, st.small);
        if (x - w / 2 > edge) {
          items.push(text(pt(x, yM + rd + st.small * 0.4), name, st.small, st.pal.soft, { align: "centre", valign: "bottom" }));
          edge = x + w / 2 + st.small * 0.5;
        }
      }
    }
    if (st.numbers) for (const a of apsides(from, to)) items.push(text(pt(p.x(dayOf(a.ms)), yM - rd - st.small * 0.4), a.kind === "perigee" ? "P" : "A", st.small, st.pal.soft, { align: "centre", valign: "top" }));
  }

  // the notes: the highest and lowest waters of the span, then the model's numbers
  const hi = highs.length ? highs.reduce((a, b) => (b.height > a.height ? b : a)) : null;
  const lo = lows.length ? lows.reduce((a, b) => (b.height < a.height ? b : a)) : null;
  const stamp = (t: TideTurn): string => {
    const lp = localParts(t.ms, zone);
    return `${dateLabel(lp)} at ${clock(lp.hours)}`;
  };
  const notes: string[] = [
    "A model tide from the moon's and the sun's positions, scaled to the ranges given. Not a prediction for a port: do not use it for navigation.",
    ...(hi && lo ? [`Highest high water ${hi.height.toFixed(2)} m, ${stamp(hi)}; lowest low water ${lo.height.toFixed(2)} m, ${stamp(lo)}.`] : []),
    `Spring range ${model.springRange.toFixed(2)} m, neap range ${model.neapRange.toFixed(2)} m, mean sea level ${model.meanLevel.toFixed(2)} m above chart datum.`,
    `Times are ${zoneLabel(zone)}.`,
  ];
  const subtitle = `${placeLabel(place)} · ${dateLabel(date)} to ${dateLabel(dayParts(days - 1))}`;
  return finish(items, ctx, { title: "Tide Chart", subtitle, notes });
}

export const tideChart: StudyKind = {
  name: "Rodeo Tide Chart",
  label: "Tide Chart",
  family: "moon",
  blurb: "The tide's rise and fall with the moon's phases",
  size: 190,
  fields: [
    ...placeFields(),
    { name: "Date", label: "From", type: "date", value: "2026-06-08", today: true, group: "Span" },
    { name: "Days", label: "Days", type: "integer", value: 30, min: 1, max: 60, step: 1, group: "Span" },
    ...tideFields(),
    { name: "Lag", label: "High water after the moon's passage (h)", type: "number", value: 1.5, min: 0, max: 12.4, step: 0.1, group: "Tide" },
    { name: "Age", label: "Springs after new and full moon (days)", type: "number", value: 1.5, min: 0, max: 4, step: 0.1, group: "Tide" },
    { name: "Diurnal", label: "Unequal tides in a day (0 to 1)", type: "number", value: 0, min: 0, max: 1, step: 0.1, group: "Tide" },
    { name: "MoonStrip", label: "Show the moon", type: "bool", value: true, group: "Diagram" },
    { name: "Levels", label: "Show the mean levels", type: "bool", value: true, group: "Diagram" },
  ],
  build,
};

registerStudy(tideChart);
