// Checks agent.wasm (the Rust in ../rust/src/plan.rs, operation 12: mergeCollinear) against plan.ts's mergeCollinearTs:
// the same joined lines to the bit (ends, frames, lengths, sources, hints), and the same kept lines, on seeded made-up
// line work: no lines, one line, the same line twice, overlapping and end-to-end pieces, pieces a few millimetres
// apart, pieces either side of a jamb (another line ending where they meet), windows and doors apart from walls, lines
// already used, zero-length lines, odd angles, and non-finite coordinates (which the module hands to the TypeScript).
// Then times the TypeScript against the module on 5,000 pieces. Run from web/:
//   npx tsx packages/agent/src/planMergeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { findFamiliesTs, mergeCollinear, mergeCollinearTs, type Family, type Line } from "./plan.ts";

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
const rnd = prng(20261221);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const pt = (x: number, y: number): Pt => ({ x, y });

function line(a: Pt, b: Pt, hint: HintOf = "", use: UseOf = ""): Line {
  return { a, b, len: Math.hypot(b.x - a.x, b.y - a.y), src: [Math.floor(rnd() * 1000)], hint, fam: -1, x0: 0, x1: 0, y0: 0, y1: 0, use };
}

/** Pieces of lines along `angles` (degrees): each a stretch, cut into pieces that overlap, abut, or leave gaps. */
function pieces(n: number, angles: number[], span: number, gapMax: number): Line[] {
  const out: Line[] = [];
  for (let i = 0; i < n; i++) {
    const deg = angles.length ? pick(angles) + between(-0.2, 0.2) : between(0, 180);
    const t = (deg * Math.PI) / 180;
    const c = pt(between(-span, span), between(-span, span));
    const len = between(1, span);
    const parts = 1 + Math.floor(rnd() * 4);
    let s = -len / 2;
    for (let k = 0; k < parts; k++) {
      const e = s + (len / parts) * (1 + (rnd() < 0.5 ? between(0, 0.2) : -between(0, 0.1)));
      const off = between(-gapMax, gapMax) * (rnd() < 0.3 ? 1 : 0);
      const a = pt(c.x + s * Math.cos(t) - off * Math.sin(t), c.y + s * Math.sin(t) + off * Math.cos(t));
      const b = pt(c.x + e * Math.cos(t) - off * Math.sin(t), c.y + e * Math.sin(t) + off * Math.cos(t));
      const hint: HintOf = pick(["", "", "wall", "wall", "door", "window", "dim"] as const);
      out.push(line(rnd() < 0.5 ? a : b, rnd() < 0.5 ? b : a, hint, rnd() < 0.05 ? "wall" : ""));
      s = e + between(-gapMax, gapMax) * (rnd() < 0.5 ? 1 : 0);
    }
  }
  return out;
}

/** A snapshot of the merged lines' fields (so the two runs compare field by field). */
function snapshot(lines: Line[]): unknown[] {
  return lines.map((l) => ({ a: l.a, b: l.b, len: l.len, src: l.src, hint: l.hint, fam: l.fam, x0: l.x0, x1: l.x1, y0: l.y0, y1: l.y1, use: l.use }));
}

/** A fresh copy of the lines (each run changes its own pieces' frames). */
function copyOf(lines: Line[]): Line[] {
  return lines.map((l) => ({ ...l, a: { ...l.a }, b: { ...l.b }, src: [...l.src] }));
}

