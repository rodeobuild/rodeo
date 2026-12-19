// Checks agent.wasm (the Rust in ../rust/src/plan.rs, operation 14: findDimensions, with the grid in ../rust/src/grid.rs)
// against plan.ts's findDimensionsTs: the same count of dimension lines and the same uses on every line, on seeded
// made-up line work: dimension lines with slanted ticks at either side, extension lines at their ends, dimensions
// that touch walls, ticks that touch other lines, lines already used, short and long lines, dims with no ticks, and
// non-finite coordinates (which the module hands to the TypeScript). Then times the TypeScript against the module on
// 2,000 lines. Run from web/:
//   npx tsx packages/agent/src/planDimsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { findDimensions, findDimensionsTs, Grid, type Line } from "./plan.ts";

type HintOf = Line["hint"];
type UseOf = Line["use"];

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;

function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../agent.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `agent.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rnd = prng(20261223);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const pt = (x: number, y: number): Pt => ({ x, y });

function line(a: Pt, b: Pt, hint: HintOf = "", use: UseOf = ""): Line {
  return { a, b, len: Math.hypot(b.x - a.x, b.y - a.y), src: [], hint, fam: -1, x0: 0, x1: 0, y0: 0, y1: 0, use };
}

/** A dimension line along x of length `len` at `y`, with `ticks` slashes across its middle, and extension lines at its ends. */
function dimension(x: number, y: number, len: number, ticks: number, withExt: boolean): Line[] {
  const tagged = rnd() < 0.5;
  const out: Line[] = [tagged ? line(pt(x, y), pt(x + len, y), "dim", "dim") : line(pt(x, y), pt(x + len, y))];
  for (let k = 0; k < ticks; k++) {
    const cx = x + len * between(0.35, 0.65);
    const d = between(30, 120);
    const s = rnd() < 0.5 ? 1 : -1;
    const ang = (pick([45, 45, 40, 50, 60, 135]) * Math.PI) / 180;
    out.push(line(pt(cx - (d / 2) * Math.cos(ang), y - (d / 2) * Math.sin(ang) * s), pt(cx + (d / 2) * Math.cos(ang), y + (d / 2) * Math.sin(ang) * s), rnd() < 0.8 ? "" : "wall"));
  }
  if (withExt) {
    out.push(line(pt(x, y - 150), pt(x, y + 40), rnd() < 0.8 ? "" : "wall"));
    out.push(line(pt(x + len, y - 150), pt(x + len, y + 40), ""));
  }
  return out;
}

/** Made-up work: dimensions and walls and noise, placed at random in a box of `span`. */
function drawing(n: number, span: number): Line[] {
  const out: Line[] = [];
  for (let k = 0; k < n; k++) {
    const x = between(-span, span);
    const y = between(-span, span);
    const kind = rnd();
    if (kind < 0.35) out.push(...dimension(x, y, between(200, 2500), Math.floor(between(0, 4)), rnd() < 0.7));
    else if (kind < 0.5) out.push(line(pt(x, y), pt(x + between(50, 900), y + between(-2, 2)), "wall"));
    else if (kind < 0.6) out.push(line(pt(x, y), pt(x + between(1, 400), y + between(1, 400)), pick(["", "dim", "hatch", "stair"] as const)));
    else out.push(line(pt(x, y), pt(x + between(-300, 300), y + between(-300, 300)), pick(["", "", "dim", "wall"] as const), rnd() < 0.1 ? "stair" : ""));
  }
  return out;
}

/** The grid of the lines' own segments, as readPlan builds it (its cell from the extent). */
function gridOf(lines: Line[]): Grid {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const l of lines) {
    for (const p of [l.a, l.b]) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  }
  if (!lines.length) {
    x0 = 0;
    y0 = 0;
    x1 = 0;
    y1 = 0;
  }
  const cell = Math.max(250, Math.max(x1 - x0, y1 - y0, 1) / 300);
  const g = new Grid(x0, y0, cell, lines.length);
  lines.forEach((l, k) => g.segment(k, l.a, l.b, 0));
  return g;
}

function copyOf(lines: Line[]): Line[] {
  return lines.map((l) => ({ ...l, a: { ...l.a }, b: { ...l.b }, src: [...l.src] }));
}

function usesOf(lines: Line[]): unknown[] {
  return lines.map((l) => ({ use: l.use, a: l.a, b: l.b }));
}

function wire(lines: Line[]): unknown[] {
  return lines.map((l) => ({ ax: l.a.x, ay: l.a.y, bx: l.b.x, by: l.b.y, len: l.len, hint: l.hint, use: l.use }));
}

function compare(name: string, make: () => Line[]): void {
  cases++;
  const base = make();
  // the module's own answer first, so a hand-off is seen as one (the wrapper below then runs the TypeScript)
  const probe = copyOf(base);
  const probeGrid = gridOf(probe);
  try {
    wasm.strict(14, [wire(probe), { x0: probeGrid.x0, y0: probeGrid.y0, size: probeGrid.size }]);
  } catch (err) {
    // a line with a non-finite number or a lone surrogate is handed to the TypeScript
    if (err instanceof HandedToTypeScript || (err instanceof Error && err.message.includes("unpaired surrogate"))) {
      handed++;
      return;
    }
    throw err;
  }
  const tsLines = copyOf(base);
  const modLines = copyOf(base);
  const tsFound = findDimensionsTs(tsLines, gridOf(tsLines));
  const modFound = findDimensions(modLines, gridOf(modLines));
  check(tsFound === modFound, `${name} found: TypeScript ${tsFound}, module ${modFound}`);
  const d = differ(usesOf(tsLines), usesOf(modLines));
  check(d === "", `${name} uses: ${d}`);
  if (tsFound > 0) nonEmpty++;
}

// ---- made-up line work ----------------------------------------------------------------

compare("no lines", () => []);
compare("one line", () => [line(pt(0, 0), pt(1000, 0), "dim", "dim")]);
compare("one dimension, no ticks", () => dimension(0, 0, 1000, 0, true));
compare("one dimension, two ticks", () => dimension(0, 0, 1000, 2, true));
compare("one dimension, three ticks, no extension", () => dimension(0, 0, 2000, 3, false));
compare("dimension at a wall", () => [...dimension(0, 0, 1000, 2, true), line(pt(-100, 0), pt(1100, 0), "wall")]);
compare("ticks touching other lines", () => [
  ...dimension(0, 0, 1000, 2, false),
  line(pt(500, -200), pt(500, 200), ""),
]);
compare("short dimension", () => dimension(0, 0, 250, 2, true));
compare("long line, used", () => [line(pt(0, 0), pt(3000, 0), "dim", "dim"), ...dimension(0, 500, 900, 2, true)]);
compare("the same dimension twice", () => [...dimension(0, 0, 1000, 2, true), ...dimension(0, 0, 1000, 2, true)]);
compare("odd angles", () => {
  const out: Line[] = [];
  for (let k = 0; k < 10; k++) {
    const a = pt(0, k * 200);
    const t = (17.3 + k * 7) * (Math.PI / 180);
    out.push(line(a, pt(a.x + 1500 * Math.cos(t), a.y + 1500 * Math.sin(t)), "dim", "dim"));
  }
  return out;
});
for (let k = 0; k < 120; k++) {
  const span = pick([500, 3000, 20000]);
  compare(`drawing ${k}`, () => drawing(Math.floor(between(0, 60)), span));
}
// non-finite coordinates: the module hands the lines to the TypeScript
compare("non-finite", () => [line(pt(0, 0), pt(Infinity, 0), "dim", "dim"), line(pt(0, 1), pt(10, 1))]);

// ---- timing -----------------------------------------------------------------------------

function best(fn: () => unknown, runs = 3): number {
  let bestMs = Infinity;
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    fn();
    bestMs = Math.min(bestMs, performance.now() - t0);
  }
  return bestMs;
}
const big = drawing(700, 40000);
const tsMs = best(() => findDimensionsTs(copyOf(big), gridOf(copyOf(big))));
const modMs = best(() => findDimensions(copyOf(big), gridOf(copyOf(big))));
console.log(`timing, ${big.length.toLocaleString("en")} lines, best of three, grid included: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, handed ${handed}, failures ${failures}`);
if (failures > 0) process.exit(1);
