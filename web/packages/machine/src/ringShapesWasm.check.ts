// Checks machine.wasm (the Rust in ../rust, module 16: ring_shapes.rs, op 1601) against ringShapes.ts's TypeScript body
// (retainingRingTs): the same values to the bit, on seeded rings: the ASME and DIN tables and the washers, and made-up
// circlips (internal and external), E-rings (reinforced or not) and C-rings, every view, tiny, huge, zero and negative
// sizes. A call the module hands over (strict) is counted, not compared. Then times the TypeScript against the module
// for a typical ring of each kind. Run from web/:
//   npx tsx packages/machine/src/ringShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { ASME_RINGS, DIN_RINGS, RETAINING_WASHERS, retainingRing, retainingRingTs, type CRing, type ERing, type Circlip, type Ring, type RingView } from "./ringShapes.ts";
import type { FastenerDrawing } from "./rivetShapes.ts";

let failures = 0;
const tally = new Map<string, { cases: number; nonEmpty: number; handed: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, nonEmpty: 0, handed: 0 };
    tally.set(name, r);
  }
  return r;
}
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function full(d: FastenerDrawing): boolean {
  return d.outlines.length + d.lines.length + d.circles.length > 0;
}

/** A seeded made-up size: zero, negative, tiny, huge, or a typical millimetre figure. */
function size(r: () => number): number {
  const k = r();
  if (k < 0.06) return 0;
  if (k < 0.12) return -(r() * 60);
  if (k < 0.17) return 1e-7 * (1 + r());
  if (k < 0.2) return 1e5 * (1 + r());
  return Math.round(r() * 8000) / 100;
}
/** A size a ring really has: a few millimetres to a few tens. */
function typical(r: () => number): number {
  return Math.round((2 + r() * 40) * 100) / 100;
}
function flag(r: () => number): boolean {
  return r() < 0.5;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

const TABLE: Ring[] = [...ASME_RINGS.flatMap((g) => g.sizes), ...DIN_RINGS.flatMap((g) => g.sizes), ...RETAINING_WASHERS].map((s) => s.ring);

/** The arguments machine.wasm takes for a ring, as ringShapes.ts's retainingRing sends them. */
function ringArgs(rg: Ring, view: RingView): unknown[] {
  if (rg.form === "circlip") return ["circlip", rg.internal ? 1 : 0, rg.free, rg.thickness, rg.widest, rg.narrowest, rg.lug, rg.hole, view];
  if (rg.form === "e") return ["e", rg.reinforced ? 1 : 0, rg.inside, rg.outside, rg.thickness, rg.band, rg.opening, 0, view];
  return ["c", 0, rg.inside, rg.outside, rg.thickness, 0, 0, 0, view];
}

const CASES = 900;

// 1601: retainingRing
{
  const name = "retainingRing";
  const r = prng(1601);
  for (let i = 0; i < CASES; i++) {
    const k = r();
    let rg: Ring;
    if (k < 0.4) {
      rg = pick(r, TABLE);
    } else if (k < 0.6) {
      const free = typical(r);
      rg = { form: "circlip", internal: flag(r), free, thickness: typical(r) / 6, widest: typical(r) / 8, narrowest: typical(r) / 16, lug: typical(r) / 6, hole: typical(r) / 12 } as Circlip;
    } else if (k < 0.8) {
      rg = { form: "e", reinforced: flag(r), inside: size(r), outside: size(r), thickness: size(r), band: size(r), opening: size(r) } as ERing;
    } else {
      rg = { form: "c", inside: size(r), outside: size(r), thickness: size(r) } as CRing;
    }
    const view = pick<RingView>(r, ["front", "section", "solid"]);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1601, ringArgs(rg, view));
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = retainingRingTs(rg, view);
    const routed = retainingRing(rg, view);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${rg.form}, ${view})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// Timing: a typical ring of each kind, the TypeScript body against the module (per call, best of three).
function time(label: string, ts: () => unknown, mod: () => unknown, n: number): void {
  const best = (f: () => unknown): number => {
    let bestMs = Infinity;
    for (let rep = 0; rep < 3; rep++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) f();
      bestMs = Math.min(bestMs, (performance.now() - t0) / n);
    }
    return bestMs;
  };
  const tsMs = best(ts);
  const modMs = best(mod);
  console.log(`time ${label}: TS ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us per call`);
}
{
  const circlip: Circlip = { form: "circlip", internal: false, free: 20, thickness: 1.2, widest: 1.2, narrowest: 0.5, lug: 2.5, hole: 1.5 };
  time("retainingRing (circlip, front)", () => retainingRingTs(circlip, "front"), () => retainingRing(circlip, "front"), 20000);
  const e: ERing = { form: "e", reinforced: false, inside: 14, outside: 20, thickness: 1.5, band: 2.5, opening: 8 };
  time("retainingRing (E-ring, section)", () => retainingRingTs(e, "section"), () => retainingRing(e, "section"), 20000);
  const c: CRing = { form: "c", inside: 12, outside: 24, thickness: 2 };
  time("retainingRing (C-ring, front)", () => retainingRingTs(c, "front"), () => retainingRing(c, "front"), 20000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
