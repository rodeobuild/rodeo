// A model tide for the study diagrams: the sea's height at a place from where the moon and the sun
// really are (astro.ts), scaled to the spring and neap ranges the user gives for their shore. It
// shows what makes tides what they are: two tides a lunar day, springs after new and full moon and
// neaps after the quarters, bigger tides when the moon is near (perigee), unequal tides when it is
// far from the equator. It is a teaching model, not a prediction for a port: real tides turn on the
// shape of each sea, which only measured harmonic constants hold. Heights are metres above chart
// datum; instants are ms since 1970 UTC.
//
// As in astro.ts, the functions the Rust (../rust, astro.wasm, ops 101 to 105) ports are wrappers over <name>Ts bodies.

import { NO_WASM } from "@rodeo.build/format";
import { AU_KM, MOON_MEAN_KM, moonPositionTs, siderealTimeTs, sunPositionTs, wrap180Ts } from "./astro.ts";
import { wasm } from "./wasm.ts";

const RAD = Math.PI / 180;

export interface TideModel {
  /** the mean range at springs and at neaps, metres */
  readonly springRange: number;
  readonly neapRange: number;
  /** hours from the moon crossing the meridian to high water (the lunitidal interval) */
  readonly lag: number;
  /** days from new or full moon to the biggest tides (the age of the tide) */
  readonly age: number;
  /** how unequal a day's two tides are: 0 for none (semidiurnal), toward 1 for a mixed tide */
  readonly diurnal: number;
  /** mean sea level above chart datum, metres */
  readonly meanLevel: number;
}

/** A mean level that puts the lowest spring tides just above datum, for a model without one. */
export function defaultMeanLevel(springRange: number): number {
  const out = wasm.call(105, [springRange]);
  return out !== NO_WASM ? (out as number) : defaultMeanLevelTs(springRange);
}

export function defaultMeanLevelTs(springRange: number): number {
  return Math.round(springRange * 0.62 * 100) / 100;
}

/** The moon's and the sun's mean hourly motion past the meridian, degrees, and the moon's daily gain on the sun. */
const MOON_RATE = 14.4920521;
const SUN_RATE = 15;
const ELONGATION_RATE = 12.1907;

/** The sea's height at an instant at a place (latitude north positive, longitude east positive). */
export function tideHeight(ms: number, latitude: number, longitude: number, m: TideModel): number {
  const out = wasm.call(101, [ms, latitude, longitude, m.springRange, m.neapRange, m.lag, m.age, m.diurnal, m.meanLevel]);
  return out !== NO_WASM ? (out as number) : tideHeightTs(ms, latitude, longitude, m);
}

export function tideHeightTs(ms: number, latitude: number, longitude: number, m: TideModel): number {
  const moon = moonPositionTs(ms);
  const sun = sunPositionTs(ms);
  const lst = siderealTimeTs(ms) + longitude;
  const hm = wrap180Ts(lst - moon.ra);
  const hs = wrap180Ts(lst - sun.ra);
  const am = (m.springRange + m.neapRange) / 4;
  const as = (m.springRange - m.neapRange) / 4;
  // nearer bodies pull harder (as the cube of the distance); bodies far from the equator raise less of a twice-daily tide
  const fm = (MOON_MEAN_KM / moon.km) ** 3 * (Math.cos(moon.dec * RAD) ** 2 / 0.93);
  const fs = (AU_KM / sun.km) ** 3 * (Math.cos(sun.dec * RAD) ** 2 / 0.92);
  const gm = 2 * MOON_RATE * m.lag;
  const gs = 2 * SUN_RATE * m.lag + 2 * ELONGATION_RATE * m.age;
  let h = am * fm * Math.cos((2 * hm - gm) * RAD) + as * fs * Math.cos((2 * hs - gs) * RAD);
  if (m.diurnal > 0) {
    // the once-daily part: none with the body over the equator, most at its greatest declination, opposite in the two hemispheres
    const side = latitude < 0 ? -1 : 1;
    const k = 1.25 * m.diurnal * side;
    h += k * (am * (MOON_MEAN_KM / moon.km) ** 3 * Math.sin(2 * moon.dec * RAD) * Math.cos((hm - gm / 2) * RAD) + as * Math.sin(2 * sun.dec * RAD) * Math.cos((hs - gs / 2) * RAD));
  }
  return m.meanLevel + h;
}

/** The tide's height at each instant, in one call (ops 403: a study's loop over its times). */
export function tideHeightMany(times: readonly number[], latitude: number, longitude: number, m: TideModel): number[] {
  const out = wasm.call(403, [times, latitude, longitude, m.springRange, m.neapRange, m.lag, m.age, m.diurnal, m.meanLevel]);
  return out !== NO_WASM ? (out as number[]) : tideHeightManyTs(times, latitude, longitude, m);
}

export function tideHeightManyTs(times: readonly number[], latitude: number, longitude: number, m: TideModel): number[] {
  return times.map((ms) => tideHeightTs(ms, latitude, longitude, m));
}

export interface TideTurn {
  readonly ms: number;
  readonly height: number;
  readonly kind: "high" | "low";
}

/** The high and low waters from `from` up to `to`, in order. */
export function tideTurns(from: number, to: number, latitude: number, longitude: number, m: TideModel): TideTurn[] {
  const out = wasm.call(102, [from, to, latitude, longitude, m.springRange, m.neapRange, m.lag, m.age, m.diurnal, m.meanLevel]);
  return out !== NO_WASM ? (out as TideTurn[]) : tideTurnsTs(from, to, latitude, longitude, m);
}

