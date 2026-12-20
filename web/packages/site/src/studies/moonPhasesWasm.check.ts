// Checks the moon phase calendar's cells (studies/moonPhases.ts) under Node: site.wasm's module 36 (ops 3601 to 3603,
// ../../rust/src/moon_calendar.rs) against the TypeScript bodies and against main's geometry frozen in moonPhasesMain.ref.ts,
// the same values to the bit. Inputs: every month of 2024 to 2027 (leap years and the weekday of each 1st) at seeded sizes,
// the strip at 28 to 31 days with seeded small sizes, the year at seeded sizes with labels on and off, and the degenerate
// cases: a zero size, a zero small size, and a size of 1. Each pass runs twice: with the module in use (its answers also
// asked of wasm.strict), then with it off. Run from web/:
//   npx tsx packages/site/src/studies/moonPhasesWasm.check.ts </dev/null

import type { Pt } from "@rodeo.build/vwx";
import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { gridCells, gridCellsTs, stripCells, stripCellsTs, yearCells, yearCellsTs, type GridCell, type StripCell, type YearFrame } from "./moonPhases.ts";
import { gridMain, stripMain, yearMain } from "./moonPhasesMain.ref.ts";

let failures = 0;
let comparisons = 0;
let answered = 0;
function check(ok: boolean, what: string): void {
  comparisons++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const same = (a: number, b: number): boolean => Object.is(a, b);
const samePt = (a: Pt, b: Pt): boolean => same(a.x, b.x) && same(a.y, b.y);
const sameList = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => same(v, b[i]!));

function gridDiffers(got: readonly GridCell[], want: ReturnType<typeof gridMain>): string | null {
  if (got.length !== want.length) return "day count";
  for (let i = 0; i < want.length; i++) {
    const g = got[i]!;
    const w = want[i]!;
    if (!same(g.x0, w.x0) || !same(g.y0, w.y0) || !same(g.x1, w.x1) || !same(g.y1, w.y1)) return `day ${i + 1} cell`;
    if (!samePt(g.centre, w.centre) || !same(g.radius, w.radius)) return `day ${i + 1} disc`;
    if (!same(g.below, w.below)) return `day ${i + 1} words`;
  }
  return null;
}

function stripDiffers(got: readonly StripCell[], want: ReturnType<typeof stripMain>): string | null {
  if (got.length !== want.length) return "day count";
  for (let i = 0; i < want.length; i++) {
    const g = got[i]!;
    const w = want[i]!;
    if (!samePt(g.centre, w.centre) || !same(g.radius, w.radius) || !same(g.numTop, w.numTop) || !same(g.ring, w.ring)) return `day ${i + 1}`;
    if (!sameList(g.rect, w.rect)) return `day ${i + 1} rectangle`;
  }
  return null;
}

function yearDiffers(got: YearFrame, want: ReturnType<typeof yearMain>): string | null {
  if (!same(got.lw, want.lw) || !same(got.cw, want.cw) || !same(got.rh, want.rh) || !same(got.r, want.r)) return "the year's sizes";
  if (!sameList(got.rowY, want.rowY)) return "row heights";
  if (got.days.length !== want.days.length) return "day count";
  for (let i = 0; i < want.days.length; i++) {
    const g = got.days[i]!;
    const w = want.days[i]!;
    if (g.month !== w.month || g.day !== w.day) return `day ${i} date`;
    if (!samePt(g.centre, w.centre) || !same(g.radius, w.radius) || !same(g.ring, w.ring)) return `${w.month}/${w.day} disc`;
    if (!sameList(g.rect, w.rect)) return `${w.month}/${w.day} rectangle`;
  }
  return null;
}

const rnd = prng(20261225);
const sizes = [0, 1, 7, 60, 170, 300];

function pass(mode: "module" | "typescript"): { frames: number } {
  let frames = 0;
  const run = (label: string, fn: () => string | null, ts: () => string | null) => {
    const d = fn();
    check(d === null, `${mode} routed, ${label}: ${d ?? "same"}`);
    const d0 = ts();
    check(d0 === null, `${mode} TypeScript body, ${label}: ${d0 ?? "same"}`);
    frames++;
  };
  // the month grid: every month of four years, at a seeded size
  for (const year of [2024, 2025, 2026, 2027]) {
    for (let month = 1; month <= 12; month++) {
      const size = sizes[Math.floor(rnd() * sizes.length)]! + rnd() * 40;
      const label = `${year}-${month} at ${size.toFixed(3)}`;
      const want = gridMain(size, year, month);
      run(`grid ${label}`, () => gridDiffers(gridCells(size, year, month), want), () => gridDiffers(gridCellsTs(size, year, month), want));
      if (mode === "module") {
        const first = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
        const days = want.length;
        const direct = wasm.strict(3601, [Float64Array.of(size, 0, 0, first, days, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)]);
        if (direct instanceof Float64Array) {
          answered++;
          const cells: GridCell[] = want.map((_, i) => ({ x0: direct[8 * i]!, y0: direct[8 * i + 1]!, x1: direct[8 * i + 2]!, y1: direct[8 * i + 3]!, centre: { x: direct[8 * i + 4]!, y: direct[8 * i + 5]! }, radius: direct[8 * i + 6]!, below: direct[8 * i + 7]! }));
          check(gridDiffers(cells, want) === null, `module answer, grid ${label}`);
        }
      }
    }
  }
  // the strip: 28 to 31 days at seeded sizes and small sizes
  for (let i = 0; i < 80; i++) {
    const days = 28 + Math.floor(rnd() * 4);
    const size = sizes[Math.floor(rnd() * sizes.length)]! + rnd() * 60;
    const small = [0, 1.5, 3, 5.5][Math.floor(rnd() * 4)]!;
    const label = `strip ${days} days, size ${size.toFixed(3)}, small ${small}`;
    const want = stripMain(size, small, days);
    run(label, () => stripDiffers(stripCells(size, small, days), want), () => stripDiffers(stripCellsTs(size, small, days), want));
  }
  // the year: seeded sizes, labels on and off, the months' day counts
  for (let i = 0; i < 80; i++) {
    const size = sizes[Math.floor(rnd() * sizes.length)]! + rnd() * 200;
    const small = [0, 2, 4.5][Math.floor(rnd() * 3)]!;
    const labels = rnd() < 0.5;
    const months = Array.from({ length: 12 }, () => 28 + Math.floor(rnd() * 4));
    const label = `year at ${size.toFixed(3)}, small ${small}, labels ${labels}`;
    const want = yearMain(size, small, labels, months);
    run(label, () => yearDiffers(yearCells(size, small, labels, months), want), () => yearDiffers(yearCellsTs(size, small, labels, months), want));
  }
  return { frames };
}

const inModule = pass("module");
await wasm.use(null);
check(!wasm.inUse(), "the module is off for the TypeScript pass");
const inTs = pass("typescript");

console.log(`${comparisons} comparisons (module pass ${inModule.frames} cases; TypeScript pass ${inTs.frames}; ${answered} strict module answers); ${failures} failures`);
