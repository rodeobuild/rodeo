// Checks machine.wasm (the Rust in ../rust, module 9: shaft_shapes.rs, op 901) against shaftShapes.ts's TypeScript body
// (shaftDrawingTs): the same values to the bit, on seeded made-up shafts: straight, tapered and threaded segments with
// every end style, thread display, thread form (relief, hand, starts), keyway (parallel and Woodruff, every position),
// groove and flats, centre drills (plain and bell, each size, each end), beyond; zero, negative, tiny and huge sizes; zero
// segments. A call the module hands over (strict) is counted, not compared. Then times the TypeScript against the
// module for a typical shaft. Run from web/:
//   npx tsx packages/machine/src/shaftShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.
//
// The generator keeps a thread's pitch positive and not tiny; a pitch of 0 or less, NaN, or one giving more than
// shaftProblem's 2,000 turns is refused by both sides (it used to step for ever), checked on its own below.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  shaftArgs,
  shaftDrawing,
  shaftDrawingTs,
  type EndStyle,
  type MeasureFrom,
  type SegmentEnd,
  type Shaft,
  type ShaftSegment,
  type ThreadDisplay,
  type ThreadForm,
  type SegmentType,
} from "./shaftShapes.ts";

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

function full(d: ReturnType<typeof shaftDrawingTs>): boolean {
  return d.outlines.length + d.lines.length + d.hidden.length > 0;
}

