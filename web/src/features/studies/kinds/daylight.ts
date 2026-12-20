// Daylight: how light and dark share each day of a year at a place. The chart form runs the days
// across and the clock up: a night band over the whole plot, with lighter bands for the astronomical,
// nautical and civil twilights and the day, and the sunrise and sunset curves through them. The ring
// form wraps the same year round a circle, 1 January at the top, each day a thin slice, with midnight
// at the inner edge and midnight again at the outer edge. Summer time moves the clock an hour between
// its two change days; the marked date and the year's longest and shortest days are noted.

import type { Pt } from "@rodeo.build/vwx";
import { dayOfYear, daysInMonth, seasons, sunDay } from "@rodeo.build/astro/astro";
import { sunRows, type SunCrossing, type SunRow } from "@rodeo.build/site/daylight";
import { circle, fill, line, pen, polar, polygon, polyline, pt, rect, text, textWidth, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import { placeFields, placeOf, type BuildContext, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { axes, clock, dateLabel, finish, heavier, legend, localParts, MONTHS_SHORT, placeLabel, plot, span, zoneLabel, type LegendRow, type Tick } from "@rodeo.build/site/kit";
import { ground, mix } from "@rodeo.build/site/style";
import { startSiteWasm } from "../../../app/siteWasm.ts";

/** The sun's centre at its rising and setting: a little under the horizon, for the refraction and its own size. */
export const DAY_ALTITUDE = -0.833;
/** The altitudes the twilight bands start at, darkest first. */
const TWILIGHT_ALTITUDES = [-18, -12, -6];

/** The days in a year: 366 in a leap year. */
export function yearDays(year: number): number {
  return daysInMonth(year, 2) === 29 ? 366 : 365;
}

/** The month and day of a day of a year (index 0 for 1 January). */
export function dateOfIndex(year: number, index: number): { month: number; day: number } {
  const d = new Date(Date.UTC(year, 0, 1 + index));
  return { month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** The last Sunday of a month of a year. */
function lastSunday(year: number, month: number): number {
  const last = daysInMonth(year, month);
  return last - new Date(Date.UTC(year, month - 1, last)).getUTCDay();
}

/** The days summer time changes: the clock goes on at the first and back at the second (summer time is from the first, up to the second). */
export function summerTimeChanges(year: number): { readonly start: { readonly month: number; readonly day: number }; readonly end: { readonly month: number; readonly day: number } } {
  return { start: { month: 3, day: lastSunday(year, 3) }, end: { month: 10, day: lastSunday(year, 10) } };
}

/** Whether summer time is on a date, given the setting. */
export function inSummerTime(year: number, month: number, day: number, summer: boolean): boolean {
  if (!summer) return false;
  const { start, end } = summerTimeChanges(year);
  const k = month * 100 + day;
  return k >= start.month * 100 + start.day && k < end.month * 100 + end.day;
}

export interface DayLight {
  /** clock hours of sunrise and sunset (the sun's centre at -0.833 degrees), and of noon */
  readonly rise: number;
  readonly set: number;
  readonly noon: number;
  /** hours the sun is up */
  readonly length: number;
}

/** A day's sunrise, sunset and daylight at a place by its clock; "up" or "down" when the sun stays up or down all day. */
export function dayLight(year: number, month: number, day: number, latitude: number, longitude: number, zone: number, summer = false): DayLight | "up" | "down" {
  const sd = sunDay(year, month, day, latitude, longitude, zone);
  const c = sd.crossing(DAY_ALTITUDE);
  if (c === "up" || c === "down") return c;
  const shift = inSummerTime(year, month, day, summer) ? 1 : 0;
  return { rise: c.rise + shift, set: c.set + shift, noon: sd.noon + shift, length: c.set - c.rise };
}

/** Hours of daylight a day gives at an altitude: 24 when the sun stays up, 0 when it stays down. */
function lengthOf(c: SunCrossing): number {
  return c === "up" ? 24 : c === "down" ? 0 : c.set - c.rise;
}

const clampH = (h: number): number => Math.max(0, Math.min(24, h));

interface Window {
  readonly lo: number;
  readonly hi: number;
}

/** The clock hours a day's sun is above an altitude (its crossing `c`, the day's noon): from `lo` to `hi`, kept within the day. */
function windowAt(c: SunCrossing, noon: number, shift: number): Window {
  if (c === "up") return { lo: 0, hi: 24 };
  if (c === "down") {
    const n = clampH(noon + shift);
    return { lo: n, hi: n };
  }
  const a = clampH(c.rise + shift);
  const b = clampH(c.set + shift);
  return { lo: Math.min(a, b), hi: Math.max(a, b) };
}

/** One sampled day: its place along the year (days, from 0), the window for each altitude and its noon. */
interface Row {
  readonly x: number;
  readonly windows: readonly Window[];
  readonly noon: number;
}

/** The indexes of the days sampled: every second day, and the last. */
export function sampledDays(year: number): number[] {
  const n = yearDays(year);
  const out: number[] = [];
  for (let i = 0; i < n; i += 2) out.push(i);
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}

/** The sampled days' rows, from the year's sun (sunRows, one for each day of the year). */
function rowsOf(year: number, summer: boolean, sun: readonly SunRow[], days: readonly { month: number; day: number }[]): Row[] {
  return sampledDays(year).map((i) => {
    const { month, day } = days[i];
    const s = sun[i];
    const shift = inSummerTime(year, month, day, summer) ? 1 : 0;
    return { x: i + 0.5, windows: s.crossings.map((c) => windowAt(c, s.noon, shift)), noon: clampH(s.noon + shift) };
  });
}

/** The rows with the year's two ends added at its first and last days' edges. */
function withEnds(rows: readonly Row[], n: number): Row[] {
  return [{ ...rows[0], x: 0 }, ...rows, { ...rows[rows.length - 1], x: n }];
}

/** A band's closed outline: the lower edge over the year, then the upper edge back. */
function bandPoints(rows: readonly Row[], k: number, map: (x: number, h: number) => Pt): Pt[] {
  return [...rows.map((r) => map(r.x, r.windows[k].lo)), ...[...rows].reverse().map((r) => map(r.x, r.windows[k].hi))];
}

/** The index of each month's first day, then the year's length. */
function monthStarts(year: number): number[] {
  const out: number[] = [];
  for (let m = 1; m <= 12; m++) out.push(dayOfYear(year, m, 1) - 1);
  out.push(yearDays(year));
  return out;
}

function build(v: Values, ctx: BuildContext): Item[] {
  startSiteWasm();
  const st = ctx.style;
  const place = placeOf(v);
  const year = v.int("Year");
  const summer = v.bool("SummerTime");
  const twilight = v.bool("Twilight");
  const ring = v.pick("Form") === "ring";
  const n = yearDays(year);
  const marked = v.date("Date");
  const mm = marked.month;
  const md = Math.min(marked.day, daysInMonth(year, mm));
  const markedAt = dayOfYear(year, mm, md) - 1;

  // the bands, darkest first: each is the part of the day the sun is above its altitude
  const altitudes = twilight ? [...TWILIGHT_ALTITUDES, DAY_ALTITUDE] : [DAY_ALTITUDE];
  const bandNames = twilight ? ["Astronomical twilight", "Nautical twilight", "Civil twilight", "Day"] : ["Day"];
  const shades = twilight ? [0.25, 0.5, 0.75, 1].map((t) => mix(st.pal.dark, st.pal.light, t)) : [st.pal.light];
  const last = altitudes.length - 1;
  // the sun of every day of the year, at each altitude: one call for the diagram (sunRows)
  const days = Array.from({ length: n }, (_, i) => dateOfIndex(year, i));
  const sun = sunRows(year, place.latitude, place.longitude, place.zone, altitudes, days);
  const rows = rowsOf(year, summer, sun, days);
  const ext = withEnds(rows, n);

  // the year's longest and shortest days (at the day altitude, by the clock without summer time)
  const lens: number[] = [];
  for (let i = 0; i < n; i++) lens.push(lengthOf(sun[i].crossings[last]));
  const maxLen = Math.max(...lens);
  const minLen = Math.min(...lens);
  const markedDay = dayLight(year, mm, md, place.latitude, place.longitude, place.zone, summer);
  const W = ctx.size;
  const items: Item[] = [];

  if (!ring) {
    const H = W * 0.6;
    const p = plot(0, 0, W, H, 0, n, 0, 24);
    const at = (x: number, h: number): Pt => pt(p.x(x), p.y(h));
    items.push(rect(0, 0, W, H, { fill: fill(st.pal.dark) }));
    altitudes.forEach((_, k) => items.push(polygon(bandPoints(ext, k, at), { fill: fill(shades[k]) })));
    if (st.numbers) items.push(polyline(ext.map((r) => at(r.x, r.noon)), st.thin));
    items.push(polyline(ext.map((r) => at(r.x, r.windows[last].lo)), st.data));
    items.push(polyline(ext.map((r) => at(r.x, r.windows[last].hi)), st.data));

    // the axes: month boundaries, then the clock; the month names sit under their months
    if (st.grid) {
      const starts = monthStarts(year);
      const xs: Tick[] = starts.map((x) => ({ at: x, major: true }));
      const ys: Tick[] = [];
      for (let h = 0; h <= 24; h += 2) {
        const labelled = st.numbers || h % 4 === 0;
        ys.push(labelled ? { at: h, major: h % 4 === 0, label: clock(h, true) } : { at: h, major: false });
      }
      items.push(...axes(st, p, xs, ys, { y: "Clock time" }));
    }
    if (st.labels) {
      const starts = monthStarts(year);
      for (let m = 0; m < 12; m++) items.push(text(pt(p.x((starts[m] + starts[m + 1]) / 2), -st.text * 0.5 - st.small * 0.5), MONTHS_SHORT[m], st.small, st.pal.soft, { align: "centre", valign: "top" }));
    }

    // the solstices and equinoxes, marked and named over the top; the chosen date as a line
    const seasonMarks = seasonMarksOf(year, place.zone);
    if (st.grid) for (const s of seasonMarks) items.push(line(pt(p.x(s.x), 0), pt(p.x(s.x), H), pen(st.pal.soft, 0.13 * st.weight, { dash: [1, 0.8] })));
    if (st.labels) for (const s of seasonMarks) items.push(text(pt(p.x(s.x), H + st.small * 0.6), s.name, st.small, st.pal.soft, { align: "centre", valign: "bottom" }));
    items.push(line(pt(p.x(markedAt + 0.5), 0), pt(p.x(markedAt + 0.5), H), pen(st.pal.accent, 0.35 * st.weight)));
    if (st.labels && typeof markedDay === "object") {
      const x = p.x(markedAt + 0.5) + st.small * 0.8;
      // sunrise is written under its curve and sunset over it, so the curve never runs through the text
      items.push(text(pt(x, p.y(clampH(markedDay.rise)) - st.small * 0.3), clock(markedDay.rise), st.small, st.pal.ink, { valign: "top" }));
      items.push(text(pt(x, p.y(clampH(markedDay.set)) + st.small * 0.3), clock(markedDay.set), st.small, st.pal.ink, { valign: "bottom" }));
    }

    items.push(...legend(st, pt(W + st.text * 3, H), legendRows(st, bandNames, shades)));
  } else {
    const R = W / 2;
    const c = pt(0, 0);
    const rIn = 0.28 * R;
    const radius = (h: number): number => rIn + (clampH(h) / 24) * (R - rIn);
    const angle = (x: number): number => 90 - (x / n) * 360;
    const at = (x: number, h: number): Pt => polar(c, radius(h), angle(x));
    items.push(circle(c, R, { fill: fill(st.pal.dark) }));
    altitudes.forEach((_, k) => items.push(polygon(bandPoints(ext, k, at), { fill: fill(shades[k]) })));
    if (st.grid) {
      for (const h of [6, 12, 18]) items.push(circle(c, radius(h), { pen: st.hair }));
      for (const x of monthStarts(year).slice(0, 12)) items.push(line(at(x, 0), at(x, 24), st.hair));
    }
    items.push(circle(c, R, { pen: st.look === "abstract" ? heavier(st.line, 1.4) : st.line }));
    const seasonMarks = seasonMarksOf(year, place.zone);
    for (const s of seasonMarks) items.push(line(polar(c, rIn, angle(s.x)), polar(c, R + st.text * 1.2, angle(s.x)), pen(st.pal.soft, 0.2 * st.weight)));
    items.push(line(at(markedAt + 0.5, 0), at(markedAt + 0.5, 24), heavier(st.data, 1.3)));

    // the centre is the hour circle of midnight; it holds the year's longest and shortest days
    items.push(circle(c, rIn, { fill: fill(ground(st.pal)), pen: st.hair }));
    if (st.labels) {
      const starts = monthStarts(year);
      for (let m = 0; m < 12; m++) {
        const mid = (starts[m] + starts[m + 1]) / 2;
        items.push(text(polar(c, R + st.text * 1.4, angle(mid)), MONTHS_SHORT[m], st.small, st.pal.soft, { align: "centre", valign: "middle" }));
      }
      // each hour's label sits on a tag of the page colour, so it reads over the bands
      if (st.numbers) {
        for (const h of [0, 6, 12, 18, 24]) {
          const label = clock(h, true);
          const y = radius(h) + st.small * 0.3;
          const w = textWidth(label, st.small);
          items.push(rect(0.4, y - st.small * 0.2, 1 + w, y + st.small * 1.2, { fill: fill(ground(st.pal)), pen: pen(ground(st.pal), 0.01) }));
          items.push(text(pt(0.8, y), label, st.small, st.pal.ink, { valign: "bottom" }));
        }
      }
      const l1 = `Longest ${span(maxLen)}`;
      const l2 = `Shortest ${span(minLen)}`;
      if (2 * rIn > textWidth(l1, st.small) * 1.1) {
        items.push(text(pt(0, st.small * 0.8), l1, st.small, st.pal.ink, { align: "centre", valign: "middle" }));
        items.push(text(pt(0, -st.small * 0.8), l2, st.small, st.pal.ink, { align: "centre", valign: "middle" }));
      }
    }
    items.push(...legend(st, pt(R + st.text * 9, R * 0.3), legendRows(st, bandNames, shades)));
  }

  // the notes: the year's ends, the marked date, and the time
  const markedName = dateLabel({ year, month: mm, day: md });
  const markNote =
    markedDay === "up"
      ? `${markedName}: the sun does not set.`
      : markedDay === "down"
        ? `${markedName}: the sun does not rise.`
        : `${markedName}: sunrise ${clock(markedDay.rise)}, sunset ${clock(markedDay.set)}, day ${span(markedDay.length)}.`;
  const start = summerTimeChanges(year).start;
  const end = summerTimeChanges(year).end;
  const zoneNote = summer
    ? `Times: ${zoneLabel(place.zone)}, one hour later from ${dateLabel({ year, ...start }, false)} to ${dateLabel({ year, ...end }, false)}.`
    : `Times: ${zoneLabel(place.zone)}.`;
  // the longest and shortest days, or the spans of days the sun stays up or down all day
  const dayName = (i: number): string => dateLabel({ year, ...dateOfIndex(year, i) }, false);
  const runOf = (test: (l: number) => boolean): string => {
    const from = lens.findIndex(test);
    let to = lens.length - 1;
    while (!test(lens[to])) to--;
    return from === to ? dayName(from) : `${dayName(from)} to ${dayName(to)}`;
  };
  const longNote = maxLen >= 24 ? `The sun is up all day, ${runOf((l) => l >= 24)}.` : `Longest day ${dayName(lens.indexOf(maxLen))}: ${span(maxLen)}.`;
  const shortNote = minLen <= 0 ? `The sun is down all day, ${runOf((l) => l <= 0)}.` : `Shortest day ${dayName(lens.indexOf(minLen))}: ${span(minLen)}.`;
  const notes = [`${longNote} ${shortNote}`, markNote, zoneNote];
  return finish(items, ctx, { title: "Daylight", subtitle: `${placeLabel(place)} · ${year}`, notes });
}

/** The legend's rows: the night, each band, and the sunrise and sunset curves. */
function legendRows(st: BuildContext["style"], names: readonly string[], shades: readonly string[]): LegendRow[] {
  return [
    { label: "Night", fill: { color: st.pal.dark } },
    ...names.map((label, k) => ({ label, fill: { color: shades[k] } })),
    { label: "Sunrise and sunset", pen: st.data },
  ];
}

/** The year's equinoxes and solstices as day positions (fractional), named. */
function seasonMarksOf(year: number, zone: number): { readonly name: string; readonly x: number }[] {
  const s = seasons(year);
  const at = (ms: number, name: string): { name: string; x: number } => {
    const l = localParts(ms, zone);
    return { name, x: dayOfYear(l.year, l.month, l.day) - 1 + l.hours / 24 };
  };
  return [at(s.march, "Mar equinox"), at(s.june, "Jun solstice"), at(s.september, "Sep equinox"), at(s.december, "Dec solstice")];
}

export const daylight: StudyKind = {
  name: "Rodeo Daylight",
  label: "Daylight",
  family: "sun",
  blurb: "Day, twilight and night through the year",
  size: 170,
  fields: [
    ...placeFields(),
    { name: "Year", label: "Year", type: "integer", value: 2026, min: 1900, max: 2100, step: 1, group: "Year" },
    { name: "Date", label: "Marked date", type: "date", value: "2026-06-21", group: "Year", today: true },
    { name: "SummerTime", label: "Summer time (+1 h, late March to late October)", type: "bool", value: false, group: "Year" },
    {
      name: "Form",
      label: "Form",
      type: "choice",
      value: "chart",
      choices: [
        { value: "chart", label: "Chart" },
        { value: "ring", label: "Ring" },
      ],
      group: "Diagram",
    },
    { name: "Twilight", label: "Twilight bands", type: "bool", value: true, group: "Diagram" },
  ],
  build,
};

registerStudy(daylight);
