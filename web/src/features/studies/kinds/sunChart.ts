// Sun Chart: the sun's height against its bearing, drawn as a rectangle. Across is the bearing the sun
// stands on and up is its altitude, 0 to 90 degrees. In the north, north is at both ends, so east is on
// the left (the morning side); in the south, north is in the middle, so east is on the right. It shows
// the sun's track over the year (the solstices and equinoxes, each month, or the one date), the solar
// hours, the sky the sun ever crosses, the sun at a date and clock time, and a skyline of what blocks it.

import type { Pt } from "@rodeo.build/vwx";
import { rev, seasons, solarSky, solarSkyMany, sunDay, sunPosition, sunSky, utc, wrap180 } from "@rodeo.build/astro/astro";
import { fill, line, pen, polygon, polyline, pt, text, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import { placeFields, placeOf, type BuildContext, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { axes, clock, dateLabel, dateShort, deg, finish, heavier, instant, legend, placeLabel, plot, span, sunDisc, zoneLabel, type LegendRow, type Plot, type Tick } from "@rodeo.build/site/kit";
import { ramp } from "@rodeo.build/site/style";

/** The chart is this fraction as tall as it is wide. */
const ASPECT = 0.55;
/** The sun's largest declination either way, degrees. */
const TILT = 23.44;
const COMPASS: readonly string[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** A point of the sun's track: its bearing (degrees clockwise from north) and its altitude. */
export interface Track {
  readonly azimuth: number;
  readonly altitude: number;
}

/** The chart's height for a width (its Size). */
export function chartHeight(size: number): number {
  return size * ASPECT;
}

/** The bearings across the chart: 0 to 360 in the north, -180 to 180 in the south. */
export function acrossRange(latitude: number): { readonly min: number; readonly max: number } {
  return latitude >= 0 ? { min: 0, max: 360 } : { min: -180, max: 180 };
}

/** Where a bearing falls across the chart. */
export function acrossAt(azimuth: number, latitude: number): number {
  return latitude >= 0 ? rev(azimuth) : wrap180(azimuth);
}

/** The sun's track on a day of declination `dec`: a point every 10 minutes of solar time while it is up. */
export function sunTrack(dec: number, latitude: number): Track[] {
  const out: Track[] = [];
  const hours: number[] = [];
  for (let i = 0; i <= 144; i++) hours.push(i / 6);
  for (const s of solarSkyMany(hours.map(() => dec), hours, latitude)) {
    if (s.altitude >= 0) out.push({ azimuth: s.azimuth, altitude: s.altitude });
  }
  return out;
}

/** The skyline's "bearing:altitude" pairs, in any order, with commas or spaces between; what doesn't parse is left out. */
export function parseSkyline(s: string): { readonly bearing: number; readonly altitude: number }[] {
  const out: { bearing: number; altitude: number }[] = [];
  for (const m of s.matchAll(/(-?\d+(?:\.\d+)?)\s*:\s*(-?\d+(?:\.\d+)?)/g)) {
    const bearing = Number(m[1]);
    const altitude = Number(m[2]);
    if (Number.isFinite(bearing) && Number.isFinite(altitude)) out.push({ bearing: rev(bearing), altitude: Math.max(0, Math.min(90, altitude)) });
  }
  return out;
}

/** The altitude of a skyline at a bearing: straight lines between its points in bearing order, 0 outside the first and last. */
function skylineAt(bearing: number, blocks: readonly { readonly bearing: number; readonly altitude: number }[]): number {
  if (blocks.length === 0) return 0;
  const b = rev(bearing);
  if (b < blocks[0].bearing || b > blocks[blocks.length - 1].bearing) return 0;
  for (let i = 0; i < blocks.length - 1; i++) {
    const a = blocks[i];
    const c = blocks[i + 1];
    if (b >= a.bearing && b <= c.bearing) {
      const t = c.bearing === a.bearing ? 0 : (b - a.bearing) / (c.bearing - a.bearing);
      return a.altitude + (c.altitude - a.altitude) * t;
    }
  }
  return blocks[blocks.length - 1].altitude;
}

/** The sky the sun crosses over the year: for each column across the chart, the lowest and highest altitude the sun reaches there. */
function sweepColumns(latitude: number, columns = 180): { readonly x: number; readonly low: number; readonly high: number }[] {
  const { min, max } = acrossRange(latitude);
  const low: number[] = new Array<number>(columns).fill(Infinity);
  const high: number[] = new Array<number>(columns).fill(-Infinity);
  for (let d = 0; d <= 120; d++) {
    const dec = -TILT + (2 * TILT * d) / 120;
    for (let i = 0; i <= 1440; i++) {
      const s = solarSky(dec, i / 60, latitude);
      if (s.altitude < 0) continue;
      const k = Math.min(columns - 1, Math.floor(((acrossAt(s.azimuth, latitude) - min) / (max - min)) * columns));
      low[k] = Math.min(low[k], s.altitude);
      high[k] = Math.max(high[k], s.altitude);
    }
  }
  const out: { x: number; low: number; high: number }[] = [];
  for (let k = 0; k < columns; k++) if (high[k] >= 0) out.push({ x: min + ((k + 0.5) * (max - min)) / columns, low: low[k], high: high[k] });
  return out;
}

/** A track as runs of points on the chart, cut where it passes the chart's sides (where the bearing jumps across). */
function runsOf(track: readonly Track[], latitude: number, p: Plot): Pt[][] {
  const { min, max } = acrossRange(latitude);
  const jump = (max - min) / 2;
  const runs: Pt[][] = [];
  let run: Pt[] = [];
  let last: number | null = null;
  for (const s of track) {
    const x = acrossAt(s.azimuth, latitude);
    if (last !== null && Math.abs(x - last) > jump) {
      if (run.length > 1) runs.push(run);
      run = [];
    }
    run.push(pt(p.x(x), p.y(s.altitude)));
    last = x;
  }
  if (run.length > 1) runs.push(run);
  return runs;
}

/** The sun's declination at noon UTC on a date. */
const decOn = (year: number, month: number, day: number): number => sunPosition(utc(year, month, day, 12)).dec;

const tickOf = (at: number, major: boolean, label?: string): Tick => (label === undefined ? { at, major } : { at, major, label });

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const place = placeOf(v);
  const lat = place.latitude;
  const lon = place.longitude;
  const date = v.date("Date");
  const hour = v.time("Time");
  const which = v.pick("Paths");
  const W = ctx.size;
  const H = chartHeight(W);
  const { min, max } = acrossRange(lat);
  const p = plot(0, 0, W, H, min, max, 0, 90);
  const items: Item[] = [];

  // the paths to draw: a label, a declination and a colour each
  const north = lat >= 0;
  const yr = seasons(date.year);
  const paths: { label: string; dec: number; color: string }[] = [];
  if (which === "seasons") {
    paths.push({ label: `${north ? "Summer" : "Winter"} solstice, ${dateShort({ month: 6, day: 21 })}`, dec: sunPosition(yr.june).dec, color: north ? st.pal.warm : st.pal.cool });
    paths.push({ label: "Equinoxes, 20 Mar and 22 Sep", dec: sunPosition(yr.march).dec, color: st.pal.third });
    paths.push({ label: `${north ? "Winter" : "Summer"} solstice, ${dateShort({ month: 12, day: 21 })}`, dec: sunPosition(yr.december).dec, color: north ? st.pal.cool : st.pal.warm });
  } else if (which === "months") {
    // the 21st of each month from December to June: the months after June retrace them
    const names = ["Dec", "Jan / Nov", "Feb / Oct", "Mar / Sep", "Apr / Aug", "May / Jul", "Jun"];
    [12, 1, 2, 3, 4, 5, 6].forEach((month, i) => paths.push({ label: `21 ${names[i]}`, dec: decOn(date.year, month, 21), color: ramp(st.pal, i / 6) }));
  }

  // the sky the sun ever crosses, as a light wash
  const cols = sweepColumns(lat);
  if (cols.length >= 3) {
    const top = cols.map((c) => pt(p.x(c.x), p.y(c.high)));
    const bottom = cols.map((c) => pt(p.x(c.x), p.y(c.low))).reverse();
    items.push(polygon([...top, ...bottom], { fill: fill(st.pal.warm, 0.5 * st.fills) }));
  }
  if (st.look === "abstract") items.push(polygon([pt(0, 0), pt(W, 0), pt(W, H), pt(0, H)], { pen: heavier(st.line, 1.4) }));

  // the frame, the altitude rings, the bearings, and their names
  const xs: Tick[] = [];
  for (let v2 = min; v2 <= max; v2 += st.minor ? 15 : 45) xs.push(tickOf(v2, v2 % 45 === 0, st.numbers && v2 % 30 === 0 ? deg(rev(v2)) : undefined));
  const ys: Tick[] = [];
  for (let a = 0; a <= 90; a += 10) ys.push(tickOf(a, a % 30 === 0, st.numbers || a % 30 === 0 ? deg(a) : undefined));
  items.push(...axes(st, p, xs, ys, { y: "Altitude" }));
  if (st.labels) {
    // the compass points under the bearings; in the scientific look the degrees take the first row
    const row = (k: number): number => -st.text * 0.5 - st.small * 0.5 - k * st.small * 1.8;
    const names = st.numbers ? 1 : 0;
    for (let v2 = min; v2 <= max; v2 += 45) {
      const b = rev(v2);
      items.push(text(pt(p.x(v2), row(names)), COMPASS[Math.round(b / 45) % 8], st.small, st.pal.soft, { align: "centre", valign: "top", bold: b === 0 }));
    }
    items.push(text(pt(W / 2, row(names + 1)), "Bearing", st.small, st.pal.soft, { align: "centre", valign: "top" }));
  }

  // the solar hours: where the sun stands at each hour through the year
  if (v.bool("HourLines") && st.grid) {
    for (let h = 4; h <= 20; h++) {
      const track: Track[] = [];
      const decs: number[] = [];
      for (let k = 0; k <= 12; k++) decs.push(-TILT + (2 * TILT * k) / 12);
      for (const s of solarSkyMany(decs, decs.map(() => h), lat)) {
        if (s.altitude >= 0) track.push({ azimuth: s.azimuth, altitude: s.altitude });
      }
      for (const run of runsOf(track, lat, p)) items.push(polyline(run, h === 12 ? st.thin : st.hair));
      // each hour is named at the high end of its line
      let top: Track | null = null;
      for (const s of track) if (!top || s.altitude > top.altitude) top = s;
      if (st.labels && top && top.altitude > 4) {
        const q = pt(p.x(acrossAt(top.azimuth, lat)), p.y(top.altitude));
        items.push(text(pt(q.x, q.y + st.small * 0.5), String(h), st.small * 0.85, st.pal.soft, { align: "centre", valign: "bottom" }));
      }
    }
  }

  // the paths, then the chosen date's over them
  for (const q of paths) for (const run of runsOf(sunTrack(q.dec, lat), lat, p)) items.push(polyline(run, pen(q.color, 0.4 * st.weight)));
  const today = sunTrack(decOn(date.year, date.month, date.day), lat);
  for (const run of runsOf(today, lat, p)) items.push(polyline(run, heavier(st.data, 1.3)));

  // the sun at the date and clock time
  const sky = sunSky(instant(date, hour, place.zone), lat, lon);
  if (v.bool("ShowSun") && sky.altitude > 0) {
    const x = p.x(acrossAt(sky.azimuth, lat));
    const y = p.y(sky.altitude);
    if (st.numbers) {
      const dash = pen(st.pal.accent, 0.18 * st.weight, { dash: [1.2, 0.9] });
      items.push(line(pt(x, 0), pt(x, y), dash), line(pt(0, y), pt(x, y), dash));
    }
    items.push(...sunDisc(pt(x, y), Math.max(1.6, W * 0.025), st));
  }

  // the legend, to the right of the chart
  const rows: LegendRow[] = [...paths.map((q) => ({ label: q.label, pen: pen(q.color, 0.4 * st.weight) })), { label: dateLabel(date), pen: heavier(st.data, 1.3) }];
  items.push(...legend(st, pt(W + st.text * 3, H), rows));

  // the skyline: what hides the sun, filled from the horizon
  const blocks = parseSkyline(v.str("Skyline")).sort((a, b) => a.bearing - b.bearing);
  if (blocks.length >= 2) {
    // sampled across the chart every 2 degrees and at each given bearing, so the outline has its corners
    const xs = [...new Set([...Array.from({ length: Math.floor((max - min) / 2) + 1 }, (_, k) => min + 2 * k), max, ...blocks.map((b) => acrossAt(b.bearing, lat))])].sort((a, b) => a - b);
    const top = xs.map((x) => pt(p.x(x), p.y(skylineAt(lat >= 0 ? x : rev(x), blocks))));
    items.push(polygon([pt(p.x(xs[0]), 0), ...top, pt(p.x(xs[xs.length - 1]), 0)], { fill: fill(st.pal.dark, 0.55) }));
  }

  const day = sunDay(date.year, date.month, date.day, lat, lon, place.zone);
  const light = day.crossing(-0.833);
  const when = dateLabel(date);
  const notes = [
    light === "up"
      ? `${when}: the sun does not set.`
      : light === "down"
        ? `${when}: the sun does not rise.`
        : `${when}: sunrise ${clock(light.rise)}, sunset ${clock(light.set)} (${zoneLabel(place.zone)}), daylight ${span(light.set - light.rise)}.`,
    `Noon altitude ${deg(day.noonAltitude, 1)}. Hour lines are solar time.`,
    sky.altitude > 0 ? `Sun at ${clock(hour)}: altitude ${deg(sky.altitude, 1)}, bearing ${deg(sky.azimuth, 1)}.` : `Sun at ${clock(hour)}: below the horizon.`,
  ];
  return finish(items, ctx, { title: "Sun Chart", subtitle: placeLabel(place), notes });
}

export const sunChart: StudyKind = {
  name: "Rodeo Sun Chart",
  label: "Sun Chart",
  family: "sun",
  blurb: "The sun's height against its bearing",
  size: 160,
  fields: [
    ...placeFields(),
    { name: "Date", label: "Date", type: "date", value: "2026-06-21", group: "Sun" },
    { name: "Time", label: "Clock time", type: "time", value: "15:00", group: "Sun" },
    { name: "ShowSun", label: "Show the sun", type: "bool", value: true, group: "Sun" },
    {
      name: "Paths",
      label: "Paths",
      type: "choice",
      value: "seasons",
      choices: [
        { value: "seasons", label: "Solstices and equinoxes" },
        { value: "months", label: "Each month" },
        { value: "day", label: "The date only" },
      ],
      group: "Diagram",
    },
    { name: "HourLines", label: "Hour lines", type: "bool", value: true, group: "Diagram" },
    { name: "Skyline", label: "Skyline (bearing:altitude, …)", type: "text", value: "", group: "Diagram" },
  ],
  build,
};

registerStudy(sunChart);
