// Check-only: main's windRose.ts pure maths (the percentages, the nice scale, the prevailing direction, the example tables
// and the rose's petals, rings and gap as build() drew them), frozen here so windRoseWasm.check.ts can compare the routed
// geometry with the code as it was before the module. Nothing in the editor imports this.

import type { Pt } from "@rodeo.build/vwx";
import { arcPointsMain, sectorMain } from "../drawKitMain.ref.ts";

export const EXAMPLES_MAIN: readonly { readonly shares: readonly number[]; readonly strong: readonly number[] }[] = [
  { shares: [6, 5, 6, 5, 6, 5, 6, 7, 9, 11, 13, 10, 8, 6, 5, 5], strong: [0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 4, 3, 2, 1, 0, 0] },
  { shares: [2, 4, 8, 20, 24, 16, 10, 5, 2, 2, 2, 1, 1, 1, 1, 1], strong: [0, 0, 1, 3, 6, 5, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0] },
  { shares: [6, 9, 15, 7, 4, 2, 2, 2, 3, 6, 16, 9, 6, 4, 3, 2], strong: [0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 4, 2, 1, 0, 0, 0] },
  { shares: [4, 2, 2, 2, 3, 4, 18, 8, 4, 3, 3, 3, 4, 6, 18, 8], strong: [0, 0, 0, 0, 0, 1, 4, 2, 0, 0, 0, 0, 0, 1, 4, 2] },
  { shares: [6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5], strong: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0] },
];

export interface RoseMain {
  readonly share: number[];
  readonly strong: number[];
  readonly scaleMax: number;
  readonly top: number;
  readonly gapK: number;
  readonly gapBearing: number;
  readonly rings: number[];
  readonly petals: readonly { readonly light: readonly Pt[] | null; readonly dark: readonly Pt[] | null }[];
}

export function percentsMain(shares: readonly number[], strong: readonly number[]): { share: number[]; strong: number[] } {
  const sum = shares.reduce((a, b) => a + b, 0);
  const share = shares.map((s) => (100 * s) / sum);
  return { share, strong: share.map((p, i) => Math.min(p, (100 * (strong[i] ?? 0)) / sum)) };
}

const NICE_MAX_MAIN = [5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 80, 100];

export function niceMaxMain(largest: number): number {
  const need = Math.max(0, largest);
  return NICE_MAX_MAIN.find((n) => n >= need) ?? Math.ceil(need / 10) * 10;
}

export function prevailingMain(shares: readonly number[]): number {
  return shares.indexOf(Math.max(...shares));
}

/** build()'s geometry in main: the petals' polygons, the rings, the gap and the prevailing direction. */
export function roseMain(shares: readonly number[], strongRaw: readonly number[], R: number, north: number): RoseMain {
  const n = shares.length;
  const slot = 360 / n;
  const span = 0.8 * slot;
  const { share, strong } = percentsMain(shares, strongRaw);
  const scaleMax = niceMaxMain(Math.max(...share));
  const rOf = (p: number): number => (R * p) / scaleMax;
  const c: Pt = { x: 0, y: 0 };
  let gapK = 0;
  let gapSum = Infinity;
  for (let k = 0; k < n; k++) {
    const s = share[k]! + share[(k + 1) % n]!;
    if (s < gapSum) {
      gapSum = s;
      gapK = k;
    }
  }
  const gapBearing = (gapK + 0.5) * slot;
  const rings: number[] = [];
  const step = scaleMax <= 25 ? 5 : scaleMax <= 50 ? 10 : 20;
  for (let p = step; p < scaleMax; p += step) rings.push(p);
  rings.push(scaleMax);
  const petals = share.map((s, i) => {
    if (!(s > 0)) return { light: null, dark: null };
    const a0 = 90 - i * slot + north - span / 2;
    const rIn = rOf(s - strong[i]!);
    const rOut = rOf(s);
    return {
      light: rIn > 0.05 ? [c, ...arcPointsMain(c, rIn, a0, span, 2)] : null,
      dark: rOut - rIn > 0.05 ? sectorMain(c, rIn, rOut, a0, span) : null,
    };
  });
  return { share, strong, scaleMax, top: prevailingMain(share), gapK, gapBearing, rings, petals };
}
