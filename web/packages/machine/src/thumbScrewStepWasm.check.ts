// Checks machine.wasm (the Rust in ../rust, module 23: bolt_shapes.rs's call_step, op 2307) against boltShapes.ts's
// thumbScrewStepTs (the thumb screw's drawing placed in TypeScript) to the bit, on the standard thumb screws of every type
// and size and seeded made-up thumb screws: every point, view, the beyond options, placements and turns, non-finite
// placements. A call the module hands over is counted, not compared. Run from web/:
//   npx tsx packages/machine/src/thumbScrewStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { THUMB_SIZES, thumbProblem, thumbScrewStep, thumbScrewStepTs, type BoltThread, type ThumbPoint, type ThumbSize, type ThumbType, type ThumbView} from "./boltShapes.ts";
import type { ThreadDisplay } from "./shaftShapes.ts";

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

const DISPLAYS: ThreadDisplay[] = ["asme", "iso", "schematic", "detailed"];
const TYPES: ThumbType[] = ["aRegular", "aHeavy", "bRegular", "bHeavy"];
const POINTS: ThumbPoint[] = ["plain", "cup", "dog", "oval", "cone"];
const VIEWS: ThumbView[] = ["front", "side", "top"];
const VIEW_CODES: readonly string[] = ["front", "side", "top", "bottom"];
const DISPLAY_CODES: readonly string[] = DISPLAYS;
const TYPE_CODES: readonly string[] = TYPES;
const POINT_CODES: readonly string[] = POINTS;

/** The module's inputs for one thumb screw: the same numbers thumbScrewStep sends. */
function numbersOf(type: ThumbType, s: ThumbSize, length: number, point: ThumbPoint, display: ThreadDisplay, view: ThumbView): number[] {
  return [TYPE_CODES.indexOf(type), VIEW_CODES.indexOf(view), s.thread.diameter, s.thread.pitch, s.head, s.height, s.thickness, s.middle ?? s.thickness, s.shoulder ?? s.thread.diameter, length, POINT_CODES.indexOf(point), DISPLAY_CODES.indexOf(display)];
}

function run(label: string, type: ThumbType, s: ThumbSize, length: number, point: ThumbPoint, display: ThreadDisplay, view: ThumbView, beyond: number | null, at: Pt, angle: number): void {
  const ts = thumbScrewStepTs(type, s, length, point, display, view, beyond, at, angle);
  const raw = wasm.call(2307, [...numbersOf(type, s, length, point, display, view), beyond, at.x, at.y, angle]);
  compared++;
  const step = () => thumbScrewStep(type, s, length, point, display, view, beyond, at, angle);
  if (raw === NO_WASM) {
    handed++;
    check(same(step(), ts), `${label}: handed-over call differs from the TypeScript`);
    return;
  }
  check(same(step(), ts), `${label} ${view} ${point} beyond ${beyond} at ${at.x},${at.y} angle ${angle}: module differs from TypeScript`);
}

await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");

const r = prng(20262307);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

// the standard thumb screws first: every type and size, every point, each view, with and without centre lines
for (const type of TYPES) {
  for (const s of THUMB_SIZES[type]) {
    for (const point of POINTS) {
      const length = s.shortest + 0.5 * s.thread.diameter;
      if (thumbProblem(s, length, point) !== null) {
        skipped++;
        continue;
      }
      for (const view of VIEWS) for (const beyond of [null, 4.5]) run(`${s.thread.id} ${type}`, type, s, length, point, pick(DISPLAYS), view, beyond, { x: 0, y: 0 }, 0);
    }
  }
}
// seeded made-up thumb screws, placements and turns
for (let i = 0; i < 3000; i++) {
  const diameter = r() * 34 + 6;
  const thread: BoltThread = { id: "made-up", diameter, pitch: r() * 6.5 + 0.5, inch: false };
  const s: ThumbSize = {
    thread,
    head: r() * 60 + 10,
    height: r() * 30 + 1,
    thickness: r() * 12 + 1,
    middle: r() < 0.5 ? null : r() * 12 + 1,
    shoulder: r() < 0.5 ? null : r() * 20 + 1,
    shortest: 0,
    longest: 0,
  };
  const type = pick(TYPES);
  const point = pick(POINTS);
  const length = r() * 150 + 5;
  if (thumbProblem(s, length, point) !== null) {
    skipped++;
    continue;
  }
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  run("made-up", type, s, length, point, pick(DISPLAYS), pick(VIEWS), r() < 0.5 ? null : r() * 20, at, angle);
}
// the bad placements: a number that is not finite goes to the TypeScript
const base = THUMB_SIZES.aRegular[4]!;
for (const bad of [NaN, Infinity]) {
  run("nonfinite at", "aRegular", base, 30, "plain", "iso", "front", null, { x: bad, y: 0 }, 0);
  run("nonfinite angle", "aRegular", base, 30, "plain", "iso", "side", 3, { x: 0, y: 0 }, bad);
}

console.log(`${compared} thumb screw steps compared, ${handed} handed to the TypeScript, ${skipped} with a problem left out`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
