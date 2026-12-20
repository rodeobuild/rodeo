// The ground block's frame, moved from kinds/groundBlock.ts: each layer's drawn thickness, the gap when the layers are pulled
// apart, each layer's top and bottom, the isometric scale and shift, every layer's faces' corners on paper and its label
// anchor. blockFrame routes to site.wasm (module 33, op 3301, ../../rust/src/ground_block.rs), one call a frame; blockFrameTs
// is its TypeScript body, which the module answers to the bit. The grass, the layers' materials, the labels, the dimensions and
// the words stay in the editor's file.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt } from "../draw.ts";
import { COS30 } from "../groundBlock.ts";
import { wasm } from "../wasm.ts";

export { COS30 };

/** A layer's top and bottom in block metres (z up, the surface at 0). */
export interface Slab {
  readonly top: number;
  readonly bottom: number;
}

/** One layer's corners on paper: its right face, its left face and its top face, four each. */
export interface LayerCorners {
  readonly right: readonly Pt[];
  readonly left: readonly Pt[];
  readonly top: readonly Pt[];
}

export interface BlockFrame {
  /** paper mm a metre of the block's projection takes, and the shift that centres the block */
  readonly s: number;
  readonly shift: number;
  /** each layer's drawn thickness, metres, and the gap between layers when they are pulled apart */
  readonly drawn: readonly number[];
  readonly gap: number;
  readonly slabs: readonly Slab[];
  readonly corners: readonly LayerCorners[];
  /** each layer's label anchor: the middle of its slab at the front right edge */
  readonly anchors: readonly Pt[];
}

/** A point of the block (x across, y back, z up, metres) on the isometric sheet, before scaling to paper. */
export function isoOf(x: number, y: number, z: number): Pt {
  return pt((x - y) * COS30, (x + y) / 2 + z);
}

/** A block point on paper: the isometric, scaled by `s` and shifted. */
export function paperAt(s: number, shift: number, x: number, y: number, z: number): Pt {
  const q = isoOf(x, y, z);
  return pt(q.x * s - shift, q.y * s);
}

/** Each layer's drawn thickness, metres: its true thickness, or at least `thin` times the thickest layer's. */
export function drawnThicknesses(thicknesses: readonly number[], thin: number): number[] {
  const most = Math.max(0, ...thicknesses);
  return thicknesses.map((t) => Math.max(t, thin * most));
}

/** The gap between layers when they are pulled apart, metres: `explode` times 0.8 of the mean drawn thickness. */
export function gapOf(drawn: readonly number[], explode: number): number {
  const mean = drawn.reduce((a, b) => a + b, 0) / Math.max(1, drawn.length);
  return explode * 0.8 * mean;
}

/** Each layer's top and bottom in block metres: layer k is lowered by k gaps. */
export function slabsOf(drawn: readonly number[], gap: number): Slab[] {
  let above = 0;
  return drawn.map((d, k) => {
    const top = -above - k * gap;
    above += d;
    return { top, bottom: -above - k * gap };
  });
}

/** The block's frame in TypeScript: the same values as the module's answer. `thicknesses` are the layers' true thicknesses. */
export function blockFrameTs(thicknesses: readonly number[], width: number, breadth: number, size: number, explode: number, thin: number): BlockFrame {
  const drawn = drawnThicknesses(thicknesses, thin);
  const gap = gapOf(drawn, explode);
  const slabs = slabsOf(drawn, gap);
  const s = size / (COS30 * (width + breadth));
  const shift = COS30 * ((width - breadth) / 2) * s;
  const at = (x: number, y: number, z: number): Pt => paperAt(s, shift, x, y, z);
  const corners = slabs.map(({ top, bottom }) => ({
    right: [at(0, 0, top), at(width, 0, top), at(width, 0, bottom), at(0, 0, bottom)],
    left: [at(0, 0, top), at(0, breadth, top), at(0, breadth, bottom), at(0, 0, bottom)],
    top: [at(0, 0, top), at(width, 0, top), at(width, breadth, top), at(0, breadth, top)],
  }));
  const anchors = slabs.map((sl) => at(width, 0, (sl.top + sl.bottom) / 2));
  return { s, shift, drawn, gap, slabs, corners, anchors };
}

/** The block's frame: site.wasm's answer (module 33, op 3301), or blockFrameTs when the module is not in (or hands it back). */
export function blockFrame(thicknesses: readonly number[], width: number, breadth: number, size: number, explode: number, thin: number): BlockFrame {
  const out = wasm.call(3301, [width, breadth, size, explode, thin, Float64Array.from(thicknesses)]);
  if (out === NO_WASM) return blockFrameTs(thicknesses, width, breadth, size, explode, thin);
  return decodeBlock(out as Float64Array);
}

/** The module's answer, decoded (see ground_block.rs for the layout). */
export function decodeBlock(f: Float64Array): BlockFrame {
  const s = f[0]!;
  const shift = f[1]!;
  const k = f[2]!;
  const gap = f[3]!;
  let at = 4;
  const drawn = Array.from(f.subarray(at, at + k));
  at += k;
  const slabs: Slab[] = [];
  for (let i = 0; i < k; i++) {
    slabs.push({ top: f[at]!, bottom: f[at + 1]! });
    at += 2;
  }
  const corners: LayerCorners[] = [];
  const anchors: Pt[] = [];
  const quad = (): Pt[] => {
    const out: Pt[] = [];
    for (let j = 0; j < 4; j++) {
      out.push({ x: f[at++]!, y: f[at++]! });
    }
    return out;
  };
  for (let i = 0; i < k; i++) {
    const right = quad();
    const left = quad();
    const top = quad();
    corners.push({ right, left, top });
    anchors.push({ x: f[at++]!, y: f[at++]! });
  }
  return { s, shift, drawn, gap, slabs, corners, anchors };
}
