// Checks the ground block's frame (studies/groundBlock.ts) under Node: site.wasm's module 33 (op 3301, ../../rust/src/ground_block.rs)
// against the TypeScript body blockFrameTs and against main's code frozen in groundBlockMain.ref.ts, the same values to the bit.
// Inputs: seeded made-up layer stacks (one to nine layers, thin and thick, the thin floor from zero to one, the explode from zero
// to one, block sizes from half a metre to 500, zero and non-finite figures included) and the degenerate cases: no layers (the
// module hands back, the TypeScript body answers), one layer, a zero-width block, a square block, equal thicknesses. Each pass
// runs twice: with the module in use (its answers also asked of wasm.strict), then with it off. Run from web/:
//   npx tsx packages/site/src/studies/groundBlockWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "../wasm.ts";
import { blockFrame, blockFrameTs, decodeBlock, type BlockFrame } from "./groundBlock.ts";
import { blockMain, type BlockMain } from "./groundBlockMain.ref.ts";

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
const sameNums = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((x, i) => same(x, b[i]!));
const samePts = (a: readonly Pt[], b: readonly Pt[]): boolean => a.length === b.length && a.every((p, i) => same(p.x, b[i]!.x) && same(p.y, b[i]!.y));

/** The first way a frame differs from main's, or null when none. */
function differs(got: BlockFrame | BlockMain, want: BlockMain): string | null {
  if (!same(got.s, want.s)) return "s";
  if (!same(got.shift, want.shift)) return "shift";
  if (!same(got.gap, want.gap)) return "gap";
  if (!sameNums(got.drawn, want.drawn)) return "drawn";
  if (got.slabs.length !== want.slabs.length || !got.slabs.every((sl, i) => same(sl.top, want.slabs[i]!.top) && same(sl.bottom, want.slabs[i]!.bottom))) return "slabs";
  if (got.corners.length !== want.corners.length) return "corner count";
  for (let i = 0; i < want.corners.length; i++) {
    if (!samePts(got.corners[i]!.right, want.corners[i]!.right)) return `layer ${i} right face`;
    if (!samePts(got.corners[i]!.left, want.corners[i]!.left)) return `layer ${i} left face`;
    if (!samePts(got.corners[i]!.top, want.corners[i]!.top)) return `layer ${i} top face`;
  }
  if (!samePts(got.anchors, want.anchors)) return "anchors";
  return null;
}

type Case = { thicknesses: number[]; W: number; B: number; size: number; explode: number; thin: number; label: string };
const inputs: Case[] = [];
const rnd = prng(20261222);
for (let i = 0; i < 400; i++) {
  const K = 1 + Math.floor(rnd() * 9);
  const thicknesses = Array.from({ length: K }, () => num(rnd, 0, 4, 0.03));
  inputs.push({ thicknesses, W: num(rnd, 0.5, 500, 0.02), B: num(rnd, 0.5, 500, 0.02), size: num(rnd, 10, 300, 0.02), explode: num(rnd, 0, 1, 0.05), thin: num(rnd, 0, 1, 0.05), label: `seeded ${i}` });
}
const degenerate: Case[] = [
  { thicknesses: [], W: 6, B: 6, size: 110, explode: 0.3, thin: 0.12, label: "no layers" },
  { thicknesses: [1.5], W: 6, B: 6, size: 110, explode: 0.3, thin: 0.12, label: "one layer" },
  { thicknesses: [0.3, 1.2, 0.05, 2], W: 0, B: 6, size: 110, explode: 0.3, thin: 0.12, label: "a zero-width block" },
  { thicknesses: [0.3, 1.2, 0.05, 2], W: 6, B: 6, size: 110, explode: 0, thin: 0, label: "square, not pulled apart, no thin floor" },
  { thicknesses: [1, 1, 1, 1], W: 3, B: 9, size: 110, explode: 1, thin: 1, label: "equal layers, pulled fully apart" },
  { thicknesses: [0, 0, 0], W: 3, B: 9, size: 110, explode: 0.5, thin: 0.5, label: "no thickness at all" },
  { thicknesses: [0.2, 3], W: 3, B: 9, size: 0, explode: 0.5, thin: 0.1, label: "zero size" },
];
for (const d of degenerate) inputs.push(d);

function pass(mode: "module" | "typescript"): { frames: number } {
  let frames = 0;
  for (const c of inputs) {
    const want = blockMain(c.thicknesses, c.W, c.B, c.size, c.explode, c.thin);
    const ts = blockFrameTs(c.thicknesses, c.W, c.B, c.size, c.explode, c.thin);
    const d1 = differs(ts, want);
    check(d1 === null, `${mode} TypeScript body, ${c.label}: ${d1 ?? "same"}`);
    const routed = blockFrame(c.thicknesses, c.W, c.B, c.size, c.explode, c.thin);
    const d2 = differs(routed, want);
    check(d2 === null, `${mode} routed, ${c.label}: ${d2 ?? "same"}`);
    if (mode === "module") {
      let direct: unknown = null;
      try {
        direct = wasm.strict(3301, [c.W, c.B, c.size, c.explode, c.thin, Float64Array.from(c.thicknesses)]);
      } catch (e) {
        // a series the module hands back throws here (HandedToTypeScript): the TypeScript body answers it, checked above
        if (!(e instanceof Error) || e.constructor.name !== "HandedToTypeScript") throw e;
      }
      if (direct instanceof Float64Array) {
        answered++;
        const d3 = differs(decodeBlock(direct), want);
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
