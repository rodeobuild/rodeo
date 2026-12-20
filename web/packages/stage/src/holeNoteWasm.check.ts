// Checks stage.wasm (the Rust in ../rust/src/hole_note.rs, module 22, op 2202) against gdtShapes.ts's holeNoteTs,
// on seeded made-up holes: every type, every tolerance style on the size and the depth, suffixes, leaders on either
// side, leaders with and without a trailer, texts with ASCII and multi-byte characters, heights from 0 to 5, angles,
// and NaN and Infinity (handed to the TypeScript). Compares the routed export with the TypeScript body (the routed call
// is the module's answer, decoded), and counts what the module hands back. Then times the TypeScript against the module
// for a typical note.
// Run from web/:
//   npx tsx packages/stage/src/holeNoteWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { holeNote, holeNoteTs, type HoleNote, type HoleNoteType, type NoteLeader, type Toleranced, type ToleranceStyle } from "./gdtShapes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

const rnd = prng(22002);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;

const TYPES: HoleNoteType[] = ["round", "square", "counterbore", "countersink", "conical", "flat", "depth"];
const STYLES: ToleranceStyle[] = ["none", "single", "double", "limit1", "limit2"];
const TEXTS = ["", "A", "2X", "THRU", "Ø", "ÄÖ", "𝔸𝔹", "4 PL", "M6 x 1"];
const VALUES = [0, 0.5, 1, 2.5, 3.25, 6, 12.7, 0.05, -1, 25.4, NaN, Infinity];
const TOLS = [0, 0.05, 0.1, 0.25, -0.1, 1, NaN];
const HEIGHTS = [0.5, 1, 2.5, 3.2, 5, 0.07, 12, 0, -1, NaN, Infinity];
const ANGLES = [0, Math.PI / 2, -0.3, 1.2, 3.14159, -2.7, NaN];
const COORDS = [0, 250, -400.5, 1500, 3.25, NaN];
const FORMATS: ((v: number) => string)[] = [(v) => v.toFixed(2), (v) => `${Math.round(v * 10) / 10}µ`];

function tol(): Toleranced {
  return { value: pick(VALUES), style: pick(STYLES), top: pick(TOLS), bottom: pick(TOLS) };
}

function note(): HoleNote {
  return {
    type: pick(TYPES),
    size: tol(),
    depth: chance(0.3) ? { value: 0, style: "none", top: 0, bottom: 0 } : tol(),
    leader: pick(TEXTS),
    trailer: pick(TEXTS),
  };
}

function leader(): NoteLeader | null {
  if (chance(0.4)) return null;
  return { point: { x: pick(COORDS), y: pick(COORDS) }, side: chance(0.5) ? "left" : "right", shoulder: pick([0, 5, 12.5, 40, -3, NaN]) };
}

let cases = 0;
let nonEmpty = 0;
let nulls = 0;
let handed = 0;
let validCompared = 0;
let texts = 0;

const TARGET = 2000;
for (let n = 0; n < 60000 && cases < TARGET; n++) {
  const hn = note();
  const h = chance(0.9) ? pick(HEIGHTS.slice(0, 9)) : pick(HEIGHTS);
  const at = { x: pick(COORDS), y: pick(COORDS) };
  const angle = pick(ANGLES);
  const ld = leader();
  const fmt = pick(FORMATS);
  cases++;
  const ts = holeNoteTs(hn, at, angle, h, fmt, ld);
  const routed = holeNote(hn, at, angle, h, fmt, ld);
  check(same(routed, ts), `holeNote routed ${JSON.stringify([hn, at, angle, h, ld])}`);
  if (ts === null) {
    nulls++;
    continue;
  }
  nonEmpty++;
  texts += ts.texts.length;
  if (Number.isFinite(h) && h > 0 && Number.isFinite(angle) && Number.isFinite(at.x) && Number.isFinite(at.y)) {
    // the module's own answer for finite inputs; a non-finite number is handed back
    const own = strictOr(2202, [
      ["round", "square", "counterbore", "countersink", "conical", "flat", "depth"].indexOf(hn.type),
      h,
      at.x,
      at.y,
      angle,
      ld ? 1 : 0,
      ld ? ld.point.x : 0,
      ld ? ld.point.y : 0,
      ld && ld.side === "left" ? 1 : 0,
      ld ? ld.shoulder : 0,
      hn.depth.value > 0 ? 1 : 0,
      STYLES.indexOf(hn.size.style),
      STYLES.indexOf(hn.depth.style),
      // the 18 strings' counts: any counts will do here, since only the finite inputs decide a hand-off
      ...Array.from({ length: 18 }, () => 1),
    ]);
    if (own === HANDED) handed++;
    else validCompared++;
  }
}

// a typical note, timed: a counterbore with a size tolerance and a depth, and a leader to a shoulder on the left
const typical: HoleNote = {
  type: "counterbore",
  size: { value: 12, style: "limit1", top: 0.1, bottom: 0.05 },
  depth: { value: 8, style: "single", top: 0.2, bottom: 0 },
  leader: "4X",
  trailer: "THRU",
};
const typicalLeader: NoteLeader = { point: { x: 40, y: 12 }, side: "left", shoulder: 12 };
const fmtTypical = (v: number): string => v.toFixed(2);
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => holeNoteTs(typical, { x: 1000, y: 500 }, 0.3, 3.5, fmtTypical, typicalLeader));
const wasmTime = timeOf(() => holeNote(typical, { x: 1000, y: 500 }, 0.3, 3.5, fmtTypical, typicalLeader));
check(same(holeNote(typical, { x: 1000, y: 500 }, 0.3, 3.5, fmtTypical, typicalLeader), holeNoteTs(typical, { x: 1000, y: 500 }, 0.3, 3.5, fmtTypical, typicalLeader)), "the typical note agrees");
console.log(`timing, holeNote typical (counterbore, limit size, single depth, leader left): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);

console.log(`holeNote: ${cases} cases, ${nonEmpty} notes drawn (${texts} texts), ${nulls} empty, ${validCompared} valid compared (finite inputs, drawn), ${handed} handed to TypeScript, failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
