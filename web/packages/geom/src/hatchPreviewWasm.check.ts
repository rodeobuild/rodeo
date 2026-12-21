// Checks geom.wasm (rust/src/hatch_preview.rs, module 44, op 4401) against the TypeScript body of the Hatch editor's
// preview lines (hatchPreview.ts: segmentsTs), on seeded made-up hatches: one to six families, with the base, offset and
// period of each drawn from ordinary, tiny, zero, and near-parallel values (a family with a zero period, a spacing at or
// under the minimum, a negative or NaN dash, dashes from none to over one, dash lengths that leave nothing to draw), and
// hatches whose lines reach the segment budget. Each answer is compared number by number (Object.is), the module's
// answers come from the routed call (run strictly, so every case must reach the module). Then times the TypeScript and
// the module on a 12-family hatch of wide spacing. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/hatchPreviewWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { hatchPreviewSegments, segmentsTs } from "./hatchPreview.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 4401 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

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
const rnd = prng(20261222);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

function randomFamilies(): Float64Array {
  const n = pick([1, 1, 2, 3, 4, 6]);
  const out = new Float64Array(7 * n);
  for (let f = 0; f < n; f++) {
    const o = 7 * f;
    out[o] = pick([range(-50, 50), 0, 1e3]);
    out[o + 1] = pick([range(-50, 50), 0]);
    const ang = range(0, 2 * Math.PI);
    const spacing = pick([range(0.5, 20), range(0.5, 20), 1, 0, 1e-5, NaN]);
    out[o + 2] = pick([Math.cos(ang) * spacing, Math.cos(ang) * spacing, 0, spacing]);
    out[o + 3] = pick([Math.sin(ang) * spacing, Math.sin(ang) * spacing, 0, spacing]);
    const plen = pick([range(0.5, 40), range(0.5, 40), 1, 0, 0.01, NaN]);
    const pa = range(0, 2 * Math.PI);
    out[o + 4] = pick([Math.cos(pa) * plen, Math.cos(pa) * plen, plen, 0]);
    out[o + 5] = pick([Math.sin(pa) * plen, Math.sin(pa) * plen, 0, plen]);
    out[o + 6] = pick([0, 0.3, 0.5, 1, 2.5, -1, NaN, range(0, 1), range(0, 4)]);
  }
  return out;
}

function sameList(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

let cases = 0;
let segmentTotal = 0;
for (let c = 0; c < 6000; c++) {
  const fams = randomFamilies();
  const before = moduleCalls;
  const got = hatchPreviewSegments(fams);
  const want = segmentsTs(fams);
  check(moduleCalls === before + 1, `case ${c} reaches the module`);
  check(sameList(got, want), `case ${c}: module ${Array.from(got).slice(0, 12)}…, TypeScript ${Array.from(want).slice(0, 12)}…`);
  cases++;
  segmentTotal += got.length;
}
console.log(`hatchPreview: ${cases} hatches compared, ${segmentTotal.toLocaleString("en")} numbers in all answers`);

// a hatch of 12 families with wide spacing, drawn at the budget's edge
const wide = new Float64Array(7 * 12);
for (let f = 0; f < 12; f++) {
  const o = 7 * f;
  wide.set([0, 0, 0.5 * Math.cos(f), 0.5 * Math.sin(f) + 3, 1, 0.2 * f, pick([0, 0.5])], o);
  wide[o + 2] = 0.8;
  wide[o + 3] = 0.6 + f * 0.05;
  wide[o + 4] = 12;
  wide[o + 5] = 0;
}
function time(f: () => unknown): number {
  for (let i = 0; i < 20; i++) f();
  const runs: number[] = [];
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) f();
    runs.push((performance.now() - t0) / 50);
  }
  return Math.min(...runs);
}
const tsTime = time(() => segmentsTs(wide));
const wTime = time(() => hatchPreviewSegments(wide));
console.log(`timing, warm, best of five (ms): hatch preview 12 families TS ${tsTime.toFixed(4)}, module ${wTime.toFixed(4)}`);

check(failures === 0, "hatch preview: no differences");
console.log(failures === 0 ? "hatchPreviewWasm: 0 differences" : `hatchPreviewWasm: ${failures} differences`);
if (failures > 0) process.exitCode = 1;
