// Checks machine.wasm's wing nut step (module 22, op 2200: rust/src/fastener_step.rs's wing_step) against wingShapes.ts's
// wingStepTs, the same values to the bit, on seeded made-up wing nuts: solid, hollow and stamped, from the front, the side
// and the top, with and without the beyond centre lines, placed and turned at any point and angle, with the hidden dashes
// cut (a realistic and a made-up dash and period) and with the document's dashed line type in use (no dashes), zero,
// negative, tiny and huge sizes, and bad input (a missing or non-finite number). A call the module hands over is counted,
// not compared. A refusal (wings no higher than the boss, or no wider) is compared as its code. Then times the TypeScript
// step against the module for a typical nut. Run from web/:
//   npx tsx packages/machine/src/wingStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { wingStep, wingStepTs, type Wing, type WingDashing, type WingForm, type WingStep, type WingView } from "./wingShapes.ts";

let failures = 0;
let cases = 0;
let drawn = 0;
let refused = 0;
let handed = 0;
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

/** A seeded made-up size: zero, negative, tiny, huge, or a typical millimetre figure. */
function size(r: () => number): number {
  const k = r();
  if (k < 0.06) return 0;
  if (k < 0.12) return -(r() * 60);
  if (k < 0.17) return 1e-7 * (1 + r());
  if (k < 0.2) return 1e5 * (1 + r());
  return Math.round(r() * 8000) / 100;
}
/** A size a wing nut really has: a few millimetres to a few tens. */
function typical(r: () => number): number {
  return Math.round((2 + r() * 40) * 100) / 100;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

const CASES = 2400;
const name = "wingStep";
const r = prng(2200);
for (let i = 0; i < CASES; i++) {
  const realistic = r() < 0.6;
  const pickSize = (): number => (realistic ? typical(r) : size(r));
  const w: Wing = {
    spread: pickSize(),
    height: pickSize(),
    thickness: pickSize(),
    between: pickSize(),
    boss: pickSize(),
    bossHeight: pickSize(),
    thread: pickSize(),
    form: pick<WingForm>(r, ["solid", "hollow", "stamped"]),
  };
  const view = pick<WingView>(r, ["front", "side", "top"]);
  const beyond = r() < 0.4 ? null : size(r);
  const at = { x: size(r), y: size(r) };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  const dashed = r() < 0.2;
  const dash = r() < 0.5 ? 3 * (0.5 + r()) : size(r);
  const period = r() < 0.7 ? dash + 1.5 * (0.5 + r()) : size(r);
  const dashing: WingDashing = { dash, period, dashed };
  cases++;
  const args = [w.spread, w.height, w.thickness, w.between, w.boss, w.bossHeight, w.thread, w.form, view, beyond, at.x, at.y, angle, dash, period, dashed ? 1 : 0];
  try {
    wasm.strict(2200, args);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      continue;
    }
    throw err;
  }
  const want: WingStep = wingStepTs(w, view, beyond, at, angle, dashing);
  const routed: WingStep = wingStep(w, view, beyond, at, angle, dashing);
  if (want.status === 1) refused++;
  else drawn++;
  check(same(routed, want), `${name} case ${i} (${w.form}, ${view}, beyond ${beyond}, dashed ${dashed})`);
}
console.log(`${name}: ${cases} cases, ${drawn} drawn, ${refused} refused, ${handed} handed`);

// bad input: a missing or non-finite number, an unknown word, all handed to the TypeScript (the module hands over, so the TypeScript answers)
{
  const solid: Wing = { spread: 40, height: 22, thickness: 6, between: 14, boss: 12, bossHeight: 8, thread: 8, form: "solid" };
  const bad: [string, Wing, number | null][] = [
    ["nan spread", { ...solid, spread: NaN }, 3],
    ["infinite height", { ...solid, height: Infinity }, 3],
    ["unknown view", solid, null],
  ];
  for (const [label, w, beyond] of bad) {
    const view: WingView = label === "unknown view" ? ("back" as WingView) : "front";
    const at = { x: 1, y: 2 };
    const dashing: WingDashing = { dash: 3, period: 4.5, dashed: false };
    cases++;
    let answer: WingStep;
    try {
      answer = wingStep(w, view, beyond, at, 0.5, dashing);
    } catch {
      answer = wingStepTs(w, view, beyond, at, 0.5, dashing);
    }
    check(same(answer, wingStepTs(w, view, beyond, at, 0.5, dashing)), `${name} bad input: ${label}`);
  }
}

// Timing: a typical solid nut from the front with its dashes, the TypeScript step against the module (per call, best of three).
function time(label: string, ts: () => unknown, mod: () => unknown, n: number): void {
  const best = (f: () => unknown): number => {
    let bestMs = Infinity;
    for (let rep = 0; rep < 3; rep++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) f();
      bestMs = Math.min(bestMs, (performance.now() - t0) / n);
    }
    return bestMs;
  };
  const tsMs = best(ts);
  const modMs = best(mod);
  console.log(`time ${label}: TS ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us per call`);
}
{
  const solid: Wing = { spread: 40, height: 22, thickness: 6, between: 14, boss: 12, bossHeight: 8, thread: 8, form: "solid" };
  const dashing: WingDashing = { dash: 3, period: 4.5, dashed: false };
  const at = { x: 10, y: 20 };
  time("wingStep (solid, front, dashes)", () => wingStepTs(solid, "front", 3, at, 0.5, dashing), () => wingStep(solid, "front", 3, at, 0.5, dashing), 20000);
  time("wingStep (solid, top, no dashes)", () => wingStepTs(solid, "top", null, at, 0, { ...dashing, dashed: true }), () => wingStep(solid, "top", null, at, 0, { ...dashing, dashed: true }), 20000);
}

console.log(`${cases} cases: ${drawn} drawn, ${refused} refused, ${handed} handed to the TypeScript`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
