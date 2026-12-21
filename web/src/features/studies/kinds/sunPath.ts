// Sun Path: the sky over a place seen in plan, the zenith at the centre and the horizon the outer
// circle, with the sun's path across it on the solstices and equinoxes (or each month, or one day),
// the solar hours crossing the paths, and the sun at a date and clock time. North follows the
// drawing's north, so the diagram reads straight onto the plan it sits beside.

import { seasons, sunDay, sunPosition, sunSky, utc } from "@rodeo.build/astro/astro";
import { circle, fill, line, pen, polygon, polyline, pt, text, type Item } from "@rodeo.build/site/draw";
import { pathFrame, type CurvePairs, type Projection } from "@rodeo.build/site/studies/sunPath";
import { registerStudy } from "../engine.ts";
import { placeFields, placeOf, type BuildContext, type DateParts, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { clock, dateLabel, dateShort, deg, finish, heavier, instant, legend, placeLabel, span, sunDisc, zoneLabel, type LegendRow } from "@rodeo.build/site/kit";
import { ramp } from "@rodeo.build/site/style";
import { startSiteWasm } from "../../../app/siteWasm.ts";

/** The sun's declination on a date, at noon UTC. */
function declinationOn(d: DateParts): number {
  return sunPosition(utc(d.year, d.month, d.day, 12)).dec;
}

/** The sun's path on a day of declination `dec`, in solar time: the hours 0 to 24 by 1/12, as one curve of pairs. */
function dayCurve(dec: number): CurvePairs {
  const hours: number[] = [];
  for (let h = 0; h <= 24 + 1e-9; h += 1 / 12) hours.push(h);
  return hours.map((h) => [dec, h] as const);
}

function build(v: Values, ctx: BuildContext): Item[] {
  startSiteWasm();
  const st = ctx.style;
  const place = placeOf(v);
  const date = v.date("Date");
  const hour = v.time("Time");
  const projection = v.pick("Projection") as Projection;
  const which = v.pick("Paths");
  const R = ctx.size / 2;
  const c = pt(0, 0);
  const items: Item[] = [];

  // the paths to draw: a label, a declination and a colour each
  const year = seasons(date.year);
  const decOf = (ms: number): number => sunPosition(ms).dec;
  const north = place.latitude >= 0;
  const paths: { label: string; dec: number; color: string }[] = [];
  if (which === "seasons") {
    paths.push({ label: `${north ? "Summer" : "Winter"} solstice, ${dateShort({ month: 6, day: 21 })}`, dec: decOf(year.june), color: north ? st.pal.warm : st.pal.cool });
    paths.push({ label: "Equinoxes, 20 Mar and 22 Sep", dec: decOf(year.march), color: st.pal.third });
    paths.push({ label: `${north ? "Winter" : "Summer"} solstice, ${dateShort({ month: 12, day: 21 })}`, dec: decOf(year.december), color: north ? st.pal.cool : st.pal.warm });
  } else if (which === "months") {
    // the 21st of each month from December to June: the months after June retrace them
    [12, 1, 2, 3, 4, 5, 6].forEach((month, i) => paths.push({ label: `21 ${["Dec", "Jan / Nov", "Feb / Oct", "Mar / Sep", "Apr / Aug", "May / Jul", "Jun"][i]}`, dec: declinationOn({ year: date.year, month, day: 21 }), color: ramp(st.pal, i / 6) }));
  }
  const today = declinationOn(date);

  // the curves of the diagram, and the sun at the date and clock time: every point of the drawing in one call (the Rust
  // in site, or its TypeScript). The wash's two edges, each path, the chosen day and, when they are drawn, the hour lines
  // and the sun each hour is named at
  const hourLines = v.bool("HourLines") && st.grid;
  const hourDecs: number[] = [];
  for (let dec = -23.44; dec <= 23.44 + 1e-9; dec += 23.44 / 12) hourDecs.push(dec);
  const curves: CurvePairs[] = [dayCurve(23.44 * (north ? 1 : -1)), dayCurve(-23.44 * (north ? 1 : -1)), ...paths.map((p) => dayCurve(p.dec)), dayCurve(today)];
  const hourFirst = curves.length;
  if (hourLines) {
    for (let h = 4; h <= 20; h++) curves.push(hourDecs.map((dec) => [dec, h] as const));
    for (let h = 4; h <= 20; h++) curves.push([[23.44 * (north ? 1 : -1), h] as const]);
  }
  const now = instant(date, hour, place.zone);
  const sky = sunSky(now, place.latitude, place.longitude);
  const sunUp = v.bool("ShowSun") && sky.altitude > 0;
  const geo = pathFrame({
    projection,
    radius: R,
    north: ctx.north,
    latitude: place.latitude,
    minor: st.minor,
    hourLines,
    hourFirst,
    text: st.text,
    small: st.small,
    sun: sunUp ? { altitude: sky.altitude, azimuth: sky.azimuth } : null,
    curves,
  });
  const pathFirst = 2;

  // the wash between the highest and lowest paths: the part of the sky the sun ever crosses
  if (geo.wash) items.push(polygon(geo.wash, { fill: fill(st.pal.warm, 0.5 * st.fills) }));

  // the sky's grid: altitude rings, bearing spokes and the horizon
  if (st.grid) {
    for (const ring of geo.rings) {
      items.push(circle(c, ring.radius, { pen: st.hair }));
      if (st.numbers) items.push(text(ring.label, deg(ring.altitude), st.small * 0.85, st.pal.soft, { align: "centre", valign: "bottom" }));
    }
    for (const s of geo.spokes) {
      if (s.spoke) items.push(line(c, s.end, s.major ? st.thin : st.hair));
      items.push(line(s.tickStart, s.tickEnd, st.thin));
    }
  }
  items.push(circle(c, R, { pen: st.look === "abstract" ? heavier(st.line, 1.4) : st.line }));
  if (st.labels) {
    const names = [[0, "N"], [90, "E"], [180, "S"], [270, "W"]] as const;
    names.forEach(([b, name], i) => items.push(text(geo.compass[i]!, name, st.text * (b === 0 ? 1.25 : 1), st.pal.ink, { align: "centre", valign: "middle", bold: b === 0 })));
    if (st.numbers) for (const d of geo.degrees) items.push(text(d.at, deg(d.bearing), st.small * 0.85, st.pal.soft, { align: "centre", valign: "middle" }));
  }

  // the solar hours: where the sun stands at each hour through the year
  if (hourLines) {
    for (let h = 4; h <= 20; h++) {
      const pts = geo.curves[hourFirst + h - 4]!;
      if (pts.length > 1) items.push(polyline(pts, h === 12 ? st.thin : st.hair));
      // each hour named beside the high end of its line
      const named = geo.hours[h - 4]!;
      if (st.labels && named.altitude > 4) items.push(text(named.anchor, String(h), st.small * 0.85, st.pal.soft, { align: "centre", valign: "middle" }));
    }
  }

  // the paths, then the chosen day's over them
  const weight = st.look === "abstract" ? 1.6 : 1;
  paths.forEach((p, i) => {
    const pts = geo.curves[pathFirst + i]!;
    if (pts.length > 1) items.push(polyline(pts, pen(p.color, 0.4 * st.weight * weight)));
  });
  const todayPts = geo.curves[pathFirst + paths.length]!;
  if (todayPts.length > 1) items.push(polyline(todayPts, heavier(st.data, 1.3 * weight)));

  // the sun at the date and clock time
  if (sunUp) {
    const p = geo.sun;
    if (st.grid) items.push(line(c, p, pen(st.pal.accent, 0.18 * st.weight, { dash: [1.2, 0.9] })));
    items.push(...sunDisc(p, Math.max(1.6, R * 0.045), st));
  }

  // the legend, to the right of the dome
  const rows: LegendRow[] = [...paths.map((p) => ({ label: p.label, pen: pen(p.color, 0.4 * st.weight) })), { label: dateLabel(date), pen: heavier(st.data, 1.3) }];
  if (st.look !== "abstract") items.push(...legend(st, pt(R + 9 + st.text * 2, R * 0.55), rows));

  const day = sunDay(date.year, date.month, date.day, place.latitude, place.longitude, place.zone);
  const light = day.crossing(-0.833);
  const notes = [
    `Hour lines are solar time.`,
    light === "up" ? `${dateLabel(date)}: the sun does not set.` : light === "down" ? `${dateLabel(date)}: the sun does not rise.` : `${dateLabel(date)}: sunrise ${clock(light.rise)}, sunset ${clock(light.set)} (${zoneLabel(place.zone)}), daylight ${span(light.set - light.rise)}, noon altitude ${deg(day.noonAltitude, 1)}.`,
    sky.altitude > 0 ? `Sun at ${clock(hour)}: altitude ${deg(sky.altitude, 1)}, azimuth ${deg(sky.azimuth, 1)}.` : `Sun at ${clock(hour)}: below the horizon.`,
  ];
  return finish(items, ctx, { title: "Sun Path", subtitle: placeLabel(place), notes });
}

export const sunPath: StudyKind = {
  name: "Rodeo Sun Path",
  label: "Sun Path",
  family: "sun",
  blurb: "The sun's path across the sky, in plan",
  size: 110,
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
    {
      name: "Projection",
      label: "Projection",
      type: "choice",
      value: "stereographic",
      choices: [
        { value: "stereographic", label: "Stereographic" },
        { value: "equidistant", label: "Equidistant" },
        { value: "orthographic", label: "Orthographic" },
      ],
      group: "Diagram",
    },
  ],
  build,
};

registerStudy(sunPath);
