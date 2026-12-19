// Checks agent.wasm (the Rust in ../rust/src/plan.rs, operation 16: findDoors) against plan.ts's findDoorsTs: the same
// doors (arc, id, hinge, radius, ends, open end, leaves, used) and the same use on every line, on seeded made-up work:
// door swings with a leaf at one end, at both ends (a leaf and a threshold), with none, window swings and wall arcs,
// swings of the wrong radius or sweep, arcs whose class says something else, a leaf already used by an earlier door,
// and non-finite coordinates (which the module hands to the TypeScript). Then times the TypeScript against the module
// on 2,000 lines. Run from web/:
//   npx tsx packages/agent/src/planDoorsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { findDoors, findDoorsTs, Grid, type Line, type PlanInput } from "./plan.ts";

type Arcs = PlanInput["arcs"];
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
const rnd = prng(20261225);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const pt = (x: number, y: number): Pt => ({ x, y });

function line(a: Pt, b: Pt, hint: HintOf = "", use: UseOf = ""): Line {
  return { a, b, len: Math.hypot(b.x - a.x, b.y - a.y), src: [], hint, fam: -1, x0: 0, x1: 0, y0: 0, y1: 0, use };
}

/** A door swing about hinge c, radius r, from `start` through `sweep` degrees, with a leaf drawn from the hinge to an end. */
function swing(c: Pt, r: number, start: number, sweep: number, cls: string, leafAt: number): { arc: Arcs[number]; lines: Line[] } {
  const arc = { center: c, radius: r, start, sweep, id: `arc${Math.floor(rnd() * 1e6)}`, className: cls };
  const lines: Line[] = [];
  const ends = [start, start + sweep];
  for (let j = 0; j < 2; j++) {
    if (!(leafAt === j || leafAt === 2)) continue;
    const t = (ends[j] * Math.PI) / 180;
    const e = pt(c.x + r * Math.cos(t), c.y + r * Math.sin(t));
    lines.push(line(c, e, pick(["", "", "door"] as const)));
  }
  return { arc, lines };
}

