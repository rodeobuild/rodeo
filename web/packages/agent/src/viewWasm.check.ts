// Checks the picture view's grid lines (view.ts linesIn, agent.wasm operation 551, rust/src/view.rs) against linesInTs
// (the TypeScript) to the bit: made-up views, seeded, with origins from -50 to 300 (whole and fractional), extents to 5000
// canvas px and steps of 0.5, 1, 3, 7, 10, 10.5, 12 and 1000, with the edge cases: a zero, negative or NaN step, a bound
// that is NaN or infinite, an origin past its end, a step too small to move a large origin (1e17), and no lines at all.
// Each view goes through the module directly (so a hand-back is counted, not hidden), then through the routed export.
// A timing on a 4096 px view at step 10, warm, best of three. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/agent/src/viewWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { gridPairsIn, gridPairsTs, linesIn, linesInTs } from "./view.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../agent.wasm", import.meta.url)));
check(wasm.inUse(), "agent.wasm starts");

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STEPS = [0.5, 1, 3, 7, 10, 10.5, 12, 1000];
const EDGE_VIEWS: [number, number, number, number, number][] = [
  [0, 0, 100, 100, 0],
  [0, 0, 100, 100, -5],
  [0, 0, 100, 100, NaN],
  [0, 0, 100, 100, Infinity],
  [0, 0, NaN, 100, 10],
  [0, 0, Infinity, 100, 10],
  [-Infinity, 0, 100, 100, 10],
  [500, 500, 100, 100, 10],
  [0, 0, 0, 0, 10],
  [1e17, 1e17, 1e17 + 100, 1e17 + 100, 1],
  [0, 0, 1e9, 1e9, 1e9],
  [-0.5, -0.5, 30, 30, 10],
];

function viewOf(r: () => number, k: number): [number, number, number, number, number] {
  const x0 = Math.round((r() * 350 - 50) * (r() < 0.5 ? 1 : 10)) / (r() < 0.5 ? 1 : 4);
  const y0 = Math.round((r() * 350 - 50) * (r() < 0.5 ? 1 : 10)) / (r() < 0.5 ? 1 : 4);
  const x1 = x0 + Math.floor(r() * 5000) - 100;
  const y1 = y0 + Math.floor(r() * 5000) - 100;
  const step = STEPS[k % STEPS.length];
  return [x0, y0, x1, y1, step];
}

function asPairs(lines: { axis: string; at: number }[]): string {
  return lines.map((l) => `${l.axis}${l.at}`).join(",");
}

let rounds = 0;
const views: [number, number, number, number, number][] = [...EDGE_VIEWS];
for (let seed = 1; seed <= 600; seed++) {
  const r = rng(seed);
  views.push(viewOf(r, seed));
}
for (const v of views) {
  rounds++;
  const [x0, y0, x1, y1, step] = v;
  const want = linesInTs(x0, y0, x1, y1, step);
  const got = wasm.call(551, [x0, y0, x1, y1, step]);
  if (got === NO_WASM) {
    handed++;
    continue;
  }
  compared++;
  const flat = got as ArrayLike<number>;
  const back: { axis: string; at: number }[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) back.push({ axis: flat[i] === 0 ? "x" : "y", at: flat[i + 1] });
  const d = differ(asPairs(want), asPairs(back));
  if (d) check(false, `view ${JSON.stringify(v)}: ${d}`);
  const dr = differ(asPairs(want), asPairs(linesIn(x0, y0, x1, y1, step)));
  if (dr) check(false, `routed view ${JSON.stringify(v)}: ${dr}`);
  // the flat pairs the caller reads (gridPairsIn), against the TypeScript's flat pairs, number for number
  const flatWant = gridPairsTs(x0, y0, x1, y1, step);
  const flatGot = gridPairsIn(x0, y0, x1, y1, step);
  let flatDiff = flatWant.length === flatGot.length ? "" : `${flatWant.length} numbers against ${flatGot.length}`;
  for (let i = 0; !flatDiff && i < flatWant.length; i++) if (!Object.is(flatWant[i], flatGot[i])) flatDiff = `number ${i}: ${flatWant[i]} against ${flatGot[i]}`;
  if (flatDiff) check(false, `flat view ${JSON.stringify(v)}: ${flatDiff}`);
}
check(failures === 0, `${rounds} views (${EDGE_VIEWS.length} edge cases): ${compared} compared through the module, ${handed} handed back, 0 differences`);
// a view with no lines in it: both bodies answer none
{
  const d = differ(linesInTs(0, 0, 5, 5, 10), linesIn(0, 0, 5, 5, 10));
  check(d === "" && linesInTs(0, 0, 5, 5, 10).length === 0, "a view smaller than a step has no lines");
}
// timing: a 4096 px view at step 10, warm, best of three
{
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    linesInTs(0, 0, 4096, 4096, 10);
    tsBest = Math.min(tsBest, performance.now() - t0);
    t0 = performance.now();
    linesIn(0, 0, 4096, 4096, 10);
    wasmBest = Math.min(wasmBest, performance.now() - t0);
  }
  console.log(`     4096 px view at step 10 (${linesInTs(0, 0, 4096, 4096, 10).length} lines): TypeScript ${tsBest.toFixed(3)} ms, module (routed) ${wasmBest.toFixed(3)} ms (warm, best of 3)`);
  // the flat pairs the caller reads (gridPairsIn), the same view
  let flatTs = Infinity;
  let flatWasm = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    gridPairsTs(0, 0, 4096, 4096, 10);
    flatTs = Math.min(flatTs, performance.now() - t0);
    t0 = performance.now();
    gridPairsIn(0, 0, 4096, 4096, 10);
    flatWasm = Math.min(flatWasm, performance.now() - t0);
  }
  console.log(`     4096 px view at step 10, flat pairs the caller reads: TypeScript ${flatTs.toFixed(3)} ms, module (routed) ${flatWasm.toFixed(3)} ms (warm, best of 3)`);
}
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
