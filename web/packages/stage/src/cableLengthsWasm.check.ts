// Checks stage.wasm (the Rust in ../rust/src/cable_length.rs, module 33, op 3301) against cableLengthsTs in cableLengthShapes.ts,
// on seeded made-up inputs: racks side by side in a row, racks in other rows, gaps near and far from the side-by-side distance,
// empty outlines, a rack at both ends, unknown rack ids, panels and equipment at each end, and bad numbers or racks sharing
// one id (both handed to the TypeScript). Compares the routed export with the TypeScript body the same to the bit, and counts
// the module's answers (a call the module hands back is not an answer). Then times the TypeScript against the module for a
// typical case.
// Run from web/:
//   npx tsx packages/stage/src/cableLengthsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { cableLengths, cableLengthsTs, type CableEnd, type CableRun, type LengthOptions, type RackFoot } from "./cableLengthShapes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// the calls the module answered (not handed back to the TypeScript)
let answers = 0;
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  const out = realCall(op, args as never);
  if (op === 3301 && out !== NO_WASM) answers++;
  return out;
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

/** Two lists of lengths the same to the bit (NaN and -0 included, null the same). */
function sameLengths(a: readonly (number | null)[], b: readonly (number | null)[]): boolean {
  return a.length === b.length && a.every((v, i) => (v === null || b[i] === null ? v === b[i] : Object.is(v, b[i])));
}

interface Case {
  racks: RackFoot[];
  runs: CableRun[];
  o: LengthOptions;
  near: number;
  valid: boolean;
}

function caseOf(seed: number): Case {
  const r = prng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const count = 1 + Math.floor(r() * 8);
  const racks: RackFoot[] = [];
  let x0 = 0;
  for (let i = 0; i < count; i++) {
    const row = r() < 0.6;
    let ring: { x: number; y: number }[];
    if (r() < 0.03) {
      ring = []; // an empty outline: the gap to it is infinite
    } else if (row) {
      const w = 400 + r() * 600;
      const d = 400 + r() * 600;
      const y0 = r() < 0.8 ? 0 : r() * 3000;
      ring = [
        { x: x0, y: y0 },
        { x: x0 + w, y: y0 },
        { x: x0 + w, y: y0 + d },
        { x: x0, y: y0 + d },
      ];
      x0 += w + (r() < 0.8 ? r() * 120 : r() * 500);
    } else {
      const n = 3 + Math.floor(r() * 4);
      ring = Array.from({ length: n }, () => ({ x: r() * 6000, y: r() * 6000 }));
    }
    const mid = ring.length && r() < 0.9
      ? { x: ring.reduce((s, p) => s + p.x, 0) / ring.length, y: ring.reduce((s, p) => s + p.y, 0) / ring.length }
      : { x: r() * 6000, y: r() * 3000 };
    racks.push({ id: `R${i}`, ring, middle: mid });
  }
  const ids = racks.map((rk) => rk.id);
  const end = (): CableEnd => ({
    rack: r() < 0.06 ? "X" : pick(ids),
    height: r() * 3000,
    panel: r() < 0.5,
  });
  const runs: CableRun[] = [];
  const nruns = 1 + Math.floor(r() * 12);
  for (let k = 0; k < nruns; k++) {
    const a = end();
    const b = r() < 0.15 ? { ...end(), rack: a.rack } : end();
    runs.push({ a, b });
  }
  let o: LengthOptions = { swanNeck: r() * 600, tail: r() * 400, floor: r() * 900 };
  const near = r() < 0.8 ? 100 : r() * 300;
  let valid = true;
  // a tenth of the cases get bad numbers (handed to the TypeScript) or racks sharing one id
  const bad = r();
  if (bad < 0.04 && runs.length) runs[0] = { ...runs[0]!, a: { ...runs[0]!.a, height: Number.NaN } };
  else if (bad < 0.07) o = { ...o, floor: Number.POSITIVE_INFINITY };
  else if (bad < 0.09 && racks.length > 1) racks[1] = { ...racks[1]!, id: racks[0]!.id };
  if (!Number.isFinite(runs[0]?.a.height ?? 0) || !Number.isFinite(o.floor)) valid = false;
  if (new Set(racks.map((rk) => rk.id)).size !== racks.length) valid = false;
  return { racks, runs, o, near, valid };
}