// The frame memo (a redraw of a tide chart asks the same instants at the same place every frame): each height and each span of
// turns is a pure function of its place (latitude, longitude, the model) and instants, so the answer made once is kept per place
// and answered again to the bit. The raw calls above stay as they are (the checks time them); the kinds call these.
const MEMO_PLACES = 16;
const MEMO_ENTRIES = 200_000;
const heightsByPlace = new Map<string, Map<number, number>>();
const turnsByPlace = new Map<string, Map<string, TideTurn[]>>();

function placeKey(latitude: number, longitude: number, m: TideModel): string {
  return `${latitude},${longitude},${m.springRange},${m.neapRange},${m.lag},${m.age},${m.diurnal},${m.meanLevel}`;
}

/** tideHeightMany, answering the instants already made at this place from the memo and making only the others (one call). */
export function tideHeightsKept(times: readonly number[], latitude: number, longitude: number, m: TideModel): number[] {
  const key = placeKey(latitude, longitude, m);
  let made = heightsByPlace.get(key);
  if (!made) {
    if (heightsByPlace.size >= MEMO_PLACES) heightsByPlace.clear();
    made = new Map();
    heightsByPlace.set(key, made);
  }
  const out: number[] = new Array(times.length);
  const missing: number[] = [];
  for (let i = 0; i < times.length; i++) {
    const h = made.get(times[i]!);
    if (h === undefined) missing.push(i);
    else out[i] = h;
  }
  if (missing.length > 0) {
    const ask = missing.map((i) => times[i]!);
    const got = tideHeightMany(ask, latitude, longitude, m);
    if (made.size + ask.length > MEMO_ENTRIES) made.clear();
    for (let k = 0; k < missing.length; k++) {
      out[missing[k]!] = got[k]!;
      made.set(ask[k]!, got[k]!);
    }
  }
  return out;
}

/** tideTurns, from the memo when this span was made at this place (a copy of its turns), else made and kept. */
export function tideTurnsKept(from: number, to: number, latitude: number, longitude: number, m: TideModel): TideTurn[] {
  const key = placeKey(latitude, longitude, m);
  let made = turnsByPlace.get(key);
  if (!made) {
    if (turnsByPlace.size >= MEMO_PLACES) turnsByPlace.clear();
    made = new Map();
    turnsByPlace.set(key, made);
  }
  const span = `${from},${to}`;
  const have = made.get(span);
  if (have) return have.slice();
  const turns = tideTurns(from, to, latitude, longitude, m);
  if (made.size >= 64) made.clear();
  made.set(span, turns.slice());
  return turns;
}

export function tideTurnsTs(from: number, to: number, latitude: number, longitude: number, m: TideModel): TideTurn[] {
  const out: TideTurn[] = [];
  const step = 600_000;
  const h = (ms: number): number => tideHeightTs(ms, latitude, longitude, m);
  let a = h(from);
  let b = h(from + step);
  for (let t = from + step; t < to; t += step) {
    const c = h(t + step);
    if ((b > a && b >= c) || (b < a && b <= c)) {
      // the turn to a few seconds: where the slope changes sign around the sample
      const high = b > a;
      let lo = t - step;
      let hi = t + step;
      while (hi - lo > 5000) {
        const m1 = lo + (hi - lo) / 3;
        const m2 = hi - (hi - lo) / 3;
        if (h(m1) < h(m2) === high) lo = m1;
        else hi = m2;
      }
      const at = (lo + hi) / 2;
      out.push({ ms: at, height: h(at), kind: high ? "high" : "low" });
    }
    a = b;
    b = c;
  }
  return out;
}

export interface TideLevels {
  /** mean high and low water at springs and at neaps, and mean sea level, metres above chart datum */
  readonly mhws: number;
  readonly mhwn: number;
  readonly msl: number;
  readonly mlwn: number;
  readonly mlws: number;
}

/** The standard levels a model's ranges give. */
export function tideLevels(m: TideModel): TideLevels {
  const out = wasm.call(103, [m.springRange, m.neapRange, m.meanLevel]);
  return out !== NO_WASM ? (out as TideLevels) : tideLevelsTs(m);
}

export function tideLevelsTs(m: TideModel): TideLevels {
  return { mhws: m.meanLevel + m.springRange / 2, mhwn: m.meanLevel + m.neapRange / 2, msl: m.meanLevel, mlwn: m.meanLevel - m.neapRange / 2, mlws: m.meanLevel - m.springRange / 2 };
}

/**
 * How hard the moon and the sun pull the sea into a bulge at an instant, as the height of the
 * equilibrium tide each would raise on an ocean-covered Earth, metres (crest to trough): about
 * 0.54 for the moon and 0.25 for the sun, more when each is near.
 */
export function tidalPull(ms: number): { readonly moon: number; readonly sun: number } {
  const out = wasm.call(104, [ms]);
  return out !== NO_WASM ? (out as { moon: number; sun: number }) : tidalPullTs(ms);
}

export function tidalPullTs(ms: number): { readonly moon: number; readonly sun: number } {
  return { moon: 0.536 * (MOON_MEAN_KM / moonPositionTs(ms).km) ** 3, sun: 0.246 * (AU_KM / sunPositionTs(ms).km) ** 3 };
}
