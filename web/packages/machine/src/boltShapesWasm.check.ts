// Checks machine.wasm (the Rust in ../rust, module 13: bolt_shapes.rs, ops 1301 on) against boltShapes.ts's TypeScript
// bodies (eyeBoltTs ...): the same values to the bit, on seeded made-up bolts: the thread standards of the tables and
// made-up ones (diameter zero, negative, tiny, huge; pitch 0.5 to 7 only, since a pitch of zero or less loops the
// shaft's detailed and schematic displays), every display, every eye type and view, the beyond options, lengths zero,
// negative, tiny and huge. A call the module hands over (strict) is counted, not compared. Then times the TypeScript
// against the module for a typical part of each kind.
// Run from web/:
//   npx tsx packages/machine/src/boltShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  BOLT_THREADS,
  eyeBolt,
  eyeBoltTs,
  eyeSizes,
  swingBolt,
  swingBoltTs,
  swingEyeBolt,
  swingEyeBoltTs,
  tBolt,
  tBoltTs,
  uBolt,
  uBoltTs,
  jBolt,
  jBoltTs,
  type JBolt,
  THUMB_SIZES,
  thumbScrew,
  thumbScrewTs,
  type ThumbPoint,
  type ThumbSize,
  type ThumbType,
  type ThumbView,
  type BoltThread,
  type BoltView,
  type EyeBolt,
  type EyeType,
  type Shank,
  type SwingBolt,
  type SwingEyeBolt,
  type TBolt,
  type UBolt,
} from "./boltShapes.ts";
import type { ThreadDisplay } from "./shaftShapes.ts";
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

function full(d: { outlines: unknown[]; lines: unknown[]; circles: unknown[]; hidden: unknown[] }): boolean {
  return d.outlines.length + d.lines.length + d.circles.length + d.hidden.length > 0;
}

