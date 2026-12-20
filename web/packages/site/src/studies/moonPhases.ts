// The moon phase calendar's cells and discs, moved from kinds/moonPhases.ts: each day's cell rectangle, its disc's centre and
// radius, and the positions the words and the rings sit at, for the month grid, the one-row strip and the year's twelve rows.
// gridCells, stripCells and yearCells each route to site.wasm (module 36, ops 3601 to 3603, ../../rust/src/moon_calendar.rs),
// one call a frame; the ...Ts bodies are what the module answers to the bit. The phases (astro), the words, the rings' pens and
// the labels stay in the editor's kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { daysInMonth } from "@rodeo.build/astro/astro";
import { pt } from "../draw.ts";
import { wasm } from "../wasm.ts";

/** A grid cell is this many cell widths tall, and its disc this many across the radius. */
export const GRID_ROW = 1.42;
export const GRID_DISC = 0.36;

/** The weekday of a month's 1st (0 Monday to 6 Sunday), its day count, and how many week rows it needs. */
export function monthGrid(year: number, month: number): { readonly column: number; readonly days: number; readonly rows: number } {
  const days = daysInMonth(year, month);
  const column = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  return { column, days, rows: Math.ceil((column + days) / 7) };
}

/** Where a day's disc sits in a month grid of width `size` (its top left at the origin), and its radius. */
export function gridDisc(year: number, month: number, day: number, size: number): { readonly centre: Pt; readonly radius: number } {
  const cw = size / 7;
  const i = monthGrid(year, month).column + day - 1;
  return { centre: pt(((i % 7) + 0.5) * cw, -Math.floor(i / 7) * cw * GRID_ROW - cw * 0.6), radius: cw * GRID_DISC };
}

/** A day of the month grid: its cell (x0, y0 bottom left to x1, y1 top right), its disc, and the top of its words' stack. */
export interface GridCell {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly centre: Pt;
  readonly radius: number;
  /** where the words under the disc start (the lit share first, then the named phases going down) */
  readonly below: number;
}

/** A day of the one-row strip: its disc, the top of its number, and its marked rectangle. */
export interface StripCell {
  readonly centre: Pt;
  readonly radius: number;
  readonly numTop: number;
  readonly rect: readonly [number, number, number, number];
  /** the event ring's radius */
  readonly ring: number;
}

/** A day of the year's rows: its month and day, its disc's centre and radius, its event ring and its marked rectangle. */
export interface YearCell {
  readonly month: number;
  readonly day: number;
  readonly centre: Pt;
  readonly radius: number;
  readonly ring: number;
  readonly rect: readonly [number, number, number, number];
}

export interface YearFrame {
  /** the labels' width, a day's width and a row's height, the disc's radius, and each month's row (y) */
  readonly lw: number;
  readonly cw: number;
  readonly rh: number;
  readonly r: number;
  readonly rowY: readonly number[];
  readonly days: readonly YearCell[];
}

/** The calendar's input as one Float64Array: size, small, labels, first, days, then the twelve months' day counts. */
function header(size: number, small: number, labels: boolean, first: number, days: number, months: readonly number[]): Float64Array {
  const f = new Float64Array(17);
  f[0] = size;
  f[1] = small;
  f[2] = labels ? 1 : 0;
  f[3] = first;
  f[4] = days;
  for (let m = 0; m < 12; m++) f[5 + m] = months[m] ?? 0;
  return f;
}

// --- the month grid (op 3601)

export function gridCellsTs(size: number, year: number, month: number): GridCell[] {
  const cw = size / 7;
  const ch = cw * GRID_ROW;
  const first = monthGrid(year, month).column;
  const days = daysInMonth(year, month);
  const out: GridCell[] = [];
  for (let day = 1; day <= days; day++) {
    const i = first + day - 1;
    const x0 = (i % 7) * cw;
    const x1 = x0 + cw;
    const y1 = -Math.floor(i / 7) * ch;
    const y0 = y1 - ch;
    const { centre: c, radius: r } = gridDisc(year, month, day, size);
    out.push({ x0, y0, x1, y1, centre: c, radius: r, below: c.y - r * 1.25 - 0.6 });
  }
  return out;
}

