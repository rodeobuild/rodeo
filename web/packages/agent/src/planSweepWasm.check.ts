// Checks agent.wasm (the Rust in ../rust/src/plan.rs, operations 17 and 18: sweepBands and fitRun) against plan.ts's
// sweepBandsTs and fitRunTs: the same pieces (their extents, across at each end, and their lines in order) and the
// same run fits, on seeded made-up line work: walls drawn as pairs and as bands, stairs, single lines, lines at odd
// angles, lines too far apart to make a wall, solid fills shaped like walls and blobs, and non-finite coordinates
// (which the module hands to the TypeScript). Then times the TypeScript against the module on a 2,000-line plan. Run
// from web/:
//   npx tsx packages/agent/src/planSweepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { findFamiliesTs, fitRun, fitRunTs, solidAt, sweepBands, sweepBandsTs, type Family, type Line, type Piece, type Run } from "./plan.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
let runCases = 0;
let runNonEmpty = 0;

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
const rnd = prng(20261219);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const pt = (x: number, y: number): Pt => ({ x, y });

function line(a: Pt, b: Pt, hint: Line["hint"] = "", use: Line["use"] = ""): Line {
  return { a, b, len: Math.hypot(b.x - a.x, b.y - a.y), src: [], hint, fam: -1, x0: 0, x1: 0, y0: 0, y1: 0, use };
}

/** A point turned by angle (radians) about the origin, then moved by (ox, oy). */
function place(p: Pt, th: number, ox: number, oy: number): Pt {
  const c = Math.cos(th);
  const s = Math.sin(th);
  return pt(ox + p.x * c - p.y * s, oy + p.x * s + p.y * c);
}

/** A wall drawn as its two faces: two lines `t` apart and `len` long, with the odd jitter a hand brings. */
function wallPair(ox: number, oy: number, th: number, t: number, len: number, jitter: number): Line[] {
  const j = () => between(-jitter, jitter);
  return [
    line(place(pt(0, j()), th, ox, oy), place(pt(len, j()), th, ox, oy), pick(["", "", "wall", "", "door"] as const)),
    line(place(pt(j(), t + j()), th, ox, oy), place(pt(len + j(), t + j()), th, ox, oy), pick(["", "", "wall", "window"] as const)),
  ];
}

/** A band: `n` lines `gap` apart, each along the same direction (a stair, hatching, or a thick wall's layers). */
function band(n: number, ox: number, oy: number, th: number, gap: number, len: number, jitter: number): Line[] {
  const out: Line[] = [];
  for (let k = 0; k < n; k++) {
    const y = k * gap + between(-jitter, jitter);
    const l = len * (rnd() < 0.1 ? between(0.5, 1.5) : between(0.98, 1.02));
    out.push(line(place(pt(0, y), th, ox, oy), place(pt(l, y), th, ox, oy), pick(["", "", "", "stair", "hatch"] as const)));
  }
  return out;
}

/** Made-up line work: parts of several kinds, at a few angles (or odd ones), with stray lines between them. */
function drawing(parts: number): Line[] {
  const out: Line[] = [];
  for (let p = 0; p < parts; p++) {
    const th = rnd() < 0.6 ? pick([0, Math.PI / 2, Math.PI / 4]) : between(0, Math.PI);
    const ox = between(-6000, 6000);
    const oy = between(-6000, 6000);
    const kind = rnd();
    if (kind < 0.4) out.push(...wallPair(ox, oy, th, between(60, 700), between(300, 5000), between(0, 6)));
    else if (kind < 0.55) out.push(...band(Math.floor(between(3, 9)), ox, oy, th, between(40, 500), between(300, 4000), between(0, 4)));
    else if (kind < 0.7) out.push(...band(Math.floor(between(4, 14)), ox, oy, th, between(150, 400), between(500, 2500), between(0, 3)));
    else if (kind < 0.85) out.push(line(place(pt(0, 0), th, ox, oy), place(pt(between(50, 3000), between(-2, 2)), th, ox, oy), pick(["wall", "", "dim", "hatch"] as const)));
    else out.push(line(pt(ox, oy), pt(ox + between(1, 900), oy + between(1, 900))));
  }
  return out;
}

/** Solid fills: thin rectangles shaped like walls, blobs, and triangles (to test the solid test). */
function fills(n: number): Pt[][] {
  const out: Pt[][] = [];
  for (let k = 0; k < n; k++) {
    const th = pick([0, Math.PI / 2, between(0, Math.PI)]);
    const ox = between(-6000, 6000);
    const oy = between(-6000, 6000);
    const kind = rnd();
    if (kind < 0.5) {
      const t = between(80, 300);
      const len = between(400, 4000);
      out.push([place(pt(0, 0), th, ox, oy), place(pt(len, 0), th, ox, oy), place(pt(len, t), th, ox, oy), place(pt(0, t), th, ox, oy)]);
    } else if (kind < 0.8) {
      const r = between(200, 2000);
      const m = Math.floor(between(3, 9));
      out.push(Array.from({ length: m }, (_, i) => place(pt(r * Math.cos((2 * Math.PI * i) / m), r * Math.sin((2 * Math.PI * i) / m)), th, ox, oy)));
    } else {
      out.push([place(pt(0, 0), th, ox, oy), place(pt(between(200, 900), 0), th, ox, oy), place(pt(0, between(200, 900)), th, ox, oy)]);
    }
  }
  return out;
}

function copyOf(lines: Line[]): Line[] {
  return lines.map((l) => ({ ...l, a: { ...l.a }, b: { ...l.b }, src: [...l.src] }));
}

