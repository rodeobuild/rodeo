// The Moon Path's nights and tracks, moved from kinds/moonPath.ts: the moon's track over a night from a local noon,
// the sun's track of a day, and the moon's sky at a list of instants. Each routes to site.wasm (module 26, ops 2601
// to 2603, ../rust/src/moon_path.rs), one call a diagram; each keeps its TypeScript body (…Ts), which the module
// answers to the bit. The track's sweep is the same in both: ten-minute samples, each horizon crossing bisected 30 times.

import { moonPassageTs, moonPhaseMany, moonPhaseTs, moonSkyTs, sunSkyTs, type MoonPhase, type SkyPlace } from "@rodeo.build/astro/astro";
import { NO_WASM } from "@rodeo.build/format";
import { instant, localParts } from "./kit.ts";
import { wasm } from "./wasm.ts";

const DAY_MS = 86_400_000;
/** the track is sampled every ten minutes; each crossing of the horizon is found to the second */
const STEP_MS = 600_000;
/** the sun this far below the horizon, or further, makes the sky dark */
const DARK_BELOW = -6;

/** One sample of a track: its instant, its place in the sky, and whether the sky is dark then. */
export interface TrackPoint {
  readonly ms: number;
  readonly altitude: number;
  readonly azimuth: number;
  readonly dark: boolean;
}

/** A stretch of a track above the horizon. `rise` and `set` say it begins at a rising and ends at a setting inside the span (not at its edge). */
export interface TrackRun {
  readonly points: readonly TrackPoint[];
  readonly rise: boolean;
  readonly set: boolean;
}

/** A night: the 24 hours from a local noon, the moon's track over it, and its highest point with the phase then. */
export interface MoonNight {
  readonly noon: number;
  readonly runs: readonly TrackRun[];
  readonly transit: TrackPoint;
  readonly phase: MoonPhase;
}

/** The moon's altitude and azimuth at an instant, and the sun's altitude then (the moon's hour marks need both). */
export interface MoonSkyAt {
  readonly altitude: number;
  readonly azimuth: number;
  readonly sunAltitude: number;
}

