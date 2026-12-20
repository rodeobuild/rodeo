// Checks faces3d.rs (op 1418, facesOf) against facesOfTs, to the bit: boxes of twelve triangles (with and without their
// diagonals, with the faces split), fans and rings (an outline, and a hole), points that weld (repeated, a hair apart,
// across a weld line), degenerate triangles, planes that meet at a crease, random soups of small-integer triangles, and
// the empty list, one triangle and a few triangles; inputs as Float64Array and as number[]. A hand-off counts and is not
// compared. Run from web/: node --expose-gc --import tsx packages/vwx/src/faces3dWasm.check.ts </dev/null (FACES_ROUNDS, default 6,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { facesOfTs } from "./faces3d.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const rnd = rng(1418);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;

function deepSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepSame(v, b[i]));
  }
  return false;
}

let compared = 0;
let handedOver = 0;
let nonEmpty = 0;
let failures = 0;
const shown: string[] = [];

function check(tris: number[], label: string): void {
  for (const asTyped of [true, false]) {
    const input = asTyped ? new Float64Array(tris) : tris;
    let got: unknown;
    try {
      got = wasm.strict(1418, [input]);
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        handedOver++;
        continue;
      }
      throw e;
    }
    compared++;
    const want = facesOfTs(input);
    if ((got as unknown[]).length > 0) nonEmpty++;
    if (!deepSame(got, want)) {
      failures++;
      if (shown.length < 6) shown.push(`${label} (${asTyped ? "Float64Array" : "number[]"}): module ${(got as unknown[]).length} faces, TS ${want.length}`);
    }
  }
}

// a unit cube's twelve triangles (two per face), wound outward
const CUBE_TRIS: number[][] = [
  [0, 0, 0, 1, 0, 0, 1, 1, 0], [0, 0, 0, 1, 1, 0, 0, 1, 0],
  [0, 0, 1, 1, 1, 1, 1, 0, 1], [0, 0, 1, 0, 1, 1, 1, 1, 1],
  [0, 0, 0, 0, 1, 1, 0, 1, 0], [0, 0, 0, 0, 0, 1, 0, 1, 1],
  [1, 0, 0, 1, 1, 0, 1, 1, 1], [1, 0, 0, 1, 1, 1, 1, 0, 1],
  [0, 0, 0, 1, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 1, 1, 0, 1],
  [0, 1, 0, 1, 1, 0, 1, 1, 1], [0, 1, 0, 1, 1, 1, 0, 1, 1],
];
check(CUBE_TRIS.flat(), "cube");
check(CUBE_TRIS.flat().map((v) => v * 2.5), "cube scaled");
check(CUBE_TRIS.slice(0, 6).flat(), "cube, half");
check([], "empty");
check([0, 0, 0, 1, 0, 0, 0, 1, 0], "one triangle");
check([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], "two triangles on one plane");
check([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0], "degenerate with a zero triangle");

// a fan: a polygon of n points around a centre, triangulated from the first corner (a face with a straight run)
for (let n = 3; n <= 9; n++) {
  const ring: number[][] = [];
  for (let i = 0; i < n; i++) ring.push([Math.cos((2 * Math.PI * i) / n), Math.sin((2 * Math.PI * i) / n), 0]);
  const tris: number[] = [];
  for (let i = 1; i + 1 < n; i++) tris.push(...ring[0] as number[], ...ring[i] as number[], ...ring[i + 1] as number[]);
  check(tris, `fan ${n}`);
}

// a square with a hole: eight triangles round the outline of a frame
const frame: number[] = [];
const quad = (x0: number, y0: number, x1: number, y1: number): number[][] => [
  [x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0],
];
const outer = quad(0, 0, 3, 3);
const inner = quad(1, 1, 2, 2);
for (let i = 0; i < 4; i++) {
  const a = outer[i] as number[];
  const b = outer[(i + 1) % 4] as number[];
  const c = inner[i] as number[];
  const d = inner[(i + 1) % 4] as number[];
  frame.push(...a, ...b, ...d, ...a, ...d, ...c);
}
check(frame, "frame with a hole");

// welding: the same corners a hair apart, repeated, and across a weld line
const WELD_BASE = [0, 0, 0, 1, 0, 0, 0, 1, 0];
check(WELD_BASE.map((v) => v + 0.00002), "a hair off");
check(WELD_BASE.map((v) => (v === 0 ? -0 : v)), "negative zero");
check([0, 0, 0, 1, 0, 0, 0, 1, 0, 0.00005, 0, 0, 1, 0.00001, 0, 0, 1, 0.00003, 0.00004, 0, 0.00004], "across a weld line");

// planes that meet at a crease: a box with two facing planes almost parallel
check([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0.00001, 1, 0, 0.00001, 0, 1, 0.00001], "nearly coplanar");

const ROUNDS = Number(process.env.FACES_ROUNDS ?? 6000);
for (let i = 0; i < ROUNDS; i++) {
  const kind = Math.floor(rnd() * 3);
  const tris: number[] = [];
  if (kind === 0) {
    // a soup of small-integer triangles: many shared points and planes
    const n = Math.floor(rnd() * 14);
    for (let t = 0; t < n * 9; t++) tris.push(Math.floor(rnd() * 3));
  } else if (kind === 1) {
    // a cube's faces, some dropped, some split and reshuffled
    const keep = CUBE_TRIS.filter(() => rnd() < 0.8);
    for (const t of keep) tris.push(...t);
    if (rnd() < 0.5) tris.push(...(pick(CUBE_TRIS).map((v) => v * 0.5 + 0.00001) as number[]));
  } else {
    // a random convex-ish fan around a random centre, with random extra points
    const n = 3 + Math.floor(rnd() * 6);
    const cx = Math.floor(rnd() * 3);
    const ring: number[][] = [];
    for (let k = 0; k < n; k++) ring.push([cx + Math.cos((2 * Math.PI * k) / n), Math.sin((2 * Math.PI * k) / n), rnd() < 0.2 ? 0.5 : 0]);
    for (let k = 1; k + 1 < n; k++) tris.push(...(ring[0] as number[]), ...(ring[k] as number[]), ...(ring[k + 1] as number[]));
  }
  check(tris, `round ${i} kind ${kind}`);
}

console.log(`faces3dWasm: ${compared} cases compared with the module, ${handedOver} handed over, ${nonEmpty} with faces`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`faces3dWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("faces3dWasm: all match");

// timings, warm: a sphere-like soup of 2,000 triangles
{
  const tris: number[] = [];
  for (let i = 0; i < 2000; i++) {
    const a = rnd() * 6.28;
    const b = rnd() * 3.14;
    const c = a + 0.1;
    tris.push(Math.cos(a) * Math.sin(b), Math.sin(a) * Math.sin(b), Math.cos(b), Math.cos(c) * Math.sin(b), Math.sin(c) * Math.sin(b), Math.cos(b), Math.cos(a) * Math.sin(b + 0.05), Math.sin(a) * Math.sin(b + 0.05), Math.cos(b + 0.05));
  }
  const input = new Float64Array(tris);
  for (let i = 0; i < 5; i++) {
    facesOfTs(input);
    wasm.strict(1418, [input]);
  }
  let t0 = performance.now();
  facesOfTs(input);
  const tsMs = performance.now() - t0;
  t0 = performance.now();
  wasm.strict(1418, [input]);
  const modMs = performance.now() - t0;
  console.log(`  facesOf (2,000 triangles, one call): ${tsMs.toFixed(2)} ms TS / ${modMs.toFixed(2)} ms module`);
}
