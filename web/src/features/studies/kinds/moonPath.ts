// Moon Path: the sky over a place seen in plan, drawn as Sun Path draws it (the zenith at the centre,
// the horizon the outer circle, north turned to the drawing's north), with the moon's track across it
// for the night of a date. The track is heavy where the sky is dark and dashed where it is light; the
// moon stands at its highest point with its phase, and the sun's track of that day can be drawn over
// it. Compare shows the other nights of the month, or the four full moons of the year, so the swing
// of the moon's path from high to low shows.

import type { Pt } from "@rodeo.build/vwx";
import { phaseEvents, seasons, sunPassage, utc } from "@rodeo.build/astro/astro";
import { circle, compass, fill, line, pen, polyline, pt, rect, strokes, text, textWidth, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import { placeFields, placeOf, type BuildContext, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { clock, dateLabel, dateShort, deg, finish, instant, legend, localParts, moonDisc, placeLabel, zoneLabel, type LegendRow } from "@rodeo.build/site/kit";
import { ground, ramp } from "@rodeo.build/site/style";
import { moonNights, moonSkyMany, noonBefore, pieces, sunTrack, type MoonNight, type TrackPoint } from "@rodeo.build/site/moonTrack";
import { startSiteWasm } from "../../../app/siteWasm.ts";
import { planeOf, radial } from "@rodeo.build/site/studies/moonPath";

export { noonBefore, pieces, type MoonNight, type TrackPoint, type TrackRun } from "@rodeo.build/site/moonTrack";

/** The moon's night from a local noon: its track in the 24 hours and its highest point (one call, moonNights). */
export function moonNight(noon: number, latitude: number, longitude: number): MoonNight {
  return moonNights(latitude, longitude, [noon])[0]!;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** the sun this far below the horizon, or further, makes the sky dark */
const DARK_BELOW = -6;
/** the nights either side of the date that Compare: month uses, in days from it (0 is the date's own night) */
const MONTH_OFFSETS = [-12, -8, -4, 0, 4, 8, 12, 16];

/**
 * The four full moons of a year nearest the solstices and equinoxes, each with its night (the 24 hours
 * from the local noon before it). Winter is the one nearest December in the north and June in the south.
 */
export function seasonFullMoons(year: number, latitude: number, longitude: number, zone: number): { readonly name: "Winter" | "Spring" | "Summer" | "Autumn"; readonly ms: number; readonly night: MoonNight }[] {
  const s = seasons(year);
  const fulls = phaseEvents(utc(year, 1, 1), utc(year + 1, 2, 1))
    .filter((e) => e.quarter === 2)
    .map((e) => e.ms);
  const nearest = (t: number): number => fulls.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
  const north = latitude >= 0;
  const picks: { readonly name: "Winter" | "Spring" | "Summer" | "Autumn"; readonly ms: number }[] = [
    { name: "Winter", ms: nearest(north ? s.december : s.june) },
    { name: "Spring", ms: nearest(north ? s.march : s.september) },
    { name: "Summer", ms: nearest(north ? s.june : s.december) },
    { name: "Autumn", ms: nearest(north ? s.september : s.march) },
  ];
  const sorted = picks.sort((a, b) => a.ms - b.ms);
  const nights = moonNights(latitude, longitude, sorted.map((p) => noonBefore(p.ms, zone)));
  return sorted.map((p, i) => ({ ...p, night: nights[i]! }));
}

/** How far a Compare: month night's track is across the ramp, from light (the earliest) to dark. */
function monthTone(offset: number): number {
  return 0.15 + (0.75 * (offset + 12)) / 28;
}

/** A distance in km, to 100 km, with thousands marked. */
function km(n: number): string {
  return String(Math.round(n / 100) * 100).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** "Moonrise 15:55 at 049°, moonset 08:41 at 311°", or what the moon does instead. */
function riseSetNote(night: MoonNight, zone: number): string {
  const runs = night.runs;
  if (runs.length === 0) return "The moon does not rise this night.";
  if (runs.length === 1 && !runs[0].rise && !runs[0].set) return "The moon is up all night.";
  const clockAt = (ms: number): string => clock(localParts(ms, zone).hours);
  const bearing = (az: number): string => `${String(Math.round(az) % 360).padStart(3, "0")}°`;
  const parts: string[] = [];
  if (!runs[0].rise) parts.push("up at noon");
  for (const r of runs) {
    const a = r.points[0];
    const b = r.points[r.points.length - 1];
    if (r.rise) parts.push(`moonrise ${clockAt(a.ms)} at ${bearing(a.azimuth)}`);
    if (r.set) parts.push(`moonset ${clockAt(b.ms)} at ${bearing(b.azimuth)}`);
  }
  if (!runs[runs.length - 1].set) parts.push("up at noon the next day");
  return `${parts.join(", ")}.`.replace(/^./, (ch) => ch.toUpperCase());
}

function build(v: Values, ctx: BuildContext): Item[] {
  startSiteWasm();
  const st = ctx.style;
  const place = placeOf(v);
  const { latitude: lat, longitude: lon, zone } = place;
  const date = v.date("Date");
  const mode = v.pick("Compare");
  const size = ctx.size;
  const R = size / 2;
  const c = pt(0, 0);
  const items: Item[] = [];
  const at = (altitude: number, azimuth: number): Pt => compass(c, R * radial(altitude), azimuth, ctx.north);
  const hm = (ms: number): string => clock(localParts(ms, zone).hours);
  const disc = (p: Pt, r: number, angle: number): Item[] => moonDisc(p, r, angle, st, { southern: lat < 0 });
  const noon = instant(date, 12, zone);
  // the date's night, and with Compare: month, the other nights of the month, all in one call
  const monthOthers = MONTH_OFFSETS.filter((d) => d !== 0);
  const nights = moonNights(lat, lon, mode === "month" ? [noon, ...monthOthers.map((d) => noon + d * DAY_MS)] : [noon]);
  const mine = nights[0]!;
  const transitWords = mine.transit.altitude >= 0 ? `${hm(mine.transit.ms)} · ${deg(mine.transit.altitude)}` : "";
  const seasonal = mode === "year" ? seasonFullMoons(date.year, lat, lon, zone) : [];
  const SEASON: Record<string, string> = { Winter: st.pal.cool, Spring: st.pal.third, Summer: st.pal.warm, Autumn: st.pal.second };
  // the sun's track of the day before the night (local midnight to midnight of the date)
  const midnight = instant(date, 0, zone);
  const sunRuns = v.bool("ShowSun") ? sunTrack(lat, lon, midnight, midnight + DAY_MS) : [];
  // every track point's place on the dome, in one call (module 37); the points keep their identity, so pos finds them
  const trackPts: TrackPoint[] = [];
  const addNight = (n: MoonNight): void => {
    for (const r of n.runs) trackPts.push(...r.points);
    trackPts.push(n.transit);
  };
  addNight(mine);
  for (const n of nights.slice(1)) addNight(n);
  for (const f of seasonal) addNight(f.night);
  for (const r of sunRuns) trackPts.push(...r.points);
  const planar = new Map<TrackPoint, Pt>();
  planeOf(R, ctx.north, trackPts).forEach((q, i) => planar.set(trackPts[i]!, q));
  const pos = (p: TrackPoint): Pt => planar.get(p) ?? at(p.altitude, p.azimuth);

  // the sky's grid, as Sun Path draws it
  if (st.grid) {
    for (let a = 10; a < 90; a += 10) {
      if (a % 30 !== 0 && !st.minor) continue;
      items.push(circle(c, R * radial(a), { pen: st.hair }));
      if (st.numbers) items.push(text(compass(c, R * radial(a), 0, ctx.north), deg(a), st.small * 0.85, st.pal.soft, { align: "centre", valign: "bottom" }));
    }
    const ticks: (readonly [Pt, Pt])[] = [];
    for (let b = 0; b < 360; b += st.minor ? 10 : 45) {
      const major = b % 90 === 0;
      if (b % 30 === 0 || b % 45 === 0) items.push(line(c, compass(c, R, b, ctx.north), major ? st.thin : st.hair));
      ticks.push([compass(c, R, b, ctx.north), compass(c, R + (major ? 2 : 1.2), b, ctx.north)]);
    }
    items.push(strokes(ticks, st.thin));
  }
  items.push(circle(c, R, { pen: st.look === "abstract" ? { ...st.line, width: st.line.width * 1.4 } : st.line }));
  if (st.labels) {
    for (const [b, name] of [[0, "N"], [90, "E"], [180, "S"], [270, "W"]] as const) items.push(text(compass(c, R + 2.6 + st.text * 0.7, b, ctx.north), name, st.text * (b === 0 ? 1.25 : 1), st.pal.ink, { align: "centre", valign: "middle", bold: b === 0 }));
    if (st.numbers) for (let b = 30; b < 360; b += 30) if (b % 90 !== 0) items.push(text(compass(c, R + 2.2 + st.small * 0.8, b, ctx.north), deg(b), st.small * 0.85, st.pal.soft, { align: "centre", valign: "middle" }));
  }

  if (v.bool("ShowSun")) for (const run of sunRuns) items.push(polyline(run.points.map(pos), pen(st.pal.warm, 0.3 * st.weight)));

  // the other nights of the month, dark hours only, each with its highest point
  if (mode === "month") {
    for (const [k, d] of monthOthers.entries()) {
      const night = nights[k + 1]!;
      const colour = ramp(st.pal, monthTone(d));
      for (const run of night.runs) for (const piece of pieces(run.points)) if (piece.dark) items.push(polyline(piece.points.map(pos), pen(colour, 0.25 * st.weight)));
      if (night.transit.altitude >= 0) items.push(...disc(pos(night.transit), 0.02 * size, night.phase.angle));
    }
  }

  // the full moons of the year, each over its night; each date sits beside its disc on a page-coloured
  // box, moved down where it would touch a date already placed
  const wordsDrawn: Item[] = [];
  const boxes: { x0: number; x1: number; y0: number; y1: number }[] = [];
  for (const f of seasonal) {
    const colour = SEASON[f.name];
    for (const run of f.night.runs) items.push(polyline(run.points.map(pos), pen(colour, 0.4 * st.weight)));
    if (f.night.transit.altitude >= 0) {
      const p = pos(f.night.transit);
      const r = 0.03 * size;
      items.push(...disc(p, r, f.night.phase.angle));
      if (st.labels) {
        const words = dateShort(localParts(f.ms, zone));
        const w = textWidth(words, st.small);
        const h = st.small * 1.3;
        const x0 = p.x + r + st.small * 1.2;
        let y = p.y;
        const touching = (): { y0: number }[] => boxes.filter((q) => x0 < q.x1 && q.x0 < x0 + w && y - h / 2 < q.y1 && q.y0 < y + h / 2);
        for (let k = 0; k < 20 && touching().length > 0; k++) y = Math.min(...touching().map((q) => q.y0)) - st.small * 0.3 - h / 2;
        const pad = st.small * 0.2;
        const box = { x0: x0 - pad, x1: x0 + w + pad, y0: y - h / 2 - pad, y1: y + h / 2 + pad };
        boxes.push(box);
        wordsDrawn.push(rect(box.x0, box.y0, box.x1, box.y1, { fill: fill(ground(st.pal), 0.85) }), text(pt(x0, y), words, st.small, st.pal.ink, { valign: "middle" }));
      }
    }
  }
  items.push(...wordsDrawn);

  // the date's night: heavy where dark, dashed where light
  if (mode !== "year") {
    for (const run of mine.runs) for (const piece of pieces(run.points)) items.push(polyline(piece.points.map(pos), piece.dark ? pen(st.pal.accent, 0.8 * st.weight) : pen(st.pal.accent, 0.3 * st.weight, { dash: [1.2, 0.9] })));
    if (mine.transit.altitude >= 0) {
      const p = pos(mine.transit);
      const r = 0.045 * size;
      items.push(...disc(p, r, mine.phase.angle));
      // the words sit over the disc: the track is lowest there, so the space above it is clear
      if (st.labels) items.push(text(pt(p.x, p.y + r + st.small * 0.6), transitWords, st.small, st.pal.ink, { align: "centre", valign: "bottom" }));
    }

    // the hours of the night: a tick on the dark track at each whole hour, named every second hour (every hour in scientific)
    if (v.bool("HourMarks") && st.grid) {
      const ticks: (readonly [Pt, Pt])[] = [];
      const taken: Pt[] = [];
      // the highest point's disc and its words, which the hour names keep clear of
      const discAt = mine.transit.altitude >= 0 ? pos(mine.transit) : null;
      const wordsBox = discAt && st.labels ? { x: discAt.x, y: discAt.y + 0.045 * size + st.small * 1.1, hw: textWidth(transitWords, st.small) / 2 + st.small * 0.4, hh: st.small * 0.7 } : null;
      // the moon at each whole hour, a minute either side of it (the track's direction), and the sun then: one call
      const sky = moonSkyMany(lat, lon, Array.from({ length: 69 }, (_, j) => noon + (Math.floor(j / 3) + 1) * HOUR_MS + ((j % 3) - 1) * 60_000));
      for (let k = 1; k < 24; k++) {
        const ms = noon + k * HOUR_MS;
        const s = sky[3 * (k - 1) + 1]!;
        if (s.altitude < 0 || s.sunAltitude >= DARK_BELOW) continue;
        const p = at(s.altitude, s.azimuth);
        // the clean look names every second hour and ticks only those; the scientific look ticks every hour
        if (st.labels && !st.numbers && Math.round(localParts(ms, zone).hours) % 2 !== 0) continue;
        const a = at(sky[3 * (k - 1)]!.altitude, sky[3 * (k - 1)]!.azimuth);
        const b = at(sky[3 * (k - 1) + 2]!.altitude, sky[3 * (k - 1) + 2]!.azimuth);
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const nx = -(b.y - a.y) / len;
        const ny = (b.x - a.x) / len;
        // a tick on the disc itself would sit over it
        if (discAt && Math.hypot(p.x - discAt.x, p.y - discAt.y) < 0.045 * size + st.small) continue;
        const h = st.small * 0.6;
        ticks.push([pt(p.x - nx * h, p.y - ny * h), pt(p.x + nx * h, p.y + ny * h)]);
        if (st.labels) {
          const hour = Math.round(localParts(ms, zone).hours) % 24;
          const dist = Math.hypot(p.x, p.y);
          const ux = dist > 1e-6 ? p.x / dist : 0;
          const uy = dist > 1e-6 ? p.y / dist : 1;
          const q = pt(p.x + ux * st.small * 1.5, p.y + uy * st.small * 1.5);
          const show = st.numbers || hour % 2 === 0;
          const clear =
            taken.every((t) => Math.hypot(t.x - q.x, t.y - q.y) >= st.small * 2.6) &&
            (discAt === null || Math.hypot(discAt.x - q.x, discAt.y - q.y) >= 0.045 * size * 1.2 + st.small * 2) &&
            (wordsBox === null || Math.abs(wordsBox.x - q.x) >= wordsBox.hw + st.small * 1.2 || Math.abs(wordsBox.y - q.y) >= wordsBox.hh + st.small * 0.7);
          if (show && clear) {
            taken.push(q);
            items.push(text(q, String(hour).padStart(2, "0"), st.small * 0.9, st.pal.soft, { align: "centre", valign: "middle" }));
          }
        }
      }
      if (ticks.length) items.push(strokes(ticks, pen(st.pal.ink, 0.2 * st.weight)));
    }

    // where the track rises and sets: a dot on the horizon, its clock time outside the compass marks
    const horizonMark = (p: TrackPoint, label: string): void => {
      const edge = at(0, p.azimuth);
      items.push(circle(edge, st.small * 0.35, { fill: fill(st.pal.ink) }));
      if (st.labels) {
        const q = compass(c, R + 2.6 + st.text * 0.7 + st.small * 2.4, p.azimuth, ctx.north);
        items.push(text(q, label, st.small, st.pal.soft, { align: q.x >= 0 ? "left" : "right", valign: "middle" }));
      }
    };
    for (const run of mine.runs) {
      const first = run.points[0];
      const last = run.points[run.points.length - 1];
      if (run.rise) horizonMark(first, `rise ${hm(first.ms)}`);
      if (run.set) horizonMark(last, `set ${hm(last.ms)}`);
    }
  }

  // the legend, to the right of the dome
  const rows: LegendRow[] = [];
  if (mode === "year") {
    for (const f of seasonal) rows.push({ label: `${f.name}, ${dateShort(localParts(f.ms, zone))}`, pen: pen(SEASON[f.name], 0.4 * st.weight) });
  } else if (mode === "month") {
    for (const d of MONTH_OFFSETS) {
      const local = localParts(noon + d * DAY_MS, zone);
      rows.push(d === 0 ? { label: `${dateShort(local)} (this night)`, pen: pen(st.pal.accent, 0.8 * st.weight) } : { label: dateShort(local), pen: pen(ramp(st.pal, monthTone(d)), 0.3 * st.weight) });
    }
  } else {
    rows.push({ label: "Moon, dark hours", pen: pen(st.pal.accent, 0.8 * st.weight) }, { label: "Moon, twilight and day", pen: pen(st.pal.accent, 0.3 * st.weight, { dash: [1.2, 0.9] }) });
  }
  if (v.bool("ShowSun")) rows.push({ label: "Sun, that day", pen: pen(st.pal.warm, 0.3 * st.weight) });
  if (st.look !== "abstract") items.push(...legend(st, pt(R + 9 + st.text * 2, R * 0.55), rows));

  // the notes: the night's rising and setting, its highest point, the sun that night, and the zone
  const sun = sunPassage(noon, lat, lon);
  const t = mine.transit;
  const highest = t.altitude >= 0 ? `${deg(t.altitude, 1)} up` : `${deg(-t.altitude, 1)} below the horizon`;
  const notes = [
    riseSetNote(mine, zone),
    `Highest at ${hm(t.ms)}, ${highest}. ${mine.phase.name}, ${Math.round(mine.phase.lit * 100)}% lit, ${km(mine.phase.km)} km away.`,
    `Sun: ${sun.set !== null ? `sunset ${hm(sun.set)}` : "no sunset"}, ${sun.rise !== null ? `sunrise ${hm(sun.rise)}` : "no sunrise"}.`,
    `Times are ${zoneLabel(zone)}.`,
  ];
  return finish(items, ctx, { title: "Moon Path", subtitle: `${placeLabel(place)} · night of ${dateLabel(date)}`, notes });
}

export const moonPath: StudyKind = {
  name: "Rodeo Moon Path",
  label: "Moon Path",
  family: "moon",
  blurb: "The moon's path across the night sky",
  size: 110,
  fields: [
    ...placeFields(),
    { name: "Date", label: "Night of", type: "date", value: "2026-01-03", group: "Moon", today: true },
    {
      name: "Compare",
      label: "Compare",
      type: "choice",
      value: "none",
      choices: [
        { value: "none", label: "This night only" },
        { value: "month", label: "Through the month" },
        { value: "year", label: "Full moons through the year" },
      ],
      group: "Moon",
    },
    { name: "ShowSun", label: "Show the sun's path", type: "bool", value: true, group: "Diagram" },
    { name: "HourMarks", label: "Hour marks", type: "bool", value: true, group: "Diagram" },
  ],
  build,
};

registerStudy(moonPath);
