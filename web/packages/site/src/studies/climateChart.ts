// The climate chart's geometry, moved from kinds/climateChart.ts: the temperature and rainfall scales, a year's summary, and
// the points and bar heights of its twelve months (the highs, lows and means as points, the rain and sunshine as bar heights).
// climateFrame routes to site.wasm (module 32, op 3201, ../../rust/src/climate_chart.rs), one call a frame; climateFrameTs is
// its TypeScript body, which the module answers to the bit. Labels, pens, the axes, the legend and the words stay in the
// editor's file.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "../draw.ts";
import { plot } from "../kit.ts";
import { fastKept } from "../wasm.ts";

/** Twelve monthly figures for one place. Sunshine is null where a place has none. */
export interface ClimateSeries {
  readonly highs: readonly number[];
  readonly lows: readonly number[];
  readonly rain: readonly number[];
  readonly sun: readonly number[] | null;
}

export interface TempScale {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

export interface RainScale {
  readonly top: number;
  readonly step: number;
}

export interface ClimateFrame {
  readonly tempScale: TempScale;
  readonly rainScale: RainScale;
  /** each month's high, low and mean as a point, at the middle of the month's column */
  readonly highPts: readonly Pt[];
  readonly lowPts: readonly Pt[];
  readonly meanPts: readonly Pt[];
  /** each month's rain bar height */
  readonly rainHeights: readonly number[];
  /** each month's sunshine bar height, or null when the sunshine is not drawn */
  readonly sunHeights: readonly number[] | null;
}

const RAIN_NICE = [20, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000];

/** The temperature scale: a round step, from a round number at or below the lowest low (at most 0) to one above the highest high. */
export function tempScale(highs: readonly number[], lows: readonly number[]): TempScale {
  const hi = Math.max(...highs);
  const lo = Math.min(...lows);
  const step = hi - lo <= 25 ? 5 : 10;
  return { min: Math.min(0, Math.floor(lo / step) * step), max: Math.floor(hi / step) * step + step, step };
}

/** The rainfall scale: the first round top above 110% of the wettest month, and a tick step giving about eight ticks. */
export function rainScale(rain: readonly number[]): RainScale {
  const wet = Math.max(0, ...rain);
  const top = RAIN_NICE.find((n) => n >= wet * 1.1) ?? Math.ceil((wet * 1.1) / 100) * 100;
  const step = [20, 50, 100, 200, 500, 1000].find((n) => n >= top / 8) ?? Math.ceil(top / 8 / 1000) * 1000;
  return { top, step };
}

/** The rain scale's ticks, each a value and the height it sits at on a plot H tall (the bars' own mapping). */
export function rainTicksOf(rs: RainScale, H: number): { readonly value: number; readonly height: number }[] {
  const out: { value: number; height: number }[] = [];
  for (let r = 0; r <= rs.top + 1e-9; r += rs.step) out.push({ value: r, height: (r / rs.top) * H });
  return out;
}

export interface ClimateSummary {
  /** the mean temperature of each month: the midpoint of its high and low */
  readonly means: readonly number[];
  readonly warmest: number;
  readonly coldest: number;
  readonly annualMean: number;
  readonly totalRain: number;
  readonly wettest: number;
  readonly driest: number;
  readonly totalSun: number | null;
}

/** What a year of a place comes to: its warmest and coldest months, its mean, its rain and its sunshine. */
export function summaryOf(s: ClimateSeries): ClimateSummary {
  const means = s.highs.map((h, i) => (h + (s.lows[i] ?? h)) / 2);
  const argMax = (xs: readonly number[]): number => xs.indexOf(Math.max(...xs));
  const argMin = (xs: readonly number[]): number => xs.indexOf(Math.min(...xs));
  return {
    means,
    warmest: argMax(means),
    coldest: argMin(means),
    annualMean: means.reduce((a, b) => a + b, 0) / means.length,
    totalRain: s.rain.reduce((a, b) => a + b, 0),
    wettest: argMax(s.rain),
    driest: argMin(s.rain),
    totalSun: s.sun ? s.sun.reduce((a, b) => a + b, 0) : null,
  };
}

/** The frame in TypeScript: the same values as the module's answer. `showSun` is whether the sunshine is drawn. */
export function climateFrameTs(series: ClimateSeries, W: number, H: number, showSun: boolean): ClimateFrame {
  const sunList = showSun && series.sun ? series.sun : null;
  const ts = tempScale(series.highs, series.lows);
  const rs = rainScale(series.rain);
  const p = plot(0, 0, W, H, 0, 12, ts.min, ts.max);
  const cx = (i: number): number => p.x(i + 0.5);
  const ry = (r: number): number => (r / rs.top) * H;
  const SH = 0.14 * W;
  const sunTop = Math.max(100, Math.ceil((Math.max(...(sunList ?? [])) * 1.25) / 100) * 100);
  const sh = (hours: number): number => (hours / sunTop) * SH;
  const means = summaryOf(series).means;
  return {
    tempScale: ts,
    rainScale: rs,
    highPts: series.highs.map((t, i) => pt(cx(i), p.y(t))),
    lowPts: series.lows.map((t, i) => pt(cx(i), p.y(t))),
    meanPts: means.map((m, i) => pt(cx(i), p.y(m))),
    rainHeights: series.rain.map((r) => ry(r)),
    sunHeights: sunList ? sunList.map((hours) => sh(hours)) : null,
  };
}

/** The months' numbers in one kept array (flat: width, height, sunOn, the highs, lows, rains, then the sunshine when on). */
let climateIn = new Float64Array(64);

/** The frame: site.wasm's answer (module 32, op 3201), or climateFrameTs when the module is not in (or a series is not twelve months). */
export function climateFrame(series: ClimateSeries, W: number, H: number, showSun: boolean): ClimateFrame {
  const sunList = showSun && series.sun ? series.sun : null;
  if (series.highs.length !== 12 || series.lows.length !== 12 || series.rain.length !== 12 || (sunList !== null && sunList.length !== 12)) {
    return climateFrameTs(series, W, H, showSun);
  }
  const n = sunList ? 51 : 39;
  if (climateIn.length < n) climateIn = new Float64Array(2 * n);
  climateIn[0] = W;
  climateIn[1] = H;
  climateIn[2] = sunList ? 1 : 0;
  for (let i = 0; i < 12; i++) {
    climateIn[3 + i] = series.highs[i]!;
    climateIn[15 + i] = series.lows[i]!;
    climateIn[27 + i] = series.rain[i]!;
    if (sunList) climateIn[39 + i] = sunList[i]!;
  }
  const out = fastKept(3201, climateIn.subarray(0, n));
  if (out === NO_WASM) return climateFrameTs(series, W, H, showSun);
  return decodeClimate(out);
}

/** The module's answer, decoded (see climate_chart.rs for the layout). */
export function decodeClimate(f: Float64Array): ClimateFrame {
  let at = 0;
  const tempScaleOut: TempScale = { min: f[0]!, max: f[1]!, step: f[2]! };
  const rainScaleOut: RainScale = { top: f[3]!, step: f[4]! };
  at = 6;
  const hasSun = f[at++] === 1;
  const n = f[at++]!;
  const points = (): Pt[] => {
    const out: Pt[] = [];
    for (let k = 0; k < n; k++) {
      out.push({ x: f[at++]!, y: f[at++]! });
    }
    return out;
  };
  const highPts = points();
  const lowPts = points();
  const meanPts = points();
  const rainHeights = Array.from(f.subarray(at, at + n));
  at += n;
  const sunHeights = hasSun ? Array.from(f.subarray(at, at + n)) : null;
  return { tempScale: tempScaleOut, rainScale: rainScaleOut, highPts, lowPts, meanPts, rainHeights, sunHeights };
}
