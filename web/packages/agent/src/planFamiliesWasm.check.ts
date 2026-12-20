// Checks agent.wasm (the Rust in ../rust/src/plan.rs, operation 11: findFamilies) against plan.ts's findFamiliesTs: the
// same families and the same lines to the bit (each line's family, frame and ends, and whether its ends were swapped),
// on seeded made-up line work: no lines, one line, lines along a few directions with noise, reversed ends, zero-length
// and tiny lines, lines already used, lines at odd angles, and non-finite coordinates (which the module hands to the
// TypeScript). Then times the TypeScript against the module on 5,000 lines. Run from web/:
//   npx tsx packages/agent/src/planFamiliesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { findFamilies, findFamiliesTs, type Line } from "./plan.ts";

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
check(differ([{ a: 1 }], [{ a: 1 }]) === "", "differ: equal answers read equal");
check(differ([{ a: 1 }], [{ a: 2 }]) !== "", "differ: a changed number is seen");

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
const rnd = prng(20261220);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
const pt = (x: number, y: number): Pt => ({ x, y });

function line(a: Pt, b: Pt, use: UseOf = ""): Line {
  return { a, b, len: Math.hypot(b.x - a.x, b.y - a.y), src: [], hint: "", fam: -1, x0: 0, x1: 0, y0: 0, y1: 0, use };
}

/** Line work along `angles` (degrees), each line a stretch of length `len` at a random place, with noise. */
function familyLines(n: number, angles: number[], noise: number, span: number): Line[] {
  const out: Line[] = [];
  for (let i = 0; i < n; i++) {
    const deg = angles.length ? angles[Math.floor(rnd() * angles.length)] + between(-noise, noise) : between(0, 180);
    const t = (deg * Math.PI) / 180;
    const c = pt(between(-span, span), between(-span, span));
    const half = between(0, span) * (rnd() < 0.1 ? 0.001 : 1);
    let a = pt(c.x - half * Math.cos(t), c.y - half * Math.sin(t));
    let b = pt(c.x + half * Math.cos(t), c.y + half * Math.sin(t));
    if (rnd() < 0.5) [a, b] = [b, a];
    out.push(line(a, b, rnd() < 0.05 ? "dim" : ""));
  }
  return out;
}

/** Snapshot of what findFamilies sets on the lines (so the two runs can be compared field by field). */
function snapshot(lines: Line[]): unknown[] {
  return lines.map((l) => ({ a: l.a, b: l.b, len: l.len, fam: l.fam, x0: l.x0, x1: l.x1, y0: l.y0, y1: l.y1 }));
}

/** A fresh copy of the lines (the two runs each change their own). */
function copyOf(lines: Line[]): Line[] {
  return lines.map((l) => ({ ...l, a: { ...l.a }, b: { ...l.b }, src: [...l.src] }));
}

function compare(name: string, make: () => Line[]): void {
  cases++;
  const base = make();
  const tsLines = copyOf(base);
  const tsFams = findFamiliesTs(tsLines);
  const modLines = copyOf(base);
  // the module's own answer first, so a hand-off is seen as one (the wrapper below then runs the TypeScript)
  try {
    wasm.strict(11, [modLines.map((l) => ({ ax: l.a.x, ay: l.a.y, bx: l.b.x, by: l.b.y, len: l.len, used: !!l.use, fam: l.fam }))]);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    throw err;
  }
  const modFams = findFamilies(modLines);
  const d1 = differ(tsFams, modFams);
  check(d1 === "", `${name} families: ${d1}`);
  const d2 = differ(snapshot(tsLines), snapshot(modLines));
  check(d2 === "", `${name} lines: ${d2}`);
  if (tsFams.length > 0) nonEmpty++;
}

// ---- made-up line work ----------------------------------------------------------------

compare("no lines", () => []);
compare("one line", () => [line(pt(0, 0), pt(100, 0))]);
compare("one line, reversed", () => [line(pt(100, 0), pt(0, 0))]);
compare("two lines, the same", () => [line(pt(0, 0), pt(100, 0)), line(pt(0, 0), pt(100, 0))]);
compare("zero-length only", () => [line(pt(5, 5), pt(5, 5)), line(pt(5, 5), pt(5, 5))]);
compare("all used", () => [line(pt(0, 0), pt(500, 0), "wall"), line(pt(0, 1), pt(500, 1), "dim")]);
compare("walls on two axes", () => {
  const out: Line[] = [];
  for (let i = 0; i < 12; i++) {
    out.push(line(pt(0, i * 300), pt(4000, i * 300)));
    out.push(line(pt(i * 300, 0), pt(i * 300, 4000)));
  }
  return out;
});
compare("odd angles", () => familyLines(60, [17.3, 62.9, 133.7], 0.2, 3000));
compare("noisy families", () => familyLines(200, [0, 45, 90, 135], 2.5, 5000));
compare("mixed", () => familyLines(120, [30, 120], 1, 800).concat(familyLines(40, [], 0, 800)));
compare("tiny lines", () => familyLines(80, [10, 100], 0.5, 0.01));
compare("huge coordinates", () => familyLines(80, [0, 90], 0.3, 1e7));
for (let k = 0; k < 150; k++) {
  const n = Math.floor(between(0, 260));
  const angles = [0, 1, 2, 3].slice(0, Math.floor(between(0, 4))).map(() => between(0, 180));
  const noise = between(0, 3);
  const span = pick2([50, 500, 5000, 50000]);
  compare(`random ${k}`, () => familyLines(n, angles, noise, span));
}
// non-finite coordinates: the module hands the lines to the TypeScript
compare("non-finite", () => [line(pt(0, 0), pt(Infinity, 0)), line(pt(0, 1), pt(10, 1))]);

function pick2<T>(xs: readonly T[]): T {
  return xs[Math.floor(rnd() * xs.length)];
}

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
const big = familyLines(5000, [0, 35, 90, 150], 1, 20000);
const tsMs = best(() => findFamiliesTs(copyOf(big)));
const modMs = best(() => findFamilies(copyOf(big)));

console.log(`planFamilies: ${cases} cases, ${nonEmpty} with families, ${handed} handed to the TypeScript, ${failures} failures`);
console.log(`  findFamilies 5,000 lines: TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);
if (failures > 0) process.exitCode = 1;
