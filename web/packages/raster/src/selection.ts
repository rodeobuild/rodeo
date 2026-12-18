// The pixel selection (Photoshop's marching ants): which pixels the bitmap tools, adjustments and
// filters change, and what Delete, Copy and Fill take. It is a mask over a box in the drawing, on a
// grid of its own pixels (normally the image it was made on, so the two line up exactly); on
// another image it is resampled to that image's pixels (maskFor). With none, everything is selected.
// The select/ tools make it, select/ops.ts changes it, select/ants.ts draws its edge.

import type { BBox } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { allFinite, u8 } from "./adjust/color.ts";
import { newMask, type Mask } from "./types.ts";
import { wasm } from "./wasm.ts";

export interface PixelSelection {
  /** where its grid lies in the drawing */
  readonly box: BBox;
  /** how much of each of its pixels is selected */
  readonly mask: Mask;
}

let current: PixelSelection | null = null;
/** what Select › Reselect brings back: the selection before the last Deselect */
let last: PixelSelection | null = null;
let version = 0;
const listeners = new Set<() => void>();

function changed(): void {
  version++;
  for (const fn of listeners) fn();
}

/** The pixel selection, or null when there is none (everything counts as selected). */
export function pixelSelection(): PixelSelection | null {
  return current;
}

/** Sets the pixel selection; null deselects (Reselect can then bring it back). A mask with nothing in it deselects too. */
export function setPixelSelection(sel: PixelSelection | null): void {
  if (sel && !sel.mask.data.some((v) => v > 0)) sel = null;
  if (!sel && current) last = current;
  current = sel;
  changed();
}

/** Select › Reselect: the selection the last Deselect dropped. False when there is none. */
export function reselect(): boolean {
  if (!last) return false;
  current = last;
  last = null;
  changed();
  return true;
}

/** True when Reselect has something to bring back. */
export function canReselect(): boolean {
  return last !== null;
}

/** Counts changes (the ants' overlay draws again). */
export function selectionVersion(): number {
  return version;
}

/** Calls `fn` whenever the pixel selection changes. */
export function onPixelSelection(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/**
 * The selection on an image `w` × `h` pixels over `box`: the selection's own mask when the grids
 * are the same, else resampled (nearest pixel) to the image's grid. Null when there is no selection,
 * which means every pixel.
 */
export function maskFor(box: BBox, w: number, h: number): Mask | null {
  const sel = current;
  if (!sel) return null;
  const s = sel.box;
  const m = sel.mask;
  const same = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
  if (m.width === w && m.height === h && same(s.x0, box.x0) && same(s.x1, box.x1) && same(s.y0, box.y0) && same(s.y1, box.y1)) return m;
  return sampleGrid(m, s, box, w, h);
}

/**
 * The selection mask `m` (over the box `s`) sampled on a `w` × `h` grid over `box`: each grid pixel takes the mask pixel
 * under its middle, nothing where the grid is off the mask. One call to the module (rust/src/flood.rs, op 703).
 */
export function sampleGrid(m: Mask, s: BBox, box: BBox, w: number, h: number): Mask {
  if (m.data.length === m.width * m.height && Number.isInteger(w) && Number.isInteger(h) && w >= 0 && h >= 0 && allFinite(s.x0, s.x1, s.y0, s.y1, box.x0, box.x1, box.y0, box.y1)) {
    const bytes = wasm.call(703, [u8(m.data), m.width, m.height, [s.x0, s.x1, s.y0, s.y1], [box.x0, box.x1, box.y0, box.y1], w, h]);
    if (bytes !== NO_WASM) return { width: w, height: h, data: new Uint8Array(bytes as Uint8Array) };
  }
  return sampleGridTs(m, s, box, w, h);
}

/** sampleGrid's TypeScript body (also select/ops' sampleOnGrid, and maskFor's loop). */
export function sampleGridTs(m: Mask, s: BBox, box: BBox, w: number, h: number): Mask {
  const out = newMask(w, h);
  const sx = (s.x1 - s.x0) / m.width;
  const sy = (s.y1 - s.y0) / m.height;
  for (let y = 0; y < h; y++) {
    // the image pixel's middle in the drawing, then the selection pixel under it
    const wy = box.y1 - ((y + 0.5) / h) * (box.y1 - box.y0);
    const my = Math.floor((s.y1 - wy) / sy);
    if (my < 0 || my >= m.height) continue;
    for (let x = 0; x < w; x++) {
      const wx = box.x0 + ((x + 0.5) / w) * (box.x1 - box.x0);
      const mx = Math.floor((wx - s.x0) / sx);
      if (mx >= 0 && mx < m.width) out.data[y * w + x] = m.data[my * m.width + mx];
    }
  }
  return out;
}
