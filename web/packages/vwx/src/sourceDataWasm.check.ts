// Checks source_data.rs (op 1419, sourceDataProblems) against sourceDataProblemsTs, to the bit: made-up 3D polygons on a
// small grid (so copies, repeats in a row, closing points, places in plan with two or more heights, and coincident points
// all come up), ids with repeats and non-ASCII letters, tolerances of 0.001 (the default), 0.5, 1, 0.00001, and points a
// hair apart across a grid line. A hand-off counts and is not compared. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/sourceDataWasm.check.ts </dev/null (SOURCE_ROUNDS, default 4,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { SOURCE_TOLERANCE, sourceDataProblemsTs, type SourcePoly } from "./sourceData.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const rnd = rng(1419);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;

function deepSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepSame(v, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => deepSame((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

const IDS = ["a", "b", "c", "wall-1", "wall 2", "é", "", "a", "3D"];

function randomPolys(): SourcePoly[] {
  const count = Math.floor(rnd() * 7);
  const polys: SourcePoly[] = [];
  for (let i = 0; i < count; i++) {
    const n = Math.floor(rnd() * 6);
    const points: number[][] = [];
    for (let k = 0; k < n; k++) {
      const x = Math.floor(rnd() * 3);
      const y = Math.floor(rnd() * 3);
      const z = rnd() < 0.5 ? 0 : Math.floor(rnd() * 3) * 0.5;
      const jitter = rnd() < 0.1 ? 0.0004 : 0;
      points.push([x + jitter, y, z]);
      if (rnd() < 0.2) points.push([x, y, z]);
    }
    polys.push({ id: pick(IDS), points, closed: rnd() < 0.5 });
  }
  return polys;
}

let compared = 0;
let handedOver = 0;
let nonEmpty = 0;
let failures = 0;
const shown: string[] = [];

function check(polys: SourcePoly[], tol: number | undefined, label: string): void {
  const args = tol === undefined ? [polys, SOURCE_TOLERANCE] : [polys, tol];
  let got: unknown;
  try {
    got = wasm.strict(1419, args);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    throw e;
  }
  compared++;
  const want = tol === undefined ? sourceDataProblemsTs(polys) : sourceDataProblemsTs(polys, tol);
  if ((got as { points: number }).points > 0) nonEmpty++;
  if (!deepSame(got, want)) {
    failures++;
    if (shown.length < 6) shown.push(`${label}: module and TS differ`);
  }
}

// made-up shapes first
const square: SourcePoly = { id: "sq", points: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 0]], closed: true };
check([square], undefined, "one square");
check([square, { ...square, id: "copy" }], undefined, "a copy");
check([{ id: "p", points: [[0, 0, 0], [0, 0, 1]], closed: false }, { id: "q", points: [[0, 0, 0.5]], closed: false }], undefined, "vertical and a point");
check([{ id: "p", points: [[0, 0, 0], [5, 0, 0]], closed: false }, { id: "q", points: [[0, 0, 2], [5, 0, 2]], closed: false }], undefined, "two heights");
check([{ id: "p", points: [[0, 0, 0], [5, 0, 0]], closed: false }, { id: "q", points: [[0, 0, 0], [5, 0, 0]], closed: false }], 0.5, "a copy with a coarse tolerance");
check([], undefined, "no polygons");
check([{ id: "x", points: [], closed: false }], undefined, "an empty polygon");
check([{ id: "x", points: [[1, 2, 3]], closed: false }], 1, "one point");
check([{ id: "x", points: [[1, 2, 3], [1, 2, 3], [1, 2, 3]], closed: false }], 0.00001, "one point repeated");

const ROUNDS = Number(process.env.SOURCE_ROUNDS ?? 4000);
const TOLS = [undefined, undefined, 0.5, 1, 0.00001, 0.25];
for (let i = 0; i < ROUNDS; i++) {
  const tol = pick(TOLS);
  check(randomPolys(), tol, `round ${i}`);
}
// a few that must hand over: a coordinate that is not finite, a tolerance of zero
check([{ id: "n", points: [[NaN, 0, 0], [1, 1, 1]], closed: false }], undefined, "NaN");
check([{ id: "n", points: [[0, 0, 0], [1, 1, 1]], closed: false }], 0, "zero tolerance");

console.log(`sourceDataWasm: ${compared} cases compared with the module, ${handedOver} handed over, ${nonEmpty} with points`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`sourceDataWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("sourceDataWasm: all match");

// timings, warm: 400 polygons of 8 points
{
  const polys: SourcePoly[] = [];
  for (let i = 0; i < 400; i++) {
    const points: number[][] = [];
    for (let k = 0; k < 8; k++) points.push([Math.floor(rnd() * 50), Math.floor(rnd() * 50), Math.floor(rnd() * 4)]);
    polys.push({ id: `p${i}`, points, closed: true });
  }
  for (let i = 0; i < 5; i++) {
    sourceDataProblemsTs(polys);
    wasm.strict(1419, [polys, SOURCE_TOLERANCE]);
  }
  let t0 = performance.now();
  sourceDataProblemsTs(polys);
  const tsMs = performance.now() - t0;
  t0 = performance.now();
  wasm.strict(1419, [polys, SOURCE_TOLERANCE]);
  const modMs = performance.now() - t0;
  console.log(`  sourceDataProblems (400 polygons of 8 points): ${tsMs.toFixed(2)} ms TS / ${modMs.toFixed(2)} ms module`);
}
