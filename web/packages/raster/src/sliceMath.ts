// The Slice tools' geometry, in whole canvas pixels (x to the right, y down from the canvas's top-left):
// a user slice's rectangle, the auto slices the rest of the canvas is cut into (the rows and columns
// left around the user slices, along their edges), the numbers the slices are shown with (reading
// order, top to bottom then left to right), the drags that draw, move and resize a slice, the
// Divide, the slices made from guides and the cut of one slice's pixels out of a picture. Pure, so
// sliceMath.check.ts covers it; the tool (sliceTool.ts) and its overlay (sliceOverlay.ts) use it.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A rectangle of whole pixels: x0 < x1 and y0 < y1, inside the canvas. */
export interface PxRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** A point in canvas pixels (fractional while dragged). */
export interface PxPoint {
  readonly x: number;
  readonly y: number;
}

/** The eight handles: corners and the middle of each side. */
export type SliceHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** How a dragged slice is sized (Slice Tool's Style). */
export type SliceStyle = "normal" | "aspect" | "size";

/** One slice as the numbering sees it: a user slice (with its id) or an auto slice (no id). */
export interface NumberedSlice {
  readonly kind: "user" | "auto";
  /** the user slice's id; null for an auto slice */
  readonly id: string | null;
  readonly rect: PxRect;
  /** 1 for the first slice in reading order; shown as "01" */
  readonly number: number;
}

/** The numbers shown on slices: at least two digits, "01", "02"… "100". */
export function numberLabel(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** A rectangle's width and height in pixels. */
export function sizeOf(r: PxRect): { w: number; h: number } {
  return { w: r.x1 - r.x0, h: r.y1 - r.y0 };
}

/** True when a point (pixels) lies in the rectangle, edges included. */
export function containsPoint(r: PxRect, p: PxPoint): boolean {
  return p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
}

/** True when the two rectangles share some area. */
export function overlaps(a: PxRect, b: PxRect): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** A rectangle with its corners in order and kept inside a w × h canvas. */
export function clampRect(r: PxRect, w: number, h: number): PxRect {
  const x0 = Math.max(0, Math.min(r.x0, r.x1));
  const x1 = Math.min(w, Math.max(r.x0, r.x1));
  const y0 = Math.max(0, Math.min(r.y0, r.y1));
  const y1 = Math.min(h, Math.max(r.y0, r.y1));
  return { x0, y0, x1, y1 };
}

/** The whole-pixel rectangle a drag from `a` to `b` covers: floor of the low corner, ceiling of the high, kept in the canvas; null when it has no area. */
export function snapRect(a: PxPoint, b: PxPoint, w: number, h: number): PxRect | null {
  const r = clampRect(
    { x0: Math.floor(Math.min(a.x, b.x)), y0: Math.floor(Math.min(a.y, b.y)), x1: Math.ceil(Math.max(a.x, b.x)), y1: Math.ceil(Math.max(a.y, b.y)) },
    w,
    h,
  );
  return r.x1 - r.x0 >= 1 && r.y1 - r.y0 >= 1 ? r : null;
}

/**
 * A drag under Fixed Aspect Ratio: the rectangle from the anchor `a` towards `b` that keeps the
 * ratio `rw`:`rh`, as large as the drag reaches, on the side the drag went. Null when it has no area.
 */
export function aspectRect(a: PxPoint, b: PxPoint, rw: number, rh: number, w: number, h: number): PxRect | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // the scale the drag reaches in both directions, the larger one wins
  const scale = Math.max(Math.abs(dx) / rw, Math.abs(dy) / rh);
  const sw = Math.max(1, Math.round(scale * rw));
  const sh = Math.max(1, Math.round(scale * rh));
  const x0 = dx < 0 ? a.x - sw : a.x;
  const y0 = dy < 0 ? a.y - sh : a.y;
  const r = clampRect({ x0: Math.round(x0), y0: Math.round(y0), x1: Math.round(x0) + sw, y1: Math.round(y0) + sh }, w, h);
  return r.x1 - r.x0 >= 1 && r.y1 - r.y0 >= 1 ? r : null;
}

/** A rectangle of a fixed size whose top-left corner is at `at` (moved in to keep it on the canvas). */
export function sizeRect(at: PxPoint, sw: number, sh: number, w: number, h: number): PxRect {
  const width = Math.max(1, Math.min(Math.round(sw), w));
  const height = Math.max(1, Math.min(Math.round(sh), h));
  const x0 = Math.max(0, Math.min(Math.floor(at.x), w - width));
  const y0 = Math.max(0, Math.min(Math.floor(at.y), h - height));
  return { x0, y0, x1: x0 + width, y1: y0 + height };
}

/** The rectangle moved by whole pixels (dx, dy), kept on the canvas (its size stays). */
export function moveRect(r: PxRect, dx: number, dy: number, w: number, h: number): PxRect {
  const { w: rw, h: rh } = sizeOf(r);
  const x0 = Math.max(0, Math.min(Math.round(r.x0 + dx), w - rw));
  const y0 = Math.max(0, Math.min(Math.round(r.y0 + dy), h - rh));
  return { x0, y0, x1: x0 + rw, y1: y0 + rh };
}

/** The eight handles of a rectangle, in pixels. */
export function handlePoints(r: PxRect): { readonly id: SliceHandle; readonly x: number; readonly y: number }[] {
  const mx = (r.x0 + r.x1) / 2;
  const my = (r.y0 + r.y1) / 2;
  return [
    { id: "nw", x: r.x0, y: r.y0 },
    { id: "n", x: mx, y: r.y0 },
    { id: "ne", x: r.x1, y: r.y0 },
    { id: "e", x: r.x1, y: my },
    { id: "se", x: r.x1, y: r.y1 },
    { id: "s", x: mx, y: r.y1 },
    { id: "sw", x: r.x0, y: r.y1 },
    { id: "w", x: r.x0, y: my },
  ];
}

/** The handle under a point, within `tol` pixels; null when none is. */
export function handleAt(r: PxRect, p: PxPoint, tol: number): SliceHandle | null {
  for (const h of handlePoints(r)) {
    if (Math.abs(h.x - p.x) <= tol && Math.abs(h.y - p.y) <= tol) return h.id;
  }
  return null;
}

/**
 * The rectangle after a handle is dragged to `to`: the sides the handle moves are set to the
 * point (whole pixels), the others stay; a side dragged past its opposite side turns the
 * rectangle over, and it is kept on the canvas with at least one pixel.
 */
export function resizeRect(r: PxRect, handle: SliceHandle, to: PxPoint, w: number, h: number): PxRect {
  let x0 = r.x0;
  let x1 = r.x1;
  let y0 = r.y0;
  let y1 = r.y1;
  const px = Math.round(to.x);
  const py = Math.round(to.y);
  if (handle.includes("w")) x0 = px;
  if (handle.includes("e")) x1 = px;
  if (handle.includes("n")) y0 = py;
  if (handle.includes("s")) y1 = py;
  // turned over when dragged past the opposite side, then kept on the canvas with one pixel at least
  const lo = clampRect({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0: Math.min(y0, y1), y1: Math.max(y0, y1) }, w, h);
  return {
    x0: Math.min(lo.x0, Math.max(0, w - 1)),
    x1: Math.max(lo.x1, Math.min(w, lo.x0 + 1)),
    y0: Math.min(lo.y0, Math.max(0, h - 1)),
    y1: Math.max(lo.y1, Math.min(h, lo.y0 + 1)),
  };
}

/**
 * The auto slices, as Photoshop cuts them. The canvas is cut into horizontal bands at every user
 * slice's top and bottom edge. A band no user slice spans is one auto slice the full width. A band
 * a user slice spans is cut only at the left and right edges of the user slices spanning it, and
 * the gaps between them are auto slices. Then two auto slices one above the other with the same
 * left and right edges merge into one. Reading order is left to the numbering.
 */
export function autoSlices(w: number, h: number, users: readonly PxRect[]): PxRect[] {
  // one call to the module for the whole set (rust/src/slice.rs, op 1301), for whole canvas sizes and finite edges
  if (Number.isInteger(w) && w >= 0 && Number.isInteger(h) && h >= 0 && users.every((u) => Number.isFinite(u.x0) && Number.isFinite(u.y0) && Number.isFinite(u.x1) && Number.isFinite(u.y1))) {
    const flat = new Float64Array(users.length * 4);
    users.forEach((u, i) => {
      flat[i * 4] = u.x0;
      flat[i * 4 + 1] = u.y0;
      flat[i * 4 + 2] = u.x1;
      flat[i * 4 + 3] = u.y1;
    });
    const out = wasm.call(1301, [w, h, flat]);
    if (out !== NO_WASM) {
      const f = out as Float64Array;
      const pieces: PxRect[] = [];
      for (let i = 0; i < f.length; i += 4) pieces.push({ x0: f[i], x1: f[i + 2], y0: f[i + 1], y1: f[i + 3] });
      return pieces;
    }
  }
  return autoSlicesTs(w, h, users);
}

/** autoSlices' TypeScript body. */
export function autoSlicesTs(w: number, h: number, users: readonly PxRect[]): PxRect[] {
  const ys = uniqueSorted([0, h, ...users.flatMap((u) => [u.y0, u.y1])].filter((v) => v >= 0 && v <= h));
  // each band's pieces, as [x0, x1] pairs, top band first
  const bands: { y0: number; y1: number; spans: [number, number][] }[] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    const y0 = ys[j];
    const y1 = ys[j + 1];
    // a user slice spans the band when it covers it top to bottom (the band edges are all user edges)
    const spanning = users.filter((u) => u.y0 <= y0 && u.y1 >= y1);
    const xs = uniqueSorted([0, w, ...spanning.flatMap((u) => [u.x0, u.x1])].filter((v) => v >= 0 && v <= w));
    const spans: [number, number][] = [];
    for (let i = 0; i + 1 < xs.length; i++) {
      const cx = (xs[i] + xs[i + 1]) / 2;
      const cy = (y0 + y1) / 2;
      if (!spanning.some((u) => containsPoint(u, { x: cx, y: cy }))) spans.push([xs[i], xs[i + 1]]);
    }
    bands.push({ y0, y1, spans });
  }
  // merge a piece into the piece above it when both have the same left and right edges
  const out: { x0: number; x1: number; y0: number; y1: number }[] = [];
  let above: { x0: number; x1: number; y0: number; y1: number }[] = [];
  for (const band of bands) {
    const current: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (const [x0, x1] of band.spans) {
      const match = above.find((p) => p.x0 === x0 && p.x1 === x1 && p.y1 === band.y0);
      if (match) {
        match.y1 = band.y1;
        current.push(match);
      } else {
        const piece = { x0, x1, y0: band.y0, y1: band.y1 };
        out.push(piece);
        current.push(piece);
      }
    }
    above = current;
  }
  return out;
}

