// Checks the soil texture triangle's geometry (studies/soilTriangle.ts) under Node: site.wasm's module 34 (op 3401, ../../rust/src/
// soil_triangle.rs) against the TypeScript body soilFrameTs and against main's code frozen in soilTriangleMain.ref.ts, the same
// values to the bit. Inputs: the bases from zero to 300 mm, the grid steps of 10 and 20 (and 5), the tick lengths from zero to 5,
// seeded sample lists of up to twelve soils (sand and clay anywhere from 0 to 100, zero and non-finite figures included) and the
// degenerate cases: no samples, a zero base, a NaN sample, a zero tick, a step of 100. Each pass runs twice: with the module in use
// (its answers also asked of wasm.strict), then with it off. Run from web/:
//   npx tsx packages/site/src/studies/soilTriangleWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "../wasm.ts";
import { decodeSoil, soilFrame, soilFrameTs, type SoilFrame } from "./soilTriangle.ts";
import { soilMain, type SoilMain } from "./soilTriangleMain.ref.ts";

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

const NON_FINITE = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
function num(rnd: () => number, lo: number, hi: number, degenerate = 0.02): number {
  const d = rnd();
  if (d < degenerate / 2) return 0;
  if (d < degenerate) return NON_FINITE[Math.floor(rnd() * 3)]!;
  return lo + (hi - lo) * rnd();
}

const same = (a: number, b: number): boolean => Object.is(a, b);
const samePt = (a: Pt, b: Pt): boolean => same(a.x, b.x) && same(a.y, b.y);
const samePts = (a: readonly Pt[], b: readonly Pt[]): boolean => a.length === b.length && a.every((p, i) => samePt(p, b[i]!));
const samePairs = (a: readonly (readonly [Pt, Pt])[], b: readonly (readonly [Pt, Pt])[]): boolean => a.length === b.length && a.every((s, i) => samePt(s[0], b[i]![0]) && samePt(s[1], b[i]![1]));

/** The first way a frame differs from main's, or null when none. */
function differs(got: SoilFrame | SoilMain, want: SoilMain): string | null {
  if (got.classes.length !== want.classes.length) return "class count";
  for (let i = 0; i < want.classes.length; i++) {
    const g = got.classes[i]!;
    const w = want.classes[i]!;
    if (g.name !== w.name) return `class ${i} name`;
    if (!same(g.sand, w.sand) || !same(g.clay, w.clay)) return `class ${i} centre`;
    if (!samePt(g.at, w.at)) return `class ${i} point`;
    if (!same(g.chord, w.chord)) return `class ${i} chord`;
    if (!samePts(g.polygon, w.polygon)) return `class ${i} outline`;
  }
  if (!samePairs(got.segments, want.segments)) return "grid segments";
  if (!samePairs(got.ticks, want.ticks)) return "tick marks";
  if (!samePts(got.samples, want.samples)) return "sample points";
  return null;
}

type Case = { base: number; step: number; tick: number; samples: { sand: number; clay: number }[]; label: string };
const inputs: Case[] = [];
const rnd = prng(20261223);
for (let i = 0; i < 300; i++) {
  const n = Math.floor(rnd() * 13);
  const samples = Array.from({ length: n }, () => ({ sand: num(rnd, 0, 100, 0.02), clay: num(rnd, 0, 100, 0.02) }));
  inputs.push({ base: num(rnd, 0, 300, 0.02), step: [10, 20, 5][Math.floor(rnd() * 3)]!, tick: num(rnd, 0, 5, 0.02), samples, label: `seeded ${i}` });
}
const degenerate: Case[] = [
  { base: 130, step: 20, tick: 2, samples: [], label: "no samples" },
  { base: 0, step: 20, tick: 2, samples: [{ sand: 40, clay: 20 }], label: "a zero base" },
  { base: 130, step: 10, tick: 2, samples: [{ sand: Number.NaN, clay: 20 }], label: "a NaN sample" },
  { base: 130, step: 20, tick: 0, samples: [{ sand: 40, clay: 20 }], label: "a zero tick" },
  { base: 130, step: 100, tick: 2, samples: [{ sand: 100, clay: 0 }], label: "a step of 100" },
  { base: 130, step: 20, tick: 2, samples: [{ sand: 0, clay: 100 }, { sand: 100, clay: 0 }, { sand: 33.3, clay: 33.3 }], label: "the three corners" },
];
for (const d of degenerate) inputs.push(d);

function pass(mode: "module" | "typescript"): { frames: number } {
  let frames = 0;
  for (const c of inputs) {
    const want = soilMain(c.base, c.step, c.tick, c.samples);
    const ts = soilFrameTs(c.base, c.step, c.tick, c.samples);
    const d1 = differs(ts, want);
    check(d1 === null, `${mode} TypeScript body, ${c.label}: ${d1 ?? "same"}`);
    const routed = soilFrame(c.base, c.step, c.tick, c.samples);
    const d2 = differs(routed, want);
    check(d2 === null, `${mode} routed, ${c.label}: ${d2 ?? "same"}`);
    if (mode === "module") {
      const pairs = new Float64Array(c.samples.length * 2);
      c.samples.forEach((sm, i) => {
        pairs[2 * i] = sm.sand;
        pairs[2 * i + 1] = sm.clay;
      });
      const direct = wasm.strict(3401, [c.base, c.step, c.tick, pairs]);
      if (direct instanceof Float64Array) {
        answered++;
        const d3 = differs(decodeSoil(direct), want);
        check(d3 === null, `module answer, ${c.label}: ${d3 ?? "same"}`);
      }
    }
    frames++;
  }
  return { frames };
}

const inModule = pass("module");
await wasm.use(null);
check(!wasm.inUse(), "the module is off for the TypeScript pass");
const inTs = pass("typescript");

console.log(`${comparisons} comparisons (module pass ${inModule.frames} frames; TypeScript pass ${inTs.frames}; ${answered} strict module answers); ${failures} failures`);
