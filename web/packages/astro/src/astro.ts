// Where the sun and the moon are at an instant, for the study diagrams: ecliptic and equatorial
// places from orbital elements with the main periodic terms (Paul Schlyter's method: the sun to
// about an arc minute, the moon to a few), then altitude and azimuth at a place, the moon's phase,
// the instants of its phases, perigees and apogees, and risings, transits and settings. Instants are
// milliseconds since 1970 UTC, as Date gives them; angles are degrees. Nothing here reads the
// drawing or the clock.
//
// Each function that the Rust (../rust, astro.wasm) ports is exported as a wrapper that runs there once the module is
// in use, and keeps its TypeScript body as <name>Ts, which the wrapper falls back to (and which the Rust matches to
// the bit: astroWasm.check.ts). The scans (phaseEvents, apsides, the passages, seasons, sunDay) run whole in the module.
// Inside this file the TypeScript bodies call one another's <name>Ts, so the fallback is TypeScript all the way down.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
/** The mean synodic month, days. */
export const SYNODIC_DAYS = 29.530588853;
/** The moon's mean distance, km, and the Earth's equatorial radius, km. */
export const MOON_MEAN_KM = 384_400;
export const EARTH_RADIUS_KM = 6378.14;
/** The sun's mean distance, km. */
export const AU_KM = 149_597_870.7;

const sin = (deg: number): number => Math.sin(deg * RAD);
const cos = (deg: number): number => Math.cos(deg * RAD);
const atan2 = (y: number, x: number): number => Math.atan2(y, x) / RAD;
const asin = (x: number): number => Math.asin(Math.max(-1, Math.min(1, x))) / RAD;

/** An angle brought into 0 (inclusive) to 360 (exclusive). */
export function rev(deg: number): number {
  const out = wasm.call(20, [deg]);
  return out !== NO_WASM ? (out as number) : revTs(deg);
}

