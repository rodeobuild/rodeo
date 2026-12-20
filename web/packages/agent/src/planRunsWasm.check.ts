// Checks agent.wasm (the Rust in ../rust/src/plan.rs, operation 20: runsOf) against plan.ts's runsOfTs: the same groups
// of runs, the same pieces in each run, and the same fits, on seeded made-up pieces: pieces along one line with gaps
// short and long, centres and thicknesses close and far, families mixed, and pieces swept from made-up drawings (walls,
// stairs, odd angles). Then times the TypeScript against the module on the pieces of a 2,000-line plan. Run from web/:
//   npx tsx packages/agent/src/planRunsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { findFamiliesTs, runsOf, runsOfTs, solidAt, sweepBandsTs, type Line, type Piece, type Run } from "./plan.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
let runsSeen = 0;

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
const rnd = prng(20261219 + 20);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const pt = (x: number, y: number): Pt => ({ x, y });

/** Made-up pieces: runs of pieces along a line (gaps and offsets varied) from a few families. */
function synthetic(): Piece[] {
  const out: Piece[] = [];
  const fams = 1 + Math.floor(rnd() * 4);
  for (let f = 0; f < fams; f++) {
    const runs = 1 + Math.floor(rnd() * 4);
    for (let r = 0; r < runs; r++) {
      let x = between(-3000, 3000);
      const c = between(-3000, 3000);
      const t = between(50, 400);
      const n = 1 + Math.floor(rnd() * 6);
      for (let k = 0; k < n; k++) {
        const len = between(20, 1500);
        const off = rnd() < 0.8 ? between(-6, 6) : between(-60, 60);
        const lo = c - t / 2 + off;
        const hi = c + t / 2 + off + (rnd() < 0.1 ? between(-40, 40) : 0);
        const dx = rnd() < 0.7 ? between(-20, 40) : between(60, 900);
        out.push({ f, x0: x, x1: x + len, lo0: lo, hi0: hi, lo1: lo + between(-4, 4), hi1: hi + between(-4, 4), lines: new Set() });
        x += len + dx;
      }
    }
  }
  return out;
}

/** Pieces swept from a made-up drawing: two faces of walls, a band of stairs, a few stray lines. */
function swept(parts: number): Piece[] {
  const lines: Line[] = [];
  const mk = (a: Pt, b: Pt): Line => ({ a, b, len: Math.hypot(b.x - a.x, b.y - a.y), src: [], hint: "", fam: -1, x0: 0, x1: 0, y0: 0, y1: 0, use: "" });
  for (let p = 0; p < parts; p++) {
    const th = rnd() < 0.6 ? pick([0, Math.PI / 2, Math.PI / 4]) : between(0, Math.PI);
    const c = Math.cos(th);
    const s = Math.sin(th);
    const ox = between(-4000, 4000);
    const oy = between(-4000, 4000);
    const place = (x: number, y: number): Pt => pt(ox + x * c - y * s, oy + x * s + y * c);
    const len = between(300, 4000);
    if (rnd() < 0.6) {
      const t = between(60, 500);
      lines.push(mk(place(0, 0), place(len, 0)), mk(place(0, t), place(len, t)));
    } else {
      const n = 3 + Math.floor(rnd() * 8);
      const gap = between(100, 400);
      for (let k = 0; k < n; k++) lines.push(mk(place(0, k * gap), place(len, k * gap)));
    }
  }
  const out: Piece[] = [];
  const fams = findFamiliesTs(lines);
  for (let f = 0; f < fams.length; f++) {
    const idx: number[] = [];
    lines.forEach((l, k) => {
      if (l.fam === f) idx.push(k);
    });
    out.push(...sweepBandsTs(lines, f, idx, 50, 700, solidAt(fams, [])));
  }
  return out;
}

/** The runs as plain values: the group, the family, the piece positions in the input, and the fit. */
function plain(groups: Run[][], pieces: readonly Piece[]): unknown[] {
  const at = new Map<Piece, number>();
  pieces.forEach((p, i) => at.set(p, i));
  return groups.map((g) =>
    g.map((r) => ({ f: r.f, members: r.pieces.map((p) => at.get(p) ?? -1), x0: r.x0, x1: r.x1, al: r.al, be: r.be, t: r.t })),
  );
}

function compare(name: string, pieces: Piece[], maxT: number): void {
  cases++;
  const payload = [pieces.map((p) => ({ f: p.f, x0: p.x0, x1: p.x1, lo0: p.lo0, hi0: p.hi0, lo1: p.lo1, hi1: p.hi1 })), maxT, 0.05];
  try {
    wasm.strict(20, payload);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    throw err;
  }
  const want = runsOfTs(pieces, maxT);
  const got = runsOf(pieces, maxT);
  const d = differ(plain(want, pieces), plain(got, pieces));
  check(d === "", `${name}: ${d}`);
  for (const g of want) runsSeen += g.length;
  if (want.length) nonEmpty++;
}

// ---- made-up pieces -----------------------------------------------------------------------

compare("no pieces", [], 700);
for (let c = 0; c < 1200; c++) compare(`synthetic ${c}`, synthetic(), between(150, 1000));
for (let c = 0; c < 200; c++) compare(`swept ${c}`, swept(1 + Math.floor(rnd() * 12)), 700);

// ---- timing: the pieces of a 2,000-line plan, the TypeScript against the module (best of three) ----

const big = swept(330);
const bigFams = big.length;
const best = (fn: () => unknown): number => {
  let b = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    fn();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
};
const tsMs = best(() => runsOfTs(big, 700));
const modMs = best(() => runsOf(big, 700));
console.log(`timing, ${bigFams} pieces: runsOf TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

console.log(`cases ${cases}, with runs ${nonEmpty}, runs checked ${runsSeen}, handed ${handed}, ${failures} failures`);
if (failures) process.exit(1);
