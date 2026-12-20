// Check-only: main's groundBlock.ts pure maths (the isometric, the drawn thicknesses, the gap, the slabs, the scale, and the
// block's faces' corners and label anchors as build() drew them), frozen here so groundBlockWasm.check.ts can compare the routed
// frame with the code as it was before the module. Nothing in the editor imports this.

import type { Pt } from "@rodeo.build/vwx";

const COS30_MAIN = Math.cos(Math.PI / 6);

export function isoOfMain(x: number, y: number, z: number): Pt {
  return { x: (x - y) * COS30_MAIN, y: (x + y) / 2 + z };
}

export function drawnMain(thicknesses: readonly number[], thin: number): number[] {
  const most = Math.max(0, ...thicknesses);
  return thicknesses.map((t) => Math.max(t, thin * most));
}

export function gapMain(drawn: readonly number[], explode: number): number {
  const mean = drawn.reduce((a, b) => a + b, 0) / Math.max(1, drawn.length);
  return explode * 0.8 * mean;
}

export function slabsMain(drawn: readonly number[], gap: number): { top: number; bottom: number }[] {
  let above = 0;
  return drawn.map((d, k) => {
    const top = -above - k * gap;
    above += d;
    return { top, bottom: -above - k * gap };
  });
}

export interface BlockMain {
  readonly s: number;
  readonly shift: number;
  readonly drawn: number[];
  readonly gap: number;
  readonly slabs: { top: number; bottom: number }[];
  readonly corners: { right: Pt[]; left: Pt[]; top: Pt[] }[];
  readonly anchors: Pt[];
}

/** build()'s frame in main: the scale, the shift, each layer's faces' corners (the right, left and top faces) and its anchor. */
export function blockMain(thicknesses: readonly number[], W: number, B: number, size: number, explode: number, thin: number): BlockMain {
  const drawn = drawnMain(thicknesses, thin);
  const gap = gapMain(drawn, explode);
  const slabs = slabsMain(drawn, gap);
  const s = size / (COS30_MAIN * (W + B));
  const shift = COS30_MAIN * ((W - B) / 2) * s;
  const at = (x: number, y: number, z: number): Pt => {
    const q = isoOfMain(x, y, z);
    return { x: q.x * s - shift, y: q.y * s };
  };
  const corners = slabs.map(({ top, bottom }) => ({
    right: [at(0, 0, top), at(W, 0, top), at(W, 0, bottom), at(0, 0, bottom)],
    left: [at(0, 0, top), at(0, B, top), at(0, B, bottom), at(0, 0, bottom)],
    top: [at(0, 0, top), at(W, 0, top), at(W, B, top), at(0, B, top)],
  }));
  const anchors = slabs.map((sl) => at(W, 0, (sl.top + sl.bottom) / 2));
  return { s, shift, drawn, gap, slabs, corners, anchors };
}
