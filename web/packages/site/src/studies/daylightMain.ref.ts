// Check-only: main's daylight.ts geometry (the windows, the rows with the year's ends, the chart's plot and the ring's polar
// mapping, the band outlines, the noon and sunrise and sunset lines, the day lengths) as build() computed them, frozen here so
// daylightWasm.check.ts can compare the routed geometry with the code as it was before the module. Nothing in the editor
// imports this.

import type { Pt } from "@rodeo.build/vwx";
import { polar, pt } from "../draw.ts";
import { plot } from "../kit.ts";
import type { SunCrossing, SunRow } from "../daylight.ts";

export interface DaylightMain {
  readonly lens: readonly number[];
  readonly maxLen: number;
  readonly minLen: number;
  readonly noon: readonly Pt[];
  readonly lower: readonly Pt[];
  readonly upper: readonly Pt[];
  readonly bands: readonly (readonly Pt[])[];
}

const clampH = (h: number): number => Math.max(0, Math.min(24, h));

function windowAtMain(c: SunCrossing, noon: number, shift: number): { lo: number; hi: number } {
  if (c === "up") return { lo: 0, hi: 24 };
  if (c === "down") {
    const n = clampH(noon + shift);
    return { lo: n, hi: n };
  }
  const a = clampH(c.rise + shift);
  const b = clampH(c.set + shift);
  return { lo: Math.min(a, b), hi: Math.max(a, b) };
}

function lengthOfMain(c: SunCrossing): number {
  return c === "up" ? 24 : c === "down" ? 0 : c.set - c.rise;
}

function sampledMain(n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i += 2) out.push(i);
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}

export function daylightMain(ring: boolean, size: number, sun: readonly SunRow[], shifts: readonly number[]): DaylightMain {
  const n = sun.length;
  const last = sun[0]!.crossings.length - 1;
  const W = size;
  const H = W * 0.6;
  const p = plot(0, 0, W, H, 0, n, 0, 24);
  const chartAt = (x: number, h: number): Pt => pt(p.x(x), p.y(h));
  const c = pt(0, 0);
  const R = W / 2;
  const rIn = 0.28 * R;
  const radius = (h: number): number => rIn + (clampH(h) / 24) * (R - rIn);
  const angle = (x: number): number => 90 - (x / n) * 360;
  const ringAt = (x: number, h: number): Pt => polar(c, radius(h), angle(x));
  const at = ring ? ringAt : chartAt;

  const rows = sampledMain(n).map((i) => {
    const s = sun[i]!;
    const shift = shifts[i]!;
    return { x: i + 0.5, windows: s.crossings.map((cr) => windowAtMain(cr, s.noon, shift)), noon: clampH(s.noon + shift) };
  });
  const ext = [{ ...rows[0]!, x: 0 }, ...rows, { ...rows[rows.length - 1]!, x: n }];
  const bandPointsMain = (k: number): Pt[] => [...ext.map((r) => at(r.x, r.windows[k]!.lo)), ...[...ext].reverse().map((r) => at(r.x, r.windows[k]!.hi))];
  const lens: number[] = [];
  for (let i = 0; i < n; i++) lens.push(lengthOfMain(sun[i]!.crossings[last]!));
  const bands: Pt[][] = [];
  for (let k = 0; k < sun[0]!.crossings.length; k++) bands.push(bandPointsMain(k));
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