/** The instant between `a` and `b` where the body's altitude crosses the horizon (to a fraction of a second). */
function crossing(sky: (ms: number) => SkyPlace, a: number, b: number): number {
  const below = sky(a).altitude < 0;
  let lo = a;
  let hi = b;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if ((sky(m).altitude < 0) === below) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** The runs of a body above the horizon from `from` to `to`, with the exact instants they rise and set. */
export function sweepTs(sky: (ms: number) => SkyPlace, dark: (ms: number) => boolean, from: number, to: number): TrackRun[] {
  const at = (ms: number): TrackPoint => {
    const s = sky(ms);
    return { ms, altitude: s.altitude, azimuth: s.azimuth, dark: dark(ms) };
  };
  const runs: TrackRun[] = [];
  let run: TrackPoint[] | null = sky(from).altitude >= 0 ? [at(from)] : null;
  let rise = false;
  let up = run !== null;
  for (let t0 = from; t0 < to; ) {
    const t1 = Math.min(to, t0 + STEP_MS);
    const upNow = sky(t1).altitude >= 0;
    if (upNow !== up) {
      const tc = crossing(sky, t0, t1);
      if (upNow) {
        run = [at(tc)];
        rise = true;
      } else if (run) {
        run.push(at(tc));
        runs.push({ points: run, rise, set: true });
        run = null;
        rise = false;
      }
    }
    if (upNow && run) run.push(at(t1));
    up = upNow;
    t0 = t1;
  }
  if (run) runs.push({ points: run, rise, set: false });
  return runs;
}

interface Piece {
  readonly dark: boolean;
  readonly points: readonly TrackPoint[];
}

/** A run cut where the sky changes between dark and light; the cut points belong to both pieces. */
export function pieces(points: readonly TrackPoint[]): Piece[] {
  const out: Piece[] = [];
  let cur: TrackPoint[] = [points[0]!];
  let flag = points[0]!.dark;
  for (const p of points.slice(1)) {
    cur.push(p);
    if (p.dark !== flag) {
      out.push({ dark: flag, points: cur });
      cur = [p];
      flag = p.dark;
    }
  }
  out.push({ dark: flag, points: cur });
  return out.filter((q) => q.points.length > 1);
}

/** The local noon at or before an instant, by a clock `zone` hours ahead of UTC. */
export function noonBefore(ms: number, zone: number): number {
  const noon = instant(localParts(ms, zone), 12, zone);
  return noon > ms ? noon - DAY_MS : noon;
}

/** One night in TypeScript: the reference the module answers to (moonNights). */
export function moonNightTs(noon: number, latitude: number, longitude: number): MoonNight {
  const pass = moonPassageTs(noon, latitude, longitude);
  const sun = (ms: number): SkyPlace => sunSkyTs(ms, latitude, longitude);
  const runs = sweepTs((ms) => moonSkyTs(ms, latitude, longitude), (ms) => sun(ms).altitude < DARK_BELOW, noon, noon + DAY_MS);
  const at = pass.transit;
  return {
    noon,
    runs,
    transit: { ms: at, altitude: pass.transitAltitude, azimuth: moonSkyTs(at, latitude, longitude).azimuth, dark: sun(at).altitude < DARK_BELOW },
    phase: moonPhaseTs(at),
  };
}

/** The nights from the local noons given, in TypeScript. */
export function moonNightsTs(latitude: number, longitude: number, noons: readonly number[]): MoonNight[] {
  return noons.map((noon) => moonNightTs(noon, latitude, longitude));
}

/**
 * The moon's nights from the noons given, in one call (module 26, op 2601). The phases come from astro's moonPhaseMany
 * (one call more), so the answer is the same MoonNight the TypeScript builds.
 */
export function moonNights(latitude: number, longitude: number, noons: readonly number[]): MoonNight[] {
  const out = wasm.call(2601, [latitude, longitude, Float64Array.from(noons)]);
  if (out === NO_WASM) return moonNightsTs(latitude, longitude, noons);
  const bodies = decodeNights(out as Float64Array, noons);
  const phases = moonPhaseMany(bodies.map((b) => b.transit.ms));
  return bodies.map((b, i) => ({ ...b, phase: phases[i]! }));
}

/** The nights of the module's answer (without their phases, which the caller adds). */
export function decodeNights(f: Float64Array, noons: readonly number[]): Omit<MoonNight, "phase">[] {
  const out: Omit<MoonNight, "phase">[] = [];
  let at = 0;
  for (const noon of noons) {
    const transit: TrackPoint = { ms: f[at]!, altitude: f[at + 1]!, azimuth: f[at + 2]!, dark: f[at + 3] === 1 };
    at += 4;
    const read = readRuns(f, at);
    at = read.next;
    out.push({ noon, runs: read.runs, transit });
  }
  return out;
}

/** The runs of a sun track as the module answers them (op 2602). */
export function decodeRuns(f: Float64Array): TrackRun[] {
  return readRuns(f, 0).runs;
}

/** Runs read from the module's numbers at `at`: their count, then each run's rise, set, point count and points. */
function readRuns(f: Float64Array, at: number): { runs: TrackRun[]; next: number } {
  const count = f[at]!;
  at++;
  const runs: TrackRun[] = [];
  for (let r = 0; r < count; r++) {
    const rise = f[at] === 1;
    const set = f[at + 1] === 1;
    const n = f[at + 2]!;
    at += 3;
    const points: TrackPoint[] = [];
    for (let i = 0; i < n; i++) {
      points.push({ ms: f[at]!, altitude: f[at + 1]!, azimuth: f[at + 2]!, dark: f[at + 3] === 1 });
      at += 4;
    }
    runs.push({ points, rise, set });
  }
  return { runs, next: at };
}

/** The sun's track between two instants, in TypeScript: the reference the module answers to (sunTrack). */
export function sunTrackTs(latitude: number, longitude: number, from: number, to: number): TrackRun[] {
  return sweepTs((ms) => sunSkyTs(ms, latitude, longitude), () => false, from, to);
}

/** The sun's track between two instants, in one call (module 26, op 2602). */
export function sunTrack(latitude: number, longitude: number, from: number, to: number): TrackRun[] {
  const out = wasm.call(2602, [latitude, longitude, from, to]);
  if (out === NO_WASM) return sunTrackTs(latitude, longitude, from, to);
  return decodeRuns(out as Float64Array);
}

/** The moon's sky and the sun's altitude at each instant, in TypeScript: the reference the module answers to. */
export function moonSkyManyTs(latitude: number, longitude: number, instants: readonly number[]): MoonSkyAt[] {
  return instants.map((ms) => {
    const m = moonSkyTs(ms, latitude, longitude);
    return { altitude: m.altitude, azimuth: m.azimuth, sunAltitude: sunSkyTs(ms, latitude, longitude).altitude };
  });
}

/** The moon's sky and the sun's altitude at each instant, in one call (module 26, op 2603). */
export function moonSkyMany(latitude: number, longitude: number, instants: readonly number[]): MoonSkyAt[] {
  const out = wasm.call(2603, [latitude, longitude, Float64Array.from(instants)]);
  if (out === NO_WASM) return moonSkyManyTs(latitude, longitude, instants);
  const f = out as Float64Array;
  const rows: MoonSkyAt[] = [];
  for (let i = 0; i < instants.length; i++) rows.push({ altitude: f[3 * i]!, azimuth: f[3 * i + 1]!, sunAltitude: f[3 * i + 2]! });
  return rows;
}
