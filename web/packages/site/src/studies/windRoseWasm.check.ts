// Checks the wind rose's geometry (studies/windRose.ts) under Node: site.wasm's module 31 (op 3101, ../../rust/src/wind_rose.rs)
// against the TypeScript body roseGeometryTs and against main's code frozen in windRoseMain.ref.ts, the same values to the bit.
// Inputs: the five example tables, seeded made-up shares (zeros and strong parts above the share included) with seeded
// radii and norths, and the degenerate cases: no directions, every share zero (NaN percentages), a NaN share, a NaN and a short
// strong list, a zero radius, shares of both signs, and the ring cap (shares that make the scale infinite, which throws a
// RangeError in TypeScript and in the module's hand-back). Each pass runs twice: with the module in use (its answers also
// asked of wasm.strict, so they are not hand-backs), then with it off. Run from web/:
//   npx tsx packages/site/src/studies/windRoseWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "../wasm.ts";
import { decodeRose, roseGeometry, roseGeometryTs, type RoseGeometry } from "./windRose.ts";
import { EXAMPLES_MAIN, roseMain, type RoseMain } from "./windRoseMain.ref.ts";

let failures = 0;
let cases = 0;
let answered = 0;
function check(ok: boolean, what: string): void {
  cases++;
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

const NON_FINITE = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

/** A seeded number in [lo, hi]; now and then a degenerate one (zero, or a non-finite value) so the edge cases recur. */
function num(rnd: () => number, lo: number, hi: number, degenerate = 0.03): number {
  const d = rnd();
  if (d < degenerate / 2) return 0;
  if (d < degenerate) return NON_FINITE[Math.floor(rnd() * 3)]!;
  return lo + (hi - lo) * rnd();
}

const same = (a: number, b: number): boolean => Object.is(a, b);
const sameNums = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((x, i) => same(x, b[i]!));
const samePts = (a: readonly Pt[] | null, b: readonly Pt[] | null): boolean => (a === null || b === null ? a === b : a.length === b.length && a.every((p, i) => same(p.x, b[i]!.x) && same(p.y, b[i]!.y)));

/** The first way a rose's geometry differs from main's, or null when none. */
function differs(got: RoseGeometry | RoseMain, want: RoseMain): string | null {
  if (!sameNums(got.share, want.share)) return "share";
  if (!sameNums(got.strong, want.strong)) return "strong";
  if (!same(got.scaleMax, want.scaleMax)) return "scaleMax";
  if (!same(got.top, want.top)) return "top";
  if (!same(got.gapK, want.gapK)) return "gapK";
  if (!same(got.gapBearing, want.gapBearing)) return "gapBearing";
  if (!sameNums(got.rings, want.rings)) return "rings";
  if (got.petals.length !== want.petals.length) return "petal count";
  for (let i = 0; i < want.petals.length; i++) {
    if (!samePts(got.petals[i]!.light, want.petals[i]!.light)) return `petal ${i} light`;
    if (!samePts(got.petals[i]!.dark, want.petals[i]!.dark)) return `petal ${i} dark`;
  }
  return null;
}

function throwsRange(f: () => unknown): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof RangeError;
  }
}

type Case = { shares: number[]; strong: number[]; R: number; north: number; label: string };

const inputs: Case[] = [];
for (const [k, ex] of EXAMPLES_MAIN.entries()) {
  for (const north of [0, 37.5, -90, 720.25]) {
    inputs.push({ shares: [...ex.shares], strong: [...ex.strong], R: 55, north, label: `example ${k} north ${north}` });
  }
}
const rnd = prng(20261220);
for (let i = 0; i < 400; i++) {
  const n = [8, 16, 1, 2, 5, 12, 3][Math.floor(rnd() * 7)]!;
  const shares = Array.from({ length: n }, () => num(rnd, 0, 20, 0.02));
  const strong = Array.from({ length: rnd() < 0.1 ? n + 1 : n }, () => num(rnd, 0, 25, 0.02));
  inputs.push({ shares, strong, R: num(rnd, 0, 120, 0.02), north: num(rnd, -720, 720, 0.02), label: `seeded ${i}` });
}
const degenerate: Case[] = [
  { shares: [], strong: [], R: 50, north: 0, label: "no directions" },
  { shares: [0, 0, 0, 0, 0, 0, 0, 0], strong: [0, 0, 0, 0, 0, 0, 0, 0], R: 50, north: 0, label: "every share zero" },
  { shares: [5, Number.NaN, 3, 2], strong: [1, 1, 1, 1], R: 50, north: 0, label: "a NaN share" },
  { shares: [5, 3, 2, 1], strong: [], R: 50, north: 0, label: "no strong parts" },
  { shares: [5, 3, 2, 1], strong: [Number.NaN, 1], R: 50, north: 0, label: "a NaN strong part and a short list" },
  { shares: [5, 3, 2, 1], strong: [9, 9, 9, 9, 9], R: 50, north: 0, label: "strong parts beyond their shares" },
  { shares: [5, 3, 2, 1], strong: [1, 1, 1, 1], R: 0, north: 0, label: "a zero radius" },
  { shares: [5, -3, 2, 1], strong: [0, 0, 0, 0], R: 50, north: 0, label: "a negative share" },
  { shares: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], strong: [], R: 50, north: 0, label: "fifty directions" },
  { shares: [7], strong: [0], R: 50, north: 0, label: "one direction" },
];
for (const d of degenerate) inputs.push(d);

function pass(mode: "module" | "typescript"): { petals: number } {
  let petals = 0;
  for (const c of inputs) {
    const want = roseMain(c.shares, c.strong, c.R, c.north);
    const ts = roseGeometryTs(c.shares, c.strong, c.R, c.north);
    const d1 = differs(ts, want);
    check(d1 === null, `${mode} TypeScript body, ${c.label}: ${d1 ?? "same"}`);
    const routed = roseGeometry(c.shares, c.strong, c.R, c.north);
    const d2 = differs(routed, want);
    check(d2 === null, `${mode} routed, ${c.label}: ${d2 ?? "same"}`);
    if (mode === "module") {
      const direct = wasm.strict(3101, [c.R, c.north, Float64Array.from(c.shares), Float64Array.from(c.strong)]);
      if (direct instanceof Float64Array) {
        answered++;
        const d3 = differs(decodeRose(direct), want);
        check(d3 === null, `module answer, ${c.label}: ${d3 ?? "same"}`);
      }
    }
    petals += want.petals.filter((p) => p.light || p.dark).length;
  }
  // the ring cap: shares that make the scale infinite throw a RangeError in both bodies
  const capped = [1e308, -1e308];
  check(throwsRange(() => roseGeometryTs(capped, [0, 0], 50, 0)), `${mode}: the TypeScript body throws the ring cap`);
  check(throwsRange(() => roseGeometry(capped, [0, 0], 50, 0)), `${mode}: the routed call throws the ring cap`);
  return { petals };
}

const inModule = pass("module");
await wasm.use(null);
check(!wasm.inUse(), "the module is off for the TypeScript pass");
const inTs = pass("typescript");

console.log(`${cases} comparisons (module pass ${inModule.petals} drawn petals; TypeScript pass ${inTs.petals}; ${answered} strict module answers); ${failures} failures`);