function drawing(n: number, span: number): { arcs: Arcs; lines: Line[] } {
  const arcs: Arcs[number][] = [];
  const lines: Line[] = [];
  for (let k = 0; k < n; k++) {
    const x = between(-span, span);
    const y = between(-span, span);
    const kind = rnd();
    if (kind < 0.4) {
      const s = swing(pt(x, y), between(250, 2400), between(-180, 180), (rnd() < 0.5 ? 1 : -1) * between(15, 130), pick(["", "door", "door", "window", "wall", "dim"]), pick([0, 1, 2, -1]));
      arcs.push(s.arc);
      lines.push(...s.lines);
    } else if (kind < 0.6) {
      lines.push(line(pt(x, y), pt(x + between(100, 1200), y + between(-3, 3)), pick(["", "wall", "door"] as const)));
    } else {
      lines.push(line(pt(x, y), pt(x + between(-600, 600), y + between(-600, 600)), pick(["", "", "dim", "hatch"] as const)));
    }
  }
  return { arcs, lines };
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

/** Doors as plain data, the leaves named by their line's index. */
function doorsOf(doors: ReturnType<typeof findDoorsTs>, lines: Line[]): unknown[] {
  return doors.map((d) => ({
    arc: d.arc,
    id: d.id,
    c: d.c,
    r: d.r,
    ends: d.ends,
    open: d.open,
    leaf: d.leaf.map((l) => lines.indexOf(l)),
    used: d.used,
  }));
}

function compare(name: string, make: () => { arcs: Arcs; lines: Line[] }): void {
  cases++;
  const base = make();
  // the module's own answer first, so a hand-off is seen as one (the wrapper below then runs the TypeScript)
  const probe = copyOf(base.lines);
  const probeGrid = gridOf(probe);
  try {
    wasm.strict(16, [
      base.arcs.map((a) => ({ c: a.center, radius: a.radius, start: a.start, sweep: a.sweep, id: a.id, className: a.className })),
      probe.map((l) => ({ ax: l.a.x, ay: l.a.y, bx: l.b.x, by: l.b.y, len: l.len, hint: l.hint, use: l.use })),
      { x0: probeGrid.x0, y0: probeGrid.y0, size: probeGrid.size },
    ]);
  } catch (err) {
    // a non-finite number or a lone surrogate is handed to the TypeScript
    if (err instanceof HandedToTypeScript || (err instanceof Error && err.message.includes("unpaired surrogate"))) {
      handed++;
      return;
    }
    throw err;
  }
  const tsLines = copyOf(base.lines);
  const modLines = copyOf(base.lines);
  const want = findDoorsTs(base.arcs, tsLines, gridOf(tsLines));
  const got = findDoors(base.arcs, modLines, gridOf(modLines));
  const d1 = differ(doorsOf(want, tsLines), doorsOf(got, modLines));
  check(d1 === "", `${name} doors: ${d1}`);
  const d2 = differ(
    tsLines.map((l) => l.use),
    modLines.map((l) => l.use),
  );
  check(d2 === "", `${name} uses: ${d2}`);
  if (want.length > 0) nonEmpty++;
}

// ---- made-up work --------------------------------------------------------------------

const hinge = pt(0, 0);
compare("no arcs", () => ({ arcs: [], lines: [] }));
compare("a door, leaf at one end", () => {
  const s = swing(hinge, 900, 0, 90, "door", 0);
  return { arcs: [s.arc], lines: s.lines };
});
compare("a door, leaf at both ends (a leaf and a threshold)", () => {
  const s = swing(hinge, 900, 0, 90, "door", 2);
  return { arcs: [s.arc], lines: s.lines };
});
compare("a door, no leaf", () => {
  const s = swing(hinge, 900, 10, 90, "", -1);
  return { arcs: [s.arc], lines: s.lines };
});
compare("a window swing", () => {
  const s = swing(hinge, 700, 0, 60, "window", 1);
  return { arcs: [s.arc], lines: s.lines };
});
compare("wrong radius, wrong sweep", () => {
  const a = swing(hinge, 100, 0, 90, "door", 0);
  const b = swing(pt(3000, 0), 2500, 0, 90, "door", 0);
  const c = swing(pt(6000, 0), 900, 0, 10, "door", 0);
  return { arcs: [a.arc, b.arc, c.arc], lines: [...a.lines, ...b.lines, ...c.lines] };
});
compare("two doors sharing a leaf", () => {
  const a = swing(hinge, 900, 0, 90, "door", 0);
  const b = swing(hinge, 880, 0, 90, "door", 0);
  return { arcs: [a.arc, b.arc], lines: [...a.lines, ...b.lines] };
});
compare("a leaf with a wall beside it", () => {
  const s = swing(hinge, 900, 0, 90, "door", 0);
  return { arcs: [s.arc], lines: [...s.lines, line(pt(0, 0), pt(-900, 0), "wall")] };
});
compare("an arc with no class, a dim arc", () => {
  const a = swing(hinge, 900, 0, 90, "", 0);
  const b = swing(pt(4000, 0), 900, 0, 90, "dim", 0);
  return { arcs: [a.arc, b.arc], lines: [...a.lines, ...b.lines] };
});
compare("odd angles", () => {
  const out = { arcs: [] as Arcs[number][], lines: [] as Line[] };
  for (let k = 0; k < 12; k++) {
    const s = swing(pt(k * 2500, 0), between(400, 1200), between(-180, 180), between(50, 120), "door", pick([0, 1, 2]));
    out.arcs.push(s.arc);
    out.lines.push(...s.lines);
  }
  return out;
});
for (let k = 0; k < 150; k++) {
  compare(`drawing ${k}`, () => drawing(Math.floor(between(0, 60)), pick([1000, 5000, 20000])));
}
// non-finite coordinates: the module hands the arcs and lines to the TypeScript
compare("non-finite", () => ({ arcs: [], lines: [line(pt(0, 0), pt(Infinity, 0)), line(pt(0, 1), pt(10, 1))] }));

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
const big = drawing(1000, 40000);
const tsMs = best(() => findDoorsTs(big.arcs, copyOf(big.lines), gridOf(copyOf(big.lines))));
const modMs = best(() => findDoors(big.arcs, copyOf(big.lines), gridOf(copyOf(big.lines))));
console.log(`timing, ${big.lines.length.toLocaleString("en")} lines and ${big.arcs.length} arcs, best of three, grid included: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, handed ${handed}, failures ${failures}`);
if (failures > 0) process.exit(1);
