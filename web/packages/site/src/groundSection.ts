// The ground section's strata boundaries, moved from kinds/groundSection.ts: the surface and each layer's boundary
// metres at each x. boundaryMetres routes to site.wasm (module 27, op 2704, ../rust/src/ground_study.rs), one call a
// section; boundaryMetresTs is its TypeScript body, which the module answers to the bit.

import { NO_WASM } from "@rodeo.build/format";
import { unit } from "./soilBoundaries.ts";
import type { GroundLayer } from "./ground.ts";
import { wasm } from "./wasm.ts";

/** A ground section's shape: its layers, its width in metres, the surface's rise and fall, the strata's dip, the unevenness and the variation. */
export interface Geo {
  readonly layers: readonly GroundLayer[];
  readonly width: number;
  readonly relief: number;
  readonly dip: number;
  readonly wavy: number;
  readonly seed: number;
}

const TWO_PI = 2 * Math.PI;

/** The ground surface in metres above the section's base reference, at x metres from the left edge. */
export function surfaceAt(g: Geo, x: number): number {
  const u = x / g.width;
  const p1 = unit(g.seed, 11);
  const p2 = unit(g.seed, 12);
  const f = 0.6 * Math.sin(TWO_PI * (u + p1)) + 0.4 * Math.sin(TWO_PI * (2.2 * u + p2));
  return g.relief * (0.5 + 0.5 * f);
}

/**
 * The boundaries of the strata in metres at each x: row 0 is the surface, the rows between are the
 * boundaries under each layer (lowered by the layers' thickness, tilted by the dip and undulating),
 * pinched so that each stays at least 12% of the layer above below the one above it, and the last
 * row is a flat base under the lowest point of the last boundary. One call a section.
 */
export function boundaryMetres(g: Geo, xs: readonly number[]): number[][] {
  const n = g.layers.length;
  const out = wasm.call(2704, [Float64Array.from(g.layers, (l) => l.thickness), g.width, g.relief, g.dip, g.wavy, g.seed, Float64Array.from(xs)]);
  if (out === NO_WASM) return boundaryMetresTs(g, xs);
  const flat = out as Float64Array;
  const m = xs.length;
  const rows: number[][] = [];
  for (let r = 0; r <= n; r++) rows.push(Array.from(flat.subarray(r * m, (r + 1) * m)));
  return rows;
}

/** boundaryMetres in TypeScript (the reference body). */
export function boundaryMetresTs(g: Geo, xs: readonly number[]): number[][] {
  const n = g.layers.length;
  const t = g.layers.map((l) => l.thickness);
  const cum = [0];
  for (const v of t) cum.push(cum[cum.length - 1] + v);
  const rows: number[][] = [xs.map((x) => surfaceAt(g, x))];
  const tilt = Math.tan((g.dip * Math.PI) / 180);
  for (let k = 1; k < n; k++) {
    const p1 = unit(g.seed, 30 + k);
    const p2 = unit(g.seed, 60 + k);
    const amp = g.wavy * 0.25 * Math.min(t[k - 1], t[k]);
    const prev = rows[k - 1];
    rows.push(
      xs.map((x, i) => {
        const u = x / g.width;
        const wob = 0.6 * Math.sin(TWO_PI * (1.3 * u + p1)) + 0.4 * Math.sin(TWO_PI * (2.7 * u + p2));
        const natural = surfaceAt(g, x) - cum[k] + tilt * (x - g.width / 2) + amp * wob;
        return Math.min(natural, prev[i] - 0.12 * t[k - 1]);
      }),
    );
  }
  const base = Math.min(...rows[n - 1]) - t[n - 1];
  rows.push(xs.map(() => base));
  return rows;
}