/** Sorted numbers without repeats. */
function uniqueSorted(values: readonly number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}

/**
 * Every slice numbered in reading order: top to bottom, then left to right (a user slice and an
 * auto slice with the same top and left take the user slice first).
 */
export function numberSlices(users: readonly { readonly id: string; readonly rect: PxRect }[], autos: readonly PxRect[]): NumberedSlice[] {
  const all: { kind: "user" | "auto"; id: string | null; rect: PxRect }[] = [
    ...users.map((u) => ({ kind: "user" as const, id: u.id, rect: u.rect })),
    ...autos.map((r) => ({ kind: "auto" as const, id: null, rect: r })),
  ];
  all.sort((a, b) => a.rect.y0 - b.rect.y0 || a.rect.x0 - b.rect.x0 || (a.kind === b.kind ? 0 : a.kind === "user" ? -1 : 1));
  return all.map((s, i) => ({ kind: s.kind, id: s.id, rect: s.rect, number: i + 1 }));
}

/**
 * Divides a rectangle into `n` equal parts across (`horizontal`: stacked top to bottom) or down
 * the other way, each a whole number of pixels; null when it can't be cut into `n` parts of one
 * pixel or more.
 */
export function divideRect(r: PxRect, n: number, horizontal: boolean): PxRect[] | null {
  const { w, h } = sizeOf(r);
  const length = horizontal ? h : w;
  if (!Number.isInteger(n) || n < 2 || n > length) return null;
  const out: PxRect[] = [];
  for (let k = 0; k < n; k++) {
    const from = Math.round((k * length) / n);
    const to = Math.round(((k + 1) * length) / n);
    if (horizontal) out.push({ x0: r.x0, x1: r.x1, y0: r.y0 + from, y1: r.y0 + to });
    else out.push({ x0: r.x0 + from, x1: r.x0 + to, y0: r.y0, y1: r.y1 });
  }
  return out;
}

