// Checks machine.wasm (the Rust in ../rust, module 23: bolt_shapes.rs's call_step, op 2304) against boltShapes.ts's
// tBoltStepTs (the T-bolt's drawing placed in TypeScript) to the bit, on the thread table and seeded made-up T-bolts:
// every view, the beyond options, placements and turns, non-finite placements. A call the module hands over is counted,
// not compared. Run from web/:
//   npx tsx packages/machine/src/tBoltStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { BOLT_THREADS, tBoltProblem, tBoltStep, tBoltStepTs, type BoltThread, type BoltView, type TBolt } from "./boltShapes.ts";

let failures = 0;
let compared = 0;
let handed = 0;
let skipped = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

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

function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const DISPLAYS = ["asme", "iso", "schematic", "detailed"];
const VIEWS: BoltView[] = ["front", "side", "top", "bottom"];

/** The module's inputs for one T-bolt: the same numbers tBoltStep sends. */
function numbersOf(b: TBolt, view: BoltView): number[] {
  return [b.shank.thread.diameter, b.shank.thread.pitch, b.shank.length, b.shank.threadLength, DISPLAYS.indexOf(b.shank.display), b.head, b.thickness, VIEWS.indexOf(view)];
}

function run(label: string, b: TBolt, view: BoltView, beyond: number | null, at: Pt, angle: number): void {
  const ts = tBoltStepTs(b, view, beyond, at, angle);
  const raw = wasm.call(2304, [...numbersOf(b, view), beyond, at.x, at.y, angle]);
  compared++;
  if (raw === NO_WASM) {
    handed++;
    check(same(tBoltStep(b, view, beyond, at, angle), ts), `${label}: handed-over call differs from the TypeScript`);
    return;
  }
  check(same(tBoltStep(b, view, beyond, at, angle), ts), `${label} ${view} beyond ${beyond} at ${at.x},${at.y} angle ${angle}: module differs from TypeScript`);
}

await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");

const r = prng(20262304);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

// the standard T-bolts first: every thread of the table, each view, with and without centre lines
for (const t of BOLT_THREADS) {
  const D = t.diameter;
  const b: TBolt = { shank: { thread: t, length: 5 * D, threadLength: 3 * D, display: pick(DISPLAYS) as "asme" }, head: 2 * D, thickness: 0.7 * D };
  if (tBoltProblem(b) !== null) {
    skipped++;
    continue;
  }
  for (const view of VIEWS) for (const beyond of [null, 4.5]) run(`${t.id} T-bolt`, b, view, beyond, { x: 0, y: 0 }, 0);
}
// seeded made-up T-bolts, placements and turns
for (let i = 0; i < 3000; i++) {
  const diameter = r() * 34 + 6;
  const thread: BoltThread = i % 2 === 0 ? { id: "made-up", diameter, pitch: r() * 6.5 + 0.5, inch: false } : BOLT_THREADS[Math.floor(r() * BOLT_THREADS.length)] ?? BOLT_THREADS[0]!;
  const length = r() * 200 + 1;
  const b: TBolt = { shank: { thread, length, threadLength: r() * length, display: pick(DISPLAYS) as "asme" }, head: r() * 80 + 1, thickness: r() * 30 };
  if (tBoltProblem(b) !== null) {
    skipped++;
    continue;
  }
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  run("made-up", b, pick(VIEWS), r() < 0.5 ? null : r() * 20, at, angle);
}
// the bad placements: a number that is not finite goes to the TypeScript
const base: TBolt = { shank: { thread: BOLT_THREADS[10]!, length: 50, threadLength: 30, display: "iso" }, head: 30, thickness: 10 };
for (const bad of [NaN, Infinity]) {
  run("nonfinite at", base, "front", null, { x: bad, y: 0 }, 0);
  run("nonfinite angle", base, "side", 3, { x: 0, y: 0 }, bad);
}

console.log(`${compared} T-bolt steps compared, ${handed} handed to the TypeScript, ${skipped} made-up bolts with a problem left out`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
