// Moon Cycle: why the moon has phases. The moon's month seen from above the Earth's north pole, with
// the sun's light coming from the right: the moon's place on its orbit decides how much of its lit
// half the Earth sees. Eight places round the orbit, each with the face the Earth sees from there,
// and the chosen date's place marked on the orbit.

import type { Pt } from "@rodeo.build/vwx";
import { moonPhase, phaseEvents, phaseName, SYNODIC_DAYS, type MoonPhase, type PhaseName } from "@rodeo.build/astro/astro";
import { arcPoints, circle, fill, line, pen, polar, polygon, pt, text, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import { lunarMonthSweep, type BuildContext, type DateParts, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { arrow, clock, dateLabel, dateShort, finish, instant, localParts, moonDisc, sunDisc } from "@rodeo.build/site/kit";
import type { Style } from "@rodeo.build/site/style";
import { cycleFrame } from "@rodeo.build/site/studies/moonCycle";

/** The orbit's radius, the ring of faces, and the sizes of the discs, as fractions of Size. */
const ORBIT = 0.27;
const FACES = 0.42;
const FACE = 0.05;
const MOON = 0.028;
const EARTH = 0.07;

/** One of the eight places round the orbit: its phase angle, its name, and where it and its face sit. */
export interface Place {
  readonly angle: number;
  readonly name: PhaseName;
  readonly orbit: Pt;
  readonly face: Pt;
}

/** The eight places, every 45 degrees of phase angle from new (0, at the right) round to the waning crescent. */
export function cycleLayout(size: number): Place[] {
  const o = pt(0, 0);
  return Array.from({ length: 8 }, (_, i) => {
    const angle = i * 45;
    return { angle, name: phaseName(angle), orbit: polar(o, ORBIT * size, angle), face: polar(o, FACES * size, angle) };
  });
}

/** Where the moon stands on its orbit at a phase angle (degrees counter-clockwise from the right, the new moon's place). */
export function orbitPoint(size: number, angle: number): Pt {
  return polar(pt(0, 0), ORBIT * size, angle);
}

/** The moon's phase at a date and clock time (hours) by a clock `zone` hours ahead of UTC. */
export function dateMoon(date: DateParts, hours: number, zone: number): MoonPhase {
  return moonPhase(instant(date, hours, zone));
}

/** A moon on the orbit: its sun side lit, the other side dark, whatever its phase as the Earth sees it. */
function sunSideMoon(c: Pt, r: number, st: Style): Item[] {
  return [
    circle(c, r, { fill: fill(st.pal.dark) }),
    polygon(arcPoints(c, r, -90, 180, 10), { fill: fill(st.pal.light) }),
    circle(c, r, { pen: pen(st.pal.soft, 0.1 * st.weight) }),
  ];
}

/** A distance in km, to 100 km, with thousands marked. */
function km(n: number): string {
  return String(Math.round(n / 100) * 100).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const size = ctx.size;
  const zone = v.num("UtcOffset");
  const date = v.date("Date");
  const hours = v.time("Time");
  const southern = v.bool("Southern");
  const o = pt(0, 0);
  const re = EARTH * size;
  const items: Item[] = [];
  // the places, the orbit's arrow and the chosen date's place: one call a frame (site.wasm, or its TypeScript)
  const now = dateMoon(date, hours, zone);
  const marked = v.bool("ShowDate");
  const geo = cycleFrame({ size, text: st.text, small: st.small, dateAngle: marked ? now.angle : null });

  // the sun to the right of the New Moon; in clean and scientific, arrows of its light run in between
  items.push(...sunDisc(pt(0.66 * size, 0), 0.085 * size, st, false));
  if (st.look !== "abstract") {
    for (const y of [-0.14, 0.14]) items.push(...arrow(pt(0.555 * size, y * size), pt(0.5 * size, y * size), pen(st.pal.warm, 0.35 * st.weight), 0.016 * size));
    if (st.labels) items.push(text(pt(0.53 * size, 0.14 * size + st.small * 0.8), "Sunlight", st.small, st.pal.ink, { align: "centre", valign: "bottom" }));
  }

  // the moon's orbit, dashed, with an arrow on it: the moon goes round counter-clockwise
  items.push(polygon(arcPoints(o, ORBIT * size, 0, 360, 4), { pen: pen(st.pal.soft, 0.15 * st.weight, { dash: [1.2, 0.9] }) }));
  items.push(...arrow(geo.arrowFrom, geo.arrowTo, pen(st.pal.soft, 0.2 * st.weight), 0.022 * size));

  // the Earth: its day side lit, its night side dark
  items.push(polygon(arcPoints(o, re, -90, 180, 6), { fill: fill(st.pal.cool) }));
  items.push(polygon(arcPoints(o, re, 90, 180, 6), { fill: fill(st.pal.dark) }));
  items.push(circle(o, re, { pen: pen(st.pal.soft, 0.15 * st.weight) }));
  // small drawings keep only what fits: no Earth name or day lines under 90, no face names under 55
  const names = st.labels && size >= 55;
  const days = st.numbers && size >= 90;
  if (st.labels && size >= 90) items.push(text(pt(0, -re - st.small * 0.6), "Earth", st.small, st.pal.soft, { align: "centre", valign: "top" }));

  for (const p of geo.places) {
    // a line from the moon on the orbit out to its face, then the moon and its face
    const a = p.angle;
    items.push(line(p.lineFrom, p.lineTo, st.hair));
    items.push(...sunSideMoon(p.orbit, MOON * size, st));
    items.push(...moonDisc(p.face, FACE * size, a, st, { southern }));
    if (names) {
      const at = p.label;
      const s = st.small;
      const c = Math.cos((a * Math.PI) / 180);
      const sn = Math.sin((a * Math.PI) / 180);
      if (sn > 0.85) {
        // the top face: its name just above it, its day above that
        items.push(text(at, phaseName(a), s, st.pal.ink, { align: "centre", valign: "bottom" }));
        if (days) items.push(text(pt(at.x, at.y + s * 1.5), `day ${((a / 360) * SYNODIC_DAYS).toFixed(1)}`, s, st.pal.soft, { align: "centre", valign: "bottom" }));
      } else if (sn < -0.85) {
        // the bottom face: its name just below it, its day below that
        items.push(text(at, phaseName(a), s, st.pal.ink, { align: "centre", valign: "top" }));
        if (days) items.push(text(pt(at.x, at.y - s * 1.5), `day ${((a / 360) * SYNODIC_DAYS).toFixed(1)}`, s, st.pal.soft, { align: "centre", valign: "top" }));
      } else {
        // the side faces: the name on one line, its day under it, read away from the Earth
        const align = c > 0 ? "left" : "right";
        items.push(text(pt(at.x, at.y + s * 0.7), phaseName(a), s, st.pal.ink, { align, valign: "middle" }));
        if (days) items.push(text(pt(at.x, at.y - s * 0.7), `day ${((a / 360) * SYNODIC_DAYS).toFixed(1)}`, s, st.pal.soft, { align, valign: "middle" }));
      }
    }
  }

  // the chosen date's place on the orbit, with a line from the Earth
  if (marked && geo.date) {
    items.push(line(geo.date.lineFrom, geo.date.lineTo, pen(st.pal.accent, 0.25 * st.weight)));
    items.push(...sunSideMoon(geo.date.moon, MOON * size, st));
    items.push(circle(geo.date.moon, MOON * size * 1.8, { pen: pen(st.pal.accent, 0.4 * st.weight) }));
    if (st.labels) {
      const caption = `${dateLabel(date)}: ${now.name}, ${Math.round(now.lit * 100)}% lit, day ${now.age.toFixed(1)} of ${SYNODIC_DAYS.toFixed(1)}`;
      items.push(text(geo.caption, caption, st.small, st.pal.accent, { align: "centre", valign: "top" }));
    }
  }

  const notes: string[] = [];
  if (st.numbers) {
    const t0 = instant(date, hours, zone);
    const next = phaseEvents(t0, t0 + 31 * 86_400_000).filter((e) => e.ms > t0);
    const stamp = (e: { readonly ms: number }): string => {
      const l = localParts(e.ms, zone);
      return `${dateShort(l)} ${clock(l.hours)}`;
    };
    notes.push(`The synodic month is ${SYNODIC_DAYS.toFixed(2)} days.`);
    notes.push(`${dateLabel(date)}: ${now.name}, ${Math.round(now.lit * 100)}% lit, age ${now.age.toFixed(1)} days, ${km(now.km)} km away.`);
    const newNext = next.find((e) => e.quarter === 0);
    const fullNext = next.find((e) => e.quarter === 2);
    const parts: string[] = [];
    if (newNext) parts.push(`next new moon ${stamp(newNext)}`);
    if (fullNext) parts.push(`next full moon ${stamp(fullNext)}`);
    if (parts.length) notes.push(`${parts.join(", ")}.`.replace(/^./, (ch) => ch.toUpperCase()));
  }

  const subtitle = `The moon's month from above the north pole${southern ? " · faces as seen from the southern hemisphere" : ""}`;
  return finish(items, ctx, { title: "Moon Cycle", subtitle, notes });
}

export const moonCycle: StudyKind = {
  name: "Rodeo Moon Cycle",
  label: "Moon Cycle",
  family: "moon",
  blurb: "Why the moon has phases: its orbit and the sun's light",
  size: 150,
  fields: [
    { name: "Date", label: "Date", type: "date", value: "2026-06-21", group: "Moon", today: true },
    { name: "Time", label: "Clock time", type: "time", value: "21:00", group: "Moon" },
    { name: "UtcOffset", label: "Clock ahead of UTC (h)", type: "number", value: 0, min: -12, max: 14, step: 0.5, group: "Moon" },
    { name: "ShowDate", label: "Mark the date", type: "bool", value: true, group: "Moon" },
    { name: "Southern", label: "Faces as seen from the southern hemisphere", type: "bool", value: false, group: "Moon" },
  ],
  // the moon carried once round its orbit, the marked date following it
  sweeps: (v) => [lunarMonthSweep(v, "Date", "Time", { ShowDate: true })],
  build,
};

registerStudy(moonCycle);