// the seeded cases: most valid, a tenth handed or sharing ids
let validCompared = 0;
let moduleAnswered = 0;
let nonNull = 0;
let invalidRun = 0;
for (let k = 0; k < 2400; k++) {
  const c = caseOf(0x0cab1e + k * 7919);
  const before = answers;
  const routed = cableLengths(c.racks, c.runs, c.o, c.near);
  const ts = cableLengthsTs(c.racks, c.runs, c.o, c.near);
  check(sameLengths(routed, ts), `case ${k}: routed ${JSON.stringify(routed)} vs TypeScript ${JSON.stringify(ts)}`);
  if (c.valid) {
    validCompared++;
    nonNull += ts.filter((v) => v !== null).length;
    if (answers > before) moduleAnswered++;
  } else {
    invalidRun++;
  }
}
check(validCompared >= 1000, `at least 1,000 valid compared (${validCompared})`);
check(moduleAnswered > 0, "the module answers the valid cases");
console.log(
  `cableLengths: ${validCompared} valid compared (${moduleAnswered} answered by the module, ${nonNull} non-null lengths), ${invalidRun} bad or duplicate-id cases (TypeScript), ${answers} module answers in all`,
);

// a named bad number: the module hands it to the TypeScript, which gives the same answer
{
  const racks: RackFoot[] = [{ id: "A", ring: [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 600 }, { x: 0, y: 600 }], middle: { x: 300, y: 300 } }];
  const runs: CableRun[] = [{ a: { rack: "A", height: Number.NaN, panel: false }, b: { rack: "A", height: 1000, panel: true } }];
  const o: LengthOptions = { swanNeck: 300, tail: 200, floor: 500 };
  const before = answers;
  const routed = cableLengths(racks, runs, o);
  check(answers === before, "a NaN height is handed to the TypeScript");
  check(sameLengths(routed, cableLengthsTs(racks, runs, o)), "a NaN height gives the TypeScript's answer");
}

// time the TypeScript against the module for a typical case: six racks in a row, ten cables between them
const typicalRacks: RackFoot[] = Array.from({ length: 6 }, (_, i) => ({
  id: `T${i}`,
  ring: [
    { x: i * 650, y: 0 },
    { x: i * 650 + 600, y: 0 },
    { x: i * 650 + 600, y: 600 },
    { x: i * 650, y: 600 },
  ],
  middle: { x: i * 650 + 300, y: 300 },
}));
const typicalRuns: CableRun[] = Array.from({ length: 10 }, (_, i) => ({
  a: { rack: `T${i % 6}`, height: 1500 + i * 40, panel: i % 2 === 0 },
  b: { rack: `T${(i * 5 + 2) % 6}`, height: 900 + i * 30, panel: i % 3 === 0 },
}));
const typicalO: LengthOptions = { swanNeck: 250, tail: 150, floor: 400 };
{
  const reps = 20000;
  for (let w = 0; w < 2; w++) {
    let t0 = performance.now();
    for (let i = 0; i < reps; i++) cableLengthsTs(typicalRacks, typicalRuns, typicalO);
    const tsUs = ((performance.now() - t0) * 1000) / reps;
    t0 = performance.now();
    for (let i = 0; i < reps; i++) cableLengths(typicalRacks, typicalRuns, typicalO);
    const wasmUs = ((performance.now() - t0) * 1000) / reps;
    if (w === 1) console.log(`timing six racks in a row, ten cables (${reps} calls): TypeScript ${tsUs.toFixed(2)} us, module ${wasmUs.toFixed(2)} us`);
  }
}

console.log(failures === 0 ? "cableLengthsWasm.check: all passed" : `cableLengthsWasm.check: ${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
