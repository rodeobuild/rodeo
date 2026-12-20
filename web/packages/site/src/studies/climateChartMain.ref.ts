// Check-only: main's climateChart.ts geometry (the temperature and rainfall scales and build()'s points and bar heights as
// main drew them), frozen here so climateChartWasm.check.ts can compare the routed frame with the code as it was before the
// module. Nothing in the editor imports this.

import type { Pt } from "@rodeo.build/vwx";

/** main's example figures (the seven places), as the editor's EXAMPLES held them. */
export const EXAMPLES_MAIN: readonly { readonly highs: readonly number[]; readonly lows: readonly number[]; readonly rain: readonly number[]; readonly sun: readonly number[] | null }[] = [
  { highs: [8, 9, 12, 15, 18, 21, 24, 23, 20, 16, 11, 9], lows: [3, 3, 4, 6, 9, 12, 14, 14, 11, 9, 5, 3], rain: [55, 41, 42, 44, 49, 45, 45, 50, 49, 69, 59, 55], sun: [62, 78, 115, 169, 199, 204, 212, 205, 149, 117, 73, 52] },
  { highs: [11, 13, 16, 19, 24, 29, 33, 33, 27, 20, 14, 11], lows: [3, 4, 6, 8, 12, 16, 19, 19, 15, 10, 6, 3], rain: [30, 31, 33, 45, 50, 25, 9, 12, 33, 60, 50, 40], sun: [159, 167, 215, 224, 270, 314, 366, 335, 256, 200, 159, 139] },
  { highs: [31, 31, 32, 32, 33, 32, 32, 32, 31, 31, 30, 30], lows: [23, 23, 24, 24, 24, 24, 24, 24, 24, 23, 23, 23], rain: [234, 160, 178, 180, 180, 150, 160, 180, 180, 200, 260, 280], sun: [180, 180, 190, 190, 190, 170, 180, 170, 160, 160, 150, 150] },
  { highs: [19, 21, 24, 29, 34, 37, 37, 36, 34, 30, 25, 20], lows: [8, 9, 12, 15, 19, 22, 23, 23, 21, 18, 13, 9], rain: [5, 5, 5, 2, 1, 0, 0, 0, 0, 1, 5, 6], sun: [250, 260, 300, 320, 350, 370, 370, 340, 300, 280, 250, 240] },
  { highs: [-6, -4, 2, 11, 19, 24, 27, 25, 20, 13, 5, -2], lows: [-14, -13, -6, 2, 9, 14, 18, 17, 12, 6, 0, -9], rain: [70, 60, 70, 80, 90, 100, 90, 90, 90, 70, 80, 80], sun: [100, 120, 160, 180, 240, 260, 280, 250, 190, 150, 90, 70] },
  { highs: [26, 26, 25, 23, 20, 17, 16, 18, 20, 22, 23, 25], lows: [18, 18, 17, 14, 11, 9, 7, 8, 11, 13, 15, 17], rain: [95, 110, 130, 120, 110, 130, 70, 70, 60, 70, 80, 90], sun: [260, 230, 220, 200, 190, 160, 190, 220, 220, 240, 240, 260] },
  { highs: [-1, -1, 1, 5, 10, 15, 18, 17, 12, 6, 2, 0], lows: [-6, -7, -5, -1, 3, 7, 10, 9, 5, 1, -3, -5], rain: [48, 40, 38, 30, 30, 40, 50, 60, 70, 70, 60, 50], sun: [0, 0, 25, 110, 240, 300, 300, 190, 90, 30, 0, 0] },
];

export interface ClimateMain {
  readonly tempScale: { readonly min: number; readonly max: number; readonly step: number };
  readonly rainScale: { readonly top: number; readonly step: number };
  readonly highPts: readonly Pt[];
  readonly lowPts: readonly Pt[];
  readonly meanPts: readonly Pt[];
  readonly rainHeights: readonly number[];
  readonly sunHeights: readonly number[] | null;
}

const RAIN_NICE_MAIN = [20, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000];

export function tempScaleMain(highs: readonly number[], lows: readonly number[]): { min: number; max: number; step: number } {
  const hi = Math.max(...highs);
  const lo = Math.min(...lows);
  const step = hi - lo <= 25 ? 5 : 10;
  return { min: Math.min(0, Math.floor(lo / step) * step), max: Math.floor(hi / step) * step + step, step };
}

export function rainScaleMain(rain: readonly number[]): { top: number; step: number } {
  const wet = Math.max(0, ...rain);
  const top = RAIN_NICE_MAIN.find((n) => n >= wet * 1.1) ?? Math.ceil((wet * 1.1) / 100) * 100;
  const step = [20, 50, 100, 200, 500, 1000].find((n) => n >= top / 8) ?? Math.ceil(top / 8 / 1000) * 1000;
  return { top, step };
}

/** build()'s geometry in main: plot()'s mapping (x and y linear from 0..12 and the scale), the points and the bars. */
export function climateMain(
  series: { readonly highs: readonly number[]; readonly lows: readonly number[]; readonly rain: readonly number[]; readonly sun: readonly number[] | null },
  W: number,
  H: number,
  sunOn: boolean,
): ClimateMain {
  const ts = tempScaleMain(series.highs, series.lows);
  const rs = rainScaleMain(series.rain);
  const x = (v: number): number => 0 + ((v - 0) / (12 - 0)) * (W - 0);
  const y = (v: number): number => 0 + ((v - ts.min) / (ts.max - ts.min)) * (H - 0);
  const cx = (i: number): number => x(i + 0.5);
  const ry = (r: number): number => (r / rs.top) * H;
  const means = series.highs.map((h, i) => (h + (series.lows[i] ?? h)) / 2);
  const sun = sunOn && series.sun ? series.sun : null;
  const SH = 0.14 * W;
  const sunTop = Math.max(100, Math.ceil((Math.max(...(sun ?? [])) * 1.25) / 100) * 100);
  return {
    tempScale: ts,
    rainScale: rs,
    highPts: series.highs.map((t, i) => ({ x: cx(i), y: y(t) })),
    lowPts: series.lows.map((t, i) => ({ x: cx(i), y: y(t) })),
    meanPts: means.map((m, i) => ({ x: cx(i), y: y(m) })),
    rainHeights: series.rain.map((r) => ry(r)),
    sunHeights: sun ? sun.map((hours) => (hours / sunTop) * SH) : null,
  };
}
