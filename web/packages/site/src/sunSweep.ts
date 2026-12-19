// The sky a Sun Chart's sun crosses over a year, column by column: for each column across the chart, the lowest and highest
// altitude the sun reaches in it. The loop is 121 declinations by 1,441 solar times, so one call holds all of it: the Rust
// in ../rust/src/sun_curves.rs (module 24, op 2402) does the sweep; sunSweepTs is the TypeScript it answers to the bit.

import { rev, solarSky, wrap180 } from "@rodeo.build/astro/astro";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** One column of the sky: its bearing's centre across the chart, and the lowest and highest altitude the sun reaches there. */
export interface SkyColumn {
  readonly x: number;
  readonly low: number;
  readonly high: number;
}

/** The bearings across the chart: 0 to 360 in the north, -180 to 180 in the south. */
export function acrossRange(latitude: number): { readonly min: number; readonly max: number } {
  return latitude >= 0 ? { min: 0, max: 360 } : { min: -180, max: 180 };
}

/** Where a bearing falls across the chart. */
export function acrossAt(azimuth: number, latitude: number): number {
  return latitude >= 0 ? rev(azimuth) : wrap180(azimuth);
}

/**
 * The sun's sky over a year on a chart of `columns` columns, at `latitude`, with the sun's largest declination `tilt` either
 * way (degrees): only the columns the sun reaches (highest altitude >= 0). One call (module 24, op 2402); the TypeScript
 * until site.wasm is in use.
 */
export function sunSweep(latitude: number, tilt: number, columns = 180): SkyColumn[] {
  const out = wasm.call(2402, [latitude, tilt, columns]);
  if (out === NO_WASM) return sunSweepTs(latitude, tilt, columns);
  const f = out as Float64Array;
  const cols: SkyColumn[] = [];
  for (let i = 0; i < f.length; i += 3) cols.push({ x: f[i]!, low: f[i + 1]!, high: f[i + 2]! });
  return cols;
}

/** sunSweep in TypeScript: every declination and solar time, each sky point put in its column. */
export function sunSweepTs(latitude: number, tilt: number, columns = 180): SkyColumn[] {
  const { min, max } = acrossRange(latitude);
  const low: number[] = new Array<number>(columns).fill(Infinity);
  const high: number[] = new Array<number>(columns).fill(-Infinity);
  for (let d = 0; d <= 120; d++) {
    const dec = -tilt + (2 * tilt * d) / 120;
    for (let i = 0; i <= 1440; i++) {
      const s = solarSky(dec, i / 60, latitude);
      if (s.altitude < 0) continue;
      const k = Math.min(columns - 1, Math.floor(((acrossAt(s.azimuth, latitude) - min) / (max - min)) * columns));
      low[k] = Math.min(low[k]!, s.altitude);
      high[k] = Math.max(high[k]!, s.altitude);
    }
  }
  const out: SkyColumn[] = [];
  for (let k = 0; k < columns; k++) if (high[k]! >= 0) out.push({ x: min + ((k + 0.5) * (max - min)) / columns, low: low[k]!, high: high[k]! });
  return out;
}