/** A piece as a plain object (its lines as a list, for differ). */
function plain(ps: readonly Piece[]): unknown[] {
  return ps.map((p) => ({ f: p.f, x0: p.x0, x1: p.x1, lo0: p.lo0, hi0: p.hi0, lo1: p.lo1, hi1: p.hi1, lines: [...p.lines] }));
}

function run(r: Run): unknown {
  return { f: r.f, x0: r.x0, x1: r.x1, al: r.al, be: r.be, t: r.t, n: r.pieces.length };
}

/** The module's own answer first, so a hand-off is seen as one (sweepBands then runs the TypeScript). */
function handsOff(op: number, input: unknown): boolean {
  try {
    wasm.strict(op, input);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript || (err instanceof Error && err.message.includes("unpaired surrogate"))) return true;
    throw err;
  }
}

function compare(name: string, lines: Line[], polys: Pt[][], minT: number, maxT: number): void {
  cases++;
  const famLines = copyOf(lines);
  const fams: Family[] = findFamiliesTs(famLines);
  const solidFills = polys;
  let any = 0;
  for (let f = 0; f < fams.length; f++) {
    const idx: number[] = [];
    famLines.forEach((l, k) => {
      if (l.fam === f && l.use === "" && l.hint !== "door" && l.hint !== "window") idx.push(k);
    });
    const payload = [famLines.map((l) => ({ x0: l.x0, x1: l.x1, y0: l.y0, y1: l.y1 })), f, idx, minT, maxT, fams.map((g) => ({ u: g.u, n: g.n })), solidFills.map((pts) => pts.map((p) => ({ x: p.x, y: p.y })))];
    if (handsOff(17, payload)) {
      handed++;
      continue;
    }
    const want = sweepBandsTs(famLines, f, idx, minT, maxT, solidAt(fams, solidFills));
    const got = sweepBands(famLines, f, idx, minT, maxT, fams, solidFills);
    const d = differ(plain(want), plain(got));
    check(d === "", `${name} sweep family ${f}: ${d}`);
    any += want.length;
    // fitRun on runs of consecutive pieces of this family (as readPlan fits them)
    const mine = want.filter((p) => p.f === f);
    for (let i = 0; i < mine.length; i++) {
      for (let j = i; j < Math.min(mine.length, i + 4); j++) {
        const group = mine.slice(i, j + 1);
        runCases++;
        runNonEmpty++;
        const rw = fitRunTs(f, group);
        const rm = fitRun(f, group);
        const dr = differ(run(rw), run(rm));
        check(dr === "", `${name} fitRun family ${f} pieces ${i}..${j}: ${dr}`);
        check(rm.pieces.length === group.length && rm.pieces.every((p, q) => p === group[q]), `${name} fitRun keeps the pieces`);
      }
    }
  }
  if (any > 0) nonEmpty++;
}

// ---- made-up line work ---------------------------------------------------------------

compare("no lines", [], [], 50, 700);
compare("one line", [line(pt(0, 0), pt(1000, 0))], [], 50, 700);
for (let c = 0; c < 400; c++) {
  const lines = drawing(1 + Math.floor(rnd() * 14));
  const polys = rnd() < 0.5 ? fills(Math.floor(rnd() * 4)) : [];
  const minT = rnd() < 0.8 ? 50 : between(10, 200);
  const maxT = rnd() < 0.8 ? Math.max(700, 2 * minT) : between(minT + 10, 1500);
  compare(`drawing ${c}`, lines, polys, minT, maxT);
}
// odd angles, a wall of nearly the same two faces, and lines too far apart to be a wall
for (let c = 0; c < 80; c++) {
  const th = between(0, Math.PI);
  const lines = [...wallPair(between(-500, 500), between(-500, 500), th, between(10, 900), between(100, 5000), between(0, 30)), ...band(Math.floor(between(2, 6)), 0, 0, th, between(900, 2000), between(200, 800), 0)];
  compare(`odd ${c}`, lines, fills(Math.floor(rnd() * 3)), 50, 700);
}
// huge: a 2,000-line plan
const big = drawing(260);
compare("huge", big, fills(20), 50, 700);
// non-finite coordinates: handed to the TypeScript
{
  const lines = drawing(4);
  lines[0].a = pt(Number.NaN, 0);
  compare("non-finite", lines, [], 50, 700);
}

// ---- timing: a 2,000-line plan, the TypeScript against the module (best of three) ----------

const timing = drawing(330);
const tsLines = copyOf(timing);
const tsFams = findFamiliesTs(tsLines);
const tsPolys = fills(20);
const tsSolid = solidAt(tsFams, tsPolys);
const idxOf = (f: number): number[] => {
  const out: number[] = [];
  tsLines.forEach((l, k) => {
    if (l.fam === f && l.use === "") out.push(k);
  });
  return out;
};
const sweepAll = (fn: (f: number, idx: number[]) => unknown): number => {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let f = 0; f < tsFams.length; f++) fn(f, idxOf(f));
    best = Math.min(best, performance.now() - t0);
  }
  return best;
};
const tsMs = sweepAll((f, idx) => sweepBandsTs(tsLines, f, idx, 50, 700, tsSolid));
const modMs = sweepAll((f, idx) => sweepBands(tsLines, f, idx, 50, 700, tsFams, tsPolys));
console.log(`timing, ${timing.length} lines in ${tsFams.length} families: sweepBands TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);

console.log(`cases ${cases}, with pieces ${nonEmpty}, handed ${handed}; fitRun checks ${runCases}, with pieces ${runNonEmpty}; ${failures} failures`);
if (failures) process.exit(1);
