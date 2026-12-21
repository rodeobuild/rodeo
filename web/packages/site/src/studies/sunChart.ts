// The Sun Chart's own geometry, moved from kinds/sunChart.ts: each sun track put on the chart (the sun's altitude and bearing at a
// list of declinations and solar hours), cut into runs where it passes the chart's sides, the highest point of each track (where
// an hour is named), and the skyline's polygon. chartFrame routes it to site.wasm (module 46, op 4601, ../../rust/src/sun_chart.rs),
// one call a frame; chartFrameTs is its TypeScript body, which the module answers to the bit. The axes, the words, the sun at a
// clock time and the legend stay in the kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { rev, solarSky, wrap180 } from "@rodeo.build/astro/astro";
import { pt } from "../draw.ts";
import { wasm } from "../wasm.ts";

/** A sun track's (declination, solar hour) pairs, in the order the track is drawn. */
export type TrackPairs = readonly (readonly [number, number])[];

/** A skyline point: its bearing (already in the sorted order the chart draws) and its altitude. */
export interface SkylineBlock {
  readonly bearing: number;
  readonly altitude: number;
}

export interface ChartFrameInput {
  readonly latitude: number;
  readonly width: number;
  readonly height: number;
  readonly tracks: readonly TrackPairs[];
  /** the skyline, sorted by bearing, or null when it has fewer than two points */
  readonly skyline: readonly SkylineBlock[] | null;
}

/** One track on the chart: its highest point (null when the sun never rises above the horizon along it) and its runs. */
export interface ChartTrack {
  readonly top: { readonly altitude: number; readonly point: Pt } | null;
  readonly runs: Pt[][];
}

export interface ChartFrame {
  readonly tracks: ChartTrack[];
  /** the skyline's polygon (its closing corners on the base included), or null */
  readonly skyline: Pt[] | null;
}

/** acrossRange and acrossAt, as kinds/sunChart.ts gives them. */
function acrossRangeOf(latitude: number): { min: number; max: number } {
  return latitude >= 0 ? { min: 0, max: 360 } : { min: -180, max: 180 };
}
function acrossOf(azimuth: number, latitude: number): number {
  return latitude >= 0 ? rev(azimuth) : wrap180(azimuth);
}

/** skylineAt: the altitude of a skyline at a bearing, straight lines between its points in bearing order, 0 outside its ends. */
function skylineAt(bearing: number, blocks: readonly SkylineBlock[]): number {
  if (blocks.length === 0) return 0;
  const b = rev(bearing);
  if (b < blocks[0]!.bearing || b > blocks[blocks.length - 1]!.bearing) return 0;
  for (let i = 0; i < blocks.length - 1; i++) {
    const a = blocks[i]!;
    const c = blocks[i + 1]!;
    if (b >= a.bearing && b <= c.bearing) {
      const t = c.bearing === a.bearing ? 0 : (b - a.bearing) / (c.bearing - a.bearing);
      return a.altitude + (c.altitude - a.altitude) * t;
    }
  }
  return blocks[blocks.length - 1]!.altitude;
}

/** The TypeScript body: the same values as the module's answer. */
export function chartFrameTs(s: ChartFrameInput): ChartFrame {
  const { min, max } = acrossRangeOf(s.latitude);
  const p = { x: (v: number): number => 0 + ((v - min) / (max - min)) * (s.width - 0), y: (v: number): number => 0 + ((v - 0) / (90 - 0)) * (s.height - 0) };
  const jump = (max - min) / 2;
  const tracks: ChartTrack[] = s.tracks.map((pairs) => {
    const track: { altitude: number; azimuth: number }[] = [];
    for (const [dec, hour] of pairs) {
      const sky = solarSky(dec, hour, s.latitude);
      if (sky.altitude >= 0) track.push({ altitude: sky.altitude, azimuth: sky.azimuth });
    }
    let top: { altitude: number; azimuth: number } | null = null;
    for (const q of track) if (!top || q.altitude > top.altitude) top = q;
    const runs: Pt[][] = [];
    let run: Pt[] = [];
    let last: number | null = null;
    for (const q of track) {
      const x = acrossOf(q.azimuth, s.latitude);
      if (last !== null && Math.abs(x - last) > jump) {
        if (run.length > 1) runs.push(run);
        run = [];
      }
      run.push(pt(p.x(x), p.y(q.altitude)));
      last = x;
    }
    if (run.length > 1) runs.push(run);
    return { top: top === null ? null : { altitude: top.altitude, point: pt(p.x(acrossOf(top.azimuth, s.latitude)), p.y(top.altitude)) }, runs };
  });

  let skyline: Pt[] | null = null;
  if (s.skyline !== null && s.skyline.length >= 2) {
    const blocks = s.skyline;
    const xs = [...new Set([...Array.from({ length: Math.floor((max - min) / 2) + 1 }, (_, k) => min + 2 * k), max, ...blocks.map((b) => acrossOf(b.bearing, s.latitude))])].sort((a, b) => a - b);
    const top = xs.map((x) => pt(p.x(x), p.y(skylineAt(s.latitude >= 0 ? x : rev(x), blocks))));
    skyline = [pt(p.x(xs[0]!), 0), ...top, pt(p.x(xs[xs.length - 1]!), 0)];
  }
  return { tracks, skyline };
}

/** The chart's geometry: site.wasm's answer (module 46, op 4601), or chartFrameTs when the module is not in. */
export function chartFrame(s: ChartFrameInput): ChartFrame {
  const parts: number[] = [s.latitude, s.width, s.height, s.tracks.length];
  for (const pairs of s.tracks) {
    parts.push(pairs.length);
    for (const [dec, hour] of pairs) parts.push(dec, hour);
  }
  const blocks = s.skyline !== null && s.skyline.length >= 2 ? s.skyline : [];
  parts.push(blocks.length);
  for (const b of blocks) parts.push(b.bearing, b.altitude);
  const out = wasm.call(4601, [Float64Array.from(parts)]);
  if (out === NO_WASM) return chartFrameTs(s);
  return decodeChart(out as Float64Array, s.tracks.length, s.skyline !== null && s.skyline.length >= 2);
}

/** The module's answer, decoded (see sun_chart.rs for the layout). */
export function decodeChart(f: Float64Array, nTracks: number, hasSkyline: boolean): ChartFrame {
  let at = 0;
  const tracks: ChartTrack[] = [];
  for (let t = 0; t < nTracks; t++) {
    const on = f[at++] === 1;
    const altitude = f[at++]!;
    const x = f[at++]!;
    const y = f[at++]!;
    const runCount = f[at++]!;
    const runs: Pt[][] = [];
    for (let r = 0; r < runCount; r++) {
      const count = f[at++]!;
      const run: Pt[] = [];
      for (let i = 0; i < count; i++) {
        run.push(pt(f[at]!, f[at + 1]!));
        at += 2;
      }
      runs.push(run);
    }
    tracks.push({ top: on ? { altitude, point: pt(x, y) } : null, runs });
  }
  let skyline: Pt[] | null = null;
  const count = f[at++]!;
  if (hasSkyline && count > 0) {
    skyline = [];
    for (let i = 0; i < count; i++) {
      skyline.push(pt(f[at]!, f[at + 1]!));
      at += 2;
    }
  }
  return { tracks, skyline };
}
