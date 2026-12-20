// Sun Section: a section through a room and its window wall, the way a designer cuts one to study
// the sun. Outside is on the left and the room runs right to its back wall. It shows the sun's rays
// coming in through the window at a clock time on the summer solstice, the equinox and the winter
// solstice (or on one chosen date): how far the sunlit patch reaches across the floor, and how much
// an overhang shades the window. The sun's angle in the section is its profile angle.

import type { Pt } from "@rodeo.build/vwx";
import { seasons, sunSky, type SkyPlace } from "@rodeo.build/astro/astro";
import { arc, circle, fill, line, pen, polygon, polyline, pt, rect, strokes, text, textWidth, type Box, type Item, bounds } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import { sunFrame, sectionOf, WALL } from "@rodeo.build/site/studies/sunSection";
export { beamOf, blockedStop, sectionOf, shadeOf, WALL, type Beam, type Section } from "@rodeo.build/site/studies/sunSection";
import { placeFields, placeOf, type BuildContext, type DateParts, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { bracket, clock, dateShort, deg, finish, heavier, inked, instant, legend, legendWidth, localParts, placeLabel, zoneLabel, type LegendRow } from "@rodeo.build/site/kit";

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
/** the window wall's thickness, the slab under the floor and the overhang's thickness, metres */
const SLAB = 0.25;
const SHADE_THICK = 0.15;
/** the margin past the back wall, metres */
const BACK = 0.6;

/** The sun's profile angle in the section, degrees up from horizontal: null when no sun is in front of the wall or above the horizon. */
export function profileAngle(altitude: number, azimuth: number, facing: number): number | null {
  if (!(altitude > 0)) return null;
  const c = Math.cos((azimuth - facing) * RAD);
  if (!(c > 0.01)) return null;
  return Math.atan(Math.tan(altitude * RAD) / c) / RAD;
}

/** Whether two boxes overlap (touching is not overlapping, as the overlap check reads it). */
function overlapBox(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** The sun's dates for a year at a latitude: the summer solstice, the March equinox and the winter solstice, by the place's clock. */
export interface SeasonDays {
  readonly summer: DateParts;
  readonly equinox: DateParts;
  readonly winter: DateParts;
}

export function seasonDays(year: number, latitude: number, zone: number): SeasonDays {
  const s = seasons(year);
  const day = (ms: number): DateParts => {
    const p = localParts(ms, zone);
    return { year: p.year, month: p.month, day: p.day };
  };
  const north = latitude >= 0;
  const june = day(s.june);
  const december = day(s.december);
  return { summer: north ? june : december, equinox: day(s.march), winter: north ? december : june };
}

/** The drawing's scale for a room: paper mm per metre, and how many metres of ground the section shows to the left of the wall. */
export interface Layout {
  readonly k: number;
  readonly left: number;
}

export function layoutOf(depth: number, overhang: number, size: number): Layout {
  const left = Math.max(0.35 * depth, overhang + 0.5);
  const width = left + WALL + depth + BACK;
  return { k: size / width, left };
}

/** A point in metres about the section's origin (the outer face of the wall at the floor) on paper, mm. */
export function paperOf(l: Layout, p: Pt): Pt {
  return pt((p.x + l.left) * l.k, p.y * l.k);
}

const WORDS: readonly string[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** The compass word nearest a bearing. */
function compassWord(bearing: number): string {
  return WORDS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
}

/** Whether two dates are within a day of each other. */
function near(a: DateParts, b: DateParts): boolean {
  return Math.abs(Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) <= DAY_MS;
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const place = placeOf(v);
  const facing = v.num("Facing");
  const hour = v.time("Time");
  const marked = v.date("Date");
  const sec = sectionOf({ depth: v.num("RoomDepth"), height: v.num("RoomHeight"), sill: v.num("Sill"), head: v.num("Head"), overhang: v.num("Overhang") });
  const layout = layoutOf(sec.depth, sec.overhang, ctx.size);
  const k = layout.k;
  const xb = WALL + sec.depth;
  const H = sec.height;
  const P = (x: number, y: number): Pt => paperOf(layout, pt(x, y));
  const R = (x0: number, y0: number, x1: number, y1: number, style: { pen?: ReturnType<typeof pen>; fill?: ReturnType<typeof fill> }): Item => {
    const a = P(x0, y0);
    const b = P(x1, y1);
    return rect(a.x, a.y, b.x, b.y, style);
  };
  const items: Item[] = [];

  // the days drawn: the three sun dates of the year, then the marked date unless it is one of them
  interface Day {
    readonly name: string;
    readonly date: DateParts;
    readonly color: string;
  }
  const markedDay: Day = { name: "Marked date", date: marked, color: st.pal.accent };
  const seasonal: Day[] = [];
  if (v.pick("Days") === "seasons") {
    const s = seasonDays(marked.year, place.latitude, place.zone);
    seasonal.push({ name: "Summer solstice", date: s.summer, color: st.pal.warm }, { name: "Equinox", date: s.equinox, color: st.pal.third }, { name: "Winter solstice", date: s.winter, color: st.pal.cool });
  }
  const days: Day[] = v.pick("Days") === "date" ? [markedDay] : seasonal.some((d) => near(d.date, marked)) ? seasonal : [...seasonal, markedDay];

  // each day's sun, its profile angle, and its beam and blocked ray's stop from site.wasm (studies/sunSection.ts)
  const skies: SkyPlace[] = days.map((day) => sunSky(instant(day.date, hour, place.zone), place.latitude, place.longitude));
  const angles = skies.map((sky) => profileAngle(sky.altitude, sky.azimuth, facing));
  const frames = sunFrame(sec, angles);
  const shown = days.map((day, i) => ({ day, sky: skies[i]!, p: angles[i]!, beam: frames[i]!.beam, stop: frames[i]!.stop }));

  // the building: ground and floor slab, the floor and ceiling, the back wall, the window wall with its glass, the overhang
  const wallFill = fill(st.pal.soft, Math.min(1, 0.3 + 0.6 * st.fills));
  items.push(R(-layout.left, -SLAB, 0, 0, { fill: fill(st.pal.faint, Math.min(1, 0.25 + 0.5 * st.fills)) }));
  items.push(R(0, -SLAB, xb, 0, { pen: st.line, fill: fill(st.pal.soft, Math.min(1, 0.4 + 0.5 * st.fills)) }));
  items.push(line(P(-layout.left, 0), P(xb, 0), st.line));
  items.push(line(P(WALL, H), P(xb, H), st.line));
  items.push(line(P(xb, 0), P(xb, H), st.line));
  if (sec.sill > 0) items.push(R(0, 0, WALL, sec.sill, { pen: st.line, fill: wallFill }));
  if (sec.head < H) items.push(R(0, sec.head, WALL, H, { pen: st.line, fill: wallFill }));
  items.push(line(P(WALL / 2, sec.sill), P(WALL / 2, sec.head), st.thin));
  if (sec.overhang > 0) items.push(R(-sec.overhang, sec.head, 0, sec.head + SHADE_THICK, { pen: st.line, fill: wallFill }));

  // the sunlit patches, each day's beam, its rays and the angle at the limiting point
  const drawn = shown.filter((s): s is typeof s & { beam: NonNullable<typeof s.beam>; p: number } => s.beam !== null && s.p !== null);
  const labels: { x: number; w: number; label: string }[] = [];
  for (const { day, beam } of drawn) {
    items.push(polygon(beam.polygon.map((q) => P(q.x, q.y)), { fill: fill(day.color, 0.45 * st.fills + 0.1) }));
  }
  for (const { day, beam, p } of drawn) {
    const cosP = Math.cos(p * RAD);
    const sinP = Math.sin(p * RAD);
    // the ray starts outside, up and to the left, no further than the drawing's left edge
    const len = Math.min(1.2 * H, (beam.limit.x + layout.left) / cosP);
    const start = pt(beam.limit.x - cosP * len, beam.limit.y + sinP * len);
    const path = [P(start.x, start.y), P(beam.limit.x, beam.limit.y), P(beam.landing.x, beam.landing.y)];
    items.push(polyline(path, inked(st.data, day.color)));
    if (beam.floor) items.push(line(P(beam.floor[0], 0), P(beam.floor[1], 0), inked(heavier(st.bold, 1.4), day.color)));
    if (beam.wall) items.push(line(P(xb, beam.wall[0]), P(xb, beam.wall[1]), inked(heavier(st.bold, 1.4), day.color)));
    // the profile angle from the horizontal, at the limiting point
    const rArc = Math.max(st.text * 1.6, 0.4 * k);
    items.push(arc(P(beam.limit.x, beam.limit.y), rArc, 180 - p, p, inked(st.thin, day.color)));
    if (st.labels) {
      const label = st.numbers ? `${dateShort(day.date)} · ${deg(p, 1)}` : dateShort(day.date);
      labels.push({ x: P(beam.landing.x, 0).x, w: textWidth(label, st.small), label });
    }
  }
  // a day with the sun in front of the wall but no direct sun through the window: its ray, dashed from
  // outside and stopped where it meets the building, with a dot there and its label at the outside end
  // the legend: above the ceiling at the right, one row a day
  const rows: LegendRow[] = shown.map(({ day, p, beam }) => ({
    label: `${day.name}, ${dateShort(day.date)}${beam ? "" : p === null ? ": no sun on this side" : ": the overhang blocks the sun"}`,
    pen: pen(day.color, 0.4 * st.weight),
  }));
  const legendH = st.small * 1.7;
  const lowest = H * k + st.text * 1.6;
  const legendTop = lowest + (rows.length - 1) * legendH + st.small / 2;
  const legendX0 = ctx.size - legendWidth(st, rows);
  const legendItems: Item[] = st.labels && rows.length ? legend(st, pt(legendX0, legendTop), rows) : [];
  // the boxes a label's text must not meet (the same boxes the overlap check takes)
  const textBoxes: Box[] = legendItems.flatMap((t) => (t.kind === "text" ? [bounds([t])].filter((b): b is Box => b !== null) : []));

  // the blocked rays: where each starts outside, its label
  const blocked: { a: Pt; p: number; label: string }[] = [];
  for (const s of shown) {
    if (s.p === null || s.beam !== null) continue;
    const stop = s.stop;
    if (!stop) continue;
    const cosP = Math.cos(s.p * RAD);
    const sinP = Math.sin(s.p * RAD);
    const len = Math.min(1.2 * H, (stop.x + layout.left) / cosP);
    const start = pt(stop.x - cosP * len, stop.y + sinP * len);
    items.push(polyline([P(start.x, start.y), P(stop.x, stop.y)], pen(s.day.color, 0.4 * st.weight, { dash: [1.6, 1.1] })));
    items.push(circle(P(stop.x, stop.y), st.text * 0.45, { fill: fill(s.day.color) }));
    if (st.labels) blocked.push({ a: P(start.x, start.y), p: s.p, label: `${dateShort(s.day.date)}${st.numbers ? ` · ${deg(s.p, 1)}` : ""} · shaded` });
  }
  // each label sits level with its ray's outside end, just to its left: every ray runs down and to the
  // right from there, so nothing on that side is crossed; a label moves up only if it would meet another
  const placedBoxes: Box[] = [];
  for (const bl of [...blocked].sort((x, y) => y.a.y - x.a.y)) {
    const w = textWidth(bl.label, st.small);
    const h = st.small;
    const gap = st.small * 0.6;
    let y = bl.a.y - h / 2;
    let box: Box = { x0: bl.a.x - gap - w, y0: y, x1: bl.a.x - gap, y1: y + h };
    for (let tries = 0; tries < 12 && (textBoxes.some((q) => overlapBox(q, box)) || placedBoxes.some((q) => overlapBox(q, box))); tries++) {
      y += h * 1.3;
      box = { x0: bl.a.x - gap - w, y0: y, x1: bl.a.x - gap, y1: y + h };
    }
    placedBoxes.push(box);
    items.push(text(pt(box.x0, box.y0), bl.label, st.small, st.pal.ink, { align: "left", valign: "bottom" }));
  }

  // the labels sit under the floor, under where each ray lands, pushed along where two would meet
  let right = -Infinity;
  for (const l of [...labels].sort((a, b) => a.x - b.x)) {
    const x = Math.min(Math.max(l.x - l.w / 2, right + st.small), ctx.size - l.w);
    items.push(text(pt(x, -SLAB * k - st.text * 0.9), l.label, st.small, st.pal.ink, { valign: "top" }));
    right = x + l.w;
  }

  // a standing figure for scale, about 1.2 m from the back wall
  if (v.bool("Figure")) {
    const x = xb - 1.2;
    items.push(circle(P(x, 1.62), 0.11 * k, { fill: fill(st.pal.soft) }));
    items.push(
      strokes(
        [
          [P(x, 1.5), P(x, 0.9)],
          [P(x, 1.42), P(x - 0.16, 1.0)],
          [P(x, 1.42), P(x + 0.16, 1.0)],
          [P(x, 0.9), P(x - 0.1, 0)],
          [P(x, 0.9), P(x + 0.1, 0)],
        ],
        pen(st.pal.soft, 0.5 * st.weight),
      ),
    );
  }

  // the legend (above, see below) is drawn with the labels' clear-space set up before them
  items.push(...legendItems);

  // scientific: how far the marked date's sun reaches, under the floor
  const yBracket = -SLAB * k - st.text * 4.6;
  const markedShown = shown.find((s) => s.day === markedDay);
  if (st.numbers && markedShown?.beam) {
    const reach = markedShown.beam.penetration;
    items.push(...bracket(st, pt(P(WALL, 0).x, yBracket), pt(P(WALL + reach, 0).x, yBracket), `Sun reaches ${reach.toFixed(2)} m`, -1));
  }
  // a scale bar: two steps of a round length, the step chosen to be at least 15 mm on paper
  if (st.labels) {
    const step = [1, 2, 5, 10, 20, 50].find((s) => s * k >= 15) ?? 50;
    const y = yBracket - st.text * 6;
    const x0 = P(-layout.left, 0).x;
    const x2 = x0 + 2 * step * k;
    items.push(line(pt(x0, y), pt(x2, y), st.line));
    const tick = st.text * 0.6;
    for (const [i, label] of [[0, "0"], [1, `${step}`], [2, `${2 * step} m`]] as const) {
      const x = x0 + i * step * k;
      items.push(line(pt(x, y), pt(x, y + tick), st.line));
      items.push(text(pt(x, y - tick * 0.6), label, st.small, st.pal.soft, { align: "centre", valign: "top" }));
    }
  }

  const reached = (s: (typeof shown)[number]): string => {
    const when = `${dateShort(s.day.date)} ${clock(hour)}`;
    if (s.p === null) return `${when}: no sun on this side`;
    if (!s.beam) return `${when}: the overhang blocks the sun`;
    const shade = sec.overhang > 0 ? `overhang shades ${Math.round(s.beam.shaded * 100)}% of the window` : "no overhang";
    return `${when}: sun ${deg(s.sky.altitude, 1)} up at bearing ${deg(Math.round(s.sky.azimuth) % 360)}, profile angle ${deg(s.p, 1)}, reaches ${s.beam.penetration.toFixed(2)} m, ${shade}`;
  };
  const subtitle = `${placeLabel(place)} · window facing ${Math.round(facing)}° (${compassWord(facing)}) at ${clock(hour)} ${zoneLabel(place.zone)}`;
  return finish(items, ctx, { title: "Sun Section", subtitle, notes: shown.map(reached) });
}

export const sunSection: StudyKind = {
  name: "Rodeo Sun Section",
  label: "Sun Section",
  family: "sun",
  blurb: "Sun angles through a window, in section",
  size: 170,
  fields: [
    ...placeFields(),
    { name: "Facing", label: "Window faces (bearing °)", type: "number", value: 180, min: 0, max: 360, step: 5, group: "Sun" },
    { name: "Time", label: "Clock time", type: "time", value: "12:00", group: "Sun" },
    { name: "Date", label: "Marked date", type: "date", value: "2026-04-15", group: "Sun", today: true },
    {
      name: "Days",
      label: "Days",
      type: "choice",
      value: "seasons",
      choices: [
        { value: "seasons", label: "Solstices and equinox" },
        { value: "date", label: "The marked date only" },
      ],
      group: "Sun",
    },
    { name: "RoomDepth", label: "Room depth (m)", type: "number", value: 6, min: 2, max: 40, step: 0.1, group: "Room" },
    { name: "RoomHeight", label: "Ceiling height (m)", type: "number", value: 2.7, min: 2, max: 12, step: 0.05, group: "Room" },
    { name: "Sill", label: "Window sill height (m)", type: "number", value: 0.9, min: 0, max: 6, step: 0.05, group: "Room" },
    { name: "Head", label: "Window head height (m)", type: "number", value: 2.1, min: 0.3, max: 11.5, step: 0.05, group: "Room" },
    { name: "Overhang", label: "Overhang depth (m, 0 = none)", type: "number", value: 0.6, min: 0, max: 6, step: 0.05, group: "Room" },
    { name: "Figure", label: "Show a person for scale", type: "bool", value: true, group: "Room" },
  ],
  build,
};

registerStudy(sunSection);