function compare(name: string, make: () => Line[]): void {
  cases++;
  const base = make();
  // the families first (as readPlan does), on a copy both runs share
  const famLines = copyOf(base);
  const fams: Family[] = findFamiliesTs(famLines);
  const tsRaw = copyOf(famLines);
  const modRaw = copyOf(famLines);
  // the module's own answer first, so a hand-off is seen as one (the wrapper below then runs the TypeScript)
  try {
    wasm.strict(12, [
      modRaw.map((l) => ({
        ax: l.a.x,
        ay: l.a.y,
        bx: l.b.x,
        by: l.b.y,
        len: l.len,
        src: l.src,
        hint: l.hint,
        fam: l.fam,
        x0: l.x0,
        x1: l.x1,
        y0: l.y0,
        y1: l.y1,
        used: !!l.use,
      })),
      fams.map((f) => ({ u: f.u, n: f.n })),
    ]);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    throw err;
  }
  const tsOut = mergeCollinearTs(tsRaw, fams);
  const modOut = mergeCollinear(modRaw, fams);
  const d1 = differ(snapshot(tsOut), snapshot(modOut));
  check(d1 === "", `${name} merged: ${d1}`);
  const d3 = differ(snapshot(tsRaw), snapshot(modRaw));
  check(d3 === "", `${name} raw lines left alone: ${d3}`);
  if (tsOut.length > 0) nonEmpty++;
}

// ---- made-up line work ----------------------------------------------------------------

compare("no lines", () => []);
compare("one line", () => [line(pt(0, 0), pt(100, 0))]);
compare("one line, reversed", () => [line(pt(100, 0), pt(0, 0), "wall")]);
compare("the same line twice", () => [line(pt(0, 0), pt(100, 0)), line(pt(0, 0), pt(100, 0))]);
compare("end to end", () => [line(pt(0, 0), pt(100, 0), "wall"), line(pt(100, 0), pt(200, 0), "wall")]);
compare("end to end, 5 mm apart", () => [line(pt(0, 0), pt(100, 0)), line(pt(105, 0), pt(200, 0))]);
compare("a jamb across the join", () => [
  line(pt(0, 0), pt(100, 0)),
  line(pt(105, 0), pt(200, 0)),
  line(pt(100, -50), pt(100, 50)),
]);
compare("windows and doors apart", () => [
  line(pt(0, 0), pt(100, 0), "window"),
  line(pt(50, 0), pt(150, 0), "door"),
  line(pt(0, 0), pt(100, 0), "wall"),
]);
compare("used lines kept", () => [line(pt(0, 0), pt(500, 0), "wall", "wall"), line(pt(0, 1), pt(500, 1), "dim", "dim")]);
compare("zero-length only", () => [line(pt(5, 5), pt(5, 5)), line(pt(5, 5), pt(5, 5))]);
compare("walls on two axes", () => {
  const out: Line[] = [];
  for (let i = 0; i < 12; i++) {
    out.push(line(pt(0, i * 300), pt(4000, i * 300), "wall"));
    out.push(line(pt(i * 300, 0), pt(i * 300, 4000), "wall"));
    out.push(line(pt(i * 300, 0), pt(i * 300 + 2000, 4000), "wall"));
  }
  return out;
});
compare("odd angles", () => pieces(60, [17.3, 62.9, 133.7], 3000, 4));
compare("pieces with gaps", () => pieces(120, [0, 90], 5000, 12));
compare("tiny pieces", () => pieces(80, [10, 100], 0.01, 0.001));
compare("huge coordinates", () => pieces(60, [0, 90], 1e7, 50));
for (let k = 0; k < 150; k++) {
  const n = Math.floor(between(0, 200));
  const angles = [0, 1, 2, 3].slice(0, Math.floor(between(0, 4))).map(() => between(0, 180));
  const gap = pick([0, 2, 8, 30]);
  const span = pick([50, 500, 5000]);
  compare(`random ${k}`, () => pieces(n, angles, span, gap));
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
const big = pieces(1500, [0, 35, 90, 150], 20000, 6);
const bigFams = findFamiliesTs(copyOf(big));
const tsMs = best(() => mergeCollinearTs(copyOf(big), bigFams));
const modMs = best(() => mergeCollinear(copyOf(big), bigFams));
console.log(`timing, ${big.length.toLocaleString("en")} pieces, best of three: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, handed ${handed}, failures ${failures}`);
if (failures > 0) process.exit(1);