/**
 * The grid of slices cut by vertical lines at `xs` and horizontal ones at `ys` (pixels), across a
 * w × h canvas: Slices From Guides. Cut lines outside the canvas or repeated are dropped.
 */
export function gridFromCuts(xs: readonly number[], ys: readonly number[], w: number, h: number): PxRect[] {
  const cx = uniqueSorted([0, w, ...xs.map((v) => Math.round(v))].filter((v) => v >= 0 && v <= w));
  const cy = uniqueSorted([0, h, ...ys.map((v) => Math.round(v))].filter((v) => v >= 0 && v <= h));
  const out: PxRect[] = [];
  for (let j = 0; j + 1 < cy.length; j++) {
    for (let i = 0; i + 1 < cx.length; i++) out.push({ x0: cx[i], x1: cx[i + 1], y0: cy[j], y1: cy[j + 1] });
  }
  return out;
}

/** The default name of a slice: the file's base name and its number, "logo_01". */
export function defaultSliceName(base: string, n: number): string {
  return `${base}_${numberLabel(n)}`;
}

/**
 * Names made unique in order: a name used before gets " 2", " 3"… (Export Slices writes one file
 * a name, so two slices never share one).
 */
export function uniqueNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base = name.trim() === "" ? "Slice" : name.trim();
    let candidate = base;
    let k = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${base}_${k}`;
      k++;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/** The pixels of a rectangle cut from straight RGBA pixels of a `w`-pixel-wide picture. */
export function cropRgba(src: Uint8ClampedArray, w: number, r: PxRect): Uint8ClampedArray {
  const { w: rw, h: rh } = sizeOf(r);
  const out = new Uint8ClampedArray(rw * rh * 4);
  for (let y = 0; y < rh; y++) {
    const from = ((r.y0 + y) * w + r.x0) * 4;
    out.set(src.subarray(from, from + rw * 4), y * rw * 4);
  }
  return out;
}
