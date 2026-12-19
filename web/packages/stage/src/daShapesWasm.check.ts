// Checks stage.wasm (the Rust in ../rust/src/da_shapes.rs, module 34, op 3401) against nearestOnPathTs in daShapes.ts, on
// seeded made-up inputs: runs of lines with repeated points (zero-length segments), one- and two-point runs, a point on a
// line, beside it and past its ends, and ties between segments. Compares the routed export with the TypeScript body the same
// to the bit (NaN included), and counts the module's answers. Then times the TypeScript against the module for a typical run.
// Run from web/:
//   npx tsx packages/stage/src/daShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { nearestOnPath, nearestOnPathTs } from "./daShapes.ts";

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
  if (op === 3401 && out !== NO_WASM) answers++;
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

/** Two results the same to the bit (NaN and -0 included), null the same. */
function same(a: { at: Pt; distance: number } | null, b: { at: Pt; distance: number } | null): boolean {
  if (a === null || b === null) return a === b;
  return Object.is(a.at.x, b.at.x) && Object.is(a.at.y, b.at.y) && Object.is(a.distance, b.distance);
}

let valid = 0;
let found = 0;
let nulls = 0;
for (let k = 0; k < 2400; k++) {
  const r = prng(0xda0 + k * 104729);
  const count = Math.floor(r() * 12); // 0 and 1 give null
  const points: Pt[] = Array.from({ length: count }, () => ({ x: (r() - 0.5) * 8000, y: (r() - 0.5) * 8000 }));
  if (count > 2 && r() < 0.2) points[1] = { ...points[0]! }; // a zero-length segment
  if (count > 1 && r() < 0.1) points.push({ ...points[points.length - 1]! }); // a repeated last point
  const p: Pt = r() < 0.2 && points.length > 1
    ? { x: (points[0]!.x + points[1]!.x) / 2, y: (points[0]!.y + points[1]!.y) / 2 } // on a segment
    : { x: (r() - 0.5) * 12000, y: (r() - 0.5) * 12000 };
  const finite = points.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)) && Number.isFinite(p.x) && Number.isFinite(p.y);
  const before = answers;
  const routed = nearestOnPath(points, p);
  const ts = nearestOnPathTs(points, p);
  check(same(routed, ts), `case ${k}: routed ${JSON.stringify(routed)} vs TypeScript ${JSON.stringify(ts)}`);
  if (finite) {
    valid++;
    if (ts) found++;
    else nulls++;
    check(answers > before || points.length < 2, `case ${k}: the module answers`);
  }
}
check(valid >= 1000, `at least 1,000 valid compared (${valid})`);
console.log(`nearestOnPath: ${valid} valid compared (${found} found a point, ${nulls} null for under two points), ${answers} module answers in all`);

// a NaN in the point: the module gives the TypeScript's answer (NaN in, NaN out)
{
  const points: Pt[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  check(same(nearestOnPath(points, { x: Number.NaN, y: 0 }), nearestOnPathTs(points, { x: Number.NaN, y: 0 })), "a NaN point gives the TypeScript's answer");
}

// time the TypeScript against the module for a typical run: six lines of a cable path, a point beside it
const typicalRun: Pt[] = Array.from({ length: 7 }, (_, i) => ({ x: i * 1500, y: (i % 2) * 400 }));
const typicalPoint: Pt = { x: 2300, y: 900 };
{
  const reps = 20000;
  for (let w = 0; w < 2; w++) {
    let t0 = performance.now();
    for (let i = 0; i < reps; i++) nearestOnPathTs(typicalRun, typicalPoint);
    const tsUs = ((performance.now() - t0) * 1000) / reps;
    t0 = performance.now();
    for (let i = 0; i < reps; i++) nearestOnPath(typicalRun, typicalPoint);
    const wasmUs = ((performance.now() - t0) * 1000) / reps;
    if (w === 1) console.log(`timing a seven-point run (${reps} calls): TypeScript ${tsUs.toFixed(2)} us, module ${wasmUs.toFixed(2)} us`);
  }
}

console.log(failures === 0 ? "daShapesWasm.check: all passed" : `daShapesWasm.check: ${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
