// Checks site.wasm's stake (the Rust in ../rust/src/stake_shapes.rs, module 21, op 2101) against the TypeScript it replaces
// (stakeShapes.ts's stakeTs), the same values to the bit, the label's texts included. Made-up inputs, seeded: every
// indicator style, every bubble (with and without a margin, corner radii zero, negative, larger than the box), every label
// position, a label point with and without a leader, one to four lines of text of ordinary, empty and long lengths, and
// rotations and offsets of every sign. Each valid case must be answered by the module (wasm.strict does not hand it back)
// and must match the TypeScript; the routed export matches too. Unknown options and non-finite numbers must be handed back,
// and then the normal call gives what the TypeScript gives. Then times the TypeScript against the module on a typical
// stake. Run from web/:
//   npx tsx packages/site/src/stakeShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { stake, stakeTs, type StakeBubble, type StakeLabelPosition, type StakeLook, type StakeStyle } from "./stakeShapes.ts";

let failures = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// Routed calls go through wasm.strict while `strict` is on, so each answer is the module's own (a hand-off throws).
const original = wasm.call;
let strict = true;
(wasm as { call: unknown }).call = (op: number, input: unknown, options?: unknown) => {
  if (strict) {
    try {
      return wasm.strict(op, input, options as never);
    } catch (e) {
      handed++;
      throw e;
    }
  }
  return original(op, input as never, options as never);
};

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

const r = prng(20261219);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const coord = (span: number): number => (r() - 0.5) * span;
const pt = (span: number): Pt => ({ x: coord(span), y: coord(span) });

const STYLES: StakeStyle[] = ["none", "triangle", "filledTriangle", "circle", "dot", "cross", "circleCross", "tick"];
const BUBBLES: StakeBubble[] = ["none", "box", "roundRect", "cloud", "hexagonal", "circle"];
const POSITIONS: StakeLabelPosition[] = ["auto", "right", "left", "center"];
const WORDS = ["", "A", "Stake 1", "Pile 22B", "North west corner", "x", "EL 12.40 m", "a longer note line of text"];

function look(): StakeLook {
  const bubble = pick(BUBBLES);
  return {
    style: pick(STYLES),
    bubble,
    markSize: pick([0, 100, 300, 800, 2000, 12, -40]) * (0.5 + r()),
    markOffset: r() < 0.5 ? { x: 0, y: 0 } : pt(800),
    markRotation: (r() - 0.5) * 2 * Math.PI,
    textHeight: pick([0, 150, 250, 400, 900]) * (0.5 + r()),
    margin: bubble === "none" ? 0 : pick([0, 40, 120, 400]),
    cornerRadius: pick([0, 50, 300, 5000, -10]),
    position: pick(POSITIONS),
    leader: r() < 0.5,
  };
}

function lines(): string[] {
  const n = pick([1, 1, 2, 3, 4]);
  return Array.from({ length: n }, () => pick(WORDS));
}

type Stats = { compared: number; nonEmpty: number; invalid: number };
const stats: Stats = { compared: 0, nonEmpty: 0, invalid: 0 };

function run(routed: () => unknown, ts: () => unknown): void {
  stats.compared++;
  const handedBefore = handed;
  let a: unknown;
  try {
    a = routed();
  } catch (e) {
    check(false, `stake (case ${stats.compared}) handed back a valid input: ${(e as Error).message.slice(0, 120)}`);
    return;
  }
  check(handed === handedBefore, `stake (case ${stats.compared}) was handed back`);
  const b = ts();
  if (a !== null && a !== undefined) stats.nonEmpty++;
  check(same(a, b), `stake (case ${stats.compared})`);
  if (!same(a, b) && failures < 20) console.log(`  module ${JSON.stringify(a)?.slice(0, 300)}\n  ts     ${JSON.stringify(b)?.slice(0, 300)}`);
}

function runInvalid(routed: () => unknown, ts: () => unknown): void {
  stats.invalid++;
  const handedBefore = handed;
  strict = true;
  let threw = false;
  try {
    routed();
  } catch {
    threw = true;
  }
  check(threw && handed === handedBefore + 1, `stake invalid (case ${stats.invalid}) was not handed back`);
  strict = false;
  check(same(routed(), ts()), `stake invalid fallback (case ${stats.invalid})`);
  strict = true;
}

// valid cases
for (let i = 0; i < 2000; i++) {
  const at = pt(20000);
  const labelAt = r() < 0.5 ? null : pt(20000);
  const ls = r() < 0.05 ? [] : lines();
  const lk = look();
  run(() => stake(at, labelAt, ls, lk), () => stakeTs(at, labelAt, ls, lk));
}
// a label point right on the indicator, the leader's edge at the bubble, and a centred label
{
  const at = { x: 100, y: 200 };
  const lk: StakeLook = { style: "circleCross", bubble: "circle", markSize: 400, markOffset: { x: 0, y: 0 }, markRotation: 0.3, textHeight: 300, margin: 60, cornerRadius: 0, position: "center", leader: true };
  for (const labelAt of [{ x: 100, y: 200 }, { x: 4000, y: 900 }, { x: -3000, y: -300 }, null]) {
    run(() => stake(at, labelAt, ["Leader check"], lk), () => stakeTs(at, labelAt, ["Leader check"], lk));
  }
}
// unknown options and non-finite numbers: handed back, and the normal call gives what the TypeScript gives
for (const bad of [
  { at: { x: Number.NaN, y: 0 }, lk: look() },
  { at: { x: 0, y: 0 }, lk: { ...look(), markSize: Number.NaN } },
  { at: { x: 0, y: 0 }, lk: { ...look(), style: "spiral" as StakeStyle } },
  { at: { x: 0, y: 0 }, lk: { ...look(), bubble: "star" as StakeBubble } },
  { at: { x: 0, y: 0 }, lk: { ...look(), position: "above" as StakeLabelPosition } },
]) {
  runInvalid(() => stake(bad.at, null, ["Bad"], bad.lk), () => stakeTs(bad.at, null, ["Bad"], bad.lk));
}

console.log(`stake: ${stats.compared} valid compared (${stats.nonEmpty} non-empty), ${stats.invalid} invalid`);
check(stats.compared >= 1000, "stake has at least 1000 valid cases");

// timing: a typical stake (a box bubble with two lines, a triangle indicator), the normal path
{
  strict = false;
  const at = { x: 1000, y: 2000 };
  const lk: StakeLook = { style: "triangle", bubble: "box", markSize: 300, markOffset: { x: 0, y: 0 }, markRotation: 0, textHeight: 250, margin: 60, cornerRadius: 0, position: "auto", leader: false };
  const ls = ["Stake 1", "EL 12.40 m"];
  for (let i = 0; i < 300; i++) {
    stake(at, null, ls, lk);
    stakeTs(at, null, ls, lk);
  }
  const reps = 3000;
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) stakeTs(at, null, ls, lk);
  const tTs = (performance.now() - t0) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) stake(at, null, ls, lk);
  const tWasm = (performance.now() - t0) / reps;
  console.log(`time stake (triangle, box, 2 lines): TS ${tTs.toFixed(4)} ms, module ${tWasm.toFixed(4)} ms`);
  strict = true;
}

console.log(`handed back by the module: ${handed} (the invalid cases only)`);
if (failures === 0) console.log("all passed");
else {
  console.log(`${failures} failed`);
  process.exit(1);
}
