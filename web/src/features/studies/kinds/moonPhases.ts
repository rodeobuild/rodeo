// Moon Phases: how the moon looks each day, as a calendar of one month (a grid of weeks, or one row)
// or of a year (twelve rows of days). Each day's disc is the moon at local noon. The principal phases
// carry their local clock times; the scientific look also marks the perigees and apogees, and its
// notes give the figures. The abstract look is the discs alone.

import type { Pt } from "@rodeo.build/vwx";
import { apsides, daysInMonth, moonPhase, moonPhaseMany, phaseEvents, type Apsis, type MoonPhase, type PhaseEvent } from "@rodeo.build/astro/astro";
import { circle, pen, pt, rect, text, textWidth, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import { type BuildContext, type DateParts, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { clock, dateLabel, dateShort, finish, instant, localParts, MONTHS, MONTHS_SHORT, moonDisc, WEEKDAYS_SHORT, zoneLabel } from "@rodeo.build/site/kit";
import type { Style } from "@rodeo.build/site/style";

/** A moment's local calendar date and clock time. */
type Local = DateParts & { readonly hours: number };

/** A phase or an apsis with its local date and time. */
type Dated<T> = T & { readonly local: Local };

/** One day of a month and the moon's phase at local noon. */
export interface DayPhase {
  readonly day: number;
  readonly phase: MoonPhase;
}

const LONG = ["New Moon", "First quarter", "Full Moon", "Last quarter"] as const;
const SHORT = ["New", "First qtr", "Full", "Last qtr"] as const;

/** A grid cell is this many cell widths tall, and its disc this many across the radius. */
const GRID_ROW = 1.42;
const GRID_DISC = 0.36;

/** The instants a month (1 to 12, or null for a whole year) begins and ends, by a clock `zone` hours ahead of UTC. */
function spanBounds(year: number, month: number | null, zone: number): [number, number] {
  const next = month === null || month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  return [instant({ year, month: month ?? 1, day: 1 }, 0, zone), instant({ ...next, day: 1 }, 0, zone)];
}

/** The weekday of a month's 1st (0 Monday to 6 Sunday), its day count, and how many week rows it needs. */
export function monthGrid(year: number, month: number): { readonly column: number; readonly days: number; readonly rows: number } {
  const days = daysInMonth(year, month);
  const column = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  return { column, days, rows: Math.ceil((column + days) / 7) };
}

/** Each day of a month with the moon's phase at local noon. */
export function monthDays(year: number, month: number, zone: number): DayPhase[] {
  const days = Array.from({ length: daysInMonth(year, month) }, (_, i) => i + 1);
  const phases = moonPhaseMany(days.map((day) => instant({ year, month, day }, 12, zone)));
  return days.map((day, i) => ({ day, phase: phases[i] }));
}

/** The new moons, quarters and full moons of a month (or of the whole year, for null), with their local dates and times. */
export function principalPhases(year: number, month: number | null, zone: number): Dated<PhaseEvent>[] {
  const [from, to] = spanBounds(year, month, zone);
  return phaseEvents(from, to).map((e) => ({ ...e, local: localParts(e.ms, zone) }));
}

/** The perigees and apogees of a month (or the year), with their local dates. */
function apsesOf(year: number, month: number | null, zone: number): Dated<Apsis>[] {
  const [from, to] = spanBounds(year, month, zone);
  return apsides(from, to).map((a) => ({ ...a, local: localParts(a.ms, zone) }));
}

/** Where a day's disc sits in a month grid of width `size` (its top left at the origin), and its radius. */
export function gridDisc(year: number, month: number, day: number, size: number): { readonly centre: Pt; readonly radius: number } {
  const cw = size / 7;
  const i = monthGrid(year, month).column + day - 1;
  return { centre: pt(((i % 7) + 0.5) * cw, -Math.floor(i / 7) * cw * GRID_ROW - cw * 0.6), radius: cw * GRID_DISC };
}

interface Cal {
  readonly st: Style;
  readonly date: DateParts;
  readonly southern: boolean;
  /** whether the phases are named (Events on, and the look has words) */
  readonly named: boolean;
  readonly events: readonly Dated<PhaseEvent>[];
  readonly apses: readonly Dated<Apsis>[];
}

const marked = (cal: Cal, month: number, day: number): boolean => cal.date.month === month && cal.date.day === day;

function on<T extends { readonly local: Local }>(list: readonly T[], month: number, day: number): T[] {
  return list.filter((x) => x.local.month === month && x.local.day === day);
}

function disc(cal: Cal, c: Pt, r: number, phase: MoonPhase, outline = true): Item[] {
  return moonDisc(c, r, phase.angle, cal.st, { southern: cal.southern, outline });
}

/** A phase's name with its local time: the long name when it fits the room, else the short one. */
function eventWords(e: Dated<PhaseEvent>, room: number, st: Style): string {
  const time = clock(e.local.hours);
  const long = `${LONG[e.quarter]} ${time}`;
  return textWidth(long, st.small) <= room ? long : `${SHORT[e.quarter]} ${time}`;
}

function gridItems(cal: Cal, size: number, year: number, month: number, days: readonly DayPhase[]): Item[] {
  const { st } = cal;
  const out: Item[] = [];
  const cw = size / 7;
  const ch = cw * GRID_ROW;
  const first = monthGrid(year, month).column;
  const fine = cw >= 9;
  if (st.labels) WEEKDAYS_SHORT.forEach((w, i) => out.push(text(pt((i + 0.5) * cw, st.small * 0.4), w, st.small, st.pal.soft, { align: "centre", valign: "bottom" })));
  for (const { day, phase } of days) {
    const i = first + day - 1;
    const x0 = (i % 7) * cw;
    const x1 = x0 + cw;
    const y1 = -Math.floor(i / 7) * ch;
    const y0 = y1 - ch;
    const { centre: c, radius: r } = gridDisc(year, month, day, size);
    if (st.grid) out.push(rect(x0, y0, x1, y1, { pen: st.hair }));
    if (st.grid && marked(cal, month, day)) out.push(rect(x0 + 0.2, y0 + 0.2, x1 - 0.2, y1 - 0.2, { pen: pen(st.pal.second, 0.4 * st.weight) }));
    if (cal.named) for (const _ of on(cal.events, month, day)) out.push(circle(c, r * 1.22, { pen: pen(st.pal.accent, 0.35 * st.weight) }));
    out.push(...disc(cal, c, r, phase));
    if (st.labels && fine) out.push(text(pt(x0 + 0.5, y1 - 0.5), String(day), st.small, st.pal.ink, { valign: "top" }));
    if (st.numbers && fine) for (const a of on(cal.apses, month, day)) out.push(text(pt(x1 - 0.5, y1 - 0.5), a.kind === "perigee" ? "P" : "A", st.small, st.pal.third, { align: "right", valign: "top" }));
    // the words sit under the disc: the lit share, then the named phases
    // below the event ring, which reaches a quarter of a radius past the disc
    let below = c.y - r * 1.25 - 0.6;
    if (st.numbers && fine) {
      out.push(text(pt(c.x, below), `${Math.round(phase.lit * 100)}%`, st.small, st.pal.soft, { align: "centre", valign: "top" }));
      below -= st.small * 1.5;
    }
    if (cal.named && fine) for (const e of on(cal.events, month, day)) {
      out.push(text(pt(c.x, below), eventWords(e, cw - 1, st), st.small, st.pal.ink, { align: "centre", valign: "top" }));
      below -= st.small * 1.5;
    }
  }
  return out;
}

function stripItems(cal: Cal, size: number, month: number, days: readonly DayPhase[]): Item[] {
  const { st } = cal;
  const out: Item[] = [];
  const cw = size / days.length;
  const r = cw * 0.46;
  const cy = -st.small * 1.8 - r;
  const numTop = cy - r - 0.6;
  const fine = cw >= 3;
  for (const { day, phase } of days) {
    const cx = (day - 0.5) * cw;
    if (st.grid && marked(cal, month, day)) out.push(rect(cx - cw / 2 + 0.15, numTop - st.small * 1.4, cx + cw / 2 - 0.15, st.small * 0.3, { pen: pen(st.pal.second, 0.4 * st.weight) }));
    if (cal.named) for (const _ of on(cal.events, month, day)) out.push(circle(pt(cx, cy), r * 1.25, { pen: pen(st.pal.accent, 0.35 * st.weight) }));
    out.push(...disc(cal, pt(cx, cy), r, phase));
    if (st.labels && fine) out.push(text(pt(cx, numTop), String(day), st.small, st.pal.ink, { align: "centre", valign: "top" }));
    if (cal.named && fine) for (const e of on(cal.events, month, day)) out.push(text(pt(cx, -0.4), SHORT[e.quarter], st.small, st.pal.ink, { align: "centre", valign: "top" }));
  }
  return out;
}

function yearItems(cal: Cal, size: number, months: readonly { readonly month: number; readonly days: readonly DayPhase[] }[]): Item[] {
  const { st } = cal;
  const out: Item[] = [];
  const lw = st.labels ? st.small * 3.4 : 0;
  const cw = (size - lw) / 31;
  const rh = cw * 1.3;
  const r = cw * 0.4;
  const band = st.small * 3.2;
  const rowY = (m: number): number => -band - rh * (m - 0.5);
  if (st.labels) {
    const every = st.numbers && cw >= 3.2;
    for (let d = 1; d <= 31; d++) if (every || d === 1 || d % 5 === 0) out.push(text(pt(lw + (d - 0.5) * cw, -st.small * 1.3), String(d), st.small, st.pal.soft, { align: "centre", valign: "middle" }));
  }
  for (const { month, days } of months) {
    const y = rowY(month);
    if (st.labels) out.push(text(pt(lw - st.small * 0.6, y), MONTHS_SHORT[month - 1], st.small, st.pal.soft, { align: "right", valign: "middle" }));
    for (const { day, phase } of days) {
      const x0 = lw + (day - 1) * cw;
      const c = pt(x0 + cw / 2, y);
      if (st.grid && marked(cal, month, day)) out.push(rect(x0 + 0.1, y - rh / 2, x0 + cw - 0.1, y + rh / 2, { pen: pen(st.pal.second, 0.4 * st.weight) }));
      out.push(...disc(cal, c, r, phase, false));
      // a thin ring round the disc for a full moon (accent) or a new moon (soft); nothing for the quarters
      if (cal.named) for (const e of on(cal.events, month, day)) {
        if (e.quarter === 2) out.push(circle(c, r * 1.12, { pen: pen(st.pal.accent, 0.3 * st.weight) }));
        else if (e.quarter === 0) out.push(circle(c, r * 1.12, { pen: pen(st.pal.soft, 0.3 * st.weight) }));
      }
    }
  }
  return out;
}

/** A distance in km, to 100 km, with thousands marked: "357,300". */
function km(n: number): string {
  return String(Math.round(n / 100) * 100).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const date = v.date("Date");
  const zone = v.num("UtcOffset");
  const yearView = v.pick("Span") === "year";
  const strip = !yearView && v.pick("Layout") === "strip";
  const month = yearView ? null : date.month;
  const cal: Cal = {
    st,
    date,
    southern: v.bool("Southern"),
    named: v.bool("Events") && st.labels,
    events: principalPhases(date.year, month, zone),
    apses: apsesOf(date.year, month, zone),
  };
  const shown = yearView
    ? Array.from({ length: 12 }, (_, i) => ({ month: i + 1, days: monthDays(date.year, i + 1, zone) }))
    : [{ month: date.month, days: monthDays(date.year, date.month, zone) }];
  const items = yearView
    ? yearItems(cal, ctx.size, shown)
    : strip
      ? stripItems(cal, ctx.size, date.month, shown[0].days)
      : gridItems(cal, ctx.size, date.year, date.month, shown[0].days);

  const today = moonPhase(instant(date, 12, zone));
  const notes: string[] = [];
  if (st.numbers) {
    const nearest = (list: readonly Dated<Apsis>[]): Dated<Apsis> => list.reduce((a, b) => (b.km < a.km ? b : a));
    const farthest = (list: readonly Dated<Apsis>[]): Dated<Apsis> => list.reduce((a, b) => (b.km > a.km ? b : a));
    const perigees = cal.apses.filter((a) => a.kind === "perigee");
    const apogees = cal.apses.filter((a) => a.kind === "apogee");
    if (yearView) {
      const fulls = cal.events.filter((e) => e.quarter === 2);
      const news = cal.events.filter((e) => e.quarter === 0);
      notes.push(`${fulls.length} full moons and ${news.length} new moons in ${date.year}.`);
      const doubled = Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => fulls.filter((e) => e.local.month === m).length >= 2);
      if (doubled.length) notes.push(`Two full moons in ${doubled.map((m) => MONTHS[m - 1]).join(" and ")}.`);
    } else {
      const words = cal.events.map((e) => `${LONG[e.quarter]} ${dateShort(e.local)} ${clock(e.local.hours)}`);
      const half = Math.ceil(words.length / 2);
      for (const line of [words.slice(0, half), words.slice(half)]) if (line.length) notes.push(line.join(" · "));
    }
    if (perigees.length && apogees.length) {
      const p = nearest(perigees);
      const q = farthest(apogees);
      notes.push(`Nearest perigee ${dateShort(p.local)}, ${km(p.km)} km; farthest apogee ${dateShort(q.local)}, ${km(q.km)} km.`);
    }
    notes.push(`${dateLabel(date)}: ${today.name}, ${Math.round(today.lit * 100)}% lit, age ${today.age.toFixed(1)} days.`);
  }

  const when = yearView ? `${date.year}` : `${MONTHS[date.month - 1]} ${date.year}`;
  const subtitle = `${when}${cal.southern ? " · southern hemisphere" : ""}${st.numbers ? ` · ${zoneLabel(zone)}` : ""}`;
  return finish(items, ctx, { title: "Moon Phases", subtitle, notes });
}

export const moonPhases: StudyKind = {
  name: "Rodeo Moon Phases",
  label: "Moon Phases",
  family: "moon",
  blurb: "The moon's face each day of a month or year",
  size: 170,
  fields: [
    { name: "Date", label: "Date", type: "date", value: "2026-06-21", group: "Calendar", today: true },
    {
      name: "Span",
      label: "Span",
      type: "choice",
      value: "month",
      choices: [
        { value: "month", label: "One month" },
        { value: "year", label: "A year" },
      ],
      group: "Calendar",
    },
    {
      name: "Layout",
      label: "Layout",
      type: "choice",
      value: "grid",
      choices: [
        { value: "grid", label: "Calendar grid" },
        { value: "strip", label: "One row" },
      ],
      group: "Calendar",
      when: (v) => v.pick("Span") === "month",
    },
    { name: "UtcOffset", label: "Clock ahead of UTC (h)", type: "number", value: 0, min: -12, max: 14, step: 0.5, group: "Calendar" },
    { name: "Southern", label: "Seen from the southern hemisphere", type: "bool", value: false, group: "Calendar" },
    { name: "Events", label: "Name the phases", type: "bool", value: true, group: "Calendar" },
  ],
  build,
};

registerStudy(moonPhases);