/** A seeded made-up size: zero, negative, tiny, huge, or a typical millimetre figure. */
function size(r: () => number, huge = 1e5): number {
  const k = r();
  if (k < 0.06) return 0;
  if (k < 0.12) return -(r() * 60);
  if (k < 0.17) return 1e-7 * (1 + r());
  if (k < 0.2) return huge * (1 + r());
  return Math.round(r() * 8000) / 100;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
function beyondOf(r: () => number): number | null {
  return r() < 0.4 ? null : size(r);
}
const DISPLAY_NAMES: readonly ThreadDisplay[] = ["asme", "iso", "schematic", "detailed"];
const VIEW_NAMES: readonly BoltView[] = ["front", "side", "top", "bottom"];
const EYE_NAMES: readonly EyeType[] = ["plain", "shoulder", "bent"];

/** A made-up or tabled thread; pitch stays 0.5 to 7 (a pitch of zero or less loops the shaft's detailed display). */
function thread(r: () => number): BoltThread {
  if (r() < 0.6) return pick(r, BOLT_THREADS);
  return { id: "made-up", diameter: size(r), pitch: 0.5 + r() * 6.5, inch: r() < 0.5 };
}

const CASES = 900;

// 1301: eyeBolt
{
  const name = "eyeBolt";
  const r = prng(1301);
  for (let i = 0; i < CASES; i++) {
    const t = thread(r);
    const shank = { thread: t, length: size(r, 500), threadLength: size(r, 500), display: pick(r, DISPLAY_NAMES) };
    const e: EyeBolt = { type: pick(r, EYE_NAMES), shank, inside: size(r), section: size(r), shoulder: size(r), shoulderHeight: size(r) };
    const view = pick(r, VIEW_NAMES);
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1301, [
        EYE_NAMES.indexOf(e.type),
        t.diameter,
        t.pitch,
        shank.length,
        shank.threadLength,
        DISPLAY_NAMES.indexOf(shank.display),
        e.inside,
        e.section,
        e.shoulder,
        e.shoulderHeight,
        VIEW_NAMES.indexOf(view),
        beyond,
      ]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = eyeBoltTs(e, view, beyond);
    const routed = eyeBolt(e, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${e.type}, ${view}, ${shank.display}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

/** The shank numbers as the module takes them: thread diameter and pitch, length, thread length, display index. */
const shankNums = (s: Shank): unknown[] => [s.thread.diameter, s.thread.pitch, s.length, s.threadLength, DISPLAY_NAMES.indexOf(s.display)];
function shankOf(r: () => number): Shank {
  return { thread: thread(r), length: size(r, 500), threadLength: size(r, 500), display: pick(r, DISPLAY_NAMES) };
}

interface Case {
  readonly args: unknown[];
  readonly ts: () => FastenerDrawing;
  readonly routed: () => FastenerDrawing;
  readonly tag: string;
}

/** One builder over `cases` seeded inputs: the module's answer against its TypeScript body, or a hand-off counted. */
function block(name: string, op: number, seed: number, gen: (r: () => number) => Case): void {
  const r = prng(seed);
  for (let i = 0; i < CASES; i++) {
    const c = gen(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(op, c.args);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = c.ts();
    const routed = c.routed();
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${c.tag})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// 1302: swingBolt
block("swingBolt", 1302, 1302, (r) => {
  const shank = shankOf(r);
  const s: SwingBolt = { shank, width: size(r), shoulder: size(r), thickness: size(r) };
  const view = pick(r, VIEW_NAMES);
  const beyond = beyondOf(r);
  return { args: [...shankNums(shank), s.width, s.shoulder, s.thickness, VIEW_NAMES.indexOf(view), beyond], ts: () => swingBoltTs(s, view, beyond), routed: () => swingBolt(s, view, beyond), tag: `${view}, ${shank.display}, beyond ${beyond}` };
});

// 1303: swingEyeBolt
block("swingEyeBolt", 1303, 1303, (r) => {
  const shank = shankOf(r);
  const s: SwingEyeBolt = { shank, inside: size(r), outside: size(r), thickness: size(r) };
  const view = pick(r, VIEW_NAMES);
  const beyond = beyondOf(r);
  return { args: [...shankNums(shank), s.inside, s.outside, s.thickness, VIEW_NAMES.indexOf(view), beyond], ts: () => swingEyeBoltTs(s, view, beyond), routed: () => swingEyeBolt(s, view, beyond), tag: `${view}, ${shank.display}, beyond ${beyond}` };
});

// 1304: tBolt
block("tBolt", 1304, 1304, (r) => {
  const shank = shankOf(r);
  const b: TBolt = { shank, head: size(r), thickness: size(r) };
  const view = pick(r, VIEW_NAMES);
  const beyond = beyondOf(r);
  return { args: [...shankNums(shank), b.head, b.thickness, VIEW_NAMES.indexOf(view), beyond], ts: () => tBoltTs(b, view, beyond), routed: () => tBolt(b, view, beyond), tag: `${view}, ${shank.display}, beyond ${beyond}` };
});

// 1305: uBolt
block("uBolt", 1305, 1305, (r) => {
  const t = thread(r);
  const u: UBolt = { thread: t, inside: size(r), length: size(r, 500), threadLength: size(r, 500), display: pick(r, DISPLAY_NAMES) };
  const view = pick(r, VIEW_NAMES);
  const beyond = beyondOf(r);
  return {
    args: [t.diameter, t.pitch, u.length, u.threadLength, DISPLAY_NAMES.indexOf(u.display), u.inside, VIEW_NAMES.indexOf(view), beyond],
    ts: () => uBoltTs(u, view, beyond),
    routed: () => uBolt(u, view, beyond),
    tag: `${view}, ${u.display}, beyond ${beyond}`,
  };
});

// 1306: jBolt
const NUT_NAMES = ["none", "hex", "square"] as const;
const WASHER_NAMES = ["none", "narrow", "regular", "wide"] as const;
block("jBolt", 1306, 1306, (r) => {
  const t = thread(r);
  const j: JBolt = {
    thread: t,
    length: size(r, 500),
    threadLength: size(r, 500),
    bend: size(r),
    anchor: size(r),
    display: pick(r, DISPLAY_NAMES),
    right: r() < 0.5,
    nut: pick(r, NUT_NAMES),
    lockWasher: r() < 0.5,
    washer: pick(r, WASHER_NAMES),
    bearing: size(r),
  };
  const view = pick(r, VIEW_NAMES);
  const beyond = beyondOf(r);
  return {
    args: [t.diameter, t.pitch, j.length, j.threadLength, DISPLAY_NAMES.indexOf(j.display), j.bend, j.anchor, j.right ? 1 : 0, NUT_NAMES.indexOf(j.nut), j.lockWasher ? 1 : 0, WASHER_NAMES.indexOf(j.washer), j.bearing, VIEW_NAMES.indexOf(view), beyond],
    ts: () => jBoltTs(j, view, beyond),
    routed: () => jBolt(j, view, beyond),
    tag: `${view}, ${j.display}, nut ${j.nut}, washer ${j.washer}, right ${j.right}, beyond ${beyond}`,
  };
});

// 1307: thumbScrew
const THUMB_TYPE_NAMES: readonly ThumbType[] = ["aRegular", "aHeavy", "bRegular", "bHeavy"];
const THUMB_POINT_NAMES: readonly ThumbPoint[] = ["plain", "cup", "dog", "oval", "cone"];
const THUMB_VIEW_NAMES: readonly ThumbView[] = ["front", "side", "top"];
block("thumbScrew", 1307, 1307, (r) => {
  const type = pick(r, THUMB_TYPE_NAMES);
  const tabled = THUMB_SIZES[type];
  const s: ThumbSize =
    r() < 0.5 && tabled.length > 0
      ? pick(r, tabled)
      : { thread: thread(r), head: size(r), height: size(r), thickness: size(r), middle: r() < 0.5 ? null : size(r), shoulder: r() < 0.5 ? null : size(r), shortest: size(r, 500), longest: size(r, 500) };
  const length = size(r, 500);
  const point = pick(r, THUMB_POINT_NAMES);
  const display = pick(r, DISPLAY_NAMES);
  const view = pick(r, THUMB_VIEW_NAMES);
  const beyond = beyondOf(r);
  const middle = s.middle ?? s.thickness;
  const shoulder = s.shoulder ?? s.thread.diameter;
  return {
    args: [THUMB_TYPE_NAMES.indexOf(type), THUMB_VIEW_NAMES.indexOf(view), s.thread.diameter, s.thread.pitch, s.head, s.height, s.thickness, middle, shoulder, length, THUMB_POINT_NAMES.indexOf(point), DISPLAY_NAMES.indexOf(display), beyond],
    ts: () => thumbScrewTs(type, s, length, point, display, view, beyond),
    routed: () => thumbScrew(type, s, length, point, display, view, beyond),
    tag: `${type}, ${view}, ${point}, ${display}, beyond ${beyond}`,
  };
});

// Timing: a typical eye of each kind on an M16 shank, the TypeScript body against the module (per call, best of three).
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
  const m16 = BOLT_THREADS.find((t) => Math.abs(t.diameter - 16) < 1e-9) ?? BOLT_THREADS[0]!;
  for (const type of EYE_NAMES) {
    const s = eyeSizes(m16);
    const e: EyeBolt = { type, shank: { thread: m16, length: s.length, threadLength: s.threadLength, display: "detailed" }, inside: s.inside, section: s.section, shoulder: s.shoulder, shoulderHeight: s.shoulderHeight };
    time(`eyeBolt (${type}, side, detailed M16)`, () => eyeBoltTs(e, "side", 3), () => eyeBolt(e, "side", 3), 2000);
  }
}

{
  const m16 = BOLT_THREADS.find((t) => Math.abs(t.diameter - 16) < 1e-9) ?? BOLT_THREADS[0]!;
  const shank: Shank = { thread: m16, length: 60, threadLength: 30, display: "detailed" };
  const sw: SwingBolt = { shank, width: 30, shoulder: 40, thickness: 10 };
  const se: SwingEyeBolt = { shank, inside: 16, outside: 36, thickness: 12 };
  const tb: TBolt = { shank, head: 30, thickness: 12 };
  const ub: UBolt = { thread: m16, inside: 60, length: 120, threadLength: 30, display: "detailed" };
  time("swingBolt (front, detailed M16)", () => swingBoltTs(sw, "front", 3), () => swingBolt(sw, "front", 3), 2000);
  time("swingEyeBolt (side, detailed M16)", () => swingEyeBoltTs(se, "side", 3), () => swingEyeBolt(se, "side", 3), 2000);
  time("tBolt (side, detailed M16)", () => tBoltTs(tb, "side", 3), () => tBolt(tb, "side", 3), 2000);
  time("uBolt (front, detailed M16)", () => uBoltTs(ub, "front", 3), () => uBolt(ub, "front", 3), 2000);
  const jb: JBolt = { thread: m16, length: 150, threadLength: 30, bend: 12, anchor: 30, display: "detailed", right: false, nut: "hex", lockWasher: true, washer: "regular", bearing: 40 };
  time("jBolt (front, hex nut, detailed M16)", () => jBoltTs(jb, "front", 3), () => jBolt(jb, "front", 3), 2000);
  time("jBolt (top, hex nut, detailed M16)", () => jBoltTs(jb, "top", 3), () => jBolt(jb, "top", 3), 2000);
  const tsz = THUMB_SIZES.aRegular[2]!;
  time("thumbScrew (aRegular front, point plain, detailed)", () => thumbScrewTs("aRegular", tsz, 40, "plain", "detailed", "front", 3), () => thumbScrew("aRegular", tsz, 40, "plain", "detailed", "front", 3), 2000);
  time("thumbScrew (aHeavy side, point oval, detailed)", () => thumbScrewTs("aHeavy", THUMB_SIZES.aHeavy[1]!, 40, "oval", "detailed", "side", 3), () => thumbScrew("aHeavy", THUMB_SIZES.aHeavy[1]!, 40, "oval", "detailed", "side", 3), 2000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