export function gridCells(size: number, year: number, month: number): GridCell[] {
  const first = monthGrid(year, month).column;
  const days = daysInMonth(year, month);
  const out = wasm.call(3601, [header(size, 0, false, first, days, [])]);
  if (out === NO_WASM) return gridCellsTs(size, year, month);
  const f = out as Float64Array;
  const cells: GridCell[] = [];
  for (let d = 0; d < days; d++) {
    const b = 8 * d;
    cells.push({ x0: f[b]!, y0: f[b + 1]!, x1: f[b + 2]!, y1: f[b + 3]!, centre: pt(f[b + 4]!, f[b + 5]!), radius: f[b + 6]!, below: f[b + 7]! });
  }
  return cells;
}

// --- the one-row strip (op 3602)

export function stripCellsTs(size: number, small: number, days: number): StripCell[] {
  const cw = size / days;
  const r = cw * 0.46;
  const cy = -small * 1.8 - r;
  const numTop = cy - r - 0.6;
  const out: StripCell[] = [];
  for (let day = 1; day <= days; day++) {
    const cx = (day - 0.5) * cw;
    out.push({
      centre: pt(cx, cy),
      radius: r,
      numTop,
      rect: [cx - cw / 2 + 0.15, numTop - small * 1.4, cx + cw / 2 - 0.15, small * 0.3],
      ring: r * 1.25,
    });
  }
  return out;
}

export function stripCells(size: number, small: number, days: number): StripCell[] {
  const out = wasm.call(3602, [header(size, small, false, 0, days, [])]);
  if (out === NO_WASM) return stripCellsTs(size, small, days);
  const f = out as Float64Array;
  const cells: StripCell[] = [];
  for (let d = 0; d < days; d++) {
    const b = 9 * d;
    cells.push({
      centre: pt(f[b]!, f[b + 1]!),
      radius: f[b + 2]!,
      numTop: f[b + 3]!,
      rect: [f[b + 4]!, f[b + 5]!, f[b + 6]!, f[b + 7]!],
      ring: f[b + 8]!,
    });
  }
  return cells;
}

// --- the year's rows (op 3603)

export function yearCellsTs(size: number, small: number, labels: boolean, months: readonly number[]): YearFrame {
  const lw = labels ? small * 3.4 : 0;
  const cw = (size - lw) / 31;
  const rh = cw * 1.3;
  const r = cw * 0.4;
  const band = small * 3.2;
  const rowY = (m: number): number => -band - rh * (m - 0.5);
  const days: YearCell[] = [];
  months.forEach((count, mi) => {
    const m = mi + 1;
    const y = rowY(m);
    for (let d = 1; d <= count; d++) {
      const x0 = lw + (d - 1) * cw;
      days.push({
        month: m,
        day: d,
        centre: pt(x0 + cw / 2, y),
        radius: r,
        ring: r * 1.12,
        rect: [x0 + 0.1, y - rh / 2, x0 + cw - 0.1, y + rh / 2],
      });
    }
  });
  return { lw, cw, rh, r, rowY: Array.from({ length: 12 }, (_, i) => rowY(i + 1)), days };
}

export function yearCells(size: number, small: number, labels: boolean, months: readonly number[]): YearFrame {
  const out = wasm.call(3603, [header(size, small, labels, 0, 0, months)]);
  if (out === NO_WASM) return yearCellsTs(size, small, labels, months);
  const f = out as Float64Array;
  const lw = f[0]!;
  const cw = f[1]!;
  const rh = f[2]!;
  const r = f[3]!;
  const rowY = Array.from(f.subarray(4, 16));
  const days: YearCell[] = [];
  let at = 16;
  const total = months.reduce((a, b) => a + b, 0);
  for (let j = 0; j < total; j++) {
    days.push({
      month: f[at]!,
      day: f[at + 1]!,
      centre: pt(f[at + 2]!, f[at + 3]!),
      radius: f[at + 4]!,
      ring: f[at + 5]!,
      rect: [f[at + 6]!, f[at + 7]!, f[at + 8]!, f[at + 9]!],
    });
    at += 10;
  }
  return { lw, cw, rh, r, rowY, days };
}
