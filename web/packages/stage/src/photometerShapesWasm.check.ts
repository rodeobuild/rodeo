// Checks stage.wasm (the Rust in ../rust/src/photometer_shapes.rs, module 20, op 2001) against photometerShapes.ts's
// TypeScript body (gridPointsTs), on seeded made-up grids: widths of 0 to 2400 mm (one reading to many), spacings from
// 0 (no readings, as both bodies answer) to 2000 mm, negative widths and spacings, elevations, tilts up to 89.5°, and
// NaN and Infinity (handed to the TypeScript). Compares the routed export too. Then times the TypeScript against the
// module for a typical 6 by 4 grid.
// Run from web/:
//   npx tsx packages/stage/src/photometerShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { gridPoints, gridPointsTs, type PhotoGridSpec } from "./photometerShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
let skipped = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

const WIDTHS = [0, 1, 0.5, 250, 600, 1200, 2400.5, -400, 3000];
const SPACINGS = [0, 0.5, 100, 250, 500, 1000, 2000.5, -300, NaN, Infinity];
const ELEVATIONS = [0, 1500, -200.5, 3000.25, NaN];
const TILTS = [0, 15, -30, 88.5, 89.5, 45.25, -0, NaN];
const MAX_READINGS = 2500;

function countAlong(width: number, spacing: number): number {
  return Math.floor(width / spacing + 1e-9) + 1;
}

/** The module's flat answer as the same numbers the TypeScript's objects hold, x y z for each. */
function flatOf(points: { x: number; y: number; z: number }[]): number[] {
  return points.flatMap((p) => [p.x, p.y, p.z]);
}

const rnd = prng(20001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;

for (let n = 0; n < 3000 && cases < 1500; n++) {
  const g: PhotoGridSpec = {
    widthX: pick(WIDTHS),
    widthY: pick(WIDTHS),
    spacingX: pick(SPACINGS),
    spacingY: pick(SPACINGS),
    elevation: pick(ELEVATIONS),
    tiltX: pick(TILTS),
    tiltY: pick(TILTS),
  };
  const nx = countAlong(g.widthX, g.spacingX);
  const ny = countAlong(g.widthY, g.spacingY);
  // a count that is finite and large would take the TypeScript too long to build (it is refused in the editor)
  if (Number.isFinite(nx) && Number.isFinite(ny) && nx * ny > MAX_READINGS) {
    skipped++;
    continue;
  }
  cases++;
  const row = [g.widthX, g.widthY, g.spacingX, g.spacingY, g.elevation, g.tiltX, g.tiltY];
  const ts = gridPointsTs(g);
  const routed = gridPoints(g);
  check(same(routed, ts), `gridPoints routed ${JSON.stringify(row)}`);
  const own = strictOr(2001, [row]);
  if (own === HANDED) {
    handed++;
  } else {
    check(same(Array.from(own as Float64Array), flatOf(ts)), `module answers gridPoints ${JSON.stringify(row)}`);
  }
  if (ts.length) nonEmpty++;
}

// the typical object: a 6 by 4 grid at 1000 mm, tilted 10° on X
const typical: PhotoGridSpec = { widthX: 5000, widthY: 3000, spacingX: 1000, spacingY: 1000, elevation: 1500, tiltX: 10, tiltY: 0 };
const reps = 2000;
let t0 = performance.now();
for (let i = 0; i < reps; i++) gridPointsTs(typical);
const tsTime = (performance.now() - t0) / reps;
t0 = performance.now();
for (let i = 0; i < reps; i++) gridPoints(typical);
const wasmTime = (performance.now() - t0) / reps;
check(same(gridPoints(typical), gridPointsTs(typical)), "the typical grid agrees");
console.log(`timing, gridPoints 6 by 4 (24 readings): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);

console.log(`cases ${cases} (1 function), non-empty ${nonEmpty}, handed to TypeScript ${handed}, skipped (too many readings) ${skipped}, failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
