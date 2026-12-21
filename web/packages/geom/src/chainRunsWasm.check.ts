// Checks geom.wasm's chainRuns (../rust/src/outline_points.rs, module 67, op 6703, Compose's chainSegments joins) against
// outlinePoints.ts's chainRunsTs: the same chains to the bit (run order, closed flag, joined points) on seeded made-up
// runs: pieces of random paths cut into open runs, some reversed, some closed, some joined within a tolerance, some
// that close into loops, branches and stray runs, single points and empty runs. Each case compares the module's own
// answer (wasm.strict, so a module that is not in use fails here) and the routed chainRuns with the TypeScript. Then
// times the TypeScript against the module on a long chain. Run from web/:
//   npx tsx packages/geom/src/chainRunsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as O from "./outlinePoints.ts";

let failures = 0;
let cases = 0;
let chainsCompared = 0;
let closedChains = 0;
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

type Run = O.ChainRun;

/** Whether two answers agree to the bit: the same chains in order, with their orders, flags and points. */
function same(a: O.ChainOut[], b: O.ChainOut[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((c, i) => {
    const d = b[i]!;
    return (
      c.closed === d.closed &&
      c.order.length === d.order.length &&
      c.order.every((k, j) => k === d.order[j]) &&
      c.pts.length === d.pts.length &&
      c.pts.every((p, j) => Object.is(p.x, d.pts[j]!.x) && Object.is(p.y, d.pts[j]!.y))
    );
  });
}

/** The module's answer, decoded the way the routed call decodes it. */
function moduleChains(runs: readonly Run[], tol: number): O.ChainOut[] {
  const count = runs.reduce((n, r) => n + r.pts.length, 0);
  const flat = new Float64Array(count * 2);
  const meta: number[] = [];
  let at = 0;
  for (const r of runs) {
    r.pts.forEach((p, i) => {
      flat[2 * (at + i)] = p.x;
      flat[2 * (at + i) + 1] = p.y;
    });
    at += r.pts.length;
    meta.push(r.pts.length, r.closed ? 1 : 0);
  }
  const out = wasm.strict(6703, [flat, Float64Array.from(meta), Float64Array.from([tol])]) as [Float64Array, Float64Array];
  const [header, points] = out;
  const chains: O.ChainOut[] = [];
  let p = 0;
  let q = 0;
  while (p < header.length) {
    const k = header[p + 1]!;
    const m = header[p + 2 + k]!;
    const pts: O.XY[] = [];
    for (let i = 0; i < m; i++) pts.push({ x: points[2 * (q + i)]!, y: points[2 * (q + i) + 1]! });
    chains.push({ closed: header[p] === 1, order: Array.from(header.slice(p + 2, p + 2 + k)), pts });
    p += 3 + k;
    q += m;
  }
  return chains;
}

function check(what: string, runs: Run[], tol: number): void {
  cases++;
  const ts = O.chainRunsTs(runs, tol);
  let wa: O.ChainOut[];
  try {
    wa = moduleChains(runs, tol);
  } catch (e) {
    fail(`${what}: the module throws: ${String(e)}`);
    return;
  }
  if (!same(ts, wa)) fail(`${what}: module differs`);
  if (!same(ts, O.chainRuns(runs, tol))) fail(`${what}: routed chainRuns differs`);
  chainsCompared += ts.length;
  closedChains += ts.filter((c) => c.closed).length;
}

// a run from a list of [x, y] pairs
const run = (closed: boolean, ...xy: number[]): Run => ({ closed, pts: Array.from({ length: xy.length / 2 }, (_, i) => ({ x: xy[2 * i]!, y: xy[2 * i + 1]! })) });

check("none", [], 1e-7);
check("one open run", [run(false, 0, 0, 5, 0)], 1e-7);
check("two joined", [run(false, 0, 0, 5, 0), run(false, 5, 0, 5, 5)], 1e-7);
check("reversed join", [run(false, 0, 0, 5, 0), run(false, 9, 9, 5, 0)], 1e-7);
check("both ends meet", [run(false, 0, 0, 5, 0, 5, 5, 0, 5), run(false, 0, 5, 0, 0)], 1e-7);
check("closed run is not chained", [run(true, 0, 0, 5, 0, 5, 5), run(false, 5, 5, 9, 9)], 1e-7);
check("single points", [run(false, 1, 1), run(false, 1, 1)], 1e-7);
check("empty run", [run(false, ), run(false, 0, 0, 1, 1)], 1e-7);
check("NaN ends", [run(false, NaN, 0, 5, 0), run(false, 5, 0, 5, 5)], 1e-7);
check("tolerance zero", [run(false, 0, 0, 5, 0), run(false, 5, 0.0000001, 5, 5)], 0);

// seeded: pieces of random paths, cut, reversed and jittered, plus stray runs
for (let seed = 1; seed <= 500; seed++) {
  const rnd = prng(seed);
  const tol = rnd() < 0.2 ? 0 : 1e-7 * (1 + rnd() * 100);
  const pieces = Math.floor(rnd() * 12);
  const runs: Run[] = [];
  let x = 0;
  let y = 0;
  for (let k = 0; k < pieces; k++) {
    // each piece starts where the last one ended, so the pieces chain (with some slack inside the tolerance)
    const n = 1 + Math.floor(rnd() * 4);
    const xy: number[] = [x, y];
    for (let i = 0; i < n; i++) {
      x += rnd() < 0.5 ? 1 : (rnd() - 0.5) * 3;
      y += rnd() < 0.5 ? 0 : (rnd() - 0.5) * 3;
      xy.push(x + (rnd() < 0.3 ? tol * 0.5 : 0), y);
    }
    const r = run(rnd() < 0.1, ...xy);
    runs.push(rnd() < 0.4 ? { closed: r.closed, pts: [...r.pts].reverse() } : r);
  }
  // some seeds shuffle the runs, so the joins are found out of order
  if (seed % 3 === 0) for (let i = runs.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [runs[i], runs[j]] = [runs[j]!, runs[i]!];
  }
  if (seed % 9 === 0 && runs.length) runs.push(run(false, ...runs[0]!.pts.flatMap((p) => [p.x, p.y])));
  check(`seed ${seed}`, runs, tol);
}

// timing: one long chain of short runs, in order
const longRuns: Run[] = [];
{
  for (let k = 0; k < 2000; k++) longRuns.push(run(false, k, 0, k + 1, 0.5 * (k % 2)));
}
function best(f: () => unknown): number {
  let m = Infinity;
  for (let r = 0; r < 5; r++) {
    const t = performance.now();
    f();
    m = Math.min(m, performance.now() - t);
  }
  return m;
}
const tsMs = best(() => O.chainRunsTs(longRuns, 1e-7));
const modMs = best(() => O.chainRuns(longRuns, 1e-7));
console.log(`chain runs check: ${cases} cases, ${chainsCompared} chains compared (${closedChains} closed), ${failures} failures`);
console.log(`timing (best of 5, warm): ${longRuns.length} runs in order: TypeScript ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);
if (failures) process.exit(1);
