// Checks geom.wasm's joined (../rust/src/extract.rs, module 8: op 801) against extractShapes.ts's joinedTs body: the
// same curves to the bit on seeded made-up straight pieces: closed loops and open chains, branches where three pieces
// meet, duplicated pieces, zero-length pieces, collinear runs, points near enough to share, and the sizes 0, 1 and
// 2000. Each case compares the module's own answer (wasm.strict) with the TypeScript, keys in order, and the routed
// joined as well. Then times the TypeScript against the module on a realistic run (a warm call, best of five). Run
// from web/:
//   npx tsx packages/geom/src/extractShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { joined, joinedTs } from "./extractShapes.ts";

type Pt = readonly [number, number, number];
type Seg = readonly [Pt, Pt];

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let closedCurves = 0;
let openCurves = 0;
function fail(what: string): void {
  console.log(`FAIL ${what}`);
  failures++;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) fail(`geom.wasm starts (${bytes.length} bytes)`);

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Whether two curve lists agree to the bit, keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => same(v, b[i]));
  }
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    if (ka.join() !== Object.keys(b).join()) return false;
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

function check(what: string, segments: readonly Seg[], size: number): void {
  cases++;
  let ts: unknown;
  let tsErr: unknown;
  try {
    ts = joinedTs(segments, size);
  } catch (e) {
    tsErr = e;
  }
  let wa: unknown;
  let waErr: unknown;
  try {
    wa = wasm.strict(801, [Float64Array.from(segments.flatMap(([a, b]) => [a[0], a[1], a[2], b[0], b[1], b[2]])), size]);
  } catch (e) {
    waErr = e;
  }
  if (tsErr !== undefined || waErr !== undefined) {
    if (tsErr !== undefined && waErr !== undefined) return;
    fail(`${what}: ${tsErr !== undefined ? "the TypeScript" : "the module"} throws alone`);
    return;
  }
  if (!same(wa, ts)) fail(`${what}: joined differs`);
  if (!same(joined(segments, size), ts)) fail(`${what}: routed joined differs`);
  for (const c of ts as { closed: boolean }[]) (c.closed ? closedCurves++ : openCurves++);
  if ((ts as unknown[]).length) nonEmpty++;
}

/** pieces along a polyline of seeded points, closed or not */
function chain(rnd: () => number, n: number, closed: boolean, origin: Pt): Seg[] {
  const pts: Pt[] = [];
  let at: Pt = origin;
  for (let i = 0; i < n; i++) {
    at = [at[0] + (rnd() - 0.5) * 40, at[1] + (rnd() - 0.5) * 40, at[2] + (rnd() - 0.5) * 10];
    pts.push(at);
  }
  const out: Seg[] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i], pts[i + 1]]);
  if (closed && pts.length > 2) out.push([pts[pts.length - 1], pts[0]]);
  return out;
}

for (let seed = 1; seed <= 300; seed++) {
  const rnd = prng(seed * 6563);
  const segments: Seg[] = [];
  const parts = 1 + Math.floor(rnd() * 4);
  for (let p = 0; p < parts; p++) {
    const origin: Pt = [rnd() * 300, rnd() * 300, rnd() * 50];
    segments.push(...chain(rnd, 2 + Math.floor(rnd() * 10), rnd() < 0.5, origin));
  }
  // extras: a duplicate, a zero-length piece, a branch point, a point within the tolerance
  const r = rnd();
  if (r < 0.2 && segments.length) segments.push(segments[0]);
  if (r > 0.8 && segments.length) segments.push([segments[0][0], segments[0][0]]);
  if (r > 0.6 && segments.length) segments.push([segments[segments.length - 1][1], [rnd() * 50, rnd() * 50, rnd() * 5]]);
  if (rnd() < 0.3 && segments.length) {
    const [a, b] = segments[Math.floor(rnd() * segments.length)];
    segments.push([[a[0] + 1e-9, a[1], a[2]], b]);
  }
  const size = [0, 1, 2000, 80, rnd() * 900][Math.floor(rnd() * 5)];
  check(`seed ${seed}`, segments, size);
}

// collinear runs, and a single closed triangle, a single open piece, and nothing
{
  const run: Seg[] = [];
  for (let i = 0; i < 6; i++) run.push([[i, 0, 0], [i + 1, 0, 0]]);
  check("collinear run", run, 10);
  check("closed triangle", [[[0, 0, 0], [10, 0, 0]], [[10, 0, 0], [0, 10, 0]], [[0, 10, 0], [0, 0, 0]]], 10);
  check("one piece", [[[0, 0, 0], [10, 0, 0]]], 10);
  check("no pieces", [], 10);
  check("tripod", [[[0, 0, 0], [10, 0, 0]], [[0, 0, 0], [0, 10, 0]], [[0, 0, 0], [0, 0, 10]]], 10);
}

// timing: a realistic run, a long closed loop of 5,000 pieces and some branches
const rnd = prng(42);
const big: Seg[] = [];
{
  const loop = chain(rnd, 5000, true, [0, 0, 0]);
  big.push(...loop);
  for (let k = 0; k < 200; k++) big.push(...chain(rnd, 3, false, [rnd() * 2000, rnd() * 2000, 0]));
}

function best(f: () => unknown): number {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let k = 0; k < 3; k++) f();
    b = Math.min(b, (performance.now() - t0) / 3);
  }
  return b;
}
const flat = Float64Array.from(big.flatMap(([a, b]) => [a[0], a[1], a[2], b[0], b[1], b[2]]));
const tsMs = best(() => joinedTs(big, 100));
const modMs = best(() => wasm.call(801, [flat, 100]));

console.log(`extractShapes joined check: ${cases} cases, ${nonEmpty} non-empty, ${closedCurves} closed curves, ${openCurves} open curves, ${failures} failures`);
console.log(`timing (best of 5, warm): ${big.length} pieces: TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);
if (failures) process.exit(1);
