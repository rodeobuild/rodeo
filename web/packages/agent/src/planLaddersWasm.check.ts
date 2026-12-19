// Checks agent.wasm (the Rust in ../rust/src/plan.rs, operation 15: findLadders) against plan.ts's findLaddersTs: the same
// tread, flight and hatch counts and the same use on every line, on seeded made-up line work: runs of treads at stair
// spacing and size, runs of hatching at other spacings, runs too short or too far apart, runs of lines that differ in
// length, lines beside a wall or a door or a window, lines already used, overlapping runs, and non-finite coordinates
// (which the module hands to the TypeScript). Then times the TypeScript against the module on 5,000 lines. Run from web/:
//   npx tsx packages/agent/src/planLaddersWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { findFamiliesTs, findLadders, findLaddersTs, type Family, type Line } from "./plan.ts";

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
const rnd = prng(20261224);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const pt = (x: number, y: number): Pt => ({ x, y });

function line(a: Pt, b: Pt, hint: HintOf = "", use: UseOf = ""): Line {
  return { a, b, len: Math.hypot(b.x - a.x, b.y - a.y), src: [], hint, fam: -1, x0: 0, x1: 0, y0: 0, y1: 0, use };
}

/** A run of `n` parallel lines along x, `spacing` apart, each `len` long from x0 (a flight of treads or hatching). */
function run(n: number, x0: number, y0: number, spacing: number, len: number, jitter: number): Line[] {
  const out: Line[] = [];
  for (let k = 0; k < n; k++) {
    const y = y0 + k * spacing + between(-jitter, jitter);
    const l = len * (rnd() < 0.1 ? between(0.5, 1.5) : between(0.97, 1.03));
    const xs = x0 + between(-jitter, jitter);
    out.push(line(pt(xs, y), pt(xs + l, y), pick(["", "", "", "wall", "door", "window", "stair"] as const)));
  }
  return out;
}

function drawing(parts: number): Line[] {
  const out: Line[] = [];
  for (let p = 0; p < parts; p++) {
    const kind = rnd();
    const x = between(-4000, 4000);
    const y = between(-4000, 4000);
    if (kind < 0.35) out.push(...run(Math.floor(between(4, 14)), x, y, between(150, 400), between(500, 2500), between(0, 3)));
    else if (kind < 0.6) out.push(...run(Math.floor(between(2, 10)), x, y, between(20, 120), between(100, 3000), between(0, 5)));
    else if (kind < 0.7) out.push(line(pt(x, y), pt(x + between(50, 900), y + between(-2, 2)), pick(["wall", "", "dim"] as const)));
    else out.push(line(pt(x, y), pt(x + between(1, 400), y + between(1, 400)), pick(["", "dim", "hatch", "stair"] as const)));
  }
  return out;
}

function copyOf(lines: Line[]): Line[] {
  return lines.map((l) => ({ ...l, a: { ...l.a }, b: { ...l.b }, src: [...l.src] }));
}

function usesOf(lines: Line[]): unknown[] {
  return lines.map((l) => l.use);
}

function compare(name: string, make: () => Line[]): void {
  cases++;
  const base = make();
  // the families first (as readPlan does), on a copy both runs share
  const famLines = copyOf(base);
  const fams: Family[] = findFamiliesTs(famLines);
  const tsLines = copyOf(famLines);
  const modLines = copyOf(famLines);
  // the module's own answer first, so a hand-off is seen as one (the wrapper below then runs the TypeScript)
  try {
    wasm.strict(15, [
      copyOf(famLines).map((l) => ({ x0: l.x0, x1: l.x1, y0: l.y0, y1: l.y1, len: l.len, fam: l.fam, hint: l.hint, use: l.use })),
      fams.length,
    ]);
  } catch (err) {
    // a non-finite number or a lone surrogate is handed to the TypeScript
    if (err instanceof HandedToTypeScript || (err instanceof Error && err.message.includes("unpaired surrogate"))) {
      handed++;
      return;
    }
    throw err;
  }
  const want = findLaddersTs(tsLines, fams);
  const got = findLadders(modLines, fams);
  const d1 = differ(want, got);
  check(d1 === "", `${name} counts: ${d1}`);
  const d2 = differ(usesOf(tsLines), usesOf(modLines));
  check(d2 === "", `${name} uses: ${d2}`);
  if (want.treads + want.hatch > 0) nonEmpty++;
}

// ---- made-up line work ----------------------------------------------------------------

compare("no lines", () => []);
compare("one line", () => [line(pt(0, 0), pt(1000, 0))]);
compare("three treads", () => run(3, 0, 0, 250, 1000, 0));
compare("four treads", () => run(4, 0, 0, 250, 1000, 0));
compare("a flight of treads", () => run(12, 0, 0, 280, 1100, 0));
compare("hatching at 60 mm", () => run(20, 0, 0, 60, 800, 0));
compare("treads far apart", () => run(6, 0, 0, 700, 1000, 0));
compare("treads of mixed lengths", () => [...run(4, 0, 0, 250, 1000, 0), ...run(4, 0, 2000, 250, 2400, 0)]);
compare("treads beside a wall", () => run(8, 0, 0, 250, 1000, 0).map((l) => ({ ...l, hint: "wall" as const })));
compare("treads, one used", () => run(8, 0, 0, 250, 1000, 0).map((l, k) => (k === 3 ? { ...l, use: "dim" as const } : l)));
compare("two flights overlapping", () => [...run(8, 0, 0, 250, 1000, 0), ...run(8, 300, 100, 250, 1000, 0)]);
compare("ladders with noise", () => run(10, 0, 0, 260, 1000, 12));
for (let k = 0; k < 150; k++) {
  compare(`drawing ${k}`, () => drawing(Math.floor(between(0, 25))));
}
// non-finite coordinates: the module hands the lines to the TypeScript
compare("non-finite", () => [line(pt(0, 0), pt(Infinity, 0)), line(pt(0, 1), pt(10, 1))]);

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
const big = drawing(1500);
const bigFams = findFamiliesTs(copyOf(big));
const tsMs = best(() => findLaddersTs(copyOf(big), bigFams));
const modMs = best(() => findLadders(copyOf(big), bigFams));
console.log(`timing, ${big.length.toLocaleString("en")} lines, best of three: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, handed ${handed}, failures ${failures}`);
if (failures > 0) process.exit(1);
