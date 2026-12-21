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
import { gridFromClicks, gridFromClicksTs, gridPoints, gridPointsTs, inDrawing, inDrawingTs, type PhotoGridSpec } from "./photometerShapes.ts";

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

// gridFromClicks (module op 2002) and inDrawing (op 2003): seeded clicks, including the zero-width and too-thin grids the
// tool refuses, both placements (centre line and edge), and frames of every angle
{
  const q = prng(20003);
  const span = (lo: number, hi: number) => lo + q() * (hi - lo);
  for (let i = 0; i < 1000; i++) {
    const a = { x: span(-3000, 3000), y: span(-3000, 3000) };
    const b = i % 40 === 0 ? { ...a } : { x: span(-3000, 3000), y: span(-3000, 3000) };
    const c = { x: span(-3000, 3000), y: span(-3000, 3000) };
    const edge = i % 2 === 0;
    const want = gridFromClicksTs(a, b, c, edge);
    const got = gridFromClicks(a, b, c, edge);
    check(same(got, want), `gridFromClicks ${i}: module ${JSON.stringify(got)} against TypeScript ${JSON.stringify(want)}`);
    cases++;
    if (got) nonEmpty++;
  }
  for (let i = 0; i < 1000; i++) {
    const at = { x: span(-3000, 3000), y: span(-3000, 3000) };
    const p = { x: span(-500, 500), y: span(-500, 500) };
    const angle = span(-720, 720);
    const want = inDrawingTs(at, angle, p);
    const got = inDrawing(at, angle, p);
    check(Object.is(got.x, want.x) && Object.is(got.y, want.y), `inDrawing ${i}: module and TypeScript differ`);
    cases++;
    nonEmpty++;
  }
}

// the fast lane, strict (a hand-off would show as an error, not a silent TypeScript answer): gridFromClicks (2002) answers
// five numbers or one 0 for no grid, inDrawing (2003) two numbers; the same seeded inputs as above
{
  const fq = prng(20004);
  const fspan = (lo: number, hi: number) => lo + fq() * (hi - lo);
  for (let i = 0; i < 1000; i++) {
    const a = { x: fspan(-3000, 3000), y: fspan(-3000, 3000) };
    const b = i % 40 === 0 ? { ...a } : { x: fspan(-3000, 3000), y: fspan(-3000, 3000) };
    const c = { x: fspan(-3000, 3000), y: fspan(-3000, 3000) };
    const edge = i % 2 === 0;
    const want = gridFromClicksTs(a, b, c, edge);
    const f = wasm.fast(2002, Float64Array.of(a.x, a.y, b.x, b.y, c.x, c.y, edge ? 1 : 0), true) as Float64Array;
    if (want === null) check(f.length === 1 && Object.is(f[0], 0), `gridFromClicks fast lane ${i}: no grid expected`);
    else check(f.length === 5 && Object.is(f[0], want.center.x) && Object.is(f[1], want.center.y) && Object.is(f[2], want.angle) && Object.is(f[3], want.widthX) && Object.is(f[4], want.widthY), `gridFromClicks fast lane ${i} differs`);
    cases++;
  }
  for (let i = 0; i < 1000; i++) {
    const at = { x: fspan(-3000, 3000), y: fspan(-3000, 3000) };
    const p = { x: fspan(-500, 500), y: fspan(-500, 500) };
    const angle = fspan(-720, 720);
    const want = inDrawingTs(at, angle, p);
    const f = wasm.fast(2003, Float64Array.of(at.x, at.y, angle, p.x, p.y), true) as Float64Array;
    check(f.length === 2 && Object.is(f[0], want.x) && Object.is(f[1], want.y), `inDrawing fast lane ${i} differs`);
    cases++;
  }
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
{
  const a0 = { x: 0, y: 0 };
  const b0 = { x: 4000, y: 1000 };
  const c0 = { x: 1000, y: 2000 };
  const timeIt = (f: () => unknown): number => {
    const n = 20000;
    const start = performance.now();
    for (let i = 0; i < n; i++) f();
    return ((performance.now() - start) / n) * 1000;
  };
  console.log(`timing, gridFromClicks: ${timeIt(() => gridFromClicksTs(a0, b0, c0, true)).toFixed(2)} µs TypeScript, ${timeIt(() => gridFromClicks(a0, b0, c0, true)).toFixed(2)} µs module (routed)`);
  console.log(`timing, inDrawing: ${timeIt(() => inDrawingTs(a0, 30, b0)).toFixed(2)} µs TypeScript, ${timeIt(() => inDrawing(a0, 30, b0)).toFixed(2)} µs module (routed)`);
}
console.log(`timing, gridPoints 6 by 4 (24 readings): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);

console.log(`cases ${cases} (3 functions), non-empty ${nonEmpty}, handed to TypeScript ${handed}, skipped (too many readings) ${skipped}, failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
