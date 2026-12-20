// Check-only: main's moonPhases.ts calendar geometry (the month grid's cells and discs, the one-row strip's discs and marked
// rectangles, the year's rows and discs), frozen here so moonPhasesWasm.check.ts can compare the routed geometry with the code
// as it was before the module. Nothing in the editor imports this.

import type { Pt } from "@rodeo.build/vwx";
import { daysInMonth } from "@rodeo.build/astro/astro";
import { pt } from "../draw.ts";

const GRID_ROW = 1.42;
const GRID_DISC = 0.36;

function monthGridMain(year: number, month: number): { column: number; days: number } {
  const days = daysInMonth(year, month);
  const column = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  return { column, days };
}

function gridDiscMain(year: number, month: number, day: number, size: number): { centre: Pt; radius: number } {
  const cw = size / 7;
  const i = monthGridMain(year, month).column + day - 1;
  return { centre: pt(((i % 7) + 0.5) * cw, -Math.floor(i / 7) * cw * GRID_ROW - cw * 0.6), radius: cw * GRID_DISC };
}

export interface GridMain {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  centre: Pt;
  radius: number;
  below: number;
}

export function gridMain(size: number, year: number, month: number): GridMain[] {
  const cw = size / 7;
  const ch = cw * GRID_ROW;
  const first = monthGridMain(year, month).column;
  const out: GridMain[] = [];
  for (let day = 1; day <= monthGridMain(year, month).days; day++) {
    const i = first + day - 1;
    const x0 = (i % 7) * cw;
    const x1 = x0 + cw;
    const y1 = -Math.floor(i / 7) * ch;
    const y0 = y1 - ch;
    const { centre: c, radius: r } = gridDiscMain(year, month, day, size);
    out.push({ x0, y0, x1, y1, centre: c, radius: r, below: c.y - r * 1.25 - 0.6 });
  }
  return out;
}

export interface StripMain {
  centre: Pt;
  radius: number;
  numTop: number;
  rect: [number, number, number, number];
  ring: number;
}

export function stripMain(size: number, small: number, days: number): StripMain[] {
  const cw = size / days;
  const r = cw * 0.46;
  const cy = -small * 1.8 - r;
  const numTop = cy - r - 0.6;
  const out: StripMain[] = [];
  for (let day = 1; day <= days; day++) {
    const cx = (day - 0.5) * cw;
    out.push({ centre: pt(cx, cy), radius: r, numTop, rect: [cx - cw / 2 + 0.15, numTop - small * 1.4, cx + cw / 2 - 0.15, small * 0.3], ring: r * 1.25 });
  }
  return out;
}

export interface YearMain {
  lw: number;
  cw: number;
  rh: number;
  r: number;
  rowY: number[];
  days: { month: number; day: number; centre: Pt; radius: number; ring: number; rect: [number, number, number, number] }[];
}

export function yearMain(size: number, small: number, labels: boolean, months: readonly number[]): YearMain {
  const lw = labels ? small * 3.4 : 0;
  const cw = (size - lw) / 31;
  const rh = cw * 1.3;
  const r = cw * 0.4;
  const band = small * 3.2;
  const rowY = (m: number): number => -band - rh * (m - 0.5);
  const days: YearMain["days"] = [];
  months.forEach((count, mi) => {
    const m = mi + 1;
    const y = rowY(m);
    for (let d = 1; d <= count; d++) {
      const x0 = lw + (d - 1) * cw;
      days.push({ month: m, day: d, centre: pt(x0 + cw / 2, y), radius: r, ring: r * 1.12, rect: [x0 + 0.1, y - rh / 2, x0 + cw - 0.1, y + rh / 2] });
    }
  });
  return { lw, cw, rh, r, rowY: Array.from({ length: 12 }, (_, i) => rowY(i + 1)), days };
}
