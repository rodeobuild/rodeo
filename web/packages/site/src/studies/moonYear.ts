// The Moon Year's own geometry, moved from kinds/moonYear.ts: the sun's noon curve and its wash, the full moons' tops on the upper
// chart, the marked date's x, the distance curve on the lower chart with its apsides, the full moons and the supermoons' name
// anchors on it, the new moons' x along the base, and the month names' x. yearFrame routes it to site.wasm (module 49, op 4901,
// ../../rust/src/moon_year.rs), one call a frame; yearFrameTs is its TypeScript body, which the module answers to the bit. The
// astro values come in as numbers; the label placement (which needs text widths), the axes, the discs and the words stay in the kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "../draw.ts";
import { wasm } from "../wasm.ts";

const DAY_MS = 86_400_000;

export interface YearInput {
  /** the upper chart's width and height, paper mm; the lower chart's top and bottom */
  readonly w: number;
  readonly h: number;
  readonly lowTop: number;
  readonly lowBottom: number;
  /** the year's first instant and last instant (ms), its length in days, the marked date's noon (ms) */
  readonly start: number;
  readonly end: number;
  readonly mark: number;
  readonly distance: boolean;
  readonly small: number;
  readonly sun: readonly { readonly ms: number; readonly altitude: number }[];
  readonly fulls: readonly { readonly ms: number; readonly altitude: number; readonly km: number }[];
  readonly dists: readonly { readonly ms: number; readonly km: number }[];
  readonly aps: readonly { readonly ms: number; readonly km: number }[];
  readonly news: readonly number[];
  /** the 13 month starts (ms): January 1st to January 1st of the next year */
  readonly months: readonly number[];
}

export interface YearFrame {
  readonly sunCurve: Pt[];
  readonly tops: Pt[];
  readonly markX: number;
  readonly distanceCurve: Pt[];
  readonly apsides: Pt[];
  readonly fullsLow: readonly { readonly at: Pt; readonly supermoon: boolean; readonly nameY: number }[];
  readonly newX: number[];
  readonly monthX: number[];
}

/** The TypeScript body: the same values as the module's answer, with the chart's plots written out as kit.ts's plot gives them. */
export function yearFrameTs(s: YearInput): YearFrame {
  const days = (s.end - s.start) / DAY_MS;
  const x = (ms: number): number => 0 + (((ms - s.start) / DAY_MS - 0) / (days - 0)) * (s.w - 0);
  const upY = (a: number): number => 0 + ((a - 0) / (90 - 0)) * (s.h - 0);
  const lowY = (km: number): number => s.lowBottom + ((km - 355_000) / (408_000 - 355_000)) * (s.lowTop - s.lowBottom);
  const sunCurve = s.sun.map((q, i) => pt(i === 0 ? 0 : i === s.sun.length - 1 ? s.w : (((q.ms - s.start) / DAY_MS) / days) * s.w, (q.altitude / 90) * s.h));
  const fullsLow = s.fulls.map((f) => {
    const at = pt(x(f.ms), lowY(f.km));
    return { at, supermoon: f.km < 361_000, nameY: at.y + 0.02 * s.w + s.small * 0.5 };
  });
  return {
    sunCurve,
    tops: s.fulls.map((f) => pt(x(f.ms), upY(f.altitude))),
    markX: x(s.mark),
    distanceCurve: s.distance ? s.dists.map((d) => pt(x(d.ms), lowY(d.km))) : [],
    apsides: s.aps.map((a) => pt(x(a.ms), lowY(a.km))),
    fullsLow,
    newX: s.news.map(x),
    monthX: Array.from({ length: 12 }, (_, m) => x((s.months[m]! + s.months[m + 1]!) / 2)),
  };
}

/** The year's geometry: site.wasm's answer (module 49, op 4901), or yearFrameTs when the module is not in. */
export function yearFrame(s: YearInput): YearFrame {
  const flat: number[] = [s.w, s.h, s.lowTop, s.lowBottom, s.start, s.end, (s.end - s.start) / DAY_MS, s.mark, s.distance ? 1 : 0, s.small];
  flat.push(s.sun.length);
  for (const q of s.sun) flat.push(q.ms, q.altitude);
  flat.push(s.fulls.length);
  for (const f of s.fulls) flat.push(f.ms, f.altitude, f.km);
  flat.push(s.dists.length);
  for (const d of s.dists) flat.push(d.ms, d.km);
  flat.push(s.aps.length);
  for (const a of s.aps) flat.push(a.ms, a.km);
  flat.push(s.news.length, ...s.news);
  flat.push(...s.months);
  const out = wasm.call(4901, [Float64Array.from(flat)]);
  if (out === NO_WASM) return yearFrameTs(s);
  return decodeYear(out as Float64Array, s);
}

/** The module's answer, decoded (see moon_year.rs for the layout). */
export function decodeYear(f: Float64Array, s: YearInput): YearFrame {
  let at = 0;
  const next = (): number => f[at++]!;
  const point = (): Pt => {
    const x = next();
    return pt(x, next());
  };
  const sunCurve: Pt[] = [];
  const nSun = next();
  for (let i = 0; i < nSun; i++) sunCurve.push(point());
  const tops: Pt[] = [];
  const nTops = next();
  for (let i = 0; i < nTops; i++) tops.push(point());
  const markX = next();
  const distanceCurve: Pt[] = [];
  const nDist = next();
  for (let i = 0; i < nDist; i++) distanceCurve.push(point());
  const apsides: Pt[] = [];
  const nAps = next();
  for (let i = 0; i < nAps; i++) apsides.push(point());
  const fullsLow: { at: Pt; supermoon: boolean; nameY: number }[] = [];
  const nFull = next();
  for (let i = 0; i < nFull; i++) {
    const x = next();
    const y = next();
    const supermoon = next() === 1;
    const nameY = next();
    fullsLow.push({ at: pt(x, y), supermoon, nameY });
  }
  const newX: number[] = [];
  const nNew = next();
  for (let i = 0; i < nNew; i++) newX.push(next());
  const monthX: number[] = [];
  for (let i = 0; i < 12; i++) monthX.push(next());
  void s;
  return { sunCurve, tops, markX, distanceCurve, apsides, fullsLow, newX, monthX };
}