export function revTs(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** An angle brought into -180 (exclusive) to 180 (inclusive). */
export function wrap180(deg: number): number {
  const out = wasm.call(21, [deg]);
  return out !== NO_WASM ? (out as number) : wrap180Ts(deg);
}

export function wrap180Ts(deg: number): number {
  const a = revTs(deg);
  return a > 180 ? a - 360 : a;
}

/** The instant of a calendar date and time in UTC. `month` is 1 to 12; `hours` may be fractional. */
export function utc(year: number, month: number, day: number, hours = 0): number {
  const out = wasm.call(10, [year, month, day, hours]);
  return out !== NO_WASM ? (out as number) : utcTs(year, month, day, hours);
}

export function utcTs(year: number, month: number, day: number, hours = 0): number {
  return Date.UTC(year, month - 1, day) + hours * 3_600_000;
}

/** Days since 2000 January 0.0 UT, the epoch of the elements below. */
function dayNumber(ms: number): number {
  return ms / DAY_MS + 2440587.5 - 2451543.5;
}

/** The obliquity of the ecliptic at an instant. */
function obliquity(d: number): number {
  return 23.4393 - 3.563e-7 * d;
}

export interface Equatorial {
  /** ecliptic longitude and latitude, geocentric */
  readonly lon: number;
  readonly lat: number;
  /** right ascension (0 to 360) and declination */
  readonly ra: number;
  readonly dec: number;
  /** distance from the Earth's centre, km */
  readonly km: number;
}

function equatorial(lon: number, lat: number, d: number): { ra: number; dec: number } {
  const e = obliquity(d);
  const x = cos(lon) * cos(lat);
  const y = sin(lon) * cos(lat);
  const z = sin(lat);
  const ye = y * cos(e) - z * sin(e);
  const ze = y * sin(e) + z * cos(e);
  return { ra: revTs(atan2(ye, x)), dec: atan2(ze, Math.hypot(x, ye)) };
}

/** The sun's mean anomaly, argument of perihelion and mean longitude. */
function sunElements(d: number): { M: number; w: number; L: number; e: number } {
  const w = 282.9404 + 4.70935e-5 * d;
  const M = revTs(356.047 + 0.9856002585 * d);
  return { M, w, L: revTs(M + w), e: 0.016709 - 1.151e-9 * d };
}

/** Where the sun is, seen from the Earth's centre. */
export function sunPosition(ms: number): Equatorial {
  const out = wasm.call(1, [ms]);
  return out !== NO_WASM ? (out as Equatorial) : sunPositionTs(ms);
}

export function sunPositionTs(ms: number): Equatorial {
  const d = dayNumber(ms);
  const { M, w, e } = sunElements(d);
  const E = M + (e / RAD) * sin(M) * (1 + e * cos(M));
  const xv = cos(E) - e;
  const yv = Math.sqrt(1 - e * e) * sin(E);
  const lon = revTs(atan2(yv, xv) + w);
  return { lon, lat: 0, ...equatorial(lon, 0, d), km: Math.hypot(xv, yv) * AU_KM };
}

/** Where the moon is, seen from the Earth's centre. */
export function moonPosition(ms: number): Equatorial {
  const out = wasm.call(2, [ms]);
  return out !== NO_WASM ? (out as Equatorial) : moonPositionTs(ms);
}

export function moonPositionTs(ms: number): Equatorial {
  const d = dayNumber(ms);
  const N = 125.1228 - 0.0529538083 * d;
  const i = 5.1454;
  const w = 318.0634 + 0.1643573223 * d;
  const a = 60.2666;
  const e = 0.0549;
  const M = revTs(115.3654 + 13.0649929509 * d);
  let E = M + (e / RAD) * sin(M) * (1 + e * cos(M));
  for (let k = 0; k < 6; k++) E -= (E - (e / RAD) * sin(E) - M) / (1 - e * cos(E));
  const xv = a * (cos(E) - e);
  const yv = a * Math.sqrt(1 - e * e) * sin(E);
  const v = atan2(yv, xv);
  let r = Math.hypot(xv, yv);
  const xh = r * (cos(N) * cos(v + w) - sin(N) * sin(v + w) * cos(i));
  const yh = r * (sin(N) * cos(v + w) + cos(N) * sin(v + w) * cos(i));
  const zh = r * sin(v + w) * sin(i);
  let lon = atan2(yh, xh);
  let lat = atan2(zh, Math.hypot(xh, yh));
  // the main periodic terms: the sun's pull on the moon's orbit
  const s = sunElements(d);
  const Ms = s.M;
  const Mm = M;
  const Lm = revTs(N + w + M);
  const D = Lm - s.L;
  const F = Lm - N;
  lon +=
    -1.274 * sin(Mm - 2 * D) +
    0.658 * sin(2 * D) -
    0.186 * sin(Ms) -
    0.059 * sin(2 * Mm - 2 * D) -
    0.057 * sin(Mm - 2 * D + Ms) +
    0.053 * sin(Mm + 2 * D) +
    0.046 * sin(2 * D - Ms) +
    0.041 * sin(Mm - Ms) -
    0.035 * sin(D) -
    0.031 * sin(Mm + Ms) -
    0.015 * sin(2 * F - 2 * D) +
    0.011 * sin(Mm - 4 * D);
  lat += -0.173 * sin(F - 2 * D) - 0.055 * sin(Mm - F - 2 * D) - 0.046 * sin(Mm + F - 2 * D) + 0.033 * sin(F + 2 * D) + 0.017 * sin(2 * Mm + F);
  r += -0.58 * cos(Mm - 2 * D) - 0.46 * cos(2 * D);
  lon = revTs(lon);
  return { lon, lat, ...equatorial(lon, lat, d), km: r * EARTH_RADIUS_KM };
}

/** Greenwich mean sidereal time at an instant, degrees. */
export function siderealTime(ms: number): number {
  const out = wasm.call(3, [ms]);
  return out !== NO_WASM ? (out as number) : siderealTimeTs(ms);
}

export function siderealTimeTs(ms: number): number {
  const d = dayNumber(ms);
  const ut = (((ms % DAY_MS) + DAY_MS) % DAY_MS) / 3_600_000;
  return revTs(sunElements(Math.floor(d - 0.5) + 0.5 + ut / 24).L + 180 + ut * 15);
}

export interface SkyPlace {
  /** degrees above the horizon, as seen from the place (the moon's is lowered by its parallax) */
  readonly altitude: number;
  /** degrees clockwise from north */
  readonly azimuth: number;
  /** the hour angle, degrees west of the meridian (-180 to 180) */
  readonly hourAngle: number;
}

/**
 * Where a body at `eq` stands in the sky of a place at an instant. `latitude` is north positive,
 * `longitude` east positive. A body near enough for parallax to show (the moon) is given by its `km`.
 */
export function skyPlace(eq: Pick<Equatorial, "ra" | "dec"> & { km?: number }, ms: number, latitude: number, longitude: number): SkyPlace {
  // an undefined km and a NaN one both give no parallax, as skyPlaceTs reads them
  const out = wasm.call(4, [eq.ra, eq.dec, eq.km ?? NaN, ms, latitude, longitude]);
  return out !== NO_WASM ? (out as SkyPlace) : skyPlaceTs(eq, ms, latitude, longitude);
}

export function skyPlaceTs(eq: Pick<Equatorial, "ra" | "dec"> & { km?: number }, ms: number, latitude: number, longitude: number): SkyPlace {
  const ha = wrap180Ts(siderealTimeTs(ms) + longitude - eq.ra);
  const x = cos(ha) * cos(eq.dec);
  const y = sin(ha) * cos(eq.dec);
  const z = sin(eq.dec);
  const xh = x * sin(latitude) - z * cos(latitude);
  const zh = x * cos(latitude) + z * sin(latitude);
  let altitude = asin(zh);
  if (eq.km !== undefined && eq.km < 1e7) altitude -= asin(EARTH_RADIUS_KM / eq.km) * cos(altitude);
  return { altitude, azimuth: revTs(atan2(y, xh) + 180), hourAngle: ha };
}

/** The sun's altitude and azimuth at a place. */
export function sunSky(ms: number, latitude: number, longitude: number): SkyPlace {
  const out = wasm.call(5, [ms, latitude, longitude]);
  return out !== NO_WASM ? (out as SkyPlace) : sunSkyTs(ms, latitude, longitude);
}

export function sunSkyTs(ms: number, latitude: number, longitude: number): SkyPlace {
  return skyPlaceTs(sunPositionTs(ms), ms, latitude, longitude);
}

/** The sun's altitude and azimuth at a place for each instant, in one call (ops 401: a study's loop over its times). */
export function sunSkyMany(instants: readonly number[], latitude: number, longitude: number): SkyPlace[] {
  const out = wasm.call(401, [instants, latitude, longitude]);
  return out !== NO_WASM ? (out as SkyPlace[]) : sunSkyManyTs(instants, latitude, longitude);
}

export function sunSkyManyTs(instants: readonly number[], latitude: number, longitude: number): SkyPlace[] {
  return instants.map((ms) => sunSkyTs(ms, latitude, longitude));
}

/** The sun's altitude and azimuth at a place for each (declination, solar hour) pair, in one call (ops 402; equal lengths). */
export function solarSkyMany(declinations: readonly number[], solarHours: readonly number[], latitude: number): SkyPlace[] {
  const out = wasm.call(402, [declinations, solarHours, latitude]);
  return out !== NO_WASM ? (out as SkyPlace[]) : solarSkyManyTs(declinations, solarHours, latitude);
}

export function solarSkyManyTs(declinations: readonly number[], solarHours: readonly number[], latitude: number): SkyPlace[] {
  return declinations.map((dec, i) => solarSkyTs(dec, solarHours[i], latitude));
}

/** The moon's phase at each instant, in one call (ops 404). */
export function moonPhaseMany(instants: readonly number[]): MoonPhase[] {
  const out = wasm.call(404, [instants]);
  return out !== NO_WASM ? (out as MoonPhase[]) : moonPhaseManyTs(instants);
}

export function moonPhaseManyTs(instants: readonly number[]): MoonPhase[] {
  return instants.map((ms) => moonPhaseTs(ms));
}

/** The moon's place at each instant, in one call (ops 405). */
export function moonPositionMany(instants: readonly number[]): Equatorial[] {
  const out = wasm.call(405, [instants]);
  return out !== NO_WASM ? (out as Equatorial[]) : moonPositionManyTs(instants);
}

export function moonPositionManyTs(instants: readonly number[]): Equatorial[] {
  return instants.map((ms) => moonPositionTs(ms));
}

/** The moon's altitude and azimuth at a place. */
export function moonSky(ms: number, latitude: number, longitude: number): SkyPlace {
  const out = wasm.call(6, [ms, latitude, longitude]);
  return out !== NO_WASM ? (out as SkyPlace) : moonSkyTs(ms, latitude, longitude);
}

export function moonSkyTs(ms: number, latitude: number, longitude: number): SkyPlace {
  return skyPlaceTs(moonPositionTs(ms), ms, latitude, longitude);
}

/** The equation of time at an instant, minutes: how far the sundial runs ahead of the clock. */
export function equationOfTime(ms: number): number {
  const out = wasm.call(7, [ms]);
  return out !== NO_WASM ? (out as number) : equationOfTimeTs(ms);
}

export function equationOfTimeTs(ms: number): number {
  const d = dayNumber(ms);
  return wrap180Ts(sunElements(d).L - sunPositionTs(ms).ra) * 4;
}

export type PhaseName = "New Moon" | "Waxing Crescent" | "First Quarter" | "Waxing Gibbous" | "Full Moon" | "Waning Gibbous" | "Last Quarter" | "Waning Crescent";

export interface MoonPhase {
  /** how far the moon is east of the sun along the ecliptic: 0 new, 90 first quarter, 180 full, 270 last quarter */
  readonly angle: number;
  /** the lit part of its disc, 0 to 1 */
  readonly lit: number;
  /** days since the last new moon, on the mean month */
  readonly age: number;
  readonly name: PhaseName;
  readonly waxing: boolean;
  /** distance from the Earth's centre, km */
  readonly km: number;
}

const PHASE_NAMES: readonly PhaseName[] = ["New Moon", "Waxing Crescent", "First Quarter", "Waxing Gibbous", "Full Moon", "Waning Gibbous", "Last Quarter", "Waning Crescent"];

/** The name of a phase angle: the four principal phases within `near` degrees, else the stretch between. */
export function phaseName(angle: number, near = 6.1): PhaseName {
  const out = wasm.call(9, [angle, near]);
  return out !== NO_WASM ? (out as PhaseName) : phaseNameTs(angle, near);
}

export function phaseNameTs(angle: number, near = 6.1): PhaseName {
  const a = revTs(angle);
  for (let k = 0; k < 4; k++) if (Math.abs(wrap180Ts(a - k * 90)) <= near) return PHASE_NAMES[k * 2];
  return PHASE_NAMES[Math.floor(a / 90) * 2 + 1];
}

/** The moon's phase at an instant. */
export function moonPhase(ms: number): MoonPhase {
  const out = wasm.call(8, [ms]);
  return out !== NO_WASM ? (out as MoonPhase) : moonPhaseTs(ms);
}

export function moonPhaseTs(ms: number): MoonPhase {
  const m = moonPositionTs(ms);
  const s = sunPositionTs(ms);
  const angle = revTs(m.lon - s.lon);
  const elongation = Math.acos(Math.max(-1, Math.min(1, cos(m.lon - s.lon) * cos(m.lat)))) / RAD;
  return { angle, lit: (1 - cos(elongation)) / 2, age: (angle / 360) * SYNODIC_DAYS, name: phaseNameTs(angle), waxing: angle < 180, km: m.km };
}

/** Finds where `f` crosses zero going up between `a` and `b` (it must: f(a) < 0 <= f(b)), to a second. */
function bisect(f: (ms: number) => number, a: number, b: number): number {
  let lo = a;
  let hi = b;
  while (hi - lo > 1000) {
    const mid = (lo + hi) / 2;
    if (f(mid) < 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface PhaseEvent {
  readonly ms: number;
  /** 0 new, 1 first quarter, 2 full, 3 last quarter */
  readonly quarter: 0 | 1 | 2 | 3;
  readonly name: PhaseName;
}

/** The new moons, quarters and full moons from `from` up to `to`, in order. */
export function phaseEvents(from: number, to: number): PhaseEvent[] {
  const out = wasm.call(14, [from, to]);
  return out !== NO_WASM ? (out as PhaseEvent[]) : phaseEventsTs(from, to);
}

export function phaseEventsTs(from: number, to: number): PhaseEvent[] {
  const out: PhaseEvent[] = [];
  const step = 6 * 3_600_000;
  const angle = (ms: number): number => moonPhaseTs(ms).angle;
  let prev = angle(from);
  for (let t = from; t < to; t += step) {
    const next = angle(Math.min(to, t + step));
    for (let q = 0 as 0 | 1 | 2 | 3; q < 4; q = (q + 1) as 0 | 1 | 2 | 3) {
      const target = q * 90;
      // the angle only grows, by about 3 degrees a step: a crossing is the target lying between the two
      if (wrap180Ts(prev - target) < 0 && wrap180Ts(next - target) >= 0 && Math.abs(wrap180Ts(prev - target)) < 20) {
        out.push({ ms: bisect((ms) => wrap180Ts(angle(ms) - target), t, Math.min(to, t + step)), quarter: q, name: PHASE_NAMES[q * 2] });
      }
    }
    prev = next;
  }
  return out.sort((a, b) => a.ms - b.ms);
}

export interface Apsis {
  readonly ms: number;
  readonly kind: "perigee" | "apogee";
  readonly km: number;
}

/** The moon's perigees and apogees from `from` up to `to`, in order. */
export function apsides(from: number, to: number): Apsis[] {
  const out = wasm.call(15, [from, to]);
  return out !== NO_WASM ? (out as Apsis[]) : apsidesTs(from, to);
}

export function apsidesTs(from: number, to: number): Apsis[] {
  const out: Apsis[] = [];
  const step = 6 * 3_600_000;
  const km = (ms: number): number => moonPositionTs(ms).km;
  // the rate of change of the distance, which is zero at an apsis
  const rate = (ms: number): number => km(ms + 600_000) - km(ms - 600_000);
  let prev = rate(from);
  for (let t = from; t < to; t += step) {
    const end = Math.min(to, t + step);
    const next = rate(end);
    if (prev < 0 && next >= 0) {
      const ms = bisect(rate, t, end);
      out.push({ ms, kind: "perigee", km: km(ms) });
    } else if (prev > 0 && next <= 0) {
      const ms = bisect((x) => -rate(x), t, end);
      out.push({ ms, kind: "apogee", km: km(ms) });
    }
    prev = next;
  }
  return out;
}

export interface Passage {
  /** the instants it rises and sets within the span, null when it does neither (up or down throughout, or only one of them falls in it) */
  readonly rise: number | null;
  readonly set: number | null;
  /** when it stands highest within the span, and how high */
  readonly transit: number;
  readonly transitAltitude: number;
  /** its bearings where it rises and sets, degrees clockwise from north */
  readonly riseAzimuth: number | null;
  readonly setAzimuth: number | null;
}

/** The altitude a body's centre has when its upper edge shows on a sea horizon: the sun's, and the moon's on average. */
export const SUN_HORIZON = -0.833;
export const MOON_HORIZON = 0.125;

/**
 * A body's first rising and setting and its highest stand in the `hours` after `from` at a place.
 * `sky` gives its place in the sky at an instant; `horizon` is the altitude of its centre that
 * counts as on the horizon. The generic form takes any callback, so it stays in TypeScript; the
 * sun's and the moon's are sunPassage and moonPassage, which the module runs.
 */
export function passage(sky: (ms: number) => SkyPlace, from: number, hours: number, horizon: number): Passage {
  const step = 600_000;
  const to = from + hours * 3_600_000;
  let rise: number | null = null;
  let set: number | null = null;
  let transit = from;
  let best = -Infinity;
  let prev = sky(from).altitude - horizon;
  if (prev + horizon > best) best = prev + horizon;
  for (let t = from; t < to; t += step) {
    const end = Math.min(to, t + step);
    const next = sky(end).altitude - horizon;
    if (rise === null && prev < 0 && next >= 0) rise = bisect((ms) => sky(ms).altitude - horizon, t, end);
    if (set === null && prev >= 0 && next < 0) set = bisect((ms) => horizon - sky(ms).altitude, t, end);
    if (next + horizon > best) {
      best = next + horizon;
      transit = end;
    }
    prev = next;
  }
  // the highest stand to a few seconds: where the altitude stops rising, around the best sample
  const lo = Math.max(from, transit - step);
  const hi = Math.min(to, transit + step);
  const slope = (ms: number): number => sky(ms + 30_000).altitude - sky(ms - 30_000).altitude;
  if (slope(lo) > 0 && slope(hi) < 0) transit = bisect((ms) => -slope(ms), lo, hi);
  return {
    rise,
    set,
    transit,
    transitAltitude: sky(transit).altitude,
    riseAzimuth: rise === null ? null : sky(rise).azimuth,
    setAzimuth: set === null ? null : sky(set).azimuth,
  };
}

/** The sun's rising, setting and highest stand in the 24 hours after `from` at a place. */
export function sunPassage(from: number, latitude: number, longitude: number, horizon = SUN_HORIZON): Passage {
  const out = wasm.call(16, [from, latitude, longitude, horizon]);
  return out !== NO_WASM ? (out as Passage) : sunPassageTs(from, latitude, longitude, horizon);
}

export function sunPassageTs(from: number, latitude: number, longitude: number, horizon = SUN_HORIZON): Passage {
  return passage((ms) => sunSkyTs(ms, latitude, longitude), from, 24, horizon);
}

/** The moon's rising, setting and highest stand in the `hours` after `from` at a place (it rises about 50 minutes later each day, so some days have no rising or no setting). */
export function moonPassage(from: number, latitude: number, longitude: number, hours = 24): Passage {
  const out = wasm.call(17, [from, latitude, longitude, hours]);
  return out !== NO_WASM ? (out as Passage) : moonPassageTs(from, latitude, longitude, hours);
}

export function moonPassageTs(from: number, latitude: number, longitude: number, hours = 24): Passage {
  return passage((ms) => moonSkyTs(ms, latitude, longitude), from, hours, MOON_HORIZON);
}

export interface SunDay {
  /** the sun's declination at local noon */
  readonly declination: number;
  /** the equation of time at local noon, minutes */
  readonly equationOfTime: number;
  /** the clock time the sun is due south or north (highest), hours */
  readonly noon: number;
  /** the sun's altitude then */
  readonly noonAltitude: number;
  /** the clock hours the sun's centre crosses `altitude` going up and coming down; null when it stays above ("up") or below ("down") all day */
  crossing(altitude: number): { readonly rise: number; readonly set: number } | "up" | "down";
}

/** The crossing of a day's sun (SunDay.crossing), kept in TypeScript: it is a few trig calls on the day's numbers. */
function crossingOf(declination: number, latitude: number, noon: number): SunDay["crossing"] {
  return (altitude) => {
    const c = (sin(altitude) - sin(latitude) * sin(declination)) / (cos(latitude) * cos(declination));
    if (c <= -1) return "up";
    if (c >= 1) return "down";
    const half = Math.acos(c) / RAD / 15;
    return { rise: noon - half, set: noon + half };
  };
}

/**
 * A day's sun at a place by the clock of a time zone `zone` hours ahead of UTC: from the sun's
 * declination and the equation of time at that day's noon, which holds to a minute or so.
 */
export function sunDay(year: number, month: number, day: number, latitude: number, longitude: number, zone: number): SunDay {
  const out = wasm.call(18, [year, month, day, latitude, longitude, zone]);
  if (out === NO_WASM) return sunDayTs(year, month, day, latitude, longitude, zone);
  const d = out as Omit<SunDay, "crossing">;
  return { ...d, crossing: crossingOf(d.declination, latitude, d.noon) };
}

export function sunDayTs(year: number, month: number, day: number, latitude: number, longitude: number, zone: number): SunDay {
  const noonUtc = utcTs(year, month, day, 12 - zone);
  const { dec } = sunPositionTs(noonUtc);
  const eot = equationOfTimeTs(noonUtc);
  const noon = 12 - eot / 60 - (longitude - zone * 15) / 15;
  return {
    declination: dec,
    equationOfTime: eot,
    noon,
    noonAltitude: 90 - Math.abs(latitude - dec),
    crossing: crossingOf(dec, latitude, noon),
  };
}

/**
 * The sun's altitude and azimuth at a place from its declination and the solar time (12 at its
 * highest), as the Heliodon and Sun Study place it: for diagrams drawn in solar time.
 */
export function solarSky(declination: number, solarHour: number, latitude: number): SkyPlace {
  const out = wasm.call(19, [declination, solarHour, latitude]);
  return out !== NO_WASM ? (out as SkyPlace) : solarSkyTs(declination, solarHour, latitude);
}

export function solarSkyTs(declination: number, solarHour: number, latitude: number): SkyPlace {
  const ha = 15 * (solarHour - 12);
  const altitude = asin(sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(ha));
  const azimuth = revTs(atan2(-sin(ha) * cos(declination), sin(declination) * cos(latitude) - cos(declination) * sin(latitude) * cos(ha)));
  return { altitude, azimuth, hourAngle: ha };
}

/** The days in a month of a year. */
export function daysInMonth(year: number, month: number): number {
  const out = wasm.call(12, [year, month]);
  return out !== NO_WASM ? (out as number) : daysInMonthTs(year, month);
}

export function daysInMonthTs(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The day of the year, 1 for 1 January. */
export function dayOfYear(year: number, month: number, day: number): number {
  const out = wasm.call(11, [year, month, day]);
  return out !== NO_WASM ? (out as number) : dayOfYearTs(year, month, day);
}

export function dayOfYearTs(year: number, month: number, day: number): number {
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / DAY_MS) + 1;
}

/** The instants of a year's two equinoxes and two solstices, in order from March. */
export function seasons(year: number): { readonly march: number; readonly june: number; readonly september: number; readonly december: number } {
  const out = wasm.call(13, [year]);
  return out !== NO_WASM ? (out as { march: number; june: number; september: number; december: number }) : seasonsTs(year);
}

export function seasonsTs(year: number): { readonly march: number; readonly june: number; readonly september: number; readonly december: number } {
  const at = (target: number, month: number): number => {
    const from = utcTs(year, month, 10);
    return bisect((ms) => wrap180Ts(sunPositionTs(ms).lon - target), from, from + 20 * DAY_MS);
  };
  return { march: at(0, 3), june: at(90, 6), september: at(180, 9), december: at(270, 12) };
}
