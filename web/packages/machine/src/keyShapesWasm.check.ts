// Checks machine.wasm (the Rust in ../rust, module 3: key_shapes.rs, ops 301 to 302) against keyShapes.ts's TypeScript bodies
// (the *Ts functions): the same values to the bit, on seeded made-up keys: parallel keys from the front (chamfered or
// square), the top and the side, and Woodruff keys from the table and made up, from the front, the top and the side; tiny,
// huge, zero, negative and non-finite sizes. A call the module hands over (strict) is counted, not compared. Then times
// the TypeScript against the module for a typical key of each kind. Run from web/:
//   npx tsx packages/machine/src/keyShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { parallelKey, parallelKeyTs, woodruffKey, woodruffKeyTs, WOODRUFF_KEYS, type KeyView, type WoodruffSize } from "./keyShapes.ts";
import type { HoleDrawing } from "./machineShapes.ts";

let failures = 0;
const tally = new Map<string, { cases: number; nonEmpty: number; handed: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, nonEmpty: 0, handed: 0 };
    tally.set(name, r);
  }
  return r;
}
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether a drawing has anything in it. */
function drawingFull(d: HoleDrawing | null): boolean {
  return d !== null && (d.outlines.length + d.lines.length + d.circles.length + d.arcs.length > 0);
}

/** Whether machine.wasm hands this call over to the TypeScript (the call is made strictly, so the hand-off throws). */
function handedOver(op: number, args: unknown[]): boolean {
  try {
    wasm.strict(op, args);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

/** A seeded made-up size: zero, negative, tiny, huge, a typical millimetre figure, or not a number. */
function size(r: () => number): number {
  const k = r();
  if (k < 0.03) return 0;
  if (k < 0.06) return -(r() * 40);
  if (k < 0.08) return 1e-7 * (1 + r());
  if (k < 0.1) return 1e5 * (1 + r());
  if (k < 0.11) return NaN;
  return Math.round(r() * 8000) / 100 + 0.5;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
const VIEWS = ["front", "top", "side", "other"] as const;

const CASES = 900;

// 301: parallelKey
{
  const rng = prng(301);
  const r1 = row("parallelKey");
  for (let i = 0; i < CASES; i++) {
    const width = size(rng);
    const height = size(rng);
    const length = size(rng);
    const chamfer = rng() < 0.2 ? 0 : size(rng);
    const view = pick(rng, VIEWS) as KeyView;
    r1.cases++;
    if (handedOver(301, [width, height, length, chamfer, view])) r1.handed++;
    const want = parallelKeyTs(width, height, length, chamfer, view);
    check(same(parallelKey(width, height, length, chamfer, view), want), `parallelKey case ${i}`);
    if (drawingFull(want)) r1.nonEmpty++;
  }
}

// 302: woodruffKey (the table's keys half the time, made-up sizes the rest)
{
  const rng = prng(302);
  const r2 = row("woodruffKey");
  for (let i = 0; i < CASES; i++) {
    const k: WoodruffSize =
      i % 2 === 0
        ? pick(rng, WOODRUFF_KEYS)
        : { id: "made", label: "made", width: size(rng), diameter: size(rng), height: size(rng), shaft: 0, hub: 0, metric: true };
    const view = pick(rng, VIEWS) as KeyView;
    r2.cases++;
    if (handedOver(302, [k.width, k.diameter, k.height, view])) r2.handed++;
    const want = woodruffKeyTs(k, view);
    check(same(woodruffKey(k, view), want), `woodruffKey case ${i}`);
    if (drawingFull(want)) r2.nonEmpty++;
  }
}

for (const [name, r] of tally) {
  console.log(`${name}: ${r.cases} cases, ${r.nonEmpty} non-empty, ${r.handed} handed`);
}

// Timing: a typical key of each kind, the TypeScript body against the routed export (module in use).
function time(label: string, n: number, ts: () => unknown, mod: () => unknown): void {
  for (let i = 0; i < 50; i++) {
    ts();
    mod();
  }
  let t0 = performance.now();
  for (let i = 0; i < n; i++) ts();
  const tsMs = (performance.now() - t0) / n;
  t0 = performance.now();
  for (let i = 0; i < n; i++) mod();
  const modMs = (performance.now() - t0) / n;
  console.log(`time ${label}: TS ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us per call`);
}
{
  time("parallelKey (chamfered, front)", 4000, () => parallelKeyTs(8, 7, 25, 1, "front"), () => parallelKey(8, 7, 25, 1, "front"));
  const woodruff = WOODRUFF_KEYS.find((k) => k.id === "m5x6.5") ?? WOODRUFF_KEYS[0]!;
  time("woodruffKey (m5 x 6.5, front)", 4000, () => woodruffKeyTs(woodruff, "front"), () => woodruffKey(woodruff, "front"));
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
if (failures > 0) process.exit(1);
