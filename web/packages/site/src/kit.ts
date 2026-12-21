// What study diagrams share so they look like one family: how dates, times and angles are written,
// the title over a figure and the notes under it, a legend, chart axes, and the glyphs for the moon,
// the sun and north. Everything is in mm on paper (draw.ts) and takes its colours and sizes from the
// Style (style.ts).

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { fastKept } from "./wasm.ts";
import { arcPointsTs, bounds, circle, fill, line, pen, polar, polygon, pt, rect, text, textWidth, type Box, type Item, type Pen } from "./draw.ts";
import type { BuildContext, DateParts, PlaceValues } from "./kind.ts";
import { ground, mix, type Style } from "./style.ts";

export const MONTHS: readonly string[] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const MONTHS_SHORT: readonly string[] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const WEEKDAYS_SHORT: readonly string[] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "13:02" for a time in hours (24 reads "24:00" only when `allow24`; otherwise it wraps to "00:00"). */
export function clock(hours: number, allow24 = false): string {
  const m = Math.round(hours * 60);
  if (allow24 && m === 1440) return "24:00";
  const w = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(w / 60)).padStart(2, "0")}:${String(w % 60).padStart(2, "0")}`;
}

/** "5 h 12 min" for a span in hours. */
export function span(hours: number): string {
  const m = Math.round(hours * 60);
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** "21 June 2026", or "21 June" without the year. */
export function dateLabel(d: DateParts, year = true): string {
  return `${d.day} ${MONTHS[d.month - 1]}${year ? ` ${d.year}` : ""}`;
}

/** "21 Jun". */
export function dateShort(d: { month: number; day: number }): string {
  return `${d.day} ${MONTHS_SHORT[d.month - 1]}`;
}

/** "62°", or "61.9°" with `digits`. */
export function deg(n: number, digits = 0): string {
  return `${n.toFixed(digits)}°`;
}

/** "51.50° N, 0.13° W". */
export function latLon(latitude: number, longitude: number): string {
  return `${Math.abs(latitude).toFixed(2)}° ${latitude < 0 ? "S" : "N"}, ${Math.abs(longitude).toFixed(2)}° ${longitude < 0 ? "W" : "E"}`;
}

/** "London · 51.50° N, 0.13° W": a place as a subtitle names it. */
export function placeLabel(p: PlaceValues): string {
  return p.name ? `${p.name} · ${latLon(p.latitude, p.longitude)}` : latLon(p.latitude, p.longitude);
}

/** "UTC+1", "UTC", "UTC−5:30". */
export function zoneLabel(zone: number): string {
  if (!zone) return "UTC";
  const a = Math.abs(zone);
  const mins = Math.round((a % 1) * 60);
  return `UTC${zone < 0 ? "−" : "+"}${Math.floor(a)}${mins ? `:${String(mins).padStart(2, "0")}` : ""}`;
}

/** The calendar date and clock hours of an instant by a clock `zone` hours ahead of UTC. */
export function localParts(ms: number, zone: number): DateParts & { readonly hours: number; readonly weekday: number } {
  const d = new Date(ms + zone * 3_600_000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hours: d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600,
    /** 0 Monday to 6 Sunday */
    weekday: (d.getUTCDay() + 6) % 7,
  };
}

/** The instant of a calendar date and clock time by a clock `zone` hours ahead of UTC. */
export function instant(d: DateParts, hours: number, zone: number): number {
  return Date.UTC(d.year, d.month - 1, d.day) + (hours - zone) * 3_600_000;
}

/** A pen of the style's, `k` times as wide. */
export function heavier(p: Pen, k: number): Pen {
  return { ...p, width: p.width * k };
}

/** A pen of the style's in another colour. */
export function inked(p: Pen, color: string): Pen {
  return { ...p, color };
}

/**
 * Wraps a finished figure: its title and subtitle over its top left corner, notes under its bottom
 * left (the scientific look only), and the palette's panel behind it all. The abstract look gets no
 * text. Call it last, on everything the study drew.
 */
export function finish(items: readonly Item[], ctx: BuildContext, about: { readonly title: string; readonly subtitle?: string; readonly notes?: readonly string[] }): Item[] {
  const st = ctx.style;
  const out = [...items];
  const b = bounds(items) ?? { x0: 0, y0: 0, x1: ctx.size, y1: ctx.size };
  if (st.labels) {
    const gap = st.text * 1.2;
    let y = b.y1 + gap;
    if (about.subtitle) {
      out.push(text(pt(b.x0, y), about.subtitle, st.text, st.pal.soft));
      y += st.text * 1.7;
    }
    out.push(text(pt(b.x0, y), ctx.title || about.title, st.title, st.pal.ink, { bold: true }));
    if (st.numbers && about.notes?.length) {
      let ny = b.y0 - gap - st.small;
      for (const n of about.notes) {
        out.push(text(pt(b.x0, ny), n, st.small, st.pal.soft));
        ny -= st.small * 1.55;
      }
    }
  }
  return backdrop(out, st);
}

/** Puts the palette's panel behind `items` when it has one, with a margin. */
export function backdrop(items: readonly Item[], st: Style, margin?: number): Item[] {
  if (!st.pal.paper) return [...items];
  const b = bounds(items);
  if (!b) return [...items];
  const m = margin ?? Math.max(4, st.text * 2.5);
  return [rect(b.x0 - m, b.y0 - m, b.x1 + m, b.y1 + m, { fill: fill(st.pal.paper) }), ...items];
}

export interface LegendRow {
  readonly label: string;
  /** a line sample, a filled swatch, or a dot */
  readonly pen?: Pen;
  readonly fill?: { readonly color: string; readonly opacity?: number };
  readonly dot?: string;
}

/** A legend's rows going down from `at` (its top left); nothing in the abstract look. */
export function legend(st: Style, at: Pt, rows: readonly LegendRow[]): Item[] {
  if (!st.labels) return [];
  const out: Item[] = [];
  const h = st.small * 1.7;
  const w = st.small * 3;
  rows.forEach((r, i) => {
    const y = at.y - i * h - st.small / 2;
    if (r.fill) out.push(rect(at.x, y - st.small * 0.45, at.x + w, y + st.small * 0.45, { fill: r.fill, pen: pen(st.pal.soft, 0.1) }));
    if (r.pen) out.push(line(pt(at.x, y), pt(at.x + w, y), r.pen));
    if (r.dot) out.push(circle(pt(at.x + w / 2, y), st.small * 0.4, { fill: fill(r.dot) }));
    out.push(text(pt(at.x + w + st.small * 0.8, y), r.label, st.small, st.pal.soft, { valign: "middle" }));
  });
  return out;
}

/** How wide a legend of these rows is. */
export function legendWidth(st: Style, rows: readonly LegendRow[]): number {
  return st.small * 3.8 + Math.max(0, ...rows.map((r) => textWidth(r.label, st.small)));
}

export interface Tick {
  /** where along the axis, in the axis's own measure (see `scale`) */
  readonly at: number;
  readonly label?: string;
  /** a longer mark; minor ticks are left out unless the look draws them */
  readonly major?: boolean;
}

/** A chart's plot area and how its measures map to paper. */
export interface Plot {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** the values the plot shows: xMin..xMax across and yMin..yMax up (x(v) and y(v) map them to paper) */
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
  /** paper x of a value along the bottom, and paper y of a value up the side */
  x(v: number): number;
  y(v: number): number;
}

/** A plot area from (x0, y0) to (x1, y1) on paper showing xMin..xMax across and yMin..yMax up. */
export function plot(x0: number, y0: number, x1: number, y1: number, xMin: number, xMax: number, yMin: number, yMax: number): Plot {
  return { x0, y0, x1, y1, xMin, xMax, yMin, yMax, x: (v) => x0 + ((v - xMin) / (xMax - xMin)) * (x1 - x0), y: (v) => y0 + ((v - yMin) / (yMax - yMin)) * (y1 - y0) };
}

/**
 * A chart's frame, grid, ticks and tick labels: `xs` along the bottom, `ys` up the left side, and
 * the axes' names. The abstract look gets nothing; the clean look gets the frame's bottom and left
 * lines, major ticks and labels; the scientific look adds the grid and minor ticks.
 */
export function axes(st: Style, p: Plot, xs: readonly Tick[], ys: readonly Tick[], names: { readonly x?: string; readonly y?: string } = {}): Item[] {
  if (!st.grid) return [];
  const out: Item[] = [];
  const tick = st.text * 0.5;
  for (const t of xs) {
    if (!t.major && !st.minor) continue;
    const x = p.x(t.at);
    if (st.minor && t.major) out.push(line(pt(x, p.y0), pt(x, p.y1), st.hair));
    out.push(line(pt(x, p.y0), pt(x, p.y0 - (t.major ? tick : tick * 0.55)), st.thin));
    if (t.label && st.labels) out.push(text(pt(x, p.y0 - tick - st.small * 0.5), t.label, st.small, st.pal.soft, { align: "centre", valign: "top" }));
  }
  for (const t of ys) {
    if (!t.major && !st.minor) continue;
    const y = p.y(t.at);
    if (st.minor && t.major) out.push(line(pt(p.x0, y), pt(p.x1, y), st.hair));
    out.push(line(pt(p.x0, y), pt(p.x0 - (t.major ? tick : tick * 0.55), y), st.thin));
    if (t.label && st.labels) out.push(text(pt(p.x0 - tick - st.small * 0.5, y), t.label, st.small, st.pal.soft, { align: "right", valign: "middle" }));
  }
  out.push(line(pt(p.x0, p.y0), pt(p.x1, p.y0), st.line), line(pt(p.x0, p.y0), pt(p.x0, p.y1), st.line));
  if (st.minor) out.push(line(pt(p.x1, p.y0), pt(p.x1, p.y1), st.thin), line(pt(p.x0, p.y1), pt(p.x1, p.y1), st.thin));
  if (st.labels && names.x) out.push(text(pt((p.x0 + p.x1) / 2, p.y0 - tick - st.small * 2.6), names.x, st.small, st.pal.soft, { align: "centre", valign: "top" }));
  if (st.labels && names.y) {
    const widest = Math.max(0, ...ys.map((t) => (t.label ? textWidth(t.label, st.small) : 0)));
    out.push(text(pt(p.x0 - tick - widest - st.small * 1.6, (p.y0 + p.y1) / 2), names.y, st.small, st.pal.soft, { align: "centre", valign: "bottom", angle: 90 }));
  }
  return out;
}

/**
 * The moon as it looks at a phase: a disc of radius `r` at `c`, dark with its lit part over it.
 * `angle` is the phase angle (0 new, 90 first quarter, 180 full, 270 last quarter). In the northern
 * hemisphere the waxing moon is lit on the right; `southern` mirrors it.
 */
export function moonDisc(c: Pt, r: number, angle: number, st: Style, opts: { readonly southern?: boolean; readonly outline?: boolean } = {}): Item[] {
  const a = ((angle % 360) + 360) % 360;
  const waxing = a <= 180;
  const k = Math.cos(((waxing ? a : 360 - a) * Math.PI) / 180);
  // lit on the right when waxing (north), mirrored when waning, and again in the south
  const side = (waxing ? 1 : -1) * (opts.southern ? -1 : 1);
  const out: Item[] = [circle(c, r, { fill: fill(st.pal.dark) })];
  const litFraction = (1 - k) / 2;
  if (litFraction > 0.004) {
    if (litFraction > 0.996) out.push(circle(c, r, { fill: fill(st.pal.light) }));
    else {
      out.push(polygon(moonLimb(c, r, k, side, 24), { fill: fill(st.pal.light) }));
    }
  }
  if (opts.outline !== false) out.push(circle(c, r, { pen: pen(mix(st.pal.soft, ground(st.pal), 0.2), 0.12 * st.weight) }));
  return out;
}

/** The sun: a disc of radius `r` at `c` in the palette's warm colour, with rays in the clean and scientific looks. */
export function sunDisc(c: Pt, r: number, st: Style, rays = true): Item[] {
  const out: Item[] = [circle(c, r, { fill: fill(st.pal.warm) })];
  if (rays && st.look !== "abstract") {
    // the rays' ends, inner then outer for each of the twelve (one call, module 30 op 3006)
    const ends = sunRays(c, r);
    for (let i = 0; i < 12; i++) out.push(line(ends[2 * i]!, ends[2 * i + 1]!, pen(st.pal.warm, 0.25 * st.weight)));
  }
  return out;
}

/** The moon's outline at a phase (moonDisc): the limb's n + 1 points then the terminator's n - 1 (module 30, op 3005). */
const LIMB_IN = new Float64Array(6);

export function moonLimb(c: Pt, r: number, k: number, side: number, n: number): Pt[] {
  LIMB_IN.set([c.x, c.y, r, k, side, n]);
  const out = fastKept(3005, LIMB_IN);
  if (out === NO_WASM) return moonLimbTs(c, r, k, side, n);
  return pairsOfKit(out);
}

export function moonLimbTs(c: Pt, r: number, k: number, side: number, n: number): Pt[] {
  const limb = Array.from({ length: n + 1 }, (_, i) => {
    const t = -Math.PI / 2 + (Math.PI * i) / n;
    return pt(c.x + side * r * Math.cos(t), c.y + r * Math.sin(t));
  });
  const terminator = Array.from({ length: n - 1 }, (_, i) => {
    const t = Math.PI / 2 - (Math.PI * (i + 1)) / n;
    return pt(c.x + side * k * r * Math.cos(t), c.y + r * Math.sin(t));
  });
  return [...limb, ...terminator];
}

/** The twelve sun rays' ends from r × 1.3 to r × 1.75 every 30 degrees, inner then outer (module 30, op 3006). */
const RAYS_IN = new Float64Array(3);

export function sunRays(c: Pt, r: number): Pt[] {
  RAYS_IN[0] = c.x;
  RAYS_IN[1] = c.y;
  RAYS_IN[2] = r;
  const out = fastKept(3006, RAYS_IN);
  if (out === NO_WASM) return sunRaysTs(c, r);
  return pairsOfKit(out);
}

export function sunRaysTs(c: Pt, r: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < 12; i++) out.push(polar(c, r * 1.3, i * 30), polar(c, r * 1.75, i * 30));
  return out;
}

function pairsOfKit(f: Float64Array): Pt[] {
  return Array.from({ length: f.length / 2 }, (_, i) => pt(f[2 * i]!, f[2 * i + 1]!));
}

/** A north mark: an arrow of length `r` from `c` pointing north (turned `north` degrees counter-clockwise from up), with an N. */
export function northMark(c: Pt, r: number, north: number, st: Style): Item[] {
  const tip = polar(c, r, 90 + north);
  const out: Item[] = [line(polar(c, r * 0.6, 270 + north), tip, st.line), polygon([tip, polar(tip, r * 0.42, 250 + north), polar(tip, r * 0.42, 290 + north)], { fill: fill(st.pal.ink) })];
  if (st.labels) out.push(text(polar(c, r * 1.35, 90 + north), "N", st.text, st.pal.ink, { align: "centre", valign: "middle", bold: true }));
  return out;
}

/** An arrow from `a` to `b` with a filled head `head` mm long. */
export function arrow(a: Pt, b: Pt, p: Pen, head = 2): Item[] {
  const t = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const base = polar(b, head * 0.9, t + 180);
  return [line(a, base, p), polygon([b, polar(b, head, t + 160), polar(b, head, t + 200)], { fill: fill(p.color, p.opacity) })];
}

/** A closed band between two runs of points that go the same way (an area between two curves). */
export function band(upper: readonly Pt[], lower: readonly Pt[], color: string, opacity: number): Item {
  return polygon([...upper, ...[...lower].reverse()], { fill: fill(color, opacity) });
}

/** A dimension-like bracket from `a` to `b` with end ticks and a label at its middle, set off to one side. */
export function bracket(st: Style, a: Pt, b: Pt, label: string, side: 1 | -1 = 1): Item[] {
  const t = Math.atan2(b.y - a.y, b.x - a.x);
  const nx = -Math.sin(t) * side;
  const ny = Math.cos(t) * side;
  const k = st.text * 0.5;
  const out: Item[] = [line(a, b, st.thin), line(pt(a.x - nx * k, a.y - ny * k), pt(a.x + nx * k, a.y + ny * k), st.thin), line(pt(b.x - nx * k, b.y - ny * k), pt(b.x + nx * k, b.y + ny * k), st.thin)];
  if (st.labels && label) {
    const mid = pt((a.x + b.x) / 2 + nx * st.text * 0.9, (a.y + b.y) / 2 + ny * st.text * 0.9);
    const vertical = Math.abs(Math.cos(t)) < 0.3;
    // the text runs away from the line, whichever way the bracket was drawn
    out.push(text(mid, label, st.small, st.pal.soft, vertical ? { align: nx < 0 ? "right" : "left", valign: "middle" } : { align: "centre", valign: ny > 0 ? "bottom" : "top" }));
  }
  return out;
}

/** A ring of arc points as a closed outline between radii `r0` and `r1` from `start` through `sweep` degrees: a sector of an annulus. */
const SECTOR_IN = new Float64Array(6);

export function sector(c: Pt, r0: number, r1: number, start: number, sweep: number): Pt[] {
  SECTOR_IN.set([c.x, c.y, r0, r1, start, sweep]);
  const out = fastKept(3002, SECTOR_IN);
  if (out === NO_WASM) return sectorTs(c, r0, r1, start, sweep);
  return pairsOfKit(out);
}

export function sectorTs(c: Pt, r0: number, r1: number, start: number, sweep: number): Pt[] {
  return [...arcPointsTs(c, r1, start, sweep, 3), ...arcPointsTs(c, r0, start + sweep, -sweep, 3)];
}

export type { Box };
