// The daylight study's geometry, moved from kinds/daylight.ts: each sampled day's window of sun above each altitude, the
// chart's and the ring's band outlines, the chart's noon, sunrise and sunset lines, and the year's day lengths with the
// longest and shortest. daylightFrame routes to site.wasm (module 35, op 3501, ../../rust/src/daylight_frame.rs), one call a
// frame; daylightFrameTs is its TypeScript body, which the module answers to the bit. The sun's crossings (sunRows) come in
// as data; the axes, labels, pens and the notes' words stay in the editor's kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt, polar } from "../draw.ts";
import { wasm } from "../wasm.ts";
import type { SunCrossing, SunRow } from "../daylight.ts";

/** A clock hour kept within the day. */
export const clampH = (h: number): number => Math.max(0, Math.min(24, h));

/** The chart's plot of a daylight chart `size` wide: its height is 0.6 of its width; x is the day, y the clock hour. */
export function chartPoint(size: number, n: number, x: number, h: number): Pt {
  const H = size * 0.6;
  return pt(0 + ((x - 0) / (n - 0)) * (size - 0), 0 + ((h - 0) / (24 - 0)) * (H - 0));
}

/** The ring's radius for an hour: the inner circle (0.28 of the outer) out to the outer, a ring of `size` across. */
export function ringRadius(size: number, h: number): number {
  const R = size / 2;
  const rIn = 0.28 * R;
  return rIn + (clampH(h) / 24) * (R - rIn);
}

/** The ring's angle for a day of the year of `n` days: 1 January at the top, turning clockwise. */
export function ringAngle(n: number, x: number): number {
  return 90 - (x / n) * 360;
}

/** The ring's point for a day and an hour (on the centre 0, 0). */
export function ringPoint(size: number, n: number, x: number, h: number): Pt {
  return polar(pt(0, 0), ringRadius(size, h), ringAngle(n, x));
}

/** The frame's inputs: the ring form or the chart, the size, the sun of each day of the year, and each day's summer-time shift (1 or 0). */
export interface DaylightInput {
  readonly ring: boolean;
  readonly size: number;
  /** one row per day of the year, in order: its noon and where it crosses each altitude asked for */
  readonly sun: readonly SunRow[];
  /** one per day of the year: 1 when summer time is on that day, else 0 */
  readonly shifts: readonly number[];
}

export interface DaylightFrame {
  /** the day lengths at the day altitude, the year's longest and shortest */
  readonly lens: readonly number[];
  readonly maxLen: number;
  readonly minLen: number;
  /** the chart's noon line, and its lower and upper lines at the day altitude; empty for the ring */
  readonly noon: readonly Pt[];
  readonly lower: readonly Pt[];
  readonly upper: readonly Pt[];
  /** each altitude's band outline, darkest first, in the form's own points */
  readonly bands: readonly (readonly Pt[])[];
}

type Window = { readonly lo: number; readonly hi: number };

/** The clock hours a day's sun is above an altitude (its crossing `c`, the day's noon, the shift): kept within the day. */
function windowAt(c: SunCrossing, noon: number, shift: number): Window {
  if (c === "up") return { lo: 0, hi: 24 };
  if (c === "down") {
    const n = clampH(noon + shift);
    return { lo: n, hi: n };
  }
  const a = clampH(c.rise + shift);
  const b = clampH(c.set + shift);
  return { lo: Math.min(a, b), hi: Math.max(a, b) };
}

/** The day lengths at an altitude: 24 when the sun stays up, 0 when it stays down. */
function lengthOf(c: SunCrossing): number {
  return c === "up" ? 24 : c === "down" ? 0 : c.set - c.rise;
}

/** The indexes of the days sampled: every second day, and the last. */
export function sampledDays(n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i += 2) out.push(i);
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}

/** The daylight geometry in TypeScript: the same values as the module's answer. */
export function daylightFrameTs(input: DaylightInput): DaylightFrame {
  const { ring, size, sun, shifts } = input;
  const n = sun.length;
  const last = sun[0]!.crossings.length - 1;
  const at = ring ? (x: number, h: number): Pt => ringPoint(size, n, x, h) : (x: number, h: number): Pt => chartPoint(size, n, x, h);
  const rows = sampledDays(n).map((i) => {
    const s = sun[i]!;
    const shift = shifts[i]!;
    return { x: i + 0.5, windows: s.crossings.map((c) => windowAt(c, s.noon, shift)), noon: clampH(s.noon + shift) };
  });
  const ext = [{ ...rows[0]!, x: 0 }, ...rows, { ...rows[rows.length - 1]!, x: n }];
  const lens = sun.map((s) => lengthOf(s.crossings[last]!));
  const bandPoints = (k: number): Pt[] => [...ext.map((r) => at(r.x, r.windows[k]!.lo)), ...[...ext].reverse().map((r) => at(r.x, r.windows[k]!.hi))];
  const bands = sun[0]!.crossings.map((_, k) => bandPoints(k));
  return {
    lens,
    maxLen: Math.max(...lens),
    minLen: Math.min(...lens),
    noon: ring ? [] : ext.map((r) => at(r.x, r.noon)),
    lower: ring ? [] : ext.map((r) => at(r.x, r.windows[last]!.lo)),
    upper: ring ? [] : ext.map((r) => at(r.x, r.windows[last]!.hi)),
    bands,
  };
}

/** The frame's geometry: site.wasm's answer (module 35, op 3501), or daylightFrameTs when the module is not in. */
export function daylightFrame(input: DaylightInput): DaylightFrame {
  const n = input.sun.length;
  const k = input.sun[0]!.crossings.length;
  const block = 2 + 3 * k;
  const flat = new Float64Array(4 + n * block);
  flat[0] = input.ring ? 1 : 0;
  flat[1] = input.size;
  flat[2] = n;
  flat[3] = k;
  input.sun.forEach((s, i) => {
    const b = 4 + i * block;
    flat[b] = s.noon;
    flat[b + 1] = input.shifts[i]!;
    s.crossings.forEach((c, j) => {
      const q = b + 2 + 3 * j;
      if (c === "up") flat[q] = 0;
      else if (c === "down") flat[q] = 1;
      else {
        flat[q] = 2;
        flat[q + 1] = c.rise;
        flat[q + 2] = c.set;
      }
    });
  });
  const out = wasm.call(3501, [flat]);
  if (out === NO_WASM) return daylightFrameTs(input);
  return decodeDaylight(out as Float64Array, n, k, input.ring);
}

/** The module's answer, decoded (see daylight_frame.rs for the layout). */
export function decodeDaylight(f: Float64Array, n: number, k: number, ring: boolean): DaylightFrame {
  const e = f[0]!;
  const maxLen = f[1]!;
  const minLen = f[2]!;
  const lens = Array.from(f.subarray(3, 3 + n));
  let at = 3 + n;
  const points = (count: number): Pt[] => {
    const out: Pt[] = [];
    for (let j = 0; j < count; j++) {
      const x = f[at++]!;
      out.push(pt(x, f[at++]!));
    }
    return out;
  };
  let noon: Pt[] = [];
  let lower: Pt[] = [];
  let upper: Pt[] = [];
  if (!ring) {
    noon = points(e);
    lower = points(e);
    upper = points(e);
  }
  const bands: Pt[][] = [];
  for (let j = 0; j < k; j++) bands.push(points(2 * e));
  return { lens, maxLen, minLen, noon, lower, upper, bands };
}
