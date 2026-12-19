// Checks machine.wasm (the Rust in ../rust, module 11: pin_shapes.rs, ops 1101 to 1105) against pinShapes.ts's TypeScript
// bodies (the *Ts functions): the same values to the bit, on seeded made-up pins: every head, form, type and view of
// the five kinds, the standard sizes and made-up ones, tiny, huge, zero and negative sizes, the beyond options and the
// bend angles past their legal range. A call the module hands over (strict) is counted, not compared. Then times the
// TypeScript against the module for a typical pin of each kind. Run from web/:
//   npx tsx packages/machine/src/pinShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  CLEVIS_INCH,
  CLEVIS_METRIC,
  COTTER_INCH,
  DOWEL_INCH,
  PARALLEL_DIN,
  TAPER_DIN,
  clevisPin,
  clevisPinTs,
  cotterPin,
  cotterPinTs,
  dinTaper,
  dowelPin,
  dowelPinTs,
  inchTaper,
  parallelPin,
  parallelPinTs,
  taperPin,
  taperPinTs,
  type ClevisHead,
  type ClevisPin,
  type ClevisSize,
  type ClevisView,
  type CotterPin,
  type CotterSize,
  type CotterType,
  type CotterView,
  type DowelPin,
  type DowelSize,
  type DowelType,
  type ParallelForm,
  type ParallelPin,
  type PinEndView,
  type PinSideView,
  type TaperPin,
} from "./pinShapes.ts";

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
function full(d: { outlines: unknown[]; lines: unknown[]; circles: unknown[] }): boolean {
  return d.outlines.length + d.lines.length + d.circles.length > 0;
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
/** A bend angle in degrees: a common one, or past the legal range. */
function angle(r: () => number): number {
  const picks = [0, 30, 45, 90, 180, 60, 120];
  return r() < 0.6 ? picks[Math.floor(r() * picks.length)]! : Math.round(r() * 22000) / 100 - 20;
}
function flag(r: () => number): boolean {
  return r() < 0.5;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
function beyondOf(r: () => number): number | null {
  return r() < 0.4 ? null : size(r);
}

const CASES = 900;

// 1101: clevisPin
{
  const name = "clevisPin";
  const r = prng(1101);
  for (let i = 0; i < CASES; i++) {
    const sized = r() < 0.5;
    const s: ClevisSize = sized
      ? pick(r, [...CLEVIS_INCH, ...CLEVIS_METRIC])
      : ({ id: "made-up", label: "made-up", diameter: size(r), head: size(r), headHeight: size(r), headChamfer: size(r), hole: size(r), holeFromEnd: size(r), pointLength: size(r), pointDepth: size(r), standardLength: null } as ClevisSize);
    const head = pick<ClevisHead>(r, ["chamfered", "rounded", "headless"]);
    const pin: ClevisPin = { size: s, length: size(r), head, holes: flag(r) };
    const view = pick<ClevisView>(r, ["top", "side", "head", "body"]);
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1101, [s.diameter, s.head, s.headHeight, s.headChamfer, s.hole, s.holeFromEnd, s.pointLength, s.pointDepth, pin.length, head, pin.holes ? 1 : 0, view, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = clevisPinTs(pin, view, beyond);
    const routed = clevisPin(pin, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${head}, ${view}, holes ${pin.holes}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// 1102: cotterPin
{
  const name = "cotterPin";
  const r = prng(1102);
  for (let i = 0; i < CASES; i++) {
    const sized = r() < 0.5;
    const s: CotterSize = sized
      ? pick(r, COTTER_INCH)
      : ({ id: "made-up", shank: size(r), width: size(r), eye: size(r), prong: size(r), hole: size(r) } as CotterSize);
    const type = pick<CotterType>(r, ["square", "hammer"]);
    const cp: CotterPin = { type, size: s, length: size(r), grip: size(r), bendTop: angle(r), bendBottom: angle(r) };
    const view = pick<CotterView>(r, ["front", "left", "right", "top", "bottom"]);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1102, [type, s.shank, s.width, s.eye, s.prong, cp.length, cp.grip, cp.bendTop, cp.bendBottom, view]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = cotterPinTs(cp, view);
    const routed = cotterPin(cp, view);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${type}, ${view}, bends ${cp.bendTop}/${cp.bendBottom})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// 1103: dowelPin
{
  const name = "dowelPin";
  const r = prng(1103);
  for (let i = 0; i < CASES; i++) {
    const sized = r() < 0.5;
    const s: DowelSize = sized
      ? pick(r, DOWEL_INCH)
      : ({ id: "made-up", diameter: size(r), point: size(r), crownHeight: size(r) } as DowelSize);
    const type = pick<DowelType>(r, ["machine", "production", "unhardened"]);
    const dp: DowelPin = { type, size: s, length: size(r) };
    const view = pick<PinSideView>(r, ["side", "left", "right"]);
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1103, [type, s.diameter, s.point, s.crownHeight, dp.length, view, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = dowelPinTs(dp, view, beyond);
    const routed = dowelPin(dp, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${type}, ${view}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// 1104: parallelPin
{
  const name = "parallelPin";
  const r = prng(1104);
  for (let i = 0; i < CASES; i++) {
    const sized = r() < 0.5;
    const std = pick(r, PARALLEL_DIN);
    const diameter = sized ? std.diameter : size(r);
    const chamfer = sized ? std.chamfer : size(r);
    const form = pick<ParallelForm>(r, ["a", "b"]);
    const pp: ParallelPin = { diameter, chamfer, form, length: size(r) };
    const view = pick<PinEndView>(r, ["side", "end"]);
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1104, [pp.diameter, pp.chamfer, form, pp.length, view, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = parallelPinTs(pp, view, beyond);
    const routed = parallelPin(pp, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (form ${form}, ${view}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// 1105: taperPin
{
  const name = "taperPin";
  const r = prng(1105);
  for (let i = 0; i < CASES; i++) {
    const length = size(r);
    const tp: TaperPin =
      r() < 0.5
        ? inchTaper(size(r), length)
        : r() < 0.5
          ? dinTaper(pick(r, TAPER_DIN).diameter, size(r), length)
          : { large: size(r), small: size(r), length, domes: [size(r), size(r)] };
    const view = pick<PinSideView>(r, ["side", "left", "right"]);
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1105, [tp.large, tp.small, tp.length, tp.domes[0], tp.domes[1], view, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = taperPinTs(tp, view, beyond);
    const routed = taperPin(tp, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${view}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// Timing: a typical pin of each kind, the TypeScript body against the module (per call, best of three).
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
  const cl = { size: CLEVIS_INCH[4]!, length: 30, head: "chamfered", holes: true } as ClevisPin;
  time("clevisPin (chamfered, top, 1/2 in)", () => clevisPinTs(cl, "top", 5), () => clevisPin(cl, "top", 5), 20000);
  const cp = { type: "hammer", size: COTTER_INCH[3]!, length: 40, grip: 20, bendTop: 60, bendBottom: 60 } as CotterPin;
  time("cotterPin (hammer, front, bent)", () => cotterPinTs(cp, "front"), () => cotterPin(cp, "front"), 20000);
  const dp = { type: "machine", size: DOWEL_INCH[3]!, length: 25 } as DowelPin;
  time("dowelPin (machine, side)", () => dowelPinTs(dp, "side", null), () => dowelPin(dp, "side", null), 20000);
  const pp = { diameter: 6, chamfer: 0.8, form: "a", length: 30 } as ParallelPin;
  time("parallelPin (form A, side)", () => parallelPinTs(pp, "side", null), () => parallelPin(pp, "side", null), 20000);
  const tp = dinTaper(10, 30, 60);
  time("taperPin (DIN, side)", () => taperPinTs(tp, "side", null), () => taperPin(tp, "side", null), 20000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
