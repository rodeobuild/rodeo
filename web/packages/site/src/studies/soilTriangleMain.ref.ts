// Check-only: main's soilTriangle.ts geometry (the triangle's points, the classes' centres and widths, and build()'s grid,
// tick marks and sample points as main drew them), frozen here so soilTriangleWasm.check.ts can compare the routed frame with
// the code as it was before the module. Nothing in the editor imports this.

import type { Pt } from "@rodeo.build/vwx";

const SQRT3_2_MAIN = Math.sqrt(3) / 2;

export function plotMain(sand: number, clay: number, base = 1): Pt {
  const silt = 100 - sand - clay;
  return { x: base * ((silt + clay / 2) / 100), y: base * SQRT3_2_MAIN * (clay / 100) };
}

export const CLASSES_MAIN: readonly { readonly name: string; readonly corners: readonly (readonly [number, number])[] }[] = [
  { name: "Sand", corners: [[100, 0], [85, 0], [90, 10]] },
  { name: "Loamy sand", corners: [[85, 0], [70, 0], [85, 15], [90, 10]] },
  { name: "Sandy loam", corners: [[70, 0], [50, 0], [43, 7], [52, 7], [52, 20], [80, 20], [85, 15]] },
  { name: "Loam", corners: [[52, 7], [43, 7], [23, 27], [45, 27], [52, 20]] },
  { name: "Silt loam", corners: [[50, 0], [20, 0], [8, 12], [0, 12], [0, 27], [23, 27]] },
  { name: "Silt", corners: [[20, 0], [0, 0], [0, 12], [8, 12]] },
  { name: "Sandy clay loam", corners: [[80, 20], [52, 20], [45, 27], [45, 35], [65, 35]] },
  { name: "Clay loam", corners: [[45, 27], [20, 27], [20, 40], [45, 40]] },
  { name: "Silty clay loam", corners: [[20, 27], [0, 27], [0, 40], [20, 40]] },
  { name: "Sandy clay", corners: [[65, 35], [45, 35], [45, 55]] },
  { name: "Silty clay", corners: [[20, 40], [0, 40], [0, 60]] },
  { name: "Clay", corners: [[45, 40], [20, 40], [0, 60], [0, 100], [45, 55]] },
];

export function centroidMain(corners: readonly (readonly [number, number])[]): { sand: number; clay: number } {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < corners.length; i++) {
    const [x0, y0] = corners[i]!;
    const [x1, y1] = corners[(i + 1) % corners.length]!;
    const cross = x0 * y1 - x1 * y0;
    a += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  return { sand: cx / (3 * a), clay: cy / (3 * a) };
}

export function chordMain(poly: readonly Pt[], y: number): number {
  const xs: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (a.y > y !== b.y > y) xs.push(a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y));
  }
  return xs.length < 2 ? 0 : Math.max(...xs) - Math.min(...xs);
}

export interface SoilMain {
  readonly classes: { name: string; sand: number; clay: number; at: Pt; chord: number; polygon: Pt[] }[];
  readonly segments: [Pt, Pt][];
  readonly ticks: [Pt, Pt][];
  readonly samples: Pt[];
}

/** build()'s geometry in main: the classes, the grid's segments and ticks (the labels' positions are not here), the samples. */
export function soilMain(base: number, step: number, tick: number, samples: readonly { readonly sand: number; readonly clay: number }[]): SoilMain {
  const P = (s: number, c: number): Pt => plotMain(s, c, base);
  const classes = CLASSES_MAIN.map((cl) => {
    const cen = centroidMain(cl.corners);
    const at = P(cen.sand, cen.clay);
    const polygon = cl.corners.map(([s, c]) => P(s, c));
    return { name: cl.name, sand: cen.sand, clay: cen.clay, at, chord: chordMain(polygon, at.y), polygon };
  });
  const segments: [Pt, Pt][] = [];
  for (let k = step; k < 100; k += step) {
    segments.push([P(k, 0), P(k, 100 - k)], [P(100 - k, k), P(0, k)], [P(100 - k, 0), P(0, 100 - k)]);
  }
  const ticks: [Pt, Pt][] = [];
  for (let k = 0; k <= 100; k += step) {
    const b = P(k, 0);
    const l = P(100 - k, k);
    const r = P(0, 100 - k);
    ticks.push([b, { x: b.x, y: b.y - tick }], [l, { x: l.x - tick, y: l.y }], [r, { x: r.x + tick, y: r.y }]);
  }
  return { classes, segments, ticks, samples: samples.map((sm) => P(sm.sand, sm.clay)) };
}
