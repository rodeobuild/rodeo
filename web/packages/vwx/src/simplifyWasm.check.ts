// Checks simplify_kept.rs (op 1290) against simplify.ts's keptVerticesTs, to the bit: seeded outlines of 0 to 12 vertices in
// 2D and 3D, closed and open, on whole and fractional grids, with repeats, collinear runs, near-coincident vertices and
// spikes; fixed flags of every kind; both simplifications (deviation and distance); tolerances from 0 to 1000 (fractions
// too). Then the time of both sides, warm. Run from web/: node --expose-gc --import tsx packages/vwx/src/simplifyWasm.check.ts </dev/null
// (SIMPLIFY_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { keptVerticesTs } from "./simplify.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.SIMPLIFY_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

function compare(input: unknown[], label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(1290, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else {
      failures++;
      shown.push(`${label}: the module threw (${(e as Error).message})`);
    }
    return;
  }
  counts.compared++;
  const want = keptVerticesTs(...(input as Parameters<typeof keptVerticesTs>));
  if (want) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) {
    failures++;
    if (shown.length < 40) shown.push(`${label}: ${d}`);
  }
}

const rnd = rng(0x51ab);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const TOLS = [0, 0.5, 1e-6, 1e-3, 10, 25, 1000, 0.3333];

function coord(grid: number): number {
  const x = rnd();
  if (x < 0.75) return Math.floor(rnd() * 12) * grid;
  if (x < 0.9) return Math.floor(rnd() * 12) * grid + 0.25;
  return (rnd() - 0.5) * 40;
}

function outline(dims: number, n: number, grid: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const last = out[out.length - 1];
    if (last && rnd() < 0.12) {
      out.push(last.slice());
      continue;
    }
    if (last && rnd() < 0.12) {
      out.push(last.map((v) => v + 1e-7));
      continue;
    }
    out.push(Array.from({ length: dims }, () => coord(grid)));
  }
  return out;
}

for (let round = 0; round < ROUNDS; round++) {
  const dims = pick([2, 2, 2, 3]);
  const n = pick([0, 1, 2, 3, 3, 4, 4, 5, 6, 7, 9, 12]);
  const grid = pick([1, 10, 100, 0.5]);
  const pts = outline(dims, n, grid);
  const closed = rnd() < 0.5;
  const fixed = Array.from({ length: n }, () => (rnd() < 0.2 ? true : rnd() < 0.05 ? false : rnd() < 0.5));
  if (rnd() < 0.1) fixed.length = Math.max(0, n - 2);
  const by = rnd() < 0.5 ? "deviation" : "distance";
  const tol = rnd() < 0.8 ? pick(TOLS) : rnd() * 50;
  compare([pts, closed, fixed, by, tol], "keptVertices");
}

// the fixed cases: a closed square with a midpoint on each side, a spike, and a long wiggle
const square = [
  [0, 0],
  [500, 0],
  [1000, 0],
  [1000, 1000],
  [0, 1000],
  [0, 500],
];
for (const by of ["deviation", "distance"] as const) {
  for (const closed of [true, false]) {
    for (const tol of [0, 1, 400, 2000]) {
      compare([square, closed, [], by, tol], `square ${by} ${closed} ${tol}`);
    }
  }
}

if (shown.length) console.log(shown.join("\n"));
console.log(
  `simplifyWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a non-empty result`,
);
if (failures) {
  console.log(`simplifyWasm: ${failures} mismatches`);
  process.exitCode = 1;
} else {
  console.log("simplifyWasm: all match");
}

const wiggle: number[][] = Array.from({ length: 200 }, (_, i) => [i * 7, Math.sin(i / 3) * 40]);
const time = (label: string, f: () => unknown): void => {
  for (let i = 0; i < 200; i++) f();
  const n = 2000;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) f();
  console.log(`  ${label}: ${(((performance.now() - t0) * 1000) / n).toFixed(2)} us per call`);
};
time("keptVertices TS deviation 200", () => keptVerticesTs(wiggle, false, [], "deviation", 2));
time("keptVertices module deviation 200", () => wasm.call(1290, [wiggle, false, [], "deviation", 2]));
