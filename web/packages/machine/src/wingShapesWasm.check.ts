// Checks machine.wasm (the Rust in ../rust, module 17: wing_shapes.rs, op 1701) against wingShapes.ts's TypeScript body
// (wingNutTs): the same values to the bit, on seeded made-up wing nuts: solid, hollow and stamped, from the front, the
// side and the top, with and without the beyond centre lines, tiny, huge, zero and negative sizes. A call the module
// hands over (strict) is counted, not compared. Then times the TypeScript against the module for a typical wing nut of
// each form. Run from web/:
//   npx tsx packages/machine/src/wingShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { wingNut, wingNutTs, type Wing, type WingForm, type WingView } from "./wingShapes.ts";
import type { FastenerDrawing } from "./rivetShapes.ts";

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

function full(d: FastenerDrawing): boolean {
  return d.outlines.length + d.lines.length + d.circles.length + d.hidden.length > 0;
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
function beyondOf(r: () => number): number | null {
  return r() < 0.4 ? null : size(r);
}

const CASES = 900;

// 1701: wingNut
{
  const name = "wingNut";
  const r = prng(1701);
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
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1701, [w.spread, w.height, w.thickness, w.between, w.boss, w.bossHeight, w.thread, w.form, view, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = wingNutTs(w, view, beyond);
    const routed = wingNut(w, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${w.form}, ${view}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// Timing: a typical wing nut of each form, the TypeScript body against the module (per call, best of three).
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
  time("wingNut (solid, front)", () => wingNutTs(solid, "front", 3), () => wingNut(solid, "front", 3), 20000);
  const stamped: Wing = { spread: 30, height: 18, thickness: 1.2, between: 8, boss: 10, bossHeight: 4, thread: 6, form: "stamped" };
  time("wingNut (stamped, front)", () => wingNutTs(stamped, "front", null), () => wingNut(stamped, "front", null), 20000);
  time("wingNut (solid, top)", () => wingNutTs(solid, "top", null), () => wingNut(solid, "top", null), 20000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
