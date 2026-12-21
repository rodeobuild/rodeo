// Checks geom.wasm's view index ops (../rust/src/view_index.rs, module 40, ops 4013 fillIndex, 4014 lightTriangles,
// 4015 ownUvs) against viewIndex.ts's TypeScript bodies: the same numbers to the bit, in the same order, on seeded
// made-up run lists and UV arrays: empty runs, one-triangle runs, runs of 24 and 25 and up, detail 0, 0.5, 1, NaN and
// negative, flags past the array's end, hidden and shown objects, odd UV lengths, outputs longer and shorter than the
// input. Every comparison goes through wasm.strict, so a hand-off or a trap fails it. Then times a 1,000,000-triangle
// index build and lighter frame, TypeScript against the module (best of three, warm). Run from web/:
//   npx tsx packages/geom/src/viewIndexWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { fillIndexTs, lightTrianglesTs, ownUvsTs } from "./viewIndex.ts";

// The module's answers straight from geom.wasm (wasm.strict throws where the module would hand the input to the
// TypeScript or traps, so a fallback cannot hide a failure).
const fillIndex = (runs: Int32Array, width: number, visible: Uint8Array): Uint32Array => wasm.strict(4013, [runs, width, visible]) as Uint32Array;
const lightTriangles = (runs: Int32Array, detail: number, visible: Uint8Array | null): Uint32Array =>
  wasm.strict(4014, [runs, detail, visible]) as Uint32Array;
const uvsWritten = (uvs: Float32Array, length: number): Float32Array => wasm.strict(4015, [uvs, length]) as Float32Array;

let failures = 0;
let cases = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two arrays of numbers the same to the bit (NaN and -0 included), in the same order. */
function sameNumbers(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/** Runs (4 numbers a run: object, part, start, end), ascending and not overlapping, with 1 to 200 triangles in most runs. */
function makeRuns(rnd: () => number, objects: number, count: number): Int32Array {
  const out = new Int32Array(count * 4);
  let at = 0;
  for (let r = 0; r < count; r++) {
    const len = rnd() < 0.1 ? 0 : rnd() < 0.2 ? 1 : rnd() < 0.3 ? 24 + Math.floor(rnd() * 3) : Math.floor(rnd() * 200);
    out[4 * r] = Math.floor(rnd() * (objects + 2)); // a few objects past the flags' end
    out[4 * r + 1] = Math.floor(rnd() * 4) - 1;
    out[4 * r + 2] = at;
    at += len;
    out[4 * r + 3] = at;
  }
  return out;
}

function makeFlags(rnd: () => number, objects: number): Uint8Array {
  const f = new Uint8Array(objects);
  for (let i = 0; i < objects; i++) f[i] = rnd() < 0.5 ? 1 : 0;
  return f;
}

const DETAILS = [0, 0.5, 1, 0.25, 0.1, 0.02, Number.NaN, -1, 2];

for (let seed = 1; seed <= 300; seed++) {
  const rnd = prng(seed * 7919);
  const objects = 1 + Math.floor(rnd() * 12);
  const count = Math.floor(rnd() * 14);
  const runs = makeRuns(rnd, objects, count);
  const visible = makeFlags(rnd, objects);
  const detail = DETAILS[seed % DETAILS.length]!;

  for (const width of [3, 2]) {
    const want = fillIndexTs(runs, width, visible);
    const got = fillIndex(runs, width, visible);
    cases++;
    if (want.length > 0) nonEmpty++;
    check(sameNumbers(got, want), `fillIndex seed ${seed} width ${width}: ${want.length} vs ${got.length}`);
  }

  const lw = lightTrianglesTs(runs, detail, visible);
  const lg = lightTriangles(runs, detail, visible);
  cases++;
  if (lw.length > 0) nonEmpty++;
  check(sameNumbers(lg, lw), `lightTriangles seed ${seed} detail ${detail}: ${lw.length} vs ${lg.length}`);

  const la = lightTrianglesTs(runs, detail, null);
  const lb = lightTriangles(runs, detail, null);
  cases++;
  check(sameNumbers(lb, la), `lightTriangles (all runs) seed ${seed} detail ${detail}`);
}

// Flags past the array's end: a run of an object the flags do not hold is not hidden (undefined is not 0).
{
  const runs = new Int32Array([0, 0, 0, 5, 3, 0, 5, 9, 7, 0, 9, 10]);
  const visible = new Uint8Array([0]);
  const want = fillIndexTs(runs, 3, visible);
  check(sameNumbers(fillIndex(runs, 3, visible), want), "fillIndex: an object past the flags is shown");
  const lw = lightTrianglesTs(runs, 0.5, visible);
  check(sameNumbers(lightTriangles(runs, 0.5, visible), lw), "lightTriangles: an object past the flags is shown");
  cases += 2;
}

// Empty runs.
{
  const e = new Int32Array(0);
  check(sameNumbers(fillIndex(e, 3, new Uint8Array(0)), fillIndexTs(e, 3, new Uint8Array(0))), "fillIndex: empty");
  check(sameNumbers(lightTriangles(e, 0.5, null), lightTrianglesTs(e, 0.5, null)), "lightTriangles: empty");
  cases += 2;
}

// Odd and even UV lengths, outputs longer and shorter than the input.
for (let seed = 1; seed <= 200; seed++) {
  const rnd = prng(seed * 104729);
  const n = Math.floor(rnd() * 60);
  const uvs = new Float32Array(n);
  for (let i = 0; i < n; i++) uvs[i] = (rnd() - 0.5) * 4 + (rnd() < 0.05 ? Number.NaN : 0);
  for (const outLen of [n, n + 3, Math.max(0, n - 3), n + 1]) {
    const a = new Float32Array(outLen).fill(7);
    const b = new Float32Array(outLen).fill(7);
    ownUvsTs(uvs, a);
    b.set(uvsWritten(uvs, b.length));
    cases++;
    if (a.length > 0) nonEmpty++;
    check(sameNumbers(b, a), `ownUvs seed ${seed} uvs ${n} out ${outLen}`);
  }
}

// Timing: a 1,000,000-triangle object set, a third of it hidden, best of three, warm.
{
  const rnd = prng(42);
  const objects = 2000;
  const runs = makeRuns(rnd, objects, 60000);
  const visible = makeFlags(rnd, objects);
  const tris = runs[runs.length - 1]! + 1;
  const time = (f: () => unknown): number => {
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const fillTs = time(() => fillIndexTs(runs, 3, visible));
  const fillWasm = time(() => fillIndex(runs, 3, visible));
  const lightTs = time(() => lightTrianglesTs(runs, 0.5, visible));
  const lightWasm = time(() => lightTriangles(runs, 0.5, visible));
  console.log(`timing (warm, best of 3, ${tris.toLocaleString("en")} triangles in ${runs.length / 4} runs):`);
  console.log(`  fillIndex      TypeScript ${fillTs.toFixed(2)} ms   module ${fillWasm.toFixed(2)} ms`);
  console.log(`  lightTriangles TypeScript ${lightTs.toFixed(2)} ms   module ${lightWasm.toFixed(2)} ms`);
  check(sameNumbers(fillIndex(runs, 3, visible), fillIndexTs(runs, 3, visible)), "timing set: fillIndex");
  check(sameNumbers(lightTriangles(runs, 0.5, visible), lightTrianglesTs(runs, 0.5, visible)), "timing set: lightTriangles");
}

console.log(`${cases} comparisons (${nonEmpty} non-empty), ${failures} differences`);
if (failures > 0) process.exit(1);
