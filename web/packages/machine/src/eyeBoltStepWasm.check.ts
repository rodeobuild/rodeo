// Checks machine.wasm (the Rust in ../rust, module 23: bolt_shapes.rs's call_step, op 2301) against boltShapes.ts's
// eyeBoltStepTs (the eye bolt's drawing placed in TypeScript) to the bit, on the thread standards of the tables and seeded
// made-up eye bolts: every eye type, display and view, the beyond options, placements and turns, non-finite placements.
// A call the module hands over is counted, not compared. Run from web/:
//   npx tsx packages/machine/src/eyeBoltStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { BOLT_THREADS, EYE_THREADS, eyeBoltStep, eyeBoltStepTs, eyeProblem, eyeSizes, type BoltThread, type BoltView, type EyeBolt, type EyeType } from "./boltShapes.ts";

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
const EYE_TYPES: EyeType[] = ["plain", "shoulder", "bent"];

/** The module's inputs for one eye bolt: the same numbers eyeBoltStep sends. */
function numbersOf(e: EyeBolt, view: BoltView): number[] {
  return [
    EYE_TYPES.indexOf(e.type),
    e.shank.thread.diameter,
    e.shank.thread.pitch,
    e.shank.length,
    e.shank.threadLength,
    DISPLAYS.indexOf(e.shank.display),
    e.inside,
    e.section,
    e.shoulder,
    e.shoulderHeight,
    VIEWS.indexOf(view),
  ];
}

function run(label: string, e: EyeBolt, view: BoltView, beyond: number | null, at: Pt, angle: number): void {
  const ts = eyeBoltStepTs(e, view, beyond, at, angle);
  const raw = wasm.call(2301, [...numbersOf(e, view), beyond, at.x, at.y, angle]);
  compared++;
  if (raw === NO_WASM) {
    handed++;
    check(same(eyeBoltStep(e, view, beyond, at, angle), ts), `${label}: handed-over call differs from the TypeScript`);
    return;
  }
  check(same(eyeBoltStep(e, view, beyond, at, angle), ts), `${label} ${view} beyond ${beyond} at ${at.x},${at.y} angle ${angle}: module differs from TypeScript`);
}

await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");

const r = prng(20261222);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const threadOf = (t: BoltThread) => ({ thread: t, length: 0, threadLength: 0, display: "asme" as const });

// the standard eyes first: every thread of the table and every type, each view, with and without centre lines
for (const t of EYE_THREADS) {
  const s = eyeSizes(t);
  for (const type of EYE_TYPES) {
    const e: EyeBolt = { type, shank: { ...threadOf(t), length: s.length, threadLength: s.threadLength, display: pick(["asme", "iso", "schematic", "detailed"] as const) }, inside: s.inside, section: s.section, shoulder: s.shoulder, shoulderHeight: s.shoulderHeight };
    if (eyeProblem(e) !== null) {
      skipped++;
      continue;
    }
    for (const view of VIEWS) for (const beyond of [null, 4.5]) run(`${t.id} ${type}`, e, view, beyond, { x: 0, y: 0 }, 0);
  }
}
// seeded made-up eyes, placements and turns
for (let i = 0; i < 3000; i++) {
  const diameter = r() * 34 + 6;
  const t: BoltThread = BOLT_THREADS[Math.floor(r() * BOLT_THREADS.length)] ?? BOLT_THREADS[0]!;
  const thread: BoltThread = i % 2 === 0 ? { id: "made-up", diameter, pitch: r() * 6.5 + 0.5, inch: false } : t;
  const length = r() * 200 + 1;
  const e: EyeBolt = {
    type: pick(EYE_TYPES),
    shank: { thread, length, threadLength: r() * length, display: pick(["asme", "iso", "schematic", "detailed"] as const) },
    inside: r() * 40,
    section: r() * 20,
    shoulder: r() * 60,
    shoulderHeight: r() * 20,
  };
  if (eyeProblem(e) !== null) {
    skipped++;
    continue;
  }
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  run("made-up", e, pick(VIEWS), r() < 0.5 ? null : r() * 20, at, angle);
}
// the bad placements: a number that is not finite goes to the TypeScript
const base: EyeBolt = { type: "shoulder", shank: { thread: BOLT_THREADS[10]!, length: 50, threadLength: 30, display: "iso" }, inside: 20, section: 8, shoulder: 30, shoulderHeight: 5 };
for (const bad of [NaN, Infinity]) {
  run("nonfinite at", base, "front", null, { x: bad, y: 0 }, 0);
  run("nonfinite angle", base, "side", 3, { x: 0, y: 0 }, bad);
}

console.log(`${compared} eye bolt steps compared, ${handed} handed to the TypeScript, ${skipped} made-up eyes with a problem left out`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
