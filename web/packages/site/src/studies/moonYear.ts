// The Moon Year's own geometry, moved from kinds/moonYear.ts: the sun's noon curve and its wash, the full moons' tops on the upper
// chart, the marked date's x, the distance curve on the lower chart with its apsides, the full moons and the supermoons' name
// anchors on it, the new moons' x along the base, and the month names' x. yearFrame routes it to site.wasm (module 49, op 4901,
// ../../rust/src/moon_year.rs), one call a frame; yearFrameTs is its TypeScript body, which the module answers to the bit. The
// astro values come in as numbers; the label placement (which needs text widths), the axes, the discs and the words stay in the kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "../draw.ts";
import { fastKept } from "../wasm.ts";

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
/** The input's numbers, written in order into one kept array (grown when a year has more): no array is made per call. */
let yearIn = new Float64Array(4096);
let yearN = 0;
function putYear(v: number): void {
  if (yearN === yearIn.length) {
    const grown = new Float64Array(yearN * 2);
    grown.set(yearIn);
    yearIn = grown;
  }
  yearIn[yearN++] = v;
}

export function yearFrame(s: YearInput): YearFrame {
  yearN = 0;
  putYear(s.w);
  putYear(s.h);
  putYear(s.lowTop);
  putYear(s.lowBottom);
  putYear(s.start);
  putYear(s.end);
  putYear((s.end - s.start) / DAY_MS);
  putYear(s.mark);
  putYear(s.distance ? 1 : 0);
  putYear(s.small);
  putYear(s.sun.length);
  for (const q of s.sun) {
    putYear(q.ms);
    putYear(q.altitude);
  }
  putYear(s.fulls.length);
  for (const f of s.fulls) {
    putYear(f.ms);
    putYear(f.altitude);
    putYear(f.km);
  }
  putYear(s.dists.length);
  for (const d of s.dists) {
    putYear(d.ms);
    putYear(d.km);
  }
  putYear(s.aps.length);
  for (const a of s.aps) {
    putYear(a.ms);
    putYear(a.km);
  }
  putYear(s.news.length);
  for (const n of s.news) putYear(n);
  for (const m of s.months) putYear(m);
  const out = fastKept(4901, yearIn.subarray(0, yearN));
  if (out === NO_WASM) return yearFrameTs(s);
  return decodeYear(out, s);
}

/** The module's answer, decoded (see moon_year.rs for the layout): read by index, in the module's order. */
export function decodeYear(f: Float64Array, s: YearInput): YearFrame {
  void s;
  let at = 0;
  const nSun = f[at++]!;
  const sunCurve: Pt[] = [];
  for (let i = 0; i < nSun; i++, at += 2) sunCurve.push(pt(f[at]!, f[at + 1]!));
  const nTops = f[at++]!;
  const tops: Pt[] = [];
  for (let i = 0; i < nTops; i++, at += 2) tops.push(pt(f[at]!, f[at + 1]!));
  const markX = f[at++]!;
  const nDist = f[at++]!;
  const distanceCurve: Pt[] = [];
  for (let i = 0; i < nDist; i++, at += 2) distanceCurve.push(pt(f[at]!, f[at + 1]!));
  const nAps = f[at++]!;
  const apsides: Pt[] = [];
  for (let i = 0; i < nAps; i++, at += 2) apsides.push(pt(f[at]!, f[at + 1]!));
  const nFull = f[at++]!;
  const fullsLow: { at: Pt; supermoon: boolean; nameY: number }[] = [];
  for (let i = 0; i < nFull; i++, at += 4) fullsLow.push({ at: pt(f[at]!, f[at + 1]!), supermoon: f[at + 2] === 1, nameY: f[at + 3]! });
  const nNew = f[at++]!;
  const newX: number[] = [];
  for (let i = 0; i < nNew; i++) newX.push(f[at++]!);
  const monthX: number[] = [];
  for (let i = 0; i < 12; i++) monthX.push(f[at++]!);
  return { sunCurve, tops, markX, distanceCurve, apsides, fullsLow, newX, monthX };
}
