// Marching ants: the edge of the pixel selection drawn over the drawing whatever tool is active, as
// black and white dashes that crawl. The edge is worked out once per change of the selection
// (merged runs of pixel edges), and the dashes are redrawn about every 120 ms while a selection
// exists, through the redraw the Pixel Selection tool hands over (antsRedraw). Imported for its
// side effect by select/tool.ts.

import { registerOverlay } from "../../ext.ts";
import type { Painter } from "../../tools.ts";
import { onPixelSelection, pixelSelection, selectionVersion, type PixelSelection } from "@rodeo.build/raster/selection";
import type { Mask } from "@rodeo.build/raster/types";

/** Above this many pixels the edge is worked out from a half-size mask (the edge stays where it is to within a pixel). */
const FULL_EDGE_LIMIT = 4_000_000;
const STEP_MS = 120;

/** The edge segments of one selection, as x0, y0, x1, y1 in the mask's pixel corners. */
interface Built {
  readonly sel: PixelSelection;
  readonly version: number;
  readonly seg: Float32Array;
}

let built: Built | null = null;
let redraw: (() => void) | null = null;
let timer = 0;

/** Tells the ants what to call to draw again (the Pixel Selection tool passes the editor's redraw). */
export function antsRedraw(fn: () => void): void {
  redraw = fn;
}

/** Halves a mask for the edge's sake: a half-size pixel is selected when at least half of its four are. */
function halve(m: Mask): { readonly w: number; readonly h: number; readonly on: (x: number, y: number) => number } {
  const w = Math.ceil(m.width / 2);
  const h = Math.ceil(m.height / 2);
  const at = (x: number, y: number): number => (x < m.width && y < m.height && m.data[y * m.width + x] >= 128 ? 1 : 0);
  const cache = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = at(2 * x, 2 * y) + at(2 * x + 1, 2 * y) + at(2 * x, 2 * y + 1) + at(2 * x + 1, 2 * y + 1);
      cache[y * w + x] = n >= 2 ? 1 : 0;
    }
  }
  return { w, h, on: (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? cache[y * w + x] : 0) };
}

/** The edge of `m` (selected against not) as merged segments, in the mask's own pixel corners. */
function edgeOf(m: Mask): Float32Array {
  const full = m.width * m.height > FULL_EDGE_LIMIT;
  const src = full
    ? halve(m)
    : { w: m.width, h: m.height, on: (x: number, y: number): number => (x >= 0 && y >= 0 && x < m.width && y < m.height && m.data[y * m.width + x] >= 128 ? 1 : 0) };
  const k = full ? 2 : 1;
  const w = src.w;
  const h = src.h;
  const out: number[] = [];
  // horizontal edges: the line between row y - 1 and row y, run by run
  for (let y = 0; y <= h; y++) {
    let start = -1;
    for (let x = 0; x <= w; x++) {
      const edge = x < w && src.on(x, y - 1) !== src.on(x, y);
      if (edge && start < 0) start = x;
      if (!edge && start >= 0) {
        out.push(start * k, y * k, x * k, y * k);
        start = -1;
      }
    }
  }
  // vertical edges: the line between column x - 1 and column x
  for (let x = 0; x <= w; x++) {
    let start = -1;
    for (let y = 0; y <= h; y++) {
      const edge = y < h && src.on(x - 1, y) !== src.on(x, y);
      if (edge && start < 0) start = y;
      if (!edge && start >= 0) {
        out.push(x * k, start * k, x * k, y * k);
        start = -1;
      }
    }
  }
  return Float32Array.from(out);
}

/** The edge of the current selection, worked out again only when it has changed. */
function current(): Built | null {
  const sel = pixelSelection();
  if (!sel) {
    built = null;
    return null;
  }
  const v = selectionVersion();
  if (!built || built.version !== v || built.sel !== sel) built = { sel, version: v, seg: edgeOf(sel.mask) };
  return built;
}

/** Draws the ants over the drawing: the selection's edge, black and white dashes that move each step. */
function drawAnts(p: Painter): void {
  const b = current();
  if (!b) return;
  const { box } = b.sel;
  const W = b.sel.mask.width;
  const H = b.sel.mask.height;
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  const at = (x: number, y: number): { x: number; y: number } => p.toScreen({ x: box.x0 + (x / W) * bw, y: box.y1 - (y / H) * bh });
  const seg = b.seg;
  const ctx = p.ctx;
  ctx.save();
  ctx.lineWidth = 1;
  // a light line under the dashes, so the edge shows on dark pictures too
  ctx.beginPath();
  for (let i = 0; i < seg.length; i += 4) {
    const s = at(seg[i], seg[i + 1]);
    const e = at(seg[i + 2], seg[i + 3]);
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(e.x, e.y);
  }
  ctx.strokeStyle = "#ffffff";
  ctx.setLineDash([]);
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < seg.length; i += 4) {
    const s = at(seg[i], seg[i + 1]);
    const e = at(seg[i + 2], seg[i + 3]);
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(e.x, e.y);
  }
  ctx.strokeStyle = "#000000";
  ctx.setLineDash([4, 4]);
  ctx.lineDashOffset = Math.floor(performance.now() / STEP_MS) % 8;
  ctx.stroke();
  ctx.restore();
}

let listening = false;

/** Keeps the timer and the redraw in step with the selection: dashes move only while there is one. */
function track(): void {
  if (pixelSelection()) {
    if (!timer) timer = window.setInterval(() => redraw?.(), STEP_MS);
  } else if (timer) {
    window.clearInterval(timer);
    timer = 0;
  }
  redraw?.();
}

if (!listening) {
  listening = true;
  onPixelSelection(track);
  registerOverlay(drawAnts);
}
