// Moon Year: a year at a place as two charts on one width. Above, the height of each full moon's
// night (its highest point) through the year, over the sun's height at noon: the full moon stands high
// when the sun stands low. Below, the moon's distance from the Earth through the year, with its
// perigees and apogees, the full moons on the curve, and the supermoons ringed. New moons run along
// the base of the upper chart, and the marked date is a line through both.

import type { Pt } from "@rodeo.build/vwx";
import { apsides, daysInMonth, moonPassage, moonPosition, moonPositionMany, phaseEvents } from "@rodeo.build/astro/astro";
import { noonAltitudes } from "@rodeo.build/site/daylight";
import { yearFrame } from "@rodeo.build/site/studies/moonYear";
import { startSiteWasm } from "../../../app/siteWasm.ts";
import { circle, fill, line, pen, polygon, polyline, pt, text, textWidth, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import { placeFields, placeOf, type BuildContext, type DateParts, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { axes, dateShort, deg, finish, instant, legend, localParts, MONTHS, MONTHS_SHORT, moonDisc, placeLabel, plot, zoneLabel, type LegendRow, type Tick } from "@rodeo.build/site/kit";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** A moment's local calendar date and clock hours. */
type Local = DateParts & { readonly hours: number };

/** A full moon of the year: its instant, local date, the highest point of its night (never below 0), and its distance. */
export interface FullMoon {
  readonly ms: number;
  readonly local: Local;
  readonly altitude: number;
  readonly km: number;
}

/** The local noon at or before an instant, by a clock `zone` hours ahead of UTC. */
function noonBefore(ms: number, zone: number): number {
  const noon = instant(localParts(ms, zone), 12, zone);
  return noon > ms ? noon - DAY_MS : noon;
}

/** The instants of one lunar quarter (0 new, 2 full) in a year by a clock `zone` hours ahead of UTC, with local dates. */
export function quarterMoons(year: number, zone: number, quarter: 0 | 2): { readonly ms: number; readonly local: Local }[] {
  const from = instant({ year, month: 1, day: 1 }, 0, zone);
  const to = instant({ year: year + 1, month: 1, day: 1 }, 0, zone);
  return phaseEvents(from, to)
    .filter((e) => e.quarter === quarter)
    .map((e) => ({ ms: e.ms, local: localParts(e.ms, zone) }));
}

/** The full moons of a year at a place: each one's date, its night's highest point and its distance. */
export function fullMoonsOfYear(year: number, latitude: number, longitude: number, zone: number): FullMoon[] {
  return quarterMoons(year, zone, 2).map(({ ms, local }) => ({
    ms,
    local,
    altitude: Math.max(0, moonPassage(noonBefore(ms, zone), latitude, longitude).transitAltitude),
    km: moonPosition(ms).km,
  }));
}

/** The sun's highest point of each day's noon (clamped at 0 for the polar night), sampled every `stepDays` days of a year. */
export function sunNoonAltitudes(year: number, latitude: number, longitude: number, zone: number, stepDays = 5): { readonly ms: number; readonly altitude: number }[] {
  startSiteWasm();
  const days = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY_MS;
  // every stepDays days, and always the last day of the year so the curve reaches the chart's edge
  const offsets: number[] = [];
  for (let d = 0; d < days; d += stepDays) offsets.push(d);
  if (offsets[offsets.length - 1] !== days - 1) offsets.push(days - 1);
  const locals = offsets.map((d) => {
    const day = new Date(Date.UTC(year, 0, 1 + d));
    return { year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate() };
  });
  // every day's sun in one call (noonAltitudes), then each day's instant at noon
  const altitudes = noonAltitudes(latitude, longitude, zone, locals);
  return locals.map((local, i) => ({ ms: instant(local, 12, zone), altitude: altitudes[i]! }));
}

/**
 * The sun's noon curve on the upper chart, `W` wide, in paper mm, and the closed outline under it: the
 * curve from the chart's left edge to its right edge, then down to the bottom right and back along the bottom.
 */
export function sunWash(year: number, latitude: number, longitude: number, zone: number, W: number): { readonly curve: Pt[]; readonly outline: Pt[] } {
  const H = 0.42 * W;
  const start = instant({ year, month: 1, day: 1 }, 0, zone);
  const end = instant({ year: year + 1, month: 1, day: 1 }, 0, zone);
  const days = (end - start) / DAY_MS;
  const samples = sunNoonAltitudes(year, latitude, longitude, zone, 5);
  const curve = samples.map((s, i) => pt(i === 0 ? 0 : i === samples.length - 1 ? W : ((s.ms - start) / DAY_MS / days) * W, (s.altitude / 90) * H));
  return { curve, outline: [...curve, pt(W, 0), pt(0, 0)] };
}

/** A distance in km, to 100 km, with thousands marked. */
function km(n: number): string {
  return String(Math.round(n / 100) * 100).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const place = placeOf(v);
  const { latitude: lat, longitude: lon, zone } = place;
  const year = v.int("Year");
  const date = v.date("Date");
  const distance = v.bool("Distance");
  const newMoons = v.bool("NewMoons");
  const W = ctx.size;
  const H = 0.42 * W;
  const gap = st.text * 1.5;
  const LH = 0.2 * W;
  const start = instant({ year, month: 1, day: 1 }, 0, zone);
  const end = instant({ year: year + 1, month: 1, day: 1 }, 0, zone);
  const days = (end - start) / DAY_MS;
  const dayOf = (ms: number): number => (ms - start) / DAY_MS;
  const monthStart = (m: number): number => instant({ year, month: m, day: 1 }, 0, zone);
  const up = plot(0, 0, W, H, 0, days, 0, 90);
  const lowTop = -gap;
  const lowBottom = lowTop - LH;
  const low = plot(0, lowBottom, W, lowTop, 0, days, 355_000, 408_000);
  // the year's curves, points and anchors in one call (site.wasm, or its TypeScript): the sun's noon curve, the full moons, the
  // distance curve and the apsides when the lower chart is drawn, the new moons along the base, and the month names
  const fulls = fullMoonsOfYear(year, lat, lon, zone);
  const step = 12 * HOUR_MS;
  const distTimes = distance ? Array.from({ length: Math.round((end - start) / step) + 1 }, (_, i) => start + i * step) : [];
  const places = distance ? moonPositionMany(distTimes) : [];
  const geo = yearFrame({
    w: W,
    h: H,
    lowTop,
    lowBottom,
    start,
    end,
    mark: instant({ year, month: date.month, day: Math.min(date.day, daysInMonth(year, date.month)) }, 12, zone),
    distance,
    small: st.small,
    sun: sunNoonAltitudes(year, lat, lon, zone, 5).map((s) => ({ ms: s.ms, altitude: s.altitude })),
    fulls: fulls.map((f) => ({ ms: f.ms, altitude: f.altitude, km: f.km })),
    dists: distTimes.map((ms, i) => ({ ms, km: places[i]!.km })),
    aps: distance ? apsides(start, end).map((a) => ({ ms: a.ms, km: a.km })) : [],
    news: quarterMoons(year, zone, 0).map((e) => e.ms),
    months: Array.from({ length: 13 }, (_, m) => monthStart(m + 1)),
  });
  const items: Item[] = [];

  // the upper chart's frame and height ticks, and the month boundaries on the bottom
  const boundaries: Tick[] = Array.from({ length: 11 }, (_, i) => ({ at: dayOf(monthStart(i + 2)), major: true }));
  const heights: Tick[] = Array.from({ length: 10 }, (_, i) => {
    const a = i * 10;
    const label = st.numbers || a % 30 === 0 ? deg(a) : undefined;
    return label === undefined ? { at: a, major: a % 30 === 0 } : { at: a, major: a % 30 === 0, label };
  });
  items.push(...axes(st, up, boundaries, heights, { y: "Height above the horizon" }));

  // the sun's noon height through the year, with a light wash under it
  items.push(polygon([...geo.sunCurve, pt(W, 0), pt(0, 0)], { fill: fill(st.pal.warm, 0.35 * st.fills) }));
  items.push(polyline(geo.sunCurve, pen(st.pal.warm, 0.4 * st.weight)));

  // the marked date, in this year (a 29 February in a year without one reads as the 28th)
  items.push(line(pt(geo.markX, H), pt(geo.markX, distance ? lowBottom : 0), pen(st.pal.second, 0.3 * st.weight)));

  // the full moons: the discs joined up, their dates, and each one's altitude in scientific
  const rFull = 0.016 * W;
  const tops = geo.tops;
  if (tops.length > 1) items.push(polyline(tops, pen(st.pal.accent, 0.35 * st.weight)));
  // each date goes above or below its disc, the side it is in turn for and the other when that would
  // touch a date already placed; one that fits on neither side is left out
  const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  fulls.forEach((f, i) => {
    const p = tops[i];
    items.push(...moonDisc(p, rFull, 180, st));
    if (!st.labels) return;
    const words = st.numbers ? `${dateShort(f.local)} · ${deg(f.altitude)}` : dateShort(f.local);
    const w = textWidth(words, st.small);
    const h = st.small * 1.3;
    // kept inside the chart's left and right edges
    const ax = Math.max(w / 2, Math.min(W - w / 2, p.x));
    const sides = i % 2 === 0 ? [true, false] : [false, true];
    for (const above of sides) {
      const y = above ? p.y + rFull + st.small * 0.6 : p.y - rFull - st.small * 0.6;
      const box = { x0: ax - w / 2, x1: ax + w / 2, y0: above ? y : y - h, y1: above ? y + h : y };
      const touches = placed.some((q) => box.x0 < q.x1 && q.x0 < box.x1 && box.y0 < q.y1 && q.y0 < box.y1);
      if (touches) continue;
      placed.push(box);
      items.push(text(pt(ax, y), words, st.small, st.pal.ink, { align: "centre", valign: above ? "bottom" : "top" }));
      return;
    }
  });

  // the new moons, dark, in a row along the base
  if (newMoons) {
    const rNew = 0.011 * W;
    for (const nx of geo.newX) items.push(...moonDisc(pt(nx, rNew * 1.2), rNew, 0, st));
  }

  // the lower chart: the distance through the year, its apsides, the full moons on it, the supermoons
  if (distance) {
    const distTicks: Tick[] = [360_000, 380_000, 400_000].map((at) => ({ at, major: true, label: st.numbers ? `${km(at)} km` : String(at / 1000) }));
    items.push(...axes(st, low, boundaries, distTicks, { y: st.numbers ? undefined : "Distance (1,000 km)" }));
    const curve: Pt[] = geo.distanceCurve;
    for (let i = 0; i < curve.length - 1; i += 149) items.push(polyline(curve.slice(i, i + 150), pen(st.pal.soft, 0.3 * st.weight)));
    for (const a of geo.apsides) items.push(circle(a, 0.006 * W, { fill: fill(st.pal.soft) }));
    for (const f of geo.fullsLow) {
      const p = f.at;
      items.push(...moonDisc(p, 0.011 * W, 180, st));
      if (f.supermoon) {
        items.push(circle(p, 0.02 * W, { pen: pen(st.pal.accent, 0.35 * st.weight) }));
        if (st.labels) items.push(text(pt(p.x, f.nameY), "Supermoon", st.small, st.pal.accent, { align: "centre", valign: "bottom" }));
      }
    }
  }

  // the month names, under the lowest chart
  const under = distance ? lowBottom : 0;
  if (st.labels) {
    for (let m = 1; m <= 12; m++) {
      items.push(text(pt(geo.monthX[m - 1]!, under - st.text * 0.5 - st.small * 0.5), MONTHS_SHORT[m - 1], st.small, st.pal.soft, { align: "centre", valign: "top" }));
    }
  }

  // the legend, to the right of the upper chart
  const rows: LegendRow[] = [
    { label: "Sun at noon", pen: pen(st.pal.warm, 0.4 * st.weight) },
    { label: "Full moon, highest in the night", pen: pen(st.pal.accent, 0.35 * st.weight) },
  ];
  if (newMoons) rows.push({ label: "New moon", dot: st.pal.dark });
  if (distance) rows.push({ label: "Moon's distance", pen: pen(st.pal.soft, 0.3 * st.weight) });
  rows.push({ label: "Marked date", pen: pen(st.pal.second, 0.3 * st.weight) });
  items.push(...legend(st, pt(W + 9 + st.text * 2, H), rows));

  // the notes: the highest and lowest full moons, how many there are, the supermoons, the closest and farthest
  const notes: string[] = [];
  if (st.numbers && fulls.length) {
    const hi = fulls.reduce((a, b) => (b.altitude > a.altitude ? b : a));
    const lo = fulls.reduce((a, b) => (b.altitude < a.altitude ? b : a));
    notes.push(`Highest full moon ${dateShort(hi.local)} at ${deg(hi.altitude)}; lowest ${dateShort(lo.local)} at ${deg(lo.altitude)}.`);
    const twice = MONTHS.filter((_, i) => fulls.filter((f) => f.local.month === i + 1).length >= 2);
    notes.push(`${fulls.length} full moons${twice.length ? `; ${twice.join(" and ")} ${twice.length > 1 ? "have" : "has"} two` : "; no calendar month has two"}.`);
    const supers = fulls.filter((f) => f.km < 361_000);
    notes.push(supers.length ? `Supermoons: ${supers.map((f) => `${dateShort(f.local)} (${km(f.km)} km)`).join(", ")}.` : "No full moon comes within 361,000 km this year.");
    const aps = apsides(start, end);
    const perigees = aps.filter((a) => a.kind === "perigee");
    const apogees = aps.filter((a) => a.kind === "apogee");
    if (perigees.length && apogees.length) {
      const p = perigees.reduce((a, b) => (b.km < a.km ? b : a));
      const q = apogees.reduce((a, b) => (b.km > a.km ? b : a));
      notes.push(`Closest perigee ${dateShort(localParts(p.ms, zone))} (${km(p.km)} km), farthest apogee ${dateShort(localParts(q.ms, zone))} (${km(q.km)} km). Times in ${zoneLabel(zone)}.`);
    }
  }
  return finish(items, ctx, { title: "Moon Year", subtitle: `${placeLabel(place)} · ${year}`, notes });
}

export const moonYear: StudyKind = {
  name: "Rodeo Moon Year",
  label: "Moon Year",
  family: "moon",
  blurb: "Full moons through the seasons: height and distance",
  size: 180,
  fields: [
    ...placeFields(),
    { name: "Year", label: "Year", type: "integer", value: 2026, min: 1900, max: 2100, step: 1, group: "Year" },
    { name: "Date", label: "Marked date", type: "date", value: "2026-06-21", group: "Year", today: true },
    { name: "Distance", label: "Show the moon's distance", type: "bool", value: true, group: "Diagram" },
    { name: "NewMoons", label: "Show the new moons", type: "bool", value: true, group: "Diagram" },
  ],
  build,
};

registerStudy(moonYear);
