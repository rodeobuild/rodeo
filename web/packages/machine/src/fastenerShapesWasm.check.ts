// Checks machine.wasm (the Rust in ../rust, module 14: fastener_shapes.rs, ops 1401 to 1403) against fastenerShapes.ts's
// TypeScript bodies (nutTs, plainWasherTs, lockWasherTs): the same values to the bit, on seeded made-up parts: hex and
// square nuts, every chamfer, washer faces, slots with and without a crown, every view, the beyond options, plain and
// lock washers (front, side, top, bottom), tiny, huge, zero and negative sizes. A call the module hands over (strict) is
// counted, not compared. Then times the TypeScript against the module for a typical part of each kind. Run from web/:
//   npx tsx packages/machine/src/fastenerShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { lockWasher, lockWasherTs, nut, nutTs, plainWasher, plainWasherTs, type FastenerView, type NutBody } from "./fastenerShapes.ts";
import type { Chamfered } from "./nutShapes.ts";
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
  return d.outlines.length + d.lines.length + d.circles.length + d.arcs.length > 0;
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
/** A size a part really has: a few millimetres to a few tens. */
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

// 1401: nut
{
  const name = "nut";
  const r = prng(1401);
  for (let i = 0; i < CASES; i++) {
    const realistic = r() < 0.6;
    const pickSize = (f: (g: () => number) => number): number => (realistic ? typical(r) : f(r));
    const major = pickSize(size);
    const flats = pickSize(size);
    const n: NutBody = {
      shape: pick(r, ["hex", "square"] as const),
      major,
      minor: realistic ? major * 0.85 : size(r),
      flats,
      height: pickSize(size),
      chamfered: pick<Chamfered>(r, ["both", "top", "none"]),
      washer: r() < 0.3 ? { diameter: size(r), height: size(r) } : null,
      slots: r() < 0.3 ? { width: size(r), floor: size(r), crown: r() < 0.5 ? size(r) : null } : null,
    };
    const view = pick<FastenerView>(r, ["front", "side", "top", "bottom"]);
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    const washer = n.washer;
    const slots = n.slots;
    try {
      wasm.strict(1401, [
        n.shape,
        n.major,
        n.minor,
        n.flats,
        n.height,
        n.chamfered,
        washer ? 1 : 0,
        washer?.diameter ?? 0,
        washer?.height ?? 0,
        slots ? 1 : 0,
        slots?.width ?? 0,
        slots?.floor ?? 0,
        slots?.crown ?? null,
        view,
        beyond,
      ]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = nutTs(n, view, beyond);
    const routed = nut(n, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${n.shape}, ${view}, washer ${washer !== null}, slots ${slots !== null}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// 1402 and 1403: plainWasher, lockWasher
type WasherFn = (w: { inside: number; outside: number; thickness: number }, view: FastenerView, beyond: number | null) => FastenerDrawing;
const washerKinds: { name: string; op: number; fn: WasherFn; fnTs: WasherFn }[] = [
  { name: "plainWasher", op: 1402, fn: plainWasher, fnTs: plainWasherTs },
  { name: "lockWasher", op: 1403, fn: lockWasher, fnTs: lockWasherTs },
];
for (const { name, op, fn, fnTs } of washerKinds) {
  const r = prng(op);
  for (let i = 0; i < CASES; i++) {
    const realistic = r() < 0.6;
    const inside = realistic ? typical(r) : size(r);
    const w = { inside, outside: realistic ? inside + typical(r) : size(r), thickness: realistic ? typical(r) / 5 : size(r) };
    const view = pick<FastenerView>(r, ["front", "side", "top", "bottom"]);
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(op, [w.inside, w.outside, w.thickness, view, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = fnTs(w, view, beyond);
    const routed = fn(w, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${view}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// Timing: a typical part of each kind, the TypeScript body against the module (per call, best of three).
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
  const hexNut: NutBody = { shape: "hex", major: 12, minor: 10.1, flats: 18, height: 10, chamfered: "both", washer: null, slots: null };
  time("nut (hex, front)", () => nutTs(hexNut, "front", 4), () => nut(hexNut, "front", 4), 20000);
  const sq: NutBody = { shape: "square", major: 12, minor: 10.1, flats: 18, height: 10, chamfered: "both", washer: { diameter: 20, height: 1.5 }, slots: { width: 3, floor: 6, crown: 19 } };
  time("nut (square, washer face and castle, top)", () => nutTs(sq, "top", null), () => nut(sq, "top", null), 20000);
  const pw = { inside: 8.4, outside: 16, thickness: 1.6 };
  time("plainWasher (front)", () => plainWasherTs(pw, "front", null), () => plainWasher(pw, "front", null), 20000);
  const lw = { inside: 8.2, outside: 14.2, thickness: 2.2 };
  time("lockWasher (top)", () => lockWasherTs(lw, "top", null), () => lockWasher(lw, "top", null), 20000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