/** A seeded made-up size: zero, negative, tiny, huge, or a typical millimetre figure. */
function size(r: () => number): number {
  const k = r();
  if (k < 0.06) return 0;
  if (k < 0.12) return -(r() * 30);
  if (k < 0.17) return 1e-7 * (1 + r());
  if (k < 0.2) return 1e4 * (1 + r());
  return Math.round(r() * 4000) / 100;
}
/** A size a shaft really has: a few millimetres to a few tens. */
function typical(r: () => number): number {
  return Math.round((2 + r() * 38) * 100) / 100;
}
function flag(r: () => number): boolean {
  return r() < 0.5;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

const END_STYLES: readonly EndStyle[] = ["plain", "chamfer", "flare", "fillet", "radius"];
const DISPLAYS: readonly ThreadDisplay[] = ["asme", "iso", "schematic", "detailed"];
const SEGMENT_TYPES: readonly SegmentType[] = ["straight", "tapered", "threaded"];
const SIDES: readonly MeasureFrom[] = ["left", "right"];

/** An end: its style and the chamfer or fillet numbers, zero, negative or typical. */
function endOf(r: () => number, diameter: number): SegmentEnd {
  const style = pick(r, END_STYLES);
  return {
    diameter,
    style,
    chamferLength: r() < 0.1 ? 0 : r() < 0.15 ? -1 - r() * 2 : 0.4 + r() * 3,
    chamferAngle: r() < 0.05 ? 0 : r() < 0.05 ? 90 : 5 + r() * 80,
    filletRadius: r() < 0.1 ? 0 : r() < 0.1 ? -r() : size(r) > 0 ? 0.3 + r() * 3 : size(r),
  };
}

/** A thread's form, with a positive pitch that is not tiny. */
function threadOf(r: () => number, outside: number): ThreadForm {
  return {
    outside,
    pitch: r() < 0.05 ? 3 + r() * 4 : 0.5 + r() * 4,
    angle: r() < 0.06 ? 0 : r() < 0.06 ? 180 : r() < 0.1 ? 5 + r() * 170 : pick(r, [55, 60, 30]),
    flatTop: r() * 0.4,
    flatBottom: r() * 0.4,
    starts: pick(r, [0, 1, 1, 2, 3]),
    leftHand: flag(r),
    relief: pick(r, ["none", "none", "left", "right"] as const),
  };
}

/** One segment of any type, with whatever features it may carry (the TypeScript draws them on every type). */
function segmentOf(r: () => number): ShaftSegment {
  const type = pick(r, SEGMENT_TYPES);
  const outside = r() < 0.1 ? size(r) : typical(r);
  let length: number;
  if (type === "threaded") length = r() < 0.08 ? size(r) : typical(r) * 2;
  else length = r() < 0.05 ? size(r) : r() < 0.02 ? 1e5 * (1 + r()) : typical(r) * 2;
  const diameter = r() < 0.1 ? size(r) : outside;
  const thread = type === "threaded" && r() < 0.92 ? threadOf(r, outside) : null;
  const keyway =
    r() < 0.3
      ? {
          from: pick(r, SIDES),
          distance: r() < 0.1 ? 0 : typical(r) / 4,
          position: pick(r, ["front", "top", "bottom", "back"] as const),
          width: r() < 0.05 ? size(r) : 1 + r() * 5,
          depth: r() < 0.08 ? 0 : 0.5 + r() * 3,
          length: r() < 0.05 ? 0 : 4 + r() * 16,
          cutter: r() < 0.5 ? null : r() < 0.05 ? 0 : 3 + r() * 9,
        }
      : null;
  const groove =
    r() < 0.2
      ? {
          from: pick(r, SIDES),
          distance: r() < 0.1 ? 0 : r() * 8,
          type: pick(r, ["round", "rectangular", "v"] as const),
          width: r() < 0.05 ? 0 : 1 + r() * 4,
          depth: r() < 0.06 ? 0 : 0.2 + r() * 2,
        }
      : null;
  const flats =
    r() < 0.15
      ? {
          from: pick(r, SIDES),
          distance: r() < 0.1 ? 0 : r() * 8,
          type: pick(r, ["single", "double"] as const),
          length: r() < 0.05 ? 0 : 2 + r() * 18,
          across: r() < 0.05 ? 0 : 1 + r() * 2 * outside,
        }
      : null;
  return {
    type,
    length,
    left: endOf(r, diameter),
    right: endOf(r, type === "tapered" ? size(r) || diameter * 0.8 : diameter),
    thread,
    keyway,
    groove,
    flats,
  };
}

/** A made-up shaft: zero to eight segments, a display, a centre drill now and then. */
function shaftOf(r: () => number): Shaft {
  const n = r() < 0.03 ? 0 : r() < 0.8 ? 1 + Math.floor(r() * 4) : 5 + Math.floor(r() * 4);
  const segments = Array.from({ length: n }, () => segmentOf(r));
  const centreDrill = r() < 0.4 ? null : { style: pick(r, ["plain", "bell"] as const), size: Math.floor(r() * 10), ends: pick(r, ["left", "right", "both"] as const) };
  return { segments, threads: pick(r, DISPLAYS), centreDrill };
}

const CASES = 900;

// 901: shaftDrawing
{
  const name = "shaftDrawing";
  const r = prng(901);
  for (let i = 0; i < CASES; i++) {
    const shaft = shaftOf(r);
    const k = r();
    const beyond = k < 0.4 ? null : k < 0.5 ? 0 : k < 0.6 ? -(r() * 5) : k < 0.7 ? 1e-7 : k < 0.8 ? 1e4 : typical(r) / 2;
    const row1 = row(name);
    row1.cases++;
    const args = shaftArgs(shaft, beyond);
    if (args === null) {
      check(false, `${name} case ${i}: shaftArgs gave no arguments`);
      continue;
    }
    try {
      wasm.strict(901, args);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = shaftDrawingTs(shaft, beyond);
    const routed = shaftDrawing(shaft, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${shaft.segments.length} segments, ${shaft.threads}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// Timing: a typical shaft (a keyed straight, a detailed M16 thread with a chamfered end, a plain step, a centre drill),
// the TypeScript body against the module (per call, best of three).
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
  const plain = (d: number): SegmentEnd => ({ diameter: d, style: "plain", chamferLength: 0, chamferAngle: 45, filletRadius: 0 });
  const chamfer = (d: number): SegmentEnd => ({ diameter: d, style: "chamfer", chamferLength: 1.5, chamferAngle: 45, filletRadius: 0 });
  const typicalShaft: Shaft = {
    segments: [
      {
        type: "straight",
        length: 30,
        left: plain(20),
        right: chamfer(20),
        thread: null,
        keyway: { from: "left", distance: 4, position: "top", width: 6, depth: 3.5, length: 20, cutter: null },
        groove: null,
        flats: null,
      },
      {
        type: "threaded",
        length: 24,
        left: chamfer(16),
        right: chamfer(16),
        thread: { outside: 16, pitch: 2, angle: 60, flatTop: 0.125, flatBottom: 0.125, starts: 1, leftHand: false, relief: "none" },
        keyway: null,
        groove: null,
        flats: null,
      },
      { type: "straight", length: 10, left: plain(12), right: plain(12), thread: null, keyway: null, groove: null, flats: null },
    ],
    threads: "detailed",
    centreDrill: { style: "plain", size: 3, ends: "both" },
  };
  // a thread with no pitch, a negative or NaN one, or one with too many turns: both bodies refuse it, for every display
  for (const pitch of [0, -0, -2, NaN, 1e-9]) {
    for (const threads of ["detailed", "schematic", "asme", "iso"] as const) {
      const seg = { ...typicalShaft.segments[1]!, thread: { ...typicalShaft.segments[1]!.thread!, pitch } };
      const bad: Shaft = { ...typicalShaft, segments: [typicalShaft.segments[0]!, seg, typicalShaft.segments[2]!], threads };
      const args = shaftArgs(bad, 5);
      let handed = false;
      try {
        if (args !== null) wasm.strict(901, args);
      } catch (err) {
        handed = err instanceof HandedToTypeScript;
      }
      const thrown = (f: () => unknown): string | null => {
        try {
          f();
          return null;
        } catch (err) {
          return (err as Error).message;
        }
      };
      const ts = thrown(() => shaftDrawingTs(bad, 5));
      const routed = thrown(() => shaftDrawing(bad, 5));
      check((args === null || handed) && ts !== null && ts === routed, `pitch ${pitch} ${threads}: the module hands it over and both refuse it (${ts})`);
    }
  }
  const beyond = 5;
  time("shaftDrawing (keyed, detailed M16, centre drill)", () => shaftDrawingTs(typicalShaft, beyond), () => shaftDrawing(typicalShaft, beyond), 2000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
