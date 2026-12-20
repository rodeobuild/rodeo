// The boundaries between a Soil Profile's layers on paper, and the outline of one layer (moved from kinds/soilProfile.ts).
// boundaries is one call (module 25, op 2501, ../rust/src/soil_profile.rs); boundariesTs is the TypeScript it answers to the bit.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "./draw.ts";
import type { GroundLayer } from "./ground.ts";
import { wasm } from "./wasm.ts";

/** A repeatable number from 0 to 1 for a pair of integers: the scatter of the grass and the wobble of each boundary. */
export function unit(a: number, b: number): number {
  let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 7, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * The boundaries between the layers on paper, top first: boundary 0 is the ground surface and the
 * last is the base of the column, both straight. An inner boundary sits at its natural depth and
 * wobbles up or down by up to 0.18 × `wavy` of the thinner layer beside it, so no layer vanishes or
 * crosses another. Each boundary is `samples` points from the left edge (x 0) to the right (x = width),
 * and the wobble dies out at both edges so the frame meets every boundary at its natural depth.
 * One call (module 25, op 2501); the TypeScript until site.wasm is in use.
 */
export function boundaries(layers: readonly GroundLayer[], width: number, mmPerMetre: number, wavy: number, samples = 24): Pt[][] {
  const out = wasm.call(2501, [width, mmPerMetre, wavy, samples, Float64Array.from(layers, (l) => l.thickness)]);
  if (out === NO_WASM) return boundariesTs(layers, width, mmPerMetre, wavy, samples);
  const f = out as Float64Array;
  const rows: Pt[][] = [];
  let at = 0;
  for (let j = 0; j <= layers.length; j++) {
    const row: Pt[] = [];
    for (let i = 0; i < samples; i++) {
      row.push(pt(f[at]!, f[at + 1]!));
      at += 2;
    }
    rows.push(row);
  }
  return rows;
}

/** boundaries in TypeScript: the reference the module answers to. */
export function boundariesTs(layers: readonly GroundLayer[], width: number, mmPerMetre: number, wavy: number, samples = 24): Pt[][] {
  const n = layers.length;
  const cum: number[] = [0];
  for (const l of layers) cum.push(cum[cum.length - 1] + l.thickness);
  const out: Pt[][] = [];
  for (let j = 0; j <= n; j++) {
    const base = -cum[j] * mmPerMetre;
    const amp = j === 0 || j === n ? 0 : 0.18 * wavy * Math.min(layers[j - 1].thickness, layers[j].thickness) * mmPerMetre;
    const p1 = unit(j, 1);
    const p2 = unit(j, 2);
    const row: Pt[] = [];
    for (let i = 0; i < samples; i++) {
      const s = i / (samples - 1);
      const wob = Math.sin(Math.PI * s) * (0.6 * Math.sin(2 * Math.PI * (1.1 * s + p1)) + 0.4 * Math.sin(2 * Math.PI * (2.3 * s + p2)));
      row.push(pt(width * s, base + amp * wob));
    }
    out.push(row);
  }
  return out;
}

/** The closed outline of layer `i`: its top boundary left to right, then its bottom boundary right to left. */
export function layerOutline(bs: readonly Pt[][], i: number): Pt[] {
  return [...bs[i], ...[...bs[i + 1]].reverse()];
}
