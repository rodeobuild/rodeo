// The daylight study's sun over a year, moved from kinds/daylight.ts: for each day of a year, the sun's noon and where it
// crosses each altitude asked for. sunRows routes to site.wasm (module 27, op 2701, ../rust/src/daylight.rs), one call a
// diagram in place of one astro call per day; sunRowsTs is its TypeScript body (astro's sunDayTs, per day), which the
// module answers to the bit. The windows, shifts and lengths the study draws from these stay in the editor's file.

import { sunDayTs } from "@rodeo.build/astro/astro";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Where the sun crosses an altitude on a day: the clock hours it rises and sets, or "up" or "down" when it stays up or down all day. */
export type SunCrossing = "up" | "down" | { readonly rise: number; readonly set: number };

/** A day's sun: its noon, and where it crosses each altitude asked for, in the order asked. */
export interface SunRow {
  readonly noon: number;
  readonly crossings: readonly SunCrossing[];
}

/** The day's sun at each date (a month and a day of `year`), at a place in a time zone, for each altitude. One call a diagram. */
export function sunRows(
  year: number,
  latitude: number,
  longitude: number,
  zone: number,
  altitudes: readonly number[],
  dates: readonly { readonly month: number; readonly day: number }[],
): SunRow[] {
  const pairs = new Float64Array(dates.length * 2);
  dates.forEach((d, i) => {
    pairs[2 * i] = d.month;
    pairs[2 * i + 1] = d.day;
  });
  const out = wasm.call(2701, [year, latitude, longitude, zone, Float64Array.from(altitudes), pairs]);
  if (out === NO_WASM) return sunRowsTs(year, latitude, longitude, zone, altitudes, dates);
  return decodeSunRows(out as Float64Array, altitudes.length);
}

/** The module's answer, decoded: a day is 1 + 3 numbers for each altitude (a code, the rise and the set). */
export function decodeSunRows(f: Float64Array, altitudeCount: number): SunRow[] {
  const width = 1 + 3 * altitudeCount;
  const out: SunRow[] = [];
  for (let base = 0; base + width <= f.length; base += width) {
    const crossings: SunCrossing[] = [];
    for (let k = 0; k < altitudeCount; k++) {
      const at = base + 1 + 3 * k;
      const code = f[at];
      crossings.push(code === 1 ? "up" : code === 2 ? "down" : { rise: f[at + 1], set: f[at + 2] });
    }
    out.push({ noon: f[base], crossings });
  }
  return out;
}

/** Each date's sun at noon, its altitude clamped at 0 (the sun's highest point of a day, for the year's curve). One call a curve. */
export function noonAltitudes(
  latitude: number,
  longitude: number,
  zone: number,
  dates: readonly { readonly year: number; readonly month: number; readonly day: number }[],
): number[] {
  const triples = new Float64Array(dates.length * 3);
  dates.forEach((d, i) => {
    triples[3 * i] = d.year;
    triples[3 * i + 1] = d.month;
    triples[3 * i + 2] = d.day;
  });
  const out = wasm.call(2702, [latitude, longitude, zone, triples]);
  if (out === NO_WASM) return noonAltitudesTs(latitude, longitude, zone, dates);
  return Array.from(out as Float64Array);
}

/** noonAltitudes in TypeScript: astro's sunDayTs for each date, its altitude at noon clamped at 0. */
export function noonAltitudesTs(
  latitude: number,
  longitude: number,
  zone: number,
  dates: readonly { readonly year: number; readonly month: number; readonly day: number }[],
): number[] {
  return dates.map(({ year, month, day }) => Math.max(0, sunDayTs(year, month, day, latitude, longitude, zone).noonAltitude));
}

/** sunRows in TypeScript: astro's sunDayTs for each date, and its crossing at each altitude. */
export function sunRowsTs(
  year: number,
  latitude: number,
  longitude: number,
  zone: number,
  altitudes: readonly number[],
  dates: readonly { readonly month: number; readonly day: number }[],
): SunRow[] {
  return dates.map(({ month, day }) => {
    const sd = sunDayTs(year, month, day, latitude, longitude, zone);
    return { noon: sd.noon, crossings: altitudes.map((a) => sd.crossing(a)) };
  });
}
